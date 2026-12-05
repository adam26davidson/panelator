#include "pn_runtime.h"

#include <stddef.h>
#include <stdio.h>
#include <string.h>

#include "console.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "panelator_core.h"
#include "pc_lines.h"
#include "pn_platform.h"
#include "pn_tables.h"
#include "sdkconfig.h"
#include "wh_conformance.h"

#if CONFIG_PANELATOR_WASM_MODE_AOT
#define MODE_NAME "aot"
#else
#define MODE_NAME "interp"
#endif
#if CONFIG_PANELATOR_WASM_MEM_INTERNAL
#define MEM_NAME "internal"
#else
#define MEM_NAME "psram"
#endif

static wh_scene_t* s_scene;

static void print_line(void* ctx, const char* line) {
  (void)ctx;
  console_line(line);
  /* The conformance run is long and on the render task's core: let its idle task run between lines. */
  vTaskDelay(1);
}

static void report_error(const char* token) {
  char line[PC_LINE_MAX];
  if (pc_format_runtime_error(line, sizeof line, token) > 0) {
    console_line(line);
  }
}

#if CONFIG_PANELATOR_CONTENT_WIDGETS
static void on_live_error(void* ctx, size_t index, uint64_t tick) {
  (void)ctx;
  /* Not print_line: this is inside the content loop, which must not sleep. */
  const wh_placement_def_t* def = &pn_live_scene.def.placements[index];
  const wh_placement_state_t state = wh_scene_state(s_scene, index);
  const pc_placement_line_t fields = {.scene = pn_live_scene.name,
                                      .module = def->module_name,
                                      .i = (uint32_t)index,
                                      .x = def->x,
                                      .y = def->y,
                                      .w = def->width,
                                      .h = def->height,
                                      .z = def->z,
                                      .opacity = def->opacity,
                                      .hz = state.hz,
                                      .detail = wh_error_token(state.error),
                                      .tick = (int64_t)tick};
  char line[PC_LINE_MAX];
  if (pc_format_placement(line, sizeof line, &fields) > 0) {
    console_line(line);
  }
}

static bool load_live_scene(void) {
  static const wh_scene_options_t k_options = {.init_budget_us = CONFIG_PANELATOR_WIDGET_INIT_BUDGET_US,
                                               .update_budget_us = CONFIG_PANELATOR_WIDGET_BUDGET_US,
                                               .on_error = on_live_error};
  s_scene = wh_scene_create(&pn_live_scene.def, &k_options);
  if (s_scene == NULL) {
    report_error("scene");
    return false;
  }
  for (size_t i = 0; i < wh_scene_count(s_scene); i++) {
    wh_print_placement(&pn_live_scene, s_scene, i, -1, print_line, NULL);
  }
  return true;
}
#endif

#if CONFIG_PANELATOR_CONFORMANCE
/* TEMPORARY, reverted in the next commit: unbounded recursion on the board, beside a second placement. */
static void probe_recursion(void) {
  static wh_placement_def_t placements[2];
  for (size_t i = 0; i < pn_module_count; i++) {
    if (strcmp(pn_modules[i].name, "recursion") == 0) {
      placements[0] = (wh_placement_def_t){.module_name = "recursion", .module = pn_modules[i].data, .module_len = pn_modules[i].len,
                                           .width = 4, .height = 4, .opacity = 255, .config = "{}", .config_len = 2};
    }
  }
  placements[1] = pn_live_scene.def.placements[0];
  static wh_scene_def_t def;
  def = (wh_scene_def_t){.placements = placements, .count = 2, .assets = pn_live_scene.def.assets,
                         .asset_count = pn_live_scene.def.asset_count};
  static const wh_scene_options_t k_options = {.init_budget_us = CONFIG_PANELATOR_WIDGET_INIT_BUDGET_US,
                                               .update_budget_us = CONFIG_PANELATOR_WIDGET_INIT_BUDGET_US};
  wh_scene_t* scene = wh_scene_create(&def, &k_options);
  if (scene == NULL) {
    return;
  }
  for (uint64_t tick = 0; tick < 3U; tick++) {
    const int64_t start = esp_timer_get_time();
    wh_scene_step(scene, tick * 60U);
    const wh_placement_state_t down = wh_scene_state(scene, 0);
    const wh_placement_state_t other = wh_scene_state(scene, 1);
    char line[PC_LINE_MAX];
    (void)snprintf(line, sizeof line, "panelator probe recursion tick=%u state=%s overruns=%u other=%s us=%u", (unsigned)(tick * 60U),
                   wh_error_token(down.error), (unsigned)down.overruns, wh_error_token(other.error),
                   (unsigned)(esp_timer_get_time() - start));
    console_line(line);
  }
  wh_scene_destroy(scene);
}

static void run_conformance(void) {
  wh_conformance_run(pn_conformance_scenes, pn_conformance_count, print_line, NULL);
  probe_recursion();
  const pn_blob_t* fixture = NULL;
  for (size_t i = 0; i < pn_module_count; i++) {
    if (strcmp(pn_modules[i].name, "overrun") == 0) {
      fixture = &pn_modules[i];
    }
  }
  if (fixture != NULL) {
    wh_budget_check(fixture->data, fixture->len, CONFIG_PANELATOR_WIDGET_BUDGET_US, print_line, NULL);
  }
}
#endif

bool pn_runtime_start(void) {
  const wh_platform_t* platform = pn_platform(pn_live_scene.start_unix_ms, pn_live_scene.utc_offset_s);
  if (platform == NULL) {
    report_error("platform");
    return false;
  }
  if (!wh_start(platform)) {
    report_error("start");
    return false;
  }
  bool widgets = false;
  const pc_runtime_line_t fields = {.wamr = wh_wamr_version(),
                                    .mode = MODE_NAME,
                                    .mem = MEM_NAME,
                                    .budget_us = CONFIG_PANELATOR_WIDGET_BUDGET_US,
#if CONFIG_PANELATOR_CONTENT_WIDGETS
                                    .placements = (uint32_t)pn_live_scene.def.count
#else
                                    .placements = 0
#endif
  };
  char line[PC_LINE_MAX];
  if (pc_format_runtime(line, sizeof line, &fields) > 0) {
    console_line(line);
  }
#if CONFIG_PANELATOR_CONTENT_WIDGETS
  widgets = load_live_scene();
#endif
#if CONFIG_PANELATOR_CONFORMANCE
  run_conformance();
#endif
  return widgets;
}

void pn_runtime_loop_begins(void) {
  pn_platform_clock_starts();
}

pn_frame_t pn_runtime_frame(uint64_t frame, pc_fb_t* fb) {
  pn_frame_t out = {0};
  const int64_t start = esp_timer_get_time();
  wh_scene_step(s_scene, frame);
  const int64_t stepped = esp_timer_get_time();
  wh_scene_compose(s_scene, fb);
  out.widgets_us = (uint32_t)(stepped - start);
  out.compose_us = (uint32_t)(esp_timer_get_time() - stepped);
  for (size_t i = 0; i < wh_scene_count(s_scene); i++) {
    const wh_placement_state_t state = wh_scene_state(s_scene, i);
    out.overruns += state.overruns;
    out.stopped += state.error != WH_OK ? 1U : 0U;
  }
  return out;
}
