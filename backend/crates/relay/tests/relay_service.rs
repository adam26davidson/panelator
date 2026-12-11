//! The relay service (spec 217 AC-23, second bullet): on loopback with a real WebSocket client and
//! a store of the test's own behind `BoardStore`, no database.
#![allow(clippy::single_match_else, reason = "the cases read as a table")]

use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use panelator_relay::service::{
    BoardStore, BoxFuture, CLOSE_REPLACED, Relay, RelayConfig, StoreError,
};
use panelator_wire::{BoardMessage, Hello, Panel, ScreenConfig, encode};
use serde_json::json;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::Semaphore;
use tokio::time::timeout;
use tokio_tungstenite::tungstenite::{Bytes, Message};
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream, connect_async};

type Ws = WebSocketStream<MaybeTlsStream<TcpStream>>;

fn fixture(name: &str) -> Vec<u8> {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../../schemas/product/fixtures")
        .join(name);
    std::fs::read(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
}

fn config_fixture(name: &str) -> ScreenConfig {
    serde_json::from_slice(&fixture(name)).expect("a screen config")
}

/// A 64x32 screen with one placement at column `x`.
fn config_at(x: u16) -> ScreenConfig {
    serde_json::from_value(json!({
        "panel": { "width": 64, "height": 32 },
        "placements": [{
            "id": "p", "widget": { "namespace": "example", "name": "dot", "version": "1.0.0" },
            "x": x, "y": 0, "width": 1, "height": 1, "z": 0, "config": {}
        }]
    }))
    .expect("a screen config")
}

fn hello(width: u16, height: u16) -> Hello {
    Hello {
        firmware_version: "0.4.1".into(),
        panel: Panel { width, height },
    }
}

fn hello_frame(width: u16, height: u16) -> Vec<u8> {
    encode(&BoardMessage::Hello(hello(width, height)))
}

#[derive(Default)]
struct TestStore {
    hellos: Mutex<Vec<(String, Hello)>>,
    applied: Mutex<Option<ScreenConfig>>,
    fail: bool,
    /// When set, the next read of the applied screen fails, once.
    fail_applied_once: AtomicBool,
    /// When set, each read of the applied screen waits for a permit.
    gate: Option<Arc<Semaphore>>,
}

impl TestStore {
    fn set(&self, config: Option<ScreenConfig>) {
        *self.applied.lock().unwrap() = config;
    }
    fn hello_count(&self) -> usize {
        self.hellos.lock().unwrap().len()
    }
}

impl BoardStore for TestStore {
    fn hello<'a>(
        &'a self,
        name: &'a str,
        hello: &'a Hello,
    ) -> BoxFuture<'a, Result<Option<ScreenConfig>, StoreError>> {
        Box::pin(async move {
            if self.fail {
                return Err(StoreError("the database is down".into()));
            }
            self.hellos
                .lock()
                .unwrap()
                .push((name.to_owned(), hello.clone()));
            Ok(self.applied.lock().unwrap().clone())
        })
    }

    fn applied<'a>(
        &'a self,
        _name: &'a str,
    ) -> BoxFuture<'a, Result<Option<ScreenConfig>, StoreError>> {
        Box::pin(async move {
            if let Some(gate) = &self.gate {
                gate.acquire().await.unwrap().forget();
            }
            if self.fail_applied_once.swap(false, Ordering::SeqCst) {
                return Err(StoreError("the pool timed out".into()));
            }
            Ok(self.applied.lock().unwrap().clone())
        })
    }
}

fn fast() -> RelayConfig {
    RelayConfig {
        max_boards: 8,
        hello_timeout: Duration::from_secs(5),
        ping_interval: Duration::from_secs(60),
        idle_timeout: Duration::from_secs(60),
        close_grace: Duration::from_millis(500),
    }
}

async fn start(store: Arc<TestStore>, cfg: RelayConfig) -> (Relay, SocketAddr) {
    let relay = Relay::new(store, cfg);
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let app = relay.router();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (relay, addr)
}

async fn connect(addr: SocketAddr, name: &str) -> Ws {
    connect_async(format!("ws://{addr}/relay/{name}"))
        .await
        .expect("connect")
        .0
}

/// The next data or close frame, skipping pings and pongs; `None` when nothing arrives in `wait`.
async fn next(ws: &mut Ws, wait: Duration) -> Option<Message> {
    timeout(wait, async {
        loop {
            match ws.next().await {
                Some(Ok(Message::Ping(_) | Message::Pong(_))) => {}
                Some(Ok(m)) => return Some(m),
                _ => return None,
            }
        }
    })
    .await
    .ok()
    .flatten()
}

