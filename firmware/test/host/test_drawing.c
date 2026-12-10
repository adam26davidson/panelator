/* The drawing, text, composition, due and hash rules (spec 128 AC-14 items 2 to 5, AC-10's SHA-256). */
#include <string.h>

#include "pc_compose.h"
#include "pc_layer.h"
#include "pc_sha256.h"
#include "pc_text.h"
#include "unity.h"

#define SIDE 16
#define W 0xFFFFFFFFU

static uint8_t s_pixels[SIDE * SIDE * 4];
static pc_layer_t s_layer = {.width = SIDE, .height = SIDE, .pixels = s_pixels};

void setUp(void) {
  memset(s_pixels, 0, sizeof s_pixels);
  s_layer.lazy = false;
}
void tearDown(void) {
}

static int is_set(int x, int y) {
  return s_pixels[(y * SIDE + x) * 4 + 3] != 0;
}

static int count_set(void) {
  int n = 0;
  for (int y = 0; y < SIDE; y++) {
    for (int x = 0; x < SIDE; x++) {
      n += is_set(x, y);
    }
  }
  return n;
}

static void the_documents_circles(void) {
  pc_layer_circle(&s_layer, 8, 8, 3, W, false);
  TEST_ASSERT_EQUAL_INT(16, count_set());
  const int at[][2] = {{3, 0}, {3, 1}, {2, 2}, {1, 3}, {0, 3}};
  for (size_t i = 0; i < 5; i++) {
    TEST_ASSERT_TRUE(is_set(8 + at[i][0], 8 + at[i][1]));
    TEST_ASSERT_TRUE(is_set(8 - at[i][0], 8 - at[i][1]));
  }
  setUp();
  pc_layer_circle(&s_layer, 8, 8, 4, W, true);
  const int rows[] = {9, 9, 7, 7, 3};
  for (int dy = 0; dy <= 4; dy++) {
    int n = 0;
    for (int x = 0; x < SIDE; x++) {
      n += is_set(x, 8 + dy);
    }
    TEST_ASSERT_EQUAL_INT(rows[dy], n);
  }
}

/* The analytic circle against the document's loop, on and off the layer. */
static void circles_match_the_midpoint_loop(void) {
  static uint8_t expected[SIDE * SIDE * 4];
  pc_layer_t reference = {.width = SIDE, .height = SIDE, .pixels = expected};
  const int centres[][2] = {{8, 8}, {0, 0}, {-30, 5}, {40, 40}, {8, -60}, {200, 8}};
  for (int r = 0; r <= 260; r++) {
    for (size_t c = 0; c < sizeof centres / sizeof centres[0]; c++) {
      for (int filled = 0; filled <= 1; filled++) {
        const int64_t cx = centres[c][0];
        const int64_t cy = centres[c][1];
        memset(expected, 0, sizeof expected);
        int64_t x = r;
        int64_t y = 0;
        int64_t d = 1 - r;
        while (x >= y) {
          const int64_t rows[4][2] = {{cy + y, x}, {cy - y, x}, {cy + x, y}, {cy - x, y}};
          for (int i = 0; i < 4; i++) {
            const int64_t h = rows[i][1];
            for (int64_t px = cx - h; px <= cx + h; px += filled || h == 0 ? 1 : 2 * h) {
              pc_layer_pixel(&reference, px, rows[i][0], W);
            }
          }
          y++;
          if (d < 0) {
            d += 2 * y + 1;
          } else {
            x--;
            d += 2 * (y - x) + 1;
          }
        }
        setUp();
        pc_layer_circle(&s_layer, (int32_t)cx, (int32_t)cy, r, W, filled != 0);
        TEST_ASSERT_EQUAL_MEMORY(expected, s_pixels, sizeof expected);
      }
    }
  }
}

