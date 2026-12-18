#include "pc_clock.h"

#include <stddef.h>

uint64_t pc_clock_now_ms(const pc_clock_t* clock, uint64_t monotonic_us) {
  if (clock == NULL || !clock->set) {
    return monotonic_us / 1000U;
  }
  const uint64_t elapsed_us = monotonic_us >= clock->base_us ? monotonic_us - clock->base_us : 0U;
  return clock->base_ms + elapsed_us / 1000U;
}

// NOLINTNEXTLINE(bugprone-easily-swappable-parameters): the time received and the instant it was decoded
void pc_clock_set(pc_clock_t* clock, uint64_t unix_ms, uint64_t monotonic_us) {
  clock->set = true;
  clock->base_ms = unix_ms;
  clock->base_us = monotonic_us;
}

bool pc_clock_is_set(const pc_clock_t* clock) {
  return clock != NULL && clock->set;
}
