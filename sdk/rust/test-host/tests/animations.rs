//! ABI 0.2: the content, the scroll, the fade and the composition (spec 347 AC-4 to AC-8), with
//! small WAT modules.

mod common;

use common::Wat;
use panelator_test_host::host::{Assets, Instance, Setup};
use panelator_test_host::scene::{Scene, run};
use std::rc::Rc;

const RED: u32 = 0xFF00_00FF;
const IMPORTS: &str = r#"
  (import "panelator" "draw_pixel" (func $draw_pixel (param i32 i32 i32)))
  (import "panelator" "draw_fill" (func $draw_fill (param i32)))
  (import "panelator" "layer_width" (func $layer_width (result i32)))
  (import "panelator" "layer_content" (func $layer_content (param i32 i32) (result i32)))
  (import "panelator" "layer_scroll" (func $layer_scroll (param i32 i32)))
  (import "panelator" "layer_fade" (func $layer_fade (param i32 i32)))"#;

/// A 0.2 module whose `init` and `update` are the given instructions; `pn_width` is unused.
fn module(hz: i32, init: &str, update: &str) -> Wat {
    Wat {
        version: 2,
        hz,
        imports: IMPORTS.into(),
        init: init.into(),
        update: update.into(),
        ..Wat::default()
    }
}

fn instance(w: &Wat, width: usize, height: usize) -> Instance {
    let setup = Setup {
        width,
        height,
        ..Setup::minimal()
    };
    Instance::new(&w.bytes(), setup).unwrap()
}

/// The marker: the content's pixel (0, 0) is red, so the window shows it where the content is.
const MARK: &str = "(call $draw_pixel (i32.const 0) (i32.const 0) (i32.const -16776961))";

fn marker_at(i: &Instance, tick: u64) -> (usize, usize) {
    let (v, _) = i.view(tick);
    let at = v.pixels.iter().position(|p| *p == RED).expect("the marker");
    (at % v.width, at / v.width)
}

fn level(i: &Instance, tick: u64) -> u32 {
    i.view(tick).1
}

/// Whether `layer_content(w, h)` was accepted on a layer of `lw` by `lh`, and the content's size.
fn content(lw: usize, lh: usize, w: i32, h: i32) -> (bool, (usize, usize)) {
    let init = format!(
        "(call $draw_pixel (i32.const 0) (i32.const 0) (i32.const -1))
         (call $draw_pixel (i32.const 0) (i32.const 0)
           (i32.add (call $layer_content (i32.const {w}) (i32.const {h})) (i32.const 1)))"
    );
    let mut i = instance(&module(1, &init, ""), lw, lh);
    i.init(0, 0).unwrap();
    // The call returns 0 or -1 and the pixel gets that plus 1: 1 when accepted, 0 when refused.
    (
        i.layer().get(0, 0) == Some(1),
        (i.layer().width, i.layer().height),
    )
}

#[test]
fn the_content_is_accepted_or_refused_by_its_size() {
    // AC-4: 2048 by 16 on a 128 by 16 layer; 2049, 127 and 4097 wide are refused.
    for (lw, lh, w, h, ok) in [
        (128, 16, 2048, 16, true),
        (128, 16, 2049, 16, false),
        (128, 16, 127, 16, false),
        (128, 16, 128, 15, false),
        (128, 16, 4097, 16, false),
        (128, 16, 128, 16, true),
        (128, 16, 0, 16, false),
        (128, 16, -1, 16, false),
        (256, 256, 256, 256, true),
        (256, 256, 257, 256, false),
        (4096, 16, 4096, 16, true),
        (4096, 16, 4096, 17, false),
        (64, 32, 64, 512, true),
        (64, 32, 64, 513, false),
    ] {
        let (accepted, size) = content(lw, lh, w, h);
        assert_eq!(accepted, ok, "{lw}x{lh} layer, content {w}x{h}");
        let want = if ok {
            (usize::try_from(w).unwrap(), usize::try_from(h).unwrap())
        } else {
            (lw, lh)
        };
        assert_eq!(size, want, "{lw}x{lh} layer, content {w}x{h}");
    }
}

