/* Placements, stepping, composition and the budget (spec 128 AC-4, AC-7, AC-8). */
#include <string.h>

#include "pc_compose.h"
#include "pc_config_depth.h"
#include "wh_internal.h"

#define WASM_STACK_BYTES (16U * 1024U)
#define ERROR_BYTES 128U

typedef enum { CALL_OK, CALL_TRAP, CALL_OVERRUN } call_result_t;

typedef struct {
  const wh_placement_def_t* def;
  uint8_t* code; /* WAMR may rewrite the bytes it loads, and keeps pointing into them */
  wasm_module_t module;
  wasm_module_inst_t instance; /* NULL after an overrun until the next due update */
  wasm_exec_env_t env;
  uint8_t* committed; /* the content as composed */
  uint32_t content_width;
  uint32_t content_height;
  pc_motion_t motion;
  const char* import_name;
  /* What pc_layer_t's lazy rows say of committed (spec 191 AC-16): carried into each call and back when it commits. */
  bool lazy;
  uint32_t lazy_color;
  uint32_t lazy_y0;
  uint32_t lazy_y1;
  uint8_t* scratch; /* what a call draws into */
  wh_call_state_t state;
  wh_error_t error;
  uint32_t hz;
  uint32_t overruns;
  uint32_t calls;      /* pn_update calls that returned within the budget, since the scene was created */
  uint64_t sum_us;     /* of those calls since wh_scene_take_interval */
  uint32_t interval_n; /* how many */
  uint32_t max_us;     /* the longest of them */
  uint64_t copy_us;    /* the profile (spec 191 AC-16): the last call's layer copy */
  uint64_t copy_sum_us;
  uint64_t host_sum_us[WH_HOST_GROUPS];
  uint64_t compose_sum_us; /* the profile: this layer's composition, over compose_n frames */
  uint32_t compose_n;
  pc_last_run_t last;
  atomic_bool fired;
} placement_t;

struct wh_scene {
  wh_scene_options_t options;
  size_t count;
  uint64_t tick;
  size_t order[WH_MAX_PLACEMENTS];
  placement_t placements[WH_MAX_PLACEMENTS];
};

/* The profile of spec 191 AC-16, in profiling builds only (Kconfig PANELATOR_WASM_PROFILE, off by default). */
#ifndef WH_PROFILE
#define WH_PROFILE 0
#endif

static const wh_platform_t* s_platform = NULL;

const wh_platform_t* wh_platform(void) {
  return s_platform;
}

static void* wamr_malloc(unsigned int size) {
  return s_platform->alloc(s_platform->ctx, size);
}

static void* wamr_realloc(void* pointer, unsigned int size) {
  return s_platform->realloc(s_platform->ctx, pointer, size);
}

static void wamr_free(void* pointer) {
  s_platform->free(s_platform->ctx, pointer);
}

bool wh_start(const wh_platform_t* platform) {
  s_platform = platform;
  RuntimeInitArgs args;
  memset(&args, 0, sizeof args);
  args.mem_alloc_type = Alloc_With_Allocator;
  args.mem_alloc_option.allocator.malloc_func = (void*)wamr_malloc;
  args.mem_alloc_option.allocator.realloc_func = (void*)wamr_realloc;
  args.mem_alloc_option.allocator.free_func = (void*)wamr_free;
  if (!wasm_runtime_full_init(&args)) {
    return false;
  }
  if (!wh_register_imports()) {
    wasm_runtime_destroy();
    return false;
  }
  wasm_runtime_set_log_level(WASM_LOG_LEVEL_ERROR);
  return true;
}

void wh_stop(void) {
  wasm_runtime_destroy();
  s_platform = NULL;
}

