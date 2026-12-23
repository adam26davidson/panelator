/* The start-up of main/wasm/pn_runtime.c, the production source, over stubbed dependencies (spec 327): one runtime line
 * per start, printed after the live scene is created. Built once with the widgets and once with the pattern. */
#include <string.h>

#include "pn_runtime.h"
#include "pn_tables.h"
#include "runtime_stubs.h"
#include "sdkconfig.h"
#include "unity.h"

#define RUNTIME_OK_WIDGETS "panelator runtime wamr=1.2.3 mode=interp mem=psram budget_us=5500 placements=2"
#define RUNTIME_OK_PATTERN "panelator runtime wamr=1.2.3 mode=interp mem=psram budget_us=5500 placements=0"
#define MODULES                                                                       \
  "panelator module name=clock sha256=aa", "panelator module name=overrun sha256=bb", \
      "panelator widget namespace=panelator name=clock version=1.0.0 module=clock"
#define CHECKS "event:conformance", "event:budget"
#define LIVE_0 "panelator placement scene=live i=0 module=clock x=0 y=0 w=64 h=32 z=0 opacity=255 hz=1 state=running detail=ok"
#define LIVE_1 "panelator placement scene=live i=1 module=scroll x=0 y=0 w=64 h=32 z=0 opacity=255 hz=1 state=running detail=ok"

#define EXPECT_EVENTS(...)                                         \
  do {                                                             \
    const char* const expected[] = {__VA_ARGS__};                  \
    expect_events(expected, sizeof expected / sizeof expected[0]); \
  } while (0)

static void expect_events(const char* const* expected, size_t count) {
  for (size_t i = 0; i < count && i < stub_event_count; i++) {
    TEST_ASSERT_EQUAL_STRING(expected[i], stub_events[i]);
  }
  TEST_ASSERT_EQUAL_size_t(count, stub_event_count);
}

static size_t runtime_lines(void) {
  size_t n = 0;
  for (size_t i = 0; i < stub_event_count; i++) {
    n += strncmp(stub_events[i], "panelator runtime ", strlen("panelator runtime ")) == 0 ? 1U : 0U;
  }
  return n;
}

void setUp(void) {
  /* A failed creation leaves no scene from the test before. */
  stub_reset();
  stub_create_failures = 1;
  (void)pn_runtime_set_live();
  stub_reset();
}

void tearDown(void) {
}

static void test_no_platform(void) {
  stub_no_platform = true;
  TEST_ASSERT_FALSE(pn_runtime_start());
  EXPECT_EVENTS("panelator runtime error=platform");
}

static void test_wamr_does_not_start(void) {
  stub_start_fails = true;
  TEST_ASSERT_FALSE(pn_runtime_start());
  EXPECT_EVENTS("panelator runtime error=start");
}

#if CONFIG_PANELATOR_CONTENT_WIDGETS
static void test_success(void) {
  TEST_ASSERT_TRUE(pn_runtime_start());
  EXPECT_EVENTS("event:create-done", RUNTIME_OK_WIDGETS, MODULES, LIVE_0, "event:delay", LIVE_1, "event:delay", CHECKS,
                "event:screen-boot live=1");
  TEST_ASSERT_EQUAL_size_t(1, runtime_lines());
}

static void test_errored_placement_is_still_a_success(void) {
  stub_errored_placement = 1;
  TEST_ASSERT_TRUE(pn_runtime_start());
  EXPECT_EVENTS("event:create-done", RUNTIME_OK_WIDGETS, MODULES, LIVE_0, "event:delay",
                "panelator placement scene=live i=1 module=scroll x=0 y=0 w=64 h=32 z=0 opacity=255 hz=0 state=error detail=load",
                "event:delay", CHECKS, "event:screen-boot live=1");
}

static void test_scene_failure(void) {
  stub_create_failures = 1;
  TEST_ASSERT_FALSE(pn_runtime_start());
  EXPECT_EVENTS("event:create-failed", "panelator runtime error=scene", MODULES, CHECKS, "event:screen-boot live=0");
  TEST_ASSERT_EQUAL_size_t(1, runtime_lines());
}