#[test]
fn a_content_call_resets_pixels_and_scroll_and_keeps_the_level() {
    let init = format!(
        "{MARK}
         (call $layer_scroll (i32.const 30) (i32.const 0))
         (call $layer_fade (i32.const 0) (i32.const 90))"
    );
    let update = format!(
        "(drop (call $layer_content (call $layer_width) (i32.const 32)))
         {MARK}"
    );
    let mut i = instance(&module(60, &init, &update), 64, 32);
    i.init(0, 0).unwrap();
    assert_eq!(marker_at(&i, 60), (30, 0));
    let before = level(&i, 30);
    // The same size again, at tick 30: cleared, drawn again, back at (0, 0), still still.
    i.update(30, 0, 0).unwrap();
    assert_eq!(marker_at(&i, 30), (0, 0));
    assert_eq!(marker_at(&i, 600), (0, 0), "its speed is 0");
    assert_eq!(level(&i, 30), before, "the level is not touched");
}

#[test]
fn a_refused_content_changes_nothing() {
    let init = format!(
        "{MARK}
         (call $layer_scroll (i32.const 30) (i32.const 0))
         (call $layer_fade (i32.const 100) (i32.const 0))"
    );
    let update = "(drop (call $layer_content (i32.const 9999) (i32.const 32)))";
    let mut i = instance(&module(60, &init, update), 64, 32);
    i.init(0, 0).unwrap();
    i.update(10, 0, 0).unwrap();
    assert_eq!(marker_at(&i, 60), (30, 0), "pixels and scroll stay");
    assert_eq!(level(&i, 10), 100);
}

#[test]
fn draws_write_and_clip_to_the_content_and_the_layer_keeps_its_size() {
    let init = "(drop (call $layer_content (i32.const 128) (i32.const 32)))
        (call $draw_pixel (i32.const 127) (i32.const 31) (i32.const -16776961))
        (call $draw_pixel (i32.const 128) (i32.const 0) (i32.const -16776961))
        (call $draw_pixel (i32.const 0) (i32.const 32) (i32.const -16776961))
        (call $draw_pixel (i32.const 0) (i32.const 0) (i32.const 1))";
    let mut i = instance(&module(1, init, ""), 64, 32);
    i.init(0, 0).unwrap();
    assert_eq!((i.layer().width, i.layer().height), (128, 32));
    assert_eq!(i.layer().get(127, 31), Some(RED));
    assert_eq!(i.layer().pixels.iter().filter(|p| **p == RED).count(), 1);
    let (v, _) = i.view(0);
    assert_eq!((v.width, v.height), (64, 32), "the window is the layer's");
}

fn scroll_at(vx: i32, vy: i32, tick: u64, w: usize, h: usize) -> (usize, usize) {
    let init = format!("{MARK} (call $layer_scroll (i32.const {vx}) (i32.const {vy}))");
    let mut i = instance(&module(1, &init, ""), w, h);
    i.init(0, 0).unwrap();
    marker_at(&i, tick)
}

#[test]
fn the_scroll_moves_in_both_directions_wraps_and_clamps() {
    // AC-5: vx = -30 has moved 0 pixels at ticks 0 and 1, 1 at tick 2, 30 at tick 60.
    assert_eq!(scroll_at(-30, 0, 0, 64, 32), (0, 0));
    assert_eq!(scroll_at(-30, 0, 1, 64, 32), (0, 0));
    assert_eq!(scroll_at(-30, 0, 2, 64, 32), (63, 0));
    assert_eq!(scroll_at(-30, 0, 60, 64, 32), (34, 0));
    assert_eq!(scroll_at(30, 0, 2, 64, 32), (1, 0));
    assert_eq!(scroll_at(30, 0, 60, 64, 32), (30, 0));
    // down and up, and a wrap past the side
    assert_eq!(scroll_at(0, 7, 60, 64, 32), (0, 7));
    assert_eq!(scroll_at(0, -7, 60, 64, 32), (0, 25));
    assert_eq!(scroll_at(60, 0, 120, 64, 32), (120 % 64, 0));
    // clamped to 4096: 4096 pixels in 60 ticks, which is 0 modulo 64
    assert_eq!(scroll_at(1_000_000, 0, 1, 64, 32), (4096 / 60 % 64, 0));
    assert_eq!(
        scroll_at(i32::MAX, i32::MIN, 61, 64, 32),
        ((4096 * 61 / 60) % 64, 32 - (4096 * 61 / 60) % 32)
    );
}

