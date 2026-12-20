//! The frames at a size and fit (spec 349 AC-11).

use image::imageops::{self, FilterType};
use image::{Rgb, RgbImage, RgbaImage};

use crate::decode::{Invalid, frames};

/// How a picture is fitted to a size.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Fit {
    /// The whole picture, centred, the rest black.
    Contain,
    /// The centred part of the picture that fills the size.
    Cover,
    /// The picture stretched to the size.
    Stretch,
}

/// What to transcode to.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Target {
    /// The width of a frame, at least 1.
    pub width: u16,
    /// The height of a frame, at least 1.
    pub height: u16,
    /// How the picture is fitted.
    pub fit: Fit,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Rect {
    x: u32,
    y: u32,
    w: u32,
    h: u32,
}

/// `a * b / c`, rounded half up and held within `1..=max`.
fn scaled(a: u32, b: u32, c: u32, max: u32) -> u32 {
    let (a, b, c) = (u64::from(a), u64::from(b), u64::from(c));
    u32::try_from((2 * a * b + c) / (2 * c))
        .unwrap_or(max)
        .clamp(1, max)
}

/// The part of a `w` by `h` picture that is drawn, and where on a `tw` by `th` frame.
fn geometry(w: u32, h: u32, tw: u32, th: u32, fit: Fit) -> (Rect, Rect) {
    let whole = Rect { x: 0, y: 0, w, h };
    let full = Rect {
        x: 0,
        y: 0,
        w: tw,
        h: th,
    };
    // Whether tw / w <= th / h: the width is the tighter side.
    let (by_width, by_height) = (u64::from(tw) * u64::from(h), u64::from(th) * u64::from(w));
    match fit {
        Fit::Stretch => (whole, full),
        Fit::Contain => {
            let (dw, dh) = if by_width <= by_height {
                (tw, scaled(h, tw, w, th))
            } else {
                (scaled(w, th, h, tw), th)
            };
            let at = Rect {
                x: (tw - dw) / 2,
                y: (th - dh) / 2,
                w: dw,
                h: dh,
            };
            (whole, at)
        }
        Fit::Cover => {
            let (cw, ch) = if by_width >= by_height {
                (w, scaled(th, w, tw, h))
            } else {
                (scaled(tw, h, th, w), h)
            };
            let part = Rect {
                x: (w - cw) / 2,
                y: (h - ch) / 2,
                w: cw,
                h: ch,
            };
            (part, full)
        }
    }
}

/// The picture over black.
fn flatten(picture: &RgbaImage) -> RgbImage {
    RgbImage::from_fn(picture.width(), picture.height(), |x, y| {
        let [r, g, b, a] = picture.get_pixel(x, y).0;
        let over = |c: u8| {
            u8::try_from((u16::from(c) * u16::from(a) + 127) / 255).unwrap_or(u8::MAX)
        };
        Rgb([over(r), over(g), over(b)])
    })
}

fn draw(picture: &RgbImage, target: Target, out: &mut Vec<u8>) {
    let (tw, th) = (u32::from(target.width), u32::from(target.height));
    let (part, at) = geometry(picture.width(), picture.height(), tw, th, target.fit);
    let filter = if at.w >= part.w && at.h >= part.h {
        FilterType::Nearest
    } else {
        FilterType::Triangle
    };
    let view = imageops::crop_imm(picture, part.x, part.y, part.w, part.h);
    let scaled = imageops::resize(&*view, at.w, at.h, filter);
    let mut frame = RgbImage::new(tw, th);
    imageops::replace(&mut frame, &scaled, i64::from(at.x), i64::from(at.y));
    out.extend_from_slice(frame.as_raw());
}

/// The frames of `data` for each target, decoding once: `width * height * 3` bytes of RGB a frame,
/// rows top to bottom, frames one after another. With `first_only`, only the first frame.
///
/// # Errors
/// As [`crate::inspect`].
pub fn transcode(
    data: &[u8],
    targets: &[Target],
    first_only: bool,
) -> Result<Vec<Vec<u8>>, Invalid> {
    let mut out = vec![Vec::new(); targets.len()];
    frames(data, |frame, _| {
        let picture = flatten(frame);
        for (target, bytes) in targets.iter().zip(&mut out) {
            draw(&picture, *target, bytes);
        }
        !first_only
    })?;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rect(x: u32, y: u32, w: u32, h: u32) -> Rect {
        Rect { x, y, w, h }
    }

    #[test]
    fn geometry_of_each_fit() {
        let (part, at) = geometry(100, 50, 64, 64, Fit::Contain);
        assert_eq!((part, at), (rect(0, 0, 100, 50), rect(0, 16, 64, 32)));
        let (part, at) = geometry(100, 50, 64, 64, Fit::Cover);
        assert_eq!((part, at), (rect(25, 0, 50, 50), rect(0, 0, 64, 64)));
        let (_, at) = geometry(8192, 1, 64, 32, Fit::Contain);
        assert_eq!(at, rect(0, 15, 64, 1));
        let (part, _) = geometry(8192, 1, 1, 4096, Fit::Cover);
        assert_eq!(part, rect(4095, 0, 1, 1));
        let (_, at) = geometry(3, 2, 4, 4, Fit::Contain);
        assert_eq!(at, rect(0, 0, 4, 3));
    }
}
