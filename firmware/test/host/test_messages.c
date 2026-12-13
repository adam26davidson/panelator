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
    const size_t n = pc_msg_encode_hello(f->version, (uint32_t)f->width, (uint32_t)f->height, out, sizeof out);
    TEST_ASSERT_EQUAL_size_t_MESSAGE(f->length, n, f->file);
    TEST_ASSERT_EQUAL_MEMORY_MESSAGE(f->bytes, out, n, f->file);
  }
}

static void test_hello_refusals(void) {
  uint8_t out[128];
  memset(out, 0xaa, sizeof out);
  TEST_ASSERT_EQUAL_size_t(0, pc_msg_encode_hello("", 128, 64, out, sizeof out));
  TEST_ASSERT_EQUAL_size_t(0, pc_msg_encode_hello("a\x7f", 128, 64, out, sizeof out));
  TEST_ASSERT_EQUAL_size_t(0, pc_msg_encode_hello("a\n", 128, 64, out, sizeof out));
  char longer[66];
  memset(longer, 'v', 65);
  longer[65] = '\0';
  TEST_ASSERT_EQUAL_size_t(0, pc_msg_encode_hello(longer, 128, 64, out, sizeof out));
  TEST_ASSERT_EQUAL_size_t(0, pc_msg_encode_hello("v", 0, 64, out, sizeof out));
  TEST_ASSERT_EQUAL_size_t(0, pc_msg_encode_hello("v", 128, 16385, out, sizeof out));
  TEST_ASSERT_EQUAL_size_t(0, pc_msg_encode_hello("v", 16384, 1, out, 10));
  TEST_ASSERT_GREATER_THAN_size_t(0, pc_msg_encode_hello("v", 16384, 1, out, sizeof out));
  /* A buffer one byte short writes nothing past it. */
  const size_t exact = pc_msg_encode_hello("0.0.0-dev", 128, 64, out, sizeof out);
  uint8_t small[128];
  memset(small, 0x55, sizeof small);
  TEST_ASSERT_EQUAL_size_t(0, pc_msg_encode_hello("0.0.0-dev", 128, 64, small, exact - 1U));
  for (size_t i = exact - 1U; i < sizeof small; i++) {
    TEST_ASSERT_EQUAL_UINT8(0x55, small[i]);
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

static pc_backend_msg_t time_msg;

static void test_time_fixtures_against_the_index(void) {
  size_t accepted = 0;
  size_t rejected = 0;
  for (size_t i = 0; i < fx_time_count; i++) {
    const fx_time_t* f = &fx_times[i];
    const pc_msg_kind_t kind = pc_msg_decode_backend(f->bytes, f->length, &time_msg);
    char message[160];
    (void)snprintf(message, sizeof message, "%s: got %s", f->file, pc_msg_kind_name(kind));
    if (f->accept == 0) {
      rejected++;
      TEST_ASSERT_EQUAL_STRING_MESSAGE(f->error, pc_msg_kind_name(kind), message);
      continue;
    }
    accepted++;
    TEST_ASSERT_EQUAL_INT_MESSAGE(PC_MSG_OK, kind, message);
    TEST_ASSERT_EQUAL_STRING_MESSAGE("time", pc_backend_type_name(time_msg.type), message);
    TEST_ASSERT_TRUE_MESSAGE(time_msg.unix_ms == f->unix_ms, message);
    TEST_ASSERT_EQUAL_STRING_MESSAGE(f->timezone, time_msg.timezone, message);
    TEST_ASSERT_EQUAL_STRING_MESSAGE(f->rule, time_msg.rule, message);
  }
  TEST_ASSERT_GREATER_THAN_size_t(0, accepted);
  TEST_ASSERT_GREATER_THAN_size_t(0, rejected);
}

static void test_time_truncations_and_mutations(void) {
  for (size_t i = 0; i < fx_time_count; i++) {
    const fx_time_t* f = &fx_times[i];
    if (f->accept == 0) {
      continue;
    }
    uint8_t* copy = malloc(f->length);
    TEST_ASSERT_NOT_NULL(copy);
    for (size_t cut = 0; cut < f->length; cut++) {
      uint8_t* exact = malloc(cut == 0U ? 1U : cut);
      TEST_ASSERT_NOT_NULL(exact);
      memcpy(exact, f->bytes, cut);
      TEST_ASSERT_EQUAL_INT_MESSAGE(PC_MSG_MALFORMED, pc_msg_decode_backend(exact, cut, &time_msg), f->file);
      free(exact);
    }
    for (size_t at = 0; at < f->length; at++) {
      for (unsigned v = 0; v < 256U; v++) {
        uint8_t* exact = malloc(f->length);
        TEST_ASSERT_NOT_NULL(exact);
        memcpy(exact, f->bytes, f->length);
        exact[at] = (uint8_t)v;
        (void)pc_msg_decode_backend(exact, f->length, &time_msg);
        free(exact);
      }
    }
    free(copy);
  }
}

static void test_time_limits_and_shapes(void) {
  /* {"type":"time","unix_ms":N,"timezone":"UTC","rule":"UTC0"} in a different member order. */
  const uint8_t ok[] = {0xa4, 0x64, 'r',  'u',  'l', 'e',  0x64, 'U', 'T',  'C',  '0', 0x68, 't', 'i', 'm',
                        'e',  'z',  'o',  'n',  'e', 0x63, 'U',  'T', 'C',  0x67, 'u', 'n',  'i', 'x', '_',
                        'm',  's',  0x00, 0x64, 't', 'y',  'p',  'e', 0x64, 't',  'i', 'm',  'e'};
  TEST_ASSERT_EQUAL_INT(PC_MSG_OK, pc_msg_decode_backend(ok, sizeof ok, &time_msg));
  TEST_ASSERT_TRUE(time_msg.unix_ms == 0U);
  TEST_ASSERT_EQUAL_STRING("UTC0", time_msg.rule);
  uint8_t big[sizeof ok + 8U];
  /* unix_ms as an 8-byte uint: 2^53 - 1 is accepted, 2^53 is a limit. */
  memcpy(big, ok, 32);
  big[32] = 0x1b;
  for (size_t i = 0; i < 8; i++) {
    big[33 + i] = 0;
  }
  memcpy(big + 41, ok + 33, sizeof ok - 33U);
  const size_t n = sizeof ok + 8U;
  big[40] = 0xff;
  big[39] = 0xff;
  big[38] = 0xff;
  big[37] = 0xff;
  big[36] = 0xff;
  big[35] = 0xff;
  big[34] = 0x1f;
  TEST_ASSERT_EQUAL_INT(PC_MSG_OK, pc_msg_decode_backend(big, n, &time_msg));
  TEST_ASSERT_TRUE(time_msg.unix_ms == 9007199254740991ULL);
  big[34] = 0x20;
  big[35] = 0;
  big[36] = 0;
  big[37] = 0;
  big[38] = 0;
  big[39] = 0;
  big[40] = 0;
  TEST_ASSERT_EQUAL_INT(PC_MSG_LIMIT, pc_msg_decode_backend(big, n, &time_msg));
  /* A negative unix_ms is a shape; a repeated member is a shape. */
  uint8_t neg[sizeof ok];
  memcpy(neg, ok, sizeof ok);
  neg[32] = 0x20;
  TEST_ASSERT_EQUAL_INT(PC_MSG_SHAPE, pc_msg_decode_backend(neg, sizeof neg, &time_msg));
  /* A timezone with a space is a limit. */
  uint8_t sp[sizeof ok];
  memcpy(sp, ok, sizeof ok);
  sp[22] = ' ';
  TEST_ASSERT_EQUAL_INT(PC_MSG_LIMIT, pc_msg_decode_backend(sp, sizeof sp, &time_msg));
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
  RUN_TEST(test_time_fixtures_against_the_index);
  RUN_TEST(test_time_truncations_and_mutations);
  RUN_TEST(test_time_limits_and_shapes);
  RUN_TEST(test_unknown_type_returns_the_name);
  RUN_TEST(test_other_shapes);
  RUN_TEST(test_mutations_and_truncations);
  RUN_TEST(test_random_inputs);
  return UNITY_END();
}
