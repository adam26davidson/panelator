//! The relay service (spec 217 AC-23, second bullet): on loopback with a real WebSocket client and
//! a store of the test's own behind `BoardStore`, no database.
#![allow(clippy::single_match_else, reason = "the cases read as a table")]

use std::collections::HashSet;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use panelator_relay::service::{
    BoardKey, BoardStore, BoxFuture, CLOSE_BAD_SIGNATURE, CLOSE_REPLACED, Relay, RelayConfig,
    StoreError, Welcome, Zone, signed_bytes, verify_auth,
};
use panelator_wire::{
    Auth, BackendMessage, BoardMessage, Hello, Panel, ScreenConfig, base64url,
    decode_backend_message, encode,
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
    applied: Mutex<Option<ScreenConfig>>,
    /// The name every board of this store has; unclaimed when `None`.
    name: Mutex<Option<String>>,
    released: Mutex<HashSet<BoardKey>>,
    resets: Mutex<Vec<BoardKey>>,
    fail: bool,
    /// When set, the next read of the applied screen fails, once.
    fail_applied_once: AtomicBool,
    /// When set, each read of the applied screen waits for a permit.
    gate: Option<Arc<Semaphore>>,
    /// The board's zone; UTC when `None`.
    zone: Mutex<Option<Zone>>,
    /// How many times the zone was read again.
    zone_reads: AtomicUsize,
    /// When set, the next read of the zone fails, once.
    fail_zone_once: AtomicBool,
    /// When set, `hello` fails when the zone is read (spec 233 AC-12).
    fail_hello_zone: AtomicBool,
    /// When set, `hello` waits for a permit after it has read the zone.
    hello_gate: Option<Arc<Semaphore>>,
}

fn zone(timezone: &str, rule: &str) -> Zone {
    Zone {
        timezone: timezone.into(),
        rule: rule.into(),
    }
}

