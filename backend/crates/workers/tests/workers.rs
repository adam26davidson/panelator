#![allow(clippy::cast_possible_truncation)] // test pixel patterns
//! Spec 349 AC-9, AC-11 and AC-13 of the workers crate, with images the tests make.

use std::borrow::Cow;
use std::sync::Arc;
use std::time::Duration;

use image::{ImageEncoder, RgbImage};
use panelator_workers::{Error, Fit, Format, Pool, PoolLimits, inspect, transcode};

const CAP: u64 = 3_000_000;

fn png(w: u32, h: u32, pixels: &[[u8; 3]]) -> Vec<u8> {
    let raw: Vec<u8> = pixels.iter().flatten().copied().collect();
    let mut out = Vec::new();
    image::codecs::png::PngEncoder::new(&mut out)
        .write_image(&raw, w, h, image::ExtendedColorType::Rgb8)
        .unwrap();
    out
}

fn solid_png(w: u32, h: u32) -> Vec<u8> {
    png(w, h, &vec![[10, 20, 30]; (w * h) as usize])
}

fn jpeg(w: u32, h: u32) -> Vec<u8> {
    let img = RgbImage::from_fn(w, h, |x, y| {
        image::Rgb([
            (x * 7 % 256) as u8,
            (y * 13 % 256) as u8,
            ((x ^ y) * 5 % 256) as u8,
        ])
    });
    let mut out = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 90)
        .write_image(img.as_raw(), w, h, image::ExtendedColorType::Rgb8)
        .unwrap();
    out
}

struct Fr {
    left: u16,
    top: u16,
    w: u16,
    h: u16,
    /// Palette indices; index 3 is transparent.
    pixels: Vec<u8>,
    delay: u16,
    dispose: gif::DisposalMethod,
}

const PALETTE: [u8; 12] = [255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0];

fn gif_of(w: u16, h: u16, frames: &[Fr]) -> Vec<u8> {
    let mut out = Vec::new();
    {
        let mut enc = gif::Encoder::new(&mut out, w, h, &PALETTE).unwrap();
        for f in frames {
            let frame = gif::Frame {
                left: f.left,
                top: f.top,
                width: f.w,
                height: f.h,
                buffer: Cow::Borrowed(&f.pixels),
                delay: f.delay,
                dispose: f.dispose,
                transparent: Some(3),
                ..gif::Frame::default()
            };
            enc.write_frame(&frame).unwrap();
        }
    }
    out
}

fn full(w: u16, h: u16, index: u8, delay: u16) -> Fr {
    Fr {
        left: 0,
        top: 0,
        w,
        h,
        pixels: vec![index; usize::from(w) * usize::from(h)],
        delay,
        dispose: gif::DisposalMethod::Keep,
    }
}

fn invalid(r: Result<impl std::fmt::Debug, Error>, rule: &str) {
    match r {
        Err(Error::Invalid(m)) => assert!(m.contains(rule), "{m}"),
        other => panic!("expected invalid ({rule}), got {other:?}"),
    }
}

#[test]
fn formats_and_sizes_are_read_from_the_file() {
    let i = inspect(&solid_png(5, 3)).unwrap();
    assert_eq!(
        (i.format, i.width, i.height, i.frames),
        (Format::Png, 5, 3, 1)
    );
    assert!(i.delays_ms.is_empty());
    let j = inspect(&jpeg(16, 8)).unwrap();
    assert_eq!((j.format, j.width, j.height), (Format::Jpeg, 16, 8));
    invalid(inspect(b"not an image at all"), "rule 1");
}

