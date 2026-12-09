/* The render task (spec 123 AC-7, AC-9; spec 128 AC-11): runs the widgets, or draws the test pattern, at the content
 * rate and presents the frame. */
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
  /* The widget runtime (spec 128 AC-18); 0 with the pattern, but for window_us_sum, which is then not reported. */
  uint64_t window_us_sum;  /* draw plus present over the window */
  uint32_t widgets_us_max; /* longest one tick's widget calls since the previous call */
  uint32_t compose_us_max;
  uint32_t overruns; /* since boot */
  uint32_t stopped;
  bool widgets; /* the loop draws the widgets */
  /* The present path (spec 183 AC-4), with the pattern and the widgets alike. */
  uint32_t present_us_max; /* longest panel_present call since the previous call */
  uint32_t flip_us_max;    /* longest handover a present waited on since then */
} render_counters_t;

/* Starts the panel's present task and then the render task, which prints the panel line and runs the content loop.
 * False when either cannot be created. Call once, after panel_start. */
bool render_start(const render_setup_t* setup);

/* Blocks until the content loop has started (spec 182 AC-9). Only after render_start returned true. */
void render_wait_loop(void);

/* A consistent snapshot of the counters; starts a new window. All 0 while no render task runs. */
render_counters_t render_take_counters(void);

#endif
