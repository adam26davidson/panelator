//! The built-in image widget (spec 384): the still or the gif its config names, drawn with one
//! `draw_image` call per frame. The frames are the layer's size already (the backend cuts or
//! pads them by the fit), so the widget scales nothing. The no-image state:
//! `specs/384-builtin-image-widget/design/flow.md`.

#![cfg_attr(target_arch = "wasm32", no_std)]
#![forbid(unsafe_code)]

use panelator_widget::{Color, Widget, config, draw, image, layer};

/// The longest config the widget reads (AC-1).
pub const MAX_CONFIG: usize = 4096;
/// The longest asset name in bytes.
pub const MAX_NAME: usize = 64;
/// The most frames a gif has.
pub const MAX_FRAMES: usize = 512;
const MAX_FRAMES_I64: i64 = 512;
/// The shortest and longest frame delay in milliseconds.
pub const DELAY_RANGE: (i64, i64) = (20, 60_000);

/// What the widget reads from its config (AC-1).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Settings {
    name: [u8; MAX_NAME],
    name_len: usize,
    frames: u16,
    delays: [u16; MAX_FRAMES],
    delays_len: usize,
    period_ms: u64,
}

impl Settings {
    /// A widget without an image.
    #[must_use]
    pub const fn none() -> Self {
        Settings {
            name: [0; MAX_NAME],
            name_len: 0,
            frames: 1,
            delays: [0; MAX_FRAMES],
            delays_len: 0,
            period_ms: 0,
        }
    }

    /// Reads a config document. Never fails: what does not fit gives the fallback of AC-1.
    #[must_use]
    pub fn parse(doc: &[u8]) -> Self {
        let mut s = Self::none();
        if doc.len() > MAX_CONFIG {
            return s;
        }
        let Some(img) = config::object(doc, "image") else {
            return s;
        };
        let Some(name) = config::str(img, "name", &mut s.name) else {
            return s;
        };
        if name.is_empty() {
            return s;
        }
        s.name_len = name.len();
        if let Some(f) = config::i64(img, "frames")
            && (1..=MAX_FRAMES_I64).contains(&f)
        {
            s.frames = u16::try_from(f).unwrap_or(1);
        }
        let mut raw = [0i64; MAX_FRAMES];
        if let Some(n) = config::ints(img, "delays_ms", &mut raw)
            && (1..=usize::from(s.frames)).contains(&n)
            && raw[..n]
                .iter()
                .all(|d| (DELAY_RANGE.0..=DELAY_RANGE.1).contains(d))
        {
            for (to, from) in s.delays.iter_mut().zip(&raw[..n]) {
                *to = u16::try_from(*from).unwrap_or(0);
            }
            s.delays_len = n;
            s.period_ms = (0..usize::from(s.frames))
                .map(|i| u64::from(s.delays[i % n]))
                .sum();
        }
        s
    }

    /// The asset's name, when the widget has an image.
    #[must_use]
    pub fn name(&self) -> Option<&str> {
        if self.name_len == 0 {
            return None;
        }
        core::str::from_utf8(&self.name[..self.name_len]).ok()
    }

    /// The number of frames.
    #[must_use]
    pub fn frames(&self) -> u16 {
        self.frames
    }

    /// The delays as read; empty for a still.
    #[must_use]
    pub fn delays(&self) -> &[u16] {
        &self.delays[..self.delays_len]
    }

    /// Whether the image never changes: no usable delays, or one frame.
    #[must_use]
    pub fn is_still(&self) -> bool {
        self.delays_len == 0 || self.frames == 1
    }
}

/// The frame shown at `tick` (AC-2): a function of the tick alone.
#[must_use]
pub fn frame_at(s: &Settings, tick: u64) -> u16 {
    if s.is_still() {
        return 0;
    }
    let delay = |i: u16| u64::from(s.delays[usize::from(i) % s.delays_len]);
    // The period is computed once while reading the config, so an update walks the delays
    // only once. It is >= 20 for an animation. Widen before multiplying for every u64 tick.
    let e = u64::try_from(u128::from(tick) * 50 / 3 % u128::from(s.period_ms)).unwrap_or(0);
    let mut end = 0;
    for i in 0..s.frames {
        end += delay(i);
        if end > e {
            return i;
        }
    }
    0
}

