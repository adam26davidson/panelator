/* The relay's two messages of milestone 2, by hand (spec 224 AC-3, AC-5): the config push is read into a fixed-size
 * value, the hello is written. Allocates nothing, never recurses, reads nothing outside its buffer. Portable. */
#ifndef PANELATOR_PC_CBOR_MSG_H
#define PANELATOR_PC_CBOR_MSG_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define PC_MSG_MAX_PLACEMENTS 16U /* spec 227 AC-1: the wire's MAX_PLACEMENTS, the widget host's WH_MAX_PLACEMENTS */
#define PC_MSG_MAX_CONFIG 8192U
#define PC_MSG_MAX_PANEL_SIDE 16384U
#define PC_MSG_MAX_LAYER_SIDE 4096U
#define PC_MSG_MAX_VERSION 64U

/* The decode errors of spec 210 AC-6. */
typedef enum {
  PC_MSG_OK = 0,
  PC_MSG_MALFORMED,
  PC_MSG_TRAILING_BYTES,
  PC_MSG_UNKNOWN_TYPE,
  PC_MSG_SHAPE,
  PC_MSG_LIMIT,
} pc_msg_kind_t;

/* The name of a kind as the index of the fixtures spells it ("shape"), or "ok". */
const char* pc_msg_kind_name(pc_msg_kind_t kind);

/* Text in the decoded bytes: a pointer and a length, not terminated. */
typedef struct {
  const char* text;
  size_t length;
} pc_text_t;

typedef struct {
  pc_text_t id;
  pc_text_t widget_namespace;
  pc_text_t widget_name;
  pc_text_t widget_version;
  uint16_t x;
  uint16_t y;
  uint16_t width;
  uint16_t height;
  int16_t z;
  pc_text_t config;
} pc_placement_t;

typedef struct {
  uint16_t panel_width;
  uint16_t panel_height;
  size_t count;
  pc_placement_t placements[PC_MSG_MAX_PLACEMENTS];
} pc_screen_t;

/* Reads one config push. On PC_MSG_OK the screen is filled; on PC_MSG_UNKNOWN_TYPE *type (when not NULL) is the
 * message's type name, in data. The screen's contents are unspecified for any other kind. */
pc_msg_kind_t pc_msg_decode_config_push(const uint8_t* data, size_t size, pc_screen_t* screen, pc_text_t* type);

/* Whether the top level is one well-formed map-free item, i.e. not a map: such a frame is filler, not a refused
 * screen (spec 224 AC-6). False for bytes that are not well-formed. */
bool pc_msg_is_non_map_item(const uint8_t* data, size_t size);

/* The hello as spec 210 AC-6 fixes the bytes; returns the length written, or 0 and nothing written for a version that
 * is not 1 to 64 bytes each 0x20 to 0x7e, a side outside 1 to 16384, or a buffer too small. */
size_t pc_msg_encode_hello(const char* version, uint32_t width, uint32_t height, uint8_t* out, size_t capacity);

/* The auth message of spec 210 AC-6 / spec 232 (BoardMessage::auth): a map of type, public_key, signature, in that
 * order, definite lengths, shortest heads, the two byte strings as canonical base64url. Returns the length written, or
 * 0 and nothing written for a point whose first byte is not 0x04 or a buffer too small. */
#define PC_MSG_POINT_BYTES 65U
#define PC_MSG_SIGNATURE_BYTES 64U
#define PC_MSG_NONCE_BYTES 32U
#define PC_MSG_CODE_CHARS 9U
#define PC_MSG_NAME_MAX 32U
#define PC_MSG_TIME_TEXT_MAX 64U /* spec 233 AC-1: the longest timezone name and POSIX TZ rule */
#define PC_MSG_MAX_UNIX_MS 9007199254740991ULL
size_t pc_msg_encode_auth(const uint8_t point[PC_MSG_POINT_BYTES], const uint8_t signature[PC_MSG_SIGNATURE_BYTES], uint8_t* out,
                          size_t capacity);

/* The messages the backend sends (spec 235 AC-3). */
typedef enum {
  PC_BACKEND_CONFIG_PUSH = 0,
  PC_BACKEND_CHALLENGE,
  PC_BACKEND_CLAIM_CODE,
  PC_BACKEND_CLAIMED,
  PC_BACKEND_FACTORY_RESET,
  PC_BACKEND_TIME,
} pc_backend_type_t;

typedef struct {
  pc_backend_type_t type;
  pc_screen_t screen;                       /* config_push */
  uint8_t nonce[PC_MSG_NONCE_BYTES];        /* challenge */
  char code[PC_MSG_CODE_CHARS + 1U];        /* claim_code: XXXX-XXXX, terminated */
  char name[PC_MSG_NAME_MAX + 1U];          /* claimed, terminated */
  uint64_t unix_ms;                         /* time: 0 to 2^53 - 1 */
  char timezone[PC_MSG_TIME_TEXT_MAX + 1U]; /* time: 1 to 64 bytes of [A-Za-z0-9/_+-], terminated */
  char rule[PC_MSG_TIME_TEXT_MAX + 1U];     /* time: 1 to 64 bytes each 0x21 to 0x7e, terminated */
  pc_text_t unknown_type;                   /* PC_MSG_UNKNOWN_TYPE: the type's name, in data */
} pc_backend_msg_t;

/* The one decoder of a backend message: reads type, then the variant it names. Members come in any order. A missing,
 * unknown, repeated or mistyped member is PC_MSG_SHAPE; text of the right type that breaks a length, pattern or
 * canonical-encoding rule is PC_MSG_LIMIT. On PC_MSG_OK msg->type says which member of msg is filled. For any other
 * kind msg->type is the type the message named (config_push when it named none) and the rest of msg is unspecified. */
pc_msg_kind_t pc_msg_decode_backend(const uint8_t* data, size_t size, pc_backend_msg_t* msg);

/* The name of a variant as its type member spells it ("claim_code"); "unknown" out of range. */
const char* pc_backend_type_name(pc_backend_type_t type);

#ifdef __cplusplus
}
#endif

#endif
