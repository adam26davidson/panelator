/* The network configuration of NVS and the WiFi station (spec 182 AC-1 to AC-4). All of it is called from the relay
 * task, on core 0; the WiFi events arrive on ESP-IDF's event task, on core 0 too. */
#ifndef PANELATOR_NET_H
#define PANELATOR_NET_H

#include <stdbool.h>
#include <stdint.h>

#include "pc_net.h"

typedef struct {
  char* ssid;
  char* pass;
  char* url_text;
  char* ca;
  pc_net_url_t url; /* of url_text, when the check passed */
} net_config_t;

/* Reads namespace "net" and checks it. The strings stay allocated. */
pc_net_config_result_t net_config_load(net_config_t* config);

/* Starts the station, which then keeps itself joined with the backoff. False when ESP-IDF refuses. */
bool net_wifi_start(const net_config_t* config);

/* Whether the station has an IPv4 address. */
bool net_wifi_up(void);

/* Rises with every loss, so a loss that came and went between two looks is seen. */
uint32_t net_wifi_losses(void);

#endif
