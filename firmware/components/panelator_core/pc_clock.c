#include "pc_clock.h"

uint64_t pc_clock_now_ms(const pc_clock_t* clock, int64_t monotonic_us) {
  if (monotonic_us < 0) {
    monotonic_us = 0;
  }
  if (!clock->set) {
    return (uint64_t)monotonic_us / 1000U;
  }
  const int64_t since_us = monotonic_us - clock->base_monotonic_us;
  if (since_us < 0) {
    return clock->base_unix_ms;
  }
  return clock->base_unix_ms + (uint64_t)since_us / 1000U;
}

// The spec fixes the order (unix_ms, then the monotonic instant); the types differ in what they count.
// NOLINTNEXTLINE(bugprone-easily-swappable-parameters)
void pc_clock_set(pc_clock_t* clock, uint64_t unix_ms, int64_t monotonic_us) {
  clock->set = true;
  clock->base_unix_ms = unix_ms;
  clock->base_monotonic_us = monotonic_us;
}

bool pc_clock_is_set(const pc_clock_t* clock) {
  return clock->set;
}
