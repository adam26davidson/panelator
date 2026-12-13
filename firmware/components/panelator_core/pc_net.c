#include "pc_net.h"

#include <string.h>

#include "pc_tz.h"

static bool is_digit(char c) {
  return c >= '0' && c <= '9';
}

static bool is_host_char(char c) {
  return is_digit(c) || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '-' || c == '.';
}

/* Printable ASCII, no space, no query and no fragment: nothing that could add a line to the upgrade request. */
static bool is_path_char(char c) {
  return c > ' ' && c <= '~' && c != '?' && c != '#';
}

static bool parse_port(const char* text, size_t length, uint16_t* port) {
  if (length == 0U || length > 5U) {
    return false;
  }
  uint32_t value = 0;
  for (size_t i = 0; i < length; i++) {
    if (!is_digit(text[i])) {
      return false;
    }
    value = value * 10U + (uint32_t)(text[i] - '0');
  }
  if (value < 1U || value > UINT16_MAX) {
    return false;
  }
  *port = (uint16_t)value;
  return true;
}

bool pc_net_url_parse(const char* url, pc_net_url_t* out) {
  static const char scheme[] = "wss://";
  if (url == NULL || out == NULL || strncmp(url, scheme, sizeof scheme - 1U) != 0) {
    return false;
  }
  const char* host = url + sizeof scheme - 1U;
  size_t host_len = 0;
  while (is_host_char(host[host_len])) {
    host_len++;
  }
  if (host_len == 0U || host_len > PC_NET_HOST_MAX) {
    return false;
  }
  const char* rest = host + host_len;
  uint16_t port = 443;
  if (*rest == ':') {
    rest++;
    const size_t port_len = strcspn(rest, "/");
    if (!parse_port(rest, port_len, &port)) {
      return false;
    }
    rest += port_len;
  }
  if (*rest != '/') {
    return false;
  }
  const size_t path_len = strlen(rest);
  if (path_len > PC_NET_URL_MAX) {
    return false;
  }
  for (size_t i = 0; i < path_len; i++) {
    if (!is_path_char(rest[i])) {
      return false;
    }
  }
  memcpy(out->host, host, host_len);
  out->host[host_len] = '\0';
  out->port = port;
  memcpy(out->path, rest, path_len + 1U);
  return true;
}

/* At least one PEM block, opened and closed; the TLS library parses what is in it. */
static bool looks_like_pem(const char* ca) {
  const char* begin = strstr(ca, "-----BEGIN ");
  return begin != NULL && strstr(begin, "-----END ") != NULL;
}

pc_net_config_result_t pc_net_config_check(const pc_net_values_t* values, pc_net_url_t* url) {
  if (values->ssid == NULL) {
    return (pc_net_config_result_t){PC_NET_CONFIG_MISSING, "ssid"};
  }
  if (values->pass == NULL) {
    return (pc_net_config_result_t){PC_NET_CONFIG_MISSING, "pass"};
  }
  if (values->url == NULL) {
    return (pc_net_config_result_t){PC_NET_CONFIG_MISSING, "url"};
  }
  const size_t ssid_len = strlen(values->ssid);
  if (ssid_len < 1U || ssid_len > PC_NET_SSID_MAX) {
    return (pc_net_config_result_t){PC_NET_CONFIG_INVALID, "ssid"};
  }
  const size_t pass_len = strlen(values->pass);
  if (pass_len != 0U && (pass_len < PC_NET_PASS_MIN || pass_len > PC_NET_PASS_MAX)) {
    return (pc_net_config_result_t){PC_NET_CONFIG_INVALID, "pass"};
  }
  if (strlen(values->url) > PC_NET_URL_MAX || !pc_net_url_parse(values->url, url)) {
    return (pc_net_config_result_t){PC_NET_CONFIG_INVALID, "url"};
  }
  if (values->ca != NULL && (strlen(values->ca) > PC_NET_CA_MAX || !looks_like_pem(values->ca))) {
    return (pc_net_config_result_t){PC_NET_CONFIG_INVALID, "ca"};
  }
  return (pc_net_config_result_t){PC_NET_CONFIG_OK, NULL};
}

pc_net_trust_t pc_net_trust(const pc_net_values_t* values) {
  return values->ca == NULL ? PC_NET_TRUST_BUNDLE : PC_NET_TRUST_CA;
}

uint32_t pc_backoff_ceiling_ms(uint32_t n) {
  uint32_t ceiling = PC_BACKOFF_FIRST_MS;
  for (uint32_t i = 1; i < n && ceiling < PC_BACKOFF_MAX_MS; i++) {
    ceiling *= 2U;
  }
  return ceiling < PC_BACKOFF_MAX_MS ? ceiling : PC_BACKOFF_MAX_MS;
}

