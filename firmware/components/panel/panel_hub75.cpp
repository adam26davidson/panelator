// The glue to ESP32-HUB75-MatrixPanel-DMA (spec 123 AC-4, AC-5, AC-7). The only file that includes the library.
//
// Black before brightness (AC-5): the library's begin() clears both DMA buffers before it starts the DMA output, so
// until panel_set_brightness runs the panel shows black at the library's default brightness, and no LED is lit.
#include <new>

#include "ESP32-HUB75-MatrixPanel-I2S-DMA.h"
#include "esp_heap_caps.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "panel.h"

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

  info->depth = driver->getCfg().getPixelColorDepthBits();
  info->refresh_hz = static_cast<uint32_t>(driver->calculated_refresh_rate);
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
  const uint8_t* source = fb->pixels;
  const int width = static_cast<int>(fb->width);
  const int height = static_cast<int>(fb->height);
  for (int y = 0; y < height; y++) {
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
