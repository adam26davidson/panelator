/* The board's wall clock (spec 247 AC-3): the monotonic timer from boot, until a time arrives, then from that time.
 * Portable: the caller passes the monotonic timer's microseconds and guards the value against concurrent use. */
#ifndef PANELATOR_PC_CLOCK_H
#define PANELATOR_PC_CLOCK_H

#include <stdbool.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
  bool set;
  uint64_t base_ms; /* the clock's time at base_us, once set */
  uint64_t base_us; /* the monotonic instant of the set */
} pc_clock_t;

/* An unset clock: it counts the monotonic timer's milliseconds. */
void pc_clock_init(pc_clock_t* clock);
/* The current UTC time in milliseconds. */
uint64_t pc_clock_now_ms(const pc_clock_t* clock, uint64_t monotonic_us);
/* Sets the clock to unix_ms at the monotonic instant; each call sets it again, forward or back. */
void pc_clock_set(pc_clock_t* clock, uint64_t unix_ms, uint64_t monotonic_us);
bool pc_clock_is_set(const pc_clock_t* clock);

#ifdef __cplusplus
}
#endif

#endif
