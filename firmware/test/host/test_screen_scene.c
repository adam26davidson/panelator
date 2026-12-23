/* Host tests of a screen as a scene and of the compositor (spec 224 AC-7, AC-8, AC-11, AC-15, AC-16). */
#include <stdio.h>
#include <string.h>

#include "fixture_tables.h"
#include "golden_generated.h"
#include "host_platform.h"
#include "pc_cbor_msg.h"
#include "pc_lines.h"
#include "pc_sha256.h"
#include "pn_tables.h"
#include "unity.h"
#include "wh_screen.h"

void setUp(void) {
}
void tearDown(void) {
}

static const pn_blob_t* module_named(const char* name) {
  for (size_t i = 0; i < pn_module_count; i++) {
    if (strcmp(pn_modules[i].name, name) == 0) {
      return &pn_modules[i];
    }
  }
  TEST_FAIL_MESSAGE(name);
  return NULL;
}

static pc_text_t text_of(const char* s) {
  return (pc_text_t){s, strlen(s)};
}

static pc_screen_t clock_screen(uint16_t width, uint16_t height) {
  pc_screen_t screen = {.panel_width = width, .panel_height = height, .count = 1};
  screen.placements[0] = (pc_placement_t){.id = text_of("clock"),
                                          .widget_namespace = text_of("panelator"),
                                          .widget_name = text_of("clock"),
                                          .widget_version = text_of("0.1.0"),
                                          .width = width,
                                          .height = height,
                                          .config = text_of("{}")};
  return screen;
}

static const wh_scene_table_t* conformance_scene(const char* name) {
  for (size_t i = 0; i < pn_conformance_count; i++) {
    if (strcmp(pn_conformance_scenes[i].name, name) == 0) {
      return &pn_conformance_scenes[i];
    }
  }
  TEST_FAIL_MESSAGE(name);
  return NULL;
}

/* The built-in table comes from the manifest. */
static void the_clock_and_the_image_widget_are_in_the_table(void) {
  TEST_ASSERT_EQUAL_size_t(2, pn_builtin_count);
  TEST_ASSERT_EQUAL_STRING("panelator", pn_builtins[0].widget_namespace);
  TEST_ASSERT_EQUAL_STRING("clock", pn_builtins[0].name);
  TEST_ASSERT_EQUAL_STRING("panelator", pn_builtins[1].widget_namespace);
  TEST_ASSERT_EQUAL_STRING("image", pn_builtins[1].name);
}

/* AC-16 (b): a screen of the clock gives the golden frames of clock-default. */
static void a_clock_screen_gives_the_golden_frames(void) {
  const wh_scene_table_t* suite = conformance_scene("clock-default");
  const pc_screen_t screen = clock_screen((uint16_t)suite->panel_width, (uint16_t)suite->panel_height);
  static wh_screen_scene_t built;
  wh_screen_build(&screen, pn_builtins, pn_builtin_count, &built);
  built.placements[0].seed = suite->def.placements[0].seed;
  const wh_scene_options_t options = {.conformance = true, .start_unix_ms = suite->start_unix_ms, .utc_offset_s = suite->utc_offset_s};
  wh_scene_t* scene = wh_scene_create(&built.def, &options);
  TEST_ASSERT_NOT_NULL(scene);
  pc_fb_t fb;
  TEST_ASSERT_TRUE(pc_fb_alloc(&fb, suite->panel_width, suite->panel_height));
  uint64_t tick = 0;
  size_t matched = 0;
  for (size_t captured = 0; captured < suite->tick_count; captured++) {
    for (; tick <= suite->ticks[captured]; tick++) {
      wh_scene_step(scene, tick);
      wh_scene_compose(scene, &fb);
    }
    char hex[PC_SHA256_HEX];
    pc_sha256_hex(fb.pixels, (size_t)fb.width * fb.height * PC_FB_BYTES_PER_LED, hex);
    char line[256];
    TEST_ASSERT_GREATER_THAN_INT(0, pc_format_frame(line, sizeof line, "clock-default", suite->ticks[captured], hex));
    bool found = false;
    for (size_t g = 0; g < sizeof k_golden_lines / sizeof k_golden_lines[0]; g++) {
      found = found || strcmp(k_golden_lines[g], line) == 0;
    }
    TEST_ASSERT_TRUE_MESSAGE(found, line);
    matched++;
  }
  TEST_ASSERT_EQUAL_size_t(suite->tick_count, matched);
  pc_fb_free(&fb);
  wh_scene_destroy(scene);
}

