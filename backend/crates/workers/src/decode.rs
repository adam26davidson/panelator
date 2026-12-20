//! What an upload must be (spec 349 AC-9) and its frames, one at a time.

use std::fmt;
use std::io::Cursor;

use image::codecs::gif::GifDecoder;
use image::codecs::jpeg::JpegDecoder;
use image::codecs::png::PngDecoder;
use image::{AnimationDecoder, DynamicImage, ImageDecoder, ImageFormat, Limits, RgbaImage};

const MAX_SIDE: u32 = 8192;
const MAX_PIXELS: u64 = 25_000_000;
const MAX_FRAMES: usize = 512;
const MAX_GIF_PIXELS: u64 = 500_000_000;

/// Why an upload is refused: the rule and its number.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Invalid(pub String);

impl fmt::Display for Invalid {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for Invalid {}

/// What an upload holds.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Info {
    /// The width in pixels, after a JPEG's orientation.
    pub width: u16,
    /// The height in pixels.
    pub height: u16,
    /// How many frames, 1 to 512.
    pub frames: u16,
    /// The delay of every frame in milliseconds; empty for a still image.
    pub delays_ms: Vec<u16>,
}

fn truncated() -> Invalid {
    Invalid("the file must decode to its end; it is cut short or damaged".into())
}

fn undecodable(_: image::ImageError) -> Invalid {
    truncated()
}

fn format(data: &[u8]) -> Result<ImageFormat, Invalid> {
    match image::guess_format(data) {
        Ok(f @ (ImageFormat::Png | ImageFormat::Jpeg | ImageFormat::Gif)) => Ok(f),
        _ => Err(Invalid("the file must be a PNG, JPEG or GIF".into())),
    }
}

fn check_size(width: u32, height: u32) -> Result<(), Invalid> {
    if width > MAX_SIDE || height > MAX_SIDE {
        return Err(Invalid(format!(
            "a side must be at most {MAX_SIDE} pixels, the picture is {width} by {height}"
        )));
    }
    if u64::from(width) * u64::from(height) > MAX_PIXELS {
        return Err(Invalid(format!(
            "the picture must be at most {MAX_PIXELS} pixels, is {width} by {height}"
        )));
    }
    if width == 0 || height == 0 {
        return Err(truncated());
    }
    Ok(())
}

/// Whether a PNG has its `IEND` chunk: the decoder stops after the pixels.
fn png_complete(data: &[u8]) -> bool {
    let mut at = 8;
    while let Some(head) = data.get(at..at + 8) {
        let len = u32::from_be_bytes([head[0], head[1], head[2], head[3]]) as usize;
        let Some(end) = at.checked_add(12).and_then(|n| n.checked_add(len)) else {
            return false;
        };
        if end > data.len() {
            return false;
        }
        if &head[4..] == b"IEND" {
            return true;
        }
        at = end;
    }
    false
}

/// Whether a JPEG has its end marker after its first scan: the decoder fills a cut picture.
fn jpeg_complete(data: &[u8]) -> bool {
    let mut at = 2;
    while let Some(head) = data.get(at..at + 2) {
        if head[0] != 0xff {
            return false;
        }
        match head[1] {
            0xff => at += 1,
            0x01 | 0xd0..=0xd8 => at += 2,
            marker => {
                let Some(len) = data.get(at + 2..at + 4) else {
                    return false;
                };
                at += 2 + usize::from(u16::from_be_bytes([len[0], len[1]]));
                if marker == 0xda {
                    return data
                        .get(at..)
                        .is_some_and(|rest| rest.windows(2).any(|w| w == [0xff, 0xd9]));
                }
            }
        }
    }
    false
}

/// Walks a gif's blocks to its trailer and counts its images, decoding no pixel.
fn gif_images(data: &[u8]) -> Option<usize> {
    fn table(flags: u8) -> usize {
        if flags & 0x80 == 0 {
            0
        } else {
            3 << ((flags & 7) + 1)
        }
    }
    fn sub_blocks(data: &[u8], mut at: usize) -> Option<usize> {
        loop {
            let len = usize::from(*data.get(at)?);
            at += 1 + len;
            if len == 0 {
                return Some(at);
            }
        }
    }
    let mut at = 13 + table(*data.get(10)?);
    let mut images = 0;
    loop {
        match *data.get(at)? {
            0x3b => return Some(images),
            0x21 => at = sub_blocks(data, at + 2)?,
            0x2c => {
                images += 1;
                let flags = *data.get(at + 9)?;
                at = sub_blocks(data, at + 10 + table(flags) + 1)?;
            }
            _ => return None,
        }
    }
}