const char* wh_wamr_version(void) {
  static char s_version[36];
  uint32_t part[3] = {0};
  wasm_runtime_get_version(&part[0], &part[1], &part[2]);
  size_t at = 0;
  for (size_t i = 0; i < 3U; i++) {
    char digits[10];
    size_t n = 0;
    uint32_t value = part[i];
    do {
      digits[n++] = (char)('0' + value % 10U);
      value /= 10U;
    } while (value != 0U);
    if (i > 0U) {
      s_version[at++] = '.';
    }
    while (n > 0U) {
      s_version[at++] = digits[--n];
    }
  }
  s_version[at] = '\0';
  return s_version;
}

const char* wh_error_token(wh_error_t error) {
  static const char* const k_tokens[] = {"ok",          "version", "import", "export", "start",  "memory",
                                         "declaration", "load",    "trap",   "budget", "missing"};
  return (int)error >= 0 && (size_t)error < sizeof k_tokens / sizeof k_tokens[0] ? k_tokens[error] : "load";
}

/* Runs in the alarm's context: asks WAMR to end the running instance, and nothing else. */
static void on_alarm(void* arg) {
  placement_t* placement = (placement_t*)arg;
  atomic_store(&placement->fired, true);
  wasm_runtime_terminate(placement->instance);
}

/* One call of an export under a time limit. */
static call_result_t call(placement_t* placement, const char* name, uint32_t limit_us, wasm_val_t* argument, wasm_val_t* result) {
  wasm_function_inst_t function = wasm_runtime_lookup_function(placement->instance, name);
  if (function == NULL) {
    return CALL_TRAP;
  }
  atomic_store(&placement->fired, false);
  /* A call with no way to end it is not made. */
  if (!s_platform->alarm_arm(s_platform->ctx, limit_us, on_alarm, placement)) {
    return CALL_TRAP;
  }
  const bool ok =
      wasm_runtime_call_wasm_a(placement->env, function, result != NULL ? 1U : 0U, result, argument != NULL ? 1U : 0U, argument);
  s_platform->alarm_cancel(s_platform->ctx);
  if (atomic_load(&placement->fired)) {
    return CALL_OVERRUN;
  }
  return ok ? CALL_OK : CALL_TRAP;
}

static void drop_instance(placement_t* placement) {
  if (placement->env != NULL) {
    wasm_runtime_destroy_exec_env(placement->env);
    placement->env = NULL;
  }
  if (placement->instance != NULL) {
    wasm_runtime_deinstantiate(placement->instance);
    placement->instance = NULL;
  }
}

static wh_error_t make_instance(placement_t* placement) {
  char error[ERROR_BYTES];
  const InstantiationArgs args = {.default_stack_size = WASM_STACK_BYTES, .host_managed_heap_size = 0, .max_memory_pages = WH_MAX_PAGES};
  placement->instance = wasm_runtime_instantiate_ex(placement->module, &args, error, sizeof error);
  if (placement->instance == NULL) {
    return WH_ERR_LOAD;
  }
  placement->env = wasm_runtime_create_exec_env(placement->instance, WASM_STACK_BYTES);
  if (placement->env == NULL) {
    return WH_ERR_LOAD;
  }
  uint8_t* const floor = s_platform->stack_floor(s_platform->ctx);
  if (floor != NULL) {
    wasm_runtime_set_native_stack_boundary(placement->env, floor);
  }
  wasm_runtime_set_user_data(placement->env, &placement->state);
  return WH_OK;
}

static void end_placement(placement_t* placement, wh_error_t error) {
  placement->error = error;
  drop_instance(placement);
}

static uint32_t limit_of(const wh_scene_t* scene, uint32_t budget_us) {
  return scene->options.conformance ? WH_GUARD_US : budget_us;
}

/* A call of pn_init or pn_update: it draws into a copy of the layer, which becomes the layer when the call returns in
 * time. An interrupted instance is destroyed here and never called again. The copy is made by the call's first drawing
 * import, and not at all when that is a fill, which writes every pixel (spec 191 AC-16); a call that draws nothing
 * leaves the layer as it was. Image imports that together write one rectangle make the copy of the pixels outside it
 * only, when the call returns in time. */
