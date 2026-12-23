//! The suite's pictures rest on a stated formula (spec 384 AC-8).

fn file(name: &str) -> Vec<u8> {
    let path = format!(
        "{}/../../sdk/conformance/assets/{name}",
        env!("CARGO_MANIFEST_DIR")
    );
    std::fs::read(path).unwrap_or_else(|e| panic!("{name}: {e}"))
}

fn build(w: u32, h: u32, frames: u32, px: impl Fn(u32, u32, u32) -> [u32; 3]) -> Vec<u8> {
    let mut out = Vec::new();
    for f in 0..frames {
        for y in 0..h {
            for x in 0..w {
                out.extend(px(x, y, f).map(|c| u8::try_from(c).expect("a channel")));
            }
        }
    }
    out
}

fn still(x: u32, y: u32) -> [u32; 3] {
    [x * 4, y * 8, 255 - x * 4]
}

#[test]
fn the_still_64x32() {
    let want = build(64, 32, 1, |x, y, _| still(x, y));
    assert_eq!(file("image-still-64x32.rgb"), want);
}

#[test]
fn the_gif_64x32_rotates_the_channels() {
    let want = build(64, 32, 3, |x, y, f| {
        let mut p = still(x, y);
        p.rotate_left(f as usize);
        p
    });
    assert_eq!(file("image-gif-64x32.rgb"), want);
}

#[test]
fn the_still_8x8() {
    let want = build(8, 8, 1, |x, y, _| [x * 32, y * 32, 255 - x * 32]);
    assert_eq!(file("image-still-8x8.rgb"), want);
}

#[test]
fn the_gif_8x8() {
    let want = build(8, 8, 5, |x, y, f| [f * 60, 255 - f * 60, (x + y) * 16]);
    assert_eq!(file("image-gif-8x8.rgb"), want);
}
