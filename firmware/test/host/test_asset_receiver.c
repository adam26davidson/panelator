#include <dirent.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#include "pc_asset_lines.h"
#include "pc_asset_receiver.h"
#include "unity.h"

static char directory[] = "/tmp/panelator-receive-XXXXXX";
static pc_asset_store_t store;
static pc_asset_receiver_t receiver;

void setUp(void) {
  (void)snprintf(directory, sizeof directory, "/tmp/panelator-receive-XXXXXX");
  TEST_ASSERT_NOT_NULL(mkdtemp(directory));
  store = (pc_asset_store_t){.files = {directory, NULL}};
  receiver = (pc_asset_receiver_t){.store = &store};
}

void tearDown(void) {
  pc_asset_receive_disconnect(&receiver);
  pc_asset_store_clear(&store);
  char base[256];
  (void)snprintf(base, sizeof base, "%s/assets", directory);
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
  TEST_ASSERT_EQUAL_INT(0, rmdir(directory));
}

static const uint8_t pixels[9] = {0, 1, 2, 3, 4, 5, 6, 7, 8};

static pc_asset_begin_t begin_of(const char* name) {
  pc_asset_begin_t begin = {.name = {name, strlen(name)}, .width = 3, .height = 1, .frames = 1, .bytes = sizeof pixels};
  pc_sha256_t hash;
  pc_sha256_init(&hash);
  pc_sha256_update(&hash, pixels, sizeof pixels);
  pc_sha256_finish(&hash, begin.sha256);
  return begin;
}

static pc_asset_event_t chunk(uint32_t offset, size_t length) {
  const pc_asset_chunk_t c = {.offset = offset, .data = pixels, .length = length};
  return pc_asset_receive_chunk(&receiver, &c);
}

static void test_three_chunks_and_boot_readback(void) {
  pc_asset_begin_t begin = begin_of("a");
  TEST_ASSERT_FALSE(pc_asset_receive_begin(&receiver, &begin).has_result);
  /* Metadata and hash are copied, not borrowed between messages. */
  begin.sha256[0] ^= 0xff;
  for (uint32_t at = 0; at < sizeof pixels; at += 3U) {
    const pc_asset_chunk_t c = {.offset = at, .data = pixels + at, .length = 3};
    const pc_asset_event_t event = pc_asset_receive_chunk(&receiver, &c);
    TEST_ASSERT_EQUAL_INT(at == 6U, event.has_result);
    if (event.has_result) {
      TEST_ASSERT_EQUAL_INT(PC_ASSET_STORED, event.result);
      TEST_ASSERT_EQUAL_STRING("a", event.name);
      TEST_ASSERT_EQUAL_UINT32(9, event.bytes);
      TEST_ASSERT_TRUE(event.changed);
    }
  }
  TEST_ASSERT_NULL(receiver.incoming);
  TEST_ASSERT_EQUAL_size_t(1, store.count);
  TEST_ASSERT_EQUAL_MEMORY(pixels, store.held[0]->pixels, sizeof pixels);
  pc_asset_store_clear(&store);
  TEST_ASSERT_FALSE(pc_asset_store_boot(&store).failed);
  TEST_ASSERT_EQUAL_size_t(1, store.count);
  TEST_ASSERT_EQUAL_MEMORY(pixels, store.held[0]->pixels, sizeof pixels);
}

