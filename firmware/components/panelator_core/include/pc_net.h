/* The portable rules of networking (spec 182): the network configuration and its URL, the reconnect backoff, the
 * liveness rule and the tokens of a failed attempt or an ended connection. No ESP-IDF header. */
#ifndef PANELATOR_PC_NET_H
#define PANELATOR_PC_NET_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define PC_NET_SSID_MAX 32U
#define PC_NET_PASS_MIN 8U
#define PC_NET_PASS_MAX 63U
#define PC_NET_URL_MAX 256U
#define PC_NET_HOST_MAX 253U
/* The most an NVS string holds beside its terminating NUL. */
#define PC_NET_CA_MAX 3999U

typedef struct {
  char host[PC_NET_HOST_MAX + 1U];
  uint16_t port;
  char path[PC_NET_URL_MAX + 1U];
} pc_net_url_t;

/* wss://<host>[:<port>]/<path>, nothing else. False (out untouched in part) for anything refused. */
bool pc_net_url_parse(const char* url, pc_net_url_t* out);

/* The four values as read; NULL for an absent one. ca may be absent (spec 235 AC-15): the chain is then verified
 * against the bundle of common CAs. */
typedef struct {
  const char* ssid;
  const char* pass;
  const char* url;
  const char* ca;
} pc_net_values_t;

typedef enum { PC_NET_CONFIG_OK = 0, PC_NET_CONFIG_MISSING, PC_NET_CONFIG_INVALID } pc_net_config_status_t;

typedef struct {
  pc_net_config_status_t status;
  const char* key; /* the first key missing or invalid; NULL when ok */
} pc_net_config_result_t;

/* What the server's chain is verified against: the written CA only, or the bundle of common CAs when there is none. */
typedef enum { PC_NET_TRUST_CA = 0, PC_NET_TRUST_BUNDLE } pc_net_trust_t;

pc_net_trust_t pc_net_trust(const pc_net_values_t* values);

/* The filler's rate in force (spec 309 AC-14): the built rate only where the chain is verified against a written CA (the
 * rig's stub), 0 where it is verified against the bundle, whose peer is a backend that refuses the filler. */
uint32_t pc_net_up_rate(pc_net_trust_t trust, uint32_t built);

/* url is filled when the status is ok. */
pc_net_config_result_t pc_net_config_check(const pc_net_values_t* values, pc_net_url_t* url);

/* The reconnect backoff (spec 182 AC-6). */
#define PC_BACKOFF_FIRST_MS 1000U
#define PC_BACKOFF_MAX_MS 30000U
#define PC_BACKOFF_RESET_AFTER_MS 10000U

/* min(30,000, 1,000 * 2^(n-1)); n counts from 1 (0 is taken as 1). */
uint32_t pc_backoff_ceiling_ms(uint32_t n);
/* Uniform in [c/2, c] of the ceiling, from a random 32-bit value. */
uint32_t pc_backoff_wait_ms(uint32_t n, uint32_t random);

typedef struct {
  uint32_t attempts; /* since the last reset */
} pc_backoff_t;

/* Counts one more attempt and returns its number (never wraps). */
uint32_t pc_backoff_next(pc_backoff_t* backoff);
/* A connection that stayed up long enough resets the count. */
void pc_backoff_lasted(pc_backoff_t* backoff, uint64_t up_ms);

/* No answer within this at any step of an attempt is a timeout (spec 182 AC-6). */
#define PC_RELAY_STEP_TIMEOUT_MS 10000U

/* Whether a close frame may carry this status code (RFC 6455 section 7.4, with the codes since registered). */
bool pc_ws_close_code_allowed(uint32_t code);

/* The liveness rule (spec 182 AC-7), as the stub's. */
#define PC_RELAY_PING_AFTER_MS 10000U
#define PC_RELAY_DEAD_AFTER_MS 30000U

typedef enum { PC_LIVE_WAIT = 0, PC_LIVE_PING, PC_LIVE_DEAD } pc_live_t;

/* idle_ms since anything arrived; pinged when a ping has been sent since then. */
pc_live_t pc_liveness(uint64_t idle_ms, bool pinged);

typedef enum {
  PC_RELAY_ERR_DNS = 0,
  PC_RELAY_ERR_TCP,
  PC_RELAY_ERR_CERT,
  PC_RELAY_ERR_TLS,
  PC_RELAY_ERR_UPGRADE,
  PC_RELAY_ERR_TIMEOUT,
  PC_RELAY_ERR_WIFI,
  PC_RELAY_ERR_COUNT
} pc_relay_error_t;

typedef enum {
  PC_RELAY_PEER_CLOSED = 0,
  PC_RELAY_PEER_LOST,
  PC_RELAY_TIMEOUT,
  PC_RELAY_TOO_BIG,
  PC_RELAY_TEXT_FRAME,
  PC_RELAY_PROTOCOL,
  PC_RELAY_WIFI,
  PC_RELAY_REASON_COUNT
} pc_relay_reason_t;

/* The tokens of the lines; "unknown" for a value out of range. */
const char* pc_relay_error_name(pc_relay_error_t error);
const char* pc_relay_reason_name(pc_relay_reason_t reason);

/* What the glue saw of a failed attempt. */
typedef enum {
  PC_FAILED_RESOLVE = 0, /* the host name */
  PC_FAILED_CONNECT,     /* the socket */
  PC_FAILED_TIMEOUT,     /* the transport said so */
  PC_FAILED_CERT,        /* the certificate's verification */
  PC_FAILED_HANDSHAKE,   /* TLS, otherwise */
  PC_FAILED_UPGRADE      /* after TLS: anything but 101 */
} pc_failed_step_t;

typedef struct {
  pc_failed_step_t step;
  bool wifi_down;
  uint32_t elapsed_ms;
  uint32_t timeout_ms;
} pc_failed_attempt_t;

/* WiFi first, then a certificate refused, then a timeout, then the step. */
pc_relay_error_t pc_relay_classify(const pc_failed_attempt_t* failed);

/* Whether a UTC time in whole seconds is within a certificate's validity, both dates included (spec 247 AC-9). Each date
 * is year, month, day, hour, minute, second in UTC. */
bool pc_cert_dates_hold(const int32_t not_before[6], const int32_t not_after[6], int64_t unix_s);

#ifdef __cplusplus
}
#endif

#endif
