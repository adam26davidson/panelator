#include "render.h"

#include <stdio.h>

#include "console.h"
#include "esp_err.h"
#include "esp_timer.h"
#include "panel.h"
#include "panelator_core.h"
#include "pc_pacing.h"
#include "pc_pattern.h"
#include "tasks.h"

/* The shortest block between frames: also after an overrun the idle task of this core gets to run. */
#define MIN_BLOCK_US 200

static render_setup_t s_setup;
static render_counters_t s_counters;
static portMUX_TYPE s_lock = portMUX_INITIALIZER_UNLOCKED;
static TaskHandle_t s_task = NULL;
static esp_timer_handle_t s_alarm = NULL;

static void on_alarm(void* arg) {
  (void)arg;
  xTaskNotifyGive(s_task);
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

static void count_frame(uint32_t took_us, uint64_t skipped) {
  portENTER_CRITICAL(&s_lock);
  s_counters.frames++;
  s_counters.window_frames++;
  s_counters.late += skipped;
  if (took_us > s_counters.frame_us_max) {
    s_counters.frame_us_max = took_us;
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

  const pc_pace_grid_t grid = {.t0_us = now_us(), .hz = s_setup.line.config->content_hz};
  uint64_t frame = 0;
  for (;;) {
    const uint64_t start = now_us();
    pc_pattern_draw(s_setup.fb, frame);
    const uint64_t drawn = now_us();
    panel_present(s_setup.fb);
    const uint64_t end = now_us();
    if (frame % 60U == 0U) {
      printf("render timing draw_us=%llu present_us=%llu\n", (unsigned long long)(drawn - start), (unsigned long long)(end - drawn));
    }

    const pc_pace_t next = pc_pace_next(grid, (pc_pace_done_t){.now_us = end, .last_frame = frame});
    count_frame((uint32_t)(end - start), next.skipped);
    frame = next.frame;
    /* A frame is drawn from the deadline before its own, so it is presented by its own. */
    block_until(pc_pace_deadline(grid, frame - 1U));
  }
}

bool render_start(const render_setup_t* setup) {
  s_setup = *setup;
  const esp_timer_create_args_t args = {.callback = on_alarm, .name = "render"};
  if (esp_timer_create(&args, &s_alarm) != ESP_OK) {
    return false;
  }
  return task_create(&k_tasks[TASK_RENDER], render_task, NULL, NULL);
}

render_counters_t render_take_counters(void) {
  portENTER_CRITICAL(&s_lock);
  const render_counters_t snapshot = s_counters;
  s_counters.window_frames = 0;
  s_counters.frame_us_max = 0;
  portEXIT_CRITICAL(&s_lock);
  return snapshot;
}