async fn close_code(ws: &mut Ws) -> u16 {
    match next(ws, Duration::from_secs(5)).await {
        Some(Message::Close(Some(frame))) => frame.code.into(),
        other => panic!("expected a close frame, got {other:?}"),
    }
}

async fn binary(ws: &mut Ws) -> Vec<u8> {
    match next(ws, Duration::from_secs(5)).await {
        Some(Message::Binary(b)) => b.to_vec(),
        other => panic!("expected a binary frame, got {other:?}"),
    }
}

async fn send(ws: &mut Ws, bytes: Vec<u8>) {
    ws.send(Message::Binary(Bytes::from(bytes))).await.unwrap();
}

async fn raw_status(addr: SocketAddr, request: &str) -> u16 {
    let mut tcp = TcpStream::connect(addr).await.unwrap();
    tcp.write_all(request.as_bytes()).await.unwrap();
    let mut buf = vec![0; 64];
    let n = tcp.read(&mut buf).await.unwrap();
    let text = String::from_utf8_lossy(&buf[..n]).to_string();
    text.split(' ').nth(1).unwrap().parse().unwrap()
}

fn status_of(e: &tokio_tungstenite::tungstenite::Error) -> u16 {
    match e {
        tokio_tungstenite::tungstenite::Error::Http(r) => r.status().as_u16(),
        other => panic!("expected an HTTP refusal, got {other}"),
    }
}

#[tokio::test]
async fn the_endpoint_and_the_name() {
    let store = Arc::new(TestStore::default());
    let mut cfg = fast();
    cfg.max_boards = 1;
    let (relay, addr) = start(store.clone(), cfg).await;
    for bad in ["Kitchen", "-a", "a_b", "%FF", &"a".repeat(40)] {
        let e = connect_async(format!("ws://{addr}/relay/{bad}"))
            .await
            .unwrap_err();
        assert_eq!(status_of(&e), 404, "{bad}");
    }
    let plain = raw_status(
        addr,
        "GET /relay/kitchen HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n",
    )
    .await;
    assert!((400..500).contains(&plain), "{plain}");

    let (mut first, response) = connect_async(format!("ws://{addr}/relay/kitchen"))
        .await
        .unwrap();
    assert!(response.headers().get("sec-websocket-protocol").is_none());
    assert!(response.headers().get("sec-websocket-extensions").is_none());
    // Accepting a connection creates no board.
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert_eq!(store.hello_count(), 0);
    assert!(!relay.is_connected("kitchen"));
    let e = connect_async(format!("ws://{addr}/relay/hall"))
        .await
        .unwrap_err();
    assert_eq!(status_of(&e), 503);
    send(&mut first, hello_frame(64, 32)).await;
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert!(relay.is_connected("kitchen"));
    assert_eq!(store.hellos.lock().unwrap()[0].0, "kitchen");
}

#[tokio::test]
async fn first_frames_that_fail_close_with_1007_and_touch_nothing() {
    let store = Arc::new(TestStore::default());
    let (_relay, addr) = start(store.clone(), fast()).await;
    let mut limit = hello(64, 32);
    limit.firmware_version = String::new();
    let frames = [
        ("malformed", fixture("config-push-truncated.cbor")),
        ("trailing-bytes", fixture("config-push-trailing-byte.cbor")),
        ("shape", fixture("hello-without-panel.cbor")),
        ("unknown-type", fixture("telemetry.cbor")),
        ("limit", encode(&BoardMessage::Hello(limit))),
    ];
    for (kind, bytes) in frames {
        let mut ws = connect(addr, "kitchen").await;
        send(&mut ws, bytes).await;
        assert_eq!(close_code(&mut ws).await, 1007, "{kind}");
    }
    assert_eq!(store.hello_count(), 0);
}

#[tokio::test]
async fn text_and_oversized_first_frames() {
    let store = Arc::new(TestStore::default());
    let (_relay, addr) = start(store.clone(), fast()).await;
    let mut ws = connect(addr, "kitchen").await;
    ws.send(Message::Text("hello".into())).await.unwrap();
    assert_eq!(close_code(&mut ws).await, 1003);
    let mut ws = connect(addr, "kitchen").await;
    send(&mut ws, vec![0; 65537]).await;
    assert_eq!(close_code(&mut ws).await, 1009);
    assert_eq!(store.hello_count(), 0);
}

