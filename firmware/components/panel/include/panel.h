/* The panel (spec 123 AC-4, AC-5, AC-7): a C interface to the HUB75 DMA library, which stays behind it. */
#ifndef PANELATOR_PANEL_H
#define PANELATOR_PANEL_H

#include <stdint.h>

#include "board.h"
#include "pc_fb.h"
#include "pc_panel.h"

#ifdef __cplusplus
extern "C" {
#endif

/* The panel configuration of this build (Kconfig). The one place those options are read. */
pc_panel_config_t panel_config_from_build(void);

typedef struct {
  uint32_t depth;      /* the colour depth the driver runs at */
  uint32_t refresh_hz; /* the refresh rate it calculated */
} panel_info_t;

/* Starts the panel, double buffered, black, at the configuration's boot brightness. The configuration must have
 * passed pc_panel_config_check. Call once; on success error is PC_PANEL_OK and info is filled. */
pc_panel_failure_t panel_start(const pc_panel_config_t* config, const board_hub75_pins_t* pins, panel_info_t* info);

/* Copies the framebuffer into the driver's back buffer and flips. One task only; nothing before panel_start. */
void panel_present(const pc_fb_t* fb);

/* The one function that changes the brightness (0 to 255). */
void panel_set_brightness(uint8_t value);

#ifdef __cplusplus
}
#endif

#endif