static void lines_and_rectangles(void) {
  pc_layer_line(&s_layer, 1, 1, 5, 3, W);
  TEST_ASSERT_TRUE(is_set(1, 1));
  TEST_ASSERT_TRUE(is_set(5, 3));
  TEST_ASSERT_EQUAL_INT(5, count_set());
  for (int size = 1; size <= 2; size++) {
    for (int filled = 0; filled <= 1; filled++) {
      setUp();
      pc_layer_rect(&s_layer, 2, 2, size, 5, W, filled != 0);
      TEST_ASSERT_EQUAL_INT(size * 5, count_set());
    }
  }
  setUp();
  pc_layer_rect(&s_layer, -2, -2, 5, 5, W, false); /* only the right and bottom edges are inside */
  TEST_ASSERT_EQUAL_INT(5, count_set());
  setUp();
  pc_layer_rect(&s_layer, SIDE - 2, SIDE - 2, 8, 8, W, true);
  TEST_ASSERT_EQUAL_INT(4, count_set());
  setUp();
  pc_layer_rect(&s_layer, 0, 0, 0, 5, W, true);
  pc_layer_circle(&s_layer, 1, 1, -1, W, true);
  pc_layer_pixel(&s_layer, -1, 0, W);
  pc_layer_pixel(&s_layer, 0, SIDE, W);
  TEST_ASSERT_EQUAL_INT(0, count_set());
}

static void extreme_arguments_finish(void) {
  pc_layer_line(&s_layer, INT32_MIN, INT32_MIN, INT32_MAX, INT32_MAX, W);
  TEST_ASSERT_EQUAL_INT(SIDE, count_set());
  pc_layer_line(&s_layer, INT32_MAX, INT32_MIN, INT32_MIN, INT32_MAX, W);
  pc_layer_line(&s_layer, INT32_MIN, 3, INT32_MAX, 4, W);
  pc_layer_rect(&s_layer, INT32_MIN, INT32_MIN, INT32_MAX, INT32_MAX, W, false);
  pc_layer_rect(&s_layer, INT32_MAX, INT32_MAX, INT32_MAX, INT32_MAX, W, true);
  pc_layer_circle(&s_layer, INT32_MIN, INT32_MIN, INT32_MAX, W, false);
  pc_layer_circle(&s_layer, INT32_MAX, 0, INT32_MAX, W, true);
  pc_layer_circle(&s_layer, 0, 0, INT32_MAX, W, true);
  TEST_ASSERT_EQUAL_INT(SIDE * SIDE, count_set());
}

static void text_advances(void) {
  TEST_ASSERT_EQUAL_INT32(10, pc_text(&s_layer, 1, 0, 0, (const uint8_t*)"AB", 2, W));
  TEST_ASSERT_TRUE(count_set() > 0);
  TEST_ASSERT_EQUAL_INT32(8, pc_text(NULL, 2, 0, 0, (const uint8_t*)"A", 1, W));
  /* A missing glyph, then each byte of a lone continuation, an overlong form, a surrogate, a value above U+10FFFF
   * and a truncated sequence advances by the box width. */
  const struct {
    const char* bytes;
    size_t len;
  } rows[] = {{"\xf0\x9f\x98\x80", 1}, {"\x80", 1}, {"\xc0\xaf", 2}, {"\xed\xa0\x80", 3}, {"\xf4\x90\x80\x80", 4}, {"\xe2\x82", 2}};
  for (size_t i = 0; i < 6; i++) {
    setUp();
    const size_t len = i == 0 ? 4 : rows[i].len;
    const size_t cells = i == 0 ? 1 : rows[i].len;
    TEST_ASSERT_EQUAL_INT32((int32_t)(5 * cells), pc_text(&s_layer, 1, 0, 0, (const uint8_t*)rows[i].bytes, len, W));
    TEST_ASSERT_EQUAL_INT(0, count_set());
  }
  TEST_ASSERT_EQUAL_INT32(-1, pc_text(&s_layer, 3, 0, 0, (const uint8_t*)"A", 1, W));
  TEST_ASSERT_EQUAL_INT32(-1, pc_font_height(0));
  TEST_ASSERT_EQUAL_INT32(16, pc_font_height(2));
  (void)pc_text(&s_layer, 2, INT32_MAX, INT32_MIN, (const uint8_t*)"A", 1, W);
}

/* The glyph drawing as it was, one bounds-checked pixel at a time, for ASCII text (spec 191 AC-16's faster
 * draw_glyph must set exactly these pixels). */