/// The frame an update draws, if any (AC-3): the tick's frame when it differs from `last`.
#[must_use]
pub fn frame_to_draw(s: &Settings, last: Option<u16>, tick: u64) -> Option<u16> {
    s.name()?;
    let f = frame_at(s, tick);
    (last != Some(f)).then_some(f)
}

/// One call of the no-image state.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Op {
    /// `draw_fill` over the layer.
    Fill(Color),
    /// `draw_rect`, filled: x, y, w, h.
    FillRect(i32, i32, i32, i32, Color),
    /// `draw_rect`, outline.
    Rect(i32, i32, i32, i32, Color),
    /// `draw_line`: x0, y0, x1, y1.
    Line(i32, i32, i32, i32, Color),
    /// `draw_pixel`.
    Pixel(i32, i32, Color),
}

const WHITE: Color = Color::WHITE;
const BLACK: Color = Color::BLACK;
const AMBER: Color = Color(0xFFB0_00FF);

/// The calls of the no-image state for a `w` by `h` layer (flow.md, "What the widget draws"),
/// written to the front of `out`; returns the count.
pub fn no_image_ops(width: i32, height: i32, out: &mut [Op; 8]) -> usize {
    out[0] = Op::Fill(Color::TRANSPARENT);
    if width >= 18 && height >= 14 {
        large_mark((width - 16) / 2, (height - 12) / 2, out);
        8
    } else if width >= 8 && height >= 8 {
        small_mark((width - 8) / 2, (height - 8) / 2, out);
        6
    } else {
        1
    }
}

/// Calls 2 to 8 of the large mark at `(mx, my)`.
fn large_mark(mx: i32, my: i32, out: &mut [Op; 8]) {
    out[1] = Op::FillRect(mx - 1, my - 1, 18, 14, BLACK);
    out[2] = Op::Rect(mx, my, 16, 12, WHITE);
    out[3] = Op::Line(mx + 1, my + 10, mx + 5, my + 6, WHITE);
    out[4] = Op::Line(mx + 5, my + 6, mx + 8, my + 9, WHITE);
    out[5] = Op::Line(mx + 8, my + 9, mx + 10, my + 7, WHITE);
    out[6] = Op::Line(mx + 10, my + 7, mx + 13, my + 10, WHITE);
    out[7] = Op::FillRect(mx + 11, my + 2, 2, 2, AMBER);
}

/// Calls 2 to 6 of the small mark at `(mx, my)`.
fn small_mark(mx: i32, my: i32, out: &mut [Op; 8]) {
    out[1] = Op::FillRect(mx - 1, my - 1, 10, 10, BLACK);
    out[2] = Op::Rect(mx, my, 8, 8, WHITE);
    out[3] = Op::Line(mx + 1, my + 6, mx + 3, my + 4, WHITE);
    out[4] = Op::Line(mx + 3, my + 4, mx + 5, my + 6, WHITE);
    out[5] = Op::Pixel(mx + 5, my + 2, AMBER);
}

fn draw_no_image() {
    let (width, height) = layer::size();
    let mut ops = [Op::Fill(Color::TRANSPARENT); 8];
    let n = no_image_ops(width, height, &mut ops);
    for op in &ops[..n] {
        match *op {
            Op::Fill(col) => draw::fill(col),
            Op::FillRect(x0, y0, rw, rh, col) => draw::fill_rect(x0, y0, rw, rh, col),
            Op::Rect(x0, y0, rw, rh, col) => draw::rect(x0, y0, rw, rh, col),
            Op::Line(x0, y0, x1, y1, col) => draw::line(x0, y0, x1, y1, col),
            Op::Pixel(x0, y0, col) => draw::pixel(x0, y0, col),
        }
    }
}

/// The widget.
pub struct Image {
    settings: Settings,
    last: Option<u16>,
}

impl Image {
    fn draw(&mut self, frame: u16) {
        let drawn = self
            .settings
            .name()
            .is_some_and(|name| image::blit(name, i32::from(frame), 0, 0).is_ok());
        if !drawn {
            draw_no_image();
        }
        self.last = Some(frame);
    }
}