#[tokio::test]
async fn no_hello_in_time_closes_with_1008() {
    let store = Arc::new(TestStore::default());
    let mut cfg = fast();
    cfg.hello_timeout = Duration::from_millis(200);
    let (_relay, addr) = start(store, cfg).await;
    let mut ws = connect(addr, "kitchen").await;
    assert_eq!(close_code(&mut ws).await, 1008);
}

#[tokio::test]
async fn a_store_failure_closes_with_1011() {
    let store = Arc::new(TestStore {
        fail: true,
        ..TestStore::default()
    });
    let (relay, addr) = start(store, fast()).await;
    let mut ws = connect(addr, "kitchen").await;
    send(&mut ws, hello_frame(64, 32)).await;
    assert_eq!(close_code(&mut ws).await, 1011);
    assert!(!relay.is_connected("kitchen"));
}

#[tokio::test]
async fn a_failed_read_for_a_push_closes_with_1011_and_the_board_gets_it_on_reconnect() {
    let store = Arc::new(TestStore::default());
    store.set(Some(config_fixture("screen-config-empty.json")));
    let (relay, addr) = start(store.clone(), fast()).await;
    let mut ws = connect(addr, "kitchen").await;
    send(&mut ws, hello_frame(64, 32)).await;
    assert_eq!(binary(&mut ws).await, fixture("config-push-empty.cbor"));
    // Screen B is applied, and the writer's read of it fails once.
    store.set(Some(config_fixture("screen-config-one-placement.json")));
    store.fail_applied_once.store(true, Ordering::SeqCst);
    assert!(relay.notify_applied("kitchen"));
    assert_eq!(close_code(&mut ws).await, 1011);
    assert!(!relay.is_connected("kitchen"));
    // The board reconnects and receives the applied screen after its hello.
    let mut ws = connect(addr, "kitchen").await;
    send(&mut ws, hello_frame(64, 32)).await;
    assert_eq!(
        binary(&mut ws).await,
        fixture("config-push-one-placement.cbor")
    );
    assert!(relay.is_connected("kitchen"));
}

#[tokio::test]
async fn the_push_on_connect_is_the_committed_fixture() {
    let store = Arc::new(TestStore::default());
    store.set(Some(config_fixture("screen-config-one-placement.json")));
    let (_relay, addr) = start(store.clone(), fast()).await;
    let mut ws = connect(addr, "kitchen").await;
    send(&mut ws, hello_frame(64, 32)).await;
    assert_eq!(
        binary(&mut ws).await,
        fixture("config-push-one-placement.cbor")
    );
    // Every connection gets it again after its hello.
    drop(ws);
    let mut ws = connect(addr, "kitchen").await;
    send(&mut ws, hello_frame(64, 32)).await;
    assert_eq!(
        binary(&mut ws).await,
        fixture("config-push-one-placement.cbor")
    );
}

#[tokio::test]
async fn nothing_is_pushed_for_another_panel_or_no_screen() {
    let store = Arc::new(TestStore::default());
    let (relay, addr) = start(store.clone(), fast()).await;
    let mut ws = connect(addr, "kitchen").await;
    send(&mut ws, hello_frame(64, 32)).await;
    assert_eq!(next(&mut ws, Duration::from_millis(300)).await, None);
    store.set(Some(config_fixture("screen-config-three-placements.json")));
    let mut other = connect(addr, "hall").await;
    send(&mut other, hello_frame(64, 32)).await;
    assert_eq!(next(&mut other, Duration::from_millis(300)).await, None);
    assert!(relay.notify_applied("hall"));
    assert_eq!(next(&mut other, Duration::from_millis(300)).await, None);
    assert!(relay.is_connected("hall"));
}

#[tokio::test]
async fn frames_after_the_hello() {
    let store = Arc::new(TestStore::default());
    let (relay, addr) = start(store, fast()).await;
    let cases: [(&str, Message, Option<u16>); 6] = [
        (
            "hello",
            Message::Binary(hello_frame(64, 32).into()),
            Some(1007),
        ),
        (
            "malformed",
            Message::Binary(fixture("config-push-truncated.cbor").into()),
            Some(1007),
        ),
        (
            "shape",
            Message::Binary(fixture("hello-without-panel.cbor").into()),
            Some(1007),
        ),
        ("text", Message::Text("x".into()), Some(1003)),
        ("big", Message::Binary(vec![0; 70000].into()), Some(1009)),
        (
            "unknown-type",
            Message::Binary(fixture("telemetry.cbor").into()),
            None,
        ),
    ];
    for (what, message, expect) in cases {
        let mut ws = connect(addr, "kitchen").await;
        send(&mut ws, hello_frame(64, 32)).await;
        ws.send(message).await.unwrap();
        match expect {
            Some(code) => assert_eq!(close_code(&mut ws).await, code, "{what}"),
            None => {
                assert_eq!(next(&mut ws, Duration::from_millis(300)).await, None);
                assert!(relay.is_connected("kitchen"));
                assert_eq!(relay.unknown_frames(), 1);
            }
        }
    }
}