#[test]
fn a_change_of_speed_starts_from_the_position_it_had() {
    // Speed 60 until tick 10 (10 pixels), then -60: back at 0 at tick 20.
    let init = format!("{MARK} (call $layer_scroll (i32.const 60) (i32.const 0))");
    let update = "(call $layer_scroll (i32.const -60) (i32.const 0))";
    let mut i = instance(&module(1, &init, update), 64, 32);
    i.init(0, 0).unwrap();
    assert_eq!(marker_at(&i, 9), (9, 0));
    i.update(10, 0, 0).unwrap();
    assert_eq!(marker_at(&i, 10), (10, 0));
    assert_eq!(marker_at(&i, 15), (5, 0));
    assert_eq!(marker_at(&i, 20), (0, 0));
    // (0, 0) stops it where it is
    let mut j = instance(
        &module(1, &init, "(call $layer_scroll (i32.const 0) (i32.const 0))"),
        64,
        32,
    );
    j.init(0, 0).unwrap();
    j.update(10, 0, 0).unwrap();
    assert_eq!(marker_at(&j, 500), (10, 0));
}

#[test]
fn a_repeated_call_changes_nothing_and_each_axis_keeps_its_own_anchor() {
    // Repeating the call in every update gives the same frames as calling it once.
    let init = format!("{MARK} (call $layer_scroll (i32.const -30) (i32.const 0))");
    let every = "(call $layer_scroll (i32.const -30) (i32.const 0))";
    let (mut once, mut again) = (
        instance(&module(60, &init, ""), 64, 32),
        instance(&module(60, &init, every), 64, 32),
    );
    once.init(0, 0).unwrap();
    again.init(0, 0).unwrap();
    for t in 1..=90 {
        again.update(t, 0, 0).unwrap();
        assert_eq!(marker_at(&once, t), marker_at(&again, t), "tick {t}");
    }
    // (30, 7), then (-30, 7) at tick 10: y keeps its anchor, and at tick 18 the content has
    // moved 1 pixel right and 2 down.
    let init = format!("{MARK} (call $layer_scroll (i32.const 30) (i32.const 7))");
    let update = "(call $layer_scroll (i32.const -30) (i32.const 7))";
    let mut i = instance(&module(1, &init, update), 64, 32);
    i.init(0, 0).unwrap();
    i.update(10, 0, 0).unwrap();
    assert_eq!(marker_at(&i, 18), (1, 2));
}

#[test]
fn the_fade_follows_the_levels_of_the_document() {
    let mut i = instance(
        &module(1, "(call $layer_fade (i32.const 0) (i32.const 45))", ""),
        8,
        8,
    );
    i.init(0, 0).unwrap();
    let got: Vec<u32> = [0, 1, 22, 44, 45, 46, 1000]
        .iter()
        .map(|t| level(&i, *t))
        .collect();
    assert_eq!(got, [255, 250, 131, 6, 0, 0, 0]);
}

