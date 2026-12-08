/* The console lines of networking (spec 182 AC-3 to AC-8). Each writes one line without a newline into buf and
 * returns its length, or -1 when it does not fit (buf then holds an empty string). None carries the WiFi name, the
 * password, the CA or a frame's content. Portable. */
#ifndef PANELATOR_PC_NET_LINES_H
#define PANELATOR_PC_NET_LINES_H

#include <stddef.h>
#include <stdint.h>

#include "pc_net.h"

#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
  pc_net_config_result_t config;
  const pc_net_url_t* url; /* read when the config is ok */
  uint32_t up_rate;
  uint32_t up_size;
  uint32_t max_down;
} pc_net_line_t;

typedef struct {
  const char* const* names;
  size_t count;
} pc_names_t;

int pc_format_net(char* buf, size_t size, const pc_net_line_t* line);
/* ip in the order of the dotted quad. */
int pc_format_wifi_up(char* buf, size_t size, const uint8_t ip[4], int rssi);
int pc_format_wifi_down(char* buf, size_t size, uint32_t reason);
int pc_format_relay_connected(char* buf, size_t size, uint32_t attempt, uint32_t ms);
int pc_format_relay_retry(char* buf, size_t size, uint32_t attempt, pc_relay_error_t error, uint32_t in_ms);
int pc_format_relay_closed(char* buf, size_t size, pc_relay_reason_t reason, uint32_t code, uint64_t after_s);
int pc_format_tasks(char* buf, size_t size, pc_names_t core1, pc_names_t any);

#ifdef __cplusplus
}
#endif

#endif
