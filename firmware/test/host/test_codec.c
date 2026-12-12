/* Host tests of base64url, the auth encoder and the one backend-message decoder against the fixtures of schemas/
 * (spec 235 AC-3, AC-4). */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "fixture_tables.h"
#include "pc_cbor.h"
#include "pc_cbor_msg.h"
#include "unity.h"

void setUp(void) {
}

void tearDown(void) {
}

static pc_backend_msg_t msg;

static const char* const five_types[] = {"config_push", "challenge", "claim_code", "claimed", "factory_reset"};

static void test_tables_hold_what_the_tests_need(void) {
  for (size_t t = 1; t < 5U; t++) {
    size_t accepted = 0;
    for (size_t i = 0; i < fx_backend_count; i++) {
      accepted += fx_backends[i].accept != 0 && strcmp(fx_backends[i].type, five_types[t]) == 0 ? 1U : 0U;
    }
    TEST_ASSERT_GREATER_THAN_size_t_MESSAGE(0, accepted, five_types[t]);
  }
  TEST_ASSERT_GREATER_THAN_size_t(0, fx_auth_count);
  size_t rejected = 0;
  for (size_t i = 0; i < fx_backend_count; i++) {
    rejected += fx_backends[i].accept == 0 ? 1U : 0U;
  }
  TEST_ASSERT_GREATER_THAN_size_t(0, rejected);
}

static void test_backend_fixtures_against_the_index(void) {
  for (size_t i = 0; i < fx_backend_count; i++) {
    const fx_backend_t* f = &fx_backends[i];
    const pc_msg_kind_t kind = pc_msg_decode_backend(f->bytes, f->length, &msg);
    char message[160];
    (void)snprintf(message, sizeof message, "%s: got %s", f->file, pc_msg_kind_name(kind));
    if (f->accept == 0) {
      TEST_ASSERT_EQUAL_STRING_MESSAGE(f->error, pc_msg_kind_name(kind), message);
      continue;
    }
    TEST_ASSERT_EQUAL_INT_MESSAGE(PC_MSG_OK, kind, message);
    TEST_ASSERT_EQUAL_STRING_MESSAGE(f->type, pc_backend_type_name(msg.type), message);
    if (msg.type == PC_BACKEND_CHALLENGE) {
      TEST_ASSERT_EQUAL_MEMORY_MESSAGE(f->nonce, msg.nonce, sizeof msg.nonce, message);
    } else if (msg.type == PC_BACKEND_CLAIM_CODE) {
      TEST_ASSERT_EQUAL_STRING_MESSAGE(f->code, msg.code, message);
    } else if (msg.type == PC_BACKEND_CLAIMED) {
      TEST_ASSERT_EQUAL_STRING_MESSAGE(f->name, msg.name, message);
    }
  }
}

/* The one decoder reads a config push as pc_msg_decode_config_push does. */
static void test_config_push_fixtures_through_the_one_decoder(void) {
  size_t accepted = 0;
  for (size_t i = 0; i < fx_push_count; i++) {
    const fx_push_t* f = &fx_pushes[i];
    pc_screen_t alone;
    const pc_msg_kind_t want = pc_msg_decode_config_push(f->bytes, f->length, &alone, NULL);
    const pc_msg_kind_t got = pc_msg_decode_backend(f->bytes, f->length, &msg);
    TEST_ASSERT_EQUAL_INT_MESSAGE(want, got, f->file);
    if (got == PC_MSG_OK) {
      accepted++;
      TEST_ASSERT_EQUAL_INT_MESSAGE(PC_BACKEND_CONFIG_PUSH, msg.type, f->file);
      TEST_ASSERT_EQUAL_size_t_MESSAGE(alone.count, msg.screen.count, f->file);
    }
  }
  TEST_ASSERT_GREATER_THAN_size_t(0, accepted);
}

