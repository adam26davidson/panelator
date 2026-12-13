#include "pc_tz.h"

#include <string.h>

typedef struct {
  const char* text;
  size_t length;
  size_t at;
} reader_t;

static int peek(const reader_t* r) {
  return r->at < r->length ? (unsigned char)r->text[r->at] : -1;
}

static bool is_digit(int c) {
  return c >= '0' && c <= '9';
}

static bool is_alpha(int c) {
  return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z');
}

/* Up to max_digits digits, at least one. */
static bool read_number(reader_t* r, size_t max_digits, uint32_t* out) {
  size_t digits = 0;
  uint32_t v = 0;
  while (is_digit(peek(r)) && digits < max_digits) {
    v = v * 10U + (uint32_t)(peek(r) - '0');
    r->at++;
    digits++;
  }
  *out = v;
  return digits > 0U;
}

static bool read_name(reader_t* r) {
  if (peek(r) == '<') {
    r->at++;
    size_t n = 0;
    for (;;) {
      const int c = peek(r);
      if (c == '>') {
        r->at++;
        return n >= 3U;
      }
      if (!(is_alpha(c) || is_digit(c) || c == '+' || c == '-')) {
        return false;
      }
      r->at++;
      n++;
    }
  }
  size_t n = 0;
  while (is_alpha(peek(r))) {
    r->at++;
    n++;
  }
  return n >= 3U;
}

/* [+-]hh[:mm[:ss]] as signed seconds, hh up to max_hours. */
static bool read_hms(reader_t* r, uint32_t max_hours, int32_t* seconds) {
  int sign = 1;
  if (peek(r) == '+' || peek(r) == '-') {
    sign = peek(r) == '-' ? -1 : 1;
    r->at++;
  }
  uint32_t h = 0;
  uint32_t m = 0;
  uint32_t s = 0;
  if (!read_number(r, 3, &h) || h > max_hours) {
    return false;
  }
  if (peek(r) == ':') {
    r->at++;
    if (!read_number(r, 2, &m) || m > 59U) {
      return false;
    }
    if (peek(r) == ':') {
      r->at++;
      if (!read_number(r, 2, &s) || s > 59U) {
        return false;
      }
    }
  }
  *seconds = sign * (int32_t)(h * 3600U + m * 60U + s);
  return true;
}

/* An offset: positive west of UTC in the text, east in the result. */
static bool read_offset(reader_t* r, int32_t* east) {
  int32_t west = 0;
  if (!read_hms(r, 24, &west)) {
    return false;
  }
  *east = -west;
  return true;
}

static bool read_date(reader_t* r, pc_tz_date_t* d) {
  uint32_t a = 0;
  uint32_t b = 0;
  uint32_t c = 0;
  if (peek(r) == 'J') {
    r->at++;
    if (!read_number(r, 3, &a) || a < 1U || a > 365U) {
      return false;
    }
    d->kind = PC_TZ_DATE_JULIAN;
    d->n = (uint16_t)a;
  } else if (peek(r) == 'M') {
    r->at++;
    if (!read_number(r, 2, &a) || a < 1U || a > 12U || peek(r) != '.') {
      return false;
    }
    r->at++;
    if (!read_number(r, 1, &b) || b < 1U || b > 5U || peek(r) != '.') {
      return false;
    }
    r->at++;
    if (!read_number(r, 1, &c) || c > 6U) {
      return false;
    }
    d->kind = PC_TZ_DATE_MONTH;
    d->month = (uint8_t)a;
    d->week = (uint8_t)b;
    d->day = (uint8_t)c;
  } else {
    if (!read_number(r, 3, &a) || a > 365U) {
      return false;
    }
    d->kind = PC_TZ_DATE_DAY;
    d->n = (uint16_t)a;
  }
  d->time_s = 2 * 3600;
  if (peek(r) == '/') {
    r->at++;
    return read_hms(r, 167, &d->time_s);
  }
  return true;
}

