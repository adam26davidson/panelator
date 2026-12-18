#include "pc_ap_addr.h"

#include <string.h>

#define IPV4_BYTES 4U
#define IPV6_BYTES 16U
#define MAPPED_PREFIX_BYTES 12U

static bool is_ap(const uint8_t* bytes, uint32_t ap_address) {
  const uint8_t expected[IPV4_BYTES] = {(uint8_t)(ap_address >> 24U), (uint8_t)(ap_address >> 16U), (uint8_t)(ap_address >> 8U),
                                        (uint8_t)ap_address};
  return memcmp(bytes, expected, sizeof expected) == 0;
}

bool pc_ap_serves(pc_ap_family_t family, const uint8_t* bytes, size_t count, uint32_t ap_address) {
  static const uint8_t mapped[MAPPED_PREFIX_BYTES] = {0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xFF, 0xFF};
  if (bytes == NULL) {
    return false;
  }
  if (family == PC_AP_FAMILY_IPV4) {
    return count >= IPV4_BYTES && is_ap(bytes, ap_address);
  }
  if (family == PC_AP_FAMILY_IPV6) {
    return count >= IPV6_BYTES && memcmp(bytes, mapped, sizeof mapped) == 0 && is_ap(bytes + MAPPED_PREFIX_BYTES, ap_address);
  }
  return false;
}
