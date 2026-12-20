//! The wire's limits are the board's (spec 227 AC-4, ADR 0029): the firmware's two numbers equal the
//! crate's.

use std::fs;
use std::path::Path;

use panelator_wire::{BOARD_ASSET_BYTES, MAX_MESSAGE_BYTES, MAX_PLACEMENTS};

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
fn a_boards_assets_fit_its_storage_partition() {
    let file = "../../../firmware/partitions.csv";
    let text = read(file);
    let size = text
        .lines()
        .map(|l| l.split(',').map(str::trim).collect::<Vec<_>>())
        .find(|columns| columns.first() == Some(&"storage"))
        .and_then(|columns| {
            let megabytes: u32 = columns.get(4)?.strip_suffix('M')?.parse().ok()?;
            Some(megabytes * 1024 * 1024)
        })
        .unwrap_or_else(|| panic!("{file}: no storage row with a size in M"));
    assert!(
        BOARD_ASSET_BYTES + 524_288 <= size,
        "{file}: the storage partition of {size} bytes does not hold {BOARD_ASSET_BYTES} and 524288"
    );
}
