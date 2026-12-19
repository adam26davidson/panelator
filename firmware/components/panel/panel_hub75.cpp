// The glue to ESP32-HUB75-MatrixPanel-DMA (spec 123 AC-4, AC-5, AC-7). The only file that includes the library.
//
// Black before brightness (AC-5): the library's begin() clears both DMA buffers before it starts the DMA output, so
// until panel_set_brightness runs the panel shows black at the library's default brightness, and no LED is lit.
#include <cstring>
#include <new>

#include "ESP32-HUB75-MatrixPanel-I2S-DMA.h"
#include "esp_heap_caps.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "panel.h"
#include "pc_hub75.h"
#include "soc/lcd_cam_struct.h"

// The present path writes a changed row pair's bit planes itself (pc_hub75.h, spec 191 AC-16) instead of one
// drawPixelRGB888 call per pixel. It needs two members the library keeps private: the buffer it draws into (fb, the
// back buffer between flips) and its brightness table. They are reached through the explicit instantiation of a member
// pointer, which the language exempts from access checks; nothing of the library is changed.
template <typename Tag, typename Tag::type Member>
struct Expose {
  friend typename Tag::type member(Tag /*tag*/) {
    return Member;
  }
};
struct DrawBuffer {
  using type = frameStruct* MatrixPanel_I2S_DMA::*;
  friend type member(DrawBuffer /*tag*/);
};
struct BrightnessTable {
  using type = uint16_t (MatrixPanel_I2S_DMA::*)[256];
  friend type member(BrightnessTable /*tag*/);
};
template struct Expose<DrawBuffer, &MatrixPanel_I2S_DMA::fb>;
template struct Expose<BrightnessTable, &MatrixPanel_I2S_DMA::lumConvTab>;

namespace {

constexpr int kBuffers = 2;

MatrixPanel_I2S_DMA* s_driver = nullptr;
// What each of the driver's two buffers holds, so that present rewrites only the LEDs that differ.
uint8_t* s_shadow[kBuffers] = {nullptr, nullptr};
int s_back = 0;

// The handover between the presenting task and the present task (spec 183 AC-1, AC-2). Each side owns the driver's
// state only between taking its semaphore and giving the other's, so the library is never touched by two tasks.
StaticSemaphore_t s_flip_wanted_memory;
StaticSemaphore_t s_back_free_memory;
SemaphoreHandle_t s_flip_wanted = nullptr;  // given by panel_present when the back buffer holds a frame
SemaphoreHandle_t s_back_free = nullptr;    // given by the present task when the DMA has let go of the back buffer
uint32_t s_flip_us = 0;                     // written by the present task before it gives s_back_free

// The row-pair conversion. It is used only once the library's own per-pixel path has been seen to leave, in each
// buffer, exactly the bits the conversion computes for pairs that hold colour in both rows; one mismatch and the
// per-pixel path stays for good. So the panel shows what the library would show either way.
constexpr int kPairsToTrust = 16;
pc_hub75_spread_t s_spread;
bool s_spread_ok = false;
int s_pairs_seen[kBuffers] = {0, 0};
bool s_mismatch = false;
bool s_fast = false;

bool lit(const uint8_t* row, size_t bytes) {
  for (size_t i = 0; i < bytes; i++) {
    if (row[i] != 0U) {
      return true;
    }
  }
  return false;
}

// The back buffer's row pair y as the conversion sees it, or false when its shape is not the one the conversion knows.
bool pair_of(int y, uint32_t width, uint32_t depth, pc_hub75_pair_t* pair) {
  const frameStruct* back = s_driver->*member(DrawBuffer{});
  if (back == nullptr || y < 0 || static_cast<size_t>(y) >= back->rowBits.size()) {
    return false;
  }
  const rowBitStruct* row = back->rowBits[static_cast<size_t>(y)].get();
  if (row == nullptr || row->data == nullptr || row->width < width || row->colour_depth != depth) {
    return false;
  }
  *pair = {row->getDataPtr(0), row->width, width, depth};
  return true;
}

// The library's path for the pixels of one row that differ from the shadow, which then holds the row.
void draw_changed(int y, int width, const uint8_t* source, uint8_t* shadow) {
  for (int x = 0; x < width; x++, source += PC_FB_BYTES_PER_LED, shadow += PC_FB_BYTES_PER_LED) {
    // Avoid two out-of-line libc calls for each three-byte pixel on the Xtensa target.
    if (shadow[0] != source[0] || shadow[1] != source[1] || shadow[2] != source[2]) {
      shadow[0] = source[0];
      shadow[1] = source[1];
      shadow[2] = source[2];
      s_driver->drawPixelRGB888(static_cast<int16_t>(x), static_cast<int16_t>(y), source[0], source[1], source[2]);
    }
  }
}

HUB75_I2S_CFG::shift_driver library_driver(pc_driver_t driver) {
  switch (driver) {
    case PC_DRIVER_FM6124:
      return HUB75_I2S_CFG::FM6124;
    case PC_DRIVER_FM6126A:
      return HUB75_I2S_CFG::FM6126A;
    case PC_DRIVER_ICN2038S:
      return HUB75_I2S_CFG::ICN2038S;
    case PC_DRIVER_MBI5124:
      return HUB75_I2S_CFG::MBI5124;
    case PC_DRIVER_DP3246:
      return HUB75_I2S_CFG::DP3246;
    case PC_DRIVER_SHIFTREG:
    case PC_DRIVER_COUNT:
    default:
      return HUB75_I2S_CFG::SHIFTREG;
  }
}

// The pixel clock the LCD peripheral is set to, read from its register: the library rounds the requested clock to a
// whole divider. 0 when the other fields are not what pc_panel_pclk_hz assumes: the 160 MHz PLL, no further division
// of the pixel clock and no fraction.
uint32_t peripheral_clock_hz() {
  if (LCD_CAM.lcd_clock.lcd_clk_sel != 3 || LCD_CAM.lcd_clock.lcd_clk_equ_sysclk != 1 || LCD_CAM.lcd_clock.lcd_clkm_div_b != 0) {
    return 0;
  }
  return pc_panel_pclk_hz(LCD_CAM.lcd_clock.lcd_clkm_div_num);
}

bool allocate(size_t bytes) {
  for (auto& shadow : s_shadow) {
    // Black, as the driver's buffers are after begin().
    shadow = static_cast<uint8_t*>(
        heap_caps_calloc_prefer(1, bytes, 2, MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT));
    if (shadow == nullptr) {
      return false;
    }
  }
  return true;
}

}  // namespace