#[test]
fn the_fade_clamps_and_a_duration_of_zero_or_less_is_at_once() {
    for (level_arg, ticks, want) in [(300, 0, 255), (-5, 0, 0), (100, -3, 100), (1000, 10, 255)] {
        let init = format!("(call $layer_fade (i32.const {level_arg}) (i32.const {ticks}))");
        let mut i = instance(&module(1, &init, ""), 8, 8);
        i.init(0, 0).unwrap();
        assert_eq!(level(&i, 100), want, "fade({level_arg}, {ticks})");
    }
    let mut i = instance(
        &module(1, "(call $layer_fade (i32.const -5) (i32.const 4))", ""),
        8,
        8,
    );
    i.init(0, 0).unwrap();
    assert_eq!(
        level(&i, 2),
        255 - 255 * 2 / 4,
        "clamped to 0 before the interpolation"
    );
}

#[test]
fn a_fade_begun_during_another_starts_from_its_current_level() {
    let update = "(call $layer_fade (i32.const 255) (i32.const 30))";
    let mut i = instance(
        &module(1, "(call $layer_fade (i32.const 0) (i32.const 45))", update),
        8,
        8,
    );
    i.init(0, 0).unwrap();
    i.update(22, 0, 0).unwrap();
    assert_eq!(level(&i, 22), 131);
    assert_eq!(level(&i, 37), 131 + (255 - 131) * 15 / 30);
    assert_eq!(level(&i, 52), 255);
}

#[test]
fn a_repeated_fade_call_does_not_restart_it() {
    let call = "(call $layer_fade (i32.const 0) (i32.const 45))";
    let mut i = instance(&module(1, call, call), 8, 8);
    i.init(0, 0).unwrap();
    i.update(22, 0, 0).unwrap();
    assert_eq!(level(&i, 22), 131);
    assert_eq!(level(&i, 45), 0);
}

fn scene(hz: i32, init: &str, update: &str, opacity: u32, ticks: &str) -> (Scene, Vec<u8>) {
    let json = format!(
        r#"{{"abi": "0.2", "panel": {{"width": 16, "height": 4}}, "start_unix_ms": 0, "utc_offset_s": 0,
        "ticks": {ticks}, "assets": [], "placements": [
        {{"module": "m", "x": 0, "y": 0, "width": 16, "height": 4, "z": 0, "opacity": {opacity},
          "config": {{}}, "seed": 1}}]}}"#
    );
    let scene = Scene::from_json("t", &json, std::path::Path::new("")).unwrap();
    (scene, module(hz, init, update).bytes())
}

#[test]
fn a_module_of_rate_zero_is_called_once_and_its_frames_follow_the_scroll_and_the_fade() {
    let init = format!(
        "{MARK}
         (call $layer_scroll (i32.const 30) (i32.const 0))
         (call $layer_fade (i32.const 0) (i32.const 90))"
    );
    let (scene, bytes) = scene(0, &init, "", 255, "[0, 1, 2, 60, 89, 90, 600]");
    let r = run(&scene, &mut |_| Ok(bytes.clone()), 10_000_000);
    assert!(r.error.is_none(), "{:?}", r.error);
    assert_eq!(
        r.calls.iter().filter(|c| c.tick.is_some()).count(),
        1,
        "one update"
    );
    let frame = |t: u64| &r.frames.iter().find(|f| f.0 == t).unwrap().1;
    let px = |t: u64, x: usize| {
        let at = x * 3;
        [frame(t).rgb[at], frame(t).rgb[at + 1], frame(t).rgb[at + 2]]
    };
    assert_eq!(px(0, 0), [255, 0, 0]);
    // tick 60: the marker is 30 pixels along, wrapped in 16: 14; level 255 - 170 = 85
    assert_eq!(px(60, 14), [85, 0, 0]);
    assert_eq!(px(60, 0), [0, 0, 0]);
    assert_eq!(px(90, 0), [0, 0, 0], "level 0");
    assert_eq!(frame(600).rgb.iter().filter(|b| **b != 0).count(), 0);
}

