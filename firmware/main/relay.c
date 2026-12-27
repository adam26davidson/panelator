#include "relay.h"

#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "board_time.h"
#include "console.h"
#include "esp_crt_bundle.h"
#include "esp_heap_caps.h"
#include "esp_log.h"
#include "esp_random.h"
#include "esp_system.h"
#include "esp_timer.h"
#include "esp_tls.h"
#include "esp_transport.h"
#include "esp_transport_ssl.h"
#include "esp_transport_ws.h"
#include "mbedtls/oid.h"
#include "mbedtls/ssl.h"
#include "mbedtls/x509_crt.h"
#include "net.h"
#include "panel.h"
#include "pc_asset_lines.h"
#include "pc_cbor.h"
#include "pc_cbor_msg.h"
#include "pc_net.h"
#include "pc_net_lines.h"
#include "pc_pacing.h"
#include "pc_read_ahead.h"
#include "pc_screen_lines.h"
#include "pc_sha256.h"
#include "pc_store.h"
#include "pn_assets.h"
#include "pn_screen.h"
#include "provisioning/identity.h"
#include "provisioning/portal.h"
#include "provisioning/setup_state.h"
#include "provisioning/wipe.h"
#include "sdkconfig.h"
#include "storage.h"
#include "tasks.h"
#include "wh_screen.h"

#define STEP_TIMEOUT_MS ((int)PC_RELAY_STEP_TIMEOUT_MS)
/* How long one look for data blocks: at least a tick, so the idle task runs, and short enough to notice WiFi. */
#define POLL_MIN_MS 10
#define POLL_MAX_MS 100
/* A control frame may arrive between the fragments of a message that fills the buffer. */
#define CONTROL_MAX 125U
#define MAX_DOWN ((size_t)CONFIG_PANELATOR_RELAY_MAX_DOWN)
#define RX_SIZE (MAX_DOWN + CONTROL_MAX)
#define UP_SIZE ((uint32_t)CONFIG_PANELATOR_RELAY_UP_SIZE)
/* A chunk and its envelope: what a board must be able to read to take assets (spec 376 AC-11). */
#define ASSET_MIN_DOWN 16448U
/* The hello with the most assets: 64 entries of at most 83 bytes, and the rest. */
#define HELLO_MAX 6144U
#define FILLER 0x5a
/* The auth frame: a map and two base64url texts of 87 and 86 characters. */
#define AUTH_FRAME_MAX 256U
/* What one look reads ahead: a filler message and its header. What does not fit stays in mbedTLS. */
#define AHEAD_SIZE 1536U
/* ESP-IDF's TLS transport logs an error under this tag for each read that finds only part of a record. */
#define TLS_LOG_TAG "transport_base"

#define CLOSE_PROTOCOL 1002U
#define CLOSE_UNSUPPORTED 1003U
#define CLOSE_TOO_BIG 1009U

static const char* const TAG = "panelator";

typedef struct {
  bool configured;
  bool connected;
  uint32_t connects;
  uint64_t rx;
  uint64_t rx_bytes;
  uint64_t rx_malformed;
  uint64_t tx;
  uint64_t tx_bytes;
  uint64_t tx_skipped;
  uint64_t pushes;
  uint64_t push_refused;
  uint64_t rx_unknown;
  uint64_t msg_refused;
  uint64_t send_us_max; /* the longest since the last status line (spec 356 AC-3) */
  uint64_t read_us_max;
} counters_t;

static counters_t s_counters;
static portMUX_TYPE s_lock = portMUX_INITIALIZER_UNLOCKED;

/* The relay task's alone. */
static net_config_t s_config;
static mbedtls_x509_crt s_ca;
static uint8_t* s_rx;
static uint8_t* s_tx;
static size_t s_tx_len;
static char s_line[PC_LINE_MAX];
static pc_backend_msg_t s_msg;
static pc_net_trust_t s_trust;
/* The filler's rate in force, from the trust of the configuration last loaded (spec 309 AC-14). */
static uint32_t s_up_rate;
static pc_read_ahead_t s_ahead;
static uint8_t* s_ahead_buf;
/* The hello and its list of assets, in PSRAM: the internal memory is the radio's and the portal's. */
static uint8_t* s_hello;
static pc_asset_inventory_entry_t* s_held;
static pc_ws_head_t s_head; /* of the frame being read */
static uint64_t s_step_us;  /* when the socket was last found readable, 0 when it was not */
/* The message waiting to be stored once the render task has applied it (spec 224 AC-9). */
static uint8_t* s_pending;
static size_t s_pending_len;
static uint8_t s_pending_sha[WH_SCREEN_SHA_BYTES];

typedef struct {
  esp_transport_handle_t ssl;
  esp_transport_handle_t ahead; /* the read-ahead between them (spec 356 AC-1) */
  esp_transport_handle_t ws;
} link_t;

/* The message being received. */
typedef struct {
  uint32_t opcode;  /* of the frame being read */
  size_t remaining; /* of its payload */
  size_t have;      /* bytes of the message in s_rx */
  bool open;        /* a message has begun and its final frame has not ended */
} inbound_t;

typedef struct {
  pc_relay_reason_t reason;
  uint32_t code; /* the peer's close code, 0 when none was received */
} ended_t;

static uint64_t now_us(void) {
  return (uint64_t)esp_timer_get_time();
}

static void print(int length) {
  if (length > 0) {
    console_line(s_line);
  }
}

/* Once the board's clock is set, every certificate the verification is given must be within its dates, both ends
 * included (spec 247 AC-9). MBEDTLS_HAVE_TIME_DATE stays off: before the clock is set there is no time to check against. */
static void check_dates(const mbedtls_x509_crt* certificate, uint32_t* flags) {
  if (!board_time_is_set()) {
    return;
  }
  const mbedtls_x509_time* from = &certificate->valid_from;
  const mbedtls_x509_time* to = &certificate->valid_to;
  const int32_t not_before[6] = {from->year, from->mon, from->day, from->hour, from->min, from->sec};
  const int32_t not_after[6] = {to->year, to->mon, to->day, to->hour, to->min, to->sec};
  if (!pc_cert_dates_hold(not_before, not_after, (int64_t)(board_time_now_ms() / 1000U))) {
    *flags |= MBEDTLS_X509_BADCERT_EXPIRED;
  }
}

