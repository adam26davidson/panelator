/* The portal's two decisions about the access point's channel (spec 499 AC-1 and AC-3). Portable. */
#ifndef PANELATOR_PC_PORTAL_CHANNEL_H
#define PANELATOR_PC_PORTAL_CHANNEL_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* The channel the access point uses when no network is heard on channels 1 to 11. */
#define PC_PORTAL_DEFAULT_CHANNEL 1U

/* The wait between the connected page and the stop of the servers and the access point (spec 499 AC-3): the short one
 * when the access point kept its channel through the join, the long one when it moved or a channel could not be read. */
#define PC_PORTAL_WAIT_KEPT_MS 3000U
#define PC_PORTAL_WAIT_MOVED_MS 20000U

/* One record of the scan: the signal strength and the primary channel. */
typedef struct {
  int8_t rssi;
  uint8_t channel;
} pc_scan_record_t;

/* The channel of the record with the greatest signal strength among those on channels 1 to 11, the first of them given
 * several equal; PC_PORTAL_DEFAULT_CHANNEL when no record is on one of those channels. */
uint8_t pc_portal_channel(const pc_scan_record_t* records, size_t count);

/* The wait in milliseconds, from the access point's channel before the join and after it (0: could not be read). */
uint32_t pc_portal_wait_ms(uint8_t before, uint8_t after);

#ifdef __cplusplus
}
#endif

#endif
