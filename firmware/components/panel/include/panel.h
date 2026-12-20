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
  uint32_t clock_hz;   /* the pixel clock the LCD peripheral is set to; 0 when its registers are not as assumed */
  uint32_t refresh_hz; /* whole sweeps a second at that clock and the driver's schedule; 0 when clock_hz is 0 */
} panel_info_t;

/* Starts the panel, double buffered, black, at the configuration's boot brightness. The configuration must have
 * passed pc_panel_config_check. Call once; on success error is PC_PANEL_OK and info is filled. */
pc_panel_failure_t panel_start(const pc_panel_config_t* config, const board_hub75_pins_t* pins, panel_info_t* info);

typedef struct {
  /* How long the handover this call waited on (or found complete) took, from the present task's start of the flip
   * to its return; 0 on the first call. */
  uint32_t flip_us;
  uint32_t wait_us; /* how long this call waited for that handover (the profile of spec 191 AC-16) */
} panel_present_t;

/* Starts a frame's flip and does not wait for it (spec 183 AC-1). When the handover of the previous call is not yet
 * complete, blocks until it is (the first call after panel_start waits for nothing); then copies the framebuffer into
 * the driver's back buffer and hands the flip to the present task. Without further calls the panel keeps showing the
 * last frame handed over. One task only; nothing before panel_start; the present task must be running. */
panel_present_t panel_present(const pc_fb_t* fb);

/* The function of the present task (spec 183 AC-2), a FreeRTOS task function that never returns: flips the buffers
 * each time panel_present hands it a frame. Run it in exactly one task, created after panel_start; arg is unused. */
void panel_present_task(void* arg);

/* The one function that changes the brightness (0 to 255). */
void panel_set_brightness(uint8_t value);

#ifdef __cplusplus
}
#endif

#endif
