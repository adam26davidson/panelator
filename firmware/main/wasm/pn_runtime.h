/* The widget runtime on the render task (spec 128 AC-10, AC-11). Every function is called from that task only. */
#ifndef PANELATOR_PN_RUNTIME_H
#define PANELATOR_PN_RUNTIME_H

#include <stdbool.h>
#include <stdint.h>

#include "pc_fb.h"

/* Starts WAMR, prints the runtime and placement lines, loads the live scene and runs the conformance run and the
 * budget check. True when the content loop is to draw the widgets, false when it draws the pattern. */
bool pn_runtime_start(void);

typedef struct {
  uint32_t widgets_us; /* this tick's widget calls */
  uint32_t compose_us;
  uint32_t overruns; /* since boot, over the live placements */
  uint32_t stopped;  /* live placements in state error */
} pn_frame_t;

/* The content loop starts: the live clock runs from here. */
void pn_runtime_loop_begins(void);
/* Steps the live scene at the frame's number and composes it into fb. */
pn_frame_t pn_runtime_frame(uint64_t frame, pc_fb_t* fb);

#endif
