/* Stepping and composition of widget ABI 0.1: the due rule, the z order and the compositor. Portable. */
#ifndef PANELATOR_PC_COMPOSE_H
#define PANELATOR_PC_COMPOSE_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "pc_fb.h"

#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
  const uint8_t* rgba; /* width * height * 4 bytes */
  uint32_t width;
  uint32_t height;
  int32_t x;
  int32_t y;
  uint8_t opacity;
  /* As pc_layer_t's (spec 191 AC-16): when lazy, the rows outside lazy_y0 to lazy_y1 (the end excluded) are
   * lazy_color throughout and rgba is not read there. */
  bool lazy;
  uint32_t lazy_color;
  uint32_t lazy_y0;
  uint32_t lazy_y1;
} pc_compose_layer_t;

/* The whole frame: black, then each layer in the order given (ascending z), clipped. */
void pc_compose(pc_fb_t* fb, const pc_compose_layer_t* layers, size_t count);
/* pc_compose in its two steps, for the profile's time per layer (spec 191 AC-16): the frame black, then one layer. */
void pc_compose_clear(pc_fb_t* fb);
void pc_compose_layer(pc_fb_t* fb, const pc_compose_layer_t* layer);

/* A hint the compositor gives while it composes a row (spec 191 AC-16): the next row it will read from the layer, as
 * the visible part of that row, so that the caller can have it fetched while this row is blended; (NULL, 0) once a
 * layer is done. A hint changes no pixel. NULL, the default, gives none. */
typedef void (*pc_compose_prefetch_fn)(const void* at, size_t bytes);
void pc_compose_set_prefetch(pc_compose_prefetch_fn prefetch);
/* The same hint from other readers of large memory (the image blit names the next row of its asset): passed to the
 * function set above, if any. */
void pc_prefetch_hint(const void* at, size_t bytes);

/* value / 255, exactly, for value below 65535: the compositor's division (exported for its host test). */
uint32_t pc_div255(uint32_t value);

/* order[0..count) becomes the indices of z in ascending order, ties in index order. */
void pc_z_order(const int32_t* z, size_t count, size_t* order);

typedef struct {
  bool has_run;
  uint64_t tick; /* of the last run */
} pc_last_run_t;

/* Whether a placement of rate hz is due at tick: when it has not run, or when hz > 0 and its update number changed
 * since the last run. */
bool pc_due(uint32_t hz, uint64_t tick, pc_last_run_t last);

#ifdef __cplusplus
}
#endif

#endif
