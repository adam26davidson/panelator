//! The conformance suite as run by the reference host: the golden frames of `sdk/conformance/`,
//! its consistency, and the three-way agreement of the document, the host and the SDK.
//!
//! The golden tests need the spike modules and the clock (`sdk/rust/build-widgets.sh`); without them they fail,
//! they do not skip. With `PANELATOR_BLESS=1` they write the golden files instead of comparing.
//!
//! The regeneration command of sdk/conformance/README.md selects its tests by the text `golden_`: it runs every
//! test whose name, module path included, contains that text. Only the per-scene tests (one per entry of `SCENES`)
//! may have it in the name of a function or a module of this package; anything else the command selected would
//! read the directories those tests remove and rewrite. `only_the_per_scene_tests_match_the_regeneration_filter`
//! checks this over the package's sources.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

use panelator_test_host::abi::{IMPORTS, signature};
use panelator_test_host::conformance::spike_image;
use panelator_test_host::frame::Frame;
use panelator_test_host::host::{Instance, Setup};
use panelator_test_host::scene::{FramesJson, LogJson, Run, Scene, run};
use panelator_test_host::tool::{self, dir_loader};

fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../..")
        .canonicalize()
        .unwrap()
}

fn conformance() -> PathBuf {
    root().join("sdk/conformance")
}

fn modules() -> PathBuf {
    root().join("target/widgets")
}

fn bless() -> bool {
    std::env::var("PANELATOR_BLESS").is_ok_and(|v| v == "1")
}

const SCENES: [&str; 16] = [
    "spike-clock",
    "spike-scroll",
    "spike-image",
    "spike",
    "clock-default",
    "clock-minimum",
    "clock-formats",
    "clock-zones",
    "image-default",
    "image-minimum",
    "conf-fonts",
    "conf-scroll",
    "conf-fade",
    "conf-store-full",
    "conf-store-oversize",
    "conf-log-flood",
];
const MODULES: [&str; 9] = [
    "spike-clock",
    "spike-scroll",
    "spike-image",
    "clock",
    "image",
    "conf-text",
    "conf-motion",
    "conf-store",
    "conf-log",
];
/// The ABI minor each module states.
const MINORS: [u32; 9] = [1, 1, 1, 1, 1, 2, 2, 3, 3];

fn run_scene(name: &str) -> (Scene, Run) {
    for m in MODULES {
        assert!(
            modules().join(format!("{m}.wasm")).exists(),
            "the widget modules are not built: run sdk/rust/build-widgets.sh ({m}.wasm is missing)"
        );
    }
    let scene = Scene::load(&conformance().join(format!("scenes/{name}.json"))).unwrap();
    let r = run(&scene, &mut dir_loader(&modules()), 10_000_000);
    assert!(r.error.is_none(), "{}", r.error.unwrap());
    (scene, r)
}

fn per_scene_test(name: &str) {
    let (scene, r) = run_scene(name);
    let dir = conformance().join("golden").join(name);
    if bless() {
        let _ = std::fs::remove_dir_all(&dir);
        tool::write_frames(&dir, &scene, &r.frames).unwrap();
        tool::write_log(&dir, &scene, &r).unwrap();
        return;
    }
    let c = tool::compare(&r.frames, &dir);
    assert!(c.ok, "scene {name}: {}", c.report);
    let want: FramesJson =
        serde_json::from_str(&std::fs::read_to_string(dir.join("frames.json")).unwrap()).unwrap();
    assert_eq!(
        FramesJson::of(&scene, &r.frames),
        want,
        "scene {name}: frames.json"
    );
    let l = tool::compare_log(&scene, &r, &dir);
    assert!(l.ok, "scene {name}: {}", l.report);
}

#[test]
fn golden_spike_clock() {
    per_scene_test("spike-clock");
}

#[test]
fn golden_spike_scroll() {
    per_scene_test("spike-scroll");
}

#[test]
fn golden_spike_image() {
    per_scene_test("spike-image");
}

#[test]
fn golden_spike() {
    per_scene_test("spike");
}

#[test]
fn golden_clock_default() {
    per_scene_test("clock-default");
}

