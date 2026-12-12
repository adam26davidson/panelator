/* What the build embeds (spec 128 AC-6, AC-9), written by firmware/scripts/gen_tables.py into the build directory. */
#ifndef PANELATOR_PN_TABLES_H
#define PANELATOR_PN_TABLES_H

#include <stddef.h>
#include <stdint.h>

#include "wh_conformance.h"
#include "wh_screen.h"

extern const wh_scene_table_t pn_conformance_scenes[];
extern const size_t pn_conformance_count;
extern const wh_scene_table_t pn_live_scene;

/* The widgets the image holds, from their manifests (spec 224 AC-8). */
extern const wh_builtin_t pn_builtins[];
extern const size_t pn_builtin_count;

/* The embedded modules by name. */
typedef struct {
  const char* name;
  const uint8_t* data;
  size_t len;
  const char* sha256; /* 64 hex digits: of the .wasm the module was built from (spec 191 AC-4) */
} pn_blob_t;
extern const pn_blob_t pn_modules[];
extern const size_t pn_module_count;

#endif
