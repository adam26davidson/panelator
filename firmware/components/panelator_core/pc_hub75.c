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

/* Two of the driver's 16-bit words read and written as one: may_alias, since the buffer is the driver's uint16_t array. */
typedef uint32_t __attribute__((may_alias, aligned(4))) word_pair_t;

/* Two columns' words of one plane share a 32-bit word (the first in the low half): they are written with one load and
 * one store when the words are 4-byte aligned and the stride is even. */
static bool word_pairs(const pc_hub75_pair_t* pair) {
  return ((uintptr_t)pair->words % 4U) == 0U && (pair->stride % 2U) == 0U;
}

/* Plane d's two columns from their spread bits: column x's six bits in the low half, column x + 1's in the high. */
#define PLANE_PAIR(bits_a, bits_b, shift) ((((bits_a) >> (shift)) & COLOUR_BITS) | ((((bits_b) >> (shift)) & COLOUR_BITS) << 16U))
#define KEEP_PAIR (~(COLOUR_BITS | (COLOUR_BITS << 16U)))

/* The word-pair path at the full depth of 8, the panel's (spec 191 AC-16): the eight planes written out with constant
 * shifts, so that each plane's bits are one extract instead of a shift by a count and a branch on the plane. */
static void write_pairs_depth8(const pc_hub75_pair_t* pair, const uint8_t* top, const uint8_t* bottom, const pc_hub75_spread_t* table) {
  const size_t s = pair->stride / 2U;
  for (uint32_t x = 0; x + 1U < pair->width; x += 2U, top += 6, bottom += 6) {
    const spread_t a = spread_pixel(table, top, bottom);
    const spread_t b = spread_pixel(table, top + 3, bottom + 3);
    word_pair_t* w = (word_pair_t*)(pair->words + x);
    w[0] = (w[0] & KEEP_PAIR) | PLANE_PAIR(a.lo, b.lo, 0U);
    w[s] = (w[s] & KEEP_PAIR) | PLANE_PAIR(a.lo, b.lo, 8U);
    w[2U * s] = (w[2U * s] & KEEP_PAIR) | PLANE_PAIR(a.lo, b.lo, 16U);
    w[3U * s] = (w[3U * s] & KEEP_PAIR) | PLANE_PAIR(a.lo, b.lo, 24U);
    w[4U * s] = (w[4U * s] & KEEP_PAIR) | PLANE_PAIR(a.hi, b.hi, 0U);
    w[5U * s] = (w[5U * s] & KEEP_PAIR) | PLANE_PAIR(a.hi, b.hi, 8U);
    w[6U * s] = (w[6U * s] & KEEP_PAIR) | PLANE_PAIR(a.hi, b.hi, 16U);
    w[7U * s] = (w[7U * s] & KEEP_PAIR) | PLANE_PAIR(a.hi, b.hi, 24U);
  }
}

void pc_hub75_write_pair(const pc_hub75_pair_t* pair, const uint8_t* top, const uint8_t* bottom, const pc_hub75_spread_t* table) {
  const uint32_t depth = pair->depth > PC_HUB75_MAX_DEPTH ? PC_HUB75_MAX_DEPTH : pair->depth;
  uint32_t x = 0;
  if (word_pairs(pair) && depth == PC_HUB75_MAX_DEPTH) {
    write_pairs_depth8(pair, top, bottom, table);
    x = pair->width & ~1U;
    top += (size_t)x * 3U;
    bottom += (size_t)x * 3U;
  } else if (word_pairs(pair)) {
    const size_t stride32 = pair->stride / 2U;
    for (; x + 1U < pair->width; x += 2U, top += 6, bottom += 6) {
      const spread_t first = spread_pixel(table, top, bottom);
      const spread_t second = spread_pixel(table, top + 3, bottom + 3);
      word_pair_t* word = (word_pair_t*)(pair->words + x);
      for (uint32_t d = 0; d < depth; d++, word += stride32) {
        *word = (*word & KEEP_PAIR) | plane_bits(first, d) | ((uint32_t)plane_bits(second, d) << 16U);
      }
    }
  }
  for (; x < pair->width; x++, top += 3, bottom += 3) {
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