#[test]
fn golden_clock_minimum() {
    per_scene_test("clock-minimum");
}

#[test]
fn golden_clock_formats() {
    per_scene_test("clock-formats");
}

#[test]
fn golden_clock_zones() {
    per_scene_test("clock-zones");
}

#[test]
fn golden_image_default() {
    per_scene_test("image-default");
}

#[test]
fn golden_image_minimum() {
    per_scene_test("image-minimum");
}

#[test]
fn golden_conf_fonts() {
    per_scene_test("conf-fonts");
}

#[test]
fn golden_conf_scroll() {
    per_scene_test("conf-scroll");
}

#[test]
fn golden_conf_store_full() {
    per_scene_test("conf-store-full");
}

#[test]
fn golden_conf_store_oversize() {
    per_scene_test("conf-store-oversize");
}

#[test]
fn golden_conf_log_flood() {
    per_scene_test("conf-log-flood");
}

#[test]
fn golden_conf_fade() {
    per_scene_test("conf-fade");
}

/// The text by which the regeneration command of sdk/conformance/README.md selects its tests.
const FILTER: &str = "golden_";

fn rust_sources(dir: &Path, out: &mut Vec<PathBuf>) {
    for entry in std::fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            rust_sources(&path, out);
        } else if path.extension().is_some_and(|e| e == "rs") {
            out.push(path);
        }
    }
}

/// Every name in `src` that follows the keyword `fn` or `mod` and contains the filter's text. This does not
/// parse Rust: it reads comments and string literals too, so it is stricter than the filter and cannot miss a test.
fn names_the_filter_matches(src: &str, out: &mut BTreeSet<String>) {
    let word = |c: char| c.is_alphanumeric() || c == '_';
    let mut rest = src;
    while let Some(at) = rest.find(word) {
        rest = &rest[at..];
        let end = rest.find(|c| !word(c)).unwrap_or(rest.len());
        let (keyword, after) = rest.split_at(end);
        rest = after;
        if keyword != "fn" && keyword != "mod" {
            continue;
        }
        let name = after.trim_start();
        if name.len() == after.len() {
            continue;
        }
        let name = &name[..name.find(|c| !word(c)).unwrap_or(name.len())];
        if name.contains(FILTER) {
            out.insert(name.to_string());
        }
    }
}

#[test]
fn only_the_per_scene_tests_match_the_regeneration_filter() {
    let package = Path::new(env!("CARGO_MANIFEST_DIR"));
    let mut sources = vec![];
    rust_sources(&package.join("src"), &mut sources);
    rust_sources(&package.join("tests"), &mut sources);
    assert!(
        sources.iter().any(|p| p.ends_with("tests/golden.rs")),
        "the package's sources were not found under {}",
        package.display()
    );
    let mut found = BTreeSet::new();
    for path in &sources {
        names_the_filter_matches(&std::fs::read_to_string(path).unwrap(), &mut found);
    }
    let per_scene: BTreeSet<String> = SCENES
        .iter()
        .map(|scene| format!("{FILTER}{}", scene.replace('-', "_")))
        .collect();
    let other: Vec<&String> = found.difference(&per_scene).collect();
    let missing: Vec<&String> = per_scene.difference(&found).collect();
    assert!(
        other.is_empty() && missing.is_empty(),
        "the regeneration command of sdk/conformance/README.md selects every test whose name contains \
         `{FILTER}`, so only the per-scene tests may have it in the name of a function or a module of this \
         package. Names that contain it and are not per-scene names: {other:?}. Per-scene names with no \
         function: {missing:?}."
    );
}

#[test]
fn the_spike_image_asset_is_its_formula() {
    let path = conformance().join("assets/spike-image.rgb");
    if bless() && !path.exists() {
        std::fs::write(&path, spike_image()).unwrap();
    }
    let bytes = std::fs::read(&path).unwrap();
    assert_eq!(bytes.len(), 24_576);
    assert_eq!(bytes, spike_image());
    assert_eq!(&bytes[..3], [0, 0, 255]);
    let o = (63 * 128 + 127) * 3;
    assert_eq!(
        &bytes[o..o + 3],
        [255, 255, 255 * u8::from((15 + 7) % 2 == 0)]
    );
}