bool pc_tz_parse(const char* text, size_t length, pc_tz_t* out) {
  if (text == NULL || out == NULL || length < 1U || length > PC_TZ_MAX_LENGTH) {
    return false;
  }
  memset(out, 0, sizeof *out);
  reader_t r = {.text = text, .length = length, .at = 0};
  if (!read_name(&r) || !read_offset(&r, &out->std_offset_s)) {
    return false;
  }
  if (r.at == r.length) {
    return true;
  }
  if (!read_name(&r)) {
    return false;
  }
  out->has_dst = true;
  out->dst_offset_s = out->std_offset_s + 3600;
  if (peek(&r) != ',' && !read_offset(&r, &out->dst_offset_s)) {
    return false;
  }
  if (peek(&r) != ',') {
    return false;
  }
  r.at++;
  if (!read_date(&r, &out->start) || peek(&r) != ',') {
    return false;
  }
  r.at++;
  return read_date(&r, &out->end) && r.at == r.length;
}

// NOLINTNEXTLINE(bugprone-easily-swappable-parameters): month and day, in the order of a date
int64_t pc_days_from_civil(int64_t year, unsigned month, unsigned day) {
  const int64_t y = month <= 2U ? year - 1 : year;
  const int64_t era = (y >= 0 ? y : y - 399) / 400;
  const int64_t yoe = y - era * 400;
  const int64_t mp = month > 2U ? (int64_t)month - 3 : (int64_t)month + 9;
  const int64_t doy = (153 * mp + 2) / 5 + (int64_t)day - 1;
  const int64_t doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
  return era * 146097 + doe - 719468;
}

// NOLINTNEXTLINE(bugprone-easily-swappable-parameters): month and day, in the order of a date
void pc_civil_from_days(int64_t days, int64_t* year, unsigned* month, unsigned* day) {
  const int64_t z = days + 719468;
  const int64_t era = (z >= 0 ? z : z - 146096) / 146097;
  const int64_t doe = z - era * 146097;
  const int64_t yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
  const int64_t doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
  const int64_t mp = (5 * doy + 2) / 153;
  const unsigned d = (unsigned)(doy - (153 * mp + 2) / 5 + 1);
  const unsigned m = (unsigned)(mp < 10 ? mp + 3 : mp - 9);
  *year = yoe + era * 400 + (m <= 2U ? 1 : 0);
  *month = m;
  *day = d;
}

static bool is_leap(int64_t y) {
  return (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
}

static unsigned month_length(int64_t y, unsigned m) {
  static const unsigned lengths[12] = {31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
  return m == 2U && is_leap(y) ? 29U : lengths[m - 1U];
}

/* The day of a rule's date in a year, in days since 1970-01-01. */
static int64_t date_day(const pc_tz_date_t* d, int64_t year) {
  const int64_t jan1 = pc_days_from_civil(year, 1, 1);
  switch (d->kind) {
    case PC_TZ_DATE_JULIAN:
      return jan1 + (int64_t)d->n - 1 + (is_leap(year) && d->n >= 60U ? 1 : 0);
    case PC_TZ_DATE_DAY:
      return jan1 + (int64_t)d->n;
    default: {
      const int64_t first = pc_days_from_civil(year, d->month, 1);
      const int64_t weekday = ((first % 7) + 7 + 4) % 7; /* 1970-01-01 was a Thursday */
      int64_t day = first + ((int64_t)d->day - weekday + 7) % 7 + 7 * ((int64_t)d->week - 1);
      if (day >= first + (int64_t)month_length(year, d->month)) {
        day -= 7;
      }
      return day;
    }
  }
}

int32_t pc_tz_offset_s(const pc_tz_t* tz, int64_t unix_s) {
  if (!tz->has_dst) {
    return tz->std_offset_s;
  }
  int64_t year = 0;
  unsigned month = 0;
  unsigned day = 0;
  pc_civil_from_days(unix_s >= 0 ? unix_s / 86400 : -((-unix_s + 86399) / 86400), &year, &month, &day);
  bool found = false;
  int64_t best = 0;
  bool best_dst = false;
  /* A time of up to 167 hours moves a transition into another year, so those around the year are looked at. */
  for (int64_t y = year - 2; y <= year + 1; y++) {
    for (int k = 0; k < 2; k++) {
      const bool is_start = k == 0;
      const pc_tz_date_t* d = is_start ? &tz->start : &tz->end;
      /* The start is in local standard time, the end in local daylight time. */
      const int64_t at = date_day(d, y) * 86400 + d->time_s - (is_start ? tz->std_offset_s : tz->dst_offset_s);
      if (at > unix_s) {
        continue;
      }
      if (!found || at > best || (at == best && is_start)) {
        found = true;
        best = at;
        best_dst = is_start;
      }
    }
  }
  return found && best_dst ? tz->dst_offset_s : tz->std_offset_s;
}
