/* The rows gen_fixture_tables.py writes from schemas/product/fixtures/ (spec 224 AC-4). */
#ifndef PANELATOR_FIXTURE_TABLES_H
#define PANELATOR_FIXTURE_TABLES_H

#include <stddef.h>
#include <stdint.h>

#include "pc_cbor_msg.h"

typedef struct {
  const char* id;
  const char* ns;
  const char* name;
  const char* version;
  int x, y, width, height, z;
  const char* config;
} fx_placement_t;

typedef struct {
  const char* file;
  const uint8_t* bytes;
  size_t length;
  int accept;
  const char* error;
  int panel_width, panel_height;
  size_t count;
  const fx_placement_t* placements;
} fx_push_t;

typedef struct {
  const char* file;
  const uint8_t* bytes;
  size_t length;
  const char* version;
  int width, height;
  int has_assets;
  pc_asset_inventory_t assets;
} fx_hello_t;

typedef struct {
  const char* file;
  const uint8_t* bytes;
  size_t length;
  int accept;
  const char* error;
  const char* type;
  const char* name;
  uint32_t width, height, frames, asset_bytes;
  uint8_t sha256[32];
  uint32_t offset;
  const uint8_t* data;
  size_t data_length;
  const char* const* names;
  size_t count;
} fx_asset_t;

typedef struct {
  const char* file;
  const uint8_t* bytes;
  size_t length;
  const char* name;
  const char* result;
} fx_asset_result_t;

/* The backend messages spec 232 added: accepted ones carry their twin's values. */
typedef struct {
  const char* file;
  const uint8_t* bytes;
  size_t length;
  int accept;
  const char* error;
  const char* type; /* the twin's type member; "" for a rejected one */
  uint8_t nonce[32];
  const char* code;
  const char* name;
} fx_backend_t;

/* The time message (spec 247 AC-2): an accepted one carries its twin's three values. */
typedef struct {
  const char* file;
  const uint8_t* bytes;
  size_t length;
  int accept;
  const char* error;
  uint64_t unix_ms;
  const char* timezone;
  const char* rule;
} fx_time_t;

/* A zone or a rule of tz-offsets.json (spec 247 AC-5) with its offsets at listed UTC seconds. */
typedef struct {
  int64_t unix_s;
  int32_t offset_s;
} fx_tz_point_t;

typedef struct {
  const char* kind; /* "zone" or "rule" */
  const char* name;
  const char* rule;
  const fx_tz_point_t* points;
  size_t count;
} fx_tz_case_t;

/* An accepted auth: its twin's two texts, decoded. */
typedef struct {
  const char* file;
  const uint8_t* bytes;
  size_t length;
  uint8_t public_key[65];
  uint8_t signature[64];
} fx_auth_t;

/* A case of sdk/conformance/screen-scene/vectors.json (spec 242): one screen's push, a module table and the scene
 * that the board's mapping must give. */
typedef struct {
  const char* ns;
  const char* name;
  const char* version;
  const char* module;
} fx_scene_row_t;

typedef struct {
  const char* module;
  int x, y, width, height, z, opacity;
  const char* config; /* the config's bytes */
  size_t config_len;
} fx_scene_placement_t;

typedef struct {
  const char* name;
  const char* file; /* config-push-<stem>.cbor */
  const fx_scene_row_t* rows;
  size_t row_count;
  int panel_width, panel_height;
  const fx_scene_placement_t* placements; /* those with a row, in the screen's order */
  size_t placement_count;
  const char* const* missing; /* the ids of those without */
  size_t missing_count;
} fx_scene_case_t;

extern const fx_scene_case_t fx_scene_cases[];
extern const size_t fx_scene_case_count;
extern const fx_push_t fx_pushes[];
extern const size_t fx_push_count;
extern const fx_hello_t fx_hellos[];
extern const size_t fx_hello_count;
extern const fx_backend_t fx_backends[];
extern const size_t fx_backend_count;
extern const fx_time_t fx_times[];
extern const size_t fx_time_count;
extern const fx_tz_case_t fx_tz_cases[];
extern const size_t fx_tz_case_count;
extern const char* const fx_tz_refused[];
extern const size_t fx_tz_refused_count;
extern const fx_asset_t fx_assets[];
extern const size_t fx_asset_count;
extern const fx_asset_result_t fx_asset_results[];
extern const size_t fx_asset_result_count;
extern const fx_auth_t fx_auths[];
extern const size_t fx_auth_count;

#endif
