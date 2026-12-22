/* Shared by the widget host's sources only. */
#ifndef PANELATOR_WH_INTERNAL_H
#define PANELATOR_WH_INTERNAL_H

#include <stdatomic.h>

#include "wasm_export.h"
#include "wh_host.h"

/* The state a module's imports act on. */
typedef struct {
  pc_layer_t layer; /* the content pixels a call draws into */
  uint32_t window_width;
  uint32_t window_height;
  uint32_t abi;
  uint64_t tick;
  pc_motion_t motion;
  /* A resized call owns a fresh pair until it commits or aborts. */
  bool resized;
  uint8_t* resized_scratch;
  const pc_asset_t* assets;
  size_t asset_count;
  const char* config;
  size_t config_len;
  bool conformance;
  int64_t unix_ms;      /* conformance only */
  int32_t utc_offset_s; /* conformance only */
  uint32_t random;      /* the xorshift32 state, conformance only */
  /* During a call, until its first drawing import: the layer as composed, which layer.pixels does not yet hold. */
  const uint8_t* stale_from;
  /* While stale_from is set: whether image imports have drawn, into area only, so far, without the copy (spec 191
   * AC-16). The copy is then made of the pixels outside area alone, when another drawing needs it or the call returns. */
  bool deferred;
  pc_layer_area_t area;
  uint64_t copy_us;                 /* what copying it took, during the current call (spec 191 AC-16) */
  uint64_t host_us[WH_HOST_GROUPS]; /* time inside the imports of each group during the current call (spec 191 AC-16) */
} wh_call_state_t;

const wh_platform_t* wh_platform(void);
bool wh_register_imports(void);
/* After a call returned in time: completes a copy the call's image imports deferred (spec 191 AC-16). */
void wh_finish_layer(wh_call_state_t* state);
/* Whether an import of this name and function type is in the import table. */
bool wh_import_known(const char* name, wasm_func_type_t type);
/* First 0.2 import, if a module declaring an earlier version uses one. */
const char* wh_later_import(wasm_module_t module, uint32_t abi);

/* The signature of a function as one character per parameter, then ":" and the results: i32 is i, i64 is I. */
bool wh_signature_is(wasm_func_type_t type, const char* expected);

/* The static checks of a loaded module: imports, exports, no start function and the memory's limits. bytes are the
 * bytes it was loaded from as they were given to the host (WAMR's loader writes into its own copy). */
wh_error_t wh_check_module(wasm_module_t module, const uint8_t* bytes, size_t len);
/* The size of its memory at the start, in bytes. */
uint64_t wh_initial_memory_bytes(wasm_module_t module);
/* Whether the module has a start function. */
bool wh_has_start(wasm_module_t module);

#endif
