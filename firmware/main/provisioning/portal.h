/* The captive portal (spec 235 AC-6 to AC-8): DNS and HTTP servers on the access point, the page, the submission, the
 * join and the write of the network configuration to NVS. */
#ifndef PANELATOR_PORTAL_H
#define PANELATOR_PORTAL_H

#include <stdbool.h>

/* Runs on the relay task, after net_portal_start (whose one scan gave the page its names and the access point its
 * channel). Starts the servers, prints the portal line and then serves until a submission has been joined and saved.
 * From the save every request for the page is answered with the connected page. The servers and the access point stop
 * 3 seconds after that answer was sent when the access point kept its channel through the join, 20 seconds after it
 * otherwise (spec 499 AC-3); then true. False when a step failed (the line says which): the board renders as before. */
bool portal_run(const char* ssid, const char* password);

#endif
