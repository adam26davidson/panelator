//! `conf-store`, a module of the conformance suite for ABI 0.3 (spec 374 AC-13, design in
//! `specs/374-abi-widget-storage-and-logs/design/flow.md`). Rate 0. In `pn_init` it carries out
//! the config's `ops` in order and draws each result in the next cell of a grid of 24 by 10
//! pixels, in font 1: a result of 0 or more in cyan, a negative one in amber, and the bytes a
//! `get` copied in white after the number. `pn_update` draws nothing. It is no product widget and
//! has no manifest.

#![cfg_attr(target_arch = "wasm32", no_std)]
#![forbid(unsafe_code)]

use panelator_widget::store::{self, StoreError};
use panelator_widget::{Abi, Color, Font, Widget, config, draw, layer, text};

const CYAN: Color = Color(0x4FD8_FFFF);
const AMBER: Color = Color(0xFFB0_00FF);
const WHITE: Color = Color(0xFFFF_FFFF);

/// The width and height of a grid cell.
const CELL: (i32, i32) = (24, 10);

/// The most bytes of config the module reads, and so the size of the buffers its strings,
/// values and copied bytes use: a string member cannot be longer than the document it is in.
const DOC: usize = 2048;

/// The widget.
pub struct ConfStore;

/// The grid's cursor (flow.md, "The grid").
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Cursor {
    /// Columns of the grid.
    pub columns: i32,
    /// The cursor's column; at `columns` or more it is past the row's end.
    pub col: i32,
    /// The cursor's row.
    pub row: i32,
}

impl Cursor {
    /// A cursor at column 0 of row 0 of a layer `width` pixels wide.
    #[must_use]
    pub fn new(width: i32) -> Cursor {
        Cursor {
            columns: (width / CELL.0).max(1),
            col: 0,
            row: 0,
        }
    }

    fn next_row(&mut self) {
        self.col = 0;
        self.row += 1;
    }

    /// Places one op's result and `n` cells of text: the cell of the number and, with `n > 0`,
    /// the cell of the text, each as `(column, row)`.
    pub fn place(&mut self, n: i32) -> ((i32, i32), Option<(i32, i32)>) {
        if self.col != 0 && self.columns - self.col < 1 + n {
            self.next_row();
        }
        let number = (self.col, self.row);
        self.col += 1;
        if n == 0 {
            return (number, None);
        }
        if self.col != 0 && self.columns - self.col < n {
            self.next_row();
        }
        let at = (self.col, self.row);
        self.col += n;
        (number, Some(at))
    }
}

/// The decimal text of `v` in `buf`.
#[must_use]
pub fn decimal(v: i32, buf: &mut [u8; 12]) -> &str {
    let mut at = buf.len();
    let mut n = i64::from(v).unsigned_abs();
    loop {
        at -= 1;
        buf[at] = b'0' + u8::try_from(n % 10).unwrap_or(0);
        n /= 10;
        if n == 0 {
            break;
        }
    }
    if v < 0 {
        at -= 1;
        buf[at] = b'-';
    }
    core::str::from_utf8(&buf[at..]).unwrap_or("")
}

/// The objects of the `ops` array of a canonical config `{"ops":[{...},{...}]}`, one at a time:
/// the slice of the next object at or after `from`, and the index after it. Strings and their
/// escapes are respected; an object that is cut off ends the walk.
#[must_use]
pub fn next_op(doc: &[u8], from: usize) -> Option<(&[u8], usize)> {
    const HEAD: &[u8] = br#"{"ops":["#;
    let from = if from == 0 {
        if !doc.starts_with(HEAD) {
            return None;
        }
        HEAD.len()
    } else {
        from
    };
    let mut i = from;
    while *doc.get(i)? != b'{' {
        if doc[i] == b']' {
            return None;
        }
        i += 1;
    }
    let start = i;
    let (mut in_str, mut esc) = (false, false);
    while let Some(&c) = doc.get(i) {
        i += 1;
        if in_str {
            match (esc, c) {
                (true, _) => esc = false,
                (false, b'\\') => esc = true,
                (false, b'"') => in_str = false,
                _ => {}
            }
        } else if c == b'"' {
            in_str = true;
        } else if c == b'}' {
            return Some((&doc[start..i], i));
        }
    }
    None
}

/// The `i32` a store call returned: its length, 0 or the code of its error.
fn code<T>(r: Result<T, StoreError>, ok: impl FnOnce(T) -> usize) -> i32 {
    match r {
        Ok(v) => i32::try_from(ok(v)).unwrap_or(i32::MAX),
        Err(StoreError::Missing) => -1,
        Err(StoreError::Key) => -2,
        Err(StoreError::TooLong) => -3,
        Err(StoreError::Full) => -4,
    }
}

