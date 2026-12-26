//! The stub's challenge mode (spec 235 AC-18): each event, each close.

mod common;

use std::time::Duration;

use common::{Config, Rig, Ws, base_config, start};
use futures_util::{SinkExt, StreamExt};
use panelator_relay::challenge::{ChallengeConfig, Followup};
use panelator_relay::push;
use panelator_relay::service::{signed_bytes, verify_auth};
use panelator_wire::{
    Auth, BackendMessage, BoardMessage, Hello, Panel, base64url, decode_backend_message,
    decode_base64url, encode,
};
use ring::rand::SystemRandom;
use ring::signature::{ECDSA_P256_SHA256_FIXED_SIGNING, EcdsaKeyPair, KeyPair};
use tokio::time::timeout;
use tokio_tungstenite::tungstenite::Message;

const SCREEN: &str = r#"{"panel":{"width":64,"height":32},"placements":[{"id":"a","widget":{"namespace":"panelator","name":"clock","version":"0.1.0"},"x":0,"y":0,"width":64,"height":32,"z":0,"config":{}}]}"#;

struct Board {
    pair: EcdsaKeyPair,
}

impl Board {
    fn new() -> Self {
        let rng = SystemRandom::new();
        let pkcs8 = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &rng).unwrap();
        let pair = EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, pkcs8.as_ref(), &rng)
            .unwrap();
        Self { pair }
    }
    fn auth(&self, nonce: &[u8], tamper: bool) -> Vec<u8> {
        let mut sig = self
            .pair
            .sign(&SystemRandom::new(), &signed_bytes(nonce))
            .unwrap()
            .as_ref()
            .to_vec();
        if tamper {
            sig[10] ^= 1;
        }
        encode(&BoardMessage::Auth(Auth {
            public_key: base64url(self.pair.public_key().as_ref()),
            signature: base64url(&sig),
        }))
    }
    fn key_sha256(&self) -> String {
        // The relay's own digest helper is private; the stub's hello push digest uses the same one.
        let digest = ring::digest::digest(&ring::digest::SHA256, self.pair.public_key().as_ref());
        digest.as_ref().iter().fold(String::new(), |mut out, b| {
            use std::fmt::Write;
            let _ = write!(out, "{b:02x}");
            out
        })
    }
}

fn hello() -> Vec<u8> {
    encode(&BoardMessage::Hello(Hello {
        assets: None,
        firmware_version: "0.4.1".into(),
        panel: Panel {
            width: 64,
            height: 32,
        },
    }))
}

fn challenge(followup: Option<Followup>, auth_timeout: Duration) -> ChallengeConfig {
    ChallengeConfig {
        followup,
        auth_timeout,
    }
}

async fn rig(challenge: Option<ChallengeConfig>, screen: bool) -> Rig {
    start(Config {
        challenge,
        push: screen.then(|| push::from_json(SCREEN).unwrap()),
        down_rate: 50,
        ..base_config()
    })
    .await
}

/// The next backend message, skipping filler (which does not decode as a backend message).
async fn next_message(ws: &mut Ws) -> BackendMessage {
    timeout(Duration::from_secs(5), async {
        loop {
            match ws.next().await.expect("the stream ended").unwrap() {
                Message::Binary(b) => {
                    if let Ok(m) = decode_backend_message(&b) {
                        return m;
                    }
                }
                other => panic!("unexpected {other:?}"),
            }
        }
    })
    .await
    .unwrap()
}

/// The close code the stub sends, with every binary frame seen before it.
async fn close_code(ws: &mut Ws) -> (u16, usize) {
    timeout(Duration::from_secs(15), async {
        let mut frames = 0;
        loop {
            match ws.next().await {
                Some(Ok(Message::Close(Some(f)))) => return (u16::from(f.code), frames),
                Some(Ok(Message::Binary(_))) => frames += 1,
                Some(Ok(_)) => {}
                other => panic!("{other:?}"),
            }
        }
    })
    .await
    .unwrap()
}

async fn nonce_of(ws: &mut Ws) -> Vec<u8> {
    let BackendMessage::Challenge(c) = next_message(ws).await else {
        panic!("expected a challenge")
    };
    decode_base64url(&c.nonce, 32).unwrap()
}

