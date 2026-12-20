/* Host tests of the screen store and the screen lines (spec 224 AC-2, AC-14). */
#include <errno.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#include "pc_screen_lines.h"
#include "pc_store.h"
#include "unity.h"

static char dir[] = "/tmp/panelator-store-XXXXXX";
static uint8_t buffer[PC_STORE_MAX_BYTES];

void setUp(void) {
  (void)snprintf(dir, sizeof dir, "/tmp/panelator-store-XXXXXX");
  TEST_ASSERT_NOT_NULL(mkdtemp(dir));
}

void tearDown(void) {
  char path[160];
  (void)snprintf(path, sizeof path, "%s/screen.cbor", dir);
  (void)remove(path);
  (void)snprintf(path, sizeof path, "%s/screen.tmp", dir);
  (void)remove(path);
  (void)rmdir(dir);
}

static void put_file(const char* name, const void* data, size_t n) {
  char path[160];
  (void)snprintf(path, sizeof path, "%s/%s", dir, name);
  FILE* f = fopen(path, "wb");
  TEST_ASSERT_NOT_NULL(f);
  TEST_ASSERT_EQUAL_size_t(n, fwrite(data, 1, n, f));
  (void)fclose(f);
}

static bool exists(const char* name) {
  char path[160];
  (void)snprintf(path, sizeof path, "%s/%s", dir, name);
  return access(path, F_OK) == 0;
}

/* The nth call (counting from 1) of all the io functions fails. */
static int calls;
static int fail_at;

static bool fails(void) {
  calls++;
  return calls == fail_at;
}

static FILE* t_open(const char* path, const char* mode) {
  return fails() ? NULL : fopen(path, mode);
}

static size_t t_write(const void* data, size_t size, FILE* file) {
  return fails() ? 0U : fwrite(data, 1, size, file);
}

static int t_flush(FILE* file) {
  return fails() ? EOF : fflush(file);
}

static int t_close(FILE* file) {
  const int r = fclose(file);
  return fails() ? EOF : r;
}

static int t_rename(const char* a, const char* b) {
  return fails() ? -1 : rename(a, b);
}

static int t_remove(const char* path) {
  return remove(path); /* removing a stale file is best effort and not counted */
}

static const pc_store_io_t k_faulty = {t_open, t_write, t_flush, t_close, t_rename, t_remove};

static void test_save_then_load(void) {
  const pc_store_t store = {dir, NULL};
  size_t length = 99;
  TEST_ASSERT_EQUAL_INT(PC_STORE_NONE, pc_store_load(&store, buffer, sizeof buffer, &length));
  const uint8_t message[] = {1, 2, 3, 0, 255};
  TEST_ASSERT_EQUAL_INT(PC_STORE_OK, pc_store_save(&store, message, sizeof message));
  TEST_ASSERT_EQUAL_INT(PC_STORE_OK, pc_store_load(&store, buffer, sizeof buffer, &length));
  TEST_ASSERT_EQUAL_size_t(sizeof message, length);
  TEST_ASSERT_EQUAL_MEMORY(message, buffer, length);
  TEST_ASSERT_FALSE(exists("screen.tmp"));
}

static void test_a_failure_at_each_step_keeps_the_old_screen(void) {
  const pc_store_t store = {dir, &k_faulty};
  const uint8_t before[] = {9, 9, 9};
  const uint8_t after[] = {1, 2, 3, 4};
  fail_at = 0;
  TEST_ASSERT_EQUAL_INT(PC_STORE_OK, pc_store_save(&store, before, sizeof before));
  for (int step = 1; step <= 5; step++) {
    calls = 0;
    fail_at = step;
    TEST_ASSERT_EQUAL_INT_MESSAGE(PC_STORE_FAILED, pc_store_save(&store, after, sizeof after), "the failure is returned");
    size_t length = 0;
    fail_at = 0;
    TEST_ASSERT_EQUAL_INT(PC_STORE_OK, pc_store_load(&store, buffer, sizeof buffer, &length));
    TEST_ASSERT_EQUAL_size_t(sizeof before, length);
    TEST_ASSERT_EQUAL_MEMORY(before, buffer, length);
    TEST_ASSERT_FALSE(exists("screen.tmp"));
  }
  calls = 0;
  fail_at = 6; /* there are five steps; none fails */
  TEST_ASSERT_EQUAL_INT(PC_STORE_OK, pc_store_save(&store, after, sizeof after));
}

static void test_a_stale_tmp_is_removed(void) {
  const pc_store_t store = {dir, NULL};
  size_t length = 0;
  put_file("screen.tmp", "x", 1);
  TEST_ASSERT_EQUAL_INT(PC_STORE_NONE, pc_store_load(&store, buffer, sizeof buffer, &length));
  TEST_ASSERT_FALSE(exists("screen.tmp"));
  put_file("screen.tmp", "x", 1);
  const uint8_t message[] = {7};
  TEST_ASSERT_EQUAL_INT(PC_STORE_OK, pc_store_save(&store, message, 1));
  TEST_ASSERT_FALSE(exists("screen.tmp"));
}