static void lazy_to(const placement_t* placement, pc_layer_t* layer) {
  layer->lazy = placement->lazy;
  layer->lazy_color = placement->lazy_color;
  layer->lazy_y0 = placement->lazy_y0;
  layer->lazy_y1 = placement->lazy_y1;
}

static call_result_t draw_call(placement_t* placement, const char* name, uint32_t limit_us, wasm_val_t* argument) {
  placement->state.copy_us = 0;
  memset(placement->state.host_us, 0, sizeof placement->state.host_us);
  placement->state.layer.width = placement->content_width;
  placement->state.layer.height = placement->content_height;
  placement->state.layer.pixels = placement->scratch;
  placement->state.motion = placement->motion;
  placement->state.resized = false;
  placement->state.resized_scratch = NULL;
  /* The call's layer starts as the committed one, whose copy the imports make when they need it: so does its record
   * of the rows a fill has not written. */
  lazy_to(placement, &placement->state.layer);
  placement->state.stale_from = placement->committed;
  placement->state.deferred = false;
  const call_result_t result = call(placement, name, limit_us, argument, NULL);
  if (result == CALL_OK) {
    wh_finish_layer(&placement->state);
  }
  if (result == CALL_OK) {
    placement->motion = placement->state.motion;
  }
  if (result == CALL_OK && placement->state.stale_from == NULL) {
    if (placement->state.resized) {
      s_platform->free(s_platform->ctx, placement->committed);
      s_platform->free(s_platform->ctx, placement->scratch);
      placement->scratch = placement->state.resized_scratch;
      placement->content_width = placement->state.layer.width;
      placement->content_height = placement->state.layer.height;
    } else {
      placement->scratch = placement->committed;
    }
    placement->committed = placement->state.layer.pixels;
    placement->lazy = placement->state.layer.lazy;
    placement->lazy_color = placement->state.layer.lazy_color;
    placement->lazy_y0 = placement->state.layer.lazy_y0;
    placement->lazy_y1 = placement->state.layer.lazy_y1;
  }
  if (result != CALL_OK && placement->state.resized) {
    s_platform->free(s_platform->ctx, placement->state.layer.pixels);
    s_platform->free(s_platform->ctx, placement->state.resized_scratch);
  }
  placement->state.resized = false;
  placement->state.resized_scratch = NULL;
  placement->state.layer.width = placement->content_width;
  placement->state.layer.height = placement->content_height;
  placement->state.motion = placement->motion;
  placement->state.stale_from = NULL;
  placement->state.deferred = false;
  placement->copy_us = placement->state.copy_us;
  placement->state.layer.pixels = placement->committed;
  lazy_to(placement, &placement->state.layer);
  return result;
}

static bool run_init(const wh_scene_t* scene, placement_t* placement) {
  const call_result_t result = draw_call(placement, "pn_init", limit_of(scene, scene->options.init_budget_us), NULL);
  if (result != CALL_OK) {
    end_placement(placement, result == CALL_OVERRUN ? WH_ERR_BUDGET : WH_ERR_TRAP);
  }
  return result == CALL_OK;
}

static wh_error_t declaration(const wh_scene_t* scene, placement_t* placement, const char* name, uint32_t* value) {
  wasm_val_t result;
  memset(&result, 0, sizeof result);
  const call_result_t outcome = call(placement, name, limit_of(scene, scene->options.init_budget_us), NULL, &result);
  if (outcome != CALL_OK) {
    return outcome == CALL_OVERRUN ? WH_ERR_BUDGET : WH_ERR_TRAP;
  }
  *value = (uint32_t)result.of.i32;
  return WH_OK;
}

