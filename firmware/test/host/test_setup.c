/* The setup screens of spec 235: the choice of AC-10, the drawing of AC-11 and the button of AC-13 (AC-17). */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "pc_button.h"
#include "pc_fb.h"
#include "pc_layer.h"
#include "pc_setup.h"
#include "pc_text.h"
#include "qrcodegen.h"
#include "unity.h"

void setUp(void) {
}
void tearDown(void) {
}

/* ---- AC-10: the choice, for every combination of its inputs ---- */

static pc_setup_screen_t expected_choice(bool pattern, bool held, bool code, bool running, bool portal, bool claimed) {
  /* The spec's list, top to bottom, as a table of conditions. */
  const struct {
    bool applies;
    pc_setup_screen_t screen;
  } rules[] = {{pattern, PC_SETUP_NONE}, {held, PC_SETUP_RESET},    {code, PC_SETUP_CODE},
               {running, PC_SETUP_NONE}, {portal, PC_SETUP_PORTAL}, {claimed, PC_SETUP_CLAIMED}};
  for (size_t i = 0; i < sizeof rules / sizeof rules[0]; i++) {
    if (rules[i].applies) {
      return rules[i].screen;
    }
  }
  return PC_SETUP_NONE;
}

static void the_choice_for_every_combination(void) {
  for (unsigned bits = 0; bits < 64U; bits++) {
    const pc_setup_inputs_t in = {.pattern = (bits & 1U) != 0U,
                                  .button_held = (bits & 2U) != 0U,
                                  .code_valid = (bits & 4U) != 0U,
                                  .screen_running = (bits & 8U) != 0U,
                                  .portal_running = (bits & 16U) != 0U,
                                  .claimed = (bits & 32U) != 0U};
    char msg[32];
    (void)snprintf(msg, sizeof msg, "inputs %u", bits);
    TEST_ASSERT_EQUAL_INT_MESSAGE(
        expected_choice(in.pattern, in.button_held, in.code_valid, in.screen_running, in.portal_running, in.claimed), pc_setup_choose(&in),
        msg);
  }
  TEST_ASSERT_EQUAL_INT(PC_SETUP_NONE, pc_setup_choose(NULL));
}

static void the_names(void) {
  TEST_ASSERT_EQUAL_STRING("none", pc_setup_name(PC_SETUP_NONE));
  TEST_ASSERT_EQUAL_STRING("portal", pc_setup_name(PC_SETUP_PORTAL));
  TEST_ASSERT_EQUAL_STRING("code", pc_setup_name(PC_SETUP_CODE));
  TEST_ASSERT_EQUAL_STRING("claimed", pc_setup_name(PC_SETUP_CLAIMED));
  TEST_ASSERT_EQUAL_STRING("reset", pc_setup_name(PC_SETUP_RESET));
  TEST_ASSERT_EQUAL_STRING("unknown", pc_setup_name(PC_SETUP_COUNT));
}

/* ---- AC-13: the button, on a fake clock read every 50 ms ---- */

typedef struct {
  pc_button_t button;
  uint32_t now;
  uint32_t held_ms;
  int held;
  int released;
  int wipes;
  int restarts;
} rig_t;

static void rig_read(rig_t* rig, bool pressed) {
  switch (pc_button_step(&rig->button, pressed, rig->now, &rig->held_ms)) {
    case PC_BUTTON_HELD:
      rig->held++;
      break;
    case PC_BUTTON_RELEASED:
      rig->released++;
      break;
    case PC_BUTTON_WIPE:
      rig->wipes++;
      break;
    case PC_BUTTON_RESTART:
      rig->restarts++;
      break;
    case PC_BUTTON_NONE:
    default:
      break;
  }
  rig->now += 50U;
}

/* Reads for ms milliseconds, a read every 50 ms. */
static void rig_for(rig_t* rig, bool pressed, uint32_t ms) {
  for (uint32_t t = 0; t < ms; t += 50U) {
    rig_read(rig, pressed);
  }
}

