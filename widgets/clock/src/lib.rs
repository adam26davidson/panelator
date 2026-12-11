//! The built-in clock (spec 216): the time and, when asked, the date, in a configurable format
//! and timezone, for any layer from 25 by 8 to 128 by 32. Placement and colours:
//! `specs/216-first-builtin-widget/design/flow.md`.

#![cfg_attr(target_arch = "wasm32", no_std)]
#![forbid(unsafe_code)]

pub mod format;
pub mod layout;
pub mod settings;
pub mod zone;
#[rustfmt::skip]
pub mod zones;

use panelator_widget::{Color, Font, Widget, config, draw, layer, time};

use format::Text;
use layout::{Content, Placement};
use settings::{MAX_CONFIG, Settings, Timezone};

/// The time's colour.
pub const WHITE: Color = Color::WHITE;
/// The date's colour.
pub const AMBER: Color = Color(0xFFB0_00FF);
/// The ground's colour.
pub const BLACK: Color = Color::BLACK;

/// The texts a draw shows: the time and, when shown, the date.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Texts {
    /// The time.
    pub time: Text,
    /// The date, when the content shows it.
    pub date: Option<Text>,
}

/// The local offset in seconds at `unix_ms` for a timezone: the board's from the host, a zone's
/// from its rule (then the host's offset is not asked for).
fn offset(tz: Timezone, unix_ms: i64) -> i32 {
    match tz {
        Timezone::Board => time::utc_offset(),
        Timezone::Zone(_, rule) => zone::offset_at(rule, unix_ms.div_euclid(1000)),
    }
}

/// The texts of `content` at `unix_ms` with the local offset `offset_s`.
#[must_use]
pub fn texts(s: &Settings, content: Content, unix_ms: i64, offset_s: i32) -> Texts {
    let now = time::local(unix_ms, offset_s);
    Texts {
        time: format::time(&now, s.hour_format, content.seconds, content.marker),
        date: content.date.then(|| format::date(&now, s.date_format)),
    }
}

/// Whether an update draws: only when a text differs from the one last drawn (AC-8).
#[must_use]
pub fn needs_draw(last: Option<&Texts>, now: &Texts) -> bool {
    last != Some(now)
}

/// The widget.
pub struct Clock {
    settings: Settings,
    content: Content,
    placement: Placement,
    last: Option<Texts>,
}

impl Clock {
    fn tick(&mut self) {
        let now = time::now();
        let t = texts(
            &self.settings,
            self.content,
            now,
            offset(self.settings.timezone, now),
        );
        if needs_draw(self.last.as_ref(), &t) {
            self.draw(&t);
            self.last = Some(t);
        }
    }

    /// flow.md, "What a draw draws": clear, the ground, the time, the date.
    fn draw(&self, t: &Texts) {
        let p = &self.placement;
        draw::fill(Color::TRANSPARENT);
        let (gx, gy, gw, gh) = p.ground;
        draw::fill_rect(gx, gy, gw, gh, BLACK);
        draw::text(
            self.content.font,
            p.time.0,
            p.time.1,
            t.time.as_str(),
            WHITE,
        );
        if let (Some(date), Some((dx, dy))) = (t.date, p.date) {
            draw::text(Font::Spleen5x8, dx, dy, date.as_str(), AMBER);
        }
    }
}

impl Widget for Clock {
    const UPDATE_HZ: u8 = 1;
    const SIZE: (u16, u16) = (64, 32);

    fn init() -> Self {
        let settings = if config::len() > MAX_CONFIG {
            Settings::default()
        } else {
            let mut buf = [0u8; MAX_CONFIG];
            let n = config::read(&mut buf);
            Settings::parse(&buf[..n])
        };
        let (w, h) = layer::size();
        let content = layout::choose(&settings, w, h);
        let mut clock = Clock {
            settings,
            content,
            placement: layout::place(content, settings.hour_format, w, h),
            last: None,
        };
        clock.tick();
        clock
    }

    fn update(&mut self, _tick: u64) {
        self.tick();
    }
}

panelator_widget::widget!(Clock);

#[cfg(test)]
mod tests {
    use super::{Texts, needs_draw, texts};
    use crate::layout::choose;
    use crate::settings::Settings;

    #[test]
    fn an_update_with_unchanged_texts_draws_nothing() {
        let s = Settings::parse(br#"{"show_seconds":false}"#);
        let c = choose(&s, 64, 32);
        let first: Texts = texts(&s, c, 1_798_757_998_000, 3600);
        assert!(needs_draw(None, &first));
        // One second later: the same minute, so the same texts and no draw.
        let same = texts(&s, c, 1_798_757_999_000, 3600);
        assert_eq!(same, first);
        assert!(!needs_draw(Some(&first), &same));
        // The next minute draws.
        let next = texts(&s, c, 1_798_758_000_000, 3600);
        assert!(needs_draw(Some(&first), &next));
        // With seconds, every second draws.
        let s = Settings::default();
        let c = choose(&s, 64, 32);
        let a = texts(&s, c, 1_798_757_998_000, 3600);
        assert!(needs_draw(Some(&a), &texts(&s, c, 1_798_757_999_000, 3600)));
        assert!(!needs_draw(
            Some(&a),
            &texts(&s, c, 1_798_757_998_900, 3600)
        ));
    }
}
