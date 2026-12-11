//! The clock's texts (spec 216 AC-2): every text has a width that does not change with the time.

use panelator_widget::time::DateTime;

use crate::settings::{DateFormat, HourFormat};

/// A short ASCII text, at most 11 bytes (`11:59:58 PM`).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub struct Text {
    buf: [u8; 11],
    len: u8,
}

impl Text {
    fn push(&mut self, bytes: &[u8]) {
        for &b in bytes {
            if let Some(slot) = self.buf.get_mut(usize::from(self.len)) {
                *slot = b;
                self.len += 1;
            }
        }
    }

    /// The text.
    #[must_use]
    pub fn as_str(&self) -> &str {
        core::str::from_utf8(&self.buf[..usize::from(self.len)]).unwrap_or("")
    }
}

fn two(n: u8) -> [u8; 2] {
    [b'0' + n / 10 % 10, b'0' + n % 10]
}

/// The time of `now`: `HH:MM[:SS]` in 24-hour time; in 12-hour time the hour in two characters
/// (a space before a one-digit hour), `:MM[:SS]`, and with `marker` a space and `AM` or `PM`.
#[must_use]
pub fn time(now: &DateTime, hour_format: HourFormat, seconds: bool, marker: bool) -> Text {
    let mut t = Text::default();
    match hour_format {
        HourFormat::H24 => t.push(&two(now.hour)),
        HourFormat::H12 => {
            let h = match now.hour % 12 {
                0 => 12,
                h => h,
            };
            let [a, b] = two(h);
            t.push(&[if a == b'0' { b' ' } else { a }, b]);
        }
    }
    t.push(b":");
    t.push(&two(now.minute));
    if seconds {
        t.push(b":");
        t.push(&two(now.second));
    }
    if hour_format == HourFormat::H12 && marker {
        t.push(if now.hour < 12 { b" AM" } else { b" PM" });
    }
    t
}

/// The date of `now`, ten characters: `YYYY-MM-DD`, `DD.MM.YYYY` or `MM/DD/YYYY`.
#[must_use]
pub fn date(now: &DateTime, format: DateFormat) -> Text {
    let year = now.year.rem_euclid(10_000).unsigned_abs();
    let digit = |place: u32| b'0' + u8::try_from(year / place % 10).unwrap_or(0);
    let y = [digit(1000), digit(100), digit(10), digit(1)];
    let (m, d) = (two(now.month), two(now.day));
    let mut t = Text::default();
    match format {
        DateFormat::Iso => {
            t.push(&y);
            t.push(b"-");
            t.push(&m);
            t.push(b"-");
            t.push(&d);
        }
        DateFormat::Dmy => {
            t.push(&d);
            t.push(b".");
            t.push(&m);
            t.push(b".");
            t.push(&y);
        }
        DateFormat::Mdy => {
            t.push(&m);
            t.push(b"/");
            t.push(&d);
            t.push(b"/");
            t.push(&y);
        }
    }
    t
}

#[cfg(test)]
mod tests {
    use super::{date, time};
    use crate::settings::{DateFormat, HourFormat};
    use panelator_widget::time::local;

    #[test]
    fn the_texts_of_ac_2() {
        // 2026-12-31T22:59:58Z at offset 3600.
        let now = local(1_798_757_998_000, 3600);
        assert_eq!(time(&now, HourFormat::H24, true, true).as_str(), "23:59:58");
        assert_eq!(
            time(&now, HourFormat::H12, true, true).as_str(),
            "11:59:58 PM"
        );
        assert_eq!(date(&now, DateFormat::Iso).as_str(), "2026-12-31");
        assert_eq!(date(&now, DateFormat::Dmy).as_str(), "31.12.2026");
        assert_eq!(date(&now, DateFormat::Mdy).as_str(), "12/31/2026");
        // Two seconds later.
        let now = local(1_798_758_000_000, 3600);
        assert_eq!(time(&now, HourFormat::H24, true, true).as_str(), "00:00:00");
        assert_eq!(
            time(&now, HourFormat::H12, true, true).as_str(),
            "12:00:00 AM"
        );
        assert_eq!(date(&now, DateFormat::Iso).as_str(), "2027-01-01");
        // 2027-01-01T20:05:00Z at offset 3600.
        let now = local(1_798_833_900_000, 3600);
        assert_eq!(
            time(&now, HourFormat::H12, false, true).as_str(),
            " 9:05 PM"
        );
        assert_eq!(time(&now, HourFormat::H12, false, false).as_str(), " 9:05");
        assert_eq!(time(&now, HourFormat::H24, false, true).as_str(), "21:05");
    }

    #[test]
    fn noon_and_the_widths_do_not_change() {
        let noon = local(1_798_804_800_000, 0); // 2027-01-01T12:00:00Z
        assert_eq!(
            time(&noon, HourFormat::H12, false, true).as_str(),
            "12:00 PM"
        );
        for h in 0..24 {
            let now = local(1_798_761_600_000 + h * 3_600_000, 0);
            assert_eq!(time(&now, HourFormat::H12, true, true).as_str().len(), 11);
            assert_eq!(time(&now, HourFormat::H24, true, true).as_str().len(), 8);
            assert_eq!(time(&now, HourFormat::H12, false, false).as_str().len(), 5);
        }
    }
}
