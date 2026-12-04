#include "pc_fb.h"

#include <stddef.h>
#include <stdlib.h>
#include <string.h>

#include "pc_panel.h"

static size_t led_count(const pc_fb_t* fb) {
  return (size_t)fb->width * fb->height;
}

bool pc_fb_alloc(pc_fb_t* fb, uint32_t width, uint32_t height) {
  fb->width = 0U;
  fb->height = 0U;
  fb->pixels = NULL;
  if (width == 0U || height == 0U || width > PC_FB_MAX_LEDS / height) {
    return false;
  }
  fb->pixels = (uint8_t*)calloc((size_t)width * height, PC_FB_BYTES_PER_LED);
  if (fb->pixels == NULL) {
    return false;
  }
  fb->width = width;
  fb->height = height;
  return true;
}

void pc_fb_free(pc_fb_t* fb) {
  free(fb->pixels);
  fb->pixels = NULL;
  fb->width = 0U;
  fb->height = 0U;
}

static bool inside(const pc_fb_t* fb, int32_t x, int32_t y) {
  return x >= 0 && y >= 0 && (uint32_t)x < fb->width && (uint32_t)y < fb->height;
}

static size_t offset(const pc_fb_t* fb, int32_t x, int32_t y) {
  return ((size_t)y * fb->width + (size_t)x) * PC_FB_BYTES_PER_LED;
}

void pc_fb_fill(pc_fb_t* fb, pc_rgb_t color) {
  if (color.r == color.g && color.g == color.b) {
    memset(fb->pixels, color.r, led_count(fb) * PC_FB_BYTES_PER_LED);
    return;
  }
  uint8_t* p = fb->pixels;
  for (size_t i = 0; i < led_count(fb); i++) {
    *p++ = color.r;
    *p++ = color.g;
    *p++ = color.b;
  }
}

void pc_fb_set(pc_fb_t* fb, int32_t x, int32_t y, pc_rgb_t color) {
  if (!inside(fb, x, y)) {
    return;
  }
  uint8_t* p = &fb->pixels[offset(fb, x, y)];
  p[0] = color.r;
  p[1] = color.g;
  p[2] = color.b;
}

pc_rgb_t pc_fb_get(const pc_fb_t* fb, int32_t x, int32_t y) {
  pc_rgb_t color = {0, 0, 0};
  if (inside(fb, x, y)) {
    const uint8_t* p = &fb->pixels[offset(fb, x, y)];
    color.r = p[0];
    color.g = p[1];
    color.b = p[2];
  }
  return color;
}
