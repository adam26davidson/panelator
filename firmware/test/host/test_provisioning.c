/* Host tests of the portal's portable parts and the lines of spec 235 (AC-7, AC-8, AC-14, AC-15, AC-17). */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "pc_ap_addr.h"
#include "pc_dns.h"
#include "pc_form.h"
#include "pc_net.h"
#include "pc_net_lines.h"
#include "pc_page.h"
#include "pc_portal_channel.h"
#include "pc_sha256.h"
#include "unity.h"

void setUp(void) {
}

void tearDown(void) {
}

static uint32_t rng_state = 0x1badb002U;

static uint32_t next_random(void) {
  rng_state ^= rng_state << 13U;
  rng_state ^= rng_state >> 17U;
  rng_state ^= rng_state << 5U;
  return rng_state;
}

/* ---- DNS ---- */

/* A query for name (dotted) of type and class; returns its length. */
// NOLINTNEXTLINE(bugprone-easily-swappable-parameters)
static size_t query_of(uint8_t* out, const char* name, uint16_t type, uint16_t cls) {
  memset(out, 0, 12);
  out[0] = 0x12;
  out[1] = 0x34;
  out[2] = 0x01; /* RD */
  out[5] = 1;
  size_t at = 12;
  const char* p = name;
  while (*p != '\0') {
    const char* dot = strchr(p, '.');
    const size_t n = dot != NULL ? (size_t)(dot - p) : strlen(p);
    out[at++] = (uint8_t)n;
    memcpy(out + at, p, n);
    at += n;
    p += n + (dot != NULL ? 1U : 0U);
  }
  out[at++] = 0;
  out[at++] = (uint8_t)(type >> 8U);
  out[at++] = (uint8_t)type;
  out[at++] = (uint8_t)(cls >> 8U);
  out[at++] = (uint8_t)cls;
  return at;
}

static void test_dns_a_record(void) {
  uint8_t q[600];
  uint8_t r[PC_DNS_MAX_REPLY];
  const size_t n = query_of(q, "connectivitycheck.gstatic.com", 1, 1);
  const size_t m = pc_dns_reply(q, n, r, sizeof r);
  TEST_ASSERT_EQUAL_size_t(n + 16U, m);
  TEST_ASSERT_EQUAL_UINT8(0x12, r[0]);
  TEST_ASSERT_EQUAL_UINT8(0x34, r[1]);
  TEST_ASSERT_EQUAL_UINT8(0x85, r[2]); /* QR, AA, RD */
  TEST_ASSERT_EQUAL_UINT8(0x00, r[3]);
  TEST_ASSERT_EQUAL_UINT8(1, r[5]);
  TEST_ASSERT_EQUAL_UINT8(1, r[7]);
  TEST_ASSERT_EQUAL_MEMORY(q + 12, r + 12, n - 12U);
  const uint8_t tail[] = {0xc0, 0x0c, 0, 1, 0, 1, 0, 0, 0, 0, 0, 4, 192, 168, 4, 1};
  TEST_ASSERT_EQUAL_MEMORY(tail, r + n, sizeof tail);
  /* RD clear is not set in the reply. */
  q[2] = 0;
  TEST_ASSERT_EQUAL_size_t(n + 16U, pc_dns_reply(q, n, r, sizeof r));
  TEST_ASSERT_EQUAL_UINT8(0x84, r[2]);
}

static void test_dns_other_types_get_an_empty_answer(void) {
  const uint16_t types[] = {28, 15, 16, 255, 2, 0, 65535};
  for (size_t i = 0; i < sizeof types / sizeof types[0]; i++) {
    uint8_t q[600];
    uint8_t r[PC_DNS_MAX_REPLY];
    const size_t n = query_of(q, "example.org", types[i], 1);
    TEST_ASSERT_EQUAL_size_t(n, pc_dns_reply(q, n, r, sizeof r));
    TEST_ASSERT_EQUAL_UINT8(0x85, r[2]);
    TEST_ASSERT_EQUAL_UINT8(0, r[3]);
    TEST_ASSERT_EQUAL_UINT8(0, r[7]);
    TEST_ASSERT_EQUAL_UINT8(1, r[5]);
  }
}

static void test_dns_dropped_cases(void) {
  uint8_t q[600];
  uint8_t r[PC_DNS_MAX_REPLY];
  const size_t n = query_of(q, "a.example", 1, 1);
  /* shorter than a header */
  for (size_t k = 0; k < 12U; k++) {
    TEST_ASSERT_EQUAL_size_t(0, pc_dns_reply(q, k, r, sizeof r));
  }
  /* every truncation of the question */
  for (size_t k = 12; k < n; k++) {
    uint8_t* exact = malloc(k);
    TEST_ASSERT_NOT_NULL(exact);
    memcpy(exact, q, k);
    TEST_ASSERT_EQUAL_size_t(0, pc_dns_reply(exact, k, r, sizeof r));
    free(exact);
  }
  /* a response, an opcode other than 0 */
  q[2] = 0x81;
  TEST_ASSERT_EQUAL_size_t(0, pc_dns_reply(q, n, r, sizeof r));
  q[2] = 0x09;
  TEST_ASSERT_EQUAL_size_t(0, pc_dns_reply(q, n, r, sizeof r));
  q[2] = 0x01;
  TEST_ASSERT_GREATER_THAN_size_t(0, pc_dns_reply(q, n, r, sizeof r));
  /* another question count */
  q[5] = 0;
  TEST_ASSERT_EQUAL_size_t(0, pc_dns_reply(q, n, r, sizeof r));
  q[5] = 2;
  TEST_ASSERT_EQUAL_size_t(0, pc_dns_reply(q, n, r, sizeof r));
  q[5] = 1;
  q[4] = 1;
  TEST_ASSERT_EQUAL_size_t(0, pc_dns_reply(q, n, r, sizeof r));
  q[4] = 0;
  /* a compression pointer, a reserved label form */
  q[12] = 0xc0;
  TEST_ASSERT_EQUAL_size_t(0, pc_dns_reply(q, n, r, sizeof r));
  q[12] = 0x41;
  TEST_ASSERT_EQUAL_size_t(0, pc_dns_reply(q, n, r, sizeof r));
  q[12] = 1;
  /* a class other than IN */
  const size_t m = query_of(q, "a.example", 1, 3);
  TEST_ASSERT_EQUAL_size_t(0, pc_dns_reply(q, m, r, sizeof r));
  /* and with the capacity short of the reply */
  TEST_ASSERT_EQUAL_size_t(0, pc_dns_reply(q, m - 1U, r, sizeof r));
  const size_t k = query_of(q, "a.example", 1, 1);
  TEST_ASSERT_EQUAL_size_t(0, pc_dns_reply(q, k, r, k + 15U));
  TEST_ASSERT_EQUAL_size_t(k + 16U, pc_dns_reply(q, k, r, k + 16U));
}

