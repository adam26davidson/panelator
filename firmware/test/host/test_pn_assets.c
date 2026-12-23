/* The production mailbox and reclaim hook, with deterministic task interleavings and room for one frame allocation.
 * CTest starts a fresh process for each scenario: pn_assets' production static state is booted exactly once. */
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

#include "asset_stubs.h"
#include "pn_assets.h"
#include "unity.h"

void setUp(void) {
  const int length = snprintf(asset_stub_directory, sizeof asset_stub_directory, "/tmp/panelator-mailbox-XXXXXX");
  TEST_ASSERT_GREATER_THAN_INT(0, length);
  TEST_ASSERT_LESS_THAN_UINT(sizeof asset_stub_directory, (unsigned)length);
  TEST_ASSERT_NOT_NULL(mkdtemp(asset_stub_directory));
  char path[256];
  const int path_length = snprintf(path, sizeof path, "%s/assets", asset_stub_directory);
  TEST_ASSERT_GREATER_THAN_INT(0, path_length);
  TEST_ASSERT_LESS_THAN_UINT(sizeof path, (unsigned)path_length);
  TEST_ASSERT_EQUAL_INT(0, mkdir(path, 0700));
  pn_assets_boot(true);
  TEST_ASSERT_TRUE(pn_assets_available());
  TEST_ASSERT_NOT_NULL(pn_assets_receiver());
}

/* The relay publishes every changed event, after the receiver operation returns. In particular a replacing begin
 * cannot get this publication until its synchronous reclaim hook has already returned. */
static pc_asset_event_t relay_event(pc_asset_event_t event) {
  if (event.changed) {
    pn_assets_publish();
  }
  return event;
}

void tearDown(void) {
  asset_stub_on_delay = NULL;
  pn_assets_disconnect();
  pc_asset_inventory_entry_t inventory[PC_ASSET_MAX_HELD];
  const size_t count = pn_assets_inventory(inventory, PC_ASSET_MAX_HELD);
  if (count != 0U) {
    pc_asset_drop_t drop = {.count = count};
    for (size_t i = 0; i < count; i++) {
      drop.names[i] = (pc_text_t){inventory[i].name, strlen(inventory[i].name)};
    }
    TEST_ASSERT_EQUAL_size_t(count, relay_event(pc_asset_receive_drop(pn_assets_receiver(), &drop)).removed);
  }
  pn_assets_publish();
  TEST_ASSERT_TRUE(pn_assets_poll());
  pn_assets_retire();
  TEST_ASSERT_NULL(asset_stub_frames);
  char path[256];
  const int length = snprintf(path, sizeof path, "%s/assets", asset_stub_directory);
  TEST_ASSERT_GREATER_THAN_INT(0, length);
  TEST_ASSERT_LESS_THAN_UINT(sizeof path, (unsigned)length);
  TEST_ASSERT_EQUAL_INT(0, rmdir(path));
  TEST_ASSERT_EQUAL_INT(0, rmdir(asset_stub_directory));
}

static void test_boot_publishes_empty_table(void) {
  TEST_ASSERT_EQUAL_STRING("panelator assets source=boot count=0 bytes=0 removed=0", asset_stub_console);
  pc_asset_inventory_entry_t inventory[PC_ASSET_MAX_HELD];
  TEST_ASSERT_EQUAL_size_t(0, pn_assets_inventory(inventory, PC_ASSET_MAX_HELD));
  TEST_ASSERT_TRUE(pn_assets_poll());
  size_t count = 99;
  (void)pn_assets_current(&count);
  TEST_ASSERT_EQUAL_size_t(0, count);
  pn_assets_retire();
  TEST_ASSERT_FALSE(pn_assets_poll());
  TEST_ASSERT_EQUAL_UINT(0, asset_stub_attempts);
  TEST_ASSERT_EQUAL_UINT(0, asset_stub_releases);
  TEST_ASSERT_EQUAL_UINT(0, asset_stub_delays);
}

static const uint8_t old_pixels[9] = {0, 1, 2, 3, 4, 5, 6, 7, 8};
static const uint8_t new_pixels[9] = {90, 91, 92, 93, 94, 95, 96, 97, 98};

