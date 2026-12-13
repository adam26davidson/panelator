#include "pc_dns.h"

#include <stdbool.h>
#include <string.h>

#define HEADER 12U
#define TYPE_A 1U
#define CLASS_IN 1U

static const uint8_t answer_tail[] = {0xc0, 0x0c, 0x00, TYPE_A, 0x00, CLASS_IN, 0x00, 0x00, 0x00, 0x00, 0x00, 0x04, 192, 168, 4, 1};

static uint16_t be16(const uint8_t* p) {
  return (uint16_t)(((unsigned)p[0] << 8U) | p[1]);
}

size_t pc_dns_reply(const uint8_t* query, size_t length, uint8_t* out, size_t capacity) {
  if (query == NULL || out == NULL || length < HEADER) {
    return 0;
  }
  /* QR 0 and opcode 0: a standard query. */
  if ((query[2] & 0xf8U) != 0U || be16(query + 4) != 1U) {
    return 0;
  }
  size_t at = HEADER;
  for (;;) {
    if (at >= length) {
      return 0;
    }
    const uint8_t label = query[at++];
    if (label == 0U) {
      break;
    }
    if (label > 63U || length - at < label) { /* 64 and above: a pointer or a reserved form */
      return 0;
    }
    at += label;
  }
  if (length - at < 4U || be16(query + at + 2U) != CLASS_IN) {
    return 0;
  }
  const uint16_t type = be16(query + at);
  const size_t question = at + 4U - HEADER;
  const bool answer = type == TYPE_A;
  const size_t total = HEADER + question + (answer ? sizeof answer_tail : 0U);
  if (total > PC_DNS_MAX_REPLY || total > capacity) {
    return 0;
  }
  memset(out, 0, HEADER);
  out[0] = query[0];
  out[1] = query[1];
  out[2] = (uint8_t)(0x84U | (query[2] & 0x01U)); /* a response, authoritative, RD as asked */
  out[5] = 1;
  out[7] = answer ? 1U : 0U;
  memcpy(out + HEADER, query + HEADER, question);
  if (answer) {
    memcpy(out + HEADER + question, answer_tail, sizeof answer_tail);
  }
  return total;
}
