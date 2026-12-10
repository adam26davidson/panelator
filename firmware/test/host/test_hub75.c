/* The present path's bit-plane conversion (spec 191 AC-16) against the driver's own per-pixel algorithm. */
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#include "pc_hub75.h"
#include "unity.h"

void setUp(void) {
}
void tearDown(void) {
}

enum { WIDTH = 128, STRIDE = 130, DEPTH_MAX = 8 };

static uint32_t s_seed = 12345U;
static uint32_t next(void) {
  s_seed = s_seed * 1103515245U + 12345U;
  return s_seed >> 8U;
}

/* MatrixPanel_I2S_DMA::updateMatrixDMABuffer at the pinned release, for one pixel of the pair (ESP32-S3: no FIFO
 * position adjustment). */
typedef struct {
  size_t stride;
  uint32_t depth;
  const uint16_t* lum;
} reference_t;

static void reference_pixel(uint16_t* words, const reference_t* ref, uint32_t x, bool bottom, const uint8_t* rgb) {
  const size_t stride = ref->stride;
  const uint32_t depth = ref->depth;
  const uint16_t* lum = ref->lum;
  const uint16_t red_val = lum[rgb[0]];
  const uint16_t green_val = lum[rgb[1]];
  const uint16_t blue_val = lum[rgb[2]];
  const uint16_t clear = bottom ? 0xFFC7U : 0xFFF8U;
  const uint16_t offset = bottom ? 3U : 0U;
  uint32_t d = depth;
  do {
    --d;
    uint16_t bits = (uint16_t)((((blue_val >> d) & 1U) << 2U) | (((green_val >> d) & 1U) << 1U) | ((red_val >> d) & 1U));
    bits = (uint16_t)(bits << offset);
    uint16_t* p = words + d * stride;
    p[x] = (uint16_t)((p[x] & clear) | bits);
  } while (d != 0U);
}

static void make_lum(uint16_t* lum, uint32_t depth) {
  /* Monotonic, as the driver's CIE table is, with every value of the depth reachable. */
  for (uint32_t i = 0; i < 256U; i++) {
    lum[i] = (uint16_t)((i * ((1U << depth) - 1U) + 127U) / 255U);
  }
}

static void check_depth(uint32_t depth, size_t stride, size_t shift) {
  uint16_t lum[256];
  make_lum(lum, depth);
  pc_hub75_spread_t table;
  TEST_ASSERT_TRUE(pc_hub75_spread(&table, lum, depth));
  static uint16_t expected[DEPTH_MAX * STRIDE + 2];
  static uint16_t actual_store[DEPTH_MAX * STRIDE + 2];
  uint16_t* actual = actual_store + shift;
  uint8_t top[WIDTH * 3];
  uint8_t bottom[WIDTH * 3];
  for (int round = 0; round < 50; round++) {
    for (size_t i = 0; i < sizeof expected / sizeof expected[0]; i++) {
      expected[i] = (uint16_t)next();
    }
    memcpy(actual, expected, (size_t)DEPTH_MAX * STRIDE * sizeof expected[0]);
    for (size_t i = 0; i < sizeof top; i++) {
      /* Every value of a channel turns up across the rounds, and the ends often. */
      top[i] = (uint8_t)(round % 5 == 0 ? (next() & 1U) * 255U : next());
      bottom[i] = (uint8_t)next();
    }
    const pc_hub75_pair_t pair = {.words = actual, .stride = stride, .width = WIDTH - (uint32_t)shift, .depth = depth};
    const reference_t ref = {.stride = stride, .depth = depth, .lum = lum};
    for (uint32_t x = 0; x < pair.width; x++) {
      reference_pixel(expected, &ref, x, false, &top[(size_t)x * 3U]);
      reference_pixel(expected, &ref, x, true, &bottom[(size_t)x * 3U]);
    }
    pc_hub75_write_pair(&pair, top, bottom, &table);
    /* Every word: the colour bits of the planes written, and every other bit and plane as it was. */
    TEST_ASSERT_EQUAL_UINT16_ARRAY(expected, actual, DEPTH_MAX * STRIDE);
    TEST_ASSERT_TRUE(pc_hub75_pair_matches(&pair, top, bottom, &table));
    /* One colour bit changed is a mismatch. */
    actual[(next() % depth) * stride + next() % pair.width] ^= (uint16_t)(1U << (next() % 6U));
    TEST_ASSERT_FALSE(pc_hub75_pair_matches(&pair, top, bottom, &table));
  }
}

static void a_pair_is_written_as_the_driver_writes_its_pixels(void) {
  for (uint32_t depth = 1; depth <= DEPTH_MAX; depth++) {
    check_depth(depth, STRIDE, 0);
    check_depth(depth, STRIDE - 1U, 0); /* an odd stride: one word at a time */
    check_depth(depth, STRIDE, 1);      /* words not 4-byte aligned: one word at a time */
  }
}

static void a_table_that_does_not_fit_is_refused(void) {
  uint16_t lum[256];
  pc_hub75_spread_t table;
  make_lum(lum, 8);
  TEST_ASSERT_FALSE(pc_hub75_spread(&table, lum, 0));
  TEST_ASSERT_FALSE(pc_hub75_spread(&table, lum, 9));
  TEST_ASSERT_FALSE(pc_hub75_spread(&table, lum, 7)); /* 255 needs 8 planes */
  make_lum(lum, 7);
  TEST_ASSERT_TRUE(pc_hub75_spread(&table, lum, 7));
}

int main(void) {
  UNITY_BEGIN();
  RUN_TEST(a_pair_is_written_as_the_driver_writes_its_pixels);
  RUN_TEST(a_table_that_does_not_fit_is_refused);
  return UNITY_END();
}
