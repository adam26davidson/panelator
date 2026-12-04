// The glue to ESP32-HUB75-MatrixPanel-DMA (spec 123 AC-4, AC-5, AC-7). The only file that includes the library.
//
// Black before brightness (AC-5): the library's begin() clears both DMA buffers before it starts the DMA output, so
// until panel_set_brightness runs the panel shows black at the library's default brightness, and no LED is lit.
#include <cstring>
#include <new>

#include "ESP32-HUB75-MatrixPanel-I2S-DMA.h"
#include "esp_err.h"
#include "esp_heap_caps.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "panel.h"

namespace {

constexpr int kBuffers = 2;
constexpr int64_t kReleaseMarginUs = 200;

MatrixPanel_I2S_DMA* s_driver = nullptr;
// What each of the driver's two buffers holds, so that present rewrites only the LEDs that differ.
uint8_t* s_shadow[kBuffers] = {nullptr, nullptr};
int s_back = 0;
// After a flip the DMA may read the old buffer until its pass over the frame ends: not drawn into before then.
int64_t s_release_us = 0;
int64_t s_sweep_us = 0;
SemaphoreHandle_t s_released = nullptr;
esp_timer_handle_t s_release_timer = nullptr;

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

// The clock the library's ESP32-S3 backend really sets for a requested speed (its divider of the 160 MHz source).
uint32_t real_pixel_clock_hz(uint32_t requested_hz) {
  if (requested_hz <= 10000000U) {
    return 10000000U;
  }
  return requested_hz < 20000000U ? 16000000U : 160000000U / 7U;
}

void on_released(void* arg) {
  (void)xSemaphoreGive(static_cast<SemaphoreHandle_t>(arg));
}

// Blocks, without spinning, until the back buffer is no longer read by the DMA.
void wait_for_back_buffer() {
  const int64_t wait_us = s_release_us - esp_timer_get_time();
  if (wait_us <= 0) {
    return;
  }
  ESP_ERROR_CHECK(esp_timer_start_once(s_release_timer, static_cast<uint64_t>(wait_us)));
  (void)xSemaphoreTake(s_released, portMAX_DELAY);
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
  s_released = xSemaphoreCreateBinary();
  if (s_released == nullptr) {
    return false;
  }
  esp_timer_create_args_t args = {};
  args.callback = on_released;
  args.arg = s_released;
  args.name = "panel_release";
  return esp_timer_create(&args, &s_release_timer) == ESP_OK;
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
  s_driver = driver;
  panel_set_brightness(static_cast<uint8_t>(config->boot_brightness));

  info->depth = driver->getCfg().getPixelColorDepthBits();
  info->refresh_hz = static_cast<uint32_t>(driver->calculated_refresh_rate);
  const pc_sweep_t sweep = {pc_panel_fb_width(config), config->height / 2U, info->depth,
                            static_cast<uint32_t>(driver->get_lsbMsbTransitionBit()), real_pixel_clock_hz(config->clock_hz)};
  s_sweep_us = static_cast<int64_t>(pc_panel_sweep_us(&sweep)) + kReleaseMarginUs;
  return {PC_PANEL_OK, ""};
}

extern "C" void panel_present(const pc_fb_t* fb) {
  if (s_driver == nullptr) {
    return;
  }
  wait_for_back_buffer();
  uint8_t* shadow = s_shadow[s_back];
  const uint8_t* source = fb->pixels;
  const int width = static_cast<int>(fb->width);
  const int height = static_cast<int>(fb->height);
  for (int y = 0; y < height; y++) {
    for (int x = 0; x < width; x++, source += PC_FB_BYTES_PER_LED, shadow += PC_FB_BYTES_PER_LED) {
      if (std::memcmp(shadow, source, PC_FB_BYTES_PER_LED) != 0) {
        std::memcpy(shadow, source, PC_FB_BYTES_PER_LED);
        s_driver->drawPixelRGB888(static_cast<int16_t>(x), static_cast<int16_t>(y), source[0], source[1], source[2]);
      }
    }
  }
  s_driver->flipDMABuffer();
  s_release_us = esp_timer_get_time() + s_sweep_us;
  s_back ^= 1;
}

extern "C" void panel_set_brightness(uint8_t value) {
  if (s_driver != nullptr) {
    s_driver->setBrightness8(value);
  }
}