extern "C" pc_panel_failure_t panel_start(const pc_panel_config_t* config, const board_hub75_pins_t* pins, panel_info_t* info) {
  const size_t bytes = static_cast<size_t>(pc_panel_fb_width(config)) * config->height * PC_FB_BYTES_PER_LED;
  if (!allocate(bytes)) {
    return {PC_PANEL_ERR_ALLOC, "present_buffers"};
  }

  const HUB75_I2S_CFG::i2s_pins map = {static_cast<int8_t>(pins->r1), static_cast<int8_t>(pins->g1), static_cast<int8_t>(pins->b1),
                                       static_cast<int8_t>(pins->r2), static_cast<int8_t>(pins->g2), static_cast<int8_t>(pins->b2),
                                       static_cast<int8_t>(pins->a),  static_cast<int8_t>(pins->b),  static_cast<int8_t>(pins->c),
                                       static_cast<int8_t>(pins->d),  static_cast<int8_t>(pins->e),  static_cast<int8_t>(pins->lat),
                                       static_cast<int8_t>(pins->oe), static_cast<int8_t>(pins->clk)};
  HUB75_I2S_CFG cfg(static_cast<uint16_t>(config->width), static_cast<uint16_t>(config->height), static_cast<uint16_t>(config->chain), map);
  cfg.driver = library_driver(config->driver);
  cfg.i2sspeed = static_cast<HUB75_I2S_CFG::clk_speed>(config->clock_hz);
  cfg.clkphase = config->clkphase;
  cfg.latch_blanking = static_cast<uint8_t>(config->latch_blanking);
  cfg.min_refresh_rate = static_cast<uint16_t>(config->min_refresh_hz);
  cfg.double_buff = true;
  cfg.setPixelColorDepthBits(static_cast<uint8_t>(config->color_depth));

  MatrixPanel_I2S_DMA* driver = new (std::nothrow) MatrixPanel_I2S_DMA(cfg);
  if (driver == nullptr) {
    return {PC_PANEL_ERR_ALLOC, "driver_object"};
  }
  if (!driver->begin()) {
    // Not deleted: the library does not undo a partial start, and this happens at most once per boot.
    return {PC_PANEL_ERR_DRIVER, "begin"};
  }
  // Static, so they cannot fail to be created. The back buffer starts free: the first present waits for nothing.
  s_flip_wanted = xSemaphoreCreateBinaryStatic(&s_flip_wanted_memory);
  s_back_free = xSemaphoreCreateBinaryStatic(&s_back_free_memory);
  (void)xSemaphoreGive(s_back_free);
  s_driver = driver;
  panel_set_brightness(static_cast<uint8_t>(config->boot_brightness));
  s_spread_ok = config->height % 2U == 0U &&
                pc_hub75_spread(&s_spread, driver->*member(BrightnessTable{}), driver->getCfg().getPixelColorDepthBits());

  info->depth = driver->getCfg().getPixelColorDepthBits();
  info->clock_hz = peripheral_clock_hz();
  const pc_sweep_t sweep = {pc_panel_fb_width(config), config->scan, info->depth, static_cast<uint32_t>(driver->get_lsbMsbTransitionBit()),
                            info->clock_hz};
  info->refresh_hz = pc_panel_refresh_hz(&sweep);
  return {PC_PANEL_OK, ""};
}

