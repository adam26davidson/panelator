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

/* base64url without padding (RFC 4648 section 5), as spec 232 fixes it. */
#define PC_BASE64URL_LEN(n) (((size_t)(n) * 4U + 2U) / 3U)

/* Writes the canonical text of n bytes and a terminating NUL; returns the text's length, or 0 and nothing written when
 * the buffer holds fewer than PC_BASE64URL_LEN(n) + 1 bytes or n is 0. */
size_t pc_base64url_encode(const uint8_t* data, size_t n, char* out, size_t capacity);

/* Reads canonical base64url of exactly expected bytes: the length that fits, no padding, no '+' or '/', the unused
 * bits of the last character zero. False, with out unspecified, for anything else. */
bool pc_base64url_decode(const char* text, size_t length, uint8_t* out, size_t expected);

#ifdef __cplusplus
}
#endif

#endif