static void test_gap_overlap_overrun_and_wrong_hash(void) {
  const pc_asset_begin_t begin = begin_of("a");
  for (unsigned scenario = 0; scenario < 4U; scenario++) {
    pc_asset_begin_t b = begin;
    if (scenario == 3U) {
      b.sha256[0] ^= 1;
    }
    TEST_ASSERT_FALSE(pc_asset_receive_begin(&receiver, &b).has_result);
    pc_asset_event_t event;
    if (scenario == 0U) {
      event = chunk(1, 3);
    } else if (scenario == 1U) {
      TEST_ASSERT_FALSE(chunk(0, 3).has_result);
      event = chunk(0, 3);
    } else if (scenario == 2U) {
      TEST_ASSERT_FALSE(chunk(0, 3).has_result);
      event = chunk(3, 9);
    } else {
      event = chunk(0, 9);
    }
    TEST_ASSERT_TRUE(event.has_result);
    TEST_ASSERT_EQUAL_INT(PC_ASSET_CORRUPT, event.result);
    TEST_ASSERT_NULL(receiver.incoming);
    TEST_ASSERT_EQUAL_size_t(0, store.count);
    TEST_ASSERT_FALSE(chunk(0, 3).has_result);
  }
  TEST_ASSERT_EQUAL_UINT64(4, receiver.ignored_chunks);
}

static void test_new_begin_drop_disconnect_and_replace(void) {
  const pc_asset_begin_t a = begin_of("a");
  const pc_asset_begin_t b = begin_of("b");
  TEST_ASSERT_FALSE(pc_asset_receive_begin(&receiver, &a).has_result);
  TEST_ASSERT_FALSE(chunk(0, 3).has_result);
  TEST_ASSERT_FALSE(pc_asset_receive_begin(&receiver, &b).has_result);
  TEST_ASSERT_EQUAL_STRING("b", receiver.incoming->metadata.name);
  pc_asset_drop_t drop = {.names = {{"a", 1}}, .count = 1};
  TEST_ASSERT_FALSE(pc_asset_receive_drop(&receiver, &drop).changed);
  TEST_ASSERT_NOT_NULL(receiver.incoming);
  drop.names[0] = (pc_text_t){"b", 1};
  TEST_ASSERT_FALSE(pc_asset_receive_drop(&receiver, &drop).has_result);
  TEST_ASSERT_NULL(receiver.incoming);
  TEST_ASSERT_FALSE(pc_asset_receive_begin(&receiver, &a).has_result);
  pc_asset_receive_disconnect(&receiver);
  TEST_ASSERT_NULL(receiver.incoming);
  TEST_ASSERT_FALSE(pc_asset_receive_begin(&receiver, &a).has_result);
  TEST_ASSERT_EQUAL_INT(PC_ASSET_STORED, chunk(0, 9).result);
  pc_stored_asset_t* old = store.held[0];
  pc_asset_retain(old);
  TEST_ASSERT_TRUE(pc_asset_receive_begin(&receiver, &a).changed);
  TEST_ASSERT_EQUAL_size_t(0, store.count);
  TEST_ASSERT_EQUAL_UINT8(0, old->pixels[0]);
  pc_asset_release(old);
  TEST_ASSERT_EQUAL_INT(PC_ASSET_STORED, chunk(0, 9).result);
  drop.names[0] = (pc_text_t){"a", 1};
  const pc_asset_event_t event = pc_asset_receive_drop(&receiver, &drop);
  TEST_ASSERT_TRUE(event.changed);
  TEST_ASSERT_EQUAL_size_t(1, event.removed);
  TEST_ASSERT_EQUAL_size_t(0, store.count);
}