impl Widget for Image {
    const UPDATE_HZ: u8 = 30;
    const SIZE: (u16, u16) = (64, 32);

    fn init() -> Self {
        let settings = if config::len() > MAX_CONFIG {
            Settings::none()
        } else {
            let mut buf = [0u8; MAX_CONFIG];
            let n = config::read(&mut buf);
            Settings::parse(&buf[..n])
        };
        let mut w = Image {
            settings,
            last: None,
        };
        w.draw(0);
        w
    }

    fn update(&mut self, tick: u64) {
        if let Some(f) = frame_to_draw(&self.settings, self.last, tick) {
            self.draw(f);
        }
    }
}

panelator_widget::widget!(Image);

#[cfg(test)]
mod tests {
    use super::*;

    fn cfg(image: &str) -> Settings {
        Settings::parse(format!(r#"{{"image":{image}}}"#).as_bytes())
    }

    #[test]
    fn name_rows() {
        assert_eq!(cfg(r#"{"name":"a"}"#).name(), Some("a"));
        let long = "x".repeat(64);
        assert_eq!(
            cfg(&format!(r#"{{"name":"{long}"}}"#)).name(),
            Some(long.as_str())
        );
        let too = "x".repeat(65);
        assert_eq!(cfg(&format!(r#"{{"name":"{too}"}}"#)).name(), None);
        assert_eq!(cfg(r#"{"name":""}"#).name(), None);
        assert_eq!(cfg(r#"{"name":5}"#).name(), None);
    }

    #[test]
    fn frames_rows() {
        let f = |n: &str| cfg(&format!(r#"{{"name":"a","frames":{n}}}"#)).frames();
        assert_eq!(
            (f("1"), f("512"), f("513"), f("0"), f("-3"), f("2.5")),
            (1, 512, 1, 1, 1, 1)
        );
        assert_eq!(cfg(r#"{"name":"a"}"#).frames(), 1);
        assert_eq!(cfg(r#"{"name":"a","frames":"3"}"#).frames(), 1);
    }

    #[test]
    fn delays_rows() {
        let d = |frames: u32, list: &str| {
            cfg(&format!(
                r#"{{"name":"a","frames":{frames},"delays_ms":{list}}}"#
            ))
        };
        assert_eq!(d(3, "[100, 200]").delays(), &[100, 200]);
        assert_eq!(d(3, "[20,60000,20]").delays(), &[20, 60000, 20]);
        for bad in [
            "[]",
            "[19]",
            "[60001]",
            "[1,2,3,4]",
            "[20.5]",
            "\"x\"",
            "[20,\"a\"]",
        ] {
            let s = d(3, bad);
            assert!(s.delays().is_empty() && s.is_still(), "{bad}");
            assert_eq!(s.name(), Some("a"));
        }
        let all = format!("[{}]", vec!["20"; 512].join(","));
        assert_eq!(d(512, &all).delays().len(), 512);
        assert!(d(511, &all).delays().is_empty());
        assert_eq!(cfg(r#"{"name":"a"}"#).delays().len(), 0);
    }

    #[test]
    fn no_image_cases() {
        let none = Settings::none();
        for doc in [
            &b"{}"[..],
            b"",
            b"[]",
            b"{\"image\":5}",
            b"{\"image\":[]}",
            b"{\"image\":{}}",
            br#"{"image":{"asset":"6f1c1c2e-5a0b-4f0e-9d52-0c7a4f7f2b11","fit":"cover"}}"#,
            b"{\"image\":{\"name\":\"a\"",
            b"\xff\xfe",
        ] {
            assert_eq!(Settings::parse(doc).name(), none.name(), "{doc:?}");
        }
        let mut big = br#"{"image":{"name":"a"},"pad":""#.to_vec();
        big.resize(MAX_CONFIG, b'x');
        big.extend_from_slice(b"\"}");
        assert!(big.len() > MAX_CONFIG);
        assert_eq!(Settings::parse(&big).name(), None);
    }

    fn gif(frames: u32, d: &str) -> Settings {
        cfg(&format!(
            r#"{{"name":"a","frames":{frames},"delays_ms":{d}}}"#
        ))
    }

    #[test]
    fn frame_table() {
        let a = gif(3, "[100,200]");
        for (t, f) in [
            (0, 0),
            (4, 0),
            (6, 1),
            (16, 1),
            (18, 2),
            (22, 2),
            (24, 0),
            (30, 1),
        ] {
            assert_eq!(frame_at(&a, t), f, "tick {t}");
        }
        let b = gif(5, "[20]");
        for (t, f) in [(0, 0), (2, 1), (4, 3), (6, 0), (8, 1)] {
            assert_eq!(frame_at(&b, t), f, "tick {t}");
        }
        let c = gif(2, "[60000]");
        for (t, f) in [(0, 0), (3598, 0), (3600, 1), (7200, 0)] {
            assert_eq!(frame_at(&c, t), f, "tick {t}");
        }
        let d = gif(1, "[]");
        assert!((0..100).all(|t| frame_at(&d, t) == 0));
        assert_eq!(frame_at(&Settings::none(), 9), 0);
    }

    #[test]
    fn no_overflow_at_big_ticks() {
        let a = gif(3, "[100,200]");
        assert_eq!(frame_at(&a, 1 << 53), 1);
        assert_eq!(frame_at(&a, u64::MAX), 1);
    }

    #[test]
    fn updates_draw_only_a_changed_frame() {
        let still = cfg(r#"{"name":"a","frames":1,"delays_ms":[]}"#);
        assert!((0..500).all(|t| frame_to_draw(&still, Some(0), t).is_none()));
        let none = Settings::none();
        assert!((0..500).all(|t| frame_to_draw(&none, Some(0), t).is_none()));
        let a = gif(3, "[100,200]");
        let mut last = Some(0);
        for (t, expected) in [
            (0, None),
            (4, None),
            (6, Some(1)),
            (16, None),
            (18, Some(2)),
            (22, None),
            (24, Some(0)),
            (30, Some(1)),
        ] {
            let drawn = frame_to_draw(&a, last, t);
            assert_eq!(drawn, expected, "tick {t}");
            if drawn.is_some() {
                last = drawn;
            }
        }
        let b = gif(5, "[20]");
        // Updates come every second tick at 30 Hz: frames 2 and 4 are never drawn.
        let mut last = Some(0);
        let mut drawn = [None; 5];
        for (i, t) in [0u64, 2, 4, 6, 8].into_iter().enumerate() {
            let r = frame_to_draw(&b, last, t);
            if r.is_some() {
                last = r;
            }
            drawn[i] = r;
        }
        assert_eq!(drawn, [None, Some(1), Some(3), Some(0), Some(1)]);
    }

    fn ops(w: i32, h: i32) -> Vec<Op> {
        let mut o = [Op::Fill(Color::TRANSPARENT); 8];
        let n = no_image_ops(w, h, &mut o);
        o[..n].to_vec()
    }

    #[test]
    fn no_image_rule() {
        let l = ops(64, 32);
        assert_eq!(l.len(), 8);
        assert_eq!(l[1], Op::FillRect(23, 9, 18, 14, BLACK));
        assert_eq!(l[2], Op::Rect(24, 10, 16, 12, WHITE));
        assert_eq!(l[7], Op::FillRect(35, 12, 2, 2, AMBER));
        let s = ops(8, 8);
        assert_eq!(s.len(), 6);
        assert_eq!(s[1], Op::FillRect(-1, -1, 10, 10, BLACK));
        assert_eq!(s[5], Op::Pixel(5, 2, AMBER));
        assert_eq!(ops(18, 14)[2], Op::Rect(1, 1, 16, 12, WHITE));
        assert_eq!(ops(17, 14).len(), 6);
        assert_eq!(ops(18, 13)[2], Op::Rect(5, 2, 8, 8, WHITE));
        assert_eq!(ops(32, 8)[2], Op::Rect(12, 0, 8, 8, WHITE));
        assert_eq!(ops(4096, 4096)[2], Op::Rect(2040, 2042, 16, 12, WHITE));
        assert_eq!(ops(7, 8), vec![Op::Fill(Color::TRANSPARENT)]);
        for (w, h) in [(64, 32), (8, 8), (9, 9), (200, 100)] {
            assert_eq!(ops(w, h)[0], Op::Fill(Color::TRANSPARENT));
        }
    }
}
