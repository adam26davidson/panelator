/* The captive portal (spec 235 AC-6 to AC-8): DNS and HTTP servers on the access point, the page, the submission, the
 * join and the write of the network configuration to NVS. */
#ifndef PANELATOR_PORTAL_H
#define PANELATOR_PORTAL_H

#include <stdbool.h>

/* Runs on the relay task, after net_portal_start. Scans, starts the servers, prints the portal line and then serves
 * until a submission has been joined and saved; then stops the servers and the access point (3 seconds after the page
 * said so) and returns true. False when a step failed (the line says which): the board renders as before. */
bool portal_run(const char* ssid, const char* password);

#endif
