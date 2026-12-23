#include "wh_conformance.h"

#include <string.h>

#include "pc_lines.h"
#include "pc_screen_lines.h"
#include "pc_sha256.h"
#include "wh_internal.h"

#define LINE_BYTES 384U

void wh_print_placement(const wh_scene_table_t* table, const wh_scene_t* scene, size_t index, int64_t tick, wh_print_t print, void* ctx) {
  if (index >= table->def.count) {
    return;
  }
  const wh_placement_def_t* def = &table->def.placements[index];
  const wh_placement_state_t state = wh_scene_state(scene, index);
  const pc_placement_line_t fields = {.scene = table->name,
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
                                      .tick = tick};
  char line[LINE_BYTES];
  if (state.import_name != NULL && pc_format_import(line, sizeof line, table->name, (uint32_t)index, state.import_name) > 0) {
    print(ctx, line);
  }
  if (pc_format_placement(line, sizeof line, &fields) > 0) {
    print(ctx, line);
  }
}

typedef struct {
  const wh_scene_table_t* table;
  const wh_scene_t* scene;
  wh_print_t print;
  void* ctx;
  uint32_t errors;
} run_t;

static void on_error(void* ctx, size_t index, uint64_t tick) {
  run_t* run = (run_t*)ctx;
  run->errors++;
  wh_print_placement(run->table, run->scene, index, (int64_t)tick, run->print, run->ctx);
}

/* The frame lines of one scene; returns the number printed. */
static uint32_t run_scene(run_t* run) {
  const wh_scene_table_t* table = run->table;
  const wh_scene_options_t options = {
      .conformance = true, .start_unix_ms = table->start_unix_ms, .utc_offset_s = table->utc_offset_s, .on_error = on_error, .ctx = run};
  size_t deep = 0;
  if (wh_scene_config_too_deep(&table->def, &deep)) {
    run->errors++;
    char line[LINE_BYTES];
    if (pc_format_config_depth(line, sizeof line, table->name, (uint32_t)deep) > 0) {
      run->print(run->ctx, line);
    }
    return 0;
  }
  const size_t bytes = (size_t)table->panel_width * table->panel_height * PC_FB_BYTES_PER_LED;
  pc_fb_t fb = {.width = table->panel_width, .height = table->panel_height};
  fb.pixels = wh_platform()->alloc(wh_platform()->ctx, bytes);
  wh_scene_t* scene = fb.pixels == NULL ? NULL : wh_scene_create(&table->def, &options);
  if (scene == NULL) {
    run->errors++;
    wh_platform()->free(wh_platform()->ctx, fb.pixels);
    return 0;
  }
  run->scene = scene;
  /* on_error needs the scene, which exists only now: errors of loading and pn_init are reported here. */
  for (size_t i = 0; i < wh_scene_count(scene); i++) {
    if (wh_scene_state(scene, i).error != WH_OK) {
      run->errors++;
      wh_print_placement(table, scene, i, -1, run->print, run->ctx);
    }
  }
  uint32_t frames = 0;
  uint64_t tick = 0;
  for (size_t captured = 0; captured < table->tick_count; captured++) {
    for (; tick <= table->ticks[captured]; tick++) {
      wh_scene_step(scene, tick);
    }
    /* Only a captured tick is composed: a frame is a function of the layers and the tick the scene was last stepped
       at, so the frames between change no hash, and composing them made the boot some seconds longer. */
    wh_scene_compose(scene, &fb);
    char hex[PC_SHA256_HEX];
    pc_sha256_hex(fb.pixels, bytes, hex);
    char line[LINE_BYTES];
    if (pc_format_frame(line, sizeof line, table->name, table->ticks[captured], hex) > 0) {
      run->print(run->ctx, line);
      frames++;
    }
  }
  wh_scene_destroy(scene);
  wh_platform()->free(wh_platform()->ctx, fb.pixels);
  return frames;
}

void wh_conformance_run(const wh_scene_table_t* scenes, size_t count, wh_print_t print, void* ctx) {
  const uint64_t started = wh_platform()->monotonic_us(wh_platform()->ctx);
  run_t run = {.print = print, .ctx = ctx};
  uint32_t frames = 0;
  for (size_t i = 0; i < count; i++) {
    run.table = &scenes[i];
    run.scene = NULL;
    frames += run_scene(&run);
  }
  const pc_conformance_line_t fields = {.scenes = (uint32_t)count,
                                        .frames = frames,
                                        .errors = run.errors,
                                        .ms = (uint32_t)((wh_platform()->monotonic_us(wh_platform()->ctx) - started) / 1000U)};
  char line[LINE_BYTES];
  if (pc_format_conformance(line, sizeof line, &fields) > 0) {
    print(ctx, line);
  }
}

// NOLINTNEXTLINE(bugprone-easily-swappable-parameters): a length and a time, named at the one caller
void wh_budget_check(const uint8_t* module, size_t module_len, uint32_t budget_us, wh_print_t print, void* ctx) {
  const wh_placement_def_t placement = {
      .module_name = "overrun", .module = module, .module_len = module_len, .width = 1, .height = 1, .config = "{}", .config_len = 2};
  const wh_scene_def_t def = {.placements = &placement, .count = 1};
  /* pn_init and the declarations get a generous limit: only the update is measured. */
  const wh_scene_options_t options = {.init_budget_us = WH_GUARD_US, .update_budget_us = budget_us};
  wh_scene_t* scene = wh_scene_create(&def, &options);
  const char* result = "error";
  uint32_t ended_us = 0;
  if (scene != NULL && wh_scene_state(scene, 0).error == WH_OK) {
    const uint64_t started = wh_platform()->monotonic_us(wh_platform()->ctx);
    wh_scene_step(scene, 0);
    ended_us = (uint32_t)(wh_platform()->monotonic_us(wh_platform()->ctx) - started);
    const wh_placement_state_t state = wh_scene_state(scene, 0);
    if (state.error == WH_OK) {
      result = state.overruns == 1U ? "overrun" : "returned";
    }
  }
  wh_scene_destroy(scene);
  char line[LINE_BYTES];
  if (pc_format_budget(line, sizeof line, budget_us, ended_us, result) > 0) {
    print(ctx, line);
  }
}
