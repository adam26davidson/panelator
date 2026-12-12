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

#ifdef __cplusplus
}
#endif

#endif
