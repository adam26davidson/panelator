//! The firmware's offset vectors against the tz database the backend ships (spec 247 AC-5): for every zone of
//! `firmware/test/host/fixtures/tz-offsets.json` the backend's tz module gives the listed rule and the listed offsets.

use panelator_backend::tz;
use serde_json::Value;

const VECTORS: &str = "../../../firmware/test/host/fixtures/tz-offsets.json";

#[test]
fn the_vectors_are_the_tz_databases() {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(VECTORS);
    let text = std::fs::read_to_string(&path).expect("the vector file");
    let vectors: Value = serde_json::from_str(&text).expect("JSON");
    let zones = vectors["zones"].as_object().expect("zones");
    assert!(zones.len() >= 10, "{} zones", zones.len());
    for (name, zone) in zones {
        assert_eq!(
            tz::rule(name).as_deref(),
            zone["rule"].as_str(),
            "the rule of {name}"
        );
        let offsets = zone["offsets"].as_array().expect("offsets");
        assert!(!offsets.is_empty(), "{name} lists no offsets");
        for point in offsets {
            let at = point["unix_s"].as_i64().expect("unix_s");
            let want = point["offset_s"].as_i64().expect("offset_s");
            assert_eq!(
                tz::offset_s(name, at).map(i64::from),
                Some(want),
                "{name} at {at}"
            );
        }
    }
}
