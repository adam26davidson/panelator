/* The production mailbox and reclaim hook, with deterministic task interleavings and room for one frame allocation.
 * CTest starts a fresh process for each scenario: pn_assets' production static state is booted exactly once. */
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

int main(void) {
  UNITY_BEGIN();
  RUN_TEST(test_boot_publishes_empty_table);
  return UNITY_END();
}
