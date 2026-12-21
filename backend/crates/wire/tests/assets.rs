//! The asset messages (spec 349 AC-2, AC-3).

use panelator_wire::{
    AssetBegin, AssetChunk, AssetDrop, BackendMessage, BoardMessage, HeldAsset, Hello, Panel,
    base64url, decode_backend_message, decode_board_message, encode,
};

fn chunk(data: Vec<u8>) -> BackendMessage {
    BackendMessage::AssetChunk(AssetChunk { offset: 0, data })
}

#[test]
fn exact_bytes_of_a_chunk() {
    let mut want = vec![0xa3, 0x64];
    want.extend(b"type");
    want.push(0x6b);
    want.extend(b"asset_chunk");
    want.push(0x66);
    want.extend(b"offset");
    want.push(0x00);
    want.push(0x64);
    want.extend(b"data");
    want.extend([0x43, 1, 2, 3]);
    let message = chunk(vec![1, 2, 3]);
    assert_eq!(encode(&message), want);
    assert_eq!(decode_backend_message(&want), Ok(message));
}

#[test]
fn chunk_in_json_is_base64url() {
    let message = chunk(vec![1, 2, 3, 4]);
    let json = serde_json::to_string(&message).unwrap();
    assert_eq!(json, r#"{"type":"asset_chunk","offset":0,"data":"AQIDBA"}"#);
    assert_eq!(
        serde_json::from_str::<BackendMessage>(&json).unwrap(),
        message
    );
}

fn kind(message: &BackendMessage) -> &'static str {
    decode_backend_message(&encode(message)).map_or_else(|e| e.kind(), |_| "ok")
}

#[test]
fn limits() {
    assert_eq!(kind(&chunk(vec![0; 16384])), "ok");
    assert_eq!(kind(&chunk(vec![0; 16385])), "limit");
    assert_eq!(kind(&chunk(Vec::new())), "limit");

    let begin = |width, height, frames, bytes| {
        BackendMessage::AssetBegin(AssetBegin {
            name: "a".into(),
            width,
            height,
            frames,
            bytes,
            sha256: base64url(&[0; 32]),
        })
    };
    assert_eq!(kind(&begin(100, 100, 100, 3_000_000)), "ok");
    assert_eq!(kind(&begin(100, 100, 101, 3_030_000)), "limit");
    assert_eq!(kind(&begin(4096, 4096, 512, 3)), "limit");
    assert_eq!(kind(&begin(4097, 1, 1, 12291)), "limit");

    let drop = |names: Vec<String>| BackendMessage::AssetDrop(AssetDrop { names });
    let many = |n: usize| (0..n).map(|i| format!("a{i}")).collect();
    assert_eq!(kind(&drop(many(64))), "ok");
    assert_eq!(kind(&drop(many(65))), "limit");
    assert_eq!(kind(&drop(vec!["a".into(), "a".into()])), "limit");
    assert_eq!(kind(&drop(vec!["-a".into()])), "limit");
}

#[test]
fn a_hello_lists_at_most_64_assets() {
    let hello = |n: usize, bytes| {
        let message = BoardMessage::Hello(Hello {
            firmware_version: "1".into(),
            panel: Panel {
                width: 64,
                height: 32,
            },
            assets: Some(
                (0..n)
                    .map(|i| HeldAsset {
                        name: format!("a{i}"),
                        bytes,
                    })
                    .collect(),
            ),
        });
        decode_board_message(&encode(&message)).map_or_else(|e| e.kind(), |_| "ok")
    };
    assert_eq!(hello(0, 1), "ok");
    assert_eq!(hello(64, 3_000_000), "ok");
    assert_eq!(hello(65, 1), "limit");
    assert_eq!(hello(1, 0), "limit");
    assert_eq!(hello(1, 3_000_001), "limit");
}

#[test]
fn an_explicit_null_fit_is_refused() {
    use panelator_wire::ImageAsset;
    let id = "6f1c1c2e-5a0b-4f0e-9d52-0c7a4f7f2b11";
    let absent: ImageAsset = serde_json::from_str(&format!(r#"{{"asset":"{id}"}}"#)).unwrap();
    assert_eq!(absent.fit, None);
    let cover: ImageAsset =
        serde_json::from_str(&format!(r#"{{"asset":"{id}","fit":"cover"}}"#)).unwrap();
    assert!(cover.fit.is_some());
    assert!(
        serde_json::from_str::<ImageAsset>(&format!(r#"{{"asset":"{id}","fit":null}}"#)).is_err()
    );
}
