//! Scaling and fitting of decoded frames to a placement (spec 349 AC-11).

use image::RgbImage;
use image::imageops::{self, FilterType};

use crate::decode::{Frame, walk};
use crate::{Error, Fit, invalid};

/// The bytes of `frames` frames of `width` by `height`.
#[must_use]
pub fn frame_bytes(width: u32, height: u32, frames: u32) -> u64 {
    u64::from(width) * u64::from(height) * 3 * u64::from(frames)
}

/// The most frames of `width` by `height` that fit `limit` bytes.
#[must_use]
pub fn max_frames_within(width: u32, height: u32, limit: u64) -> u64 {
    limit / (u64::from(width) * u64::from(height) * 3).max(1)
}

/// Transcoded frames.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Frames {
    /// The frames' width.
    pub width: u32,
    /// The frames' height.
    pub height: u32,
    /// The number of frames.
    pub frames: u32,
    /// The delays: empty for one frame, else the shortest list.
    pub delays_ms: Vec<u32>,
    /// `width * height * 3 * frames` bytes of RGB.
    pub bytes: Vec<u8>,
}

fn over_black(rgba: &[u8], w: u32, h: u32) -> RgbImage {
    let mut out = Vec::with_capacity(rgba.len() / 4 * 3);
    for p in rgba.as_chunks::<4>().0 {
        let a = u32::from(p[3]);
        for c in &p[..3] {
            out.push(u8::try_from((u32::from(*c) * a + 127) / 255).unwrap_or(255));
        }
    }
    RgbImage::from_raw(w, h, out).expect("the buffer has the picture's size")
}

fn scale(img: &RgbImage, tw: u32, th: u32) -> RgbImage {
    if (img.width(), img.height()) == (tw, th) {
        return img.clone();
    }
    let filter = if tw >= img.width() && th >= img.height() {
        FilterType::Nearest
    } else {
        FilterType::Triangle
    };
    imageops::resize(img, tw, th, filter)
}

#[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)] // sizes are small and positive
fn round(x: f64) -> u32 {
    x.round() as u32
}

/// One picture fitted to `w` by `h`.
fn fit_frame(img: &RgbImage, w: u32, h: u32, fit: Fit) -> RgbImage {
    let (sw, sh) = (img.width(), img.height());
    match fit {
        Fit::Stretch => scale(img, w, h),
        Fit::Contain => {
            let s = (f64::from(w) / f64::from(sw)).min(f64::from(h) / f64::from(sh));
            let nw = round(f64::from(sw) * s).clamp(1, w);
            let nh = round(f64::from(sh) * s).clamp(1, h);
            let scaled = scale(img, nw, nh);
            let mut out = RgbImage::new(w, h);
            imageops::replace(
                &mut out,
                &scaled,
                i64::from((w - nw) / 2),
                i64::from((h - nh) / 2),
            );
            out
        }
        Fit::Cover => {
            let s = (f64::from(w) / f64::from(sw)).max(f64::from(h) / f64::from(sh));
            let cw = round(f64::from(w) / s).clamp(1, sw);
            let ch = round(f64::from(h) / s).clamp(1, sh);
            let crop = imageops::crop_imm(img, (sw - cw) / 2, (sh - ch) / 2, cw, ch).to_image();
            scale(&crop, w, h)
        }
    }
}

/// Turns an upload into raw RGB frames of `width` by `height` (AC-11); with `still` only the first.
///
/// # Errors
/// [`Error::Invalid`] when the file breaks a rule of AC-9 or the result is over `max_bytes`.
pub fn transcode(
    bytes: &[u8],
    width: u32,
    height: u32,
    fit: Fit,
    still: bool,
    max_bytes: u64,
) -> Result<Frames, Error> {
    let mut out = Vec::new();
    let mut taken = 0u32;
    let mut over = false;
    let info = walk(bytes, still, |f: &Frame<'_>| {
        if still && taken >= 1 {
            return;
        }
        if frame_bytes(width, height, taken + 1) > max_bytes {
            over = true;
            return;
        }
        let picture = over_black(f.rgba, f.width, f.height);
        out.extend_from_slice(fit_frame(&picture, width, height, fit).as_raw());
        taken += 1;
    })?;
    if over {
        return Err(invalid(
            3,
            format!("the frames at {width}x{height} are over {max_bytes} bytes"),
        ));
    }
    let delays_ms = if taken == info.frames {
        info.delays_ms
    } else {
        Vec::new()
    };
    Ok(Frames {
        width,
        height,
        frames: taken,
        delays_ms,
        bytes: out,
    })
}
