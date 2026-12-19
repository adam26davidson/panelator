#include "pc_panel.h"

#include <inttypes.h>
#include <stdio.h>

static const char* const k_driver_names[PC_DRIVER_COUNT] = {"shiftreg", "fm6124", "fm6126a", "icn2038s", "mbi5124", "dp3246"};

const char* pc_driver_name(pc_driver_t driver) {
  if ((int)driver < 0 || (int)driver >= PC_DRIVER_COUNT) {
    return "unknown";
  }
  return k_driver_names[driver];
}

/* True when width * chain * height is at most PC_FB_MAX_LEDS, without overflowing. No factor is 0. */
static bool fits_framebuffer(const pc_panel_config_t* config) {
  if (config->width > PC_FB_MAX_LEDS / config->chain) {
    return false;
  }
  return config->width * config->chain <= PC_FB_MAX_LEDS / config->height;
}

const char* pc_panel_config_check(const pc_panel_config_t* config) {
  if (config->width == 0U) {
    return "width";
  }
  if (config->height == 0U) {
    return "height";
  }
  if (config->chain == 0U) {
    return "chain";
  }
  if (!fits_framebuffer(config)) {
    return "framebuffer";
  }
  /* The library's standard driver drives a scan of half the height only. */
  if (config->height % 2U != 0U || config->scan != config->height / 2U) {
    return "scan";
  }
  if (config->boot_brightness > 255U) {
    return "brightness";
  }
  if (config->content_hz == 0U || config->content_hz > 120U) {
    return "content_hz";
  }
  return NULL;
}

uint32_t pc_panel_fb_width(const pc_panel_config_t* config) {
  return config->width * config->chain;
}

uint32_t pc_panel_sweep_us(const pc_sweep_t* sweep) {
  if (sweep->pclk_hz == 0U) {
    return 0U;
  }
  /* Every plane once, then for each bit above the transition bit the planes from it up, 2^(bit - tb - 1) times. */
  uint64_t planes = sweep->depth;
  for (uint32_t bit = sweep->transition_bit + 1U; bit < sweep->depth; bit++) {
    planes += (uint64_t)(sweep->depth - bit) << (bit - sweep->transition_bit - 1U);
  }
  const uint64_t clocks = planes * sweep->clocks_per_row * sweep->scan_rows;
  return (uint32_t)((clocks * 1000000U + sweep->pclk_hz - 1U) / sweep->pclk_hz);
}

uint32_t pc_panel_pclk_hz(uint32_t divider) {
  return divider == 0U ? 0U : 160000000U / divider;
}

uint32_t pc_panel_refresh_hz(const pc_sweep_t* sweep) {
  const uint32_t sweep_us = pc_panel_sweep_us(sweep);
  return sweep_us == 0U ? 0U : 1000000U / sweep_us;
}

static int finish(char* buf, size_t size, int written) {
  if (written < 0 || (size_t)written >= size) {
    buf[0] = '\0';
    return -1;
  }
  return written;
}

int pc_format_panel(char* buf, size_t size, const pc_panel_line_t* line) {
  if (buf == NULL || size == 0U) {
    return -1;
  }
  if (line == NULL || line->board == NULL || line->config == NULL) {
    buf[0] = '\0';
    return -1;
  }
  const pc_panel_config_t* config = line->config;
  int n = snprintf(buf, size,
                   "panelator panel board=%s w=%" PRIu32 " h=%" PRIu32 " chain=%" PRIu32 " scan=%" PRIu32 " driver=%s clk_hz=%" PRIu32
                   " depth=%" PRIu32 " refresh_hz=%" PRIu32 " brightness=%" PRIu32 " content_hz=%" PRIu32 " render_core=%" PRId32
                   " net_core=%" PRId32,
                   line->board, config->width, config->height, config->chain, config->scan, pc_driver_name(config->driver), line->clock_hz,
                   line->depth, line->refresh_hz, line->brightness, config->content_hz, line->render_core, line->net_core);
  return finish(buf, size, n);
}

int pc_format_panel_error(char* buf, size_t size, const pc_panel_failure_t* failure) {
  if (buf == NULL || size == 0U) {
    return -1;
  }
  if (failure == NULL || failure->detail == NULL) {
    buf[0] = '\0';
    return -1;
  }
  const char* name = NULL;
  switch (failure->error) {
    case PC_PANEL_ERR_CONFIG:
      name = "config";
      break;
    case PC_PANEL_ERR_ALLOC:
      name = "alloc";
      break;
    case PC_PANEL_ERR_DRIVER:
      name = "driver";
      break;
    case PC_PANEL_OK:
    default:
      break;
  }
  if (name == NULL) {
    buf[0] = '\0';
    return -1;
  }
  return finish(buf, size, snprintf(buf, size, "panelator panel error=%s detail=%s", name, failure->detail));
}
