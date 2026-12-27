/* The fallback after a scene that cannot be created (spec 237 AC-3) and the write of its record (spec 408 AC-3). */
#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#include "pc_store.h"
#include "unity.h"
#include "wh_screen.h"

static char dir[] = "/tmp/panelator-fallback-XXXXXX";

void setUp(void) {
}
void tearDown(void) {
}

/* Messages are told apart by their first byte. */
static const uint8_t k_old[] = {'O', 1, 2, 3};
static const uint8_t k_p[] = {'P', 4, 5};
static const uint8_t k_n[] = {'N', 6};
static const uint8_t k_sha_p[WH_SCREEN_SHA_BYTES] = {0x50};
static const uint8_t k_sha_n[WH_SCREEN_SHA_BYTES] = {0x4e};

typedef struct {
  char fails[4];
  char given[8];
  size_t count;
} fake_t;

static bool fake_create(void* context, const uint8_t* message, size_t length) {
  fake_t* fake = context;
  (void)length;
  fake->given[fake->count++] = (char)message[0];
  return strchr(fake->fails, (char)message[0]) == NULL;
}

static const wh_screen_message_t MSG_k_n = {.bytes = k_n, .length = sizeof k_n, .sha256 = {0x4e}};
static const wh_screen_message_t MSG_k_p = {.bytes = k_p, .length = sizeof k_p, .sha256 = {0x50}};

static wh_screen_record_t running_p(void) {
  wh_screen_record_t record = {.stored = false};
  record.screen.running = true;
  memcpy(record.screen.sha256, k_sha_p, sizeof k_sha_p);
  return record;
}

static void a_kept_stored_zero_screen_beats_an_older_stored_one(void) {
  TEST_ASSERT_NOT_NULL(mkdtemp(dir));
  const pc_store_t store = {dir, NULL};
  TEST_ASSERT_EQUAL_INT(PC_STORE_OK, pc_store_save(&store, k_old, sizeof k_old));
  fake_t fake = {.fails = "N"};
  wh_screen_record_t record = running_p();
  TEST_ASSERT_EQUAL_INT(WH_SCREEN_RAN_KEPT, wh_screen_fall_back(&MSG_k_n, &MSG_k_p, &record, fake_create, &fake));
  TEST_ASSERT_EQUAL_STRING("NP", fake.given);
  TEST_ASSERT_TRUE(record.screen.running);
  TEST_ASSERT_FALSE(record.stored);
  TEST_ASSERT_EQUAL_MEMORY(k_sha_p, record.screen.sha256, WH_SCREEN_SHA_BYTES);
  uint8_t buffer[PC_STORE_MAX_BYTES];
  size_t length = 0;
  TEST_ASSERT_EQUAL_INT(PC_STORE_OK, pc_store_load(&store, buffer, sizeof buffer, &length));
  TEST_ASSERT_EQUAL_size_t(sizeof k_old, length);
  TEST_ASSERT_EQUAL_MEMORY(k_old, buffer, length);
  /* Same message again is unchanged, so it is saved. */
  pc_screen_t screen = {.panel_width = 64, .panel_height = 32, .count = 1};
  TEST_ASSERT_EQUAL_INT(WH_SCREEN_UNCHANGED, wh_screen_decide(&screen, 64, 32, k_sha_p, &record.screen));
}

static void the_live_scene_with_no_kept_message(void) {
  fake_t fake = {.fails = "N"};
  wh_screen_record_t record = {0};
  TEST_ASSERT_EQUAL_INT(WH_SCREEN_RAN_LIVE, wh_screen_fall_back(&MSG_k_n, NULL, &record, fake_create, &fake));
  TEST_ASSERT_EQUAL_STRING("N", fake.given);
  TEST_ASSERT_FALSE(record.screen.running);
}