#[test]
fn a_header_that_claims_a_huge_picture_is_refused_before_decoding() {
    let mut bytes = solid_png(2, 2);
    bytes[16..20].copy_from_slice(&100_000u32.to_be_bytes());
    let mut h = crc32fast::Hasher::new();
    h.update(&bytes[12..29]);
    bytes[29..33].copy_from_slice(&h.finalize().to_be_bytes());
    invalid(inspect(&bytes), "rule 2");
    let mut g = gif_of(2, 2, &[full(2, 2, 0, 1)]);
    g[6..10].copy_from_slice(&[0xff, 0xff, 0xff, 0xff]);
    invalid(inspect(&g), "rule 2");
    // 5000 x 5001 is over 25000000 pixels with each side below 8192.
    let mut bytes = solid_png(2, 2);
    bytes[16..20].copy_from_slice(&5000u32.to_be_bytes());
    bytes[20..24].copy_from_slice(&5001u32.to_be_bytes());
    let mut h = crc32fast::Hasher::new();
    h.update(&bytes[12..29]);
    bytes[29..33].copy_from_slice(&h.finalize().to_be_bytes());
    invalid(inspect(&bytes), "rule 2");
}

#[test]
fn damaged_and_cut_files_are_refused() {
    let mut bytes = solid_png(4, 4);
    let n = bytes.len();
    bytes[n - 1] ^= 0xff; // the last CRC
    invalid(inspect(&bytes), "rule 1");
    let ok = solid_png(4, 4);
    invalid(inspect(&ok[..ok.len() - 20]), "rule 1");

    let g = gif_of(4, 4, &[full(4, 4, 0, 1), full(4, 4, 1, 1)]);
    invalid(inspect(&g[..g.len() - 8]), "rule 1");
    invalid(inspect(&g[..g.len() - 1]), "rule 1");

    // A JPEG cut inside its scan, with an end marker put after the cut.
    let j = jpeg(64, 64);
    let sos = j.windows(2).position(|w| w == [0xff, 0xda]).unwrap();
    let cut = sos + (j.len() - sos) / 2;
    let mut cut_jpeg = j[..cut].to_vec();
    cut_jpeg.extend_from_slice(&[0xff, 0xd9]);
    invalid(inspect(&cut_jpeg), "rule 1");
    assert!(inspect(&j).is_ok());
}

#[test]
fn a_gif_frame_outside_its_picture_is_refused_from_its_header() {
    let mut g = gif_of(2, 2, &[full(2, 2, 0, 1)]);
    let at = g.iter().position(|b| *b == 0x2c).unwrap();
    g[at + 5..at + 7].copy_from_slice(&5000u16.to_le_bytes());
    g[at + 7..at + 9].copy_from_slice(&5001u16.to_le_bytes());
    invalid(inspect(&g), "outside the picture");
}

#[test]
fn gif_frame_count_and_work_limits() {
    let frames: Vec<Fr> = (0..513).map(|_| full(1, 1, 0, 1)).collect();
    invalid(inspect(&gif_of(1, 1, &frames)), "rule 3");
    let frames: Vec<Fr> = (0..512).map(|_| full(1, 1, 0, 1)).collect();
    assert_eq!(inspect(&gif_of(1, 1, &frames)).unwrap().frames, 512);
    // 4000 x 4000 x 32 frames is over 500000000 pixels; the check reads headers only.
    let mut g = gif_of(1, 1, &(0..32).map(|_| full(1, 1, 0, 1)).collect::<Vec<_>>());
    g[6..8].copy_from_slice(&4000u16.to_le_bytes());
    g[8..10].copy_from_slice(&4000u16.to_le_bytes());
    invalid(inspect(&g), "rule 3");
}

#[test]
fn delays_follow_the_browser_rules() {
    let g = gif_of(
        1,
        1,
        &[
            full(1, 1, 0, 0),
            full(1, 1, 0, 1),
            full(1, 1, 0, 2),
            full(1, 1, 0, 7000),
            full(1, 1, 0, 12),
        ],
    );
    let i = inspect(&g).unwrap();
    assert_eq!(i.delays_ms, vec![100, 100, 20, 60000, 120]);
    let one = gif_of(1, 1, &[full(1, 1, 0, 9)]);
    let i = inspect(&one).unwrap();
    assert_eq!(i.frames, 1);
    assert!(i.delays_ms.is_empty());
    let same = gif_of(
        1,
        1,
        &[full(1, 1, 0, 5), full(1, 1, 0, 5), full(1, 1, 0, 5)],
    );
    assert_eq!(inspect(&same).unwrap().delays_ms, vec![50]);
}

