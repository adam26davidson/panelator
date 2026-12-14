/* The device's platform table of the widget host (spec 128 AC-3, AC-9). */
#ifndef PANELATOR_PN_PLATFORM_H
#define PANELATOR_PN_PLATFORM_H

#include <stdbool.h>
#include <stdint.h>

#include "wh_host.h"

/* The table, or NULL when the budget alarm cannot be made. The live clock reads start_unix_ms until
 * pn_platform_clock_starts. */
const wh_platform_t* pn_platform(int64_t start_unix_ms, int32_t utc_offset_s);
/* The content loop starts now: time_unix_ms counts from here. */
void pn_platform_clock_starts(void);
/* The last time and offset the platform gave a widget (spec 246 AC-3); 0 and 0 before any. The render task only. */
void pn_platform_last_time(int64_t* unix_ms, int32_t* offset_s);

#endif
