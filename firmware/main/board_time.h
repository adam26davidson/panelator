/* The board's clock and its stored timezone rule (spec 247 AC-3, AC-6 to AC-8). The relay task sets the clock and the
 * rule; the render task and the status task read them. The rule is parsed on the relay task, and the readers get a copy
 * of the parsed form. */
#ifndef PANELATOR_BOARD_TIME_H
#define PANELATOR_BOARD_TIME_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "panelator_core.h"
#include "pc_cbor_msg.h"

/* Reads the stored rule from NVS and prints the boot line into line, a caller's buffer of size bytes. Before the content
 * loop's first frame. */
void board_time_boot(char* line, size_t size);

/* A time message was decoded: sets the clock, stores the rule, prints the lines of AC-7 into line. Relay task only. */
void board_time_take(const pc_backend_msg_t* msg, char* line, size_t size);

bool board_time_is_set(void);
/* The clock's UTC time in milliseconds now. */
uint64_t board_time_now_ms(void);
/* The offset east of UTC of the stored rule at a UTC time in seconds; 0 with no stored rule. */
int32_t board_time_utc_offset_s(int64_t unix_s);
/* The clock fields of a status line. */
void board_time_status(pc_status_t* status);

#endif