/* The host must be among the subject alternative names: without them mbedTLS would fall back to the common name. */
static int require_names(void* arg, mbedtls_x509_crt* certificate, int depth, uint32_t* flags) {
  (void)arg;
  check_dates(certificate, flags);
  if (depth == 0 && !mbedtls_x509_crt_has_ext_type(certificate, MBEDTLS_X509_EXT_SUBJECT_ALT_NAME)) {
    *flags |= MBEDTLS_X509_BADCERT_CN_MISMATCH;
  }
  return 0;
}

/* ESP-IDF's verification callback of the bundle (esp_crt_bundle.c); the bundle's header does not declare it. */
int esp_crt_verify_callback(void* buf, mbedtls_x509_crt* crt, int depth, uint32_t* flags);

static int bundle_verify(void* arg, mbedtls_x509_crt* certificate, int depth, uint32_t* flags) {
  const int result = esp_crt_verify_callback(arg, certificate, depth, flags);
  return result != 0 ? result : require_names(arg, certificate, depth, flags);
}

/* esp-tls's hook for the trust anchors of a connection (spec 235 AC-15): the one configured CA, and nothing else is
 * trusted, or with no CA written, ESP-IDF's bundle of common CAs. Both with the host checked against the names. */
static esp_err_t trust_anchors(void* conf) {
  mbedtls_ssl_config* ssl = (mbedtls_ssl_config*)conf;
  if (s_trust == PC_NET_TRUST_BUNDLE) {
    const esp_err_t err = esp_crt_bundle_attach(conf);
    mbedtls_ssl_conf_verify(ssl, bundle_verify, NULL);
    return err;
  }
  mbedtls_ssl_conf_authmode(ssl, MBEDTLS_SSL_VERIFY_REQUIRED);
  mbedtls_ssl_conf_ca_chain(ssl, &s_ca, NULL);
  mbedtls_ssl_conf_verify(ssl, require_names, NULL);
  return ESP_OK;
}

/* The TLS transport as pc_read_ahead reaches it. */
static int tls_wait(void* ctx, int wait_ms) {
  const int ready = esp_transport_poll_read((esp_transport_handle_t)ctx, wait_ms);
  if (ready > 0) {
    s_step_us = now_us();
  }
  return ready;
}

/* One TLS read with the socket non-blocking: mbedTLS keeps its place in a partial record and asks for more, which the
 * transport returns as 0. The socket is blocking again before anything else uses it. */
static int tls_read_now(void* ctx, uint8_t* buf, size_t len) {
  esp_transport_handle_t ssl = (esp_transport_handle_t)ctx;
  const int socket = esp_transport_get_socket(ssl);
  const int flags = fcntl(socket, F_GETFL, 0);
  if (flags < 0 || fcntl(socket, F_SETFL, flags | O_NONBLOCK) < 0) {
    return ERR_TCP_TRANSPORT_CONNECTION_FAILED;
  }
  const int n = esp_transport_read(ssl, (char*)buf, (int)len, 0);
  if (fcntl(socket, F_SETFL, flags) < 0) {
    return ERR_TCP_TRANSPORT_CONNECTION_FAILED; /* a socket left non-blocking would cut sends short */
  }
  return n;
}

static int tls_read(void* ctx, uint8_t* buf, size_t len, int limit_ms) {
  return esp_transport_read((esp_transport_handle_t)ctx, (char*)buf, (int)len, limit_ms);
}

static esp_transport_handle_t tls_of(esp_transport_handle_t ahead) {
  return ((const link_t*)esp_transport_get_context_data(ahead))->ssl;
}

static int ahead_connect(esp_transport_handle_t t, const char* host, int port, int timeout_ms) {
  return esp_transport_connect(tls_of(t), host, port, timeout_ms);
}

/* The WebSocket transport reads a data frame's header and its payload in one call, both with the step's limit. A read
 * of the payload must not wait for the next record: with none of it here yet it answers 0, and the transport takes it
 * in a later call. A header and a control frame's payload are read in one piece, so those reads may wait. */
static int ahead_read(esp_transport_handle_t t, char* buffer, int len, int timeout_ms) {
  const link_t* link = (const link_t*)esp_transport_get_context_data(t);
  uint8_t* const to = (uint8_t*)buffer;
  const bool into_message = (uintptr_t)to >= (uintptr_t)s_rx && (uintptr_t)to < (uintptr_t)s_rx + RX_SIZE;
  const bool mask = into_message && pc_ws_head_mask_due(&s_head);
  if (into_message && !mask && esp_transport_ws_get_read_opcode(link->ws) < WS_TRANSPORT_OPCODES_CLOSE) {
    const pc_look_t look = pc_read_ahead_look(&s_ahead, 0);
    if (look != PC_LOOK_READABLE) {
      return look == PC_LOOK_NOTHING ? 0 : ERR_TCP_TRANSPORT_CONNECTION_FAILED;
    }
  }
  const int n = pc_read_ahead_read(&s_ahead, to, (size_t)len, timeout_ms);
  if (n > 0 && mask) {
    pc_ws_head_mask_took(&s_head, (size_t)n);
  } else if (n > 0 && !into_message) {
    pc_ws_head_note(&s_head, to, (size_t)n);
  }
  return n;
}

static int ahead_write(esp_transport_handle_t t, const char* buffer, int len, int timeout_ms) {
  return esp_transport_write(tls_of(t), buffer, len, timeout_ms);
}

static int ahead_close(esp_transport_handle_t t) {
  return esp_transport_close(tls_of(t));
}

static int ahead_poll_read(esp_transport_handle_t t, int timeout_ms) {
  (void)t;
  return (int)pc_read_ahead_look(&s_ahead, timeout_ms);
}