static void* no_memory(size_t bytes) {
  (void)bytes;
  return NULL;
}
static void test_no_space_all_reasons_and_drop_room(void) {
  pc_asset_begin_t b = begin_of("b");
  store.allocator.allocate = no_memory;
  TEST_ASSERT_EQUAL_INT(PC_ASSET_NO_SPACE, pc_asset_receive_begin(&receiver, &b).result);
  TEST_ASSERT_FALSE(chunk(0, 9).has_result);
  store.allocator.allocate = NULL;
  store.bytes = PC_ASSET_BUDGET_BYTES;
  TEST_ASSERT_EQUAL_INT(PC_ASSET_NO_SPACE, pc_asset_receive_begin(&receiver, &b).result);
  store.bytes = 0;
  store.count = PC_ASSET_MAX_HELD;
  /* Populate a real full table so replacement/find scans remain valid. */
  for (size_t i = 0; i < store.count; i++) {
    pc_asset_metadata_t m = {.width = 1, .height = 1, .frames = 1, .bytes = 3};
    (void)snprintf(m.name, sizeof m.name, "a%02u", (unsigned)i);
    store.held[i] = pc_asset_create(&store, &m);
    TEST_ASSERT_NOT_NULL(store.held[i]);
    store.bytes += m.bytes;
  }
  TEST_ASSERT_EQUAL_INT(PC_ASSET_NO_SPACE, pc_asset_receive_begin(&receiver, &b).result);
  pc_asset_store_clear(&store);
  b = begin_of("b");
  TEST_ASSERT_FALSE(pc_asset_receive_begin(&receiver, &b).has_result);
  TEST_ASSERT_EQUAL_INT(PC_ASSET_STORED, chunk(0, 9).result);
  const pc_asset_drop_t drop = {.names = {{"b", 1}}, .count = 1};
  TEST_ASSERT_EQUAL_size_t(1, pc_asset_receive_drop(&receiver, &drop).removed);
  TEST_ASSERT_FALSE(pc_asset_receive_begin(&receiver, &b).has_result);
  TEST_ASSERT_EQUAL_INT(PC_ASSET_STORED, chunk(0, 9).result);
}

/* The device's memory in small: room for one asset. A reader (the render task's table) holds a reference of its own,
 * so a dropped asset's memory is free only once the reader lets go of it. */
static size_t live_assets;
static pc_stored_asset_t* reader_holds;
static unsigned reclaims;
static void* room_for_one(size_t bytes) {
  if (live_assets >= 1U) {
    return NULL;
  }
  live_assets++;
  return malloc(bytes);
}
static void give_back(void* memory) {
  live_assets--;
  free(memory);
}
static bool reader_lets_go(void) {
  reclaims++;
  pc_asset_release(reader_holds);
  reader_holds = NULL;
  return true;
}
static bool reader_keeps(void) {
  reclaims++;
  return false;
}
static void test_begin_after_drop_waits_for_the_reader(void) {
  store.allocator = (pc_asset_allocator_t){room_for_one, give_back, NULL};
  live_assets = 0;
  reclaims = 0;
  pc_asset_begin_t b = begin_of("b");
  pc_asset_begin_t c = begin_of("c");
  TEST_ASSERT_FALSE(pc_asset_receive_begin(&receiver, &b).has_result);
  TEST_ASSERT_EQUAL_INT(PC_ASSET_STORED, chunk(0, 9).result);
  reader_holds = store.held[0];
  pc_asset_retain(reader_holds);
  const pc_asset_drop_t drop_b = {.names = {{"b", 1}}, .count = 1};
  TEST_ASSERT_EQUAL_size_t(1, pc_asset_receive_drop(&receiver, &drop_b).removed);
  TEST_ASSERT_EQUAL_size_t(1, live_assets); /* dropped from the table, still held by the reader */

  /* With nothing to wait on, and with a reader that does not let go in time, the begin is refused. */
  TEST_ASSERT_EQUAL_INT(PC_ASSET_NO_SPACE, pc_asset_receive_begin(&receiver, &c).result);
  store.allocator.reclaim = reader_keeps;
  TEST_ASSERT_EQUAL_INT(PC_ASSET_NO_SPACE, pc_asset_receive_begin(&receiver, &c).result);
  TEST_ASSERT_EQUAL_UINT(1, reclaims);
  TEST_ASSERT_NULL(receiver.incoming);

  /* The reader lets go while the begin waits: the dropped room is free and the asset is taken. */
  store.allocator.reclaim = reader_lets_go;
  TEST_ASSERT_FALSE(pc_asset_receive_begin(&receiver, &c).has_result);
  TEST_ASSERT_EQUAL_UINT(2, reclaims);
  TEST_ASSERT_NULL(reader_holds);
  TEST_ASSERT_EQUAL_INT(PC_ASSET_STORED, chunk(0, 9).result);
  TEST_ASSERT_EQUAL_size_t(1, store.count);
  TEST_ASSERT_EQUAL_STRING("c", store.held[0]->metadata.name);

  /* A replaced name the reader still draws: the same wait, inside the begin that removes it. */
  reader_holds = store.held[0];
  pc_asset_retain(reader_holds);
  const pc_asset_event_t replaced = pc_asset_receive_begin(&receiver, &c);
  TEST_ASSERT_FALSE(replaced.has_result);
  TEST_ASSERT_TRUE(replaced.changed);
  TEST_ASSERT_EQUAL_UINT(3, reclaims);
  TEST_ASSERT_EQUAL_INT(PC_ASSET_STORED, chunk(0, 9).result);

  /* Memory that is there is taken without waiting, and a refusal by the budget waits for nothing. */
  const pc_asset_drop_t drop_c = {.names = {{"c", 1}}, .count = 1};
  TEST_ASSERT_EQUAL_size_t(1, pc_asset_receive_drop(&receiver, &drop_c).removed);
  TEST_ASSERT_EQUAL_size_t(0, live_assets);
  TEST_ASSERT_FALSE(pc_asset_receive_begin(&receiver, &b).has_result);
  store.bytes = PC_ASSET_BUDGET_BYTES;
  TEST_ASSERT_EQUAL_INT(PC_ASSET_NO_SPACE, pc_asset_receive_begin(&receiver, &c).result);
  store.bytes = 0;
  TEST_ASSERT_EQUAL_UINT(3, reclaims);
}