impl TestStore {
    fn set(&self, config: Option<ScreenConfig>) {
        *self.applied.lock().unwrap() = config;
    }
    fn claim(&self, name: &str) {
        *self.name.lock().unwrap() = Some(name.to_owned());
    }
    fn set_zone(&self, zone: Zone) {
        *self.zone.lock().unwrap() = Some(zone);
    }
    fn current_zone(&self) -> Zone {
        self.zone
            .lock()
            .unwrap()
            .clone()
            .unwrap_or_else(|| zone("UTC", "UTC0"))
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
            if self.fail_hello_zone.load(Ordering::SeqCst) {
                return Err(StoreError("the zone cannot be read".into()));
            }
            self.hellos.lock().unwrap().push((*key, hello.clone()));
            let welcome = Welcome::Board {
                id: "board-1".into(),
                name: self.name.lock().unwrap().clone(),
                applied: self.applied.lock().unwrap().clone(),
                zone: self.current_zone(),
            };
            if let Some(gate) = &self.hello_gate {
                gate.acquire().await.unwrap().forget();
            }
            Ok(welcome)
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

    fn zone<'a>(&'a self, _key: &'a BoardKey) -> BoxFuture<'a, Result<Zone, StoreError>> {
        Box::pin(async move {
            self.zone_reads.fetch_add(1, Ordering::SeqCst);
            if self.fail_zone_once.swap(false, Ordering::SeqCst) {
                return Err(StoreError("the pool timed out".into()));
            }
            Ok(self.current_zone())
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
        time_interval: Duration::from_secs(3600),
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
async fn time_frame(ws: &mut Ws) -> panelator_wire::Time {
    match decode_backend_message(&binary(ws).await).unwrap() {
        BackendMessage::Time(t) => t,
        other => panic!("expected a time, got {other:?}"),
    }
}

async fn code_of(ws: &mut Ws) -> String {
    match decode_backend_message(&binary(ws).await).unwrap() {
        BackendMessage::ClaimCode(c) => c.code,
        other => panic!("expected a claim code, got {other:?}"),
    }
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
        other @ BoardMessage::Hello(_) => panic!("{other:?}"),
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
    time_frame(&mut ws).await;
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
    time_frame(&mut ws).await;
    assert_eq!(next(&mut ws, Duration::from_millis(200)).await, None);
}

#[tokio::test]
async fn codes_are_new_per_connection_and_die_with_it() {
    let store = Arc::new(TestStore::default());
    let (relay, addr) = start(store, fast()).await;
    let client = Client::generate();
    let mut first = handshake(addr, &client).await;
    let one = code_of(&mut first).await;
    time_frame(&mut first).await;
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
    time_frame(&mut ws).await;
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
    time_frame(&mut ws).await;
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
    time_frame(&mut ws).await;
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
    time_frame(&mut ws).await;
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
        time_frame(&mut ws).await;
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
    time_frame(&mut first).await;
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
    time_frame(&mut ws).await;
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

#[tokio::test]
async fn shutdown_closes_with_1001() {
    let store = Arc::new(TestStore::default());
    let (relay, addr) = start(store, fast()).await;
    let client = Client::generate();
    let mut ws = handshake(addr, &client).await;
    let _ = code_of(&mut ws).await;
    time_frame(&mut ws).await;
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

// ---- spec 233: the board's time -------------------------------------------------------------

const BERLIN: (&str, &str) = ("Europe/Berlin", "CET-1CEST,M3.5.0,M10.5.0/3");

/// A clock the test sets, and how many times the relay read it.
#[derive(Clone, Default)]
struct TestClock {
    now: Arc<std::sync::atomic::AtomicU64>,
    reads: Arc<AtomicUsize>,
}

impl TestClock {
    fn set(&self, ms: u64) {
        self.now.store(ms, Ordering::SeqCst);
    }
    fn clock(&self) -> panelator_relay::service::Clock {
        let (now, reads) = (self.now.clone(), self.reads.clone());
        Arc::new(move || {
            reads.fetch_add(1, Ordering::SeqCst);
            now.load(Ordering::SeqCst)
        })
    }
}

async fn start_clock(
    store: Arc<TestStore>,
    cfg: RelayConfig,
    clock: &TestClock,
) -> (Relay, SocketAddr) {
    let relay = Relay::with_clock(store, cfg, clock.clock());
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let app = relay.router();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (relay, addr)
}

fn berlin() -> Zone {
    zone(BERLIN.0, BERLIN.1)
}

#[tokio::test]
async fn time_follows_the_frames_sent_on_connecting() {
    // AC-9, with a config push: the name, the push, then the time.
    let store = Arc::new(TestStore::default());
    store.claim("Kitchen");
    store.set(Some(config_fixture("screen-config-one-placement.json")));
    store.set_zone(berlin());
    let clock = TestClock::default();
    clock.set(1_798_761_600_000);
    let (_relay, addr) = start_clock(store.clone(), fast(), &clock).await;
    let mut ws = handshake(addr, &Client::generate()).await;
    assert!(matches!(
        decode_backend_message(&binary(&mut ws).await),
        Ok(BackendMessage::Claimed(_))
    ));
    assert_eq!(
        binary(&mut ws).await,
        fixture("config-push-one-placement.cbor")
    );
    assert_eq!(
        binary(&mut ws).await,
        fixture("time-europe-berlin.cbor"),
        "the time of the fixture: the store's zone and its rule"
    );
    assert_eq!(next(&mut ws, Duration::from_millis(200)).await, None);

    // Without a push, an unclaimed board: its code, then the time of the default zone.
    let store = Arc::new(TestStore::default());
    let (_relay, addr) = start_clock(store, fast(), &clock).await;
    let mut ws = handshake(addr, &Client::generate()).await;
    let _ = code_of(&mut ws).await;
    let t = time_frame(&mut ws).await;
    assert_eq!((t.timezone.as_str(), t.rule.as_str()), ("UTC", "UTC0"));
    assert_eq!(t.unix_ms, 1_798_761_600_000);
}

#[tokio::test]
async fn the_clock_is_read_at_the_write_and_a_newer_request_replaces_the_older() {
    // AC-10 a, c, e: the writer is held at a push's read of the store while two timezone
    // requests arrive and the clock moves; the push is written first, then one time carrying
    // the newest zone and the clock as it is then.
    let gate = Arc::new(Semaphore::new(0));
    let store = Arc::new(TestStore {
        gate: Some(gate.clone()),
        ..TestStore::default()
    });
    store.claim("Kitchen");
    let clock = TestClock::default();
    clock.set(1000);
    let (relay, addr) = start_clock(store.clone(), fast(), &clock).await;
    let client = Client::generate();
    let mut ws = handshake(addr, &client).await;
    let _ = binary(&mut ws).await;
    assert_eq!(time_frame(&mut ws).await.unix_ms, 1000);
    store.set(Some(config_at(1)));
    assert!(relay.notify_applied(&client.public));
    tokio::time::sleep(Duration::from_millis(100)).await;
    store.set_zone(zone("Asia/Kolkata", "IST-5:30"));
    assert!(relay.notify_timezone(&client.public));
    store.set_zone(berlin());
    assert!(relay.notify_timezone(&client.public));
    clock.set(5000);
    gate.add_permits(10);
    assert!(matches!(
        decode_backend_message(&binary(&mut ws).await),
        Ok(BackendMessage::ConfigPush(_))
    ));
    let t = time_frame(&mut ws).await;
    assert_eq!(
        (t.unix_ms, t.timezone.as_str(), t.rule.as_str()),
        (5000, BERLIN.0, BERLIN.1)
    );
    assert_eq!(next(&mut ws, Duration::from_millis(300)).await, None);
    // A board that is not connected is not sent anything.
    assert!(!relay.notify_timezone(&Client::generate().public));
}

#[tokio::test]
async fn the_last_time_carries_the_stores_zone_after_a_write_racing_a_connection() {
    // AC-10 d: the zone is written after the hello read it and before the connection is
    // registered, so the write finds no connection to notify.
    let gate = Arc::new(Semaphore::new(0));
    let store = Arc::new(TestStore {
        hello_gate: Some(gate.clone()),
        ..TestStore::default()
    });
    store.claim("Kitchen");
    let clock = TestClock::default();
    let (relay, addr) = start_clock(store.clone(), fast(), &clock).await;
    let client = Client::generate();
    let mut ws = handshake(addr, &client).await;
    while store.hello_count() == 0 {
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    store.set_zone(berlin());
    assert!(!relay.notify_timezone(&client.public), "not connected yet");
    gate.add_permits(1);
    let _ = binary(&mut ws).await;
    assert_eq!(time_frame(&mut ws).await.timezone, "UTC");
    let last = time_frame(&mut ws).await;
    assert_eq!((last.timezone.as_str(), last.rule.as_str()), BERLIN);
    assert_eq!(next(&mut ws, Duration::from_millis(300)).await, None);
}

#[tokio::test]
async fn the_time_is_sent_again_every_interval_and_a_timezone_write_does_not_move_it() {
    // AC-11: an interval of 600 ms; a write at 300 ms after the first time. Had the write moved
    // the schedule, the second hourly time would come 900 ms after the first.
    let store = Arc::new(TestStore::default());
    store.claim("Kitchen");
    let clock = TestClock::default();
    let mut cfg = fast();
    cfg.time_interval = Duration::from_millis(600);
    let (relay, addr) = start_clock(store.clone(), cfg, &clock).await;
    let client = Client::generate();
    let mut ws = handshake(addr, &client).await;
    let _ = binary(&mut ws).await;
    clock.set(1);
    let _ = time_frame(&mut ws).await;
    let first = std::time::Instant::now();
    tokio::time::sleep(Duration::from_millis(300)).await;
    clock.set(2);
    store.set_zone(berlin());
    assert!(relay.notify_timezone(&client.public));
    let set = time_frame(&mut ws).await;
    assert_eq!((set.unix_ms, set.timezone.as_str()), (2, BERLIN.0));
    clock.set(3);
    let second = time_frame(&mut ws).await;
    let at_second = first.elapsed();
    assert_eq!(
        (second.unix_ms, second.timezone.as_str()),
        (3, BERLIN.0),
        "the zone the connection last carried"
    );
    assert!(
        at_second < Duration::from_millis(750),
        "the second time came {at_second:?} after the first"
    );
    clock.set(4);
    let third = time_frame(&mut ws).await;
    assert_eq!(third.unix_ms, 4);
    assert!(first.elapsed() < Duration::from_millis(1350));

    // Once the connection ends nothing more is written: the clock is not read again.
    drop(ws);
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(!relay.is_connected(&client.public));
    let reads = clock.reads.load(Ordering::SeqCst);
    tokio::time::sleep(Duration::from_millis(1500)).await;
    assert_eq!(clock.reads.load(Ordering::SeqCst), reads);
}

#[tokio::test]
async fn a_zone_that_cannot_be_read_closes_with_1011() {
    // AC-12: at connection (the hello), and later (a requested time).
    let store = Arc::new(TestStore::default());
    store.fail_hello_zone.store(true, Ordering::SeqCst);
    let (relay, addr) = start(store.clone(), fast()).await;
    let mut ws = handshake(addr, &Client::generate()).await;
    assert_eq!(close_code(&mut ws).await, 1011);

    store.fail_hello_zone.store(false, Ordering::SeqCst);
    let client = Client::generate();
    let mut ws = handshake(addr, &client).await;
    let _ = code_of(&mut ws).await;
    let _ = time_frame(&mut ws).await;
    store.fail_zone_once.store(true, Ordering::SeqCst);
    assert!(relay.notify_timezone(&client.public));
    assert_eq!(close_code(&mut ws).await, 1011);
}