static pc_asset_begin_t begin_of(const char* name, const uint8_t* pixels) {
  pc_asset_begin_t begin = {.name = {name, strlen(name)}, .width = 3, .height = 1, .frames = 1, .bytes = sizeof old_pixels};
  pc_sha256_t hash;
  pc_sha256_init(&hash);
  pc_sha256_update(&hash, pixels, begin.bytes);
  pc_sha256_finish(&hash, begin.sha256);
  return begin;
}

static void assert_inventory(const char* name) {
  pc_asset_inventory_entry_t inventory[PC_ASSET_MAX_HELD];
  const size_t count = pn_assets_inventory(inventory, PC_ASSET_MAX_HELD);
  TEST_ASSERT_EQUAL_size_t(name == NULL ? 0U : 1U, count);
  if (name != NULL) {
    TEST_ASSERT_EQUAL_STRING(name, inventory[0].name);
    TEST_ASSERT_EQUAL_UINT32(sizeof old_pixels, inventory[0].bytes);
  }
}

static void assert_file(const char* name, const uint8_t* pixels) {
  char path[PC_ASSET_PATH_BYTES];
  const int length = snprintf(path, sizeof path, "%s/assets/%s", asset_stub_directory, name);
  TEST_ASSERT_GREATER_THAN_INT(0, length);
  TEST_ASSERT_LESS_THAN_UINT(sizeof path, (unsigned)length);
  if (pixels == NULL) {
    errno = 0;
    TEST_ASSERT_EQUAL_INT(-1, access(path, F_OK));
    TEST_ASSERT_EQUAL_INT(ENOENT, errno);
    return;
  }
  FILE* file = fopen(path, "rb");
  TEST_ASSERT_NOT_NULL(file);
  TEST_ASSERT_EQUAL_INT(0, fseek(file, PC_ASSET_HEADER_BYTES, SEEK_SET));
  uint8_t actual[sizeof old_pixels];
  TEST_ASSERT_EQUAL_size_t(sizeof actual, fread(actual, 1, sizeof actual, file));
  TEST_ASSERT_EQUAL_INT(EOF, fgetc(file));
  TEST_ASSERT_EQUAL_INT(0, fclose(file));
  TEST_ASSERT_EQUAL_MEMORY(pixels, actual, sizeof actual);
}

static const uint8_t* assert_current(const char* name, const uint8_t* pixels) {
  size_t count = 99;
  const pc_asset_t* current = pn_assets_current(&count);
  TEST_ASSERT_EQUAL_size_t(name == NULL ? 0U : 1U, count);
  if (name == NULL) {
    return NULL;
  }
  TEST_ASSERT_NOT_NULL(current);
  TEST_ASSERT_EQUAL_STRING(name, current[0].name);
  TEST_ASSERT_EQUAL_UINT32(3, current[0].width);
  TEST_ASSERT_EQUAL_UINT32(1, current[0].height);
  TEST_ASSERT_EQUAL_UINT32(1, current[0].frames);
  TEST_ASSERT_EQUAL_MEMORY(pixels, current[0].rgb, sizeof old_pixels);
  return current[0].rgb;
}

static void finish_asset(const char* name, const uint8_t* pixels) {
  const pc_asset_chunk_t chunk = {.offset = 0, .data = pixels, .length = sizeof old_pixels};
  const pc_asset_event_t event = relay_event(pc_asset_receive_chunk(pn_assets_receiver(), &chunk));
  TEST_ASSERT_TRUE(event.has_result);
  TEST_ASSERT_TRUE(event.changed);
  TEST_ASSERT_EQUAL_INT(PC_ASSET_STORED, event.result);
  TEST_ASSERT_EQUAL_STRING(name, event.name);
  TEST_ASSERT_EQUAL_UINT32(sizeof old_pixels, event.bytes);
  TEST_ASSERT_NULL(pn_assets_receiver()->incoming);
  assert_inventory(name);
  assert_file(name, pixels);
}

