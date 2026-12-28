/* The widget host with WAMR on Linux (spec 128 AC-14 items 1, 6, 7, 8, 9; spec 445 AC-4). */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "golden_generated.h"
#include "host_platform.h"
#include "pc_config_depth.h"
#include "pc_lines.h"
#include "pn_tables.h"
#include "unity.h"
#include "wh_range.h"

#define BUDGET_US 20000U

void setUp(void) {
}
void tearDown(void) {
}

static char s_lines[64][256];
static size_t s_count;

static void collect(void* ctx, const char* line) {
  (void)ctx;
  TEST_ASSERT_TRUE(s_count < 64U);
  (void)snprintf(s_lines[s_count++], sizeof s_lines[0], "%s", line);
}

static void the_suite_gives_the_golden_frames(void) {
  s_count = 0;
  wh_conformance_run(pn_conformance_scenes, pn_conformance_count, collect, NULL);
  const size_t golden = sizeof k_golden_lines / sizeof k_golden_lines[0];
  TEST_ASSERT_EQUAL_UINT(50, golden);
  TEST_ASSERT_EQUAL_UINT(golden + 1U, s_count);
  for (size_t i = 0; i < golden; i++) {
    printf("%s\n", s_lines[i]);
    TEST_ASSERT_EQUAL_STRING(k_golden_lines[i], s_lines[i]);
  }
  printf("%s\n", s_lines[golden]);
  TEST_ASSERT_EQUAL_INT(0, strncmp(s_lines[golden], "panelator conformance scenes=10 frames=50 errors=0 ms=", 54));
}

