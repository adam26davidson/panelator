/* The panel's portable logic: configuration check, framebuffer, pacing, test pattern, refresh sweep and the panel
 * line (spec 123 AC-2, AC-3, AC-6, AC-7, AC-9, AC-10). */
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#include "panelator_core.h"
#include "pc_fb.h"
#include "pc_pacing.h"
#include "pc_panel.h"
#include "pc_pattern.h"
#include "unity.h"

void setUp(void) {
}
void tearDown(void) {
}

static const pc_panel_config_t k_v0 = {
    .width = 128,
    .height = 64,
    .chain = 1,
    .scan = 32,
    .driver = PC_DRIVER_FM6126A,
    .clock_hz = 10000000,
    .clkphase = false,
    .latch_blanking = 3,
    .color_depth = 8,
    .min_refresh_hz = 75,
    .boot_brightness = 15,
    .content_hz = 60,
};

/* The three configurations of AC-3. */
#define CONFIGS 3
static pc_panel_config_t config_at(int i) {
  pc_panel_config_t c = k_v0;
  if (i == 1) {
    c.width = 64;
    c.height = 32;
    c.scan = 16;
  } else if (i == 2) {
    c.chain = 2;
  }
  return c;
}

static pc_fb_t fb_of(const pc_panel_config_t* c) {
  pc_fb_t fb;
  TEST_ASSERT_TRUE(pc_fb_alloc(&fb, pc_panel_fb_width(c), c->height));
  return fb;
}

typedef struct {
  int32_t x;
  int32_t y;
} at_t;

static void assert_rgb(const pc_fb_t* fb, at_t at, pc_rgb_t want) {
  const int32_t x = at.x;
  const int32_t y = at.y;
  const pc_rgb_t p = pc_fb_get(fb, x, y);
  TEST_ASSERT_EQUAL_UINT8(want.r, p.r);
  TEST_ASSERT_EQUAL_UINT8(want.g, p.g);
  TEST_ASSERT_EQUAL_UINT8(want.b, p.b);
}

static void test_config_check_accepts(void) {
  for (int i = 0; i < CONFIGS; i++) {
    const pc_panel_config_t c = config_at(i);
    TEST_ASSERT_NULL(pc_panel_config_check(&c));
  }
  TEST_ASSERT_EQUAL_UINT32(256, pc_panel_fb_width(&(pc_panel_config_t){.width = 128, .chain = 2}));
}

#define REFUSES(field, value, name)                            \
  do {                                                         \
    pc_panel_config_t c = k_v0;                                \
    c.field = (value);                                         \
    TEST_ASSERT_EQUAL_STRING(name, pc_panel_config_check(&c)); \
  } while (0)

static void test_config_check_refuses(void) {
  REFUSES(width, 0, "width");
  REFUSES(height, 0, "height");
  REFUSES(chain, 0, "chain");
  REFUSES(chain, 9, "framebuffer"); /* 1152 x 64 = 73,728 LEDs */
  REFUSES(width, UINT32_MAX, "framebuffer");
  REFUSES(chain, UINT32_MAX, "framebuffer");
  REFUSES(scan, 16, "scan");
  REFUSES(scan, 64, "scan");
  REFUSES(height, 65, "scan");
  REFUSES(boot_brightness, 256, "brightness");
  REFUSES(content_hz, 0, "content_hz");
  REFUSES(content_hz, 121, "content_hz");
  pc_panel_config_t c = k_v0;
  c.chain = 8; /* exactly 65,536 LEDs */
  c.boot_brightness = 255;
  c.content_hz = 120;
  TEST_ASSERT_NULL(pc_panel_config_check(&c));
  c.width = 0;
  c.content_hz = 0;
  TEST_ASSERT_EQUAL_STRING("width", pc_panel_config_check(&c));
}