static void store_and_render(const char* name) {
  const pc_asset_begin_t begin = begin_of(name, old_pixels);
  TEST_ASSERT_FALSE(relay_event(pc_asset_receive_begin(pn_assets_receiver(), &begin)).has_result);
  finish_asset(name, old_pixels);
  TEST_ASSERT_TRUE(pn_assets_poll());
  pn_assets_retire();
  (void)assert_current(name, old_pixels);
  TEST_ASSERT_EQUAL_UINT(1, asset_stub_attempts);
  TEST_ASSERT_EQUAL_UINT(0, asset_stub_releases);
}

static void drop_asset(const char* name) {
  const pc_asset_drop_t drop = {.names = {{name, strlen(name)}}, .count = 1};
  const pc_asset_event_t event = relay_event(pc_asset_receive_drop(pn_assets_receiver(), &drop));
  TEST_ASSERT_TRUE(event.changed);
  TEST_ASSERT_FALSE(event.has_result);
  TEST_ASSERT_EQUAL_size_t(1, event.removed);
  assert_inventory(NULL);
  assert_file(name, NULL);
}

static const char* removed_name;
static const uint8_t* reader_pixels;

static void render_during_reclaim(void) {
  /* The first allocation has failed, but the receiver has neither retried nor opened a transfer. The removed file
   * and inventory entry are already gone; only render snapshots own these frames. */
  TEST_ASSERT_EQUAL_UINT(2, asset_stub_attempts);
  TEST_ASSERT_NULL(pn_assets_receiver()->incoming);
  assert_inventory(NULL);
  assert_file(removed_name, NULL);
  TEST_ASSERT_EQUAL_UINT(0, asset_stub_releases);
  TEST_ASSERT_NOT_NULL(asset_stub_frames);
  TEST_ASSERT_EQUAL_MEMORY(old_pixels, reader_pixels, sizeof old_pixels);
  if (asset_stub_delays == 1U) {
    (void)assert_current(removed_name, old_pixels);
    TEST_ASSERT_TRUE(pn_assets_poll());
    (void)assert_current(NULL, NULL);
    /* Polling moved the old table to retired. It did not release its pixels or acknowledge this publication. */
    TEST_ASSERT_EQUAL_UINT(0, asset_stub_releases);
    TEST_ASSERT_EQUAL_MEMORY(old_pixels, reader_pixels, sizeof old_pixels);
  } else {
    TEST_ASSERT_EQUAL_UINT(2, asset_stub_delays);
    TEST_ASSERT_FALSE(pn_assets_poll());
    pn_assets_retire();
    TEST_ASSERT_EQUAL_UINT(1, asset_stub_releases);
    TEST_ASSERT_NULL(asset_stub_frames);
    /* Retirement is idempotent and there is still no retry until the waiting writer resumes. */
    pn_assets_retire();
    TEST_ASSERT_EQUAL_UINT(1, asset_stub_releases);
    TEST_ASSERT_EQUAL_UINT(2, asset_stub_attempts);
  }
}

static void begin_with_render_handback(bool replacing) {
  removed_name = replacing ? "same" : "old";
  const char* arriving_name = replacing ? "same" : "new";
  store_and_render(removed_name);
  reader_pixels = assert_current(removed_name, old_pixels);
  if (!replacing) {
    drop_asset(removed_name);
    (void)assert_current(removed_name, old_pixels);
    TEST_ASSERT_EQUAL_UINT(0, asset_stub_delays);
  }
  asset_stub_on_delay = render_during_reclaim;
  const pc_asset_begin_t begin = begin_of(arriving_name, new_pixels);
  const pc_asset_event_t event = relay_event(pc_asset_receive_begin(pn_assets_receiver(), &begin));
  asset_stub_on_delay = NULL;
  TEST_ASSERT_FALSE(event.has_result);
  TEST_ASSERT_EQUAL_INT(replacing, event.changed);
  TEST_ASSERT_EQUAL_UINT(2, asset_stub_delays);
  TEST_ASSERT_EQUAL_UINT32(2, asset_stub_ticks);
  TEST_ASSERT_EQUAL_UINT(3, asset_stub_attempts); /* initial store, failed attempt, one successful retry */
  TEST_ASSERT_EQUAL_UINT(1, asset_stub_releases);
  TEST_ASSERT_NOT_NULL(pn_assets_receiver()->incoming);
  assert_inventory(NULL);
  assert_file(arriving_name, NULL);
  finish_asset(arriving_name, new_pixels);
  (void)assert_current(NULL, NULL);
  TEST_ASSERT_TRUE(pn_assets_poll());
  pn_assets_retire();
  (void)assert_current(arriving_name, new_pixels);
  TEST_ASSERT_EQUAL_UINT(1, asset_stub_releases);
}

