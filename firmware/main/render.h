/* The render task (spec 123 AC-7, AC-9; spec 128 AC-11): runs the widgets, or draws the test pattern, at the content
 * rate and presents the frame. */
#ifndef PANELATOR_RENDER_H
#define PANELATOR_RENDER_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "pc_fb.h"
#include "pc_panel.h"
#include "pc_setup.h"
#include "sdkconfig.h"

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
  /* The profile of spec 191 AC-16, over the window: sums of the widget calls, the composition, the present's wait for
   * the previous flip and the rest of the present (the conversion into the driver's buffer), and the longest two. */
  uint64_t widgets_us_sum;
  uint64_t compose_us_sum;
  uint64_t wait_us_sum;
  uint64_t convert_us_sum;
  uint32_t wait_us_max;
  uint32_t convert_us_max;
} render_counters_t;

/* Starts the panel's present task and then the render task, which prints the panel line and runs the content loop.
 * False when either cannot be created. Call once, after panel_start. */
bool render_start(const render_setup_t* setup);

/* Blocks until the content loop has started (spec 182 AC-9). Only after render_start returned true. */
void render_wait_loop(void);

/* The setup screen the last frame chose (spec 235 AC-10), for the status line. Any task. */
pc_setup_screen_t render_setup_screen(void);

/* A consistent snapshot of the counters; starts a new window. All 0 while no render task runs. */
render_counters_t render_take_counters(void);

#if CONFIG_PANELATOR_FRAME_DUMP
/* The frame dump of a test image (spec 246 AC-3). The dump task gives a buffer of the frame's size; the render task copies
 * the next frame it presents into it, with what the platform gave the widgets, and makes no other call. One dump at a time. */
typedef struct {
  uint32_t width;
  uint32_t height;
  int64_t unix_ms;
  int32_t offset_s;
  pc_setup_screen_t setup;
} render_dump_t;

/* Asks for the next presented frame to be copied into buffer (len bytes, at least width * height * 3). */
void render_dump_arm(uint8_t* buffer, size_t len);
/* Takes the request back: true when the render task had not taken the buffer, which is then the caller's again. */
bool render_dump_cancel(void);
/* True once the copy is made; then fills info. */
bool render_dump_done(render_dump_t* info);
#endif

#endif
