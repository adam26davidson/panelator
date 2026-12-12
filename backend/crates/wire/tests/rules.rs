//! The rules of the screen config, the manifest, versions and a placement's size (spec 210 AC-2 to
//! AC-5).

use panelator_wire::{
    BackendMessage, BoardPlacement, BoardScreen, ConfigPush, Problem, ScreenConfig, WidgetManifest,
    canonical_json, check_placement_size, encode, fixtures,
};
use serde_json::{Value, json};

fn placement(id: &str, x: u64, width: u64) -> Value {
    json!({
        "id": id, "widget": { "namespace": "example", "name": "dot", "version": "1.0.0" },
        "x": x, "y": 0, "width": width, "height": 8, "z": 0, "config": {}
    })
}

fn screen(placements: &[Value]) -> ScreenConfig {
    serde_json::from_value(
        json!({ "panel": { "width": 128, "height": 64 }, "placements": placements }),
    )
    .expect("the shape")
}

fn pointers(problems: &[Problem]) -> Vec<&str> {
    problems.iter().map(|p| p.pointer.as_str()).collect()
}

#[test]
fn accepted_screen_configs_validate() {
    for (stem, screen) in fixtures::screen_configs() {
        assert_eq!(screen.validate(), Ok(()), "{stem}");
    }
}

#[test]
fn duplicate_placement_id() {
    let problems = screen(&[placement("a", 0, 8), placement("a", 16, 8)])
        .validate()
        .expect_err("refused");
    assert_eq!(pointers(&problems), ["/placements/1/id"]);
}

#[test]
fn placement_outside_the_panel() {
    let problems = screen(&[placement("wide", 100, 40)])
        .validate()
        .expect_err("refused");
    assert_eq!(pointers(&problems), ["/placements/0"]);
    assert!(
        problems[0].message.contains("panel's width 128"),
        "{}",
        problems[0].message
    );
}

#[test]
fn every_limit_is_checked_and_every_problem_returned() {
    let mut bad = placement("A_B", 0, 0);
    bad["widget"]["namespace"] = "Example".into();
    bad["widget"]["version"] = "1.2".into();
    let mut big = placement("big", 0, 5000);
    big["y"] = 16384.into();
    let mut s = screen(&[bad, big]);
    s.panel.width = 0;
    let problems = s.validate().expect_err("refused");
    let got = pointers(&problems);
    for want in [
        "/panel/width",
        "/placements/0/id",
        "/placements/0/widget/namespace",
        "/placements/0/widget/version",
        "/placements/0/width",
        "/placements/1/width",
        "/placements/1/y",
    ] {
        assert!(got.contains(&want), "{want} not in {got:?}");
    }
    let mut s = screen(&[]);
    s.panel = serde_json::from_value(json!({ "width": 16385, "height": 1 })).expect("u16");
    assert_eq!(
        pointers(&s.validate().expect_err("refused")),
        ["/panel/width"]
    );
}

#[test]
fn at_most_16_placements() {
    let many: Vec<Value> = (0..17).map(|i| placement(&format!("p{i}"), i, 1)).collect();
    let mut s = screen(&many);
    for p in &mut s.placements {
        p.height = 1;
    }
    let problems = s.validate().expect_err("refused");
    assert_eq!(pointers(&problems), ["/placements"]);
    assert!(problems[0].message.contains("16"), "{problems:?}");
    let board_problems = panelator_wire::BoardScreen::from_screen_config(&s).expect_err("refused");
    assert_eq!(pointers(&board_problems), ["/placements"]);
    s.placements.pop();
    assert_eq!(s.validate(), Ok(()));
}

/// Sixteen placements whose configs pad the encoded push: 15 of `fill` bytes of text and the last of `last`.
fn padded(fill: usize, last: usize) -> ScreenConfig {
    let mut s = screen(
        &(0..16)
            .map(|i| placement(&format!("p{i}"), i, 1))
            .collect::<Vec<_>>(),
    );
    for (i, p) in s.placements.iter_mut().enumerate() {
        let n = if i == 15 { last } else { fill };
        p.config.insert("k".into(), Value::String("x".repeat(n)));
    }
    s
}

