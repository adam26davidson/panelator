#include "pc_net_lines.h"

#include <inttypes.h>
#include <stdarg.h>
#include <stdio.h>
#include <string.h>

#include "pc_sha256.h"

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

/* A value that cannot be printed: an empty buf and -1. */
static int refuse(char* buf, size_t size) {
  if (buf != NULL && size > 0U) {
    buf[0] = '\0';
  }
  return -1;
}

int pc_format_net(char* buf, size_t size, const pc_net_line_t* line) {
  int used = start(buf, size);
  if (line->config.status == PC_NET_CONFIG_MISSING) {
    append(buf, size, &used, "panelator net config=missing");
  } else if (line->config.status == PC_NET_CONFIG_INVALID) {
    append(buf, size, &used, "panelator net config=invalid key=%s", line->config.key);
  } else {
    append(buf, size, &used,
           "panelator net config=ok host=%s port=%u path=%s up_rate=%" PRIu32 " up_size=%" PRIu32 " max_down=%" PRIu32 " trust=%s",
           line->url->host, (unsigned)line->url->port, line->url->path, line->up_rate, line->up_size, line->max_down,
           line->trust == PC_NET_TRUST_BUNDLE ? "bundle" : "ca");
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

void pc_key_fingerprint(const uint8_t point[PC_MSG_POINT_BYTES], char out[PC_KEY_FINGERPRINT_CHARS + 1U]) {
  char hex[PC_SHA256_HEX];
  pc_sha256_hex(point, PC_MSG_POINT_BYTES, hex);
  memcpy(out, hex, PC_KEY_FINGERPRINT_CHARS);
  out[PC_KEY_FINGERPRINT_CHARS] = '\0';
}

static bool is_fingerprint(const char* key) {
  if (key == NULL || strlen(key) != PC_KEY_FINGERPRINT_CHARS) {
    return false;
  }
  for (size_t i = 0; i < PC_KEY_FINGERPRINT_CHARS; i++) {
    if (!((key[i] >= '0' && key[i] <= '9') || (key[i] >= 'a' && key[i] <= 'f'))) {
      return false;
    }
  }
  return true;
}

int pc_format_identity(char* buf, size_t size, pc_identity_state_t state, const char* key) {
  static const char* const names[] = {"created", "loaded", "replaced"};
  int used = start(buf, size);
  if (state == PC_IDENTITY_FAILED) {
    append(buf, size, &used, "panelator identity state=failed");
  } else if ((int)state < 0 || state > PC_IDENTITY_FAILED || !is_fingerprint(key)) {
    used = -1;
  } else {
    append(buf, size, &used, "panelator identity state=%s key=%s", names[state], key);
  }
  return used < 0 ? refuse(buf, size) : used;
}

int pc_format_auth(char* buf, size_t size, const char* key, uint32_t bytes) {
  int used = start(buf, size);
  if (key == NULL) {
    append(buf, size, &used, "panelator auth state=no-key");
  } else if (is_fingerprint(key)) {
    append(buf, size, &used, "panelator auth key=%s bytes=%" PRIu32, key, bytes);
  } else {
    used = -1;
  }
  return used < 0 ? refuse(buf, size) : used;
}

int pc_format_message_refused(char* buf, size_t size, pc_backend_type_t type, pc_msg_kind_t kind) {
  int used = start(buf, size);
  if (type == PC_BACKEND_CONFIG_PUSH || type > PC_BACKEND_TIME || kind == PC_MSG_OK) {
    used = -1;
  } else {
    append(buf, size, &used, "panelator message type=%s state=refused reason=%s", pc_backend_type_name(type), pc_msg_kind_name(kind));
  }
  return used < 0 ? refuse(buf, size) : used;
}

int pc_format_claim(char* buf, size_t size, bool claimed) {
  int used = start(buf, size);
  append(buf, size, &used, "panelator claim state=%s", claimed ? "claimed" : "code");
  return used;
}

int pc_format_portal_up(char* buf, size_t size, const char* ssid) {
  int used = start(buf, size);
  append(buf, size, &used, "panelator portal state=up ssid=%s", ssid);
  return used;
}

int pc_format_portal_failed(char* buf, size_t size, pc_portal_step_t step) {
  static const char* const names[] = {"wifi", "ap", "dns", "http"};
  int used = start(buf, size);
  if ((int)step < 0 || step > PC_PORTAL_STEP_HTTP) {
    return refuse(buf, size);
  }
  append(buf, size, &used, "panelator portal state=failed step=%s", names[step]);
  return used;
}

int pc_format_portal_state(char* buf, size_t size, pc_portal_state_t state) {
  int used = start(buf, size);
  if (state != PC_PORTAL_DONE && state != PC_PORTAL_SAVE_FAILED) {
    return refuse(buf, size);
  }
  append(buf, size, &used, "panelator portal state=%s", state == PC_PORTAL_DONE ? "done" : "save-failed");
  return used;
}

int pc_format_portal_join_failed(char* buf, size_t size, pc_join_failure_t reason) {
  static const char* const names[] = {"wrong-password", "not-found", "timeout", "other"};
  int used = start(buf, size);
  if ((int)reason < 0 || reason > PC_JOIN_OTHER) {
    return refuse(buf, size);
  }
  append(buf, size, &used, "panelator portal state=join-failed reason=%s", names[reason]);
  return used;
}

int pc_format_setup_screen(char* buf, size_t size, const char* screen) {
  static const char* const names[] = {"none", "portal", "code", "claimed", "reset"};
  int used = start(buf, size);
  bool known = false;
  for (size_t i = 0; screen != NULL && i < sizeof names / sizeof names[0]; i++) {
    known = known || strcmp(screen, names[i]) == 0;
  }
  if (!known) {
    return refuse(buf, size);
  }
  append(buf, size, &used, "panelator setup screen=%s", screen);
  return used;
}

int pc_format_button_held(char* buf, size_t size) {
  int used = start(buf, size);
  append(buf, size, &used, "panelator button state=held");
  return used;
}

int pc_format_button_released(char* buf, size_t size, uint32_t held_ms) {
  int used = start(buf, size);
  append(buf, size, &used, "panelator button state=released held_ms=%" PRIu32, held_ms);
  return used;
}

int pc_format_reset(char* buf, size_t size, pc_reset_source_t source, bool nvs_ok, pc_reset_storage_t storage,
                    uint32_t stack_min) {
  static const char* const storages[] = {"ok", "failed", "none"};
  int used = start(buf, size);
  if ((source != PC_RESET_RELAY && source != PC_RESET_BUTTON) || (int)storage < 0 || storage > PC_RESET_STORAGE_NONE) {
    return refuse(buf, size);
  }
  append(buf, size, &used, "panelator reset source=%s nvs=%s storage=%s stack_min=%" PRIu32,
         source == PC_RESET_RELAY ? "relay" : "button", nvs_ok ? "ok" : "failed", storages[storage], stack_min);
  return used;
}
