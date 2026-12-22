/* The console lines of the widget runtime (spec 128 AC-10, AC-11). Each writes one line without a newline into buf and
 * returns its length, or -1 when it does not fit (buf then holds an empty string). Portable. */
#ifndef PANELATOR_PC_LINES_H
#define PANELATOR_PC_LINES_H

#include <stdbool.h>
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
int pc_format_import(char* buf, size_t size, const char* scene, uint32_t index, const char* function);
int pc_format_placement(char* buf, size_t size, const pc_placement_line_t* line);
int pc_format_frame(char* buf, size_t size, const char* scene, uint64_t tick, const char* sha256);
int pc_format_conformance(char* buf, size_t size, const pc_conformance_line_t* line);
/* result is overrun, returned or error. */
int pc_format_budget(char* buf, size_t size, uint32_t budget_us, uint32_t ended_us, const char* result);

/* The frame dump of a test image (spec 246 AC-3). The header line, then parts of at most PC_FRAME_DUMP_PART_BYTES bytes of
 * the frame, each as standard base64 (at most 192 characters). setup is none, portal, code, claimed or reset; sha256 is
 * 64 hex digits. */
#define PC_FRAME_DUMP_PART_BYTES 144U
typedef struct {
  uint32_t id;
  uint32_t width;
  uint32_t height;
  int64_t unix_ms;
  int32_t offset_s;
  const char* setup;
  const char* sha256;
  uint32_t parts;
} pc_frame_dump_line_t;

int pc_format_frame_dump(char* buf, size_t size, const pc_frame_dump_line_t* line);
/* Part i (from 1) of the frame's len bytes: data holds that part's bytes, at most PC_FRAME_DUMP_PART_BYTES. */
int pc_format_frame_dump_part(char* buf, size_t size, uint32_t id, uint32_t part, const uint8_t* data, size_t len);
/* The number of parts a frame of len bytes takes. */
uint32_t pc_frame_dump_parts(size_t len);
/* state is busy or no-memory. */
int pc_format_frame_dump_state(char* buf, size_t size, const char* state);

/* The portal's diagnostic lines (spec 280 AC-3): free bytes only, never a name, a password or an address. */
int pc_format_portal_diag_heap(char* buf, size_t size, uint32_t internal, uint32_t dma, uint32_t largest);
/* The refused-allocation line (spec 294 AC-1): counts and sizes only, caps as 8 lower-case hex digits. */
int pc_format_portal_diag_alloc(char* buf, size_t size, uint32_t refused, uint32_t min, uint32_t max, uint32_t caps);
/* joined is true for client=joined and false for client=left. */
int pc_format_portal_diag_client(char* buf, size_t size, bool joined, uint32_t aid, uint32_t stations);

#ifdef __cplusplus
}
#endif

#endif
