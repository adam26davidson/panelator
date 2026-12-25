#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#include "panelator_core.h"
#include "pc_lines.h"
#include "unity.h"

#define SHA40 "0123456789abcdef0123456789abcdef01234567"

void setUp(void) {
}
void tearDown(void) {
}

static const char* const k_names[PC_RESET_COUNT] = {"unknown", "poweron",   "ext",      "sw",   "panic", "int_wdt", "task_wdt",
                                                    "wdt",     "deepsleep", "brownout", "sdio", "usb",   "jtag"};

static void test_reset_names(void) {
  for (int i = 0; i < PC_RESET_COUNT; i++) {
    TEST_ASSERT_EQUAL_STRING(k_names[i], pc_reset_name((pc_reset_reason_t)i));
  }
  TEST_ASSERT_EQUAL_STRING("unknown", pc_reset_name((pc_reset_reason_t)99));
  TEST_ASSERT_EQUAL_STRING("unknown", pc_reset_name((pc_reset_reason_t)-1));
}

static void test_banner_exact(void) {
  char buf[PC_LINE_MAX];
  pc_banner_t b = {SHA40, "v5.5.6", 16, 8, PC_RESET_POWERON};
  int n = pc_format_banner(buf, sizeof buf, &b);
  const char* want = "panelator boot sha=" SHA40 " idf=v5.5.6 flash_mb=16 psram_mb=8 reset=poweron";
  TEST_ASSERT_EQUAL_STRING(want, buf);
  TEST_ASSERT_EQUAL_INT((int)strlen(want), n);
}

static void test_status_exact(void) {
  char buf[PC_LINE_MAX];
  pc_status_t s = {.sha = SHA40,
                   .uptime_s = 15,
                   .resets = 2,
                   .free_heap = 214000,
                   .free_psram = 8300000,
                   .frames = 899,
                   .late = 1,
                   .window_frames = 300,
                   .window_us = 5000400,
                   .frame_us_max = 2100,
                   .frame_us_avg = 900,
                   .widgets_us_max = 700,
                   .compose_us_max = 800,
                   .overruns = 2,
                   .stopped = 1,
                   .present_us_max = 640,
                   .flip_us_max = 15600,
                   .free_internal = 18432,
                   .min_internal = 12288};
  int n = pc_format_status(buf, sizeof buf, &s);
  const char* want = "panelator status sha=" SHA40
                     " uptime_s=15 resets=2 free_heap=214000 free_psram=8300000 frames=899 late=1 fps=60.00 frame_us_max=2100"
                     " frame_us_avg=900 widgets_us_max=700 compose_us_max=800 overruns=2 stopped=1"
                     " present_us_max=640 flip_us_max=15600"
                     " net=off connects=0 rx=0 rx_bytes=0 rx_malformed=0 tx=0 tx_bytes=0 tx_skipped=0"
                     " screen=live pushes=0 push_refused=0 rx_unknown=0 setup=none msg_refused=0 clock=unset unix_s=0 utc_offset_s=0"
                     " relay_send_us_max=0 relay_read_us_max=0 free_internal=18432 min_internal=12288";
  TEST_ASSERT_EQUAL_STRING(want, buf);
  TEST_ASSERT_EQUAL_INT((int)strlen(want), n);
}

/* A panel that did not start: the four fields are zero (spec 123 AC-11). */
static void test_status_without_panel(void) {
  char buf[PC_LINE_MAX];
  pc_status_t s = {.sha = SHA40, .window_us = 5000000};
  TEST_ASSERT_GREATER_THAN_INT(0, pc_format_status(buf, sizeof buf, &s));
  TEST_ASSERT_NOT_NULL(strstr(buf, " free_psram=0 frames=0 late=0 fps=0.00 frame_us_max=0"));
  TEST_ASSERT_NOT_NULL(strstr(buf, " frame_us_avg=0 widgets_us_max=0 compose_us_max=0 overruns=0 stopped=0"));
  /* The present and its handover (spec 183 AC-4) are 0 too, at the end of the line. */
  TEST_ASSERT_NOT_NULL(strstr(buf, " stopped=0 present_us_max=0 flip_us_max=0"));
  s.window_us = 0;
  s.window_frames = 5;
  TEST_ASSERT_GREATER_THAN_INT(0, pc_format_status(buf, sizeof buf, &s));
  TEST_ASSERT_NOT_NULL(strstr(buf, " fps=0.00 "));
}

