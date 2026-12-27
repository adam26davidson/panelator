//! The relay service (spec 217 AC-23, second bullet): on loopback with a real WebSocket client and
//! a store of the test's own behind `BoardStore`, no database.
#![allow(clippy::single_match_else, reason = "the cases read as a table")]

use std::collections::HashSet;
use std::fmt::Write as _;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use panelator_relay::reports::{Change, Follower, Next, Reports};
use panelator_relay::service::{
    BoardKey, BoardStore, BoxFuture, CLOSE_BAD_SIGNATURE, CLOSE_REPLACED, Relay, RelayConfig,
    StoreError, Welcome, Zone, signed_bytes, verify_auth,
};
use panelator_wire::{
    Auth, BackendMessage, BoardMessage, Hello, LogLevel, LogLine, Panel, ScreenConfig, Time,
    WidgetError, WidgetErrorKind, WidgetLogs, base64url, decode_backend_message, encode,
};
use ring::rand::SystemRandom;
use ring::signature::{ECDSA_P256_SHA256_FIXED_SIGNING, EcdsaKeyPair, KeyPair};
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
        assets: None,
        firmware_version: "0.4.1".into(),
        panel: Panel { width, height },
    }
}

fn hello_frame(width: u16, height: u16) -> Vec<u8> {
    encode(&BoardMessage::Hello(hello(width, height)))
}

/// The private half of the key of the committed `auth` fixture (spec 232 AC-1): a test constant.
const FIXTURE_PKCS8: [u8; 138] = [
    48, 129, 135, 2, 1, 0, 48, 19, 6, 7, 42, 134, 72, 206, 61, 2, 1, 6, 8, 42, 134, 72, 206, 61, 3,
    1, 7, 4, 109, 48, 107, 2, 1, 1, 4, 32, 83, 230, 241, 5, 12, 137, 42, 108, 113, 206, 255, 158,
    44, 103, 52, 77, 59, 17, 156, 22, 0, 27, 29, 198, 82, 166, 242, 30, 202, 114, 125, 189, 161,
    68, 3, 66, 0, 4, 161, 34, 80, 74, 156, 8, 149, 8, 33, 140, 34, 154, 10, 67, 51, 168, 17, 148,
    44, 52, 80, 229, 149, 200, 237, 170, 126, 213, 7, 14, 26, 220, 175, 50, 146, 52, 113, 133, 46,
    243, 32, 159, 187, 65, 156, 43, 168, 232, 2, 245, 36, 107, 74, 185, 156, 14, 28, 17, 135, 155,
    130, 237, 92, 2,
];

/// The order of the P-256 group, big-endian.
const ORDER: [u8; 32] = [
    0xff, 0xff, 0xff, 0xff, 0x00, 0x00, 0x00, 0x00, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
    0xbc, 0xe6, 0xfa, 0xad, 0xa7, 0x17, 0x9e, 0x84, 0xf3, 0xb9, 0xca, 0xc2, 0xfc, 0x63, 0x25, 0x51,
];

/// `ORDER - s`, the other `s` of the same signature.
fn mirrored(s: &[u8]) -> Vec<u8> {
    let mut out = [0u8; 32];
    let mut borrow = 0i16;
    for i in (0..32).rev() {
        let mut d = i16::from(ORDER[i]) - i16::from(s[i]) - borrow;
        borrow = i16::from(d < 0);
        if d < 0 {
            d += 256;
        }
        out[i] = u8::try_from(d).unwrap();
    }
    out.to_vec()
}

/// A board's key pair, as the test plays the board.
struct Client {
    pair: EcdsaKeyPair,
    public: BoardKey,
}

impl Client {
    fn from_pkcs8(bytes: &[u8]) -> Self {
        let pair = EcdsaKeyPair::from_pkcs8(
            &ECDSA_P256_SHA256_FIXED_SIGNING,
            bytes,
            &SystemRandom::new(),
        )
        .unwrap();
        let public = pair.public_key().as_ref().try_into().unwrap();
        Self { pair, public }
    }
    fn generate() -> Self {
        let rng = SystemRandom::new();
        let pkcs8 = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &rng).unwrap();
        Self::from_pkcs8(pkcs8.as_ref())
    }
    fn fixture() -> Self {
        Self::from_pkcs8(&FIXTURE_PKCS8)
    }
    fn sign(&self, nonce: &[u8]) -> Vec<u8> {
        self.pair
            .sign(&SystemRandom::new(), &signed_bytes(nonce))
            .unwrap()
            .as_ref()
            .to_vec()
    }
    fn auth(&self, nonce: &[u8]) -> Vec<u8> {
        auth_frame(&self.public, &self.sign(nonce))
    }
}

fn auth_frame(key: &[u8], signature: &[u8]) -> Vec<u8> {
    encode(&BoardMessage::Auth(Auth {
        public_key: base64url(key),
        signature: base64url(signature),
    }))
}

#[derive(Default)]
struct TestStore {
    hellos: Mutex<Vec<(BoardKey, Hello)>>,
    applied: Mutex<Option<panelator_relay::Applied>>,
    applied_reads: AtomicU64,
    zone_reads: AtomicU64,
    /// The name every board of this store has; unclaimed when `None`.
    name: Mutex<Option<String>>,
    released: Mutex<HashSet<BoardKey>>,
    resets: Mutex<Vec<BoardKey>>,
    fail: bool,
    /// When set, the next read of the applied screen fails, once.
    fail_applied_once: AtomicBool,
    /// When set, each read of the applied screen waits for a permit.
    gate: Option<Arc<Semaphore>>,
    /// When set, a hello reads the board, then waits for a permit before it returns.
    hello_gate: Option<Arc<Semaphore>>,
    /// Notified when a hello has read the board and reached its gate.
    hello_entered: tokio::sync::Notify,
    /// The timezone of every board of this store; Berlin when `None`.
    zone: Mutex<Option<Zone>>,
    /// When set, the next read of the zone fails, once.
    fail_zone_once: AtomicBool,
    /// When set, each read of the zone waits for a permit.
    zone_gate: Option<Arc<Semaphore>>,
    /// Notified when a read of the zone has reached its gate.
    zone_entered: tokio::sync::Notify,
    /// The bytes of the applied frames, by name.
    data: Mutex<std::collections::HashMap<String, Vec<u8>>>,
    /// When set, each read of frames fails.
    read_fails: AtomicBool,
    /// When set, each read of frames waits for a permit.
    read_gate: Option<Arc<Semaphore>>,
}

fn berlin() -> Zone {
    Zone {
        timezone: "Europe/Berlin".into(),
        rule: "CET-1CEST,M3.5.0,M10.5.0/3".into(),
    }
}

fn kolkata() -> Zone {
    Zone {
        timezone: "Asia/Kolkata".into(),
        rule: "IST-5:30".into(),
    }
}

impl TestStore {
    fn set(&self, config: Option<ScreenConfig>) {
        *self.applied.lock().unwrap() = config.map(panelator_relay::Applied::from);
    }
    fn claim(&self, name: &str) {
        *self.name.lock().unwrap() = Some(name.to_owned());
    }
    fn set_zone(&self, zone: Zone) {
        *self.zone.lock().unwrap() = Some(zone);
    }
    fn current_zone(&self) -> Zone {
        self.zone.lock().unwrap().clone().unwrap_or_else(berlin)
    }
    fn hello_count(&self) -> usize {
        self.hellos.lock().unwrap().len()
    }
}

impl BoardStore for TestStore {
    fn hello<'a>(
        &'a self,
        key: &'a BoardKey,
        hello: &'a Hello,
    ) -> BoxFuture<'a, Result<Welcome, StoreError>> {
        Box::pin(async move {
            if self.fail {
                return Err(StoreError("the database is down".into()));
            }
            if self.released.lock().unwrap().contains(key) {
                return Ok(Welcome::Released);
            }
            self.hellos.lock().unwrap().push((*key, hello.clone()));
            let welcome = Welcome::Board {
                id: "board-1".into(),
                name: self.name.lock().unwrap().clone(),
                applied: self.applied.lock().unwrap().clone(),
                zone: self.current_zone(),
            };
            if let Some(gate) = &self.hello_gate {
                self.hello_entered.notify_one();
                gate.acquire().await.unwrap().forget();
            }
            Ok(welcome)
        })
    }

    fn zone<'a>(&'a self, _key: &'a BoardKey) -> BoxFuture<'a, Result<Zone, StoreError>> {
        Box::pin(async move {
            self.zone_reads.fetch_add(1, Ordering::SeqCst);
            if let Some(gate) = &self.zone_gate {
                self.zone_entered.notify_one();
                gate.acquire().await.unwrap().forget();
            }
            if self.fail_zone_once.swap(false, Ordering::SeqCst) {
                return Err(StoreError("the pool timed out".into()));
            }
            Ok(self.current_zone())
        })
    }

    fn reset_sent<'a>(&'a self, key: &'a BoardKey) -> BoxFuture<'a, Result<(), StoreError>> {
        Box::pin(async move {
            self.resets.lock().unwrap().push(*key);
            Ok(())
        })
    }

    fn applied<'a>(
        &'a self,
        _key: &'a BoardKey,
    ) -> BoxFuture<'a, Result<Option<panelator_relay::Applied>, StoreError>> {
        Box::pin(async move {
            self.applied_reads.fetch_add(1, Ordering::SeqCst);
            if let Some(gate) = &self.gate {
                gate.acquire().await.unwrap().forget();
            }
            if self.fail_applied_once.swap(false, Ordering::SeqCst) {
                return Err(StoreError("the pool timed out".into()));
            }
            Ok(self.applied.lock().unwrap().clone())
        })
    }

    fn read_frames<'a>(
        &'a self,
        _key: &'a BoardKey,
        name: &'a str,
        start: u64,
        len: u64,
    ) -> BoxFuture<'a, Result<Bytes, StoreError>> {
        Box::pin(async move {
            if let Some(gate) = &self.read_gate {
                gate.acquire().await.unwrap().forget();
            }
            if self.read_fails.load(Ordering::SeqCst) {
                return Err(StoreError("storage is down".into()));
            }
            let data = self.data.lock().unwrap();
            let file = data
                .get(name)
                .ok_or_else(|| StoreError("no such frames".into()))?;
            let from = usize::try_from(start).unwrap().min(file.len());
            let to = usize::try_from(start + len).unwrap().min(file.len());
            Ok(Bytes::copy_from_slice(&file[from..to]))
        })
    }
}

