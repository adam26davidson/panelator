#include "panel.h"
#include "sdkconfig.h"

static pc_driver_t build_driver(void) {
#if defined(CONFIG_PANELATOR_PANEL_DRIVER_SHIFTREG)
  return PC_DRIVER_SHIFTREG;
#elif defined(CONFIG_PANELATOR_PANEL_DRIVER_FM6124)
  return PC_DRIVER_FM6124;
#elif defined(CONFIG_PANELATOR_PANEL_DRIVER_FM6126A)
  return PC_DRIVER_FM6126A;
#elif defined(CONFIG_PANELATOR_PANEL_DRIVER_ICN2038S)
  return PC_DRIVER_ICN2038S;
#elif defined(CONFIG_PANELATOR_PANEL_DRIVER_MBI5124)
  return PC_DRIVER_MBI5124;
#elif defined(CONFIG_PANELATOR_PANEL_DRIVER_DP3246)
  return PC_DRIVER_DP3246;
#else
#error "No driver chip selected"
#endif
}

pc_panel_config_t panel_config_from_build(void) {
  const pc_panel_config_t config = {
      .width = CONFIG_PANELATOR_PANEL_WIDTH,
      .height = CONFIG_PANELATOR_PANEL_HEIGHT,
      .chain = CONFIG_PANELATOR_PANEL_CHAIN,
      .scan = CONFIG_PANELATOR_PANEL_SCAN,
      .driver = build_driver(),
      .clock_hz = CONFIG_PANELATOR_PANEL_CLOCK_HZ,
#if defined(CONFIG_PANELATOR_PANEL_CLKPHASE)
      .clkphase = true,
#else
      .clkphase = false,
#endif
      .latch_blanking = CONFIG_PANELATOR_PANEL_LATCH_BLANKING,
      .color_depth = CONFIG_PANELATOR_PANEL_COLOR_DEPTH,
      .min_refresh_hz = CONFIG_PANELATOR_PANEL_MIN_REFRESH_HZ,
      .boot_brightness = CONFIG_PANELATOR_BOOT_BRIGHTNESS,
      .content_hz = CONFIG_PANELATOR_CONTENT_HZ,
  };
  return config;
}