static void test_status_fps_rounds(void) {
  char buf[PC_LINE_MAX];
  pc_status_t s = {.sha = SHA40, .window_frames = 299, .window_us = 5000000};
  TEST_ASSERT_GREATER_THAN_INT(0, pc_format_status(buf, sizeof buf, &s));
  TEST_ASSERT_NOT_NULL(strstr(buf, " fps=59.80 "));
  s.window_frames = 1;
  s.window_us = 3000000;
  TEST_ASSERT_GREATER_THAN_INT(0, pc_format_status(buf, sizeof buf, &s));
  TEST_ASSERT_NOT_NULL(strstr(buf, " fps=0.33 "));
  s.window_frames = 2;
  TEST_ASSERT_GREATER_THAN_INT(0, pc_format_status(buf, sizeof buf, &s));
  TEST_ASSERT_NOT_NULL(strstr(buf, " fps=0.67 "));
}

static void test_status_unreadable_count(void) {
  char buf[PC_LINE_MAX];
  pc_status_t s = {.sha = SHA40, .resets = -1};
  TEST_ASSERT_GREATER_THAN_INT(0, pc_format_status(buf, sizeof buf, &s));
  TEST_ASSERT_NOT_NULL(strstr(buf, " resets=-1 "));
}

static void test_maximal_values_fit(void) {
  char buf[PC_STATUS_LINE_MAX];
  const char* sha = SHA40 "-dirty";
  pc_banner_t b = {sha, "v5.5.6-1234-gabcdef0123-dirty", UINT32_MAX, UINT32_MAX, PC_RESET_TASK_WDT};
  TEST_ASSERT_GREATER_THAN_INT(0, pc_format_banner(buf, PC_LINE_MAX, &b));
  pc_status_t s = {.sha = sha,
                   .uptime_s = UINT64_MAX,
                   .resets = INT32_MIN,
                   .free_heap = UINT32_MAX,
                   .free_psram = UINT32_MAX,
                   .frames = UINT64_MAX,
                   .late = UINT64_MAX,
                   .window_frames = UINT32_MAX,
                   .window_us = 1,
                   .frame_us_max = UINT32_MAX,
                   .frame_us_avg = UINT32_MAX,
                   .widgets_us_max = UINT32_MAX,
                   .compose_us_max = UINT32_MAX,
                   .overruns = UINT32_MAX,
                   .stopped = UINT32_MAX,
                   .present_us_max = UINT32_MAX,
                   .flip_us_max = UINT32_MAX,
                   .net = "wifi",
                   .connects = UINT32_MAX,
                   .rx = UINT64_MAX,
                   .rx_bytes = UINT64_MAX,
                   .rx_malformed = UINT64_MAX,
                   .tx = UINT64_MAX,
                   .tx_bytes = UINT64_MAX,
                   .tx_skipped = UINT64_MAX,
                   .screen = "pattern",
                   .pushes = UINT64_MAX,
                   .push_refused = UINT64_MAX,
                   .rx_unknown = UINT64_MAX,
                   .setup = "claimed",
                   .msg_refused = UINT64_MAX,
                   .clock_set = true,
                   .unix_s = UINT64_MAX,
                   .utc_offset_s = INT32_MIN,
                   .relay_send_us_max = UINT64_MAX,
                   .relay_read_us_max = (uint64_t)UINT32_MAX + 1U,
                   .free_internal = UINT32_MAX,
                   .min_internal = UINT32_MAX};
  int n = pc_format_status(buf, sizeof buf, &s);
  TEST_ASSERT_GREATER_THAN_INT(0, n);
  TEST_ASSERT_LESS_THAN_INT((int)PC_STATUS_LINE_MAX, n);
  /* Nothing is cut off the end. */
  const char* last =
      " setup=claimed msg_refused=18446744073709551615 clock=set unix_s=18446744073709551615 utc_offset_s=-2147483648"
      " relay_send_us_max=4294967295 relay_read_us_max=4294967295 free_internal=4294967295 min_internal=4294967295";
  TEST_ASSERT_EQUAL_STRING(last, buf + n - (int)strlen(last));
}