static wh_error_t declarations(const wh_scene_t* scene, placement_t* placement) {
  uint32_t value = 0;
  wh_error_t error = declaration(scene, placement, "pn_abi_version", &value);
  if (error != WH_OK) {
    return error;
  }
  /* The same major (0) and a minor of at most 2. */
  if ((value >> 16U) != 0U || (value & 0xFFFFU) > 2U) {
    return WH_ERR_VERSION;
  }
  placement->state.abi = value;
  error = declaration(scene, placement, "pn_update_hz", &value);
  if (error != WH_OK) {
    return error;
  }
  if (value > 60U) {
    return WH_ERR_DECLARATION;
  }
  placement->hz = value;
  static const char* const k_sides[] = {"pn_width", "pn_height"};
  for (size_t i = 0; i < 2U; i++) {
    error = declaration(scene, placement, k_sides[i], &value);
    if (error != WH_OK) {
      return error;
    }
    if (value < 1U || value > PC_LAYER_MAX_SIDE) {
      return WH_ERR_DECLARATION;
    }
  }
  placement->import_name = wh_later_import(placement->module, placement->state.abi);
  return placement->import_name == NULL ? WH_OK : WH_ERR_IMPORT;
}

static wh_error_t load(const wh_scene_t* scene, placement_t* placement) {
  const wh_placement_def_t* def = placement->def;
  if (def->module == NULL || def->module_len == 0U || def->module_len > UINT32_MAX) {
    return WH_ERR_LOAD;
  }
  placement->code = s_platform->alloc(s_platform->ctx, def->module_len);
  if (placement->code == NULL) {
    return WH_ERR_LOAD;
  }
  memcpy(placement->code, def->module, def->module_len);
  char error[ERROR_BYTES];
  placement->module = wasm_runtime_load(placement->code, (uint32_t)def->module_len, error, sizeof error);
  if (placement->module == NULL) {
    return WH_ERR_LOAD;
  }
  wh_error_t refused = wh_check_module(placement->module, def->module, def->module_len);
  if (refused == WH_OK) {
    refused = make_instance(placement);
  }
  if (refused == WH_OK) {
    refused = declarations(scene, placement);
  }
  return refused;
}

static bool make_layer(placement_t* placement) {
  const wh_placement_def_t* def = placement->def;
  if (def->width < 1U || def->width > PC_LAYER_MAX_SIDE || def->height < 1U || def->height > PC_LAYER_MAX_SIDE) {
    return false;
  }
  placement->state.window_width = def->width;
  placement->state.window_height = def->height;
  placement->content_width = def->width;
  placement->content_height = def->height;
  placement->state.layer.width = def->width;
  placement->state.layer.height = def->height;
  pc_motion_init(&placement->motion);
  const size_t bytes = pc_layer_bytes(&placement->state.layer);
  placement->committed = s_platform->alloc(s_platform->ctx, bytes);
  placement->scratch = s_platform->alloc(s_platform->ctx, bytes);
  if (placement->committed == NULL || placement->scratch == NULL) {
    return false;
  }
  memset(placement->committed, 0, bytes);
  placement->state.layer.pixels = placement->committed;
  return true;
}

bool wh_scene_config_too_deep(const wh_scene_def_t* def, size_t* index) {
  for (size_t i = 0; i < def->count && i < WH_MAX_PLACEMENTS; i++) {
    if (pc_config_too_deep(def->placements[i].config, def->placements[i].config_len)) {
      if (index != NULL) {
        *index = i;
      }
      return true;
    }
  }
  return false;
}

