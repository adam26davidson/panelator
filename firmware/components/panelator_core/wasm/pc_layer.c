#include "pc_layer.h"

#include <string.h>

// NOLINTNEXTLINE(bugprone-easily-swappable-parameters): window followed by requested content dimensions
bool pc_content_size(uint32_t layer_width, uint32_t layer_height, int32_t width, int32_t height) {
  if (width < 1 || height < 1 || width > (int32_t)PC_LAYER_MAX_SIDE || height > (int32_t)PC_LAYER_MAX_SIDE ||
      (uint32_t)width < layer_width || (uint32_t)height < layer_height) {
    return false;
  }
  const uint64_t area = (uint64_t)layer_width * layer_height;
  return (uint64_t)(uint32_t)width * (uint32_t)height <= (area > 32768U ? area : 32768U);
}

void pc_motion_reset_scroll(pc_motion_t* motion) {
  motion->x = (pc_scroll_t){0};
  motion->y = (pc_scroll_t){0};
}

void pc_motion_init(pc_motion_t* motion) {
  *motion = (pc_motion_t){.fade_from = 255, .fade_target = 255};
}

// NOLINTNEXTLINE(bugprone-easily-swappable-parameters): dimension then evaluation tick, as in pc_motion_scroll
uint32_t pc_scroll_position(const pc_scroll_t* axis, uint32_t side, uint64_t tick) {
  const uint64_t elapsed = tick >= axis->tick ? tick - axis->tick : 0U;
  const uint64_t speed = (uint64_t)(axis->speed < 0 ? -(int64_t)axis->speed : axis->speed);
  /* Reduce before multiplying, so even the last uint64 tick is well-defined. This is exactly
   * floor(speed * elapsed / 60) mod side, with 64-bit intermediates and no overflow. */
  const uint64_t steps = (((elapsed / 60U) % side) * speed + speed * (elapsed % 60U) / 60U) % side;
  const int64_t position = (int64_t)axis->position + (axis->speed < 0 ? -(int64_t)steps : (int64_t)steps);
  return (uint32_t)((position % side + side) % side);
}

// NOLINTNEXTLINE(bugprone-easily-swappable-parameters): requested speed, content dimension, then anchor tick
static void scroll_axis(pc_scroll_t* axis, int32_t speed, uint32_t side, uint64_t tick) {
  speed = speed < -4096 ? -4096 : speed > 4096 ? 4096 : speed;
  if (speed != axis->speed) {
    axis->position = pc_scroll_position(axis, side, tick);
    axis->tick = tick;
    axis->speed = speed;
  }
}

// NOLINTNEXTLINE(bugprone-easily-swappable-parameters): the ABI's axis and content order
void pc_motion_scroll(pc_motion_t* motion, int32_t vx, int32_t vy, uint32_t width, uint32_t height, uint64_t tick) {
  scroll_axis(&motion->x, vx, width, tick);
  scroll_axis(&motion->y, vy, height, tick);
}

uint8_t pc_motion_level(const pc_motion_t* motion, uint64_t tick) {
  const uint64_t elapsed = tick >= motion->fade_tick ? tick - motion->fade_tick : 0U;
  if (motion->fade_ticks <= 0 || elapsed >= (uint64_t)motion->fade_ticks) {
    return motion->fade_target;
  }
  const int64_t delta = (int64_t)motion->fade_target - motion->fade_from;
  return (uint8_t)(motion->fade_from + delta * (int64_t)elapsed / motion->fade_ticks);
}

// NOLINTNEXTLINE(bugprone-easily-swappable-parameters): the ABI's level then duration
void pc_motion_fade(pc_motion_t* motion, int32_t level, int32_t ticks, uint64_t tick) {
  level = level < 0 ? 0 : level > 255 ? 255 : level;
  if ((uint8_t)level == motion->fade_target && ticks == motion->fade_ticks) {
    return;
  }
  motion->fade_from = pc_motion_level(motion, tick);
  motion->fade_target = (uint8_t)level;
  motion->fade_ticks = ticks;
  motion->fade_tick = tick;
}

