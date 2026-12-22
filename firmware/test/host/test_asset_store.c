/* Asset limits and metadata validation (spec 376 AC-1). */
#include <stdint.h>
#include <string.h>

#include "pc_asset_store.h"
#include "unity.h"

void setUp(void) {
}
void tearDown(void) {
}

static void test_names(void) {
  TEST_ASSERT_TRUE(pc_asset_name_valid("a", 1));
  TEST_ASSERT_TRUE(pc_asset_name_valid("0-a9", 4));
  char name[65];
  memset(name, 'a', sizeof name);
  TEST_ASSERT_TRUE(pc_asset_name_valid(name, 64));
  TEST_ASSERT_FALSE(pc_asset_name_valid(name, 65));
  TEST_ASSERT_FALSE(pc_asset_name_valid(NULL, 1));
  TEST_ASSERT_FALSE(pc_asset_name_valid("", 0));
  TEST_ASSERT_FALSE(pc_asset_name_valid("-a", 2));
  TEST_ASSERT_FALSE(pc_asset_name_valid("A", 1));
  TEST_ASSERT_FALSE(pc_asset_name_valid("a/b", 3));
  TEST_ASSERT_FALSE(pc_asset_name_valid("a\0b", 3));
  const char non_ascii[] = {(char)0xff};
  TEST_ASSERT_FALSE(pc_asset_name_valid(non_ascii, sizeof non_ascii));
}

static void test_sizes(void) {
  uint32_t bytes = 77;
  TEST_ASSERT_TRUE(pc_asset_size(1, 1, 1, &bytes));
  TEST_ASSERT_EQUAL_UINT32(3, bytes);
  TEST_ASSERT_TRUE(pc_asset_size(1000, 1000, 1, &bytes));
  TEST_ASSERT_EQUAL_UINT32(PC_ASSET_MAX_BYTES, bytes);
  TEST_ASSERT_TRUE(pc_asset_size(1, 1, PC_ASSET_MAX_FRAMES, &bytes));
  TEST_ASSERT_TRUE(pc_asset_size(4096, 1, 1, &bytes));
  TEST_ASSERT_FALSE(pc_asset_size(0, 1, 1, &bytes));
  TEST_ASSERT_FALSE(pc_asset_size(1, 4097, 1, &bytes));
  TEST_ASSERT_FALSE(pc_asset_size(1, 1, 513, &bytes));
  TEST_ASSERT_FALSE(pc_asset_size(4096, 4096, 512, &bytes));
  TEST_ASSERT_FALSE(pc_asset_size(UINT32_MAX, UINT32_MAX, UINT32_MAX, &bytes));
  TEST_ASSERT_FALSE(pc_asset_size(1000, 1001, 1, &bytes));
  TEST_ASSERT_FALSE(pc_asset_size(1, 1, 1, NULL));
}

int main(void) {
  UNITY_BEGIN();
  RUN_TEST(test_names);
  RUN_TEST(test_sizes);
  return UNITY_END();
}
