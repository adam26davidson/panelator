#include "pc_setup.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "pc_layer.h"
#include "pc_text.h"
#include "qrcodegen.h"

#define FONT_SMALL 1 /* Spleen 5x8 */
#define FONT_LARGE 2 /* Spleen 8x16 */
#define WHITE 0xFFFFFFFFU
#define BLACK 0x000000FFU
#define GREEN 0x00FF00FFU
#define QUIET_MODULES 4
#define PORTAL_TEXT_MAX 256U
#define TEXT_GAP 2 /* the columns between the QR code and the texts */

const char* pc_setup_name(pc_setup_screen_t screen) {
  static const char* const names[PC_SETUP_COUNT] = {"none", "portal", "code", "claimed", "reset"};
  return (unsigned)screen < (unsigned)PC_SETUP_COUNT ? names[screen] : "unknown";
}

pc_setup_screen_t pc_setup_choose(const pc_setup_inputs_t* inputs) {
  if (inputs == NULL || inputs->pattern) {
    return PC_SETUP_NONE;
  }
  if (inputs->button_held) {
    return PC_SETUP_RESET;
  }
  if (inputs->code_valid) {
    return PC_SETUP_CODE;
  }
  if (inputs->screen_running) {
    return PC_SETUP_NONE;
  }
  if (inputs->portal_running) {
    return PC_SETUP_PORTAL;
  }
  return inputs->claimed ? PC_SETUP_CLAIMED : PC_SETUP_NONE;
}

int pc_setup_portal_text(char* buf, size_t size, const char* name, const char* password) {
  if (buf == NULL || size == 0U) {
    return -1;
  }
  buf[0] = '\0';
  if (name == NULL || password == NULL) {
    return -1;
  }
  const int n = snprintf(buf, size, "WIFI:T:WPA;S:%s;P:%s;;", name, password);
  if (n < 0 || (size_t)n >= size) {
    buf[0] = '\0';
    return -1;
  }
  return n;
}

static size_t char_len(const char* text, size_t at, size_t len) {
  size_t n = 1;
  while (at + n < len && ((uint8_t)text[at + n] & 0xC0U) == 0x80U) {
    n++;
  }
  return n;
}

static int32_t advance(int32_t font, const char* text, size_t len) {
  return pc_text(NULL, font, 0, 0, (const uint8_t*)text, len, 0);
}

/* A text of one font in the columns x0 to x0 + width, from row y: broken at the width into lines, each centred in the
 * columns or at the left. A line that does not fit the layer's height is not drawn. Returns the rows the text takes;
 * with draw false nothing is drawn. */
// NOLINTNEXTLINE(bugprone-easily-swappable-parameters): a layout's coordinates
static int32_t place(pc_layer_t* layer, const char* text, int32_t font, int32_t x0, int32_t width, int32_t y, bool centre, bool draw) {
  const int32_t line_height = pc_font_height(font);
  const size_t len = strlen(text);
  int32_t rows = 0;
  size_t start = 0;
  while (start < len) {
    size_t end = start;
    while (end < len) {
      const size_t next = end + char_len(text, end, len);
      if (end > start && advance(font, text + start, next - start) > width) {
        break;
      }
      end = next;
    }
    const int32_t line_width = advance(font, text + start, end - start);
    const int32_t x = x0 + (centre && line_width < width ? (width - line_width) / 2 : 0);
    if (draw && y + rows >= 0 && y + rows + line_height <= (int32_t)layer->height) {
      (void)pc_text(layer, font, x, y + rows, (const uint8_t*)text + start, end - start, WHITE);
    }
    rows += line_height;
    start = end;
  }
  return rows;
}

/* 8x16 when the text fits the width on one line, else 5x8 broken at the width. */
static int32_t font_for(const char* text, int32_t width) {
  return advance(FONT_LARGE, text, strlen(text)) <= width ? FONT_LARGE : FONT_SMALL;
}

static int32_t centred_top(const pc_layer_t* layer, int32_t rows) {
  const int32_t room = (int32_t)layer->height - rows;
  return room > 0 ? room / 2 : 0;
}

static void draw_centred(pc_layer_t* layer, const char* text) {
  const int32_t width = (int32_t)layer->width;
  const int32_t font = font_for(text, width);
  const int32_t rows = place(layer, text, font, 0, width, 0, true, false);
  (void)place(layer, text, font, 0, width, centred_top(layer, rows), true, true);
}

