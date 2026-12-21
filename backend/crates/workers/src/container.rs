//! Checks of a whole file's structure that the decoders do not make (spec 349 AC-9, "to its end").

use crate::{Error, MAX_GIF_WORK, MAX_PIXELS, MAX_SIDE, invalid};
use panelator_wire::MAX_ASSET_FRAMES;

/// Reads a PNG chunk by chunk through `IEND`, each chunk's CRC checked; gives the size from IHDR.
pub(crate) fn check_png(bytes: &[u8]) -> Result<(u32, u32), Error> {
    const SIG: &[u8] = b"\x89PNG\r\n\x1a\n";
    let bad = |what: &str| invalid(1, format!("the PNG {what}"));
    if !bytes.starts_with(SIG) {
        return Err(bad("has no PNG signature"));
    }
    let mut at = SIG.len();
    let mut size = None;
    let mut first = true;
    loop {
        let head = bytes.get(at..at + 8).ok_or_else(|| bad("is cut short"))?;
        let len = u32::from_be_bytes([head[0], head[1], head[2], head[3]]) as usize;
        let kind = &head[4..8];
        let body = bytes
            .get(at + 8..at + 8 + len)
            .ok_or_else(|| bad("is cut short"))?;
        let crc = bytes
            .get(at + 8 + len..at + 12 + len)
            .ok_or_else(|| bad("is cut short"))?;
        let mut hasher = crc32fast::Hasher::new();
        hasher.update(kind);
        hasher.update(body);
        if hasher.finalize().to_be_bytes() != crc {
            return Err(bad("has a chunk whose CRC is wrong"));
        }
        if first {
            if kind != b"IHDR" || len != 13 {
                return Err(bad("does not start with IHDR"));
            }
            let w = u32::from_be_bytes([body[0], body[1], body[2], body[3]]);
            let h = u32::from_be_bytes([body[4], body[5], body[6], body[7]]);
            size = Some((w, h));
            first = false;
            check_size(w, h)?;
        }
        at += 12 + len;
        if kind == b"IEND" {
            break;
        }
    }
    size.ok_or_else(|| bad("has no IHDR"))
}

/// The picture limits of rule 2.
pub(crate) fn check_size(w: u32, h: u32) -> Result<(), Error> {
    if w == 0 || h == 0 {
        return Err(invalid(1, "the picture has no pixels"));
    }
    if w > MAX_SIDE || h > MAX_SIDE {
        return Err(invalid(
            2,
            format!("a side is over {MAX_SIDE} pixels ({w} by {h})"),
        ));
    }
    if u64::from(w) * u64::from(h) > MAX_PIXELS {
        return Err(invalid(
            2,
            format!("the picture is over {MAX_PIXELS} pixels ({w} by {h})"),
        ));
    }
    Ok(())
}

/// What a gif's block structure holds.
pub(crate) struct GifShape {
    pub width: u32,
    pub height: u32,
    pub frames: u32,
}

/// Reads a gif's blocks through its trailer and checks every frame's rectangle against the
/// picture, before any pixel is decoded.
pub(crate) fn check_gif(bytes: &[u8]) -> Result<GifShape, Error> {
    let bad = |what: &str| invalid(1, format!("the GIF {what}"));
    if bytes.len() < 13 || !(bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a")) {
        return Err(bad("has no GIF header"));
    }
    let w = u32::from(u16::from_le_bytes([bytes[6], bytes[7]]));
    let h = u32::from(u16::from_le_bytes([bytes[8], bytes[9]]));
    check_size(w, h)?;
    let mut at = 13;
    if bytes[10] & 0x80 != 0 {
        at += 3 << ((bytes[10] & 7) + 1);
    }
    let sub_blocks = |mut at: usize| -> Result<usize, Error> {
        loop {
            let n = *bytes.get(at).ok_or_else(|| bad("is cut short"))? as usize;
            at += 1 + n;
            if n == 0 {
                return if at <= bytes.len() {
                    Ok(at)
                } else {
                    Err(bad("is cut short"))
                };
            }
            if at > bytes.len() {
                return Err(bad("is cut short"));
            }
        }
    };
    let mut frames = 0u32;
    loop {
        match *bytes.get(at).ok_or_else(|| bad("has no trailer"))? {
            0x3b => break,
            0x21 => {
                bytes.get(at + 1).ok_or_else(|| bad("is cut short"))?;
                at = sub_blocks(at + 2)?;
            }
            0x2c => {
                let d = bytes
                    .get(at + 1..at + 10)
                    .ok_or_else(|| bad("is cut short"))?;
                let left = u32::from(u16::from_le_bytes([d[0], d[1]]));
                let top = u32::from(u16::from_le_bytes([d[2], d[3]]));
                let fw = u32::from(u16::from_le_bytes([d[4], d[5]]));
                let fh = u32::from(u16::from_le_bytes([d[6], d[7]]));
                if fw == 0 || fh == 0 || left + fw > w || top + fh > h {
                    return Err(bad(
                        "has a frame whose rectangle reaches outside the picture",
                    ));
                }
                frames += 1;
                if frames as usize > MAX_ASSET_FRAMES {
                    return Err(invalid(
                        3,
                        format!("the gif has over {MAX_ASSET_FRAMES} frames"),
                    ));
                }
                at += 10;
                if d[8] & 0x80 != 0 {
                    at += 3 << ((d[8] & 7) + 1);
                }
                bytes.get(at).ok_or_else(|| bad("is cut short"))?; // the LZW minimum code size
                at = sub_blocks(at + 1)?;
            }
            _ => return Err(bad("has a block of an unknown kind")),
        }
    }
    if frames == 0 {
        return Err(bad("has no frame"));
    }
    if u64::from(w) * u64::from(h) * u64::from(frames) > MAX_GIF_WORK {
        return Err(invalid(
            3,
            format!("the picture times its frames is over {MAX_GIF_WORK} pixels"),
        ));
    }
    Ok(GifShape {
        width: w,
        height: h,
        frames,
    })
}
