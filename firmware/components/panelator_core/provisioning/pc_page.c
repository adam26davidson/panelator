#include "pc_page.h"

#include <string.h>

typedef struct {
  char* out;
  size_t capacity;
  size_t at;
  bool ok;
} sink_t;

static void put(sink_t* s, const char* text) {
  const size_t n = strlen(text);
  if (!s->ok || n >= s->capacity - s->at || s->at + n > PC_PAGE_MAX) {
    s->ok = false;
    return;
  }
  memcpy(s->out + s->at, text, n);
  s->at += n;
  s->out[s->at] = '\0';
}

static void put_escaped(sink_t* s, const char* text) {
  for (const char* c = text; *c != '\0' && s->ok; c++) {
    switch (*c) {
      case '&':
        put(s, "&amp;");
        break;
      case '<':
        put(s, "&lt;");
        break;
      case '>':
        put(s, "&gt;");
        break;
      case '"':
        put(s, "&quot;");
        break;
      case '\'':
        put(s, "&#39;");
        break;
      default:
        if ((unsigned char)*c >= 0x20U && *c != 0x7f) {
          const char one[2] = {*c, '\0'};
          put(s, one);
        }
        break;
    }
  }
}

size_t pc_page_escape(const char* text, char* out, size_t capacity) {
  if (out == NULL || capacity == 0U) {
    return (size_t)-1;
  }
  out[0] = '\0';
  sink_t s = {.out = out, .capacity = capacity, .at = 0, .ok = true};
  put_escaped(&s, text == NULL ? "" : text);
  if (!s.ok) {
    out[0] = '\0';
    return (size_t)-1;
  }
  return s.at;
}

static void put_backend_field(sink_t* s, const pc_page_t* p, bool has_default) {
  put(s, "<label>Backend address <input name=\"backend\" type=\"text\" autocapitalize=\"off\" autocomplete=\"off\" value=\"");
  put_escaped(s, p->backend != NULL ? p->backend : has_default ? p->default_backend : "");
  put(s, has_default ? "\"></label>" : "\" required></label>");
}

size_t pc_page_build(const pc_page_t* p, char* out, size_t capacity) {
  if (p == NULL || out == NULL || capacity == 0U || p->network_count > PC_PAGE_MAX_NETWORKS ||
      (p->network_count > 0U && p->networks == NULL)) {
    return 0;
  }
  const bool has_default = p->default_backend != NULL && p->default_backend[0] != '\0';
  sink_t s = {.out = out, .capacity = capacity, .at = 0, .ok = true};
  out[0] = '\0';
  put(&s,
      "<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"utf-8\">"
      "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>Panelator setup</title></head><body>"
      "<h1>Panelator setup</h1>");
  if (p->message != NULL) {
    put(&s, "<p role=\"alert\">");
    put_escaped(&s, p->message);
    put(&s, "</p>");
  }
  if (!p->done) {
    put(&s,
        "<form method=\"post\" action=\"/\" enctype=\"application/x-www-form-urlencoded\">"
        "<p><label>WiFi network <input name=\"ssid\" type=\"text\" maxlength=\"32\" required list=\"networks\" value=\"");
    put_escaped(&s, p->ssid != NULL ? p->ssid : "");
    put(&s, "\"></label><datalist id=\"networks\">");
    for (size_t i = 0; i < p->network_count; i++) {
      put(&s, "<option value=\"");
      put_escaped(&s, p->networks[i]);
      put(&s, "\">");
    }
    put(&s, "</datalist></p><p><label>Password <input name=\"pass\" type=\"password\" maxlength=\"63\" autocomplete=\"off\"></label></p>");
    if (has_default) {
      put(&s, "<details><summary>Advanced</summary><p>");
      put_backend_field(&s, p, true);
      put(&s, "</p></details>");
    } else {
      put(&s, "<p>");
      put_backend_field(&s, p, false);
      put(&s, "</p>");
    }
    put(&s, "<p><button type=\"submit\">Connect</button></p></form>");
  }
  put(&s, "</body></html>");
  if (!s.ok) {
    out[0] = '\0';
    return 0;
  }
  return s.at;
}
