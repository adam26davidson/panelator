/* Portable asset limits, atomic files, boot cleanup and ownership (spec 376). */
#include <dirent.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

#include "pc_asset_store.h"
#include "unity.h"

static char directory[] = "/tmp/panelator-assets-XXXXXX";
static pc_asset_store_t store;
static unsigned calls;
static unsigned fail_at;

void setUp(void) {
  (void)snprintf(directory, sizeof directory, "/tmp/panelator-assets-XXXXXX");
  TEST_ASSERT_NOT_NULL(mkdtemp(directory));
  store = (pc_asset_store_t){.files = {directory, NULL}};
  calls = 0;
  fail_at = 0;
}

static void path_of(char path[PC_ASSET_PATH_BYTES], const char* name) {
  const int n = snprintf(path, PC_ASSET_PATH_BYTES, "%s/%s", directory, name);
  TEST_ASSERT_TRUE(n > 0 && (size_t)n < PC_ASSET_PATH_BYTES);
}

static bool exists(const char* name) {
  char path[PC_ASSET_PATH_BYTES];
  path_of(path, name);
  return access(path, F_OK) == 0;
}

void tearDown(void) {
  pc_asset_store_clear(&store);
  char base[PC_ASSET_PATH_BYTES];
  path_of(base, "assets");
  DIR* dir = opendir(base);
  if (dir != NULL) {
    struct dirent* entry = NULL;
    while ((entry = readdir(dir)) != NULL) {
      if (strcmp(entry->d_name, ".") == 0 || strcmp(entry->d_name, "..") == 0) {
        continue;
      }
      char path[512];
      (void)snprintf(path, sizeof path, "%s/%s", base, entry->d_name);
      TEST_ASSERT_EQUAL_INT(0, remove(path));
    }
    TEST_ASSERT_EQUAL_INT(0, closedir(dir));
    TEST_ASSERT_EQUAL_INT(0, rmdir(base));
  }
  path_of(base, "asset.tmp");
  (void)remove(base);
  TEST_ASSERT_EQUAL_INT(0, rmdir(directory));
}

static pc_asset_metadata_t metadata(const char* name, uint32_t width, uint32_t height) {
  pc_asset_metadata_t m = {.width = width, .height = height, .frames = 1};
  TEST_ASSERT_TRUE(pc_asset_size(width, height, 1, &m.bytes));
  (void)snprintf(m.name, sizeof m.name, "%s", name);
  return m;
}

