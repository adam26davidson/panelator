//! The config's bytes (the document's "Config"): the canonical form of RFC 8785, checked against
//! the suite's vectors, and as a module reads it.

mod common;

use std::path::Path;

use common::Wat;
use panelator_test_host::config::canonical;
use panelator_test_host::scene::{Scene, run};
use serde::Deserialize;
use serde_json::{Map, Value};

#[derive(Deserialize)]
struct Vectors {
    cases: Vec<Case>,
    rejected: Vec<Rejected>,
}

#[derive(Deserialize)]
struct Case {
    name: String,
    config: String,
    canonical: String,
}

#[derive(Deserialize)]
struct Rejected {
    name: String,
    config: String,
}

fn read(path: &str) -> String {
    std::fs::read_to_string(format!("{}/../../../{path}", env!("CARGO_MANIFEST_DIR"))).unwrap()
}

fn vectors() -> Vectors {
    serde_json::from_str(&read("sdk/conformance/config/vectors.json")).unwrap()
}

/// A scene file's text: the host reads each config with the parser it reads scenes with.
fn scene(configs: &[&str]) -> String {
    let placements: Vec<String> = configs
        .iter()
        .map(|c| {
            format!(
                r#"{{"module": "m", "x": 0, "y": 0, "width": 64, "height": 1, "z": 0, "opacity": 255, "config": {c}, "seed": 1}}"#
            )
        })
        .collect();
    format!(
        r#"{{"abi": "0.1", "panel": {{"width": 64, "height": 1}}, "start_unix_ms": 0, "utc_offset_s": 0, "ticks": [0], "assets": [], "placements": [{}]}}"#,
        placements.join(",")
    )
}

fn parse(text: &str) -> Result<Scene, String> {
    Scene::from_json("t", text, Path::new("/nonexistent"))
}

fn form(config: &str) -> Result<String, String> {
    let map: Map<String, Value> = serde_json::from_str(config).map_err(|e| e.to_string())?;
    canonical(&map).map(|b| String::from_utf8(b).unwrap())
}