async fn hello_and_challenge(rig: &mut Rig) -> (Ws, Vec<u8>) {
    let mut ws = rig.connect().await;
    ws.send(Message::Binary(hello().into())).await.unwrap();
    let nonce = nonce_of(&mut ws).await;
    (ws, nonce)
}

#[tokio::test]
async fn a_valid_auth_is_reported_and_the_connection_carries_on() {
    let mut rig = rig(Some(challenge(None, Duration::from_secs(10))), false).await;
    let board = Board::new();
    let (mut ws, nonce) = hello_and_challenge(&mut rig).await;
    // The hello event comes before the challenge; the challenge's nonce is fresh per connection.
    let hello_event = rig.event("hello").await;
    ws.send(Message::Binary(board.auth(&nonce, false).into()))
        .await
        .unwrap();
    let auth = rig.event("auth").await;
    assert_eq!(auth["conn"], hello_event["conn"]);
    assert_eq!(auth["valid"], true);
    assert_eq!(auth["key_sha256"], board.key_sha256());
    assert_eq!(auth["key_sha256"].as_str().unwrap().len(), 64);
    // Filler traffic starts only after a valid auth, and nothing is sent in its place.
    let filler = timeout(Duration::from_secs(5), ws.next()).await.unwrap();
    assert!(matches!(filler, Some(Ok(Message::Binary(_)))));
    let mut other = rig.connect().await;
    other.send(Message::Binary(hello().into())).await.unwrap();
    assert_ne!(nonce_of(&mut other).await, nonce);
    rig.stop();
}

#[tokio::test]
async fn a_bad_signature_is_reported_invalid_and_closed_with_4003_and_nothing_more_is_sent() {
    let mut rig = rig(
        Some(challenge(
            Some(Followup::FactoryReset),
            Duration::from_secs(10),
        )),
        true,
    )
    .await;
    let board = Board::new();
    let (mut ws, nonce) = hello_and_challenge(&mut rig).await;
    ws.send(Message::Binary(board.auth(&nonce, true).into()))
        .await
        .unwrap();
    let auth = rig
        .event_where(|v| {
            assert!(v["event"] != "sent" && v["event"] != "push", "{v}");
            v["event"] == "auth"
        })
        .await;
    assert_eq!(auth["valid"], false);
    assert_eq!(auth["key_sha256"], board.key_sha256());
    assert_eq!(close_code(&mut ws).await, (4003, 0));
    let d = rig
        .event_where(|v| {
            assert!(v["event"] != "sent" && v["event"] != "push", "{v}");
            v["event"] == "disconnected"
        })
        .await;
    assert_ne!(d["reason"], "shutdown");
    // No `sent`, no `push`, no filler was ever produced.
    rig.stop();
    while let Some(e) = rig.events.recv().await {
        assert!(e["event"] != "sent" && e["event"] != "push", "{e}");
    }
}

#[tokio::test]
async fn a_signature_over_another_nonce_is_invalid() {
    let mut rig = rig(Some(challenge(None, Duration::from_secs(10))), false).await;
    let (mut ws, nonce) = hello_and_challenge(&mut rig).await;
    let mut wrong = nonce.clone();
    wrong[0] ^= 1;
    let frame = Board::new().auth(&wrong, false);
    let Ok(BoardMessage::Auth(a)) = panelator_wire::decode_board_message(&frame) else {
        panic!()
    };
    assert!(verify_auth(&a, &nonce).is_none());
    ws.send(Message::Binary(frame.into())).await.unwrap();
    assert_eq!(rig.event("auth").await["valid"], false);
    assert_eq!(close_code(&mut ws).await.0, 4003);
    rig.stop();
}

#[tokio::test]
async fn another_message_instead_of_auth_closes_with_1008_and_prints_no_auth() {
    let mut rig = rig(Some(challenge(None, Duration::from_secs(10))), false).await;
    let (mut ws, _) = hello_and_challenge(&mut rig).await;
    ws.send(Message::Binary(hello().into())).await.unwrap();
    assert_eq!(close_code(&mut ws).await, (1008, 0));
    rig.event_where(|v| {
        assert!(v["event"] != "auth", "{v}");
        v["event"] == "disconnected"
    })
    .await;
    rig.stop();
    while let Some(e) = rig.events.recv().await {
        assert_ne!(e["event"], "auth", "{e}");
    }
}

