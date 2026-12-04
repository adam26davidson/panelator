/* The full RGB framebuffer content draws into (spec 123 AC-7): 3 bytes a LED (red, green, blue), row-major from the
 * top-left LED. Portable: no ESP-IDF header. */
#ifndef PANELATOR_PC_FB_H
#define PANELATOR_PC_FB_H

#include <stdbool.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define PC_FB_BYTES_PER_LED 3U

typedef struct {
  uint8_t r;
  uint8_t g;
  uint8_t b;
} pc_rgb_t;

typedef struct {
  uint32_t width;
  uint32_t height;
  uint8_t* pixels; /* width * height * 3 bytes */
} pc_fb_t;

/* Allocates a black framebuffer; false (and pixels NULL) for a size of 0, one over PC_FB_MAX_LEDS or no memory. */
bool pc_fb_alloc(pc_fb_t* fb, uint32_t width, uint32_t height);
void pc_fb_free(pc_fb_t* fb);

void pc_fb_fill(pc_fb_t* fb, pc_rgb_t color);
/* A coordinate outside the framebuffer is ignored, never written. */
void pc_fb_set(pc_fb_t* fb, int32_t x, int32_t y, pc_rgb_t color);
/* Black outside the framebuffer. */
pc_rgb_t pc_fb_get(const pc_fb_t* fb, int32_t x, int32_t y);

#ifdef __cplusplus
}
#endif

#endif