#[test]
fn the_level_multiplies_the_opacity_before_the_pixel_alpha() {
    // opacity 128 at level 85: o = (128 * 85 + 127) / 255 = 43, a = (255 * 43 + 127) / 255 = 43,
    // red 255 over black: (255 * 43 + 127) / 255 = 43.
    let init = format!("{MARK} (call $layer_fade (i32.const 85) (i32.const 0))");
    let (scene, bytes) = scene(0, &init, "", 128, "[0]");
    let r = run(&scene, &mut |_| Ok(bytes.clone()), 10_000_000);
    assert_eq!(r.frames[0].1.rgb[..3], [43, 0, 0]);
}

#[test]
fn a_module_that_states_0_1_cannot_import_a_function_of_0_2() {
    let w = Wat {
        version: 1,
        imports: r#"(import "panelator" "layer_scroll" (func (param i32 i32)))"#.into(),
        // would trap if it ran: the load fails first
        init: "unreachable".into(),
        ..Wat::default()
    };
    let e = common::err(&w);
    assert!(
        e.contains("layer_scroll") && e.contains("0.2") && e.contains("0.1"),
        "{e}"
    );
    for (name, sig) in [
        ("layer_content", "(param i32 i32) (result i32)"),
        ("layer_fade", "(param i32 i32)"),
    ] {
        let w = Wat {
            version: 1,
            imports: format!(r#"(import "panelator" "{name}" (func {sig}))"#),
            ..Wat::default()
        };
        assert!(common::err(&w).contains(name));
    }
    let ok = Wat {
        version: 2,
        imports: r#"(import "panelator" "layer_scroll" (func (param i32 i32)))"#.into(),
        ..Wat::default()
    };
    assert!(ok.load().is_ok());
}

fn font_probe(version: i32, font: i32) -> Instance {
    let w = Wat {
        version,
        imports: r#"
  (import "panelator" "draw_text" (func $draw_text (param i32 i32 i32 i32 i32 i32) (result i32)))
  (import "panelator" "text_width" (func $text_width (param i32 i32 i32) (result i32)))
  (import "panelator" "font_height" (func $font_height (param i32) (result i32)))
  (import "panelator" "draw_pixel" (func $draw_pixel (param i32 i32 i32)))"#
            .into(),
        data: r#"(data (i32.const 0) "AB")"#.into(),
        init: format!(
            "(call $draw_pixel (i32.const 30) (i32.const 0) (call $draw_text (i32.const {font}) (i32.const 0) (i32.const 0) (i32.const 0) (i32.const 2) (i32.const -1)))
             (call $draw_pixel (i32.const 31) (i32.const 0) (call $text_width (i32.const {font}) (i32.const 0) (i32.const 2)))
             (call $draw_pixel (i32.const 29) (i32.const 0) (call $font_height (i32.const {font})))"
        ),
        ..Wat::default()
    };
    let mut i = Instance::new(
        &w.bytes(),
        Setup {
            width: 32,
            height: 16,
            assets: Rc::new(Assets::new()),
            ..Setup::minimal()
        },
    )
    .unwrap();
    i.init(0, 0).unwrap();
    i
}

#[test]
fn fonts_3_and_4_are_unknown_to_a_module_that_states_0_1_and_known_to_one_that_states_0_2() {
    for font in [3, 4] {
        let old = font_probe(1, font);
        assert_eq!(
            old.layer().get(30, 0),
            Some(u32::MAX),
            "draw_text returns -1"
        );
        assert_eq!(
            old.layer().get(31, 0),
            Some(u32::MAX),
            "text_width returns -1"
        );
        assert_eq!(
            old.layer().get(29, 0),
            Some(u32::MAX),
            "font_height returns -1"
        );
        let drawn = old.layer().pixels.iter().filter(|p| **p != 0).count();
        assert_eq!(drawn, 3, "nothing but the three results");
        let new = font_probe(2, font);
        assert_eq!(new.layer().get(30, 0), Some(16));
        assert_eq!(new.layer().get(29, 0), Some(if font == 3 { 16 } else { 8 }));
        assert!(new.layer().pixels.iter().filter(|p| **p != 0).count() > 3);
    }
}