size_t pc_layer_bytes(const pc_layer_t* layer) {
  return (size_t)layer->width * layer->height * PC_LAYER_BYTES_PER_LED;
}

static void put(uint8_t* at, uint32_t color);
static void run(uint8_t* at, size_t count, uint32_t color);

/* Rows y0 to y1 (clipped, the end excluded) are made held: the ones not yet held get the fill colour. */
static void need_rows(pc_layer_t* layer, uint32_t y0, uint32_t y1) {
  if (!layer->lazy) {
    return;
  }
  y1 = y1 < layer->height ? y1 : layer->height;
  if (y0 >= y1) {
    return;
  }
  const size_t row = (size_t)layer->width;
  if (layer->lazy_y0 >= layer->lazy_y1) {
    run(layer->pixels + (size_t)y0 * row * PC_LAYER_BYTES_PER_LED, (size_t)(y1 - y0) * row, layer->lazy_color);
    layer->lazy_y0 = y0;
    layer->lazy_y1 = y1;
    return;
  }
  if (y0 < layer->lazy_y0) {
    run(layer->pixels + (size_t)y0 * row * PC_LAYER_BYTES_PER_LED, (size_t)(layer->lazy_y0 - y0) * row, layer->lazy_color);
    layer->lazy_y0 = y0;
  }
  if (y1 > layer->lazy_y1) {
    run(layer->pixels + (size_t)layer->lazy_y1 * row * PC_LAYER_BYTES_PER_LED, (size_t)(y1 - layer->lazy_y1) * row, layer->lazy_color);
    layer->lazy_y1 = y1;
  }
}

void pc_layer_materialize(pc_layer_t* layer) {
  need_rows(layer, 0, layer->height);
  layer->lazy = false;
}

void pc_layer_need_rows(pc_layer_t* layer, uint32_t y0, uint32_t y1) {
  need_rows(layer, y0, y1);
}

static void put(uint8_t* at, uint32_t color) {
  at[0] = (uint8_t)(color >> 24U);
  at[1] = (uint8_t)(color >> 16U);
  at[2] = (uint8_t)(color >> 8U);
  at[3] = (uint8_t)color;
}

void pc_layer_pixel(pc_layer_t* layer, int64_t x, int64_t y, uint32_t color) {
  if (x < 0 || y < 0 || x >= (int64_t)layer->width || y >= (int64_t)layer->height) {
    return;
  }
  need_rows(layer, (uint32_t)y, (uint32_t)y + 1U);
  put(layer->pixels + ((size_t)y * layer->width + (size_t)x) * PC_LAYER_BYTES_PER_LED, color);
}

/* count pixels of one colour from at on: the first is written, then the written run is copied onto what follows it,
 * doubling each time, so a long run costs a few block copies instead of a store per byte. */
// NOLINTNEXTLINE(bugprone-easily-swappable-parameters): a count and a colour, as span's own arguments
static void run(uint8_t* at, size_t count, uint32_t color) {
  if (count == 0U) {
    return;
  }
  put(at, color);
  const size_t total = count * PC_LAYER_BYTES_PER_LED;
  size_t done = PC_LAYER_BYTES_PER_LED;
  while (done < total) {
    const size_t n = done < total - done ? done : total - done;
    memcpy(at + done, at, n);
    done += n;
  }
}

/* The pixels first..last (inclusive) of row y, clipped. */
static void span(pc_layer_t* layer, int64_t first, int64_t last, int64_t y, uint32_t color) {
  if (y < 0 || y >= (int64_t)layer->height) {
    return;
  }
  const int64_t from = first < 0 ? 0 : first;
  const int64_t to = last >= (int64_t)layer->width ? (int64_t)layer->width - 1 : last;
  if (from > to) {
    return;
  }
  need_rows(layer, (uint32_t)y, (uint32_t)y + 1U);
  run(layer->pixels + ((size_t)y * layer->width + (size_t)from) * PC_LAYER_BYTES_PER_LED, (size_t)(to - from) + 1U, color);
}

