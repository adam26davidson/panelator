//! The image widget's manifest agrees with the crate (spec 384 AC-6 (c)).

use panelator_widget::Widget;
use serde_json::Value;

fn manifest() -> Value {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/manifest.json");
    let text = std::fs::read_to_string(path).expect("widgets/image/manifest.json");
    serde_json::from_str(&text).expect("the manifest is JSON")
}

#[test]
fn version_and_licence_are_the_crates() {
    let m = manifest();
    assert_eq!(m["version"], env!("CARGO_PKG_VERSION"));
    assert_eq!(m["license"], env!("CARGO_PKG_LICENSE"));
}

#[test]
fn size_and_rate_are_the_modules() {
    let m = manifest();
    assert_eq!(m["size"]["default"]["width"], image_widget::Image::SIZE.0);
    assert_eq!(m["size"]["default"]["height"], image_widget::Image::SIZE.1);
    assert_eq!(m["update_hz"], image_widget::Image::UPDATE_HZ);
}

#[test]
fn the_schema_is_an_object_with_the_picker() {
    let m = manifest();
    let c = &m["config_schema"];
    assert_eq!(c["additionalProperties"], false);
    assert!(c.get("required").is_none());
    let props = c["properties"].as_object().unwrap();
    assert_eq!(props.len(), 1);
    let image = props["image"].as_object().unwrap();
    let mut keys: Vec<&str> = image.keys().map(String::as_str).collect();
    keys.sort_unstable();
    assert_eq!(keys, ["description", "title", "type", "x-picker"]);
    assert_eq!(image["type"], "object");
    assert_eq!(image["x-picker"], "image-asset");
    assert!(m.get("config_ui").is_none());
}
