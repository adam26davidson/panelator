#include "pc_cbor.h"

#define MAJOR_BYTES 2U
#define MAJOR_TEXT 3U
#define MAJOR_ARRAY 4U
#define MAJOR_MAP 5U
#define MAJOR_TAG 6U
#define MAJOR_OTHER 7U
#define AI_INDEFINITE 31U
#define BREAK 0xffU

/* One open level: how many items it still takes, or, when indefinite, how many it has had. */
typedef struct {
  uint64_t count;
  uint8_t major;
  bool indefinite;
} level_t;

typedef struct {
  const uint8_t* data;
  size_t size;
  size_t at;
  level_t levels[PC_CBOR_MAX_DEPTH];
  size_t depth;
} reader_t;

/* The argument after the initial byte; false when it is reserved or cut short. */
static bool read_argument(reader_t* r, uint8_t ai, uint64_t* value) {
  if (ai < 24U) {
    *value = ai;
    return true;
  }
  if (ai > 27U) {
    return false;
  }
  const size_t bytes = (size_t)1U << (ai - 24U);
  if (r->size - r->at < bytes) {
    return false;
  }
  uint64_t v = 0;
  for (size_t i = 0; i < bytes; i++) {
    v = (v << 8U) | r->data[r->at++];
  }
  *value = v;
  return true;
}

static bool open_level(reader_t* r, uint8_t major, uint64_t count, bool indefinite) {
  if (r->depth >= PC_CBOR_MAX_DEPTH) {
    return false;
  }
  r->levels[r->depth++] = (level_t){.count = count, .major = major, .indefinite = indefinite};
  return true;
}

/* An item is complete: counts it into its parent, closing every definite level that this fills. */
static void item_done(reader_t* r) {
  while (r->depth > 0U) {
    level_t* level = &r->levels[r->depth - 1U];
    if (level->indefinite) {
      level->count++;
      return;
    }
    if (--level->count > 0U) {
      return;
    }
    r->depth--;
  }
}

static bool close_indefinite(reader_t* r) {
  if (r->depth == 0U || !r->levels[r->depth - 1U].indefinite) {
    return false;
  }
  const level_t* level = &r->levels[r->depth - 1U];
  if (level->major == MAJOR_MAP && level->count % 2U != 0U) {
    return false;
  }
  r->depth--;
  item_done(r);
  return true;
}

static bool skip(reader_t* r, uint64_t bytes) {
  if (bytes > r->size - r->at) {
    return false;
  }
  r->at += (size_t)bytes;
  return true;
}

static bool read_step(reader_t* r) {
  if (r->at >= r->size) {
    return false;
  }
  const uint8_t first = r->data[r->at++];
  if (first == BREAK) {
    return close_indefinite(r);
  }
  const uint8_t major = first >> 5U;
  const uint8_t ai = first & 0x1fU;
  if (r->depth > 0U) {
    /* The chunks of an indefinite string are definite strings of its type. */
    const level_t* level = &r->levels[r->depth - 1U];
    if ((level->major == MAJOR_BYTES || level->major == MAJOR_TEXT) && (major != level->major || ai == AI_INDEFINITE)) {
      return false;
    }
  }
  if (ai == AI_INDEFINITE) {
    return major >= MAJOR_BYTES && major <= MAJOR_MAP && open_level(r, major, 0U, true);
  }
  uint64_t value = 0;
  if (!read_argument(r, ai, &value)) {
    return false;
  }
  switch (major) {
    case MAJOR_BYTES:
    case MAJOR_TEXT:
      if (!skip(r, value)) {
        return false;
      }
      break;
    case MAJOR_ARRAY:
    case MAJOR_MAP:
      /* Every item takes a byte at least, so a larger count is cut short (and doubling cannot overflow). */
      if (value > r->size - r->at) {
        return false;
      }
      if (value > 0U) {
        return open_level(r, major, major == MAJOR_MAP ? value * 2U : value, false);
      }
      break;
    case MAJOR_TAG:
      return open_level(r, major, 1U, false);
    case MAJOR_OTHER:
      if (ai == 24U && value < 32U) {
        return false;
      }
      break;
    default:
      break;
  }
  item_done(r);
  return true;
}

