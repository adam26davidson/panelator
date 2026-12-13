/* Host tests of the board's time (spec 247 AC-2 to AC-5, AC-9, AC-10): the clock, the rule's parser and evaluator
 * against the tz vectors, the certificate's dates, the lines. */
#include <inttypes.h>
#include <stdio.h>
#include <string.h>

#include "fixture_tables.h"
#include "panelator_core.h"
#include "pc_cbor_msg.h"
#include "pc_clock.h"
#include "pc_net.h"
#include "pc_net_lines.h"
#include "pc_time_lines.h"
#include "pc_tz.h"
#include "unity.h"

void setUp(void) {
}

void tearDown(void) {
}

static void test_clock(void) {
  pc_clock_t c = {0};
  TEST_ASSERT_FALSE(pc_clock_is_set(&c));
  TEST_ASSERT_TRUE(pc_clock_now_ms(&c, 0) == 0U);
  TEST_ASSERT_TRUE(pc_clock_now_ms(&c, 1999999) == 1999U);
  pc_clock_set(&c, 1798761600000ULL, 5000000);
  TEST_ASSERT_TRUE(pc_clock_is_set(&c));
  TEST_ASSERT_TRUE(pc_clock_now_ms(&c, 5000000) == 1798761600000ULL);
  TEST_ASSERT_TRUE(pc_clock_now_ms(&c, 7500000) == 1798761602500ULL);
  /* A second set moves it back. */
  pc_clock_set(&c, 1000, 8000000);
  TEST_ASSERT_TRUE(pc_clock_now_ms(&c, 8000000) == 1000U);
  TEST_ASSERT_TRUE(pc_clock_now_ms(&c, 9000000) == 2000U);
  pc_clock_set(&c, 0, 1);
  TEST_ASSERT_TRUE(pc_clock_now_ms(&c, 1) == 0U);
  pc_clock_set(&c, 9007199254740991ULL, 0);
  TEST_ASSERT_TRUE(pc_clock_now_ms(&c, 3000000) == 9007199254743991ULL);
}

static void test_tz_vectors(void) {
  TEST_ASSERT_GREATER_THAN_size_t(0, fx_tz_case_count);
  size_t zones = 0;
  for (size_t i = 0; i < fx_tz_case_count; i++) {
    const fx_tz_case_t* c = &fx_tz_cases[i];
    pc_tz_t tz;
    TEST_ASSERT_TRUE_MESSAGE(pc_tz_parse(c->rule, strlen(c->rule), &tz), c->rule);
    zones += c->zone[0] != '\0' ? 1U : 0U;
    for (size_t k = 0; k < c->count; k++) {
      char message[160];
      (void)snprintf(message, sizeof message, "%s %s at %" PRId64, c->zone, c->rule, c->points[k].unix_s);
      TEST_ASSERT_EQUAL_INT32_MESSAGE(c->points[k].offset_s, pc_tz_offset_s(&tz, c->points[k].unix_s), message);
    }
  }
  TEST_ASSERT_GREATER_OR_EQUAL_size_t(10, zones);
}

static void test_tz_refused(void) {
  TEST_ASSERT_GREATER_THAN_size_t(0, fx_tz_refused_count);
  for (size_t i = 0; i < fx_tz_refused_count; i++) {
    pc_tz_t tz;
    TEST_ASSERT_FALSE_MESSAGE(pc_tz_parse(fx_tz_refused[i], strlen(fx_tz_refused[i]), &tz), fx_tz_refused[i]);
  }
  pc_tz_t tz;
  TEST_ASSERT_FALSE(pc_tz_parse(NULL, 0, &tz));
}

