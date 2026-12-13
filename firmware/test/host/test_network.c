/* Host tests of networking's portable rules (spec 182 AC-2, AC-6, AC-7, AC-11, AC-12). */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "panelator_core.h"
#include "pc_cbor.h"
#include "pc_net.h"
#include "pc_net_lines.h"
#include "unity.h"

void setUp(void) {
}

void tearDown(void) {
}

/* A PEM-shaped string of exactly length bytes (no real certificate is needed by the check). */
static char* pem_of(size_t length) {
  static char pem[PC_NET_CA_MAX + 2U];
  const char* const head = "-----BEGIN X-----\n";
  const char* const tail = "-----END X-----\n";
  memset(pem, 'A', length);
  memcpy(pem, head, strlen(head));
  memcpy(pem + length - strlen(tail), tail, strlen(tail));
  pem[length] = '\0';
  return pem;
}

static pc_net_config_result_t check(const char* ssid, const char* pass, const char* url, const char* ca) {
  static pc_net_url_t parsed;
  const pc_net_values_t values = {ssid, pass, url, ca};
  return pc_net_config_check(&values, &parsed);
}

#define URL "wss://host.example/x"

static void expect(pc_net_config_result_t result, pc_net_config_status_t status, const char* key) {
  TEST_ASSERT_EQUAL_INT(status, result.status);
  if (key == NULL) {
    TEST_ASSERT_NULL(result.key);
  } else {
    TEST_ASSERT_EQUAL_STRING(key, result.key);
  }
}

static void test_config_missing_and_invalid(void) {
  const char* ca = pem_of(100);
  expect(check("net", "password", URL, ca), PC_NET_CONFIG_OK, NULL);
  expect(check(NULL, NULL, NULL, NULL), PC_NET_CONFIG_MISSING, "ssid");
  expect(check("net", NULL, URL, ca), PC_NET_CONFIG_MISSING, "pass");
  expect(check("net", "", NULL, ca), PC_NET_CONFIG_MISSING, "url");
  expect(check("", "x", "bad", NULL), PC_NET_CONFIG_INVALID, "ssid"); /* a ca may be absent (spec 235 AC-15) */
  expect(check("net", "", URL, NULL), PC_NET_CONFIG_OK, NULL);
  expect(check("", "x", "bad", "bad"), PC_NET_CONFIG_INVALID, "ssid");
  expect(check("net", "x", "bad", "bad"), PC_NET_CONFIG_INVALID, "pass");
  expect(check("net", "", "bad", "bad"), PC_NET_CONFIG_INVALID, "url");
  expect(check("net", "", URL, "bad"), PC_NET_CONFIG_INVALID, "ca");
  expect(check("net", "", URL, "-----BEGIN X-----"), PC_NET_CONFIG_INVALID, "ca");
}

static void test_config_lengths(void) {
  const char* ca = pem_of(100);
  char text[65];
  memset(text, 'a', sizeof text);
  text[32] = '\0';
  expect(check(text, "", URL, ca), PC_NET_CONFIG_OK, NULL);
  text[32] = 'a';
  text[33] = '\0';
  expect(check(text, "", URL, ca), PC_NET_CONFIG_INVALID, "ssid");
  memset(text, 'a', sizeof text);
  text[7] = '\0';
  expect(check("net", text, URL, ca), PC_NET_CONFIG_INVALID, "pass");
  text[7] = 'a';
  text[8] = '\0';
  expect(check("net", text, URL, ca), PC_NET_CONFIG_OK, NULL);
  text[8] = 'a';
  text[63] = '\0';
  expect(check("net", text, URL, ca), PC_NET_CONFIG_OK, NULL);
  text[63] = 'a';
  text[64] = '\0';
  expect(check("net", text, URL, ca), PC_NET_CONFIG_INVALID, "pass");

  expect(check("net", "", URL, pem_of(3999)), PC_NET_CONFIG_OK, NULL);
  expect(check("net", "", URL, pem_of(4000)), PC_NET_CONFIG_INVALID, "ca");

  char url[PC_NET_URL_MAX + 2U];
  memset(url, 'a', sizeof url);
  /* The terminator is placed further on. */
  // NOLINTNEXTLINE(bugprone-not-null-terminated-result)
  memcpy(url, "wss://h/", 8);
  url[PC_NET_URL_MAX] = '\0';
  expect(check("net", "", url, pem_of(100)), PC_NET_CONFIG_OK, NULL);
  url[PC_NET_URL_MAX] = 'a';
  url[PC_NET_URL_MAX + 1U] = '\0';
  expect(check("net", "", url, pem_of(100)), PC_NET_CONFIG_INVALID, "url");
}

