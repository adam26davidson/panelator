/* The conformance run and the budget check (spec 128 AC-10): the suite's scenes in the conformance profile, a frame
 * hash printed per captured tick. Portable. */
#ifndef PANELATOR_WH_CONFORMANCE_H
#define PANELATOR_WH_CONFORMANCE_H

#include <stddef.h>
#include <stdint.h>

#include "wh_host.h"

#ifdef __cplusplus
extern "C" {
#endif

/* A scene file of the suite as firmware/scripts/gen_tables.py writes it. */
typedef struct {
  const char* name;
  uint32_t panel_width;
  uint32_t panel_height;
  int64_t start_unix_ms;
  int32_t utc_offset_s;
  const uint64_t* ticks; /* ascending */
  size_t tick_count;
  wh_scene_def_t def;
} wh_scene_table_t;

typedef void (*wh_print_t)(void* ctx, const char* line);

/* Runs each scene in its own off-screen frame, printing the frame lines, a placement line for each placement that
 * ends in error and then the conformance line. */
void wh_conformance_run(const wh_scene_table_t* scenes, size_t count, wh_print_t print, void* ctx);

/* Calls a module whose pn_update never returns once under budget_us and prints the budget line. */
void wh_budget_check(const uint8_t* module, size_t module_len, uint32_t budget_us, wh_print_t print, void* ctx);

/* Conformance-only module bytes, Wasm or AOT according to the host's mode. */
typedef struct {
  const uint8_t* data;
  size_t len;
} wh_check_module_t;

/* Off-screen spec 579 check. Rejections are random_u32 then draw_pixel for each declaration, in ABI declaration
 * order. Missing modules (NULL/zero length) fail, never skip. Prints eight cases and exactly one summary. */
void wh_declaration_check(const wh_check_module_t rejected[8], wh_check_module_t healthy, wh_print_t print, void* ctx);

/* Prints the placement line of one placement of a scene; tick -1 leaves the field out. */
void wh_print_placement(const wh_scene_table_t* table, const wh_scene_t* scene, size_t index, int64_t tick, wh_print_t print, void* ctx);

#ifdef __cplusplus
}
#endif

#endif
