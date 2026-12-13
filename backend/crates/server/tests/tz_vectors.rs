//! The tz offset vectors of the firmware's host tests (spec 247 AC-5) are the tz database's: for every zone listed,
//! the backend's tz module gives the listed rule and, at each listed second, the listed offset. A tz release that
//! changes one fails here, so the file the board's evaluator is tested against cannot drift from the database the
//! board's rules come from.

use panelator_backend::tz;
use serde_json::Value;

fn vectors() -> Value {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../firmware/test/host/fixtures/tz-offsets.json");
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    serde_json::from_str(&text).unwrap()
}

#[test]
fn every_zone_has_the_listed_rule_and_offsets() {
    let vectors = vectors();
    let zones = vectors["zones"].as_array().unwrap();
    assert!(zones.len() >= 10, "{} zones", zones.len());
    for zone in zones {
        let name = zone["zone"].as_str().unwrap();
        assert_eq!(
            tz::rule(name).as_deref(),
            zone["rule"].as_str(),
            "the rule of {name}"
        );
        let offsets = zone["offsets"].as_array().unwrap();
        assert!(!offsets.is_empty(), "{name} lists no offsets");
        for pair in offsets {
            let unix_s = pair[0].as_i64().unwrap();
            let want = pair[1].as_i64().unwrap();
            assert_eq!(
                tz::offset_s(name, unix_s).map(i64::from),
                Some(want),
                "the offset of {name} at {unix_s}"
            );
        }
    }
}

#[test]
fn the_vectors_name_the_zones_the_spec_lists() {
    let vectors = vectors();
    let names: Vec<&str> = vectors["zones"]
        .as_array()
        .unwrap()
        .iter()
        .map(|z| z["zone"].as_str().unwrap())
        .collect();
    for want in [
        "Europe/Berlin",
        "America/Sao_Paulo",
        "Asia/Kolkata",
        "UTC",
        "America/New_York",
        "Australia/Sydney",
        "Asia/Jerusalem",
        "America/Nuuk",
        "Australia/Lord_Howe",
        "Pacific/Chatham",
    ] {
        assert!(names.contains(&want), "{want} is not in the vectors");
    }
}
