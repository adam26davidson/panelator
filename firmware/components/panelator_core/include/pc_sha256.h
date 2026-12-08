/* SHA-256 (FIPS 180-4), for the frame hashes of the conformance run. Portable. */
#ifndef PANELATOR_PC_SHA256_H
#define PANELATOR_PC_SHA256_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define PC_SHA256_HEX 65U

/* The hash of data in lower-case hex, terminated. */
void pc_sha256_hex(const uint8_t* data, size_t len, char hex[PC_SHA256_HEX]);

#ifdef __cplusplus
}
#endif

#endif
