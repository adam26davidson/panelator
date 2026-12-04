#include "pc_pacing.h"

#define US_PER_S 1000000ULL

uint64_t pc_pace_deadline(pc_pace_grid_t grid, uint64_t frame) {
  return grid.t0_us + (frame * US_PER_S / grid.hz);
}

pc_pace_t pc_pace_next(pc_pace_grid_t grid, pc_pace_done_t done) {
  pc_pace_t next = {done.last_frame + 1U, 0U, 0U};
  if (done.now_us >= pc_pace_deadline(grid, next.frame)) {
    /* The first n with floor(n * 1e6 / hz) > elapsed is ceil((elapsed + 1) * hz / 1e6). */
    const uint64_t elapsed = done.now_us - grid.t0_us;
    const uint64_t ahead = ((elapsed + 1U) * grid.hz + US_PER_S - 1U) / US_PER_S;
    next.skipped = ahead - next.frame;
    next.frame = ahead;
  }
  next.deadline_us = pc_pace_deadline(grid, next.frame);
  return next;
}
