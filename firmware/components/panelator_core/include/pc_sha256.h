/* SHA-256 (FIPS 180-4), for the frame hashes of the conformance run. Portable. */
#ifndef PANELATOR_PC_SHA256_H
#define PANELATOR_PC_SHA256_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define PC_SHA256_HEX 65U

#define PC_SHA256_BYTES 32U

typedef struct {
  uint32_t state[8];
  uint64_t length;
  size_t used;
  uint8_t block[64];
} pc_sha256_t;

/* Incremental FIPS 180-4 hashing for a streamed asset; finish consumes the context. */
void pc_sha256_init(pc_sha256_t* context);
void pc_sha256_update(pc_sha256_t* context, const uint8_t* data, size_t length);
void pc_sha256_finish(pc_sha256_t* context, uint8_t digest[PC_SHA256_BYTES]);

/* The hash of data in lower-case hex, terminated. */
void pc_sha256_hex(const uint8_t* data, size_t len, char hex[PC_SHA256_HEX]);

#ifdef __cplusplus
}
#endif

#endif
