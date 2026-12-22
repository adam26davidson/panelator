#include "pc_compose.h"

#include <string.h>

bool pc_due(uint32_t hz, uint64_t tick, pc_last_run_t last) {
  return !last.has_run || (hz > 0U && tick * hz / 60U != last.tick * hz / 60U);
}

void pc_z_order(const int32_t* z, size_t count, size_t* order) {
  for (size_t i = 0; i < count; i++) {
    size_t at = i;
    while (at > 0U && z[order[at - 1U]] > z[i]) {
      order[at] = order[at - 1U];
      at--;
    }
    order[at] = i;
  }
}

/* value / 255 for value below 65535 (every sum here is at most 255 * 255 + 127), exactly, without a division: the
 * host test checks every such value. */
static uint32_t div255(uint32_t value) {
  return (value + 1U + (value >> 8U)) >> 8U;
}

static uint8_t mix(uint32_t source, uint32_t under, uint32_t alpha) {
  return (uint8_t)div255(source * alpha + under * (255U - alpha) + 127U);
}

uint32_t pc_div255(uint32_t value) {
  return div255(value);
}

/* A row of the layer that is one colour (a lazy row, spec 191 AC-16): its effect on each value under it is one of 256,
 * so the three channels are tables made once per layer, and nothing of the layer is read. */
typedef struct {
  uint32_t alpha;
  uint8_t rgb[3];
  uint8_t table[3][256];
} solid_t;

static void solid_make(solid_t* solid, uint32_t color, const uint8_t* scaled) {
  solid->alpha = scaled[color & 0xFFU];
  for (uint32_t c = 0; c < 3U; c++) {
    solid->rgb[c] = (uint8_t)(color >> (24U - 8U * c));
    if (solid->alpha != 0U && solid->alpha != 255U) {
      for (uint32_t under = 0; under < 256U; under++) {
        solid->table[c][under] = mix(solid->rgb[c], under, solid->alpha);
      }
    }
  }
}

static void solid_row(const solid_t* solid, uint8_t* under, size_t count) {
  if (solid->alpha == 0U) {
    return;
  }
  for (size_t i = 0; i < count; i++, under += PC_FB_BYTES_PER_LED) {
    if (solid->alpha == 255U) {
      under[0] = solid->rgb[0];
      under[1] = solid->rgb[1];
      under[2] = solid->rgb[2];
    } else {
      under[0] = solid->table[0][under[0]];
      under[1] = solid->table[1][under[1]];
      under[2] = solid->table[2][under[2]];
    }
  }
}

static void compose_still(pc_fb_t* fb, const pc_compose_layer_t* layer) {
  /* The layer's columns and rows that lie on the panel. */
  const int64_t first_i = layer->x < 0 ? -(int64_t)layer->x : 0;
  const int64_t first_j = layer->y < 0 ? -(int64_t)layer->y : 0;
  int64_t end_i = (int64_t)fb->width - layer->x;
  int64_t end_j = (int64_t)fb->height - layer->y;
  if (end_i > (int64_t)layer->width) {
    end_i = layer->width;
  }
  if (end_j > (int64_t)layer->height) {
    end_j = layer->height;
  }
  if (first_i >= end_i) {
    return;
  }
  /* A pixel's alpha after the layer's opacity, by the pixel's own alpha: one table per layer, not a division a pixel. */
  uint8_t scaled[256];
  for (uint32_t a = 0; a < 256U; a++) {
    scaled[a] = (uint8_t)div255(a * layer->opacity + 127U);
  }
  static solid_t s_solid; /* 776 bytes, off the stack; the compositor runs on one task */
  if (layer->lazy) {
    solid_make(&s_solid, layer->lazy_color, scaled);
  }
  for (int64_t j = first_j; j < end_j; j++) {
    uint8_t* under = fb->pixels + ((size_t)(layer->y + j) * fb->width + (size_t)(layer->x + first_i)) * PC_FB_BYTES_PER_LED;
    if (layer->lazy && (j < (int64_t)layer->lazy_y0 || j >= (int64_t)layer->lazy_y1)) {
      solid_row(&s_solid, under, (size_t)(end_i - first_i));
      continue;
    }
    const uint8_t* source = layer->rgba + ((size_t)j * layer->width + (size_t)first_i) * 4U;
    for (int64_t i = first_i; i < end_i; i++, source += 4, under += PC_FB_BYTES_PER_LED) {
      const uint32_t alpha = scaled[source[3]];
      if (alpha == 255U) {
        under[0] = source[0];
        under[1] = source[1];
        under[2] = source[2];
      } else if (alpha != 0U) {
        under[0] = mix(source[0], under[0], alpha);
        under[1] = mix(source[1], under[1], alpha);
        under[2] = mix(source[2], under[2], alpha);
      }
    }
  }
}

