//! The content's scroll and the layer's fade (the document's "The content, the scroll and the
//! fade"): the state a placement's calls leave and the position and level at any tick.

use crate::raster::Layer;

/// One axis of the scroll: speed `v` in pixels a second, position `p` at tick `t`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Axis {
    v: i64,
    p: i64,
    t: u64,
}

impl Axis {
    /// The position on an axis whose side is `c`, at `tick`.
    #[must_use]
    pub fn at(&self, c: usize, tick: u64) -> usize {
        let c = i128::try_from(c).unwrap_or(i128::MAX).max(1);
        let k = i128::from(tick.saturating_sub(self.t));
        let n = i128::from(self.v).abs() * k / 60;
        let p = i128::from(self.p) + i128::from(self.v.signum()) * n;
        usize::try_from(p.rem_euclid(c)).unwrap_or(0)
    }

    /// Sets the speed at `tick`; a speed already in force changes nothing.
    fn set(&mut self, v: i32, c: usize, tick: u64) {
        let v = i64::from(v.clamp(-4096, 4096));
        if v != self.v {
            self.p = i64::try_from(self.at(c, tick)).unwrap_or(0);
            self.t = tick;
            self.v = v;
        }
    }

    fn reset(&mut self, tick: u64) {
        *self = Axis {
            v: 0,
            p: 0,
            t: tick,
        };
    }
}

/// The fade: from `from` at tick `t` to `level` over `ticks`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Fade {
    from: i64,
    level: i64,
    ticks: i32,
    t: u64,
    called: bool,
}

impl Default for Fade {
    fn default() -> Fade {
        Fade {
            from: 255,
            level: 255,
            ticks: 0,
            t: 0,
            called: false,
        }
    }
}

impl Fade {
    /// The level at `tick`, 0 to 255.
    #[must_use]
    pub fn at(&self, tick: u64) -> u32 {
        let k = i128::from(tick.saturating_sub(self.t));
        let level = if self.ticks <= 0 || k >= i128::from(self.ticks) {
            i128::from(self.level)
        } else {
            i128::from(self.from)
                + (i128::from(self.level - self.from) * k) / i128::from(self.ticks)
        };
        u32::try_from(level.clamp(0, 255)).unwrap_or(255)
    }

    fn set(&mut self, level: i32, ticks: i32, tick: u64) {
        let level = i64::from(level.clamp(0, 255));
        if self.called && level == self.level && ticks == self.ticks {
            return;
        }
        *self = Fade {
            from: i64::from(self.at(tick)),
            level,
            ticks,
            t: tick,
            called: true,
        };
    }
}

/// A layer's motion: the two axes of the scroll and the fade.
#[derive(Clone, Copy, Debug, Default)]
pub struct Motion {
    x: Axis,
    y: Axis,
    fade: Fade,
}

impl Motion {
    /// The content's position at `tick` for a content of `cw` by `ch`.
    #[must_use]
    pub fn position(&self, cw: usize, ch: usize, tick: u64) -> (usize, usize) {
        (self.x.at(cw, tick), self.y.at(ch, tick))
    }

    /// The level at `tick`.
    #[must_use]
    pub fn level(&self, tick: u64) -> u32 {
        self.fade.at(tick)
    }

    /// `layer_content` succeeded at `tick`: position and speed are reset, the level is kept.
    pub fn reset_scroll(&mut self, tick: u64) {
        self.x.reset(tick);
        self.y.reset(tick);
    }

    /// `layer_scroll(vx, vy)` at `tick` on a content of `cw` by `ch`.
    pub fn scroll(&mut self, vx: i32, vy: i32, cw: usize, ch: usize, tick: u64) {
        self.x.set(vx, cw, tick);
        self.y.set(vy, ch, tick);
    }

    /// `layer_fade(level, ticks)` at `tick`.
    pub fn fade(&mut self, level: i32, ticks: i32, tick: u64) {
        self.fade.set(level, ticks, tick);
    }
}

/// The layer's window of `width` by `height` onto `content` at position `(px, py)`: pixel `(i, j)`
/// shows the content's `((i - px) mod cw, (j - py) mod ch)`.
#[must_use]
pub fn window(content: &Layer, width: usize, height: usize, (px, py): (usize, usize)) -> Layer {
    let mut out = Layer::new(width, height);
    for j in 0..height {
        let sy = (j + content.height - py) % content.height;
        for i in 0..width {
            let sx = (i + content.width - px) % content.width;
            out.pixels[j * width + i] = content.pixels[sy * content.width + sx];
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_scroll_of_the_document() {
        let mut m = Motion::default();
        m.scroll(-30, 0, 100, 10, 0);
        let xs: Vec<usize> = [0, 1, 2, 60].map(|t| m.position(100, 10, t).0).to_vec();
        assert_eq!(xs, [0, 0, 99, 70]);
    }

    #[test]
    fn one_axis_changes_and_the_other_keeps_its_anchor() {
        let mut m = Motion::default();
        m.scroll(30, 7, 1000, 1000, 0);
        m.scroll(-30, 7, 1000, 1000, 10);
        assert_eq!(m.position(1000, 1000, 18), (1, 2));
    }

    #[test]
    fn the_fade_values() {
        let mut m = Motion::default();
        m.fade(0, 45, 0);
        let v: Vec<u32> = [0, 1, 22, 44, 45, 900].map(|t| m.level(t)).to_vec();
        assert_eq!(v, [255, 250, 131, 6, 0, 0]);
    }
}
