#include "pc_net_lines.h"

#include <inttypes.h>
#include <stdarg.h>
#include <stdio.h>
#include <string.h>

/* Appends at *used; once something does not fit, buf is emptied and *used stays -1. */
__attribute__((format(printf, 4, 5))) static void append(char* buf, size_t size, int* used, const char* format, ...) {
  if (*used < 0) {
    return;
  }
  va_list args;
  va_start(args, format);
  // clang-tidy 18 on x86-64 reports the va_list as uninitialised although va_start is the line above, when it analyses
  // this file after others in one run (llvm-project issue 40656).
  // NOLINTNEXTLINE(clang-analyzer-valist.Uninitialized)
  const int n = vsnprintf(buf + *used, size - (size_t)*used, format, args);
  va_end(args);
  if (n < 0 || (size_t)n >= size - (size_t)*used) {
    buf[0] = '\0';
    *used = -1;
    return;
  }
  *used += n;
}

static int start(const char* buf, size_t size) {
  return buf == NULL || size == 0U ? -1 : 0;
}

int pc_format_net(char* buf, size_t size, const pc_net_line_t* line) {
  int used = start(buf, size);
  if (line->config.status == PC_NET_CONFIG_MISSING) {
    append(buf, size, &used, "panelator net config=missing");
  } else if (line->config.status == PC_NET_CONFIG_INVALID) {
    append(buf, size, &used, "panelator net config=invalid key=%s", line->config.key);
  } else {
    append(buf, size, &used, "panelator net config=ok host=%s port=%u path=%s up_rate=%" PRIu32 " up_size=%" PRIu32 " max_down=%" PRIu32,
           line->url->host, (unsigned)line->url->port, line->url->path, line->up_rate, line->up_size, line->max_down);
  }
  return used;
}

int pc_format_wifi_up(char* buf, size_t size, const uint8_t ip[4], int rssi) {
  int used = start(buf, size);
  append(buf, size, &used, "panelator wifi state=up ip=%u.%u.%u.%u rssi=%d", (unsigned)ip[0], (unsigned)ip[1], (unsigned)ip[2],
         (unsigned)ip[3], rssi);
  return used;
}

int pc_format_wifi_down(char* buf, size_t size, uint32_t reason) {
  int used = start(buf, size);
  append(buf, size, &used, "panelator wifi state=down reason=%" PRIu32, reason);
  return used;
}

int pc_format_relay_connected(char* buf, size_t size, uint32_t attempt, uint32_t ms) {
  int used = start(buf, size);
  append(buf, size, &used, "panelator relay state=connected attempt=%" PRIu32 " ms=%" PRIu32, attempt, ms);
  return used;
}

int pc_format_relay_retry(char* buf, size_t size, uint32_t attempt, pc_relay_error_t error, uint32_t in_ms) {
  int used = start(buf, size);
  append(buf, size, &used, "panelator relay state=retry attempt=%" PRIu32 " error=%s in_ms=%" PRIu32, attempt, pc_relay_error_name(error),
         in_ms);
  return used;
}

int pc_format_relay_closed(char* buf, size_t size, pc_relay_reason_t reason, uint32_t code, uint64_t after_s) {
  int used = start(buf, size);
  append(buf, size, &used, "panelator relay state=closed reason=%s code=%" PRIu32 " after_s=%" PRIu64, pc_relay_reason_name(reason), code,
         after_s);
  return used;
}

static void append_names(char* buf, size_t size, int* used, pc_names_t names) {
  for (size_t i = 0; i < names.count; i++) {
    /* A comma separates names and a space separates fields, so neither stays inside a name. */
    append(buf, size, used, "%s", i == 0U ? "" : ",");
    for (const char* c = names.names[i]; *c != '\0'; c++) {
      append(buf, size, used, "%c", *c == ' ' || *c == ',' ? '_' : *c);
    }
  }
}

int pc_format_tasks(char* buf, size_t size, pc_names_t core1, pc_names_t any) {
  int used = start(buf, size);
  append(buf, size, &used, "panelator tasks core1=");
  append_names(buf, size, &used, core1);
  append(buf, size, &used, " any=");
  append_names(buf, size, &used, any);
  return used;
}