static const fx_push_t* push_named(const char* file) {
  for (size_t i = 0; i < fx_push_count; i++) {
    if (strcmp(fx_pushes[i].file, file) == 0) {
      return &fx_pushes[i];
    }
  }
  TEST_FAIL_MESSAGE(file);
  return NULL;
}

static pc_rgb_t expected_at(int x, int y) {
  const pc_rgb_t red = {255, 0, 0};
  const pc_rgb_t green = {0, 255, 0};
  const pc_rgb_t blue = {0, 0, 255};
  if (x >= 64 && y >= 32) {
    return blue; /* clock-2 and weather share z 1, and clock-2 is the later */
  }
  if (x >= 8 && x < 104 && y >= 4 && y < 36) {
    return green;
  }
  return red;
}

static wh_scene_t* scene_of_three(const wh_builtin_t* table, size_t count, wh_screen_scene_t* built) {
  static pc_screen_t screen;
  const fx_push_t* push = push_named("config-push-three-placements.cbor");
  TEST_ASSERT_EQUAL_INT(PC_MSG_OK, pc_msg_decode_config_push(push->bytes, push->length, &screen, NULL));
  wh_screen_build(&screen, table, count, built);
  const wh_scene_options_t options = {.init_budget_us = 100000U, .update_budget_us = 100000U};
  wh_scene_t* scene = wh_scene_create(&built->def, &options);
  TEST_ASSERT_NOT_NULL(scene);
  return scene;
}

/* AC-16 (c): every pixel shows the placement highest in z that covers it, the later of two with equal z. */
static void the_compositor_orders_by_z_and_then_message_order(void) {
  const pn_blob_t* red = module_named("fill-red");
  const pn_blob_t* green = module_named("fill-green");
  const pn_blob_t* blue = module_named("fill-blue");
  const wh_builtin_t table[] = {
      {"example", "gradient", "0.2.0", "fill-red", red->data, red->len},
      {"example", "weather-ticker", "0.3.1-beta.1", "fill-green", green->data, green->len},
      {"example", "digital-clock", "1.0.0", "fill-blue", blue->data, blue->len},
  };
  static wh_screen_scene_t built;
  wh_scene_t* scene = scene_of_three(table, 3, &built);
  pc_fb_t fb;
  TEST_ASSERT_TRUE(pc_fb_alloc(&fb, 128, 64));
  wh_scene_step(scene, 0);
  wh_scene_compose(scene, &fb);
  for (int y = 0; y < 64; y++) {
    for (int x = 0; x < 128; x++) {
      const pc_rgb_t got = pc_fb_get(&fb, x, y);
      const pc_rgb_t want = expected_at(x, y);
      TEST_ASSERT_TRUE_MESSAGE(got.r == want.r && got.g == want.g && got.b == want.b, "pixel");
    }
  }
  pc_fb_free(&fb);
  wh_scene_destroy(scene);
}

/* AC-16 (d): with an empty table every placement is missing and the frame is black. */
static void a_missing_widget_draws_nothing(void) {
  static wh_screen_scene_t built;
  wh_scene_t* scene = scene_of_three(NULL, 0, &built);
  TEST_ASSERT_EQUAL_size_t(3, wh_scene_count(scene));
  for (size_t i = 0; i < 3; i++) {
    TEST_ASSERT_EQUAL_STRING("missing", wh_error_token(wh_scene_state(scene, i).error));
  }
  TEST_ASSERT_EQUAL_STRING("digital-clock", built.def.placements[2].module_name);
  pc_fb_t fb;
  TEST_ASSERT_TRUE(pc_fb_alloc(&fb, 128, 64));
  wh_scene_step(scene, 0);
  wh_scene_compose(scene, &fb);
  for (size_t i = 0; i < (size_t)128 * 64 * PC_FB_BYTES_PER_LED; i++) {
    TEST_ASSERT_EQUAL_UINT8(0, fb.pixels[i]);
  }
  pc_fb_free(&fb);
  wh_scene_destroy(scene);
}

