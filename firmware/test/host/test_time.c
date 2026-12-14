/* Host tests of the board's time (spec 247 AC-1 to AC-5, AC-9, AC-10): the time message against the fixtures, the clock,
 * the POSIX TZ evaluator against the tz database's vectors, the certificate date check and the lines. */
#include <stdint.h>
#include <stdio.h>
#include <string.h>

#include "fixture_tables.h"
#include "panelator_core.h"
#include "pc_cbor_msg.h"
#include "pc_clock.h"
#include "pc_net.h"
#include "pc_time_lines.h"
#include "pc_tz.h"
#include "unity.h"

void setUp(void) {
}

void tearDown(void) {
}

static pc_backend_msg_t msg;

static void test_tables_are_not_empty(void) {
  size_t accepted = 0;
  size_t rejected = 0;
  for (size_t i = 0; i < fx_time_count; i++) {
    if (fx_times[i].accept != 0) {
      accepted++;
    } else {
      rejected++;
    }
  }
  TEST_ASSERT_GREATER_THAN_size_t(0, accepted);
  TEST_ASSERT_GREATER_THAN_size_t(0, rejected);
  TEST_ASSERT_GREATER_THAN_size_t(0, fx_tz_case_count);
  TEST_ASSERT_GREATER_THAN_size_t(0, fx_tz_refused_count);
}

static void test_fixtures_decode_to_their_twins(void) {
  for (size_t i = 0; i < fx_time_count; i++) {
    const fx_time_t* f = &fx_times[i];
    const pc_msg_kind_t kind = pc_msg_decode_backend(f->bytes, f->length, &msg);
    char message[160];
    (void)snprintf(message, sizeof message, "%s: got %s", f->file, pc_msg_kind_name(kind));
    if (f->accept == 0) {
      TEST_ASSERT_EQUAL_STRING_MESSAGE(f->error, pc_msg_kind_name(kind), message);
      continue;
    }
    TEST_ASSERT_EQUAL_INT_MESSAGE(PC_MSG_OK, kind, message);
    TEST_ASSERT_EQUAL_INT_MESSAGE(PC_BACKEND_TIME, msg.type, message);
    TEST_ASSERT_TRUE_MESSAGE(msg.unix_ms == f->unix_ms, message);
    TEST_ASSERT_EQUAL_STRING_MESSAGE(f->timezone, msg.timezone, message);
    TEST_ASSERT_EQUAL_STRING_MESSAGE(f->rule, msg.rule, message);
  }
}

static void test_truncations_and_changes(void) {
  uint8_t copy[512];
  for (size_t i = 0; i < fx_time_count; i++) {
    const fx_time_t* f = &fx_times[i];
    if (f->accept == 0) {
      continue;
    }
    TEST_ASSERT_LESS_THAN_size_t(sizeof copy, f->length);
    for (size_t cut = 0; cut < f->length; cut++) {
      memcpy(copy, f->bytes, cut);
      TEST_ASSERT_EQUAL_INT_MESSAGE(PC_MSG_MALFORMED, pc_msg_decode_backend(copy, cut, &msg), f->file);
    }
    for (size_t at = 0; at < f->length; at++) {
      for (unsigned v = 0; v < 256U; v += 5U) {
        memcpy(copy, f->bytes, f->length);
        copy[at] = (uint8_t)v;
        const pc_msg_kind_t kind = pc_msg_decode_backend(copy, f->length, &msg);
        TEST_ASSERT_TRUE(kind >= PC_MSG_OK && kind <= PC_MSG_LIMIT);
      }
    }
  }
}

static size_t put_text(uint8_t* out, size_t n, const char* text) {
  out[n++] = (uint8_t)(0x60U + strlen(text));
  for (size_t i = 0; text[i] != '\0'; i++) {
    out[n++] = (uint8_t)text[i];
  }
  return n;
}

/* A time message with its unix_ms head bytes given. */
static size_t build(uint8_t* out, const uint8_t* head, size_t head_len, const char* zone, const char* rule) {
  size_t n = 0;
  out[n++] = 0xa4;
  n = put_text(out, n, "type");
  n = put_text(out, n, "time");
  n = put_text(out, n, "unix_ms");
  for (size_t i = 0; i < head_len; i++) {
    out[n++] = head[i];
  }
  n = put_text(out, n, "timezone");
  n = put_text(out, n, zone);
  n = put_text(out, n, "rule");
  n = put_text(out, n, rule);
  return n;
}

