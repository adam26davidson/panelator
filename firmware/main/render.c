#include "render.h"

#include "console.h"
#include "esp32s3/rom/cache.h"
#include "esp_err.h"
#include "esp_memory_utils.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "panel.h"
#include "panelator_core.h"
#include "pc_compose.h"
#include "pc_pacing.h"
#include "pc_pattern.h"
#include "pn_runtime.h"
#include "tasks.h"

/* The shortest block between frames: also after an overrun the idle task of this core gets to run. */
#define MIN_BLOCK_US 200

static render_setup_t s_setup;
static render_counters_t s_counters;
static portMUX_TYPE s_lock = portMUX_INITIALIZER_UNLOCKED;
static TaskHandle_t s_task = NULL;
static esp_timer_handle_t s_alarm = NULL;
static StaticSemaphore_t s_loop_memory;
static SemaphoreHandle_t s_loop_started = NULL;

static void on_alarm(void* arg) {
  (void)arg;
  xTaskNotifyGive(s_task);
}

/* The compositor's prefetch hint (spec 191 AC-16): the next row of a layer in PSRAM is fetched into the data cache by
 * the cache's own preload engine while the compositor blends the row before it, instead of one stall a cache line when
 * it is read. One preload runs at a time; each is waited for before the next starts and once a layer is done, so none
 * is running outside the compositor. A preload only fills the cache: no byte changes. */
#define PRELOAD_SPINS 100000U
static bool s_preloading = false;
static uint32_t s_autoload = 0;

static void preload_end(void) {
  for (uint32_t spins = 0; spins < PRELOAD_SPINS && Cache_DCache_Preload_Done() == 0U; spins++) {
  }
  Cache_End_DCache_Preload(s_autoload);
  s_preloading = false;
}

static void dcache_preload(const void* at, size_t bytes) {
  if (s_preloading) {
    preload_end();
  }
  if (at == NULL || bytes == 0U || !esp_ptr_external_ram(at) || !esp_ptr_external_ram((const uint8_t*)at + bytes - 1U)) {
    return;
  }
  const uintptr_t line = CONFIG_ESP32S3_DATA_CACHE_LINE_SIZE;
  const uintptr_t start = (uintptr_t)at & ~(line - 1U);
  const uintptr_t end = ((uintptr_t)at + bytes + line - 1U) & ~(line - 1U);
  s_autoload = Cache_Start_DCache_Preload((uint32_t)start, (uint32_t)(end - start), 0);
  s_preloading = true;
}

static uint64_t now_us(void) {
  return (uint64_t)esp_timer_get_time();
}

/* Blocks until the time given; the tick is too coarse for 60 Hz, so an esp_timer alarm wakes the task. */
static void block_until(uint64_t when_us) {
  const uint64_t now = now_us();
  const uint64_t wait = when_us > now + MIN_BLOCK_US ? when_us - now : MIN_BLOCK_US;
  ESP_ERROR_CHECK(esp_timer_start_once(s_alarm, wait));
  (void)ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
}

typedef struct {
  uint32_t took_us;    /* draw plus present */
  uint32_t present_us; /* the present alone */
  uint32_t flip_us;    /* the handover the present waited on */
  uint32_t wait_us;    /* how long the present waited on it */
  uint64_t skipped;    /* deadlines */
} frame_times_t;

static void count_frame(const frame_times_t* times, const pn_frame_t* widgets) {
  portENTER_CRITICAL(&s_lock);
  s_counters.frames++;
  s_counters.window_frames++;
  s_counters.late += times->skipped;
  if (times->took_us > s_counters.frame_us_max) {
    s_counters.frame_us_max = times->took_us;
  }
  if (times->present_us > s_counters.present_us_max) {
    s_counters.present_us_max = times->present_us;
  }
  if (times->flip_us > s_counters.flip_us_max) {
    s_counters.flip_us_max = times->flip_us;
  }
  s_counters.window_us_sum += times->took_us;
  const uint32_t wait_us = times->wait_us < times->present_us ? times->wait_us : times->present_us;
  const uint32_t convert_us = times->present_us - wait_us;
  s_counters.wait_us_sum += wait_us;
  s_counters.convert_us_sum += convert_us;
  if (wait_us > s_counters.wait_us_max) {
    s_counters.wait_us_max = wait_us;
  }
  if (convert_us > s_counters.convert_us_max) {
    s_counters.convert_us_max = convert_us;
  }
  s_counters.widgets = widgets != NULL;
  if (widgets != NULL) {
    if (widgets->widgets_us > s_counters.widgets_us_max) {
      s_counters.widgets_us_max = widgets->widgets_us;
    }
    if (widgets->compose_us > s_counters.compose_us_max) {
      s_counters.compose_us_max = widgets->compose_us;
    }
    s_counters.widgets_us_sum += widgets->widgets_us;
    s_counters.compose_us_sum += widgets->compose_us;
    s_counters.overruns = widgets->overruns;
    s_counters.stopped = widgets->stopped;
  }
  portEXIT_CRITICAL(&s_lock);
}