void pc_layer_fill(pc_layer_t* layer, uint32_t color) {
  /* Every row becomes the colour without a write: rows are written when a drawing touches them (need_rows). */
  layer->lazy = true;
  layer->lazy_color = color;
  layer->lazy_y0 = 0;
  layer->lazy_y1 = 0;
}

// NOLINTNEXTLINE(bugprone-easily-swappable-parameters): the ABI's argument order
void pc_layer_line(pc_layer_t* layer, int32_t x0, int32_t y0, int32_t x1, int32_t y1, uint32_t color) {
  const int64_t dx = (int64_t)x1 - x0;
  const int64_t dy = (int64_t)y1 - y0;
  const uint64_t adx = (uint64_t)(dx < 0 ? -dx : dx);
  const uint64_t ady = (uint64_t)(dy < 0 ? -dy : dy);
  const bool steep = ady > adx;
  /* The larger axis is walked over the steps that lie inside the layer; the smaller follows the document's closed
   * form, m_i = (2 i m + d) / (2 d), computed without a 128-bit type. */
  const uint64_t d = steep ? ady : adx;
  const uint64_t m = steep ? adx : ady;
  const int64_t a0 = steep ? y0 : x0;
  const int64_t b0 = steep ? x0 : y0;
  const int64_t sa = (steep ? dy : dx) < 0 ? -1 : 1;
  const int64_t sb = (steep ? dx : dy) < 0 ? -1 : 1;
  const int64_t size = (int64_t)(steep ? layer->height : layer->width);
  int64_t first = sa > 0 ? -a0 : a0 - (size - 1);
  int64_t last = sa > 0 ? size - 1 - a0 : a0;
  if (first < 0) {
    first = 0;
  }
  if (last > (int64_t)d) {
    last = (int64_t)d;
  }
  for (int64_t i = first; i <= last; i++) {
    uint64_t step = 0;
    if (d != 0U) {
      const uint64_t product = (uint64_t)i * m; /* both below 2^32 */
      step = product / d + (2U * (product % d) >= d ? 1U : 0U);
    }
    const int64_t a = a0 + sa * i;
    const int64_t b = b0 + sb * (int64_t)step;
    pc_layer_pixel(layer, steep ? b : a, steep ? a : b, color);
  }
}

// NOLINTNEXTLINE(bugprone-easily-swappable-parameters): the ABI's argument order
void pc_layer_rect(pc_layer_t* layer, int32_t x, int32_t y, int32_t w, int32_t h, uint32_t color, bool filled) {
  if (w <= 0 || h <= 0) {
    return;
  }
  const int64_t right = (int64_t)x + w - 1;
  const int64_t bottom = (int64_t)y + h - 1;
  const int64_t from = y < 0 ? 0 : y;
  const int64_t to = bottom >= (int64_t)layer->height ? (int64_t)layer->height - 1 : bottom;
  for (int64_t row = from; row <= to; row++) {
    if (filled || row == y || row == bottom) {
      span(layer, x, right, row, color);
    } else {
      pc_layer_pixel(layer, x, row, color);
      pc_layer_pixel(layer, right, row, color);
    }
  }
}