static bool lit(const pc_fb_t* fb) {
  for (size_t i = 0; i < (size_t)fb->width * fb->height * PC_FB_BYTES_PER_LED; i++) {
    if (fb->pixels[i] != 0U) {
      return true;
    }
  }
  return false;
}

/* The first byte of the composed frame, for telling two frames of an asset apart. */
static uint8_t drawn_after(wh_scene_t* scene, pc_fb_t* fb, uint64_t tick) {
  wh_scene_step(scene, tick);
  wh_scene_compose(scene, fb);
  return lit(fb) ? fb->pixels[0] | (uint8_t)(fb->pixels[1] << 1U) | (uint8_t)(fb->pixels[2] << 2U) : 0U;
}

/* Spec 376 AC-12, AC-13: a scene that names an asset it does not hold still runs; the table taken between two frames,
 * with no new scene, draws it by name, each frame of it, and drops it again. */
static void an_asset_table_changes_between_frames_without_a_new_scene(void) {
  const pn_blob_t* blit = module_named("blit-assets");
  const wh_builtin_t table[] = {{"example", "blit", "0.1.0", "blit-assets", blit->data, blit->len}};
  pc_screen_t screen = {.panel_width = 4, .panel_height = 4, .count = 1};
  screen.placements[0] = (pc_placement_t){.id = text_of("p"),
                                          .widget_namespace = text_of("example"),
                                          .widget_name = text_of("blit"),
                                          .widget_version = text_of("0.1.0"),
                                          .width = 4,
                                          .height = 4,
                                          .config = text_of("{}")};
  static wh_screen_scene_t built;
  wh_screen_build(&screen, table, 1, &built);
  const wh_scene_options_t options = {0};
  wh_scene_t* scene = wh_scene_create(&built.def, &options);
  TEST_ASSERT_NOT_NULL(scene);
  TEST_ASSERT_EQUAL_STRING("ok", wh_error_token(wh_scene_state(scene, 0).error));
  pc_fb_t fb;
  TEST_ASSERT_TRUE(pc_fb_alloc(&fb, 4, 4));
  /* Missing: nothing is drawn and the placement is not in error (-1 is not a trap). */
  TEST_ASSERT_EQUAL_UINT8(0, drawn_after(scene, &fb, 0));
  static uint8_t frames[2][4 * 4 * 3];
  for (size_t i = 0; i < sizeof frames[0]; i += 3U) {
    frames[0][i] = 255U;      /* red */
    frames[1][i + 1U] = 255U; /* green */
  }
  static uint8_t both[sizeof frames];
  memcpy(both, frames, sizeof both);
  const pc_asset_t stored[] = {{"pic", both, 4, 4, 2}};
  wh_scene_set_assets(scene, stored, 1);
  const uint8_t first = drawn_after(scene, &fb, 60);   /* frame 0 */
  const uint8_t second = drawn_after(scene, &fb, 120); /* frame 1 */
  TEST_ASSERT_NOT_EQUAL_UINT8(0, first);
  TEST_ASSERT_NOT_EQUAL_UINT8(0, second);
  TEST_ASSERT_NOT_EQUAL_UINT8(first, second);
  wh_scene_set_assets(scene, NULL, 0);
  TEST_ASSERT_EQUAL_UINT8(0, drawn_after(scene, &fb, 180));
  TEST_ASSERT_EQUAL_STRING("ok", wh_error_token(wh_scene_state(scene, 0).error));
  pc_fb_free(&fb);
  wh_scene_destroy(scene);
}

/* A version must match exactly, and the others of the screen run. */
static void only_the_exact_version_matches(void) {
  const pn_blob_t* red = module_named("fill-red");
  const wh_builtin_t table[] = {
      {"example", "gradient", "0.2.1", "fill-red", red->data, red->len},
      {"example", "weather-ticker", "0.3.1-beta.1", "fill-red", red->data, red->len},
  };
  static wh_screen_scene_t built;
  wh_scene_t* scene = scene_of_three(table, 2, &built);
  TEST_ASSERT_EQUAL_STRING("missing", wh_error_token(wh_scene_state(scene, 0).error));
  TEST_ASSERT_EQUAL_STRING("ok", wh_error_token(wh_scene_state(scene, 1).error));
  TEST_ASSERT_EQUAL_STRING("missing", wh_error_token(wh_scene_state(scene, 2).error));
  wh_scene_destroy(scene);
}

