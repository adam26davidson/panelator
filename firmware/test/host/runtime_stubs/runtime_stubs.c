/* Host substitutes for what main/wasm/pn_runtime.c calls: they record, and fail when the test says so. */
#include "runtime_stubs.h"

#include <stdio.h>

#include "console.h"
#include "esp_timer.h"
#include "freertos/task.h"
#include "panelator_core.h"
#include "pc_lines.h"
#include "pn_platform.h"
#include "pn_runtime.h"
#include "pn_screen.h"
#include "pn_tables.h"

char stub_events[STUB_EVENTS][STUB_EVENT_BYTES];
size_t stub_event_count;
bool stub_no_platform;
bool stub_start_fails;
unsigned stub_create_failures;
int stub_errored_placement = -1;
bool stub_screen_recovers;

static void record(const char* text) {
  if (stub_event_count < STUB_EVENTS) {
    (void)snprintf(stub_events[stub_event_count], STUB_EVENT_BYTES, "%s", text);
    stub_event_count++;
  }
}

void stub_reset(void) {
  stub_event_count = 0;
  stub_no_platform = false;
  stub_start_fails = false;
  stub_create_failures = 0;
  stub_errored_placement = -1;
  stub_screen_recovers = false;
}

void console_line(const char* line) {
  record(line);
}

/* Only the sleeping line callback delays: it marks the line before it. */
void vTaskDelay(unsigned int ticks) {
  (void)ticks;
  record("event:delay");
}

int64_t esp_timer_get_time(void) {
  return 0;
}

/* The embedded tables. */
static const wh_placement_def_t k_live[] = {{.module_name = "clock", .width = 64, .height = 32, .opacity = 255},
                                            {.module_name = "scroll", .width = 64, .height = 32, .opacity = 255}};
static const wh_placement_def_t k_other[] = {{.module_name = "image", .width = 8, .height = 8, .opacity = 255}};
const wh_scene_table_t pn_live_scene = {.name = "live", .def = {.placements = k_live, .count = 2}};
const wh_scene_table_t pn_conformance_scenes[] = {{.name = "other", .def = {.placements = k_other, .count = 1}}};
const size_t pn_conformance_count = 1;
static const uint8_t k_module[] = {0};
const pn_blob_t pn_modules[] = {{"clock", k_module, sizeof k_module, "aa"}, {"overrun", k_module, sizeof k_module, "bb"}};
const size_t pn_module_count = 2;
const wh_builtin_t pn_builtins[] = {{.widget_namespace = "panelator", .name = "clock", .version = "1.0.0", .module_name = "clock"}};
const size_t pn_builtin_count = 1;

/* The platform and the widget host. */
const wh_platform_t* pn_platform(void) {
  static const wh_platform_t k_platform = {0};
  return stub_no_platform ? NULL : &k_platform;
}

bool wh_start(const wh_platform_t* platform) {
  (void)platform;
  return !stub_start_fails;
}

const char* wh_wamr_version(void) {
  return "1.2.3";
}

const char* wh_error_token(wh_error_t error) {
  return error == WH_OK ? "ok" : "load";
}

struct wh_scene {
  const wh_scene_def_t* def;
};
static struct wh_scene s_stub_scene;

bool wh_scene_config_too_deep(const wh_scene_def_t* def, size_t* index) {
  (void)def;
  (void)index;
  return false;
}

wh_scene_t* wh_scene_create(const wh_scene_def_t* def, const wh_scene_options_t* options) {
  (void)options;
  if (stub_create_failures > 0U) {
    stub_create_failures--;
    record("event:create-failed");
    return NULL;
  }
  record("event:create-done");
  s_stub_scene.def = def;
  return &s_stub_scene;
}

void wh_scene_destroy(wh_scene_t* scene) {
  (void)scene;
}

void wh_scene_set_assets(wh_scene_t* scene, const pc_asset_t* assets, size_t count) {
  (void)scene;
  (void)assets;
  (void)count;
}

size_t wh_scene_count(const wh_scene_t* scene) {
  return scene->def->count;
}

wh_placement_state_t wh_scene_state(const wh_scene_t* scene, size_t index) {
  (void)scene;
  const bool errored = stub_errored_placement >= 0 && (size_t)stub_errored_placement == index;
  const wh_placement_state_t state = {.error = errored ? WH_ERR_LOAD : WH_OK, .hz = errored ? 0U : 1U};
  return state;
}

void wh_scene_step(wh_scene_t* scene, uint64_t tick) {
  (void)scene;
  (void)tick;
}

void wh_scene_compose(wh_scene_t* scene, pc_fb_t* fb) {
  (void)scene;
  (void)fb;
}

wh_call_interval_t wh_scene_take_interval(wh_scene_t* scene, size_t index) {
  (void)scene;
  (void)index;
  const wh_call_interval_t interval = {0};
  return interval;
}

void wh_print_placement(const wh_scene_table_t* table, const wh_scene_t* scene, size_t index, int64_t tick, wh_print_t print, void* ctx) {
  const wh_placement_def_t* def = &table->def.placements[index];
  const wh_placement_state_t state = wh_scene_state(scene, index);
  const pc_placement_line_t fields = {.scene = table->name,
                                      .module = def->module_name,
                                      .i = (uint32_t)index,
                                      .w = def->width,
                                      .h = def->height,
                                      .opacity = def->opacity,
                                      .hz = state.hz,
                                      .detail = wh_error_token(state.error),
                                      .tick = tick};
  char line[PC_LINE_MAX];
  if (pc_format_placement(line, sizeof line, &fields) > 0) {
    print(ctx, line);
  }
}

void wh_conformance_run(const wh_scene_table_t* scenes, size_t count, wh_print_t print, void* ctx) {
  (void)scenes;
  (void)count;
  (void)print;
  (void)ctx;
  record("event:conformance");
}

/* The signature is wh_conformance.h's. */
// NOLINTNEXTLINE(bugprone-easily-swappable-parameters)
void wh_budget_check(const uint8_t* module, size_t module_len, uint32_t budget_us, wh_print_t print, void* ctx) {
  (void)module;
  (void)module_len;
  (void)budget_us;
  (void)print;
  (void)ctx;
  record("event:budget");
}

void wh_declaration_check(const wh_check_module_t rejected[8], wh_check_module_t healthy, wh_print_t print, void* ctx) {
  (void)rejected;
  (void)healthy;
  (void)print;
  (void)ctx;
  record("event:declarations");
}

/* The stored screen. A recovered one is set as the device's loader sets it, through the runtime. */
bool pn_screen_boot(bool live_running) {
  record(live_running ? "event:screen-boot live=1" : "event:screen-boot live=0");
  return stub_screen_recovers && pn_runtime_set_scene(&pn_conformance_scenes[0]);
}

void pn_screen_poll(void) {
}
