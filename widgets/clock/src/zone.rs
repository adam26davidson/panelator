//! A zone's rule and the offset it gives at an instant (spec 216 AC-4, AC-5).
//!
//! A [`Rule`] is the POSIX TZ string of the footer of a zone's `TZif` file: a standard offset and,
//! where the zone has daylight saving time, the second offset and the two `Mm.w.d/time`
//! transitions. [`offset_at`] evaluates it as POSIX defines, a transition time below 0 or above
//! 24 hours included, in integer arithmetic that cannot overflow for any instant.

/// One transition of a rule: `Mm.w.d/time`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Transition {
    /// The month, 1 to 12.
    pub month: u8,
    /// The week of the month, 1 to 5; 5 is the month's last such weekday.
    pub week: u8,
    /// The weekday, 0 (Sunday) to 6.
    pub weekday: u8,
    /// The local time of day of the transition in seconds, in the offset in effect before it;
    /// may be below 0 or above 24 hours (POSIX allows -167 to 167 hours).
    pub time: i32,
}

/// The daylight saving part of a rule.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Dst {
    /// The offset during daylight saving time, in seconds east of UTC.
    pub offset: i32,
    /// When daylight saving time starts (in standard local time).
    pub start: Transition,
    /// When daylight saving time ends (in daylight saving local time).
    pub end: Transition,
}

/// A zone's current rule.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rule {
    /// The standard offset, in seconds east of UTC.
    pub std: i32,
    /// The daylight saving time, when the zone has it.
    pub dst: Option<Dst>,
}

/// Instants are clamped to this many seconds either side of the epoch (about 300,000 years), so
/// that no arithmetic below can overflow.
const LIMIT: i64 = 10_000_000_000_000;

const DAY: i64 = 86_400;

/// Days since 1970-01-01 of a date in the proleptic Gregorian calendar.
fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let y = if month <= 2 { year - 1 } else { year };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (month + 9) % 12;
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// The year of a day counted from 1970-01-01.
fn year_of_days(days: i64) -> i64 {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let year = yoe + era * 400;
    if mp >= 10 { year + 1 } else { year }
}

fn is_leap(year: i64) -> bool {
    year % 4 == 0 && (year % 100 != 0 || year % 400 == 0)
}

fn month_days(year: i64, month: i64) -> i64 {
    match month {
        2 if is_leap(year) => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    }
}

/// The instant in UTC seconds at which `t` happens in `year`, the local clock being `offset`
/// seconds east of UTC.
fn transition_at(year: i64, t: Transition, offset: i32) -> i64 {
    let month = i64::from(t.month.clamp(1, 12));
    let week = i64::from(t.week.clamp(1, 5));
    let weekday = i64::from(t.weekday.min(6));
    let first = days_from_civil(year, month, 1);
    // 1970-01-01 was a Thursday (4).
    let first_weekday = (first + 4).rem_euclid(7);
    let mut day = 1 + (weekday - first_weekday).rem_euclid(7) + 7 * (week - 1);
    while day > month_days(year, month) {
        day -= 7;
    }
    (first + day - 1) * DAY + i64::from(t.time) - i64::from(offset)
}

/// The offset in seconds east of UTC that `rule` gives at `unix_s` (seconds since the epoch, UTC).
#[must_use]
pub fn offset_at(rule: &Rule, unix_s: i64) -> i32 {
    let Some(dst) = rule.dst else {
        return rule.std;
    };
    let t = unix_s.clamp(-LIMIT, LIMIT);
    let year = year_of_days(t.div_euclid(DAY));
    // The latest transition at or before `t`, among those of the year before, the year and the
    // year after (a transition time beyond a day may move a transition into a neighbouring year).
    let mut best: Option<(i64, i32)> = None;
    for y in [year - 1, year, year + 1] {
        for (at, after) in [
            (transition_at(y, dst.start, rule.std), dst.offset),
            (transition_at(y, dst.end, dst.offset), rule.std),
        ] {
            if at <= t && best.is_none_or(|(b, _)| at > b) {
                best = Some((at, after));
            }
        }
    }
    best.map_or(rule.std, |(_, offset)| offset)
}

#[cfg(test)]
mod tests {
    use super::{Dst, Rule, Transition, days_from_civil, offset_at, year_of_days};

    #[test]
    fn civil_days_round_trip() {
        assert_eq!(days_from_civil(1970, 1, 1), 0);
        assert_eq!(days_from_civil(2027, 1, 1), 20_819);
        for d in [-800_000, -1, 0, 1, 20_818, 20_819, 3_000_000] {
            let y = year_of_days(d);
            assert!(days_from_civil(y, 1, 1) <= d && d < days_from_civil(y + 1, 1, 1));
        }
    }

    #[test]
    fn extreme_instants_do_not_overflow() {
        let rule = Rule {
            std: 3600,
            dst: Some(Dst {
                offset: 7200,
                start: Transition {
                    month: 3,
                    week: 5,
                    weekday: 0,
                    time: 7200,
                },
                end: Transition {
                    month: 10,
                    week: 5,
                    weekday: 0,
                    time: 10_800,
                },
            }),
        };
        for t in [i64::MIN, i64::MAX, 0, -1] {
            let o = offset_at(&rule, t);
            assert!(o == 3600 || o == 7200);
        }
    }
}
