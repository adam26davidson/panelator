/* The rows gen_fixture_tables.py writes from schemas/product/fixtures/ (spec 224 AC-4). */
#ifndef PANELATOR_FIXTURE_TABLES_H
#define PANELATOR_FIXTURE_TABLES_H

#include <stddef.h>
#include <stdint.h>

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
} fx_hello_t;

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

/* An accepted auth: its twin's two texts, decoded. */
typedef struct {
  const char* file;
  const uint8_t* bytes;
  size_t length;
  uint8_t public_key[65];
  uint8_t signature[64];
} fx_auth_t;

/* A `time` message (spec 247 AC-2): accepted ones carry their twin's three values. */
typedef struct {
  const char* file;
  const uint8_t* bytes;
  size_t length;
  int accept;
  const char* error;
  long long unix_ms;
  const char* timezone;
  const char* rule;
} fx_time_t;

/* The tz offset vectors (spec 247 AC-5): a rule and the offset east of UTC in effect at each listed second. */
typedef struct {
  long long unix_s;
  int offset_s;
} fx_tz_offset_t;

typedef struct {
  const char* name; /* the zone, or the case's name */
  const char* rule;
  const fx_tz_offset_t* offsets;
  size_t count;
} fx_tz_case_t;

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
extern const fx_tz_case_t fx_tz_zones[];
extern const size_t fx_tz_zones_count;
extern const fx_tz_case_t fx_tz_rules[];
extern const size_t fx_tz_rules_count;
extern const char* const fx_tz_refused[];
extern const size_t fx_tz_refused_count;
extern const fx_auth_t fx_auths[];
extern const size_t fx_auth_count;

#endif
