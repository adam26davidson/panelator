/* The widget host with WAMR on Linux (spec 128 AC-14 items 1, 6, 7, 8, 9). */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "golden_generated.h"
#include "host_platform.h"
#include "pc_compose.h"
#include "pc_config_depth.h"
#include "pc_lines.h"
#include "pc_text.h"
#include "pn_tables.h"
#include "unity.h"
#include "wh_range.h"

#define BUDGET_US 20000U

void setUp(void) {
}
void tearDown(void) {
}

static char s_lines[sizeof k_golden_lines / sizeof k_golden_lines[0] + 1U][256];
static size_t s_count;

static void collect(void* ctx, const char* line) {
  (void)ctx;
  TEST_ASSERT_TRUE(s_count < sizeof s_lines / sizeof s_lines[0]);
  (void)snprintf(s_lines[s_count++], sizeof s_lines[0], "%s", line);
}

static void the_suite_gives_the_golden_frames(void) {
  s_count = 0;
  wh_conformance_run(pn_conformance_scenes, pn_conformance_count, collect, NULL);
  const size_t golden = sizeof k_golden_lines / sizeof k_golden_lines[0];
  TEST_ASSERT_EQUAL_UINT(72, golden);
  TEST_ASSERT_EQUAL_UINT(golden + 1U, s_count);
  for (size_t i = 0; i < golden; i++) {
    printf("%s\n", s_lines[i]);
    TEST_ASSERT_EQUAL_STRING(k_golden_lines[i], s_lines[i]);
  }
  printf("%s\n", s_lines[golden]);
  const char prefix[] = "panelator conformance scenes=13 frames=72 errors=0 ms=";
  TEST_ASSERT_EQUAL_INT(0, strncmp(s_lines[golden], prefix, sizeof prefix - 1U));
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

static void abi_02_isolation_and_transactional_content(void) {
  wh_placement_def_t placement = placement_of("old-new-font");
  wh_scene_t* scene = scene_of(&placement, 1);
  TEST_ASSERT_EQUAL_INT(WH_OK, wh_scene_state(scene, 0).error);
  const uint8_t zero[64] = {0};
  TEST_ASSERT_EQUAL_MEMORY(zero, wh_scene_layer(scene, 0), sizeof zero);
  wh_scene_destroy(scene);
  placement = placement_of("version-minor");
  scene = scene_of(&placement, 1);
  TEST_ASSERT_EQUAL_INT(WH_ERR_VERSION, wh_scene_state(scene, 0).error);
  wh_scene_destroy(scene);
  placement = placement_of("old-new-import");
  scene = scene_of(&placement, 1);
  TEST_ASSERT_EQUAL_INT(WH_ERR_IMPORT, wh_scene_state(scene, 0).error);
  TEST_ASSERT_EQUAL_STRING("layer_scroll", wh_scene_state(scene, 0).import_name);
  wh_scene_table_t table = {.name = "old", .def = {.placements = &placement, .count = 1}};
  s_count = 0;
  wh_print_placement(&table, scene, 0, -1, collect, NULL);
  TEST_ASSERT_EQUAL_UINT(2, s_count);
  TEST_ASSERT_EQUAL_STRING("panelator import scene=old i=0 function=layer_scroll states=0.1 since=0.2", s_lines[0]);
  wh_scene_destroy(scene);
  for (size_t i = 0; i < 3; i++) {
    placement = placement_of("motion-state");
    placement.config = i == 0 ? "R" : i == 1 ? "O" : "A";
    placement.config_len = 1;
    scene = scene_of(&placement, 1);
    TEST_ASSERT_EQUAL_INT(WH_OK, wh_scene_state(scene, 0).error);
    uint8_t before[64];
    memcpy(before, wh_scene_layer(scene, 0), sizeof before);
    host_refuse_alloc_size = i == 2 ? 8 * 4 * 4 : 0;
    wh_scene_step(scene, 0);
    host_refuse_alloc_size = 0;
    TEST_ASSERT_EQUAL_INT(WH_OK, wh_scene_state(scene, 0).error);
    TEST_ASSERT_EQUAL_UINT32(i == 1 ? 1 : 0, wh_scene_state(scene, 0).overruns);
    if (i == 0) {
      const uint8_t green[] = {0, 255, 0, 255};
      TEST_ASSERT_EQUAL_MEMORY(green, wh_scene_layer(scene, 0) + (size_t)(16 * 4 - 1) * 4U, sizeof green);
    } else {
      TEST_ASSERT_EQUAL_MEMORY(before, wh_scene_layer(scene, 0), sizeof before);
    }
    wh_scene_destroy(scene);
  }
}

static void a_successful_layer_content_resets_the_content_and_the_motion(void) {
  wh_placement_def_t placement = placement_of("motion-state");
  placement.config = "C";
  placement.config_len = 1;
  wh_scene_t* scene = scene_of(&placement, 1);
  wh_scene_step(scene, 0);
  TEST_ASSERT_EQUAL_INT(WH_OK, wh_scene_state(scene, 0).error);
  TEST_ASSERT_EQUAL_UINT32(0, wh_scene_state(scene, 0).overruns);
  /* The 4 by 4 content, with its red pixel, is replaced by a transparent 8 by 4 one holding only the new blue pixel. */
  uint8_t content[8 * 4 * 4] = {0};
  const uint8_t blue[] = {0, 0, 255, 255};
  memcpy(content + 12, blue, sizeof blue);
  TEST_ASSERT_EQUAL_MEMORY(content, wh_scene_layer(scene, 0), sizeof content);
  /* Position and speed are zero (init's scroll is gone) while init's fade goes on: tick 22 is level 131. */
  uint8_t pixels[48];
  uint8_t expected[48];
  pc_fb_t fb = {.width = 4, .height = 4, .pixels = pixels};
  pc_fb_t reference = {.width = 4, .height = 4, .pixels = expected};
  const uint64_t ticks[] = {1, 22, 100};
  for (size_t i = 0; i < 3; i++) {
    wh_scene_step(scene, ticks[i]);
    wh_scene_compose(scene, &fb);
    const pc_compose_layer_t layer = {.rgba = content,
                                      .width = 4,
                                      .height = 4,
                                      .opacity = ticks[i] >= 45U ? 0 : (uint8_t)(255 - 255 * ticks[i] / 45),
                                      .content_width = 8,
                                      .content_height = 4};
    pc_compose(&reference, &layer, 1);
    TEST_ASSERT_EQUAL_MEMORY(expected, pixels, sizeof pixels);
  }
  wh_scene_destroy(scene);
}

static void motion_uses_the_true_frame_tick_without_a_widget_call(void) {
  for (int overrun = 0; overrun <= 1; overrun++) {
    wh_placement_def_t placement = placement_of("motion-state");
    placement.config = overrun != 0 ? "O" : "S";
    placement.config_len = 1;
    wh_scene_t* scene = scene_of(&placement, 1);
    uint8_t before[64];
    memcpy(before, wh_scene_layer(scene, 0), sizeof before);
    uint8_t pixels[48];
    uint8_t expected[48];
    pc_fb_t fb = {.width = 4, .height = 4, .pixels = pixels};
    pc_fb_t reference = {.width = 4, .height = 4, .pixels = expected};
    for (uint64_t t = 0; t < 600; t++) {
      wh_scene_step(scene, t);
      wh_scene_compose(scene, &fb);
      const pc_compose_layer_t layer = {.rgba = before,
                                        .width = 4,
                                        .height = 4,
                                        .opacity = t >= 45U ? 0 : (uint8_t)(255 - 255 * t / 45),
                                        .px = (uint32_t)(30 * t / 60 % 4),
                                        .py = (uint32_t)(7 * t / 60 % 4)};
      pc_compose(&reference, &layer, 1);
      TEST_ASSERT_EQUAL_MEMORY(expected, pixels, sizeof pixels);
    }
    TEST_ASSERT_EQUAL_UINT32(overrun != 0 ? 0 : 1, wh_scene_state(scene, 0).calls);
    TEST_ASSERT_EQUAL_UINT32(overrun != 0 ? 1 : 0, wh_scene_state(scene, 0).overruns);
    wh_scene_destroy(scene);
    scene = scene_of(&placement, 1);
    wh_scene_compose(scene, &fb);
    TEST_ASSERT_EQUAL_MEMORY(before, wh_scene_layer(scene, 0), sizeof before);
    TEST_ASSERT_EQUAL_UINT8(255, pixels[2]); /* new scene: no fade carried from the previous one */
    wh_scene_step(scene, 22);                /* skipped ticks do not slow motion or fade */
    wh_scene_compose(scene, &fb);
    TEST_ASSERT_EQUAL_UINT8(131, pixels[0]);
    wh_scene_destroy(scene);
  }
}

static void replacement_init_keeps_the_motion_anchors(void) {
  const wh_placement_def_t placement = placement_of("motion-restart");
  wh_scene_t* scene = scene_of(&placement, 1);
  uint8_t before[64];
  memcpy(before, wh_scene_layer(scene, 0), sizeof before);
  uint8_t pixels[48];
  uint8_t expected[48];
  pc_fb_t fb = {.width = 4, .height = 4, .pixels = pixels};
  pc_fb_t reference = {.width = 4, .height = 4, .pixels = expected};
  const uint64_t ticks[] = {0, 10, 18, 22};
  for (size_t i = 0; i < 4; i++) {
    const uint64_t t = ticks[i];
    wh_scene_step(scene, t);
    wh_scene_compose(scene, &fb);
    const pc_compose_layer_t layer = {.rgba = before,
                                      .width = 4,
                                      .height = 4,
                                      .opacity = (uint8_t)(255 - 255 * t / 45),
                                      .px = (uint32_t)(30 * t / 60 % 4),
                                      .py = (uint32_t)(7 * t / 60 % 4)};
    pc_compose(&reference, &layer, 1);
    TEST_ASSERT_EQUAL_MEMORY(expected, pixels, sizeof pixels);
  }
  TEST_ASSERT_EQUAL_UINT32(4, wh_scene_state(scene, 0).overruns);
  wh_scene_destroy(scene);
}

static void text_cost_draws_the_six_measurement_configs(void) {
  const int32_t fonts[] = {1, 1, 2, 3, 4, 3};
  const char* const texts[] = {"", "panelator 60 Hz", "panelator 60 Hz", "panelator 60 Hz", "panelator 60 Hz", "Grüße, 東京 12:34"};
  uint8_t expected[128 * 16 * 4];
  for (size_t i = 0; i < 6; i++) {
    char config[128];
    const int size = snprintf(config, sizeof config, "{\"font\":%d,\"text\":\"%s\"}", fonts[i], texts[i]);
    TEST_ASSERT_TRUE(size > 0 && (size_t)size < sizeof config);
    wh_placement_def_t placement = placement_of("text-cost");
    placement.width = 128;
    placement.height = 16;
    placement.config = config;
    placement.config_len = (size_t)size;
    wh_scene_t* scene = scene_of(&placement, 1);
    wh_scene_step(scene, 0);
    TEST_ASSERT_EQUAL_INT(WH_OK, wh_scene_state(scene, 0).error);
    TEST_ASSERT_EQUAL_UINT32(1, wh_scene_state(scene, 0).hz);
    pc_layer_t layer = {.width = 128, .height = 16, .pixels = expected};
    pc_layer_fill(&layer, 0);
    (void)pc_text(&layer, fonts[i], 0, 0, (const uint8_t*)texts[i], strlen(texts[i]), 0xFFFFFFFF);
    pc_layer_materialize(&layer);
    TEST_ASSERT_EQUAL_MEMORY(expected, wh_scene_layer(scene, 0), sizeof expected);
    wh_scene_destroy(scene);
  }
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

static void a_pn_init_over_its_budget_ends_the_placement(void) {
  const wh_placement_def_t placement = placement_of("init-overrun");
  wh_scene_t* scene = scene_of(&placement, 1);
  TEST_ASSERT_EQUAL_STRING("budget", wh_error_token(wh_scene_state(scene, 0).error));
  wh_scene_destroy(scene);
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
  RUN_TEST(abi_02_isolation_and_transactional_content);
  RUN_TEST(a_successful_layer_content_resets_the_content_and_the_motion);
  RUN_TEST(motion_uses_the_true_frame_tick_without_a_widget_call);
  RUN_TEST(replacement_init_keeps_the_motion_anchors);
  RUN_TEST(text_cost_draws_the_six_measurement_configs);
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
  RUN_TEST(a_pn_init_over_its_budget_ends_the_placement);
  RUN_TEST(the_budget_check_line);
  RUN_TEST(the_line_texts);
  const int failed = UNITY_END();
  wh_stop();
  return failed;
}
