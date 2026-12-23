/* Host tests of the hand-written relay messages against the fixtures of schemas/ (spec 224 AC-3, AC-4, AC-5). */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "fixture_tables.h"
#include "pc_cbor_msg.h"
#include "unity.h"

void setUp(void) {
}

void tearDown(void) {
}

static pc_screen_t screen;

static bool text_equals(pc_text_t t, const char* s) {
  return t.length == strlen(s) && memcmp(t.text, s, t.length) == 0;
}

static void test_tables_hold_what_the_tests_need(void) {
  size_t accepted = 0;
  size_t rejected = 0;
  for (size_t i = 0; i < fx_push_count; i++) {
    if (fx_pushes[i].accept != 0) {
      accepted++;
    } else {
      rejected++;
    }
  }
  TEST_ASSERT_GREATER_THAN_size_t(0, accepted);
  TEST_ASSERT_GREATER_THAN_size_t(0, rejected);
  TEST_ASSERT_GREATER_THAN_size_t(0, fx_hello_count);
}

static void test_pushes_against_the_index(void) {
  for (size_t i = 0; i < fx_push_count; i++) {
    const fx_push_t* f = &fx_pushes[i];
    pc_text_t type = {NULL, 0};
    const pc_msg_kind_t kind = pc_msg_decode_config_push(f->bytes, f->length, &screen, &type);
    char message[160];
    (void)snprintf(message, sizeof message, "%s: got %s", f->file, pc_msg_kind_name(kind));
    if (f->accept == 0) {
      TEST_ASSERT_EQUAL_STRING_MESSAGE(f->error, pc_msg_kind_name(kind), message);
      continue;
    }
    TEST_ASSERT_EQUAL_INT_MESSAGE(PC_MSG_OK, kind, message);
    TEST_ASSERT_EQUAL_INT_MESSAGE(f->panel_width, screen.panel_width, message);
    TEST_ASSERT_EQUAL_INT_MESSAGE(f->panel_height, screen.panel_height, message);
    TEST_ASSERT_EQUAL_size_t_MESSAGE(f->count, screen.count, message);
    for (size_t k = 0; k < f->count; k++) {
      const pc_placement_t* p = &screen.placements[k];
      const fx_placement_t* e = &f->placements[k];
      TEST_ASSERT_MESSAGE(text_equals(p->id, e->id) && text_equals(p->widget_namespace, e->ns) && text_equals(p->widget_name, e->name) &&
                              text_equals(p->widget_version, e->version) && text_equals(p->config, e->config),
                          message);
      TEST_ASSERT_EQUAL_INT_MESSAGE(e->x, p->x, message);
      TEST_ASSERT_EQUAL_INT_MESSAGE(e->y, p->y, message);
      TEST_ASSERT_EQUAL_INT_MESSAGE(e->width, p->width, message);
      TEST_ASSERT_EQUAL_INT_MESSAGE(e->height, p->height, message);
      TEST_ASSERT_EQUAL_INT_MESSAGE(e->z, p->z, message);
    }
  }
}

static void test_hello_against_the_index(void) {
  for (size_t i = 0; i < fx_hello_count; i++) {
    const fx_hello_t* f = &fx_hellos[i];
    uint8_t out[256];
    const size_t n =
        pc_msg_encode_hello(f->version, (uint32_t)f->width, (uint32_t)f->height, f->has_assets ? &f->assets : NULL, out, sizeof out);
    TEST_ASSERT_EQUAL_size_t_MESSAGE(f->length, n, f->file);
    TEST_ASSERT_EQUAL_MEMORY_MESSAGE(f->bytes, out, n, f->file);
  }
}

static void test_hello_refusals(void) {
  uint8_t out[128];
  memset(out, 0xaa, sizeof out);
  TEST_ASSERT_EQUAL_size_t(0, pc_msg_encode_hello("", 128, 64, NULL, out, sizeof out));
  TEST_ASSERT_EQUAL_size_t(0, pc_msg_encode_hello("a\x7f", 128, 64, NULL, out, sizeof out));
  TEST_ASSERT_EQUAL_size_t(0, pc_msg_encode_hello("a\n", 128, 64, NULL, out, sizeof out));
  char longer[66];
  memset(longer, 'v', 65);
  longer[65] = '\0';
  TEST_ASSERT_EQUAL_size_t(0, pc_msg_encode_hello(longer, 128, 64, NULL, out, sizeof out));
  TEST_ASSERT_EQUAL_size_t(0, pc_msg_encode_hello("v", 0, 64, NULL, out, sizeof out));
  TEST_ASSERT_EQUAL_size_t(0, pc_msg_encode_hello("v", 128, 16385, NULL, out, sizeof out));
  TEST_ASSERT_EQUAL_size_t(0, pc_msg_encode_hello("v", 16384, 1, NULL, out, 10));
  TEST_ASSERT_GREATER_THAN_size_t(0, pc_msg_encode_hello("v", 16384, 1, NULL, out, sizeof out));
  /* A buffer one byte short writes nothing past it. */
  const size_t exact = pc_msg_encode_hello("0.0.0-dev", 128, 64, NULL, out, sizeof out);
  uint8_t small[128];
  memset(small, 0x55, sizeof small);
  TEST_ASSERT_EQUAL_size_t(0, pc_msg_encode_hello("0.0.0-dev", 128, 64, NULL, small, exact - 1U));
  for (size_t i = exact - 1U; i < sizeof small; i++) {
    TEST_ASSERT_EQUAL_UINT8(0x55, small[i]);
  }
}