/// The encoded push of a screen config, measured without validation.
fn push_len(s: &ScreenConfig) -> usize {
    let board = BoardScreen {
        panel: s.panel.clone(),
        placements: s
            .placements
            .iter()
            .map(|p| BoardPlacement {
                id: p.id.clone(),
                widget: p.widget.clone(),
                x: p.x,
                y: p.y,
                width: p.width,
                height: p.height,
                z: p.z,
                config: canonical_json(&p.config).expect("canonical"),
            })
            .collect(),
    };
    encode(&BackendMessage::ConfigPush(ConfigPush { screen: board })).len()
}

fn padded_to(target: usize) -> ScreenConfig {
    (3000..8000)
        .map(|last| padded(4000, last))
        .find(|s| push_len(s) == target)
        .expect("a padding reaches the length")
}

#[test]
fn encoded_push_of_at_most_65536_bytes() {
    let ok = padded_to(65536);
    assert_eq!(push_len(&ok), 65536);
    assert_eq!(ok.validate(), Ok(()));
    assert!(BoardScreen::from_screen_config(&ok).is_ok());

    let over = padded_to(65537);
    let problems = over.validate().expect_err("refused");
    assert_eq!(pointers(&problems), ["/placements"]);
    assert!(problems[0].message.contains("65537"), "{problems:?}");
    assert!(problems[0].message.contains("65536"), "{problems:?}");
    assert!(BoardScreen::from_screen_config(&over).is_err());
}

#[test]
fn encoded_push_problem_comes_with_the_others() {
    let mut s = padded(4000, 4000);
    s.panel.width = 0;
    let got = pointers(&s.validate().expect_err("refused")).join(" ");
    // 16 placements of 4000 bytes are under the limit; make it over.
    assert!(got.contains("/panel/width"));
    let mut big = padded(4400, 4400);
    big.panel.width = 0;
    let problems = big.validate().expect_err("refused");
    let ptrs = pointers(&problems);
    assert!(
        ptrs.contains(&"/panel/width") && ptrs.contains(&"/placements"),
        "{ptrs:?}"
    );
}

#[test]
fn sixteen_configs_of_8000_bytes_fail_only_the_push() {
    let s = padded(7990, 7990);
    let problems = s.validate().expect_err("refused");
    assert_eq!(pointers(&problems), ["/placements"]);
}

#[test]
fn config_of_at_most_8192_bytes() {
    let mut s = screen(&[placement("a", 0, 8)]);
    // {"t":"…"} is 8 bytes around the text.
    s.placements[0]
        .config
        .insert("t".into(), "x".repeat(8184).into());
    assert_eq!(s.validate(), Ok(()));
    s.placements[0]
        .config
        .insert("t".into(), "x".repeat(8185).into());
    assert_eq!(
        pointers(&s.validate().expect_err("refused")),
        ["/placements/0/config"]
    );
}

#[test]
fn unknown_fields_are_refused() {
    let mut p = placement("a", 0, 8);
    p["opacity"] = 255.into();
    let err = serde_json::from_value::<ScreenConfig>(json!({
        "panel": { "width": 128, "height": 64 }, "placements": [p]
    }))
    .expect_err("refused");
    assert!(err.to_string().contains("opacity"), "{err}");
}

fn manifest() -> Value {
    serde_json::to_value(&fixtures::manifests()[1].1).expect("json")
}

#[test]
fn accepted_manifests_validate() {
    for (stem, manifest) in fixtures::manifests() {
        assert_eq!(manifest.validate(), Ok(()), "{stem}");
    }
}

fn manifest_problems(value: Value) -> Vec<String> {
    let manifest: WidgetManifest = serde_json::from_value(value).expect("the shape");
    manifest
        .validate()
        .expect_err("refused")
        .into_iter()
        .map(|p| p.pointer)
        .collect()
}

