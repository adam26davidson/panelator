//! Decoding of the three upload formats (spec 349 AC-9).

use std::io::Cursor;

use image::{DynamicImage, ImageDecoder};

use crate::container::{GifShape, check_gif, check_png, check_size};
use crate::{Error, invalid};

/// The format of an upload, read from the file.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Format {
    /// PNG; an animated PNG gives its default image.
    Png,
    /// JPEG.
    Jpeg,
    /// GIF.
    Gif,
}

impl Format {
    /// The word the database and the API use.
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Png => "png",
            Self::Jpeg => "jpeg",
            Self::Gif => "gif",
        }
    }
}

/// The format of `bytes` by its first bytes.
#[must_use]
pub fn sniff(bytes: &[u8]) -> Option<Format> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some(Format::Png)
    } else if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        Some(Format::Jpeg)
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some(Format::Gif)
    } else {
        None
    }
}

/// What an upload holds, as the API stores it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Inspected {
    /// The file's format.
    pub format: Format,
    /// The picture's width, after any EXIF orientation.
    pub width: u32,
    /// The picture's height.
    pub height: u32,
    /// The number of frames; 1 for a still image.
    pub frames: u32,
    /// The delays as `ImageFrames` states them: empty for one frame, else the shortest list.
    pub delays_ms: Vec<u32>,
}

/// One frame handed to a reader: the picture's size, its RGBA pixels, its delay in milliseconds.
pub(crate) struct Frame<'a> {
    pub width: u32,
    pub height: u32,
    pub rgba: &'a [u8],
}