static int ahead_poll_write(esp_transport_handle_t t, int timeout_ms) {
  return esp_transport_poll_write(tls_of(t), timeout_ms);
}

static int ahead_destroy(esp_transport_handle_t t) {
  (void)t; /* it owns nothing: the TLS transport is the link's, the buffer the task's */
  return 0;
}

/* The read-ahead transport over link->ssl, with nothing held; false when it cannot be made. */
static bool ahead_open(link_t* link) {
  link->ahead = esp_transport_init();
  if (link->ahead == NULL) {
    return false;
  }
  const pc_read_ahead_io_t io = {tls_wait, tls_read_now, tls_read};
  pc_read_ahead_init(&s_ahead, io, link->ssl, s_ahead_buf, AHEAD_SIZE);
  return esp_transport_set_func(link->ahead, ahead_connect, ahead_read, ahead_write, ahead_close, ahead_poll_read, ahead_poll_write,
                                ahead_destroy) == ESP_OK &&
         esp_transport_set_context_data(link->ahead, link) == ESP_OK;
}

static void link_close(link_t* link) {
  if (link->ws != NULL) {
    (void)esp_transport_close(link->ws); /* nothing to do about a failed close */
    (void)esp_transport_destroy(link->ws);
  }
  if (link->ahead != NULL) {
    (void)esp_transport_destroy(link->ahead);
  }
  if (link->ssl != NULL) {
    (void)esp_transport_destroy(link->ssl);
  }
  *link = (link_t){0};
}

/* Which step of a failed connect the transport's errors point at. The TLS transport's: the read-ahead keeps none. */
static pc_failed_step_t failed_step(esp_transport_handle_t ssl) {
  int code = 0;
  int flags = 0;
  const esp_err_t last = esp_tls_get_and_clear_last_error(esp_transport_get_error_handle(ssl), &code, &flags);
  switch (last) {
    case ESP_ERR_ESP_TLS_CANNOT_RESOLVE_HOSTNAME:
      return PC_FAILED_RESOLVE;
    case ESP_ERR_ESP_TLS_CANNOT_CREATE_SOCKET:
    case ESP_ERR_ESP_TLS_UNSUPPORTED_PROTOCOL_FAMILY:
    case ESP_ERR_ESP_TLS_SOCKET_SETOPT_FAILED:
    case ESP_ERR_ESP_TLS_FAILED_CONNECT_TO_HOST:
      return PC_FAILED_CONNECT;
    case ESP_ERR_ESP_TLS_CONNECTION_TIMEOUT:
    case ESP_ERR_ESP_TLS_SERVER_HANDSHAKE_TIMEOUT:
      return PC_FAILED_TIMEOUT;
    default:
      break;
  }
  /* All bits set says no verification result exists. */
  const bool refused = flags != 0 && (uint32_t)flags != UINT32_MAX;
  if (refused || abs(code) == -MBEDTLS_ERR_X509_CERT_VERIFY_FAILED) {
    return PC_FAILED_CERT;
  }
  if (last >= ESP_ERR_MBEDTLS_CERT_PARTLY_OK && last <= ESP_ERR_MBEDTLS_SSL_TICKET_SETUP_FAILED) {
    return PC_FAILED_HANDSHAKE;
  }
  return PC_FAILED_UPGRADE;
}

/* One attempt: resolve, TCP, TLS and the upgrade. False with *error when any of them fails. */
static bool link_open(link_t* link, pc_relay_error_t* error) {
  *error = PC_RELAY_ERR_TCP; /* what a lack of memory is reported as */
  link->ssl = esp_transport_ssl_init();
  link->ws = link->ssl != NULL && ahead_open(link) ? esp_transport_ws_init(link->ahead) : NULL;
  if (link->ws == NULL) {
    return false;
  }
  esp_transport_ssl_crt_bundle_attach(link->ssl, trust_anchors);
  const esp_transport_ws_config_t config = {.ws_path = s_config.url.path, .propagate_control_frames = true};
  if (esp_transport_ws_set_config(link->ws, &config) != ESP_OK) {
    return false;
  }
  const uint32_t losses = net_wifi_losses();
  const uint64_t start = now_us();
  const int result = esp_transport_connect(link->ws, s_config.url.host, s_config.url.port, STEP_TIMEOUT_MS);
  if (result == 0 && esp_transport_ws_get_upgrade_request_status(link->ws) == 101) {
    return true;
  }
  const pc_failed_attempt_t failed = {
      .step = failed_step(link->ssl),
      .wifi_down = !net_wifi_up() || net_wifi_losses() != losses,
      .elapsed_ms = (uint32_t)((now_us() - start) / 1000U),
      .timeout_ms = STEP_TIMEOUT_MS,
  };
  *error = pc_relay_classify(&failed);
  return false;
}

static void note_longest(uint64_t* longest, uint64_t since_us) {
  const uint64_t took = now_us() - since_us;
  portENTER_CRITICAL(&s_lock);
  if (took > *longest) {
    *longest = took;
  }
  portEXIT_CRITICAL(&s_lock);
}

static bool send_frame(const link_t* link, ws_transport_opcodes_t opcode, uint8_t* payload, size_t length) {
  const uint64_t started = now_us();
  const int sent = esp_transport_ws_send_raw(link->ws, (ws_transport_opcodes_t)(opcode | WS_TRANSPORT_OPCODES_FIN), (const char*)payload,
                                             (int)length, STEP_TIMEOUT_MS);
  note_longest(&s_counters.send_us_max, started);
  return sent == (int)length;
}

static void send_close(const link_t* link, uint32_t code) {
  uint8_t payload[2] = {(uint8_t)(code >> 8U), (uint8_t)code};
  (void)send_frame(link, WS_TRANSPORT_OPCODES_CLOSE, payload, code != 0U ? sizeof payload : 0U); /* best effort */
}

