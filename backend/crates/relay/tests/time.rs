//! The stub's `time` (spec 247 AC-11): the frame, its place after the hello, the event, each refused option.

mod common;

use std::time::Duration;

use common::{Config, Rig, Ws, base_config, start};
use futures_util::{SinkExt, StreamExt};
use panelator_relay::challenge::{ChallengeConfig, Followup};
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

fn time_config(start_ms: Option<u64>) -> TimeConfig {
    TimeConfig {
        start_ms,
        timezone: "Asia/Kolkata".into(),
        rule: "IST-5:30".into(),
        started: std::time::Instant::now(),
    }
}

async fn rig(time: Option<TimeConfig>, screen: bool) -> Rig {
    start(Config {
        time,
        push: screen.then(|| push::from_json(SCREEN).unwrap()),
        down_rate: 50,
        down_size: 32,
        ..base_config()
    })
    .await
}

async fn next_binary(ws: &mut Ws) -> Vec<u8> {
    timeout(Duration::from_secs(10), async {
        loop {
            match ws.next().await.expect("closed").expect("error") {
                Message::Binary(b) => return b.to_vec(),
                Message::Close(_) => panic!("closed"),
                _ => {}
            }
        }
    })
    .await
    .expect("no frame")
}

#[tokio::test]
async fn time_follows_the_hello_and_the_event_reports_it() {
    let mut rig = rig(Some(time_config(Some(1_798_761_600_000))), false).await;
    let mut ws = rig.connect().await;
    ws.send(Message::Binary(hello().into())).await.unwrap();
    let first = next_binary(&mut ws).await;
    let BackendMessage::Time(t) = decode_backend_message(&first).unwrap() else {
        panic!("expected a time")
    };
    assert!(t.unix_ms >= 1_798_761_600_000 && t.unix_ms < 1_798_761_600_000 + 10_000);
    assert_eq!(
        (t.timezone.as_str(), t.rule.as_str()),
        ("Asia/Kolkata", "IST-5:30")
    );
    let event = rig.event("time").await;
    assert_eq!(event["conn"], 1);
    assert_eq!(event["unix_ms"], t.unix_ms);
    assert_eq!(event["timezone"], "Asia/Kolkata");
    assert_eq!(event["rule"], "IST-5:30");
    assert_eq!(event["bytes"], first.len());
    // The filler follows.
    assert!(decode_backend_message(&next_binary(&mut ws).await).is_err());
    rig.stop();
}

#[tokio::test]
async fn time_follows_the_push_and_precedes_any_filler() {
    let mut rig = rig(Some(time_config(None)), true).await;
    let mut ws = rig.connect().await;
    ws.send(Message::Binary(hello().into())).await.unwrap();
    assert!(matches!(
        decode_backend_message(&next_binary(&mut ws).await).unwrap(),
        BackendMessage::ConfigPush(_)
    ));
    let BackendMessage::Time(t) = decode_backend_message(&next_binary(&mut ws).await).unwrap()
    else {
        panic!("expected a time after the push")
    };
    // The host's clock: within a minute of now.
    let now = u64::try_from(
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_millis(),
    )
    .unwrap();
    assert!(t.unix_ms.abs_diff(now) < 60_000);
    assert!(decode_backend_message(&next_binary(&mut ws).await).is_err());
    rig.event("push").await;
    rig.event("time").await;
    rig.stop();
}