static void test_dns_reply_over_512_is_dropped(void) {
  /* 12 + 7 labels of 63 would be too long a name; use 8 labels of 61: 8*62 + 1 + 4 = 501, +12 = 513 query. */
  uint8_t q[600];
  uint8_t r[PC_DNS_MAX_REPLY];
  memset(q, 0, 12);
  q[5] = 1;
  size_t at = 12;
  for (int i = 0; i < 8; i++) {
    q[at++] = 60;
    memset(q + at, 'b', 60);
    at += 60;
  }
  q[at++] = 0;
  q[at++] = 0;
  q[at++] = 28; /* AAAA: no answer, the reply is as long as the query */
  q[at++] = 0;
  q[at++] = 1;
  TEST_ASSERT_EQUAL_size_t(12U + 8U * 61U + 1U + 4U, at);
  TEST_ASSERT_EQUAL_size_t(at, pc_dns_reply(q, at, r, sizeof r)); /* 505 bytes: fits */
  q[at - 3U] = 1;                                                 /* type A: 505 + 16 > 512 */
  TEST_ASSERT_EQUAL_size_t(0, pc_dns_reply(q, at, r, sizeof r));
  /* a query over 512 bytes whose reply would be too */
  uint8_t* long_query = malloc(600);
  TEST_ASSERT_NOT_NULL(long_query);
  memcpy(long_query, q, at);
  long_query[at - 3U] = 28;
  memset(long_query + at, 0, 600U - at); /* trailing bytes after the question are not copied */
  TEST_ASSERT_EQUAL_size_t(at, pc_dns_reply(long_query, 600, r, sizeof r));
  free(long_query);
}

static void test_dns_random_packets(void) {
  uint8_t seed[64];
  const size_t seed_len = query_of(seed, "captive.apple.com", 1, 1);
  uint8_t out[PC_DNS_MAX_REPLY];
  size_t answered = 0;
  for (unsigned n = 0; n < 100000U; n++) {
    const size_t size = next_random() % 601U;
    uint8_t* buffer = malloc(size == 0U ? 1U : size);
    TEST_ASSERT_NOT_NULL(buffer);
    for (size_t i = 0; i < size; i++) {
      buffer[i] = (uint8_t)next_random();
    }
    if (n % 2U == 0U && size > 0U) {
      memcpy(buffer, seed, size < seed_len ? size : seed_len);
      if (size > 0U && n % 4U == 0U) {
        buffer[next_random() % size] = (uint8_t)next_random();
      }
    }
    const size_t m = pc_dns_reply(buffer, size, out, sizeof out);
    TEST_ASSERT_LESS_OR_EQUAL_size_t(PC_DNS_MAX_REPLY, m);
    answered += m > 0U ? 1U : 0U;
    free(buffer);
  }
  TEST_ASSERT_GREATER_THAN_size_t(1000, answered);
}

/* ---- the form ---- */

static pc_form_read_t read_form(const char* body, pc_form_t* form) {
  return pc_form_read(body, strlen(body), form);
}

