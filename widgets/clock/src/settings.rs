//! The clock's config (spec 216 AC-1).

use panelator_widget::config;

use crate::zone::Rule;
use crate::zones;

/// The longest config the clock reads; a longer one gives every default.
pub const MAX_CONFIG: usize = 256;

/// `hour_format`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum HourFormat {
    /// `"24h"`, the default.
    H24,
    /// `"12h"`: the hour 12, 1 to 11 and an `AM` or `PM` marker.
    H12,
}

impl HourFormat {
    /// The config value.
    #[must_use]
    pub fn name(self) -> &'static str {
        match self {
            HourFormat::H24 => "24h",
            HourFormat::H12 => "12h",
        }
    }
}

/// `date_format`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DateFormat {
    /// `"iso"`, the default: `YYYY-MM-DD`.
    Iso,
    /// `"dmy"`: `DD.MM.YYYY`.
    Dmy,
    /// `"mdy"`: `MM/DD/YYYY`.
    Mdy,
}

impl DateFormat {
    /// The config value.
    #[must_use]
    pub fn name(self) -> &'static str {
        match self {
            DateFormat::Iso => "iso",
            DateFormat::Dmy => "dmy",
            DateFormat::Mdy => "mdy",
        }
    }
}

/// `timezone`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Timezone {
    /// `"board"`, the default: the offset the host gives (`time_utc_offset_s`).
    Board,
    /// A zone of the zone table, by name, with its rule.
    Zone(&'static str, &'static Rule),
}

impl Timezone {
    /// The config value.
    #[must_use]
    pub fn name(self) -> &'static str {
        match self {
            Timezone::Board => "board",
            Timezone::Zone(name, _) => name,
        }
    }
}

/// The members of the config, each read or defaulted.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[allow(
    clippy::struct_excessive_bools,
    reason = "two of the config's members are booleans (spec 216 AC-1)"
)]
pub struct Settings {
    /// `hour_format`.
    pub hour_format: HourFormat,
    /// `show_seconds`.
    pub show_seconds: bool,
    /// `show_date`.
    pub show_date: bool,
    /// `date_format`.
    pub date_format: DateFormat,
    /// `timezone`.
    pub timezone: Timezone,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            hour_format: HourFormat::H24,
            show_seconds: true,
            show_date: true,
            date_format: DateFormat::Iso,
            timezone: Timezone::Board,
        }
    }
}

impl Settings {
    /// Reads the config document. A member that is missing, of another type or not a listed
    /// value has its default; a document over [`MAX_CONFIG`] bytes, or one that is not a
    /// well-formed JSON object, gives every default.
    #[must_use]
    pub fn parse(doc: &[u8]) -> Settings {
        let mut s = Settings::default();
        if doc.len() > MAX_CONFIG || !json::is_object(doc) {
            return s;
        }
        let mut buf = [0u8; MAX_CONFIG];
        match config::str(doc, "hour_format", &mut buf) {
            Some("24h") => s.hour_format = HourFormat::H24,
            Some("12h") => s.hour_format = HourFormat::H12,
            _ => {}
        }
        match config::str(doc, "date_format", &mut buf) {
            Some("iso") => s.date_format = DateFormat::Iso,
            Some("dmy") => s.date_format = DateFormat::Dmy,
            Some("mdy") => s.date_format = DateFormat::Mdy,
            _ => {}
        }
        if let Some(v) = config::bool(doc, "show_seconds") {
            s.show_seconds = v;
        }
        if let Some(v) = config::bool(doc, "show_date") {
            s.show_date = v;
        }
        match config::str(doc, "timezone", &mut buf) {
            Some("board") => s.timezone = Timezone::Board,
            Some(name) => {
                if let Some(i) = zones::index(name) {
                    let (name, rule) = zones::ZONES[i];
                    s.timezone = Timezone::Zone(name, rule);
                }
            }
            None => {}
        }
        s
    }
}

/// A well-formedness check of a JSON document, without an allocator or recursion.
mod json {
    /// The deepest nesting the walk holds. A document of at most [`super::MAX_CONFIG`] bytes
    /// opens and closes each container, so it nests at most half as deep: every config the
    /// clock reads fits.
    const MAX_DEPTH: usize = super::MAX_CONFIG / 2;

    fn ws(d: &[u8], mut i: usize) -> usize {
        while matches!(d.get(i), Some(b' ' | b'\t' | b'\n' | b'\r')) {
            i += 1;
        }
        i
    }