/* The largest v in [0, high] for which below(v) holds; below(0) must hold and be monotonic. */
static int64_t last_true(int64_t high, bool (*below)(int64_t value, int64_t bound), int64_t bound) {
  int64_t low = 0;
  while (low < high) {
    const int64_t mid = low + (high - low + 1) / 2;
    if (below(mid, bound)) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return low;
}

static bool square_at_most(int64_t value, int64_t bound) {
  return value * value <= bound;
}

static bool pronic_below(int64_t value, int64_t bound) {
  return value * (value - 1) < bound;
}

/* y is processed by the midpoint loop (x(y) >= y) when 2 y^2 - y < r^2. */
static bool octant_below(int64_t value, int64_t bound) {
  return value == 0 || 2 * value * value - value < bound;
}

static int64_t floor_sqrt(int64_t value) {
  return last_true(INT64_C(1) << 31, square_at_most, value);
}

/* The offsets from cx whose pixels cx - offset and cx + offset a row of the circle sets. */
typedef struct {
  int64_t cx;
  int64_t row;
  uint32_t color;
} circle_row_t;

static void outline_span(pc_layer_t* layer, circle_row_t at, int64_t low, int64_t high) {
  span(layer, at.cx + low, at.cx + high, at.row, at.color);
  span(layer, at.cx - high, at.cx - low, at.row, at.color);
}

// NOLINTNEXTLINE(bugprone-easily-swappable-parameters): the ABI's argument order
void pc_layer_circle(pc_layer_t* layer, int32_t cx, int32_t cy, int32_t r, uint32_t color, bool filled) {
  if (r < 0) {
    return;
  }
  if (r == 0) {
    pc_layer_pixel(layer, cx, cy, color);
    return;
  }
  /* The midpoint loop's pixels without walking it: its x at step y is the largest x with x (x - 1) < r^2 - y^2, and
   * it runs while y <= x. A layer row gets the offsets of row(cy +- y, x) and of row(cy +- x, y). */
  const int64_t radius = r;
  const int64_t r2 = radius * radius;
  const int64_t last_y = last_true(radius * 3 / 4 + 1, octant_below, r2);
  for (int64_t row = 0; row < (int64_t)layer->height; row++) {
    const int64_t dy = row > cy ? row - cy : (int64_t)cy - row;
    const circle_row_t at = {.cx = cx, .row = row, .color = color};
    int64_t widest = -1;
    if (dy <= last_y) {
      const int64_t x = last_true(radius, pronic_below, r2 - dy * dy);
      widest = x;
      if (!filled) {
        outline_span(layer, at, x, x);
      }
    }
    if (dy <= radius && r2 - dy * (dy - 1) > 0) {
      /* The y values whose x is dy. */
      int64_t high = floor_sqrt(r2 - dy * (dy - 1) - 1);
      if (high > last_y) {
        high = last_y;
      }
      const int64_t under = r2 - dy * (dy + 1);
      const int64_t low = under <= 0 ? 0 : floor_sqrt(under - 1) + 1;
      if (low <= high) {
        if (high > widest) {
          widest = high;
        }
        if (!filled) {
          outline_span(layer, at, low, high);
        }
      }
    }
    if (filled && widest >= 0) {
      span(layer, (int64_t)cx - widest, (int64_t)cx + widest, row, color);
    }
  }
}

const pc_asset_t* pc_asset_find(const pc_asset_t* assets, size_t count, const uint8_t* name, size_t name_len) {
  for (size_t i = 0; i < count; i++) {
    if (strlen(assets[i].name) == name_len && memcmp(assets[i].name, name, name_len) == 0) {
      return &assets[i];
    }
  }
  return NULL;
}

// NOLINTNEXTLINE(bugprone-easily-swappable-parameters): the ABI's argument order
bool pc_layer_image_area(const pc_layer_t* layer, const pc_asset_t* asset, int32_t frame, int32_t x, int32_t y, pc_layer_area_t* area) {
  if (asset == NULL || frame < 0 || (uint32_t)frame >= asset->frames) {
    return false;
  }
  /* The rows and columns of the layer the image covers, clipped once. */
  const int64_t row_from = y < 0 ? 0 : y;
  const int64_t row_end = (int64_t)y + asset->height < (int64_t)layer->height ? (int64_t)y + asset->height : layer->height;
  const int64_t column_from = x < 0 ? 0 : x;
  const int64_t column_end = (int64_t)x + asset->width < (int64_t)layer->width ? (int64_t)x + asset->width : layer->width;
  if (row_from >= row_end || column_from >= column_end) {
    return false;
  }
  *area = (pc_layer_area_t){(uint32_t)column_from, (uint32_t)row_from, (uint32_t)column_end, (uint32_t)row_end};
  return true;
}

int32_t pc_layer_image(pc_layer_t* layer, const pc_asset_t* asset, int32_t frame, int32_t x, int32_t y) {
  if (asset == NULL) {
    return -1;
  }
  if (frame < 0 || (uint32_t)frame >= asset->frames) {
    return -2;
  }
  pc_layer_area_t area;
  if (!pc_layer_image_area(layer, asset, frame, x, y, &area)) {
    return 0;
  }
  const uint8_t* source = asset->rgb + (size_t)frame * asset->width * asset->height * 3U;
  /* The area is inside the layer and the image: the copy itself needs no checks. */
  const size_t columns = (size_t)(area.x1 - area.x0);
  need_rows(layer, area.y0, area.y1);
  for (uint32_t row = area.y0; row < area.y1; row++) {
    const uint8_t* rgb = source + ((size_t)((int64_t)row - y) * asset->width + (size_t)((int64_t)area.x0 - x)) * 3U;
    uint8_t* out = layer->pixels + ((size_t)row * layer->width + (size_t)area.x0) * PC_LAYER_BYTES_PER_LED;
    for (size_t i = 0; i < columns; i++, rgb += 3, out += PC_LAYER_BYTES_PER_LED) {
      out[0] = rgb[0];
      out[1] = rgb[1];
      out[2] = rgb[2];
      out[3] = 0xFFU;
    }
  }
  return 0;
}

static bool holds(pc_layer_area_t outer, pc_layer_area_t inner) {
  return outer.x0 <= inner.x0 && outer.y0 <= inner.y0 && inner.x1 <= outer.x1 && inner.y1 <= outer.y1;
}

bool pc_layer_area_merge(pc_layer_area_t* into, pc_layer_area_t add) {
  if (holds(*into, add)) {
    return true;
  }
  if (holds(add, *into)) {
    *into = add;
    return true;
  }
  if (into->y0 == add.y0 && into->y1 == add.y1 && add.x0 <= into->x1 && into->x0 <= add.x1) {
    into->x0 = add.x0 < into->x0 ? add.x0 : into->x0;
    into->x1 = add.x1 > into->x1 ? add.x1 : into->x1;
    return true;
  }
  if (into->x0 == add.x0 && into->x1 == add.x1 && add.y0 <= into->y1 && into->y0 <= add.y1) {
    into->y0 = add.y0 < into->y0 ? add.y0 : into->y0;
    into->y1 = add.y1 > into->y1 ? add.y1 : into->y1;
    return true;
  }
  return false;
}

void pc_layer_copy_outside(pc_layer_t* layer, const uint8_t* from, pc_layer_area_t keep) {
  /* keep clipped to the layer, so that every offset below is inside it. */
  const uint32_t x1 = keep.x1 < layer->width ? keep.x1 : layer->width;
  const uint32_t y1 = keep.y1 < layer->height ? keep.y1 : layer->height;
  const uint32_t x0 = keep.x0 < x1 ? keep.x0 : x1;
  const uint32_t y0 = keep.y0 < y1 ? keep.y0 : y1;
  const size_t row_bytes = (size_t)layer->width * PC_LAYER_BYTES_PER_LED;
  if (y0 > 0U) {
    memcpy(layer->pixels, from, (size_t)y0 * row_bytes);
  }
  if (x0 > 0U || x1 < layer->width) {
    for (uint32_t row = y0; row < y1; row++) {
      const size_t at = (size_t)row * row_bytes;
      if (x0 > 0U) {
        memcpy(layer->pixels + at, from + at, (size_t)x0 * PC_LAYER_BYTES_PER_LED);
      }
      if (x1 < layer->width) {
        const size_t right = at + (size_t)x1 * PC_LAYER_BYTES_PER_LED;
        memcpy(layer->pixels + right, from + right, (size_t)(layer->width - x1) * PC_LAYER_BYTES_PER_LED);
      }
    }
  }
  if (y1 < layer->height) {
    const size_t at = (size_t)y1 * row_bytes;
    memcpy(layer->pixels + at, from + at, (size_t)(layer->height - y1) * row_bytes);
  }
}