wh_scene_t* wh_scene_create(const wh_scene_def_t* def, const wh_scene_options_t* options) {
  if (s_platform == NULL || def->count > WH_MAX_PLACEMENTS || wh_scene_config_too_deep(def, NULL)) {
    return NULL;
  }
  wh_scene_t* scene = s_platform->alloc(s_platform->ctx, sizeof *scene);
  if (scene == NULL) {
    return NULL;
  }
  memset(scene, 0, sizeof *scene);
  scene->options = *options;
  scene->count = def->count;
  int32_t z[WH_MAX_PLACEMENTS] = {0};
  for (size_t i = 0; i < def->count; i++) {
    placement_t* placement = &scene->placements[i];
    const wh_placement_def_t* source = &def->placements[i];
    placement->def = source;
    placement->state.assets = def->assets;
    placement->state.asset_count = def->asset_count;
    placement->state.config = source->config;
    placement->state.config_len = source->config_len;
    placement->state.conformance = options->conformance;
    placement->state.unix_ms = options->start_unix_ms;
    placement->state.utc_offset_s = options->utc_offset_s;
    placement->state.random = source->seed;
    z[i] = source->z;
    const wh_error_t error = source->missing ? WH_ERR_MISSING : (make_layer(placement) ? load(scene, placement) : WH_ERR_LOAD);
    if (error != WH_OK) {
      end_placement(placement, error);
    }
  }
  pc_z_order(z, def->count, scene->order);
  /* Every module is loaded before any pn_init, which is then called in table order. */
  for (size_t i = 0; i < def->count; i++) {
    if (scene->placements[i].error == WH_OK) {
      (void)run_init(scene, &scene->placements[i]);
    }
  }
  return scene;
}

void wh_scene_set_assets(wh_scene_t* scene, const pc_asset_t* assets, size_t count) {
  if (scene == NULL) {
    return;
  }
  for (size_t i = 0; i < scene->count; i++) {
    scene->placements[i].state.assets = assets;
    scene->placements[i].state.asset_count = count;
  }
}

void wh_scene_destroy(wh_scene_t* scene) {
  if (scene == NULL) {
    return;
  }
  for (size_t i = 0; i < scene->count; i++) {
    placement_t* placement = &scene->placements[i];
    drop_instance(placement);
    if (placement->module != NULL) {
      wasm_runtime_unload(placement->module);
    }
    s_platform->free(s_platform->ctx, placement->code);
    s_platform->free(s_platform->ctx, placement->committed);
    s_platform->free(s_platform->ctx, placement->scratch);
  }
  s_platform->free(s_platform->ctx, scene);
}

/* One due update; the placement's error, when it gets one, is reported by the caller. */
static void update(wh_scene_t* scene, placement_t* placement, uint64_t tick) {
  placement->state.tick = tick;
  if (placement->instance == NULL) {
    /* The fresh instance after an overrun: pn_init before its first update. */
    const wh_error_t error = make_instance(placement);
    if (error != WH_OK) {
      end_placement(placement, error);
      return;
    }
    if (!run_init(scene, placement)) {
      return;
    }
  }
  wasm_val_t argument;
  memset(&argument, 0, sizeof argument);
  argument.kind = WASM_I64;
  argument.of.i64 = (int64_t)tick;
  const uint64_t started = s_platform->monotonic_us(s_platform->ctx);
  const call_result_t result = draw_call(placement, "pn_update", limit_of(scene, scene->options.update_budget_us), &argument);
  if (result == CALL_OK) {
    /* Timing only observes the call after it returned; the alarm above still bounds it. */
    const uint64_t elapsed = s_platform->monotonic_us(s_platform->ctx) - started;
    const uint32_t us = elapsed > UINT32_MAX ? UINT32_MAX : (uint32_t)elapsed;
    placement->calls++;
    placement->interval_n++;
    placement->sum_us += us;
    placement->max_us = us > placement->max_us ? us : placement->max_us;
    placement->copy_sum_us += placement->copy_us;
    for (size_t g = 0; g < WH_HOST_GROUPS; g++) {
      placement->host_sum_us[g] += placement->state.host_us[g];
    }
  }
  if (result == CALL_TRAP) {
    end_placement(placement, WH_ERR_TRAP);
  } else if (result == CALL_OVERRUN) {
    if (scene->options.conformance) {
      end_placement(placement, WH_ERR_BUDGET);
    } else {
      placement->overruns++;
      drop_instance(placement);
    }
  }
}

