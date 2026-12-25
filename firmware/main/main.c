/* Boot, print the banner naming the image's commit, start the panel and its render task, report health every few
 * seconds. All line text and the reset-count rule live in panelator_core; this file is the ESP-IDF glue. */
#include <inttypes.h>
#include <stddef.h>
#include <stdint.h>

#include "board.h"
#include "board_time.h"
#include "button.h"
#include "console.h"
#include "esp_flash.h"
#include "esp_heap_caps.h"
#include "esp_log.h"
#include "esp_psram.h"
#include "esp_system.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "nvs.h"
#include "nvs_flash.h"
#include "panel.h"
#include "panelator_core.h"
#include "pc_fb.h"
#include "pc_lines.h"
#include "pc_screen_lines.h"
#include "pn_runtime.h"
#include "portal_diag.h"
#if CONFIG_PANELATOR_PORTAL_DIAG
#include "net.h"
#endif
#include "pn_assets.h"
#include "provisioning/wipe.h"
#include "relay.h"
#include "render.h"
#include "storage.h"
#include "tasks.h"

#define STATUS_PERIOD_MS 5000U
#define NVS_NAMESPACE "diag"
#define NVS_KEY_SHA "sha"
#define NVS_KEY_RESETS "resets"
#define SHA_BUF 64U
#define MB (1024U * 1024U)

static const char* const TAG = "panelator";

static pc_reset_reason_t map_reset_reason(esp_reset_reason_t reason) {
  switch (reason) {
    case ESP_RST_POWERON:
      return PC_RESET_POWERON;
    case ESP_RST_EXT:
      return PC_RESET_EXT;
    case ESP_RST_SW:
      return PC_RESET_SW;
    case ESP_RST_PANIC:
      return PC_RESET_PANIC;
    case ESP_RST_INT_WDT:
      return PC_RESET_INT_WDT;
    case ESP_RST_TASK_WDT:
      return PC_RESET_TASK_WDT;
    case ESP_RST_WDT:
      return PC_RESET_WDT;
    case ESP_RST_DEEPSLEEP:
      return PC_RESET_DEEPSLEEP;
    case ESP_RST_BROWNOUT:
      return PC_RESET_BROWNOUT;
    case ESP_RST_SDIO:
      return PC_RESET_SDIO;
    case ESP_RST_USB:
      return PC_RESET_USB;
    case ESP_RST_JTAG:
      return PC_RESET_JTAG;
    default:
      return PC_RESET_UNKNOWN;
  }
}

/* Applies the reset-count rule against NVS; returns the count to report, or -1 when NVS fails. */
static int32_t update_reset_count(pc_reset_reason_t reason) {
  esp_err_t err = nvs_flash_init();
  if (err == ESP_ERR_NVS_NO_FREE_PAGES || err == ESP_ERR_NVS_NEW_VERSION_FOUND) {
    err = nvs_flash_erase();
    if (err == ESP_OK) {
      err = nvs_flash_init();
    }
  }
  if (err != ESP_OK) {
    ESP_LOGW(TAG, "nvs init: %s", esp_err_to_name(err));
    return -1;
  }

  nvs_handle_t handle = 0;
  err = nvs_open(NVS_NAMESPACE, NVS_READWRITE, &handle);
  if (err != ESP_OK) {
    ESP_LOGW(TAG, "nvs open: %s", esp_err_to_name(err));
    return -1;
  }

  int32_t result = -1;
  char stored[SHA_BUF] = {0};
  size_t stored_len = sizeof stored;
  const char* stored_sha = NULL;
  int32_t stored_resets = 0;

  err = nvs_get_str(handle, NVS_KEY_SHA, stored, &stored_len);
  if (err == ESP_OK) {
    stored_sha = stored;
  } else if (err != ESP_ERR_NVS_NOT_FOUND && err != ESP_ERR_NVS_INVALID_LENGTH) {
    ESP_LOGW(TAG, "nvs read sha: %s", esp_err_to_name(err));
    nvs_close(handle);
    return -1;
  }
  err = nvs_get_i32(handle, NVS_KEY_RESETS, &stored_resets);
  if (err != ESP_OK && err != ESP_ERR_NVS_NOT_FOUND) {
    ESP_LOGW(TAG, "nvs read resets: %s", esp_err_to_name(err));
    nvs_close(handle);
    return -1;
  }
  if (err == ESP_ERR_NVS_NOT_FOUND) {
    stored_resets = 0;
  }

  pc_reset_update_t update = pc_reset_rule(stored_sha, stored_resets, PANELATOR_COMMIT, reason);
  err = ESP_OK;
  if (update.write_sha) {
    err = nvs_set_str(handle, NVS_KEY_SHA, PANELATOR_COMMIT);
  }
  if (err == ESP_OK && (update.write_sha || update.resets != stored_resets)) {
    err = nvs_set_i32(handle, NVS_KEY_RESETS, update.resets);
  }
  if (err == ESP_OK) {
    err = nvs_commit(handle);
  }
  if (err == ESP_OK) {
    result = update.resets;
  } else {
    ESP_LOGW(TAG, "nvs write: %s", esp_err_to_name(err));
  }
  nvs_close(handle);
  return result;
}