static rig_t new_rig(uint32_t start) {
  rig_t rig;
  memset(&rig, 0, sizeof rig);
  pc_button_init(&rig.button);
  rig.now = start;
  return rig;
}

static void a_bounce_counts_nothing(void) {
  rig_t rig = new_rig(1000);
  rig_read(&rig, true);
  rig_read(&rig, false);
  rig_read(&rig, true);
  rig_read(&rig, false);
  rig_for(&rig, false, 3000);
  TEST_ASSERT_FALSE(pc_button_reset_active(&rig.button));
  TEST_ASSERT_EQUAL_INT(0, rig.held + rig.released + rig.wipes + rig.restarts);
  /* Held in a steady 3 s, with one dropped read in the middle: the hold restarts from the release's count only when
   * two reads agree, so a single low read does not end it. */
  rig_for(&rig, true, 1000);
  rig_read(&rig, false);
  rig_for(&rig, true, 1500);
  TEST_ASSERT_EQUAL_INT(1, rig.held);
  TEST_ASSERT_TRUE(pc_button_reset_active(&rig.button));
}

static void a_release_before_two_seconds_is_silent(void) {
  rig_t rig = new_rig(0);
  rig_for(&rig, true, 1900);
  rig_for(&rig, false, 200);
  TEST_ASSERT_EQUAL_INT(0, rig.held + rig.released + rig.wipes + rig.restarts);
  TEST_ASSERT_FALSE(pc_button_reset_active(&rig.button));
}

static void two_seconds_is_a_hold_and_a_release_before_ten_is_reported(void) {
  rig_t rig = new_rig(5000);
  rig_for(&rig, true, 1950);
  TEST_ASSERT_EQUAL_INT(0, rig.held);
  rig_for(&rig, true, 150);
  TEST_ASSERT_EQUAL_INT(1, rig.held);
  TEST_ASSERT_TRUE(pc_button_reset_active(&rig.button));
  rig_for(&rig, true, 7850); /* the press counted at its second read, 5050; the last read held is at 14950 */
  rig_for(&rig, false, 200);
  TEST_ASSERT_EQUAL_INT(1, rig.held);
  TEST_ASSERT_EQUAL_INT(1, rig.released);
  TEST_ASSERT_EQUAL_INT(0, rig.wipes);
  TEST_ASSERT_EQUAL_INT(0, rig.restarts);
  TEST_ASSERT_FALSE(pc_button_reset_active(&rig.button));
  /* The press counted at its second read (5050), the release at its second read (15000). */
  TEST_ASSERT_EQUAL_UINT32(9950, rig.held_ms);
}

static void ten_seconds_wipes_at_once_and_the_release_restarts(void) {
  rig_t rig = new_rig(0);
  rig_for(&rig, true, 10100);
  TEST_ASSERT_EQUAL_INT(1, rig.held);
  TEST_ASSERT_EQUAL_INT(1, rig.wipes);
  TEST_ASSERT_EQUAL_INT(0, rig.restarts);
  TEST_ASSERT_TRUE(pc_button_reset_active(&rig.button));
  TEST_ASSERT_EQUAL_UINT32(0, pc_button_seconds_left(&rig.button, rig.now));
  rig_for(&rig, true, 5000); /* the wipe is not repeated */
  TEST_ASSERT_EQUAL_INT(1, rig.wipes);
  rig_for(&rig, false, 150);
  TEST_ASSERT_EQUAL_INT(1, rig.restarts);
  TEST_ASSERT_EQUAL_INT(0, rig.released);
  TEST_ASSERT_FALSE(pc_button_reset_active(&rig.button));
  /* A later press starts afresh. */
  rig_for(&rig, true, 2200);
  TEST_ASSERT_EQUAL_INT(2, rig.held);
  TEST_ASSERT_EQUAL_INT(1, rig.wipes);
}

