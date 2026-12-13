/* A POSIX TZ rule as RFC 9636 section 3.3 gives it, parsed and evaluated (spec 247 AC-4), and the civil-date arithmetic
 * that the certificate date check shares. Portable: allocates nothing, reads nothing outside its input. */
#ifndef PANELATOR_PC_TZ_H
#define PANELATOR_PC_TZ_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define PC_TZ_MAX_LENGTH 64U
/* The latest UTC time in whole seconds the evaluator is specified for. */
#define PC_TZ_MAX_UNIX_S 10000000000000LL

typedef enum {
  PC_TZ_DATE_JULIAN = 0, /* Jn: 1 to 365, February 29 never counted */
  PC_TZ_DATE_DAY,        /* n: 0 to 365, February 29 counted */
  PC_TZ_DATE_MONTH       /* Mm.w.d */
} pc_tz_date_kind_t;

typedef struct {
  pc_tz_date_kind_t kind;
  uint16_t n;     /* Jn, n */
  uint8_t month;  /* Mm.w.d */
  uint8_t week;   /* 1 to 5 */
  uint8_t day;    /* 0 (Sunday) to 6 */
  int32_t time_s; /* seconds after local midnight, may be negative or over a day */
} pc_tz_date_t;

typedef struct {
  bool has_dst;
  int32_t std_offset_s; /* east of UTC */
  int32_t dst_offset_s;
  pc_tz_date_t start;
  pc_tz_date_t end;
} pc_tz_t;

/* Parses all of text (1 to 64 bytes) or refuses it; out is unspecified when it refuses. */
bool pc_tz_parse(const char* text, size_t length, pc_tz_t* out);

/* The offset east of UTC, in seconds, in effect at unix_s (0 to PC_TZ_MAX_UNIX_S). */
int32_t pc_tz_offset_s(const pc_tz_t* tz, int64_t unix_s);

/* Days since 1970-01-01 of a civil date in the proleptic Gregorian calendar, and the date of such a day. */
int64_t pc_days_from_civil(int64_t year, unsigned month, unsigned day);
void pc_civil_from_days(int64_t days, int64_t* year, unsigned* month, unsigned* day);

#ifdef __cplusplus
}
#endif

#endif