static void test_driver_names(void) {
  static const char* const k_names[] = {"shiftreg", "fm6124", "fm6126a", "icn2038s", "mbi5124", "dp3246"};
  for (int i = 0; i < PC_DRIVER_COUNT; i++) {
    TEST_ASSERT_EQUAL_STRING(k_names[i], pc_driver_name((pc_driver_t)i));
  }
  TEST_ASSERT_EQUAL_STRING("unknown", pc_driver_name((pc_driver_t)99));
  TEST_ASSERT_EQUAL_STRING("unknown", pc_driver_name((pc_driver_t)-1));
}

static void test_framebuffer(void) {
  for (int i = 0; i < CONFIGS; i++) {
    const pc_panel_config_t c = config_at(i);
    pc_fb_t fb = fb_of(&c);
    const int32_t w = (int32_t)fb.width;
    const int32_t h = (int32_t)fb.height;
    assert_rgb(&fb, (at_t){w - 1, h - 1}, (pc_rgb_t){0, 0, 0});
    pc_fb_fill(&fb, (pc_rgb_t){1, 2, 3});
    assert_rgb(&fb, (at_t){0, 0}, (pc_rgb_t){1, 2, 3});
    assert_rgb(&fb, (at_t){w - 1, h - 1}, (pc_rgb_t){1, 2, 3});
    pc_fb_set(&fb, w - 1, h - 1, (pc_rgb_t){9, 8, 7});
    pc_fb_set(&fb, 1, 1, (pc_rgb_t){4, 5, 6});
    assert_rgb(&fb, (at_t){w - 1, h - 1}, (pc_rgb_t){9, 8, 7});
    /* 3 bytes a LED, row-major from the top-left LED. */
    const uint8_t* p = &fb.pixels[((size_t)w + 1U) * 3U];
    TEST_ASSERT_EQUAL_UINT8(4, p[0]);
    TEST_ASSERT_EQUAL_UINT8(5, p[1]);
    TEST_ASSERT_EQUAL_UINT8(6, p[2]);
    /* Outside: ignored, never written (the sanitizer sees an overrun). */
    const int32_t outside[][2] = {{-1, 0}, {0, -1}, {w, 0}, {0, h}, {w, h}, {INT32_MIN, INT32_MIN}, {INT32_MAX, INT32_MAX}};
    for (size_t k = 0; k < sizeof outside / sizeof outside[0]; k++) {
      pc_fb_set(&fb, outside[k][0], outside[k][1], (pc_rgb_t){255, 255, 255});
      assert_rgb(&fb, (at_t){outside[k][0], outside[k][1]}, (pc_rgb_t){0, 0, 0});
    }
    assert_rgb(&fb, (at_t){0, 1}, (pc_rgb_t){1, 2, 3});
    assert_rgb(&fb, (at_t){w - 1, 0}, (pc_rgb_t){1, 2, 3});
    pc_fb_free(&fb);
    TEST_ASSERT_NULL(fb.pixels);
  }
  pc_fb_t none;
  TEST_ASSERT_FALSE(pc_fb_alloc(&none, 0, 8));
  TEST_ASSERT_FALSE(pc_fb_alloc(&none, 8, 0));
}

static void test_pacing_deadlines_do_not_drift(void) {
  const uint64_t t0 = 12345;
  TEST_ASSERT_EQUAL_UINT64(t0, pc_pace_deadline((pc_pace_grid_t){t0, 60}, 0));
  TEST_ASSERT_EQUAL_UINT64(t0 + 16666, pc_pace_deadline((pc_pace_grid_t){t0, 60}, 1));
  TEST_ASSERT_EQUAL_UINT64(t0 + 33333, pc_pace_deadline((pc_pace_grid_t){t0, 60}, 2));
  TEST_ASSERT_EQUAL_UINT64(t0 + 50000, pc_pace_deadline((pc_pace_grid_t){t0, 60}, 3));
}