static void the_countdown_counts_whole_seconds_left(void) {
  rig_t rig = new_rig(0);
  rig_for(&rig, true, 2100);
  const uint32_t press = 50U;
  TEST_ASSERT_EQUAL_UINT32(10, pc_button_seconds_left(&rig.button, press));
  TEST_ASSERT_EQUAL_UINT32(8, pc_button_seconds_left(&rig.button, press + 2000U));
  TEST_ASSERT_EQUAL_UINT32(1, pc_button_seconds_left(&rig.button, press + 9999U));
  TEST_ASSERT_EQUAL_UINT32(0, pc_button_seconds_left(&rig.button, press + 10000U));
}

static void the_clock_may_wrap(void) {
  rig_t rig = new_rig(UINT32_MAX - 1000U);
  rig_for(&rig, true, 2200);
  TEST_ASSERT_EQUAL_INT(1, rig.held);
  rig_for(&rig, false, 100);
  TEST_ASSERT_EQUAL_INT(1, rig.released);
  TEST_ASSERT_LESS_THAN_UINT32(2500, rig.held_ms);
}

/* ---- AC-11: the drawing ---- */

typedef struct {
  uint32_t width;
  uint32_t height;
} size_case_t;

static const size_case_t k_sizes[] = {{128, 64}, {64, 32}, {256, 64}};
#define SIZES (sizeof k_sizes / sizeof k_sizes[0])

/* The oracle: a layer of the same size, drawn with the text calls and per-pixel rules, compared with the frame. */
typedef struct {
  pc_layer_t layer;
  uint8_t* bytes;
} oracle_t;

static oracle_t oracle_new(const pc_fb_t* fb) {
  oracle_t o;
  memset(&o, 0, sizeof o);
  o.bytes = calloc((size_t)fb->width * fb->height, PC_LAYER_BYTES_PER_LED);
  TEST_ASSERT_NOT_NULL(o.bytes);
  o.layer.width = fb->width;
  o.layer.height = fb->height;
  o.layer.pixels = o.bytes;
  for (size_t i = 0; i < (size_t)fb->width * fb->height; i++) {
    o.bytes[i * PC_LAYER_BYTES_PER_LED + 3U] = 0xFF;
  }
  return o;
}

static void oracle_text(oracle_t* o, int font, int x, int y, const char* text) {
  (void)pc_text(&o->layer, font, x, y, (const uint8_t*)text, strlen(text), 0xFFFFFFFFU);
}

static void oracle_expect(const oracle_t* o, const pc_fb_t* fb) {
  for (uint32_t y = 0; y < fb->height; y++) {
    for (uint32_t x = 0; x < fb->width; x++) {
      const uint8_t* want = o->bytes + ((size_t)y * fb->width + x) * PC_LAYER_BYTES_PER_LED;
      const pc_rgb_t got = pc_fb_get(fb, (int32_t)x, (int32_t)y);
      if (want[0] != got.r || want[1] != got.g || want[2] != got.b) {
        char msg[64];
        (void)snprintf(msg, sizeof msg, "pixel %u,%u of %ux%u", x, y, fb->width, fb->height);
        TEST_FAIL_MESSAGE(msg);
      }
    }
  }
}

static void oracle_free(oracle_t* o) {
  free(o->bytes);
}

static unsigned lit(const pc_fb_t* fb) {
  unsigned n = 0;
  for (size_t i = 0; i < (size_t)fb->width * fb->height * PC_FB_BYTES_PER_LED; i++) {
    n += fb->pixels[i] != 0U;
  }
  return n;
}

#define PORTAL_NAME "panelator-7K3Q"
#define PORTAL_PASSWORD "Tn4m8x2WqZ"
#define PORTAL_TEXT "WIFI:T:WPA;S:" PORTAL_NAME ";P:" PORTAL_PASSWORD ";;"

static void drawn(pc_fb_t* fb, const size_case_t* size, const pc_setup_content_t* content) {
  TEST_ASSERT_TRUE(pc_fb_alloc(fb, size->width, size->height));
  /* Garbage first: the drawing must paint the whole frame. */
  memset(fb->pixels, 0x5A, (size_t)fb->width * fb->height * PC_FB_BYTES_PER_LED);
  TEST_ASSERT_TRUE(pc_setup_draw(fb, content));
}

