#include "pc_pattern.h"

static const pc_rgb_t k_black = {0, 0, 0};
static const pc_rgb_t k_white = {255, 255, 255};
static const pc_rgb_t k_red = {255, 0, 0};
static const pc_rgb_t k_green = {0, 255, 0};
static const pc_rgb_t k_blue = {0, 0, 255};

typedef struct {
  int32_t left;
  int32_t top;
  int32_t width;
  int32_t height;
} rect_t;

static void rect(pc_fb_t* fb, rect_t r, pc_rgb_t color) {
  for (int32_t y = r.top; y < r.top + r.height; y++) {
    for (int32_t x = r.left; x < r.left + r.width; x++) {
      pc_fb_set(fb, x, y, color);
    }
  }
}

/* Red, green and blue ramps, each a sixteenth of the height, from 0 at the left to 255 at the right. */
static void ramps(pc_fb_t* fb) {
  const int32_t w = (int32_t)fb->width;
  const int32_t h = (int32_t)fb->height;
  const int32_t rows = h >= 16 ? h / 16 : 1;
  const int32_t top = (h - 3 * rows) / 2;
  const int32_t last = w - 3; /* the ramp spans the columns inside the border */
  if (last <= 0) {
    return;
  }
  for (int32_t i = 0; i <= last; i++) {
    const uint8_t v = (uint8_t)(i * 255 / last);
    rect(fb, (rect_t){1 + i, top, 1, rows}, (pc_rgb_t){v, 0, 0});
    rect(fb, (rect_t){1 + i, top + rows, 1, rows}, (pc_rgb_t){0, v, 0});
    rect(fb, (rect_t){1 + i, top + 2 * rows, 1, rows}, (pc_rgb_t){0, 0, v});
  }
}

void pc_pattern_draw(pc_fb_t* fb, uint64_t frame) {
  const int32_t w = (int32_t)fb->width;
  const int32_t h = (int32_t)fb->height;
  pc_fb_fill(fb, k_black);
  ramps(fb);

  const int32_t side = h / 8;
  rect(fb, (rect_t){1, 1, side, side}, k_red);
  rect(fb, (rect_t){w - 1 - side, 1, side, side}, k_green);
  rect(fb, (rect_t){1, h - 1 - side, side, side}, k_blue);
  rect(fb, (rect_t){w - 1 - side, h - 1 - side, side, side}, k_white);

  if (w > 2) { /* the moving line, one column further each frame */
    rect(fb, (rect_t){1 + (int32_t)(frame % (uint32_t)(w - 2)), 1, 1, h - 2}, k_white);
  }

  rect(fb, (rect_t){0, 0, w, 1}, k_white);
  rect(fb, (rect_t){0, h - 1, w, 1}, k_white);
  rect(fb, (rect_t){0, 0, 1, h}, k_white);
  rect(fb, (rect_t){w - 1, 0, 1, h}, k_white);
}
