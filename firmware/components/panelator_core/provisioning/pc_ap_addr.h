/* Which connections the portal's HTTP server serves (spec 294 AC-11, a correction of spec 235 AC-7). Portable. */
#ifndef PANELATOR_PC_AP_ADDR_H
#define PANELATOR_PC_AP_ADDR_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* The family the socket reported, as a value of its own rather than the network stack's constant. */
typedef enum {
  PC_AP_FAMILY_OTHER = 0,
  PC_AP_FAMILY_IPV4,
  PC_AP_FAMILY_IPV6,
} pc_ap_family_t;

/* Whether a connection whose local address is `bytes` (network order, `count` of them) was made to the access point's
 * address (`ap_address`, in host order): as an IPv4 address, or as the IPv4-mapped IPv6 address ::ffff:a.b.c.d a
 * dual-stack socket reports for an IPv4 client. Anything else, too few bytes or no bytes at all is false. */
bool pc_ap_serves(pc_ap_family_t family, const uint8_t* bytes, size_t count, uint32_t ap_address);

#ifdef __cplusplus
}
#endif

#endif