static void the_code_is_centred_on_every_panel(void) {
  /* The 8x16 font when the 9 characters fit the width (72 columns), else 5x8 (45 columns). */
  const struct {
    int font;
    int x;
    int y;
  } want[SIZES] = {{2, 28, 24}, {1, 9, 12}, {2, 92, 24}};
  for (size_t i = 0; i < SIZES; i++) {
    pc_fb_t fb;
    const pc_setup_content_t content = {.screen = PC_SETUP_CODE, .code = "K3Q7-W2XM"};
    drawn(&fb, &k_sizes[i], &content);
    oracle_t o = oracle_new(&fb);
    oracle_text(&o, want[i].font, want[i].x, want[i].y, "K3Q7-W2XM");
    oracle_expect(&o, &fb);
    oracle_free(&o);
    pc_fb_free(&fb);
  }
}

static void reset_counts_down_then_says_release(void) {
  const struct {
    int font;
    int x;
    int y;
  } want[SIZES] = {{2, 24, 24}, {1, 7, 12}, {2, 88, 24}};
  for (size_t i = 0; i < SIZES; i++) {
    pc_fb_t fb;
    pc_setup_content_t content = {.screen = PC_SETUP_RESET, .reset_seconds_left = 8};
    drawn(&fb, &k_sizes[i], &content);
    oracle_t o = oracle_new(&fb);
    oracle_text(&o, want[i].font, want[i].x, want[i].y, "Reset in 8");
    oracle_expect(&o, &fb);
    oracle_free(&o);
    content.reset_release = true;
    pc_fb_free(&fb);
    drawn(&fb, &k_sizes[i], &content);
    TEST_ASSERT_GREATER_THAN_UINT(0, lit(&fb));
    pc_fb_free(&fb);
  }
  /* "Release" is 7 characters: 56 columns of 8x16 on the first panel, which has the width, and on the second. */
  pc_fb_t fb;
  const pc_setup_content_t release = {.screen = PC_SETUP_RESET, .reset_release = true};
  drawn(&fb, &k_sizes[0], &release);
  oracle_t o = oracle_new(&fb);
  oracle_text(&o, 2, 36, 24, "Release");
  oracle_expect(&o, &fb);
  oracle_free(&o);
  pc_fb_free(&fb);
  drawn(&fb, &k_sizes[1], &release);
  o = oracle_new(&fb);
  oracle_text(&o, 2, 4, 8, "Release");
  oracle_expect(&o, &fb);
  oracle_free(&o);
  pc_fb_free(&fb);
}