fn px(frames: &panelator_workers::Frames, i: usize) -> [u8; 3] {
    [
        frames.bytes[i * 3],
        frames.bytes[i * 3 + 1],
        frames.bytes[i * 3 + 2],
    ]
}

const A: [u8; 3] = [200, 0, 0];
const B: [u8; 3] = [0, 200, 0];
const C: [u8; 3] = [0, 0, 200];
const D: [u8; 3] = [200, 200, 0];
const K: [u8; 3] = [0, 0, 0];

fn quad() -> Vec<u8> {
    png(2, 2, &[A, B, C, D])
}

#[test]
fn each_fit_for_a_picture_that_grows() {
    let s = transcode(&quad(), 4, 4, Fit::Stretch, false, CAP).unwrap();
    let want = [A, A, B, B, A, A, B, B, C, C, D, D, C, C, D, D];
    for (i, w) in want.iter().enumerate() {
        assert_eq!(px(&s, i), *w, "stretch pixel {i}");
    }
    let c = transcode(&quad(), 4, 2, Fit::Contain, false, CAP).unwrap();
    let want = [K, A, B, K, K, C, D, K];
    for (i, w) in want.iter().enumerate() {
        assert_eq!(px(&c, i), *w, "contain pixel {i}");
    }
    let v = transcode(&quad(), 4, 2, Fit::Cover, false, CAP).unwrap();
    let want = [A, A, B, B, A, A, B, B];
    for (i, w) in want.iter().enumerate() {
        assert_eq!(px(&v, i), *w, "cover pixel {i}");
    }
    assert_eq!(c.bytes.len(), 4 * 2 * 3);
}

fn checker() -> Vec<u8> {
    let mut p = Vec::new();
    for y in 0..4 {
        for x in 0..4 {
            p.push(if (x + y) % 2 == 0 {
                [255, 255, 255]
            } else {
                [0, 0, 0]
            });
        }
    }
    png(4, 4, &p)
}

#[test]
fn a_picture_that_shrinks_is_filtered_not_picked() {
    let s = transcode(&checker(), 2, 2, Fit::Stretch, false, CAP).unwrap();
    for i in 0..4 {
        let p = px(&s, i);
        assert!(
            p[0] > 0 && p[0] < 255,
            "pixel {i} is {p:?}: the triangle filter blends"
        );
    }
    let again = transcode(&checker(), 2, 2, Fit::Stretch, false, CAP).unwrap();
    assert_eq!(s, again, "the same input gives the same bytes");
    let c = transcode(&checker(), 2, 1, Fit::Cover, false, CAP).unwrap();
    assert_eq!(c.bytes.len(), 6);
    let k = transcode(&checker(), 2, 1, Fit::Contain, false, CAP).unwrap();
    assert_eq!(k.bytes.len(), 6);
}

#[test]
fn one_pixel_high_and_8192_wide() {
    let wide = png(8192, 1, &vec![[9, 9, 9]; 8192]);
    assert_eq!(inspect(&wide).unwrap().width, 8192);
    let f = transcode(&wide, 64, 32, Fit::Contain, false, CAP).unwrap();
    assert_eq!(f.bytes.len(), 64 * 32 * 3);
    // 64 wide, 1 high (round(1 * 64/8192) = 0 is clamped to 1), centred at row 15.
    assert_eq!(px(&f, 15 * 64 + 10), [9, 9, 9]);
    assert_eq!(px(&f, 14 * 64 + 10), K);
    let f = transcode(&wide, 64, 32, Fit::Cover, false, CAP).unwrap();
    assert_eq!(f.bytes.len(), 64 * 32 * 3);
}