/* The injectable callback must use fopen's path/mode signature. */
// NOLINTNEXTLINE(bugprone-easily-swappable-parameters)
static FILE* fail_open(const char* path, const char* mode) {
  TEST_ASSERT_NOT_NULL(path);
  TEST_ASSERT_EQUAL_STRING("wb", mode);
  return NULL;
}
static size_t fail_write(const void* data, size_t size, FILE* file) {
  (void)data;
  (void)size;
  (void)file;
  return 0;
}
static void test_file_failures(void) {
  const pc_asset_begin_t b = begin_of("b");
  const pc_store_io_t open_failure = {.open = fail_open};
  store.files.io = &open_failure;
  TEST_ASSERT_EQUAL_INT(PC_ASSET_FAILED, pc_asset_receive_begin(&receiver, &b).result);
  store.files.io = NULL;
  TEST_ASSERT_FALSE(pc_asset_receive_begin(&receiver, &b).has_result);
  const pc_store_io_t write_failure = {.write = fail_write};
  store.files.io = &write_failure;
  TEST_ASSERT_EQUAL_INT(PC_ASSET_FAILED, chunk(0, 3).result);
  TEST_ASSERT_NULL(receiver.incoming);
  TEST_ASSERT_EQUAL_size_t(0, store.count);
  store.files.io = NULL;
}

static void test_streamed_sha256_standard_vector(void) {
  static const char message[] = "abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq";
  static const uint8_t expected[] = {0x24, 0x8d, 0x6a, 0x61, 0xd2, 0x06, 0x38, 0xb8, 0xe5, 0xc0, 0x26, 0x93, 0x0c, 0x3e, 0x60, 0x39,
                                     0xa3, 0x3c, 0xe4, 0x59, 0x64, 0xff, 0x21, 0x67, 0xf6, 0xec, 0xed, 0xd4, 0x19, 0xdb, 0x06, 0xc1};
  for (size_t step = 1; step <= sizeof message; step++) {
    pc_sha256_t hash;
    pc_sha256_init(&hash);
    for (size_t at = 0; at < sizeof message - 1U;) {
      const size_t n = sizeof message - 1U - at < step ? sizeof message - 1U - at : step;
      pc_sha256_update(&hash, (const uint8_t*)message + at, n);
      at += n;
    }
    uint8_t digest[32];
    pc_sha256_finish(&hash, digest);
    TEST_ASSERT_EQUAL_MEMORY(expected, digest, sizeof expected);
  }
}

