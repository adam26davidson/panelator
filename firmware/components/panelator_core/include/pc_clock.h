/* The board's wall clock (spec 247 AC-3): the monotonic timer until a time arrives, then the time received on the
 * monotonic timer. Portable; the caller serialises access. */
#ifndef PANELATOR_PC_CLOCK_H
#define PANELATOR_PC_CLOCK_H

#include <stdbool.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
  bool set;
  uint64_t base_unix_ms;
  int64_t base_monotonic_us;
} pc_clock_t;

/* The current UTC time in milliseconds: monotonic_us / 1000 while unset, else the time last set plus the monotonic
 * time since. */
uint64_t pc_clock_now_ms(const pc_clock_t* clock, int64_t monotonic_us);
/* The clock becomes unix_ms at monotonic_us, whether that moves it forward or back. */
void pc_clock_set(pc_clock_t* clock, uint64_t unix_ms, int64_t monotonic_us);
bool pc_clock_is_set(const pc_clock_t* clock);

#ifdef __cplusplus
}
#endif

#endif
