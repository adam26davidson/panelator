//! The stub's assets (spec 376 AC-17): the drop and the begins after a hello that lists assets, the chunks, a refusal,
//! a hello without assets, the events, and the options' refusals.

mod common;

use std::path::Path;
use std::process::Command;
use std::time::Duration;

use common::{Config, Rig, Ws, base_config, start};
use futures_util::{SinkExt, StreamExt};
use panelator_relay::push::AssetConfig;
use panelator_wire::{
    ASSET_CHUNK_BYTES, AssetOutcome, AssetResult, BackendMessage, BoardMessage, HeldAsset, Hello,
    Panel, base64url, decode_backend_message, encode,
};
use tokio::time::timeout;
use tokio_tungstenite::tungstenite::Message;

fn hello(assets: Option<Vec<(&str, u32)>>) -> Vec<u8> {
    encode(&BoardMessage::Hello(Hello {
        firmware_version: "0.4.1".into(),
        panel: Panel {
            width: 64,
            height: 32,
        },
        assets: assets.map(|a| {
            a.into_iter()
                .map(|(name, bytes)| HeldAsset {
                    name: name.into(),
                    bytes,
                })
                .collect()
        }),
    }))
}

fn data(len: usize, seed: u8) -> Vec<u8> {
    (0..len)
        .map(|i| u8::try_from(i % 251).unwrap().wrapping_add(seed))
        .collect()
}

/// `a` (2x2x1, 12 bytes), `big` (100x100x2, 60000 bytes: four chunks), drops `old` and `gone`.
fn config() -> AssetConfig {
    AssetConfig::new(
        vec![
            ("a".into(), 2, 2, 1, data(12, 1)),
            ("big".into(), 100, 100, 2, data(60_000, 2)),
        ],
        vec!["old".into(), "gone".into()],
    )
    .unwrap()
}

async fn rig(assets: Option<AssetConfig>) -> Rig {
    start(Config {
        assets,
        down_rate: 50,
        ..base_config()
    })
    .await
}

async fn next(ws: &mut Ws) -> BackendMessage {
    timeout(Duration::from_secs(5), async {
        loop {
            let Some(Ok(Message::Binary(b))) = ws.next().await else {
                panic!("the stream ended")
            };
            if let Ok(m) = decode_backend_message(&b) {
                return m;
            }
        }
    })
    .await
    .unwrap()
}

async fn result(ws: &mut Ws, name: &str, outcome: AssetOutcome) {
    let frame = encode(&BoardMessage::AssetResult(AssetResult {
        name: name.into(),
        result: outcome,
    }));
    ws.send(Message::Binary(frame.into())).await.unwrap();
}

#[tokio::test]
async fn a_hello_with_assets_gets_one_drop_then_each_missing_asset() {
    let mut rig = rig(Some(config())).await;
    let mut ws = rig.connect().await;
    // The board holds `old` and `a`: `gone` is not listed, so it is not dropped, and `a` is not sent.
    ws.send(Message::Binary(
        hello(Some(vec![("old", 5), ("a", 12)])).into(),
    ))
    .await
    .unwrap();
    let BackendMessage::AssetDrop(d) = next(&mut ws).await else {
        panic!("expected a drop first")
    };
    assert_eq!(d.names, ["old"]);
    let BackendMessage::AssetBegin(b) = next(&mut ws).await else {
        panic!("expected a begin")
    };
    let all = data(60_000, 2);
    assert_eq!(
        (b.name.as_str(), b.width, b.height, b.frames, b.bytes),
        ("big", 100, 100, 2, 60_000)
    );
    assert_eq!(b.sha256.len(), 43);
    let mut got = Vec::new();
    while got.len() < 60_000 {
        let BackendMessage::AssetChunk(c) = next(&mut ws).await else {
            panic!("expected a chunk")
        };
        assert_eq!(c.offset as usize, got.len());
        assert!(c.data.len() <= ASSET_CHUNK_BYTES);
        got.extend_from_slice(&c.data);
    }
    assert_eq!(got, all);
    let _ = base64url(&[]);

    let hello_event = rig.event("hello").await;
    assert_eq!(
        hello_event["assets"],
        serde_json::json!([{"name":"old","bytes":5},{"name":"a","bytes":12}])
    );
    let conn = hello_event["conn"].clone();
    let drop = rig.event("drop").await;
    assert_eq!(
        (drop["conn"].clone(), drop["names"].clone()),
        (conn.clone(), serde_json::json!(["old"]))
    );
    let asset = rig.event("asset").await;
    assert_eq!(asset["name"], "big");
    assert_eq!(asset["bytes"], 60_000);
    assert_eq!(asset["conn"], conn);

    result(&mut ws, "big", AssetOutcome::Stored).await;
    let r = rig.event("asset_result").await;
    assert_eq!(
        (r["conn"].clone(), r["name"].clone(), r["result"].clone()),
        (conn, "big".into(), "stored".into())
    );
    rig.stop();
}

