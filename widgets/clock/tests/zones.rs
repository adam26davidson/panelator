//! The zone table's vectors (spec 216 AC-4, AC-5).

use clock::{zone, zones};

/// Each row: zone, an instant (UTC seconds), the offset just before it and at it.
const VECTORS: [(&str, i64, i32, i32); 8] = [
    // 2027-03-28T01:00:00Z
    ("Europe/Berlin", 1_806_195_600, 3600, 7200),
    // 2027-10-31T01:00:00Z
    ("Europe/Berlin", 1_824_944_400, 7200, 3600),
    // 2027-03-14T07:00:00Z
    ("America/New_York", 1_805_007_600, -18_000, -14_400),
    // 2027-11-07T06:00:00Z
    ("America/New_York", 1_825_567_200, -14_400, -18_000),
    // 2027-07-01T00:00:01Z: no transition, the same offset either side
    ("Asia/Kolkata", 1_814_400_001, 19_800, 19_800),
    // 2027-04-03T15:00:00Z
    ("Australia/Lord_Howe", 1_806_764_400, 39_600, 37_800),
    // 2027-03-28T01:00:00Z
    ("America/Nuuk", 1_806_195_600, -7200, -3600),
    // 2027-03-26T00:00:00Z
    ("Asia/Jerusalem", 1_806_019_200, 7200, 10_800),
];

#[test]
fn the_vectors_of_ac_5() {
    for (name, at, before, after) in VECTORS {
        let rule = zones::find(name).unwrap_or_else(|| panic!("{name} is not in the table"));
        assert_eq!(
            zone::offset_at(rule, at - 1),
            before,
            "{name} at {}",
            at - 1
        );
        assert_eq!(zone::offset_at(rule, at), after, "{name} at {at}");
    }
}

#[test]
fn utc_is_zero() {
    let rule = zones::find("UTC").expect("UTC is in the table");
    for t in [0, 1_798_757_998, 1_806_195_600, -1] {
        assert_eq!(zone::offset_at(rule, t), 0);
    }
}

#[test]
fn the_table_is_in_ascending_order_and_finds_each_name() {
    assert!(zones::ZONES.len() > 100);
    for pair in zones::ZONES.windows(2) {
        assert!(pair[0].0 < pair[1].0, "{} before {}", pair[0].0, pair[1].0);
    }
    for (name, rule) in &zones::ZONES {
        assert!(core::ptr::eq(zones::find(name).expect("found"), *rule));
    }
    assert!(zones::find("Mars/Olympus").is_none());
    assert!(zones::find("").is_none());
}