static void test_url_accepted(void) {
  pc_net_url_t url;
  TEST_ASSERT_TRUE(pc_net_url_parse("wss://192.168.1.2:8443/relay-stub", &url));
  TEST_ASSERT_EQUAL_STRING("192.168.1.2", url.host);
  TEST_ASSERT_EQUAL_UINT16(8443, url.port);
  TEST_ASSERT_EQUAL_STRING("/relay-stub", url.path);
  TEST_ASSERT_TRUE(pc_net_url_parse("wss://My-host.example.org/", &url));
  TEST_ASSERT_EQUAL_UINT16(443, url.port);
  TEST_ASSERT_EQUAL_STRING("/", url.path);
  TEST_ASSERT_TRUE(pc_net_url_parse("wss://h:1/", &url));
  TEST_ASSERT_EQUAL_UINT16(1, url.port);
  TEST_ASSERT_TRUE(pc_net_url_parse("wss://h:65535/a/b", &url));
  TEST_ASSERT_EQUAL_UINT16(65535, url.port);

  char text[300];
  memset(text, 'a', sizeof text);
  /* The terminator is placed further on. */
  // NOLINTNEXTLINE(bugprone-not-null-terminated-result)
  memcpy(text, "wss://", 6);
  memcpy(text + 6 + PC_NET_HOST_MAX, "/", 2);
  TEST_ASSERT_TRUE(pc_net_url_parse(text, &url));
  TEST_ASSERT_EQUAL_size_t(PC_NET_HOST_MAX, strlen(url.host));
  memcpy(text + 6 + PC_NET_HOST_MAX, "a/", 3);
  TEST_ASSERT_FALSE(pc_net_url_parse(text, &url));
}

static void test_url_refused(void) {
  static const char* const refused[] = {
      "ws://h/",      "https://h/",      "WSS://h/",    "wss:///x",     "wss://h",     "wss://h:443",     "wss://u@h/",
      "wss://u:p@h/", "wss://h/a?q=1",   "wss://h/a#f", "wss://[::1]/", "wss://h:0/",  "wss://h:65536/",  "wss://h:/",
      "wss://h:12a/", "wss://h:123456/", "wss://h_x/",  "wss://h /",    "wss://h/a b", "wss://h/a\r\nX:", "",
  };
  pc_net_url_t url;
  for (size_t i = 0; i < sizeof refused / sizeof refused[0]; i++) {
    TEST_ASSERT_FALSE_MESSAGE(pc_net_url_parse(refused[i], &url), refused[i]);
  }
}

static void test_close_codes(void) {
  static const uint32_t allowed[] = {1000, 1001, 1002, 1003, 1007, 1008, 1009, 1010, 1011, 1012, 1013, 1014, 3000, 3999, 4000, 4999};
  static const uint32_t refused[] = {0, 999, 1004, 1005, 1006, 1015, 1016, 2000, 2999, 5000, 65535};
  for (size_t i = 0; i < sizeof allowed / sizeof allowed[0]; i++) {
    TEST_ASSERT_TRUE(pc_ws_close_code_allowed(allowed[i]));
  }
  for (size_t i = 0; i < sizeof refused / sizeof refused[0]; i++) {
    TEST_ASSERT_FALSE(pc_ws_close_code_allowed(refused[i]));
  }
}

static void test_timing_constants(void) {
  TEST_ASSERT_EQUAL_UINT32(10000, PC_RELAY_STEP_TIMEOUT_MS);
  TEST_ASSERT_EQUAL_UINT32(10000, PC_RELAY_PING_AFTER_MS);
  TEST_ASSERT_EQUAL_UINT32(30000, PC_RELAY_DEAD_AFTER_MS);
  TEST_ASSERT_EQUAL_UINT32(10000, PC_BACKOFF_RESET_AFTER_MS);
}