static void test_unknown_type_and_shapes(void) {
  /* {"type": "telemetry"} */
  const uint8_t unknown[] = {0xa1, 0x64, 't', 'y', 'p', 'e', 0x69, 't', 'e', 'l', 'e', 'm', 'e', 't', 'r', 'y'};
  TEST_ASSERT_EQUAL_INT(PC_MSG_UNKNOWN_TYPE, pc_msg_decode_backend(unknown, sizeof unknown, &msg));
  TEST_ASSERT_EQUAL_size_t(9, msg.unknown_type.length);
  /* factory_reset holds only type: a second member, a repeated type, a non-text type, no type are shape. */
  const uint8_t reset_extra[] = {0xa2, 0x64, 't', 'y', 'p', 'e', 0x6d, 'f', 'a',  'c', 't', 'o',
                                 'r',  'y',  '_', 'r', 'e', 's', 'e',  't', 0x61, 'x', 0x01};
  TEST_ASSERT_EQUAL_INT(PC_MSG_SHAPE, pc_msg_decode_backend(reset_extra, sizeof reset_extra, &msg));
  const uint8_t no_type[] = {0xa1, 0x61, 'x', 0x01};
  TEST_ASSERT_EQUAL_INT(PC_MSG_SHAPE, pc_msg_decode_backend(no_type, sizeof no_type, &msg));
  const uint8_t type_int[] = {0xa1, 0x64, 't', 'y', 'p', 'e', 0x01};
  TEST_ASSERT_EQUAL_INT(PC_MSG_SHAPE, pc_msg_decode_backend(type_int, sizeof type_int, &msg));
  const uint8_t twice[] = {0xa2, 0x64, 't', 'y', 'p', 'e', 0x61, 'a', 0x64, 't', 'y', 'p', 'e', 0x61, 'b'};
  TEST_ASSERT_EQUAL_INT(PC_MSG_SHAPE, pc_msg_decode_backend(twice, sizeof twice, &msg));
  const uint8_t item[] = {0x41, 0x01};
  TEST_ASSERT_EQUAL_INT(PC_MSG_SHAPE, pc_msg_decode_backend(item, sizeof item, &msg));
  TEST_ASSERT_EQUAL_INT(PC_MSG_MALFORMED, pc_msg_decode_backend(NULL, 0, &msg));
  const uint8_t trailing[] = {0xa1, 0x64, 't', 'y', 'p', 'e', 0x6d, 'f', 'a', 'c', 't', 'o', 'r', 'y', '_', 'r', 'e', 's', 'e', 't', 0x00};
  TEST_ASSERT_EQUAL_INT(PC_MSG_TRAILING_BYTES, pc_msg_decode_backend(trailing, sizeof trailing, &msg));
}

/* A message {"type": type, member: text}, either order, assembled here. */
// NOLINTNEXTLINE(bugprone-easily-swappable-parameters)
static size_t make(uint8_t* out, const char* type, const char* member, const char* text, bool member_first) {
  size_t at = 0;
  out[at++] = 0xa2;
  const char* const k[2] = {"type", member};
  const char* const v[2] = {type, text};
  for (size_t n = 0; n < 2U; n++) {
    const size_t i = member_first ? 1U - n : n;
    const size_t kl = strlen(k[i]);
    const size_t vl = strlen(v[i]);
    out[at++] = (uint8_t)(0x60U | kl);
    memcpy(out + at, k[i], kl);
    at += kl;
    out[at++] = 0x78;
    out[at++] = (uint8_t)vl;
    memcpy(out + at, v[i], vl);
    at += vl;
  }
  return at;
}

static pc_msg_kind_t decode_text(const char* type, const char* member, const char* text, bool member_first) {
  uint8_t buf[256];
  const size_t n = make(buf, type, member, text, member_first);
  return pc_msg_decode_backend(buf, n, &msg);
}

static void test_text_rules(void) {
  for (int order = 0; order < 2; order++) {
    const bool first = order == 1;
    TEST_ASSERT_EQUAL_INT(PC_MSG_OK, decode_text("claim_code", "code", "0123-ABCD", first));
    TEST_ASSERT_EQUAL_STRING("0123-ABCD", msg.code);
    TEST_ASSERT_EQUAL_INT(PC_MSG_OK, decode_text("claim_code", "code", "ZZZZ-9999", first));
    const char* const bad_codes[] = {"0123-abcd", "0123ABCD-", "0123-ABC",  "0123-ABCDE", "0123_ABCD", "I123-ABCD",
                                     "L123-ABCD", "O123-ABCD", "U123-ABCD", "0123-ABCI",  "",          "01234ABCD"};
    for (size_t i = 0; i < sizeof bad_codes / sizeof bad_codes[0]; i++) {
      TEST_ASSERT_EQUAL_INT_MESSAGE(PC_MSG_LIMIT, decode_text("claim_code", "code", bad_codes[i], first), bad_codes[i]);
    }
    TEST_ASSERT_EQUAL_INT(PC_MSG_OK, decode_text("claimed", "name", "a", first));
    TEST_ASSERT_EQUAL_INT(PC_MSG_OK, decode_text("claimed", "name", "a b", first));
    TEST_ASSERT_EQUAL_INT(PC_MSG_OK, decode_text("claimed", "name", "12345678901234567890123456789012", first));
    TEST_ASSERT_EQUAL_STRING("12345678901234567890123456789012", msg.name);
    TEST_ASSERT_EQUAL_INT(PC_MSG_LIMIT, decode_text("claimed", "name", "123456789012345678901234567890123", first));
    TEST_ASSERT_EQUAL_INT(PC_MSG_LIMIT, decode_text("claimed", "name", "", first));
    TEST_ASSERT_EQUAL_INT(PC_MSG_LIMIT, decode_text("claimed", "name", " a", first));
    TEST_ASSERT_EQUAL_INT(PC_MSG_LIMIT, decode_text("claimed", "name", "a ", first));
    TEST_ASSERT_EQUAL_INT(PC_MSG_LIMIT, decode_text("claimed", "name", "a\tb", first));
    TEST_ASSERT_EQUAL_INT(PC_MSG_LIMIT, decode_text("claimed", "name", "a\x7f", first));
    TEST_ASSERT_EQUAL_INT(PC_MSG_LIMIT, decode_text("claimed", "name", "caf\xc3\xa9", first));
    TEST_ASSERT_EQUAL_INT(PC_MSG_OK, decode_text("challenge", "nonce", "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8", first));
    TEST_ASSERT_EQUAL_INT(PC_MSG_LIMIT, decode_text("challenge", "nonce", "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh9", first));
    TEST_ASSERT_EQUAL_INT(PC_MSG_LIMIT, decode_text("challenge", "nonce", "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=", first));
    TEST_ASSERT_EQUAL_INT(PC_MSG_LIMIT, decode_text("challenge", "nonce", "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh", first));
    TEST_ASSERT_EQUAL_INT(PC_MSG_LIMIT, decode_text("challenge", "nonce", "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdH+8", first));
    /* Another variant's member name is a missing and an unknown member. */
    TEST_ASSERT_EQUAL_INT(PC_MSG_SHAPE, decode_text("claimed", "code", "a", first));
  }
}

