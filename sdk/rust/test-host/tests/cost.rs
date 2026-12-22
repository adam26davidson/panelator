//! The `cost` command (spec 347 AC-13): calls, fuel, glyphs and glyph cell pixels.

mod common;

use std::path::{Path, PathBuf};
use std::process::Command;

use common::Wat;
use panelator_test_host::host::{Instance, Setup};

fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../..")
        .canonicalize()
        .unwrap()
}

#[test]
fn the_command_prints_a_line_for_each_placement() {
    let out = Command::new(env!("CARGO_BIN_EXE_panelator-test-host"))
        .args(["cost"])
        .arg(root().join("sdk/conformance/scenes/conf-scroll.json"))
        .arg("--modules")
        .arg(root().join("target/widgets"))
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let text = String::from_utf8(out.stdout).unwrap();
    let lines: Vec<&str> = text.lines().collect();
    assert_eq!(lines.len(), 3, "{text}");
    assert!(
        lines[0].starts_with("placement 0 (conf-motion): pn_update calls 11, max fuel "),
        "{}",
        lines[0]
    );
    assert!(
        lines[0].ends_with(
            "max glyphs 15, max cell pixels 2176, glyphs in pn_init 15, glyphs after pn_init 0"
        ),
        "{}",
        lines[0]
    );
    assert!(lines[2].contains("placement 2") && lines[2].contains("glyphs after pn_init 0"));
}

#[test]
fn a_content_of_2048_by_16_full_of_unifont_is_32768_cell_pixels() {
    // 128 Han characters, 16 wide and 16 high each; the one call of pn_init draws them all.
    let text = "東".repeat(128);
    let w = Wat {
        version: 2,
        imports: r#"
  (import "panelator" "layer_content" (func $layer_content (param i32 i32) (result i32)))
  (import "panelator" "draw_text" (func $draw_text (param i32 i32 i32 i32 i32 i32) (result i32)))"#
            .into(),
        data: format!(r#"(data (i32.const 0) "{text}")"#),
        init: format!(
            "(drop (call $layer_content (i32.const 2048) (i32.const 16)))
             (drop (call $draw_text (i32.const 3) (i32.const 0) (i32.const 0) (i32.const 0) (i32.const {}) (i32.const -1)))",
            text.len()
        ),
        ..Wat::default()
    };
    let mut i = Instance::new(
        &w.bytes(),
        Setup {
            width: 128,
            height: 16,
            ..Setup::minimal()
        },
    )
    .unwrap();
    i.init(0, 0).unwrap();
    let c = i.last_call();
    assert_eq!((c.glyphs, c.cells), (128, 32_768));
    assert!(c.fuel > 0);
    // text_width draws nothing and counts nothing
    i.update(1, 0, 0).unwrap();
    assert_eq!(i.last_call().glyphs, 0);
}

#[test]
fn each_string_of_the_spec_cost_table_counts_its_cells() {
    // Spec 347 section 4: (font, string, advance, glyphs, cell pixels). The row of the full
    // content is the test above.
    let rows = [
        (2, "panelator 60 Hz", 120, 15, 1_920),
        (3, "panelator 60 Hz", 120, 15, 1_920),
        (4, "panelator 60 Hz", 120, 15, 960),
        (3, "Grüße, 東京 12:34", 136, 15, 2_176),
        (3, "東京駅 上り 3番線", 136, 10, 2_176),
    ];
    for (font, text, advance, glyphs, cells) in rows {
        // pn_init draws the string once and traps unless the advance is the table's.
        let w = Wat {
            version: 2,
            imports: r#"
  (import "panelator" "draw_text" (func $draw_text (param i32 i32 i32 i32 i32 i32) (result i32)))"#
                .into(),
            data: format!(r#"(data (i32.const 0) "{text}")"#),
            init: format!(
                "(if (i32.ne (call $draw_text (i32.const {font}) (i32.const 0) (i32.const 0) (i32.const 0) (i32.const {}) (i32.const -1)) (i32.const {advance})) (then unreachable))",
                text.len()
            ),
            ..Wat::default()
        };
        let mut i = Instance::new(
            &w.bytes(),
            Setup {
                width: 128,
                height: 16,
                ..Setup::minimal()
            },
        )
        .unwrap();
        i.init(0, 0).unwrap();
        let c = i.last_call();
        assert_eq!((c.glyphs, c.cells), (glyphs, cells), "font {font}: {text}");
    }
}
