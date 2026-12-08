/* The relay task (spec 182 AC-5 to AC-9): reads the configuration, joins WiFi, holds one WebSocket over TLS to the
 * backend and carries milestone 1's traffic. The only code that opens that connection. */
#ifndef PANELATOR_RELAY_H
#define PANELATOR_RELAY_H

#include <stdbool.h>

#include "panelator_core.h"

/* Creates the task of the table. */
bool relay_start(void);

/* Fills the network fields of a status line (spec 182 AC-12): a consistent copy. */
void relay_status(pc_status_t* status);

#endif
