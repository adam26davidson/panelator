#include "pc_cbor_msg.h"

#include <string.h>

#include "pc_cbor.h"

#define MAJOR_UINT 0U
#define MAJOR_NEGINT 1U
#define MAJOR_TEXT 3U
#define MAJOR_ARRAY 4U
#define MAJOR_MAP 5U

typedef struct {
  const uint8_t* data;
  size_t size;
  size_t at;
} cursor_t;

/* A definite head of any length form; false for an indefinite, reserved or cut-short head. */
static bool read_head(cursor_t* c, uint8_t* major, uint64_t* arg) {
  if (c->at >= c->size) {
    return false;
  }
  const uint8_t first = c->data[c->at++];
  const uint8_t ai = first & 0x1fU;
  *major = first >> 5U;
  if (ai < 24U) {
    *arg = ai;
    return true;
  }
  if (ai > 27U) {
    return false;
  }
  const size_t bytes = (size_t)1U << (ai - 24U);
  if (c->size - c->at < bytes) {
    return false;
  }
  uint64_t v = 0;
  for (size_t i = 0; i < bytes; i++) {
    v = (v << 8U) | c->data[c->at++];
  }
  *arg = v;
  return true;
}

/* Passes over one item with definite lengths only: tags, floats and simple values are not part of any message. */
static bool skip_item(cursor_t* c) {
  uint64_t pending = 1;
  while (pending > 0U) {
    uint8_t major = 0;
    uint64_t arg = 0;
    if (!read_head(c, &major, &arg)) {
      return false;
    }
    pending--;
    switch (major) {
      case MAJOR_UINT:
      case MAJOR_NEGINT:
        break;
      case 2U:
      case MAJOR_TEXT:
        if (arg > c->size - c->at) {
          return false;
        }
        c->at += (size_t)arg;
        break;
      case MAJOR_ARRAY:
      case MAJOR_MAP: {
        const uint64_t items = major == MAJOR_MAP ? arg * 2U : arg;
        if (arg > c->size - c->at) { /* every item takes a byte at least */
          return false;
        }
        pending += items;
        break;
      }
      default:
        return false;
    }
  }
  return true;
}

static bool utf8_valid(const uint8_t* s, size_t n) {
  size_t i = 0;
  while (i < n) {
    const uint8_t b = s[i];
    size_t extra = 0;
    uint32_t cp = 0;
    uint32_t min = 0;
    if (b < 0x80U) {
      i++;
      continue;
    }
    if (b >= 0xc2U && b <= 0xdfU) {
      extra = 1;
      cp = b & 0x1fU;
      min = 0x80U;
    } else if (b >= 0xe0U && b <= 0xefU) {
      extra = 2;
      cp = b & 0x0fU;
      min = 0x800U;
    } else if (b >= 0xf0U && b <= 0xf4U) {
      extra = 3;
      cp = b & 0x07U;
      min = 0x10000U;
    } else {
      return false;
    }
    if (n - i - 1U < extra) {
      return false;
    }
    for (size_t k = 1; k <= extra; k++) {
      if ((s[i + k] & 0xc0U) != 0x80U) {
        return false;
      }
      cp = (cp << 6U) | (s[i + k] & 0x3fU);
    }
    if (cp < min || cp > 0x10ffffU || (cp >= 0xd800U && cp <= 0xdfffU)) {
      return false;
    }
    i += extra + 1U;
  }
  return true;
}

static bool read_text(cursor_t* c, pc_text_t* out) {
  uint8_t major = 0;
  uint64_t arg = 0;
  if (!read_head(c, &major, &arg) || major != MAJOR_TEXT || arg > c->size - c->at) {
    return false;
  }
  if (!utf8_valid(c->data + c->at, (size_t)arg)) {
    return false;
  }
  out->text = (const char*)(c->data + c->at);
  out->length = (size_t)arg;
  c->at += (size_t)arg;
  return true;
}

/* An integer from lo to hi. */
static bool read_int(cursor_t* c, int64_t lo, int64_t hi, int64_t* out) {
  uint8_t major = 0;
  uint64_t arg = 0;
  if (!read_head(c, &major, &arg) || (major != MAJOR_UINT && major != MAJOR_NEGINT) || arg > (uint64_t)INT64_MAX) {
    return false;
  }
  const int64_t v = major == MAJOR_UINT ? (int64_t)arg : -1 - (int64_t)arg;
  if (v < lo || v > hi) {
    return false;
  }
  *out = v;
  return true;
}