    /// Whether `d` is one JSON object with nothing but whitespace after it.
    pub fn is_object(d: &[u8]) -> bool {
        if core::str::from_utf8(d).is_err() {
            return false;
        }
        let i = ws(d, 0);
        if d.get(i) != Some(&b'{') {
            return false;
        }
        walk(d, i).is_some_and(|end| ws(d, end) == d.len())
    }

    /// A member's key and its colon at `i`: the index of the member's value.
    fn key(d: &[u8], i: usize) -> Option<usize> {
        let i = ws(d, string(d, i)?);
        (d.get(i) == Some(&b':')).then(|| ws(d, i + 1))
    }

    /// The index after the value at `i`, walked iteratively with a stack of open containers
    /// (`true` for an object, `false` for an array).
    fn walk(d: &[u8], mut i: usize) -> Option<usize> {
        let mut stack = [false; MAX_DEPTH];
        let mut depth = 0usize;
        loop {
            // A value starts at `i`.
            i = ws(d, i);
            match *d.get(i)? {
                open @ (b'{' | b'[') => {
                    let keyed = open == b'{';
                    if depth == MAX_DEPTH {
                        return None;
                    }
                    stack[depth] = keyed;
                    depth += 1;
                    i = ws(d, i + 1);
                    if d.get(i) == Some(if keyed { &b'}' } else { &b']' }) {
                        i += 1;
                        depth -= 1;
                    } else {
                        if keyed {
                            i = key(d, i)?;
                        }
                        continue;
                    }
                }
                b'"' => i = string(d, i)?,
                b't' => i = literal(d, i, b"true")?,
                b'f' => i = literal(d, i, b"false")?,
                b'n' => i = literal(d, i, b"null")?,
                _ => i = number(d, i)?,
            }
            // A value ended at `i`: close containers until another value follows.
            loop {
                if depth == 0 {
                    return Some(i);
                }
                i = ws(d, i);
                let keyed = stack[depth - 1];
                let close = if keyed { b'}' } else { b']' };
                match *d.get(i)? {
                    b',' => {
                        i = ws(d, i + 1);
                        if keyed {
                            i = key(d, i)?;
                        }
                        break;
                    }
                    c if c == close => {
                        i += 1;
                        depth -= 1;
                    }
                    _ => return None,
                }
            }
        }
    }

    fn literal(d: &[u8], i: usize, word: &[u8]) -> Option<usize> {
        d[i..].starts_with(word).then_some(i + word.len())
    }

    fn digits(d: &[u8], mut i: usize) -> (usize, usize) {
        let start = i;
        while d.get(i).is_some_and(u8::is_ascii_digit) {
            i += 1;
        }
        (i, i - start)
    }

    fn number(d: &[u8], mut i: usize) -> Option<usize> {
        if d.get(i) == Some(&b'-') {
            i += 1;
        }
        let (end, n) = digits(d, i);
        if n == 0 || (n > 1 && d[i] == b'0') {
            return None;
        }
        i = end;
        if d.get(i) == Some(&b'.') {
            let (end, n) = digits(d, i + 1);
            if n == 0 {
                return None;
            }
            i = end;
        }
        if matches!(d.get(i), Some(b'e' | b'E')) {
            i += 1;
            if matches!(d.get(i), Some(b'+' | b'-')) {
                i += 1;
            }
            let (end, n) = digits(d, i);
            if n == 0 {
                return None;
            }
            i = end;
        }
        Some(i)
    }

