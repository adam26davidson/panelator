/* The board's key (spec 235 AC-1, AC-2): a P-256 key made once and kept in NVS namespace "identity", and the answer to a
 * challenge. Relay task only, on core 0. The private key leaves this file nowhere. */
#ifndef PANELATOR_IDENTITY_H
#define PANELATOR_IDENTITY_H

#include <stdbool.h>
#include <stdint.h>

#include "pc_cbor_msg.h"
#include "pc_net_lines.h"

/* Reads or makes the key, and prints the identity line. Call after the WiFi driver has started (the hardware random
 * number generator then has the radio's entropy). */
pc_identity_state_t identity_init(void);

/* Whether a key is held (not after state failed). */
bool identity_ready(void);

/* The key's fingerprint, 16 hex characters; only while identity_ready. */
const char* identity_fingerprint(void);

/* Signs the challenge's nonce (ECDSA P-256 over SHA-256, RFC 6979): fills the public point and the 64-byte r || s. */
bool identity_sign(const uint8_t nonce[PC_MSG_NONCE_BYTES], uint8_t point[PC_MSG_POINT_BYTES], uint8_t signature[PC_MSG_SIGNATURE_BYTES]);

#endif