// NOLINTNEXTLINE(bugprone-easily-swappable-parameters): x and y, in pc_text's order
static void reference_text(pc_layer_t* layer, const pc_font_t* font, int64_t x, int64_t y, const char* text, uint32_t color) {
  int64_t pen = x;
  for (const char* c = text; *c != '\0'; c++) {
    const pc_glyph_t* glyph = NULL;
    for (size_t i = 0; i < font->count; i++) {
      if (font->glyphs[i].code == (uint32_t)(uint8_t)*c) {
        glyph = &font->glyphs[i];
      }
    }
    if (glyph == NULL) {
      pen += font->box_width;
      continue;
    }
    const int64_t left = pen + glyph->x_off;
    const int64_t top = y + (font->ascent - glyph->y_off - glyph->height);
    const size_t stride = ((size_t)glyph->width + 7U) / 8U;
    for (uint32_t row = 0; row < glyph->height; row++) {
      const uint8_t* bits = font->bitmap + glyph->offset + row * stride;
      for (uint32_t column = 0; column < glyph->width; column++) {
        if ((bits[column / 8U] & (0x80U >> (column % 8U))) != 0U) {
          pc_layer_pixel(layer, left + column, top + row, color);
        }
      }
    }
    pen += glyph->advance;
  }
}

static void text_sets_the_pixels_of_each_glyph_at_every_clipping_offset(void) {
  static uint8_t expected[SIDE * SIDE * 4];
  pc_layer_t reference = {.width = SIDE, .height = SIDE, .pixels = expected};
  const char* const text = "Ag9:|";
  for (int32_t font = 1; font <= 2; font++) {
    for (int32_t y = -18; y <= SIDE + 1; y++) {
      for (int32_t x = -40; x <= SIDE + 1; x++) {
        memset(s_pixels, 0x11, sizeof s_pixels);
        memset(expected, 0x11, sizeof expected);
        (void)pc_text(&s_layer, font, x, y, (const uint8_t*)text, strlen(text), 0x12345678U);
        reference_text(&reference, &pc_fonts[font - 1], x, y, text, 0x12345678U);
        TEST_ASSERT_EQUAL_UINT8_ARRAY(expected, s_pixels, sizeof expected);
      }
    }
  }
}

static uint32_t s_rand = 99U;
static int32_t rand_in(int32_t low, int32_t high) {
  s_rand = s_rand * 1103515245U + 12345U;
  return low + (int32_t)((s_rand >> 8U) % (uint32_t)(high - low + 1));
}

/* A fill writes nothing until a drawing touches a row (spec 191 AC-16): after any sequence of drawing calls the lazy
 * layer, written out, equals the same calls on a layer written out after every fill, and composing either gives the
 * same frame. */