static void test_scene_failure_recovered_by_the_stored_screen(void) {
  stub_create_failures = 1;
  stub_screen_recovers = true;
  TEST_ASSERT_TRUE(pn_runtime_start());
  EXPECT_EVENTS("event:create-failed", "panelator runtime error=scene", MODULES, CHECKS, "event:screen-boot live=0", "event:create-done",
                "panelator placement scene=other i=0 module=image x=0 y=0 w=8 h=8 z=0 opacity=255 hz=1 state=running detail=ok");
  TEST_ASSERT_EQUAL_size_t(1, runtime_lines());
}

static void test_later_scenes_print_no_runtime_line(void) {
  TEST_ASSERT_TRUE(pn_runtime_start());
  stub_reset();
  TEST_ASSERT_TRUE(pn_runtime_set_live());
  EXPECT_EVENTS("event:create-done", LIVE_0, LIVE_1);
  stub_reset();
  TEST_ASSERT_TRUE(pn_runtime_set_scene(&pn_conformance_scenes[0]));
  EXPECT_EVENTS("event:create-done",
                "panelator placement scene=other i=0 module=image x=0 y=0 w=8 h=8 z=0 opacity=255 hz=1 state=running detail=ok");
}

/* A scene's ticks count from its own start: a scene installed at render frame 600 steps at tick 0 on its first frame,
 * where its pn_init anchored its scroll and fade (spec 375 AC-7). */
static void test_a_scene_replaced_late_counts_ticks_from_its_start(void) {
  TEST_ASSERT_TRUE(pn_runtime_start());
  (void)pn_runtime_frame(0, NULL);
  TEST_ASSERT_EQUAL_UINT64(0, stub_last_tick);
  TEST_ASSERT_TRUE(pn_runtime_set_scene(&pn_conformance_scenes[0]));
  /* Installation and the first frame need not be adjacent to the previous boot-loop frame. */
  (void)pn_runtime_frame(600, NULL);
  TEST_ASSERT_EQUAL_UINT64(0, stub_last_tick);
  TEST_ASSERT_EQUAL_UINT64(0, stub_composed_tick);
  (void)pn_runtime_frame(601, NULL);
  TEST_ASSERT_EQUAL_UINT64(1, stub_last_tick);
  TEST_ASSERT_EQUAL_UINT64(1, stub_composed_tick);
  (void)pn_runtime_frame(622, NULL); /* skipped frames still count */
  TEST_ASSERT_EQUAL_UINT64(22, stub_last_tick);
  TEST_ASSERT_EQUAL_UINT64(22, stub_composed_tick);
  (void)pn_runtime_frame(660, NULL);
  TEST_ASSERT_EQUAL_UINT64(60, stub_last_tick);
  TEST_ASSERT_EQUAL_UINT64(60, stub_composed_tick);
}
#else
static void test_success(void) {
  TEST_ASSERT_FALSE(pn_runtime_start());
  EXPECT_EVENTS(RUNTIME_OK_PATTERN, MODULES, CHECKS, "event:screen-boot live=0");
  TEST_ASSERT_EQUAL_size_t(1, runtime_lines());
}
#endif

int main(void) {
  UNITY_BEGIN();
  RUN_TEST(test_no_platform);
  RUN_TEST(test_wamr_does_not_start);
  RUN_TEST(test_success);
#if CONFIG_PANELATOR_CONTENT_WIDGETS
  RUN_TEST(test_errored_placement_is_still_a_success);
  RUN_TEST(test_scene_failure);
  RUN_TEST(test_scene_failure_recovered_by_the_stored_screen);
  RUN_TEST(test_later_scenes_print_no_runtime_line);
  RUN_TEST(test_a_scene_replaced_late_counts_ticks_from_its_start);
#endif
  return UNITY_END();
}
