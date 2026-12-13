#include "pc_tz.h"

typedef struct {
  const char* s;
  size_t n;
  size_t at;
} reader_t;

static bool more(const reader_t* r) {
  return r->at < r->n;
}

static char peek(const reader_t* r) {
  if (r->at >= r->n) {
    return '\0';
  }
  return r->s[r->at];
}

static bool is_digit(char c) {
  return c >= '0' && c <= '9';
}

static bool is_letter(char c) {
  return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z');
}

/* One to max_digits digits. */
static bool number(reader_t* r, size_t max_digits, int32_t* out) {
  size_t digits = 0;
  int32_t v = 0;
  while (more(r) && is_digit(peek(r))) {
    if (digits == max_digits) {
      return false;
    }
    v = v * 10 + (peek(r) - '0');
    digits++;
    r->at++;
  }
  *out = v;
  return digits > 0U;
}

static bool name(reader_t* r) {
  if (peek(r) == '<') {
    r->at++;
    size_t len = 0;
    while (more(r) && peek(r) != '>') {
      const char c = peek(r);
      if (!is_letter(c) && !is_digit(c) && c != '+' && c != '-') {
        return false;
      }
      len++;
      r->at++;
    }
    if (!more(r) || len < 3U) {
      return false;
    }
    r->at++; /* the '>' */
    return true;
  }
  size_t len = 0;
  while (more(r) && is_letter(peek(r))) {
    len++;
    r->at++;
  }
  return len >= 3U;
}

/* [+-]hh[:mm[:ss]] as seconds, the sign kept; hh up to max_hour. */
static bool hms(reader_t* r, int32_t max_hour, size_t hour_digits, int32_t* out) {
  int32_t sign = 1;
  if (peek(r) == '+' || peek(r) == '-') {
    sign = peek(r) == '-' ? -1 : 1;
    r->at++;
  }
  int32_t h = 0;
  int32_t m = 0;
  int32_t s = 0;
  if (!number(r, hour_digits, &h) || h > max_hour) {
    return false;
  }
  if (peek(r) == ':') {
    r->at++;
    if (!number(r, 2, &m) || m > 59) {
      return false;
    }
    if (peek(r) == ':') {
      r->at++;
      if (!number(r, 2, &s) || s > 59) {
        return false;
      }
    }
  }
  *out = sign * (h * 3600 + m * 60 + s);
  return true;
}

static bool date(reader_t* r, pc_tz_date_t* d) {
  d->b = 0;
  d->c = 0;
  if (peek(r) == 'J') {
    r->at++;
    d->kind = PC_TZ_DATE_JULIAN;
    if (!number(r, 3, &d->a) || d->a < 1 || d->a > 365) {
      return false;
    }
  } else if (peek(r) == 'M') {
    r->at++;
    d->kind = PC_TZ_DATE_MONTH;
    if (!number(r, 2, &d->a) || d->a < 1 || d->a > 12 || peek(r) != '.') {
      return false;
    }
    r->at++;
    if (!number(r, 1, &d->b) || d->b < 1 || d->b > 5 || peek(r) != '.') {
      return false;
    }
    r->at++;
    if (!number(r, 1, &d->c) || d->c > 6) {
      return false;
    }
  } else {
    d->kind = PC_TZ_DATE_DAY;
    if (!number(r, 3, &d->a) || d->a > 365) {
      return false;
    }
  }
  d->time_s = 7200;
  if (peek(r) == '/') {
    r->at++;
    if (!hms(r, 167, 3, &d->time_s)) {
      return false;
    }
  }
  return true;
}