#[tokio::test]
async fn no_auth_in_time_closes_with_1008() {
    let mut rig = rig(Some(challenge(None, Duration::from_millis(300))), false).await;
    let (mut ws, _) = hello_and_challenge(&mut rig).await;
    assert_eq!(close_code(&mut ws).await, (1008, 0));
    let d = rig.event("disconnected").await;
    assert_ne!(d["reason"], "timeout");
    rig.stop();
}

#[tokio::test]
async fn a_claim_code_follows_a_valid_auth_and_the_push_follows_it() {
    let followup = Some(Followup::ClaimCode("ABCD-2345".into()));
    let mut rig = rig(Some(challenge(followup, Duration::from_secs(10))), true).await;
    let board = Board::new();
    let (mut ws, nonce) = hello_and_challenge(&mut rig).await;
    ws.send(Message::Binary(board.auth(&nonce, false).into()))
        .await
        .unwrap();
    let BackendMessage::ClaimCode(c) = next_message(&mut ws).await else {
        panic!("expected claim_code")
    };
    assert_eq!(c.code, "ABCD-2345");
    assert!(matches!(
        next_message(&mut ws).await,
        BackendMessage::ConfigPush(_)
    ));
    let sent = rig.event("sent").await;
    assert_eq!(
        (sent["type"].as_str(), sent["conn"].is_u64()),
        (Some("claim_code"), true)
    );
    rig.event("push").await;
    rig.stop();
}

#[tokio::test]
async fn a_claimed_name_follows_a_valid_auth() {
    let followup = Some(Followup::Claimed("HIL board".into()));
    let mut rig = rig(Some(challenge(followup, Duration::from_secs(10))), true).await;
    let board = Board::new();
    let (mut ws, nonce) = hello_and_challenge(&mut rig).await;
    ws.send(Message::Binary(board.auth(&nonce, false).into()))
        .await
        .unwrap();
    let BackendMessage::Claimed(c) = next_message(&mut ws).await else {
        panic!("expected claimed")
    };
    assert_eq!(c.name, "HIL board");
    assert!(matches!(
        next_message(&mut ws).await,
        BackendMessage::ConfigPush(_)
    ));
    assert_eq!(rig.event("sent").await["type"], "claimed");
    rig.stop();
}

#[tokio::test]
async fn a_factory_reset_is_followed_by_close_1000_and_no_push() {
    let mut rig = rig(
        Some(challenge(
            Some(Followup::FactoryReset),
            Duration::from_secs(10),
        )),
        true,
    )
    .await;
    let board = Board::new();
    let (mut ws, nonce) = hello_and_challenge(&mut rig).await;
    ws.send(Message::Binary(board.auth(&nonce, false).into()))
        .await
        .unwrap();
    assert!(matches!(
        next_message(&mut ws).await,
        BackendMessage::FactoryReset
    ));
    assert_eq!(close_code(&mut ws).await, (1000, 0));
    let sent = rig
        .event_where(|v| {
            assert!(v["event"] != "push", "{v}");
            v["event"] == "sent"
        })
        .await;
    assert_eq!(sent["type"], "factory_reset");
    rig.event_where(|v| {
        assert!(v["event"] != "push", "{v}");
        v["event"] == "disconnected"
    })
    .await;
    rig.stop();
    while let Some(e) = rig.events.recv().await {
        assert_ne!(e["event"], "push", "{e}");
    }
}

#[tokio::test]
async fn without_challenge_the_stub_is_as_before() {
    let mut rig = rig(None, true).await;
    let mut ws = rig.connect().await;
    ws.send(Message::Binary(hello().into())).await.unwrap();
    assert!(matches!(
        next_message(&mut ws).await,
        BackendMessage::ConfigPush(_)
    ));
    rig.event("push").await;
    rig.stop();
}

fn filler_pair() -> [Vec<u8>; 2] {
    [
        panelator_relay::cbor::filler_frame(64).to_vec(),
        vec![0x58, 0x01, 0x00],
    ]
}