#[tokio::test]
async fn assets_come_in_argument_order_before_any_filler() {
    let mut rig = rig(Some(config())).await;
    let mut ws = rig.connect().await;
    ws.send(Message::Binary(hello(Some(vec![])).into()))
        .await
        .unwrap();
    let mut names = Vec::new();
    // Drop (none listed: no drop), `a` begin and chunk, `big` begin and four chunks.
    for _ in 0..7 {
        match next(&mut ws).await {
            BackendMessage::AssetBegin(b) => names.push(b.name),
            BackendMessage::AssetChunk(_) => {}
            other => panic!("unexpected {other:?}"),
        }
    }
    assert_eq!(names, ["a", "big"]);
    rig.stop();
}

#[tokio::test]
async fn a_refusal_stops_the_chunks_of_that_asset_and_the_next_asset_goes_on() {
    let mut rig = rig(Some(config())).await;
    let mut ws = rig.connect().await;
    ws.send(Message::Binary(hello(Some(vec![])).into()))
        .await
        .unwrap();
    let BackendMessage::AssetBegin(b) = next(&mut ws).await else {
        panic!("expected a begin")
    };
    assert_eq!(b.name, "a");
    result(&mut ws, "a", AssetOutcome::NoSpace).await;
    // No chunk of `a`: the next message is `big`'s begin.
    let BackendMessage::AssetBegin(b) = next(&mut ws).await else {
        panic!("expected the next begin, not a chunk of the refused asset")
    };
    assert_eq!(b.name, "big");
    let r = rig.event("asset_result").await;
    assert_eq!(
        (r["name"].clone(), r["result"].clone()),
        ("a".into(), "no_space".into())
    );
    rig.stop();
}

#[tokio::test]
async fn a_hello_without_assets_gets_no_asset_message_and_no_assets_in_its_event() {
    let mut rig = rig(Some(config())).await;
    let mut ws = rig.connect().await;
    ws.send(Message::Binary(hello(None).into())).await.unwrap();
    let event = rig.event("hello").await;
    assert!(event.get("assets").is_none(), "{event}");
    let seen = timeout(Duration::from_millis(600), async {
        while let Some(Ok(Message::Binary(b))) = ws.next().await {
            if let Ok(m) = decode_backend_message(&b) {
                return Some(m);
            }
        }
        None
    })
    .await;
    assert!(seen.is_err(), "an asset message was sent: {seen:?}");
    rig.stop();
}

#[tokio::test]
async fn pings_and_shutdown_work_while_assets_are_sent() {
    let mut rig = start(Config {
        assets: Some(
            AssetConfig::new(
                vec![("big".into(), 1000, 1000, 1, data(3_000_000, 3))],
                vec![],
            )
            .unwrap(),
        ),
        timings: common::fast_timings(),
        ..base_config()
    })
    .await;
    let mut ws = rig.connect().await;
    ws.send(Message::Binary(hello(Some(vec![])).into()))
        .await
        .unwrap();
    // A client that reads nothing for a while: the stub must still ping and then stop on shutdown.
    tokio::time::sleep(Duration::from_millis(400)).await;
    rig.stop();
    let end = timeout(Duration::from_secs(10), async {
        let mut ping = false;
        while let Some(m) = ws.next().await {
            match m {
                Ok(Message::Ping(_)) => ping = true,
                Ok(Message::Close(_)) | Err(_) => break,
                _ => {}
            }
        }
        ping
    })
    .await
    .unwrap();
    assert!(end, "no ping came while the asset was being sent");
}

const BIN: &str = env!("CARGO_BIN_EXE_panelator-relay-stub");

fn exit_of(dir: &Path, extra: &[&str]) -> (Option<i32>, String) {
    let out = Command::new(BIN)
        .args([
            "serve",
            "--listen",
            "127.0.0.1:0",
            "--tls-cert",
            "c",
            "--tls-key",
            "k",
        ])
        .args(extra)
        .current_dir(dir)
        .output()
        .unwrap();
    (
        out.status.code(),
        String::from_utf8_lossy(&out.stderr).into_owned(),
    )
}

#[test]
fn bad_asset_options_exit_2_naming_the_option() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("f12"), [0u8; 12]).unwrap();
    // The asset options are checked before the certificate files, which do not exist here.
    let cases: Vec<(Vec<&str>, &str)> = vec![
        (vec!["--push-asset", "A:2x2x1:f12"], "--push-asset"),
        (vec!["--push-asset", "a:2x2x1:other"], "--push-asset"),
        (vec!["--push-asset", "a:2x2x2:f12"], "--push-asset"),
        (vec!["--push-asset", "a:0x2x1:f12"], "--push-asset"),
        (vec!["--push-asset", "a:4097x1x1:f12"], "--push-asset"),
        (vec!["--push-asset", "a:2x2x513:f12"], "--push-asset"),
        (vec!["--push-asset", "nonsense"], "--push-asset"),
        (
            vec!["--push-asset", "a:2x2x1:f12", "--push-asset", "a:2x2x1:f12"],
            "--push-asset",
        ),
        (vec!["--drop-asset", "BAD"], "--drop-asset"),
        (
            vec!["--drop-asset", "x", "--drop-asset", "x"],
            "--drop-asset",
        ),
    ];
    for (args, named) in cases {
        let (code, stderr) = exit_of(dir.path(), &args);
        assert_eq!(code, Some(2), "{args:?}: {stderr}");
        assert!(stderr.contains(named), "{args:?}: {stderr}");
    }
}
