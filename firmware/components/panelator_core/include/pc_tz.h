/* POSIX TZ rules (spec 247 AC-4): a parser and an evaluator of the offset in effect, with the civil-date arithmetic.
 * Allocates nothing, reads nothing outside its input. Portable. */
#ifndef PANELATOR_PC_TZ_H
#define PANELATOR_PC_TZ_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define PC_TZ_RULE_MAX 64U

typedef enum { PC_TZ_DATE_J = 0, PC_TZ_DATE_N, PC_TZ_DATE_M } pc_tz_date_kind_t;

typedef struct {
  pc_tz_date_kind_t kind;
  uint16_t n;    /* J and n forms */
  uint8_t month; /* M form */
  uint8_t week;
  uint8_t day;
  int32_t time_s; /* seconds after local midnight, may be negative or over a day */
} pc_tz_date_t;

typedef struct {
  bool has_dst;
  int32_t std_offset_s; /* east of UTC */
  int32_t dst_offset_s;
  pc_tz_date_t start;
  pc_tz_date_t end;
} pc_tz_t;

/* Parses a rule of 1 to 64 bytes, all of it. False for anything else; *out is then unspecified. */
bool pc_tz_parse(const char* text, size_t length, pc_tz_t* out);

/* The offset east of UTC, in seconds, in effect at a UTC time in whole seconds. */
int32_t pc_tz_offset_s(const pc_tz_t* tz, int64_t unix_s);

/* Days from 1970-01-01 to a civil date (month 1 to 12, day 1 to 31), proleptic Gregorian. */
int64_t pc_days_from_civil(int64_t year, int month, int day);
/* The UTC time in seconds of a civil date and time. */
int64_t pc_unix_from_civil(int64_t year, int month, int day, int hour, int minute, int second);

#ifdef __cplusplus
}
#endif

#endif
