#include "pc_time_lines.h"

#include <inttypes.h>
#include <stdio.h>

static int finish(char* buf, size_t size, int written) {
  if (written < 0 || (size_t)written >= size) {
    buf[0] = '\0';
    return -1;
  }
  return written;
}

int pc_format_time_taken(char* buf, size_t size, uint64_t unix_ms, const char* zone, int first) {
  if (buf == NULL || size == 0U) {
    return -1;
  }
  return finish(
      buf, size,
      snprintf(buf, size, "panelator time unix_ms=%" PRIu64 " zone=%s first=%d", unix_ms, zone != NULL ? zone : "-", first != 0 ? 1 : 0));
}

int pc_format_tz_relay(char* buf, size_t size, const char* state, const char* zone, int32_t utc_offset_s) {
  if (buf == NULL || size == 0U) {
    return -1;
  }
  return finish(buf, size,
                snprintf(buf, size, "panelator tz source=relay state=%s zone=%s utc_offset_s=%" PRId32, state != NULL ? state : "refused",
                         zone != NULL ? zone : "-", utc_offset_s));
}

int pc_format_tz_boot(char* buf, size_t size, const char* state, const char* zone, int32_t utc_offset_s) {
  if (buf == NULL || size == 0U) {
    return -1;
  }
  return finish(buf, size,
                snprintf(buf, size, "panelator tz source=boot state=%s zone=%s utc_offset_s=%" PRId32, state != NULL ? state : "failed",
                         zone != NULL && zone[0] != '\0' ? zone : "-", utc_offset_s));
}
