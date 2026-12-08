/* The one check of a string or buffer argument (docs/widget-abi.md "Imports", spec 116 AC-2). */
#ifndef PANELATOR_WH_RANGE_H
#define PANELATOR_WH_RANGE_H

#include <stdbool.h>
#include <stdint.h>

/* True when the n bytes at ptr lie inside a memory of size bytes: n >= 0 and ptr + n <= size, ptr read as unsigned,
 * the sum taken in 64 bits so it cannot wrap. */
static inline bool wh_range_ok(int32_t ptr, int32_t n, uint64_t size) {
  return n >= 0 && (uint64_t)(uint32_t)ptr + (uint64_t)(uint32_t)n <= size;
}

#endif