static void a_lazy_fill_draws_what_a_written_fill_draws(void) {
  static const uint8_t rgb[4 * 3 * 3] = {9, 8, 7, 6, 5, 4, 3, 2, 1};
  const pc_asset_t asset = {.name = "a", .rgb = rgb, .width = 4, .height = 3, .frames = 1};
  static uint8_t eager_pixels[SIDE * SIDE * 4];
  for (int round = 0; round < 600; round++) {
    memset(s_pixels, 0x5A, sizeof s_pixels);
    memset(eager_pixels, 0x5A, sizeof eager_pixels);
    pc_layer_t lazy = {.width = SIDE, .height = SIDE, .pixels = s_pixels};
    pc_layer_t eager = {.width = SIDE, .height = SIDE, .pixels = eager_pixels};
    const uint32_t colors[] = {0x11223300U, 0x112233FFU, 0x44556680U};
    const int ops = rand_in(0, 7);
    for (int op = 0; op < ops; op++) {
      const uint32_t color = colors[rand_in(0, 2)];
      const int32_t x = rand_in(-6, SIDE + 2);
      const int32_t y = rand_in(-20, SIDE + 2);
      const int32_t a = rand_in(-6, SIDE + 6);
      const int32_t b = rand_in(-6, SIDE + 6);
      const int32_t r = rand_in(0, 9);
      const bool filled = rand_in(0, 1) != 0;
      const int32_t font = rand_in(1, 2);
      pc_layer_t* layers[2] = {&lazy, &eager};
      const int kind = rand_in(0, 6);
      for (int k = 0; k < 2; k++) {
        pc_layer_t* layer = layers[k];
        switch (kind) {
          case 0:
            pc_layer_pixel(layer, x, y, color);
            break;
          case 1:
            pc_layer_line(layer, x, y, a, b, color);
            break;
          case 2:
            pc_layer_rect(layer, x, y, r, r / 2 + 1, color, filled);
            break;
          case 3:
            pc_layer_circle(layer, x, y, r, color, filled);
            break;
          case 4:
            (void)pc_text(layer, font, x, y, (const uint8_t*)"Ag", 2, color);
            break;
          case 5:
            (void)pc_layer_image(layer, &asset, 0, x, y);
            break;
          default:
            pc_layer_fill(layer, color);
            break;
        }
      }
      pc_layer_materialize(&eager);
    }
    uint8_t with[SIDE * SIDE * 3];
    uint8_t without[SIDE * SIDE * 3];
    pc_fb_t fb_with = {.width = SIDE, .height = SIDE, .pixels = with};
    pc_fb_t fb_without = {.width = SIDE, .height = SIDE, .pixels = without};
    const int32_t at_x = rand_in(-3, 3);
    const int32_t at_y = rand_in(-3, 3);
    const uint8_t opacity = (uint8_t)rand_in(0, 255);
    memset(with, 0x33, sizeof with);
    memset(without, 0x33, sizeof without);
    const pc_compose_layer_t from_lazy = {.rgba = s_pixels,
                                          .width = SIDE,
                                          .height = SIDE,
                                          .x = at_x,
                                          .y = at_y,
                                          .opacity = opacity,
                                          .lazy = lazy.lazy,
                                          .lazy_color = lazy.lazy_color,
                                          .lazy_y0 = lazy.lazy_y0,
                                          .lazy_y1 = lazy.lazy_y1};
    const pc_compose_layer_t from_eager = {.rgba = eager_pixels, .width = SIDE, .height = SIDE, .x = at_x, .y = at_y, .opacity = opacity};
    pc_compose_layer(&fb_with, &from_lazy);
    pc_compose_layer(&fb_without, &from_eager);
    TEST_ASSERT_EQUAL_UINT8_ARRAY(without, with, sizeof with);
    pc_layer_materialize(&lazy);
    TEST_ASSERT_FALSE(lazy.lazy);
    TEST_ASSERT_EQUAL_UINT8_ARRAY(eager_pixels, s_pixels, sizeof eager_pixels);
  }
}

static void the_image_blit(void) {
  static const uint8_t rgb[] = {1, 2, 3, 4, 5, 6};
  const pc_asset_t asset = {.name = "a", .rgb = rgb, .width = 1, .height = 1, .frames = 2};
  TEST_ASSERT_NULL(pc_asset_find(&asset, 1, (const uint8_t*)"ab", 2));
  TEST_ASSERT_EQUAL_PTR(&asset, pc_asset_find(&asset, 1, (const uint8_t*)"a", 1));
  TEST_ASSERT_EQUAL_INT32(-1, pc_layer_image(&s_layer, NULL, 0, 0, 0));
  TEST_ASSERT_EQUAL_INT32(-2, pc_layer_image(&s_layer, &asset, 2, 0, 0));
  TEST_ASSERT_EQUAL_INT32(-2, pc_layer_image(&s_layer, &asset, -1, 0, 0));
  TEST_ASSERT_EQUAL_INT32(0, pc_layer_image(&s_layer, &asset, 1, 0, 0));
  const uint8_t expected[] = {4, 5, 6, 255};
  TEST_ASSERT_EQUAL_MEMORY(expected, s_pixels, 4);
  TEST_ASSERT_EQUAL_INT32(0, pc_layer_image(&s_layer, &asset, 0, INT32_MIN, INT32_MAX));
}

/* The area an image writes is exactly the pixels it changes, at every clipping offset; the deferred copy writes every
 * pixel outside an area and none inside; areas merge only into one rectangle (spec 191 AC-16). */
