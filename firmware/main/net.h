/* The network configuration of NVS and the WiFi station (spec 182 AC-1 to AC-4). All of it is called from the relay
 * task, on core 0; the WiFi events arrive on ESP-IDF's event task, on core 0 too. */
#ifndef PANELATOR_NET_H
#define PANELATOR_NET_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "pc_net.h"
#include "pc_net_lines.h"

typedef struct {
  char* ssid;
  char* pass;
  char* url_text;
  char* ca;
  pc_net_url_t url; /* of url_text, when the check passed */
} net_config_t;

/* Reads namespace "net" and checks it. The strings stay allocated until net_config_free. */
pc_net_config_result_t net_config_load(net_config_t* config);
void net_config_free(net_config_t* config);

/* Initialises the network stack and the WiFi driver (nothing starts yet). False when ESP-IDF refuses. */
bool net_init(void);

/* Starts the station, which then keeps itself joined with the backoff. False when ESP-IDF refuses. */
bool net_wifi_start(const net_config_t* config);

/* The portal's access point (spec 235 AC-6): starts the driver, draws the password from the random number generator
 * (the radio is on by then) and puts the access point up beside the station, which joins nothing by itself. ssid holds
 * 32 + 1 bytes, password 8 + 1. False with *step the portal's step that failed. */
bool net_portal_start(char* ssid, char* password, pc_portal_step_t* step);
/* net_portal_start makes the portal's one scan, before the access point exists, and puts the access point on the channel
 * of the strongest network it heard on channels 1 to 11, else on channel 1 (spec 499 AC-1).
 * The names of the access points that scan saw: at most max, each 1 to 32 bytes, in names[i] of 33 bytes. No second
 * scan is made. */
size_t net_portal_scan(char (*names)[PC_NET_SSID_MAX + 1U], size_t max);
/* Joins a network as the station, for at most timeout_ms. True with an IPv4 address; else *reason says why and the
 * station has left the network. */
bool net_portal_join(const char* ssid, const char* pass, uint32_t timeout_ms, pc_join_failure_t* reason);
/* The primary channel the radio is on (the access point's, in access point mode), or 0 when the driver cannot say. */
uint8_t net_portal_ap_channel(void);
/* The station leaves the network. */
void net_portal_leave(void);
/* The access point stops, WiFi is the station alone and keeps itself joined with the backoff from here on. A loss of
 * the joined network since its address came is then reported and rejoined as any loss (spec 499 AC-4). */
bool net_portal_finish(void);

/* Whether the station has an IPv4 address. */
#include "sdkconfig.h"
#if CONFIG_PANELATOR_PORTAL_DIAG
/* True while the portal's diagnostic window is open (spec 280 AC-3). */
bool net_portal_diag_open(void);
#endif

bool net_wifi_up(void);

/* Rises with every loss, so a loss that came and went between two looks is seen. */
uint32_t net_wifi_losses(void);

#endif