/* The relay's two times at the limit of what is printed (spec 356 AC-3). */
static void test_relay_times_are_capped(void) {
  char buf[PC_LINE_MAX];
  pc_status_t s = {.sha = SHA40, .relay_send_us_max = UINT32_MAX - 1U, .relay_read_us_max = UINT32_MAX};
  TEST_ASSERT_GREATER_THAN_INT(0, pc_format_status(buf, sizeof buf, &s));
  TEST_ASSERT_NOT_NULL(strstr(buf, " relay_send_us_max=4294967294 relay_read_us_max=4294967295"));
}

static void test_tight_buffers_never_overflow(void) {
  pc_status_t s = {.sha = SHA40 "-dirty",
                   .uptime_s = UINT64_MAX,
                   .resets = INT32_MAX,
                   .free_heap = UINT32_MAX,
                   .free_psram = UINT32_MAX,
                   .frames = UINT64_MAX,
                   .late = UINT64_MAX,
                   .window_frames = UINT32_MAX,
                   .window_us = 1,
                   .frame_us_max = UINT32_MAX,
                   .frame_us_avg = UINT32_MAX,
                   .widgets_us_max = UINT32_MAX,
                   .compose_us_max = UINT32_MAX,
                   .overruns = UINT32_MAX,
                   .stopped = UINT32_MAX,
                   .present_us_max = UINT32_MAX,
                   .flip_us_max = UINT32_MAX};
  pc_banner_t b = {SHA40 "-dirty", "v5.5.6", 16, 8, PC_RESET_SW};
  char full[PC_LINE_MAX];
  int sn = pc_format_status(full, sizeof full, &s);
  int bn = pc_format_banner(full, sizeof full, &b);
  TEST_ASSERT_GREATER_THAN_INT(0, sn);
  TEST_ASSERT_GREATER_THAN_INT(0, bn);
  /* Exactly the line plus its terminator fits; one byte less is refused and left empty. */
  char* exact = malloc((size_t)sn + 1U);
  TEST_ASSERT_NOT_NULL(exact);
  TEST_ASSERT_EQUAL_INT(sn, pc_format_status(exact, (size_t)sn + 1U, &s));
  TEST_ASSERT_EQUAL_INT(-1, pc_format_status(exact, (size_t)sn, &s));
  TEST_ASSERT_EQUAL_STRING("", exact);
  free(exact);
  exact = malloc((size_t)bn + 1U);
  TEST_ASSERT_NOT_NULL(exact);
  TEST_ASSERT_EQUAL_INT(bn, pc_format_banner(exact, (size_t)bn + 1U, &b));
  TEST_ASSERT_EQUAL_INT(-1, pc_format_banner(exact, (size_t)bn, &b));
  TEST_ASSERT_EQUAL_STRING("", exact);
  free(exact);
  char one[1] = {'x'};
  TEST_ASSERT_EQUAL_INT(-1, pc_format_banner(one, 1, &b));
  TEST_ASSERT_EQUAL_INT(-1, pc_format_banner(NULL, 0, &b));
}

typedef struct {
  const char* stored;
  int32_t count;
  pc_reset_reason_t reason;
  bool write_sha;
  int32_t want;
} rule_case_t;

