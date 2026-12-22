#include "pc_text.h"

#include <stdbool.h>
#include <string.h>

const pc_font_t* pc_font(int32_t id) {
  return id >= 1 && id <= 4 ? &pc_fonts[id - 1] : NULL;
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

static const pc_glyph_t* find(const pc_font_t* font, uint32_t code, pc_glyph_t* uniform) {
  if (font->uniform_index != NULL) {
    uint32_t index = 0;
    if (code < 0xD800U) {
      index = code;
    } else if (code >= 0xF900U && code <= 0xFFFDU) {
      index = code - 0xF900U + 0xD800U;
    } else {
      return NULL;
    }
    const uint32_t entry = font->uniform_index[index];
    const uint8_t width = (entry & 1U) != 0U ? 16U : 8U;
    *uniform = (pc_glyph_t){.code = code, .offset = entry >> 1U, .advance = (int8_t)width, .width = width, .height = 16, .y_off = -2};
    return uniform;
  }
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

/* The glyph's set bits, clipped to the layer once: the rows and columns of the glyph that lie on it, then a store of
 * the colour for each set bit among them (spec 191 AC-16; the pixels are those pc_layer_pixel would set one by one). */
// NOLINTNEXTLINE(bugprone-easily-swappable-parameters): the ABI's argument order
static void draw_glyph(pc_layer_t* layer, const pc_font_t* font, const pc_glyph_t* glyph, int64_t pen, int64_t y, uint32_t color) {
  const int64_t left = pen + glyph->x_off;
  const int64_t top = y + (font->ascent - glyph->y_off - glyph->height);
  if (left >= (int64_t)layer->width || left + glyph->width <= 0 || top >= (int64_t)layer->height || top + glyph->height <= 0) {
    return;
  }
  const uint32_t first_column = left < 0 ? (uint32_t)-left : 0U;
  const uint32_t first_row = top < 0 ? (uint32_t)-top : 0U;
  const int64_t right_room = (int64_t)layer->width - left;
  const int64_t bottom_room = (int64_t)layer->height - top;
  const uint32_t end_column = right_room < glyph->width ? (uint32_t)right_room : glyph->width;
  const uint32_t end_row = bottom_room < glyph->height ? (uint32_t)bottom_room : glyph->height;
  const uint8_t bytes[PC_LAYER_BYTES_PER_LED] = {(uint8_t)(color >> 24U), (uint8_t)(color >> 16U), (uint8_t)(color >> 8U), (uint8_t)color};
  pc_layer_need_rows(layer, (uint32_t)(top + first_row), (uint32_t)(top + end_row));
  const size_t stride = ((size_t)glyph->width + 7U) / 8U;
  for (uint32_t row = first_row; row < end_row; row++) {
    const uint8_t* bits = font->bitmap + glyph->offset + row * stride;
    uint8_t* out = layer->pixels + ((size_t)(top + row) * layer->width + (size_t)(left + first_column)) * PC_LAYER_BYTES_PER_LED;
    for (uint32_t column = first_column; column < end_column; column++, out += PC_LAYER_BYTES_PER_LED) {
      if ((bits[column / 8U] & (0x80U >> (column % 8U))) != 0U) {
        memcpy(out, bytes, PC_LAYER_BYTES_PER_LED);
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
    pc_glyph_t uniform;
    const pc_glyph_t* glyph = used == 0U ? NULL : find(found, code, &uniform);
    if (glyph != NULL && layer != NULL) {
      draw_glyph(layer, found, glyph, (int64_t)x + advance, y, color);
    }
    advance += glyph == NULL ? found->box_width : glyph->advance;
    at += used == 0U ? 1U : used;
  }
  return advance > INT32_MAX ? INT32_MAX : (int32_t)advance;
}
