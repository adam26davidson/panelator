/* The board's clock and stored timezone rule (spec 247 AC-3, AC-6, AC-7, AC-8). The relay task writes them; the render
 * and status tasks read them under a critical section that holds no call. */
#ifndef PANELATOR_BOARD_TIME_H
#define PANELATOR_BOARD_TIME_H

#include <stdbool.h>
#include <stdint.h>

#include "pc_cbor_msg.h"

/* Before the content loop draws its first frame: reads NVS namespace `time` and prints the boot tz line. */
void board_time_load(void);

/* The relay task takes a decoded `time` message, in the order of spec 247 AC-7, printing its two lines. */
void board_time_take(const pc_backend_msg_t* message);

/* The board's UTC time in milliseconds now: counts from 0 at boot until a time arrives. */
uint64_t board_time_now_ms(void);
/* Whether a time has arrived in this boot. */
bool board_time_is_set(void);
/* The stored rule's offset east of UTC at the clock's whole second now; 0 with no stored rule. */
int32_t board_time_utc_offset_s(void);
/* For the status line: the state, the time in whole seconds and the offset, read together. */
void board_time_status(bool* set, int64_t* unix_s, int32_t* utc_offset_s);
/* The clock's whole second when it is set (the certificate's dates are checked against it). */
bool board_time_unix_s(int64_t* unix_s);

#endif