static void test_begin_immediately_after_drop(void) {
  begin_with_render_handback(false);
}

static void test_replacement_publishes_inside_reclaim(void) {
  /* No caller publication can run between removal and reclaim: both happen inside this begin. */
  begin_with_render_handback(true);
}

static void reader_withholds_acknowledgement(void) {
  TEST_ASSERT_EQUAL_UINT(2, asset_stub_attempts);
  TEST_ASSERT_EQUAL_UINT(0, asset_stub_releases);
  TEST_ASSERT_NOT_NULL(asset_stub_frames);
  TEST_ASSERT_NULL(pn_assets_receiver()->incoming);
  (void)assert_current("old", old_pixels);
  assert_inventory(NULL);
  assert_file("old", NULL);
}

static void test_reclaim_deadline_and_recovery(void) {
  store_and_render("old");
  reader_pixels = assert_current("old", old_pixels);
  drop_asset("old");
  const pc_asset_begin_t begin = begin_of("new", new_pixels);
  asset_stub_on_delay = reader_withholds_acknowledgement;
  const pc_asset_event_t event = relay_event(pc_asset_receive_begin(pn_assets_receiver(), &begin));
  asset_stub_on_delay = NULL;
  TEST_ASSERT_TRUE(event.has_result);
  TEST_ASSERT_EQUAL_INT(PC_ASSET_NO_SPACE, event.result);
  TEST_ASSERT_EQUAL_STRING("new", event.name);
  TEST_ASSERT_EQUAL_UINT32(sizeof new_pixels, event.bytes);
  TEST_ASSERT_FALSE(event.changed);
  TEST_ASSERT_EQUAL_UINT32(250, asset_stub_ticks);
  TEST_ASSERT_EQUAL_UINT(250, asset_stub_delays);
  TEST_ASSERT_EQUAL_UINT(2, asset_stub_attempts); /* no allocation retry when the wait times out */
  TEST_ASSERT_EQUAL_UINT(0, asset_stub_releases);
  TEST_ASSERT_NULL(pn_assets_receiver()->incoming);
  TEST_ASSERT_NULL(pn_assets_receiver()->writer.file);
  TEST_ASSERT_EQUAL_UINT32(0, pn_assets_receiver()->received);
  assert_inventory(NULL);
  assert_file("old", NULL);
  assert_file("new", NULL);
  (void)assert_current("old", old_pixels);

  /* Timing out does not invalidate the reader. A later render frame can still take and retire the removal. */
  TEST_ASSERT_TRUE(pn_assets_poll());
  (void)assert_current(NULL, NULL);
  TEST_ASSERT_EQUAL_MEMORY(old_pixels, reader_pixels, sizeof old_pixels);
  TEST_ASSERT_EQUAL_UINT(0, asset_stub_releases);
  pn_assets_retire();
  TEST_ASSERT_EQUAL_UINT(1, asset_stub_releases);
  TEST_ASSERT_NULL(asset_stub_frames);
  TEST_ASSERT_FALSE(relay_event(pc_asset_receive_begin(pn_assets_receiver(), &begin)).has_result);
  TEST_ASSERT_EQUAL_UINT(3, asset_stub_attempts);
  TEST_ASSERT_EQUAL_UINT(250, asset_stub_delays); /* free memory is taken without another wait */
  finish_asset("new", new_pixels);
  TEST_ASSERT_TRUE(pn_assets_poll());
  pn_assets_retire();
  (void)assert_current("new", new_pixels);
}

