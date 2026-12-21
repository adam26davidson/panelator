//! Spec 349 AC-9, AC-11 and AC-13.
#![allow(clippy::needless_pass_by_value)] // Test helpers take what the call sites build.

use std::io::Cursor;
use std::sync::{Arc, mpsc};
use std::time::Duration;

use image::codecs::gif::GifEncoder;
use image::{Delay, DynamicImage, Frame, ImageFormat, Rgb, RgbImage, Rgba, RgbaImage};
use panelator_workers::{Busy, Fit, Target, Workers, inspect, transcode};

fn file(picture: DynamicImage, format: ImageFormat) -> Vec<u8> {
    let mut out = Cursor::new(Vec::new());
    picture.write_to(&mut out, format).expect("encodes");
    out.into_inner()
}

fn png(picture: RgbImage) -> Vec<u8> {
    file(picture.into(), ImageFormat::Png)
}

fn solid(w: u32, h: u32, c: [u8; 3]) -> RgbImage {
    RgbImage::from_pixel(w, h, Rgb(c))
}

fn gif(w: u32, h: u32, delays: &[u32]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut encoder = GifEncoder::new(&mut out);
    for (i, &ms) in delays.iter().enumerate() {
        let shade = if i % 2 == 0 { 0 } else { 255 };
        let buffer = RgbaImage::from_pixel(w, h, Rgba([shade, shade, shade, 255]));
        let delay = Delay::from_numer_denom_ms(ms, 1);
        encoder
            .encode_frame(Frame::from_parts(buffer, 0, 0, delay))
            .expect("a frame");
    }
    drop(encoder);
    out
}

fn refused(data: &[u8], needle: &str) {
    let message = inspect(data).expect_err("refused").0;
    assert!(message.contains(needle), "{message}");
}

#[test]
fn each_format_is_read() {
    for format in [ImageFormat::Png, ImageFormat::Jpeg] {
        let info = inspect(&file(solid(5, 3, [9, 9, 9]).into(), format)).expect("accepted");
        assert_eq!((info.width, info.height, info.frames), (5, 3, 1));
        assert!(info.delays_ms.is_empty());
    }
    let info = inspect(&gif(4, 2, &[100, 200, 300])).expect("accepted");
    assert_eq!((info.width, info.height, info.frames), (4, 2, 3));
    assert_eq!(info.delays_ms, [100, 200, 300]);
    let one = inspect(&gif(4, 2, &[500])).expect("a still");
    assert_eq!((one.frames, one.delays_ms.len()), (1, 0));
}

#[test]
fn delay_rules() {
    let info = inspect(&gif(1, 1, &[0, 10, 20, 60000, 65000])).expect("accepted");
    assert_eq!(info.delays_ms, [100, 100, 20, 60000, 60000]);
}

#[test]
fn each_rule_of_an_upload() {
    refused(b"not an image", "PNG, JPEG or GIF");
    refused(b"BM\0\0\0\0\0\0\0\0", "PNG, JPEG or GIF");
    for whole in [
        png(solid(40, 40, [1, 2, 3])),
        file(solid(40, 40, [1, 2, 3]).into(), ImageFormat::Jpeg),
        gif(40, 40, &[100, 100]),
    ] {
        refused(&whole[..whole.len() - 1], "to its end");
        refused(&whole[..whole.len() / 2], "to its end");
    }
    refused(&png(solid(8193, 1, [0; 3])), "8192");
    refused(&png(solid(5001, 5000, [0; 3])), "25000000");
    refused(&gif(1, 1, &[100; 513]), "512");
    // A header that claims a huge gif, with no pixel behind it that could hold it.
    let mut huge = gif(1, 1, &[100]);
    huge[6..10].copy_from_slice(&[0xff, 0xff, 0xff, 0xff]);
    refused(&huge, "8192");
    let mut many = gif(1, 1, &[100; 30]);
    many[6..10].copy_from_slice(&[0x00, 0x20, 0x00, 0x08]);
    refused(&many, "500000000");
}

