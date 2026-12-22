//! `conf-log`, a module of the conformance suite for ABI 0.3 (spec 374 AC-13, design in
//! `specs/374-abi-widget-storage-and-logs/design/flow.md`). Rate 60. With the config's `burst` it
//! calls `log::info` that many times in every update, with the text `<tick>.<i>`, and draws the
//! lines taken and dropped. With `probe` it instead writes seven lines in `pn_init` and draws how
//! many were taken. It is no product widget and has no manifest.

#![cfg_attr(target_arch = "wasm32", no_std)]
#![forbid(unsafe_code)]

use panelator_widget::log::{self, LogError};
use panelator_widget::{Abi, Color, Font, Widget, config, draw};

const CYAN: Color = Color(0x4FD8_FFFF);
const AMBER: Color = Color(0xFFB0_00FF);
const WHITE: Color = Color(0xFFFF_FFFF);

/// The widget.
pub struct ConfLog {
    probe: bool,
    burst: u32,
    taken: u32,
    dropped: u32,
}

/// The decimal text of `v` in `buf`.
#[must_use]
pub fn decimal(v: u64, buf: &mut [u8; 20]) -> &str {
    let mut at = buf.len();
    let mut n = v;
    loop {
        at -= 1;
        buf[at] = b'0' + u8::try_from(n % 10).unwrap_or(0);
        n /= 10;
        if n == 0 {
            break;
        }
    }
    core::str::from_utf8(&buf[at..]).unwrap_or("")
}

/// The text `<tick>.<i>` in `buf`.
#[must_use]
pub fn line_text(tick: u64, index: u32, buf: &mut [u8; 44]) -> &str {
    let (mut first, mut second) = ([0u8; 20], [0u8; 20]);
    let tick = decimal(tick, &mut first);
    let index = decimal(u64::from(index), &mut second);
    let n = tick.len() + 1 + index.len();
    buf[..tick.len()].copy_from_slice(tick.as_bytes());
    buf[tick.len()] = b'.';
    buf[tick.len() + 1..n].copy_from_slice(index.as_bytes());
    core::str::from_utf8(&buf[..n]).unwrap_or("")
}

/// The probe's third line: `0123456789` 25 times, `01234` and `é`, 257 bytes.
const PROBE_LONG: &str = "012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234é";

impl ConfLog {
    fn count(&mut self, r: Result<(), LogError>) {
        match r {
            Ok(()) => self.taken += 1,
            Err(LogError::Dropped) => self.dropped += 1,
            Err(LogError::Refused) => {}
        }
    }

    fn draw_numbers(&self, with_dropped: bool) {
        let mut b = [0u8; 20];
        draw::text(Font::Spleen8x16, 0, 0, "taken", WHITE);
        draw::text(
            Font::Spleen8x16,
            64,
            0,
            decimal(u64::from(self.taken), &mut b),
            CYAN,
        );
        if with_dropped {
            draw::text(Font::Spleen8x16, 0, 16, "dropped", WHITE);
            let mut b = [0u8; 20];
            draw::text(
                Font::Spleen8x16,
                64,
                16,
                decimal(u64::from(self.dropped), &mut b),
                AMBER,
            );
        }
    }
}

impl Widget for ConfLog {
    const ABI: Abi = Abi::V0_3;
    const UPDATE_HZ: u8 = 60;
    const SIZE: (u16, u16) = (128, 32);

    fn init() -> Self {
        let mut doc = [0u8; 64];
        let n = config::read(&mut doc[..config::len().min(64)]);
        let doc = &doc[..n];
        let probe = config::bool(doc, "probe") == Some(true);
        let burst = if probe {
            0
        } else {
            config::i64(doc, "burst")
                .and_then(|v| u32::try_from(v).ok())
                .unwrap_or(0)
        };
        let mut w = ConfLog {
            probe,
            burst,
            taken: 0,
            dropped: 0,
        };
        if probe {
            w.count(log::info(""));
            w.count(log::info("a\tb\nc"));
            w.count(log::info(PROBE_LONG));
            w.count(log::debug("debug"));
            w.count(log::info("info"));
            w.count(log::warn("warn"));
            w.count(log::error("error"));
            w.draw_numbers(false);
        }
        w
    }

    fn update(&mut self, tick: u64) {
        if self.probe {
            return;
        }
        for i in 0..self.burst {
            let mut b = [0u8; 44];
            let r = log::info(line_text(tick, i, &mut b));
            self.count(r);
        }
        draw::fill(Color(0));
        self.draw_numbers(true);
    }
}

panelator_widget::widget!(ConfLog);

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_line_text_is_tick_full_stop_index() {
        let mut b = [0u8; 44];
        assert_eq!(line_text(0, 0, &mut b), "0.0");
        assert_eq!(line_text(60, 3, &mut b), "60.3");
        assert_eq!(line_text(600, 0, &mut b), "600.0");
        let mut d = [0u8; 20];
        assert_eq!(decimal(2378, &mut d), "2378");
    }

    #[test]
    fn the_probe_text_is_257_bytes_ending_in_e_acute() {
        assert_eq!(PROBE_LONG.len(), 257);
        assert!(PROBE_LONG.starts_with("0123456789012345678901234"));
        assert!(PROBE_LONG.ends_with("01234é"));
        assert_eq!(
            PROBE_LONG.as_bytes()[..250],
            *"0123456789".repeat(25).as_bytes()
        );
    }
}