static void test_backoff(void) {
  static const uint32_t ceilings[] = {1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000};
  for (uint32_t n = 1; n <= 8; n++) {
    const uint32_t c = ceilings[n - 1U];
    TEST_ASSERT_EQUAL_UINT32(c, pc_backoff_ceiling_ms(n));
    TEST_ASSERT_EQUAL_UINT32(c / 2U, pc_backoff_wait_ms(n, 0));
    TEST_ASSERT_EQUAL_UINT32(c, pc_backoff_wait_ms(n, c - c / 2U));
    TEST_ASSERT_EQUAL_UINT32(c / 2U, pc_backoff_wait_ms(n, c - c / 2U + 1U));
    const uint32_t highest = pc_backoff_wait_ms(n, UINT32_MAX);
    TEST_ASSERT_TRUE(highest >= c / 2U && highest <= c);
  }
  TEST_ASSERT_EQUAL_UINT32(30000, pc_backoff_ceiling_ms(1UL << 31U));
  TEST_ASSERT_EQUAL_UINT32(30000, pc_backoff_ceiling_ms(UINT32_MAX));

  pc_backoff_t backoff = {0};
  TEST_ASSERT_EQUAL_UINT32(1, pc_backoff_next(&backoff));
  TEST_ASSERT_EQUAL_UINT32(2, pc_backoff_next(&backoff));
  pc_backoff_lasted(&backoff, PC_BACKOFF_RESET_AFTER_MS - 1U);
  TEST_ASSERT_EQUAL_UINT32(3, pc_backoff_next(&backoff));
  pc_backoff_lasted(&backoff, PC_BACKOFF_RESET_AFTER_MS);
  TEST_ASSERT_EQUAL_UINT32(1, pc_backoff_next(&backoff));
  backoff.attempts = UINT32_MAX;
  TEST_ASSERT_EQUAL_UINT32(UINT32_MAX, pc_backoff_next(&backoff));
}

static void test_liveness_and_classification(void) {
  TEST_ASSERT_EQUAL_UINT32(10000, PC_RELAY_PING_AFTER_MS);
  TEST_ASSERT_EQUAL_UINT32(30000, PC_RELAY_DEAD_AFTER_MS);
  TEST_ASSERT_EQUAL_INT(PC_LIVE_WAIT, pc_liveness(9999, false));
  TEST_ASSERT_EQUAL_INT(PC_LIVE_PING, pc_liveness(10000, false));
  TEST_ASSERT_EQUAL_INT(PC_LIVE_WAIT, pc_liveness(29999, true));
  TEST_ASSERT_EQUAL_INT(PC_LIVE_DEAD, pc_liveness(30000, true));

  pc_failed_attempt_t f = {.step = PC_FAILED_RESOLVE, .elapsed_ms = 5, .timeout_ms = 10000};
  TEST_ASSERT_EQUAL_INT(PC_RELAY_ERR_DNS, pc_relay_classify(&f));
  f.step = PC_FAILED_CONNECT;
  TEST_ASSERT_EQUAL_INT(PC_RELAY_ERR_TCP, pc_relay_classify(&f));
  f.step = PC_FAILED_HANDSHAKE;
  TEST_ASSERT_EQUAL_INT(PC_RELAY_ERR_TLS, pc_relay_classify(&f));
  f.step = PC_FAILED_UPGRADE;
  TEST_ASSERT_EQUAL_INT(PC_RELAY_ERR_UPGRADE, pc_relay_classify(&f));
  f.elapsed_ms = 10000;
  TEST_ASSERT_EQUAL_INT(PC_RELAY_ERR_TIMEOUT, pc_relay_classify(&f));
  f.step = PC_FAILED_CERT;
  TEST_ASSERT_EQUAL_INT(PC_RELAY_ERR_CERT, pc_relay_classify(&f));
  f.wifi_down = true;
  TEST_ASSERT_EQUAL_INT(PC_RELAY_ERR_WIFI, pc_relay_classify(&f));
  TEST_ASSERT_EQUAL_STRING("unknown", pc_relay_error_name(PC_RELAY_ERR_COUNT));
  TEST_ASSERT_EQUAL_STRING("unknown", pc_relay_reason_name(PC_RELAY_REASON_COUNT));
}

