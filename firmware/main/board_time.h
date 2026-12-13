/* The board's clock and the timezone rule it keeps (spec 247 AC-3, AC-6 to AC-8). The relay task writes them, the render
 * task reads them. The arithmetic is portable (pc_clock, pc_tz); this holds the state, the critical section and NVS. */
#ifndef PANELATOR_BOARD_TIME_H
#define PANELATOR_BOARD_TIME_H

#include <stdbool.h>
#include <stdint.h>

#include "panelator_core.h"

/* Reads the stored rule from NVS namespace `time` and prints the boot tz line. Once, before the content loop. */
void board_time_boot(void);

/* The board's clock: UTC milliseconds, from 0 at boot until a time is taken. */
uint64_t board_time_now_ms(void);
bool board_time_is_set(void);
/* time_utc_offset_s: the stored rule's offset at the clock's time; 0 with no stored rule. */
int32_t board_time_utc_offset_s(void);

/* A decoded time message (spec 247 AC-7): sets the clock, keeps the rule, prints the lines. Relay task only. */
void board_time_taken(uint64_t unix_ms, const char* zone, const char* rule);

/* The clock fields of the status line (AC-10). */
void board_time_status(pc_status_t* status);

#endif
