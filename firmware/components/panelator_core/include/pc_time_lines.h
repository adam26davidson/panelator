/* The console lines of the board's time and timezone rule (spec 247 AC-7, AC-8, AC-10). Each writes one line without a
 * newline into buf and returns its length, or -1 when it does not fit or a value cannot be printed (buf then holds an
 * empty string). A zone name and a rule may appear in a line; nothing else of a message does. Portable. */
#ifndef PANELATOR_PC_TIME_LINES_H
#define PANELATOR_PC_TIME_LINES_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef enum { PC_TZ_RELAY_STORED = 0, PC_TZ_RELAY_UNCHANGED, PC_TZ_RELAY_STORE_FAILED, PC_TZ_RELAY_REFUSED } pc_tz_relay_state_t;

typedef enum { PC_TZ_BOOT_LOADED = 0, PC_TZ_BOOT_NONE, PC_TZ_BOOT_REFUSED, PC_TZ_BOOT_FAILED } pc_tz_boot_state_t;

/* panelator time unix_ms=<n> zone=<timezone> first=<1|0> */
int pc_format_time(char* buf, size_t size, uint64_t unix_ms, const char* zone, bool first);
/* panelator tz source=relay state=<...> zone=<timezone> utc_offset_s=<n> */
int pc_format_tz_relay(char* buf, size_t size, pc_tz_relay_state_t state, const char* zone, int32_t utc_offset_s);
/* panelator tz source=boot state=<...> zone=<name|-> utc_offset_s=<n>; a NULL zone is "-" */
int pc_format_tz_boot(char* buf, size_t size, pc_tz_boot_state_t state, const char* zone, int32_t utc_offset_s);

#ifdef __cplusplus
}
#endif

#endif