static void test_pacing_one_hour(void) {
  for (int i = 0; i < CONFIGS; i++) {
    const uint32_t hz = config_at(i).content_hz;
    const uint64_t t0 = 5000000;
    const uint64_t hour = 3600ULL * 1000000ULL;
    uint64_t now = t0;
    uint64_t frame = 0;
    uint64_t count = 1; /* frame 0 */
    uint64_t last_deadline = t0;
    for (;;) {
      const pc_pace_t next = pc_pace_next((pc_pace_grid_t){t0, hz}, (pc_pace_done_t){now, frame});
      TEST_ASSERT_EQUAL_UINT64(0, next.skipped);
      if (next.deadline_us >= t0 + hour) {
        break;
      }
      frame = next.frame;
      count++;
      last_deadline = next.deadline_us;
      now = next.deadline_us - 1000U; /* finished a millisecond early */
    }
    TEST_ASSERT_EQUAL_UINT64(216000, count);
    TEST_ASSERT_EQUAL_UINT64(t0 + (215999ULL * 1000000ULL / 60U), last_deadline);
  }
}

static void test_pacing_stall(void) {
  const uint64_t t0 = 1000;
  const uint64_t n = 600;
  const uint64_t now = pc_pace_deadline((pc_pace_grid_t){t0, 60}, n) + 40000U;
  const pc_pace_t next = pc_pace_next((pc_pace_grid_t){t0, 60}, (pc_pace_done_t){now, n});
  TEST_ASSERT_EQUAL_UINT64(2, next.skipped);
  TEST_ASSERT_EQUAL_UINT64(n + 3, next.frame);
  TEST_ASSERT_EQUAL_UINT64(t0 + ((n + 3) * 1000000ULL / 60U), next.deadline_us);
  /* The following deadlines stay on the original grid. */
  const pc_pace_t after = pc_pace_next((pc_pace_grid_t){t0, 60}, (pc_pace_done_t){next.deadline_us - 1U, next.frame});
  TEST_ASSERT_EQUAL_UINT64(0, after.skipped);
  TEST_ASSERT_EQUAL_UINT64(t0 + ((n + 4) * 1000000ULL / 60U), after.deadline_us);
}

static void test_pacing_edges(void) {
  /* A deadline that is exactly now is not ahead. */
  pc_pace_t next = pc_pace_next((pc_pace_grid_t){0, 60}, (pc_pace_done_t){pc_pace_deadline((pc_pace_grid_t){0, 60}, 1), 0});
  TEST_ASSERT_EQUAL_UINT64(2, next.frame);
  TEST_ASSERT_EQUAL_UINT64(1, next.skipped);
  next = pc_pace_next((pc_pace_grid_t){0, 60}, (pc_pace_done_t){pc_pace_deadline((pc_pace_grid_t){0, 60}, 1) - 1U, 0});
  TEST_ASSERT_EQUAL_UINT64(1, next.frame);
  /* The frame never goes back, even with a clock before t0. */
  next = pc_pace_next((pc_pace_grid_t){1000, 60}, (pc_pace_done_t){0, 7});
  TEST_ASSERT_EQUAL_UINT64(8, next.frame);
  TEST_ASSERT_EQUAL_UINT64(0, next.skipped);
  /* Every deadline is either the next frame's or counted, over irregular finishes. */
  uint64_t frame = 0;
  uint64_t drawn = 1;
  uint64_t late = 0;
  uint64_t now = 0;
  for (int i = 0; i < 1000; i++) {
    now += (uint64_t)(i * 7919 % 41000);
    const pc_pace_t p = pc_pace_next((pc_pace_grid_t){0, 59}, (pc_pace_done_t){now, frame});
    TEST_ASSERT_TRUE(p.deadline_us > now);
    frame = p.frame;
    late += p.skipped;
    drawn++;
    now = now > p.deadline_us ? now : p.deadline_us - 1U;
  }
  TEST_ASSERT_EQUAL_UINT64(frame + 1, drawn + late);
}

static uint64_t channel_sum(const pc_fb_t* fb) {
  uint64_t sum = 0;
  for (size_t i = 0; i < (size_t)fb->width * fb->height * 3U; i++) {
    sum += fb->pixels[i];
  }
  return sum;
}