static ended_t close_with(const link_t* link, pc_relay_reason_t reason, uint32_t code) {
  send_close(link, code);
  return (ended_t){reason, 0U};
}

static void count(uint64_t* counter) {
  portENTER_CRITICAL(&s_lock);
  (*counter)++;
  portEXIT_CRITICAL(&s_lock);
}

static void print_screen_line(const pc_screen_line_t* line) {
  print(pc_format_screen(s_line, sizeof s_line, line));
}

static void sha_of(const uint8_t* data, size_t length, uint8_t out[WH_SCREEN_SHA_BYTES], char hex[PC_SHA256_HEX]) {
  pc_sha256_hex(data, length, hex);
  for (size_t i = 0; i < WH_SCREEN_SHA_BYTES; i++) {
    unsigned byte = 0;
    for (size_t k = 0; k < 2U; k++) {
      const char c = hex[2U * i + k];
      byte = (byte << 4U) | (unsigned)(c <= '9' ? c - '0' : c - 'a' + 10);
    }
    out[i] = (uint8_t)byte;
  }
}

static bool save_screen(const uint8_t* message, size_t length) {
  const pc_store_t store = {STORAGE_BASE, NULL};
  return pc_store_save(&store, message, length) == PC_STORE_OK;
}

static void refuse(const char* reason) {
  count(&s_counters.push_refused);
  const pc_screen_line_t line = {.boot = false, .state = PC_SCREEN_REFUSED, .reason = reason};
  print_screen_line(&line);
}