#[test]
fn the_committed_frames_are_consistent_with_the_scenes() {
    for name in SCENES {
        let scene = Scene::load(&conformance().join(format!("scenes/{name}.json"))).unwrap();
        let dir = conformance().join("golden").join(name);
        let json: FramesJson =
            serde_json::from_str(&std::fs::read_to_string(dir.join("frames.json")).unwrap())
                .unwrap();
        assert_eq!(json.scene, name);
        assert_eq!(
            (json.panel["width"], json.panel["height"]),
            (scene.width, scene.height)
        );
        assert_eq!(
            json.frames.iter().map(|f| f.tick).collect::<Vec<_>>(),
            scene.ticks,
            "{name}: frames.json lists the captured ticks"
        );
        let mut pngs = BTreeSet::new();
        for entry in std::fs::read_dir(&dir).unwrap() {
            let file = entry.unwrap().file_name().into_string().unwrap();
            if file == "log.json" {
                assert_eq!(scene.abi, "0.3", "{name}: log.json only for a scene of 0.3");
            } else if file != "frames.json" {
                pngs.insert(file);
            }
        }
        if scene.abi == "0.3" {
            let log: LogJson =
                serde_json::from_str(&std::fs::read_to_string(dir.join("log.json")).unwrap())
                    .unwrap();
            assert_eq!(log.scene, name);
        } else {
            assert!(!dir.join("log.json").exists(), "{name}: no log.json");
        }
        let want: BTreeSet<String> = scene
            .ticks
            .iter()
            .map(|t| format!("tick-{t}.png"))
            .collect();
        assert_eq!(
            pngs, want,
            "{name}: a golden file for each captured tick and no other"
        );
        for f in &json.frames {
            let png = Frame::read_png(&dir.join(format!("tick-{}.png", f.tick))).unwrap();
            assert_eq!((png.width, png.height), (scene.width, scene.height));
            assert_eq!(
                png.sha256(),
                f.sha256,
                "{name} tick {}: the PNG's pixels and its hash agree",
                f.tick
            );
        }
    }
}

#[test]
fn the_conformance_directory_names_its_fonts_and_readme() {
    let c = conformance();
    for f in [
        "README.md",
        "fonts/spleen-5x8.bdf",
        "fonts/spleen-8x16.bdf",
        "fonts/LICENSE-spleen",
    ] {
        assert!(c.join(f).exists(), "{f}");
    }
    assert!(
        std::fs::read_to_string(c.join("fonts/spleen-5x8.bdf"))
            .unwrap()
            .contains("Spleen 5x8 2.3.0")
    );
    assert!(
        std::fs::read_to_string(c.join("README.md"))
            .unwrap()
            .contains("2.3.0")
    );
}

#[test]
fn the_spike_image_scene_shows_the_asset_at_tick_0_and_wraps_at_tick_256() {
    let (_, r) = run_scene("spike-image");
    let tick = |t: u64| &r.frames.iter().find(|f| f.0 == t).unwrap().1;
    assert_eq!(tick(0).rgb, spike_image());
    assert_eq!(tick(256), tick(0));
    assert_ne!(tick(2), tick(0), "the image has moved after two ticks");
}

/// The document's import rows: name, signature and `Since` minor.
fn doc_import_signatures() -> Vec<(String, String, u32)> {
    let doc = std::fs::read_to_string(root().join("docs/widget-abi.md")).unwrap();
    let mut out = vec![];
    for line in doc.lines().filter(|l| l.starts_with("| `panelator` |")) {
        let cells: Vec<&str> = line.trim_matches('|').split('|').map(str::trim).collect();
        let name = cells[1].trim_matches('`').to_string();
        let params: Vec<&str> = cells[2]
            .trim_matches('`')
            .split(',')
            .map(|p| p.rsplit(':').next().unwrap().trim())
            .filter(|p| !p.is_empty())
            .collect();
        let result = cells[3].trim_matches('`');
        let since = cells[5]
            .strip_prefix("0.")
            .and_then(|m| m.parse().ok())
            .unwrap_or_else(|| panic!("{name}: Since is {:?}", cells[5]));
        out.push((
            name,
            format!(
                "({})->{}",
                params.join(","),
                if result.is_empty() { "()" } else { result }
            ),
            since,
        ));
    }
    out
}

