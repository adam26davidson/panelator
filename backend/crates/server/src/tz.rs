//! The tz database of the backend (spec 233): the compiled database `jiff-tzdb` embeds, so the
//! rule a board evaluates is a function of the backend's build and never of the host's
//! `/usr/share/zoneinfo`. A zone name is a name the database has, links included, compared byte
//! for byte.

use panelator_wire::api::{TimezoneList, TimezoneZone};
use panelator_wire::{MAX_TIMEZONE_BYTES, MAX_TZ_RULE_BYTES, is_zone_name};

/// The `TZif` bytes of the zone `name`, or `None` when the database lacks it.
fn tzif(name: &str) -> Option<&'static [u8]> {
    // `jiff_tzdb::get` ignores case; a zone name here is exact.
    let (canonical, bytes) = jiff_tzdb::get(name)?;
    (canonical == name).then_some(bytes)
}

/// Whether `name` is a zone name: one the tz database has, links included, byte for byte.
#[must_use]
pub fn is_zone(name: &str) -> bool {
    is_zone_name(name) && tzif(name).is_some()
}

/// The rule of the zone `name`: the footer of its `TZif` data, the text between the last two newline
/// bytes of a file of version 2 or later (RFC 9636). `None` when the zone is unknown, its data is
/// of version 1 or the footer is missing.
#[must_use]
pub fn rule(name: &str) -> Option<String> {
    let data = tzif(name)?;
    if data.len() < 6 || &data[..4] != b"TZif" || !(b'2'..=b'9').contains(&data[4]) {
        return None;
    }
    let body = data.strip_suffix(b"\n")?;
    let start = body.iter().rposition(|b| *b == b'\n')? + 1;
    String::from_utf8(body[start..].to_vec()).ok()
}

/// Every zone name once, in byte order.
#[must_use]
pub fn names() -> Vec<&'static str> {
    let mut names: Vec<&'static str> = jiff_tzdb::available().collect();
    names.sort_unstable();
    names.dedup();
    names
}

/// The offset from UTC, in seconds east, of the zone `name` at `unix_s`.
#[must_use]
pub fn offset_s(name: &str, unix_s: i64) -> Option<i32> {
    let zone = jiff::tz::TimeZone::tzif(name, tzif(name)?).ok()?;
    let at = jiff::Timestamp::from_second(unix_s).ok()?;
    Some(zone.to_offset(at).seconds())
}

/// Every zone with its offset at `unix_s`, in byte order (`GET /api/v0/timezones`, AC-8).
#[must_use]
pub fn zones(unix_s: i64) -> TimezoneList {
    TimezoneList {
        zones: names()
            .into_iter()
            .map(|name| TimezoneZone {
                name: name.to_owned(),
                utc_offset_s: offset_s(name, unix_s).unwrap_or(0),
            })
            .collect(),
    }
}

/// Whether the zone fits a `time` message: a name and a non-empty rule within its limits.
#[must_use]
pub fn fits(name: &str) -> bool {
    is_zone_name(name)
        && name.len() <= MAX_TIMEZONE_BYTES
        && rule(name).is_some_and(|r| {
            !r.is_empty()
                && r.len() <= MAX_TZ_RULE_BYTES
                && r.bytes().all(|b| (0x21..=0x7e).contains(&b))
        })
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::*;

    fn fixture(name: &str) -> Vec<u8> {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../schemas/product/fixtures");
        std::fs::read(dir.join(name)).expect("a fixture")
    }

    /// AC-3: each accepted `time-*` fixture's rule is the rule of its zone.
    #[test]
    fn the_rules_of_the_fixture_zones_are_the_fixtures() {
        let index: serde_json::Value = serde_json::from_slice(&fixture("index.json")).unwrap();
        let mut seen = 0;
        for entry in index["fixtures"].as_array().unwrap() {
            let file = entry["file"].as_str().unwrap();
            if !(file.starts_with("time-")
                && std::path::Path::new(file)
                    .extension()
                    .is_some_and(|e| e == "json")
                && entry["expect"] == "accept")
            {
                continue;
            }
            let value: serde_json::Value = serde_json::from_slice(&fixture(file)).unwrap();
            let zone = value["timezone"].as_str().unwrap();
            assert_eq!(
                rule(zone).as_deref(),
                value["rule"].as_str(),
                "{file}: {zone}"
            );
            seen += 1;
        }
        assert_eq!(seen, 3);
        assert_eq!(rule("UTC").as_deref(), Some("UTC0"));
    }

    /// AC-4: every zone fits the message.
    #[test]
    fn every_zone_fits_the_message() {
        assert!(is_zone("UTC"));
        for name in names() {
            let data = tzif(name).unwrap_or_else(|| panic!("{name} has no data"));
            assert!(
                &data[..4] == b"TZif" && data[4] >= b'2',
                "{name}: TZif version"
            );
            assert!(fits(name), "{name}: {:?}", rule(name));
        }
    }

    /// AC-7 and AC-8: the list is exactly the names `is_zone` accepts, and exact.
    #[test]
    fn the_list_is_what_is_accepted() {
        let list = zones(1_798_761_600);
        let listed: Vec<&str> = list.zones.iter().map(|z| z.name.as_str()).collect();
        assert!(
            listed.windows(2).all(|w| w[0] < w[1]),
            "byte order, each once"
        );
        assert!(listed.iter().all(|n| is_zone(n)));
        assert_eq!(listed.len(), names().len());
        for refused in [
            "europe/berlin",
            "EUROPE/BERLIN",
            "Mars/Olympus",
            "",
            "UTC ",
            "Europe/Berlin\n",
        ] {
            assert!(!is_zone(refused), "{refused:?}");
            assert!(!listed.contains(&refused), "{refused:?}");
        }
        for z in &list.zones {
            assert!((-86400..=86400).contains(&z.utc_offset_s), "{}", z.name);
        }
        let offset = |n: &str| {
            list.zones
                .iter()
                .find(|z| z.name == n)
                .unwrap()
                .utc_offset_s
        };
        assert_eq!(offset("UTC"), 0);
        assert_eq!(offset("Europe/Berlin"), 3600);
        assert_eq!(offset("Asia/Kolkata"), 19800);
        assert_eq!(offset("America/Sao_Paulo"), -10800);
        assert!(is_zone("Asia/Calcutta"), "links are kept");
    }
}
