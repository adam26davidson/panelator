#include "pc_form.h"

#include <string.h>

static int hex_value(char c) {
  if (c >= '0' && c <= '9') {
    return c - '0';
  }
  if (c >= 'a' && c <= 'f') {
    return c - 'a' + 10;
  }
  return c >= 'A' && c <= 'F' ? c - 'A' + 10 : -1;
}

/* Percent-decodes text[0..n) into out (capacity cap, terminating NUL included). */
static pc_form_read_t decode(const char* text, size_t n, char* out, size_t cap) {
  size_t at = 0;
  for (size_t i = 0; i < n; i++) {
    char c = text[i];
    if (c == '+') {
      c = ' ';
    } else if (c == '%') {
      if (n - i < 3U) {
        return PC_FORM_READ_BAD_ENCODING;
      }
      const int hi = hex_value(text[i + 1U]);
      const int lo = hex_value(text[i + 2U]);
      if (hi < 0 || lo < 0) {
        return PC_FORM_READ_BAD_ENCODING;
      }
      c = (char)(hi * 16 + lo);
      i += 2U;
    }
    if (c == '\0') {
      return PC_FORM_READ_BAD_ENCODING;
    }
    if (at + 1U >= cap) {
      return PC_FORM_READ_TOO_LONG;
    }
    out[at++] = c;
  }
  out[at] = '\0';
  return PC_FORM_READ_OK;
}

pc_form_read_t pc_form_read(const char* body, size_t length, pc_form_t* form) {
  memset(form, 0, sizeof *form);
  if (length > PC_FORM_BODY_MAX) {
    return PC_FORM_READ_TOO_LONG;
  }
  bool seen[3] = {false, false, false};
  size_t at = 0;
  while (at <= length && length > 0U) {
    size_t end = at;
    while (end < length && body[end] != '&') {
      end++;
    }
    size_t eq = at;
    while (eq < end && body[eq] != '=') {
      eq++;
    }
    char* target = NULL;
    size_t cap = 0;
    size_t which = 3;
    const size_t name_len = eq - at;
    if (name_len == 4U && memcmp(body + at, "ssid", 4) == 0) {
      which = 0;
      target = form->ssid;
      cap = sizeof form->ssid;
    } else if (name_len == 4U && memcmp(body + at, "pass", 4) == 0) {
      which = 1;
      target = form->pass;
      cap = sizeof form->pass;
    } else if (name_len == 7U && memcmp(body + at, "backend", 7) == 0) {
      which = 2;
      target = form->backend;
      cap = sizeof form->backend;
    }
    if (which == 3U) {
      /* A name that is itself percent-encoded is no known field either. */
      return PC_FORM_READ_UNKNOWN_FIELD;
    }
    if (seen[which]) {
      return PC_FORM_READ_REPEATED_FIELD;
    }
    seen[which] = true;
    const size_t value_at = eq < end ? eq + 1U : end;
    const pc_form_read_t r = decode(body + value_at, end - value_at, target, cap);
    if (r != PC_FORM_READ_OK) {
      return r;
    }
    if (end >= length) {
      break;
    }
    at = end + 1U;
  }
  return PC_FORM_READ_OK;
}

const char* pc_form_check_field(pc_form_check_t check) {
  switch (check) {
    case PC_FORM_BAD_SSID:
      return "ssid";
    case PC_FORM_BAD_PASS:
      return "pass";
    case PC_FORM_BAD_BACKEND:
      return "backend";
    default:
      return "";
  }
}

bool pc_form_relay_url(const char* backend, pc_form_relay_t* relay) {
  static const char scheme[] = "https://";
  static const char suffix[] = "/relay";
  if (backend == NULL || relay == NULL) {
    return false;
  }
  const char* rest = strncmp(backend, scheme, sizeof scheme - 1U) == 0 ? backend + sizeof scheme - 1U : backend;
  const size_t authority_len = strcspn(rest, "/");
  const char* path = rest + authority_len;
  /* The path: empty, or '/'-separated non-empty segments, no trailing '/', no query, fragment or space. */
  const size_t path_len = strlen(path);
  if (path_len > 0U) {
    if (path[path_len - 1U] == '/') {
      return false;
    }
    for (size_t i = 0; i < path_len; i++) {
      const char c = path[i];
      if (c <= ' ' || c > '~' || c == '?' || c == '#' || (c == '/' && i + 1U < path_len && path[i + 1U] == '/')) {
        return false;
      }
    }
  }
  const size_t host_len = strspn(rest, "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ-.");
  if (host_len == 0U || host_len > authority_len || (host_len < authority_len && rest[host_len] != ':')) {
    return false;
  }
  const size_t total = (sizeof "wss://" - 1U) + authority_len + path_len + (sizeof suffix - 1U);
  if (total > PC_NET_URL_MAX) {
    return false;
  }
  memcpy(relay->url, "wss://", 6);
  memcpy(relay->url + 6, rest, authority_len + path_len);
  memcpy(relay->url + 6 + authority_len + path_len, suffix, sizeof suffix);
  pc_net_url_t parsed;
  return pc_net_url_parse(relay->url, &parsed);
}

pc_form_check_t pc_form_check(const pc_form_t* form, const char* default_backend, pc_form_relay_t* relay) {
  const size_t ssid_len = strlen(form->ssid);
  if (ssid_len < 1U || ssid_len > PC_NET_SSID_MAX) {
    return PC_FORM_BAD_SSID;
  }
  const size_t pass_len = strlen(form->pass);
  if (pass_len != 0U && (pass_len < PC_NET_PASS_MIN || pass_len > PC_NET_PASS_MAX)) {
    return PC_FORM_BAD_PASS;
  }
  const char* backend = form->backend;
  if (backend[0] == '\0') {
    if (default_backend == NULL || default_backend[0] == '\0') {
      return PC_FORM_BAD_BACKEND;
    }
    backend = default_backend;
  }
  return pc_form_relay_url(backend, relay) ? PC_FORM_OK : PC_FORM_BAD_BACKEND;
}
