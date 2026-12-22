/* The nineteen imports of widget ABI 0.2. Every pointer and length from a module goes through memory_at before
 * anything else the import does; WAMR's own pointer checks, whose rules differ, are not used. */
#include <string.h>

#include "pc_text.h"
#include "wh_internal.h"
#include "wh_range.h"

static wh_call_state_t* state_of(wasm_exec_env_t env) {
  return (wh_call_state_t*)wasm_runtime_get_user_data(env);
}

/* The host's address of the module's n bytes at ptr; NULL, with the trap set, when they are not inside its memory.
 * An empty range at the very end gives a valid pointer that must not be read. */
static uint8_t* memory_at(wasm_exec_env_t env, int32_t ptr, int32_t n) {
  static uint8_t empty;
  wasm_module_inst_t instance = wasm_runtime_get_module_inst(env);
  wasm_memory_inst_t memory = wasm_runtime_get_default_memory(instance);
  uint64_t size = 0;
  uint8_t* base = NULL;
  if (memory != NULL) {
    size = wasm_memory_get_cur_page_count(memory) * wasm_memory_get_bytes_per_page(memory);
    base = (uint8_t*)wasm_memory_get_base_address(memory);
  }
  if (!wh_range_ok(ptr, n, size)) {
    wasm_runtime_set_exception(instance, "out of bounds memory access");
    return NULL;
  }
  return base == NULL || n == 0 ? &empty : base + (uint32_t)ptr;
}

/* The profile's clock around an import: what the import's work took is added to its group (spec 191 AC-16). It reads
 * the clock only; the call's budget is the alarm's, which this does not touch. It costs frame time, so it is built only
 * with WH_PROFILE (Kconfig PANELATOR_WASM_PROFILE, off by default; no run that judges a mode has it on). Without it the
 * profile's fields stay 0. */
#ifndef WH_PROFILE
#define WH_PROFILE 0
#endif

static uint64_t timed_start(void) {
#if WH_PROFILE
  return wh_platform()->monotonic_us(wh_platform()->ctx);
#else
  return 0;
#endif
}

static uint64_t timed_since(uint64_t started) {
#if WH_PROFILE
  return wh_platform()->monotonic_us(wh_platform()->ctx) - started;
#else
  (void)started;
  return 0;
#endif
}

static void timed_end(wasm_exec_env_t env, size_t group, uint64_t started) {
#if WH_PROFILE
  state_of(env)->host_us[group] += timed_since(started);
#else
  (void)env;
  (void)group;
  (void)started;
#endif
}

/* Copies the layer as composed onto the pixels the call has not drawn yet: all of them, or, when image imports drew
 * into state->area without the copy, the pixels outside it. Timed as the profile's copy. */
static void copy_stale(wh_call_state_t* state) {
  const uint64_t started = timed_start();
  if (state->deferred) {
    pc_layer_copy_outside(&state->layer, state->stale_from, state->area);
  } else if (state->layer.lazy) {
    /* Only the rows the composed layer holds: the others are its fill colour, which the copy's record says too. */
    const size_t row = (size_t)state->layer.width * PC_LAYER_BYTES_PER_LED;
    if (state->layer.lazy_y0 < state->layer.lazy_y1) {
      memcpy(state->layer.pixels + state->layer.lazy_y0 * row, state->stale_from + state->layer.lazy_y0 * row,
             (size_t)(state->layer.lazy_y1 - state->layer.lazy_y0) * row);
    }
  } else {
    memcpy(state->layer.pixels, state->stale_from, pc_layer_bytes(&state->layer));
  }
  state->copy_us += timed_since(started);
  state->stale_from = NULL;
  state->deferred = false;
}

/* The layer a drawing import writes. Its first in a call makes it a copy of the layer as composed, unless the import
 * writes every pixel itself (covers_all), when the copy would be overwritten. */