static const uint8_t k_sha_a[WH_SCREEN_SHA_BYTES] = {1};
static const uint8_t k_sha_b[WH_SCREEN_SHA_BYTES] = {2};

/* AC-16 (e), (f) and AC-15: the decision, on two panel sizes. */
static void the_decisions(void) {
  pc_screen_t screen = clock_screen(64, 32);
  wh_screen_running_t none = {.running = false};
  wh_screen_running_t running = {.running = true};
  memcpy(running.sha256, k_sha_a, sizeof k_sha_a);
  TEST_ASSERT_EQUAL_INT(WH_SCREEN_APPLY, wh_screen_decide(&screen, 64, 32, k_sha_a, &none));
  TEST_ASSERT_EQUAL_INT(WH_SCREEN_APPLY, wh_screen_decide(&screen, 64, 32, k_sha_b, &running));
  TEST_ASSERT_EQUAL_INT(WH_SCREEN_UNCHANGED, wh_screen_decide(&screen, 64, 32, k_sha_a, &running));
  TEST_ASSERT_EQUAL_INT(WH_SCREEN_REFUSE_PANEL, wh_screen_decide(&screen, 63, 32, k_sha_a, &running));
  TEST_ASSERT_EQUAL_STRING("panel", wh_screen_reason(WH_SCREEN_REFUSE_PANEL));
  TEST_ASSERT_EQUAL_INT(WH_SCREEN_REFUSE_PANEL, wh_screen_decide(&screen, 64, 33, k_sha_a, &none));
  /* The same screen on another board's panel is applied there. */
  const pc_screen_t small = clock_screen(32, 16);
  TEST_ASSERT_EQUAL_INT(WH_SCREEN_APPLY, wh_screen_decide(&small, 32, 16, k_sha_a, &none));
  TEST_ASSERT_EQUAL_INT(WH_SCREEN_REFUSE_PANEL, wh_screen_decide(&small, 64, 32, k_sha_a, &none));
  screen.count = WH_MAX_PLACEMENTS + 1U;
  TEST_ASSERT_EQUAL_INT(WH_SCREEN_REFUSE_PLACEMENTS, wh_screen_decide(&screen, 64, 32, k_sha_a, &none));
  TEST_ASSERT_EQUAL_STRING("placements", wh_screen_reason(WH_SCREEN_REFUSE_PLACEMENTS));
  TEST_ASSERT_NULL(wh_screen_reason(WH_SCREEN_APPLY));
  /* A refusal leaves a running scene as it was. */
  const pn_blob_t* red = module_named("fill-red");
  const wh_builtin_t table[] = {{"panelator", "clock", "0.1.0", "fill-red", red->data, red->len}};
  const pc_screen_t one = clock_screen(32, 16);
  static wh_screen_scene_t built;
  wh_screen_build(&one, table, 1, &built);
  const wh_scene_options_t options = {.init_budget_us = 100000U, .update_budget_us = 100000U};
  wh_scene_t* scene = wh_scene_create(&built.def, &options);
  TEST_ASSERT_NOT_NULL(scene);
  TEST_ASSERT_EQUAL_INT(WH_SCREEN_REFUSE_PANEL, wh_screen_decide(&screen, 128, 64, k_sha_b, &running));
  pc_fb_t fb;
  TEST_ASSERT_TRUE(pc_fb_alloc(&fb, 32, 16));
  wh_scene_step(scene, 0);
  wh_scene_compose(scene, &fb);
  TEST_ASSERT_EQUAL_UINT8(255, pc_fb_get(&fb, 31, 15).r);
  pc_fb_free(&fb);
  wh_scene_destroy(scene);
}

/* Spec 242 AC-3, AC-4: the board's mapping meets the shared screen-to-scene vectors. Each case's push is decoded as the
 * board decodes it and mapped by wh_screen_build; a failure names the case, the placement and the field. */
