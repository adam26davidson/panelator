//! The tz database of the backend (spec 233 AC-3, AC-4, AC-8): the compiled database `jiff-tzdb`
//! embeds in the binary. The backend never reads the host's `/usr/share/zoneinfo`, so the rule a
//! board evaluates is a function of the build, not of the host.

use jiff::Timestamp;
use jiff::tz::TimeZone;
use panelator_wire::{MAX_TIMEZONE_BYTES, MAX_TZ_RULE_BYTES, timezone_problems};

/// The `TZif` data of the zone `name`, compared exactly (links included), or `None`.
fn data(name: &str) -> Option<&'static [u8]> {
    // `jiff_tzdb::get` ignores case; the name it returns is the database's own spelling.
    jiff_tzdb::get(name)
        .filter(|(canonical, _)| *canonical == name)
        .map(|(_, bytes)| bytes)
}

/// Whether `name` is a zone of the tz database: byte for byte, links included.
#[must_use]
pub fn is_zone(name: &str) -> bool {
    data(name).is_some()
}

/// The footer of `TZif` `bytes` of version 2 or later: the text between the last two newline bytes
/// (RFC 9636), or `None` when the data is older, malformed or has an empty footer.
fn footer(bytes: &[u8]) -> Option<&str> {
    if bytes.get(..4) != Some(b"TZif") || !matches!(bytes.get(4), Some(b'2'..=b'4')) {
        return None;
    }
    let end = bytes.iter().rposition(|b| *b == b'\n')?;
    let start = bytes[..end].iter().rposition(|b| *b == b'\n')?;
    let text = std::str::from_utf8(&bytes[start + 1..end]).ok()?;
    (!text.is_empty()).then_some(text)
}

/// The POSIX TZ rule of the zone `name`: `None` when the name is not a zone or its data has no
/// footer.
#[must_use]
pub fn rule(name: &str) -> Option<&'static str> {
    footer(data(name)?)
}

/// Every zone name, each once, in byte order.
#[must_use]
pub fn names() -> Vec<&'static str> {
    let mut names: Vec<&'static str> = jiff_tzdb::available().collect();
    names.sort_unstable();
    names.dedup();
    names
}

/// The offset from UTC of the zone `name` at `unix_seconds`, in seconds, east positive.
#[must_use]
pub fn utc_offset_s(name: &str, unix_seconds: i64) -> Option<i32> {
    let tz = TimeZone::tzif(name, data(name)?).ok()?;
    let at = Timestamp::from_second(unix_seconds).ok()?;
    Some(tz.to_offset(at).seconds())
}

/// Every zone with its offset at `unix_seconds` (spec 233 AC-8), in byte order of the names.
#[must_use]
pub fn zones(unix_seconds: i64) -> Vec<(&'static str, i32)> {
    names()
        .into_iter()
        .map(|name| (name, utc_offset_s(name, unix_seconds).unwrap_or(0)))
        .collect()
}

/// Why the tz database does not fit the wire message, or `None` when every zone does (AC-4).
#[must_use]
pub fn misfit() -> Option<String> {
    for name in names() {
        if !timezone_problems("/timezone", name).is_empty() || name.len() > MAX_TIMEZONE_BYTES {
            return Some(format!("{name}: not a name `time` can carry"));
        }
        let Some((_, bytes)) = jiff_tzdb::get(name) else {
            return Some(format!("{name}: listed but not found"));
        };
        let Some(rule) = footer(bytes) else {
            return Some(format!("{name}: no TZif version 2+ footer"));
        };
        if rule.len() > MAX_TZ_RULE_BYTES || !rule.bytes().all(|b| (0x21..=0x7e).contains(&b)) {
            return Some(format!("{name}: the rule {rule:?} does not fit"));
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixtures() -> Vec<(String, String)> {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../schemas/product/fixtures");
        let mut out = Vec::new();
        for entry in std::fs::read_dir(&dir).expect("the fixtures") {
            let path = entry.expect("entry").path();
            let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
            if name.starts_with("time-") && path.extension().is_some_and(|e| e == "json") {
                let v: serde_json::Value =
                    serde_json::from_slice(&std::fs::read(&path).expect("read")).expect("json");
                out.push((
                    v["timezone"].as_str().expect("timezone").to_owned(),
                    v["rule"].as_str().expect("rule").to_owned(),
                ));
            }
        }
        out
    }

    #[test]
    fn the_rule_of_each_fixture_zone_is_the_fixtures() {
        // AC-3: a tz release that changes one of them fails here, and the fixture changes with it.
        let fixtures = fixtures();
        assert_eq!(fixtures.len(), 3);
        for (zone, rule_text) in fixtures {
            assert_eq!(rule(&zone), Some(rule_text.as_str()), "{zone}");
        }
        assert_eq!(rule("UTC"), Some("UTC0"));
        assert_eq!(rule("Mars/Olympus"), None);
    }

    #[test]
    fn every_zone_fits_the_message() {
        // AC-4.
        assert_eq!(misfit(), None);
        assert!(is_zone("UTC"));
        assert!(names().len() > 400);
    }

    #[test]
    fn names_are_exact_and_the_list_is_the_accepted_set() {
        // AC-7 and AC-8: a name is in the list exactly when it is accepted.
        let list = zones(1_798_761_600);
        assert!(list.windows(2).all(|w| w[0].0 < w[1].0), "byte order, once");
        for (name, offset) in &list {
            assert!(is_zone(name), "{name}");
            assert!((-86_400..=86_400).contains(offset), "{name}");
        }
        for bad in [
            "europe/berlin",
            "Mars/Olympus",
            "",
            "UTC ",
            "Europe/Berlin\n",
        ] {
            assert!(!is_zone(bad), "{bad:?}");
            assert!(list.iter().all(|(n, _)| *n != bad));
        }
        for link in ["Asia/Calcutta", "US/Pacific"] {
            assert!(is_zone(link), "{link}");
            assert!(list.iter().any(|(n, _)| *n == link));
        }
    }

    #[test]
    fn offsets_follow_the_data() {
        // 2027-01-01T00:00:00Z and 2027-07-01T00:00:00Z.
        assert_eq!(utc_offset_s("Europe/Berlin", 1_798_761_600), Some(3600));
        assert_eq!(utc_offset_s("Europe/Berlin", 1_814_486_400), Some(7200));
        assert_eq!(utc_offset_s("Asia/Kolkata", 1_798_761_600), Some(19_800));
        assert_eq!(
            utc_offset_s("America/Sao_Paulo", 1_798_761_600),
            Some(-10_800)
        );
        assert_eq!(utc_offset_s("UTC", 1_798_761_600), Some(0));
    }
}