static pc_layer_t* layer_for(wasm_exec_env_t env, bool covers_all) {
  wh_call_state_t* state = state_of(env);
  if (state->stale_from != NULL) {
    if (covers_all) {
      state->stale_from = NULL;
      state->deferred = false;
    } else {
      copy_stale(state);
    }
  }
  return &state->layer;
}

void wh_finish_layer(wh_call_state_t* state) {
  if (state->stale_from != NULL && state->deferred) {
    copy_stale(state);
  }
}

static int32_t pn_layer_width(wasm_exec_env_t env) {
  return (int32_t)state_of(env)->window_width;
}

static int32_t pn_layer_height(wasm_exec_env_t env) {
  return (int32_t)state_of(env)->window_height;
}

static void pn_draw_fill(wasm_exec_env_t env, int32_t color) {
  pc_layer_t* layer = layer_for(env, true);
  const uint64_t started = timed_start();
  pc_layer_fill(layer, (uint32_t)color);
  timed_end(env, WH_HOST_DRAW, started);
}

static void pn_draw_pixel(wasm_exec_env_t env, int32_t x, int32_t y, int32_t color) {
  pc_layer_t* layer = layer_for(env, false);
  const uint64_t started = timed_start();
  pc_layer_pixel(layer, x, y, (uint32_t)color);
  timed_end(env, WH_HOST_DRAW, started);
}

static void pn_draw_line(wasm_exec_env_t env, int32_t x0, int32_t y0, int32_t x1, int32_t y1, int32_t color) {
  pc_layer_t* layer = layer_for(env, false);
  const uint64_t started = timed_start();
  pc_layer_line(layer, x0, y0, x1, y1, (uint32_t)color);
  timed_end(env, WH_HOST_DRAW, started);
}

static void pn_draw_rect(wasm_exec_env_t env, int32_t x, int32_t y, int32_t w, int32_t h, int32_t color, int32_t filled) {
  pc_layer_t* layer = layer_for(env, false);
  const uint64_t started = timed_start();
  pc_layer_rect(layer, x, y, w, h, (uint32_t)color, filled != 0);
  timed_end(env, WH_HOST_DRAW, started);
}

static void pn_draw_circle(wasm_exec_env_t env, int32_t cx, int32_t cy, int32_t r, int32_t color, int32_t filled) {
  pc_layer_t* layer = layer_for(env, false);
  const uint64_t started = timed_start();
  pc_layer_circle(layer, cx, cy, r, (uint32_t)color, filled != 0);
  timed_end(env, WH_HOST_DRAW, started);
}

// NOLINTNEXTLINE(bugprone-easily-swappable-parameters): the import's signature
static int32_t pn_draw_text(wasm_exec_env_t env, int32_t font, int32_t x, int32_t y, int32_t ptr, int32_t len, int32_t color) {
  const uint8_t* text = memory_at(env, ptr, len);
  if (text == NULL) {
    return 0;
  }
  if (state_of(env)->abi < 2U && (font == 3 || font == 4)) {
    return -1;
  }
  pc_layer_t* layer = layer_for(env, false);
  const uint64_t started = timed_start();
  const int32_t width = pc_text(layer, font, x, y, text, (size_t)len, (uint32_t)color);
  timed_end(env, WH_HOST_TEXT, started);
  return width;
}

// NOLINTNEXTLINE(bugprone-easily-swappable-parameters): the import's signature
static int32_t pn_text_width(wasm_exec_env_t env, int32_t font, int32_t ptr, int32_t len) {
  const uint8_t* text = memory_at(env, ptr, len);
  if (text == NULL) {
    return 0;
  }
  if (state_of(env)->abi < 2U && (font == 3 || font == 4)) {
    return -1;
  }
  const uint64_t started = timed_start();
  const int32_t width = pc_text(NULL, font, 0, 0, text, (size_t)len, 0);
  timed_end(env, WH_HOST_TEXT, started);
  return width;
}

