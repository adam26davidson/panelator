/* The lines of the board's time (spec 247 AC-7, AC-8, AC-10). Portable; each returns the length, or -1 and an empty
 * buffer when it does not fit. */
#ifndef PANELATOR_PC_TIME_LINES_H
#define PANELATOR_PC_TIME_LINES_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* panelator time unix_ms=<n> zone=<zone> first=<1|0> */
int pc_format_time_taken(char* buf, size_t size, uint64_t unix_ms, const char* zone, int first);

/* panelator tz source=relay state=<state> zone=<zone> utc_offset_s=<n>; state is stored, unchanged, store-failed or refused. */
int pc_format_tz_relay(char* buf, size_t size, const char* state, const char* zone, int32_t utc_offset_s);

/* panelator tz source=boot state=<state> zone=<zone|-> utc_offset_s=<n>; state is loaded, none, refused or failed. */
int pc_format_tz_boot(char* buf, size_t size, const char* state, const char* zone, int32_t utc_offset_s);

#ifdef __cplusplus
}
#endif

#endif