static void the_live_scene_when_the_kept_one_fails_too(void) {
  fake_t fake = {.fails = "NP"};
  wh_screen_record_t record = running_p();
  TEST_ASSERT_EQUAL_INT(WH_SCREEN_RAN_LIVE, wh_screen_fall_back(&MSG_k_n, &MSG_k_p, &record, fake_create, &fake));
  TEST_ASSERT_EQUAL_STRING("NP", fake.given);
  TEST_ASSERT_FALSE(record.screen.running);
}

static void a_created_push_is_recorded_unstored(void) {
  fake_t fake = {.fails = ""};
  wh_screen_record_t record = running_p();
  record.stored = true;
  TEST_ASSERT_EQUAL_INT(WH_SCREEN_RAN_PUSHED, wh_screen_fall_back(&MSG_k_n, &MSG_k_p, &record, fake_create, &fake));
  TEST_ASSERT_EQUAL_STRING("N", fake.given);
  TEST_ASSERT_TRUE(record.screen.running);
  TEST_ASSERT_FALSE(record.stored);
  TEST_ASSERT_EQUAL_MEMORY(k_sha_n, record.screen.sha256, WH_SCREEN_SHA_BYTES);
}

/* The relay task sets the shared flag after the copy is taken; then the fallback runs on the copy and commits. */
static wh_screen_outcome_t run_commit(wh_screen_record_t* shared, bool relay_saves, const char* fails) {
  wh_screen_record_t copy = *shared;
  if (relay_saves) {
    shared->stored = true;
  }
  fake_t fake = {0};
  memcpy(fake.fails, fails, strnlen(fails, sizeof fake.fails - 1U));
  const wh_screen_outcome_t outcome = wh_screen_fall_back(&MSG_k_n, &MSG_k_p, &copy, fake_create, &fake);
  wh_screen_commit(shared, &copy, outcome);
  return outcome;
}

static void a_save_made_during_a_kept_fallback_is_kept(void) {
  wh_screen_record_t shared = running_p();
  TEST_ASSERT_EQUAL_INT(WH_SCREEN_RAN_KEPT, run_commit(&shared, true, "N"));
  TEST_ASSERT_TRUE(shared.screen.running);
  TEST_ASSERT_EQUAL_MEMORY(k_sha_p, shared.screen.sha256, WH_SCREEN_SHA_BYTES);
  TEST_ASSERT_TRUE(shared.stored);
}

static void a_kept_fallback_with_no_save_leaves_stored_zero(void) {
  wh_screen_record_t shared = running_p();
  TEST_ASSERT_EQUAL_INT(WH_SCREEN_RAN_KEPT, run_commit(&shared, false, "N"));
  TEST_ASSERT_TRUE(shared.screen.running);
  TEST_ASSERT_EQUAL_MEMORY(k_sha_p, shared.screen.sha256, WH_SCREEN_SHA_BYTES);
  TEST_ASSERT_FALSE(shared.stored);
}

static void a_created_push_is_committed_unstored_whatever_was_saved(void) {
  wh_screen_record_t shared = running_p();
  TEST_ASSERT_EQUAL_INT(WH_SCREEN_RAN_PUSHED, run_commit(&shared, true, ""));
  TEST_ASSERT_TRUE(shared.screen.running);
  TEST_ASSERT_EQUAL_MEMORY(k_sha_n, shared.screen.sha256, WH_SCREEN_SHA_BYTES);
  TEST_ASSERT_FALSE(shared.stored);
}

static void the_live_scene_is_committed_as_not_running(void) {
  wh_screen_record_t shared = running_p();
  TEST_ASSERT_EQUAL_INT(WH_SCREEN_RAN_LIVE, run_commit(&shared, true, "NP"));
  TEST_ASSERT_FALSE(shared.screen.running);
  TEST_ASSERT_FALSE(shared.stored);
}

static void assert_record(const wh_screen_record_t* r, bool running, const uint8_t* sha, bool stored) {
  TEST_ASSERT_EQUAL(running, r->screen.running);
  if (sha != NULL) {
    TEST_ASSERT_EQUAL_MEMORY(sha, r->screen.sha256, WH_SCREEN_SHA_BYTES);
  }
  TEST_ASSERT_EQUAL(stored, r->stored);
}

