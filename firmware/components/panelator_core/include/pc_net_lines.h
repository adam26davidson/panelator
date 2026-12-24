/* The console lines of networking (spec 182 AC-3 to AC-8). Each writes one line without a newline into buf and
 * returns its length, or -1 when it does not fit (buf then holds an empty string). None carries the WiFi name, the
 * password, the CA or a frame's content. Portable. */
#ifndef PANELATOR_PC_NET_LINES_H
#define PANELATOR_PC_NET_LINES_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "pc_cbor_msg.h"
#include "pc_net.h"

#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
  pc_net_config_result_t config;
  const pc_net_url_t* url; /* read when the config is ok */
  pc_net_trust_t trust;    /* read when the config is ok: "trust=ca" or "trust=bundle" */
  uint32_t up_rate;
  uint32_t up_size;
  uint32_t max_down;
} pc_net_line_t;

typedef struct {
  const char* const* names;
  size_t count;
} pc_names_t;

int pc_format_net(char* buf, size_t size, const pc_net_line_t* line);
/* ip in the order of the dotted quad. */
int pc_format_wifi_up(char* buf, size_t size, const uint8_t ip[4], int rssi);
int pc_format_wifi_down(char* buf, size_t size, uint32_t reason);
int pc_format_relay_connected(char* buf, size_t size, uint32_t attempt, uint32_t ms);
int pc_format_relay_retry(char* buf, size_t size, uint32_t attempt, pc_relay_error_t error, uint32_t in_ms);
int pc_format_relay_closed(char* buf, size_t size, pc_relay_reason_t reason, uint32_t code, uint64_t after_s);
int pc_format_tasks(char* buf, size_t size, pc_names_t core1, pc_names_t any);

/* The lines of spec 235 AC-14. None carries a private key, a nonce, a signature, a claim code, a board name, the
 * portal's password or anything entered in the portal. Each returns -1 (buf empty) for a value it cannot print. */
#define PC_KEY_FINGERPRINT_CHARS 16U

/* The first 16 hexadecimal characters, lower case, of the SHA-256 of the 65-byte SEC1 point; out holds 17 bytes. */
void pc_key_fingerprint(const uint8_t point[PC_MSG_POINT_BYTES], char out[PC_KEY_FINGERPRINT_CHARS + 1U]);

typedef enum { PC_IDENTITY_CREATED = 0, PC_IDENTITY_LOADED, PC_IDENTITY_REPLACED, PC_IDENTITY_FAILED } pc_identity_state_t;
/* key is the fingerprint (16 lower-case hex); read unless the state is failed. */
int pc_format_identity(char* buf, size_t size, pc_identity_state_t state, const char* key);
/* key NULL: "state=no-key". */
int pc_format_auth(char* buf, size_t size, const char* key, uint32_t bytes);
/* type is challenge, claim_code, claimed, factory_reset or time; kind is not PC_MSG_OK. */
int pc_format_message_refused(char* buf, size_t size, pc_backend_type_t type, pc_msg_kind_t kind);
int pc_format_claim(char* buf, size_t size, bool claimed);

int pc_format_portal_up(char* buf, size_t size, const char* ssid);
typedef enum { PC_PORTAL_STEP_WIFI = 0, PC_PORTAL_STEP_AP, PC_PORTAL_STEP_DNS, PC_PORTAL_STEP_HTTP } pc_portal_step_t;
int pc_format_portal_failed(char* buf, size_t size, pc_portal_step_t step);
typedef enum { PC_PORTAL_DONE = 0, PC_PORTAL_SAVE_FAILED } pc_portal_state_t;
int pc_format_portal_state(char* buf, size_t size, pc_portal_state_t state);
typedef enum { PC_JOIN_WRONG_PASSWORD = 0, PC_JOIN_NOT_FOUND, PC_JOIN_TIMEOUT, PC_JOIN_OTHER } pc_join_failure_t;
int pc_format_portal_join_failed(char* buf, size_t size, pc_join_failure_t reason);

/* screen: "none", "portal", "code", "claimed" or "reset". */
int pc_format_setup_screen(char* buf, size_t size, const char* screen);
/* The three lines below (button held, button released, reset) fit a buffer of this many bytes (spec 438 AC-1). */
#define PC_RESET_LINE_MAX 96U
int pc_format_button_held(char* buf, size_t size);
int pc_format_button_released(char* buf, size_t size, uint32_t held_ms);
typedef enum { PC_RESET_RELAY = 0, PC_RESET_BUTTON } pc_reset_source_t;
typedef enum { PC_RESET_STORAGE_OK = 0, PC_RESET_STORAGE_FAILED, PC_RESET_STORAGE_NONE } pc_reset_storage_t;
int pc_format_reset(char* buf, size_t size, pc_reset_source_t source, bool nvs_ok, pc_reset_storage_t storage, uint32_t stack_min);

#ifdef __cplusplus
}
#endif

#endif