static void test_inventory_bounds_and_atomic_output(void) {
  pc_asset_inventory_entry_t entries[PC_ASSET_MAX_HELD];
  char names[PC_ASSET_MAX_HELD][PC_ASSET_NAME_MAX + 1U];
  for (size_t i = 0; i < PC_ASSET_MAX_HELD; i++) {
    memset(names[i], 'a', PC_ASSET_NAME_MAX);
    names[i][0] = (char)('a' + i / 26U);
    names[i][1] = (char)('a' + i % 26U);
    names[i][PC_ASSET_NAME_MAX] = '\0';
    entries[i] = (pc_asset_inventory_entry_t){names[i], PC_ASSET_MAX_BYTES};
  }
  pc_asset_inventory_t inventory = {entries, PC_ASSET_MAX_HELD};
  uint8_t out[6000];
  const size_t n = pc_msg_encode_hello("v", 1, 1, &inventory, out, sizeof out);
  TEST_ASSERT_GREATER_THAN_size_t(5000, n);
  /* The 3000000-byte count needs a shortest four-byte uint head. */
  TEST_ASSERT_EQUAL_UINT8(0x1a, out[n - 5U]);
  TEST_ASSERT_EQUAL_UINT8(0x00, out[n - 4U]);
  TEST_ASSERT_EQUAL_UINT8(0x2d, out[n - 3U]);
  TEST_ASSERT_EQUAL_UINT8(0xc6, out[n - 2U]);
  TEST_ASSERT_EQUAL_UINT8(0xc0, out[n - 1U]);
  memset(out, 0x55, sizeof out);
  TEST_ASSERT_EQUAL_size_t(0, pc_msg_encode_hello("v", 1, 1, &inventory, out, n - 1U));
  inventory.count++;
  TEST_ASSERT_EQUAL_size_t(0, pc_msg_encode_hello("v", 1, 1, &inventory, out, sizeof out));
  inventory.count = 1;
  entries[0].bytes = 0;
  TEST_ASSERT_EQUAL_size_t(0, pc_msg_encode_hello("v", 1, 1, &inventory, out, sizeof out));
  entries[0].bytes = PC_ASSET_MAX_BYTES + 1U;
  TEST_ASSERT_EQUAL_size_t(0, pc_msg_encode_hello("v", 1, 1, &inventory, out, sizeof out));
  entries[0].bytes = 1;
  entries[0].name = "-bad";
  TEST_ASSERT_EQUAL_size_t(0, pc_msg_encode_hello("v", 1, 1, &inventory, out, sizeof out));
  entries[0].name = NULL;
  TEST_ASSERT_EQUAL_size_t(0, pc_msg_encode_hello("v", 1, 1, &inventory, out, sizeof out));
  inventory.entries = NULL;
  TEST_ASSERT_EQUAL_size_t(0, pc_msg_encode_hello("v", 1, 1, &inventory, out, sizeof out));
  TEST_ASSERT_EQUAL_size_t(0, pc_msg_encode_asset_result("Bad", PC_ASSET_STORED, out, sizeof out));
  TEST_ASSERT_EQUAL_size_t(0, pc_msg_encode_asset_result("a", (pc_asset_result_t)-1, out, sizeof out));
  TEST_ASSERT_EQUAL_size_t(0, pc_msg_encode_asset_result("a", (pc_asset_result_t)4, out, sizeof out));
  for (size_t i = 0; i < sizeof out; i++) {
    TEST_ASSERT_EQUAL_UINT8(0x55, out[i]);
  }
  for (pc_asset_result_t r = PC_ASSET_STORED; r <= PC_ASSET_FAILED; r++) {
    TEST_ASSERT_GREATER_THAN_size_t(0, pc_msg_encode_asset_result(names[1], r, out, sizeof out));
  }
}

static const uint8_t* first_accepted(size_t* length) {
  for (size_t i = 0; i < fx_push_count; i++) {
    if (fx_pushes[i].accept != 0 && fx_pushes[i].count > 0U) {
      *length = fx_pushes[i].length;
      return fx_pushes[i].bytes;
    }
  }
  TEST_FAIL_MESSAGE("no accepted config push in the tables");
  return NULL;
}

