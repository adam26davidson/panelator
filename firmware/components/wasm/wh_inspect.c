/* The one fact of AC-4 WAMR's embedding API does not give: whether a loaded module has a start function, which
 * instantiation would run. Read from WAMR's own module structure, so this file is compiled with exactly the
 * definitions WAMR itself is compiled with (their layout depends on them). */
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