#[tokio::test]
async fn the_time_advances_with_the_stub_and_each_connection_gets_one() {
    let mut rig = rig(Some(time_config(Some(1_000))), false).await;
    let mut times = vec![];
    for _ in 0..2 {
        let mut ws = rig.connect().await;
        ws.send(Message::Binary(hello().into())).await.unwrap();
        let BackendMessage::Time(t) = decode_backend_message(&next_binary(&mut ws).await).unwrap()
        else {
            panic!()
        };
        times.push(t.unix_ms);
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert!(times[1] > times[0], "{times:?}");
    rig.stop();
}

/// Answers the challenge with a fresh key.
async fn answer(ws: &mut Ws, c: &panelator_wire::Challenge) {
    let nonce = panelator_wire::decode_base64url(&c.nonce, 32).unwrap();
    let rng = ring::rand::SystemRandom::new();
    let pkcs8 = ring::signature::EcdsaKeyPair::generate_pkcs8(
        &ring::signature::ECDSA_P256_SHA256_FIXED_SIGNING,
        &rng,
    )
    .unwrap();
    let pair = ring::signature::EcdsaKeyPair::from_pkcs8(
        &ring::signature::ECDSA_P256_SHA256_FIXED_SIGNING,
        pkcs8.as_ref(),
        &rng,
    )
    .unwrap();
    let sig = pair
        .sign(&rng, &panelator_relay::service::signed_bytes(&nonce))
        .unwrap();
    let auth = encode(&BoardMessage::Auth(panelator_wire::Auth {
        public_key: panelator_wire::base64url(ring::signature::KeyPair::public_key(&pair).as_ref()),
        signature: panelator_wire::base64url(sig.as_ref()),
    }));
    ws.send(Message::Binary(auth.into())).await.unwrap();
}

#[tokio::test]
async fn a_valid_auth_is_followed_by_its_frames_then_the_time() {
    let challenge = ChallengeConfig {
        followup: Some(Followup::ClaimCode("ABCD-2345".into())),
        auth_timeout: Duration::from_secs(10),
    };
    let mut rig = start(Config {
        challenge: Some(challenge),
        time: Some(time_config(Some(5))),
        down_rate: 50,
        ..base_config()
    })
    .await;
    let mut ws = rig.connect().await;
    ws.send(Message::Binary(hello().into())).await.unwrap();
    let BackendMessage::Challenge(c) = decode_backend_message(&next_binary(&mut ws).await).unwrap()
    else {
        panic!("expected a challenge")
    };
    answer(&mut ws, &c).await;
    assert!(matches!(
        decode_backend_message(&next_binary(&mut ws).await).unwrap(),
        BackendMessage::ClaimCode(_)
    ));
    assert!(matches!(
        decode_backend_message(&next_binary(&mut ws).await).unwrap(),
        BackendMessage::Time(_)
    ));
    rig.stop();
}

#[tokio::test]
async fn a_factory_reset_sends_no_time() {
    let challenge = ChallengeConfig {
        followup: Some(Followup::FactoryReset),
        auth_timeout: Duration::from_secs(10),
    };
    let mut rig = start(Config {
        challenge: Some(challenge),
        time: Some(time_config(None)),
        ..base_config()
    })
    .await;
    let mut ws = rig.connect().await;
    ws.send(Message::Binary(hello().into())).await.unwrap();
    let BackendMessage::Challenge(c) = decode_backend_message(&next_binary(&mut ws).await).unwrap()
    else {
        panic!("expected a challenge")
    };
    answer(&mut ws, &c).await;
    assert!(matches!(
        decode_backend_message(&next_binary(&mut ws).await).unwrap(),
        BackendMessage::FactoryReset
    ));
    rig.event("sent").await;
    rig.stop();
    while let Some(e) = rig.events.recv().await {
        assert_ne!(e["event"], "time", "{e}");
    }
}

#[tokio::test]
async fn without_the_option_no_time_is_sent() {
    let mut rig = rig(None, true).await;
    let mut ws = rig.connect().await;
    ws.send(Message::Binary(hello().into())).await.unwrap();
    for _ in 0..4 {
        let frame = next_binary(&mut ws).await;
        assert!(!matches!(
            decode_backend_message(&frame),
            Ok(BackendMessage::Time(_))
        ));
    }
    rig.stop();
    while let Some(e) = rig.events.recv().await {
        assert_ne!(e["event"], "time", "{e}");
    }
}

fn stub(extra: &[&str]) -> std::process::Output {
    let dir = tempfile::tempdir().unwrap();
    let certs = dir.path().join("certs");
    panelator_relay::certs::write_set(&certs, &["localhost".into()], 1, false).unwrap();
    std::process::Command::new(env!("CARGO_BIN_EXE_panelator-relay-stub"))
        .args(["serve", "--listen", "127.0.0.1:0", "--tls-cert"])
        .arg(certs.join("server.pem"))
        .arg("--tls-key")
        .arg(certs.join("server.key"))
        .args(extra)
        .output()
        .unwrap()
}

#[test]
fn each_refused_option_exits_with_status_2_without_listening() {
    for (extra, named) in [
        (vec!["--time", "--time-zone", "Not A Zone"], "--time-zone"),
        (vec!["--time", "--time-zone", ""], "--time-zone"),
        (vec!["--time", "--time-rule", "has space"], "--time-rule"),
        (vec!["--time", "--time-rule", ""], "--time-rule"),
        (vec!["--time-zone", "UTC"], "--time-zone"),
        (vec!["--time-rule", "UTC0"], "--time-rule"),
        (vec!["--time-start-ms", "1"], "--time-start-ms"),
        (
            vec!["--time", "--time-start-ms", "9007199254740992"],
            "--time-start-ms",
        ),
    ] {
        let output = stub(&extra);
        assert_eq!(output.status.code(), Some(2), "{extra:?}");
        assert!(output.stdout.is_empty(), "{extra:?}: it listened");
        let stderr = String::from_utf8_lossy(&output.stderr);
        assert!(stderr.contains(named), "{extra:?}: {stderr}");
    }
}
