//! What the clock draws at a layer size (spec 216 AC-3) and where it sits
//! (`specs/216-first-builtin-widget/design/flow.md`, "Where the block sits").

use panelator_widget::Font;

use crate::settings::{HourFormat, Settings};

/// The date line's width and height: ten cells of font 1.
const DATE_W: i32 = 50;
const DATE_H: i32 = 8;

/// The content of the block: the time's font and the parts shown.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[allow(
    clippy::struct_excessive_bools,
    reason = "each is one part of AC-3's contents that is shown or left out"
)]
pub struct Content {
    /// The time's font.
    pub font: Font,
    /// Whether the time shows seconds.
    pub seconds: bool,
    /// Whether a 12-hour time shows its `AM` or `PM` marker.
    pub marker: bool,
    /// Whether the date line is shown.
    pub date: bool,
}

/// A font's cell width and height.
#[must_use]
pub fn cell(font: Font) -> (i32, i32) {
    match font {
        Font::Spleen5x8 => (5, 8),
        Font::Spleen8x16 | Font::Unifont => (8, 16),
        Font::Unscii8 => (8, 8),
    }
}

impl Content {
    /// The number of characters of the time text.
    #[must_use]
    pub fn time_chars(self, hour_format: HourFormat) -> i32 {
        let marker = hour_format == HourFormat::H12 && self.marker;
        5 + if self.seconds { 3 } else { 0 } + if marker { 3 } else { 0 }
    }

    fn fits(self, hour_format: HourFormat, w: i32, h: i32) -> bool {
        let (cw, ch) = cell(self.font);
        let tw = self.time_chars(hour_format) * cw;
        if self.date {
            w >= tw && w >= DATE_W && h >= ch + DATE_H
        } else {
            w >= tw && h >= ch
        }
    }
}

/// The content drawn in a layer `w` by `h`: the first of AC-3's four contents that fits, each
/// tried with the time in font 2 and then in font 1; content 4 in font 1 when none fits.
#[must_use]
pub fn choose(s: &Settings, w: i32, h: i32) -> Content {
    let full = Content {
        font: Font::Spleen8x16,
        seconds: s.show_seconds,
        marker: true,
        date: s.show_date,
    };
    let no_date = Content {
        date: false,
        ..full
    };
    let no_seconds = Content {
        seconds: false,
        ..no_date
    };
    let no_marker = Content {
        marker: false,
        ..no_seconds
    };
    for c in [full, no_date, no_seconds, no_marker] {
        for font in [Font::Spleen8x16, Font::Spleen5x8] {
            let c = Content { font, ..c };
            if c.fits(s.hour_format, w, h) {
                return c;
            }
        }
    }
    Content {
        font: Font::Spleen5x8,
        ..no_marker
    }
}

/// Where the block's lines and its ground sit in the layer.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Placement {
    /// The block: x, y, width, height.
    pub block: (i32, i32, i32, i32),
    /// The time's first cell.
    pub time: (i32, i32),
    /// The date's first cell, when the date is shown.
    pub date: Option<(i32, i32)>,
    /// The ground rectangle, as drawn (the host clips it): x, y, width, height.
    pub ground: (i32, i32, i32, i32),
}

/// Places the block of `content` in a layer `w` by `h` (flow.md, "Where the block sits").
#[must_use]
pub fn place(content: Content, hour_format: HourFormat, w: i32, h: i32) -> Placement {
    let (cw, ch) = cell(content.font);
    let tw = content.time_chars(hour_format) * cw;
    let gap = if content.date && content.font == Font::Spleen5x8 {
        (h - 16).clamp(0, 2)
    } else {
        0
    };
    let (bw, bh) = if content.date {
        (tw.max(DATE_W), ch + gap + DATE_H)
    } else {
        (tw, ch)
    };
    // `div_euclid` rounds down also for a negative spare, and `max` keeps the block at 0 there.
    let bx = (w - bw + 1).div_euclid(2).max(0);
    let by = (h - bh).div_euclid(2).max(0);
    let tx = bx + (bw - tw + 1) / 2;
    let date = content
        .date
        .then(|| (bx + (bw - DATE_W + 1) / 2, by + ch + gap));
    Placement {
        block: (bx, by, bw, bh),
        time: (tx, by),
        date,
        ground: (bx - 1, by - 1, bw + 1, bh + 2),
    }
}

/// The part of a rectangle inside a layer `w` by `h`.
#[must_use]
pub fn clip(r: (i32, i32, i32, i32), w: i32, h: i32) -> (i32, i32, i32, i32) {
    let (x0, y0) = (r.0.max(0), r.1.max(0));
    let (x1, y1) = ((r.0 + r.2).min(w), (r.1 + r.3).min(h));
    (x0, y0, (x1 - x0).max(0), (y1 - y0).max(0))
}

#[cfg(test)]
mod tests {
    use super::{Content, choose, clip, place};
    use crate::settings::Settings;
    use panelator_widget::Font::{Spleen5x8 as F1, Spleen8x16 as F2};

    fn settings(doc: &str) -> Settings {
        Settings::parse(doc.as_bytes())
    }

    fn c(font: panelator_widget::Font, seconds: bool, marker: bool, date: bool) -> Content {
        Content {
            font,
            seconds,
            marker,
            date,
        }
    }