static int32_t pn_font_height(wasm_exec_env_t env, int32_t font) {
  return state_of(env)->abi < 2U && (font == 3 || font == 4) ? -1 : pc_font_height(font);
}

// NOLINTNEXTLINE(bugprone-easily-swappable-parameters): the import's signature
static int32_t pn_draw_image(wasm_exec_env_t env, int32_t name_ptr, int32_t name_len, int32_t frame, int32_t x, int32_t y) {
  const uint8_t* name = memory_at(env, name_ptr, name_len);
  if (name == NULL) {
    return 0;
  }
  wh_call_state_t* state = state_of(env);
  const pc_asset_t* asset = pc_asset_find(state->assets, state->asset_count, name, (size_t)name_len);
  /* Before the call's copy is made, an image that writes one rectangle, or one that with the images before it makes
   * one rectangle, is drawn without it: what it writes would overwrite the copy there (spec 191 AC-16). */
  pc_layer_area_t area;
  /* The copy outside the area needs the composed layer with every row written, so a layer with rows a fill left (spec
   * 191 AC-16) is copied as usual, which copies only its written rows. */
  if (state->stale_from != NULL && !state->layer.lazy && pc_layer_image_area(&state->layer, asset, frame, x, y, &area)) {
    if (!state->deferred) {
      state->deferred = true;
      state->area = area;
    } else if (!pc_layer_area_merge(&state->area, area)) {
      copy_stale(state);
    }
  }
  pc_layer_t* layer = state->stale_from != NULL && !state->deferred ? layer_for(env, false) : &state->layer;
  const uint64_t started = timed_start();
  const int32_t drawn = pc_layer_image(layer, asset, frame, x, y);
  timed_end(env, WH_HOST_IMAGE, started);
  return drawn;
}

static int32_t pn_config_len(wasm_exec_env_t env) {
  return (int32_t)state_of(env)->config_len;
}

static int32_t pn_config_read(wasm_exec_env_t env, int32_t ptr, int32_t cap) {
  if (cap < 0) {
    return 0; /* names no buffer */
  }
  uint8_t* buffer = memory_at(env, ptr, cap);
  if (buffer == NULL) {
    return 0;
  }
  const wh_call_state_t* state = state_of(env);
  const size_t count = (size_t)cap < state->config_len ? (size_t)cap : state->config_len;
  if (count > 0U) {
    memcpy(buffer, state->config, count);
  }
  return (int32_t)count;
}

static int64_t pn_time_unix_ms(wasm_exec_env_t env) {
  const wh_call_state_t* state = state_of(env);
  return state->conformance ? state->unix_ms : wh_platform()->unix_ms(wh_platform()->ctx);
}

static int32_t pn_time_utc_offset_s(wasm_exec_env_t env) {
  const wh_call_state_t* state = state_of(env);
  return state->conformance ? state->utc_offset_s : wh_platform()->utc_offset_s(wh_platform()->ctx);
}

static int32_t pn_random_u32(wasm_exec_env_t env) {
  wh_call_state_t* state = state_of(env);
  if (!state->conformance) {
    return (int32_t)wh_platform()->random_u32(wh_platform()->ctx);
  }
  uint32_t x = state->random;
  x ^= x << 13U;
  x ^= x >> 17U;
  x ^= x << 5U;
  state->random = x;
  return (int32_t)x;
}

