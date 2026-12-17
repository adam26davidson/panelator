#include "pc_tz.h"

#define SECONDS_PER_DAY 86400

typedef struct {
  const char* s;
  size_t n;
  size_t at;
} reader_t;

static int peek(const reader_t* r) {
  return r->at < r->n ? (unsigned char)r->s[r->at] : -1;
}

static bool is_alpha(int c) {
  return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z');
}

static bool is_digit(int c) {
  return c >= '0' && c <= '9';
}

static bool name(reader_t* r) {
  size_t count = 0;
  if (peek(r) == '<') {
    r->at++;
    while (peek(r) >= 0 && (is_alpha(peek(r)) || is_digit(peek(r)) || peek(r) == '+' || peek(r) == '-')) {
      r->at++;
      count++;
    }
    if (peek(r) != '>' || count < 3U) {
      return false;
    }
    r->at++;
    return true;
  }
  while (is_alpha(peek(r))) {
    r->at++;
    count++;
  }
  return count >= 3U;
}

/* 1 to max_digits digits, value at most max. */
// NOLINTNEXTLINE(bugprone-easily-swappable-parameters): the digits allowed
static bool number(reader_t* r, size_t min_digits, size_t max_digits, int32_t max, int32_t* out) {
  size_t digits = 0;
  int32_t v = 0;
  while (is_digit(peek(r)) && digits < max_digits) {
    v = v * 10 + (peek(r) - '0');
    r->at++;
    digits++;
  }
  if (digits < min_digits || v > max) {
    return false;
  }
  *out = v;
  return true;
}

/* [+-]hh[:mm[:ss]], hh up to max_hours: seconds, with the sign. */
static bool hms(reader_t* r, int32_t max_hours, size_t max_digits, int32_t* out) {
  int32_t sign = 1;
  if (peek(r) == '+' || peek(r) == '-') {
    sign = peek(r) == '-' ? -1 : 1;
    r->at++;
  }
  int32_t h = 0;
  int32_t m = 0;
  int32_t s = 0;
  if (!number(r, 1, max_digits, max_hours, &h)) {
    return false;
  }
  if (peek(r) == ':') {
    r->at++;
    if (!number(r, 2, 2, 59, &m)) {
      return false;
    }
    if (peek(r) == ':') {
      r->at++;
      if (!number(r, 2, 2, 59, &s)) {
        return false;
      }
    }
  }
  *out = sign * (h * 3600 + m * 60 + s);
  return true;
}

static bool date(reader_t* r, pc_tz_date_t* d) {
  int32_t v = 0;
  if (peek(r) == 'J') {
    r->at++;
    if (!number(r, 1, 3, 365, &v) || v < 1) {
      return false;
    }
    d->kind = PC_TZ_DATE_J;
    d->n = (uint16_t)v;
  } else if (peek(r) == 'M') {
    r->at++;
    int32_t m = 0;
    int32_t w = 0;
    int32_t wd = 0;
    if (!number(r, 1, 2, 12, &m) || m < 1 || peek(r) != '.') {
      return false;
    }
    r->at++;
    if (!number(r, 1, 1, 5, &w) || w < 1 || peek(r) != '.') {
      return false;
    }
    r->at++;
    if (!number(r, 1, 1, 6, &wd)) {
      return false;
    }
    d->kind = PC_TZ_DATE_M;
    d->month = (uint8_t)m;
    d->week = (uint8_t)w;
    d->day = (uint8_t)wd;
  } else if (is_digit(peek(r))) {
    if (!number(r, 1, 3, 365, &v)) {
      return false;
    }
    d->kind = PC_TZ_DATE_N;
    d->n = (uint16_t)v;
  } else {
    return false;
  }
  d->time_s = 2 * 3600;
  if (peek(r) == '/') {
    r->at++;
    return hms(r, 167, 3, &d->time_s);
  }
  return true;
}