bool pc_tz_parse(const char* text, size_t length, pc_tz_t* out) {
  if (text == NULL || out == NULL || length < 1U || length > PC_TZ_RULE_MAX) {
    return false;
  }
  reader_t r = {.s = text, .n = length, .at = 0};
  pc_tz_t tz = {0};
  int32_t west = 0;
  if (!name(&r) || !hms(&r, 24, 2, &west)) {
    return false;
  }
  tz.std_offset_s = -west;
  if (more(&r)) {
    if (!name(&r)) {
      return false;
    }
    tz.has_dst = true;
    tz.dst_offset_s = tz.std_offset_s + 3600;
    if (peek(&r) == '+' || peek(&r) == '-' || is_digit(peek(&r))) {
      if (!hms(&r, 24, 2, &west)) {
        return false;
      }
      tz.dst_offset_s = -west;
    }
    if (peek(&r) != ',') {
      return false;
    }
    r.at++;
    if (!date(&r, &tz.start) || peek(&r) != ',') {
      return false;
    }
    r.at++;
    if (!date(&r, &tz.end)) {
      return false;
    }
    if (more(&r)) {
      return false;
    }
  }
  *out = tz;
  return true;
}

// The spec fixes the order (year, month, day); a swap shows in every test.
// NOLINTNEXTLINE(bugprone-easily-swappable-parameters)
int64_t pc_days_from_civil(int64_t year, int month, int day) {
  const int64_t y = month <= 2 ? year - 1 : year;
  const int64_t era = (y >= 0 ? y : y - 399) / 400;
  const int64_t yoe = y - era * 400;
  const int64_t mp = (month + 9) % 12;
  const int64_t doy = (153 * mp + 2) / 5 + day - 1;
  const int64_t doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
  return era * 146097 + doe - 719468;
}

static int64_t floor_div(int64_t a, int64_t b) {
  int64_t q = a / b;
  if ((a % b != 0) && ((a < 0) != (b < 0))) {
    q--;
  }
  return q;
}

/* The year that day number days (since 1970-01-01) falls in. */
static int64_t year_of_days(int64_t days) {
  const int64_t z = days + 719468;
  const int64_t era = floor_div(z, 146097);
  const int64_t doe = z - era * 146097;
  const int64_t yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
  const int64_t doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
  const int64_t mp = (5 * doy + 2) / 153;
  const int64_t month = mp < 10 ? mp + 3 : mp - 9;
  return yoe + era * 400 + (month <= 2 ? 1 : 0);
}

static bool is_leap(int64_t y) {
  return (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
}

static int days_in_month(int64_t y, int m) {
  static const int days[] = {31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
  return m == 2 && is_leap(y) ? 29 : days[m - 1];
}

/* Day number (since the epoch) of a rule's date in year y, before its time. */
static int64_t date_days(const pc_tz_date_t* d, int64_t y) {
  const int64_t jan1 = pc_days_from_civil(y, 1, 1);
  if (d->kind == PC_TZ_DATE_JULIAN) {
    return jan1 + d->a - 1 + (is_leap(y) && d->a >= 60 ? 1 : 0);
  }
  if (d->kind == PC_TZ_DATE_DAY) {
    return jan1 + d->a;
  }
  const int64_t first = pc_days_from_civil(y, d->a, 1);
  const int64_t weekday = (((first + 4) % 7) + 7) % 7; /* 1970-01-01 was a Thursday */
  int64_t day = 1 + ((d->c - weekday + 7) % 7) + (int64_t)7 * (d->b - 1);
  while (day > days_in_month(y, d->a)) {
    day -= 7;
  }
  return first + day - 1;
}

int32_t pc_tz_offset_s(const pc_tz_t* tz, int64_t unix_s) {
  if (!tz->has_dst) {
    return tz->std_offset_s;
  }
  const int64_t year = year_of_days(floor_div(unix_s, 86400));
  bool found = false;
  bool best_start = false;
  int64_t best = 0;
  for (int64_t y = year - 1; y <= year + 1; y++) {
    const int64_t start = date_days(&tz->start, y) * 86400 + tz->start.time_s - tz->std_offset_s;
    const int64_t end = date_days(&tz->end, y) * 86400 + tz->end.time_s - tz->dst_offset_s;
    for (int k = 0; k < 2; k++) {
      const bool is_start = k == 0;
      const int64_t at = is_start ? start : end;
      if (at > unix_s) {
        continue;
      }
      if (!found || at > best || (at == best && is_start)) {
        found = true;
        best = at;
        best_start = is_start;
      }
    }
  }
  return found && best_start ? tz->dst_offset_s : tz->std_offset_s;
}