    #[test]
    fn the_table_of_ac_3() {
        let h12 = r#"{"hour_format":"12h"}"#;
        let rows = [
            ("{}", 64, 32, c(F2, true, true, true), 8),
            ("{}", 64, 16, c(F1, true, true, true), 8),
            ("{}", 25, 8, c(F1, false, true, false), 5),
            (h12, 64, 32, c(F1, true, true, true), 11),
            (
                r#"{"hour_format":"12h","show_seconds":false}"#,
                64,
                32,
                c(F2, false, true, true),
                8,
            ),
            (
                r#"{"hour_format":"12h","show_date":false}"#,
                88,
                16,
                c(F2, true, true, false),
                11,
            ),
            (h12, 25, 8, c(F1, false, false, false), 5),
            (
                r#"{"show_seconds":false,"show_date":false}"#,
                40,
                16,
                c(F2, false, true, false),
                5,
            ),
        ];
        for (doc, w, h, want, chars) in rows {
            let s = settings(doc);
            let got = choose(&s, w, h);
            assert_eq!(got, want, "{doc} at {w} by {h}");
            assert_eq!(got.time_chars(s.hour_format), chars, "{doc} at {w} by {h}");
        }
    }

    #[test]
    fn nothing_fits_below_25_by_8() {
        for (w, h) in [(24, 8), (25, 7), (20, 6), (0, 0), (-5, -5)] {
            assert_eq!(choose(&settings("{}"), w, h), c(F1, false, false, false));
            assert_eq!(
                choose(&settings(r#"{"hour_format":"12h"}"#), w, h),
                c(F1, false, false, false)
            );
        }
    }

    type Rect = (i32, i32, i32, i32);
    type Row = (
        &'static str,
        i32,
        i32,
        Rect,
        (i32, i32),
        Option<(i32, i32)>,
        Rect,
    );

    /// Every row of flow.md's table of applied positions: config, layer, block, time, date and
    /// the ground as the host clips it.
    #[test]
    fn the_applied_positions_of_flow_md() {
        let h12 = r#"{"hour_format":"12h"}"#;
        let h12_ns = r#"{"hour_format":"12h","show_seconds":false}"#;
        let full = |w, h| (0, 0, w, h);
        #[rustfmt::skip]
        let rows: [Row; 15] = [
            ("{}", 64, 32, (0, 4, 64, 24), (0, 4), Some((7, 20)), (0, 3, 64, 26)),
            (h12_ns, 64, 32, (0, 4, 64, 24), (0, 4), Some((7, 20)), (0, 3, 64, 26)),
            (h12, 64, 32, (5, 7, 55, 18), (5, 7), Some((8, 17)), (4, 6, 56, 20)),
            ("{}", 64, 24, (0, 0, 64, 24), (0, 0), Some((7, 16)), full(64, 24)),
            ("{}", 64, 16, (7, 0, 50, 16), (12, 0), Some((7, 8)), (6, 0, 51, 16)),
            ("{}", 64, 18, (7, 0, 50, 18), (12, 0), Some((7, 10)), (6, 0, 51, 18)),
            ("{}", 65, 17, (8, 0, 50, 17), (13, 0), Some((8, 9)), (7, 0, 51, 17)),
            ("{}", 25, 8, (0, 0, 25, 8), (0, 0), None, full(25, 8)),
            ("{}", 40, 8, (0, 0, 40, 8), (0, 0), None, full(40, 8)),
            (r#"{"hour_format":"12h","show_date":false}"#, 88, 16, (0, 0, 88, 16), (0, 0), None, full(88, 16)),
            (r#"{"show_seconds":false,"show_date":false}"#, 40, 16, (0, 0, 40, 16), (0, 0), None, full(40, 16)),
            (r#"{"show_seconds":false}"#, 50, 24, (0, 0, 50, 24), (5, 0), Some((0, 16)), full(50, 24)),
            ("{}", 128, 32, (32, 4, 64, 24), (32, 4), Some((39, 20)), (31, 3, 65, 26)),
            (h12, 128, 32, (20, 4, 88, 24), (20, 4), Some((39, 20)), (19, 3, 89, 26)),
            ("{}", 20, 6, (0, 0, 25, 8), (0, 0), None, full(20, 6)),
        ];
        for (doc, w, h, block, time, date, ground) in rows {
            let s = settings(doc);
            let p = place(choose(&s, w, h), s.hour_format, w, h);
            assert_eq!(p.block, block, "{doc} at {w} by {h}");
            assert_eq!(p.time, time, "{doc} at {w} by {h}");
            assert_eq!(p.date, date, "{doc} at {w} by {h}");
            assert_eq!(clip(p.ground, w, h), ground, "{doc} at {w} by {h}");
        }
    }

    #[test]
    fn where_a_block_fits_its_cells_lie_inside_the_layer() {
        let docs = [
            "{}",
            r#"{"hour_format":"12h"}"#,
            r#"{"hour_format":"12h","show_seconds":false}"#,
            r#"{"hour_format":"12h","show_date":false}"#,
            r#"{"show_seconds":false}"#,
            r#"{"show_date":false}"#,
            r#"{"show_seconds":false,"show_date":false}"#,
        ];
        for doc in docs {
            let s = settings(doc);
            for w in 25..=128 {
                for h in 8..=32 {
                    let content = choose(&s, w, h);
                    let p = place(content, s.hour_format, w, h);
                    let (bx, by, bw, bh) = p.block;
                    assert!(
                        bx >= 0 && by >= 0 && bx + bw <= w && by + bh <= h,
                        "{doc} at {w} by {h}: {:?}",
                        p.block
                    );
                    let (cw, ch) = super::cell(content.font);
                    let (tx, ty) = p.time;
                    assert!(tx >= bx && tx + content.time_chars(s.hour_format) * cw <= bx + bw);
                    assert!(ty + ch <= by + bh);
                    if let Some((dx, dy)) = p.date {
                        assert!(dx >= bx && dx + 50 <= bx + bw && dy + 8 <= by + bh);
                    }
                }
            }
        }
    }
}