fn sdk_import_signatures() -> Vec<(String, String)> {
    let src = std::fs::read_to_string(root().join("sdk/rust/panelator-widget/src/sys.rs")).unwrap();
    src.lines()
        .filter_map(|l| l.trim().strip_prefix("pub fn "))
        .map(|l| {
            let (head, ret) = l
                .trim_end_matches(';')
                .split_once(" -> ")
                .map_or((l.trim_end_matches(';'), "()"), |(h, r)| (h, r));
            let (name, args) = head.split_once('(').unwrap();
            let params: Vec<&str> = args
                .trim_end_matches(')')
                .split(',')
                .map(|p| p.rsplit(':').next().unwrap().trim())
                .filter(|p| !p.is_empty())
                .collect();
            (name.to_string(), format!("({})->{ret}", params.join(",")))
        })
        .collect()
}

#[test]
fn the_document_the_host_and_the_sdk_name_the_same_imports_with_the_same_signatures() {
    let mut host: Vec<(String, String)> = IMPORTS
        .iter()
        .map(|f| (f.name.to_string(), signature(f)))
        .collect();
    let mut since: Vec<(String, u32)> = IMPORTS
        .iter()
        .map(|f| (f.name.to_string(), f.since))
        .collect();
    let doc_rows = doc_import_signatures();
    assert_eq!(doc_rows.len(), 23);
    assert_eq!(doc_rows.iter().filter(|r| r.2 == 1).count(), 16);
    assert_eq!(doc_rows.iter().filter(|r| r.2 == 2).count(), 3);
    assert_eq!(doc_rows.iter().filter(|r| r.2 == 3).count(), 4);
    let mut doc_since: Vec<(String, u32)> = doc_rows.iter().map(|r| (r.0.clone(), r.2)).collect();
    let (mut doc, mut sdk): (Vec<(String, String)>, _) = (
        doc_rows.into_iter().map(|r| (r.0, r.1)).collect(),
        sdk_import_signatures(),
    );
    host.sort();
    doc.sort();
    sdk.sort();
    since.sort();
    doc_since.sort();
    assert_eq!(doc, host, "document against host");
    assert_eq!(sdk, host, "SDK against host");
    assert_eq!(
        doc_since, since,
        "the Since column against the host's table"
    );
    // The functions the host registers are exactly that list.
    let engine = wasmi::Engine::default();
    let mut linker = wasmi::Linker::<panelator_test_host::host::State>::new(&engine);
    let mut registered: Vec<String> = panelator_test_host::host::register(&mut linker)
        .unwrap()
        .into_iter()
        .map(String::from)
        .collect();
    registered.sort();
    assert_eq!(
        registered,
        host.iter().map(|h| h.0.clone()).collect::<Vec<_>>()
    );
}

#[test]
fn the_modules_load_are_small_and_import_exactly_the_abi_between_them() {
    let mut union = BTreeSet::new();
    for (m, minor) in MODULES.into_iter().zip(MINORS) {
        let path = modules().join(format!("{m}.wasm"));
        let bytes = std::fs::read(&path).unwrap_or_else(|e| {
            panic!(
                "the widget modules are not built (sdk/rust/build-widgets.sh): {}: {e}",
                path.display()
            )
        });
        assert!(bytes.len() <= 64 * 1024, "{m} is {} bytes", bytes.len());
        let i = Instance::new(&bytes, Setup::minimal()).unwrap_or_else(|e| panic!("{m}: {e}"));
        assert_eq!(i.info.abi_version, minor, "{m}");
        union.extend(i.info.imports);
    }
    let all: BTreeSet<String> = IMPORTS
        .iter()
        .map(|f| format!("panelator.{}", f.name))
        .collect();
    assert_eq!(union, all);
}