/* The check on an exactly sized heap copy, so the address sanitizer sees any read past the input. */
static bool well_formed(const uint8_t* bytes, size_t size) {
  uint8_t* copy = malloc(size > 0U ? size : 1U);
  TEST_ASSERT_NOT_NULL(copy);
  if (size > 0U) {
    memcpy(copy, bytes, size);
  }
  const bool result = pc_cbor_well_formed(copy, size);
  free(copy);
  return result;
}

static void test_cbor_byte_strings(void) {
  static const uint32_t sizes[] = {0, 23, 24, 255, 256, 65535, 65536};
  static const size_t heads[] = {1, 1, 2, 2, 3, 3, 5};
  for (size_t i = 0; i < sizeof sizes / sizeof sizes[0]; i++) {
    uint8_t head[PC_CBOR_HEAD_MAX];
    const size_t n = pc_cbor_bytes_head(sizes[i], head);
    TEST_ASSERT_EQUAL_size_t(heads[i], n);
    uint8_t* frame = calloc(n + sizes[i] + 1U, 1);
    TEST_ASSERT_NOT_NULL(frame);
    memcpy(frame, head, n);
    TEST_ASSERT_TRUE(well_formed(frame, n + sizes[i]));
    TEST_ASSERT_FALSE(well_formed(frame, n + sizes[i] + 1U));
    TEST_ASSERT_FALSE(well_formed(frame, n + sizes[i] - 1U));
    free(frame);
  }
}

typedef struct {
  uint8_t size;
  uint8_t bytes[12];
} item_t;

static void test_cbor_items(void) {
  static const item_t good[] = {
      {1, {0x00}},                                     /* unsigned */
      {9, {0x1b, 1, 2, 3, 4, 5, 6, 7, 8}},             /* unsigned, 8 bytes */
      {2, {0x38, 0x63}},                               /* negative */
      {3, {0x42, 1, 2}},                               /* bytes */
      {3, {0x62, 'h', 'i'}},                           /* text */
      {3, {0x82, 0x01, 0x02}},                         /* array */
      {1, {0x80}},                                     /* empty array */
      {3, {0xa1, 0x01, 0x02}},                         /* map */
      {2, {0xc1, 0x00}},                               /* tag */
      {1, {0xf5}},                                     /* simple */
      {2, {0xf8, 0x20}},                               /* simple, two bytes */
      {3, {0xf9, 0x3c, 0x00}},                         /* float */
      {5, {0x5f, 0x41, 1, 0x40, 0xff}},                /* indefinite bytes */
      {4, {0x7f, 0x61, 'a', 0xff}},                    /* indefinite text */
      {4, {0x9f, 0x01, 0x02, 0xff}},                   /* indefinite array */
      {4, {0xbf, 0x01, 0x02, 0xff}},                   /* indefinite map */
      {7, {0x82, 0x9f, 0xff, 0xa1, 0x00, 0x81, 0x00}}, /* nested */
  };
  static const item_t bad[] = {
      {0, {0}},                      /* nothing */
      {1, {0x18}},                   /* truncated head */
      {3, {0x1b, 1, 2}},             /* truncated argument */
      {2, {0x42, 1}},                /* truncated string */
      {2, {0x82, 0x01}},             /* truncated array */
      {2, {0xa1, 0x01}},             /* truncated map */
      {1, {0xc1}},                   /* a tag without content */
      {2, {0x00, 0x00}},             /* trailing bytes */
      {1, {0x1c}},                   /* reserved additional information */
      {1, {0x3d}},                   /* reserved */
      {1, {0xfe}},                   /* reserved */
      {2, {0xf8, 0x1f}},             /* two-byte simple below 32 */
      {1, {0x1f}},                   /* indefinite unsigned */
      {1, {0xdf}},                   /* indefinite tag */
      {1, {0xff}},                   /* a break alone */
      {2, {0x81, 0xff}},             /* a break in a definite array */
      {3, {0x5f, 0x00, 0xff}},       /* a wrong chunk type */
      {4, {0x7f, 0x41, 1, 0xff}},    /* bytes in text */
      {4, {0x5f, 0x5f, 0xff, 0xff}}, /* an indefinite chunk */
      {3, {0xbf, 0x01, 0xff}},       /* a map of an odd count */
      {2, {0x9f, 0x01}},             /* never closed */
      {9, {0x9b, 255, 255, 255, 255, 255, 255, 255, 255}},
      {9, {0xbb, 0x80, 0, 0, 0, 0, 0, 0, 0}},
      {9, {0x5b, 255, 255, 255, 255, 255, 255, 255, 255}},
  };
  for (size_t i = 0; i < sizeof good / sizeof good[0]; i++) {
    TEST_ASSERT_TRUE(well_formed(good[i].bytes, good[i].size));
  }
  for (size_t i = 0; i < sizeof bad / sizeof bad[0]; i++) {
    TEST_ASSERT_FALSE(well_formed(bad[i].bytes, bad[i].size));
  }
  TEST_ASSERT_FALSE(pc_cbor_well_formed(NULL, 0));
}

