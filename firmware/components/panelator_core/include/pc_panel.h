/* The panel configuration, its check, and the panel's console line (spec 123 AC-2, AC-6).
 * Portable: no ESP-IDF header. */
#ifndef PANELATOR_PC_PANEL_H
#define PANELATOR_PC_PANEL_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* The driver chips the HUB75 library names. */
typedef enum {
  PC_DRIVER_SHIFTREG = 0,
  PC_DRIVER_FM6124,
  PC_DRIVER_FM6126A,
  PC_DRIVER_ICN2038S,
  PC_DRIVER_MBI5124,
  PC_DRIVER_DP3246,
  PC_DRIVER_COUNT
} pc_driver_t;

/* The lower-case name of a driver chip; "unknown" for a value out of range. */
const char* pc_driver_name(pc_driver_t driver);

typedef struct {
  uint32_t width;  /* LEDs across one panel */
  uint32_t height; /* LEDs down one panel */
  uint32_t chain;  /* panels side by side */
  uint32_t scan;   /* rows per scan group */
  pc_driver_t driver;
  uint32_t clock_hz; /* the clock asked of the library, not the one the peripheral runs at (pc_panel_pclk_hz) */
  bool clkphase;
  uint32_t latch_blanking;
  uint32_t color_depth; /* bits a channel in the driver */
  uint32_t min_refresh_hz;
  uint32_t boot_brightness; /* 0 to 255 */
  uint32_t content_hz;
} pc_panel_config_t;

/* The largest framebuffer, in LEDs. */
#define PC_FB_MAX_LEDS 65536U

/* NULL when the configuration is usable, else the name of the first field refused. */
const char* pc_panel_config_check(const pc_panel_config_t* config);

/* The framebuffer's width: panel width times chain length. Only for a configuration that passed the check. */
uint32_t pc_panel_fb_width(const pc_panel_config_t* config);

typedef struct {
  uint32_t clocks_per_row; /* panel width times chain */
  uint32_t scan_rows;
  uint32_t depth;          /* bit planes */
  uint32_t transition_bit; /* planes above it are shown repeatedly */
  uint32_t pclk_hz;        /* the clock the peripheral really runs at */
} pc_sweep_t;

/* The microseconds the DMA chain takes to show one whole frame once; 0 when pclk_hz is 0. */
uint32_t pc_panel_sweep_us(const pc_sweep_t* sweep);

/* The pixel clock of the S3's LCD peripheral for its whole-number divider of the 160 MHz PLL; 0 for a divider of 0
 * (spec 312 AC-1). */
uint32_t pc_panel_pclk_hz(uint32_t divider);

/* Whole frames a second: 1,000,000 over pc_panel_sweep_us, rounded down; 0 when the sweep is 0 (spec 312 AC-2). */
uint32_t pc_panel_refresh_hz(const pc_sweep_t* sweep);

typedef struct {
  const char* board;
  const pc_panel_config_t* config;
  uint32_t depth;      /* as the driver reports it */
  uint32_t clock_hz;   /* what the peripheral is set to (pc_panel_pclk_hz), not config->clock_hz */
  uint32_t refresh_hz; /* pc_panel_refresh_hz of the schedule the driver built, at that clock */
  uint32_t brightness; /* as applied */
  int32_t render_core;
  int32_t net_core;
} pc_panel_line_t;

typedef enum { PC_PANEL_OK = 0, PC_PANEL_ERR_CONFIG, PC_PANEL_ERR_ALLOC, PC_PANEL_ERR_DRIVER } pc_panel_err_t;

typedef struct {
  pc_panel_err_t error;
  const char* detail; /* the refused field's name, or a short token */
} pc_panel_failure_t;

/* Both write one line without a newline into buf (size bytes, terminator included) and return its length, or -1
 * when it does not fit or an argument is unusable. They never write past size. */
int pc_format_panel(char* buf, size_t size, const pc_panel_line_t* line);
int pc_format_panel_error(char* buf, size_t size, const pc_panel_failure_t* failure);

#ifdef __cplusplus
}
#endif

#endif
