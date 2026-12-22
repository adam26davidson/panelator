//! The stub's `time` message (spec 247 AC-11): the frame, its order after the hello and after a push, the event, and
//! nothing without the option.

mod common;

use std::time::Duration;

use common::{Config, Rig, Ws, base_config, start};
use futures_util::{SinkExt, StreamExt};
use panelator_relay::push;
use panelator_relay::push::TimeConfig;
use panelator_wire::{BackendMessage, BoardMessage, Hello, Panel, decode_backend_message, encode};
use tokio::time::timeout;
use tokio_tungstenite::tungstenite::Message;

const SCREEN: &str = r#"{"panel":{"width":64,"height":32},"placements":[{"id":"a","widget":{"namespace":"panelator","name":"clock","version":"0.1.0"},"x":0,"y":0,"width":64,"height":32,"z":0,"config":{}}]}"#;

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

async fn rig(time: bool, screen: bool) -> Rig {
    start(Config {
        time: time.then(|| {
            TimeConfig::new(
                Some(1_798_761_600_000),
                "Asia/Kolkata".into(),
                "IST-5:30".into(),
            )
        }),
        push: screen.then(|| push::from_json(SCREEN).unwrap()),
        down_rate: 50,
        ..base_config()
    })
    .await
}

/// The decoded backend messages in the order they arrive, until `count` were seen; filler is skipped.
async fn messages(ws: &mut Ws, count: usize) -> Vec<BackendMessage> {
    let mut seen = Vec::new();
    timeout(Duration::from_secs(5), async {
        while seen.len() < count {
            let Some(Ok(Message::Binary(b))) = ws.next().await else {
                panic!("the stream ended")
            };
            if let Ok(m) = decode_backend_message(&b) {
                seen.push(m);
            }
        }
    })
    .await
    .unwrap();
    seen
}

#[tokio::test]
async fn time_follows_the_hello_and_runs_on_from_the_start() {
    let mut rig = rig(true, false).await;
    let mut ws = rig.connect().await;
    ws.send(Message::Binary(hello().into())).await.unwrap();
    let BackendMessage::Time(t) = messages(&mut ws, 1).await.remove(0) else {
        panic!("expected a time message")
    };
    assert_eq!(
        (t.timezone.as_str(), t.rule.as_str()),
        ("Asia/Kolkata", "IST-5:30")
    );
    assert!(t.unix_ms >= 1_798_761_600_000 && t.unix_ms < 1_798_761_600_000 + 5_000);
    let hello_event = rig.event("hello").await;
    let event = rig.event("time").await;
    assert_eq!(event["unix_ms"], t.unix_ms);
    assert_eq!(event["timezone"], "Asia/Kolkata");
    assert_eq!(event["rule"], "IST-5:30");
    assert!(event["bytes"].as_u64().unwrap() > 20);
    assert_eq!(event["conn"], hello_event["conn"]);
    rig.stop();
}

#[tokio::test]
async fn time_follows_the_push_and_comes_before_any_filler() {
    let mut rig = rig(true, true).await;
    let mut ws = rig.connect().await;
    ws.send(Message::Binary(hello().into())).await.unwrap();
    let first = timeout(Duration::from_secs(5), async {
        let mut kinds = Vec::new();
        while kinds.len() < 2 {
            let Some(Ok(Message::Binary(b))) = ws.next().await else {
                panic!("the stream ended")
            };
            kinds.push(decode_backend_message(&b).map_err(|_| "filler"));
        }
        kinds
    })
    .await
    .unwrap();
    assert!(matches!(first[0], Ok(BackendMessage::ConfigPush(_))));
    assert!(matches!(first[1], Ok(BackendMessage::Time(_))));
    rig.stop();
}

#[tokio::test]
async fn each_connection_gets_one_time() {
    let mut rig = rig(true, false).await;
    for _ in 0..2 {
        let mut ws = rig.connect().await;
        ws.send(Message::Binary(hello().into())).await.unwrap();
        assert!(matches!(
            messages(&mut ws, 1).await[0],
            BackendMessage::Time(_)
        ));
    }
    rig.stop();
}

#[tokio::test]
async fn without_the_option_no_time_is_sent() {
    let mut rig = rig(false, true).await;
    let mut ws = rig.connect().await;
    ws.send(Message::Binary(hello().into())).await.unwrap();
    assert!(matches!(
        messages(&mut ws, 1).await[0],
        BackendMessage::ConfigPush(_)
    ));
    tokio::time::sleep(Duration::from_millis(400)).await;
    rig.stop();
    while let Some(e) = rig.events.recv().await {
        assert!(e["event"] != "time", "{e}");
    }
}
