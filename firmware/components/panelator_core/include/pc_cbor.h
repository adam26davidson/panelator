/* As much CBOR as milestone 1's traffic needs (spec 182 AC-7): whether bytes are one well-formed data item, and the
 * head of a byte string. No value is read. Portable. */
#ifndef PANELATOR_PC_CBOR_H
#define PANELATOR_PC_CBOR_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* Arrays, maps, tags and indefinite-length strings open a level each; more than this many is malformed. */
#define PC_CBOR_MAX_DEPTH 64U
#define PC_CBOR_HEAD_MAX 5U

/* Exactly one data item, well-formed by RFC 8949 section 3 and appendix C, with no bytes after it. Allocates
 * nothing and does not recurse. */
bool pc_cbor_well_formed(const uint8_t* data, size_t size);

/* Whether the bytes start with one well-formed data item, and its length in bytes (the bytes after it are not read). */
bool pc_cbor_first_item(const uint8_t* data, size_t size, size_t* length);

/* The head of a definite-length byte string of length bytes, in its shortest encoding; returns the bytes written. */
size_t pc_cbor_bytes_head(uint32_t length, uint8_t out[PC_CBOR_HEAD_MAX]);

#ifdef __cplusplus
}
#endif

#endif
