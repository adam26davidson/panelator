//! The image scenes rest on tested reading (spec 384 AC-9): for each placement and each captured
//! tick, what AC-1 reads and the frame AC-2 gives.

use image_widget::{Settings, frame_at};
use serde_json::Value;

fn scene(name: &str) -> Value {
    let path = format!(
        "{}/../../sdk/conformance/scenes/{name}.json",
        env!("CARGO_MANIFEST_DIR")
    );
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

/// Per placement: the asset name (`None` for no image), the frames, the delays and the frame
/// shown at each captured tick.
type Want = (Option<&'static str>, u16, &'static [u16], &'static [u16]);

fn check(name: &str, ticks: &[u64], want: &[Want]) {
    let s = scene(name);
    let got: Vec<u64> = s["ticks"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t.as_u64().unwrap())
        .collect();
    assert_eq!(got, ticks);
    let placements = s["placements"].as_array().unwrap();
    assert_eq!(placements.len(), want.len());
    for (i, (p, (asset, frames, delays, shown))) in placements.iter().zip(want).enumerate() {
        assert_eq!(p["module"], "image");
        assert_eq!(p["z"], 0);
        assert_eq!(p["opacity"], 255);
        assert_eq!(p["seed"], i as u64 + 1);
        let config = serde_json::to_vec(&p["config"]).unwrap();
        let settings = Settings::parse(&config);
        assert_eq!(settings.name(), *asset, "{name} placement {i}");
        assert_eq!(settings.frames(), *frames, "{name} placement {i}");
        assert_eq!(settings.delays(), *delays, "{name} placement {i}");
        if let Some(n) = asset {
            let image = &p["config"]["image"];
            assert_eq!(image["width"], p["width"], "{name} placement {i}");
            assert_eq!(image["height"], p["height"], "{name} placement {i}");
            assert_eq!(image.as_object().unwrap().len(), 5);
            let has = s["assets"]
                .as_array()
                .unwrap()
                .iter()
                .any(|a| a["name"] == *n);
            assert_eq!(has, !n.contains("missing"), "{name} placement {i}");
        }
        for (tick, frame) in ticks.iter().zip(*shown) {
            assert_eq!(
                frame_at(&settings, *tick),
                *frame,
                "{name} placement {i} tick {tick}"
            );
        }
    }
}

#[test]
fn image_default() {
    check(
        "image-default",
        &[0, 5, 6, 17, 18, 24],
        &[
            (Some("image-still-64x32-contain"), 1, &[], &[0; 6]),
            (
                Some("image-gif-64x32-cover"),
                3,
                &[100, 200],
                &[0, 0, 1, 1, 2, 0],
            ),
            (None, 1, &[], &[0; 6]),
            (None, 1, &[], &[0; 6]),
        ],
    );
}

#[test]
fn image_minimum() {
    check(
        "image-minimum",
        &[0, 2, 4, 6],
        &[
            (Some("image-still-8x8-stretch"), 1, &[], &[0; 4]),
            (Some("image-gif-8x8-contain"), 5, &[20], &[0, 1, 3, 0]),
            (None, 1, &[], &[0; 4]),
            (Some("image-missing-8x8-contain"), 1, &[], &[0; 4]),
        ],
    );
}