static void image_areas_and_the_copy_outside(void) {
  static uint8_t rgb[5 * 4 * 3];
  memset(rgb, 0x5A, sizeof rgb);
  const pc_asset_t asset = {.name = "a", .rgb = rgb, .width = 5, .height = 4, .frames = 1};
  pc_layer_area_t area;
  TEST_ASSERT_FALSE(pc_layer_image_area(&s_layer, NULL, 0, 0, 0, &area));
  TEST_ASSERT_FALSE(pc_layer_image_area(&s_layer, &asset, 1, 0, 0, &area));
  TEST_ASSERT_FALSE(pc_layer_image_area(&s_layer, &asset, 0, INT32_MIN, INT32_MAX, &area));
  for (int32_t y = -6; y <= SIDE + 1; y++) {
    for (int32_t x = -7; x <= SIDE + 1; x++) {
      setUp();
      (void)pc_layer_image(&s_layer, &asset, 0, x, y);
      const bool any = pc_layer_image_area(&s_layer, &asset, 0, x, y, &area);
      TEST_ASSERT_EQUAL(count_set() > 0, any);
      for (int32_t row = 0; row < SIDE; row++) {
        for (int32_t column = 0; column < SIDE; column++) {
          const bool inside =
              any && (uint32_t)column >= area.x0 && (uint32_t)column < area.x1 && (uint32_t)row >= area.y0 && (uint32_t)row < area.y1;
          TEST_ASSERT_EQUAL(inside, is_set(column, row));
        }
      }
    }
  }
  static uint8_t from[SIDE * SIDE * 4];
  memset(from, 0xC3, sizeof from);
  const pc_layer_area_t keeps[] = {{0, 0, SIDE, SIDE}, {0, 0, 0, 0}, {3, 2, 9, 7}, {0, 5, SIDE, 6}, {4, 0, 5, SIDE}, {2, 3, 40, 50}};
  for (size_t k = 0; k < sizeof keeps / sizeof keeps[0]; k++) {
    setUp();
    pc_layer_copy_outside(&s_layer, from, keeps[k]);
    for (uint32_t row = 0; row < SIDE; row++) {
      for (uint32_t column = 0; column < SIDE; column++) {
        const bool inside = column >= keeps[k].x0 && column < keeps[k].x1 && row >= keeps[k].y0 && row < keeps[k].y1;
        TEST_ASSERT_EQUAL_UINT8(inside ? 0U : 0xC3U, s_pixels[((size_t)row * SIDE + column) * 4U]);
      }
    }
  }
  pc_layer_area_t into = {0, 0, 10, SIDE};
  TEST_ASSERT_TRUE(pc_layer_area_merge(&into, (pc_layer_area_t){10, 0, SIDE, SIDE}));
  TEST_ASSERT_EQUAL_UINT32(0, into.x0);
  TEST_ASSERT_EQUAL_UINT32(SIDE, into.x1);
  into = (pc_layer_area_t){0, 0, 4, 4};
  TEST_ASSERT_FALSE(pc_layer_area_merge(&into, (pc_layer_area_t){5, 0, 8, 4}));
  TEST_ASSERT_FALSE(pc_layer_area_merge(&into, (pc_layer_area_t){4, 0, 8, 5}));
  TEST_ASSERT_EQUAL_UINT32(4, into.x1);
  TEST_ASSERT_TRUE(pc_layer_area_merge(&into, (pc_layer_area_t){0, 4, 4, 9}));
  TEST_ASSERT_EQUAL_UINT32(9, into.y1);
  TEST_ASSERT_TRUE(pc_layer_area_merge(&into, (pc_layer_area_t){1, 1, 2, 2}));
  TEST_ASSERT_TRUE(pc_layer_area_merge(&into, (pc_layer_area_t){0, 0, SIDE, SIDE}));
  TEST_ASSERT_EQUAL_UINT32(SIDE, into.x1);
}