#[tokio::test]
async fn pings_and_the_idle_close() {
    let store = Arc::new(TestStore::default());
    let mut cfg = fast();
    cfg.ping_interval = Duration::from_millis(100);
    cfg.idle_timeout = Duration::from_millis(600);
    let (relay, addr) = start(store, cfg).await;
    let mut ws = connect(addr, "kitchen").await;
    send(&mut ws, hello_frame(64, 32)).await;
    let ping = timeout(Duration::from_secs(2), async {
        loop {
            if let Some(Ok(Message::Ping(_))) = ws.next().await {
                return;
            }
        }
    })
    .await;
    assert!(ping.is_ok(), "a ping arrives");
    // The client library answers pings with pongs only while it is read; stop reading so nothing
    // arrives and the idle limit closes the connection.
    tokio::time::sleep(Duration::from_millis(900)).await;
    assert!(!relay.is_connected("kitchen"));
}

#[tokio::test]
async fn a_newer_connection_replaces_the_earlier_with_4001() {
    let store = Arc::new(TestStore::default());
    let (relay, addr) = start(store, fast()).await;
    let mut first = connect(addr, "kitchen").await;
    send(&mut first, hello_frame(64, 32)).await;
    let mut second = connect(addr, "kitchen").await;
    tokio::time::sleep(Duration::from_millis(100)).await;
    // Not before the newer one's hello.
    assert_eq!(next(&mut first, Duration::from_millis(200)).await, None);
    send(&mut second, hello_frame(64, 32)).await;
    assert_eq!(close_code(&mut first).await, CLOSE_REPLACED);
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert!(relay.is_connected("kitchen"));
}

#[tokio::test]
async fn pushes_go_one_at_a_time_and_the_last_is_the_store_s() {
    let gate = Arc::new(Semaphore::new(0));
    let store = Arc::new(TestStore {
        gate: Some(gate.clone()),
        ..TestStore::default()
    });
    let (relay, addr) = start(store.clone(), fast()).await;
    let mut ws = connect(addr, "kitchen").await;
    send(&mut ws, hello_frame(64, 32)).await;
    assert_eq!(next(&mut ws, Duration::from_millis(200)).await, None);

    // The first push is decided and its read of the store is held at the gate.
    store.set(Some(config_at(1)));
    assert!(relay.notify_applied("kitchen"));
    tokio::time::sleep(Duration::from_millis(100)).await;
    // Two more applies while it waits: at most one more push waits, and it carries the newest.
    store.set(Some(config_at(2)));
    assert!(relay.notify_applied("kitchen"));
    store.set(Some(config_at(3)));
    assert!(relay.notify_applied("kitchen"));
    gate.add_permits(10);
    let expected = encode(&panelator_wire::BackendMessage::ConfigPush(
        panelator_wire::ConfigPush {
            screen: panelator_wire::BoardScreen::from_screen_config(&config_at(3)).unwrap(),
        },
    ));
    let mut frames = Vec::new();
    while let Some(Message::Binary(b)) = next(&mut ws, Duration::from_millis(300)).await {
        frames.push(b.to_vec());
    }
    assert!(
        (1..=2).contains(&frames.len()),
        "{} pushes for three applies, one already being sent",
        frames.len()
    );
    assert_eq!(frames.last(), Some(&expected));
    assert!(!relay.notify_applied("hall"));
}

#[tokio::test]
async fn shutdown_closes_with_1001() {
    let store = Arc::new(TestStore::default());
    let (relay, addr) = start(store, fast()).await;
    let mut ws = connect(addr, "kitchen").await;
    send(&mut ws, hello_frame(64, 32)).await;
    tokio::time::sleep(Duration::from_millis(100)).await;
    let r = relay.clone();
    let stopping = tokio::spawn(async move { r.shutdown().await });
    assert_eq!(close_code(&mut ws).await, 1001);
    stopping.await.unwrap();
}
