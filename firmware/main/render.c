#include "render.h"

#include <stdatomic.h>
#include <string.h>

#include "console.h"
#include "esp_err.h"
#include "esp_timer.h"
#include "frame_dump.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "panel.h"
#include "panelator_core.h"
#include "pc_net_lines.h"
#include "pc_pacing.h"
#include "pc_pattern.h"
#include "pc_setup.h"
#include "pn_runtime.h"
#include "pn_screen.h"
#include "provisioning/setup_state.h"
#include "tasks.h"

/* The shortest block between frames: also after an overrun the idle task of this core gets to run. */
#define MIN_BLOCK_US 200

static render_setup_t s_setup;
static render_counters_t s_counters;
static portMUX_TYPE s_lock = portMUX_INITIALIZER_UNLOCKED;
static TaskHandle_t s_task = NULL;
static esp_timer_handle_t s_alarm = NULL;
static atomic_int s_choice = PC_SETUP_NONE;
static StaticSemaphore_t s_loop_memory;
static SemaphoreHandle_t s_loop_started = NULL;

#if CONFIG_PANELATOR_FRAME_DUMP
#include "pc_compose.h"
#include "pn_tables.h"

/* The time the widgets were given, for the dump's unix_ms (spec 246 AC-3), kept by the render task alone. The platform's
 * clock is the live scene's start_unix_ms plus the time since the content loop began (pn_platform.c), and this file
 * may not read it there, so it keeps the same clock: began_us is read right after the platform's own start, and the
 * time is read at the start of a frame's widget step, just before the widget's own reading. It is kept only at a step
 * where a widget of 1 Hz is due (pc_due, the scene's own rule) and at the first step after frames without one, so it
 * is the time the clock's layer was drawn from, not a later frame's. */
typedef struct {
  uint64_t began_us;
  pc_last_run_t second; /* the last step a 1 Hz widget was due at */
  int64_t unix_ms;
  bool given;
} dump_clock_t;

static dump_clock_t s_dump_clock;

static void dump_clock_step(uint64_t frame) {
  if (pc_due(1U, frame, s_dump_clock.second)) {
    const uint64_t since = (uint64_t)esp_timer_get_time() - s_dump_clock.began_us;
    s_dump_clock.second = (pc_last_run_t){.has_run = true, .tick = frame};
    s_dump_clock.unix_ms = pn_live_scene.start_unix_ms + (int64_t)(since / 1000U);
    s_dump_clock.given = true;
  }
}

static portMUX_TYPE s_dump_lock = portMUX_INITIALIZER_UNLOCKED;
static uint8_t* s_dump_buffer;
static size_t s_dump_len;
static render_dump_t s_dump_info;
static bool s_dump_done;

void render_dump_arm(uint8_t* buffer, size_t len) {
  portENTER_CRITICAL(&s_dump_lock);
  s_dump_done = false;
  s_dump_len = len;
  s_dump_buffer = buffer;
  portEXIT_CRITICAL(&s_dump_lock);
}

bool render_dump_done(render_dump_t* info) {
  portENTER_CRITICAL(&s_dump_lock);
  const bool done = s_dump_done;
  if (done) {
    *info = s_dump_info;
  }
  portEXIT_CRITICAL(&s_dump_lock);
  return done;
}

/* A copy of the frame about to be presented, when one is asked for: no other call, no wait. The lock is held only to take
 * the buffer and to say the copy is done, never during the copy. */
static void dump_copy(const pc_fb_t* fb, pc_setup_screen_t screen) {
  portENTER_CRITICAL(&s_dump_lock);
  uint8_t* const buffer = s_dump_buffer;
  const size_t room = s_dump_len;
  s_dump_buffer = NULL;
  portEXIT_CRITICAL(&s_dump_lock);
  const size_t bytes = (size_t)fb->width * fb->height * PC_FB_BYTES_PER_LED;
  if (buffer == NULL || room < bytes) {
    return;
  }
  memcpy(buffer, fb->pixels, bytes);
  render_dump_t info = {.width = fb->width, .height = fb->height, .setup = screen};
  if (screen == PC_SETUP_NONE && s_dump_clock.given) {
    info.unix_ms = s_dump_clock.unix_ms;
    info.offset_s = pn_live_scene.utc_offset_s;
  }
  portENTER_CRITICAL(&s_dump_lock);
  s_dump_info = info;
  s_dump_done = true;
  portEXIT_CRITICAL(&s_dump_lock);
}
#endif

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

/* What a setup screen was drawn from: it is drawn again only when this changes (spec 235 AC-10). */
typedef struct {
  pc_setup_screen_t screen;
  char name[PC_NET_SSID_MAX + 1U];
  char password[SETUP_PORTAL_PASSWORD_CHARS + 1U];
  char code[PC_MSG_CODE_CHARS + 1U];
  uint32_t seconds_left;
  bool release;
  bool valid;
} drawn_t;

static pc_setup_screen_t choose(const setup_state_t* state, bool widgets) {
  const pc_setup_inputs_t inputs = {
      .pattern = !widgets,
      .button_held = state->button_held,
      .code_valid = state->code_valid,
      .screen_running = strcmp(pn_screen_kind(), "config") == 0,
      .portal_running = state->portal_running,
      .claimed = state->claimed,
  };
  return pc_setup_choose(&inputs);
}