extern "C" panel_present_t panel_present(const pc_fb_t* fb) {
  if (s_driver == nullptr) {
    return {0, 0};
  }
  // Waits for the previous handover only. With portMAX_DELAY the take returns only with the semaphore.
  const int64_t waits = esp_timer_get_time();
  (void)xSemaphoreTake(s_back_free, portMAX_DELAY);
  const panel_present_t result = {s_flip_us, static_cast<uint32_t>(esp_timer_get_time() - waits)};
  uint8_t* shadow = s_shadow[s_back];
  const int width = static_cast<int>(fb->width);
  const int pairs = static_cast<int>(fb->height) / 2;
  const size_t row_bytes = static_cast<size_t>(width) * PC_FB_BYTES_PER_LED;
  const uint32_t depth = s_driver->getCfg().getPixelColorDepthBits();
  // Row y and row y + pairs share the words of pair y (the panel's two halves are shifted out together).
  for (int y = 0; y < pairs; y++) {
    const uint8_t* top = fb->pixels + static_cast<size_t>(y) * row_bytes;
    const uint8_t* bottom = top + static_cast<size_t>(pairs) * row_bytes;
    uint8_t* top_shadow = shadow + static_cast<size_t>(y) * row_bytes;
    uint8_t* bottom_shadow = top_shadow + static_cast<size_t>(pairs) * row_bytes;
    if (std::memcmp(top, top_shadow, row_bytes) == 0 && std::memcmp(bottom, bottom_shadow, row_bytes) == 0) {
      continue;
    }
    pc_hub75_pair_t pair;
    if (s_fast && pair_of(y, static_cast<uint32_t>(width), depth, &pair)) {
      pc_hub75_write_pair(&pair, top, bottom, &s_spread);
      std::memcpy(top_shadow, top, row_bytes);
      std::memcpy(bottom_shadow, bottom, row_bytes);
      continue;
    }
    draw_changed(y, width, top, top_shadow);
    draw_changed(y + pairs, width, bottom, bottom_shadow);
    // Until it is trusted, the conversion is checked against what the library just wrote.
    if (s_spread_ok && !s_mismatch && lit(top, row_bytes) && lit(bottom, row_bytes)) {
      if (!pair_of(y, static_cast<uint32_t>(width), depth, &pair) || !pc_hub75_pair_matches(&pair, top, bottom, &s_spread)) {
        s_mismatch = true;
      } else if (++s_pairs_seen[s_back] >= kPairsToTrust && s_pairs_seen[s_back ^ 1] >= kPairsToTrust) {
        s_fast = true;
      }
    }
  }
  // An odd last row has no pair: the library's path.
  if (fb->height % 2U != 0U) {
    const size_t last = static_cast<size_t>(fb->height) - 1U;
    draw_changed(static_cast<int>(last), width, fb->pixels + last * row_bytes, shadow + last * row_bytes);
  }
  s_back ^= 1;
  (void)xSemaphoreGive(s_flip_wanted);
  return result;
}

extern "C" void panel_present_task(void* arg) {
  (void)arg;
  for (;;) {
    (void)xSemaphoreTake(s_flip_wanted, portMAX_DELAY);
    const int64_t start = esp_timer_get_time();
    // The pinned S3 backend blocks on a semaphore until EOF of the TARGET chain proves the old
    // buffer is no longer read. No additional sweep delay is needed (or safe for our content rate).
    s_driver->flipDMABuffer();
    s_flip_us = static_cast<uint32_t>(esp_timer_get_time() - start);
    (void)xSemaphoreGive(s_back_free);
  }
}

extern "C" void panel_set_brightness(uint8_t value) {
  if (s_driver != nullptr) {
    s_driver->setBrightness8(value);
  }
}
