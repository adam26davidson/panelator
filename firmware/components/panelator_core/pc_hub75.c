#include "pc_hub75.h"

/* The six colour bits of a word: R1 G1 B1 R2 G2 B2. */
#define COLOUR_BITS 0x3FU

bool pc_hub75_spread(pc_hub75_spread_t* table, const uint16_t* lum, uint32_t depth) {
  if (depth == 0U || depth > PC_HUB75_MAX_DEPTH) {
    return false;
  }
  for (uint32_t v = 0; v < 256U; v++) {
    const uint32_t value = lum[v];
    if (value >= (1U << depth)) {
      return false;
    }
    uint32_t lo = 0;
    uint32_t hi = 0;
    for (uint32_t d = 0; d < 4U; d++) {
      lo |= ((value >> d) & 1U) << (8U * d);
      hi |= ((value >> (d + 4U)) & 1U) << (8U * d);
    }
    table->lo[v] = lo;
    table->hi[v] = hi;
  }
  return true;
}

typedef struct {
  uint32_t lo;
  uint32_t hi;
} spread_t;

/* The pair's six bits of column x for planes 0-3 (lo) and 4-7 (hi), one byte a plane. */
static inline spread_t spread_pixel(const pc_hub75_spread_t* t, const uint8_t* top, const uint8_t* bottom) {
  spread_t out;
  out.lo = t->lo[top[0]] | (t->lo[top[1]] << 1U) | (t->lo[top[2]] << 2U) | (t->lo[bottom[0]] << 3U) | (t->lo[bottom[1]] << 4U) |
           (t->lo[bottom[2]] << 5U);
  out.hi = t->hi[top[0]] | (t->hi[top[1]] << 1U) | (t->hi[top[2]] << 2U) | (t->hi[bottom[0]] << 3U) | (t->hi[bottom[1]] << 4U) |
           (t->hi[bottom[2]] << 5U);
  return out;
}

static inline uint16_t plane_bits(spread_t bits, uint32_t d) {
  return (uint16_t)(((d < 4U ? bits.lo >> (8U * d) : bits.hi >> (8U * (d - 4U)))) & COLOUR_BITS);
}

void pc_hub75_write_pair(const pc_hub75_pair_t* pair, const uint8_t* top, const uint8_t* bottom, const pc_hub75_spread_t* table) {
  const uint32_t depth = pair->depth > PC_HUB75_MAX_DEPTH ? PC_HUB75_MAX_DEPTH : pair->depth;
  for (uint32_t x = 0; x < pair->width; x++, top += 3, bottom += 3) {
    const spread_t bits = spread_pixel(table, top, bottom);
    uint16_t* word = pair->words + x;
    for (uint32_t d = 0; d < depth; d++, word += pair->stride) {
      *word = (uint16_t)((*word & (uint16_t)~COLOUR_BITS) | plane_bits(bits, d));
    }
  }
}

bool pc_hub75_pair_matches(const pc_hub75_pair_t* pair, const uint8_t* top, const uint8_t* bottom, const pc_hub75_spread_t* table) {
  const uint32_t depth = pair->depth > PC_HUB75_MAX_DEPTH ? PC_HUB75_MAX_DEPTH : pair->depth;
  for (uint32_t x = 0; x < pair->width; x++, top += 3, bottom += 3) {
    const spread_t bits = spread_pixel(table, top, bottom);
    const uint16_t* word = pair->words + x;
    for (uint32_t d = 0; d < depth; d++, word += pair->stride) {
      if ((*word & COLOUR_BITS) != plane_bits(bits, d)) {
        return false;
      }
    }
  }
  return true;
}
