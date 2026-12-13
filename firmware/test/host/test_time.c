/* Host tests of the board's clock, the TZ rule evaluator, the certificate date check and the time lines
 * (spec 247 AC-3, AC-4, AC-5, AC-9, AC-10). */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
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

/* AC-3 */
static void test_clock_counts_from_zero_before_a_time(void) {
  pc_clock_t c;
  pc_clock_init(&c);
  TEST_ASSERT_FALSE(pc_clock_is_set(&c));
  TEST_ASSERT_EQUAL_UINT64(0, pc_clock_now_ms(&c, 0));
  TEST_ASSERT_EQUAL_UINT64(0, pc_clock_now_ms(&c, 999));
  TEST_ASSERT_EQUAL_UINT64(1, pc_clock_now_ms(&c, 1000));
  TEST_ASSERT_EQUAL_UINT64(5000000, pc_clock_now_ms(&c, 5000000000ULL));
}

static void test_clock_set_runs_on_the_monotonic_timer(void) {
  pc_clock_t c;
  pc_clock_init(&c);
  pc_clock_set(&c, 1798761600000ULL, 7000000);
  TEST_ASSERT_TRUE(pc_clock_is_set(&c));
  TEST_ASSERT_EQUAL_UINT64(1798761600000ULL, pc_clock_now_ms(&c, 7000000));
  TEST_ASSERT_EQUAL_UINT64(1798761600999ULL, pc_clock_now_ms(&c, 7999999));
  TEST_ASSERT_EQUAL_UINT64(1798761601000ULL, pc_clock_now_ms(&c, 8000000));
  TEST_ASSERT_EQUAL_UINT64(1798761660000ULL, pc_clock_now_ms(&c, 67000000));
  /* A second set moves it back, and it stays set. */
  pc_clock_set(&c, 1000, 70000000);
  TEST_ASSERT_TRUE(pc_clock_is_set(&c));
  TEST_ASSERT_EQUAL_UINT64(1000, pc_clock_now_ms(&c, 70000000));
  TEST_ASSERT_EQUAL_UINT64(3000, pc_clock_now_ms(&c, 72000000));
}

static void test_clock_extremes(void) {
  pc_clock_t c;
  pc_clock_init(&c);
  pc_clock_set(&c, 0, 123456);
  TEST_ASSERT_EQUAL_UINT64(0, pc_clock_now_ms(&c, 123456));
  TEST_ASSERT_EQUAL_UINT64(2000, pc_clock_now_ms(&c, 2123456));
  pc_clock_set(&c, PC_MSG_MAX_UNIX_MS, 0);
  TEST_ASSERT_EQUAL_UINT64(PC_MSG_MAX_UNIX_MS, pc_clock_now_ms(&c, 0));
  TEST_ASSERT_EQUAL_UINT64(PC_MSG_MAX_UNIX_MS + 1000, pc_clock_now_ms(&c, 1000000));
}

/* AC-4 */
static pc_tz_t tz;

static void expect_offset(const char* rule, int64_t t, int32_t want) {
  char message[200];
  (void)snprintf(message, sizeof message, "%s at %lld", rule, (long long)t);
  TEST_ASSERT_TRUE_MESSAGE(pc_tz_parse(rule, strlen(rule), &tz), message);
  TEST_ASSERT_EQUAL_INT_MESSAGE(want, pc_tz_offset_s(&tz, t), message);
}

