/* The render task (spec 123 AC-7, AC-9): draws the test pattern at the content rate and presents it. */
#ifndef PANELATOR_RENDER_H
#define PANELATOR_RENDER_H

#include <stdbool.h>
#include <stdint.h>

#include "pc_fb.h"
#include "pc_panel.h"

typedef struct {
  pc_fb_t* fb;
  pc_panel_line_t line; /* the panel line, all but render_core, which the task measures; its pointers must live on */
} render_setup_t;

typedef struct {
  uint64_t frames;        /* presented since boot */
  uint64_t late;          /* skipped since boot */
  uint32_t window_frames; /* presented since the previous call */
  uint32_t frame_us_max;  /* longest draw plus present since the previous call */
} render_counters_t;

/* Starts the task, which prints the panel line and then runs the content loop. False when it cannot be created.
 * Call once, after panel_start. */
bool render_start(const render_setup_t* setup);

/* A consistent snapshot of the counters; starts a new window. All 0 while no render task runs. */
render_counters_t render_take_counters(void);

#endif
