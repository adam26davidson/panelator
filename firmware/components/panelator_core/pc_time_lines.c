#include "pc_time_lines.h"

#include <inttypes.h>
#include <stdio.h>

/* A zone name as the board prints it: 1 to 64 characters of the name pattern. */
static bool zone_printable(const char* zone) {
  size_t n = 0;
  for (; zone[n] != '\0'; n++) {
    const char c = zone[n];
    const bool ok =
        (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '/' || c == '_' || c == '+' || c == '-';
    if (!ok || n >= 64U) {
      return false;
    }
  }
  return n >= 1U;
}

static int finish(char* buf, size_t size, int n) {
  if (n < 0 || (size_t)n >= size) {
    buf[0] = '\0';
    return -1;
  }
  return n;
}

static int refuse(char* buf, size_t size) {
  if (buf != NULL && size > 0U) {
    buf[0] = '\0';
  }
  return -1;
}

int pc_format_time(char* buf, size_t size, uint64_t unix_ms, const char* zone, bool first) {
  if (buf == NULL || size == 0U || zone == NULL || !zone_printable(zone)) {
    return refuse(buf, size);
  }
  return finish(buf, size, snprintf(buf, size, "panelator time unix_ms=%" PRIu64 " zone=%s first=%d", unix_ms, zone, first ? 1 : 0));
}

int pc_format_tz_relay(char* buf, size_t size, pc_tz_relay_state_t state, const char* zone, int32_t utc_offset_s) {
  static const char* const names[] = {"stored", "unchanged", "store-failed", "refused"};
  if (buf == NULL || size == 0U || zone == NULL || !zone_printable(zone) || (unsigned)state > (unsigned)PC_TZ_RELAY_REFUSED) {
    return refuse(buf, size);
  }
  return finish(buf, size,
                snprintf(buf, size, "panelator tz source=relay state=%s zone=%s utc_offset_s=%" PRId32, names[state], zone, utc_offset_s));
}

int pc_format_tz_boot(char* buf, size_t size, pc_tz_boot_state_t state, const char* zone, int32_t utc_offset_s) {
  static const char* const names[] = {"loaded", "none", "refused", "failed"};
  if (buf == NULL || size == 0U || (unsigned)state > (unsigned)PC_TZ_BOOT_FAILED || (zone != NULL && !zone_printable(zone))) {
    return refuse(buf, size);
  }
  return finish(buf, size,
                snprintf(buf, size, "panelator tz source=boot state=%s zone=%s utc_offset_s=%" PRId32, names[state],
                         zone != NULL ? zone : "-", utc_offset_s));
}