static void test_parse_shapes(void) {
  TEST_ASSERT_TRUE(pc_tz_parse("CET-1", 5, &tz));
  TEST_ASSERT_FALSE(tz.has_dst);
  TEST_ASSERT_EQUAL_INT(3600, tz.std_offset_s);
  TEST_ASSERT_TRUE(pc_tz_parse("EST5EDT,M3.2.0,M11.1.0", 22, &tz));
  TEST_ASSERT_TRUE(tz.has_dst);
  TEST_ASSERT_EQUAL_INT(-18000, tz.std_offset_s);
  TEST_ASSERT_EQUAL_INT(-14400, tz.dst_offset_s);
  TEST_ASSERT_EQUAL_INT(7200, tz.start.time_s);
  TEST_ASSERT_EQUAL_INT(PC_TZ_DATE_MONTH, tz.start.kind);
  TEST_ASSERT_FALSE(pc_tz_parse(NULL, 0, &tz));
  TEST_ASSERT_FALSE(pc_tz_parse("UTC0", 4, NULL));
  /* Only the given length is read. */
  TEST_ASSERT_FALSE(pc_tz_parse("UTC0x", 5, &tz));
  TEST_ASSERT_TRUE(pc_tz_parse("UTC0x", 4, &tz));
}

static void test_offset_edges(void) {
  expect_offset("EST5EDT,M3.2.0,M11.1.0", 0, -18000);
  expect_offset("EST5EDT,0/0,J365/25", 1798761600, -14400);
  /* 2027-03-14T07:00:00Z is the New York transition. */
  expect_offset("EST5EDT,M3.2.0,M11.1.0", 1805007599, -18000);
  expect_offset("EST5EDT,M3.2.0,M11.1.0", 1805007600, -14400);
}

static void test_tz_vectors(void) {
  TEST_ASSERT_GREATER_THAN_size_t(9, fx_tz_zones_count);
  TEST_ASSERT_GREATER_THAN_size_t(0, fx_tz_rules_count);
  TEST_ASSERT_GREATER_THAN_size_t(0, fx_tz_refused_count);
  const fx_tz_case_t* sets[2] = {fx_tz_zones, fx_tz_rules};
  const size_t counts[2] = {fx_tz_zones_count, fx_tz_rules_count};
  for (size_t s = 0; s < 2U; s++) {
    for (size_t i = 0; i < counts[s]; i++) {
      const fx_tz_case_t* c = &sets[s][i];
      TEST_ASSERT_GREATER_THAN_size_t(0, c->count);
      for (size_t k = 0; k < c->count; k++) {
        expect_offset(c->rule, c->offsets[k].unix_s, c->offsets[k].offset_s);
      }
    }
  }
  for (size_t i = 0; i < fx_tz_refused_count; i++) {
    char message[100];
    (void)snprintf(message, sizeof message, "refused entry %zu: \"%s\"", i, fx_tz_refused[i]);
    TEST_ASSERT_FALSE_MESSAGE(pc_tz_parse(fx_tz_refused[i], strlen(fx_tz_refused[i]), &tz), message);
  }
}

static int zone_offset_at(const char* zone, long long unix_s, bool* found) {
  for (size_t i = 0; i < fx_tz_zones_count; i++) {
    if (strcmp(fx_tz_zones[i].name, zone) != 0) {
      continue;
    }
    for (size_t k = 0; k < fx_tz_zones[i].count; k++) {
      if (fx_tz_zones[i].offsets[k].unix_s == unix_s) {
        *found = true;
        return fx_tz_zones[i].offsets[k].offset_s;
      }
    }
  }
  *found = false;
  return 0;
}

static void test_time_fixtures_rules_give_the_zones_offset(void) {
  size_t checked = 0;
  for (size_t i = 0; i < fx_time_count; i++) {
    const fx_time_t* f = &fx_times[i];
    if (f->accept == 0) {
      continue;
    }
    bool found = false;
    const int want = zone_offset_at(f->timezone, 1798761600LL, &found); /* 2027-01-01T00:00:00Z */
    TEST_ASSERT_TRUE_MESSAGE(found, f->file);
    TEST_ASSERT_TRUE_MESSAGE(pc_tz_parse(f->rule, strlen(f->rule), &tz), f->file);
    TEST_ASSERT_EQUAL_INT_MESSAGE(want, pc_tz_offset_s(&tz, f->unix_ms / 1000), f->file);
    checked++;
  }
  TEST_ASSERT_GREATER_THAN_size_t(0, checked);
}