static void render_task(void* arg) {
  (void)arg;
  s_task = xTaskGetCurrentTaskHandle();

  char line[PC_LINE_MAX];
  s_setup.line.render_core = (int32_t)xPortGetCoreID();
  if (pc_format_panel(line, sizeof line, &s_setup.line) > 0) {
    console_line(line);
  }

  pc_compose_set_prefetch(dcache_preload);
  /* WAMR is initialised and called on this task only (spec 128 AC-11). */
  const bool widgets = pn_runtime_start();
  if (widgets) {
    pn_runtime_loop_begins();
  }

  const pc_pace_grid_t grid = {.t0_us = now_us(), .hz = s_setup.line.config->content_hz};
  uint64_t frame = 0;
  /* The boot measurements are done: networking may start. Giving a semaphore blocks nothing. */
  (void)xSemaphoreGive(s_loop_started);
  for (;;) {
    const uint64_t start = now_us();
    pn_frame_t stepped = {0};
    if (widgets) {
      stepped = pn_runtime_frame(frame, s_setup.fb);
    } else {
      pc_pattern_draw(s_setup.fb, frame);
    }
    const uint64_t drawn = now_us();
    const panel_present_t presented = panel_present(s_setup.fb);
    const uint64_t end = now_us();

    const pc_pace_t next = pc_pace_next(grid, (pc_pace_done_t){.now_us = end, .last_frame = frame});
    const frame_times_t times = {
        .took_us = (uint32_t)(end - start),
        .present_us = (uint32_t)(end - drawn),
        .flip_us = presented.flip_us,
        .wait_us = presented.wait_us,
        .skipped = next.skipped,
    };
    count_frame(&times, widgets ? &stepped : NULL);
    frame = next.frame;
    /* A frame is drawn from the deadline before its own, so it is presented by its own. */
    block_until(pc_pace_deadline(grid, frame - 1U));
  }
}

bool render_start(const render_setup_t* setup) {
  s_setup = *setup;
  s_loop_started = xSemaphoreCreateBinaryStatic(&s_loop_memory);
  const esp_timer_create_args_t args = {.callback = on_alarm, .name = "render"};
  if (esp_timer_create(&args, &s_alarm) != ESP_OK) {
    return false;
  }
  /* The present task first: the render task's second present waits for its flip (spec 183 AC-2). */
  return task_create(&k_tasks[TASK_PRESENT], panel_present_task, NULL, NULL) && task_create(&k_tasks[TASK_RENDER], render_task, NULL, NULL);
}

void render_wait_loop(void) {
  (void)xSemaphoreTake(s_loop_started, portMAX_DELAY);
}

render_counters_t render_take_counters(void) {
  portENTER_CRITICAL(&s_lock);
  const render_counters_t snapshot = s_counters;
  s_counters.window_frames = 0;
  s_counters.frame_us_max = 0;
  s_counters.window_us_sum = 0;
  s_counters.widgets_us_max = 0;
  s_counters.compose_us_max = 0;
  s_counters.present_us_max = 0;
  s_counters.flip_us_max = 0;
  s_counters.widgets_us_sum = 0;
  s_counters.compose_us_sum = 0;
  s_counters.wait_us_sum = 0;
  s_counters.convert_us_sum = 0;
  s_counters.wait_us_max = 0;
  s_counters.convert_us_max = 0;
  portEXIT_CRITICAL(&s_lock);
  return snapshot;
}