/* Draws the setup screen into the framebuffer when it or its text changed. */
static void draw_setup(pc_fb_t* fb, pc_setup_screen_t screen, const setup_state_t* state, drawn_t* drawn) {
  drawn_t now = {.screen = screen, .valid = true};
  pc_setup_content_t content = {.screen = screen};
  switch (screen) {
    case PC_SETUP_PORTAL:
      memcpy(now.name, state->ssid, sizeof now.name);
      memcpy(now.password, state->password, sizeof now.password);
      content.name = now.name;
      content.password = now.password;
      break;
    case PC_SETUP_CODE:
      memcpy(now.code, state->code, sizeof now.code);
      content.code = now.code;
      break;
    case PC_SETUP_CLAIMED:
      memcpy(now.name, state->name, sizeof now.name);
      content.name = now.name;
      break;
    default:
      now.seconds_left = state->reset_seconds_left;
      now.release = state->reset_release;
      content.reset_seconds_left = now.seconds_left;
      content.reset_release = now.release;
      break;
  }
  if (!drawn->valid || memcmp(drawn, &now, sizeof now) != 0) {
    /* A failed draw leaves the frame as it was and is tried again on the next. */
    *drawn = pc_setup_draw(fb, &content) ? now : (drawn_t){0};
  }
}

static void print_choice(pc_setup_screen_t screen) {
  char line[PC_LINE_MAX];
  if (pc_format_setup_screen(line, sizeof line, pc_setup_name(screen)) > 0) {
    console_line(line);
  }
}

static void render_task(void* arg) {
  (void)arg;
  s_task = xTaskGetCurrentTaskHandle();

  char line[PC_LINE_MAX];
  s_setup.line.render_core = (int32_t)xPortGetCoreID();
  if (pc_format_panel(line, sizeof line, &s_setup.line) > 0) {
    console_line(line);
  }

  /* WAMR is initialised and called on this task only (spec 128 AC-11). */
  const bool widgets = pn_runtime_start();
  if (widgets) {
    pn_runtime_loop_begins();
#if CONFIG_PANELATOR_FRAME_DUMP
    s_dump_clock.began_us = (uint64_t)esp_timer_get_time();
#endif
  }

  const pc_pace_grid_t grid = {.t0_us = now_us(), .hz = s_setup.line.config->content_hz};
  uint64_t frame = 0;
  pn_frame_t stepped = {0};
  drawn_t drawn = {0};
  pc_setup_screen_t shown = PC_SETUP_NONE;
  /* The boot measurements are done: networking may start. Giving a semaphore blocks nothing. */
  (void)xSemaphoreGive(s_loop_started);
  for (;;) {
    const uint64_t start = now_us();
    /* A pushed screen is applied between frames, under a setup screen too (spec 224 AC-9). */
    if (widgets) {
      pn_screen_poll();
    }
    setup_state_t state;
    setup_read(&state);
    const pc_setup_screen_t screen = choose(&state, widgets);
    if (screen != shown) {
      /* Every change of the choice, setup to setup included (code to claimed, portal to reset). */
      print_choice(screen);
      shown = screen;
      drawn.valid = false;
      atomic_store(&s_choice, (int)screen);
    }
    if (screen != PC_SETUP_NONE) {
      /* The live scene's widgets are not stepped while a setup screen is drawn. */
      stepped.widgets_us = 0;
      stepped.compose_us = 0;
      draw_setup(s_setup.fb, screen, &state, &drawn);
#if CONFIG_PANELATOR_FRAME_DUMP
      /* A screen applied under a setup screen is first stepped when the setup screen goes. */
      s_dump_clock.second.has_run = false;
#endif
    } else if (widgets) {
#if CONFIG_PANELATOR_FRAME_DUMP
      dump_clock_step(frame);
#endif
      stepped = pn_runtime_frame(frame, s_setup.fb);
    } else {
      pc_pattern_draw(s_setup.fb, frame);
    }
#if CONFIG_PANELATOR_FRAME_DUMP
    dump_copy(s_setup.fb, screen);
#endif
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

pc_setup_screen_t render_setup_screen(void) {
  return (pc_setup_screen_t)atomic_load(&s_choice);
}

bool render_start(const render_setup_t* setup) {
  s_setup = *setup;
  s_loop_started = xSemaphoreCreateBinaryStatic(&s_loop_memory);
  const esp_timer_create_args_t args = {.callback = on_alarm, .name = "render"};
  if (esp_timer_create(&args, &s_alarm) != ESP_OK) {
    return false;
  }
  /* The present task first: the render task's second present waits for its flip (spec 183 AC-2). */
  const bool started =
      task_create(&k_tasks[TASK_PRESENT], panel_present_task, NULL, NULL) && task_create(&k_tasks[TASK_RENDER], render_task, NULL, NULL);
#if CONFIG_PANELATOR_FRAME_DUMP
  return started && frame_dump_start(setup->fb->width, setup->fb->height);
#else
  return started;
#endif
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
