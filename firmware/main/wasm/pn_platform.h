/* The device's platform table of the widget host (spec 128 AC-3, AC-9). */
#ifndef PANELATOR_PN_PLATFORM_H
#define PANELATOR_PN_PLATFORM_H

#include <stdbool.h>
#include <stdint.h>

#include "wh_host.h"

/* The table, or NULL when the budget alarm cannot be made. time_unix_ms and time_utc_offset_s are the board's clock and
 * stored rule (board_time.h), outside the conformance run. */
const wh_platform_t* pn_platform(void);

#endif