#[tokio::test]
async fn filler_before_a_valid_auth_is_passed_over() {
    let followup = Some(Followup::ClaimCode("ABCD-2345".into()));
    let mut rig = rig(Some(challenge(followup, Duration::from_secs(10))), false).await;
    let board = Board::new();
    let (mut ws, nonce) = hello_and_challenge(&mut rig).await;
    for f in filler_pair() {
        ws.send(Message::Binary(f.into())).await.unwrap();
    }
    ws.send(Message::Binary(board.auth(&nonce, false).into()))
        .await
        .unwrap();
    let auth = rig.event("auth").await;
    assert_eq!(auth["valid"], true);
    assert_eq!(auth["key_sha256"], board.key_sha256());
    let BackendMessage::ClaimCode(c) = next_message(&mut ws).await else {
        panic!("expected claim_code")
    };
    assert_eq!(c.code, "ABCD-2345");
    assert_eq!(rig.event("sent").await["type"], "claim_code");
    rig.stop();
}

#[tokio::test]
async fn filler_before_a_bad_auth_is_passed_over_and_the_auth_closes_4003() {
    let mut rig = rig(Some(challenge(None, Duration::from_secs(10))), false).await;
    let board = Board::new();
    let (mut ws, nonce) = hello_and_challenge(&mut rig).await;
    for f in filler_pair() {
        ws.send(Message::Binary(f.into())).await.unwrap();
    }
    ws.send(Message::Binary(board.auth(&nonce, true).into()))
        .await
        .unwrap();
    assert_eq!(rig.event("auth").await["valid"], false);
    assert_eq!(close_code(&mut ws).await.0, 4003);
    let d = rig.event("disconnected").await;
    assert_eq!(d["received"], 4);
    rig.stop();
}

#[tokio::test]
async fn filler_alone_does_not_extend_the_time_for_the_auth() {
    let mut rig = rig(Some(challenge(None, Duration::from_millis(500))), false).await;
    let start = std::time::Instant::now();
    let (mut ws, _) = hello_and_challenge(&mut rig).await;
    let filler = panelator_relay::cbor::filler_frame(64).to_vec();
    let _ = ws.send(Message::Binary(filler.clone().into())).await;
    let mut tick = tokio::time::interval(Duration::from_millis(100));
    let code = timeout(Duration::from_secs(5), async {
        loop {
            tokio::select! {
                m = ws.next() => match m {
                    Some(Ok(Message::Close(Some(f)))) => return u16::from(f.code),
                    Some(Ok(_)) => {}
                    other => panic!("{other:?}"),
                },
                _ = tick.tick() => {
                    let _ = ws.send(Message::Binary(filler.clone().into())).await;
                }
            }
        }
    })
    .await
    .unwrap();
    let elapsed = start.elapsed();
    assert_eq!(code, 1008);
    assert!(elapsed >= Duration::from_millis(500), "{elapsed:?}");
    assert!(elapsed < Duration::from_secs(5), "{elapsed:?}");
    let d = rig
        .event_where(|v| {
            assert_ne!(v["event"], "auth", "{v}");
            v["event"] == "disconnected"
        })
        .await;
    assert_ne!(d["reason"], "timeout");
    assert_eq!(d["reason"], "auth_failed");
    assert!(d["received"].as_u64().unwrap() >= 2, "{d}");
    rig.stop();
    while let Some(e) = rig.events.recv().await {
        assert_ne!(e["event"], "auth", "{e}");
    }
}

#[tokio::test]
async fn a_frame_that_is_not_filler_nor_auth_closes_with_1008() {
    for frame in [
        vec![0x5f, 0x41, 0x00, 0xff],
        vec![0x41, 0x00, 0x00],
        vec![0x61, 0x61],
    ] {
        let mut rig = rig(Some(challenge(None, Duration::from_secs(10))), false).await;
        let (mut ws, _) = hello_and_challenge(&mut rig).await;
        ws.send(Message::Binary(frame.clone().into()))
            .await
            .unwrap();
        assert_eq!(close_code(&mut ws).await.0, 1008, "{frame:02x?}");
        rig.event_where(|v| {
            assert_ne!(v["event"], "auth", "{v}");
            v["event"] == "disconnected"
        })
        .await;
        rig.stop();
        while let Some(e) = rig.events.recv().await {
            assert_ne!(e["event"], "auth", "{e}");
        }
    }
}
