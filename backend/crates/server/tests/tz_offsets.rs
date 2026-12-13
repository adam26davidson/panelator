//! The firmware's tz vectors are the tz database's (spec 247 AC-5): every zone of
//! `firmware/test/host/fixtures/tz-offsets.json` has the listed rule and the listed offsets in the
//! backend's tz module, so a tz release that changes one fails here.

use std::path::Path;

use panelator_backend::tz;
use serde_json::Value;

#[test]
fn the_vectors_are_the_tz_databases() {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../firmware/test/host/fixtures/tz-offsets.json");
    let text = std::fs::read_to_string(&path).expect("the vector file");
    let file: Value = serde_json::from_str(&text).expect("the vector file is JSON");
    let zones = file["zones"].as_array().expect("zones");
    assert!(zones.len() >= 10, "ten zones are listed");
    for zone in zones {
        let name = zone["zone"].as_str().expect("zone name");
        assert_eq!(
            tz::rule(name).as_deref(),
            zone["rule"].as_str(),
            "the rule of {name}"
        );
        let offsets = zone["offsets"].as_array().expect("offsets");
        assert!(!offsets.is_empty(), "{name} lists offsets");
        for point in offsets {
            let at = point[0].as_i64().expect("time");
            let want = point[1].as_i64().expect("offset");
            assert_eq!(
                tz::offset_s(name, at).map(i64::from),
                Some(want),
                "the offset of {name} at {at}"
            );
        }
    }
}
