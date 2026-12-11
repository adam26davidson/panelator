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

extern const fx_push_t fx_pushes[];
extern const size_t fx_push_count;
extern const fx_hello_t fx_hellos[];
extern const size_t fx_hello_count;

#endif
