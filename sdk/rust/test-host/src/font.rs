//! The host fonts: Spleen 5x8 (font 1) and Spleen 8x16 (font 2) of ABI 0.1, and of 0.2 Unifont
//! (font 3, a gzipped BDF) and Unscii-8 (font 4, a hex file), read from the files of
//! `sdk/conformance/fonts/` (embedded at build time).

use std::collections::HashMap;
use std::io::Read;
use std::sync::OnceLock;

/// One glyph: its advance, its box and its bitmap rows (each row padded to whole bytes).
#[derive(Clone, Debug)]
pub struct Glyph {
    /// `DWIDTH` x.
    pub advance: i32,
    /// `BBX` width.
    pub width: i32,
    /// `BBX` height.
    pub height: i32,
    /// `BBX` x offset.
    pub x_off: i32,
    /// `BBX` y offset (of the box's bottom edge above the baseline).
    pub y_off: i32,
    rows: Vec<Vec<u8>>,
}

impl Glyph {
    /// Whether the bitmap's pixel at column `col` of row `row` is set.
    #[must_use]
    pub fn bit(&self, col: usize, row: usize) -> bool {
        self.rows
            .get(row)
            .and_then(|r| r.get(col / 8))
            .is_some_and(|b| b & (0x80 >> (col % 8)) != 0)
    }
}

/// A bitmap font.
#[derive(Clone, Debug)]
pub struct Font {
    /// The cell height (`FONTBOUNDINGBOX` height).
    pub height: i32,
    /// The bounding-box width: the advance of a missing glyph.
    pub box_width: i32,
    /// `FONT_ASCENT`.
    pub ascent: i32,
    glyphs: HashMap<u32, Glyph>,
}

impl Font {
    /// Parses a BDF file.
    ///
    /// # Errors
    /// A message naming what is missing or malformed.
    pub fn parse(bdf: &str) -> Result<Font, String> {
        let (mut height, mut box_width, mut ascent) = (None, None, None);
        let mut glyphs = HashMap::new();
        let mut lines = bdf.lines();
        while let Some(line) = lines.next() {
            let mut it = line.split_whitespace();
            match it.next() {
                Some("FONTBOUNDINGBOX") => {
                    let v = ints(it)?;
                    box_width = v.first().copied();
                    height = v.get(1).copied();
                }
                Some("FONT_ASCENT") => ascent = ints(it)?.first().copied(),
                Some("STARTCHAR") => {
                    let (mut code, mut advance, mut bbx) = (None, 0, vec![]);
                    let mut rows = vec![];
                    let mut in_bitmap = false;
                    for line in lines.by_ref() {
                        let mut it = line.split_whitespace();
                        match it.next() {
                            Some("ENCODING") => code = ints(it)?.first().copied(),
                            Some("DWIDTH") => advance = *ints(it)?.first().ok_or("DWIDTH")?,
                            Some("BBX") => bbx = ints(it)?,
                            Some("BITMAP") => in_bitmap = true,
                            Some("ENDCHAR") => break,
                            Some(hex) if in_bitmap => rows.push(decode_hex(hex)?),
                            _ => {}
                        }
                    }
                    if let (Some(code), [width, height, x_off, y_off]) = (code, bbx.as_slice())
                        && let Ok(code) = u32::try_from(code)
                    {
                        let (width, height, x_off, y_off) = (*width, *height, *x_off, *y_off);
                        glyphs.insert(
                            code,
                            Glyph {
                                advance,
                                width,
                                height,
                                x_off,
                                y_off,
                                rows,
                            },
                        );
                    }
                }
                _ => {}
            }
        }
        Ok(Font {
            height: height.ok_or("no FONTBOUNDINGBOX")?,
            box_width: box_width.ok_or("no FONTBOUNDINGBOX")?,
            ascent: ascent.ok_or("no FONT_ASCENT")?,
            glyphs,
        })
    }

    /// Parses a hex file, a line `<code point>:<bits>` for each glyph, both in hex: 16 digits are a
    /// glyph 8 wide and 32 one 16 wide, each with eight rows. The cell is 8 high with the glyph's
    /// top-left at the pen, and a missing glyph advances 8. A line that is not well-formed is
    /// skipped, so its code point has no glyph.
    #[must_use]
    pub fn parse_hex(hex: &str) -> Font {
        let mut glyphs = HashMap::new();
        for line in hex.lines() {
            let Some((code, bits)) = line.split_once(':') else {
                continue;
            };
            let bits = bits.trim();
            let (width, per_row) = match bits.len() {
                16 => (8, 1),
                32 => (16, 2),
                _ => continue,
            };
            let (Ok(code), Ok(bytes)) = (u32::from_str_radix(code.trim(), 16), decode_hex(bits))
            else {
                continue;
            };
            let rows = bytes.chunks(per_row).map(<[u8]>::to_vec).collect();
            glyphs.insert(
                code,
                Glyph {
                    advance: width,
                    width,
                    height: 8,
                    x_off: 0,
                    y_off: 0,
                    rows,
                },
            );
        }
        Font {
            height: 8,
            box_width: 8,
            ascent: 8,
            glyphs,
        }
    }

    /// The number of glyphs.
    #[must_use]
    pub fn glyph_count(&self) -> usize {
        self.glyphs.len()
    }

    /// The code points that have a glyph.
    pub fn code_points(&self) -> impl Iterator<Item = u32> + '_ {
        self.glyphs.keys().copied()
    }

    /// The glyph of a code point.
    #[must_use]
    pub fn glyph(&self, c: char) -> Option<&Glyph> {
        self.glyphs.get(&u32::from(c))
    }
}

