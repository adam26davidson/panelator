//! `conf-text`, a module of the conformance suite for ABI 0.2 (spec 347 AC-11). Rate 0: its one
//! update, at tick 0, draws the config's `text` in the font of id `font` at (0, 0) in white, then
//! a one-pixel amber line of the font's height at the returned advance. `pn_init` draws nothing.
//! It is no product widget and has no manifest.

#![cfg_attr(target_arch = "wasm32", no_std)]
#![forbid(unsafe_code)]

use panelator_widget::{Abi, Color, Font, Widget, config, draw};

const WHITE: Color = Color(0xFFFF_FFFF);
const AMBER: Color = Color(0xFFB0_00FF);

/// The widget.
pub struct ConfText;

impl Widget for ConfText {
    const ABI: Abi = Abi::V0_2;
    const UPDATE_HZ: u8 = 0;
    const SIZE: (u16, u16) = (128, 16);

    fn init() -> Self {
        ConfText
    }

    fn update(&mut self, _tick: u64) {
        let mut doc = [0u8; 256];
        let n = config::read(&mut doc[..config::len().min(256)]);
        let doc = &doc[..n];
        let mut buf = [0u8; 96];
        let (Some(text), Some(font)) = (
            config::str(doc, "text", &mut buf),
            config::i64(doc, "font")
                .and_then(|id| i32::try_from(id).ok())
                .and_then(Font::from_id),
        ) else {
            return;
        };
        let advance = draw::text(font, 0, 0, text, WHITE);
        if advance >= 0 {
            draw::line(advance, 0, advance, font.height() - 1, AMBER);
        }
    }
}

panelator_widget::widget!(ConfText);
