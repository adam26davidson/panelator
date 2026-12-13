/* A POSIX TZ rule, parsed and evaluated (spec 247 AC-4), and the civil-date arithmetic the certificate date check
 * shares. Portable: allocates nothing, reads nothing outside its input. */
#ifndef PANELATOR_PC_TZ_H
#define PANELATOR_PC_TZ_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define PC_TZ_RULE_MAX 64U

typedef enum { PC_TZ_DATE_JULIAN = 0, PC_TZ_DATE_DAY, PC_TZ_DATE_MONTH } pc_tz_date_kind_t;

typedef struct {
  pc_tz_date_kind_t kind;
  int32_t a;      /* Jn: n; n: n; Mm.w.d: m */
  int32_t b;      /* Mm.w.d: w */
  int32_t c;      /* Mm.w.d: d */
  int32_t time_s; /* seconds after local midnight, -167 h to 167 h */
} pc_tz_date_t;

typedef struct {
  bool has_dst;
  int32_t std_offset_s; /* east of UTC */
  int32_t dst_offset_s;
  pc_tz_date_t start;
  pc_tz_date_t end;
} pc_tz_t;

/* The whole text (1 to 64 bytes) must be a rule of the grammar of spec 247 AC-4. */
bool pc_tz_parse(const char* text, size_t length, pc_tz_t* out);
/* The offset east of UTC in seconds in effect at unix_s. */
int32_t pc_tz_offset_s(const pc_tz_t* tz, int64_t unix_s);

/* Days since 1970-01-01 of a proleptic Gregorian date. */
int64_t pc_days_from_civil(int64_t year, int month, int day);

#ifdef __cplusplus
}
#endif

#endif