static void test_unknown_type_returns_the_name(void) {
  /* {"type": "telemetry", "x": [1, 2]} */
  const uint8_t m[] = {0xa2, 0x64, 't', 'y', 'p', 'e', 0x69, 't', 'e', 'l', 'e', 'm', 'e', 't', 'r', 'y', 0x61, 'x', 0x82, 1, 2};
  pc_text_t type = {NULL, 0};
  TEST_ASSERT_EQUAL_INT(PC_MSG_UNKNOWN_TYPE, pc_msg_decode_config_push(m, sizeof m, &screen, &type));
  TEST_ASSERT_TRUE(text_equals(type, "telemetry"));
  TEST_ASSERT_EQUAL_INT(PC_MSG_UNKNOWN_TYPE, pc_msg_decode_config_push(m, sizeof m, &screen, NULL));
}

static void test_other_shapes(void) {
  const uint8_t bytes_item[] = {0x41, 0x01}; /* a byte string: the stub's filler */
  TEST_ASSERT_EQUAL_INT(PC_MSG_SHAPE, pc_msg_decode_config_push(bytes_item, sizeof bytes_item, &screen, NULL));
  TEST_ASSERT_TRUE(pc_msg_is_non_map_item(bytes_item, sizeof bytes_item));
  const uint8_t empty_map[] = {0xa0};
  TEST_ASSERT_EQUAL_INT(PC_MSG_SHAPE, pc_msg_decode_config_push(empty_map, sizeof empty_map, &screen, NULL));
  TEST_ASSERT_FALSE(pc_msg_is_non_map_item(empty_map, sizeof empty_map));
  TEST_ASSERT_FALSE(pc_msg_is_non_map_item(bytes_item, 1));
  TEST_ASSERT_EQUAL_INT(PC_MSG_MALFORMED, pc_msg_decode_config_push(NULL, 0, &screen, NULL));
  /* Heads need not be shortest: the type's text with a two-byte length. */
  const uint8_t wide[] = {0xa1, 0x78, 0x04, 't', 'y', 'p', 'e', 0x61, 'x'};
  TEST_ASSERT_EQUAL_INT(PC_MSG_UNKNOWN_TYPE, pc_msg_decode_config_push(wide, sizeof wide, &screen, NULL));
}

/* Every byte change of an accepted push is a value or a kind; every truncation is malformed. */
static void test_mutations_and_truncations(void) {
  for (size_t i = 0; i < fx_push_count; i++) {
    const fx_push_t* f = &fx_pushes[i];
    if (f->accept == 0) {
      continue;
    }
    uint8_t* copy = malloc(f->length);
    TEST_ASSERT_NOT_NULL(copy);
    for (size_t cut = 0; cut < f->length; cut++) {
      uint8_t* exact = malloc(cut == 0U ? 1U : cut);
      TEST_ASSERT_NOT_NULL(exact);
      memcpy(exact, f->bytes, cut);
      TEST_ASSERT_EQUAL_INT_MESSAGE(PC_MSG_MALFORMED, pc_msg_decode_config_push(exact, cut, &screen, NULL), f->file);
      free(exact);
    }
    for (size_t at = 0; at < f->length; at++) {
      for (unsigned v = 0; v < 256U; v++) {
        memcpy(copy, f->bytes, f->length);
        copy[at] = (uint8_t)v;
        (void)pc_msg_decode_config_push(copy, f->length, &screen, NULL);
      }
    }
    free(copy);
  }
}

static uint32_t rng_state = 0x2545f491U;

static uint32_t next_random(void) {
  rng_state ^= rng_state << 13U;
  rng_state ^= rng_state >> 17U;
  rng_state ^= rng_state << 5U;
  return rng_state;
}

static void test_random_inputs(void) {
  size_t length = 0;
  const uint8_t* seed = first_accepted(&length);
  for (unsigned n = 0; n < 100000U; n++) {
    const size_t size = next_random() % 4097U;
    uint8_t* buffer = malloc(size == 0U ? 1U : size);
    TEST_ASSERT_NOT_NULL(buffer);
    for (size_t i = 0; i < size; i++) {
      buffer[i] = (uint8_t)next_random();
    }
    /* A third start from a real push, so that the walk gets past the first bytes. */
    if (n % 3U == 0U && size > 0U) {
      memcpy(buffer, seed, size < length ? size : length);
    }
    (void)pc_msg_decode_config_push(buffer, size, &screen, NULL);
    free(buffer);
  }
}

int main(void) {
  UNITY_BEGIN();
  RUN_TEST(test_tables_hold_what_the_tests_need);
  RUN_TEST(test_pushes_against_the_index);
  RUN_TEST(test_hello_against_the_index);
  RUN_TEST(test_hello_refusals);
  RUN_TEST(test_inventory_bounds_and_atomic_output);
  RUN_TEST(test_unknown_type_returns_the_name);
  RUN_TEST(test_other_shapes);
  RUN_TEST(test_mutations_and_truncations);
  RUN_TEST(test_random_inputs);
  return UNITY_END();
}