static void test_civil_arithmetic(void) {
  TEST_ASSERT_EQUAL_INT64(0, pc_days_from_civil(1970, 1, 1));
  TEST_ASSERT_EQUAL_INT64(19723, pc_days_from_civil(2024, 1, 1));
  TEST_ASSERT_EQUAL_INT64(-1, pc_days_from_civil(1969, 12, 31));
  for (int64_t d = -800000; d < 800000; d += 997) {
    int64_t y = 0;
    unsigned m = 0;
    unsigned day = 0;
    pc_civil_from_days(d, &y, &m, &day);
    TEST_ASSERT_EQUAL_INT64(d, pc_days_from_civil(y, m, day));
  }
}

/* AC-9 */
static void test_cert_dates(void) {
  const pc_cert_date_t nb = {2026, 1, 1, 0, 0, 0};
  const pc_cert_date_t na = {2027, 6, 15, 12, 30, 45};
  const int64_t from = pc_days_from_civil(2026, 1, 1) * 86400;
  const int64_t to = pc_days_from_civil(2027, 6, 15) * 86400 + (int64_t)(12 * 3600 + 30 * 60 + 45);
  TEST_ASSERT_FALSE(pc_cert_dates_hold(&nb, &na, from - 1));
  TEST_ASSERT_TRUE(pc_cert_dates_hold(&nb, &na, from));
  TEST_ASSERT_TRUE(pc_cert_dates_hold(&nb, &na, to));
  TEST_ASSERT_FALSE(pc_cert_dates_hold(&nb, &na, to + 1));
  TEST_ASSERT_FALSE(pc_cert_dates_hold(&nb, &na, 0));
  /* GeneralizedTime past 2049. */
  const pc_cert_date_t far = {2150, 12, 31, 23, 59, 59};
  const int64_t far_s = pc_days_from_civil(2150, 12, 31) * 86400 + 86399;
  TEST_ASSERT_TRUE(pc_cert_dates_hold(&nb, &far, far_s));
  TEST_ASSERT_FALSE(pc_cert_dates_hold(&nb, &far, far_s + 1));
  /* Dates that are not dates. */
  const pc_cert_date_t bad = {2027, 2, 29, 0, 0, 0};
  TEST_ASSERT_FALSE(pc_cert_dates_hold(&nb, &bad, from));
  TEST_ASSERT_FALSE(pc_cert_dates_hold(NULL, &na, from));
  const pc_cert_date_t leap = {2028, 2, 29, 0, 0, 0};
  TEST_ASSERT_TRUE(pc_cert_dates_hold(&nb, &leap, from));
}

