/* The loader's checks (spec 128 AC-4), made through WAMR's inspection of the loaded module before it is
 * instantiated, so no export of a refused module has run. The declarations are checked on the instance
 * (wh_scene.c). */
#include <string.h>

#include "wh_internal.h"

static char kind_of(wasm_valkind_t kind) {
  if (kind == WASM_I32) {
    return 'i';
  }
  return kind == WASM_I64 ? 'I' : '?';
}

bool wh_signature_is(wasm_func_type_t type, const char* expected) {
  size_t at = 0;
  const uint32_t params = wasm_func_type_get_param_count(type);
  for (uint32_t i = 0; i < params; i++, at++) {
    if (expected[at] != kind_of(wasm_func_type_get_param_valkind(type, i))) {
      return false;
    }
  }
  if (expected[at++] != ':') {
    return false;
  }
  const uint32_t results = wasm_func_type_get_result_count(type);
  for (uint32_t i = 0; i < results; i++, at++) {
    if (expected[at] != kind_of(wasm_func_type_get_result_valkind(type, i))) {
      return false;
    }
  }
  return expected[at] == '\0';
}

static const struct {
  const char* name;
  const char* signature;
} k_exports[] = {
    {"pn_abi_version", ":i"}, {"pn_update_hz", ":i"}, {"pn_width", ":i"}, {"pn_height", ":i"}, {"pn_init", ":"}, {"pn_update", "I:"},
};
#define EXPORT_COUNT (sizeof k_exports / sizeof k_exports[0])

static bool imports_ok(wasm_module_t module) {
  const int32_t count = wasm_runtime_get_import_count(module);
  for (int32_t i = 0; i < count; i++) {
    wasm_import_t import;
    memset(&import, 0, sizeof import);
    wasm_runtime_get_import_type(module, i, &import);
    if (import.kind != WASM_IMPORT_EXPORT_KIND_FUNC || strcmp(import.module_name, "panelator") != 0 ||
        !wh_import_known(import.name, import.u.func_type)) {
      return false;
    }
  }
  return count >= 0;
}

static bool exports_ok(wasm_module_t module) {
  const int32_t count = wasm_runtime_get_export_count(module);
  /* Export names are unique, so the count and every name matching is the whole rule. */
  if (count != (int32_t)EXPORT_COUNT + 1) {
    return false;
  }
  for (int32_t i = 0; i < count; i++) {
    wasm_export_t found;
    memset(&found, 0, sizeof found);
    wasm_runtime_get_export_type(module, i, &found);
    bool ok = strcmp(found.name, "memory") == 0 && found.kind == WASM_IMPORT_EXPORT_KIND_MEMORY;
    for (size_t e = 0; e < EXPORT_COUNT && !ok; e++) {
      ok = strcmp(found.name, k_exports[e].name) == 0 && found.kind == WASM_IMPORT_EXPORT_KIND_FUNC &&
           wh_signature_is(found.u.func_type, k_exports[e].signature);
    }
    if (!ok) {
      return false;
    }
  }
  return true;
}

wh_error_t wh_check_module(wasm_module_t module) {
  if (!imports_ok(module)) {
    return WH_ERR_IMPORT;
  }
  if (!exports_ok(module)) {
    return WH_ERR_EXPORT;
  }
  if (wh_has_start(module)) {
    return WH_ERR_START;
  }
  return wh_initial_memory_bytes(module) > (uint64_t)WH_MAX_PAGES * WH_PAGE_BYTES ? WH_ERR_MEMORY : WH_OK;
}