/* Spec 444 AC-1: the internal RAM without the RTC heap, which is not DMA-capable (the quantity the portal's diagnostic line
 * calls internal). Allocates nothing. */
static uint32_t internal_less_rtc(size_t internal, size_t rtc) {
  return internal > rtc ? (uint32_t)(internal - rtc) : 0U;
}

static void status_task(void* arg) {
#if CONFIG_PANELATOR_PORTAL_DIAG
  portal_diag_status_init();
#endif
  const int32_t resets = (int32_t)(intptr_t)arg;
  char line[PC_STATUS_LINE_MAX];
  uint64_t window_start_us = 0; /* the first line's window is since boot */
  for (;;) {
    const render_counters_t render = render_take_counters();
    const uint64_t now_us = (uint64_t)esp_timer_get_time();
    pc_status_t status = {
        .sha = PANELATOR_COMMIT,
        .uptime_s = (uint64_t)(esp_timer_get_time() / 1000000),
        .resets = resets,
        .free_heap = (uint32_t)esp_get_free_heap_size(),
        .free_psram = (uint32_t)heap_caps_get_free_size(MALLOC_CAP_SPIRAM),
        .free_internal = internal_less_rtc(heap_caps_get_free_size(MALLOC_CAP_INTERNAL), heap_caps_get_free_size(MALLOC_CAP_RTCRAM)),
        .min_internal = internal_less_rtc(heap_caps_get_minimum_free_size(MALLOC_CAP_INTERNAL),
                                          heap_caps_get_minimum_free_size(MALLOC_CAP_RTCRAM)),
        .frames = render.frames,
        .late = render.late,
        .window_frames = render.window_frames,
        .window_us = now_us - window_start_us,
        .frame_us_max = render.frame_us_max,
        .widgets_us_max = render.widgets_us_max,
        .compose_us_max = render.compose_us_max,
        .overruns = render.overruns,
        .stopped = render.stopped,
        .present_us_max = render.present_us_max,
        .flip_us_max = render.flip_us_max,
    };
    /* All 0 with the pattern (spec 128 AC-18). */
    if (render.widgets && render.window_frames > 0U) {
      status.frame_us_avg = (uint32_t)(render.window_us_sum / render.window_frames);
    }
    window_start_us = now_us;
    relay_status(&status);
    board_time_status(&status);
    status.setup = pc_setup_name(render_setup_screen());
    if (pc_format_status(line, sizeof line, &status) > 0) {
      console_line(line);
#if CONFIG_PANELATOR_PORTAL_DIAG
      if (net_portal_diag_open()) {
        portal_diag_heap();
      }
#endif
    }
    /* A calls line for each live placement, right after the status line (spec 191 AC-3). */
    for (size_t i = 0; i < pn_runtime_placements(); i++) {
      pn_calls_t calls;
      if (!pn_runtime_take_calls(i, &calls)) {
        break;
      }
      const pc_calls_line_t fields = {.i = (uint32_t)i,
                                      .module = calls.module,
                                      .hz = calls.hz,
                                      .calls = calls.calls,
                                      .us_avg = calls.us_avg,
                                      .us_max = calls.us_max,
                                      .overruns = calls.overruns,
                                      .copy_us = calls.copy_us,
                                      .draw_us = calls.draw_us,
                                      .text_us = calls.text_us,
                                      .image_us = calls.image_us,
                                      .compose_us = calls.compose_us};
      if (pc_format_calls(line, sizeof line, &fields) > 0) {
        console_line(line);
      }
    }
#if CONFIG_PANELATOR_WASM_PROFILE
    /* The profile line (spec 191 AC-16), in profiling builds only. */
    if (render.widgets && render.window_frames > 0U) {
      const uint32_t n = render.window_frames;
      const uint64_t parts = render.widgets_us_sum + render.compose_us_sum + render.wait_us_sum + render.convert_us_sum;
      const pc_profile_line_t profile = {.frames = n,
                                         .widgets_us_avg = (uint32_t)(render.widgets_us_sum / n),
                                         .compose_us_avg = (uint32_t)(render.compose_us_sum / n),
                                         .wait_us_avg = (uint32_t)(render.wait_us_sum / n),
                                         .wait_us_max = render.wait_us_max,
                                         .convert_us_avg = (uint32_t)(render.convert_us_sum / n),
                                         .convert_us_max = render.convert_us_max,
                                         .rest_us_avg = render.window_us_sum > parts ? (uint32_t)((render.window_us_sum - parts) / n) : 0U};
      if (pc_format_profile(line, sizeof line, &profile) > 0) {
        console_line(line);
      }
    }
#endif
#if CONFIG_PANELATOR_PORTAL_DIAG
    portal_diag_status_wait(STATUS_PERIOD_MS);
#else
    vTaskDelay(pdMS_TO_TICKS(STATUS_PERIOD_MS));
#endif
  }
}

