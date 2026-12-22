//! The asset types of spec 349 AC-1 to AC-3.

use panelator_wire::{
    ASSET_CHUNK_BYTES, AssetBegin, AssetChunk, BackendMessage, BoardMessage, DecodeError, Fit,
    HeldAsset, Hello, ImageAsset, ImageFrames, MAX_ASSET_BYTES, Panel, base64url,
    decode_backend_message, decode_board_message, encode,
};

const UUID: &str = "6f1c1c2e-5a0b-4f0e-9d52-0c7a4f7f2b11";

#[test]
fn a_null_fit_is_refused_and_an_absent_one_is_contain() {
    let bad = format!(r#"{{"asset":"{UUID}","fit":null}}"#);
    assert!(serde_json::from_str::<ImageAsset>(&bad).is_err());
    let ok: ImageAsset = serde_json::from_str(&format!(r#"{{"asset":"{UUID}"}}"#)).unwrap();
    assert_eq!(ok.fit, Fit::Contain);
    assert_eq!(
        serde_json::to_string(&ok).unwrap(),
        format!(r#"{{"asset":"{UUID}"}}"#)
    );
    let schema = serde_json::to_string(&schemars::schema_for!(ImageAsset)).unwrap();
    assert!(!schema.contains(r#""null""#), "{schema}");
}

#[test]
fn frames_delays_are_the_shortest_list() {
    let frames = |frames, delays_ms| ImageFrames {
        name: format!("{UUID}-8x8-contain"),
        width: 8,
        height: 8,
        frames,
        delays_ms,
    };
    assert!(frames(1, vec![]).validate().is_ok());
    assert!(frames(1, vec![100]).validate().is_err());
    assert!(frames(4, vec![100, 200]).validate().is_ok());
    assert!(
        frames(4, vec![100, 100]).validate().is_err(),
        "not the shortest"
    );
    assert!(frames(4, vec![]).validate().is_err());
    assert!(frames(2, vec![19, 20]).validate().is_err());
    assert!(frames(2, vec![60001, 20]).validate().is_err());
    assert!(
        frames(3, vec![100, 200, 100]).validate().is_err(),
        "[100, 200] gives it"
    );
    assert!(frames(3, vec![100, 200, 300]).validate().is_ok());
}

fn begin(bytes: u32) -> AssetBegin {
    AssetBegin {
        name: format!("{UUID}-64x32-cover"),
        width: 64,
        height: 32,
        frames: 2,
        bytes,
        sha256: base64url(&[7; 32]),
    }
}

#[test]
fn a_begin_bytes_is_the_product() {
    assert!(begin(12288).validate().is_ok());
    let problems = begin(12289).validate().unwrap_err();
    assert_eq!(problems[0].pointer, "/bytes");
    let big = AssetBegin {
        width: 4096,
        height: 4096,
        frames: 1,
        bytes: 3_000_001,
        ..begin(0)
    };
    assert!(big.validate().is_err());
    const { assert!(MAX_ASSET_BYTES < 4096 * 4096 * 3) };
}

#[test]
fn a_chunk_is_a_byte_string_with_exact_bytes() {
    let chunk = BackendMessage::AssetChunk(AssetChunk {
        offset: 5,
        data: vec![1, 2, 3],
    });
    let expected: Vec<u8> = [
        &[0xa3u8][..],
        &[0x64],
        b"type",
        &[0x6b],
        b"asset_chunk",
        &[0x66],
        b"offset",
        &[0x05],
        &[0x64],
        b"data",
        &[0x43, 1, 2, 3],
    ]
    .concat();
    assert_eq!(encode(&chunk), expected);
    assert_eq!(decode_backend_message(&expected).unwrap(), chunk);
    let json = serde_json::to_string(&chunk).unwrap();
    assert!(json.contains(r#""data":"AQID""#), "{json}");
    assert_eq!(
        serde_json::from_str::<BackendMessage>(&json).unwrap(),
        chunk
    );
    // Text in the place of the bytes is a shape error.
    let mut text = expected.clone();
    let n = text.len();
    text.splice(n - 4.., [0x63, b'a', b'b', b'c']);
    assert!(matches!(
        decode_backend_message(&text),
        Err(DecodeError::Shape { .. })
    ));
    let empty = BackendMessage::AssetChunk(AssetChunk {
        offset: 0,
        data: vec![],
    });
    assert!(matches!(
        decode_backend_message(&encode(&empty)),
        Err(DecodeError::Limit(_))
    ));
    let long = BackendMessage::AssetChunk(AssetChunk {
        offset: 0,
        data: vec![0; ASSET_CHUNK_BYTES + 1],
    });
    assert!(decode_backend_message(&encode(&long)).is_err());
}

#[test]
fn a_hello_without_assets_keeps_its_bytes_and_one_with_them_round_trips() {
    let plain = BoardMessage::Hello(Hello {
        firmware_version: "1".into(),
        panel: Panel {
            width: 64,
            height: 32,
        },
        assets: None,
    });
    let bytes = encode(&plain);
    assert!(!bytes.windows(6).any(|w| w == b"assets"));
    assert_eq!(decode_board_message(&bytes).unwrap(), plain);
    let held = BoardMessage::Hello(Hello {
        firmware_version: "1".into(),
        panel: Panel {
            width: 64,
            height: 32,
        },
        assets: Some(vec![HeldAsset {
            name: "a".into(),
            bytes: 9,
        }]),
    });
    assert_eq!(decode_board_message(&encode(&held)).unwrap(), held);
    let twice = BoardMessage::Hello(Hello {
        firmware_version: "1".into(),
        panel: Panel {
            width: 64,
            height: 32,
        },
        assets: Some(vec![
            HeldAsset {
                name: "a".into(),
                bytes: 9,
            },
            HeldAsset {
                name: "a".into(),
                bytes: 9,
            },
        ]),
    });
    assert!(matches!(
        decode_board_message(&encode(&twice)),
        Err(DecodeError::Limit(_))
    ));
}