/* AC-7, AC-8, AC-10 */
static void test_lines(void) {
  char buf[PC_LINE_MAX];
  TEST_ASSERT_EQUAL_INT((int)strlen("panelator time unix_ms=1798761600000 zone=Europe/Berlin first=1"),
                        pc_format_time(buf, sizeof buf, 1798761600000ULL, "Europe/Berlin", true));
  TEST_ASSERT_EQUAL_STRING("panelator time unix_ms=1798761600000 zone=Europe/Berlin first=1", buf);
  (void)pc_format_time(buf, sizeof buf, 0, "UTC", false);
  TEST_ASSERT_EQUAL_STRING("panelator time unix_ms=0 zone=UTC first=0", buf);
  (void)pc_format_tz_relay(buf, sizeof buf, PC_TZ_RELAY_STORED, "Asia/Kolkata", 19800);
  TEST_ASSERT_EQUAL_STRING("panelator tz source=relay state=stored zone=Asia/Kolkata utc_offset_s=19800", buf);
  (void)pc_format_tz_relay(buf, sizeof buf, PC_TZ_RELAY_UNCHANGED, "UTC", 0);
  TEST_ASSERT_EQUAL_STRING("panelator tz source=relay state=unchanged zone=UTC utc_offset_s=0", buf);
  (void)pc_format_tz_relay(buf, sizeof buf, PC_TZ_RELAY_STORE_FAILED, "America/Sao_Paulo", -10800);
  TEST_ASSERT_EQUAL_STRING("panelator tz source=relay state=store-failed zone=America/Sao_Paulo utc_offset_s=-10800", buf);
  (void)pc_format_tz_relay(buf, sizeof buf, PC_TZ_RELAY_REFUSED, "Etc/Panelator-Test", 3600);
  TEST_ASSERT_EQUAL_STRING("panelator tz source=relay state=refused zone=Etc/Panelator-Test utc_offset_s=3600", buf);
  (void)pc_format_tz_boot(buf, sizeof buf, PC_TZ_BOOT_LOADED, "Asia/Kolkata", 19800);
  TEST_ASSERT_EQUAL_STRING("panelator tz source=boot state=loaded zone=Asia/Kolkata utc_offset_s=19800", buf);
  (void)pc_format_tz_boot(buf, sizeof buf, PC_TZ_BOOT_NONE, NULL, 0);
  TEST_ASSERT_EQUAL_STRING("panelator tz source=boot state=none zone=- utc_offset_s=0", buf);
  (void)pc_format_tz_boot(buf, sizeof buf, PC_TZ_BOOT_REFUSED, NULL, 0);
  TEST_ASSERT_EQUAL_STRING("panelator tz source=boot state=refused zone=- utc_offset_s=0", buf);
  (void)pc_format_tz_boot(buf, sizeof buf, PC_TZ_BOOT_FAILED, NULL, 0);
  TEST_ASSERT_EQUAL_STRING("panelator tz source=boot state=failed zone=- utc_offset_s=0", buf);
}

static void test_lines_refuse_what_they_cannot_print(void) {
  char buf[PC_LINE_MAX];
  TEST_ASSERT_EQUAL_INT(-1, pc_format_time(buf, sizeof buf, 1, "bad zone", true));
  TEST_ASSERT_EQUAL_STRING("", buf);
  TEST_ASSERT_EQUAL_INT(-1, pc_format_time(buf, sizeof buf, 1, "", true));
  TEST_ASSERT_EQUAL_INT(-1, pc_format_time(buf, sizeof buf, 1, NULL, true));
  // NOLINTNEXTLINE(clang-analyzer-optin.core.EnumCastOutOfRange): the point is a state out of range
  TEST_ASSERT_EQUAL_INT(-1, pc_format_tz_relay(buf, sizeof buf, (pc_tz_relay_state_t)9, "UTC", 0));
  TEST_ASSERT_EQUAL_INT(-1, pc_format_tz_boot(buf, sizeof buf, PC_TZ_BOOT_LOADED, "a\nb", 0));
  TEST_ASSERT_EQUAL_INT(-1, pc_format_time(buf, 10, 1, "UTC", true)); /* too small */
  TEST_ASSERT_EQUAL_STRING("", buf);
  TEST_ASSERT_EQUAL_INT(-1, pc_format_time(NULL, 0, 1, "UTC", true));
}

static void test_message_refused_names_time(void) {
  char buf[PC_LINE_MAX];
  (void)pc_format_message_refused(buf, sizeof buf, PC_BACKEND_TIME, PC_MSG_LIMIT);
  TEST_ASSERT_EQUAL_STRING("panelator message type=time state=refused reason=limit", buf);
}

int main(void) {
  UNITY_BEGIN();
  RUN_TEST(test_clock_counts_from_zero_before_a_time);
  RUN_TEST(test_clock_set_runs_on_the_monotonic_timer);
  RUN_TEST(test_clock_extremes);
  RUN_TEST(test_parse_shapes);
  RUN_TEST(test_offset_edges);
  RUN_TEST(test_tz_vectors);
  RUN_TEST(test_time_fixtures_rules_give_the_zones_offset);
  RUN_TEST(test_civil_arithmetic);
  RUN_TEST(test_cert_dates);
  RUN_TEST(test_lines);
  RUN_TEST(test_lines_refuse_what_they_cannot_print);
  RUN_TEST(test_message_refused_names_time);
  return UNITY_END();
}