bool pc_tz_parse(const char* text, size_t length, pc_tz_t* out) {
  if (text == NULL || out == NULL || length < 1U || length > PC_TZ_RULE_MAX) {
    return false;
  }
  reader_t r = {text, length, 0};
  pc_tz_t tz = {0};
  int32_t v = 0;
  if (!name(&r) || !hms(&r, 24, 2, &v)) {
    return false;
  }
  tz.std_offset_s = -v;
  if (peek(&r) < 0) {
    *out = tz;
    return true;
  }
  if (!name(&r)) {
    return false;
  }
  tz.has_dst = true;
  tz.dst_offset_s = tz.std_offset_s + 3600;
  if (peek(&r) != ',' && peek(&r) >= 0) {
    if (!hms(&r, 24, 2, &v)) {
      return false;
    }
    tz.dst_offset_s = -v;
  }
  if (peek(&r) != ',') {
    return false;
  }
  r.at++;
  if (!date(&r, &tz.start) || peek(&r) != ',') {
    return false;
  }
  r.at++;
  if (!date(&r, &tz.end) || peek(&r) >= 0) {
    return false;
  }
  *out = tz;
  return true;
}

// NOLINTNEXTLINE(bugprone-easily-swappable-parameters): month and day
int64_t pc_days_from_civil(int64_t year, int month, int day) {
  const int64_t y = month <= 2 ? year - 1 : year;
  const int64_t era = (y >= 0 ? y : y - 399) / 400;
  const int64_t yoe = y - era * 400;
  const int64_t mp = (month + 9) % 12;
  const int64_t doy = (153 * mp + 2) / 5 + day - 1;
  const int64_t doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
  return era * 146097 + doe - 719468;
}

// NOLINTNEXTLINE(bugprone-easily-swappable-parameters): a date and a time
int64_t pc_unix_from_civil(int64_t year, int month, int day, int hour, int minute, int second) {
  return pc_days_from_civil(year, month, day) * SECONDS_PER_DAY + (int64_t)hour * 3600 + (int64_t)minute * 60 + second;
}

static int64_t year_of_days(int64_t days) {
  const int64_t z = days + 719468;
  const int64_t era = (z >= 0 ? z : z - 146096) / 146097;
  const int64_t doe = z - era * 146097;
  const int64_t yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
  const int64_t doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
  const int64_t mp = (5 * doy + 2) / 153;
  return yoe + era * 400 + (mp >= 10 ? 1 : 0);
}

static bool is_leap(int64_t y) {
  return (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
}

static int month_length(int64_t y, int m) {
  static const int days[12] = {31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
  return m == 2 && is_leap(y) ? 29 : days[m - 1];
}

/* Days since 1970-01-01 of the local date of a rule in a year. */
static int64_t date_days(int64_t y, const pc_tz_date_t* d) {
  const int64_t jan1 = pc_days_from_civil(y, 1, 1);
  if (d->kind == PC_TZ_DATE_J) {
    return jan1 + d->n - 1 + (is_leap(y) && d->n >= 60U ? 1 : 0);
  }
  if (d->kind == PC_TZ_DATE_N) {
    return jan1 + d->n;
  }
  const int64_t first = pc_days_from_civil(y, d->month, 1);
  const int64_t weekday = ((first % 7) + 7 + 4) % 7; /* 1970-01-01 was a Thursday (4) */
  int64_t day = 1 + ((int64_t)d->day - weekday + 7) % 7 + 7 * ((int64_t)d->week - 1);
  while (day > month_length(y, d->month)) {
    day -= 7;
  }
  return first + day - 1;
}

int32_t pc_tz_offset_s(const pc_tz_t* tz, int64_t unix_s) {
  if (!tz->has_dst) {
    return tz->std_offset_s;
  }
  const int64_t year = year_of_days(unix_s >= 0 ? unix_s / SECONDS_PER_DAY : -((-unix_s + SECONDS_PER_DAY - 1) / SECONDS_PER_DAY));
  bool found = false;
  int64_t best = 0;
  bool best_dst = false;
  for (int64_t y = year - 1; y <= year + 1; y++) {
    const int64_t start = date_days(y, &tz->start) * SECONDS_PER_DAY + tz->start.time_s - tz->std_offset_s;
    const int64_t end = date_days(y, &tz->end) * SECONDS_PER_DAY + tz->end.time_s - tz->dst_offset_s;
    for (int k = 0; k < 2; k++) {
      const int64_t at = k == 0 ? end : start; /* the start is later in the loop, so it wins a tie */
      const bool dst = k == 1;
      if (at <= unix_s && (!found || at > best || (at == best && dst))) {
        found = true;
        best = at;
        best_dst = dst;
      }
    }
  }
  return best_dst ? tz->dst_offset_s : tz->std_offset_s;
}
