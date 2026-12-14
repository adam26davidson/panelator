/* The device's platform table of the widget host (spec 128 AC-3, AC-9). */
#ifndef PANELATOR_PN_PLATFORM_H
#define PANELATOR_PN_PLATFORM_H

#include <stdbool.h>
#include <stdint.h>

#include "wh_host.h"

/* The table, or NULL when the budget alarm cannot be made. Its clock and offset are the board's (board_time.h). */
const wh_platform_t* pn_platform(void);

#endif