static void test_reset_rule_table(void) {
  const char* img = SHA40;
  const rule_case_t cases[] = {
      {NULL, 7, PC_RESET_POWERON, true, 0},       {NULL, 7, PC_RESET_PANIC, true, 0},
      {"deadbeef", 7, PC_RESET_POWERON, true, 0}, {"deadbeef", 7, PC_RESET_BROWNOUT, true, 0},
      {SHA40, 3, PC_RESET_POWERON, false, 3},     {SHA40, 3, PC_RESET_EXT, false, 3},
      {SHA40, 3, PC_RESET_SW, false, 3},          {SHA40, 3, PC_RESET_DEEPSLEEP, false, 3},
      {SHA40, 3, PC_RESET_SDIO, false, 3},        {SHA40, 3, PC_RESET_USB, false, 3},
      {SHA40, 3, PC_RESET_JTAG, false, 3},        {SHA40, 3, PC_RESET_PANIC, false, 4},
      {SHA40, 3, PC_RESET_INT_WDT, false, 4},     {SHA40, 3, PC_RESET_TASK_WDT, false, 4},
      {SHA40, 3, PC_RESET_WDT, false, 4},         {SHA40, 3, PC_RESET_BROWNOUT, false, 4},
      {SHA40, 3, PC_RESET_UNKNOWN, false, 4},     {SHA40, INT32_MAX, PC_RESET_PANIC, false, INT32_MAX},
  };
  for (size_t i = 0; i < sizeof cases / sizeof cases[0]; i++) {
    pc_reset_update_t u = pc_reset_rule(cases[i].stored, cases[i].count, img, cases[i].reason);
    TEST_ASSERT_EQUAL_MESSAGE(cases[i].write_sha, u.write_sha, "write_sha");
    TEST_ASSERT_EQUAL_INT32_MESSAGE(cases[i].want, u.resets, "resets");
  }
}

static void test_every_reason_is_covered_by_the_rule(void) {
  int counted = 0;
  for (int i = 0; i < PC_RESET_COUNT; i++) {
    pc_reset_update_t u = pc_reset_rule(SHA40, 0, SHA40, (pc_reset_reason_t)i);
    counted += (int)u.resets;
  }
  TEST_ASSERT_EQUAL_INT(6, counted);
}

static void test_frame_dump_lines(void) {
  char line[PC_LINE_MAX];
  const pc_frame_dump_line_t header = {
      .id = 1, .width = 128, .height = 64, .unix_ms = 1700000000123, .offset_s = -3600, .setup = "none", .sha256 = "ab", .parts = 171};
  TEST_ASSERT_EQUAL_INT(
      (int)strlen("panelator frame-dump id=1 width=128 height=64 unix_ms=1700000000123 offset_s=-3600 setup=none sha256=ab parts=171"),
      pc_format_frame_dump(line, sizeof line, &header));
  TEST_ASSERT_EQUAL_STRING(
      "panelator frame-dump id=1 width=128 height=64 unix_ms=1700000000123 offset_s=-3600 setup=none sha256=ab parts=171", line);
  TEST_ASSERT_EQUAL_INT(-1, pc_format_frame_dump(line, 20, &header));
  TEST_ASSERT_EQUAL_STRING("", line);
  TEST_ASSERT_EQUAL_UINT32(171, pc_frame_dump_parts(24576));
  TEST_ASSERT_EQUAL_UINT32(1, pc_frame_dump_parts(1));
  TEST_ASSERT_EQUAL_UINT32(0, pc_frame_dump_parts(0));
  const uint8_t one[] = {'M'};
  const uint8_t two[] = {'M', 'a'};
  const uint8_t three[] = {'M', 'a', 'n'};
  TEST_ASSERT_GREATER_THAN_INT(0, pc_format_frame_dump_part(line, sizeof line, 2, 3, one, 1));
  TEST_ASSERT_EQUAL_STRING("panelator frame-dump id=2 part=3 data=TQ==", line);
  pc_format_frame_dump_part(line, sizeof line, 2, 3, two, 2);
  TEST_ASSERT_EQUAL_STRING("panelator frame-dump id=2 part=3 data=TWE=", line);
  pc_format_frame_dump_part(line, sizeof line, 2, 3, three, 3);
  TEST_ASSERT_EQUAL_STRING("panelator frame-dump id=2 part=3 data=TWFu", line);
  uint8_t full[PC_FRAME_DUMP_PART_BYTES];
  memset(full, 0xFF, sizeof full);
  const int n = pc_format_frame_dump_part(line, sizeof line, 1, 1, full, sizeof full);
  TEST_ASSERT_EQUAL_INT((int)strlen("panelator frame-dump id=1 part=1 data=") + 192, n);
  TEST_ASSERT_EQUAL_INT(-1, pc_format_frame_dump_part(line, sizeof line, 1, 1, full, sizeof full + 1U));
  TEST_ASSERT_EQUAL_INT(-1, pc_format_frame_dump_part(line, 50, 1, 1, full, sizeof full));
  TEST_ASSERT_EQUAL_STRING("", line);
  /* The first, a middle and the last (short) part of a 128x64 frame: 170 of 144 bytes and one of 96. */
  TEST_ASSERT_EQUAL_UINT32(2, pc_frame_dump_parts((size_t)2 * PC_FRAME_DUMP_PART_BYTES));
  const size_t frame = 24576U;
  const uint32_t parts[] = {1U, 86U, 171U};
  const size_t chars[] = {192U, 192U, 128U};
  for (size_t i = 0; i < 3U; i++) {
    const size_t left = frame - (size_t)(parts[i] - 1U) * PC_FRAME_DUMP_PART_BYTES;
    const size_t len = left < PC_FRAME_DUMP_PART_BYTES ? left : PC_FRAME_DUMP_PART_BYTES;
    const int written = pc_format_frame_dump_part(line, sizeof line, 1, parts[i], full, len);
    const char* data = strstr(line, "data=");
    TEST_ASSERT_GREATER_THAN_INT(0, written);
    TEST_ASSERT_NOT_NULL(data);
    TEST_ASSERT_EQUAL_size_t(chars[i], strlen(data + 5));
  }
  TEST_ASSERT_GREATER_THAN_INT(0, pc_format_frame_dump_state(line, sizeof line, "no-memory"));
  TEST_ASSERT_EQUAL_STRING("panelator frame-dump state=no-memory", line);
  TEST_ASSERT_GREATER_THAN_INT(0, pc_format_frame_dump_state(line, sizeof line, "busy"));
  TEST_ASSERT_EQUAL_STRING("panelator frame-dump state=busy", line);
}

