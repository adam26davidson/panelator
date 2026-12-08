#include "pc_text.h"

#include <stdbool.h>

const pc_font_t* pc_font(int32_t id) {
  return id == 1 || id == 2 ? &pc_fonts[id - 1] : NULL;
}

int32_t pc_font_height(int32_t font) {
  const pc_font_t* found = pc_font(font);
  return found == NULL ? -1 : found->height;
}

/* One code point of well-formed UTF-8 (RFC 3629) at text; returns its length, or 0 when the byte does not start a
 * well-formed sequence. */
static size_t decode(const uint8_t* text, size_t len, uint32_t* code) {
  const uint8_t first = text[0];
  size_t need = 0;
  uint32_t value = 0;
  uint32_t least = 0;
  if (first < 0x80U) {
    *code = first;
    return 1;
  }
  if (first >= 0xC2U && first <= 0xDFU) {
    need = 2;
    value = first & 0x1FU;
    least = 0x80U;
  } else if (first >= 0xE0U && first <= 0xEFU) {
    need = 3;
    value = first & 0x0FU;
    least = 0x800U;
  } else if (first >= 0xF0U && first <= 0xF4U) {
    need = 4;
    value = first & 0x07U;
    least = 0x10000U;
  } else {
    return 0;
  }
  if (len < need) {
    return 0;
  }
  for (size_t i = 1; i < need; i++) {
    if ((text[i] & 0xC0U) != 0x80U) {
      return 0;
    }
    value = (value << 6U) | (text[i] & 0x3FU);
  }
  if (value < least || value > 0x10FFFFU || (value >= 0xD800U && value <= 0xDFFFU)) {
    return 0;
  }
  *code = value;
  return need;
}

static const pc_glyph_t* find(const pc_font_t* font, uint32_t code) {
  size_t low = 0;
  size_t high = font->count;
  while (low < high) {
    const size_t mid = low + (high - low) / 2U;
    if (font->glyphs[mid].code < code) {
      low = mid + 1U;
    } else {
      high = mid;
    }
  }
  return low < font->count && font->glyphs[low].code == code ? &font->glyphs[low] : NULL;
}

// NOLINTNEXTLINE(bugprone-easily-swappable-parameters): the ABI's argument order
static void draw_glyph(pc_layer_t* layer, const pc_font_t* font, const pc_glyph_t* glyph, int64_t pen, int64_t y, uint32_t color) {
  const int64_t left = pen + glyph->x_off;
  const int64_t top = y + (font->ascent - glyph->y_off - glyph->height);
  if (left >= (int64_t)layer->width || left + glyph->width <= 0 || top >= (int64_t)layer->height || top + glyph->height <= 0) {
    return;
  }
  const size_t stride = ((size_t)glyph->width + 7U) / 8U;
  for (uint32_t row = 0; row < glyph->height; row++) {
    const uint8_t* bits = font->bitmap + glyph->offset + row * stride;
    for (uint32_t column = 0; column < glyph->width; column++) {
      if ((bits[column / 8U] & (0x80U >> (column % 8U))) != 0U) {
        pc_layer_pixel(layer, left + column, top + row, color);
      }
    }
  }
}

// NOLINTNEXTLINE(bugprone-easily-swappable-parameters): the ABI's argument order
int32_t pc_text(pc_layer_t* layer, int32_t font, int32_t x, int32_t y, const uint8_t* text, size_t len, uint32_t color) {
  const pc_font_t* found = pc_font(font);
  if (found == NULL) {
    return -1;
  }
  int64_t advance = 0;
  size_t at = 0;
  while (at < len) {
    uint32_t code = 0;
    const size_t used = decode(text + at, len - at, &code);
    const pc_glyph_t* glyph = used == 0U ? NULL : find(found, code);
    if (glyph != NULL && layer != NULL) {
      draw_glyph(layer, found, glyph, (int64_t)x + advance, y, color);
    }
    advance += glyph == NULL ? found->box_width : glyph->advance;
    at += used == 0U ? 1U : used;
  }
  return advance > INT32_MAX ? INT32_MAX : (int32_t)advance;
}