static int32_t line_x(const pc_fb_t* fb, uint64_t frame) {
  return 1 + (int32_t)(frame % (fb->width - 2U));
}

static void check_pattern(pc_fb_t* fb, uint64_t frame) {
  const int32_t w = (int32_t)fb->width;
  const int32_t h = (int32_t)fb->height;
  const int32_t side = h / 8;
  const int32_t line = line_x(fb, frame);
  pc_pattern_draw(fb, frame);

  for (int32_t x = 0; x < w; x++) {
    assert_rgb(fb, (at_t){x, 0}, (pc_rgb_t){255, 255, 255});
    assert_rgb(fb, (at_t){x, h - 1}, (pc_rgb_t){255, 255, 255});
  }
  for (int32_t y = 0; y < h; y++) {
    assert_rgb(fb, (at_t){0, y}, (pc_rgb_t){255, 255, 255});
    assert_rgb(fb, (at_t){w - 1, y}, (pc_rgb_t){255, 255, 255});
  }
  for (int32_t y = 1; y < h - 1; y++) {
    assert_rgb(fb, (at_t){line, y}, (pc_rgb_t){255, 255, 255});
  }
  for (int32_t dy = 0; dy < side; dy++) {
    for (int32_t dx = 0; dx < side; dx++) {
      if (1 + dx != line) {
        assert_rgb(fb, (at_t){1 + dx, 1 + dy}, (pc_rgb_t){255, 0, 0});
        assert_rgb(fb, (at_t){1 + dx, h - 2 - dy}, (pc_rgb_t){0, 0, 255});
      }
      if (w - 2 - dx != line) {
        assert_rgb(fb, (at_t){w - 2 - dx, 1 + dy}, (pc_rgb_t){0, 255, 0});
        assert_rgb(fb, (at_t){w - 2 - dx, h - 2 - dy}, (pc_rgb_t){255, 255, 255});
      }
    }
  }

  /* Three ramps, red over green over blue, stacked in the middle; every other LED is black. */
  const int32_t rows = h / 16;
  const int32_t top = (h - 3 * rows) / 2;
  for (int32_t y = 1; y < h - 1; y++) {
    int previous = 0;
    for (int32_t x = 1; x < w - 1; x++) {
      const bool in_corner = (x <= side || x >= w - 1 - side) && (y <= side || y >= h - 1 - side);
      if (x == line || in_corner) {
        continue;
      }
      const pc_rgb_t p = pc_fb_get(fb, x, y);
      if (y < top || y >= top + 3 * rows) {
        assert_rgb(fb, (at_t){x, y}, (pc_rgb_t){0, 0, 0});
        continue;
      }
      const int32_t which = (y - top) / rows;
      const uint8_t value = which == 0 ? p.r : which == 1 ? p.g : p.b;
      TEST_ASSERT_EQUAL_INT(value, p.r + p.g + p.b);
      TEST_ASSERT_GREATER_OR_EQUAL_INT(previous, value);
      previous = value;
      if (x == 1) {
        TEST_ASSERT_EQUAL_UINT8(0, value);
      }
      if (x == w - 2) {
        TEST_ASSERT_EQUAL_UINT8(255, value);
      }
    }
  }
}

static void test_pattern(void) {
  for (int i = 0; i < CONFIGS; i++) {
    const pc_panel_config_t c = config_at(i);
    pc_fb_t fb = fb_of(&c);
    pc_fb_t again = fb_of(&c);
    const uint64_t wrap = fb.width - 2U;
    TEST_ASSERT_EQUAL_INT32(1, line_x(&fb, 0));
    TEST_ASSERT_EQUAL_INT32(2, line_x(&fb, 1));
    TEST_ASSERT_EQUAL_INT32(1, line_x(&fb, wrap));
    const uint64_t frames[] = {0, 1, wrap - 1U, wrap, UINT64_MAX};
    for (size_t k = 0; k < sizeof frames / sizeof frames[0]; k++) {
      pc_fb_fill(&fb, (pc_rgb_t){200, 200, 200}); /* the result does not depend on what was there */
      check_pattern(&fb, frames[k]);
      pc_pattern_draw(&again, frames[k]);
      TEST_ASSERT_EQUAL_MEMORY(fb.pixels, again.pixels, (size_t)fb.width * fb.height * 3U);
    }
    const uint64_t white = (uint64_t)fb.width * fb.height * 3U * 255U;
    for (uint64_t frame = 0; frame < wrap; frame++) {
      pc_pattern_draw(&fb, frame);
      TEST_ASSERT_TRUE(channel_sum(&fb) * 5U <= white);
    }
    pc_fb_free(&fb);
    pc_fb_free(&again);
  }
}