/* The blit clipped at every edge against a pixel-by-pixel reference, and fill and spans against per-pixel colours. */
static void clipped_blits_and_runs(void) {
  static uint8_t rgb[5 * 4 * 3];
  for (size_t i = 0; i < sizeof rgb; i++) {
    rgb[i] = (uint8_t)(i * 7U + 1U);
  }
  const pc_asset_t asset = {.name = "a", .rgb = rgb, .width = 5, .height = 4, .frames = 1};
  for (int32_t y = -6; y <= SIDE + 1; y++) {
    for (int32_t x = -7; x <= SIDE + 1; x++) {
      setUp();
      TEST_ASSERT_EQUAL_INT32(0, pc_layer_image(&s_layer, &asset, 0, x, y));
      for (int32_t row = 0; row < SIDE; row++) {
        for (int32_t column = 0; column < SIDE; column++) {
          const int32_t i = column - x;
          const int32_t j = row - y;
          uint8_t expected[4] = {0, 0, 0, 0};
          if (i >= 0 && i < 5 && j >= 0 && j < 4) {
            memcpy(expected, rgb + ((size_t)j * 5U + (size_t)i) * 3U, 3);
            expected[3] = 255;
          }
          TEST_ASSERT_EQUAL_MEMORY(expected, s_pixels + ((size_t)row * SIDE + (size_t)column) * 4U, 4);
        }
      }
    }
  }
  setUp();
  pc_layer_fill(&s_layer, 0x01020304U);
  pc_layer_materialize(&s_layer); /* a fill writes its rows when they are needed (spec 191 AC-16) */
  for (size_t i = 0; i < (size_t)SIDE * SIDE; i++) {
    const uint8_t expected[] = {1, 2, 3, 4};
    TEST_ASSERT_EQUAL_MEMORY(expected, s_pixels + i * 4, 4);
  }
  setUp();
  pc_layer_rect(&s_layer, -3, 2, 7, 1, 0x0A0B0C0DU, true);
  for (int32_t column = 0; column < SIDE; column++) {
    TEST_ASSERT_EQUAL_UINT8(column < 4 ? 0x0D : 0, s_pixels[(2 * SIDE + column) * 4 + 3]);
  }
  TEST_ASSERT_EQUAL_INT(4, count_set());
}

static void the_division_by_255(void) {
  for (uint32_t value = 0; value < 65535U; value++) {
    TEST_ASSERT_EQUAL_UINT32(value / 255U, pc_div255(value));
  }
}

static void the_composition_formula(void) {
  /* Every pixel alpha with every opacity. */
  uint32_t values[256];
  for (uint32_t v = 0; v < 256U; v++) {
    values[v] = v;
  }
  for (size_t p = 0; p < 256; p++) {
    for (size_t o = 0; o < 256; o++) {
      const uint8_t rgba[] = {200, 10, 255, (uint8_t)values[p]};
      const uint8_t base[] = {20, 250, 0, 255};
      const pc_compose_layer_t layers[] = {{.rgba = base, .width = 1, .height = 1, .opacity = 255},
                                           {.rgba = rgba, .width = 1, .height = 1, .opacity = (uint8_t)values[o]}};
      uint8_t pixel[3];
      pc_fb_t fb = {.width = 1, .height = 1, .pixels = pixel};
      pc_compose(&fb, layers, 2);
      const uint32_t a = (values[p] * values[o] + 127) / 255;
      for (int c = 0; c < 3; c++) {
        TEST_ASSERT_EQUAL_UINT8((rgba[c] * a + base[c] * (255 - a) + 127) / 255, pixel[c]);
      }
    }
  }
}

/* The compositor's prefetch hint (spec 191 AC-16): while it composes a row, it names the next row it will read from the
 * layer, as the visible part of that row, and once a layer is done it says so with (NULL, 0). The frame is the same
 * with the hint as without it. */
#define MAX_HINTS 64
static const uint8_t* s_hint_at[MAX_HINTS];
static size_t s_hint_bytes[MAX_HINTS];
static size_t s_hints;
static void record_hint(const void* at, size_t bytes) {
  TEST_ASSERT_LESS_THAN(MAX_HINTS, s_hints);
  s_hint_at[s_hints] = at;
  s_hint_bytes[s_hints] = bytes;
  s_hints++;
}