static void retire_older_generation_during_reclaim(void) {
  TEST_ASSERT_EQUAL_UINT(2, asset_stub_attempts);
  TEST_ASSERT_EQUAL_UINT(0, asset_stub_releases);
  TEST_ASSERT_NOT_NULL(asset_stub_frames);
  TEST_ASSERT_NULL(pn_assets_receiver()->incoming);
  TEST_ASSERT_EQUAL_MEMORY(old_pixels, reader_pixels, sizeof old_pixels);
  assert_inventory(NULL);
  assert_file("old", NULL);
  if (asset_stub_delays == 1U) {
    /* A render poll before this begin left an older table pending retirement. Its acknowledgement is newer than
     * the previous ack, but older than the reclaim publication, and must not satisfy this wait. */
    pn_assets_retire();
    (void)assert_current("old", old_pixels);
    TEST_ASSERT_EQUAL_UINT(0, asset_stub_releases);
  } else if (asset_stub_delays == 2U) {
    /* Getting here proves the stale acknowledgement did not release the writer. Take the requested publication,
     * skipping the queued drop it superseded, but do not acknowledge it yet. */
    TEST_ASSERT_TRUE(pn_assets_poll());
    (void)assert_current(NULL, NULL);
    TEST_ASSERT_EQUAL_UINT(0, asset_stub_releases);
    TEST_ASSERT_EQUAL_MEMORY(old_pixels, reader_pixels, sizeof old_pixels);
  } else {
    TEST_ASSERT_EQUAL_UINT(3, asset_stub_delays);
    pn_assets_retire();
    TEST_ASSERT_EQUAL_UINT(1, asset_stub_releases);
    TEST_ASSERT_NULL(asset_stub_frames);
    TEST_ASSERT_EQUAL_UINT(2, asset_stub_attempts);
  }
}

static void test_older_ack_cannot_satisfy_newer_reclaim(void) {
  store_and_render("old");
  reader_pixels = assert_current("old", old_pixels);
  pn_assets_publish();
  TEST_ASSERT_TRUE(pn_assets_poll()); /* leave an older retirement pending */
  (void)assert_current("old", old_pixels);
  drop_asset("old");
  const pc_asset_begin_t begin = begin_of("new", new_pixels);
  asset_stub_on_delay = retire_older_generation_during_reclaim;
  const pc_asset_event_t event = relay_event(pc_asset_receive_begin(pn_assets_receiver(), &begin));
  asset_stub_on_delay = NULL;
  TEST_ASSERT_FALSE(event.has_result);
  TEST_ASSERT_FALSE(event.changed);
  TEST_ASSERT_EQUAL_UINT(3, asset_stub_delays);
  TEST_ASSERT_EQUAL_UINT32(3, asset_stub_ticks);
  TEST_ASSERT_EQUAL_UINT(3, asset_stub_attempts);
  TEST_ASSERT_EQUAL_UINT(1, asset_stub_releases);
  TEST_ASSERT_NOT_NULL(pn_assets_receiver()->incoming);
  finish_asset("new", new_pixels);
  TEST_ASSERT_TRUE(pn_assets_poll());
  pn_assets_retire();
  (void)assert_current("new", new_pixels);
  TEST_ASSERT_EQUAL_UINT(1, asset_stub_releases);
}

int main(int argc, char** argv) {
  if (argc != 2) {
    return 2;
  }
  UNITY_BEGIN();
  if (strcmp(argv[1], "boot") == 0) {
    RUN_TEST(test_boot_publishes_empty_table);
  } else if (strcmp(argv[1], "drop") == 0) {
    RUN_TEST(test_begin_immediately_after_drop);
  } else if (strcmp(argv[1], "replace") == 0) {
    RUN_TEST(test_replacement_publishes_inside_reclaim);
  } else if (strcmp(argv[1], "timeout") == 0) {
    RUN_TEST(test_reclaim_deadline_and_recovery);
  } else if (strcmp(argv[1], "stale") == 0) {
    RUN_TEST(test_older_ack_cannot_satisfy_newer_reclaim);
  } else {
    return 2;
  }
  return UNITY_END();
}