static void test_cbor_depth(void) {
  uint8_t bytes[PC_CBOR_MAX_DEPTH + 2U];
  memset(bytes, 0x81, sizeof bytes);
  bytes[PC_CBOR_MAX_DEPTH] = 0x00;
  TEST_ASSERT_TRUE(well_formed(bytes, PC_CBOR_MAX_DEPTH + 1U));
  bytes[PC_CBOR_MAX_DEPTH] = 0x81;
  bytes[PC_CBOR_MAX_DEPTH + 1U] = 0x00;
  TEST_ASSERT_FALSE(well_formed(bytes, PC_CBOR_MAX_DEPTH + 2U));
}

static void test_cbor_random_input(void) {
  uint32_t state = 0x2545f491U; /* a fixed seed, xorshift32 */
  uint8_t bytes[4096];
  for (int input = 0; input < 100000; input++) {
    state ^= state << 13U;
    state ^= state >> 17U;
    state ^= state << 5U;
    /* Mostly short ones, which get further into the check, and every length up to 4096. */
    const size_t size = input % 8 == 0 ? state % (sizeof bytes + 1U) : state % 24U;
    for (size_t i = 0; i < size; i++) {
      state ^= state << 13U;
      state ^= state >> 17U;
      state ^= state << 5U;
      bytes[i] = (uint8_t)state;
    }
    (void)well_formed(bytes, size);
  }
}

/* Every line, against its text, in a buffer of its exact length and in one a byte short. */
#define EXPECT_LINE(expected, call)           \
  do {                                        \
    const size_t length = strlen(expected);   \
    char* buf = malloc(length + 1U);          \
    TEST_ASSERT_NOT_NULL(buf);                \
    size_t size = length + 1U;                \
    TEST_ASSERT_EQUAL_INT((int)length, call); \
    TEST_ASSERT_EQUAL_STRING(expected, buf);  \
    size = length;                            \
    TEST_ASSERT_EQUAL_INT(-1, call);          \
    TEST_ASSERT_EQUAL_STRING("", buf);        \
    free(buf);                                \
  } while (0)

static void test_lines(void) {
  static pc_net_url_t url = {.host = "192.168.1.2", .port = 8443, .path = "/relay-stub"};
  pc_net_line_t net = {.config = {PC_NET_CONFIG_OK, NULL}, .url = &url, .up_rate = 5, .up_size = 64, .max_down = 16384};
  EXPECT_LINE("panelator net config=ok host=192.168.1.2 port=8443 path=/relay-stub up_rate=5 up_size=64 max_down=16384 trust=ca",
              pc_format_net(buf, size, &net));
  net.config = (pc_net_config_result_t){PC_NET_CONFIG_MISSING, "ssid"};
  EXPECT_LINE("panelator net config=missing", pc_format_net(buf, size, &net));
  net.config = (pc_net_config_result_t){PC_NET_CONFIG_INVALID, "url"};
  EXPECT_LINE("panelator net config=invalid key=url", pc_format_net(buf, size, &net));
  const uint8_t ip[4] = {255, 255, 255, 255};
  EXPECT_LINE("panelator wifi state=up ip=255.255.255.255 rssi=-127", pc_format_wifi_up(buf, size, ip, -127));
  EXPECT_LINE("panelator wifi state=down reason=4294967295", pc_format_wifi_down(buf, size, UINT32_MAX));
  EXPECT_LINE("panelator relay state=connected attempt=4294967295 ms=4294967295",
              pc_format_relay_connected(buf, size, UINT32_MAX, UINT32_MAX));
  EXPECT_LINE("panelator relay state=retry attempt=1 error=cert in_ms=1500", pc_format_relay_retry(buf, size, 1, PC_RELAY_ERR_CERT, 1500));
  EXPECT_LINE("panelator relay state=closed reason=peer_closed code=1001 after_s=18446744073709551615",
              pc_format_relay_closed(buf, size, PC_RELAY_PEER_CLOSED, 1001, UINT64_MAX));
  static const char* const core1[] = {"render", "IDLE1", "ipc1"};
  static const char* const any[] = {"Tmr Svc"};
  EXPECT_LINE("panelator tasks core1=render,IDLE1,ipc1 any=", pc_format_tasks(buf, size, (pc_names_t){core1, 3}, (pc_names_t){NULL, 0}));
  EXPECT_LINE("panelator tasks core1= any=Tmr_Svc", pc_format_tasks(buf, size, (pc_names_t){NULL, 0}, (pc_names_t){any, 1}));
}