fn number(cell: (i32, i32), v: i32) {
    let mut b = [0u8; 12];
    let color = if v < 0 { AMBER } else { CYAN };
    draw::text(
        Font::Spleen5x8,
        CELL.0 * cell.0,
        CELL.1 * cell.1,
        decimal(v, &mut b),
        color,
    );
}

fn small(doc: &[u8], key: &str, max: i64) -> Option<usize> {
    config::i64(doc, key)
        .filter(|v| (0..=max).contains(v))
        .and_then(|v| usize::try_from(v).ok())
}

impl Widget for ConfStore {
    const ABI: Abi = Abi::V0_3;
    const UPDATE_HZ: u8 = 0;
    const SIZE: (u16, u16) = (128, 64);

    fn init() -> Self {
        let mut doc = [0u8; DOC];
        let n = config::read(&mut doc[..config::len().min(DOC)]);
        let doc = &doc[..n];
        let mut cursor = Cursor::new(layer::size().0);
        // A config is at most `DOC` bytes, so no string of it, unescaped, is longer than this.
        let mut keys = [0u8; DOC];
        let mut scratch = [0u8; DOC];
        let mut at = 0;
        while let Some((op, next)) = next_op(doc, at) {
            at = next;
            run_op(op, &mut cursor, &mut keys, &mut scratch);
        }
        ConfStore
    }

    fn update(&mut self, _tick: u64) {}
}

/// What one op did: the `i32` to draw and the bytes a `get` copied (the front of the scratch).
#[derive(Debug, PartialEq, Eq)]
struct Done {
    result: i32,
    copied: usize,
}

/// Carries out one op against the store. `None` when the op is not one this module can read: no
/// `op` member, no `key`, a `set` with neither `text` nor `len` and `byte`, a `get` without `cap`.
/// A string longer than the other buffers is not such a case: `kb` and `sb` hold any string of a
/// config, so a long key or text reaches the host, which refuses it.
fn exec(op: &[u8], kb: &mut [u8], sb: &mut [u8]) -> Option<Done> {
    let mut ob = [0u8; 8];
    let kind = config::str(op, "op", &mut ob)?;
    if kind == "fill" {
        let mut ok = 0;
        for i in 0..small(op, "count", 100).unwrap_or(0) {
            let key = [
                b'k',
                b'0' + u8::try_from(i / 10).unwrap_or(0),
                b'0' + u8::try_from(i % 10).unwrap_or(0),
            ];
            if let Ok(key) = core::str::from_utf8(&key)
                && store::set(key, &[]).is_ok()
            {
                ok += 1;
            }
        }
        return Some(Done {
            result: ok,
            copied: 0,
        });
    }
    let key = config::str(op, "key", kb)?;
    match kind {
        "set" => {
            let r = if let Some(t) = config::str(op, "text", sb) {
                store::set(key, t.as_bytes())
            } else {
                let (Some(len), Some(byte)) = (small(op, "len", 2048), small(op, "byte", 255))
                else {
                    return None;
                };
                let value = &mut sb[..len];
                value.fill(u8::try_from(byte).unwrap_or(0));
                store::set(key, value)
            };
            Some(Done {
                result: code(r, |()| 0),
                copied: 0,
            })
        }
        "delete" => Some(Done {
            result: code(store::delete(key), |()| 0),
            copied: 0,
        }),
        "get" => {
            let cap = small(op, "cap", 1024)?;
            let result = code(store::get(key, &mut sb[..cap]), |n| n);
            Some(Done {
                result,
                copied: usize::try_from(result).map_or(0, |n| n.min(cap)),
            })
        }
        _ => None,
    }
}

fn run_op(op: &[u8], cursor: &mut Cursor, kb: &mut [u8], sb: &mut [u8]) {
    let Some(done) = exec(op, kb, sb) else {
        return;
    };
    let shown = core::str::from_utf8(&sb[..done.copied])
        .ok()
        .filter(|t| !t.is_empty());
    let cells = shown.map_or(0, |t| {
        let w = text::width(Font::Spleen5x8, t).max(0);
        (w + CELL.0 - 1) / CELL.0
    });
    let (cell, at) = cursor.place(cells.min(cursor.columns));
    number(cell, done.result);
    if let (Some(t), Some(at)) = (shown, at) {
        draw::text(Font::Spleen5x8, CELL.0 * at.0, CELL.1 * at.1, t, WHITE);
    }
}

panelator_widget::widget!(ConfStore);

#[cfg(test)]
mod tests {
    use super::*;

    type Placed = ((i32, i32), Option<(i32, i32)>);