fn limits() -> Limits {
    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_SIDE);
    limits.max_image_height = Some(MAX_SIDE);
    limits
}

/// A gif's delay as kept: 10 ms or less is 100 ms, and at most 60000 ms.
fn delay_ms(numerator: u32, denominator: u32) -> u16 {
    let ms = u64::from(numerator) / u64::from(denominator.max(1));
    if ms <= 10 {
        100
    } else {
        u16::try_from(ms.min(60000)).unwrap_or(60000)
    }
}

/// Decodes a still picture whose header `decoder` has read.
fn still(mut decoder: impl ImageDecoder) -> Result<RgbaImage, Invalid> {
    let (width, height) = decoder.dimensions();
    check_size(width, height)?;
    let orientation = decoder.orientation().map_err(undecodable)?;
    let mut picture = DynamicImage::from_decoder(decoder).map_err(undecodable)?;
    picture.apply_orientation(orientation);
    Ok(picture.into_rgba8())
}

/// Decodes `data` to its end, giving `each` every whole frame and its delay in milliseconds, until
/// it answers false.
pub(crate) fn frames(
    data: &[u8],
    mut each: impl FnMut(&RgbaImage, u16) -> bool,
) -> Result<(), Invalid> {
    match format(data)? {
        ImageFormat::Png => {
            if !png_complete(data) {
                return Err(truncated());
            }
            let decoder =
                PngDecoder::with_limits(Cursor::new(data), limits()).map_err(|e| match e {
                    image::ImageError::Limits(_) => {
                        Invalid(format!("a side must be at most {MAX_SIDE} pixels"))
                    }
                    _ => truncated(),
                })?;
            each(&still(decoder)?, 0);
        }
        ImageFormat::Jpeg => {
            if !jpeg_complete(data) {
                return Err(truncated());
            }
            let decoder = JpegDecoder::new(Cursor::new(data)).map_err(undecodable)?;
            each(&still(decoder)?, 0);
        }
        _ => {
            let mut decoder = GifDecoder::new(Cursor::new(data)).map_err(undecodable)?;
            let (width, height) = decoder.dimensions();
            check_size(width, height)?;
            let count = gif_images(data).ok_or_else(truncated)?;
            if count > MAX_FRAMES {
                return Err(Invalid(format!(
                    "a gif must have at most {MAX_FRAMES} frames, has {count}"
                )));
            }
            if u64::from(width) * u64::from(height) * count as u64 > MAX_GIF_PIXELS {
                return Err(Invalid(format!(
                    "a gif's picture times its frames must be at most {MAX_GIF_PIXELS} pixels"
                )));
            }
            decoder.set_limits(limits()).map_err(undecodable)?;
            let mut seen = 0;
            for frame in decoder.into_frames() {
                let frame = frame.map_err(undecodable)?;
                seen += 1;
                let (n, d) = frame.delay().numer_denom_ms();
                if !each(frame.buffer(), delay_ms(n, d)) {
                    return Ok(());
                }
            }
            if seen == 0 || seen != count {
                return Err(truncated());
            }
        }
    }
    Ok(())
}

/// Checks an upload by decoding the whole of it once.
///
/// # Errors
/// The rule it breaks.
pub fn inspect(data: &[u8]) -> Result<Info, Invalid> {
    let mut size = (0, 0);
    let mut delays_ms = Vec::new();
    frames(data, |frame, delay| {
        size = frame.dimensions();
        delays_ms.push(delay);
        true
    })?;
    let count = u16::try_from(delays_ms.len()).map_err(|_| truncated())?;
    if count == 1 {
        delays_ms.clear();
    }
    Ok(Info {
        width: u16::try_from(size.0).map_err(|_| truncated())?,
        height: u16::try_from(size.1).map_err(|_| truncated())?,
        frames: count,
        delays_ms,
    })
}