static void test_portal_diag_lines(void) {
  char line[96];
  TEST_ASSERT_GREATER_THAN_INT(0, pc_format_portal_diag_heap(line, sizeof line, 123456U, 98765U, 4096U));
  TEST_ASSERT_EQUAL_STRING("panelator portal-diag heap internal=123456 dma=98765 largest=4096", line);
  TEST_ASSERT_GREATER_THAN_INT(0, pc_format_portal_diag_client(line, sizeof line, true, 1U, 1U));
  TEST_ASSERT_EQUAL_STRING("panelator portal-diag client=joined aid=1 stations=1", line);
  TEST_ASSERT_GREATER_THAN_INT(0, pc_format_portal_diag_client(line, sizeof line, false, 2U, 0U));
  TEST_ASSERT_EQUAL_STRING("panelator portal-diag client=left aid=2 stations=0", line);
  TEST_ASSERT_GREATER_THAN_INT(0, pc_format_portal_diag_alloc(line, sizeof line, 3U, 24U, 4096U, 0x00001c0aU));
  TEST_ASSERT_EQUAL_STRING("panelator portal-diag alloc refused=3 min=24 max=4096 caps=00001c0a", line);
  TEST_ASSERT_GREATER_THAN_INT(0, pc_format_portal_diag_alloc(line, sizeof line, 1U, 0U, 4294967295U, 0xABCDEF01U));
  TEST_ASSERT_EQUAL_STRING("panelator portal-diag alloc refused=1 min=0 max=4294967295 caps=abcdef01", line);
  TEST_ASSERT_EQUAL_INT(-1, pc_format_portal_diag_alloc(line, 20, 1U, 2U, 3U, 4U));
  TEST_ASSERT_EQUAL_INT(-1, pc_format_portal_diag_heap(line, 20, 1U, 2U, 3U));
  TEST_ASSERT_EQUAL_INT(-1, pc_format_portal_diag_client(line, 20, true, 1U, 1U));
}

int main(void) {
  UNITY_BEGIN();
  RUN_TEST(test_reset_names);
  RUN_TEST(test_banner_exact);
  RUN_TEST(test_status_exact);
  RUN_TEST(test_status_without_panel);
  RUN_TEST(test_status_fps_rounds);
  RUN_TEST(test_status_unreadable_count);
  RUN_TEST(test_maximal_values_fit);
  RUN_TEST(test_relay_times_are_capped);
  RUN_TEST(test_tight_buffers_never_overflow);
  RUN_TEST(test_reset_rule_table);
  RUN_TEST(test_every_reason_is_covered_by_the_rule);
  RUN_TEST(test_frame_dump_lines);
  RUN_TEST(test_portal_diag_lines);
  return UNITY_END();
}