#[test]
fn default_above_max() {
    let mut m = manifest();
    m["size"]["default"]["width"] = 300.into();
    assert_eq!(manifest_problems(m), ["/size/default/width"]);
}

#[test]
fn not_resizable_sizes_equal() {
    let mut m = manifest();
    m["size"]["resizable"] = false.into();
    assert_eq!(manifest_problems(m), ["/size"]);
}

#[test]
fn manifest_limits() {
    let mut m = manifest();
    m["update_hz"] = 61.into();
    m["abi"] = "0.1.0".into();
    m["license"] = "".into();
    m["version"] = "01.2.3".into();
    m["feeds"] = json!([{ "name": "a" }, { "name": "a" }, { "name": "B" }]);
    m["events"] = Value::Array(
        (0..17)
            .map(|i| json!({ "name": format!("e{i}") }))
            .collect(),
    );
    m["size"]["min"]["height"] = 0.into();
    let got = manifest_problems(m);
    for want in [
        "/update_hz",
        "/abi",
        "/license",
        "/version",
        "/feeds/1/name",
        "/feeds/2/name",
        "/events",
        "/size/min/height",
    ] {
        assert!(got.iter().any(|g| g == want), "{want} not in {got:?}");
    }
}

#[test]
fn config_ui_is_reserved() {
    let mut m = manifest();
    m["config_ui"] = json!({ "page": "custom.html" });
    let err = serde_json::from_value::<WidgetManifest>(m).expect_err("refused");
    assert!(err.to_string().contains("config_ui"), "{err}");
    let mut m = manifest();
    m["config_ui"] = Value::Null;
    assert!(serde_json::from_value::<WidgetManifest>(m.clone()).is_ok());
    m.as_object_mut().expect("object").remove("config_ui");
    assert!(serde_json::from_value::<WidgetManifest>(m).is_ok());
}

#[test]
fn versions_name_the_field() {
    for good in ["1.2.3", "0.1.0-beta.2"] {
        let mut m = manifest();
        m["version"] = good.into();
        let manifest: WidgetManifest = serde_json::from_value(m).expect("shape");
        assert_eq!(manifest.validate(), Ok(()), "{good}");
    }
    for bad in ["1.2", "01.2.3", "1.2.3+abc"] {
        let mut m = manifest();
        m["version"] = bad.into();
        assert_eq!(manifest_problems(m), ["/version"], "{bad}");
        let mut p = placement("a", 0, 8);
        p["widget"]["version"] = bad.into();
        let problems = screen(&[p]).validate().expect_err("refused");
        assert_eq!(
            pointers(&problems),
            ["/placements/0/widget/version"],
            "{bad}"
        );
    }
}

#[test]
fn placement_size_against_manifest() {
    let resizable: WidgetManifest = serde_json::from_value(manifest()).expect("shape");
    let fixed = fixtures::manifests()[0].1.clone();
    let mut s = screen(&[placement("a", 0, 96)]);
    let p = &mut s.placements[0];
    p.height = 32;
    assert_eq!(check_placement_size(p, &resizable), Ok(()));
    p.width = 100;
    assert_eq!(check_placement_size(p, &resizable), Ok(()));
    p.width = 300;
    let problems = check_placement_size(p, &resizable).expect_err("too wide");
    assert_eq!(pointers(&problems), ["/width"]);
    assert!(
        problems[0].message.contains("max.width 256"),
        "{}",
        problems[0].message
    );
    p.width = 16;
    p.height = 8;
    let problems = check_placement_size(p, &resizable).expect_err("too small");
    assert_eq!(pointers(&problems), ["/width", "/height"]);
    p.width = 64;
    p.height = 32;
    assert_eq!(check_placement_size(p, &fixed), Ok(()));
    p.width = 63;
    let problems = check_placement_size(p, &fixed).expect_err("not the default");
    assert_eq!(pointers(&problems), ["/width"]);
}