#[test]
fn transparency_is_drawn_over_black() {
    let mut out = Vec::new();
    image::codecs::png::PngEncoder::new(&mut out)
        .write_image(&[255, 255, 255, 0], 1, 1, image::ExtendedColorType::Rgba8)
        .unwrap();
    let f = transcode(&out, 1, 1, Fit::Stretch, false, CAP).unwrap();
    assert_eq!(f.bytes, vec![0, 0, 0]);
}

#[test]
fn a_gifs_second_frame_covers_part_of_the_picture() {
    let second = Fr {
        left: 0,
        top: 0,
        w: 1,
        h: 1,
        pixels: vec![1],
        delay: 10,
        dispose: gif::DisposalMethod::Keep,
    };
    let g = gif_of(2, 1, &[full(2, 1, 0, 10), second]);
    let f = transcode(&g, 2, 1, Fit::Stretch, false, CAP).unwrap();
    assert_eq!(f.frames, 2);
    assert_eq!(f.delays_ms, vec![100]);
    assert_eq!(&f.bytes[..6], &[255, 0, 0, 255, 0, 0]);
    assert_eq!(
        &f.bytes[6..],
        &[0, 255, 0, 255, 0, 0],
        "the first frame's red is kept under the second"
    );
    // Disposal to background clears the first frame before the second is drawn.
    let mut first = full(2, 1, 0, 10);
    first.dispose = gif::DisposalMethod::Background;
    let second = Fr {
        left: 0,
        top: 0,
        w: 1,
        h: 1,
        pixels: vec![1],
        delay: 10,
        dispose: gif::DisposalMethod::Keep,
    };
    let g = gif_of(2, 1, &[first, second]);
    let f = transcode(&g, 2, 1, Fit::Stretch, false, CAP).unwrap();
    assert_eq!(&f.bytes[6..], &[0, 255, 0, 0, 0, 0]);
    let still = transcode(&g, 2, 1, Fit::Stretch, true, CAP).unwrap();
    assert_eq!(still.frames, 1);
    assert!(still.delays_ms.is_empty());
}

#[test]
fn a_result_over_the_cap_is_refused() {
    let g = gif_of(2, 2, &[full(2, 2, 0, 1), full(2, 2, 1, 1)]);
    invalid(transcode(&g, 2, 2, Fit::Stretch, false, 20), "rule 3");
}

#[tokio::test]
async fn the_pool_runs_two_at_once_and_one_per_account() {
    let pool = Pool::new(PoolLimits {
        total: 2,
        per_account: 1,
        wait: Duration::from_millis(300),
    });
    let gate = Arc::new(std::sync::Barrier::new(2));
    let (release_tx, release_rx) = std::sync::mpsc::channel::<()>();
    let release_rx = Arc::new(std::sync::Mutex::new(release_rx));
    // Two accounts hold a job each.
    let mut held = Vec::new();
    for account in ["a", "b"] {
        let (p, g, r) = (pool.clone(), gate.clone(), release_rx.clone());
        held.push(tokio::spawn(async move {
            p.run(account, move || {
                g.wait();
                let _ = r.lock().unwrap().recv();
                Ok(())
            })
            .await
        }));
    }
    tokio::time::sleep(Duration::from_millis(100)).await;
    // A third account waits for a turn and gets busy.
    assert_eq!(pool.run("c", || Ok(1)).await, Err(Error::Busy));
    // A second job of an account that holds one waits too.
    assert_eq!(pool.run("a", || Ok(1)).await, Err(Error::Busy));
    release_tx.send(()).unwrap();
    release_tx.send(()).unwrap();
    for h in held {
        h.await.unwrap().unwrap();
    }
    assert_eq!(pool.run("c", || Ok(7)).await, Ok(7));
}