static void claimed_has_the_name_and_a_green_tick(void) {
  /* 8x16: the 14-character name is 112 columns; a 16-row tick below; the block of 32 rows centred. On the small panel
   * the name is broken in 5x8 at 12 characters, 2 lines, and the 8-row tick makes 24 rows. */
  const struct {
    int font;
    int x[2];
    int y;
    const char* line[2];
    int side;
  } want[SIZES] = {
      {2, {8, 0}, 16, {PORTAL_NAME, ""}, 16}, {1, {2, 27}, 4, {"panelator-7K", "3Q"}, 8}, {2, {72, 0}, 16, {PORTAL_NAME, ""}, 16}};
  for (size_t i = 0; i < SIZES; i++) {
    pc_fb_t fb;
    const pc_setup_content_t content = {.screen = PC_SETUP_CLAIMED, .name = PORTAL_NAME};
    drawn(&fb, &k_sizes[i], &content);
    oracle_t o = oracle_new(&fb);
    for (int l = 0; l < 2; l++) {
      if (want[i].line[l][0] != '\0') {
        oracle_text(&o, want[i].font, want[i].x[l], want[i].y + l * want[i].side, want[i].line[l]);
      }
    }
    /* Every other lit pixel is green, inside the square of the line height, centred below the text. */
    const int rows = (want[i].line[1][0] != '\0' ? 2 : 1) * want[i].side;
    const int left = ((int)fb.width - want[i].side) / 2;
    const int top = want[i].y + rows;
    unsigned green = 0;
    for (int y = 0; y < (int)fb.height; y++) {
      for (int x = 0; x < (int)fb.width; x++) {
        const pc_rgb_t p = pc_fb_get(&fb, x, y);
        if (p.r == 0U && p.g == 0xFFU && p.b == 0U) {
          TEST_ASSERT_TRUE(x >= left && x < left + want[i].side && y >= top && y < top + want[i].side);
          green++;
          o.bytes[((size_t)y * fb.width + (size_t)x) * PC_LAYER_BYTES_PER_LED + 1U] = 0xFF;
        }
      }
    }
    TEST_ASSERT_GREATER_OR_EQUAL_UINT(want[i].side, green);
    /* The two segments meet at one foot: a pixel of the tick's bottom rows and one of its right-hand top. */
    TEST_ASSERT_EQUAL_UINT8(0xFF, pc_fb_get(&fb, left + want[i].side - 1, top).g);
    TEST_ASSERT_EQUAL_UINT8(0xFF, pc_fb_get(&fb, left, top + want[i].side / 2).g);
    oracle_expect(&o, &fb);
    oracle_free(&o);
    pc_fb_free(&fb);
  }
}

static const char* const k_reference[] = {
    "11111110101010100111001111111", "10000010110101100110101000001", "10111010011001001010001011101", "10111010100100101110101011101",
    "10111010001010011111001011101", "10000010001000101111101000001", "11111110101010101010101111111", "00000000110110000111000000000",
    "10110111010110110010001001011", "11110000101000100111101010110", "01000111100110101000101011110", "10101101000001100011100001000",
    "01111010010000100110100111100", "11000001110101011111011000000", "11010010110110001101101111111", "00011100001100011000010001000",
    "11001110000101101110110011101", "00100101100010111010100000001", "10111111110011010010010110000", "00011001111110011110010100111",
    "01001011000110011100111110111", "00000000101101101100100010100", "11111110110111100001101010010", "10000010100101100010100010000",
    "10111010011010011000111111011", "10111010101010101111110101101", "10111010111100001000000100101", "10000010001010100010101011010",
    "11111110101101011001101101110",
};

/* Spec 235 AC-17: the matrix above was made by another encoder, the Python package segno 1.6.6, as
 *   python -I -c "import segno; q = segno.make('WIFI:T:WPA;S:panelator-7K3Q;P:Tn4m8x2WqZ;;', error='M', micro=False, boost_error=False,
 * version=3); print(*[''.join(map(str, r)) for r in q.matrix], sep='\n')" (segno chooses its mask by the same penalty rules; version 3 and
 * level M are what the library chooses for the text: the smallest version that holds it, with the level raised as far as that version
 * allows). */
static void the_library_matrix_equals_one_from_another_encoder(void) {
  uint8_t* buffers = malloc(2U * (size_t)qrcodegen_BUFFER_LEN_MAX);
  TEST_ASSERT_NOT_NULL(buffers);
  char text[256];
  TEST_ASSERT_GREATER_THAN_INT(0, pc_setup_portal_text(text, sizeof text, PORTAL_NAME, PORTAL_PASSWORD));
  TEST_ASSERT_EQUAL_STRING(PORTAL_TEXT, text);
  TEST_ASSERT_TRUE(qrcodegen_encodeText(text, buffers + qrcodegen_BUFFER_LEN_MAX, buffers, qrcodegen_Ecc_LOW, qrcodegen_VERSION_MIN,
                                        qrcodegen_VERSION_MAX, qrcodegen_Mask_AUTO, true));
  const int size = qrcodegen_getSize(buffers);
  TEST_ASSERT_EQUAL_INT((int)(sizeof k_reference / sizeof k_reference[0]), size);
  for (int y = 0; y < size; y++) {
    TEST_ASSERT_EQUAL_INT((int)strlen(k_reference[y]), size);
    for (int x = 0; x < size; x++) {
      TEST_ASSERT_EQUAL_INT_MESSAGE(k_reference[y][x] == '1', qrcodegen_getModule(buffers, x, y), "module");
    }
  }
  free(buffers);
}

