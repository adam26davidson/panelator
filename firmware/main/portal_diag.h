/* The portal's diagnostic lines of a test image (spec 280 AC-3). Without CONFIG_PANELATOR_PORTAL_DIAG nothing here exists. */
#ifndef PANELATOR_PORTAL_DIAG_H
#define PANELATOR_PORTAL_DIAG_H

#include <stdbool.h>
#include <stdint.h>

#include "sdkconfig.h"

#if CONFIG_PANELATOR_PORTAL_DIAG
/* Register the existing status task, notify it at window opening, and wait without shifting its cadence. */
void portal_diag_status_init(void);
void portal_diag_window_opened(void);
void portal_diag_status_wait(uint32_t milliseconds);
/* Record every allocation the heap refuses, from the first statement of app_main (spec 294 AC-1). */
void portal_diag_alloc_start(void);
/* The memory line: free internal RAM without RTC memory, the DMA-capable part and its largest block; directly after it, the
 * alloc line when the heap refused something since the last one. */
void portal_diag_heap(void);
/* The line for a station that associated (joined) or left. */
void portal_diag_client(bool joined, uint32_t aid, uint32_t stations);
#endif

#endif