fn fast() -> RelayConfig {
    RelayConfig {
        max_boards: 8,
        hello_timeout: Duration::from_secs(5),
        auth_timeout: Duration::from_secs(5),
        ping_interval: Duration::from_secs(60),
        idle_timeout: Duration::from_secs(60),
        close_grace: Duration::from_millis(500),
        close_wait: Duration::from_millis(100),
        time_interval: Duration::from_secs(3600),
        ..RelayConfig::default()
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

async fn connect(addr: SocketAddr) -> Ws {
    connect_async(format!("ws://{addr}/relay"))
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

/// The nonce of the challenge that follows a hello.
async fn challenge(ws: &mut Ws) -> Vec<u8> {
    let BackendMessage::Challenge(c) = decode_backend_message(&binary(ws).await).unwrap() else {
        panic!("expected a challenge");
    };
    panelator_wire::decode_base64url(&c.nonce, 32).unwrap()
}

/// Hello, challenge, auth: the connection is the client's board's.
async fn handshake(addr: SocketAddr, client: &Client) -> Ws {
    let mut ws = connect(addr).await;
    send(&mut ws, hello_frame(64, 32)).await;
    let nonce = challenge(&mut ws).await;
    send(&mut ws, client.auth(&nonce)).await;
    ws
}

/// The next frame, which must be a `time`.
async fn time_of(ws: &mut Ws) -> Time {
    match decode_backend_message(&binary(ws).await).unwrap() {
        BackendMessage::Time(t) => t,
        other => panic!("expected time, got {other:?}"),
    }
}

/// The claim code of an unclaimed board's first frame, and the `time` after it.
async fn code_of(ws: &mut Ws) -> String {
    let code = match decode_backend_message(&binary(ws).await).unwrap() {
        BackendMessage::ClaimCode(c) => c.code,
        other => panic!("expected a claim code, got {other:?}"),
    };
    let _ = time_of(ws).await;
    code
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

// Spec 436: do not use `next` for these checks: it hides reset, EOF and timeout alike.
async fn closing_frame(ws: &mut Ws) -> Option<u16> {
    timeout(Duration::from_secs(5), async {
        loop {
            match ws.next().await {
                Some(Ok(Message::Close(frame))) => return frame.map(|f| f.code.into()),
                Some(Ok(Message::Ping(_) | Message::Pong(_))) => {}
                other => panic!("expected close, got {other:?}"),
            }
        }
    })
    .await
    .expect("close arrived")
}

async fn clean_end(ws: &mut Ws) {
    use tokio_tungstenite::tungstenite::Error;
    timeout(Duration::from_secs(5), async {
        match ws.next().await {
            None | Some(Err(Error::ConnectionClosed)) => {}
            other => panic!("not a clean WebSocket end: {other:?}"),
        }
        // Tungstenite can call a reset after Close a normal close. Check TCP too.
        let MaybeTlsStream::Plain(tcp) = ws.get_mut() else {
            panic!("loopback is plain TCP");
        };
        let mut byte = [0];
        assert_eq!(tcp.read(&mut byte).await.expect("orderly TCP end"), 0);
    })
    .await
    .expect("connection ended promptly");
}

async fn slot_held(addr: SocketAddr) {
    let error = connect_async(format!("ws://{addr}/relay"))
        .await
        .expect_err("closing socket still holds its slot");
    assert_eq!(status_of(&error), 503);
}

async fn slot_recovered(addr: SocketAddr) {
    timeout(Duration::from_secs(3), async {
        loop {
            match connect_async(format!("ws://{addr}/relay")).await {
                Ok((ws, _)) => {
                    drop(ws);
                    return;
                }
                Err(error) => assert_eq!(status_of(&error), 503),
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("slot recovered well before the long close wait");
}

fn closing_config(wait: Duration) -> RelayConfig {
    let mut cfg = fast();
    cfg.max_boards = 1;
    cfg.close_wait = wait;
    cfg
}

#[tokio::test]
async fn closing_peer_registered_echoes_status_and_no_status() {
    use tokio_tungstenite::tungstenite::protocol::{CloseFrame, frame::coding::CloseCode};
    for status in [Some(CloseCode::Normal), None] {
        let (relay, addr) = start(
            Arc::new(TestStore::default()),
            closing_config(Duration::from_secs(10)),
        )
        .await;
        let client = Client::generate();
        let mut ws = handshake(addr, &client).await;
        let code = code_of(&mut ws).await;
        ws.send(Message::Close(status.map(|code| CloseFrame {
            code,
            reason: "".into(),
        })))
        .await
        .unwrap();
        assert_eq!(closing_frame(&mut ws).await, status.map(u16::from));
        clean_end(&mut ws).await;
        assert!(!relay.is_connected(&client.public));
        assert!(relay.board_with_code(&code).is_none());
        slot_recovered(addr).await;
    }
}

#[tokio::test]
async fn closing_peer_before_hello_and_before_auth() {
    use tokio_tungstenite::tungstenite::protocol::{CloseFrame, frame::coding::CloseCode};
    for after_challenge in [false, true] {
        let (_, addr) = start(
            Arc::new(TestStore::default()),
            closing_config(Duration::from_secs(10)),
        )
        .await;
        let mut ws = connect(addr).await;
        if after_challenge {
            send(&mut ws, hello_frame(64, 32)).await;
            let _ = challenge(&mut ws).await;
        }
        ws.send(Message::Close(Some(CloseFrame {
            code: CloseCode::Normal,
            reason: "".into(),
        })))
        .await
        .unwrap();
        assert_eq!(closing_frame(&mut ws).await, Some(1000));
        clean_end(&mut ws).await;
        slot_recovered(addr).await;
    }
}

async fn unread_uplink_close(registered: bool) {
    let (relay, addr) = start(
        Arc::new(TestStore::default()),
        closing_config(Duration::from_secs(10)),
    )
    .await;
    let client = Client::generate();
    let (mut ws, code) = if registered {
        let mut ws = handshake(addr, &client).await;
        let code = code_of(&mut ws).await;
        (ws, Some(code))
    } else {
        (connect(addr).await, None)
    };
    // Feed the whole uplink before reading: data queued after the refused frame must be drained.
    ws.feed(Message::Text("not binary".into())).await.unwrap();
    for _ in 0..32 {
        ws.feed(Message::Binary(vec![0; 1024].into()))
            .await
            .unwrap();
    }
    ws.flush().await.unwrap();
    assert_eq!(closing_frame(&mut ws).await, Some(1003));
    // Reading the close queues, but does not flush, the automatic echo.
    slot_held(addr).await;
    assert!(!relay.is_connected(&client.public));
    if let Some(code) = code {
        assert!(relay.board_with_code(&code).is_none());
    }
    assert_eq!(relay.unknown_frames(), 0);
    ws.flush().await.unwrap();
    clean_end(&mut ws).await;
    slot_recovered(addr).await;
}

#[tokio::test]
async fn closing_peer_interrupts_pending_writer_store_work() {
    use tokio_tungstenite::tungstenite::protocol::{CloseFrame, frame::coding::CloseCode};
    let store = Arc::new(TestStore {
        zone_gate: Some(Arc::new(Semaphore::new(0))),
        ..TestStore::default()
    });
    let (relay, addr) = start(store.clone(), closing_config(Duration::from_secs(10))).await;
    let client = Client::generate();
    let mut ws = handshake(addr, &client).await;
    let _ = code_of(&mut ws).await;
    assert!(relay.notify_timezone(&client.public));
    timeout(Duration::from_secs(3), store.zone_entered.notified())
        .await
        .unwrap();
    ws.send(Message::Close(Some(CloseFrame {
        code: CloseCode::Normal,
        reason: "".into(),
    })))
    .await
    .unwrap();
    assert_eq!(closing_frame(&mut ws).await, Some(1000));
    clean_end(&mut ws).await;
    assert!(!relay.is_connected(&client.public));
    slot_recovered(addr).await;
}

#[tokio::test]
async fn closing_local_drains_unread_uplink_before_hello() {
    unread_uplink_close(false).await;
}

#[tokio::test]
async fn closing_local_drains_unread_uplink_after_registration() {
    unread_uplink_close(true).await;
}

#[tokio::test]
async fn closing_no_answer_releases_slot_within_bound() {
    let mut cfg = closing_config(Duration::from_millis(200));
    cfg.close_grace = Duration::from_millis(100);
    let (_, addr) = start(Arc::new(TestStore::default()), cfg).await;
    let mut ws = connect(addr).await;
    let began = tokio::time::Instant::now();
    ws.send(Message::Text("refused".into())).await.unwrap();
    assert_eq!(closing_frame(&mut ws).await, Some(1003));
    // Never flush the echo.
    slot_recovered(addr).await;
    assert!(
        began.elapsed() < cfg.close_grace + Duration::from_millis(200) + Duration::from_secs(3)
    );
}

#[tokio::test]
async fn closing_oversize_holds_socket_when_reading_cannot_continue() {
    let wait = Duration::from_secs(3);
    let cfg = closing_config(wait);
    let (_, addr) = start(Arc::new(TestStore::default()), cfg).await;
    let ws = connect(addr).await;
    let (mut sink, mut stream) = ws.split();
    let began = tokio::time::Instant::now();
    // Keep writing alongside reading: an oversized frame need not fit the kernel buffer.
    let write = async {
        let _ = sink.send(Message::Binary(vec![0; 131_072].into())).await;
    };
    let read = async {
        let frame = timeout(Duration::from_secs(2), stream.next())
            .await
            .unwrap()
            .unwrap()
            .unwrap();
        assert!(matches!(frame, Message::Close(Some(f)) if u16::from(f.code) == 1009));
        assert!(began.elapsed() < wait);
        slot_held(addr).await;
        tokio::time::sleep_until(began + wait - Duration::from_millis(100)).await;
        slot_held(addr).await;
    };
    timeout(Duration::from_secs(8), async {
        tokio::join!(write, read);
    })
    .await
    .unwrap();
    slot_recovered(addr).await;
}

#[tokio::test]
async fn closing_replacement_registers_before_old_socket_ends() {
    let mut cfg = closing_config(Duration::from_secs(10));
    cfg.max_boards = 2;
    let (relay, addr) = start(Arc::new(TestStore::default()), cfg).await;
    let client = Client::generate();
    let mut old = handshake(addr, &client).await;
    let old_code = code_of(&mut old).await;
    let mut new = timeout(Duration::from_secs(3), async {
        let mut new = handshake(addr, &client).await;
        let _ = code_of(&mut new).await;
        new
    })
    .await
    .expect("replacement does not wait for the old close");
    assert_eq!(closing_frame(&mut old).await, Some(4001));
    assert!(relay.is_connected(&client.public));
    assert!(relay.board_with_code(&old_code).is_none());
    // Both slots must remain held; latency alone passed before spec 436.
    slot_held(addr).await;
    old.flush().await.unwrap();
    clean_end(&mut old).await;
    slot_recovered(addr).await;
    new.close(None).await.unwrap();
}

#[tokio::test]
async fn closing_shutdown_answer_finishes_promptly_and_cleanly() {
    let (relay, addr) = start(
        Arc::new(TestStore::default()),
        closing_config(Duration::from_secs(10)),
    )
    .await;
    let client = Client::generate();
    let mut ws = handshake(addr, &client).await;
    let code = code_of(&mut ws).await;
    timeout(Duration::from_secs(3), async {
        let shutdown = relay.shutdown();
        let answer = async {
            assert_eq!(closing_frame(&mut ws).await, Some(1001));
            assert!(!relay.is_connected(&client.public));
            assert!(relay.board_with_code(&code).is_none());
            ws.flush().await.unwrap();
            clean_end(&mut ws).await;
        };
        tokio::join!(shutdown, answer);
    })
    .await
    .expect("shutdown ends well before its long wait");
}

#[tokio::test]
async fn closing_shutdown_cancels_pending_authenticated_hello() {
    let store = Arc::new(TestStore {
        hello_gate: Some(Arc::new(Semaphore::new(0))),
        ..TestStore::default()
    });
    let (relay, addr) = start(store.clone(), closing_config(Duration::from_secs(10))).await;
    let client = Client::generate();
    let mut ws = handshake(addr, &client).await;
    timeout(Duration::from_secs(3), store.hello_entered.notified())
        .await
        .unwrap();
    timeout(Duration::from_secs(3), async {
        tokio::join!(relay.shutdown(), async {
            assert_eq!(closing_frame(&mut ws).await, Some(1001));
            ws.flush().await.unwrap();
            clean_end(&mut ws).await;
        });
    })
    .await
    .expect("stop cancels the gated hello without waiting for the store");
    assert!(!relay.is_connected(&client.public));
}

#[tokio::test]
async fn closing_shutdown_no_answer_obeys_both_bounds() {
    let wait = Duration::from_millis(1200);
    let mut cfg = closing_config(wait);
    cfg.close_grace = Duration::from_millis(100);
    let (relay, addr) = start(Arc::new(TestStore::default()), cfg).await;
    let client = Client::generate();
    let mut ws = handshake(addr, &client).await;
    let _ = code_of(&mut ws).await;
    let began = tokio::time::Instant::now();
    timeout(
        wait + cfg.close_grace + Duration::from_millis(500) + Duration::from_secs(3),
        async {
            tokio::join!(relay.shutdown(), async {
                assert_eq!(closing_frame(&mut ws).await, Some(1001));
                // No flush and no further read: never answer.
            });
        },
    )
    .await
    .expect("shutdown upper bound");
    assert!(
        began.elapsed() >= wait,
        "shutdown returned before the close wait"
    );
}

#[tokio::test]
async fn the_endpoint_has_no_name() {
    let store = Arc::new(TestStore::default());
    let mut cfg = fast();
    cfg.max_boards = 1;
    let (relay, addr) = start(store.clone(), cfg).await;
    for bad in ["kitchen", "", "a/b"] {
        let e = connect_async(format!("ws://{addr}/relay/{bad}"))
            .await
            .unwrap_err();
        assert_eq!(status_of(&e), 404, "{bad}");
    }
    let plain = raw_status(
        addr,
        "GET /relay HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n",
    )
    .await;
    assert!((400..500).contains(&plain), "{plain}");

    let (mut first, response) = connect_async(format!("ws://{addr}/relay")).await.unwrap();
    assert!(response.headers().get("sec-websocket-protocol").is_none());
    assert!(response.headers().get("sec-websocket-extensions").is_none());
    // Accepting a connection creates no board.
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert_eq!(store.hello_count(), 0);
    let e = connect_async(format!("ws://{addr}/relay"))
        .await
        .unwrap_err();
    assert_eq!(status_of(&e), 503);
    // Nor does the hello: the store is touched after the key is proved.
    send(&mut first, hello_frame(64, 32)).await;
    let nonce = challenge(&mut first).await;
    assert_eq!(store.hello_count(), 0);
    let client = Client::generate();
    send(&mut first, client.auth(&nonce)).await;
    let _ = code_of(&mut first).await;
    assert!(relay.is_connected(&client.public));
    assert_eq!(store.hellos.lock().unwrap()[0].0, client.public);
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
        let mut ws = connect(addr).await;
        send(&mut ws, bytes).await;
        assert_eq!(close_code(&mut ws).await, 1007, "{kind}");
    }
    assert_eq!(store.hello_count(), 0);
}

#[tokio::test]
async fn text_and_oversized_first_frames() {
    let store = Arc::new(TestStore::default());
    let (_relay, addr) = start(store.clone(), fast()).await;
    let mut ws = connect(addr).await;
    ws.send(Message::Text("hello".into())).await.unwrap();
    assert_eq!(close_code(&mut ws).await, 1003);
    let mut ws = connect(addr).await;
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
    let mut ws = connect(addr).await;
    assert_eq!(close_code(&mut ws).await, 1008);
}

type Make = Box<dyn Fn(&[u8]) -> Vec<u8>>;

#[tokio::test]
async fn failed_auth_closes_with_the_right_status_and_touches_nothing() {
    let store = Arc::new(TestStore::default());
    let mut cfg = fast();
    cfg.auth_timeout = Duration::from_millis(300);
    let (relay, addr) = start(store.clone(), cfg).await;
    let client = Client::generate();
    let other = Client::generate();

    // A signature by another key, one over another nonce, one with a bit flipped.
    let mut bad: Vec<(&str, Make, u16)> = Vec::new();
    let (p, o) = (client.public, other.public);
    bad.push((
        "another key's signature",
        Box::new(move |n| auth_frame(&p, &Client::fixture().sign(n))),
        4003,
    ));
    bad.push((
        "another nonce",
        Box::new({
            let c = Client::fixture();
            move |_| auth_frame(&c.public, &c.sign(&[7; 32]))
        }),
        4003,
    ));
    bad.push((
        "a flipped bit",
        Box::new({
            let c = Client::fixture();
            move |n| {
                let mut s = c.sign(n);
                s[10] ^= 1;
                auth_frame(&c.public, &s)
            }
        }),
        4003,
    ));
    bad.push((
        "a key off the curve",
        Box::new({
            let c = Client::fixture();
            move |n| {
                let mut k = c.public;
                k[64] ^= 1;
                auth_frame(&k, &c.sign(n))
            }
        }),
        4003,
    ));
    bad.push((
        "a config push",
        Box::new(|_| fixture("config-push-empty.cbor")),
        1008,
    ));
    bad.push(("another hello", Box::new(|_| hello_frame(64, 32)), 1008));
    bad.push((
        "an unknown type",
        Box::new(|_| fixture("telemetry.cbor")),
        1008,
    ));
    bad.push((
        "a short key",
        Box::new(move |n| {
            let a = Auth {
                public_key: base64url(&o)[..86].to_owned(),
                signature: base64url(&client_sig(n)),
            };
            encode(&BoardMessage::Auth(a))
        }),
        1007,
    ));
    for (what, make, code) in bad {
        let mut ws = connect(addr).await;
        send(&mut ws, hello_frame(64, 32)).await;
        let nonce = challenge(&mut ws).await;
        send(&mut ws, make(&nonce)).await;
        assert_eq!(close_code(&mut ws).await, code, "{what}");
    }
    // No auth in time.
    let mut ws = connect(addr).await;
    send(&mut ws, hello_frame(64, 32)).await;
    let _ = challenge(&mut ws).await;
    assert_eq!(close_code(&mut ws).await, 1008);
    assert_eq!(store.hello_count(), 0);
    assert!(store.resets.lock().unwrap().is_empty());
    assert!(!relay.is_connected(&client.public));
}

fn client_sig(nonce: &[u8]) -> Vec<u8> {
    Client::fixture().sign(nonce)
}

#[tokio::test]
async fn a_signature_with_s_in_either_half_is_accepted() {
    let store = Arc::new(TestStore::default());
    let (relay, addr) = start(store, fast()).await;
    let client = Client::generate();
    for flip in [false, true] {
        let mut ws = connect(addr).await;
        send(&mut ws, hello_frame(64, 32)).await;
        let nonce = challenge(&mut ws).await;
        let sig = client.sign(&nonce);
        let mut mirror = sig.clone();
        mirror[32..].copy_from_slice(&mirrored(&sig[32..]));
        let chosen = if flip { mirror } else { sig };
        send(&mut ws, auth_frame(&client.public, &chosen)).await;
        let _ = code_of(&mut ws).await;
        assert!(relay.is_connected(&client.public));
        drop(ws);
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

#[tokio::test]
async fn the_committed_auth_fixture_verifies() {
    let auth = match panelator_wire::decode_board_message(&fixture("auth.cbor")).unwrap() {
        BoardMessage::Auth(a) => a,
        other => panic!("{other:?}"),
    };
    let nonce = match decode_backend_message(&fixture("challenge.cbor")).unwrap() {
        BackendMessage::Challenge(c) => panelator_wire::decode_base64url(&c.nonce, 32).unwrap(),
        other => panic!("{other:?}"),
    };
    assert_eq!(verify_auth(&auth, &nonce), Some(Client::fixture().public));
    assert_eq!(verify_auth(&auth, &[0; 32]), None);
}

#[tokio::test]
async fn a_released_key_is_sent_factory_reset_and_closed_with_1000() {
    let store = Arc::new(TestStore::default());
    let client = Client::generate();
    store.released.lock().unwrap().insert(client.public);
    let (relay, addr) = start(store.clone(), fast()).await;
    let mut ws = handshake(addr, &client).await;
    assert_eq!(
        decode_backend_message(&binary(&mut ws).await),
        Ok(BackendMessage::FactoryReset)
    );
    assert_eq!(close_code(&mut ws).await, 1000);
    assert_eq!(*store.resets.lock().unwrap(), vec![client.public]);
    assert_eq!(store.hello_count(), 0);
    assert!(!relay.is_connected(&client.public));
}

async fn released_during_the_handshake(name: Option<&str>) {
    let gate = Arc::new(Semaphore::new(0));
    let store = Arc::new(TestStore {
        hello_gate: Some(gate.clone()),
        ..TestStore::default()
    });
    if let Some(name) = name {
        store.claim(name);
    }
    let (relay, addr) = start(store.clone(), fast()).await;
    let client = Client::generate();
    let mut ws = handshake(addr, &client).await;
    timeout(Duration::from_secs(5), store.hello_entered.notified())
        .await
        .unwrap();
    // The store has returned the board's row, but the connection is not registered yet.
    assert!(!relay.is_connected(&client.public));
    assert!(!relay.release(&client.public));
    gate.add_permits(1);
    assert_eq!(
        decode_backend_message(&binary(&mut ws).await),
        Ok(BackendMessage::FactoryReset)
    );
    assert_eq!(close_code(&mut ws).await, 1000);
    assert_eq!(*store.resets.lock().unwrap(), vec![client.public]);
    assert!(!relay.is_connected(&client.public));
    assert_eq!(relay.board_with_code("0000-0000"), None);
    assert!(relay.connected_keys().is_empty());

    // Another key connecting afterwards is unaffected.
    gate.add_permits(1);
    let other = Client::generate();
    let mut ws2 = handshake(addr, &other).await;
    let first = decode_backend_message(&binary(&mut ws2).await).unwrap();
    match name {
        Some(n) => assert_eq!(
            first,
            BackendMessage::Claimed(panelator_wire::Claimed { name: n.into() })
        ),
        None => assert!(matches!(first, BackendMessage::ClaimCode(_))),
    }
    assert!(relay.is_connected(&other.public));
}

#[tokio::test]
async fn a_release_between_hello_and_registration_resets_a_claimed_board() {
    released_during_the_handshake(Some("Kitchen")).await;
}

#[tokio::test]
async fn a_release_between_hello_and_registration_gives_an_unclaimed_board_no_code() {
    released_during_the_handshake(None).await;
}

#[tokio::test]
async fn a_store_failure_closes_with_1011() {
    let store = Arc::new(TestStore {
        fail: true,
        ..TestStore::default()
    });
    let (relay, addr) = start(store, fast()).await;
    let client = Client::generate();
    let mut ws = handshake(addr, &client).await;
    assert_eq!(close_code(&mut ws).await, 1011);
    assert!(!relay.is_connected(&client.public));
}

#[tokio::test]
async fn two_connections_get_different_nonces() {
    let store = Arc::new(TestStore::default());
    let (_relay, addr) = start(store, fast()).await;
    let mut a = connect(addr).await;
    let mut b = connect(addr).await;
    send(&mut a, hello_frame(64, 32)).await;
    send(&mut b, hello_frame(64, 32)).await;
    assert_ne!(challenge(&mut a).await, challenge(&mut b).await);
}

#[tokio::test]
async fn an_unclaimed_board_is_sent_a_code_and_a_claimed_one_its_name_then_the_push() {
    let store = Arc::new(TestStore::default());
    let (relay, addr) = start(store.clone(), fast()).await;
    let client = Client::generate();
    let mut ws = handshake(addr, &client).await;
    let code = code_of(&mut ws).await;
    assert_eq!(code.len(), 9);
    assert!(code.bytes().enumerate().all(|(i, c)| if i == 4 {
        c == b'-'
    } else {
        b"0123456789ABCDEFGHJKMNPQRSTVWXYZ".contains(&c)
    }));
    assert_eq!(relay.board_with_code(&code), Some(client.public));
    assert_eq!(relay.board_with_code("0000-0000"), None);
    // The code is spent by the claim, and the board is told its name.
    store.claim("Kitchen");
    store.set(Some(config_fixture("screen-config-one-placement.json")));
    assert!(relay.claimed(&client.public, "Kitchen"));
    assert_eq!(
        decode_backend_message(&binary(&mut ws).await),
        Ok(BackendMessage::Claimed(panelator_wire::Claimed {
            name: "Kitchen".into()
        }))
    );
    assert_eq!(relay.board_with_code(&code), None);
    assert!(!relay.claimed(&client.public, "Kitchen"));
    drop(ws);
    tokio::time::sleep(Duration::from_millis(100)).await;
    // A claimed board: its name, then the push; no code.
    let mut ws = handshake(addr, &client).await;
    assert!(matches!(
        decode_backend_message(&binary(&mut ws).await),
        Ok(BackendMessage::Claimed(_))
    ));
    assert_eq!(
        binary(&mut ws).await,
        fixture("config-push-one-placement.cbor")
    );
    let _ = time_of(&mut ws).await;
    assert_eq!(next(&mut ws, Duration::from_millis(200)).await, None);
}

#[tokio::test]
async fn codes_are_new_per_connection_and_die_with_it() {
    let store = Arc::new(TestStore::default());
    let (relay, addr) = start(store, fast()).await;
    let client = Client::generate();
    let mut first = handshake(addr, &client).await;
    let one = code_of(&mut first).await;
    let mut second = handshake(addr, &client).await;
    let two = code_of(&mut second).await;
    assert_ne!(one, two);
    assert_eq!(relay.board_with_code(&one), None);
    assert_eq!(relay.board_with_code(&two), Some(client.public));
    assert_eq!(close_code(&mut first).await, CLOSE_REPLACED);
    drop(second);
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(relay.board_with_code(&two), None);
    // Several boards at once hold different codes.
    let mut seen = HashSet::new();
    let mut held = Vec::new();
    for _ in 0..5 {
        let c = Client::generate();
        let mut ws = handshake(addr, &c).await;
        assert!(seen.insert(code_of(&mut ws).await));
        held.push(ws);
    }
}

#[tokio::test]
async fn release_sends_factory_reset_and_closes() {
    let store = Arc::new(TestStore::default());
    let (relay, addr) = start(store, fast()).await;
    let client = Client::generate();
    assert!(!relay.release(&client.public));
    let mut ws = handshake(addr, &client).await;
    let code = code_of(&mut ws).await;
    assert!(relay.release(&client.public));
    assert_eq!(
        decode_backend_message(&binary(&mut ws).await),
        Ok(BackendMessage::FactoryReset)
    );
    assert_eq!(close_code(&mut ws).await, 1000);
    assert_eq!(relay.board_with_code(&code), None);
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert!(!relay.is_connected(&client.public));
}

#[tokio::test]
async fn a_failed_read_for_a_push_closes_with_1011_and_the_board_gets_it_on_reconnect() {
    let store = Arc::new(TestStore::default());
    store.claim("Kitchen");
    store.set(Some(config_fixture("screen-config-empty.json")));
    let (relay, addr) = start(store.clone(), fast()).await;
    let client = Client::generate();
    let mut ws = handshake(addr, &client).await;
    let _ = binary(&mut ws).await;
    assert_eq!(binary(&mut ws).await, fixture("config-push-empty.cbor"));
    let _ = time_of(&mut ws).await;
    // Screen B is applied, and the writer's read of it fails once.
    store.set(Some(config_fixture("screen-config-one-placement.json")));
    store.fail_applied_once.store(true, Ordering::SeqCst);
    assert!(relay.notify_applied(&client.public));
    assert_eq!(close_code(&mut ws).await, 1011);
    assert!(!relay.is_connected(&client.public));
    // The board reconnects and receives the applied screen after its name.
    let mut ws = handshake(addr, &client).await;
    let _ = binary(&mut ws).await;
    assert_eq!(
        binary(&mut ws).await,
        fixture("config-push-one-placement.cbor")
    );
    assert!(relay.is_connected(&client.public));
}

#[tokio::test]
async fn nothing_is_pushed_for_another_panel_or_no_screen() {
    let store = Arc::new(TestStore::default());
    store.claim("Kitchen");
    let (relay, addr) = start(store.clone(), fast()).await;
    let client = Client::generate();
    let mut ws = handshake(addr, &client).await;
    let _ = binary(&mut ws).await;
    let _ = time_of(&mut ws).await;
    assert_eq!(next(&mut ws, Duration::from_millis(300)).await, None);
    store.set(Some(config_fixture("screen-config-three-placements.json")));
    assert!(relay.notify_applied(&client.public));
    assert_eq!(next(&mut ws, Duration::from_millis(300)).await, None);
    assert!(relay.is_connected(&client.public));
}

#[tokio::test]
async fn frames_after_the_auth() {
    let store = Arc::new(TestStore::default());
    let (relay, addr) = start(store, fast()).await;
    let cases: [(&str, Message, Option<u16>); 7] = [
        (
            "hello",
            Message::Binary(hello_frame(64, 32).into()),
            Some(1007),
        ),
        (
            "auth",
            Message::Binary(fixture("auth.cbor").into()),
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
        let client = Client::generate();
        let mut ws = handshake(addr, &client).await;
        let _ = code_of(&mut ws).await;
        ws.send(message).await.unwrap();
        match expect {
            Some(code) => assert_eq!(close_code(&mut ws).await, code, "{what}"),
            None => {
                assert_eq!(next(&mut ws, Duration::from_millis(300)).await, None);
                assert!(relay.is_connected(&client.public));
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
    let client = Client::generate();
    let mut ws = handshake(addr, &client).await;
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
    assert!(!relay.is_connected(&client.public));
}

#[tokio::test]
async fn a_newer_connection_replaces_the_earlier_with_4001() {
    let store = Arc::new(TestStore::default());
    let (relay, addr) = start(store, fast()).await;
    let client = Client::generate();
    let mut first = handshake(addr, &client).await;
    let _ = code_of(&mut first).await;
    let mut second = connect(addr).await;
    send(&mut second, hello_frame(64, 32)).await;
    let nonce = challenge(&mut second).await;
    // Not before the newer one proves its key.
    assert_eq!(next(&mut first, Duration::from_millis(200)).await, None);
    send(&mut second, client.auth(&nonce)).await;
    assert_eq!(close_code(&mut first).await, CLOSE_REPLACED);
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert!(relay.is_connected(&client.public));
}

#[tokio::test]
async fn pushes_go_one_at_a_time_and_the_last_is_the_store_s() {
    let gate = Arc::new(Semaphore::new(0));
    let store = Arc::new(TestStore {
        gate: Some(gate.clone()),
        ..TestStore::default()
    });
    store.claim("Kitchen");
    let (relay, addr) = start(store.clone(), fast()).await;
    let client = Client::generate();
    let mut ws = handshake(addr, &client).await;
    let _ = binary(&mut ws).await;
    let _ = time_of(&mut ws).await;
    assert_eq!(next(&mut ws, Duration::from_millis(200)).await, None);

    // The first push is decided and its read of the store is held at the gate.
    store.set(Some(config_at(1)));
    assert!(relay.notify_applied(&client.public));
    tokio::time::sleep(Duration::from_millis(100)).await;
    // Two more applies while it waits: at most one more push waits, and it carries the newest.
    store.set(Some(config_at(2)));
    assert!(relay.notify_applied(&client.public));
    store.set(Some(config_at(3)));
    assert!(relay.notify_applied(&client.public));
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
    assert!(!relay.notify_applied(&Client::generate().public));
}

/// A relay whose `time` frames read `clock` (milliseconds the test sets).
async fn start_clocked(
    store: Arc<TestStore>,
    cfg: RelayConfig,
    clock: Arc<AtomicU64>,
) -> (Relay, SocketAddr) {
    let relay = Relay::with_clock(store, cfg, Arc::new(move || clock.load(Ordering::SeqCst)));
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let app = relay.router();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (relay, addr)
}

fn time_message(unix_ms: u64, zone: &Zone) -> Time {
    Time {
        unix_ms,
        timezone: zone.timezone.clone(),
        rule: zone.rule.clone(),
    }
}

#[tokio::test]
async fn time_follows_the_frames_sent_on_connecting() {
    // An unclaimed board: its code, then time.
    let store = Arc::new(TestStore::default());
    let clock = Arc::new(AtomicU64::new(1_798_761_600_000));
    let (_relay, addr) = start_clocked(store.clone(), fast(), clock.clone()).await;
    let client = Client::generate();
    let mut ws = handshake(addr, &client).await;
    assert!(matches!(
        decode_backend_message(&binary(&mut ws).await),
        Ok(BackendMessage::ClaimCode(_))
    ));
    assert_eq!(
        time_of(&mut ws).await,
        time_message(1_798_761_600_000, &berlin())
    );
    drop(ws);
    // A claimed board with a screen: its name, the push, then time with the store's zone.
    store.claim("Kitchen");
    store.set(Some(config_fixture("screen-config-one-placement.json")));
    store.set_zone(kolkata());
    let mut ws = handshake(addr, &client).await;
    assert!(matches!(
        decode_backend_message(&binary(&mut ws).await),
        Ok(BackendMessage::Claimed(_))
    ));
    assert_eq!(
        binary(&mut ws).await,
        fixture("config-push-one-placement.cbor")
    );
    assert_eq!(
        time_of(&mut ws).await,
        time_message(1_798_761_600_000, &kolkata())
    );
    assert_eq!(next(&mut ws, Duration::from_millis(200)).await, None);
}

#[tokio::test]
async fn a_timezone_set_sends_time_at_once_read_at_the_write() {
    let gate = Arc::new(Semaphore::new(0));
    let store = Arc::new(TestStore {
        zone_gate: Some(gate.clone()),
        ..TestStore::default()
    });
    store.claim("Kitchen");
    let clock = Arc::new(AtomicU64::new(1000));
    let (relay, addr) = start_clocked(store.clone(), fast(), clock.clone()).await;
    let client = Client::generate();
    assert!(!relay.notify_timezone(&client.public));
    let mut ws = handshake(addr, &client).await;
    let _ = binary(&mut ws).await;
    assert_eq!(time_of(&mut ws).await.unix_ms, 1000);
    store.set_zone(kolkata());
    assert!(relay.notify_timezone(&client.public));
    tokio::time::sleep(Duration::from_millis(100)).await;
    // The message waits at the store's read; the clock moves meanwhile and is read at the write.
    assert_eq!(next(&mut ws, Duration::from_millis(100)).await, None);
    clock.store(2000, Ordering::SeqCst);
    gate.add_permits(1);
    assert_eq!(time_of(&mut ws).await, time_message(2000, &kolkata()));
}

#[tokio::test]
async fn one_time_waits_and_a_newer_replaces_it() {
    let gate = Arc::new(Semaphore::new(0));
    let store = Arc::new(TestStore {
        zone_gate: Some(gate.clone()),
        ..TestStore::default()
    });
    store.claim("Kitchen");
    let clock = Arc::new(AtomicU64::new(1));
    let (relay, addr) = start_clocked(store.clone(), fast(), clock).await;
    let client = Client::generate();
    let mut ws = handshake(addr, &client).await;
    let _ = binary(&mut ws).await;
    let _ = time_of(&mut ws).await;
    assert!(relay.notify_timezone(&client.public));
    // The writer has taken the first request and waits at the store's gate.
    timeout(Duration::from_secs(5), store.zone_entered.notified())
        .await
        .unwrap();
    store.set_zone(kolkata());
    assert!(relay.notify_timezone(&client.public));
    assert!(relay.notify_timezone(&client.public));
    gate.add_permits(10);
    let mut frames = Vec::new();
    while let Some(Message::Binary(b)) = next(&mut ws, Duration::from_millis(300)).await {
        frames.push(decode_backend_message(&b).unwrap());
    }
    assert_eq!(frames.len(), 2, "one in progress, one waiting: {frames:?}");
    assert_eq!(
        frames.last(),
        Some(&BackendMessage::Time(time_message(1, &kolkata())))
    );
}

fn expected_push(config: &ScreenConfig) -> BackendMessage {
    BackendMessage::ConfigPush(panelator_wire::ConfigPush {
        screen: panelator_wire::BoardScreen::from_screen_config(config).unwrap(),
    })
}

#[tokio::test]
async fn an_apply_between_hello_and_registration_pushes_the_current_config() {
    let gate = Arc::new(Semaphore::new(0));
    let store = Arc::new(TestStore {
        hello_gate: Some(gate.clone()),
        ..TestStore::default()
    });
    store.claim("Kitchen");
    store.set(Some(config_at(1)));
    let (relay, addr) = start(store.clone(), fast()).await;
    let client = Client::generate();
    let mut ws = handshake(addr, &client).await;
    timeout(Duration::from_secs(5), store.hello_entered.notified())
        .await
        .unwrap();
    // The hello captured x=1. Announce x=2 before registration, not after a timed guess.
    store.set(Some(config_at(2)));
    assert!(!relay.notify_applied(&client.public));
    gate.add_permits(1);
    assert_eq!(
        decode_backend_message(&binary(&mut ws).await).unwrap(),
        BackendMessage::Claimed(panelator_wire::Claimed {
            name: "Kitchen".into()
        })
    );
    assert_eq!(
        decode_backend_message(&binary(&mut ws).await).unwrap(),
        expected_push(&config_at(1)),
        "the hello's initial config still precedes initial time"
    );
    assert_eq!(time_of(&mut ws).await.timezone, "Europe/Berlin");
    assert_eq!(
        decode_backend_message(&binary(&mut ws).await).unwrap(),
        expected_push(&config_at(2)),
        "the final push rereads the current applied config"
    );
    assert_eq!(store.hello_count(), 1);
    assert_eq!(store.applied_reads.load(Ordering::SeqCst), 1);
    assert_eq!(store.zone_reads.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn unrelated_announcements_do_not_change_a_gated_hello() {
    for claimed in [false, true] {
        let gate = Arc::new(Semaphore::new(0));
        let store = Arc::new(TestStore {
            hello_gate: Some(gate.clone()),
            ..TestStore::default()
        });
        if claimed {
            store.claim("Kitchen");
            store.set(Some(config_at(1)));
        }
        let (relay, addr) = start(store.clone(), fast()).await;
        let client = Client::generate();
        let mut ws = handshake(addr, &client).await;
        timeout(Duration::from_secs(5), store.hello_entered.notified())
            .await
            .unwrap();
        let other = Client::generate();
        assert_ne!(other.public, client.public);
        assert!(!relay.notify_applied(&other.public));
        assert!(!relay.notify_timezone(&other.public));
        assert!(!relay.release(&other.public));
        // If a spurious reread occurs, both its count and its returned frame will expose it.
        store.set(Some(config_at(2)));
        store.set_zone(kolkata());
        gate.add_permits(1);
        let first = decode_backend_message(&binary(&mut ws).await).unwrap();
        if claimed {
            assert_eq!(
                first,
                BackendMessage::Claimed(panelator_wire::Claimed {
                    name: "Kitchen".into()
                })
            );
            assert_eq!(
                decode_backend_message(&binary(&mut ws).await).unwrap(),
                expected_push(&config_at(1))
            );
        } else {
            let BackendMessage::ClaimCode(code) = first else {
                panic!("expected a claim code, got {first:?}");
            };
            assert_eq!(relay.board_with_code(&code.code), Some(client.public));
        }
        assert_eq!(time_of(&mut ws).await.timezone, "Europe/Berlin");
        // The gate establishes notification ordering. This bounded quiet window checks absence
        // of subsequent frames, not ordering via a sleep; all periodic frames are much later.
        assert_eq!(next(&mut ws, Duration::from_millis(300)).await, None);
        assert_eq!(store.hello_count(), 1, "no retry");
        assert_eq!(
            store.applied_reads.load(Ordering::SeqCst),
            0,
            "no extra push"
        );
        assert_eq!(store.zone_reads.load(Ordering::SeqCst), 0, "no extra time");
        assert!(relay.is_connected(&client.public));
        assert!(store.resets.lock().unwrap().is_empty());
    }
}

#[tokio::test]
async fn a_timezone_write_racing_a_connection_is_not_lost() {
    let gate = Arc::new(Semaphore::new(0));
    let store = Arc::new(TestStore {
        hello_gate: Some(gate.clone()),
        ..TestStore::default()
    });
    store.claim("Kitchen");
    let clock = Arc::new(AtomicU64::new(7));
    let (relay, addr) = start_clocked(store.clone(), fast(), clock).await;
    let client = Client::generate();
    let mut ws = handshake(addr, &client).await;
    // The hello has read Berlin and waits; the zone is set before the board is registered.
    timeout(Duration::from_secs(5), store.hello_entered.notified())
        .await
        .unwrap();
    store.set_zone(kolkata());
    assert!(!relay.notify_timezone(&client.public), "not connected yet");
    gate.add_permits(1);
    let _ = binary(&mut ws).await;
    let mut last = time_of(&mut ws).await;
    while let Some(Message::Binary(b)) = next(&mut ws, Duration::from_millis(300)).await {
        if let Ok(BackendMessage::Time(t)) = decode_backend_message(&b) {
            last = t;
        }
    }
    assert_eq!(last, time_message(7, &kolkata()));
}

#[tokio::test]
async fn time_is_sent_every_interval_and_stops_with_the_connection() {
    let store = Arc::new(TestStore::default());
    store.claim("Kitchen");
    let reads = Arc::new(AtomicU64::new(0));
    let r = reads.clone();
    let relay = Relay::with_clock(
        store.clone(),
        RelayConfig {
            time_interval: Duration::from_millis(1000),
            ..fast()
        },
        Arc::new(move || {
            r.fetch_add(1, Ordering::SeqCst);
            5
        }),
    );
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let app = relay.router();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let client = Client::generate();
    let mut ws = handshake(addr, &client).await;
    let _ = binary(&mut ws).await;
    let _ = time_of(&mut ws).await;
    // From here the clock is paused: it moves only when everything is waiting on a timer, so the
    // schedule is checked in virtual time with no wall-clock window.
    tokio::time::pause();
    let first = tokio::time::Instant::now();
    // A timezone write in between sends at once and does not move the schedule.
    tokio::time::sleep(Duration::from_millis(400)).await;
    store.set_zone(kolkata());
    assert!(relay.notify_timezone(&client.public));
    assert_eq!(time_of(&mut ws).await.timezone, "Asia/Kolkata");
    // (The schedule began a little before the clock was paused, so it is measured loosely: after the
    // write at 400 ms, and before 400 + 1000 ms, which a schedule moved by the write would give.)
    // The second hourly one carries the zone the connection last carried, at the interval from the
    // first, not from the write.
    let second = time_of(&mut ws).await;
    let waited = first.elapsed();
    assert_eq!(second.timezone, "Asia/Kolkata");
    assert!(
        waited >= Duration::from_millis(400) && waited < Duration::from_millis(1100),
        "{waited:?}"
    );
    let third = time_of(&mut ws).await;
    assert_eq!(third.timezone, "Asia/Kolkata");
    drop(ws);
    tokio::time::sleep(Duration::from_millis(300)).await;
    let after_close = reads.load(Ordering::SeqCst);
    tokio::time::sleep(Duration::from_millis(2500)).await;
    assert_eq!(
        reads.load(Ordering::SeqCst),
        after_close,
        "nothing after the close"
    );
}

#[tokio::test]
async fn a_failed_read_of_the_zone_closes_with_1011() {
    let store = Arc::new(TestStore::default());
    store.claim("Kitchen");
    let (relay, addr) = start(store.clone(), fast()).await;
    let client = Client::generate();
    let mut ws = handshake(addr, &client).await;
    let _ = binary(&mut ws).await;
    let _ = time_of(&mut ws).await;
    store.fail_zone_once.store(true, Ordering::SeqCst);
    assert!(relay.notify_timezone(&client.public));
    assert_eq!(close_code(&mut ws).await, 1011);
}

#[tokio::test]
async fn shutdown_closes_with_1001() {
    let store = Arc::new(TestStore::default());
    let (relay, addr) = start(store, fast()).await;
    let client = Client::generate();
    let mut ws = handshake(addr, &client).await;
    let _ = code_of(&mut ws).await;
    let r = relay.clone();
    let stopping = tokio::spawn(async move { r.shutdown().await });
    assert_eq!(close_code(&mut ws).await, 1001);
    stopping.await.unwrap();
}

#[test]
fn the_bad_signature_status_is_4003() {
    assert_eq!(CLOSE_BAD_SIGNATURE, 4003);
}

#[test]
fn a_typed_code_is_read_as_the_panel_shows_it() {
    use panelator_relay::service::normalize_code;
    assert_eq!(normalize_code("7k2m 9qxd").as_deref(), Some("7K2M-9QXD"));
    assert_eq!(normalize_code("oilo-1ILO").as_deref(), Some("0110-1110"));
    assert_eq!(normalize_code("7K2M-9QX"), None);
    assert_eq!(normalize_code("7K2M-9QXDD"), None);
    assert_eq!(normalize_code("UUUU-UUUU"), None);
    assert_eq!(normalize_code("7K2M-9QX\u{e9}"), None);
}

// The board's reports (spec 348 AC-3 to AC-6, AC-8, AC-9).

fn digest_of(frame: &[u8]) -> String {
    let digest = ring::digest::digest(&ring::digest::SHA256, frame);
    let mut hex = String::new();
    for b in digest.as_ref() {
        write!(hex, "{b:02x}").unwrap();
    }
    hex
}

#[test]
fn the_report_fixtures_name_the_screen_of_the_push_fixture() {
    assert_eq!(
        panelator_wire::fixtures::FIXTURE_SCREEN_DIGEST,
        digest_of(&fixture("config-push-three-placements.cbor"))
    );
}

fn logs_frame(screen: &str, lines: &[(&str, &str)]) -> Vec<u8> {
    encode(&BoardMessage::WidgetLogs(WidgetLogs {
        screen: screen.into(),
        lines: lines
            .iter()
            .map(|(placement, text)| LogLine {
                placement: (*placement).into(),
                level: LogLevel::Info,
                text: (*text).into(),
            })
            .collect(),
    }))
}

fn error_frame(screen: &str, placement: &str, error: WidgetErrorKind) -> Vec<u8> {
    encode(&BoardMessage::WidgetError(WidgetError {
        screen: screen.into(),
        placement: placement.into(),
        error,
        detail: String::new(),
    }))
}

/// The digest of the push that follows, and the `time` after it when `timed`.
async fn pushed(ws: &mut Ws, timed: bool) -> String {
    let frame = binary(ws).await;
    assert!(matches!(
        decode_backend_message(&frame),
        Ok(BackendMessage::ConfigPush(_))
    ));
    if timed {
        let _ = time_of(ws).await;
    }
    digest_of(&frame)
}

/// The digest of the screen a claimed board is sent on connecting.
async fn connected(addr: SocketAddr, client: &Client) -> (Ws, String) {
    let mut ws = handshake(addr, client).await;
    let _claimed = binary(&mut ws).await;
    let digest = pushed(&mut ws, true).await;
    (ws, digest)
}

fn running_store() -> Arc<TestStore> {
    let store = Arc::new(TestStore::default());
    store.claim("kitchen");
    store.set(Some(config_at(0)));
    store
}

async fn change(follower: &mut Follower) -> Change {
    match timeout(Duration::from_secs(10), follower.next()).await {
        Ok(Some(Next::Change(change))) => change,
        other => panic!("expected a change, got {other:?}"),
    }
}

async fn following(relay: &Relay, key: &BoardKey) -> Follower {
    let mut follower = relay.follow(key).unwrap();
    assert!(matches!(change(&mut follower).await, Change::Reports(_)));
    follower
}

/// Sends a line that is accepted and waits for it: it must be the next change, so whatever was sent
/// before it on this connection was dropped.
async fn only_marker(ws: &mut Ws, follower: &mut Follower, screen: &str, text: &str) {
    send(ws, logs_frame(screen, &[("p", text)])).await;
    match change(follower).await {
        Change::Lines(lines) => {
            assert_eq!(lines.len(), 1, "{lines:?}");
            assert_eq!(lines[0].text, text);
        }
        other => panic!("expected the marker, got {other:?}"),
    }
}

fn texts(relay: &Relay, key: &BoardKey) -> Vec<String> {
    relay
        .reports(key)
        .logs
        .into_iter()
        .map(|l| l.text)
        .collect()
}

fn kinds(relay: &Relay, key: &BoardKey) -> Vec<WidgetErrorKind> {
    relay.reports(key).errors.iter().map(|e| e.error).collect()
}

/// Sends an error and waits for the change it makes.
async fn errored(ws: &mut Ws, follower: &mut Follower, screen: &str, error: WidgetErrorKind) {
    send(ws, error_frame(screen, "p", error)).await;
    match change(follower).await {
        Change::Errors(errors) => assert_eq!(errors[0].error, error),
        other => panic!("expected errors, got {other:?}"),
    }
}

#[tokio::test]
async fn a_report_of_another_screen_or_placement_is_dropped_and_the_connection_stays() {
    let client = Client::generate();
    let (relay, addr) = start(running_store(), fast()).await;
    let (mut ws, screen) = connected(addr, &client).await;
    let mut follower = following(&relay, &client.public).await;
    let stale = "0".repeat(64);
    send(&mut ws, logs_frame(&stale, &[("p", "stale")])).await;
    send(&mut ws, error_frame(&stale, "p", WidgetErrorKind::Trap)).await;
    send(&mut ws, logs_frame(&screen, &[("q", "unknown")])).await;
    send(&mut ws, error_frame(&screen, "q", WidgetErrorKind::Trap)).await;
    only_marker(&mut ws, &mut follower, &screen, "first").await;
    // A batch with one line of an unknown placement keeps the others.
    send(
        &mut ws,
        logs_frame(&screen, &[("p", "a"), ("q", "b"), ("p", "c")]),
    )
    .await;
    assert!(matches!(change(&mut follower).await, Change::Lines(l) if l.len() == 2));
    assert_eq!(texts(&relay, &client.public), ["first", "a", "c"]);
    assert!(kinds(&relay, &client.public).is_empty());
    assert!(relay.is_connected(&client.public));
}

#[tokio::test]
async fn an_unclaimed_board_s_reports_are_dropped_until_it_is_claimed() {
    let store = Arc::new(TestStore::default());
    store.set(Some(config_at(0)));
    let client = Client::generate();
    let (relay, addr) = start(store, fast()).await;
    let mut ws = handshake(addr, &client).await;
    let _code = binary(&mut ws).await;
    let screen = pushed(&mut ws, true).await;
    let mut follower = following(&relay, &client.public).await;
    send(&mut ws, logs_frame(&screen, &[("p", "unclaimed")])).await;
    // A frame of an unknown type is counted, which shows the report before it was read.
    let unknown = b"\xa1\x64type\x69telemetry".to_vec();
    send(&mut ws, unknown).await;
    timeout(Duration::from_secs(10), async {
        while relay.unknown_frames() == 0 {
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();
    assert!(texts(&relay, &client.public).is_empty());
    assert!(relay.claimed(&client.public, "kitchen"));
    only_marker(&mut ws, &mut follower, &screen, "claimed").await;
}

#[tokio::test]
async fn no_report_is_kept_without_a_current_screen() {
    let gate = Arc::new(Semaphore::new(0));
    let store = Arc::new(TestStore {
        gate: Some(gate.clone()),
        ..TestStore::default()
    });
    store.claim("kitchen");
    store.set(Some(config_at(0)));
    let client = Client::generate();
    let (relay, addr) = start(store, fast()).await;
    let (mut ws, screen) = connected(addr, &client).await;
    let mut follower = following(&relay, &client.public).await;
    // An apply is announced and its push waits at the store: the old screen is no longer current,
    // though the board has not yet been sent another.
    assert!(relay.notify_applied(&client.public));
    send(&mut ws, logs_frame(&screen, &[("p", "between")])).await;
    send(&mut ws, error_frame(&screen, "p", WidgetErrorKind::Trap)).await;
    send(&mut ws, b"\xa1\x64type\x69telemetry".to_vec()).await;
    timeout(Duration::from_secs(10), async {
        while relay.unknown_frames() == 0 {
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();
    gate.add_permits(1);
    let again = pushed(&mut ws, false).await;
    assert_eq!(again, screen);
    only_marker(&mut ws, &mut follower, &screen, "after").await;
    assert_eq!(texts(&relay, &client.public), ["after"]);
    assert!(kinds(&relay, &client.public).is_empty());
}

#[tokio::test]
async fn a_board_never_sent_a_screen_has_none_current() {
    let store = Arc::new(TestStore::default());
    store.claim("kitchen");
    let client = Client::generate();
    let (relay, addr) = start(store, fast()).await;
    let mut ws = handshake(addr, &client).await;
    let _claimed = binary(&mut ws).await;
    let _ = time_of(&mut ws).await;
    send(&mut ws, logs_frame(&"0".repeat(64), &[("p", "none")])).await;
    send(&mut ws, b"\xa1\x64type\x69telemetry".to_vec()).await;
    timeout(Duration::from_secs(10), async {
        while relay.unknown_frames() == 0 {
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();
    assert!(texts(&relay, &client.public).is_empty());
}

#[tokio::test]
async fn a_replaced_connection_s_report_is_not_kept() {
    let client = Client::generate();
    let (relay, addr) = start(running_store(), fast()).await;
    let (mut first, screen) = connected(addr, &client).await;
    let (mut second, _) = connected(addr, &client).await;
    let _ = first
        .send(Message::Binary(Bytes::from(logs_frame(
            &screen,
            &[("p", "old")],
        ))))
        .await;
    assert_eq!(close_code(&mut first).await, CLOSE_REPLACED);
    let mut follower = following(&relay, &client.public).await;
    only_marker(&mut second, &mut follower, &screen, "new").await;
    assert_eq!(texts(&relay, &client.public), ["new"]);
}

#[tokio::test]
async fn a_report_out_of_place_or_undecodable_closes() {
    let client = Client::generate();
    let (relay, addr) = start(running_store(), fast()).await;
    let report = logs_frame(&"0".repeat(64), &[("p", "t")]);
    let mut ws = connect(addr).await;
    send(&mut ws, report.clone()).await;
    assert_eq!(close_code(&mut ws).await, 1008);
    let mut ws = connect(addr).await;
    send(&mut ws, hello_frame(64, 32)).await;
    let _ = challenge(&mut ws).await;
    send(
        &mut ws,
        error_frame(&"0".repeat(64), "p", WidgetErrorKind::Load),
    )
    .await;
    assert_eq!(close_code(&mut ws).await, 1008);
    let (mut ws, screen) = connected(addr, &client).await;
    send(&mut ws, logs_frame(&screen, &[])).await;
    assert_eq!(close_code(&mut ws).await, 1007);
    assert!(texts(&relay, &client.public).is_empty());
}

#[tokio::test]
async fn the_201st_line_removes_the_oldest_and_a_line_is_gone_after_its_hour() {
    let now = Arc::new(AtomicU64::new(1_000_000));
    let client = Client::generate();
    let (relay, addr) = start_clocked(running_store(), fast(), now.clone()).await;
    let (mut ws, screen) = connected(addr, &client).await;
    let mut follower = following(&relay, &client.public).await;
    let all: Vec<String> = (0..201).map(|i| i.to_string()).collect();
    for batch in all.chunks(16) {
        let lines: Vec<(&str, &str)> = batch.iter().map(|t| ("p", t.as_str())).collect();
        send(&mut ws, logs_frame(&screen, &lines)).await;
        let _ = change(&mut follower).await;
    }
    assert_eq!(texts(&relay, &client.public), all[1..]);
    assert_eq!(
        relay.reports(&client.public).logs[0].received_at_ms,
        1_000_000
    );
    now.store(1_000_000 + 1_800_000, Ordering::SeqCst);
    only_marker(&mut ws, &mut follower, &screen, "later").await;
    now.store(1_000_000 + 3_599_999, Ordering::SeqCst);
    assert_eq!(texts(&relay, &client.public).len(), 200);
    now.store(1_000_000 + 3_600_000, Ordering::SeqCst);
    assert_eq!(texts(&relay, &client.public), ["later"]);
    // Neither an apply nor a disconnection removes a line.
    let _ = relay.notify_applied(&client.public);
    drop(ws);
    assert_eq!(texts(&relay, &client.public), ["later"]);
}

#[tokio::test]
async fn an_error_is_one_per_placement_until_the_next_apply() {
    let now = Arc::new(AtomicU64::new(5000));
    let store = running_store();
    let client = Client::generate();
    let key = client.public;
    let (relay, addr) = start_clocked(store.clone(), fast(), now.clone()).await;
    let (mut ws, screen) = connected(addr, &client).await;
    let mut follower = following(&relay, &key).await;
    errored(&mut ws, &mut follower, &screen, WidgetErrorKind::Trap).await;
    // A repeat keeps the earlier time and announces nothing.
    now.store(6000, Ordering::SeqCst);
    send(&mut ws, error_frame(&screen, "p", WidgetErrorKind::Trap)).await;
    only_marker(&mut ws, &mut follower, &screen, "repeat").await;
    assert_eq!(relay.reports(&key).errors[0].reported_at_ms, 5000);
    errored(&mut ws, &mut follower, &screen, WidgetErrorKind::Load).await;
    assert_eq!(kinds(&relay, &key), [WidgetErrorKind::Load]);
    assert_eq!(relay.reports(&key).errors[0].reported_at_ms, 6000);
    // It survives a reconnection with the same screen.
    drop(ws);
    let (mut ws, same) = connected(addr, &client).await;
    assert_eq!(same, screen);
    assert_eq!(kinds(&relay, &key), [WidgetErrorKind::Load]);
    // An apply of the connected board removes it before it returns.
    store.set(Some(config_at(1)));
    assert!(relay.notify_applied(&key));
    assert!(kinds(&relay, &key).is_empty());
    assert!(matches!(change(&mut follower).await, Change::Errors(e) if e.is_empty()));
    let next_screen = pushed(&mut ws, false).await;
    assert_ne!(next_screen, screen);
    send(&mut ws, error_frame(&screen, "p", WidgetErrorKind::Trap)).await;
    only_marker(&mut ws, &mut follower, &next_screen, "old screen").await;
    assert!(kinds(&relay, &key).is_empty());
    // A push with another digest, with no apply announced, removes it too.
    errored(&mut ws, &mut follower, &next_screen, WidgetErrorKind::Trap).await;
    drop(ws);
    store.set(Some(config_at(2)));
    let (ws, _) = connected(addr, &client).await;
    assert!(matches!(change(&mut follower).await, Change::Errors(e) if e.is_empty()));
    drop(ws);
}

#[tokio::test]
async fn an_apply_and_a_release_reach_a_board_that_is_away() {
    let client = Client::generate();
    let key = client.public;
    let (relay, addr) = start(running_store(), fast()).await;
    let (mut ws, screen) = connected(addr, &client).await;
    let mut follower = following(&relay, &key).await;
    errored(&mut ws, &mut follower, &screen, WidgetErrorKind::Missing).await;
    only_marker(&mut ws, &mut follower, &screen, "kept").await;
    drop(ws);
    timeout(Duration::from_secs(10), async {
        while relay.is_connected(&key) {
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();
    assert_eq!(kinds(&relay, &key), [WidgetErrorKind::Missing]);
    assert!(!relay.notify_applied(&key));
    assert!(kinds(&relay, &key).is_empty());
    assert_eq!(texts(&relay, &key), ["kept"]);
    assert!(!relay.release(&key));
    assert!(texts(&relay, &key).is_empty());
    assert_eq!(follower.next().await, None);
}

#[tokio::test]
async fn a_release_removes_a_connected_board_s_reports_and_keeps_nothing_after() {
    let client = Client::generate();
    let key = client.public;
    let (relay, addr) = start(running_store(), fast()).await;
    let (mut ws, screen) = connected(addr, &client).await;
    let mut follower = following(&relay, &key).await;
    errored(&mut ws, &mut follower, &screen, WidgetErrorKind::Trap).await;
    only_marker(&mut ws, &mut follower, &screen, "gone").await;
    assert!(relay.release(&key));
    assert_eq!(relay.reports(&key), Reports::default());
    assert_eq!(follower.next().await, None);
    let _ = ws
        .send(Message::Binary(Bytes::from(logs_frame(
            &screen,
            &[("p", "late")],
        ))))
        .await;
    // The connection ends, whether or not the late line was read first.
    timeout(Duration::from_secs(10), async {
        while relay.is_connected(&key) {
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();
    assert_eq!(relay.reports(&key), Reports::default());
}

#[tokio::test(start_paused = true)]
async fn a_follower_is_idle_every_15_seconds_and_ends_after_5_minutes() {
    let relay = Relay::new(running_store(), RelayConfig::default());
    let key = [7; 65];
    let opened = tokio::time::Instant::now();
    let mut follower = relay.follow(&key).unwrap();
    assert!(matches!(
        follower.next().await,
        Some(Next::Change(Change::Reports(_)))
    ));
    for n in 1..20 {
        assert_eq!(follower.next().await, Some(Next::Idle));
        assert_eq!(opened.elapsed(), Duration::from_secs(15 * n));
    }
    let last = follower.next().await;
    assert!(matches!(last, None | Some(Next::Idle)));
    assert_eq!(follower.next().await, None);
    assert_eq!(opened.elapsed(), Duration::from_secs(300));
}

#[tokio::test(start_paused = true)]
async fn sixteen_followers_and_no_more() {
    let relay = Relay::new(running_store(), RelayConfig::default());
    let key = [8; 65];
    let mut open: Vec<Follower> = (0..16).map(|_| relay.follow(&key).unwrap()).collect();
    assert!(relay.follow(&key).is_err());
    assert!(relay.follow(&[9; 65]).is_ok());
    drop(open.pop());
    open.push(relay.follow(&key).unwrap());
    // One past its time no longer counts, read or not.
    tokio::time::advance(Duration::from_secs(300)).await;
    assert!(relay.follow(&key).is_ok());
    assert_eq!(open[0].next().await, None);
}

#[tokio::test]
async fn a_stop_ends_a_follower_at_once() {
    let relay = Relay::new(running_store(), fast());
    let mut follower = following(&relay, &[10; 65]).await;
    let waiting = tokio::spawn(async move { follower.next().await });
    tokio::task::yield_now().await;
    relay.shutdown().await;
    let ended = timeout(Duration::from_secs(5), waiting).await.unwrap();
    assert_eq!(ended.unwrap(), None);
}

// ---- Assets (spec 349 AC-16 to AC-18) ----

use panelator_relay::{Applied, AppliedFrames};
use panelator_wire::{AssetOutcome, AssetResult, HeldAsset};

const NAME_A: &str = "6f1c1c2e-5a0b-4f0e-9d52-0c7a4f7f2b11-8x8-contain";
const NAME_B: &str = "0b8e5a2c-1d3f-4a6b-9c7d-8e9f0a1b2c3d-8x8-cover";

/// `bytes` bytes of a pattern keyed by `seed`.
fn pattern(seed: u8, bytes: usize) -> Vec<u8> {
    (0..bytes)
        .map(|i| u8::try_from(i % 251).unwrap().wrapping_add(seed))
        .collect()
}

fn frames_of(name: &str, data: &[u8]) -> AppliedFrames {
    let digest = ring::digest::digest(&ring::digest::SHA256, data);
    AppliedFrames {
        name: name.into(),
        width: if data.len().is_multiple_of(12288) {
            4096
        } else {
            u32::try_from(data.len() / 3).unwrap()
        },
        height: 1,
        frames: if data.len().is_multiple_of(12288) {
            u32::try_from(data.len() / 12288).unwrap()
        } else {
            1
        },
        bytes: u32::try_from(data.len()).unwrap(),
        sha256: digest.as_ref().try_into().unwrap(),
    }
}

impl TestStore {
    /// An applied screen naming these frames, each with its bytes.
    fn set_frames(&self, x: u16, frames: &[(&str, Vec<u8>)]) {
        let mut data = self.data.lock().unwrap();
        for (name, bytes) in frames {
            data.insert((*name).into(), bytes.clone());
        }
        *self.applied.lock().unwrap() = Some(Applied {
            config: config_at(x),
            frames: frames.iter().map(|(n, d)| frames_of(n, d)).collect(),
        });
    }
}

fn assets_hello(held: &[(&str, u32)]) -> Vec<u8> {
    encode(&BoardMessage::Hello(Hello {
        assets: Some(
            held.iter()
                .map(|(n, b)| HeldAsset {
                    name: (*n).into(),
                    bytes: *b,
                })
                .collect(),
        ),
        firmware_version: "0.4.1".into(),
        panel: Panel {
            width: 64,
            height: 32,
        },
    }))
}

async fn handshake_with(addr: SocketAddr, client: &Client, hello: Vec<u8>) -> Ws {
    let mut ws = connect(addr).await;
    send(&mut ws, hello).await;
    let nonce = challenge(&mut ws).await;
    send(&mut ws, client.auth(&nonce)).await;
    ws
}

/// What a frame is, for asserting on the order.
#[derive(Debug, PartialEq)]
enum Seen {
    Claimed,
    Time,
    Push(u16),
    Begin(String),
    Chunk(u32, usize),
    Drop(Vec<String>),
}

async fn seen(ws: &mut Ws) -> Seen {
    match decode_backend_message(&binary(ws).await).unwrap() {
        BackendMessage::Claimed(_) => Seen::Claimed,
        BackendMessage::Time(_) => Seen::Time,
        BackendMessage::ConfigPush(p) => Seen::Push(p.screen.placements[0].x),
        BackendMessage::AssetBegin(b) => Seen::Begin(b.name),
        BackendMessage::AssetChunk(c) => Seen::Chunk(c.offset, c.data.len()),
        BackendMessage::AssetDrop(d) => Seen::Drop(d.names),
        other => panic!("unexpected {other:?}"),
    }
}

/// Frames until and including the next config push.
async fn until_push(ws: &mut Ws) -> Vec<Seen> {
    let mut out = Vec::new();
    loop {
        let s = seen(ws).await;
        let done = matches!(s, Seen::Push(_));
        out.push(s);
        if done {
            return out;
        }
    }
}

fn chunks_of(bytes: usize, from: u32) -> Vec<Seen> {
    let mut out = Vec::new();
    let mut offset = from as usize;
    while offset < bytes {
        let len = (bytes - offset).min(16384);
        out.push(Seen::Chunk(u32::try_from(offset).unwrap(), len));
        offset += len;
    }
    out
}

async fn claimed_store() -> (Arc<TestStore>, Relay, SocketAddr) {
    let store = Arc::new(TestStore::default());
    store.claim("kitchen");
    let (relay, addr) = start(store.clone(), fast()).await;
    (store, relay, addr)
}

#[tokio::test]
async fn missing_frames_come_in_order_before_the_push_and_time_comes_first() {
    let (store, _relay, addr) = claimed_store().await;
    let (a, b) = (pattern(1, 24576), pattern(2, 300));
    store.set_frames(3, &[(NAME_A, a.clone()), (NAME_B, b.clone())]);
    let client = Client::generate();
    let mut ws = handshake_with(addr, &client, assets_hello(&[])).await;
    let mut want = vec![Seen::Claimed, Seen::Time, Seen::Begin(NAME_A.into())];
    want.extend(chunks_of(a.len(), 0));
    want.push(Seen::Begin(NAME_B.into()));
    want.extend(chunks_of(b.len(), 0));
    want.push(Seen::Push(3));
    let mut got = Vec::new();
    while got.len() < want.len() {
        got.push(seen(&mut ws).await);
    }
    assert_eq!(got, want);
}

#[tokio::test]
async fn a_chunk_carries_the_bytes_of_the_asset() {
    let (store, _relay, addr) = claimed_store().await;
    let a = pattern(9, 24576);
    store.set_frames(3, &[(NAME_A, a.clone())]);
    let client = Client::generate();
    let mut ws = handshake_with(addr, &client, assets_hello(&[])).await;
    let _ = seen(&mut ws).await;
    let _ = seen(&mut ws).await;
    let BackendMessage::AssetBegin(begin) = decode_backend_message(&binary(&mut ws).await).unwrap()
    else {
        panic!("a begin")
    };
    let mut got = Vec::new();
    while got.len() < a.len() {
        let BackendMessage::AssetChunk(c) = decode_backend_message(&binary(&mut ws).await).unwrap()
        else {
            panic!("a chunk")
        };
        assert_eq!(c.offset as usize, got.len());
        got.extend(c.data);
    }
    assert_eq!(got, a);
    assert_eq!(
        begin.sha256,
        base64url(ring::digest::digest(&ring::digest::SHA256, &a).as_ref())
    );
    assert_eq!(begin.bytes as usize, a.len());
}

#[tokio::test]
async fn held_frames_are_not_sent_again_and_the_order_is_todays() {
    let (store, _relay, addr) = claimed_store().await;
    store.set_frames(3, &[(NAME_A, pattern(1, 99))]);
    let client = Client::generate();
    let mut ws = handshake_with(addr, &client, assets_hello(&[(NAME_A, 99)])).await;
    assert_eq!(
        [
            seen(&mut ws).await,
            seen(&mut ws).await,
            seen(&mut ws).await
        ],
        [Seen::Claimed, Seen::Push(3), Seen::Time]
    );
}

#[tokio::test]
async fn a_hello_without_assets_gets_no_asset_message() {
    let (store, _relay, addr) = claimed_store().await;
    store.set_frames(3, &[(NAME_A, pattern(1, 99))]);
    let client = Client::generate();
    let mut ws = handshake(addr, &client).await;
    assert_eq!(
        [
            seen(&mut ws).await,
            seen(&mut ws).await,
            seen(&mut ws).await
        ],
        [Seen::Claimed, Seen::Push(3), Seen::Time]
    );
}

#[tokio::test]
async fn what_the_screen_does_not_use_is_dropped_after_the_push_or_before_the_first_begin() {
    let (store, _relay, addr) = claimed_store().await;
    store.set_frames(3, &[(NAME_A, pattern(1, 999))]);
    let client = Client::generate();
    // Within the budget: the push first, then the drop.
    let mut ws = handshake_with(addr, &client, assets_hello(&[("old-frames", 2000)])).await;
    let mut got = Vec::new();
    for _ in 0..6 {
        got.push(seen(&mut ws).await);
    }
    assert_eq!(
        got,
        [
            Seen::Claimed,
            Seen::Time,
            Seen::Begin(NAME_A.into()),
            Seen::Chunk(0, 999),
            Seen::Push(3),
            Seen::Drop(vec!["old-frames".into()])
        ]
    );
    // Over the budget: the drop goes before the first begin.
    store.set_frames(3, &[(NAME_B, pattern(1, 995_328))]);
    let client = Client::generate();
    let mut ws = handshake_with(addr, &client, assets_hello(&[("old-frames", 3_000_000)])).await;
    assert_eq!(seen(&mut ws).await, Seen::Claimed);
    assert_eq!(seen(&mut ws).await, Seen::Time);
    assert_eq!(seen(&mut ws).await, Seen::Drop(vec!["old-frames".into()]));
    assert_eq!(seen(&mut ws).await, Seen::Begin(NAME_B.into()));
}

fn gated() -> (Arc<TestStore>, Arc<Semaphore>) {
    let gate = Arc::new(Semaphore::new(0));
    let store = TestStore {
        read_gate: Some(gate.clone()),
        ..TestStore::default()
    };
    store.claim("kitchen");
    (Arc::new(store), gate)
}

#[tokio::test]
async fn a_newer_apply_between_chunks_keeps_or_abandons_the_asset() {
    for keeps in [true, false] {
        let (store, gate) = gated();
        let (relay, addr) = start(store.clone(), fast()).await;
        let big = pattern(1, 602_112);
        store.set_frames(3, &[(NAME_A, big.clone())]);
        let client = Client::generate();
        gate.add_permits(1);
        let mut ws = handshake_with(addr, &client, assets_hello(&[])).await;
        assert_eq!(seen(&mut ws).await, Seen::Claimed);
        assert_eq!(seen(&mut ws).await, Seen::Time);
        assert_eq!(seen(&mut ws).await, Seen::Begin(NAME_A.into()));
        // The first window of 262144 bytes is read; its 16 chunks are written.
        for i in 0..16u32 {
            assert_eq!(seen(&mut ws).await, Seen::Chunk(i * 16384, 16384));
        }
        // The writer waits for the next window; a newer apply lands, then the read goes on.
        if keeps {
            store.set_frames(4, &[(NAME_A, big.clone())]);
        } else {
            store.set_frames(4, &[(NAME_B, pattern(2, 51))]);
        }
        assert!(relay.notify_applied(&client.public));
        tokio::time::sleep(Duration::from_millis(100)).await;
        gate.add_permits(10);
        let rest = until_push(&mut ws).await;
        if keeps {
            // Finished, not begun again, and the push is the newer one.
            let mut want = chunks_of(big.len(), 16 * 16384);
            want.push(Seen::Push(4));
            assert_eq!(rest, want);
        } else {
            // Abandoned: the next asset begins at once.
            assert_eq!(
                rest[0],
                Seen::Chunk(16 * 16384, 16384),
                "one more chunk may be in flight"
            );
            let begin = rest.iter().position(|s| matches!(s, Seen::Begin(_)));
            assert!(begin.is_some(), "{rest:?}");
            assert_eq!(rest.last(), Some(&Seen::Push(4)));
            assert!(rest.len() < 40, "{}", rest.len());
        }
    }
}

#[tokio::test]
async fn a_failed_read_closes_with_1011_unless_the_screen_no_longer_names_the_asset() {
    let (store, _relay, addr) = claimed_store().await;
    store.set_frames(3, &[(NAME_A, pattern(1, 36864))]);
    store.read_fails.store(true, Ordering::SeqCst);
    let client = Client::generate();
    let mut ws = handshake_with(addr, &client, assets_hello(&[])).await;
    assert_eq!(seen(&mut ws).await, Seen::Claimed);
    assert_eq!(seen(&mut ws).await, Seen::Time);
    assert_eq!(seen(&mut ws).await, Seen::Begin(NAME_A.into()));
    assert_eq!(close_code(&mut ws).await, 1011);
}

#[tokio::test]
async fn a_refusal_is_not_held_and_the_asset_is_sent_again_with_the_next_push() {
    let (store, relay, addr) = claimed_store().await;
    store.set_frames(3, &[(NAME_A, pattern(1, 501))]);
    let client = Client::generate();
    let mut ws = handshake_with(addr, &client, assets_hello(&[])).await;
    let first = until_push(&mut ws).await;
    assert_eq!(first.last(), Some(&Seen::Push(3)));
    // A result for a name that was never sent is ignored.
    let result = |name: &str, result| {
        encode(&BoardMessage::AssetResult(AssetResult {
            name: name.into(),
            result,
        }))
    };
    send(&mut ws, result("never-sent", AssetOutcome::Failed)).await;
    send(&mut ws, result(NAME_A, AssetOutcome::NoSpace)).await;
    tokio::time::sleep(Duration::from_millis(100)).await;
    store.set_frames(4, &[(NAME_A, pattern(1, 501))]);
    assert!(relay.notify_applied(&client.public));
    let again = until_push(&mut ws).await;
    assert!(again.contains(&Seen::Begin(NAME_A.into())), "{again:?}");
    assert_eq!(again.last(), Some(&Seen::Push(4)));
    // A stored result keeps it held.
    send(&mut ws, result(NAME_A, AssetOutcome::Stored)).await;
    tokio::time::sleep(Duration::from_millis(100)).await;
    store.set_frames(5, &[(NAME_A, pattern(1, 501))]);
    assert!(relay.notify_applied(&client.public));
    assert_eq!(seen(&mut ws).await, Seen::Push(5));
}

#[tokio::test]
async fn a_board_that_refuses_an_asset_100_times_keeps_its_connection_and_gets_a_new_begin() {
    let (store, relay, addr) = claimed_store().await;
    store.set_frames(3, &[(NAME_A, pattern(1, 501))]);
    let client = Client::generate();
    let mut ws = handshake_with(addr, &client, assets_hello(&[])).await;
    let first = until_push(&mut ws).await;
    assert!(first.contains(&Seen::Begin(NAME_A.into())), "{first:?}");
    for i in 0..100 {
        let result = [
            AssetOutcome::NoSpace,
            AssetOutcome::Corrupt,
            AssetOutcome::Failed,
        ][i % 3];
        send(
            &mut ws,
            encode(&BoardMessage::AssetResult(AssetResult {
                name: NAME_A.into(),
                result,
            })),
        )
        .await;
    }
    // A frame of an unknown type is counted once the refusals before it were read.
    send(&mut ws, b"\xa1\x64type\x69telemetry".to_vec()).await;
    timeout(Duration::from_secs(10), async {
        while relay.unknown_frames() == 0 {
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();
    store.set_frames(4, &[(NAME_A, pattern(1, 501))]);
    assert!(relay.notify_applied(&client.public));
    let again = until_push(&mut ws).await;
    assert_eq!(
        again.first(),
        Some(&Seen::Begin(NAME_A.into())),
        "{again:?}"
    );
    assert_eq!(again.last(), Some(&Seen::Push(4)));
}

#[tokio::test]
async fn a_refusal_in_the_middle_of_an_asset_survives_a_newer_apply() {
    let (store, gate) = gated();
    let (relay, addr) = start(store.clone(), fast()).await;
    let big = pattern(1, 602_112);
    store.set_frames(3, &[(NAME_A, big.clone())]);
    let client = Client::generate();
    gate.add_permits(1);
    let mut ws = handshake_with(addr, &client, assets_hello(&[])).await;
    for _ in 0..3 {
        let _ = seen(&mut ws).await; // claimed, time, begin
    }
    for _ in 0..16 {
        let _ = seen(&mut ws).await;
    }
    // The board refuses at the begin; then a newer apply names the same frames.
    send(
        &mut ws,
        encode(&BoardMessage::AssetResult(AssetResult {
            name: NAME_A.into(),
            result: AssetOutcome::NoSpace,
        })),
    )
    .await;
    tokio::time::sleep(Duration::from_millis(150)).await;
    store.set_frames(4, &[(NAME_A, big.clone())]);
    assert!(relay.notify_applied(&client.public));
    tokio::time::sleep(Duration::from_millis(100)).await;
    gate.add_permits(100);
    let rest = until_push(&mut ws).await;
    assert_eq!(rest.last(), Some(&Seen::Push(4)));
    // The next push that needs the asset sends it again, from its begin.
    store.set_frames(5, &[(NAME_A, big)]);
    assert!(relay.notify_applied(&client.public));
    let again = until_push(&mut ws).await;
    assert!(again.contains(&Seen::Begin(NAME_A.into())), "{again:?}");
}

#[tokio::test]
async fn held_names_the_screen_does_not_use_are_dropped_on_connecting_when_nothing_is_missing() {
    let (store, _relay, addr) = claimed_store().await;
    store.set_frames(3, &[(NAME_A, pattern(1, 99))]);
    let client = Client::generate();
    let mut ws = handshake_with(addr, &client, assets_hello(&[(NAME_A, 99), (NAME_B, 51)])).await;
    assert_eq!(
        [
            seen(&mut ws).await,
            seen(&mut ws).await,
            seen(&mut ws).await,
            seen(&mut ws).await
        ],
        [
            Seen::Claimed,
            Seen::Time,
            Seen::Push(3),
            Seen::Drop(vec![NAME_B.into()])
        ]
    );
}

#[tokio::test]
async fn a_refusal_survives_a_newer_apply_that_drops_first() {
    let (store, gate) = gated();
    let (relay, addr) = start(store.clone(), fast()).await;
    let big = pattern(1, 602_112);
    let small = pattern(2, 98_304);
    store.set_frames(3, &[(NAME_A, big.clone())]);
    let client = Client::generate();
    gate.add_permits(1);
    // 2.8 MB held: with A alone the drop comes after the push.
    let mut ws = handshake_with(addr, &client, assets_hello(&[("old-frames", 2_800_000)])).await;
    for _ in 0..3 {
        let _ = seen(&mut ws).await; // claimed, time, begin
    }
    for _ in 0..16 {
        let _ = seen(&mut ws).await;
    }
    send(
        &mut ws,
        encode(&BoardMessage::AssetResult(AssetResult {
            name: NAME_A.into(),
            result: AssetOutcome::NoSpace,
        })),
    )
    .await;
    tokio::time::sleep(Duration::from_millis(150)).await;
    // A and B together no longer fit beside the old frames: the drop goes first.
    store.set_frames(4, &[(NAME_A, big.clone()), (NAME_B, small.clone())]);
    assert!(relay.notify_applied(&client.public));
    tokio::time::sleep(Duration::from_millis(100)).await;
    gate.add_permits(100);
    let rest = until_push(&mut ws).await;
    let mut want = vec![
        Seen::Chunk(16 * 16384, 16384),
        Seen::Drop(vec!["old-frames".into()]),
        Seen::Begin(NAME_B.into()),
    ];
    want.extend(chunks_of(small.len(), 0));
    want.push(Seen::Push(4));
    assert_eq!(rest, want);
    // The next push that needs A sends it again from its begin.
    store.set_frames(5, &[(NAME_A, big), (NAME_B, small)]);
    assert!(relay.notify_applied(&client.public));
    let again = until_push(&mut ws).await;
    assert!(again.contains(&Seen::Begin(NAME_A.into())), "{again:?}");
}

#[tokio::test]
async fn time_and_a_release_are_written_between_two_chunks() {
    for release in [false, true] {
        let (store, gate) = gated();
        let (relay, addr) = start(store.clone(), fast()).await;
        store.set_frames(3, &[(NAME_A, pattern(1, 602_112))]);
        let client = Client::generate();
        gate.add_permits(1);
        let mut ws = handshake_with(addr, &client, assets_hello(&[])).await;
        for _ in 0..3 {
            let _ = seen(&mut ws).await;
        }
        for _ in 0..16 {
            let _ = seen(&mut ws).await;
        }
        // The writer waits for its next window.
        if release {
            assert!(relay.release(&client.public));
        } else {
            store.set_zone(kolkata());
            assert!(relay.notify_timezone(&client.public));
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
        gate.add_permits(100);
        assert_eq!(seen(&mut ws).await, Seen::Chunk(16 * 16384, 16384));
        if release {
            assert_eq!(
                decode_backend_message(&binary(&mut ws).await),
                Ok(BackendMessage::FactoryReset)
            );
            assert_eq!(close_code(&mut ws).await, 1000);
        } else {
            assert_eq!(seen(&mut ws).await, Seen::Time);
            assert_eq!(seen(&mut ws).await, Seen::Chunk(17 * 16384, 16384));
        }
    }
}

/// Spec 233 AC-10 with spec 349 AC-17: a timezone read between two chunks is the connection's
/// zone from then on, so the hourly `time` after the asset does not go back to the hello's.
#[tokio::test]
async fn a_timezone_set_in_the_middle_of_an_asset_is_the_one_the_hourly_time_carries() {
    let (store, gate) = gated();
    let cfg = RelayConfig {
        time_interval: Duration::from_millis(1000),
        ..fast()
    };
    let (relay, addr) = start(store.clone(), cfg).await;
    store.set_frames(3, &[(NAME_A, pattern(1, 602_112))]);
    let client = Client::generate();
    gate.add_permits(1);
    let mut ws = handshake_with(addr, &client, assets_hello(&[])).await;
    assert_eq!(seen(&mut ws).await, Seen::Claimed);
    assert_eq!(time_of(&mut ws).await.timezone, "Europe/Berlin");
    assert_eq!(seen(&mut ws).await, Seen::Begin(NAME_A.into()));
    for _ in 0..16 {
        let _ = seen(&mut ws).await;
    }
    // The writer waits for its next window; the zone changes meanwhile.
    store.set_zone(kolkata());
    assert!(relay.notify_timezone(&client.public));
    tokio::time::sleep(Duration::from_millis(100)).await;
    gate.add_permits(100);
    assert_eq!(seen(&mut ws).await, Seen::Chunk(16 * 16384, 16384));
    assert_eq!(time_of(&mut ws).await.timezone, "Asia/Kolkata");
    assert_eq!(until_push(&mut ws).await.last(), Some(&Seen::Push(3)));
    // The interval's tick comes with no further read of the zone: it carries the one last read.
    let hourly = time_of(&mut ws).await;
    assert_eq!(hourly.timezone, "Asia/Kolkata");
    assert_eq!(hourly.rule, kolkata().rule);
}

#[tokio::test]
async fn a_failed_read_goes_on_when_the_screen_no_longer_names_the_asset() {
    let (store, gate) = gated();
    let (relay, addr) = start(store.clone(), fast()).await;
    store.set_frames(3, &[(NAME_A, pattern(1, 36864))]);
    let client = Client::generate();
    let mut ws = handshake_with(addr, &client, assets_hello(&[])).await;
    assert_eq!(seen(&mut ws).await, Seen::Claimed);
    assert_eq!(seen(&mut ws).await, Seen::Time);
    assert_eq!(seen(&mut ws).await, Seen::Begin(NAME_A.into()));
    // The read of A fails after a newer apply replaced the screen.
    let small = pattern(2, 51);
    store.set_frames(4, &[(NAME_B, small.clone())]);
    store.read_fails.store(true, Ordering::SeqCst);
    gate.add_permits(1);
    tokio::time::sleep(Duration::from_millis(100)).await;
    store.read_fails.store(false, Ordering::SeqCst);
    gate.add_permits(100);
    let _ = relay;
    let rest = until_push(&mut ws).await;
    assert_eq!(rest[0], Seen::Begin(NAME_B.into()), "{rest:?}");
    assert_eq!(rest.last(), Some(&Seen::Push(4)));
}
