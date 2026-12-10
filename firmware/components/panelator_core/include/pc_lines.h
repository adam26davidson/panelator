/* The console lines of the widget runtime (spec 128 AC-10, AC-11). Each writes one line without a newline into buf and
 * returns its length, or -1 when it does not fit (buf then holds an empty string). Portable. */
#ifndef PANELATOR_PC_LINES_H
#define PANELATOR_PC_LINES_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
  const char* wamr;
  const char* mode; /* interp or aot */
  const char* mem;  /* psram or internal */
  uint32_t budget_us;
  uint32_t placements;
} pc_runtime_line_t;

typedef struct {
  const char* scene;
  const char* module;
  uint32_t i;
  int32_t x;
  int32_t y;
  uint32_t w;
  uint32_t h;
  int32_t z;
  uint32_t opacity;
  uint32_t hz;
  const char* detail; /* "ok" while running, else the error's token */
  int64_t tick;       /* of a later error; -1 leaves it out */
} pc_placement_line_t;

typedef struct {
  uint32_t scenes;
  uint32_t frames;
  uint32_t errors;
  uint32_t ms;
} pc_conformance_line_t;

/* A live placement's calls since boot and since the previous status line (spec 191 AC-3). */
typedef struct {
  uint32_t i;
  const char* module;
  uint32_t hz;
  uint32_t calls;
  uint32_t us_avg;
  uint32_t us_max;
  uint32_t overruns;
  /* The profile (spec 191 AC-16), means per call over the same calls as us_avg: the layer's copy before the call, and
   * the time inside the drawing (fill, pixel, line, rect, circle), text and image imports. */
  uint32_t copy_us;
  uint32_t draw_us;
  uint32_t text_us;
  uint32_t image_us;
  /* The profile's composition of this placement's layer, mean per frame (spec 191 AC-16). */
  uint32_t compose_us;
} pc_calls_line_t;

/* The profile line of spec 191 AC-16, after the calls lines in profiling builds only: means and longest per frame since
 * the previous status line of the widget calls, the composition, the present path's wait for the previous flip and its
 * conversion into the driver's buffer, and the rest of the frame. */
typedef struct {
  uint32_t frames;
  uint32_t widgets_us_avg;
  uint32_t compose_us_avg;
  uint32_t wait_us_avg;
  uint32_t wait_us_max;
  uint32_t convert_us_avg;
  uint32_t convert_us_max;
  uint32_t rest_us_avg;
} pc_profile_line_t;

int pc_format_profile(char* buf, size_t size, const pc_profile_line_t* line);

int pc_format_calls(char* buf, size_t size, const pc_calls_line_t* line);
/* sha256 is 64 hex digits (spec 191 AC-4). */
int pc_format_module(char* buf, size_t size, const char* name, const char* sha256);
int pc_format_runtime(char* buf, size_t size, const pc_runtime_line_t* line);
int pc_format_runtime_error(char* buf, size_t size, const char* token);
int pc_format_placement(char* buf, size_t size, const pc_placement_line_t* line);
int pc_format_frame(char* buf, size_t size, const char* scene, uint64_t tick, const char* sha256);
int pc_format_conformance(char* buf, size_t size, const pc_conformance_line_t* line);
/* result is overrun, returned or error. */
int pc_format_budget(char* buf, size_t size, uint32_t budget_us, uint32_t ended_us, const char* result);

#ifdef __cplusplus
}
#endif

#endif
