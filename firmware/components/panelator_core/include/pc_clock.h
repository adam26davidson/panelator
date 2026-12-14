/* The board's wall clock (spec 247 AC-3): the monotonic timer until a time arrives, then the time received plus the
 * timer's elapsed time. Portable; the caller guards a clock shared between tasks. */
#ifndef PANELATOR_PC_CLOCK_H
#define PANELATOR_PC_CLOCK_H

#include <stdbool.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
  bool set;
  uint64_t base_ms;
  uint64_t base_us;
} pc_clock_t;

/* The UTC time in milliseconds at a monotonic instant in microseconds: unset, the instant / 1000. */
uint64_t pc_clock_now_ms(const pc_clock_t* clock, uint64_t monotonic_us);
/* The clock becomes unix_ms at the instant, and is set for good. */
void pc_clock_set(pc_clock_t* clock, uint64_t unix_ms, uint64_t monotonic_us);
bool pc_clock_is_set(const pc_clock_t* clock);

#ifdef __cplusplus
}
#endif

#endif
