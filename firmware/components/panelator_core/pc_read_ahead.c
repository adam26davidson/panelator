#include "pc_read_ahead.h"

#include <string.h>

/* The header's second byte holds the mask bit and the short length. */
#define MASK_BIT 0x80U
#define LENGTH_BITS 0x7fU
#define MASK_BYTES 4U

void pc_read_ahead_init(pc_read_ahead_t* ra, pc_read_ahead_io_t io, void* ctx, uint8_t* buf, size_t size) {
  *ra = (pc_read_ahead_t){.io = io, .ctx = ctx, .size = size};
  ra->buf = buf;
}

pc_look_t pc_read_ahead_look(pc_read_ahead_t* ra, int wait_ms) {
  if (ra->have > 0U || ra->pending != 0) {
    return PC_LOOK_READABLE;
  }
  const int ready = ra->io.wait(ra->ctx, wait_ms);
  if (ready <= 0) {
    return ready < 0 ? PC_LOOK_FAILED : PC_LOOK_NOTHING;
  }
  const int n = ra->io.read_now(ra->ctx, ra->buf, ra->size);
  if (n == 0) {
    return PC_LOOK_NOTHING;
  }
  if (n < 0) {
    ra->pending = n;
  } else {
    ra->at = 0;
    ra->have = (size_t)n <= ra->size ? (size_t)n : ra->size;
  }
  return PC_LOOK_READABLE;
}

int pc_read_ahead_read(pc_read_ahead_t* ra, uint8_t* buf, size_t len, int limit_ms) {
  if (ra->have > 0U) {
    const size_t n = len < ra->have ? len : ra->have;
    memcpy(buf, ra->buf + ra->at, n);
    ra->at += n;
    ra->have -= n;
    return (int)n;
  }
  if (ra->pending != 0) {
    const int error = ra->pending;
    ra->pending = 0;
    return error;
  }
  return ra->io.read(ra->ctx, buf, len, limit_ms);
}

void pc_ws_head_note(pc_ws_head_t* head, const uint8_t* bytes, size_t n) {
  for (size_t i = 0; i < n; i++) {
    if (head->seen == 1U && (bytes[i] & MASK_BIT) != 0U && (bytes[i] & LENGTH_BITS) != 0U) {
      head->mask_left = MASK_BYTES;
    }
    head->seen++;
  }
}

bool pc_ws_head_mask_due(const pc_ws_head_t* head) {
  return head->mask_left > 0U;
}

void pc_ws_head_mask_took(pc_ws_head_t* head, size_t n) {
  head->mask_left -= n <= head->mask_left ? n : head->mask_left;
}