/// Decodes the whole file frame by frame, giving each to `each`; with `first_only` it stops after
/// the first frame (the file is still checked whole). Returns what the file holds.
pub(crate) fn walk(
    bytes: &[u8],
    first_only: bool,
    mut each: impl FnMut(&Frame<'_>),
) -> Result<Inspected, Error> {
    let format =
        sniff(bytes).ok_or_else(|| invalid(1, "the file is not a PNG, a JPEG or a GIF"))?;
    match format {
        Format::Png => {
            let (w, h) = check_png(bytes)?;
            let decoder = image::codecs::png::PngDecoder::new(Cursor::new(bytes))
                .map_err(|e| invalid(1, format!("the PNG does not decode: {e}")))?;
            still(format, w, h, decoder, &mut each)
        }
        Format::Jpeg => {
            // The header only: the size and the EXIF orientation. The pixels come from the one
            // strict decode below.
            let mut header = image::codecs::jpeg::JpegDecoder::new(Cursor::new(bytes))
                .map_err(|e| invalid(1, format!("the JPEG does not decode: {e}")))?;
            let (w, h) = header.dimensions();
            check_size(w, h)?;
            let orientation = header.orientation().ok();
            let mut picture = strict_jpeg(bytes, w, h)?;
            if let Some(o) = orientation {
                picture.apply_orientation(o);
            }
            let rgba = picture.to_rgba8();
            let (w, h) = (rgba.width(), rgba.height());
            each(&Frame {
                width: w,
                height: h,
                rgba: rgba.as_raw(),
            });
            Ok(Inspected {
                format,
                width: w,
                height: h,
                frames: 1,
                delays_ms: Vec::new(),
            })
        }
        Format::Gif => gif(bytes, first_only, &mut each),
    }
}

/// Decodes a JPEG once, with the strict decoder: a file cut inside a scan is refused, also when
/// an end marker follows the cut. Its pixels are the upload's picture, before any orientation.
fn strict_jpeg(bytes: &[u8], w: u32, h: u32) -> Result<DynamicImage, Error> {
    let options = zune_core::options::DecoderOptions::default()
        .set_strict_mode(true)
        .set_max_width(crate::MAX_SIDE as usize)
        .set_max_height(crate::MAX_SIDE as usize)
        .jpeg_set_out_colorspace(zune_core::colorspace::ColorSpace::RGBA);
    let mut decoder = zune_jpeg::JpegDecoder::new_with_options(
        zune_core::bytestream::ZCursor::new(bytes),
        options,
    );
    let pixels = decoder
        .decode()
        .map_err(|e| invalid(1, format!("the JPEG does not decode to its end: {e:?}")))?;
    image::RgbaImage::from_raw(w, h, pixels)
        .map(DynamicImage::ImageRgba8)
        .ok_or_else(|| invalid(1, "the JPEG does not decode to its end: wrong pixel count"))
}

fn still<D: ImageDecoder>(
    format: Format,
    w: u32,
    h: u32,
    mut decoder: D,
    each: &mut impl FnMut(&Frame<'_>),
) -> Result<Inspected, Error> {
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(crate::MAX_SIDE);
    limits.max_image_height = Some(crate::MAX_SIDE);
    limits.max_alloc = Some(512 * 1024 * 1024);
    decoder
        .set_limits(limits)
        .map_err(|e| invalid(2, format!("the picture is over the size limits: {e}")))?;
    let picture = DynamicImage::from_decoder(decoder)
        .map_err(|e| invalid(1, format!("the picture does not decode to its end: {e}")))?;
    let rgba = picture.to_rgba8();
    let (w, h) = if (rgba.width(), rgba.height()) == (w, h) {
        (w, h)
    } else {
        (rgba.width(), rgba.height())
    };
    each(&Frame {
        width: w,
        height: h,
        rgba: rgba.as_raw(),
    });
    Ok(Inspected {
        format,
        width: w,
        height: h,
        frames: 1,
        delays_ms: Vec::new(),
    })
}

fn gif(
    bytes: &[u8],
    first_only: bool,
    each: &mut impl FnMut(&Frame<'_>),
) -> Result<Inspected, Error> {
    let GifShape {
        width,
        height,
        frames,
    } = check_gif(bytes)?;
    let mut options = gif::DecodeOptions::new();
    options.set_color_output(gif::ColorOutput::RGBA);
    let mut decoder = options
        .read_info(Cursor::new(bytes))
        .map_err(|e| invalid(1, format!("the GIF does not decode: {e}")))?;
    let (w, h) = (width as usize, height as usize);
    let mut canvas = vec![0u8; w * h * 4];
    let mut delays = Vec::new();
    let mut seen = 0u32;
    while let Some(frame) = decoder
        .read_next_frame()
        .map_err(|e| invalid(1, format!("the GIF does not decode to its end: {e}")))?
    {
        seen += 1;
        let saved = (frame.dispose == gif::DisposalMethod::Previous).then(|| canvas.clone());
        let (fl, ft, fw, fh) = (
            frame.left as usize,
            frame.top as usize,
            frame.width as usize,
            frame.height as usize,
        );
        if fl + fw > w || ft + fh > h || frame.buffer.len() < fw * fh * 4 {
            return Err(invalid(1, "the GIF has a frame outside its picture"));
        }
        for y in 0..fh {
            for x in 0..fw {
                let src = (y * fw + x) * 4;
                if frame.buffer[src + 3] != 0 {
                    let dst = ((ft + y) * w + fl + x) * 4;
                    canvas[dst..dst + 4].copy_from_slice(&frame.buffer[src..src + 4]);
                }
            }
        }
        let ms = u32::from(frame.delay) * 10;
        let delay_ms = if ms <= 10 {
            100
        } else {
            ms.min(panelator_wire::MAX_DELAY_MS)
        };
        delays.push(delay_ms);
        if !(first_only && seen > 1) {
            each(&Frame {
                width,
                height,
                rgba: &canvas,
            });
        }
        match frame.dispose {
            gif::DisposalMethod::Background => {
                for y in 0..fh {
                    let start = ((ft + y) * w + fl) * 4;
                    canvas[start..start + fw * 4].fill(0);
                }
            }
            gif::DisposalMethod::Previous => {
                if let Some(saved) = saved {
                    canvas = saved;
                }
            }
            _ => {}
        }
    }
    if seen != frames {
        return Err(invalid(1, "the GIF has fewer frames than its blocks name"));
    }
    Ok(Inspected {
        format: Format::Gif,
        width,
        height,
        frames,
        delays_ms: if frames == 1 {
            Vec::new()
        } else {
            panelator_wire::shortest_delays(&delays)
        },
    })
}

/// Decodes `bytes` whole, once, and reports what it holds (spec 349 AC-9).
///
/// # Errors
/// [`Error::Invalid`] naming the rule broken.
pub fn inspect(bytes: &[u8]) -> Result<Inspected, Error> {
    walk(bytes, false, |_| {})
}