static void test_unix_ms_limits(void) {
  uint8_t b[128];
  const uint8_t zero[] = {0x00};
  size_t n = build(b, zero, sizeof zero, "UTC", "UTC0");
  TEST_ASSERT_EQUAL_INT(PC_MSG_OK, pc_msg_decode_backend(b, n, &msg));
  TEST_ASSERT_TRUE(msg.unix_ms == 0U);
  const uint8_t max[] = {0x1b, 0x00, 0x1f, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff};
  n = build(b, max, sizeof max, "UTC", "UTC0");
  TEST_ASSERT_EQUAL_INT(PC_MSG_OK, pc_msg_decode_backend(b, n, &msg));
  TEST_ASSERT_TRUE(msg.unix_ms == 9007199254740991ULL);
  const uint8_t over[] = {0x1b, 0x00, 0x20, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00};
  n = build(b, over, sizeof over, "UTC", "UTC0");
  TEST_ASSERT_EQUAL_INT(PC_MSG_LIMIT, pc_msg_decode_backend(b, n, &msg));
  const uint8_t huge[] = {0x1b, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff};
  n = build(b, huge, sizeof huge, "UTC", "UTC0");
  TEST_ASSERT_EQUAL_INT(PC_MSG_LIMIT, pc_msg_decode_backend(b, n, &msg));
  const uint8_t negative[] = {0x20};
  n = build(b, negative, sizeof negative, "UTC", "UTC0");
  TEST_ASSERT_EQUAL_INT(PC_MSG_SHAPE, pc_msg_decode_backend(b, n, &msg));
  n = build(b, zero, sizeof zero, "UTC ", "UTC0");
  TEST_ASSERT_EQUAL_INT(PC_MSG_LIMIT, pc_msg_decode_backend(b, n, &msg));
  n = build(b, zero, sizeof zero, "UTC", "UT C0");
  TEST_ASSERT_EQUAL_INT(PC_MSG_LIMIT, pc_msg_decode_backend(b, n, &msg));
  TEST_ASSERT_EQUAL_STRING("time", pc_backend_type_name(PC_BACKEND_TIME));
}

static void test_clock(void) {
  pc_clock_t c = {0};
  TEST_ASSERT_FALSE(pc_clock_is_set(&c));
  TEST_ASSERT_TRUE(pc_clock_now_ms(&c, 0) == 0U);
  TEST_ASSERT_TRUE(pc_clock_now_ms(&c, 1234567U) == 1234U);
  pc_clock_set(&c, 1798761600000ULL, 5000000U);
  TEST_ASSERT_TRUE(pc_clock_is_set(&c));
  TEST_ASSERT_TRUE(pc_clock_now_ms(&c, 5000000U) == 1798761600000ULL);
  TEST_ASSERT_TRUE(pc_clock_now_ms(&c, 7500999U) == 1798761602500ULL);
  pc_clock_set(&c, 1000U, 9000000U); /* moved back */
  TEST_ASSERT_TRUE(pc_clock_now_ms(&c, 9001000U) == 1001U);
  pc_clock_set(&c, 0U, 10U);
  TEST_ASSERT_TRUE(pc_clock_now_ms(&c, 10U) == 0U);
  pc_clock_set(&c, 9007199254740991ULL, 10U);
  TEST_ASSERT_TRUE(pc_clock_now_ms(&c, 2000010U) == 9007199254742991ULL);
}

static void check_offsets(const fx_tz_case_t* z) {
  pc_tz_t tz;
  char message[200];
  (void)snprintf(message, sizeof message, "%s %s", z->name, z->rule);
  TEST_ASSERT_TRUE_MESSAGE(pc_tz_parse(z->rule, strlen(z->rule), &tz), message);
  for (size_t i = 0; i < z->count; i++) {
    (void)snprintf(message, sizeof message, "%s %s at %lld", z->name, z->rule, (long long)z->points[i].unix_s);
    TEST_ASSERT_EQUAL_INT_MESSAGE(z->points[i].offset_s, pc_tz_offset_s(&tz, z->points[i].unix_s), message);
  }
}

static void test_tz_vectors(void) {
  for (size_t i = 0; i < fx_tz_case_count; i++) {
    check_offsets(&fx_tz_cases[i]);
  }
}

static void test_refused_rules(void) {
  pc_tz_t tz;
  for (size_t i = 0; i < fx_tz_refused_count; i++) {
    TEST_ASSERT_FALSE_MESSAGE(pc_tz_parse(fx_tz_refused[i], strlen(fx_tz_refused[i]), &tz), fx_tz_refused[i]);
  }
}