/* The auth message, written by the encoder, is what the fixture holds. */
static void test_auth_against_the_index(void) {
  for (size_t i = 0; i < fx_auth_count; i++) {
    const fx_auth_t* f = &fx_auths[i];
    uint8_t out[512];
    const size_t n = pc_msg_encode_auth(f->public_key, f->signature, out, sizeof out);
    char message[128];
    (void)snprintf(message, sizeof message, "%s: encoder wrote %zu bytes, the fixture holds %zu", f->file, n, f->length);
    TEST_ASSERT_EQUAL_size_t_MESSAGE(f->length, n, message);
    TEST_ASSERT_EQUAL_MEMORY_MESSAGE(f->bytes, out, n, message);
    /* A buffer one byte short, or a point of another form, writes nothing. */
    uint8_t small[512];
    memset(small, 0x55, sizeof small);
    TEST_ASSERT_EQUAL_size_t(0, pc_msg_encode_auth(f->public_key, f->signature, small, n - 1U));
    for (size_t k = 0; k < sizeof small; k++) {
      TEST_ASSERT_EQUAL_UINT8(0x55, small[k]);
    }
    uint8_t point[PC_MSG_POINT_BYTES];
    memcpy(point, f->public_key, sizeof point);
    point[0] = 0x02;
    TEST_ASSERT_EQUAL_size_t(0, pc_msg_encode_auth(point, f->signature, small, sizeof small));
    TEST_ASSERT_EQUAL_UINT8(0x55, small[0]);
    TEST_ASSERT_EQUAL_size_t(n, pc_msg_encode_auth(f->public_key, f->signature, small, n));
  }
}