    fn cells(columns: i32, ns: &[i32]) -> Vec<Placed> {
        let mut c = Cursor {
            columns,
            col: 0,
            row: 0,
        };
        ns.iter().map(|&n| c.place(n)).collect()
    }

    #[test]
    fn the_first_placement_of_conf_store_full_lands_where_flow_md_says() {
        // get kept (4 cells of text), then 12 results of one cell each
        let mut ns = vec![4];
        ns.extend([0; 12]);
        let got = cells(4, &ns);
        assert_eq!(got[0], ((0, 0), Some((0, 1))));
        assert_eq!(got[1].0, (0, 2));
        assert_eq!(got[4].0, (3, 2));
        assert_eq!(got[5].0, (0, 3));
        assert_eq!(got[12].0, (3, 4));
    }

    #[test]
    fn the_second_placement_has_one_column() {
        let got = cells(1, &[0; 6]);
        let rows: Vec<i32> = got.iter().map(|g| g.0.1).collect();
        assert_eq!(rows, [0, 1, 2, 3, 4, 5]);
    }

    #[test]
    fn conf_store_oversize_leaves_cell_4_2_empty() {
        let mut ns = vec![0; 12];
        ns.extend([1, 2, 0]);
        let got = cells(5, &ns);
        assert_eq!(got[11].0, (1, 2));
        assert_eq!(got[12], ((2, 2), Some((3, 2))));
        assert_eq!(got[13], ((0, 3), Some((1, 3))));
        assert_eq!(got[14].0, (3, 3));
        assert_eq!(got[5].0, (0, 1));
    }

    #[test]
    fn numbers_are_decimal() {
        let mut b = [0u8; 12];
        assert_eq!(decimal(0, &mut b), "0");
        assert_eq!(decimal(-4, &mut b), "-4");
        assert_eq!(decimal(1024, &mut b), "1024");
        assert_eq!(decimal(i32::MIN, &mut b), "-2147483648");
    }

    #[test]
    fn the_scanner_yields_each_op_with_strings_respected() {
        let doc = br#"{"ops":[{"cap":32,"key":"kept","op":"get"},{"key":"a}\"b","op":"delete"},{"count":64,"op":"fill"}]}"#;
        let mut at = 0;
        let mut ops = vec![];
        while let Some((op, next)) = next_op(doc, at) {
            ops.push(std::str::from_utf8(op).unwrap().to_string());
            at = next;
        }
        assert_eq!(ops.len(), 3);
        assert_eq!(ops[1], r#"{"key":"a}\"b","op":"delete"}"#);
        assert_eq!(ops[2], r#"{"count":64,"op":"fill"}"#);
        assert!(next_op(b"{}", 0).is_none());
        assert!(next_op(br#"{"ops":[]}"#, 0).is_none());
        assert!(next_op(br#"{"ops":[{"op":"get""#, 0).is_none());
    }

    fn run(op: &str) -> Option<Done> {
        let (mut kb, mut sb) = ([0u8; DOC], [0u8; DOC]);
        exec(op.as_bytes(), &mut kb, &mut sb)
    }

    #[test]
    fn long_texts_and_keys_reach_the_host() {
        panelator_widget::store::clear_host_store();
        let t65 = "x".repeat(65);
        let set = format!(r#"{{"key":"k","op":"set","text":"{t65}"}}"#);
        assert_eq!(
            run(&set),
            Some(Done {
                result: 0,
                copied: 0
            })
        );
        let get = r#"{"cap":0,"key":"k","op":"get"}"#;
        assert_eq!(
            run(get),
            Some(Done {
                result: 65,
                copied: 0
            })
        );
        // a text over the value cap is refused by the host, not skipped
        let t1025 = "y".repeat(1025);
        let set = format!(r#"{{"key":"big","op":"set","text":"{t1025}"}}"#);
        assert_eq!(run(&set).map(|d| d.result), Some(-3));
        // a 65-byte key reaches the host and is refused as not valid
        let k65 = "z".repeat(65);
        let set = format!(r#"{{"key":"{k65}","op":"set","text":"v"}}"#);
        assert_eq!(run(&set).map(|d| d.result), Some(-2));
    }

    #[test]
    fn an_absent_text_falls_back_to_len_and_byte_and_neither_is_skipped() {
        panelator_widget::store::clear_host_store();
        let set = r#"{"byte":97,"key":"a","len":70,"op":"set"}"#;
        assert_eq!(run(set).map(|d| d.result), Some(0));
        assert_eq!(
            run(r#"{"cap":0,"key":"a","op":"get"}"#).map(|d| d.result),
            Some(70)
        );
        assert_eq!(run(r#"{"key":"b","op":"set"}"#), None);
    }
}
