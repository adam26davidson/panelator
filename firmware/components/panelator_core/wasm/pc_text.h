/* Text in the host fonts of widget ABI 0.2 ("Fonts and text"). The glyph tables are generated at build time from the
 * conformance suite's BDF files (firmware/scripts/gen_fonts.py). Portable: no ESP-IDF and no WAMR header. */
#ifndef PANELATOR_PC_TEXT_H
#define PANELATOR_PC_TEXT_H

#include <stddef.h>
#include <stdint.h>

#include "pc_layer.h"

#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
  uint32_t code;
  uint32_t offset; /* of the first bitmap byte; each row is (width + 7) / 8 bytes, most significant bit first */
  int8_t advance;
  uint8_t width;
  uint8_t height;
  int8_t x_off;
  int8_t y_off;
} pc_glyph_t;

typedef struct {
  const pc_glyph_t* glyphs; /* ascending code */
  size_t count;
  const uint8_t* bitmap;
  int32_t height;    /* the cell height */
  int32_t box_width; /* the advance of a missing glyph */
  int32_t ascent;
  const uint32_t* uniform_index; /* Unifont only: offset << 1 | (width == 16), indexed by its two code ranges */
} pc_font_t;

/* Font ids 1 and 2 (Spleen), 3 (Unifont), 4 (Unscii-8); defined by the generated file. */
extern const pc_font_t pc_fonts[4];

/* NULL for an unknown id. */
const pc_font_t* pc_font(int32_t id);

/* The advance of the string; with a layer, draws it with its first cell's top-left at (x, y). -1 for an unknown
 * font. text may be NULL when len is 0. */
int32_t pc_text(pc_layer_t* layer, int32_t font, int32_t x, int32_t y, const uint8_t* text, size_t len, uint32_t color);
/* font_height: the cell height, or -1. */
int32_t pc_font_height(int32_t font);

#ifdef __cplusplus
}
#endif

#endif