static void draw_claimed(pc_layer_t* layer, const char* name) {
  const int32_t width = (int32_t)layer->width;
  const int32_t font = font_for(name, width);
  const int32_t side = pc_font_height(font);
  const int32_t rows = place(layer, name, font, 0, width, 0, true, false);
  const int32_t top = centred_top(layer, rows + side);
  (void)place(layer, name, font, 0, width, top, true, true);
  const int32_t x = width > side ? (width - side) / 2 : 0;
  const int32_t y = top + rows;
  /* Two segments in a square of the line height: down to the foot, then up to the right. */
  const int32_t foot_x = x + (side * 2) / 5;
  pc_layer_line(layer, x, y + side / 2, foot_x, y + side - 1, GREEN);
  pc_layer_line(layer, foot_x, y + side - 1, x + side - 1, y, GREEN);
}

static void draw_portal(pc_layer_t* layer, const pc_setup_content_t* content) {
  const int32_t width = (int32_t)layer->width;
  const int32_t height = (int32_t)layer->height;
  int32_t used = 0;
  char text[PORTAL_TEXT_MAX];
  uint8_t* buffers = malloc(2U * (size_t)qrcodegen_BUFFER_LEN_MAX);
  if (buffers != NULL && pc_setup_portal_text(text, sizeof text, content->name, content->password) > 0 &&
      qrcodegen_encodeText(text, buffers + qrcodegen_BUFFER_LEN_MAX, buffers, qrcodegen_Ecc_LOW, qrcodegen_VERSION_MIN,
                           qrcodegen_VERSION_MAX, qrcodegen_Mask_AUTO, true)) {
    const int32_t size = qrcodegen_getSize(buffers);
    const int32_t side = size + 2 * QUIET_MODULES;
    int32_t scale = 0;
    while (side * (scale + 1) <= height && side * (scale + 1) <= width) {
      scale++;
    }
    if (scale > 0) {
      const int32_t top = (height - side * scale) / 2;
      pc_layer_rect(layer, 0, top, side * scale, side * scale, WHITE, true);
      for (int32_t my = 0; my < size; my++) {
        for (int32_t mx = 0; mx < size; mx++) {
          if (qrcodegen_getModule(buffers, mx, my)) {
            pc_layer_rect(layer, (QUIET_MODULES + mx) * scale, top + (QUIET_MODULES + my) * scale, scale, scale, BLACK, true);
          }
        }
      }
      used = side * scale + TEXT_GAP;
    }
  }
  free(buffers);
  const int32_t room = width - used;
  const char* name = content->name != NULL ? content->name : "";
  const char* password = content->password != NULL ? content->password : "";
  if (room >= advance(FONT_SMALL, "0", 1)) {
    const int32_t rows =
        place(layer, name, FONT_SMALL, used, room, 0, false, false) + place(layer, password, FONT_SMALL, used, room, 0, false, false);
    const int32_t top = centred_top(layer, rows);
    const int32_t used_rows = place(layer, name, FONT_SMALL, used, room, top, false, true);
    (void)place(layer, password, FONT_SMALL, used, room, top + used_rows, false, true);
  }
}

static void draw_reset(pc_layer_t* layer, const pc_setup_content_t* content) {
  char text[32];
  if (content->reset_release) {
    (void)snprintf(text, sizeof text, "Release");
  } else {
    (void)snprintf(text, sizeof text, "Reset in %u", (unsigned)content->reset_seconds_left);
  }
  draw_centred(layer, text);
}

bool pc_setup_draw(pc_fb_t* fb, const pc_setup_content_t* content) {
  if (fb == NULL || fb->pixels == NULL || content == NULL || content->screen <= PC_SETUP_NONE || content->screen >= PC_SETUP_COUNT ||
      fb->width == 0U || fb->height == 0U || fb->width > PC_LAYER_MAX_SIDE || fb->height > PC_LAYER_MAX_SIDE) {
    return false;
  }
  const size_t leds = (size_t)fb->width * fb->height;
  uint8_t* pixels = malloc(leds * PC_LAYER_BYTES_PER_LED);
  if (pixels == NULL) {
    return false;
  }
  pc_layer_t layer = {.width = fb->width, .height = fb->height, .pixels = pixels};
  pc_layer_fill(&layer, BLACK);
  switch (content->screen) {
    case PC_SETUP_PORTAL:
      draw_portal(&layer, content);
      break;
    case PC_SETUP_CODE:
      draw_centred(&layer, content->code != NULL ? content->code : "");
      break;
    case PC_SETUP_CLAIMED:
      draw_claimed(&layer, content->name != NULL ? content->name : "");
      break;
    case PC_SETUP_RESET:
      draw_reset(&layer, content);
      break;
    case PC_SETUP_NONE:
    case PC_SETUP_COUNT:
    default:
      break;
  }
  pc_layer_materialize(&layer);
  for (size_t i = 0; i < leds; i++) {
    memcpy(fb->pixels + i * PC_FB_BYTES_PER_LED, pixels + i * PC_LAYER_BYTES_PER_LED, PC_FB_BYTES_PER_LED);
  }
  free(pixels);
  return true;
}