static void test_streamed_sha256_million_a(void) {
  static const uint8_t expected[] = {0xcd, 0xc7, 0x6e, 0x5c, 0x99, 0x14, 0xfb, 0x92, 0x81, 0xa1, 0xc7, 0xe2, 0x84, 0xd7, 0x3e, 0x67,
                                     0xf1, 0x80, 0x9a, 0x48, 0xa4, 0x97, 0x20, 0x0e, 0x04, 0x6d, 0x39, 0xcc, 0xc7, 0x11, 0x2c, 0xd0};
  uint8_t block[1000];
  memset(block, 'a', sizeof block);
  pc_sha256_t hash;
  pc_sha256_init(&hash);
  for (size_t i = 0; i < 1000U; i++) {
    pc_sha256_update(&hash, block, sizeof block);
  }
  uint8_t digest[32];
  pc_sha256_finish(&hash, digest);
  TEST_ASSERT_EQUAL_MEMORY(expected, digest, sizeof expected);
}

static void test_asset_lines(void) {
  char out[256];
  TEST_ASSERT_GREATER_THAN_INT(0, pc_format_assets_boot(out, sizeof out, true, 1, 9, 2));
  TEST_ASSERT_EQUAL_STRING("panelator assets source=boot count=1 bytes=9 removed=2", out);
  TEST_ASSERT_GREATER_THAN_INT(0, pc_format_assets_boot(out, sizeof out, false, 0, 0, 0));
  TEST_ASSERT_EQUAL_STRING("panelator assets source=boot state=off", out);
  TEST_ASSERT_GREATER_THAN_INT(0, pc_format_asset_drop(out, sizeof out, 3, 2));
  TEST_ASSERT_EQUAL_STRING("panelator asset-drop names=3 removed=2", out);
  pc_asset_event_t event = {.has_result = true, .result = PC_ASSET_STORED, .name = "a", .bytes = 9};
  TEST_ASSERT_GREATER_THAN_INT(0, pc_format_asset_result(out, sizeof out, &event));
  TEST_ASSERT_EQUAL_STRING("panelator asset name=a result=stored bytes=9", out);
  for (pc_backend_type_t type = PC_BACKEND_ASSET_BEGIN; type <= PC_BACKEND_ASSET_DROP; type++) {
    TEST_ASSERT_GREATER_THAN_INT(0, pc_format_asset_refused(out, sizeof out, type, PC_MSG_SHAPE));
  }
  TEST_ASSERT_EQUAL_INT(-1, pc_format_asset_result(out, 1, &event));
  TEST_ASSERT_EQUAL_STRING("", out);
  TEST_ASSERT_EQUAL_INT(-1, pc_format_asset_drop(out, sizeof out, 1, 2));
  TEST_ASSERT_EQUAL_INT(-1, pc_format_asset_refused(out, sizeof out, PC_BACKEND_TIME, PC_MSG_SHAPE));
  TEST_ASSERT_EQUAL_INT(-1, pc_format_asset_refused(out, sizeof out, PC_BACKEND_ASSET_BEGIN, PC_MSG_OK));
}

int main(void) {
  UNITY_BEGIN();
  RUN_TEST(test_asset_lines);
  RUN_TEST(test_three_chunks_and_boot_readback);
  RUN_TEST(test_gap_overlap_overrun_and_wrong_hash);
  RUN_TEST(test_new_begin_drop_disconnect_and_replace);
  RUN_TEST(test_no_space_all_reasons_and_drop_room);
  RUN_TEST(test_begin_after_drop_waits_for_the_reader);
  RUN_TEST(test_file_failures);
  RUN_TEST(test_streamed_sha256_standard_vector);
  RUN_TEST(test_streamed_sha256_million_a);
  return UNITY_END();
}