static void a_stale_save_leaves_the_other_screen_unstored(void) {
  wh_screen_record_t r = running_p();
  memcpy(r.screen.sha256, k_sha_n, WH_SCREEN_SHA_BYTES);
  wh_screen_set_stored(&r, k_sha_p, true);
  assert_record(&r, true, k_sha_n, false);
}

static void a_stale_save_clears_a_stored_flag(void) {
  wh_screen_record_t r = running_p();
  memcpy(r.screen.sha256, k_sha_n, WH_SCREEN_SHA_BYTES);
  r.stored = true;
  wh_screen_set_stored(&r, k_sha_p, true);
  assert_record(&r, true, k_sha_n, false);
}

static void a_matching_save_sets_the_result(void) {
  wh_screen_record_t r = running_p();
  wh_screen_set_stored(&r, k_sha_p, true);
  assert_record(&r, true, k_sha_p, true);
  wh_screen_set_stored(&r, k_sha_p, false);
  assert_record(&r, true, k_sha_p, false);
}

static void a_save_with_no_screen_running_leaves_stored_zero(void) {
  wh_screen_record_t r = running_p();
  r.screen.running = false;
  wh_screen_set_stored(&r, k_sha_p, true);
  assert_record(&r, false, NULL, false);
}

static void run_commit_p(wh_screen_record_t* shared, bool relay_saves) {
  wh_screen_record_t copy = *shared;
  if (relay_saves) {
    wh_screen_set_stored(shared, k_sha_p, true);
  }
  fake_t fake = {.fails = ""};
  const wh_screen_outcome_t outcome = wh_screen_fall_back(&MSG_k_p, &MSG_k_n, &copy, fake_create, &fake);
  TEST_ASSERT_EQUAL_INT(WH_SCREEN_RAN_PUSHED, outcome);
  wh_screen_commit(shared, &copy, outcome);
}

static void a_second_post_of_the_recorded_screen_keeps_the_save(void) {
  wh_screen_record_t shared = running_p();
  run_commit_p(&shared, true);
  assert_record(&shared, true, k_sha_p, true);
}

static void a_second_post_with_no_save_stays_unstored(void) {
  wh_screen_record_t shared = running_p();
  run_commit_p(&shared, false);
  assert_record(&shared, true, k_sha_p, false);
}

static void a_post_of_the_recorded_bytes_not_running_is_written(void) {
  wh_screen_record_t shared = running_p();
  shared.screen.running = false;
  run_commit_p(&shared, false);
  assert_record(&shared, true, k_sha_p, false);
}

int main(void) {
  UNITY_BEGIN();
  RUN_TEST(a_kept_stored_zero_screen_beats_an_older_stored_one);
  RUN_TEST(the_live_scene_with_no_kept_message);
  RUN_TEST(the_live_scene_when_the_kept_one_fails_too);
  RUN_TEST(a_created_push_is_recorded_unstored);
  RUN_TEST(a_save_made_during_a_kept_fallback_is_kept);
  RUN_TEST(a_kept_fallback_with_no_save_leaves_stored_zero);
  RUN_TEST(a_created_push_is_committed_unstored_whatever_was_saved);
  RUN_TEST(the_live_scene_is_committed_as_not_running);
  RUN_TEST(a_stale_save_leaves_the_other_screen_unstored);
  RUN_TEST(a_stale_save_clears_a_stored_flag);
  RUN_TEST(a_matching_save_sets_the_result);
  RUN_TEST(a_save_with_no_screen_running_leaves_stored_zero);
  RUN_TEST(a_second_post_of_the_recorded_screen_keeps_the_save);
  RUN_TEST(a_second_post_with_no_save_stays_unstored);
  RUN_TEST(a_post_of_the_recorded_bytes_not_running_is_written);
  return UNITY_END();
}
