#include "pc_portal_channel.h"

#include <stdbool.h>
#include <stddef.h>

#define CHANNEL_FIRST 1U
#define CHANNEL_LAST 11U

uint8_t pc_portal_channel(const pc_scan_record_t* records, size_t count) {
  uint8_t channel = PC_PORTAL_DEFAULT_CHANNEL;
  int8_t best = 0;
  bool found = false;
  if (records == NULL) {
    return channel;
  }
  for (size_t i = 0; i < count; i++) {
    if (records[i].channel < CHANNEL_FIRST || records[i].channel > CHANNEL_LAST) {
      continue;
    }
    if (!found || records[i].rssi > best) {
      found = true;
      best = records[i].rssi;
      channel = records[i].channel;
    }
  }
  return channel;
}

uint32_t pc_portal_wait_ms(uint8_t before, uint8_t after) {
  return before != 0U && before == after ? PC_PORTAL_WAIT_KEPT_MS : PC_PORTAL_WAIT_MOVED_MS;
}