static void save(const pc_asset_metadata_t* m) {
  pc_asset_writer_t writer = {0};
  TEST_ASSERT_TRUE(pc_asset_write_begin(&writer, &store, m));
  uint8_t bytes[PC_ASSET_CHUNK_BYTES];
  memset(bytes, 42, sizeof bytes);
  for (uint32_t at = 0; at < m->bytes;) {
    const size_t n = m->bytes - at < sizeof bytes ? m->bytes - at : sizeof bytes;
    TEST_ASSERT_TRUE(pc_asset_write_chunk(&writer, bytes, n));
    at += (uint32_t)n;
  }
  TEST_ASSERT_TRUE(pc_asset_write_commit(&writer));
  TEST_ASSERT_FALSE(exists("asset.tmp"));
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

static void test_longest_name_and_boot_readback(void) {
  char name[65];
  memset(name, 'a', 64);
  name[64] = '\0';
  const pc_asset_metadata_t m = metadata(name, 8, 2);
  save(&m);
  const pc_asset_boot_t boot = pc_asset_store_boot(&store);
  TEST_ASSERT_FALSE(boot.failed);
  TEST_ASSERT_EQUAL_size_t(0, boot.removed);
  TEST_ASSERT_EQUAL_size_t(1, store.count);
  TEST_ASSERT_EQUAL_UINT32(48, store.bytes);
  const pc_stored_asset_t* a = pc_asset_store_find(&store, name);
  TEST_ASSERT_NOT_NULL(a);
  TEST_ASSERT_EQUAL_STRING(name, a->metadata.name);
  TEST_ASSERT_EQUAL_UINT32(8, a->metadata.width);
  TEST_ASSERT_EQUAL_UINT32(2, a->metadata.height);
  TEST_ASSERT_EQUAL_UINT32(1, a->metadata.frames);
  for (size_t i = 0; i < a->metadata.bytes; i++) {
    TEST_ASSERT_EQUAL_UINT8(42, a->pixels[i]);
  }
}

static bool fails(void) {
  return ++calls == fail_at;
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
static int t_rename(const char* from, const char* to) {
  return fails() ? -1 : rename(from, to);
}
static const pc_store_io_t faulty = {.open = t_open, .write = t_write, .flush = t_flush, .close = t_close, .rename = t_rename};

static void test_every_write_step_failure_cleans_up(void) {
  const pc_asset_metadata_t m = metadata("asset", 1, 1);
  const uint8_t pixels[] = {1, 2, 3};
  store.files.io = &faulty;
  /* open, header write, chunk write, flush, close, rename */
  for (unsigned step = 1; step <= 6U; step++) {
    calls = 0;
    fail_at = step;
    pc_asset_writer_t writer = {0};
    bool ok = pc_asset_write_begin(&writer, &store, &m);
    if (ok) {
      ok = pc_asset_write_chunk(&writer, pixels, sizeof pixels);
    }
    if (ok) {
      ok = pc_asset_write_commit(&writer);
    }
    TEST_ASSERT_FALSE(ok);
    pc_asset_write_abort(&writer);
    TEST_ASSERT_FALSE(exists("assets/asset"));
    TEST_ASSERT_FALSE(exists("asset.tmp"));
  }
}

static void put(const char* name, const void* bytes, size_t n) {
  char path[PC_ASSET_PATH_BYTES];
  path_of(path, name);
  FILE* f = fopen(path, "wb");
  TEST_ASSERT_NOT_NULL(f);
  TEST_ASSERT_EQUAL_size_t(n, fwrite(bytes, 1, n, f));
  TEST_ASSERT_EQUAL_INT(0, fclose(f));
}

static void test_boot_cleans_invalid_files(void) {
  const pc_asset_metadata_t a = metadata("valid", 1, 1);
  save(&a);
  put("assets/short", "x", 1);
  const uint8_t bad_header[16] = {0};
  put("assets/header", bad_header, sizeof bad_header);
  put("assets/INVALID", "x", 1);
  char long_path[80] = "assets/";
  memset(long_path + 7, 'a', 65);
  long_path[72] = '\0';
  put(long_path, "x", 1);
  const pc_asset_metadata_t b = metadata("truncated", 1, 1);
  save(&b);
  char path[PC_ASSET_PATH_BYTES];
  path_of(path, "assets/truncated");
  TEST_ASSERT_EQUAL_INT(0, truncate(path, PC_ASSET_HEADER_BYTES + 2U));
  const pc_asset_metadata_t c = metadata("oversized", 1, 1);
  save(&c);
  path_of(path, "assets/oversized");
  FILE* f = fopen(path, "ab");
  TEST_ASSERT_NOT_NULL(f);
  TEST_ASSERT_NOT_EQUAL(EOF, fputc(1, f));
  TEST_ASSERT_EQUAL_INT(0, fclose(f));
  put("asset.tmp", "stale", 5);
  const pc_asset_boot_t boot = pc_asset_store_boot(&store);
  TEST_ASSERT_FALSE(boot.failed);
  TEST_ASSERT_EQUAL_size_t(7, boot.removed);
  TEST_ASSERT_EQUAL_size_t(1, store.count);
  TEST_ASSERT_NOT_NULL(pc_asset_store_find(&store, "valid"));
  TEST_ASSERT_FALSE(exists("asset.tmp"));
  TEST_ASSERT_FALSE(exists("assets/truncated"));
}

static void test_boot_selects_bytewise_first_64(void) {
  for (unsigned i = 65; i > 0U; i--) {
    char name[10];
    (void)snprintf(name, sizeof name, "a%02u", i);
    const pc_asset_metadata_t m = metadata(name, 1, 1);
    save(&m);
  }
  const pc_asset_boot_t boot = pc_asset_store_boot(&store);
  TEST_ASSERT_FALSE(boot.failed);
  TEST_ASSERT_EQUAL_size_t(1, boot.removed);
  TEST_ASSERT_EQUAL_size_t(64, store.count);
  TEST_ASSERT_EQUAL_STRING("a01", store.held[0]->metadata.name);
  TEST_ASSERT_EQUAL_STRING("a64", store.held[63]->metadata.name);
  TEST_ASSERT_FALSE(exists("assets/a65"));
}

static void test_boot_budget_and_reference_lifetime(void) {
  const pc_asset_metadata_t b = metadata("b", 1000, 1000);
  const pc_asset_metadata_t a = metadata("a", 1000, 167);
  save(&b);
  save(&a);
  const pc_asset_boot_t boot = pc_asset_store_boot(&store);
  TEST_ASSERT_FALSE(boot.failed);
  TEST_ASSERT_EQUAL_size_t(1, boot.removed);
  TEST_ASSERT_EQUAL_UINT32(501000, store.bytes);
  pc_stored_asset_t* asset = pc_asset_store_find(&store, "a");
  TEST_ASSERT_NOT_NULL(asset);
  pc_asset_retain(asset);
  TEST_ASSERT_TRUE(pc_asset_store_remove(&store, "a"));
  TEST_ASSERT_FALSE(pc_asset_store_remove(&store, "a"));
  TEST_ASSERT_FALSE(exists("assets/a"));
  TEST_ASSERT_EQUAL_UINT32(0, store.bytes);
  TEST_ASSERT_EQUAL_UINT8(42, asset->pixels[0]);
  pc_asset_release(asset);
}

static void* no_memory(size_t bytes) {
  (void)bytes;
  return NULL;
}
static void test_allocation_failure_and_invalid_metadata(void) {
  const pc_asset_metadata_t a = metadata("a", 1, 1);
  save(&a);
  store.allocator.allocate = no_memory;
  TEST_ASSERT_NULL(pc_asset_create(&store, &a));
  const pc_asset_boot_t boot = pc_asset_store_boot(&store);
  TEST_ASSERT_EQUAL_size_t(0, store.count);
  TEST_ASSERT_EQUAL_size_t(1, boot.removed);
  TEST_ASSERT_FALSE(exists("assets/a"));
  pc_asset_metadata_t bad = a;
  bad.bytes++;
  pc_asset_writer_t writer = {0};
  TEST_ASSERT_FALSE(pc_asset_write_begin(&writer, &store, &bad));
  TEST_ASSERT_FALSE(pc_asset_write_chunk(&writer, (const uint8_t*)"x", 1));
  TEST_ASSERT_FALSE(pc_asset_write_commit(&writer));
}

int main(void) {
  UNITY_BEGIN();
  RUN_TEST(test_names);
  RUN_TEST(test_sizes);
  RUN_TEST(test_longest_name_and_boot_readback);
  RUN_TEST(test_every_write_step_failure_cleans_up);
  RUN_TEST(test_boot_cleans_invalid_files);
  RUN_TEST(test_boot_selects_bytewise_first_64);
  RUN_TEST(test_boot_budget_and_reference_lifetime);
  RUN_TEST(test_allocation_failure_and_invalid_metadata);
  return UNITY_END();
}