#[test]
fn a_jpegs_orientation_is_applied() {
    let jpeg = file(solid(6, 2, [50, 50, 50]).into(), ImageFormat::Jpeg);
    // An APP1 Exif segment holding orientation 6 (turn a quarter clockwise).
    let mut exif = vec![0xff, 0xe1, 0x00, 0x22];
    exif.extend(b"Exif\0\0MM\0\x2a\0\0\0\x08\0\x01");
    exif.extend([0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0]);
    let mut turned = jpeg[..2].to_vec();
    turned.extend(exif);
    turned.extend(&jpeg[2..]);
    let info = inspect(&turned).expect("accepted");
    assert_eq!((info.width, info.height), (2, 6));
}

fn one(data: &[u8], width: u16, height: u16, fit: Fit) -> Vec<u8> {
    let target = Target { width, height, fit };
    let out = transcode(data, &[target], false)
        .expect("transcodes")
        .remove(0);
    assert_eq!(out, transcode(data, &[target], false).expect("again")[0]);
    out
}

#[test]
fn a_picture_that_grows_keeps_its_pixels() {
    let mut picture = solid(2, 1, [10, 20, 30]);
    picture.put_pixel(1, 0, Rgb([40, 50, 60]));
    let out = one(&png(picture), 4, 2, Fit::Stretch);
    let row = [10, 20, 30, 10, 20, 30, 40, 50, 60, 40, 50, 60];
    assert_eq!(out, [row, row].concat());
}

#[test]
fn contain_leaves_black_and_cover_crops() {
    let red = png(solid(8, 4, [200, 0, 0]));
    let out = one(&red, 4, 4, Fit::Contain);
    let row = |c: u8| [c, 0, 0].repeat(4);
    assert_eq!(out, [row(0), row(200), row(200), row(0)].concat());
    assert_eq!(one(&red, 4, 4, Fit::Cover), [200, 0, 0].repeat(16));
    assert_eq!(one(&red, 2, 2, Fit::Stretch), [200, 0, 0].repeat(4));
    let line = png(solid(8192, 1, [7, 7, 7]));
    assert_eq!(one(&line, 4, 4, Fit::Stretch), [7; 48]);
    assert_eq!(one(&line, 4, 4, Fit::Cover), [7; 48]);
    let contained = one(&line, 4, 3, Fit::Contain);
    assert_eq!(contained[12..24], [7; 12]);
    assert_eq!(contained[..12], [0; 12]);
}

#[test]
fn transparency_is_drawn_over_black() {
    let half = RgbaImage::from_pixel(1, 1, Rgba([200, 100, 50, 128]));
    let data = file(half.into(), ImageFormat::Png);
    assert_eq!(one(&data, 1, 1, Fit::Stretch), [100, 50, 25]);
}

#[test]
fn a_gifs_frames_follow_each_other() {
    let data = gif(2, 2, &[100, 100]);
    let target = Target {
        width: 1,
        height: 1,
        fit: Fit::Stretch,
    };
    assert_eq!(one(&data, 1, 1, Fit::Stretch), [0, 0, 0, 255, 255, 255]);
    let first = transcode(&data, &[target], true).expect("first");
    assert_eq!(first[0], [0, 0, 0]);
}

#[test]
fn partial_gif_frames_apply_previous_and_background_disposal() {
    use gif::{DisposalMethod, Encoder, Frame as GifFrame};
    use std::borrow::Cow;

    for (disposal, middle) in [
        (DisposalMethod::Previous, [255, 0, 0]),
        (DisposalMethod::Background, [0, 0, 0]),
    ] {
        let mut data = Vec::new();
        let palette = [0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255];
        {
            let mut encoder = Encoder::new(&mut data, 3, 1, &palette).unwrap();
            for (left, pixels, dispose) in [
                (0, vec![1, 1, 1], DisposalMethod::Keep),
                (1, vec![2], disposal),
                (2, vec![3], DisposalMethod::Keep),
            ] {
                let frame = GifFrame {
                    left,
                    top: 0,
                    width: u16::try_from(pixels.len()).unwrap(),
                    height: 1,
                    delay: 2,
                    dispose,
                    transparent: Some(0),
                    buffer: Cow::Owned(pixels),
                    ..GifFrame::default()
                };
                encoder.write_frame(&frame).unwrap();
            }
        }
        let out = one(&data, 3, 1, Fit::Stretch);
        assert_eq!(&out[..9], &[255, 0, 0].repeat(3));
        assert_eq!(&out[9..18], &[255, 0, 0, 0, 255, 0, 255, 0, 0]);
        assert_eq!(&out[18..], &[[255, 0, 0], middle, [0, 0, 255]].concat());
    }
}

