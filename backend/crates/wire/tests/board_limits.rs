//! The wire's limits are the board's (spec 227 AC-4, ADR 0029): the firmware's two numbers equal the
//! crate's.

use std::fs;
use std::path::Path;

use panelator_wire::{
    ASSET_CHUNK_BYTES, BOARD_ASSET_BYTES, MAX_ASSET_BYTES, MAX_ASSET_FRAMES, MAX_HELD_ASSETS,
    MAX_MESSAGE_BYTES, MAX_PLACEMENTS,
};

fn read(relative: &str) -> String {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join(relative);
    fs::read_to_string(&path).unwrap_or_else(|e| panic!("{relative}: {e}"))
}

fn number(text: &str) -> Option<usize> {
    text.trim()
        .trim_end_matches(['U', 'u', 'L', 'l'])
        .parse()
        .ok()
}

#[test]
fn widget_host_placements_equal_the_wires() {
    let file = "../../../firmware/components/wasm/include/wh_host.h";
    let found = read(file)
        .lines()
        .find_map(|l| {
            let mut words = l.split_whitespace();
            (words.next() == Some("#define") && words.next() == Some("WH_MAX_PLACEMENTS"))
                .then(|| words.next().and_then(number))
        })
        .unwrap_or_else(|| panic!("{file}: no line defines WH_MAX_PLACEMENTS"))
        .unwrap_or_else(|| panic!("{file}: WH_MAX_PLACEMENTS is not a number"));
    assert_eq!(
        found, MAX_PLACEMENTS,
        "{file}: WH_MAX_PLACEMENTS is {found}, the wire's MAX_PLACEMENTS is {MAX_PLACEMENTS}"
    );
}

#[test]
fn relay_max_down_range_top_equals_the_wires() {
    let file = "../../../firmware/main/Kconfig.projbuild";
    let text = read(file);
    let mut in_block = false;
    let mut top = None;
    for line in text.lines() {
        let t = line.trim();
        if t.starts_with("config ") {
            in_block = t == "config PANELATOR_RELAY_MAX_DOWN";
        } else if in_block && t.starts_with("range ") {
            top = t.split_whitespace().nth(2).and_then(number);
            break;
        }
    }
    let found = top.unwrap_or_else(|| {
        panic!("{file}: no parsable `range` line in config PANELATOR_RELAY_MAX_DOWN")
    });
    assert_eq!(
        found, MAX_MESSAGE_BYTES,
        "{file}: the range top is {found}, the wire's MAX_MESSAGE_BYTES is {MAX_MESSAGE_BYTES}"
    );
}

#[test]
fn portable_asset_limits_equal_the_wires() {
    let file = "../../../firmware/components/panelator_core/include/pc_asset_store.h";
    let text = read(file);
    for (name, expected) in [
        ("PC_ASSET_MAX_BYTES", MAX_ASSET_BYTES),
        ("PC_ASSET_BUDGET_BYTES", BOARD_ASSET_BYTES),
        ("PC_ASSET_MAX_FRAMES", MAX_ASSET_FRAMES),
        ("PC_ASSET_MAX_HELD", MAX_HELD_ASSETS),
        ("PC_ASSET_CHUNK_BYTES", ASSET_CHUNK_BYTES),
    ] {
        let found = text
            .lines()
            .find_map(|line| {
                let mut words = line.split_whitespace();
                (words.next() == Some("#define") && words.next() == Some(name))
                    .then(|| words.next().and_then(number))
            })
            .unwrap_or_else(|| panic!("{file}: no line defines {name}"))
            .unwrap_or_else(|| panic!("{file}: {name} is not a number"));
        assert_eq!(found, expected, "{file}: {name} differs from the wire");
    }
}

#[test]
fn the_board_asset_budget_fits_the_storage_partition() {
    let file = "../../../firmware/partitions.csv";
    let text = read(file);
    let size = text
        .lines()
        .filter(|l| !l.trim_start().starts_with('#'))
        .find_map(|l| {
            let cols: Vec<&str> = l.split(',').map(str::trim).collect();
            (cols.first() == Some(&"storage")).then(|| cols.get(4).copied().unwrap_or(""))
        })
        .unwrap_or_else(|| panic!("{file}: no `storage` partition"));
    let bytes = if let Some(m) = size.strip_suffix(['M', 'm']) {
        m.parse::<usize>().map(|n| n * 1024 * 1024).ok()
    } else if let Some(k) = size.strip_suffix(['K', 'k']) {
        k.parse::<usize>().map(|n| n * 1024).ok()
    } else if let Some(hex) = size.strip_prefix("0x") {
        usize::from_str_radix(hex, 16).ok()
    } else {
        size.parse().ok()
    }
    .unwrap_or_else(|| panic!("{file}: the storage size {size:?} is not a number"));
    assert!(
        panelator_wire::BOARD_ASSET_BYTES + 524_288 <= bytes,
        "BOARD_ASSET_BYTES plus 524288 does not fit the {bytes}-byte storage partition"
    );
}
