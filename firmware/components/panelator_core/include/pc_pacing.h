/* The content loop's pacing rule (spec 123 AC-9): frame n is presented by t0 + floor(n * 1,000,000 / hz), computed
 * from n so nothing drifts. Portable: no ESP-IDF header. */
#ifndef PANELATOR_PC_PACING_H
#define PANELATOR_PC_PACING_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* The grid the deadlines lie on: when the loop started, on the monotonic microsecond clock, and its rate. */
typedef struct {
  uint64_t t0_us;
  uint32_t hz; /* must not be 0 */
} pc_pace_grid_t;

/* The deadline of a frame. */
uint64_t pc_pace_deadline(pc_pace_grid_t grid, uint64_t frame);

typedef struct {
  uint64_t now_us;
  uint64_t last_frame; /* the frame just finished */
} pc_pace_done_t;

typedef struct {
  uint64_t frame;       /* the next frame to draw */
  uint64_t deadline_us; /* its deadline */
  uint64_t skipped;     /* the frames whose deadlines passed, which are not drawn */
} pc_pace_t;

/* The next frame is the first after the one finished whose deadline is ahead. */
pc_pace_t pc_pace_next(pc_pace_grid_t grid, pc_pace_done_t done);

#ifdef __cplusplus
}
#endif

#endif