// NOLINTNEXTLINE(bugprone-easily-swappable-parameters): the import's width then height
static int32_t pn_layer_content(wasm_exec_env_t env, int32_t width, int32_t height) {
  wh_call_state_t* state = state_of(env);
  if (!pc_content_size(state->window_width, state->window_height, width, height)) {
    return -1;
  }
  const wh_platform_t* platform = wh_platform();
  const size_t bytes = (size_t)width * (size_t)height * PC_LAYER_BYTES_PER_LED;
  uint8_t* pixels = platform->alloc(platform->ctx, bytes);
  uint8_t* scratch = pixels == NULL ? NULL : platform->alloc(platform->ctx, bytes);
  if (pixels == NULL || scratch == NULL) {
    platform->free(platform->ctx, pixels);
    platform->free(platform->ctx, scratch);
    return -1;
  }
  if (state->resized) {
    platform->free(platform->ctx, state->layer.pixels);
    platform->free(platform->ctx, state->resized_scratch);
  }
  state->resized = true;
  state->resized_scratch = scratch;
  state->layer = (pc_layer_t){.width = (uint32_t)width, .height = (uint32_t)height, .pixels = pixels};
  pc_layer_fill(&state->layer, 0); /* transparent lazy rows; no boot or per-draw font allocation */
  pc_motion_reset_scroll(&state->motion);
  state->stale_from = NULL;
  state->deferred = false;
  return 0;
}

// NOLINTNEXTLINE(bugprone-easily-swappable-parameters): the import's x then y
static void pn_layer_scroll(wasm_exec_env_t env, int32_t vx, int32_t vy) {
  wh_call_state_t* state = state_of(env);
  pc_motion_scroll(&state->motion, vx, vy, state->layer.width, state->layer.height, state->tick);
}

// NOLINTNEXTLINE(bugprone-easily-swappable-parameters): the import's level then duration
static void pn_layer_fade(wasm_exec_env_t env, int32_t level, int32_t ticks) {
  wh_call_state_t* state = state_of(env);
  pc_motion_fade(&state->motion, level, ticks, state->tick);
}

/* The registration table: name, function, WAMR signature (i is i32, I is i64). WAMR keeps and sorts it. */
/* Releases of clang-format 18 lay this one macro out differently. */
/* clang-format off */
#define IMPORT(name, signature) {#name, (void*)pn_##name, signature, NULL}
/* clang-format on */
static NativeSymbol s_imports[] = {
    IMPORT(layer_width, "()i"),     IMPORT(layer_height, "()i"),   IMPORT(draw_fill, "(i)"),         IMPORT(draw_pixel, "(iii)"),
    IMPORT(draw_line, "(iiiii)"),   IMPORT(draw_rect, "(iiiiii)"), IMPORT(draw_circle, "(iiiii)"),   IMPORT(draw_text, "(iiiiii)i"),
    IMPORT(text_width, "(iii)i"),   IMPORT(font_height, "(i)i"),   IMPORT(draw_image, "(iiiii)i"),   IMPORT(config_len, "()i"),
    IMPORT(config_read, "(ii)i"),   IMPORT(time_unix_ms, "()I"),   IMPORT(time_utc_offset_s, "()i"), IMPORT(random_u32, "()i"),
    IMPORT(layer_content, "(ii)i"), IMPORT(layer_scroll, "(ii)"),  IMPORT(layer_fade, "(ii)"),
};
#define IMPORT_COUNT (sizeof s_imports / sizeof s_imports[0])

bool wh_register_imports(void) {
  return wasm_runtime_register_natives("panelator", s_imports, IMPORT_COUNT);
}

/* "(ii)i" against a function type. */
static bool signature_matches(wasm_func_type_t type, const char* signature) {
  char expected[16];
  size_t at = 0;
  for (const char* c = signature; *c != '\0' && at + 1U < sizeof expected; c++) {
    if (*c == ')') {
      expected[at++] = ':';
    } else if (*c != '(') {
      expected[at++] = *c;
    }
  }
  expected[at] = '\0';
  return wh_signature_is(type, expected);
}

/* Whether an import of this name and type is in the table. */
bool wh_import_known(const char* name, wasm_func_type_t type) {
  for (size_t i = 0; i < IMPORT_COUNT; i++) {
    if (strcmp(s_imports[i].symbol, name) == 0) {
      return signature_matches(type, s_imports[i].signature);
    }
  }
  return false;
}
