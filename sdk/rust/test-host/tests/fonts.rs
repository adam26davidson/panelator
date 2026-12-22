//! The files of Unifont (font 3) and Unscii-8 (font 4): hashes, glyph counts, widths, bitmaps
//! (spec 347 AC-2 and AC-3).

use std::path::{Path, PathBuf};

use panelator_test_host::font::{self, Font, draw_text, text_width, unifont, unscii8};
use sha2::{Digest, Sha256};

fn fonts_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../conformance/fonts")
}

fn sha(name: &str) -> String {
    let bytes = std::fs::read(fonts_dir().join(name)).unwrap();
    Sha256::digest(&bytes)
        .iter()
        .fold(String::new(), |mut hex, b| {
            use std::fmt::Write;
            write!(hex, "{b:02x}").unwrap();
            hex
        })
}

#[test]
fn the_font_files_are_the_ones_the_spec_names() {
    assert_eq!(
        std::fs::metadata(fonts_dir().join("unifont-18.0.02.bdf.gz"))
            .unwrap()
            .len(),
        1_259_280
    );
    assert_eq!(
        sha("unifont-18.0.02.bdf.gz"),
        "3d73068bacf35522cd5f6d13bdc7491f933e320a7c04662162b61b05700085aa"
    );
    assert_eq!(
        sha("LICENSE-unifont"),
        "869692af094c57fb7258c57fe26820c759319603321d0ffeb278de3651763ded"
    );
    assert_eq!(
        std::fs::metadata(fonts_dir().join("unscii-8.hex"))
            .unwrap()
            .len(),
        73_409
    );
    assert_eq!(
        sha("unscii-8.hex"),
        "03094f7fbab7085cf6a6b624cee61e47e71ce5d0c2f308c2f4436afdc17f776c"
    );
    assert_eq!(
        sha("LICENSE-unscii"),
        "687095d7e32c466192a81c9b52ddeeaf99036fa2bc9ae4f818f1cb8b96096b3c"
    );
    let licence = std::fs::read_to_string(fonts_dir().join("LICENSE-unscii")).unwrap();
    let licence = licence.split_whitespace().collect::<Vec<_>>().join(" ");
    assert!(licence.contains(
        "You can consider it Public Domain (or CC-0) except for the files derived from or containing parts of Roman Czyborra's Unifont project (unifont.hex, hex2bdf.pl, unscii-16-full.*) which fall under GPL"
    ));
}

#[test]
fn unifont_has_57086_glyphs_without_a_gap_in_the_basic_multilingual_plane() {
    let f = unifont();
    assert_eq!(f.glyph_count(), 57_086);
    assert_eq!((f.height, f.ascent, f.box_width), (16, 14, 16));
    let have: std::collections::HashSet<u32> = f.code_points().collect();
    for c in (0..=0xD7FF).chain(0xF900..=0xFFFD) {
        assert!(have.contains(&c), "U+{c:04X}");
    }
    assert!(
        !have
            .iter()
            .any(|c| *c > 0xFFFD || (0xD800..0xF900).contains(c))
    );
}

#[test]
fn unifont_widths() {
    let f = unifont();
    assert_eq!(text_width(f, "Grüße, 東京 12:34".as_bytes()), 136);
    assert_eq!(text_width(f, "panelator 60 Hz".as_bytes()), 120);
    assert_eq!(text_width(f, "東京駅 上り 3番線".as_bytes()), 136);
    // no glyph: 16, drawing nothing; a byte that is not UTF-8 too
    assert_eq!(text_width(f, "\u{1F600}".as_bytes()), 16);
    assert_eq!(text_width(f, &[0xFF]), 16);
    let mut set = 0;
    assert_eq!(
        draw_text(f, 0, 0, "\u{1F600}".as_bytes(), |_, _| set += 1),
        16
    );
    assert_eq!(set, 0);
}

#[test]
fn unscii_has_3191_glyphs_and_the_widths_of_the_spec() {
    let f = unscii8();
    assert_eq!(f.glyph_count(), 3191);
    assert_eq!((f.height, f.box_width), (8, 8));
    assert_eq!(text_width(f, b"panelator 60 Hz"), 120);
    assert_eq!(
        text_width(f, "Grüße, 東京 12:34".as_bytes()),
        120,
        "the Han characters advance 8"
    );
    assert_eq!(text_width(f, &[0xC0]), 8, "a byte that is not well-formed");
}

/// The bitmap of a code point read independently from the file: rows of bits, top first.
fn hex_rows(code: u32) -> (usize, Vec<Vec<bool>>) {
    let text = std::fs::read_to_string(fonts_dir().join("unscii-8.hex")).unwrap();
    let line = text
        .lines()
        .find(|l| u32::from_str_radix(l.split(':').next().unwrap(), 16) == Ok(code))
        .unwrap();
    let bits = line.split(':').nth(1).unwrap();
    let width = bits.len() * 4 / 8;
    let digits = width / 4;
    let rows = (0..8)
        .map(|r| {
            let v = u32::from_str_radix(&bits[r * digits..(r + 1) * digits], 16).unwrap();
            (0..width)
                .map(|c| v & (1 << (width - 1 - c)) != 0)
                .collect()
        })
        .collect();
    (width, rows)
}

#[test]
fn unscii_glyphs_are_drawn_top_left_at_the_pen_in_both_widths() {
    let wide = std::fs::read_to_string(fonts_dir().join("unscii-8.hex"))
        .unwrap()
        .lines()
        .find(|l| l.len() == 5 + 1 + 32)
        .map(|l| u32::from_str_radix(&l[..5], 16).unwrap())
        .expect("the file has a glyph 16 wide");
    for code in [0x41, 0x2554, wide] {
        let ch = char::from_u32(code).unwrap();
        let (width, rows) = hex_rows(code);
        let mut got = std::collections::BTreeSet::new();
        let adv = draw_text(unscii8(), 5, 3, ch.to_string().as_bytes(), |x, y| {
            got.insert((x, y));
        });
        assert!(width == 8 || code == wide);
        assert_eq!(adv, i32::try_from(width).unwrap());
        let want: std::collections::BTreeSet<(i64, i64)> = rows
            .iter()
            .enumerate()
            .flat_map(|(r, row)| {
                row.iter()
                    .enumerate()
                    .filter(|(_, b)| **b)
                    .map(move |(c, _)| {
                        (5 + i64::try_from(c).unwrap(), 3 + i64::try_from(r).unwrap())
                    })
            })
            .collect();
        assert_eq!(got, want, "U+{code:04X}");
    }
}

#[test]
fn a_hex_line_that_is_not_well_formed_has_no_glyph() {
    let f = Font::parse_hex(
        "0041:0000000000000000\n0042:00\n0043:zz00000000000000\nnonsense\n0044:00000000000000000000000000000000\n",
    );
    assert_eq!(f.glyph_count(), 2);
    assert_eq!(text_width(&f, b"ABCD"), 8 + 8 + 8 + 16);
}

#[test]
fn unifont_is_parsed_at_most_once() {
    let before = font::unifont_parses();
    let a = std::ptr::from_ref::<Font>(unifont());
    let b = std::ptr::from_ref::<Font>(unifont());
    assert_eq!(a, b);
    assert!(font::unifont_parses() - before <= 1);
    assert_eq!(font::unifont_parses(), 1);
}