static void test_pattern_at_any_size(void) {
  /* Nothing is written outside the framebuffer, also below 16x8. */
  for (uint32_t w = 1; w <= 20; w++) {
    for (uint32_t h = 1; h <= 20; h++) {
      pc_fb_t fb;
      TEST_ASSERT_TRUE(pc_fb_alloc(&fb, w, h));
      for (uint64_t frame = 0; frame < 24; frame++) {
        pc_pattern_draw(&fb, frame);
      }
      pc_fb_free(&fb);
    }
  }
}

static void test_sweep_time(void) {
  /* One pass of the DMA chain: 8 planes plus the repeated sweeps above the transition bit, per row. */
  TEST_ASSERT_EQUAL_UINT32(13927, pc_panel_sweep_us(&(pc_sweep_t){128, 32, 8, 3, 10000000}));
  TEST_ASSERT_EQUAL_UINT32(7783, pc_panel_sweep_us(&(pc_sweep_t){128, 32, 8, 4, 10000000}));
  TEST_ASSERT_EQUAL_UINT32(3277, pc_panel_sweep_us(&(pc_sweep_t){128, 32, 8, 7, 10000000}));
  TEST_ASSERT_EQUAL_UINT32(0, pc_panel_sweep_us(&(pc_sweep_t){128, 32, 8, 3, 0}));
}

static void test_pixel_clock(void) {
  TEST_ASSERT_EQUAL_UINT32(10000000, pc_panel_pclk_hz(16));
  TEST_ASSERT_EQUAL_UINT32(16000000, pc_panel_pclk_hz(10));
  TEST_ASSERT_EQUAL_UINT32(22857142, pc_panel_pclk_hz(7));
  TEST_ASSERT_EQUAL_UINT32(0, pc_panel_pclk_hz(0));
}

static void test_refresh_rate(void) {
  TEST_ASSERT_EQUAL_UINT32(128, pc_panel_refresh_hz(&(pc_sweep_t){128, 32, 8, 4, 10000000}));
  TEST_ASSERT_EQUAL_UINT32(71, pc_panel_refresh_hz(&(pc_sweep_t){128, 32, 8, 3, 10000000}));
  TEST_ASSERT_EQUAL_UINT32(293, pc_panel_refresh_hz(&(pc_sweep_t){128, 32, 8, 4, 22857142}));
  TEST_ASSERT_EQUAL_UINT32(0, pc_panel_refresh_hz(&(pc_sweep_t){128, 32, 8, 4, 0}));
}

static void test_default_minimum_refresh(void) {
  /* The default minimum makes the library stop at transition bit 4, not 3 (spec 312 AC-4). */
  pc_sweep_t sweep = {pc_panel_fb_width(&k_v0), k_v0.scan, k_v0.color_depth, 3, k_v0.clock_hz};
  TEST_ASSERT_TRUE(k_v0.min_refresh_hz > pc_panel_refresh_hz(&sweep));
  sweep.transition_bit = 4;
  TEST_ASSERT_TRUE(k_v0.min_refresh_hz <= pc_panel_refresh_hz(&sweep));
}