/* The portal on each panel: the largest whole scale for which (size + 8) * s fits the height and the width. */
static void the_portal_reads_back_as_the_library_matrix(void) {
  const int scales[SIZES] = {1, 0, 1};
  uint8_t* buffers = malloc(2U * (size_t)qrcodegen_BUFFER_LEN_MAX);
  TEST_ASSERT_NOT_NULL(buffers);
  TEST_ASSERT_TRUE(qrcodegen_encodeText(PORTAL_TEXT, buffers + qrcodegen_BUFFER_LEN_MAX, buffers, qrcodegen_Ecc_LOW, qrcodegen_VERSION_MIN,
                                        qrcodegen_VERSION_MAX, qrcodegen_Mask_AUTO, true));
  const int size = qrcodegen_getSize(buffers);
  const int side = size + 8;
  for (size_t i = 0; i < SIZES; i++) {
    pc_fb_t fb;
    const pc_setup_content_t content = {.screen = PC_SETUP_PORTAL, .name = PORTAL_NAME, .password = PORTAL_PASSWORD};
    drawn(&fb, &k_sizes[i], &content);
    const int s = scales[i];
    oracle_t o = oracle_new(&fb);
    int text_x = 0;
    int text_room = (int)fb.width;
    if (s > 0) {
      const int top = ((int)fb.height - side * s) / 2;
      for (int y = 0; y < side * s; y++) {
        for (int x = 0; x < side * s; x++) {
          const int mx = x / s - 4;
          const int my = y / s - 4;
          const bool dark = mx >= 0 && my >= 0 && mx < size && my < size && qrcodegen_getModule(buffers, mx, my);
          if (!dark) {
            uint8_t* px = o.bytes + ((size_t)(top + y) * fb.width + (size_t)x) * PC_LAYER_BYTES_PER_LED;
            px[0] = px[1] = px[2] = 0xFF;
          }
          /* Read back at each module's centre, as a scanner would. */
          if (x % s == s / 2 && y % s == s / 2 && mx >= 0 && my >= 0 && mx < size && my < size) {
            const pc_rgb_t p = pc_fb_get(&fb, x, top + y);
            TEST_ASSERT_EQUAL_UINT8(dark ? 0 : 0xFF, p.r);
            TEST_ASSERT_EQUAL_UINT8(dark ? 0 : 0xFF, p.g);
            TEST_ASSERT_EQUAL_UINT8(dark ? 0 : 0xFF, p.b);
          }
        }
      }
      text_x = side * s + 2;
      text_room = (int)fb.width - text_x;
    }
    /* The texts in 5x8, broken at the room's width, centred vertically as one block. */
    const int per_line = text_room / 5;
    const int name_lines = ((int)strlen(PORTAL_NAME) + per_line - 1) / per_line;
    const int pass_lines = ((int)strlen(PORTAL_PASSWORD) + per_line - 1) / per_line;
    int y = ((int)fb.height - 8 * (name_lines + pass_lines)) / 2;
    const char* const texts[2] = {PORTAL_NAME, PORTAL_PASSWORD};
    for (int t = 0; t < 2; t++) {
      for (const char* at = texts[t]; *at != '\0';) {
        char line[64];
        (void)snprintf(line, sizeof line, "%.*s", per_line, at);
        oracle_text(&o, 1, text_x, y, line);
        y += 8;
        at += strlen(line);
      }
    }
    oracle_expect(&o, &fb);
    oracle_free(&o);
    pc_fb_free(&fb);
  }
  free(buffers);
}