static bool read_map_head(cursor_t* c, uint64_t* pairs) {
  uint8_t major = 0;
  if (!read_head(c, &major, pairs) || major != MAJOR_MAP || *pairs > (c->size - c->at) / 2U) {
    return false;
  }
  return true;
}

static bool text_is(const pc_text_t* t, const char* name) {
  return t->length == strlen(name) && memcmp(t->text, name, t->length) == 0;
}

/* A map whose keys are exactly names, each once, in any order: where each value starts. */
static bool read_members(cursor_t* c, const char* const* names, size_t n, size_t* positions) {
  uint64_t pairs = 0;
  if (!read_map_head(c, &pairs) || pairs != n) {
    return false;
  }
  bool seen[8] = {false};
  for (uint64_t p = 0; p < pairs; p++) {
    pc_text_t key = {NULL, 0};
    if (!read_text(c, &key)) {
      return false;
    }
    size_t which = n;
    for (size_t i = 0; i < n; i++) {
      if (text_is(&key, names[i])) {
        which = i;
      }
    }
    if (which == n || seen[which]) {
      return false;
    }
    seen[which] = true;
    positions[which] = c->at;
    if (!skip_item(c)) {
      return false;
    }
  }
  return true;
}

static cursor_t at_position(const cursor_t* c, size_t position) {
  return (cursor_t){.data = c->data, .size = c->size, .at = position};
}

static bool read_panel(cursor_t* whole, size_t position, pc_screen_t* s) {
  static const char* const names[] = {"width", "height"};
  cursor_t c = at_position(whole, position);
  size_t where[2] = {0, 0};
  if (!read_members(&c, names, 2, where)) {
    return false;
  }
  int64_t w = 0;
  int64_t h = 0;
  cursor_t cw = at_position(whole, where[0]);
  cursor_t ch = at_position(whole, where[1]);
  if (!read_int(&cw, 0, UINT16_MAX, &w) || !read_int(&ch, 0, UINT16_MAX, &h)) {
    return false;
  }
  s->panel_width = (uint16_t)w;
  s->panel_height = (uint16_t)h;
  return true;
}

static bool read_widget(cursor_t* whole, size_t position, pc_placement_t* p) {
  static const char* const names[] = {"namespace", "name", "version"};
  cursor_t c = at_position(whole, position);
  size_t where[3] = {0, 0, 0};
  if (!read_members(&c, names, 3, where)) {
    return false;
  }
  cursor_t a = at_position(whole, where[0]);
  cursor_t b = at_position(whole, where[1]);
  cursor_t v = at_position(whole, where[2]);
  return read_text(&a, &p->widget_namespace) && read_text(&b, &p->widget_name) && read_text(&v, &p->widget_version);
}

static bool read_placement(cursor_t* whole, size_t position, pc_placement_t* p) {
  static const char* const names[] = {"id", "widget", "x", "y", "width", "height", "z", "config"};
  cursor_t c = at_position(whole, position);
  size_t where[8] = {0};
  if (!read_members(&c, names, 8, where)) {
    return false;
  }
  cursor_t id = at_position(whole, where[0]);
  cursor_t config = at_position(whole, where[7]);
  int64_t v[5] = {0};
  const size_t index[5] = {2, 3, 4, 5, 6};
  for (size_t i = 0; i < 5U; i++) {
    cursor_t n = at_position(whole, where[index[i]]);
    if (!read_int(&n, i == 4U ? INT16_MIN : 0, i == 4U ? INT16_MAX : UINT16_MAX, &v[i])) {
      return false;
    }
  }
  p->x = (uint16_t)v[0];
  p->y = (uint16_t)v[1];
  p->width = (uint16_t)v[2];
  p->height = (uint16_t)v[3];
  p->z = (int16_t)v[4];
  return read_text(&id, &p->id) && read_widget(whole, where[1], p) && read_text(&config, &p->config);
}

/* The shape of the screen: every member there with its type, up to the placements as far as they are stored. */
static bool read_screen(cursor_t* whole, size_t position, pc_screen_t* s, size_t* total) {
  static const char* const names[] = {"panel", "placements"};
  cursor_t c = at_position(whole, position);
  size_t where[2] = {0, 0};
  if (!read_members(&c, names, 2, where) || !read_panel(whole, where[0], s)) {
    return false;
  }
  cursor_t list = at_position(whole, where[1]);
  uint8_t major = 0;
  uint64_t count = 0;
  if (!read_head(&list, &major, &count) || major != MAJOR_ARRAY || count > list.size - list.at) {
    return false;
  }
  *total = (size_t)count;
  s->count = 0;
  for (uint64_t i = 0; i < count; i++) {
    pc_placement_t scratch;
    pc_placement_t* slot = i < PC_MSG_MAX_PLACEMENTS ? &s->placements[i] : &scratch;
    const size_t start = list.at;
    if (!read_placement(whole, start, slot) || !skip_item(&list)) {
      return false;
    }
    if (i < PC_MSG_MAX_PLACEMENTS) {
      s->count++;
    }
  }
  return true;
}

