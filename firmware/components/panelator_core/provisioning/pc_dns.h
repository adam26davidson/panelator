/* The captive portal's DNS reply (spec 235 AC-7). Portable; allocates nothing and reads nothing outside the query. */
#ifndef PANELATOR_PC_DNS_H
#define PANELATOR_PC_DNS_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define PC_DNS_MAX_REPLY 512U

/* Builds the reply to one query: an A record 192.168.4.1 with TTL 0 for type A, an empty NOERROR answer for any other
 * type. Returns the reply's length, or 0 (nothing to send) for a packet shorter than a header, not a standard query,
 * with a question count other than one, of a class other than IN, with a name that runs past the packet or holds a
 * compression pointer (or any label head that is not a plain length), or a reply that would exceed 512 bytes or the
 * capacity. */
size_t pc_dns_reply(const uint8_t* query, size_t length, uint8_t* out, size_t capacity);

#ifdef __cplusplus
}
#endif

#endif
