#include "pn_runtime.h"

#include <stddef.h>
#include <string.h>

#include "console.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "panelator_core.h"
#include "pc_lines.h"
#include "pc_screen_lines.h"
#include "pn_platform.h"
#include "pn_screen.h"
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
#if CONFIG_PANELATOR_CONTENT_WIDGETS
/* The table of the running scene: its name and placements, for the lines. */
static const wh_scene_table_t* s_table = &pn_live_scene;
#endif

/* What the status task reads of the live placements: the render task adds to it every frame (spec 191 AC-3). */
typedef struct {
  uint32_t calls;
  uint32_t overruns;
  uint32_t interval_n;
  uint64_t sum_us;
  uint32_t max_us;
  uint64_t copy_sum_us;
  uint64_t host_sum_us[WH_HOST_GROUPS];
  uint64_t compose_sum_us;
  uint32_t compose_n;
} accumulated_t;
static accumulated_t s_accumulated[WH_MAX_PLACEMENTS];
static portMUX_TYPE s_calls_lock = portMUX_INITIALIZER_UNLOCKED;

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
static void on_scene_error(void* ctx, size_t index, uint64_t tick) {
  (void)ctx;
  /* Not print_line: this is inside the content loop, which must not sleep. */
  const wh_placement_def_t* def = &s_table->def.placements[index];
  const wh_placement_state_t state = wh_scene_state(s_scene, index);
  const pc_placement_line_t fields = {.scene = s_table->name,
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

static bool create_scene(const wh_scene_table_t* table) {
  static const wh_scene_options_t k_options = {.init_budget_us = CONFIG_PANELATOR_WIDGET_INIT_BUDGET_US,
                                               .update_budget_us = CONFIG_PANELATOR_WIDGET_BUDGET_US,
                                               .on_error = on_scene_error};
  /* A config past the depth bound refuses the scene while the old one still runs. */
  size_t deep = 0;
  if (wh_scene_config_too_deep(&table->def, &deep)) {
    char line[PC_LINE_MAX];
    if (pc_format_config_depth(line, sizeof line, table->name, (uint32_t)deep) > 0) {
      console_line(line);
    }
    return false;
  }
  /* The old scene goes first, and the status task does not see it go (spec 224 AC-9). */
  portENTER_CRITICAL(&s_calls_lock);
  wh_scene_t* old = s_scene;
  s_scene = NULL;
  memset(s_accumulated, 0, sizeof s_accumulated);
  portEXIT_CRITICAL(&s_calls_lock);
  if (old != NULL) {
    wh_scene_destroy(old);
  }
  wh_scene_t* scene = wh_scene_create(&table->def, &k_options);
  if (scene == NULL) {
    return false;
  }
  s_table = table;
  portENTER_CRITICAL(&s_calls_lock);
  s_scene = scene;
  portEXIT_CRITICAL(&s_calls_lock);
  return true;
}

/* The placement lines of the running scene, which there is. sleeping lets the other tasks run between lines, for the
 * start only: not inside the content loop. */
static void print_placements(bool sleeping) {
  for (size_t i = 0; i < wh_scene_count(s_scene); i++) {
    if (sleeping) {
      wh_print_placement(s_table, s_scene, i, -1, print_line, NULL);
    } else {
      char line[PC_LINE_MAX];
      const wh_placement_state_t state = wh_scene_state(s_scene, i);
      const wh_placement_def_t* def = &s_table->def.placements[i];
      const pc_placement_line_t fields = {.scene = s_table->name,
                                          .module = def->module_name,
                                          .i = (uint32_t)i,
                                          .x = def->x,
                                          .y = def->y,
                                          .w = def->width,
                                          .h = def->height,
                                          .z = def->z,
                                          .opacity = def->opacity,
                                          .hz = state.hz,
                                          .detail = wh_error_token(state.error),
                                          .tick = -1};
      if (pc_format_placement(line, sizeof line, &fields) > 0) {
        console_line(line);
      }
    }
  }
}

bool pn_runtime_set_scene(const wh_scene_table_t* table) {
  if (!create_scene(table)) {
    return false;
  }
  print_placements(false);
  return true;
}

bool pn_runtime_set_live(void) {
  return pn_runtime_set_scene(&pn_live_scene);
}

void pn_runtime_set_assets(const pc_asset_t* assets, size_t count) {
  wh_scene_set_assets(s_scene, assets, count);
}
#else
bool pn_runtime_set_scene(const wh_scene_table_t* table) {
  (void)table;
  return false;
}

bool pn_runtime_set_live(void) {
  return false;
}

void pn_runtime_set_assets(const pc_asset_t* assets, size_t count) {
  (void)assets;
  (void)count;
}
#endif

#if CONFIG_PANELATOR_CONFORMANCE
static void run_conformance(void) {
  wh_conformance_run(pn_conformance_scenes, pn_conformance_count, print_line, NULL);
  const pn_blob_t* fixture = NULL;
  for (size_t i = 0; i < pn_module_count; i++) {
    if (strcmp(pn_modules[i].name, "overrun") == 0) {
      fixture = &pn_modules[i];
    }
  }
  if (fixture != NULL) {
    wh_budget_check(fixture->data, fixture->len, CONFIG_PANELATOR_WIDGET_BUDGET_US, print_line, NULL);
  }
  static const char* const names[] = {"decl-abi-random-u32",    "decl-abi-draw-pixel",    "decl-hz-random-u32",
                                      "decl-hz-draw-pixel",     "decl-width-random-u32",  "decl-width-draw-pixel",
                                      "decl-height-random-u32", "decl-height-draw-pixel", "decl-healthy"};
  wh_check_module_t modules[9] = {0};
  for (size_t n = 0; n < 9U; n++) {
    for (size_t i = 0; i < pn_module_count; i++) {
      if (strcmp(pn_modules[i].name, names[n]) == 0) {
        modules[n] = (wh_check_module_t){.data = pn_modules[i].data, .len = pn_modules[i].len};
      }
    }
  }
  /* Missing fixtures deliberately reach the helper and produce a failing summary. */
  wh_declaration_check(modules, modules[8], print_line, NULL);
}
#endif

static void report_runtime(void) {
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
}

bool pn_runtime_start(void) {
  const wh_platform_t* platform = pn_platform();
  if (platform == NULL) {
    report_error("platform");
    return false;
  }
  if (!wh_start(platform)) {
    report_error("start");
    return false;
  }
  bool widgets = false;
  bool scene_failed = false;
#if CONFIG_PANELATOR_CONTENT_WIDGETS
  /* Before the runtime line, which is the start's one outcome (spec 327 AC-1). */
  widgets = create_scene(&pn_live_scene);
  scene_failed = !widgets;
#endif
  char line[PC_LINE_MAX];
  if (scene_failed) {
    report_error("scene");
  } else {
    report_runtime();
  }
  for (size_t i = 0; i < pn_module_count; i++) {
    if (pc_format_module(line, sizeof line, pn_modules[i].name, pn_modules[i].sha256) > 0) {
      console_line(line);
    }
  }
  for (size_t i = 0; i < pn_builtin_count; i++) {
    if (pc_format_widget(line, sizeof line, pn_builtins[i].widget_namespace, pn_builtins[i].name, pn_builtins[i].version,
                         pn_builtins[i].module_name) > 0) {
      console_line(line);
    }
  }
#if CONFIG_PANELATOR_CONTENT_WIDGETS
  if (widgets) {
    print_placements(true);
  }
#endif
#if CONFIG_PANELATOR_CONFORMANCE
  run_conformance();
#endif
  /* The stored screen is the first one shown, when there is one (spec 224 AC-10). */
  if (pn_screen_boot(widgets)) {
    widgets = true;
  }
  return widgets;
}

void pn_runtime_loop_begins(void) {
  /* Nothing: the board's clock does not depend on the content loop (spec 247 AC-6). */
}

pn_frame_t pn_runtime_frame(uint64_t frame, pc_fb_t* fb) {
  pn_frame_t out = {0};
  /* A screen the relay task handed over is applied between frames (spec 224 AC-9). */
  pn_screen_poll();
  const int64_t start = esp_timer_get_time();
  if (s_scene == NULL) {
    pc_fb_fill(fb, (pc_rgb_t){0, 0, 0});
    return out;
  }
  wh_scene_step(s_scene, frame);
  const int64_t stepped = esp_timer_get_time();
  wh_scene_compose(s_scene, fb);
  out.widgets_us = (uint32_t)(stepped - start);
  out.compose_us = (uint32_t)(esp_timer_get_time() - stepped);
  for (size_t i = 0; i < wh_scene_count(s_scene); i++) {
    const wh_placement_state_t state = wh_scene_state(s_scene, i);
    out.overruns += state.overruns;
    out.stopped += state.error != WH_OK ? 1U : 0U;
    const wh_call_interval_t interval = wh_scene_take_interval(s_scene, i);
    portENTER_CRITICAL(&s_calls_lock);
    accumulated_t* acc = &s_accumulated[i];
    acc->calls = state.calls;
    acc->overruns = state.overruns;
    acc->interval_n += interval.count;
    acc->sum_us += interval.sum_us;
    acc->max_us = interval.max_us > acc->max_us ? interval.max_us : acc->max_us;
    acc->copy_sum_us += interval.copy_sum_us;
    for (size_t g = 0; g < WH_HOST_GROUPS; g++) {
      acc->host_sum_us[g] += interval.host_sum_us[g];
    }
    acc->compose_sum_us += interval.compose_sum_us;
    acc->compose_n += interval.compose_n;
    portEXIT_CRITICAL(&s_calls_lock);
  }
  return out;
}

size_t pn_runtime_placements(void) {
#if CONFIG_PANELATOR_CONTENT_WIDGETS
  portENTER_CRITICAL(&s_calls_lock);
  const size_t count = s_scene != NULL ? wh_scene_count(s_scene) : 0U;
  portEXIT_CRITICAL(&s_calls_lock);
  return count;
#else
  return 0U;
#endif
}

bool pn_runtime_take_calls(size_t index, pn_calls_t* out) {
#if CONFIG_PANELATOR_CONTENT_WIDGETS
  portENTER_CRITICAL(&s_calls_lock);
  if (s_scene == NULL || index >= wh_scene_count(s_scene) || index >= WH_MAX_PLACEMENTS) {
    portEXIT_CRITICAL(&s_calls_lock);
    return false;
  }
  out->module = s_table->def.placements[index].module_name;
  accumulated_t* acc = &s_accumulated[index];
  out->calls = acc->calls;
  out->overruns = acc->overruns;
  out->us_avg = acc->interval_n == 0U ? 0U : (uint32_t)(acc->sum_us / acc->interval_n);
  out->us_max = acc->max_us;
  const uint64_t n = acc->interval_n == 0U ? 1U : acc->interval_n;
  out->copy_us = (uint32_t)(acc->copy_sum_us / n);
  out->draw_us = (uint32_t)(acc->host_sum_us[WH_HOST_DRAW] / n);
  out->text_us = (uint32_t)(acc->host_sum_us[WH_HOST_TEXT] / n);
  out->image_us = (uint32_t)(acc->host_sum_us[WH_HOST_IMAGE] / n);
  out->compose_us = acc->compose_n == 0U ? 0U : (uint32_t)(acc->compose_sum_us / acc->compose_n);
  acc->compose_sum_us = 0;
  acc->compose_n = 0;
  acc->copy_sum_us = 0;
  memset(acc->host_sum_us, 0, sizeof acc->host_sum_us);
  acc->interval_n = 0;
  acc->sum_us = 0;
  acc->max_us = 0;
  out->hz = wh_scene_state(s_scene, index).hz;
  portEXIT_CRITICAL(&s_calls_lock);
  return true;
#else
  (void)index;
  (void)out;
  return false;
#endif
}