static void test_fixture_rules_match_their_zone(void) {
  for (size_t i = 0; i < fx_time_count; i++) {
    const fx_time_t* f = &fx_times[i];
    if (f->accept == 0) {
      continue;
    }
    const fx_tz_case_t* zone = NULL;
    for (size_t k = 0; k < fx_tz_case_count; k++) {
      if (strcmp(fx_tz_cases[k].kind, "zone") == 0 && strcmp(fx_tz_cases[k].name, f->timezone) == 0) {
        zone = &fx_tz_cases[k];
      }
    }
    TEST_ASSERT_NOT_NULL_MESSAGE(zone, f->timezone);
    pc_tz_t tz;
    TEST_ASSERT_TRUE_MESSAGE(pc_tz_parse(f->rule, strlen(f->rule), &tz), f->file);
    bool found = false;
    for (size_t k = 0; k < zone->count; k++) {
      if (zone->points[k].unix_s == (int64_t)(f->unix_ms / 1000U)) {
        found = true;
        TEST_ASSERT_EQUAL_INT_MESSAGE(zone->points[k].offset_s, pc_tz_offset_s(&tz, (int64_t)(f->unix_ms / 1000U)), f->file);
      }
    }
    TEST_ASSERT_TRUE_MESSAGE(found, "the zone lists the fixture's time (2027-01-01)");
  }
}

static void test_cert_dates(void) {
  const int32_t from[6] = {2026, 5, 1, 12, 0, 0};
  const int32_t to[6] = {2036, 5, 1, 12, 0, 0};
  const int64_t nb = pc_unix_from_civil(2026, 5, 1, 12, 0, 0);
  const int64_t na = pc_unix_from_civil(2036, 5, 1, 12, 0, 0);
  TEST_ASSERT_FALSE(pc_cert_dates_hold(from, to, nb - 1));
  TEST_ASSERT_TRUE(pc_cert_dates_hold(from, to, nb));
  TEST_ASSERT_TRUE(pc_cert_dates_hold(from, to, na));
  TEST_ASSERT_FALSE(pc_cert_dates_hold(from, to, na + 1));
  const int32_t far[6] = {2050, 1, 1, 0, 0, 0};
  const int32_t farther[6] = {2060, 12, 31, 23, 59, 59};
  TEST_ASSERT_TRUE(pc_cert_dates_hold(far, farther, pc_unix_from_civil(2055, 6, 1, 0, 0, 0)));
  TEST_ASSERT_FALSE(pc_cert_dates_hold(far, farther, pc_unix_from_civil(2061, 1, 1, 0, 0, 0)));
  TEST_ASSERT_TRUE(pc_unix_from_civil(1970, 1, 1, 0, 0, 0) == 0);
  TEST_ASSERT_TRUE(pc_unix_from_civil(2027, 1, 1, 0, 0, 0) == 1798761600);
}

static void test_lines(void) {
  char buf[PC_LINE_MAX];
  TEST_ASSERT_GREATER_THAN_INT(0, pc_format_time_taken(buf, sizeof buf, 1798761600000ULL, "Asia/Kolkata", 1));
  TEST_ASSERT_EQUAL_STRING("panelator time unix_ms=1798761600000 zone=Asia/Kolkata first=1", buf);
  TEST_ASSERT_GREATER_THAN_INT(0, pc_format_tz_relay(buf, sizeof buf, "stored", "Asia/Kolkata", 19800));
  TEST_ASSERT_EQUAL_STRING("panelator tz source=relay state=stored zone=Asia/Kolkata utc_offset_s=19800", buf);
  TEST_ASSERT_GREATER_THAN_INT(0, pc_format_tz_boot(buf, sizeof buf, "none", NULL, 0));
  TEST_ASSERT_EQUAL_STRING("panelator tz source=boot state=none zone=- utc_offset_s=0", buf);
  TEST_ASSERT_GREATER_THAN_INT(0, pc_format_tz_boot(buf, sizeof buf, "loaded", "Europe/Berlin", -3600));
  TEST_ASSERT_EQUAL_STRING("panelator tz source=boot state=loaded zone=Europe/Berlin utc_offset_s=-3600", buf);
  char tiny[8];
  TEST_ASSERT_EQUAL_INT(-1, pc_format_time_taken(tiny, sizeof tiny, 1, "UTC", 0));
  TEST_ASSERT_EQUAL_STRING("", tiny);
}

int main(void) {
  UNITY_BEGIN();
  RUN_TEST(test_tables_are_not_empty);
  RUN_TEST(test_fixtures_decode_to_their_twins);
  RUN_TEST(test_truncations_and_changes);
  RUN_TEST(test_unix_ms_limits);
  RUN_TEST(test_clock);
  RUN_TEST(test_tz_vectors);
  RUN_TEST(test_refused_rules);
  RUN_TEST(test_fixture_rules_match_their_zone);
  RUN_TEST(test_cert_dates);
  RUN_TEST(test_lines);
  return UNITY_END();
}
