/* The widget runtime on the render task (spec 128 AC-10, AC-11). Every function is called from that task only. */
#ifndef PANELATOR_PN_RUNTIME_H
#define PANELATOR_PN_RUNTIME_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "pc_fb.h"
#include "pc_layer.h"
#include "wh_conformance.h"

/* Starts WAMR, creates the live scene (widgets builds), then prints one runtime line, the success line or the error
 * (spec 327), the module, widget and live placement lines, and runs the conformance run, the budget check and the
 * stored-screen boot. True when the content loop is to draw the widgets, false when it draws the pattern. */
bool pn_runtime_start(void);

typedef struct {
  uint32_t widgets_us; /* this tick's widget calls */
  uint32_t compose_us;
  uint32_t overruns; /* since boot, over the live placements */
  uint32_t stopped;  /* live placements in state error */
} pn_frame_t;

/* A live placement's numbers for its calls line (spec 191 AC-3). */
typedef struct {
  const char* module;
  uint32_t hz;
  uint32_t calls;  /* since boot */
  uint32_t us_avg; /* since the previous take */
  uint32_t us_max;
  uint32_t overruns; /* since boot */
  uint32_t copy_us;  /* the profile (spec 191 AC-16): means per call since the previous take */
  uint32_t draw_us;
  uint32_t text_us;
  uint32_t image_us;
  uint32_t compose_us; /* the profile: the layer's composition, mean per frame since the previous take */
} pn_calls_t;

/* The number of live placements, 0 with the pattern. Callable from any task. */
size_t pn_runtime_placements(void);
/* Reads placement i's numbers and starts its next interval. Callable from any task. */
bool pn_runtime_take_calls(size_t index, pn_calls_t* out);

/* Replaces the running scene by the one of table (spec 224 AC-9): the old one is destroyed first, the new one created with
 * the budgets of the live scene, and its placement lines are printed. The table and all it points to must outlive the
 * scene. False when the scene cannot be created: then no scene runs. Render task only. */
bool pn_runtime_set_scene(const wh_scene_table_t* table);
/* The build's live scene again (spec 128 AC-9). Render task only. */
bool pn_runtime_set_live(void);

/* Gives the running screen scene a new asset table between frames, without creating it again (spec 376 AC-12). Render task
 * only; the table must live until the next call. */
void pn_runtime_set_assets(const pc_asset_t* assets, size_t count);

/* The content loop starts (the board's clock does not depend on it, spec 247 AC-6). */
void pn_runtime_loop_begins(void);
/* Steps the live scene at the frame's number and composes it into fb. */
pn_frame_t pn_runtime_frame(uint64_t frame, pc_fb_t* fb);

#endif
