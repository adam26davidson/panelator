//! The clock's manifest agrees with the crate (spec 216 AC-9 (c)).

use clock::settings::Settings;
use clock::zones;
use serde_json::Value;

fn manifest() -> Value {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/manifest.json");
    let text = std::fs::read_to_string(path).expect("widgets/clock/manifest.json");
    serde_json::from_str(&text).expect("the manifest is JSON")
}

#[test]
fn version_and_licence_are_the_crates() {
    let m = manifest();
    assert_eq!(m["version"], env!("CARGO_PKG_VERSION"));
    assert_eq!(m["license"], env!("CARGO_PKG_LICENSE"));
}

#[test]
fn the_timezone_enum_is_board_then_the_zone_table() {
    let m = manifest();
    let got: Vec<&str> = m["config_schema"]["properties"]["timezone"]["enum"]
        .as_array()
        .expect("an enum")
        .iter()
        .map(|v| v.as_str().expect("a string"))
        .collect();
    let mut want = vec!["board"];
    want.extend(zones::ZONES.iter().map(|(name, _)| *name));
    assert_eq!(got, want);
}

#[test]
fn each_default_is_the_widgets() {
    let m = manifest();
    let props = m["config_schema"]["properties"]
        .as_object()
        .expect("properties");
    let d = Settings::parse(b"{}");
    let want = [
        ("hour_format", Value::from(d.hour_format.name())),
        ("show_seconds", Value::from(d.show_seconds)),
        ("show_date", Value::from(d.show_date)),
        ("date_format", Value::from(d.date_format.name())),
        ("timezone", Value::from(d.timezone.name())),
    ];
    assert_eq!(props.len(), want.len());
    for (key, value) in want {
        assert_eq!(props[key]["default"], value, "{key}");
    }
}