/* The attempt, then the random value, as spec 182 AC-6 gives the rule. */
// NOLINTNEXTLINE(bugprone-easily-swappable-parameters)
uint32_t pc_backoff_wait_ms(uint32_t n, uint32_t random) {
  const uint32_t ceiling = pc_backoff_ceiling_ms(n);
  const uint32_t half = ceiling / 2U;
  return half + random % (ceiling - half + 1U);
}

uint32_t pc_backoff_next(pc_backoff_t* backoff) {
  if (backoff->attempts < UINT32_MAX) {
    backoff->attempts++;
  }
  return backoff->attempts;
}

void pc_backoff_lasted(pc_backoff_t* backoff, uint64_t up_ms) {
  if (up_ms >= PC_BACKOFF_RESET_AFTER_MS) {
    backoff->attempts = 0;
  }
}

bool pc_ws_close_code_allowed(uint32_t code) {
  /* 1000 to 1003 and 1007 to 1011 are the RFC's, 1012 to 1014 are IANA's registrations, 3000 to 4999 are for
   * libraries and applications. 1004 is reserved; 1005, 1006 and 1015 are never sent. */
  return (code >= 1000U && code <= 1003U) || (code >= 1007U && code <= 1014U) || (code >= 3000U && code <= 4999U);
}

pc_live_t pc_liveness(uint64_t idle_ms, bool pinged) {
  if (idle_ms >= PC_RELAY_DEAD_AFTER_MS) {
    return PC_LIVE_DEAD;
  }
  return idle_ms >= PC_RELAY_PING_AFTER_MS && !pinged ? PC_LIVE_PING : PC_LIVE_WAIT;
}

const char* pc_relay_error_name(pc_relay_error_t error) {
  static const char* const names[PC_RELAY_ERR_COUNT] = {"dns", "tcp", "cert", "tls", "upgrade", "timeout", "wifi"};
  return (int)error < 0 || (int)error >= PC_RELAY_ERR_COUNT ? "unknown" : names[error];
}

const char* pc_relay_reason_name(pc_relay_reason_t reason) {
  static const char* const names[PC_RELAY_REASON_COUNT] = {"peer_closed", "peer_lost", "timeout", "too_big",
                                                           "text_frame",  "protocol",  "wifi"};
  return (int)reason < 0 || (int)reason >= PC_RELAY_REASON_COUNT ? "unknown" : names[reason];
}

pc_relay_error_t pc_relay_classify(const pc_failed_attempt_t* failed) {
  if (failed->wifi_down) {
    return PC_RELAY_ERR_WIFI;
  }
  if (failed->step == PC_FAILED_CERT) {
    return PC_RELAY_ERR_CERT;
  }
  if (failed->step == PC_FAILED_TIMEOUT || failed->elapsed_ms >= failed->timeout_ms) {
    return PC_RELAY_ERR_TIMEOUT;
  }
  switch (failed->step) {
    case PC_FAILED_RESOLVE:
      return PC_RELAY_ERR_DNS;
    case PC_FAILED_CONNECT:
      return PC_RELAY_ERR_TCP;
    case PC_FAILED_UPGRADE:
      return PC_RELAY_ERR_UPGRADE;
    default:
      return PC_RELAY_ERR_TLS;
  }
}

static bool date_to_unix(const pc_cert_date_t* d, int64_t* out) {
  static const int lengths[12] = {31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
  if (d->year < 1 || d->year > 9999 || d->month < 1 || d->month > 12 || d->hour < 0 || d->hour > 23 || d->minute < 0 || d->minute > 59 ||
      d->second < 0 || d->second > 60) {
    return false;
  }
  const bool leap = (d->year % 4 == 0 && d->year % 100 != 0) || d->year % 400 == 0;
  const int length = lengths[d->month - 1] + (d->month == 2 && leap ? 1 : 0);
  if (d->day < 1 || d->day > length) {
    return false;
  }
  const int64_t seconds_of_day = (int64_t)d->hour * 3600 + (int64_t)d->minute * 60 + (int64_t)d->second;
  *out = pc_days_from_civil(d->year, (unsigned)d->month, (unsigned)d->day) * 86400 + seconds_of_day;
  return true;
}

bool pc_cert_dates_hold(const pc_cert_date_t* not_before, const pc_cert_date_t* not_after, int64_t unix_s) {
  int64_t from = 0;
  int64_t to = 0;
  if (not_before == NULL || not_after == NULL || !date_to_unix(not_before, &from) || !date_to_unix(not_after, &to)) {
    return false;
  }
  return unix_s >= from && unix_s <= to;
}