static void test_time_fixture_rules_give_their_zone_offset(void) {
  size_t checked = 0;
  for (size_t i = 0; i < fx_time_count; i++) {
    const fx_time_t* f = &fx_times[i];
    if (f->accept == 0) {
      continue;
    }
    pc_tz_t tz;
    TEST_ASSERT_TRUE_MESSAGE(pc_tz_parse(f->rule, strlen(f->rule), &tz), f->file);
    bool found = false;
    for (size_t z = 0; z < fx_tz_case_count; z++) {
      if (strcmp(fx_tz_cases[z].zone, f->timezone) != 0) {
        continue;
      }
      for (size_t k = 0; k < fx_tz_cases[z].count; k++) {
        if (fx_tz_cases[z].points[k].unix_s == 1798761600) { /* 2027-01-01T00:00:00Z */
          TEST_ASSERT_EQUAL_INT32_MESSAGE(fx_tz_cases[z].points[k].offset_s, pc_tz_offset_s(&tz, (int64_t)(f->unix_ms / 1000U)), f->file);
          found = true;
        }
      }
    }
    TEST_ASSERT_TRUE_MESSAGE(found, f->file);
    checked++;
  }
  TEST_ASSERT_GREATER_THAN_size_t(0, checked);
}

static pc_tz_t parsed(const char* rule) {
  pc_tz_t tz;
  TEST_ASSERT_TRUE_MESSAGE(pc_tz_parse(rule, strlen(rule), &tz), rule);
  return tz;
}

static void test_tz_grammar_corners(void) {
  /* 64 bytes is accepted, a dst with 167-hour times parses. */
  pc_tz_t tz = parsed("AAA1BBB,M3.5.0/167,M10.5.0/-167");
  TEST_ASSERT_TRUE(tz.has_dst);
  TEST_ASSERT_EQUAL_INT32(3600, parsed("<+01>-1").std_offset_s);
  TEST_ASSERT_EQUAL_INT32(-3600, parsed("UTC1").std_offset_s);
  TEST_ASSERT_EQUAL_INT32(3600 * 24, parsed("ABC-24").std_offset_s);
  TEST_ASSERT_EQUAL_INT32(0, parsed("UTC0").std_offset_s);
  /* A rule that is refused leaves out untouched in no way the caller reads, but never crashes at the length edges. */
  char long_rule[65];
  memset(long_rule, 'A', sizeof long_rule);
  TEST_ASSERT_FALSE(pc_tz_parse(long_rule, 65, &tz));
}

static void test_cert_dates(void) {
  const int32_t from[6] = {2026, 1, 1, 0, 0, 0};
  const int32_t to[6] = {2051, 12, 31, 23, 59, 59};
  const int64_t nb = 1767225600; /* 2026-01-01T00:00:00Z */
  const int64_t na = 2587679999; /* 2051-12-31T23:59:59Z, GeneralizedTime */
  TEST_ASSERT_FALSE(pc_cert_dates_hold(from, to, nb - 1));
  TEST_ASSERT_TRUE(pc_cert_dates_hold(from, to, nb));
  TEST_ASSERT_TRUE(pc_cert_dates_hold(from, to, na));
  TEST_ASSERT_FALSE(pc_cert_dates_hold(from, to, na + 1));
  const int32_t bad[6] = {2026, 13, 1, 0, 0, 0};
  TEST_ASSERT_FALSE(pc_cert_dates_hold(bad, to, nb));
  const int32_t feb30[6] = {2026, 2, 30, 0, 0, 0};
  TEST_ASSERT_FALSE(pc_cert_dates_hold(feb30, to, nb));
}