#[test]
fn the_declarations_of_the_modules_are_those_of_the_specs() {
    let want = [
        ("spike-clock", 1, 64, 32),
        ("spike-scroll", 60, 128, 16),
        ("spike-image", 30, 128, 64),
        ("clock", 1, 64, 32),
        ("image", 30, 64, 32),
    ];
    for (m, hz, w, h) in want {
        let bytes = std::fs::read(modules().join(format!("{m}.wasm")))
            .expect("the widget modules are not built (sdk/rust/build-widgets.sh)");
        let i = Instance::new(&bytes, Setup::minimal()).unwrap();
        assert_eq!(
            (i.info.update_hz, i.info.width, i.info.height),
            (hz, w, h),
            "{m}"
        );
    }
}

#[test]
fn a_scenes_abi_is_the_highest_version_its_modules_state() {
    for name in SCENES {
        let scene = Scene::load(&conformance().join(format!("scenes/{name}.json"))).unwrap();
        let highest = scene
            .placements
            .iter()
            .map(|p| {
                let at = MODULES.iter().position(|m| *m == p.module).unwrap();
                MINORS[at]
            })
            .max()
            .unwrap();
        assert_eq!(scene.abi, format!("0.{highest}"), "{name}");
    }
}

#[test]
fn the_new_modules_declare_what_the_spec_says() {
    for (m, hz) in [
        ("conf-text", 0),
        ("conf-motion", 1),
        ("conf-store", 0),
        ("conf-log", 60),
    ] {
        let bytes = std::fs::read(modules().join(format!("{m}.wasm")))
            .expect("the widget modules are not built (sdk/rust/build-widgets.sh)");
        let i = Instance::new(&bytes, Setup::minimal()).unwrap();
        assert_eq!(i.info.update_hz, hz, "{m}");
        assert_eq!(i.info.memory_max_pages, 4, "{m}");
        assert!(
            root().join(format!("widgets/{m}/src/lib.rs")).exists()
                && !root().join(format!("widgets/{m}/manifest.json")).exists(),
            "{m} has a source and no manifest"
        );
    }
}

#[test]
fn the_cost_of_the_scroll_scene_and_the_cell_counts_of_the_spec() {
    let costs = tool::cost(
        &conformance().join("scenes/conf-scroll.json"),
        &modules(),
        10_000_000,
    )
    .unwrap();
    assert_eq!(costs.len(), 3);
    let line = &costs[0];
    // `Grüße, 東京 12:34` in Unifont: 15 glyphs, 2,176 cell pixels, all in pn_init.
    assert_eq!((line.init_glyphs, line.max_cells), (15, 2176), "{line}");
    assert_eq!(line.update_glyphs, 0, "no call after pn_init draws a glyph");
    assert_eq!(line.updates, 11, "1 Hz over 600 ticks, and tick 0");
    assert!(line.max_fuel > 0);
    // 上り 7: 上 and り are 16 wide, the space and 7 are 8: (16 + 16 + 8 + 8) * 16
    assert_eq!(costs[1].max_cells, 48 * 16);
    assert_eq!(costs[1].update_glyphs, 0);
}

fn flood() -> (Scene, Run) {
    run_scene("conf-log-flood")
}

#[test]
fn the_log_of_the_flood_scene_has_the_lines_of_the_design_in_order() {
    let (_, r) = flood();
    assert_eq!(r.log.len(), 33);
    let text = |i: usize| r.log[i].1.text.as_str();
    // the probe's seven lines first, from pn_init
    assert!(r.log[..7].iter().all(|(p, l)| *p == 1 && l.tick == 0));
    assert_eq!(text(0), "");
    assert_eq!(text(1), "a b c");
    assert_eq!(r.log[2].1.text.len(), 255);
    let levels: Vec<i32> = r.log[..7].iter().map(|l| l.1.level).collect();
    assert_eq!(levels, [1, 1, 1, 0, 1, 2, 3]);
    assert_eq!(
        &r.log[3..7]
            .iter()
            .map(|l| l.1.text.as_str())
            .collect::<Vec<_>>(),
        &["debug", "info", "warn", "error"]
    );
    // placement 0: four each at ticks 0 to 3, then one at each multiple of 60
    let first: Vec<&str> = (7..23).map(text).collect();
    let want: Vec<String> = (0..4)
        .flat_map(|t| (0..4).map(move |i| format!("{t}.{i}")))
        .collect();
    assert_eq!(first, want);
    let later: Vec<&str> = (23..33).map(text).collect();
    let want: Vec<String> = (1..=10).map(|k| format!("{}.0", k * 60)).collect();
    assert_eq!(later, want);
    assert!(r.log[7..].iter().all(|(p, _)| *p == 0));
    // the lines taken up to each captured tick: AC-8's table
    for (tick, taken) in [
        (0, 4),
        (3, 16),
        (4, 16),
        (59, 16),
        (60, 17),
        (61, 17),
        (600, 26),
    ] {
        let n = r
            .log
            .iter()
            .filter(|(p, l)| *p == 0 && l.tick <= tick)
            .count();
        assert_eq!(n, taken, "tick {tick}");
    }
}