#[tokio::test]
async fn a_dropped_caller_keeps_its_permits_until_the_job_ends() {
    let pool = Pool::new(PoolLimits {
        total: 1,
        per_account: 1,
        wait: Duration::from_millis(300),
    });
    let (started_tx, started_rx) = std::sync::mpsc::channel::<()>();
    let (release_tx, release_rx) = std::sync::mpsc::channel::<()>();
    let p = pool.clone();
    let caller = tokio::spawn(async move {
        p.run("a", move || {
            started_tx.send(()).unwrap();
            let _ = release_rx.recv();
            Ok(())
        })
        .await
    });
    tokio::task::spawn_blocking(move || started_rx.recv().unwrap())
        .await
        .unwrap();
    // The request is dropped while its decode still runs.
    caller.abort();
    let _ = caller.await;
    assert_eq!(pool.run("b", || Ok(1)).await, Err(Error::Busy));
    assert_eq!(pool.run("a", || Ok(1)).await, Err(Error::Busy));
    release_tx.send(()).unwrap();
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert_eq!(pool.run("b", || Ok(2)).await, Ok(2));
}

fn limits(total: usize) -> PoolLimits {
    PoolLimits {
        total,
        per_account: 1,
        wait: Duration::from_millis(300),
    }
}

#[tokio::test]
async fn a_turn_makes_the_same_account_and_a_full_pool_wait() {
    let pool = Pool::new(limits(2));
    let a = pool.turn("a").await.unwrap();
    // Same account, the pool has room.
    assert!(matches!(pool.turn("a").await, Err(Error::Busy)));
    let _b = pool.turn("b").await.unwrap();
    // The pool is full.
    assert!(matches!(pool.turn("c").await, Err(Error::Busy)));
    drop(a);
    assert!(pool.turn("c").await.is_ok());
}

#[tokio::test]
async fn a_turn_dropped_without_a_job_gives_its_permits_back_at_once() {
    let pool = Pool::new(limits(1));
    drop(pool.turn("a").await.unwrap());
    let started = std::time::Instant::now();
    let again = pool.turn("a").await;
    assert!(again.is_ok());
    assert!(started.elapsed() < Duration::from_millis(200));
}

#[tokio::test]
async fn a_turn_whose_caller_is_dropped_keeps_its_permits_until_the_job_ends() {
    let pool = Pool::new(limits(1));
    let (started_tx, started_rx) = std::sync::mpsc::channel::<()>();
    let (release_tx, release_rx) = std::sync::mpsc::channel::<()>();
    let turn = pool.turn("a").await.unwrap();
    let caller = tokio::spawn(async move {
        turn.run(move || {
            started_tx.send(()).unwrap();
            let _ = release_rx.recv();
            Ok(())
        })
        .await
    });
    tokio::task::spawn_blocking(move || started_rx.recv().unwrap())
        .await
        .unwrap();
    caller.abort();
    let _ = caller.await;
    assert!(matches!(pool.turn("a").await, Err(Error::Busy)));
    assert!(matches!(pool.turn("b").await, Err(Error::Busy)));
    release_tx.send(()).unwrap();
    let mut got = false;
    for _ in 0..50 {
        if pool.turn("b").await.is_ok() {
            got = true;
            break;
        }
    }
    assert!(got);
}

#[test]
fn an_exif_orientation_is_applied() {
    // A 4x2 JPEG whose EXIF says "rotate 90" is 2x4.
    let j = jpeg(8, 4);
    let mut with = Vec::new();
    with.extend_from_slice(&j[..2]);
    let mut exif =
        b"Exif\0\0MM\0\x2a\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0\x06\0\0\0\0\0\0".to_vec();
    let mut app1 = vec![0xff, 0xe1];
    app1.extend_from_slice(&u16::try_from(exif.len() + 2).unwrap().to_be_bytes());
    app1.append(&mut exif);
    with.extend_from_slice(&app1);
    with.extend_from_slice(&j[2..]);
    let i = inspect(&with).unwrap();
    assert_eq!((i.width, i.height), (4, 8));
}
