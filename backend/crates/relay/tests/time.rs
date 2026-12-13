//! The stub's `time` message (spec 247 AC-11): the frame, its order after the hello, a push and a valid auth, the event,
//! each refused option, and nothing without the option.

mod common;

use std::process::Command;
use std::time::Duration;

use common::{Config, Rig, Ws, base_config, start};
use futures_util::{SinkExt, StreamExt};
use panelator_relay::push;
use panelator_relay::time::TimeConfig;
use panelator_wire::{BackendMessage, BoardMessage, Hello, Panel, decode_backend_message, encode};
use tokio::time::timeout;
use tokio_tungstenite::tungstenite::Message;

const SCREEN: &str = r#"{"panel":{"width":64,"height":32},"placements":[{"id":"a","widget":{"namespace":"panelator","name":"clock","version":"0.1.0"},"x":0,"y":0,"width":64,"height":32,"z":0,"config":{}}]}"#;

fn hello() -> Vec<u8> {
    encode(&BoardMessage::Hello(Hello {
        firmware_version: "0.4.1".into(),
        panel: Panel {
            width: 64,
            height: 32,
        },
    }))
}

fn time_config(start_ms: Option<u64>, zone: &str, rule: &str) -> TimeConfig {
    TimeConfig::new(start_ms, zone.into(), rule.into()).unwrap()
}

async fn rig(time: Option<TimeConfig>, screen: bool) -> Rig {
    start(Config {
        time,
        push: screen.then(|| push::from_json(SCREEN).unwrap()),
        down_rate: 50,
        ..base_config()
    })
    .await
}

/// The decoded backend messages of the next frames, in order, up to and including the first `time`.
async fn until_time(ws: &mut Ws) -> Vec<BackendMessage> {
    let mut seen = vec![];
    timeout(Duration::from_secs(5), async {
        loop {
            let Message::Binary(b) = ws.next().await.expect("the stream ended").unwrap() else {
                continue;
            };
            if let Ok(m) = decode_backend_message(&b) {
                let done = matches!(m, BackendMessage::Time(_));
                seen.push(m);
                if done {
                    return;
                }
            }
        }
    })
    .await
    .unwrap();
    seen
}

#[tokio::test]
async fn a_time_follows_the_hello_before_any_filler() {
    let cfg = time_config(Some(1_000), "Asia/Kolkata", "IST-5:30");
    let mut rig = rig(Some(cfg), false).await;
    let mut ws = rig.connect().await;
    ws.send(Message::Binary(hello().into())).await.unwrap();
    // The first frame after the hello is the time: filler would not decode, and none came first.
    let Message::Binary(first) = ws.next().await.unwrap().unwrap() else {
        panic!("binary")
    };
    let BackendMessage::Time(t) = decode_backend_message(&first).unwrap() else {
        panic!("the first frame is a time")
    };
    assert_eq!(
        (t.timezone.as_str(), t.rule.as_str()),
        ("Asia/Kolkata", "IST-5:30")
    );
    assert!((1_000..5_000).contains(&t.unix_ms), "{}", t.unix_ms);
    let event = rig.event("time").await;
    assert_eq!(event["unix_ms"], t.unix_ms);
    assert_eq!(event["timezone"], "Asia/Kolkata");
    assert_eq!(event["rule"], "IST-5:30");
    assert_eq!(event["bytes"], first.len());
    assert!(event["conn"].is_u64());
    rig.stop();
}

#[tokio::test]
async fn the_time_follows_the_push() {
    let mut rig = rig(Some(time_config(None, "UTC", "UTC0")), true).await;
    let mut ws = rig.connect().await;
    ws.send(Message::Binary(hello().into())).await.unwrap();
    let seen = until_time(&mut ws).await;
    assert!(matches!(seen[0], BackendMessage::ConfigPush(_)), "{seen:?}");
    assert!(matches!(seen[1], BackendMessage::Time(_)));
    assert_eq!(seen.len(), 2);
    rig.event("push").await;
    rig.event("time").await;
    rig.stop();
}

#[tokio::test]
async fn without_the_option_no_time_is_sent() {
    let mut rig = rig(None, true).await;
    let mut ws = rig.connect().await;
    ws.send(Message::Binary(hello().into())).await.unwrap();
    let got = timeout(Duration::from_millis(600), until_time(&mut ws)).await;
    assert!(got.is_err(), "a time arrived without --time");
    rig.stop();
}

#[test]
fn each_refused_option_exits_2_naming_the_problem() {
    const BIN: &str = env!("CARGO_BIN_EXE_panelator-relay-stub");
    let dir = tempfile::tempdir().unwrap();
    let made = Command::new(BIN)
        .args([
            "gen-cert",
            "--out",
            dir.path().to_str().unwrap(),
            "--san",
            "localhost",
        ])
        .output()
        .unwrap();
    assert_eq!(made.status.code(), Some(0));
    let cert = dir.path().join("server.pem");
    let key = dir.path().join("server.key");
    for (extra, word) in [
        (&["--time", "--time-zone", "bad zone"][..], "--time-zone"),
        (&["--time", "--time-rule", "bad rule"][..], "--time-rule"),
        (&["--time-zone", "UTC"][..], "--time"),
        (&["--time-rule", "UTC0"][..], "--time"),
        (&["--time-start-ms", "5"][..], "--time"),
    ] {
        let mut args = vec![
            "serve",
            "--tls-cert",
            cert.to_str().unwrap(),
            "--tls-key",
            key.to_str().unwrap(),
        ];
        args.extend_from_slice(extra);
        let out = Command::new(BIN).args(&args).output().unwrap();
        assert_eq!(out.status.code(), Some(2), "{extra:?}");
        assert!(out.stdout.is_empty(), "{extra:?} listened");
        let err = String::from_utf8_lossy(&out.stderr);
        assert!(err.contains(word), "{extra:?}: {err}");
    }
    // A start time above 2^53 - 1 is refused by the option's range.
    let out = Command::new(BIN)
        .args([
            "serve",
            "--tls-cert",
            cert.to_str().unwrap(),
            "--tls-key",
            key.to_str().unwrap(),
            "--time",
            "--time-start-ms",
            "9007199254740992",
        ])
        .output()
        .unwrap();
    assert_eq!(out.status.code(), Some(2));
}