static void test_panel_line(void) {
  char buf[PC_LINE_MAX];
  const pc_panel_line_t line = {
      .board = "devkit_carrier_a1",
      .config = &k_v0,
      .depth = 8,
      .clock_hz = 10000000,
      .refresh_hz = 128,
      .brightness = 15,
      .render_core = 1,
      .net_core = 0,
  };
  const char* want =
      "panelator panel board=devkit_carrier_a1 w=128 h=64 chain=1 scan=32 driver=fm6126a clk_hz=10000000 depth=8 refresh_hz=128 "
      "brightness=15 content_hz=60 render_core=1 net_core=0";
  TEST_ASSERT_EQUAL_INT((int)strlen(want), pc_format_panel(buf, sizeof buf, &line));
  TEST_ASSERT_EQUAL_STRING(want, buf);
  TEST_ASSERT_EQUAL_INT(-1, pc_format_panel(buf, 10, &line));
  TEST_ASSERT_EQUAL_STRING("", buf);
  TEST_ASSERT_EQUAL_INT(-1, pc_format_panel(buf, sizeof buf, NULL));
  TEST_ASSERT_EQUAL_INT(-1, pc_format_panel(NULL, sizeof buf, &line));
  /* clk_hz is the reported clock, not the configured one (spec 312 AC-3). */
  pc_panel_config_t fast = k_v0;
  fast.clock_hz = 20000000;
  pc_panel_line_t other = line;
  other.config = &fast;
  other.clock_hz = 22857142;
  TEST_ASSERT_GREATER_THAN_INT(0, pc_format_panel(buf, sizeof buf, &other));
  TEST_ASSERT_NOT_NULL(strstr(buf, " clk_hz=22857142 "));
}

static void test_panel_error_line(void) {
  char buf[PC_LINE_MAX];
  TEST_ASSERT_GREATER_THAN_INT(0, pc_format_panel_error(buf, sizeof buf, &(pc_panel_failure_t){PC_PANEL_ERR_CONFIG, "scan"}));
  TEST_ASSERT_EQUAL_STRING("panelator panel error=config detail=scan", buf);
  TEST_ASSERT_GREATER_THAN_INT(0, pc_format_panel_error(buf, sizeof buf, &(pc_panel_failure_t){PC_PANEL_ERR_ALLOC, "framebuffer"}));
  TEST_ASSERT_EQUAL_STRING("panelator panel error=alloc detail=framebuffer", buf);
  TEST_ASSERT_GREATER_THAN_INT(0, pc_format_panel_error(buf, sizeof buf, &(pc_panel_failure_t){PC_PANEL_ERR_DRIVER, "begin"}));
  TEST_ASSERT_EQUAL_STRING("panelator panel error=driver detail=begin", buf);
  TEST_ASSERT_EQUAL_INT(-1, pc_format_panel_error(buf, 8, &(pc_panel_failure_t){PC_PANEL_ERR_DRIVER, "begin"}));
  TEST_ASSERT_EQUAL_INT(-1, pc_format_panel_error(buf, sizeof buf, &(pc_panel_failure_t){PC_PANEL_OK, "x"}));
  TEST_ASSERT_EQUAL_INT(-1, pc_format_panel_error(buf, sizeof buf, &(pc_panel_failure_t){PC_PANEL_ERR_DRIVER, NULL}));
}

int main(void) {
  UNITY_BEGIN();
  RUN_TEST(test_config_check_accepts);
  RUN_TEST(test_config_check_refuses);
  RUN_TEST(test_driver_names);
  RUN_TEST(test_framebuffer);
  RUN_TEST(test_pacing_deadlines_do_not_drift);
  RUN_TEST(test_pacing_one_hour);
  RUN_TEST(test_pacing_stall);
  RUN_TEST(test_pacing_edges);
  RUN_TEST(test_pattern);
  RUN_TEST(test_pattern_at_any_size);
  RUN_TEST(test_sweep_time);
  RUN_TEST(test_pixel_clock);
  RUN_TEST(test_refresh_rate);
  RUN_TEST(test_default_minimum_refresh);
  RUN_TEST(test_panel_line);
  RUN_TEST(test_panel_error_line);
  return UNITY_END();
}