/* A config push (spec 224 AC-6, AC-7, AC-11): it goes to the render task and never closes the connection. */
static void on_config_push(size_t length) {
  count(&s_counters.pushes);
  if (strcmp(pn_screen_kind(), "pattern") == 0) {
    refuse("pattern");
    return;
  }
  const pc_panel_config_t panel = panel_config_from_build();
  uint8_t sha[WH_SCREEN_SHA_BYTES];
  char hex[PC_SHA256_HEX];
  sha_of(s_rx, length, sha, hex);
  bool stored = false;
  const wh_screen_running_t running = pn_screen_running(&stored);
  const wh_screen_decision_t decision = wh_screen_decide(&s_msg.screen, pc_panel_fb_width(&panel), panel.height, sha, &running);
  if (decision == WH_SCREEN_REFUSE_PANEL || decision == WH_SCREEN_REFUSE_PLACEMENTS || decision == WH_SCREEN_REFUSE_CONFIG_DEPTH) {
    refuse(wh_screen_reason(decision));
    size_t deep = 0;
    if (decision == WH_SCREEN_REFUSE_CONFIG_DEPTH && wh_screen_config_too_deep(&s_msg.screen, &deep)) {
      print(pc_format_config_depth(s_line, sizeof s_line, "screen", (uint32_t)deep));
    }
    return;
  }
  if (decision == WH_SCREEN_UNCHANGED) {
    pc_screen_line_t line = {.boot = false, .state = PC_SCREEN_UNCHANGED, .sha256 = hex, .stored = -1};
    if (!stored) {
      stored = save_screen(s_rx, length);
      pn_screen_set_stored(sha, stored);
      line.stored = stored ? 1 : 0;
    }
    print_screen_line(&line);
    return;
  }
  /* Apply, then store: the render task takes the message, and what it did comes back to this task (session). */
  free(s_pending);
  s_pending = heap_caps_malloc(length, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
  if (s_pending != NULL) {
    memcpy(s_pending, s_rx, length);
    s_pending_len = length;
    memcpy(s_pending_sha, sha, sizeof sha);
  }
  if (!pn_screen_post(s_rx, length)) {
    const pc_screen_line_t line = {.boot = false, .state = PC_SCREEN_FAILED, .reason = "memory"};
    print_screen_line(&line);
  }
}

/* What the render task did with the last message: the applied line, once the screen is stored (spec 224 AC-9). */
static void report_applied(void) {
  pn_screen_applied_t applied;
  if (!pn_screen_take_applied(&applied)) {
    return;
  }
  if (applied.memory) {
    const pc_screen_line_t line = {.boot = false, .state = PC_SCREEN_FAILED, .reason = "memory"};
    print_screen_line(&line);
    return;
  }
  char hex[PC_SHA256_HEX];
  const bool mine = s_pending != NULL && memcmp(applied.sha256, s_pending_sha, sizeof s_pending_sha) == 0;
  bool stored = false;
  if (mine) {
    stored = save_screen(s_pending, s_pending_len);
    pn_screen_set_stored(s_pending_sha, stored);
    pc_sha256_hex(s_pending, s_pending_len, hex);
  } else {
    static const char k_digits[] = "0123456789abcdef";
    for (size_t i = 0; i < WH_SCREEN_SHA_BYTES; i++) {
      hex[2U * i] = k_digits[applied.sha256[i] >> 4U];
      hex[2U * i + 1U] = k_digits[applied.sha256[i] & 0xfU];
    }
    hex[64] = '\0';
  }
  const pc_screen_line_t line = {.boot = false,
                                 .state = PC_SCREEN_APPLIED,
                                 .placements = applied.placements,
                                 .bytes = mine ? (uint32_t)s_pending_len : 0U,
                                 .sha256 = hex,
                                 .stored = stored ? 1 : 0};
  print_screen_line(&line);
  if (mine) {
    free(s_pending);
    s_pending = NULL;
  }
}

/* The answer to a challenge (spec 235 AC-2): the auth frame. False when the frame cannot be sent. */
static bool answer_challenge(const link_t* link) {
  if (!identity_ready()) {
    print(pc_format_auth(s_line, sizeof s_line, NULL, 0U));
    return true;
  }
  uint8_t point[PC_MSG_POINT_BYTES];
  uint8_t signature[PC_MSG_SIGNATURE_BYTES];
  uint8_t frame[AUTH_FRAME_MAX];
  size_t length = 0;
  if (identity_sign(s_msg.nonce, point, signature)) {
    length = pc_msg_encode_auth(point, signature, frame, sizeof frame);
  }
  if (length == 0U) {
    print(pc_format_auth(s_line, sizeof s_line, NULL, 0U)); /* no signature can be made: as with no key */
    return true;
  }
  if (!send_frame(link, WS_TRANSPORT_OPCODES_BINARY, frame, length)) {
    return false;
  }
  print(pc_format_auth(s_line, sizeof s_line, identity_fingerprint(), (uint32_t)length));
  return true;
}

static bool assets_on(void) {
  return MAX_DOWN >= ASSET_MIN_DOWN && pn_assets_available();
}

static bool is_asset_type(pc_backend_type_t type) {
  return type == PC_BACKEND_ASSET_BEGIN || type == PC_BACKEND_ASSET_CHUNK || type == PC_BACKEND_ASSET_DROP;
}

/* One asset message (spec 376 AC-6 to AC-10): at most one chunk's file work, one result sent. False ends the connection. */
static bool on_asset(const link_t* link) {
  pc_asset_receiver_t* receiver = pn_assets_receiver();
  pc_asset_event_t event = {0};
  if (s_msg.type == PC_BACKEND_ASSET_BEGIN) {
    event = pc_asset_receive_begin(receiver, &s_msg.asset_begin);
  } else if (s_msg.type == PC_BACKEND_ASSET_CHUNK) {
    event = pc_asset_receive_chunk(receiver, &s_msg.asset_chunk);
  } else {
    event = pc_asset_receive_drop(receiver, &s_msg.asset_drop);
    print(pc_format_asset_drop(s_line, sizeof s_line, s_msg.asset_drop.count, event.removed));
  }
  if (event.changed) {
    pn_assets_publish();
  }
  if (!event.has_result) {
    return true;
  }
  print(pc_format_asset_result(s_line, sizeof s_line, &event));
  uint8_t frame[128];
  const size_t length = pc_msg_encode_asset_result(event.name, event.result, frame, sizeof frame);
  return length != 0U && send_frame(link, WS_TRANSPORT_OPCODES_BINARY, frame, length);
}

/* Each frame from the backend, by its type (spec 235 AC-5). False when the connection is to close. */
static bool on_message(const link_t* link, size_t length) {
  const pc_msg_kind_t kind = pc_msg_decode_backend(s_rx, length, &s_msg);
  /* A family this firmware does not know, and the stub's filler (one byte string): neither is a refused screen. */
  if (kind == PC_MSG_UNKNOWN_TYPE || (kind == PC_MSG_SHAPE && pc_msg_is_non_map_item(s_rx, length))) {
    count(&s_counters.rx_unknown);
    return true;
  }
  if (kind != PC_MSG_OK) {
    if (s_msg.type == PC_BACKEND_CONFIG_PUSH) {
      count(&s_counters.pushes);
      refuse(pc_msg_kind_name(kind));
    } else if (assets_on() && is_asset_type(s_msg.type)) {
      count(&s_counters.msg_refused);
      print(pc_format_asset_refused(s_line, sizeof s_line, s_msg.type, kind));
    } else {
      count(&s_counters.msg_refused);
      print(pc_format_message_refused(s_line, sizeof s_line, s_msg.type, kind));
    }
    return true;
  }
  switch (s_msg.type) {
    case PC_BACKEND_CHALLENGE:
      return answer_challenge(link);
    case PC_BACKEND_CLAIM_CODE:
      setup_set_code(s_msg.code);
      print(pc_format_claim(s_line, sizeof s_line, false));
      break;
    case PC_BACKEND_CLAIMED:
      setup_set_code(NULL);
      setup_set_claimed(s_msg.name);
      print(pc_format_claim(s_line, sizeof s_line, true));
      break;
    case PC_BACKEND_TIME:
      board_time_take(&s_msg, s_line, sizeof s_line);
      break;
    case PC_BACKEND_ASSET_BEGIN:
    case PC_BACKEND_ASSET_CHUNK:
    case PC_BACKEND_ASSET_DROP:
      /* Never a screen: a board that did not advertise assets ignores them (spec 376 AC-11). */
      if (!assets_on()) {
        count(&s_counters.rx_unknown);
        break;
      }
      return on_asset(link);
    case PC_BACKEND_FACTORY_RESET:
      pn_assets_disconnect();
      (void)wipe_all(PC_RESET_RELAY);
      esp_restart();
      break;
    default:
      on_config_push(length);
      break;
  }
  return true;
}

static bool count_message(const link_t* link, size_t length) {
  const bool good = pc_cbor_well_formed(s_rx, length);
  portENTER_CRITICAL(&s_lock);
  s_counters.rx++;
  s_counters.rx_bytes += length;
  s_counters.rx_malformed += good ? 0U : 1U;
  portEXIT_CRITICAL(&s_lock);
  return on_message(link, length);
}

/* A failed read: the connection's own error, or else a frame the transport refused (a reserved opcode or bit, a
 * control frame fragmented or over 125 bytes). It unmasks a masked frame and says nothing of it, so one is accepted:
 * spec 182's known deviation from RFC 6455 section 5.1. */
static ended_t read_failed(const link_t* link, uint64_t started_us) {
  int code = 0;
  int flags = 0;
  const esp_err_t last = esp_tls_get_and_clear_last_error(esp_transport_get_error_handle(link->ssl), &code, &flags);
  if (last != ESP_OK || code != 0) {
    return (ended_t){PC_RELAY_PEER_LOST, 0U};
  }
  if (now_us() - started_us >= (uint64_t)STEP_TIMEOUT_MS * 1000U) {
    return (ended_t){PC_RELAY_TIMEOUT, 0U};
  }
  if (esp_transport_ws_get_read_opcode(link->ws) != WS_TRANSPORT_OPCODES_NONE) {
    return close_with(link, PC_RELAY_PROTOCOL, CLOSE_PROTOCOL);
  }
  return (ended_t){PC_RELAY_PEER_LOST, 0U};
}

typedef enum { RECEIVED_NOTHING, RECEIVED, ENDED } received_t;

static received_t on_control(const link_t* link, uint32_t opcode, uint8_t* payload, size_t length, ended_t* ended) {
  if (opcode == WS_TRANSPORT_OPCODES_PING) {
    if (!send_frame(link, WS_TRANSPORT_OPCODES_PONG, payload, length)) {
      *ended = (ended_t){PC_RELAY_PEER_LOST, 0U};
      return ENDED;
    }
  } else if (opcode == WS_TRANSPORT_OPCODES_CLOSE) {
    const uint32_t code = length >= 2U ? ((uint32_t)payload[0] << 8U) | payload[1] : 0U;
    if (length == 1U || (length >= 2U && !pc_ws_close_code_allowed(code))) {
      *ended = close_with(link, PC_RELAY_PROTOCOL, CLOSE_PROTOCOL);
    } else {
      send_close(link, code);
      *ended = (ended_t){PC_RELAY_PEER_CLOSED, code};
    }
    return ENDED;
  }
  return RECEIVED;
}

/* One read of the transport: a control frame, or the next piece of a data frame. `started` is when the receive step
 * began. */
static received_t receive(const link_t* link, inbound_t* in, ended_t* ended, uint64_t started) {
  const bool new_frame = in->remaining == 0U;
  uint8_t* const at = s_rx + in->have;
  if (new_frame) {
    s_head = (pc_ws_head_t){0};
  }
  const int n = esp_transport_read(link->ws, (char*)at, (int)(RX_SIZE - in->have), STEP_TIMEOUT_MS);
  note_longest(&s_counters.read_us_max, started);
  if (n < 0) {
    *ended = read_failed(link, started);
    return ENDED;
  }
  if (new_frame) {
    const ws_transport_opcodes_t opcode = esp_transport_ws_get_read_opcode(link->ws);
    if (opcode == WS_TRANSPORT_OPCODES_NONE) {
      return RECEIVED_NOTHING;
    }
    if (opcode >= WS_TRANSPORT_OPCODES_CLOSE) {
      return on_control(link, opcode, at, (size_t)n, ended);
    }
    if (opcode == WS_TRANSPORT_OPCODES_TEXT) {
      *ended = close_with(link, PC_RELAY_TEXT_FRAME, CLOSE_UNSUPPORTED);
      return ENDED;
    }
    /* A continuation continues an open message, and nothing else does. */
    if ((opcode == WS_TRANSPORT_OPCODES_CONT) != in->open) {
      *ended = close_with(link, PC_RELAY_PROTOCOL, CLOSE_PROTOCOL);
      return ENDED;
    }
    const int payload = esp_transport_ws_get_read_payload_len(link->ws);
    if (payload < 0 || (size_t)payload > MAX_DOWN - in->have) {
      *ended = close_with(link, PC_RELAY_TOO_BIG, CLOSE_TOO_BIG);
      return ENDED;
    }
    in->opcode = opcode;
    in->open = true;
    in->remaining = (size_t)payload;
  } else if (n == 0) {
    return RECEIVED_NOTHING; /* the rest has not arrived: liveness alone ends a stalled message */
  }
  in->have += (size_t)n;
  in->remaining -= (size_t)n <= in->remaining ? (size_t)n : in->remaining;
  if (in->remaining == 0U && esp_transport_ws_get_fin_flag(link->ws)) {
    const bool open = count_message(link, in->have);
    *in = (inbound_t){0};
    if (!open) {
      *ended = (ended_t){PC_RELAY_PEER_LOST, 0U};
      return ENDED;
    }
  }
  return RECEIVED;
}

/* Sends the up frame that is due and moves to the next of the grid still ahead (spec 182 AC-7). */
static bool send_up(const link_t* link, pc_pace_grid_t grid, uint64_t* frame) {
  if (!send_frame(link, WS_TRANSPORT_OPCODES_BINARY, s_tx, s_tx_len)) {
    return false;
  }
  const pc_pace_t next = pc_pace_next(grid, (pc_pace_done_t){.now_us = now_us(), .last_frame = *frame});
  *frame = next.frame;
  portENTER_CRITICAL(&s_lock);
  s_counters.tx++;
  s_counters.tx_bytes += s_tx_len;
  s_counters.tx_skipped += next.skipped;
  portEXIT_CRITICAL(&s_lock);
  return true;
}

/* The first frame of every connection (spec 224 AC-5): the firmware's version and the panel's geometry. */
static bool send_hello(const link_t* link) {
  char version[PC_MSG_MAX_VERSION + 1U];
  (void)snprintf(version, sizeof version, "0.0.0-dev+g%.40s", PANELATOR_COMMIT);
  const pc_panel_config_t panel = panel_config_from_build();
  /* Not on the stack: a hello with 64 assets is larger than the task's margin. */
  pc_asset_inventory_t inventory = {.entries = s_held, .count = 0U};
  if (assets_on()) {
    inventory.count = pn_assets_inventory(s_held, PC_ASSET_MAX_HELD);
  }
  const size_t length =
      pc_msg_encode_hello(version, pc_panel_fb_width(&panel), panel.height, assets_on() ? &inventory : NULL, s_hello, HELLO_MAX);
  if (length == 0U || !send_frame(link, WS_TRANSPORT_OPCODES_BINARY, s_hello, length)) {
    return false;
  }
  print(pc_format_hello(s_line, sizeof s_line, (uint32_t)length, version, pc_panel_fb_width(&panel), panel.height));
  return true;
}

/* Carries the traffic until the connection ends. */
static ended_t carry(const link_t* link) {
  if (!send_hello(link)) {
    return (ended_t){PC_RELAY_PEER_LOST, 0U};
  }
  const uint32_t losses = net_wifi_losses();
  const pc_pace_grid_t grid = {.t0_us = now_us(), .hz = s_up_rate > 0U ? s_up_rate : 1U};
  uint64_t frame = 1;
  uint64_t heard_us = grid.t0_us;
  bool pinged = false;
  inbound_t in = {0};
  for (;;) {
    report_applied();
    if (!net_wifi_up() || net_wifi_losses() != losses) {
      return (ended_t){PC_RELAY_WIFI, 0U};
    }
    if (s_up_rate > 0U && now_us() >= pc_pace_deadline(grid, frame) && !send_up(link, grid, &frame)) {
      return (ended_t){PC_RELAY_PEER_LOST, 0U};
    }
    const pc_live_t live = pc_liveness((now_us() - heard_us) / 1000U, pinged);
    if (live == PC_LIVE_DEAD) {
      return (ended_t){PC_RELAY_TIMEOUT, 0U};
    }
    if (live == PC_LIVE_PING) {
      if (!send_frame(link, WS_TRANSPORT_OPCODES_PING, NULL, 0U)) {
        return (ended_t){PC_RELAY_PEER_LOST, 0U};
      }
      pinged = true;
    }
    int wait_ms = POLL_MAX_MS;
    if (s_up_rate > 0U) {
      const uint64_t due = pc_pace_deadline(grid, frame);
      const uint64_t now = now_us();
      const uint64_t until_ms = due > now ? (due - now) / 1000U : 0U;
      wait_ms = until_ms < POLL_MIN_MS ? POLL_MIN_MS : until_ms > POLL_MAX_MS ? POLL_MAX_MS : (int)until_ms;
    }
    /* The only wait for data. */
    s_step_us = 0;
    const int readable = esp_transport_poll_read(link->ws, wait_ms);
    if (readable < 0) {
      return (ended_t){PC_RELAY_PEER_LOST, 0U};
    }
    if (readable > 0) {
      ended_t ended = {PC_RELAY_PEER_LOST, 0U};
      const received_t got = receive(link, &in, &ended, s_step_us != 0U ? s_step_us : now_us());
      if (got == ENDED) {
        return ended;
      }
      if (got == RECEIVED) {
        heard_us = now_us();
        pinged = false;
      }
    } else if (s_step_us != 0U) {
      note_longest(&s_counters.read_us_max, s_step_us); /* readable, and no whole record yet */
    }
  }
}

/* A record that is only partly there is no error: the TLS transport's log of it is silenced for the session. */
static ended_t session(const link_t* link) {
  const esp_log_level_t level = esp_log_level_get(TLS_LOG_TAG);
  esp_log_level_set(TLS_LOG_TAG, ESP_LOG_NONE);
  const ended_t ended = carry(link);
  esp_log_level_set(TLS_LOG_TAG, level);
  return ended;
}

static void set_connected(bool connected) {
  portENTER_CRITICAL(&s_lock);
  s_counters.connected = connected;
  s_counters.connects += connected ? 1U : 0U;
  portEXIT_CRITICAL(&s_lock);
}

/* After WiFi first comes up: who is on core 1, and who may be (spec 182 AC-8). */
static void print_tasks(void) {
  const UBaseType_t room = uxTaskGetNumberOfTasks() + 4U;
  TaskStatus_t* tasks = calloc(room, sizeof *tasks);
  const char** names = calloc(2U * (size_t)room, sizeof *names);
  if (tasks != NULL && names != NULL) {
    const UBaseType_t count = uxTaskGetSystemState(tasks, room, NULL);
    const char** const core1 = names;
    const char** const any = names + room;
    size_t pinned = 0;
    size_t unpinned = 0;
    for (UBaseType_t i = 0; i < count; i++) {
      const BaseType_t core = xTaskGetCoreID(tasks[i].xHandle);
      if (core == RENDER_CORE) {
        core1[pinned++] = tasks[i].pcTaskName;
      } else if (core == tskNO_AFFINITY) {
        any[unpinned++] = tasks[i].pcTaskName;
      }
    }
    print(pc_format_tasks(s_line, sizeof s_line, (pc_names_t){core1, pinned}, (pc_names_t){any, unpinned}));
  } else {
    ESP_LOGW(TAG, "no memory for the task list");
  }
  free(names);
  free(tasks);
}

/* Waits out the backoff, unless WiFi goes: the attempt after it returns waits nothing. */
static void wait_ms_while_up(uint32_t ms) {
  const uint32_t losses = net_wifi_losses();
  const uint64_t until = now_us() + (uint64_t)ms * 1000U;
  while (now_us() < until && net_wifi_up() && net_wifi_losses() == losses) {
    /* Not a tick at a time: every wake of core 0 costs core 1 some of the caches they share. */
    const uint64_t left_ms = (until - now_us()) / 1000U;
    vTaskDelay(pdMS_TO_TICKS(left_ms < POLL_MIN_MS ? POLL_MIN_MS : left_ms > POLL_MAX_MS ? POLL_MAX_MS : left_ms));
  }
}

static uint32_t next_wait(const pc_backoff_t* backoff) {
  return pc_backoff_wait_ms(backoff->attempts + 1U, esp_random());
}

/* Attempts never stop (spec 182 AC-6). */
static void run_for_ever(void) {
  pc_backoff_t backoff = {0};
  uint32_t wait = 0;
  uint32_t losses = 0;
  bool listed = false;
  for (;;) {
    wait_ms_while_up(wait);
    while (!net_wifi_up()) {
      vTaskDelay(pdMS_TO_TICKS(POLL_MAX_MS));
      wait = 0;
    }
    if (!listed) {
      listed = true;
      print_tasks();
    }
    /* A loss during the wait: this is the first attempt after WiFi came up, and the wait is already over. */
    losses = net_wifi_losses();
    const uint32_t attempt = pc_backoff_next(&backoff);
    const uint64_t start = now_us();
    link_t link = {0};
    pc_relay_error_t error = PC_RELAY_ERR_TCP;
    if (!link_open(&link, &error)) {
      link_close(&link);
      wait = error == PC_RELAY_ERR_WIFI || net_wifi_losses() != losses ? 0U : next_wait(&backoff);
      print(pc_format_relay_retry(s_line, sizeof s_line, attempt, error, wait));
      continue;
    }
    const uint64_t connected = now_us();
    set_connected(true);
    print(pc_format_relay_connected(s_line, sizeof s_line, attempt, (uint32_t)((connected - start) / 1000U)));
    const ended_t ended = session(&link);
    pn_assets_disconnect(); /* an incomplete asset goes, with no result (spec 376 AC-8) */
    set_connected(false);
    link_close(&link);
    const uint64_t up_us = now_us() - connected;
    print(pc_format_relay_closed(s_line, sizeof s_line, ended.reason, ended.code, up_us / 1000000U));
    /* A code lives as long as its connection; cleared after the closed line so that the render task's
       `setup screen=none` follows it on the console (spec 235 AC-20, claim-code). */
    setup_set_code(NULL);
    pc_backoff_lasted(&backoff, up_us / 1000U);
    wait = ended.reason == PC_RELAY_WIFI ? 0U : next_wait(&backoff);
  }
}

/* Reads the configuration, parses the CA when it is the trust (spec 235 AC-15). */
static pc_net_config_result_t load_config(void) {
  net_config_free(&s_config);
  pc_net_config_result_t config = net_config_load(&s_config);
  const pc_net_values_t values = {s_config.ssid, s_config.pass, s_config.url_text, s_config.ca};
  s_trust = pc_net_trust(&values);
  s_up_rate = pc_net_up_rate(s_trust, (uint32_t)CONFIG_PANELATOR_RELAY_UP_RATE);
  mbedtls_x509_crt_free(&s_ca);
  mbedtls_x509_crt_init(&s_ca);
  if (config.status == PC_NET_CONFIG_OK && s_trust == PC_NET_TRUST_CA &&
      mbedtls_x509_crt_parse(&s_ca, (const unsigned char*)s_config.ca, strlen(s_config.ca) + 1U) != 0) {
    config = (pc_net_config_result_t){PC_NET_CONFIG_INVALID, "ca"};
  }
  return config;
}

static void print_net(pc_net_config_result_t config) {
  const pc_net_line_t line = {
      .config = config, .url = &s_config.url, .trust = s_trust, .up_rate = s_up_rate, .up_size = UP_SIZE, .max_down = (uint32_t)MAX_DOWN};
  print(pc_format_net(s_line, sizeof s_line, &line));
}

/* The buffers, once, from PSRAM where a screen needs it (spec 224 AC-6); false when networking is not to start. */
static bool allocate_buffers(void) {
  if (s_rx != NULL) {
    return true;
  }
  s_rx = heap_caps_malloc(RX_SIZE, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
  uint8_t head[PC_CBOR_HEAD_MAX];
  const size_t head_len = pc_cbor_bytes_head(UP_SIZE, head);
  s_tx_len = head_len + UP_SIZE;
  s_tx = heap_caps_malloc(s_tx_len, MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
  s_ahead_buf = heap_caps_malloc(AHEAD_SIZE, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
  s_hello = heap_caps_malloc(HELLO_MAX, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
  s_held = heap_caps_calloc(PC_ASSET_MAX_HELD, sizeof *s_held, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
  if (s_rx == NULL || s_tx == NULL || s_ahead_buf == NULL || s_hello == NULL || s_held == NULL) {
    ESP_LOGE(TAG, "no memory for the relay's buffers");
    return false;
  }
  memcpy(s_tx, head, head_len);
  memset(s_tx + head_len, FILLER, UP_SIZE);
  return true;
}

static void relay_task(void* arg) {
  (void)arg;
  pc_net_config_result_t config = load_config();
  char ssid[PC_NET_SSID_MAX + 1U];
  char password[SETUP_PORTAL_PASSWORD_CHARS + 1U];
  pc_portal_step_t step = PC_PORTAL_STEP_WIFI;
  /* The driver first: the key is made once the radio's entropy is on (spec 235 AC-1). */
  bool started = net_init();
  if (started) {
    started = config.status == PC_NET_CONFIG_OK ? allocate_buffers() && net_wifi_start(&s_config) : net_portal_start(ssid, password, &step);
  }
  if (started) {
    (void)identity_init();
  }
  print_net(config);
  if (started && config.status != PC_NET_CONFIG_OK) {
    /* The portal (spec 235 AC-6, AC-8) serves until the configuration it writes is joined, and then networking goes on. */
    if (portal_run(ssid, password)) {
      config = load_config();
      print_net(config);
      started = config.status == PC_NET_CONFIG_OK && allocate_buffers();
    } else {
      started = false;
    }
  } else if (!started && config.status != PC_NET_CONFIG_OK) {
    print(pc_format_portal_failed(s_line, sizeof s_line, step));
  }
  if (started) {
    portENTER_CRITICAL(&s_lock);
    s_counters.configured = true;
    portEXIT_CRITICAL(&s_lock);
    run_for_ever();
  }
  vTaskDelete(NULL);
}

bool relay_start(void) {
  return task_create(&k_tasks[TASK_RELAY], relay_task, NULL, NULL);
}

void relay_status(pc_status_t* status) {
  portENTER_CRITICAL(&s_lock);
  const counters_t counters = s_counters;
  s_counters.send_us_max = 0;
  s_counters.read_us_max = 0;
  portEXIT_CRITICAL(&s_lock);
  status->net = !counters.configured ? "off" : !net_wifi_up() ? "down" : counters.connected ? "up" : "wifi";
  status->connects = counters.connects;
  status->rx = counters.rx;
  status->rx_bytes = counters.rx_bytes;
  status->rx_malformed = counters.rx_malformed;
  status->tx = counters.tx;
  status->tx_bytes = counters.tx_bytes;
  status->tx_skipped = counters.tx_skipped;
  status->screen = pn_screen_kind();
  status->pushes = counters.pushes;
  status->push_refused = counters.push_refused;
  status->rx_unknown = counters.rx_unknown;
  status->msg_refused = counters.msg_refused;
  status->relay_send_us_max = counters.send_us_max;
  status->relay_read_us_max = counters.read_us_max;
}