fn ints<'a>(it: impl Iterator<Item = &'a str>) -> Result<Vec<i32>, String> {
    it.map(|t| t.parse::<i32>().map_err(|e| format!("bad number {t}: {e}")))
        .collect()
}

fn decode_hex(s: &str) -> Result<Vec<u8>, String> {
    if !s.len().is_multiple_of(2) {
        return Err(format!("odd bitmap row {s}"));
    }
    (0..s.len())
        .step_by(2)
        .map(|i| {
            u8::from_str_radix(&s[i..i + 2], 16).map_err(|e| format!("bad bitmap row {s}: {e}"))
        })
        .collect()
}

/// The bytes of the gzipped Unifont BDF.
pub const UNIFONT_GZ: &[u8] = include_bytes!("../../../conformance/fonts/unifont-18.0.02.bdf.gz");
/// The text of the Unscii-8 hex file.
pub const UNSCII_HEX: &str = include_str!("../../../conformance/fonts/unscii-8.hex");

static UNIFONT: OnceLock<Font> = OnceLock::new();
static UNSCII: OnceLock<Font> = OnceLock::new();
static UNIFONT_PARSES: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

/// Unifont, read from its file the first time any caller asks, and at most once in the process.
///
/// # Panics
/// If the embedded file does not decompress or parse (a build error of the repository).
#[must_use]
pub fn unifont() -> &'static Font {
    UNIFONT.get_or_init(|| {
        UNIFONT_PARSES.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        let mut text = String::new();
        flate2::read::GzDecoder::new(UNIFONT_GZ)
            .read_to_string(&mut text)
            .expect("unifont-18.0.02.bdf.gz");
        Font::parse(&text).expect("unifont-18.0.02.bdf")
    })
}

/// How many times this process has parsed Unifont: 0 or 1.
#[must_use]
pub fn unifont_parses() -> usize {
    UNIFONT_PARSES.load(std::sync::atomic::Ordering::SeqCst)
}

/// Unscii-8.
#[must_use]
pub fn unscii8() -> &'static Font {
    UNSCII.get_or_init(|| Font::parse_hex(UNSCII_HEX))
}

/// The fonts by id: the two Spleen fonts of ABI 0.1 held here, Unifont and Unscii-8 of 0.2 shared
/// in the process and read on first use.
#[derive(Clone, Debug)]
pub struct Fonts {
    spleen_5x8: Font,
    spleen_8x16: Font,
}

impl Fonts {
    /// The embedded fonts.
    ///
    /// # Panics
    /// If the embedded BDF files do not parse (a build error of the repository).
    #[must_use]
    pub fn builtin() -> Fonts {
        Fonts {
            spleen_5x8: Font::parse(include_str!("../../../conformance/fonts/spleen-5x8.bdf"))
                .expect("spleen-5x8.bdf"),
            spleen_8x16: Font::parse(include_str!("../../../conformance/fonts/spleen-8x16.bdf"))
                .expect("spleen-8x16.bdf"),
        }
    }

    /// A font by its ABI id (1 to 4); 3 and 4 read their file when first asked for.
    #[must_use]
    pub fn get(&self, id: i32) -> Option<&Font> {
        match id {
            1 => Some(&self.spleen_5x8),
            2 => Some(&self.spleen_8x16),
            3 => Some(unifont()),
            4 => Some(unscii8()),
            _ => None,
        }
    }
}

/// One step of a string: a code point, or one byte that is not part of a well-formed sequence.
fn steps(bytes: &[u8]) -> impl Iterator<Item = Option<char>> + '_ {
    bytes.utf8_chunks().flat_map(|chunk| {
        let valid = chunk.valid().chars().map(Some);
        let invalid = chunk.invalid().iter().map(|_| None);
        valid.chain(invalid)
    })
}

/// The advance of `bytes` in `font`, without drawing.
#[must_use]
pub fn text_width(font: &Font, bytes: &[u8]) -> i32 {
    steps(bytes).fold(0i32, |w, s| {
        w.saturating_add(
            s.and_then(|c| font.glyph(c))
                .map_or(font.box_width, |g| g.advance),
        )
    })
}

/// Calls `set(x, y)` for each pixel the glyphs of `bytes` set, with the first cell's top-left at
/// `(x, y)`. Returns the advance.
pub fn draw_text(font: &Font, x: i32, y: i32, bytes: &[u8], mut set: impl FnMut(i64, i64)) -> i32 {
    let mut pen = i64::from(x);
    for s in steps(bytes) {
        match s.and_then(|c| font.glyph(c)) {
            Some(g) => {
                let top = i64::from(y) + i64::from(font.ascent - g.y_off - g.height);
                for row in 0..usize::try_from(g.height).unwrap_or(0) {
                    for col in 0..usize::try_from(g.width).unwrap_or(0) {
                        if g.bit(col, row) {
                            set(
                                pen + i64::from(g.x_off) + i64::try_from(col).unwrap_or(0),
                                top + i64::try_from(row).unwrap_or(0),
                            );
                        }
                    }
                }
                pen += i64::from(g.advance);
            }
            None => pen += i64::from(font.box_width),
        }
    }
    i32::try_from(pen - i64::from(x)).unwrap_or(i32::MAX)
}

/// The glyphs `bytes` draws in `font` and the sum of their cell pixels (width times height).
#[must_use]
pub fn glyph_cost(font: &Font, bytes: &[u8]) -> (u64, u64) {
    steps(bytes)
        .filter_map(|s| s.and_then(|c| font.glyph(c)))
        .fold((0, 0), |(n, cells), g| {
            let area = u64::try_from(g.width.max(0)).unwrap_or(0)
                * u64::try_from(g.height.max(0)).unwrap_or(0);
            (n + 1, cells + area)
        })
}
