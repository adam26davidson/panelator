/* The bound on a config's nesting (docs/widget-abi.md, "Config"). Portable. */
#ifndef PANELATOR_PC_CONFIG_DEPTH_H
#define PANELATOR_PC_CONFIG_DEPTH_H

#include <stdbool.h>
#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

/* The most objects and arrays on a path from a config's root object, the root included. */
#define PC_CONFIG_MAX_DEPTH 64U

/* Whether the JSON text of length bytes (no terminator) nests deeper than PC_CONFIG_MAX_DEPTH. Braces and brackets in
 * strings are no containers. Stops at the first container past the bound. It checks neither syntax nor the canonical
 * form. NULL with length 0 is not too deep. */
bool pc_config_too_deep(const char* text, size_t length);

#ifdef __cplusplus
}
#endif

#endif
