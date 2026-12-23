/* The loader's checks (spec 128 AC-4), made through WAMR's inspection of the loaded module, and for the declared
 * memory limits from the module's own bytes, before it is instantiated, so no export of a refused module has run. The declarations are
 * checked on the instance (wh_scene.c). */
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

enum { WASM_HEADER_BYTES = 8, MEMORY_SECTION = 5 };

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

const char* wh_later_import(wasm_module_t module, uint32_t abi) {
  if (abi >= 2U) {
    return NULL;
  }
  const int32_t count = wasm_runtime_get_import_count(module);
  for (int32_t i = 0; i < count; i++) {
    wasm_import_t import;
    memset(&import, 0, sizeof import);
    wasm_runtime_get_import_type(module, i, &import);
    if (strcmp(import.name, "layer_content") == 0 || strcmp(import.name, "layer_scroll") == 0 || strcmp(import.name, "layer_fade") == 0) {
      return import.name;
    }
  }
  return NULL;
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

/* An unsigned LEB128 of at most 32 bits at *at, which moves past it. False when it runs past len or is too long. */
static bool read_u32(const uint8_t* bytes, size_t len, size_t* at, uint32_t* out) {
  uint64_t value = 0;
  for (unsigned shift = 0; shift < 35U; shift += 7U) {
    if (*at >= len) {
      return false;
    }
    const uint8_t byte = bytes[(*at)++];
    value |= (uint64_t)(byte & 0x7FU) << shift;
    if ((byte & 0x80U) == 0U) {
      *out = (uint32_t)value;
      return value <= UINT32_MAX;
    }
  }
  return false;
}

static bool is_wasm(const uint8_t* bytes, size_t len) {
  static const uint8_t k_magic[WASM_HEADER_BYTES] = {0x00, 0x61, 0x73, 0x6D, 0x01, 0x00, 0x00, 0x00};
  return len >= WASM_HEADER_BYTES && memcmp(bytes, k_magic, WASM_HEADER_BYTES) == 0;
}

/* Whether the memory section of a .wasm declares a first memory with an initial size and a maximum that are both at
 * most WH_MAX_PAGES. Read from the bytes: WAMR's loader gives a default in place of "no maximum" and rewrites the
 * limits of a module that holds no memory.grow, so its inspection cannot tell (spec 130 AC-6). Every read is
 * bounded by len, and by the section's own end. */
static bool declared_memory_ok(const uint8_t* bytes, size_t len) {
  size_t at = WASM_HEADER_BYTES;
  while (at < len) {
    const uint8_t section = bytes[at++];
    uint32_t size = 0;
    if (!read_u32(bytes, len, &at, &size) || size > len - at) {
      return false;
    }
    if (section != MEMORY_SECTION) {
      at += size;
      continue;
    }
    const size_t end = at + size;
    uint32_t count = 0;
    uint32_t flags = 0;
    uint32_t initial = 0;
    uint32_t maximum = 0;
    /* Flags 1: a maximum follows. 0 is no maximum; any other is a shared or 64-bit memory, which the ABI excludes. */
    return read_u32(bytes, end, &at, &count) && count >= 1U && read_u32(bytes, end, &at, &flags) && flags == 1U &&
           read_u32(bytes, end, &at, &initial) && read_u32(bytes, end, &at, &maximum) && initial <= WH_MAX_PAGES && maximum <= WH_MAX_PAGES;
  }
  return false; /* no memory of its own */
}

wh_error_t wh_check_module(wasm_module_t module, const uint8_t* bytes, size_t len) {
  if (!imports_ok(module)) {
    return WH_ERR_IMPORT;
  }
  if (!exports_ok(module)) {
    return WH_ERR_EXPORT;
  }
  if (wh_has_start(module)) {
    return WH_ERR_START;
  }
  /* An AOT file has no memory section to read: the build checked the .wasm it was made from before compiling it
   * (firmware/scripts/wasm/), and the inspection below stays as a second bound. */
  if (is_wasm(bytes, len) && !declared_memory_ok(bytes, len)) {
    return WH_ERR_MEMORY;
  }
  return wh_initial_memory_bytes(module) > (uint64_t)WH_MAX_PAGES * WH_PAGE_BYTES ? WH_ERR_MEMORY : WH_OK;
}