    fn string(d: &[u8], i: usize) -> Option<usize> {
        if d.get(i) != Some(&b'"') {
            return None;
        }
        let mut i = i + 1;
        loop {
            match *d.get(i)? {
                b'"' => return Some(i + 1),
                b'\\' => match *d.get(i + 1)? {
                    b'"' | b'\\' | b'/' | b'b' | b'f' | b'n' | b'r' | b't' => i += 2,
                    b'u' => {
                        let hex = d.get(i + 2..i + 6)?;
                        if !hex.iter().all(u8::is_ascii_hexdigit) {
                            return None;
                        }
                        i += 6;
                    }
                    _ => return None,
                },
                0..=0x1f => return None,
                _ => i += 1,
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{DateFormat, HourFormat, Settings, Timezone};

    #[test]
    fn the_empty_config_gives_every_default() {
        let s = Settings::parse(b"{}");
        assert_eq!(s, Settings::default());
        assert_eq!(s.hour_format, HourFormat::H24);
        assert!(s.show_seconds && s.show_date);
        assert_eq!(s.date_format, DateFormat::Iso);
        assert_eq!(s.timezone, Timezone::Board);
    }

    #[test]
    fn every_member_is_read() {
        let s = Settings::parse(
            br#"{"hour_format":"12h","show_seconds":false,"show_date":false,"date_format":"mdy","timezone":"Europe/Berlin"}"#,
        );
        assert_eq!(s.hour_format, HourFormat::H12);
        assert!(!s.show_seconds && !s.show_date);
        assert_eq!(s.date_format, DateFormat::Mdy);
        assert_eq!(s.timezone.name(), "Europe/Berlin");
        assert_eq!(
            Settings::parse(br#"{"date_format":"dmy","timezone":"board"}"#).date_format,
            DateFormat::Dmy
        );
    }

    #[test]
    fn a_member_that_does_not_fit_has_its_default_and_the_others_are_read() {
        let s = Settings::parse(
            br#"{"hour_format":12,"show_seconds":"no","show_date":false,"date_format":"ymd","timezone":"Mars/Olympus"}"#,
        );
        assert_eq!(
            s,
            Settings {
                show_date: false,
                ..Settings::default()
            }
        );
        let s =
            Settings::parse(br#"{"timezone":"utc","hour_format":"12h","extra":[1,{"a":null}]}"#);
        assert_eq!(s.timezone, Timezone::Board);
        assert_eq!(s.hour_format, HourFormat::H12);
        let s = Settings::parse(br#"{"timezone":null,"show_date":1}"#);
        assert_eq!(s, Settings::default());
    }

    #[test]
    fn a_long_or_unreadable_config_gives_every_default() {
        let mut long = br#"{"hour_format":"12h","pad":""#.to_vec();
        while long.len() < 255 {
            long.push(b'x');
        }
        long.extend_from_slice(b"\"}");
        assert_eq!(long.len(), 257);
        assert_eq!(Settings::parse(&long), Settings::default());
        long.truncate(253);
        long.extend_from_slice(b"\"}");
        assert_eq!(Settings::parse(&long).hour_format, HourFormat::H12);
        for doc in [
            &br#"{"hour_format":"12h","#[..],
            br#"{"hour_format":"12h"} x"#,
            br#"{"hour_format":"12h","show_date":tru}"#,
            br#"["12h"]"#,
            b"",
            b"\xff",
            br#"{"hour_format":"12h","a":01}"#,
            br#"{"hour_format":"12h""show_date":false}"#,
            br#"{"hour_format":"12h","a":[[[[[[[[[[[[[[[[[[1]]]]]]]]]]]]]]]]]}"#,
            br#"{"hour_format":"12h","a":[[1]]]}"#,
            br#"{"hour_format":"12h","a":[1}}"#,
            br#"{"hour_format":"12h","a":{"b"}}"#,
            br#"{"hour_format":"12h","a":[1,]}"#,
        ] {
            assert_eq!(Settings::parse(doc), Settings::default(), "{doc:?}");
        }
    }

    /// A well-formed config of at most 256 bytes is read however deeply a value nests.
    #[test]
    fn a_deeply_nested_value_does_not_hide_the_other_members() {
        let s =
            Settings::parse(br#"{"hour_format":"12h","a":[[[[[[[[[[[[[[[[[[1]]]]]]]]]]]]]]]]]]}"#);
        assert_eq!(
            s,
            Settings {
                hour_format: HourFormat::H12,
                ..Settings::default()
            }
        );
        let s = Settings::parse(
            br#"{"show_date":[[[[[[[[[[[[[[[[[0]]]]]]]]]]]]]]]]],"hour_format":"12h","date_format":"dmy"}"#,
        );
        assert_eq!(
            s,
            Settings {
                hour_format: HourFormat::H12,
                date_format: DateFormat::Dmy,
                ..Settings::default()
            }
        );
        let s = Settings::parse(
            br#"{"show_seconds":{"a":{"b":{"c":[{"d":[[{}]]}]}}},"show_date":false}"#,
        );
        assert_eq!(
            s,
            Settings {
                show_date: false,
                ..Settings::default()
            }
        );
        // The deepest a document of at most 256 bytes can nest a member's value.
        let mut deep = br#"{"hour_format":"12h","a":"#.to_vec();
        let n = (super::MAX_CONFIG - deep.len() - 1) / 2;
        deep.extend(core::iter::repeat_n(b'[', n));
        deep.extend(core::iter::repeat_n(b']', n));
        deep.push(b'}');
        assert!(deep.len() <= super::MAX_CONFIG);
        assert_eq!(Settings::parse(&deep).hour_format, HourFormat::H12);
    }
}