bool pc_cbor_first_item(const uint8_t* data, size_t size, size_t* length) {
  if (data == NULL) {
    return false;
  }
  reader_t r = {.data = data, .size = size};
  do {
    if (!read_step(&r)) {
      return false;
    }
  } while (r.depth > 0U);
  *length = r.at;
  return true;
}

bool pc_cbor_well_formed(const uint8_t* data, size_t size) {
  size_t length = 0;
  return pc_cbor_first_item(data, size, &length) && length == size;
}

size_t pc_cbor_bytes_head(uint32_t length, uint8_t out[PC_CBOR_HEAD_MAX]) {
  const uint8_t major = MAJOR_BYTES << 5U;
  size_t bytes = 0;
  if (length < 24U) {
    out[0] = (uint8_t)(major | length);
    return 1;
  }
  if (length <= UINT8_MAX) {
    out[0] = major | 24U;
    bytes = 1;
  } else if (length <= UINT16_MAX) {
    out[0] = major | 25U;
    bytes = 2;
  } else {
    out[0] = major | 26U;
    bytes = 4;
  }
  for (size_t i = 0; i < bytes; i++) {
    out[1U + i] = (uint8_t)(length >> (8U * (bytes - 1U - i)));
  }
  return 1U + bytes;
}

static const char b64_alphabet[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

size_t pc_base64url_encode(const uint8_t* data, size_t n, char* out, size_t capacity) {
  if (data == NULL || out == NULL || n == 0U || capacity < PC_BASE64URL_LEN(n) + 1U) {
    return 0;
  }
  size_t at = 0;
  size_t i = 0;
  for (; n - i >= 3U; i += 3U) {
    const uint32_t v = ((uint32_t)data[i] << 16U) | ((uint32_t)data[i + 1U] << 8U) | data[i + 2U];
    out[at++] = b64_alphabet[(v >> 18U) & 63U];
    out[at++] = b64_alphabet[(v >> 12U) & 63U];
    out[at++] = b64_alphabet[(v >> 6U) & 63U];
    out[at++] = b64_alphabet[v & 63U];
  }
  if (n - i == 1U) {
    const uint32_t v = (uint32_t)data[i] << 16U;
    out[at++] = b64_alphabet[(v >> 18U) & 63U];
    out[at++] = b64_alphabet[(v >> 12U) & 63U];
  } else if (n - i == 2U) {
    const uint32_t v = ((uint32_t)data[i] << 16U) | ((uint32_t)data[i + 1U] << 8U);
    out[at++] = b64_alphabet[(v >> 18U) & 63U];
    out[at++] = b64_alphabet[(v >> 12U) & 63U];
    out[at++] = b64_alphabet[(v >> 6U) & 63U];
  }
  out[at] = '\0';
  return at;
}

static int b64_value(char c) {
  if (c >= 'A' && c <= 'Z') {
    return c - 'A';
  }
  if (c >= 'a' && c <= 'z') {
    return c - 'a' + 26;
  }
  if (c >= '0' && c <= '9') {
    return c - '0' + 52;
  }
  if (c == '-') {
    return 62;
  }
  return c == '_' ? 63 : -1;
}

bool pc_base64url_decode(const char* text, size_t length, uint8_t* out, size_t expected) {
  if (text == NULL || out == NULL || expected == 0U || length != PC_BASE64URL_LEN(expected)) {
    return false;
  }
  uint32_t acc = 0;
  unsigned bits = 0;
  size_t at = 0;
  for (size_t i = 0; i < length; i++) {
    const int v = b64_value(text[i]);
    if (v < 0) {
      return false;
    }
    acc = (acc << 6U) | (uint32_t)v;
    bits += 6U;
    if (bits >= 8U) {
      bits -= 8U;
      if (at < expected) {
        out[at] = (uint8_t)(acc >> bits);
      }
      at++;
      acc &= (1U << bits) - 1U;
    }
  }
  /* What is left are the unused bits of the last character: they are zero in the canonical text. */
  if (acc != 0U) {
    return false;
  }
  return true;
}