static void a_portal_without_room_for_the_code_draws_only_texts(void) {
  /* The matrix is 29 modules, 37 with the quiet zone: no scale fits a panel 36 rows high. */
  pc_fb_t fb;
  const size_case_t narrow = {128, 36};
  const pc_setup_content_t content = {.screen = PC_SETUP_PORTAL, .name = PORTAL_NAME, .password = PORTAL_PASSWORD};
  drawn(&fb, &narrow, &content);
  oracle_t o = oracle_new(&fb);
  oracle_text(&o, 1, 0, 10, PORTAL_NAME);
  oracle_text(&o, 1, 0, 18, PORTAL_PASSWORD);
  oracle_expect(&o, &fb);
  oracle_free(&o);
  pc_fb_free(&fb);
}

static void a_line_that_does_not_fit_the_height_is_not_drawn(void) {
  char text[301];
  memset(text, 'W', sizeof text - 1U);
  text[sizeof text - 1U] = '\0';
  pc_fb_t fb;
  const size_case_t odd = {64, 20};
  const pc_setup_content_t content = {.screen = PC_SETUP_CODE, .code = text};
  drawn(&fb, &odd, &content);
  /* 5x8 lines: two fit in 20 rows (16), the third would end at row 24; the block starts at row 0. */
  for (uint32_t y = 16; y < fb.height; y++) {
    for (uint32_t x = 0; x < fb.width; x++) {
      TEST_ASSERT_EQUAL_UINT8(0, pc_fb_get(&fb, (int32_t)x, (int32_t)y).r);
    }
  }
  TEST_ASSERT_GREATER_THAN_UINT(0, lit(&fb));
  pc_fb_free(&fb);
}

static void drawing_refuses_what_it_cannot_draw(void) {
  pc_fb_t fb;
  TEST_ASSERT_TRUE(pc_fb_alloc(&fb, 64, 32));
  const pc_setup_content_t none = {.screen = PC_SETUP_NONE};
  TEST_ASSERT_FALSE(pc_setup_draw(&fb, &none));
  TEST_ASSERT_FALSE(pc_setup_draw(&fb, NULL));
  TEST_ASSERT_FALSE(pc_setup_draw(NULL, &none));
  TEST_ASSERT_EQUAL_UINT(0, lit(&fb));
  /* Missing texts draw as empty ones. */
  const pc_setup_content_t empty = {.screen = PC_SETUP_PORTAL};
  TEST_ASSERT_TRUE(pc_setup_draw(&fb, &empty));
  pc_fb_free(&fb);
  char tiny[8];
  TEST_ASSERT_EQUAL_INT(-1, pc_setup_portal_text(tiny, sizeof tiny, "a", "b"));
  TEST_ASSERT_EQUAL_STRING("", tiny);
}

int main(void) {
  UNITY_BEGIN();
  RUN_TEST(the_choice_for_every_combination);
  RUN_TEST(the_names);
  RUN_TEST(a_bounce_counts_nothing);
  RUN_TEST(a_release_before_two_seconds_is_silent);
  RUN_TEST(two_seconds_is_a_hold_and_a_release_before_ten_is_reported);
  RUN_TEST(ten_seconds_wipes_at_once_and_the_release_restarts);
  RUN_TEST(the_countdown_counts_whole_seconds_left);
  RUN_TEST(the_clock_may_wrap);
  RUN_TEST(the_code_is_centred_on_every_panel);
  RUN_TEST(reset_counts_down_then_says_release);
  RUN_TEST(claimed_has_the_name_and_a_green_tick);
  RUN_TEST(the_library_matrix_equals_one_from_another_encoder);
  RUN_TEST(the_portal_reads_back_as_the_library_matrix);
  RUN_TEST(a_portal_without_room_for_the_code_draws_only_texts);
  RUN_TEST(a_line_that_does_not_fit_the_height_is_not_drawn);
  RUN_TEST(drawing_refuses_what_it_cannot_draw);
  return UNITY_END();
}
