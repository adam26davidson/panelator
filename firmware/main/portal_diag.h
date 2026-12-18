/* The portal's diagnostic lines of a test image (spec 280 AC-3). Without CONFIG_PANELATOR_PORTAL_DIAG nothing here exists. */
#ifndef PANELATOR_PORTAL_DIAG_H
#define PANELATOR_PORTAL_DIAG_H

#include <stdbool.h>
#include <stdint.h>

#include "sdkconfig.h"

#if CONFIG_PANELATOR_PORTAL_DIAG
/* The memory line: free internal RAM without RTC memory, the DMA-capable part and its largest block. */
void portal_diag_heap(void);
/* The line for a station that associated (joined) or left. */
void portal_diag_client(bool joined, uint32_t aid, uint32_t stations);
#endif

#endif