static void the_prefetch_hint(void) {
  for (uint32_t v = 0; v < sizeof s_pixels; v++) {
    s_pixels[v] = (uint8_t)(v * 7U + 3U);
  }
  uint8_t with[SIDE * SIDE * 3];
  uint8_t without[SIDE * SIDE * 3];
  pc_fb_t fb_with = {.width = SIDE, .height = SIDE, .pixels = with};
  pc_fb_t fb_without = {.width = SIDE, .height = SIDE, .pixels = without};
  /* A layer at x -2, y 3: rows 0 to 12 visible, columns 2 to 15. Lazy: rows 5 to 8 held, the rest one colour. */
  pc_compose_layer_t layer = {.rgba = s_pixels,
                              .width = SIDE,
                              .height = SIDE,
                              .x = -2,
                              .y = 3,
                              .opacity = 130,
                              .lazy = true,
                              .lazy_color = 0x10203080U,
                              .lazy_y0 = 5,
                              .lazy_y1 = 9};
  for (int lazy = 0; lazy < 2; lazy++) {
    layer.lazy = lazy == 1;
    memset(with, 0x44, sizeof with);
    memset(without, 0x44, sizeof without);
    pc_compose_set_prefetch(NULL);
    pc_compose_layer(&fb_without, &layer);
    s_hints = 0;
    pc_compose_set_prefetch(record_hint);
    pc_compose_layer(&fb_with, &layer);
    pc_compose_set_prefetch(NULL);
    TEST_ASSERT_EQUAL_UINT8_ARRAY(without, with, sizeof with);
    /* Held rows 5 to 8 when lazy (each read row but none before the first is named), rows 1 to 12 when not. */
    const uint32_t first = lazy == 1 ? 5U : 1U;
    const uint32_t end = lazy == 1 ? 9U : 13U;
    TEST_ASSERT_EQUAL_size_t(end - first + 1U, s_hints);
    for (uint32_t row = first; row < end; row++) {
      TEST_ASSERT_EQUAL_PTR(s_pixels + ((size_t)row * SIDE + 2U) * 4U, s_hint_at[row - first]);
      TEST_ASSERT_EQUAL_size_t((SIDE - 2U) * 4U, s_hint_bytes[row - first]);
    }
    TEST_ASSERT_NULL(s_hint_at[s_hints - 1U]);
    TEST_ASSERT_EQUAL_size_t(0, s_hint_bytes[s_hints - 1U]);
  }
  /* A layer off the panel names nothing. */
  s_hints = 0;
  pc_compose_set_prefetch(record_hint);
  layer.x = SIDE;
  pc_compose_layer(&fb_with, &layer);
  pc_compose_set_prefetch(NULL);
  TEST_ASSERT_EQUAL_size_t(0, s_hints);
}

/* The image blit gives the same hint for its asset: while it copies a row, the next row's visible part. */
static void the_blit_prefetch_hint(void) {
  static const uint8_t rgb[3 * 4 * 3] = {1,  2,  3,  4,  5,  6,  7,  8,  9,  10, 11, 12, 13, 14, 15, 16, 17, 18,
                                         19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36};
  const pc_asset_t asset = {.name = "a", .rgb = rgb, .width = 3, .height = 4, .frames = 1};
  static uint8_t plain[SIDE * SIDE * 4];
  memset(s_pixels, 0, sizeof s_pixels);
  pc_compose_set_prefetch(NULL);
  TEST_ASSERT_EQUAL_INT32(0, pc_layer_image(&s_layer, &asset, 0, -1, 1));
  memcpy(plain, s_pixels, sizeof plain);
  memset(s_pixels, 0, sizeof s_pixels);
  s_hints = 0;
  pc_compose_set_prefetch(record_hint);
  TEST_ASSERT_EQUAL_INT32(0, pc_layer_image(&s_layer, &asset, 0, -1, 1));
  pc_compose_set_prefetch(NULL);
  TEST_ASSERT_EQUAL_UINT8_ARRAY(plain, s_pixels, sizeof plain);
  /* Rows 1 to 4 of the layer are the asset's rows 0 to 3, its columns 1 and 2: rows 1 to 3 of the asset are named. */
  TEST_ASSERT_EQUAL_size_t(4, s_hints);
  for (size_t r = 1; r < 4U; r++) {
    TEST_ASSERT_EQUAL_PTR(rgb + (r * 3U + 1U) * 3U, s_hint_at[r - 1U]);
    TEST_ASSERT_EQUAL_size_t(6, s_hint_bytes[r - 1U]);
  }
  TEST_ASSERT_NULL(s_hint_at[3]);
}