#[test]
fn each_fit_grows_with_nearest_and_shrinks_with_triangle() {
    let source = png(RgbImage::from_fn(2, 1, |x, _| {
        if x == 0 { Rgb([0; 3]) } else { Rgb([240; 3]) }
    }));
    for fit in [Fit::Contain, Fit::Cover, Fit::Stretch] {
        assert_eq!(
            one(&source, 4, 2, fit),
            [vec![0; 6], vec![240; 6]].concat().repeat(2)
        );
        assert_eq!(
            one(&source, 1, 1, fit),
            if fit == Fit::Cover {
                vec![0; 3]
            } else {
                vec![120; 3]
            }
        );
    }
}

/// Starts a job that runs until its sender is used or dropped; reports when it began.
fn held(
    workers: &Arc<Workers>,
    account: u128,
) -> (
    mpsc::Sender<()>,
    mpsc::Receiver<()>,
    tokio::task::JoinHandle<Result<(), Busy>>,
) {
    let (release, wait) = mpsc::channel::<()>();
    let (began, begins) = mpsc::channel();
    let workers = workers.clone();
    let task = tokio::spawn(async move {
        workers
            .run(account, move || {
                let _ = began.send(());
                let _ = wait.recv();
            })
            .await
    });
    (release, begins, task)
}

fn starts(begins: &mpsc::Receiver<()>) -> bool {
    begins.recv_timeout(Duration::from_millis(200)).is_ok()
}

#[tokio::test(flavor = "multi_thread")]
async fn two_at_once_and_one_for_an_account() {
    let workers = Arc::new(Workers::new(Duration::from_secs(20)));
    let (a, a_began, a_task) = held(&workers, 1);
    assert!(starts(&a_began));
    let (again, again_began, again_task) = held(&workers, 1);
    assert!(!starts(&again_began), "one for an account");
    let (b, b_began, b_task) = held(&workers, 2);
    assert!(starts(&b_began), "another account is not held up");
    let (c, c_began, c_task) = held(&workers, 3);
    assert!(!starts(&c_began), "two at once");
    drop(a);
    assert!(starts(&c_began) || starts(&again_began));
    drop((again, b, c));
    for task in [a_task, again_task, b_task, c_task] {
        assert_eq!(task.await.expect("joins"), Ok(()));
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_long_wait_is_busy_and_a_gone_caller_keeps_the_place() {
    let workers = Arc::new(Workers::new(Duration::from_millis(100)));
    let (a, a_began, a_task) = held(&workers, 1);
    assert!(starts(&a_began));
    a_task.abort();
    let _ = a_task.await;
    assert_eq!(workers.run(1, || ()).await, Err(Busy));
    drop(a);
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert_eq!(workers.run(1, || ()).await, Ok(()));
}

#[test]
fn a_damaged_tail_or_a_premature_end_is_refused() {
    // The decoder stops after the pixels, so the checks must read the chunks after them.
    let mut tail = png(solid(40, 40, [1, 2, 3]));
    let last = tail.len() - 1;
    tail[last] ^= 0xff;
    refused(&tail, "to its end");
    let mut middle = png(solid(40, 40, [1, 2, 3]));
    middle[40] ^= 0x01;
    refused(&middle, "to its end");
    // A scan cut short that still ends with an end-of-image marker.
    let noise = RgbImage::from_fn(96, 96, |x, y| {
        Rgb([
            (x * 37 + y * 11).to_le_bytes()[0],
            (x * y).to_le_bytes()[0],
            (x ^ y).to_le_bytes()[0],
        ])
    });
    let jpeg = file(noise.into(), ImageFormat::Jpeg);
    inspect(&jpeg).expect("the whole file is accepted");
    let mut cut = jpeg[..jpeg.len() / 2].to_vec();
    cut.extend([0xff, 0xd9]);
    refused(&cut, "to its end");
}

#[test]
fn a_gif_frame_outside_a_small_picture_is_refused_before_it_is_decoded() {
    let mut data = gif(1, 1, &[100]);
    let at = data
        .windows(9)
        .position(|w| w == [0x2c, 0, 0, 0, 0, 1, 0, 1, 0])
        .expect("an image descriptor");
    data[at + 5..at + 9].copy_from_slice(&[0x89, 0x13, 0x88, 0x13]);
    refused(&data, "within its 1 by 1 picture");
}
