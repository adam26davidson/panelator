//! The clock's conformance scenes rest on tested text (spec 216 AC-12): for each placement of
//! the four clock scenes and each captured tick, the content AC-3 chooses and the texts of AC-2
//! and AC-4.

use clock::layout::{self, Content};
use clock::settings::{Settings, Timezone};
use clock::{texts, zone};
use panelator_widget::Font::{self, Spleen5x8 as F1, Spleen8x16 as F2};
use serde_json::Value;

/// Per placement: the time's font, then per captured tick the time and the date (or `None`).
type Want = (Font, &'static [(&'static str, Option<&'static str>)]);

fn scene(name: &str) -> Value {
    let path = format!(
        "{}/../../sdk/conformance/scenes/{name}.json",
        env!("CARGO_MANIFEST_DIR")
    );
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

fn check(name: &str, want: &[Want]) {
    let s = scene(name);
    let start = s["start_unix_ms"].as_i64().unwrap();
    let board = i32::try_from(s["utc_offset_s"].as_i64().unwrap()).unwrap();
    assert_eq!(board, 3600);
    let ticks: Vec<i64> = s["ticks"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t.as_i64().unwrap())
        .collect();
    let placements = s["placements"].as_array().unwrap();
    assert_eq!(placements.len(), want.len(), "{name}");
    for (i, (p, (font, rows))) in placements.iter().zip(want).enumerate() {
        assert_eq!(p["module"], "clock");
        let config = serde_json::to_vec(&p["config"]).unwrap();
        let settings = Settings::parse(&config);
        let w = i32::try_from(p["width"].as_i64().unwrap()).unwrap();
        let h = i32::try_from(p["height"].as_i64().unwrap()).unwrap();
        let content: Content = layout::choose(&settings, w, h);
        assert_eq!(content.font, *font, "{name} placement {i}");
        assert_eq!(ticks.len(), rows.len(), "{name} placement {i}");
        for (tick, (time, date)) in ticks.iter().zip(rows.iter()) {
            let at = start + tick * 1000 / 60;
            let offset = match settings.timezone {
                Timezone::Board => board,
                Timezone::Zone(_, rule) => zone::offset_at(rule, at.div_euclid(1000)),
            };
            let t = texts(&settings, content, at, offset);
            let got = (
                t.time.as_str(),
                t.date.as_ref().map(clock::format::Text::as_str),
            );
            assert_eq!(got, (*time, *date), "{name} placement {i} tick {tick}");
        }
    }
}

#[test]
fn clock_default() {
    check(
        "clock-default",
        &[(
            F2,
            &[
                ("23:59:58", Some("2026-12-31")),
                ("23:59:59", Some("2026-12-31")),
                ("00:00:00", Some("2027-01-01")),
            ],
        )],
    );
}

#[test]
fn clock_minimum() {
    check(
        "clock-minimum",
        &[(F1, &[("23:59", None), ("00:00", None)])],
    );
}

#[test]
fn clock_formats() {
    check(
        "clock-formats",
        &[
            (
                F2,
                &[
                    ("11:59 PM", Some("12/31/2026")),
                    ("12:00 AM", Some("01/01/2027")),
                ],
            ),
            (
                F1,
                &[
                    ("11:59:58 PM", Some("31.12.2026")),
                    ("12:00:00 AM", Some("01.01.2027")),
                ],
            ),
            (F2, &[("11:59:58 PM", None), ("12:00:00 AM", None)]),
            (F1, &[("23:59:58", None), ("00:00:00", None)]),
            (
                F1,
                &[
                    ("23:59:58", Some("2026-12-31")),
                    ("00:00:00", Some("2027-01-01")),
                ],
            ),
            (F2, &[("23:59", None), ("00:00", None)]),
        ],
    );
}

#[test]
fn clock_zones() {
    const D: Option<&str> = Some("2027-03-14");
    check(
        "clock-zones",
        &[
            (F1, &[("07:59:58", D), ("08:00:00", D)]),
            (F1, &[("06:59:58", D), ("07:00:00", D)]),
            (F1, &[("01:59:58", D), ("03:00:00", D)]),
            (F1, &[("12:29:58", D), ("12:30:00", D)]),
            (F1, &[("17:59:58", D), ("18:00:00", D)]),
            (F1, &[("07:59:58", D), ("08:00:00", D)]),
        ],
    );
}