static void check_int(const char* name, const char* where, const char* field, int expected, int actual) {
  char message[200];
  (void)snprintf(message, sizeof message, "case %s: %s %s", name, where, field);
  TEST_ASSERT_EQUAL_INT_MESSAGE(expected, actual, message);
}

static void the_board_maps_every_shared_case(void) {
  TEST_ASSERT_GREATER_THAN_size_t_MESSAGE(0, fx_scene_case_count, "the screen-scene vectors hold no case");
  for (size_t c = 0; c < fx_scene_case_count; c++) {
    const fx_scene_case_t* want = &fx_scene_cases[c];
    const fx_push_t* push = push_named(want->file);
    static pc_screen_t screen;
    TEST_ASSERT_EQUAL_INT_MESSAGE(PC_MSG_OK, pc_msg_decode_config_push(push->bytes, push->length, &screen, NULL), want->name);
    wh_builtin_t table[8];
    TEST_ASSERT_LESS_OR_EQUAL_size_t(sizeof table / sizeof table[0], want->row_count);
    for (size_t r = 0; r < want->row_count; r++) {
      table[r] = (wh_builtin_t){.widget_namespace = want->rows[r].ns,
                                .name = want->rows[r].name,
                                .version = want->rows[r].version,
                                .module_name = want->rows[r].module};
    }
    static wh_screen_scene_t built;
    wh_screen_build(&screen, table, want->row_count, &built);

    check_int(want->name, "panel", "width", want->panel_width, screen.panel_width);
    check_int(want->name, "panel", "height", want->panel_height, screen.panel_height);
    check_int(want->name, "scene", "count", (int)screen.count, (int)built.def.count);

    size_t found = 0;
    size_t missing = 0;
    for (size_t i = 0; i < built.def.count; i++) {
      const wh_placement_def_t* def = &built.placements[i];
      if (def->missing) {
        char where[64];
        (void)snprintf(where, sizeof where, "case %s: missing %zu (placement %zu)", want->name, missing, i);
        TEST_ASSERT_LESS_THAN_size_t_MESSAGE(want->missing_count, missing, where);
        const pc_text_t id = screen.placements[i].id;
        char message[200];
        (void)snprintf(message, sizeof message, "case %s: missing id %zu", want->name, missing);
        TEST_ASSERT_EQUAL_size_t_MESSAGE(strlen(want->missing[missing]), id.length, message);
        TEST_ASSERT_EQUAL_MEMORY_MESSAGE(want->missing[missing], id.text, id.length, message);
        missing++;
        continue;
      }
      char where[64];
      (void)snprintf(where, sizeof where, "placement %zu", found);
      char guard[96];
      (void)snprintf(guard, sizeof guard, "case %s: placement %zu (index %zu) is not in the vector", want->name, found, i);
      TEST_ASSERT_LESS_THAN_size_t_MESSAGE(want->placement_count, found, guard);
      const fx_scene_placement_t* p = &want->placements[found];
      char message[200];
      (void)snprintf(message, sizeof message, "case %s: %s module", want->name, where);
      TEST_ASSERT_EQUAL_STRING_MESSAGE(p->module, def->module_name, message);
      check_int(want->name, where, "x", p->x, def->x);
      check_int(want->name, where, "y", p->y, def->y);
      check_int(want->name, where, "width", p->width, (int)def->width);
      check_int(want->name, where, "height", p->height, (int)def->height);
      check_int(want->name, where, "z", p->z, def->z);
      check_int(want->name, where, "opacity", p->opacity, def->opacity);
      (void)snprintf(message, sizeof message, "case %s: %s config length", want->name, where);
      TEST_ASSERT_EQUAL_size_t_MESSAGE(p->config_len, def->config_len, message);
      (void)snprintf(message, sizeof message, "case %s: %s config", want->name, where);
      TEST_ASSERT_EQUAL_MEMORY_MESSAGE(p->config, def->config, p->config_len, message);
      found++;
    }
    check_int(want->name, "scene", "placements", (int)want->placement_count, (int)found);
    check_int(want->name, "scene", "missing", (int)want->missing_count, (int)missing);
  }
}