static void test_mutations_and_truncations(void) {
  for (size_t i = 0; i < fx_backend_count; i++) {
    const fx_backend_t* f = &fx_backends[i];
    if (f->accept == 0) {
      continue;
    }
    uint8_t* copy = malloc(f->length);
    TEST_ASSERT_NOT_NULL(copy);
    for (size_t cut = 0; cut < f->length; cut++) {
      uint8_t* exact = malloc(cut == 0U ? 1U : cut);
      TEST_ASSERT_NOT_NULL(exact);
      memcpy(exact, f->bytes, cut);
      TEST_ASSERT_EQUAL_INT_MESSAGE(PC_MSG_MALFORMED, pc_msg_decode_backend(exact, cut, &msg), f->file);
      free(exact);
    }
    for (size_t at = 0; at < f->length; at++) {
      for (unsigned v = 0; v < 256U; v++) {
        memcpy(copy, f->bytes, f->length);
        copy[at] = (uint8_t)v;
        const pc_msg_kind_t kind = pc_msg_decode_backend(copy, f->length, &msg);
        TEST_ASSERT_TRUE_MESSAGE(kind <= PC_MSG_LIMIT, f->file);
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
  for (unsigned n = 0; n < 100000U; n++) {
    const size_t size = next_random() % 4097U;
    uint8_t* buffer = malloc(size == 0U ? 1U : size);
    TEST_ASSERT_NOT_NULL(buffer);
    for (size_t i = 0; i < size; i++) {
      buffer[i] = (uint8_t)next_random();
    }
    /* Two starts in three from a real message, so that the walk gets past the first bytes. */
    if (n % 3U != 0U && size > 0U) {
      const fx_backend_t* f = &fx_backends[n % fx_backend_count];
      memcpy(buffer, f->bytes, size < f->length ? size : f->length);
      if (n % 3U == 2U && size > 0U) {
        buffer[next_random() % size] = (uint8_t)next_random();
      }
    }
    (void)pc_msg_decode_backend(buffer, size, &msg);
    free(buffer);
  }
}

static void test_base64url_round_trips_at_every_length_class(void) {
  uint8_t data[80];
  for (size_t i = 0; i < sizeof data; i++) {
    data[i] = (uint8_t)(i * 37U + 11U);
  }
  for (size_t n = 1; n <= sizeof data; n++) {
    char text[128];
    TEST_ASSERT_EQUAL_size_t(PC_BASE64URL_LEN(n), pc_base64url_encode(data, n, text, sizeof text));
    TEST_ASSERT_EQUAL_size_t(PC_BASE64URL_LEN(n), strlen(text));
    uint8_t back[80];
    TEST_ASSERT_TRUE(pc_base64url_decode(text, strlen(text), back, n));
    TEST_ASSERT_EQUAL_MEMORY(data, back, n);
    /* A wrong expected length, either way, is refused. */
    TEST_ASSERT_FALSE(pc_base64url_decode(text, strlen(text), back, n + 1U));
    TEST_ASSERT_FALSE(pc_base64url_decode(text, strlen(text), back, n - 1U));
    /* Padding. */
    char padded[132];
    (void)snprintf(padded, sizeof padded, "%s=", text);
    TEST_ASSERT_FALSE(pc_base64url_decode(padded, strlen(padded), back, n));
    /* The buffer's exact size is enough, one byte less is not. */
    TEST_ASSERT_EQUAL_size_t(0, pc_base64url_encode(data, n, text, PC_BASE64URL_LEN(n)));
    TEST_ASSERT_EQUAL_size_t(PC_BASE64URL_LEN(n), pc_base64url_encode(data, n, text, PC_BASE64URL_LEN(n) + 1U));
    /* A non-zero unused bit: the last character's low bits when n is not a multiple of 3. */
    if (n % 3U != 0U) {
      const size_t last = strlen(text) - 1U;
      const char* alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
      const unsigned v = (unsigned)(strchr(alphabet, text[last]) - alphabet);
      text[last] = alphabet[v | 1U];
      TEST_ASSERT_FALSE(pc_base64url_decode(text, strlen(text), back, n));
    }
  }
}

static void test_base64url_refusals(void) {
  uint8_t out[8];
  TEST_ASSERT_FALSE(pc_base64url_decode("AA+A", 4, out, 3));
  TEST_ASSERT_FALSE(pc_base64url_decode("AA/A", 4, out, 3));
  TEST_ASSERT_TRUE(pc_base64url_decode("AA-_", 4, out, 3));
  TEST_ASSERT_EQUAL_UINT8(0x00, out[0]);
  TEST_ASSERT_EQUAL_UINT8(0x0f, out[1]);
  TEST_ASSERT_EQUAL_UINT8(0xbf, out[2]);
  TEST_ASSERT_FALSE(pc_base64url_decode("AA A", 4, out, 3));
  TEST_ASSERT_FALSE(pc_base64url_decode("AA\0A", 4, out, 3));
  TEST_ASSERT_FALSE(pc_base64url_decode("AAAAA", 5, out, 3));
  TEST_ASSERT_FALSE(pc_base64url_decode("A", 1, out, 1)); /* 1 byte is 2 characters */
  TEST_ASSERT_TRUE(pc_base64url_decode("AA", 2, out, 1));
  TEST_ASSERT_FALSE(pc_base64url_decode("AB", 2, out, 1)); /* an unused bit set */
  TEST_ASSERT_FALSE(pc_base64url_decode("", 0, out, 0));
  TEST_ASSERT_FALSE(pc_base64url_decode(NULL, 0, out, 1));
  char text[8];
  TEST_ASSERT_EQUAL_size_t(0, pc_base64url_encode(out, 0, text, sizeof text));
}

int main(void) {
  UNITY_BEGIN();
  RUN_TEST(test_tables_hold_what_the_tests_need);
  RUN_TEST(test_backend_fixtures_against_the_index);
  RUN_TEST(test_config_push_fixtures_through_the_one_decoder);
  RUN_TEST(test_unknown_type_and_shapes);
  RUN_TEST(test_text_rules);
  RUN_TEST(test_auth_against_the_index);
  RUN_TEST(test_mutations_and_truncations);
  RUN_TEST(test_random_inputs);
  RUN_TEST(test_base64url_round_trips_at_every_length_class);
  RUN_TEST(test_base64url_refusals);
  return UNITY_END();
}