static void test_longest_lines_fit(void) {
  static pc_net_url_t url;
  memset(url.host, 'h', PC_NET_HOST_MAX);
  url.port = 65535;
  strcpy(url.path, "/p"); /* host and path share the URL's 256 bytes */
  const pc_net_line_t net = {.config = {PC_NET_CONFIG_OK, NULL}, .url = &url, .up_rate = 100, .up_size = 4096, .max_down = 65536};
  char buf[PC_LINE_MAX];
  TEST_ASSERT_GREATER_THAN_INT(0, pc_format_net(buf, sizeof buf, &net));
  const pc_status_t status = {
      .sha = "0123456789012345678901234567890123456789-dirty",
      .uptime_s = UINT64_MAX,
      .resets = INT32_MIN,
      .free_heap = UINT32_MAX,
      .free_psram = UINT32_MAX,
      .frames = UINT64_MAX,
      .late = UINT64_MAX,
      .window_frames = 300,
      .window_us = 5000000,
      .frame_us_max = UINT32_MAX,
      .frame_us_avg = UINT32_MAX,
      .widgets_us_max = UINT32_MAX,
      .compose_us_max = UINT32_MAX,
      .overruns = UINT32_MAX,
      .stopped = UINT32_MAX,
      .net = "wifi",
      .connects = UINT32_MAX,
      .rx = UINT64_MAX,
      .rx_bytes = UINT64_MAX,
      .rx_malformed = UINT64_MAX,
      .tx = UINT64_MAX,
      .tx_bytes = UINT64_MAX,
      .tx_skipped = UINT64_MAX,
      .screen = "config",
      .pushes = 3,
      .push_refused = 1,
      .rx_unknown = 2,
  };
  const int n = pc_format_status(buf, sizeof buf, &status);
  TEST_ASSERT_GREATER_THAN_INT(0, n);
  TEST_ASSERT_NOT_NULL(strstr(buf, " flip_us_max=0 net=wifi connects=4294967295 rx=18446744073709551615 rx_bytes="));
  TEST_ASSERT_NOT_NULL(strstr(buf, " tx_skipped=18446744073709551615 screen=config pushes=3 push_refused=1 rx_unknown=2"));
  TEST_ASSERT_EQUAL_INT(-1, pc_format_status(buf, (size_t)n, &status));
}

int main(void) {
  UNITY_BEGIN();
  RUN_TEST(test_config_missing_and_invalid);
  RUN_TEST(test_config_lengths);
  RUN_TEST(test_url_accepted);
  RUN_TEST(test_url_refused);
  RUN_TEST(test_close_codes);
  RUN_TEST(test_timing_constants);
  RUN_TEST(test_backoff);
  RUN_TEST(test_liveness_and_classification);
  RUN_TEST(test_cbor_byte_strings);
  RUN_TEST(test_cbor_items);
  RUN_TEST(test_cbor_depth);
  RUN_TEST(test_cbor_random_input);
  RUN_TEST(test_lines);
  RUN_TEST(test_longest_lines_fit);
  return UNITY_END();
}