static void panel_failed(pc_panel_failure_t failure) {
  char line[PC_LINE_MAX];
  if (pc_format_panel_error(line, sizeof line, &failure) > 0) {
    console_line(line);
  }
}

/* Starts the panel and the render task, or says why not; the firmware keeps running either way (spec 123 AC-6).
 * True when the render task runs. */
static bool start_panel(void) {
  /* The render task keeps pointers to these. */
  static pc_panel_config_t config;
  static pc_fb_t fb;

  config = panel_config_from_build();
  const char* refused = pc_panel_config_check(&config);
  if (refused != NULL) {
    panel_failed((pc_panel_failure_t){PC_PANEL_ERR_CONFIG, refused});
    return false;
  }
  fb.width = pc_panel_fb_width(&config);
  fb.height = config.height;
  /* The validated size is bounded by PC_FB_MAX_LEDS. Prefer internal RAM: scanning RGB in 40 MHz
   * PSRAM on every present needlessly spends the content deadline on external-memory reads. */
  fb.pixels = heap_caps_calloc_prefer((size_t)fb.width * fb.height, PC_FB_BYTES_PER_LED, 2, MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT,
                                      MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
  if (fb.pixels == NULL) {
    panel_failed((pc_panel_failure_t){PC_PANEL_ERR_ALLOC, "framebuffer"});
    return false;
  }
  const board_hub75_pins_t pins = board_hub75_pins();
  panel_info_t info = {0};
  const pc_panel_failure_t failure = panel_start(&config, &pins, &info);
  if (failure.error != PC_PANEL_OK) {
    panel_failed(failure);
    return false;
  }
  const render_setup_t setup = {
      .fb = &fb,
      .line =
          {
              .board = BOARD_NAME,
              .config = &config,
              .depth = info.depth,
              .clock_hz = info.clock_hz,
              .refresh_hz = info.refresh_hz,
              .brightness = config.boot_brightness,
              .net_core = NET_CORE,
          },
  };
  if (!render_start(&setup)) {
    panel_failed((pc_panel_failure_t){PC_PANEL_ERR_ALLOC, "render_task"});
    return false;
  }
  return true;
}

void app_main(void) {
#if CONFIG_PANELATOR_PORTAL_DIAG
  portal_diag_alloc_start(); /* before anything allocates, so the first alloc line covers the boot (spec 294 AC-1) */
#endif
  const pc_reset_reason_t reason = map_reset_reason(esp_reset_reason());

  uint32_t flash_bytes = 0;
  if (esp_flash_get_size(NULL, &flash_bytes) != ESP_OK) {
    flash_bytes = 0;
  }
  pc_banner_t banner = {
      .sha = PANELATOR_COMMIT,
      .idf_version = esp_get_idf_version(),
      .flash_mb = flash_bytes / MB,
      .psram_mb = (uint32_t)(esp_psram_get_size() / MB),
      .reason = reason,
  };
  char line[PC_LINE_MAX];
  if (pc_format_banner(line, sizeof line, &banner) > 0) {
    console_line(line);
  }

  const int32_t resets = update_reset_count(reason);
  /* The stored timezone rule, before the content loop draws its first frame (spec 247 AC-8). */
  board_time_boot(line, sizeof line);
  /* The screen's volume, before the render task starts (spec 224 AC-1); a failure never restarts the board. */
  const storage_info_t volume = storage_mount();
  if (pc_format_storage(line, sizeof line, volume.state, volume.total, volume.used) > 0) {
    console_line(line);
  }
  wipe_set_storage(volume.state);
  /* The assets before any scene is created (spec 376 AC-5). */
  pn_assets_boot(volume.state != PC_STORAGE_FAILED);
  /* The panel first: the first status line then covers start-up, and every later window a running loop. */
  /* A one-shot driver initialization sent while the carrier translators are disabled would be lost. */
  vTaskDelay(pdMS_TO_TICKS(BOARD_PANEL_SETTLE_MS));
  const bool rendering = start_panel();
  if (!task_create(&k_tasks[TASK_STATUS], status_task, (void*)(intptr_t)resets, NULL)) {
    ESP_LOGE(TAG, "status task not created");
  }
  /* Networking after the boot measurements (spec 182 AC-9); with no render task there is nothing to wait for. */
  if (rendering) {
    render_wait_loop();
  }
  if (!button_start()) {
    ESP_LOGE(TAG, "button task not created");
  }
  if (!relay_start()) {
    ESP_LOGE(TAG, "relay task not created");
  }
}