static void the_range_rule(void) {
  const uint64_t page = 65536;
  const struct {
    int32_t ptr;
    int32_t n;
    bool ok;
  } rows[] = {{65536, 0, true},  {65537, 0, false},     {70000, 0, false},      {-1, 0, false},         {16, -1, false}, {65530, 6, true},
              {65530, 7, false}, {0, INT32_MAX, false}, {-1, INT32_MAX, false}, {16, INT32_MIN, false}, {0, 65536, true}};
  for (size_t i = 0; i < sizeof rows / sizeof rows[0]; i++) {
    TEST_ASSERT_EQUAL_MESSAGE(rows[i].ok, wh_range_ok(rows[i].ptr, rows[i].n, page), "row");
  }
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

static wh_placement_def_t placement_of(const char* name) {
  const pn_blob_t* blob = module_named(name);
  return (wh_placement_def_t){.module_name = name,
                              .module = blob->data,
                              .module_len = blob->len,
                              .width = 4,
                              .height = 4,
                              .opacity = 255,
                              .config = "{}",
                              .config_len = 2,
                              .seed = 1};
}

static uint64_t s_error_tick;
static uint32_t s_errors;

// NOLINTNEXTLINE(bugprone-easily-swappable-parameters): the callback's signature
static void on_error(void* ctx, size_t index, uint64_t tick) {
  (void)ctx;
  (void)index;
  s_error_tick = tick;
  s_errors++;
}

static const wh_scene_options_t k_live = {.init_budget_us = BUDGET_US * 5U, .update_budget_us = BUDGET_US, .on_error = on_error};

static wh_scene_t* scene_of(const wh_placement_def_t* placements, size_t count) {
  static wh_scene_def_t def;
  def = (wh_scene_def_t){.placements = placements, .count = count};
  s_errors = 0;
  wh_scene_t* scene = wh_scene_create(&def, &k_live);
  TEST_ASSERT_NOT_NULL(scene);
  return scene;
}

static void each_rule_refuses_with_its_token(void) {
  const char* const names[] = {"version", "import", "export", "start", "memory", "declaration", "load"};
  for (size_t i = 0; i < sizeof names / sizeof names[0]; i++) {
    const wh_placement_def_t placement = placement_of(names[i]);
    wh_scene_t* scene = scene_of(&placement, 1);
    TEST_ASSERT_EQUAL_STRING(names[i], wh_error_token(wh_scene_state(scene, 0).error));
    wh_scene_destroy(scene);
  }
  wh_placement_def_t missing = placement_of("version");
  missing.module = NULL;
  wh_scene_t* scene = scene_of(&missing, 1);
  TEST_ASSERT_EQUAL_STRING("load", wh_error_token(wh_scene_state(scene, 0).error));
  wh_scene_destroy(scene);
}

static void a_huge_initial_memory_is_refused_by_its_rule(void) {
  const wh_placement_def_t placement = placement_of("memory-huge");
  wh_scene_t* scene = scene_of(&placement, 1);
  TEST_ASSERT_EQUAL_STRING("memory", wh_error_token(wh_scene_state(scene, 0).error));
  wh_scene_destroy(scene);
}

static bool all_black(const pc_fb_t* fb);

static void a_memory_without_a_maximum_or_with_one_over_four_pages_is_refused(void) {
  /* No maximum with a memory.grow, no maximum without one (WAMR rewrites those limits), and 1 5 (spec 130 AC-6).
   * The declarations of these fixtures are valid, so only the memory rule refuses them. */
  const char* const names[] = {"memory-no-max-grow", "memory-no-max", "memory-max-5"};
  for (size_t i = 0; i < sizeof names / sizeof names[0]; i++) {
    const wh_placement_def_t placement = placement_of(names[i]);
    wh_scene_t* scene = scene_of(&placement, 1);
    TEST_ASSERT_EQUAL_STRING_MESSAGE("memory", wh_error_token(wh_scene_state(scene, 0).error), names[i]);
    uint8_t pixels[4 * 4 * 3];
    pc_fb_t fb = {.width = 4, .height = 4, .pixels = pixels};
    wh_scene_step(scene, 0);
    wh_scene_compose(scene, &fb);
    TEST_ASSERT_TRUE(all_black(&fb));
    wh_scene_destroy(scene);
  }
}

static bool all_black(const pc_fb_t* fb) {
  for (size_t i = 0; i < (size_t)fb->width * fb->height * 3U; i++) {
    if (fb->pixels[i] != 0U) {
      return false;
    }
  }
  return true;
}

static void memory_grows_to_four_pages_and_no_further(void) {
  const wh_placement_def_t placement = placement_of("grow");
  wh_scene_t* scene = scene_of(&placement, 1);
  /* pn_init traps unless the first grow succeeds and the one past 4 pages returns -1. */
  TEST_ASSERT_EQUAL_STRING("ok", wh_error_token(wh_scene_state(scene, 0).error));
  TEST_ASSERT_EQUAL_UINT8(255, wh_scene_layer(scene, 0)[1]);
  wh_scene_destroy(scene);
}

static void the_declarations_are_called_in_the_tables_order(void) {
  const wh_placement_def_t placement = placement_of("declaration-order");
  wh_scene_t* scene = scene_of(&placement, 1);
  /* Each declaration folds its number k into the i32 at address 0 (n * 5 + k) and pn_init draws it as the red, green and
   * blue of pixel (0, 0). The base 5 digits of any other number are the calls made, in order: 194 is 1, 2, 3, 4. */
  TEST_ASSERT_EQUAL_STRING("ok", wh_error_token(wh_scene_state(scene, 0).error));
  const uint8_t* px = wh_scene_layer(scene, 0);
  TEST_ASSERT_EQUAL_UINT8(0, px[0]);
  TEST_ASSERT_EQUAL_UINT8(0, px[1]);
  TEST_ASSERT_EQUAL_UINT8(194, px[2]);
  TEST_ASSERT_EQUAL_UINT8(255, px[3]);
  wh_scene_destroy(scene);
}

static void an_out_of_range_argument_traps_and_the_layer_is_not_composed(void) {
  const char* const names[] = {"text-range", "config-range"};
  for (size_t i = 0; i < 2U; i++) {
    const wh_placement_def_t placement = placement_of(names[i]);
    wh_scene_t* scene = scene_of(&placement, 1);
    uint8_t pixels[4 * 4 * 3];
    pc_fb_t fb = {.width = 4, .height = 4, .pixels = pixels};
    wh_scene_compose(scene, &fb);
    TEST_ASSERT_FALSE(all_black(&fb)); /* pn_init filled the layer red */
    wh_scene_step(scene, 0);
    TEST_ASSERT_EQUAL_STRING("trap", wh_error_token(wh_scene_state(scene, 0).error));
    TEST_ASSERT_EQUAL_UINT(1, s_errors);
    wh_scene_compose(scene, &fb);
    TEST_ASSERT_TRUE(all_black(&fb));
    wh_scene_destroy(scene);
  }
}

static void unbounded_recursion_traps_and_the_others_run_on(void) {
  const wh_placement_def_t placements[] = {placement_of("recursion"), placement_of("counter")};
  host_time_calls = 0;
  wh_scene_t* scene = scene_of(placements, 2);
  for (uint64_t tick = 0; tick < 3U; tick++) {
    wh_scene_step(scene, tick);
    TEST_ASSERT_EQUAL_STRING("trap", wh_error_token(wh_scene_state(scene, 0).error));
    TEST_ASSERT_EQUAL_STRING("ok", wh_error_token(wh_scene_state(scene, 1).error));
    TEST_ASSERT_EQUAL_UINT32(tick + 1U, host_time_calls); /* the other placement's pn_update */
  }
  TEST_ASSERT_EQUAL_UINT32(0, wh_scene_state(scene, 0).overruns);
  TEST_ASSERT_EQUAL_UINT(1, s_errors);
  wh_scene_destroy(scene);
}

static void a_module_is_held_to_the_platforms_stack_floor(void) {
  /* A floor above all of the stack: no call has room. */
  host_stack_floor = (uint8_t*)UINTPTR_MAX;
  const wh_placement_def_t placement = placement_of("counter");
  wh_scene_t* scene = scene_of(&placement, 1);
  TEST_ASSERT_EQUAL_STRING("trap", wh_error_token(wh_scene_state(scene, 0).error));
  wh_scene_destroy(scene);
  host_stack_floor = NULL;
}

static void a_call_over_its_budget_has_that_frame_skipped(void) {
  const wh_placement_def_t placements[] = {placement_of("overrun"), placement_of("counter")};
  host_random_calls = 0;
  host_time_calls = 0;
  wh_scene_t* scene = scene_of(placements, 2);
  uint8_t before[4 * 4 * 4];
  memcpy(before, wh_scene_layer(scene, 0), sizeof before);
  TEST_ASSERT_EQUAL_UINT(1, host_random_calls); /* the first pn_init */
  for (uint64_t tick = 0; tick < 3U; tick++) {
    wh_scene_step(scene, tick);
    TEST_ASSERT_EQUAL_MEMORY(before, wh_scene_layer(scene, 0), sizeof before);
    TEST_ASSERT_EQUAL_UINT32(tick + 1U, wh_scene_state(scene, 0).overruns);
    /* A fresh instance's pn_init ran before each update after the first. */
    TEST_ASSERT_EQUAL_UINT32(tick + 1U, host_random_calls);
    TEST_ASSERT_EQUAL_UINT32(tick + 1U, host_time_calls);
    TEST_ASSERT_EQUAL_STRING("ok", wh_error_token(wh_scene_state(scene, 0).error));
  }
  wh_scene_destroy(scene);
}

static void calls_are_counted_per_placement(void) {
  const wh_placement_def_t placements[] = {placement_of("counter"), placement_of("overrun")};
  wh_scene_t* scene = scene_of(placements, 2);
  for (uint64_t tick = 0; tick < 3U; tick++) {
    wh_scene_step(scene, tick);
  }
  const wh_placement_state_t returned = wh_scene_state(scene, 0);
  const wh_placement_state_t ended = wh_scene_state(scene, 1);
  TEST_ASSERT_EQUAL_UINT32(3, returned.calls);
  TEST_ASSERT_EQUAL_UINT32(0, returned.overruns);
  TEST_ASSERT_EQUAL_UINT32(0, ended.calls); /* an ended call is not a call that returned */
  TEST_ASSERT_EQUAL_UINT32(3, ended.overruns);
  const wh_call_interval_t first = wh_scene_take_interval(scene, 0);
  TEST_ASSERT_EQUAL_UINT32(3, first.count);
  TEST_ASSERT_TRUE(first.sum_us >= first.max_us);
  const wh_call_interval_t again = wh_scene_take_interval(scene, 0);
  TEST_ASSERT_EQUAL_UINT32(0, again.count);
  TEST_ASSERT_EQUAL_UINT32(0, again.max_us);
  TEST_ASSERT_EQUAL_UINT64(0, again.copy_sum_us); /* the profile's sums start again with the interval */
  TEST_ASSERT_EQUAL_UINT64(0, again.host_sum_us[WH_HOST_DRAW] + again.host_sum_us[WH_HOST_TEXT] + again.host_sum_us[WH_HOST_IMAGE]);
  TEST_ASSERT_EQUAL_UINT32(0, wh_scene_take_interval(scene, 1).count);
  TEST_ASSERT_EQUAL_UINT32(0, wh_scene_take_interval(scene, 9).count);
  /* The profile's composition per layer (spec 191 AC-16): one per frame composed, for a placement still running. */
  uint8_t pixels[4 * 4 * 3];
  pc_fb_t fb = {.width = 4, .height = 4, .pixels = pixels};
  wh_scene_compose(scene, &fb);
  wh_scene_compose(scene, &fb);
  const wh_call_interval_t composed = wh_scene_take_interval(scene, 0);
  TEST_ASSERT_EQUAL_UINT32(2, composed.compose_n);
  TEST_ASSERT_EQUAL_UINT32(0, wh_scene_take_interval(scene, 0).compose_n);
  wh_scene_destroy(scene);
}

static void a_fresh_instance_gets_the_four_declarations_before_its_pn_init(void) {
  const wh_placement_def_t placement = placement_of("redeclare-order");
  host_random_calls = 0;
  wh_scene_t* scene = scene_of(&placement, 1);
  /* Spec 445 AC-4. Each declaration folds its number k into the i32 at address 0 (n * 5 + k) and pn_init draws it as the
   * red, green and blue of pixel (0, 0). The base 5 digits of any other number are the declarations called on the
   * instance, in order: 194 is 1, 2, 3, 4; 0 is none. */
  TEST_ASSERT_EQUAL_STRING("ok", wh_error_token(wh_scene_state(scene, 0).error));
  TEST_ASSERT_EQUAL_UINT32(1, host_random_calls);
  const uint8_t* px = wh_scene_layer(scene, 0);
  TEST_ASSERT_EQUAL_UINT8(0, px[0]);
  TEST_ASSERT_EQUAL_UINT8(0, px[1]);
  TEST_ASSERT_EQUAL_UINT8(194, px[2]);
  TEST_ASSERT_EQUAL_UINT8(255, px[3]);
  for (uint64_t tick = 0; tick < 3U; tick++) {
    wh_scene_step(scene, tick);
    TEST_ASSERT_EQUAL_UINT32(tick + 1U, wh_scene_state(scene, 0).overruns);
    TEST_ASSERT_EQUAL_STRING("ok", wh_error_token(wh_scene_state(scene, 0).error));
    TEST_ASSERT_EQUAL_UINT32(tick + 1U, host_random_calls);
    px = wh_scene_layer(scene, 0);
    TEST_ASSERT_EQUAL_UINT8_MESSAGE(0, px[0], "base 5 digits: declarations called on the fresh instance");
    TEST_ASSERT_EQUAL_UINT8_MESSAGE(0, px[1], "base 5 digits: declarations called on the fresh instance");
    TEST_ASSERT_EQUAL_UINT8_MESSAGE(194, px[2], "base 5 digits: declarations called on the fresh instance, 0 is none");
    TEST_ASSERT_EQUAL_UINT8(255, px[3]);
  }
  wh_scene_destroy(scene);
}

/* At load and after attempted ticks, a rejected declaration never reaches normal calls or changes committed pixels. */
static void rejected_observations(wh_scene_t* scene, const char* token, uint32_t random_before) {
  TEST_ASSERT_EQUAL_STRING(token, wh_error_token(wh_scene_state(scene, 0).error));
  TEST_ASSERT_EQUAL_UINT32(0, wh_scene_state(scene, 0).overruns);
  TEST_ASSERT_EQUAL_UINT32(random_before, host_random_calls);
  TEST_ASSERT_EQUAL_UINT32(0, host_time_calls);
  const uint8_t black[4 * 4 * 4] = {0};
  TEST_ASSERT_EQUAL_MEMORY(black, wh_scene_layer(scene, 0), sizeof black);
  uint8_t pixels[4 * 4 * 3];
  pc_fb_t fb = {.width = 4, .height = 4, .pixels = pixels};
  wh_scene_compose(scene, &fb);
  TEST_ASSERT_TRUE(all_black(&fb));
}

static void reject_fixture(wh_error_t error, const char* name, uint32_t random_before) {
  const char* token = wh_error_token(error);
  const wh_placement_def_t placement = placement_of(name);
  host_random_calls = random_before;
  host_time_calls = 0;
  wh_scene_t* scene = scene_of(&placement, 1);
  rejected_observations(scene, token, random_before);
  for (uint64_t tick = 0; tick < 2U; tick++) {
    wh_scene_step(scene, tick);
    rejected_observations(scene, token, random_before);
  }
  wh_scene_destroy(scene);
}

static void the_host_dependent_redeclaration_fixture_is_rejected_at_load(void) {
  /* Spec 579 AC-3 replaces the invalid fresh-instance witness without changing its bytes. */
  for (uint32_t before = 0; before < 4U; before++) {
    reject_fixture(WH_ERR_TRAP, "redeclare", before);
  }
}

static void every_import_is_refused_during_declarations(void) {
  static const char* const names[] = {
      "decl-width-layer-width",  "decl-width-layer-height",  "decl-width-draw-fill",         "decl-width-draw-pixel",
      "decl-width-draw-line",    "decl-width-draw-rect",     "decl-width-draw-circle",       "decl-width-draw-text",
      "decl-width-text-width",   "decl-width-font-height",   "decl-width-draw-image",        "decl-width-config-len",
      "decl-width-config-read",  "decl-width-time-unix-ms",  "decl-width-time-utc-offset-s", "decl-width-random-u32",
      "decl-abi-random-u32",     "decl-abi-draw-pixel",      "decl-hz-random-u32",           "decl-hz-draw-pixel",
      "decl-height-random-u32",  "decl-height-draw-pixel",   "decl-invalid-draw-text",       "decl-invalid-text-width",
      "decl-invalid-draw-image", "decl-invalid-config-read", "decl-negative-config-read",    "decl-trap"};
  for (size_t i = 0; i < sizeof names / sizeof names[0]; i++) {
    printf("declaration fixture: %s\n", names[i]);
    reject_fixture(WH_ERR_TRAP, names[i], 17);
  }
  reject_fixture(WH_ERR_BUDGET, "decl-budget", 17);
}

static void a_rejection_does_not_gate_other_placements_or_scenes(void) {
  const wh_placement_def_t placements[] = {placement_of("decl-width-draw-pixel"), placement_of("decl-healthy")};
  host_random_calls = 0;
  wh_scene_t* scene = scene_of(placements, 2);
  TEST_ASSERT_EQUAL_INT(WH_ERR_TRAP, wh_scene_state(scene, 0).error);
  TEST_ASSERT_EQUAL_INT(WH_OK, wh_scene_state(scene, 1).error);
  TEST_ASSERT_EQUAL_UINT32(1, host_random_calls);
  const uint8_t init[] = {0x12, 0x34, 0x56, 0xff};
  const uint8_t update[] = {0xab, 0xcd, 0xef, 0xff};
  TEST_ASSERT_EQUAL_MEMORY(init, wh_scene_layer(scene, 1), sizeof init);
  wh_scene_step(scene, 0);
  wh_scene_step(scene, 1);
  TEST_ASSERT_EQUAL_MEMORY(update, wh_scene_layer(scene, 1), sizeof update);
  TEST_ASSERT_EQUAL_INT(WH_OK, wh_scene_state(scene, 1).error);
  TEST_ASSERT_EQUAL_UINT32(3, host_random_calls);
  wh_scene_destroy(scene);
  scene = scene_of(&placements[1], 1);
  TEST_ASSERT_EQUAL_MEMORY(init, wh_scene_layer(scene, 0), sizeof init);
  wh_scene_step(scene, 0);
  TEST_ASSERT_EQUAL_MEMORY(update, wh_scene_layer(scene, 0), sizeof update);
  TEST_ASSERT_EQUAL_INT(WH_OK, wh_scene_state(scene, 0).error);
  TEST_ASSERT_EQUAL_UINT32(5, host_random_calls);
  wh_scene_destroy(scene);
}

static void a_pn_init_over_its_budget_ends_the_placement(void) {
  const wh_placement_def_t placement = placement_of("init-overrun");
  wh_scene_t* scene = scene_of(&placement, 1);
  TEST_ASSERT_EQUAL_STRING("budget", wh_error_token(wh_scene_state(scene, 0).error));
  wh_scene_destroy(scene);
}

static void the_declaration_check_lines(void) {
  static const char* const names[] = {"decl-abi-random-u32",   "decl-abi-draw-pixel",   "decl-hz-random-u32",     "decl-hz-draw-pixel",
                                      "decl-width-random-u32", "decl-width-draw-pixel", "decl-height-random-u32", "decl-height-draw-pixel"};
  static const char* const exports[] = {"pn_abi_version", "pn_update_hz", "pn_width", "pn_height"};
  wh_check_module_t rejected[8];
  for (size_t i = 0; i < 8U; i++) {
    const pn_blob_t* blob = module_named(names[i]);
    rejected[i] = (wh_check_module_t){.data = blob->data, .len = blob->len};
  }
  const pn_blob_t* blob = module_named("decl-healthy");
  const wh_check_module_t healthy = {.data = blob->data, .len = blob->len};
  s_count = 0;
  wh_declaration_check(rejected, healthy, collect, NULL);
  TEST_ASSERT_EQUAL_UINT(9, s_count);
  for (size_t i = 0; i < 8U; i++) {
    char expected[256];
    (void)snprintf(expected, sizeof expected, "panelator declaration-check export=%s import=%s token=trap result=pass", exports[i / 2U],
                   i % 2U == 0U ? "random_u32" : "draw_pixel");
    TEST_ASSERT_EQUAL_STRING(expected, s_lines[i]);
    printf("%s\n", s_lines[i]);
  }
  TEST_ASSERT_EQUAL_STRING("panelator declaration-check cases=8 result=pass", s_lines[8]);
  printf("%s\n", s_lines[8]);
  for (size_t missing = 0; missing < 9U; missing++) {
    wh_check_module_t modules[8];
    memcpy(modules, rejected, sizeof modules);
    if (missing < 8U) {
      modules[missing] = (wh_check_module_t){0};
    }
    s_count = 0;
    wh_declaration_check(modules, missing == 8U ? (wh_check_module_t){0} : healthy, collect, NULL);
    TEST_ASSERT_EQUAL_UINT(9, s_count);
    TEST_ASSERT_EQUAL_STRING("panelator declaration-check cases=8 result=fail", s_lines[8]);
    if (missing < 8U) {
      TEST_ASSERT_NOT_NULL(strstr(s_lines[missing], "result=fail"));
    }
  }
}

static void the_budget_check_line(void) {
  s_count = 0;
  const pn_blob_t* blob = module_named("overrun");
  wh_budget_check(blob->data, blob->len, BUDGET_US, collect, NULL);
  TEST_ASSERT_EQUAL_UINT(1, s_count);
  printf("%s\n", s_lines[0]);
  TEST_ASSERT_EQUAL_INT(0, strncmp(s_lines[0], "panelator budget budget_us=20000 ended_us=", 42));
  TEST_ASSERT_NOT_NULL(strstr(s_lines[0], " result=overrun"));
}

static void the_line_texts(void) {
  char line[256];
  const pc_runtime_line_t runtime = {.wamr = "2.4.6", .mode = "interp", .mem = "psram", .budget_us = 4000, .placements = 3};
  pc_format_runtime(line, sizeof line, &runtime);
  TEST_ASSERT_EQUAL_STRING("panelator runtime wamr=2.4.6 mode=interp mem=psram budget_us=4000 placements=3", line);
  pc_format_runtime_error(line, sizeof line, "start");
  TEST_ASSERT_EQUAL_STRING("panelator runtime error=start", line);
  pc_placement_line_t placement = {.scene = "spike",
                                   .module = "spike-clock",
                                   .i = 1,
                                   .x = -1,
                                   .y = 2,
                                   .w = 64,
                                   .h = 32,
                                   .z = 1,
                                   .opacity = 200,
                                   .hz = 1,
                                   .detail = "ok",
                                   .tick = -1};
  pc_format_placement(line, sizeof line, &placement);
  TEST_ASSERT_EQUAL_STRING(
      "panelator placement scene=spike i=1 module=spike-clock x=-1 y=2 w=64 h=32 z=1 opacity=200 hz=1 state=running detail=ok", line);
  placement.detail = "trap";
  placement.tick = 60;
  pc_format_placement(line, sizeof line, &placement);
  TEST_ASSERT_EQUAL_STRING(
      "panelator placement scene=spike i=1 module=spike-clock x=-1 y=2 w=64 h=32 z=1 opacity=200 hz=1 state=error detail=trap tick=60",
      line);
  pc_format_frame(line, sizeof line, "spike", 599, "ab");
  TEST_ASSERT_EQUAL_STRING("panelator frame scene=spike tick=599 sha256=ab", line);
  const pc_conformance_line_t conformance = {.scenes = 4, .frames = 31, .errors = 0, .ms = 812};
  pc_format_conformance(line, sizeof line, &conformance);
  TEST_ASSERT_EQUAL_STRING("panelator conformance scenes=4 frames=31 errors=0 ms=812", line);
  const pc_calls_line_t calls = {.i = 2,
                                 .module = "spike-image",
                                 .hz = 1,
                                 .calls = 120,
                                 .us_avg = 310,
                                 .us_max = 912,
                                 .overruns = 0,
                                 .copy_us = 41,
                                 .draw_us = 7,
                                 .text_us = 0,
                                 .image_us = 260,
                                 .compose_us = 1375};
  pc_format_calls(line, sizeof line, &calls);
  TEST_ASSERT_EQUAL_STRING(
      "panelator calls i=2 module=spike-image hz=1 calls=120 us_avg=310 us_max=912 overruns=0 copy_us=41 draw_us=7 text_us=0 image_us=260 "
      "compose_us=1375",
      line);
  const pc_profile_line_t profile = {.frames = 300,
                                     .widgets_us_avg = 5600,
                                     .compose_us_avg = 10800,
                                     .wait_us_avg = 120,
                                     .wait_us_max = 9000,
                                     .convert_us_avg = 4100,
                                     .convert_us_max = 4700,
                                     .rest_us_avg = 30};
  pc_format_profile(line, sizeof line, &profile);
  TEST_ASSERT_EQUAL_STRING(
      "panelator profile frames=300 widgets_us_avg=5600 compose_us_avg=10800 wait_us_avg=120 wait_us_max=9000 convert_us_avg=4100 "
      "convert_us_max=4700 rest_us_avg=30",
      line);
  TEST_ASSERT_EQUAL_INT(-1, pc_format_profile(line, 10, &profile));
  TEST_ASSERT_EQUAL_INT(-1, pc_format_calls(line, 10, &calls));
  pc_format_module(line, sizeof line, "spike-clock", "ab");
  TEST_ASSERT_EQUAL_STRING("panelator module name=spike-clock sha256=ab", line);
  pc_format_budget(line, sizeof line, 4000, 4100, "overrun");
  TEST_ASSERT_EQUAL_STRING("panelator budget budget_us=4000 ended_us=4100 result=overrun", line);
  TEST_ASSERT_EQUAL_INT(-1, pc_format_budget(line, 10, 4000, 4100, "overrun"));
  TEST_ASSERT_EQUAL_STRING("", line);
}

/* The shared depth vectors, scanned in a buffer of exactly their length, and by the scene's preflight. */
static void the_depth_vectors_are_scanned_and_preflighted(void) {
  size_t refused = 0;
  for (size_t i = 0; i < sizeof k_depth_vectors / sizeof k_depth_vectors[0]; i++) {
    const depth_vector_t* v = &k_depth_vectors[i];
    char* exact = malloc(v->length); /* no terminator: the sanitizer sees a read past the end */
    TEST_ASSERT_NOT_NULL(exact);
    memcpy(exact, v->text, v->length);
    TEST_ASSERT_EQUAL_INT_MESSAGE(!v->accepted, pc_config_too_deep(exact, v->length), v->name);
    wh_placement_def_t placements[2] = {placement_of("overrun"), placement_of("counter")};
    placements[1].config = exact;
    placements[1].config_len = v->length;
    const wh_scene_def_t def = {.placements = placements, .count = 2};
    size_t index = 99;
    TEST_ASSERT_EQUAL_INT_MESSAGE(!v->accepted, wh_scene_config_too_deep(&def, &index), v->name);
    TEST_ASSERT_EQUAL_size_t_MESSAGE(v->accepted ? 99U : 1U, index, v->name);
    host_random_calls = 0;
    wh_scene_t* scene = wh_scene_create(&def, &k_live);
    TEST_ASSERT_EQUAL_INT_MESSAGE(v->accepted, scene != NULL, v->name);
    /* The first placement's pn_init draws a random number: none in a refused scene. */
    TEST_ASSERT_EQUAL_UINT_MESSAGE(v->accepted ? 1U : 0U, host_random_calls, v->name);
    wh_scene_destroy(scene);
    refused += v->accepted ? 0U : 1U;
    free(exact);
  }
  TEST_ASSERT_GREATER_OR_EQUAL_size_t(3, refused);
}

/* depth arrays inside each other, after the prefix; returns the length, with no terminator. */
static size_t arrays(char* out, const char* prefix, size_t depth) {
  size_t n = strlen(prefix);
  // NOLINTNEXTLINE(bugprone-not-null-terminated-result): the scan is given a length and no terminator
  memcpy(out, prefix, n);
  memset(out + n, '[', depth);
  memset(out + n + depth, ']', depth);
  return n + 2U * depth;
}

static void the_depth_scan_counts_containers_within_its_length(void) {
  static char text[8192];
  const size_t depths[] = {1, 63, 64, 65, 2048};
  for (size_t i = 0; i < sizeof depths / sizeof depths[0]; i++) {
    const size_t n = arrays(text, "", depths[i]);
    TEST_ASSERT_EQUAL_INT(depths[i] > 64U, pc_config_too_deep(text, n));
  }
  const size_t n = arrays(text, "", 65);
  TEST_ASSERT_FALSE(pc_config_too_deep(text, 64)); /* the 65th is past the length */
  TEST_ASSERT_TRUE(pc_config_too_deep(text, n));
  TEST_ASSERT_FALSE(pc_config_too_deep(NULL, 0));
  /* Endings inside a string or an escape. */
  static const char* const k_cut[] = {"\"", "\"\\", "\"[[", "{\"a\":\"\\\""};
  for (size_t i = 0; i < sizeof k_cut / sizeof k_cut[0]; i++) {
    const size_t length = strlen(k_cut[i]);
    char* exact = malloc(length);
    TEST_ASSERT_NOT_NULL(exact);
    memcpy(exact, k_cut[i], length);
    TEST_ASSERT_FALSE(pc_config_too_deep(exact, length));
    free(exact);
  }
  /* A string's quotes and backslashes end where they should; a value a later member overwrites still counts. */
  TEST_ASSERT_TRUE(pc_config_too_deep(text, arrays(text, "\"\\\\\" \"\\\"[\"", 65)));
  size_t length = arrays(text, "{\"a\":", 64);
  // NOLINTNEXTLINE(bugprone-not-null-terminated-result): the scan is given a length and no terminator
  memcpy(text + length, ",\"a\":1}", 7);
  TEST_ASSERT_TRUE(pc_config_too_deep(text, length + 7U));
}

static void a_refused_scene_is_reported_by_the_conformance_run(void) {
  static char deep[256];
  const size_t length = arrays(deep, "", 65);
  wh_placement_def_t placements[3] = {placement_of("overrun"), placement_of("counter"), placement_of("counter")};
  for (size_t i = 1; i < 3; i++) {
    placements[i].config = deep;
    placements[i].config_len = length;
  }
  const uint64_t ticks[] = {0};
  const wh_scene_table_t table = {
      .name = "deep", .panel_width = 8, .panel_height = 8, .ticks = ticks, .tick_count = 1, .def = {.placements = placements, .count = 3}};
  s_count = 0;
  host_random_calls = 0;
  wh_conformance_run(&table, 1, collect, NULL);
  TEST_ASSERT_EQUAL_size_t(2, s_count);
  TEST_ASSERT_EQUAL_STRING("panelator config scene=deep i=1 error=config-depth max=64", s_lines[0]);
  TEST_ASSERT_NOT_NULL(strstr(s_lines[1], " frames=0 errors=1 "));
  TEST_ASSERT_EQUAL_UINT(0, host_random_calls);
}

int main(void) {
  if (!wh_start(host_platform())) {
    return 1;
  }
  UNITY_BEGIN();
  RUN_TEST(the_suite_gives_the_golden_frames);
  RUN_TEST(the_depth_vectors_are_scanned_and_preflighted);
  RUN_TEST(the_depth_scan_counts_containers_within_its_length);
  RUN_TEST(a_refused_scene_is_reported_by_the_conformance_run);
  RUN_TEST(the_range_rule);
  RUN_TEST(each_rule_refuses_with_its_token);
  RUN_TEST(a_huge_initial_memory_is_refused_by_its_rule);
  RUN_TEST(a_memory_without_a_maximum_or_with_one_over_four_pages_is_refused);
  RUN_TEST(memory_grows_to_four_pages_and_no_further);
  RUN_TEST(the_declarations_are_called_in_the_tables_order);
  RUN_TEST(an_out_of_range_argument_traps_and_the_layer_is_not_composed);
  RUN_TEST(unbounded_recursion_traps_and_the_others_run_on);
  RUN_TEST(a_module_is_held_to_the_platforms_stack_floor);
  RUN_TEST(a_call_over_its_budget_has_that_frame_skipped);
  RUN_TEST(calls_are_counted_per_placement);
  RUN_TEST(a_fresh_instance_gets_the_four_declarations_before_its_pn_init);
  RUN_TEST(the_host_dependent_redeclaration_fixture_is_rejected_at_load);
  RUN_TEST(every_import_is_refused_during_declarations);
  RUN_TEST(a_rejection_does_not_gate_other_placements_or_scenes);
  RUN_TEST(a_pn_init_over_its_budget_ends_the_placement);
  RUN_TEST(the_budget_check_line);
  RUN_TEST(the_declaration_check_lines);
  RUN_TEST(the_line_texts);
  const int failed = UNITY_END();
  wh_stop();
  return failed;
}