static bool short_name(const pc_text_t* t, size_t max_after_first) {
  if (t->length < 1U || t->length > max_after_first + 1U) {
    return false;
  }
  for (size_t i = 0; i < t->length; i++) {
    const char ch = t->text[i];
    const bool alnum = (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9');
    if (!(alnum || (i > 0U && ch == '-'))) {
      return false;
    }
  }
  return true;
}

static bool digits_number(const char* s, size_t n) {
  if (n == 0U) {
    return false;
  }
  if (s[0] == '0') {
    return n == 1U;
  }
  for (size_t i = 0; i < n; i++) {
    if (s[i] < '0' || s[i] > '9') {
      return false;
    }
  }
  return true;
}

static bool version_ok(const pc_text_t* t) {
  if (t->length > PC_MSG_MAX_VERSION) {
    return false;
  }
  size_t core_end = t->length;
  for (size_t i = 0; i < t->length; i++) {
    if (t->text[i] == '-') {
      core_end = i;
      break;
    }
  }
  size_t start = 0;
  for (size_t part = 0; part < 3U; part++) {
    size_t end = start;
    while (end < core_end && t->text[end] != '.') {
      end++;
    }
    if (!digits_number(t->text + start, end - start)) {
      return false;
    }
    if (part < 2U) {
      if (end >= core_end) {
        return false;
      }
      start = end + 1U;
    } else if (end != core_end) {
      return false;
    }
  }
  if (core_end < t->length) {
    const size_t pre = t->length - core_end - 1U;
    if (pre == 0U) {
      return false;
    }
    for (size_t i = core_end + 1U; i < t->length; i++) {
      const char ch = t->text[i];
      const bool ok = (ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch == '.' || ch == '-';
      if (!ok) {
        return false;
      }
    }
  }
  return true;
}

static bool same_text(const pc_text_t* a, const pc_text_t* b) {
  return a->length == b->length && memcmp(a->text, b->text, a->length) == 0;
}

/* The rules of BoardScreen::validate. */
static bool limits_ok(const pc_screen_t* s, size_t total) {
  if (s->panel_width < 1U || s->panel_width > PC_MSG_MAX_PANEL_SIDE || s->panel_height < 1U || s->panel_height > PC_MSG_MAX_PANEL_SIDE ||
      total > PC_MSG_MAX_PLACEMENTS) {
    return false;
  }
  for (size_t i = 0; i < s->count; i++) {
    const pc_placement_t* p = &s->placements[i];
    if (!short_name(&p->id, 31) || !short_name(&p->widget_namespace, 38) || !short_name(&p->widget_name, 38) ||
        !version_ok(&p->widget_version) || p->x > 16383U || p->y > 16383U || p->width < 1U || p->width > PC_MSG_MAX_LAYER_SIDE ||
        p->height < 1U || p->height > PC_MSG_MAX_LAYER_SIDE || (uint32_t)p->x + p->width > s->panel_width ||
        (uint32_t)p->y + p->height > s->panel_height || p->config.length > PC_MSG_MAX_CONFIG) {
      return false;
    }
    for (size_t j = 0; j < i; j++) {
      if (same_text(&p->id, &s->placements[j].id)) {
        return false;
      }
    }
  }
  return true;
}

const char* pc_msg_kind_name(pc_msg_kind_t kind) {
  switch (kind) {
    case PC_MSG_OK:
      return "ok";
    case PC_MSG_MALFORMED:
      return "malformed";
    case PC_MSG_TRAILING_BYTES:
      return "trailing-bytes";
    case PC_MSG_UNKNOWN_TYPE:
      return "unknown-type";
    case PC_MSG_SHAPE:
      return "shape";
    case PC_MSG_LIMIT:
      return "limit";
    default:
      return "shape";
  }
}

/* Whether the whole input is one item, and which of "malformed" and "trailing-bytes" it is when it is not. */
static pc_msg_kind_t check_item(const uint8_t* data, size_t size) {
  size_t length = 0;
  if (!pc_cbor_first_item(data, size, &length)) {
    return PC_MSG_MALFORMED;
  }
  return length == size ? PC_MSG_OK : PC_MSG_TRAILING_BYTES;
}

pc_msg_kind_t pc_msg_decode_config_push(const uint8_t* data, size_t size, pc_screen_t* screen, pc_text_t* type) {
  const pc_msg_kind_t item = check_item(data, size);
  if (item != PC_MSG_OK) {
    return item;
  }
  cursor_t c = {.data = data, .size = size, .at = 0};
  uint64_t pairs = 0;
  if (!read_map_head(&c, &pairs)) {
    return PC_MSG_SHAPE;
  }
  size_t type_at = 0;
  size_t screen_at = 0;
  bool have_type = false;
  bool have_screen = false;
  bool other = false;
  for (uint64_t p = 0; p < pairs; p++) {
    pc_text_t key = {NULL, 0};
    if (!read_text(&c, &key)) {
      return PC_MSG_SHAPE;
    }
    if (text_is(&key, "type")) {
      if (have_type) {
        return PC_MSG_SHAPE;
      }
      have_type = true;
      type_at = c.at;
    } else if (text_is(&key, "screen")) {
      if (have_screen) {
        return PC_MSG_SHAPE;
      }
      have_screen = true;
      screen_at = c.at;
    } else {
      other = true;
    }
    if (!skip_item(&c)) {
      return PC_MSG_SHAPE;
    }
  }
  pc_text_t name = {NULL, 0};
  cursor_t tc = at_position(&c, type_at);
  if (!have_type || !read_text(&tc, &name)) {
    return PC_MSG_SHAPE;
  }
  if (!text_is(&name, "config_push")) {
    if (type != NULL) {
      *type = name;
    }
    return PC_MSG_UNKNOWN_TYPE;
  }
  size_t total = 0;
  if (!have_screen || other || !read_screen(&c, screen_at, screen, &total)) {
    return PC_MSG_SHAPE;
  }
  return limits_ok(screen, total) ? PC_MSG_OK : PC_MSG_LIMIT;
}

bool pc_msg_is_non_map_item(const uint8_t* data, size_t size) {
  return data != NULL && size > 0U && (data[0] >> 5U) != MAJOR_MAP && pc_cbor_well_formed(data, size);
}

typedef struct {
  uint8_t* out;
  size_t capacity;
  size_t at;
  bool ok;
} writer_t;

static void put_byte(writer_t* w, uint8_t b) {
  if (w->ok && w->at < w->capacity) {
    if (w->out != NULL) {
      w->out[w->at] = b;
    }
    w->at++;
  } else {
    w->ok = false;
  }
}

static void put_head(writer_t* w, uint8_t major, uint32_t value) {
  if (value < 24U) {
    put_byte(w, (uint8_t)((major << 5U) | value));
  } else if (value <= UINT8_MAX) {
    put_byte(w, (uint8_t)((major << 5U) | 24U));
    put_byte(w, (uint8_t)value);
  } else if (value <= UINT16_MAX) {
    put_byte(w, (uint8_t)((major << 5U) | 25U));
    put_byte(w, (uint8_t)(value >> 8U));
    put_byte(w, (uint8_t)value);
  } else {
    put_byte(w, (uint8_t)((major << 5U) | 26U));
    put_byte(w, (uint8_t)(value >> 24U));
    put_byte(w, (uint8_t)(value >> 16U));
    put_byte(w, (uint8_t)(value >> 8U));
    put_byte(w, (uint8_t)value);
  }
}

static void put_text(writer_t* w, const char* s) {
  const size_t n = strlen(s);
  put_head(w, MAJOR_TEXT, (uint32_t)n);
  for (size_t i = 0; i < n; i++) {
    put_byte(w, (uint8_t)s[i]);
  }
}

static bool asset_c_name_valid(const char* name) {
  if (name == NULL) {
    return false;
  }
  size_t n = 0;
  while (n <= PC_ASSET_NAME_MAX && name[n] != '\0') {
    n++;
  }
  return pc_asset_name_valid(name, n);
}

static void put_hello(writer_t* w, const char* version, uint32_t width, uint32_t height, const pc_asset_inventory_t* inventory) {
  put_head(w, MAJOR_MAP, inventory == NULL ? 3U : 4U);
  put_text(w, "type");
  put_text(w, "hello");
  put_text(w, "firmware_version");
  put_text(w, version);
  put_text(w, "panel");
  put_head(w, MAJOR_MAP, 2U);
  put_text(w, "width");
  put_head(w, MAJOR_UINT, width);
  put_text(w, "height");
  put_head(w, MAJOR_UINT, height);
  if (inventory != NULL) {
    put_text(w, "assets");
    put_head(w, MAJOR_ARRAY, (uint32_t)inventory->count);
    for (size_t i = 0; i < inventory->count; i++) {
      put_head(w, MAJOR_MAP, 2U);
      put_text(w, "name");
      put_text(w, inventory->entries[i].name);
      put_text(w, "bytes");
      put_head(w, MAJOR_UINT, inventory->entries[i].bytes);
    }
  }
}

size_t pc_msg_encode_hello(const char* version, uint32_t width, uint32_t height, const pc_asset_inventory_t* inventory, uint8_t* out,
                           size_t capacity) {
  if (version == NULL || out == NULL || width < 1U || width > PC_MSG_MAX_PANEL_SIDE || height < 1U || height > PC_MSG_MAX_PANEL_SIDE) {
    return 0;
  }
  size_t vlen = 0;
  while (vlen <= PC_MSG_MAX_VERSION && version[vlen] != '\0') {
    if ((uint8_t)version[vlen] < 0x20U || (uint8_t)version[vlen] > 0x7eU) {
      return 0;
    }
    vlen++;
  }
  if (vlen < 1U || vlen > PC_MSG_MAX_VERSION) {
    return 0;
  }
  if (inventory != NULL) {
    if (inventory->count > PC_ASSET_MAX_HELD || (inventory->count > 0U && inventory->entries == NULL)) {
      return 0;
    }
    for (size_t i = 0; i < inventory->count; i++) {
      const pc_asset_inventory_entry_t* e = &inventory->entries[i];
      if (!asset_c_name_valid(e->name) || e->bytes == 0U || e->bytes > PC_ASSET_MAX_BYTES) {
        return 0;
      }
      for (size_t j = 0; j < i; j++) {
        if (strcmp(e->name, inventory->entries[j].name) == 0) {
          return 0;
        }
      }
    }
  }
  /* Count first, avoiding both partial output and an inventory-sized stack copy. */
  writer_t count = {.out = NULL, .capacity = SIZE_MAX, .at = 0, .ok = true};
  put_hello(&count, version, width, height, inventory);
  if (!count.ok || count.at > capacity) {
    return 0;
  }
  writer_t w = {.out = out, .capacity = capacity, .at = 0, .ok = true};
  put_hello(&w, version, width, height, inventory);
  return w.at;
}

const char* pc_asset_result_name(pc_asset_result_t result) {
  static const char* const names[] = {"stored", "no_space", "corrupt", "failed"};
  return (int)result < 0 || result > PC_ASSET_FAILED ? "unknown" : names[result];
}

size_t pc_msg_encode_asset_result(const char* name, pc_asset_result_t result, uint8_t* out, size_t capacity) {
  if (!asset_c_name_valid(name) || (int)result < 0 || result > PC_ASSET_FAILED || out == NULL) {
    return 0;
  }
  uint8_t scratch[128];
  writer_t w = {.out = scratch, .capacity = sizeof scratch, .at = 0, .ok = true};
  put_head(&w, MAJOR_MAP, 3U);
  put_text(&w, "type");
  put_text(&w, "asset_result");
  put_text(&w, "name");
  put_text(&w, name);
  put_text(&w, "result");
  put_text(&w, pc_asset_result_name(result));
  if (!w.ok || w.at > capacity) {
    return 0;
  }
  memcpy(out, scratch, w.at);
  return w.at;
}

size_t pc_msg_encode_auth(const uint8_t point[PC_MSG_POINT_BYTES], const uint8_t signature[PC_MSG_SIGNATURE_BYTES], uint8_t* out,
                          size_t capacity) {
  if (point == NULL || signature == NULL || out == NULL || point[0] != 0x04U) {
    return 0;
  }
  char key[PC_BASE64URL_LEN(PC_MSG_POINT_BYTES) + 1U];
  char sig[PC_BASE64URL_LEN(PC_MSG_SIGNATURE_BYTES) + 1U];
  if (pc_base64url_encode(point, PC_MSG_POINT_BYTES, key, sizeof key) == 0U ||
      pc_base64url_encode(signature, PC_MSG_SIGNATURE_BYTES, sig, sizeof sig) == 0U) {
    return 0;
  }
  uint8_t scratch[256];
  writer_t w = {.out = scratch, .capacity = sizeof scratch, .at = 0, .ok = true};
  put_head(&w, MAJOR_MAP, 3U);
  put_text(&w, "type");
  put_text(&w, "auth");
  put_text(&w, "public_key");
  put_text(&w, key);
  put_text(&w, "signature");
  put_text(&w, sig);
  if (!w.ok || w.at > capacity) {
    return 0;
  }
  memcpy(out, scratch, w.at);
  return w.at;
}

static const char* const backend_names[] = {"config_push", "challenge",   "claim_code",  "claimed",   "factory_reset",
                                            "time",        "asset_begin", "asset_chunk", "asset_drop"};

const char* pc_backend_type_name(pc_backend_type_t type) {
  return (int)type < 0 || (size_t)type >= sizeof backend_names / sizeof backend_names[0] ? "unknown" : backend_names[type];
}

static bool crockford(char c) {
  return (c >= '0' && c <= '9') || (c >= 'A' && c <= 'Z' && c != 'I' && c != 'L' && c != 'O' && c != 'U');
}

static bool code_ok(const pc_text_t* t) {
  if (t->length != PC_MSG_CODE_CHARS) {
    return false;
  }
  for (size_t i = 0; i < t->length; i++) {
    if (i == 4U ? t->text[i] != '-' : !crockford(t->text[i])) {
      return false;
    }
  }
  return true;
}

static bool board_name_ok(const pc_text_t* t) {
  if (t->length < 1U || t->length > PC_MSG_NAME_MAX || t->text[0] == ' ' || t->text[t->length - 1U] == ' ') {
    return false;
  }
  for (size_t i = 0; i < t->length; i++) {
    if ((uint8_t)t->text[i] < 0x20U || (uint8_t)t->text[i] > 0x7eU) {
      return false;
    }
  }
  return true;
}

/* The one member of a message of type and one more text member: where the type's name and the member's text are. */
static pc_msg_kind_t read_variant(const cursor_t* c, const char* member, pc_text_t* type, pc_text_t* text) {
  const char* const names[2] = {"type", member};
  cursor_t map = *c;
  size_t where[2] = {0, 0};
  if (!read_members(&map, names, member == NULL ? 1U : 2U, where)) {
    return PC_MSG_SHAPE;
  }
  cursor_t t = at_position(c, where[0]);
  if (!read_text(&t, type)) {
    return PC_MSG_SHAPE;
  }
  if (member != NULL) {
    cursor_t m = at_position(c, where[1]);
    if (!read_text(&m, text)) {
      return PC_MSG_SHAPE;
    }
  }
  return PC_MSG_OK;
}

static bool zone_ok(const pc_text_t* t) {
  if (t->length < 1U || t->length > PC_MSG_TEXT_MAX) {
    return false;
  }
  for (size_t i = 0; i < t->length; i++) {
    const char ch = t->text[i];
    const bool word = (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9');
    if (!word && ch != '/' && ch != '_' && ch != '+' && ch != '-') {
      return false;
    }
  }
  return true;
}

static bool rule_text_ok(const pc_text_t* t) {
  if (t->length < 1U || t->length > PC_MSG_TEXT_MAX) {
    return false;
  }
  for (size_t i = 0; i < t->length; i++) {
    if ((uint8_t)t->text[i] < 0x21U || (uint8_t)t->text[i] > 0x7eU) {
      return false;
    }
  }
  return true;
}

/* The time message of spec 233 AC-1: type, unix_ms, timezone, rule. */
static pc_msg_kind_t decode_time(const cursor_t* c, pc_backend_msg_t* msg) {
  static const char* const names[] = {"type", "unix_ms", "timezone", "rule"};
  cursor_t map = *c;
  size_t where[4] = {0, 0, 0, 0};
  if (!read_members(&map, names, 4, where)) {
    return PC_MSG_SHAPE;
  }
  pc_text_t type = {NULL, 0};
  pc_text_t zone = {NULL, 0};
  pc_text_t rule = {NULL, 0};
  cursor_t ct = at_position(c, where[0]);
  cursor_t cz = at_position(c, where[2]);
  cursor_t cr = at_position(c, where[3]);
  cursor_t cu = at_position(c, where[1]);
  uint8_t major = 0;
  uint64_t arg = 0;
  if (!read_text(&ct, &type) || !read_text(&cz, &zone) || !read_text(&cr, &rule) || !read_head(&cu, &major, &arg) ||
      (major != MAJOR_UINT && major != MAJOR_NEGINT)) {
    return PC_MSG_SHAPE;
  }
  if (major == MAJOR_NEGINT) {
    return PC_MSG_SHAPE;
  }
  if (arg > PC_MSG_UNIX_MS_MAX || !zone_ok(&zone) || !rule_text_ok(&rule)) {
    return PC_MSG_LIMIT;
  }
  msg->unix_ms = arg;
  memcpy(msg->timezone, zone.text, zone.length);
  msg->timezone[zone.length] = '\0';
  memcpy(msg->rule, rule.text, rule.length);
  msg->rule[rule.length] = '\0';
  return PC_MSG_OK;
}

/* Read an integer's type separately from its bounds, without narrowing first. */
static pc_msg_kind_t asset_uint(cursor_t* c, uint32_t lo, uint32_t hi, uint32_t* out) {
  uint8_t major = 0;
  uint64_t value = 0;
  if (!read_head(c, &major, &value) || (major != MAJOR_UINT && major != MAJOR_NEGINT)) {
    return PC_MSG_SHAPE;
  }
  if (major == MAJOR_NEGINT || value < lo || value > hi) {
    return PC_MSG_LIMIT;
  }
  *out = (uint32_t)value;
  return PC_MSG_OK;
}

static pc_msg_kind_t decode_asset_begin(const cursor_t* c, pc_asset_begin_t* begin) {
  static const char* const names[] = {"type", "name", "width", "height", "frames", "bytes", "sha256"};
  cursor_t map = *c;
  size_t where[7] = {0};
  if (!read_members(&map, names, 7, where)) {
    return PC_MSG_SHAPE;
  }
  cursor_t name = at_position(c, where[1]);
  cursor_t hash = at_position(c, where[6]);
  pc_text_t sha = {NULL, 0};
  if (!read_text(&name, &begin->name) || !read_text(&hash, &sha)) {
    return PC_MSG_SHAPE;
  }
  uint32_t* const numbers[] = {&begin->width, &begin->height, &begin->frames, &begin->bytes};
  const uint32_t maxima[] = {4096, 4096, PC_ASSET_MAX_FRAMES, PC_ASSET_MAX_BYTES};
  pc_msg_kind_t kind = PC_MSG_OK;
  for (size_t i = 0; i < 4U; i++) {
    cursor_t number = at_position(c, where[i + 2U]);
    const pc_msg_kind_t k = asset_uint(&number, 1, maxima[i], numbers[i]);
    if (k == PC_MSG_SHAPE) {
      return k;
    }
    if (k != PC_MSG_OK) {
      kind = k;
    }
  }
  uint32_t bytes = 0;
  if (kind != PC_MSG_OK || !pc_asset_name_valid(begin->name.text, begin->name.length) ||
      !pc_base64url_decode(sha.text, sha.length, begin->sha256, sizeof begin->sha256) ||
      !pc_asset_size(begin->width, begin->height, begin->frames, &bytes) || bytes != begin->bytes) {
    return PC_MSG_LIMIT;
  }
  return PC_MSG_OK;
}

static pc_msg_kind_t decode_asset_chunk(const cursor_t* c, pc_asset_chunk_t* chunk) {
  static const char* const names[] = {"type", "offset", "data"};
  cursor_t map = *c;
  size_t where[3] = {0};
  if (!read_members(&map, names, 3, where)) {
    return PC_MSG_SHAPE;
  }
  cursor_t offset = at_position(c, where[1]);
  cursor_t data = at_position(c, where[2]);
  uint8_t major = 0;
  uint64_t length = 0;
  if (!read_head(&data, &major, &length) || major != 2U || length > data.size - data.at) {
    return PC_MSG_SHAPE;
  }
  const pc_msg_kind_t kind = asset_uint(&offset, 0, PC_ASSET_MAX_BYTES - 1U, &chunk->offset);
  if (kind != PC_MSG_OK) {
    return kind;
  }
  if (length == 0U || length > PC_ASSET_CHUNK_BYTES) {
    return PC_MSG_LIMIT;
  }
  chunk->data = data.data + data.at;
  chunk->length = (size_t)length;
  return PC_MSG_OK;
}

static pc_msg_kind_t decode_asset_drop(const cursor_t* c, pc_asset_drop_t* drop) {
  static const char* const names[] = {"type", "names"};
  cursor_t map = *c;
  size_t where[2] = {0};
  if (!read_members(&map, names, 2, where)) {
    return PC_MSG_SHAPE;
  }
  cursor_t list = at_position(c, where[1]);
  uint8_t major = 0;
  uint64_t count = 0;
  if (!read_head(&list, &major, &count) || major != MAJOR_ARRAY) {
    return PC_MSG_SHAPE;
  }
  bool limit = count == 0U || count > PC_ASSET_MAX_HELD;
  for (uint64_t i = 0; i < count; i++) {
    pc_text_t name = {NULL, 0};
    if (!read_text(&list, &name)) {
      return PC_MSG_SHAPE;
    }
    if (!pc_asset_name_valid(name.text, name.length)) {
      limit = true;
    }
    if (i < PC_ASSET_MAX_HELD) {
      for (size_t j = 0; j < (size_t)i; j++) {
        if (same_text(&name, &drop->names[j])) {
          limit = true;
        }
      }
      drop->names[i] = name;
    }
  }
  if (limit) {
    return PC_MSG_LIMIT;
  }
  drop->count = (size_t)count;
  return PC_MSG_OK;
}

static pc_msg_kind_t decode_variant(const cursor_t* c, pc_backend_type_t type, pc_backend_msg_t* msg) {
  static const char* const members[] = {NULL, "nonce", "code", "name", NULL, NULL};
  msg->type = type; /* so that a refusal can be told by the type that was named */
  if (type == PC_BACKEND_TIME) {
    return decode_time(c, msg);
  }
  if (type == PC_BACKEND_ASSET_BEGIN) {
    return decode_asset_begin(c, &msg->asset_begin);
  }
  if (type == PC_BACKEND_ASSET_CHUNK) {
    return decode_asset_chunk(c, &msg->asset_chunk);
  }
  if (type == PC_BACKEND_ASSET_DROP) {
    return decode_asset_drop(c, &msg->asset_drop);
  }
  pc_text_t name = {NULL, 0};
  pc_text_t text = {NULL, 0};
  const pc_msg_kind_t read = read_variant(c, members[type], &name, &text);
  if (read != PC_MSG_OK) {
    return read;
  }
  msg->type = type;
  switch (type) {
    case PC_BACKEND_CHALLENGE:
      return pc_base64url_decode(text.text, text.length, msg->nonce, PC_MSG_NONCE_BYTES) ? PC_MSG_OK : PC_MSG_LIMIT;
    case PC_BACKEND_CLAIM_CODE:
      if (!code_ok(&text)) {
        return PC_MSG_LIMIT;
      }
      memcpy(msg->code, text.text, text.length);
      msg->code[text.length] = '\0';
      return PC_MSG_OK;
    case PC_BACKEND_CLAIMED:
      if (!board_name_ok(&text)) {
        return PC_MSG_LIMIT;
      }
      memcpy(msg->name, text.text, text.length);
      msg->name[text.length] = '\0';
      return PC_MSG_OK;
    default:
      return PC_MSG_OK;
  }
}

pc_msg_kind_t pc_msg_decode_backend(const uint8_t* data, size_t size, pc_backend_msg_t* msg) {
  msg->type = PC_BACKEND_CONFIG_PUSH; /* what a message that names no type is counted as */
  const pc_msg_kind_t item = check_item(data, size);
  if (item != PC_MSG_OK) {
    return item;
  }
  cursor_t c = {.data = data, .size = size, .at = 0};
  uint64_t pairs = 0;
  if (!read_map_head(&c, &pairs)) {
    return PC_MSG_SHAPE;
  }
  size_t type_at = 0;
  bool have_type = false;
  for (uint64_t p = 0; p < pairs; p++) {
    pc_text_t key = {NULL, 0};
    if (!read_text(&c, &key)) {
      return PC_MSG_SHAPE;
    }
    if (text_is(&key, "type")) {
      if (have_type) {
        return PC_MSG_SHAPE;
      }
      have_type = true;
      type_at = c.at;
    }
    if (!skip_item(&c)) {
      return PC_MSG_SHAPE;
    }
  }
  pc_text_t name = {NULL, 0};
  cursor_t tc = at_position(&c, type_at);
  if (!have_type || !read_text(&tc, &name)) {
    return PC_MSG_SHAPE;
  }
  for (size_t i = 0; i < sizeof backend_names / sizeof backend_names[0]; i++) {
    if (!text_is(&name, backend_names[i])) {
      continue;
    }
    if (i == (size_t)PC_BACKEND_CONFIG_PUSH) {
      msg->type = PC_BACKEND_CONFIG_PUSH;
      return pc_msg_decode_config_push(data, size, &msg->screen, NULL);
    }
    return decode_variant(&(cursor_t){.data = data, .size = size, .at = 0}, (pc_backend_type_t)i, msg);
  }
  msg->unknown_type = name;
  return PC_MSG_UNKNOWN_TYPE;
}
