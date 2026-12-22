//! `conf-motion`, a module of the conformance suite for ABI 0.2 (spec 347 AC-11). Rate 1. In
//! `pn_init` it sets the content's size, fills it navy, draws the config's `text` in Unifont at
//! (4, 1) in white and a one-pixel cyan border around the content, then asks for the config's
//! scroll and fades. The update at tick 60 asks for the config's second scroll and fades, where
//! given. Nothing is drawn after `pn_init`: all the motion is the host's. It is no product widget
//! and has no manifest.

#![cfg_attr(target_arch = "wasm32", no_std)]
#![forbid(unsafe_code)]

use panelator_widget::{Abi, Color, Font, Widget, config, draw, layer};

const NAVY: Color = Color(0x0B1F_3AFF);
const WHITE: Color = Color(0xFFFF_FFFF);
const CYAN: Color = Color(0x4FD8_FFFF);

/// The widget.
pub struct ConfMotion;

fn to_i32(v: i64) -> i32 {
    i32::try_from(v).unwrap_or(if v < 0 { i32::MIN } else { i32::MAX })
}

/// Asks for the scroll of member `key` and the fades of member `fade_key`, where they are given.
fn motion(doc: &[u8], scroll_key: &str, fade_key: &str) {
    let mut v = [0i64; 2];
    if config::ints(doc, scroll_key, &mut v) == Some(2) {
        layer::scroll(to_i32(v[0]), to_i32(v[1]));
    }
    let mut fades = [[0i64; 2]; 4];
    let count = config::pairs(doc, fade_key, &mut fades).unwrap_or(0);
    for [level, ticks] in &fades[..count] {
        let level = u8::try_from((*level).clamp(0, 255)).unwrap_or(255);
        layer::fade(level, u32::try_from(*ticks).unwrap_or(0));
    }
}

fn read(doc: &mut [u8; 256]) -> usize {
    config::read(&mut doc[..config::len().min(256)])
}

impl Widget for ConfMotion {
    const ABI: Abi = Abi::V0_2;
    const UPDATE_HZ: u8 = 1;
    const SIZE: (u16, u16) = (128, 18);

    fn init() -> Self {
        let mut doc = [0u8; 256];
        let n = read(&mut doc);
        let doc = &doc[..n];
        let (lw, lh) = layer::size();
        let mut size = [0i64; 2];
        let (mut w, mut h) = (lw, lh);
        if config::ints(doc, "content", &mut size) == Some(2)
            && layer::set_content_size(to_i32(size[0]), to_i32(size[1])).is_ok()
        {
            (w, h) = (to_i32(size[0]), to_i32(size[1]));
        }
        draw::fill(NAVY);
        let mut buf = [0u8; 96];
        if let Some(text) = config::str(doc, "text", &mut buf) {
            draw::text(Font::Unifont, 4, 1, text, WHITE);
        }
        draw::rect(0, 0, w, h, CYAN);
        motion(doc, "scroll", "fade");
        ConfMotion
    }

    fn update(&mut self, tick: u64) {
        if tick == 60 {
            let mut doc = [0u8; 256];
            let n = read(&mut doc);
            motion(&doc[..n], "scroll_at_60", "fade_at_60");
        }
    }
}

panelator_widget::widget!(ConfMotion);
