/* A placement's layer and the drawing rules of widget ABI 0.1 ("The layer and the drawing rules", "Assets"). These
 * are the calls a module's arguments reach: any i32 is legal, every write is inside the layer and a call's cost is
 * bounded by the layer's size. Portable: no ESP-IDF and no WAMR header. */
#ifndef PANELATOR_PC_LAYER_H
#define PANELATOR_PC_LAYER_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define PC_LAYER_BYTES_PER_LED 4U
#define PC_LAYER_MAX_SIDE 4096U

typedef struct {
  uint32_t width;  /* 1 to PC_LAYER_MAX_SIDE */
  uint32_t height; /* 1 to PC_LAYER_MAX_SIDE */
  uint8_t* pixels; /* width * height * 4 bytes: red, green, blue, alpha */
  /* When lit_known, every pixel outside rows lit_y0 to lit_y1 (the end excluded) has alpha 0, so the compositor need
   * not read them (spec 191 AC-16). A fill makes it known; each later write of a colour with alpha above 0 widens the
   * rows. Zero-initialised, nothing is known. A copy into the layer from elsewhere (pc_layer_copy_outside, a block
   * copy) is the caller's to account for. */
  bool lit_known;
  uint32_t lit_y0;
  uint32_t lit_y1;
} pc_layer_t;

/* Widens the layer's lit rows by rows y0 to y1 (the end excluded) when color's alpha is above 0. */
void pc_layer_lit(pc_layer_t* layer, uint32_t y0, uint32_t y1, uint32_t color);

/* Frames of raw RGB, rows top to bottom, one after another. */
typedef struct {
  const char* name;
  const uint8_t* rgb; /* width * height * frames * 3 bytes */
  uint32_t width;
  uint32_t height;
  uint32_t frames;
} pc_asset_t;

size_t pc_layer_bytes(const pc_layer_t* layer);

/* A colour is 0xRRGGBBAA; a draw call sets the pixels it covers, alpha included. */
void pc_layer_fill(pc_layer_t* layer, uint32_t color);
void pc_layer_pixel(pc_layer_t* layer, int64_t x, int64_t y, uint32_t color);
void pc_layer_line(pc_layer_t* layer, int32_t x0, int32_t y0, int32_t x1, int32_t y1, uint32_t color);
void pc_layer_rect(pc_layer_t* layer, int32_t x, int32_t y, int32_t w, int32_t h, uint32_t color, bool filled);
void pc_layer_circle(pc_layer_t* layer, int32_t cx, int32_t cy, int32_t r, uint32_t color, bool filled);

/* The asset of this name (name_len bytes, not terminated), or NULL. */
const pc_asset_t* pc_asset_find(const pc_asset_t* assets, size_t count, const uint8_t* name, size_t name_len);

/* draw_image: 0 when drawn, -1 for no asset (NULL), -2 for a frame that does not exist. */
int32_t pc_layer_image(pc_layer_t* layer, const pc_asset_t* asset, int32_t frame, int32_t x, int32_t y);

/* A rectangle of a layer's pixels: columns x0 to x1 and rows y0 to y1, the ends excluded. */
typedef struct {
  uint32_t x0;
  uint32_t y0;
  uint32_t x1;
  uint32_t y1;
} pc_layer_area_t;

/* The pixels pc_layer_image with these arguments writes: true with *area set when it writes any, false when it writes
 * none (no asset, no such frame, or nothing of the image on the layer). */
bool pc_layer_image_area(const pc_layer_t* layer, const pc_asset_t* asset, int32_t frame, int32_t x, int32_t y, pc_layer_area_t* area);
/* Grows *into by add when the two together are one rectangle (the same rows and touching or overlapping columns, or
 * the reverse, or one holding the other); false, leaving *into, when they are not. */
bool pc_layer_area_merge(pc_layer_area_t* into, pc_layer_area_t add);
/* Copies from, a layer's worth of pixels of the same size, onto the layer everywhere outside keep (keep inside it). */
void pc_layer_copy_outside(pc_layer_t* layer, const uint8_t* from, pc_layer_area_t keep);

#ifdef __cplusplus
}
#endif

#endif