void pc_compose_layer(pc_fb_t* fb, const pc_compose_layer_t* layer) {
  const uint32_t cw = layer->content_width == 0U ? layer->width : layer->content_width;
  const uint32_t ch = layer->content_height == 0U ? layer->height : layer->content_height;
  if (cw == layer->width && ch == layer->height && layer->px == 0U && layer->py == 0U) {
    compose_still(fb, layer);
    return;
  }
  const int64_t first_i = layer->x < 0 ? -(int64_t)layer->x : 0;
  const int64_t first_j = layer->y < 0 ? -(int64_t)layer->y : 0;
  const int64_t room_i = (int64_t)fb->width - layer->x;
  const int64_t room_j = (int64_t)fb->height - layer->y;
  const int64_t end_i = room_i < layer->width ? room_i : layer->width;
  const int64_t end_j = room_j < layer->height ? room_j : layer->height;
  if (first_i >= end_i || first_j >= end_j || cw == 0U || ch == 0U) {
    return;
  }
  uint8_t scaled[256];
  for (uint32_t a = 0; a < 256U; a++) {
    scaled[a] = (uint8_t)div255(a * layer->opacity + 127U);
  }
  static solid_t s_solid; /* off the render task's stack, as in the stationary path */
  if (layer->lazy) {
    solid_make(&s_solid, layer->lazy_color, scaled);
  }
  const uint32_t first_sx = (uint32_t)(((uint64_t)first_i + cw - layer->px) % cw);
  uint32_t sy = (uint32_t)(((uint64_t)first_j + ch - layer->py) % ch);
  for (int64_t j = first_j; j < end_j; j++) {
    uint8_t* under = fb->pixels + ((size_t)(layer->y + j) * fb->width + (size_t)(layer->x + first_i)) * PC_FB_BYTES_PER_LED;
    if (layer->lazy && (sy < layer->lazy_y0 || sy >= layer->lazy_y1)) {
      solid_row(&s_solid, under, (size_t)(end_i - first_i));
    } else {
      size_t remaining = (size_t)(end_i - first_i);
      uint32_t sx = first_sx;
      while (remaining > 0U) {
        const size_t span = remaining < cw - sx ? remaining : cw - sx;
        const uint8_t* source = layer->rgba + ((size_t)sy * cw + sx) * 4U;
        for (size_t i = 0; i < span; i++, source += 4, under += PC_FB_BYTES_PER_LED) {
          const uint32_t alpha = scaled[source[3]];
          if (alpha == 255U) {
            memcpy(under, source, PC_FB_BYTES_PER_LED);
          } else if (alpha != 0U) {
            under[0] = mix(source[0], under[0], alpha);
            under[1] = mix(source[1], under[1], alpha);
            under[2] = mix(source[2], under[2], alpha);
          }
        }
        remaining -= span;
        sx = 0;
      }
    }
    sy++;
    if (sy == ch) {
      sy = 0;
    }
  }
}

void pc_compose_clear(pc_fb_t* fb) {
  memset(fb->pixels, 0, (size_t)fb->width * fb->height * PC_FB_BYTES_PER_LED);
}

void pc_compose(pc_fb_t* fb, const pc_compose_layer_t* layers, size_t count) {
  pc_compose_clear(fb);
  for (size_t i = 0; i < count; i++) {
    pc_compose_layer(fb, &layers[i]);
  }
}