#[test]
fn every_vector_has_its_canonical_form() {
    let v = vectors();
    assert!(v.cases.len() >= 34, "{} cases", v.cases.len());
    let mut wrong = vec![];
    for c in &v.cases {
        let got = form(&c.config);
        if got.as_deref() != Ok(c.canonical.as_str()) {
            wrong.push(format!("{}: {got:?}, want {}", c.name, c.canonical));
        }
        // And through a scene file.
        let s = parse(&scene(&[&c.config])).unwrap();
        let bytes = canonical(&s.placements[0].config).unwrap();
        if bytes != c.canonical.as_bytes() {
            wrong.push(format!("{} in a scene", c.name));
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

#[test]
fn every_rejected_vector_fails_and_a_scene_names_the_placement() {
    let v = vectors();
    assert!(v.rejected.len() >= 2);
    for r in &v.rejected {
        assert!(form(&r.config).is_err(), "{}", r.name);
        let e = parse(&scene(&["{}", &r.config])).expect_err(&r.name);
        assert!(e.contains("placements[1].config"), "{}: {e}", r.name);
    }
    let e = parse(&scene(&["5"])).unwrap_err();
    assert!(e.contains("placements[0].config"), "{e}");
}

/// Two shortest forms equally near: ECMAScript takes the even one. At a power of two the even one
/// may not give the double back (2^-24), and then it is not a candidate.
#[test]
fn a_number_halfway_between_two_shortest_forms_takes_the_even_digit() {
    assert_eq!(
        form(r#"{"a":1424953923781206.25,"b":5.9604644775390625e-8}"#).unwrap(),
        r#"{"a":1424953923781206.2,"b":5.960464477539063e-8}"#
    );
}

#[test]
fn a_module_reads_the_canonical_bytes() {
    // Pixel `i` shows in blue: the length for 0, then the 13 bytes read.
    let show = |x: usize, value: &str| {
        format!(
            "(call $draw_pixel (i32.const {x}) (i32.const 0) (i32.or (i32.shl {value} (i32.const 8)) (i32.const 255)))"
        )
    };
    let mut init = show(0, "(call $config_len)");
    init.push_str("(drop (call $config_read (i32.const 100) (i32.const 64)))");
    for i in 0..13 {
        init.push_str(&show(
            i + 1,
            &format!("(i32.load8_u (i32.const {}))", 100 + i),
        ));
    }
    let wasm = Wat {
        imports: r#"(import "panelator" "draw_pixel" (func $draw_pixel (param i32 i32 i32)))
            (import "panelator" "config_len" (func $config_len (result i32)))
            (import "panelator" "config_read" (func $config_read (param i32 i32) (result i32)))"#
            .into(),
        init,
        ..Wat::default()
    }
    .bytes();
    let s = parse(&scene(&[r#"{"b":1,"a":2}"#])).unwrap();
    let r = run(&s, &mut |_| Ok(wasm.clone()), 1_000_000);
    assert!(r.error.is_none(), "{:?}", r.error);
    let frame = &r.frames[0].1;
    assert_eq!(frame.pixel(0, 0)[2], 13);
    let read: Vec<u8> = (1..14).map(|x| frame.pixel(x, 0)[2]).collect();
    assert_eq!(String::from_utf8(read).unwrap(), r#"{"a":2,"b":1}"#);
}

/// A config of `depth` containers, the root included.
fn nested(shape: &str, depth: usize) -> String {
    let mut text = String::new();
    for level in (0..depth).rev() {
        let object = level == 0 || shape == "objects" || (shape == "alternating" && level % 2 == 0);
        text = match (object, text.is_empty()) {
            (true, true) => "{}".into(),
            (true, false) => format!("{{\"a\":{text}}}"),
            (false, _) => format!("[{text}]"),
        };
    }
    text
}

fn assert_depth_fault(r: Result<Scene, String>, at: usize) {
    let e = r.expect_err("refused");
    assert!(
        e.contains(&format!("placements[{at}].config: config depth is over 64")),
        "{e}"
    );
}

#[test]
fn depth_64_is_accepted_and_65_refused_naming_the_placement() {
    for shape in ["objects", "arrays", "alternating"] {
        for depth in [1, 63, 64] {
            let config = nested(shape, depth);
            parse(&scene(&[&config])).unwrap();
            assert_eq!(form(&config).unwrap(), config);
        }
        for depth in [65, 2048] {
            let config = nested(shape, depth);
            assert_depth_fault(parse(&scene(&["{}", &config])), 1);
        }
        assert!(form(&nested(shape, 65)).unwrap_err().contains("over 64"));
    }
    // Each placement has its own count.
    let full = nested("objects", 64);
    parse(&scene(&[&full, &full])).unwrap();
}

#[test]
fn an_overwritten_or_escaped_member_does_not_hide_the_depth() {
    let deep = nested("arrays", 65);
    let inner = &deep;
    let twice = format!("{{\"a\":{inner},\"a\":1}}");
    assert_depth_fault(parse(&scene(&["{}", &twice])), 1);
    let text = scene(&[&deep]).replace("\"config\"", "\"c\\u006fnfig\"");
    assert_depth_fault(parse(&text), 0);
    // `config` written first in the placement.
    let text = scene(&["{}"]).replace("\"module\"", &format!("\"config\": {deep}, \"module\""));
    let text = text.replace(", \"config\": {}", "");
    assert_depth_fault(parse(&text), 0);
    // Punctuation inside strings is no container.
    let s = "[".repeat(100);
    parse(&scene(&[&format!("{{\"{s}\":\"{s}{{\\\"\"}}")])).unwrap();
}

/// A value built as objects, which no parser has bounded.
fn built(depth: usize) -> Map<String, Value> {
    let mut v = Value::Array(vec![]);
    for _ in 2..depth {
        v = Value::Array(vec![v]);
    }
    Map::from_iter([("a".to_string(), v)])
}

#[test]
fn a_built_config_is_bounded_and_a_run_refuses_it_before_any_load() {
    assert!(canonical(&built(64)).is_ok());
    for depth in [65, 2048] {
        assert!(canonical(&built(depth)).unwrap_err().contains("over 64"));
    }
    let mut s = parse(&scene(&["{}", "{}"])).unwrap();
    s.placements[1].config = built(65);
    let mut loads = 0;
    let r = run(
        &s,
        &mut |_| {
            loads += 1;
            Err("not reached".into())
        },
        1_000_000,
    );
    assert_eq!(loads, 0);
    let e = r.error.unwrap();
    assert_eq!(e.placement, 1);
    assert!(e.message.contains("placements[1].config"), "{e}");
}

#[test]
fn the_document_gives_the_depth_bound_and_its_counting_examples() {
    let doc = read("docs/widget-abi.md");
    assert!(doc.contains("A config nests at most **64** containers, inclusive."));
    for (config, depth) in [
        ("{}", 1),
        (r#"{"a":0}"#, 1),
        (r#"{"a":[]}"#, 2),
        (r#"{"a":{}}"#, 2),
        (r#"{"a":[{}]}"#, 3),
    ] {
        assert!(
            doc.lines().any(|l| l
                .split_whitespace()
                .eq([config, "depth", &depth.to_string()])),
            "the document gives {config}"
        );
    }
}

#[test]
fn the_document_gives_the_four_examples() {
    let doc = read("docs/widget-abi.md");
    for (input, out, len) in [
        (
            r#"{ "text": "panelator 60 Hz" }"#,
            r#"{"text":"panelator 60 Hz"}"#,
            26,
        ),
        (r#"{"b":1,"a":2}"#, r#"{"a":2,"b":1}"#, 13),
        (
            r#"{"n":[1.0,1e2,-0,0.5,1e21]}"#,
            r#"{"n":[1,100,0,0.5,1e+21]}"#,
            25,
        ),
        (r#"{"a":1,"a":2}"#, r#"{"a":2}"#, 7),
    ] {
        assert!(
            doc.lines().any(|l| {
                l.strip_prefix(input).is_some_and(|rest| {
                    rest.split_whitespace().collect::<Vec<_>>().join(" ")
                        == format!(
                            "{} {len} bytes",
                            out.split_whitespace().collect::<Vec<_>>().join(" ")
                        )
                })
            }),
            "the document gives the example {input}"
        );
        assert_eq!(form(input).unwrap(), out);
        assert_eq!(out.len(), len);
    }
}
