#include "pc_time_lines.h"

#include <inttypes.h>
#include <stdio.h>
#include <string.h>

static int finish(char* buf, size_t size, int written) {
  if (written < 0 || (size_t)written >= size) {
    if (size > 0U) {
      buf[0] = '\0';
    }
    return -1;
  }
  return written;
}

static const char* zone_text(const char* zone) {
  if (zone == NULL) {
    return "-";
  }
  size_t n = 0;
  for (; zone[n] != '\0'; n++) {
    const char c = zone[n];
    const bool ok =
        (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '/' || c == '_' || c == '+' || c == '-';
    if (!ok || n >= 64U) {
      return "-";
    }
  }
  return n == 0U ? "-" : zone;
}

int pc_format_time(char* buf, size_t size, uint64_t unix_ms, const char* zone, bool first) {
  return finish(buf, size,
                snprintf(buf, size, "panelator time unix_ms=%" PRIu64 " zone=%s first=%d", unix_ms, zone_text(zone), first ? 1 : 0));
}

int pc_format_tz_relay(char* buf, size_t size, pc_tz_relay_state_t state, const char* zone, int32_t utc_offset_s) {
  static const char* const names[] = {"stored", "unchanged", "store-failed", "refused"};
  if ((int)state < 0 || state > PC_TZ_RELAY_REFUSED) {
    return finish(buf, size, -1);
  }
  return finish(
      buf, size,
      snprintf(buf, size, "panelator tz source=relay state=%s zone=%s utc_offset_s=%" PRId32, names[state], zone_text(zone), utc_offset_s));
}

int pc_format_tz_boot(char* buf, size_t size, pc_tz_boot_state_t state, const char* zone, int32_t utc_offset_s) {
  static const char* const names[] = {"loaded", "none", "refused", "failed"};
  if ((int)state < 0 || state > PC_TZ_BOOT_FAILED) {
    return finish(buf, size, -1);
  }
  return finish(buf, size,
                snprintf(buf, size, "panelator tz source=boot state=%s zone=%s utc_offset_s=%" PRId32, names[state],
                         state == PC_TZ_BOOT_LOADED ? zone_text(zone) : "-", state == PC_TZ_BOOT_LOADED ? utc_offset_s : 0));
}