static void test_form_reader(void) {
  pc_form_t f;
  TEST_ASSERT_EQUAL_INT(PC_FORM_READ_OK, read_form("ssid=My+Net&pass=pa%24%24word1&backend=panel.example.org", &f));
  TEST_ASSERT_EQUAL_STRING("My Net", f.ssid);
  TEST_ASSERT_EQUAL_STRING("pa$$word1", f.pass);
  TEST_ASSERT_EQUAL_STRING("panel.example.org", f.backend);
  /* any order, a missing field is empty, a name without '=' has an empty value, case of hex digits */
  TEST_ASSERT_EQUAL_INT(PC_FORM_READ_OK, read_form("backend&ssid=%c3%A9", &f));
  TEST_ASSERT_EQUAL_STRING("\xc3\xa9", f.ssid);
  TEST_ASSERT_EQUAL_STRING("", f.pass);
  TEST_ASSERT_EQUAL_STRING("", f.backend);
  TEST_ASSERT_EQUAL_INT(PC_FORM_READ_OK, read_form("", &f));
  TEST_ASSERT_EQUAL_STRING("", f.ssid);
  TEST_ASSERT_EQUAL_INT(PC_FORM_READ_OK, read_form("ssid=a=b%3D", &f));
  TEST_ASSERT_EQUAL_STRING("a=b=", f.ssid);
  /* bad percent-encodings */
  const char* const bad[] = {"ssid=%", "ssid=%1", "ssid=%zz", "ssid=%1g", "ssid=a%", "ssid=%00", "ssid=a%0", "pass=%-1"};
  for (size_t i = 0; i < sizeof bad / sizeof bad[0]; i++) {
    TEST_ASSERT_EQUAL_INT_MESSAGE(PC_FORM_READ_BAD_ENCODING, read_form(bad[i], &f), bad[i]);
  }
  /* repeated and unknown fields */
  TEST_ASSERT_EQUAL_INT(PC_FORM_READ_REPEATED_FIELD, read_form("ssid=a&ssid=b", &f));
  TEST_ASSERT_EQUAL_INT(PC_FORM_READ_REPEATED_FIELD, read_form("pass=&ssid=a&pass=", &f));
  TEST_ASSERT_EQUAL_INT(PC_FORM_READ_REPEATED_FIELD, read_form("backend=&backend=", &f));
  TEST_ASSERT_EQUAL_INT(PC_FORM_READ_UNKNOWN_FIELD, read_form("ssid=a&other=b", &f));
  TEST_ASSERT_EQUAL_INT(PC_FORM_READ_UNKNOWN_FIELD, read_form("ssi=a", &f));
  TEST_ASSERT_EQUAL_INT(PC_FORM_READ_UNKNOWN_FIELD, read_form("SSID=a", &f));
  TEST_ASSERT_EQUAL_INT(PC_FORM_READ_UNKNOWN_FIELD, read_form("ssid=a&", &f));
  TEST_ASSERT_EQUAL_INT(PC_FORM_READ_UNKNOWN_FIELD, read_form("ssid=a&&pass=b", &f));
  TEST_ASSERT_EQUAL_INT(PC_FORM_READ_UNKNOWN_FIELD, read_form("ss%69d=a", &f));
  /* a value longer than its field is read, cut and marked (test_form_over checks it); a body over its limit is not */
  char body[PC_FORM_BODY_MAX + 8U];
  (void)snprintf(body, sizeof body, "ssid=%s", "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
  TEST_ASSERT_EQUAL_INT(PC_FORM_READ_OK, read_form(body, &f));
  TEST_ASSERT_TRUE(f.ssid_over);
  (void)snprintf(body, sizeof body, "ssid=%s", "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
  TEST_ASSERT_EQUAL_INT(PC_FORM_READ_OK, read_form(body, &f));
  TEST_ASSERT_FALSE(f.ssid_over);
  (void)snprintf(body, sizeof body, "ssid=%s%%", "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
  TEST_ASSERT_EQUAL_INT(PC_FORM_READ_BAD_ENCODING, read_form(body, &f));
  memset(body, 'a', sizeof body);
  TEST_ASSERT_EQUAL_INT(PC_FORM_READ_TOO_LONG, pc_form_read(body, PC_FORM_BODY_MAX + 1U, &f));
  /* an exact-size buffer is read without going past it */
  uint8_t* exact = malloc(8);
  TEST_ASSERT_NOT_NULL(exact);
  // NOLINTNEXTLINE(bugprone-not-null-terminated-result)
  memcpy(exact, "ssid=a%2", 8);
  TEST_ASSERT_EQUAL_INT(PC_FORM_READ_BAD_ENCODING, pc_form_read((const char*)exact, 8, &f));
  free(exact);
}

/* A body of prefix and n copies of unit. */
// NOLINTNEXTLINE(bugprone-easily-swappable-parameters)
static void over_body(char* body, size_t cap, const char* prefix, char unit, size_t n) {
  size_t at = (size_t)snprintf(body, cap, "%s", prefix);
  for (size_t i = 0; i < n && at + 1U < cap; i++) {
    body[at++] = unit;
  }
  body[at] = '\0';
}

/* Each field one byte over its limit: the read keeps the values, the check names the field (spec 235 AC-8). */
static void test_form_over(void) {
  char body[PC_FORM_BODY_MAX + 1U];
  pc_form_t f;
  pc_form_relay_t r;
  /* ssid: 33 bytes; then 31 characters, two of them two bytes in UTF-8, cut at a whole character */
  over_body(body, sizeof body, "backend=b.example&ssid=", 'a', 33);
  TEST_ASSERT_EQUAL_INT(PC_FORM_READ_OK, read_form(body, &f));
  TEST_ASSERT_TRUE(f.ssid_over);
  TEST_ASSERT_EQUAL_size_t(32, strlen(f.ssid));
  TEST_ASSERT_EQUAL_STRING("b.example", f.backend);
  TEST_ASSERT_EQUAL_INT(PC_FORM_BAD_SSID, pc_form_check(&f, "d.example", &r));
  over_body(body, sizeof body, "ssid=%C3%A9%C3%A9", 'a', 29);
  TEST_ASSERT_EQUAL_INT(PC_FORM_READ_OK, read_form(body, &f));
  TEST_ASSERT_TRUE(f.ssid_over);
  TEST_ASSERT_EQUAL_size_t(32, strlen(f.ssid));
  TEST_ASSERT_EQUAL_INT(PC_FORM_BAD_SSID, pc_form_check(&f, "d.example", &r));
  over_body(body, sizeof body, "ssid=", 'a', 31);
  (void)snprintf(body + strlen(body), sizeof body - strlen(body), "%s", "%C3%A9");
  TEST_ASSERT_EQUAL_INT(PC_FORM_READ_OK, read_form(body, &f));
  TEST_ASSERT_TRUE(f.ssid_over);
  TEST_ASSERT_EQUAL_size_t(31, strlen(f.ssid));
  over_body(body, sizeof body, "ssid=", 'a', 30);
  (void)snprintf(body + strlen(body), sizeof body - strlen(body), "%s", "%E2%82%AC");
  TEST_ASSERT_EQUAL_INT(PC_FORM_READ_OK, read_form(body, &f));
  TEST_ASSERT_EQUAL_size_t(30, strlen(f.ssid));
  over_body(body, sizeof body, "ssid=", 'a', 29);
  (void)snprintf(body + strlen(body), sizeof body - strlen(body), "%s", "%E2%82%AC");
  TEST_ASSERT_EQUAL_INT(PC_FORM_READ_OK, read_form(body, &f));
  TEST_ASSERT_FALSE(f.ssid_over);
  TEST_ASSERT_EQUAL_size_t(32, strlen(f.ssid));
  /* pass: 64 bytes (a 64-hex PSK) */
  over_body(body, sizeof body, "ssid=Net&backend=b.example&pass=", '0', 64);
  TEST_ASSERT_EQUAL_INT(PC_FORM_READ_OK, read_form(body, &f));
  TEST_ASSERT_TRUE(f.pass_over);
  TEST_ASSERT_EQUAL_STRING("Net", f.ssid);
  TEST_ASSERT_EQUAL_STRING("b.example", f.backend);
  TEST_ASSERT_EQUAL_INT(PC_FORM_BAD_PASS, pc_form_check(&f, "d.example", &r));
  over_body(body, sizeof body, "ssid=Net&pass=", '0', 63);
  TEST_ASSERT_EQUAL_INT(PC_FORM_READ_OK, read_form(body, &f));
  TEST_ASSERT_FALSE(f.pass_over);
  TEST_ASSERT_EQUAL_INT(PC_FORM_OK, pc_form_check(&f, "d.example", &r));
  /* backend: 256 bytes */
  over_body(body, sizeof body, "ssid=Net&backend=", 'b', 256);
  TEST_ASSERT_EQUAL_INT(PC_FORM_READ_OK, read_form(body, &f));
  TEST_ASSERT_TRUE(f.backend_over);
  TEST_ASSERT_EQUAL_STRING("Net", f.ssid);
  TEST_ASSERT_EQUAL_size_t(PC_FORM_BACKEND_MAX, strlen(f.backend));
  TEST_ASSERT_EQUAL_INT(PC_FORM_BAD_BACKEND, pc_form_check(&f, "d.example", &r));
  TEST_ASSERT_EQUAL_STRING("backend", pc_form_check_field(PC_FORM_BAD_BACKEND));
}

// NOLINTNEXTLINE(bugprone-easily-swappable-parameters)
static pc_form_t form_of(const char* ssid, const char* pass, const char* backend) {
  pc_form_t f;
  memset(&f, 0, sizeof f);
  (void)snprintf(f.ssid, sizeof f.ssid, "%s", ssid);
  (void)snprintf(f.pass, sizeof f.pass, "%s", pass);
  (void)snprintf(f.backend, sizeof f.backend, "%s", backend);
  return f;
}

// NOLINTNEXTLINE(bugprone-easily-swappable-parameters)
static pc_form_check_t check_with(const char* ssid, const char* pass, const char* backend, const char* def, pc_form_relay_t* relay) {
  const pc_form_t f = form_of(ssid, pass, backend);
  return pc_form_check(&f, def, relay);
}

static void test_form_checks(void) {
  pc_form_relay_t r;
  TEST_ASSERT_EQUAL_INT(PC_FORM_OK, check_with("n", "", "h.example", NULL, &r));
  TEST_ASSERT_EQUAL_STRING("wss://h.example/relay", r.url);
  /* ssid 1 to 32 */
  TEST_ASSERT_EQUAL_INT(PC_FORM_BAD_SSID, check_with("", "", "h.example", NULL, &r));
  TEST_ASSERT_EQUAL_INT(PC_FORM_OK, check_with("12345678901234567890123456789012", "", "h.example", NULL, &r));
  /* pass empty or 8 to 63 */
  TEST_ASSERT_EQUAL_INT(PC_FORM_BAD_PASS, check_with("n", "1234567", "h.example", NULL, &r));
  TEST_ASSERT_EQUAL_INT(PC_FORM_OK, check_with("n", "12345678", "h.example", NULL, &r));
  char sixty4[65];
  memset(sixty4, 'p', 64);
  sixty4[64] = '\0';
  /* 64 bytes cannot be in the form at all: the reader refuses them as too long */
  TEST_ASSERT_EQUAL_INT(PC_FORM_OK, check_with("n", sixty4 + 1, "h.example", NULL, &r));
  /* the order: ssid, pass, backend */
  TEST_ASSERT_EQUAL_INT(PC_FORM_BAD_SSID, check_with("", "x", "", NULL, &r));
  TEST_ASSERT_EQUAL_INT(PC_FORM_BAD_PASS, check_with("n", "x", "", NULL, &r));
  TEST_ASSERT_EQUAL_STRING("backend", pc_form_check_field(PC_FORM_BAD_BACKEND));
  TEST_ASSERT_EQUAL_STRING("ssid", pc_form_check_field(PC_FORM_BAD_SSID));
  TEST_ASSERT_EQUAL_STRING("pass", pc_form_check_field(PC_FORM_BAD_PASS));
  /* the default */
  TEST_ASSERT_EQUAL_INT(PC_FORM_BAD_BACKEND, check_with("n", "", "", NULL, &r));
  TEST_ASSERT_EQUAL_INT(PC_FORM_BAD_BACKEND, check_with("n", "", "", "", &r));
  TEST_ASSERT_EQUAL_INT(PC_FORM_OK, check_with("n", "", "", "panel.example.org:8443/x", &r));
  TEST_ASSERT_EQUAL_STRING("wss://panel.example.org:8443/x/relay", r.url);
  TEST_ASSERT_EQUAL_INT(PC_FORM_OK, check_with("n", "", "other.example", "panel.example.org", &r));
  TEST_ASSERT_EQUAL_STRING("wss://other.example/relay", r.url);
  TEST_ASSERT_EQUAL_INT(PC_FORM_BAD_BACKEND, check_with("n", "", "", "ftp://x", &r));
}

static void test_relay_url_forms(void) {
  struct {
    const char* in;
    const char* url; /* NULL: refused */
  } const cases[] = {
      {"h.example", "wss://h.example/relay"},
      {"https://h.example", "wss://h.example/relay"},
      {"https://h.example:8443", "wss://h.example:8443/relay"},
      {"h.example:1", "wss://h.example:1/relay"},
      {"h.example:65535", "wss://h.example:65535/relay"},
      {"192.168.1.2:8080/a/b", "wss://192.168.1.2:8080/a/b/relay"},
      {"https://h.example/prefix", "wss://h.example/prefix/relay"},
      {"H-1.Example", "wss://H-1.Example/relay"},
      {"h.example/", NULL},
      {"https://h.example/", NULL},
      {"h.example/a/", NULL},
      {"h.example//a", NULL},
      {"h.example/a?x=1", NULL},
      {"h.example/a#f", NULL},
      {"h.example?x", NULL},
      {"user@h.example", NULL},
      {"https://user:pw@h.example", NULL},
      {"h.example:0", NULL},
      {"h.example:65536", NULL},
      {"h.example:", NULL},
      {"h.example:80a", NULL},
      {"http://h.example", NULL},
      {"wss://h.example", NULL},
      {"https://", NULL},
      {"https:///x", NULL},
      {"", NULL},
      {"/x", NULL},
      {"h_x.example", NULL},
      {"h.example/a b", NULL},
      {"[::1]", NULL},
      {"h.example/\xc3\xa9", NULL},
  };
  for (size_t i = 0; i < sizeof cases / sizeof cases[0]; i++) {
    pc_form_relay_t r;
    memset(&r, 0, sizeof r);
    const bool ok = pc_form_relay_url(cases[i].in, &r);
    TEST_ASSERT_EQUAL_MESSAGE(cases[i].url != NULL, ok, cases[i].in);
    if (ok) {
      TEST_ASSERT_EQUAL_STRING_MESSAGE(cases[i].url, r.url, cases[i].in);
      /* every URL made passes spec 182 AC-2's check */
      pc_net_url_t parsed;
      TEST_ASSERT_TRUE_MESSAGE(pc_net_url_parse(r.url, &parsed), cases[i].in);
    }
  }
}

static void test_relay_url_limits(void) {
  /* wss:// + host + /relay is 256 at most: a host of 244 */
  char host[300];
  pc_form_relay_t r;
  memset(host, 'h', sizeof host);
  host[244] = '\0';
  TEST_ASSERT_TRUE(pc_form_relay_url(host, &r));
  TEST_ASSERT_EQUAL_size_t(256, strlen(r.url));
  host[245] = '\0';
  host[244] = 'h';
  TEST_ASSERT_FALSE(pc_form_relay_url(host, &r));
  /* the host's own limit, 253, is below the URL's for a plain host name only through the URL's: both hold */
  char longest[PC_FORM_BACKEND_MAX + 2U];
  memset(longest, 'a', sizeof longest);
  longest[sizeof longest - 1U] = '\0';
  TEST_ASSERT_FALSE(pc_form_relay_url(longest, &r));
}

static void test_form_random_bodies(void) {
  static const char alphabet[] = "ssidpasbknde=&+%0123456789abcdefABCDEF.-/:";
  size_t read_ok = 0;
  for (unsigned n = 0; n < 100000U; n++) {
    const size_t size = next_random() % 1100U;
    char* body = malloc(size == 0U ? 1U : size);
    TEST_ASSERT_NOT_NULL(body);
    for (size_t i = 0; i < size; i++) {
      if (n % 3U == 0U) {
        body[i] = (char)next_random();
      } else {
        body[i] = alphabet[next_random() % (sizeof alphabet - 1U)];
      }
    }
    if (n % 5U == 0U && size > 20U) {
      memcpy(body, "ssid=a&pass=b&backend=", 22U < size ? 22U : size);
    }
    pc_form_t f;
    if (pc_form_read(body, size, &f) == PC_FORM_READ_OK) {
      read_ok++;
      pc_form_relay_t r;
      if (pc_form_check(&f, "d.example", &r) == PC_FORM_OK) {
        pc_net_url_t parsed;
        TEST_ASSERT_TRUE(pc_net_url_parse(r.url, &parsed));
        TEST_ASSERT_LESS_OR_EQUAL_size_t(PC_NET_URL_MAX, strlen(r.url));
      }
    }
    free(body);
  }
  TEST_ASSERT_GREATER_THAN_size_t(100, read_ok);
}

/* ---- the page ---- */

static char page[PC_PAGE_MAX + 1U];

static void test_page_with_and_without_a_default(void) {
  pc_page_t p = {.default_backend = "panel.example.org"};
  size_t n = pc_page_build(&p, page, sizeof page);
  TEST_ASSERT_GREATER_THAN_size_t(0, n);
  TEST_ASSERT_EQUAL_size_t(strlen(page), n);
  const char* details = strstr(page, "<details>");
  TEST_ASSERT_NOT_NULL(details);
  TEST_ASSERT_NOT_NULL(strstr(details, "Advanced"));
  const char* backend = strstr(page, "name=\"backend\"");
  TEST_ASSERT_NOT_NULL(backend);
  TEST_ASSERT_TRUE(backend > details && backend < strstr(page, "</details>"));
  TEST_ASSERT_NOT_NULL(strstr(page, "value=\"panel.example.org\""));
  TEST_ASSERT_NULL(strstr(page, "required></label><"));
  TEST_ASSERT_NULL(strstr(page, "<script"));
  TEST_ASSERT_NULL(strstr(page, "http://"));
  TEST_ASSERT_NULL(strstr(page, "https://"));
  TEST_ASSERT_NULL(strstr(page, "<link"));
  TEST_ASSERT_NULL(strstr(page, "src="));
  TEST_ASSERT_NOT_NULL(strstr(page, "name=\"pass\" type=\"password\""));
  /* an entered backend replaces the default */
  p.backend = "mine.example";
  TEST_ASSERT_GREATER_THAN_size_t(0, pc_page_build(&p, page, sizeof page));
  TEST_ASSERT_NOT_NULL(strstr(page, "value=\"mine.example\""));
  TEST_ASSERT_NULL(strstr(page, "panel.example.org"));
  /* no default: the field stands outside <details>, empty and required */
  const pc_page_t none = {0};
  n = pc_page_build(&none, page, sizeof page);
  TEST_ASSERT_GREATER_THAN_size_t(0, n);
  TEST_ASSERT_NULL(strstr(page, "<details"));
  TEST_ASSERT_NULL(strstr(page, "Advanced"));
  TEST_ASSERT_NOT_NULL(strstr(page, "name=\"backend\" type=\"text\" autocapitalize=\"off\" autocomplete=\"off\" value=\"\" required>"));
  const pc_page_t empty_default = {.default_backend = ""};
  TEST_ASSERT_GREATER_THAN_size_t(0, pc_page_build(&empty_default, page, sizeof page));
  TEST_ASSERT_NULL(strstr(page, "<details"));
}

static void test_page_escapes_each_character(void) {
  const char* const names[] = {"a&b", "a<b", "a>b", "a\"b", "a'b", "<script>alert('x')</script>"};
  const char* const escaped[] = {"a&amp;b", "a&lt;b", "a&gt;b", "a&quot;b", "a&#39;b", "&lt;script&gt;alert(&#39;x&#39;)&lt;/script&gt;"};
  for (size_t i = 0; i < sizeof names / sizeof names[0]; i++) {
    const char* const list[] = {names[i]};
    const pc_page_t p = {
        .networks = list, .network_count = 1, .ssid = names[i], .backend = names[i], .message = names[i], .default_backend = "d.example"};
    TEST_ASSERT_GREATER_THAN_size_t(0, pc_page_build(&p, page, sizeof page));
    TEST_ASSERT_NOT_NULL_MESSAGE(strstr(page, escaped[i]), names[i]);
    /* nothing of the raw text is left: remove every escaped copy and look */
    char rest[PC_PAGE_MAX + 1U];
    size_t at = 0;
    for (const char* c = page; *c != '\0';) {
      const size_t el = strlen(escaped[i]);
      if (strncmp(c, escaped[i], el) == 0) {
        c += el;
      } else {
        rest[at++] = *c++;
      }
    }
    rest[at] = '\0';
    TEST_ASSERT_NULL_MESSAGE(strstr(rest, names[i]), names[i]);
  }
}

static void test_page_escape_function(void) {
  char out[64];
  TEST_ASSERT_EQUAL_size_t(5U + 4U + 4U + 6U + 5U, pc_page_escape("&<>\"'", out, sizeof out));
  TEST_ASSERT_EQUAL_STRING("&amp;&lt;&gt;&quot;&#39;", out);
  TEST_ASSERT_EQUAL_size_t(2, pc_page_escape("a\nb\x7f", out, sizeof out));
  TEST_ASSERT_EQUAL_STRING("ab", out);
  TEST_ASSERT_EQUAL_size_t((size_t)-1, pc_page_escape("&", out, 5));
  TEST_ASSERT_EQUAL_STRING("", out);
  TEST_ASSERT_EQUAL_size_t(5, pc_page_escape("&", out, 6));
}

static void test_page_size(void) {
  /* the worst of the page's repeated texts: 20 names of 32 apostrophes, the longest ssid and backend entered */
  static char names[PC_PAGE_MAX_NETWORKS][33];
  const char* list[PC_PAGE_MAX_NETWORKS];
  for (size_t i = 0; i < PC_PAGE_MAX_NETWORKS; i++) {
    memset(names[i], '\'', 32);
    names[i][32] = '\0';
    list[i] = names[i];
  }
  char backend[PC_FORM_BACKEND_MAX + 1U];
  memset(backend, '"', PC_FORM_BACKEND_MAX);
  backend[PC_FORM_BACKEND_MAX] = '\0';
  pc_page_t p = {.networks = list,
                 .network_count = PC_PAGE_MAX_NETWORKS,
                 .ssid = names[0],
                 .backend = backend,
                 .message = "The network did not answer.",
                 .default_backend = backend};
  const size_t n = pc_page_build(&p, page, sizeof page);
  /* it may be refused as too big, but never written past its limit */
  TEST_ASSERT_LESS_OR_EQUAL_size_t(PC_PAGE_MAX, n);
  /* the ordinary page is well under */
  const char* const some[] = {"Home", "Neighbour 5G", "Cafe"};
  const pc_page_t q = {.networks = some, .network_count = 3, .default_backend = "panel.example.org"};
  const size_t m = pc_page_build(&q, page, sizeof page);
  TEST_ASSERT_GREATER_THAN_size_t(0, m);
  TEST_ASSERT_LESS_THAN_size_t(3000, m);
  /* the exact-size buffer works and one byte less does not */
  char* exact = malloc(m + 1U);
  TEST_ASSERT_NOT_NULL(exact);
  TEST_ASSERT_EQUAL_size_t(m, pc_page_build(&q, exact, m + 1U));
  TEST_ASSERT_EQUAL_size_t(0, pc_page_build(&q, exact, m));
  free(exact);
  /* too many names */
  const pc_page_t many = {.networks = list, .network_count = PC_PAGE_MAX_NETWORKS + 1U};
  TEST_ASSERT_EQUAL_size_t(0, pc_page_build(&many, page, sizeof page));
}

static void test_page_message_and_done(void) {
  pc_page_t p = {.message = "Could not join: wrong password.", .ssid = "Home"};
  TEST_ASSERT_GREATER_THAN_size_t(0, pc_page_build(&p, page, sizeof page));
  TEST_ASSERT_NOT_NULL(strstr(page, "Could not join: wrong password."));
  TEST_ASSERT_NOT_NULL(strstr(page, "value=\"Home\""));
  TEST_ASSERT_NOT_NULL(strstr(page, "<form"));
  p.done = true;
  p.message = "The board is connected. Look at the panel.";
  TEST_ASSERT_GREATER_THAN_size_t(0, pc_page_build(&p, page, sizeof page));
  TEST_ASSERT_NULL(strstr(page, "<form"));
  TEST_ASSERT_NOT_NULL(strstr(page, "Look at the panel."));
  /* the password is never a member of the input, so no page holds a value for the field */
  TEST_ASSERT_EQUAL_size_t(0, pc_page_build(&p, page, 10));
}

/* ---- net config and lines ---- */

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

#define EXPECT_REFUSED(call)           \
  do {                                 \
    char buf[200] = "x";               \
    const size_t size = sizeof buf;    \
    TEST_ASSERT_EQUAL_INT(-1, call);   \
    TEST_ASSERT_EQUAL_STRING("", buf); \
  } while (0)

static void test_filler_rate_in_force(void) {
  static const uint32_t built[] = {0U, 5U, 100U};
  for (size_t i = 0; i < sizeof built / sizeof built[0]; i++) {
    TEST_ASSERT_EQUAL_UINT32(built[i], pc_net_up_rate(PC_NET_TRUST_CA, built[i]));
    TEST_ASSERT_EQUAL_UINT32(0U, pc_net_up_rate(PC_NET_TRUST_BUNDLE, built[i]));
  }
}

static void test_trust_in_the_net_line(void) {
  static pc_net_url_t url;
  const pc_net_values_t no_ca = {"net", "", "wss://host.example:8443/relay", NULL};
  pc_net_line_t line = {.url = &url, .up_rate = 5, .up_size = 64, .max_down = 16384};
  line.config = pc_net_config_check(&no_ca, &url);
  line.trust = pc_net_trust(&no_ca);
  TEST_ASSERT_EQUAL_INT(PC_NET_CONFIG_OK, line.config.status);
  TEST_ASSERT_EQUAL_INT(PC_NET_TRUST_BUNDLE, line.trust);
  EXPECT_LINE("panelator net config=ok host=host.example port=8443 path=/relay up_rate=5 up_size=64 max_down=16384 trust=bundle",
              pc_format_net(buf, size, &line));
  const pc_net_values_t with_ca = {"net", "", "wss://host.example:8443/relay",
                                   "-----BEGIN CERTIFICATE-----\nAA\n-----END CERTIFICATE-----\n"};
  line.config = pc_net_config_check(&with_ca, &url);
  line.trust = pc_net_trust(&with_ca);
  TEST_ASSERT_EQUAL_INT(PC_NET_TRUST_CA, line.trust);
  EXPECT_LINE("panelator net config=ok host=host.example port=8443 path=/relay up_rate=5 up_size=64 max_down=16384 trust=ca",
              pc_format_net(buf, size, &line));
  /* a present but malformed ca is still invalid; an absent one is no longer missing */
  const pc_net_values_t bad_ca = {"net", "", "wss://host.example/relay", "junk"};
  TEST_ASSERT_EQUAL_INT(PC_NET_CONFIG_INVALID, pc_net_config_check(&bad_ca, &url).status);
  TEST_ASSERT_EQUAL_STRING("ca", pc_net_config_check(&bad_ca, &url).key);
  const pc_net_values_t bad_url_no_ca = {"net", "", "ws://host.example/relay", NULL};
  TEST_ASSERT_EQUAL_STRING("url", pc_net_config_check(&bad_url_no_ca, &url).key);
}

static void test_every_formatter(void) {
  EXPECT_LINE("panelator identity state=created key=0123456789abcdef",
              pc_format_identity(buf, size, PC_IDENTITY_CREATED, "0123456789abcdef"));
  EXPECT_LINE("panelator identity state=loaded key=0123456789abcdef",
              pc_format_identity(buf, size, PC_IDENTITY_LOADED, "0123456789abcdef"));
  EXPECT_LINE("panelator identity state=replaced key=fedcba9876543210",
              pc_format_identity(buf, size, PC_IDENTITY_REPLACED, "fedcba9876543210"));
  EXPECT_LINE("panelator identity state=failed", pc_format_identity(buf, size, PC_IDENTITY_FAILED, NULL));
  EXPECT_REFUSED(pc_format_identity(buf, size, PC_IDENTITY_CREATED, NULL));
  EXPECT_REFUSED(pc_format_identity(buf, size, PC_IDENTITY_CREATED, "0123456789ABCDEF"));
  EXPECT_REFUSED(pc_format_identity(buf, size, PC_IDENTITY_CREATED, "0123456789abcde"));
  // NOLINTNEXTLINE(clang-analyzer-optin.core.EnumCastOutOfRange)
  EXPECT_REFUSED(pc_format_identity(buf, size, (pc_identity_state_t)9, "0123456789abcdef"));
  EXPECT_LINE("panelator auth key=0123456789abcdef bytes=226", pc_format_auth(buf, size, "0123456789abcdef", 226));
  EXPECT_LINE("panelator auth key=0123456789abcdef bytes=4294967295", pc_format_auth(buf, size, "0123456789abcdef", UINT32_MAX));
  EXPECT_LINE("panelator auth state=no-key", pc_format_auth(buf, size, NULL, 0));
  EXPECT_REFUSED(pc_format_auth(buf, size, "short", 1));
  EXPECT_LINE("panelator message type=challenge state=refused reason=limit",
              pc_format_message_refused(buf, size, PC_BACKEND_CHALLENGE, PC_MSG_LIMIT));
  EXPECT_LINE("panelator message type=claim_code state=refused reason=shape",
              pc_format_message_refused(buf, size, PC_BACKEND_CLAIM_CODE, PC_MSG_SHAPE));
  EXPECT_LINE("panelator message type=claimed state=refused reason=malformed",
              pc_format_message_refused(buf, size, PC_BACKEND_CLAIMED, PC_MSG_MALFORMED));
  EXPECT_LINE("panelator message type=factory_reset state=refused reason=trailing-bytes",
              pc_format_message_refused(buf, size, PC_BACKEND_FACTORY_RESET, PC_MSG_TRAILING_BYTES));
  EXPECT_LINE("panelator message type=time state=refused reason=limit",
              pc_format_message_refused(buf, size, PC_BACKEND_TIME, PC_MSG_LIMIT));
  EXPECT_LINE("panelator message type=time state=refused reason=shape",
              pc_format_message_refused(buf, size, PC_BACKEND_TIME, PC_MSG_SHAPE));
  EXPECT_REFUSED(pc_format_message_refused(buf, size, PC_BACKEND_TIME, PC_MSG_OK));
  EXPECT_REFUSED(pc_format_message_refused(buf, size, PC_BACKEND_CONFIG_PUSH, PC_MSG_SHAPE));
  EXPECT_REFUSED(pc_format_message_refused(buf, size, PC_BACKEND_CLAIMED, PC_MSG_OK));
  EXPECT_LINE("panelator claim state=code", pc_format_claim(buf, size, false));
  EXPECT_LINE("panelator claim state=claimed", pc_format_claim(buf, size, true));
  EXPECT_LINE("panelator portal state=up ssid=panelator-0a1b", pc_format_portal_up(buf, size, "panelator-0a1b"));
  EXPECT_LINE("panelator portal state=failed step=wifi", pc_format_portal_failed(buf, size, PC_PORTAL_STEP_WIFI));
  EXPECT_LINE("panelator portal state=failed step=ap", pc_format_portal_failed(buf, size, PC_PORTAL_STEP_AP));
  EXPECT_LINE("panelator portal state=failed step=dns", pc_format_portal_failed(buf, size, PC_PORTAL_STEP_DNS));
  EXPECT_LINE("panelator portal state=failed step=http", pc_format_portal_failed(buf, size, PC_PORTAL_STEP_HTTP));
  // NOLINTNEXTLINE(clang-analyzer-optin.core.EnumCastOutOfRange)
  EXPECT_REFUSED(pc_format_portal_failed(buf, size, (pc_portal_step_t)7));
  EXPECT_LINE("panelator portal state=done", pc_format_portal_state(buf, size, PC_PORTAL_DONE));
  EXPECT_LINE("panelator portal state=save-failed", pc_format_portal_state(buf, size, PC_PORTAL_SAVE_FAILED));
  // NOLINTNEXTLINE(clang-analyzer-optin.core.EnumCastOutOfRange)
  EXPECT_REFUSED(pc_format_portal_state(buf, size, (pc_portal_state_t)5));
  EXPECT_LINE("panelator portal state=join-failed reason=wrong-password", pc_format_portal_join_failed(buf, size, PC_JOIN_WRONG_PASSWORD));
  EXPECT_LINE("panelator portal state=join-failed reason=not-found", pc_format_portal_join_failed(buf, size, PC_JOIN_NOT_FOUND));
  EXPECT_LINE("panelator portal state=join-failed reason=timeout", pc_format_portal_join_failed(buf, size, PC_JOIN_TIMEOUT));
  EXPECT_LINE("panelator portal state=join-failed reason=other", pc_format_portal_join_failed(buf, size, PC_JOIN_OTHER));
  // NOLINTNEXTLINE(clang-analyzer-optin.core.EnumCastOutOfRange)
  EXPECT_REFUSED(pc_format_portal_join_failed(buf, size, (pc_join_failure_t)4));
  const char* const screens[] = {"none", "portal", "code", "claimed", "reset"};
  for (size_t i = 0; i < 5U; i++) {
    char expected[64];
    (void)snprintf(expected, sizeof expected, "panelator setup screen=%s", screens[i]);
    EXPECT_LINE(expected, pc_format_setup_screen(buf, size, screens[i]));
  }
  EXPECT_REFUSED(pc_format_setup_screen(buf, size, "other"));
  EXPECT_REFUSED(pc_format_setup_screen(buf, size, NULL));
  EXPECT_LINE("panelator button state=held", pc_format_button_held(buf, size));
  EXPECT_LINE("panelator button state=released held_ms=3012", pc_format_button_released(buf, size, 3012));
  EXPECT_LINE("panelator reset source=relay nvs=ok storage=ok stack_min=1536",
              pc_format_reset(buf, size, PC_RESET_RELAY, true, PC_RESET_STORAGE_OK, 1536U));
  EXPECT_LINE("panelator reset source=button nvs=failed storage=failed stack_min=0",
              pc_format_reset(buf, size, PC_RESET_BUTTON, false, PC_RESET_STORAGE_FAILED, 0U));
  EXPECT_LINE("panelator reset source=relay nvs=ok storage=none stack_min=7",
              pc_format_reset(buf, size, PC_RESET_RELAY, true, PC_RESET_STORAGE_NONE, 7U));
  // NOLINTNEXTLINE(clang-analyzer-optin.core.EnumCastOutOfRange)
  EXPECT_REFUSED(pc_format_reset(buf, size, (pc_reset_source_t)3, true, PC_RESET_STORAGE_OK, 0U));
  // NOLINTNEXTLINE(clang-analyzer-optin.core.EnumCastOutOfRange)
  EXPECT_REFUSED(pc_format_reset(buf, size, PC_RESET_RELAY, true, (pc_reset_storage_t)3, 0U));
}

static void test_the_button_and_reset_lines_fit_pc_reset_line_max(void) {
  char buf[PC_RESET_LINE_MAX];
  const int held = pc_format_button_held(buf, sizeof buf);
  TEST_ASSERT_GREATER_THAN_INT(0, held);
  TEST_ASSERT_LESS_THAN_INT((int)PC_RESET_LINE_MAX, held);
  const int released = pc_format_button_released(buf, sizeof buf, UINT32_MAX);
  TEST_ASSERT_GREATER_THAN_INT(0, released);
  TEST_ASSERT_LESS_THAN_INT((int)PC_RESET_LINE_MAX, released);
  const int reset = pc_format_reset(buf, sizeof buf, PC_RESET_BUTTON, false, PC_RESET_STORAGE_FAILED, UINT32_MAX);
  TEST_ASSERT_GREATER_THAN_INT(0, reset);
  TEST_ASSERT_LESS_THAN_INT((int)PC_RESET_LINE_MAX, reset);
  TEST_ASSERT_EQUAL_STRING("panelator reset source=button nvs=failed storage=failed stack_min=4294967295", buf);
}

static void test_fingerprint_is_the_first_16_hex_of_the_sha256(void) {
  uint8_t point[PC_MSG_POINT_BYTES];
  memset(point, 0, sizeof point);
  point[0] = 0x04;
  char key[PC_KEY_FINGERPRINT_CHARS + 1U];
  pc_key_fingerprint(point, key);
  char full[PC_SHA256_HEX];
  pc_sha256_hex(point, sizeof point, full);
  TEST_ASSERT_EQUAL_size_t(16, strlen(key));
  TEST_ASSERT_EQUAL_MEMORY(full, key, 16);
  /* sha256 of 0x04 followed by 64 zero bytes, made with another tool (python3 hashlib) */
  TEST_ASSERT_EQUAL_STRING("59ef1a5a00f35b1a", key);
}

#define AP 0xC0A80401U /* 192.168.4.1 */

static void test_ap_serves_the_access_points_address_in_both_forms(void) {
  const uint8_t v4[4] = {192, 168, 4, 1};
  const uint8_t mapped[16] = {0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xFF, 0xFF, 192, 168, 4, 1};
  TEST_ASSERT_TRUE(pc_ap_serves(PC_AP_FAMILY_IPV4, v4, sizeof v4, AP));
  TEST_ASSERT_TRUE(pc_ap_serves(PC_AP_FAMILY_IPV6, mapped, sizeof mapped, AP));
}

static void test_ap_refuses_every_other_address(void) {
  const uint8_t v4[4] = {192, 168, 4, 1};
  const uint8_t other[4] = {192, 168, 4, 2};
  const uint8_t mapped[16] = {0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xFF, 0xFF, 192, 168, 4, 1};
  const uint8_t other_mapped[16] = {0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xFF, 0xFF, 192, 168, 4, 2};
  const uint8_t unmapped[16] = {0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 192, 168, 4, 1};
  const uint8_t loopback[16] = {0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1};
  const uint8_t link_local[16] = {0xFE, 0x80, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 192, 168, 4, 1};
  TEST_ASSERT_FALSE(pc_ap_serves(PC_AP_FAMILY_IPV4, other, sizeof other, AP));
  TEST_ASSERT_FALSE(pc_ap_serves(PC_AP_FAMILY_IPV6, other_mapped, sizeof other_mapped, AP));
  TEST_ASSERT_FALSE(pc_ap_serves(PC_AP_FAMILY_IPV6, unmapped, sizeof unmapped, AP));
  TEST_ASSERT_FALSE(pc_ap_serves(PC_AP_FAMILY_IPV6, loopback, sizeof loopback, AP));
  TEST_ASSERT_FALSE(pc_ap_serves(PC_AP_FAMILY_IPV6, link_local, sizeof link_local, AP));
  TEST_ASSERT_FALSE(pc_ap_serves(PC_AP_FAMILY_IPV4, v4, 3U, AP));
  TEST_ASSERT_FALSE(pc_ap_serves(PC_AP_FAMILY_IPV6, mapped, 15U, AP));
  TEST_ASSERT_FALSE(pc_ap_serves(PC_AP_FAMILY_OTHER, v4, sizeof v4, AP));
  TEST_ASSERT_FALSE(pc_ap_serves(PC_AP_FAMILY_IPV4, NULL, 0U, AP));
}

static void test_portal_channel_choice(void) {
  TEST_ASSERT_EQUAL_UINT8(1, pc_portal_channel(NULL, 0));
  const pc_scan_record_t one[] = {{-70, 6}};
  TEST_ASSERT_EQUAL_UINT8(6, pc_portal_channel(one, 1));
  /* The strongest of three, wherever it stands. */
  const pc_scan_record_t first[] = {{-40, 3}, {-60, 6}, {-80, 11}};
  const pc_scan_record_t middle[] = {{-60, 3}, {-40, 6}, {-80, 11}};
  const pc_scan_record_t last[] = {{-80, 3}, {-60, 6}, {-40, 11}};
  TEST_ASSERT_EQUAL_UINT8(3, pc_portal_channel(first, 3));
  TEST_ASSERT_EQUAL_UINT8(6, pc_portal_channel(middle, 3));
  TEST_ASSERT_EQUAL_UINT8(11, pc_portal_channel(last, 3));
  /* Equal strengths: the first. */
  const pc_scan_record_t equal[] = {{-50, 9}, {-50, 4}};
  TEST_ASSERT_EQUAL_UINT8(9, pc_portal_channel(equal, 2));
  /* A strongest record outside 1 to 11 is passed over. */
  const uint8_t outside[] = {0, 12, 13, 14};
  for (size_t i = 0; i < sizeof outside; i++) {
    const pc_scan_record_t records[] = {{-30, outside[i]}, {-90, 5}, {-80, 7}};
    TEST_ASSERT_EQUAL_UINT8(7, pc_portal_channel(records, 3));
    const pc_scan_record_t only[] = {{-30, outside[i]}, {-90, outside[i]}};
    TEST_ASSERT_EQUAL_UINT8(1, pc_portal_channel(only, 2));
  }
  /* Channels 1 and 11 are inside. */
  const pc_scan_record_t edges[] = {{-60, 1}, {-50, 11}};
  TEST_ASSERT_EQUAL_UINT8(11, pc_portal_channel(edges, 2));
  /* Positive and extreme strengths compare as signed numbers. */
  const pc_scan_record_t signed_values[] = {{-128, 2}, {127, 8}, {0, 5}};
  TEST_ASSERT_EQUAL_UINT8(8, pc_portal_channel(signed_values, 3));
}

static void test_portal_wait_choice(void) {
  const uint8_t kept[] = {1, 6, 11};
  for (size_t i = 0; i < sizeof kept; i++) {
    TEST_ASSERT_EQUAL_UINT32(3000, pc_portal_wait_ms(kept[i], kept[i]));
  }
  TEST_ASSERT_EQUAL_UINT32(20000, pc_portal_wait_ms(1, 6));
  TEST_ASSERT_EQUAL_UINT32(20000, pc_portal_wait_ms(6, 1));
  TEST_ASSERT_EQUAL_UINT32(20000, pc_portal_wait_ms(0, 6));
  TEST_ASSERT_EQUAL_UINT32(20000, pc_portal_wait_ms(6, 0));
  TEST_ASSERT_EQUAL_UINT32(20000, pc_portal_wait_ms(0, 0));
}

int main(void) {
  UNITY_BEGIN();
  RUN_TEST(test_ap_serves_the_access_points_address_in_both_forms);
  RUN_TEST(test_ap_refuses_every_other_address);
  RUN_TEST(test_portal_channel_choice);
  RUN_TEST(test_portal_wait_choice);
  RUN_TEST(test_dns_a_record);
  RUN_TEST(test_dns_other_types_get_an_empty_answer);
  RUN_TEST(test_dns_dropped_cases);
  RUN_TEST(test_dns_reply_over_512_is_dropped);
  RUN_TEST(test_dns_random_packets);
  RUN_TEST(test_form_reader);
  RUN_TEST(test_form_checks);
  RUN_TEST(test_form_over);
  RUN_TEST(test_relay_url_forms);
  RUN_TEST(test_relay_url_limits);
  RUN_TEST(test_form_random_bodies);
  RUN_TEST(test_page_with_and_without_a_default);
  RUN_TEST(test_page_escapes_each_character);
  RUN_TEST(test_page_escape_function);
  RUN_TEST(test_page_size);
  RUN_TEST(test_page_message_and_done);
  RUN_TEST(test_filler_rate_in_force);
  RUN_TEST(test_trust_in_the_net_line);
  RUN_TEST(test_every_formatter);
  RUN_TEST(test_the_button_and_reset_lines_fit_pc_reset_line_max);
  RUN_TEST(test_fingerprint_is_the_first_16_hex_of_the_sha256);
  return UNITY_END();
}
