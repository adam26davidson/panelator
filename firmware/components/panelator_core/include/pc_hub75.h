/* The present path's conversion of a framebuffer row pair into the HUB75 driver's bit planes (spec 191 AC-16). Portable.
 *
 * The driver (ESP32-HUB75-MatrixPanel-DMA 3.1.3, panel_hub75.cpp) sends one 16-bit word per column and clock: bits 0-2
 * are R1 G1 B1 of row y, bits 3-5 R2 G2 B2 of row y + rows/2, the others its address, latch and OE bits. Plane d of a
 * pair (d < depth) holds bit d of each colour after the driver's brightness table, at words[d * stride + x]. The
 * driver's own drawPixelRGB888 writes those bits one pixel and one plane at a time; this writes a whole pair from a
 * table that spreads a colour's bits over the planes, and leaves every other bit of each word as it was. */
#ifndef PANELATOR_PC_HUB75_H
#define PANELATOR_PC_HUB75_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* The planes this conversion handles: the colour depth may be at most this. */
#define PC_HUB75_MAX_DEPTH 8U

/* For each 8-bit colour: its brightness-table value with bit d at bit 8 * d (planes 0-3 in lo, 4-7 in hi). */
typedef struct {
  uint32_t lo[256];
  uint32_t hi[256];
} pc_hub75_spread_t;

/* Builds the spread table from the driver's brightness table (256 entries, each below 1 << depth). False when depth is
 * 0 or over PC_HUB75_MAX_DEPTH, or an entry does not fit it. */
bool pc_hub75_spread(pc_hub75_spread_t* table, const uint16_t* lum, uint32_t depth);

typedef struct {
  uint16_t* words; /* the pair's planes: plane d at words + d * stride */
  size_t stride;   /* words per plane, at least width */
  uint32_t width;  /* columns */
  uint32_t depth;  /* planes written, at most PC_HUB75_MAX_DEPTH */
} pc_hub75_pair_t;

/* Writes the colour bits of the pair from top (row y) and bottom (row y + rows/2), each width RGB bytes. */
void pc_hub75_write_pair(const pc_hub75_pair_t* pair, const uint8_t* top, const uint8_t* bottom, const pc_hub75_spread_t* table);

/* Whether the pair's colour bits are what pc_hub75_write_pair would write: the check against the driver's own path. */
bool pc_hub75_pair_matches(const pc_hub75_pair_t* pair, const uint8_t* top, const uint8_t* bottom, const pc_hub75_spread_t* table);

#ifdef __cplusplus
}
#endif

#endif
