/* The device's platform table of the widget host (spec 128 AC-3, AC-9). */
#ifndef PANELATOR_PN_PLATFORM_H
#define PANELATOR_PN_PLATFORM_H

#include <stdbool.h>
#include <stdint.h>

#include "sdkconfig.h"
#include "wh_host.h"

/* The table, or NULL when the budget alarm cannot be made. The live clock reads start_unix_ms until
 * pn_platform_clock_starts. */
const wh_platform_t* pn_platform(int64_t start_unix_ms, int32_t utc_offset_s);
/* The content loop starts now: time_unix_ms counts from here. */
void pn_platform_clock_starts(void);
#if CONFIG_PANELATOR_FRAME_DUMP
/* The time the widgets were last given (spec 246 AC-3): for each value, the last the table's function returned since boot,
 * or the current one, not recorded, when no call has asked for it. Render task only. */
void pn_platform_given_time(int64_t* unix_ms, int32_t* offset_s);
#endif

#endif