/* The shared depth vectors through the decision: refused before the unchanged answer, and the running scene stays. */
static void the_decision_refuses_a_deep_config(void) {
  const pn_blob_t* red = module_named("fill-red");
  const wh_builtin_t table[] = {{"panelator", "clock", "0.1.0", "fill-red", red->data, red->len}};
  const pc_screen_t one = clock_screen(32, 16);
  static wh_screen_scene_t built;
  wh_screen_build(&one, table, 1, &built);
  const wh_scene_options_t options = {.init_budget_us = 100000U, .update_budget_us = 100000U};
  wh_scene_t* scene = wh_scene_create(&built.def, &options);
  TEST_ASSERT_NOT_NULL(scene);
  wh_screen_running_t running = {.running = true};
  memcpy(running.sha256, k_sha_a, sizeof k_sha_a);
  for (size_t i = 0; i < sizeof k_depth_vectors / sizeof k_depth_vectors[0]; i++) {
    const depth_vector_t* v = &k_depth_vectors[i];
    pc_screen_t screen = clock_screen(32, 16);
    screen.count = 3;
    screen.placements[1] = screen.placements[0];
    screen.placements[2] = screen.placements[0];
    screen.placements[1].config = (pc_text_t){v->text, v->length};
    screen.placements[2].config = (pc_text_t){v->text, v->length};
    const wh_screen_decision_t same = v->accepted ? WH_SCREEN_UNCHANGED : WH_SCREEN_REFUSE_CONFIG_DEPTH;
    const wh_screen_decision_t other = v->accepted ? WH_SCREEN_APPLY : WH_SCREEN_REFUSE_CONFIG_DEPTH;
    /* A push of the running screen's hash, a new one, and the boot's question with neither. */
    TEST_ASSERT_EQUAL_INT_MESSAGE(same, wh_screen_decide(&screen, 32, 16, k_sha_a, &running), v->name);
    TEST_ASSERT_EQUAL_INT_MESSAGE(other, wh_screen_decide(&screen, 32, 16, k_sha_b, &running), v->name);
    TEST_ASSERT_EQUAL_INT_MESSAGE(other, wh_screen_decide(&screen, 32, 16, NULL, NULL), v->name);
    size_t index = 99;
    TEST_ASSERT_EQUAL_INT_MESSAGE(!v->accepted, wh_screen_config_too_deep(&screen, &index), v->name);
    TEST_ASSERT_EQUAL_size_t_MESSAGE(v->accepted ? 99U : 1U, index, v->name);
    static wh_screen_scene_t next;
    wh_screen_build(&screen, table, 1, &next);
    TEST_ASSERT_EQUAL_PTR(v->text, next.def.placements[1].config);
    TEST_ASSERT_EQUAL_size_t(v->length, next.def.placements[1].config_len);
  }
  TEST_ASSERT_EQUAL_STRING("config-depth", wh_screen_reason(WH_SCREEN_REFUSE_CONFIG_DEPTH));
  pc_fb_t fb;
  TEST_ASSERT_TRUE(pc_fb_alloc(&fb, 32, 16));
  wh_scene_step(scene, 0);
  wh_scene_compose(scene, &fb);
  TEST_ASSERT_EQUAL_UINT8(255, pc_fb_get(&fb, 31, 15).r);
  pc_fb_free(&fb);
  wh_scene_destroy(scene);
}

int main(void) {
  if (!wh_start(host_platform())) {
    return 1;
  }
  UNITY_BEGIN();
  RUN_TEST(the_clock_and_the_image_widget_are_in_the_table);
  RUN_TEST(a_clock_screen_gives_the_golden_frames);
  RUN_TEST(the_compositor_orders_by_z_and_then_message_order);
  RUN_TEST(a_missing_widget_draws_nothing);
  RUN_TEST(an_asset_table_changes_between_frames_without_a_new_scene);
  RUN_TEST(only_the_exact_version_matches);
  RUN_TEST(the_decisions);
  RUN_TEST(the_decision_refuses_a_deep_config);
  RUN_TEST(the_board_maps_every_shared_case);
  const int failed = UNITY_END();
  wh_stop();
  return failed;
}