#[test]
fn a_zero_burst_draws_zero_counts_but_the_probe_keeps_its_init_frame() {
    let (mut scene, flood) = run_scene("conf-log-flood");
    scene.placements[0].config = serde_json::from_str(r#"{"burst":0}"#).unwrap();
    let zero = run(&scene, &mut dir_loader(&modules()), 10_000_000);
    assert!(zero.error.is_none(), "{:?}", zero.error);
    assert_eq!(zero.log.len(), 7, "only the probe logs");
    let first = &zero.frames[0].1;
    for (tick, frame) in &zero.frames {
        assert_eq!(frame, first, "tick {tick}: no lines change the counts");
    }
    let reference = &flood.frames[0].1;
    for y in 0..64 {
        for x in 0..128 {
            if x < 64 || y >= 32 {
                assert_eq!(
                    first.pixel(x, y),
                    reference.pixel(x, y),
                    "labels/probe at {x},{y}"
                );
            }
        }
    }
    // The top count is the same font-2 zero as the dropped count below, in cyan instead of amber.
    let mut lit = 0;
    for y in 0..16 {
        for x in 64..72 {
            let on = reference.pixel(x, y + 16) != [0, 0, 0];
            assert_eq!(
                first.pixel(x, y),
                if on { [0x4f, 0xd8, 0xff] } else { [0, 0, 0] }
            );
            lit += usize::from(on);
        }
    }
    assert!(lit > 0);
}

#[test]
fn the_store_scenes_log_nothing_and_hand_back_the_stores_of_the_design() {
    let (_, full) = run_scene("conf-store-full");
    assert!(full.log.is_empty());
    let bytes = |s: &std::collections::BTreeMap<Vec<u8>, Vec<u8>>| {
        s.iter().map(|(k, v)| k.len() + v.len()).sum::<usize>()
    };
    let s0 = &full.stores[0];
    let keys: Vec<&[u8]> = s0.keys().map(Vec::as_slice).collect();
    assert_eq!(keys, [b"b".as_slice(), b"c", b"d", b"e", b"kept"]);
    assert_eq!(bytes(s0), 4096);
    assert_eq!(s0[b"d".as_slice()], vec![0x44; 998]);
    assert_eq!((full.stores[1].len(), bytes(&full.stores[1])), (64, 192));
    let (_, over) = run_scene("conf-store-oversize");
    assert!(over.log.is_empty());
    assert_eq!((over.stores[0].len(), bytes(&over.stores[0])), (3, 1068));
}

#[test]
fn a_run_started_from_the_stores_of_an_earlier_run_is_the_suites_restart() {
    let (scene, first) = run_scene("conf-store-full");
    let dir = modules();
    let mut load = dir_loader(&dir);
    // placement 0 of the second run starts from the full store: its first get still says 18
    let second = panelator_test_host::scene::run_from(
        &scene,
        &mut load,
        10_000_000,
        Some(first.stores.clone()),
    );
    assert!(second.error.is_none());
    assert_ne!(second.frames[0].1.sha256(), first.frames[0].1.sha256());
    // a fresh run starts from the scene's store again
    let (_, again) = run_scene("conf-store-full");
    assert_eq!(again.frames[0].1.sha256(), first.frames[0].1.sha256());
    assert_eq!(again.stores, first.stores);
}