static void test_too_long_or_unreadable_is_invalid_and_left(void) {
  const pc_store_t store = {dir, NULL};
  size_t length = 0;
  static uint8_t big[PC_STORE_MAX_BYTES + 1U];
  memset(big, 7, sizeof big);
  put_file("screen.cbor", big, PC_STORE_MAX_BYTES);
  TEST_ASSERT_EQUAL_INT(PC_STORE_OK, pc_store_load(&store, buffer, sizeof buffer, &length));
  TEST_ASSERT_EQUAL_size_t(PC_STORE_MAX_BYTES, length);
  put_file("screen.cbor", big, sizeof big);
  TEST_ASSERT_EQUAL_INT(PC_STORE_INVALID, pc_store_load(&store, buffer, sizeof buffer, &length));
  TEST_ASSERT_TRUE(exists("screen.cbor"));
  TEST_ASSERT_EQUAL_INT(PC_STORE_FAILED, pc_store_save(&store, big, sizeof big));
  /* A directory where the file should be is unreadable. */
  const pc_store_t bad = {"/nonexistent-panelator-dir", NULL};
  TEST_ASSERT_EQUAL_INT(PC_STORE_NONE, pc_store_load(&bad, buffer, sizeof buffer, &length));
  TEST_ASSERT_EQUAL_INT(PC_STORE_FAILED, pc_store_save(&bad, big, 3));
}

static void test_lines(void) {
  char buf[256];
  pc_format_storage(buf, sizeof buf, PC_STORAGE_MOUNTED, 4063232, 20480);
  TEST_ASSERT_EQUAL_STRING("panelator storage state=mounted total=4063232 used=20480", buf);
  pc_format_storage(buf, sizeof buf, PC_STORAGE_FORMATTED, 1, 2);
  TEST_ASSERT_EQUAL_STRING("panelator storage state=formatted total=1 used=2", buf);
  pc_format_storage(buf, sizeof buf, PC_STORAGE_FAILED, 1, 2);
  TEST_ASSERT_EQUAL_STRING("panelator storage state=failed", buf);
  pc_format_widget(buf, sizeof buf, "panelator", "clock", "0.1.0", "clock");
  TEST_ASSERT_EQUAL_STRING("panelator widget namespace=panelator name=clock version=0.1.0 module=clock", buf);
  pc_format_hello(buf, sizeof buf, 80, "0.0.0-dev+gabc", 128, 64);
  TEST_ASSERT_EQUAL_STRING("panelator hello bytes=80 version=0.0.0-dev+gabc w=128 h=64", buf);
  pc_screen_line_t l = {.boot = false, .state = PC_SCREEN_APPLIED, .placements = 1, .bytes = 170, .sha256 = "ab", .stored = 1};
  pc_format_screen(buf, sizeof buf, &l);
  TEST_ASSERT_EQUAL_STRING("panelator screen source=push state=applied placements=1 bytes=170 sha256=ab stored=1", buf);
  l.state = PC_SCREEN_UNCHANGED;
  l.stored = -1;
  pc_format_screen(buf, sizeof buf, &l);
  TEST_ASSERT_EQUAL_STRING("panelator screen source=push state=unchanged sha256=ab", buf);
  l.stored = 0;
  pc_format_screen(buf, sizeof buf, &l);
  TEST_ASSERT_EQUAL_STRING("panelator screen source=push state=unchanged sha256=ab stored=0", buf);
  l.boot = true;
  l.state = PC_SCREEN_NONE;
  pc_format_screen(buf, sizeof buf, &l);
  TEST_ASSERT_EQUAL_STRING("panelator screen source=boot state=none", buf);
  l.state = PC_SCREEN_REFUSED;
  l.reason = "panel";
  pc_format_screen(buf, sizeof buf, &l);
  TEST_ASSERT_EQUAL_STRING("panelator screen source=boot state=refused reason=panel", buf);
  l.state = PC_SCREEN_FAILED;
  l.reason = "memory";
  pc_format_screen(buf, sizeof buf, &l);
  TEST_ASSERT_EQUAL_STRING("panelator screen source=boot state=failed reason=memory", buf);
  l.state = PC_SCREEN_REFUSED;
  l.reason = "config-depth";
  pc_format_screen(buf, sizeof buf, &l);
  TEST_ASSERT_EQUAL_STRING("panelator screen source=boot state=refused reason=config-depth", buf);
  const char* depth = "panelator config scene=screen i=15 error=config-depth max=64";
  TEST_ASSERT_EQUAL_INT((int)strlen(depth), pc_format_config_depth(buf, sizeof buf, "screen", 15));
  TEST_ASSERT_EQUAL_STRING(depth, buf);
  TEST_ASSERT_EQUAL_INT(-1, pc_format_config_depth(buf, strlen(depth), "screen", 15));
  TEST_ASSERT_EQUAL_STRING("", buf);
  char tight[8];
  TEST_ASSERT_EQUAL_INT(-1, pc_format_screen(tight, sizeof tight, &l));
  TEST_ASSERT_EQUAL_STRING("", tight);
}

int main(void) {
  UNITY_BEGIN();
  RUN_TEST(test_save_then_load);
  RUN_TEST(test_a_failure_at_each_step_keeps_the_old_screen);
  RUN_TEST(test_a_stale_tmp_is_removed);
  RUN_TEST(test_too_long_or_unreadable_is_invalid_and_left);
  RUN_TEST(test_lines);
  return UNITY_END();
}
