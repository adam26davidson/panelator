/* The device's platform table of the widget host (spec 128 AC-3, AC-9). */
#ifndef PANELATOR_PN_PLATFORM_H
#define PANELATOR_PN_PLATFORM_H

#include <stdbool.h>
#include <stdint.h>

#include "sdkconfig.h"
#include "wh_host.h"

/* The table, or NULL when the budget alarm cannot be made. Its clock and offset are the board's (board_time.h). */
const wh_platform_t* pn_platform(void);
#if CONFIG_PANELATOR_FRAME_DUMP
/* The time the widgets were last given (spec 280 AC-2): for each value, the last the table's function returned since boot,
 * or the current one, not recorded, when no call has asked for it. Render task only. */
void pn_platform_given_time(int64_t* unix_ms, int32_t* offset_s);
#endif

#endif
