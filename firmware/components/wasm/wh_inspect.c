/* The facts of AC-4 WAMR's embedding API does not give: whether a loaded module has a start function, which
 * instantiation would run, and its initial memory in bytes (WAMR may hold it as one large page). Read from WAMR's own module structure, so
 * this file is compiled with exactly the definitions WAMR itself is compiled with (their layout depends on them). */
#include "wh_internal.h"

/* WAMR's internal headers are not ours to hold to our warnings. */
#pragma GCC diagnostic push
#pragma GCC diagnostic ignored "-Wunused-parameter"
#if WASM_ENABLE_INTERP != 0
#include "wasm.h"
#endif
#if WASM_ENABLE_AOT != 0
#include "aot_runtime.h"
#endif
#pragma GCC diagnostic pop

bool wh_has_start(wasm_module_t module) {
#if WASM_ENABLE_AOT != 0 && WASM_ENABLE_INTERP == 0
  return ((const AOTModule*)module)->start_func_index != (uint32_t)-1;
#else
  return ((const WASMModule*)module)->start_function != (uint32_t)-1;
#endif
}

uint64_t wh_initial_memory_bytes(wasm_module_t module) {
#if WASM_ENABLE_AOT != 0 && WASM_ENABLE_INTERP == 0
  const AOTModule* loaded = (const AOTModule*)module;
#else
  const WASMModule* loaded = (const WASMModule*)module;
#endif
  /* The exports require a memory and the imports refuse an imported one, so the first is the module's own. */
  return loaded->memory_count == 0U ? 0U : (uint64_t)loaded->memories[0].init_page_count * loaded->memories[0].num_bytes_per_page;
}