void wh_scene_step(wh_scene_t* scene, uint64_t tick) {
  scene->tick = tick;
  for (size_t i = 0; i < scene->count; i++) {
    const size_t index = scene->order[i];
    placement_t* placement = &scene->placements[index];
    if (placement->error != WH_OK || !pc_due(placement->hz, tick, placement->last)) {
      continue;
    }
    placement->last = (pc_last_run_t){.has_run = true, .tick = tick};
    placement->state.unix_ms = scene->options.start_unix_ms + (int64_t)(tick * 1000U / 60U);
    update(scene, placement, tick);
    if (placement->error != WH_OK && scene->options.on_error != NULL) {
      scene->options.on_error(scene->options.ctx, index, tick);
    }
  }
}

void wh_scene_compose(wh_scene_t* scene, pc_fb_t* fb) {
  pc_compose_clear(fb);
  for (size_t i = 0; i < scene->count; i++) {
    placement_t* placement = &scene->placements[scene->order[i]];
    if (placement->error != WH_OK) {
      continue;
    }
    const pc_compose_layer_t layer = {
        .rgba = placement->committed,
        .width = placement->def->width,
        .height = placement->def->height,
        .x = placement->def->x,
        .y = placement->def->y,
        .opacity = (uint8_t)pc_div255((uint32_t)placement->def->opacity * pc_motion_level(&placement->motion, scene->tick) + 127U),
        .content_width = placement->content_width,
        .content_height = placement->content_height,
        .px = pc_scroll_position(&placement->motion.x, placement->content_width, scene->tick),
        .py = pc_scroll_position(&placement->motion.y, placement->content_height, scene->tick),
        .lazy = placement->lazy,
        .lazy_color = placement->lazy_color,
        .lazy_y0 = placement->lazy_y0,
        .lazy_y1 = placement->lazy_y1};
#if WH_PROFILE
    /* The profile's time per layer (spec 191 AC-16): two clock reads a layer, in profiling builds only. */
    const uint64_t started = s_platform->monotonic_us(s_platform->ctx);
    pc_compose_layer(fb, &layer);
    placement->compose_sum_us += s_platform->monotonic_us(s_platform->ctx) - started;
    placement->compose_n++;
#else
    pc_compose_layer(fb, &layer);
#endif
  }
}

size_t wh_scene_count(const wh_scene_t* scene) {
  return scene->count;
}

wh_placement_state_t wh_scene_state(const wh_scene_t* scene, size_t index) {
  if (index >= scene->count) {
    return (wh_placement_state_t){.error = WH_ERR_LOAD};
  }
  const placement_t* placement = &scene->placements[index];
  return (wh_placement_state_t){.error = placement->error,
                                .hz = placement->hz,
                                .overruns = placement->overruns,
                                .calls = placement->calls,
                                .import_name = placement->import_name};
}

wh_call_interval_t wh_scene_take_interval(wh_scene_t* scene, size_t index) {
  if (index >= scene->count) {
    return (wh_call_interval_t){0};
  }
  placement_t* placement = &scene->placements[index];
  wh_call_interval_t interval = {
      .count = placement->interval_n, .sum_us = placement->sum_us, .max_us = placement->max_us, .copy_sum_us = placement->copy_sum_us};
  memcpy(interval.host_sum_us, placement->host_sum_us, sizeof interval.host_sum_us);
  interval.compose_sum_us = placement->compose_sum_us;
  interval.compose_n = placement->compose_n;
  memset(placement->host_sum_us, 0, sizeof placement->host_sum_us);
  placement->compose_sum_us = 0;
  placement->compose_n = 0;
  placement->copy_sum_us = 0;
  placement->sum_us = 0;
  placement->interval_n = 0;
  placement->max_us = 0;
  return interval;
}

const uint8_t* wh_scene_layer(wh_scene_t* scene, size_t index) {
  if (index >= scene->count) {
    return NULL;
  }
  /* Every row written out, so that the bytes are the layer's (rows a fill left are written now; nothing changes). */
  placement_t* placement = &scene->placements[index];
  pc_layer_t layer = {.width = placement->content_width, .height = placement->content_height, .pixels = placement->committed};
  lazy_to(placement, &layer);
  pc_layer_materialize(&layer);
  placement->lazy = false;
  return placement->committed;
}