static void test_lines(void) {
  char buf[200];
  TEST_ASSERT_GREATER_THAN_INT(0, pc_format_time(buf, sizeof buf, 1798761600000ULL, "Asia/Kolkata", true));
  TEST_ASSERT_EQUAL_STRING("panelator time unix_ms=1798761600000 zone=Asia/Kolkata first=1", buf);
  (void)pc_format_time(buf, sizeof buf, 5, "UTC", false);
  TEST_ASSERT_EQUAL_STRING("panelator time unix_ms=5 zone=UTC first=0", buf);
  (void)pc_format_tz_relay(buf, sizeof buf, PC_TZ_RELAY_STORED, "Asia/Kolkata", 19800);
  TEST_ASSERT_EQUAL_STRING("panelator tz source=relay state=stored zone=Asia/Kolkata utc_offset_s=19800", buf);
  (void)pc_format_tz_relay(buf, sizeof buf, PC_TZ_RELAY_STORE_FAILED, "UTC", 0);
  TEST_ASSERT_EQUAL_STRING("panelator tz source=relay state=store-failed zone=UTC utc_offset_s=0", buf);
  (void)pc_format_tz_relay(buf, sizeof buf, PC_TZ_RELAY_REFUSED, "UTC", -3600);
  TEST_ASSERT_EQUAL_STRING("panelator tz source=relay state=refused zone=UTC utc_offset_s=-3600", buf);
  (void)pc_format_tz_relay(buf, sizeof buf, PC_TZ_RELAY_UNCHANGED, "UTC", 0);
  TEST_ASSERT_EQUAL_STRING("panelator tz source=relay state=unchanged zone=UTC utc_offset_s=0", buf);
  (void)pc_format_tz_boot(buf, sizeof buf, PC_TZ_BOOT_LOADED, "Europe/Berlin", 3600);
  TEST_ASSERT_EQUAL_STRING("panelator tz source=boot state=loaded zone=Europe/Berlin utc_offset_s=3600", buf);
  (void)pc_format_tz_boot(buf, sizeof buf, PC_TZ_BOOT_NONE, NULL, 7);
  TEST_ASSERT_EQUAL_STRING("panelator tz source=boot state=none zone=- utc_offset_s=0", buf);
  (void)pc_format_tz_boot(buf, sizeof buf, PC_TZ_BOOT_REFUSED, "x y", 7);
  TEST_ASSERT_EQUAL_STRING("panelator tz source=boot state=refused zone=- utc_offset_s=0", buf);
  (void)pc_format_tz_boot(buf, sizeof buf, PC_TZ_BOOT_FAILED, NULL, 0);
  TEST_ASSERT_EQUAL_STRING("panelator tz source=boot state=failed zone=- utc_offset_s=0", buf);
  TEST_ASSERT_EQUAL_INT(-1, pc_format_time(buf, 10, 1, "UTC", true));
  TEST_ASSERT_EQUAL_STRING("", buf);
  (void)pc_format_message_refused(buf, sizeof buf, PC_BACKEND_TIME, PC_MSG_SHAPE);
  TEST_ASSERT_EQUAL_STRING("panelator message type=time state=refused reason=shape", buf);
}

static void test_status_fields(void) {
  pc_status_t status;
  memset(&status, 0, sizeof status);
  status.sha = "0123456789012345678901234567890123456789";
  char buf[PC_LINE_MAX];
  TEST_ASSERT_GREATER_THAN_INT(0, pc_format_status(buf, sizeof buf, &status));
  TEST_ASSERT_NOT_NULL(strstr(buf, " msg_refused=0 clock=unset unix_s=0 utc_offset_s=0"));
  status.clock_set = true;
  status.unix_s = 1798761600;
  status.utc_offset_s = -3600;
  TEST_ASSERT_GREATER_THAN_INT(0, pc_format_status(buf, sizeof buf, &status));
  const size_t n = strlen(buf);
  const char* tail = " clock=set unix_s=1798761600 utc_offset_s=-3600";
  TEST_ASSERT_EQUAL_STRING(tail, buf + n - strlen(tail));
}

int main(void) {
  UNITY_BEGIN();
  RUN_TEST(test_clock);
  RUN_TEST(test_tz_vectors);
  RUN_TEST(test_tz_refused);
  RUN_TEST(test_time_fixture_rules_give_their_zone_offset);
  RUN_TEST(test_tz_grammar_corners);
  RUN_TEST(test_cert_dates);
  RUN_TEST(test_lines);
  RUN_TEST(test_status_fields);
  return UNITY_END();
}