static void z_order_and_clipping(void) {
  const int32_t z[] = {2, 1, 2, -5};
  size_t order[4];
  pc_z_order(z, 4, order);
  const size_t expected[] = {3, 1, 0, 2};
  TEST_ASSERT_EQUAL_MEMORY(expected, order, sizeof order);
  const uint8_t two[] = {1, 1, 1, 255, 2, 2, 2, 255, 3, 3, 3, 255, 4, 4, 4, 255};
  uint8_t pixels[2 * 2 * 3];
  pc_fb_t fb = {.width = 2, .height = 2, .pixels = pixels};
  const pc_compose_layer_t off[] = {{.rgba = two, .width = 2, .height = 2, .x = -1, .y = -1, .opacity = 255},
                                    {.rgba = two, .width = 2, .height = 2, .x = 1, .y = 1, .opacity = 255},
                                    {.rgba = two, .width = 2, .height = 2, .x = INT32_MAX, .y = INT32_MIN, .opacity = 255}};
  pc_compose(&fb, off, 3);
  const uint8_t frame[] = {4, 4, 4, 0, 0, 0, 0, 0, 0, 1, 1, 1};
  TEST_ASSERT_EQUAL_MEMORY(frame, pixels, sizeof frame);
}

// NOLINTNEXTLINE(bugprone-easily-swappable-parameters): a test helper
static int runs(uint32_t hz, uint64_t from, uint64_t to, uint64_t skip) {
  pc_last_run_t last = {0};
  int n = 0;
  for (uint64_t t = from; t < to; t += skip) {
    if (pc_due(hz, t, last)) {
      last = (pc_last_run_t){.has_run = true, .tick = t};
      n++;
    }
  }
  return n;
}

static void the_due_rule(void) {
  TEST_ASSERT_EQUAL_INT(1, runs(0, 0, 600, 1));
  TEST_ASSERT_EQUAL_INT(10, runs(1, 0, 600, 1));
  TEST_ASSERT_EQUAL_INT(300, runs(30, 0, 600, 1));
  TEST_ASSERT_EQUAL_INT(600, runs(60, 0, 600, 1));
  TEST_ASSERT_EQUAL_INT(10, runs(1, 0, 600, 7)); /* skipped ticks: still once a second */
  TEST_ASSERT_EQUAL_INT(86, runs(60, 0, 600, 7));
  TEST_ASSERT_EQUAL_INT(1, runs(0, 5, 600, 1)); /* not run yet: due whatever the tick */
}

static void sha256_vectors(void) {
  char hex[PC_SHA256_HEX];
  pc_sha256_hex((const uint8_t*)"", 0, hex);
  TEST_ASSERT_EQUAL_STRING("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", hex);
  pc_sha256_hex((const uint8_t*)"abc", 3, hex);
  TEST_ASSERT_EQUAL_STRING("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", hex);
  pc_sha256_hex((const uint8_t*)"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq", 56, hex);
  TEST_ASSERT_EQUAL_STRING("248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1", hex);
  static uint8_t million[1000000];
  memset(million, 'a', sizeof million);
  pc_sha256_hex(million, sizeof million, hex);
  TEST_ASSERT_EQUAL_STRING("cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0", hex);
}

int main(void) {
  UNITY_BEGIN();
  RUN_TEST(the_documents_circles);
  RUN_TEST(circles_match_the_midpoint_loop);
  RUN_TEST(lines_and_rectangles);
  RUN_TEST(extreme_arguments_finish);
  RUN_TEST(text_advances);
  RUN_TEST(a_lazy_fill_draws_what_a_written_fill_draws);
  RUN_TEST(text_sets_the_pixels_of_each_glyph_at_every_clipping_offset);
  RUN_TEST(the_image_blit);
  RUN_TEST(clipped_blits_and_runs);
  RUN_TEST(image_areas_and_the_copy_outside);
  RUN_TEST(the_division_by_255);
  RUN_TEST(the_composition_formula);
  RUN_TEST(the_prefetch_hint);
  RUN_TEST(the_blit_prefetch_hint);
  RUN_TEST(z_order_and_clipping);
  RUN_TEST(the_due_rule);
  RUN_TEST(sha256_vectors);
  return UNITY_END();
}
