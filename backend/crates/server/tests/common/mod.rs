//! Shared helpers: an in-process backend on a test database, an HTTP client and a board.
#![allow(dead_code, reason = "each test file uses some of the helpers")]

use std::collections::HashMap;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;

use bytes::Bytes;
use futures_util::{SinkExt, StreamExt};
use http_body_util::{BodyExt, Full};
use hyper_util::rt::TokioIo;
use panelator_assets::AssetStore;
use panelator_auth::{Auth, AuthConfig, MailError, Mailer, Providers};
use panelator_backend::RelayStore;
use panelator_backend::accounts::ServerStore;
use panelator_backend::api::{AppState, router};
use panelator_backend::catalogue::Catalogue;
use panelator_backend::listener::Server;
use panelator_relay::service::{BoardKey, Relay, RelayConfig, signed_bytes};
use panelator_screens::Store;
use panelator_wire::{
    Auth as WireAuth, BackendMessage, BoardMessage, Hello, Panel, base64url,
    decode_backend_message, decode_base64url, encode,
};
use panelator_workers::{Pool, PoolLimits};
use ring::rand::SystemRandom;
use ring::signature::{ECDSA_P256_SHA256_FIXED_SIGNING, EcdsaKeyPair, KeyPair};
use serde_json::Value;
use sqlx::PgPool;
use time::OffsetDateTime;
use tokio::net::TcpStream;
use tokio::sync::{Barrier, oneshot};
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream, connect_async};

/// Calls `check` every 10 ms until it returns `true`; panics naming `what` after 20 s.
pub async fn eventually<F, Fut>(what: impl std::fmt::Display, mut check: F)
where
    F: FnMut() -> Fut,
    Fut: std::future::Future<Output = bool>,
{
    let waited = tokio::time::timeout(Duration::from_secs(20), async {
        while !check().await {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await;
    assert!(waited.is_ok(), "gave up after 20 s waiting for {what}");
}

/// Waits until the relay has seen the board's socket close.
pub async fn disconnected(relay: &Relay, key: &BoardKey) {
    eventually("the relay to see the board's socket close", || async {
        !relay.is_connected(key)
    })
    .await;
}

pub type Ws = WebSocketStream<MaybeTlsStream<TcpStream>>;

pub fn fixtures() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../schemas/product/fixtures")
}

pub fn fixture(name: &str) -> Vec<u8> {
    std::fs::read(fixtures().join(name)).unwrap_or_else(|e| panic!("{name}: {e}"))
}

pub fn fixture_json(name: &str) -> Value {
    serde_json::from_slice(&fixture(name)).expect("json")
}

/// A catalogue directory holding the accepted manifest fixtures, one per subdirectory.
pub fn manifests_dir() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    for name in ["widget-manifest-fixed-size", "widget-manifest-resizable"] {
        let sub = dir.path().join(name);
        std::fs::create_dir(&sub).unwrap();
        std::fs::write(sub.join("manifest.json"), fixture(&format!("{name}.json"))).unwrap();
    }
    dir
}

/// The clock the backend's flows read; a test moves it.
#[derive(Clone)]
pub struct TestClock(pub Arc<Mutex<OffsetDateTime>>);

impl TestClock {
    pub fn advance(&self, by: time::Duration) {
        *self.0.lock().unwrap() += by;
    }
}

/// Keeps the links it is asked to mail.
#[derive(Clone, Default)]
pub struct CaptureMailer(pub Arc<Mutex<Vec<(String, String)>>>);

impl Mailer for CaptureMailer {
    #[allow(clippy::unused_async_trait_impl)]
    async fn send_login_link(&self, address: &str, link: &str) -> Result<(), MailError> {
        self.0.lock().unwrap().push((address.into(), link.into()));
        Ok(())
    }
}

impl CaptureMailer {
    pub fn last_token(&self) -> String {
        let sent = self.0.lock().unwrap();
        sent.last()
            .expect("a mail")
            .1
            .split_once("#token=")
            .expect("a token")
            .1
            .to_string()
    }
}

/// The session cookie each backend's requests carry unless a request names a `cookie` header
/// (an empty one sends none).
static COOKIES: LazyLock<Mutex<HashMap<SocketAddr, String>>> = LazyLock::new(Mutex::default);

pub const WEB: &str = "http://web.test";

pub struct Backend {
    pub addr: SocketAddr,
    pub relay: Relay,
    pub store: Store,
    pub clock: TestClock,
    pub mailer: CaptureMailer,
    /// The asset storage, when the backend has one.
    pub assets: Option<Arc<dyn AssetStore>>,
    /// The default session cookie, `panelator_session=<token>`.
    pub cookie: String,
    stop: Option<oneshot::Sender<()>>,
    done: Option<tokio::task::JoinHandle<()>>,
}

impl Backend {
    /// Asks for a link for `email`, uses it, and returns the session cookie, `name=value`.
    pub async fn sign_in(&self, email: &str) -> String {
        let a = request_as(
            self.addr,
            "POST",
            "/api/v0/auth/email",
            &[("cookie", "")],
            Some(serde_json::to_vec(&serde_json::json!({ "email": email })).unwrap()),
        )
        .await;
        assert_eq!(a.status, 202, "{}", a.body);
        let token = self.mailer.last_token();
        let a = request_as(
            self.addr,
            "POST",
            "/api/v0/auth/email/verify",
            &[("cookie", "")],
            Some(serde_json::to_vec(&serde_json::json!({ "token": token })).unwrap()),
        )
        .await;
        assert_eq!(a.status, 200, "{}", a.body);
        let set = a.headers[hyper::header::SET_COOKIE]
            .to_str()
            .unwrap()
            .to_string();
        set.split(';').next().unwrap().to_string()
    }

    pub async fn stop(mut self) {
        let _ = self.stop.take().unwrap().send(());
        self.done.take().unwrap().await.unwrap();
    }
}

pub async fn start_with(pool: PgPool, catalogue: Option<&Path>, allowed: &[&str]) -> Backend {
    start_configured(pool, catalogue, allowed, RelayConfig::default()).await
}

/// [`start_with`] with the relay's intervals given.
pub async fn start_configured(
    pool: PgPool,
    catalogue: Option<&Path>,
    allowed: &[&str],
    cfg: RelayConfig,
) -> Backend {
    start_gated(pool, catalogue, allowed, cfg, None).await
}

/// [`start_configured`] with each `live` stream held as it opens ([`AppState::opening`]).
pub async fn start_gated(
    pool: PgPool,
    catalogue: Option<&Path>,
    allowed: &[&str],
    cfg: RelayConfig,
    opening: Option<Arc<Barrier>>,
) -> Backend {
    start_all(
        pool,
        catalogue,
        allowed,
        cfg,
        opening,
        None,
        PoolLimits::default(),
    )
    .await
}

/// Every option: the asset storage and the workers' limits too (spec 349).
pub async fn start_all(
    pool: PgPool,
    catalogue: Option<&Path>,
    allowed: &[&str],
    cfg: RelayConfig,
    opening: Option<Arc<Barrier>>,
    assets: Option<Arc<dyn AssetStore>>,
    limits: PoolLimits,
) -> Backend {
    let store = Store::from_pool(pool);
    let clock = TestClock(Arc::new(Mutex::new(OffsetDateTime::now_utc())));
    let mailer = CaptureMailer::default();
    let relay = Relay::new(
        Arc::new(RelayStore(store.clone(), assets.clone())),
        RelayConfig {
            close_grace: Duration::from_millis(300),
            close_wait: Duration::from_millis(100),
            ..cfg
        },
    );
    let auth = Auth::new(
        ServerStore(store.clone(), relay.clone(), assets.clone()),
        mailer.clone(),
        AuthConfig {
            public_url: "http://backend.test".into(),
            web_url: WEB.into(),
            google: None,
            github: None,
            providers: Providers::real(),
            clock: {
                let c = clock.clone();
                Arc::new(move || *c.0.lock().unwrap())
            },
        },
    );
    let catalogue = match catalogue {
        Some(dir) => Catalogue::load(dir).expect("catalogue"),
        None => Catalogue::default(),
    };
    let state = AppState {
        store: store.clone(),
        relay: relay.clone(),
        catalogue: Arc::new(catalogue),
        allowed_origins: Arc::new(allowed.iter().map(|s| (*s).to_owned()).collect()),
        clock: {
            let c = clock.clone();
            Arc::new(move || *c.0.lock().unwrap())
        },
        claim_misses: Arc::default(),
        assets: assets.clone(),
        workers: Pool::new(limits),
        opening,
    };
    let server = Server::bind("127.0.0.1:0".parse().unwrap(), None, router(state, &auth))
        .await
        .unwrap();
    let addr = server.local_addr().unwrap();
    let (tx, rx) = oneshot::channel::<()>();
    let r = relay.clone();
    let done = tokio::spawn(async move {
        server
            .run(
                async {
                    let _ = rx.await;
                },
                r,
            )
            .await
            .unwrap();
    });
    let mut backend = Backend {
        addr,
        relay,
        store,
        clock,
        mailer,
        assets,
        cookie: String::new(),
        stop: Some(tx),
        done: Some(done),
    };
    backend.cookie = backend.sign_in("person@example.com").await;
    COOKIES.lock().unwrap().insert(addr, backend.cookie.clone());
    backend
}

pub async fn start(pool: PgPool) -> (Backend, tempfile::TempDir) {
    let dir = manifests_dir();
    (start_with(pool, Some(dir.path()), &[]).await, dir)
}

pub struct Answer {
    pub status: u16,
    pub headers: hyper::HeaderMap,
    pub body: Value,
}

/// One request with the backend's default session unless `headers` names a `cookie`.
pub async fn request(
    addr: SocketAddr,
    method: &str,
    path: &str,
    headers: &[(&str, &str)],
    body: Option<Vec<u8>>,
) -> Answer {
    let cookie = COOKIES.lock().unwrap().get(&addr).cloned();
    let mut all: Vec<(&str, &str)> = headers.to_vec();
    if let Some(c) = cookie.as_deref()
        && !headers
            .iter()
            .any(|(k, _)| k.eq_ignore_ascii_case("cookie"))
    {
        all.push(("cookie", c));
    }
    request_as(addr, method, path, &all, body).await
}

/// One request exactly as given; `body` is sent as `application/json` unless a content type is
/// given in `headers`.
pub async fn request_as(
    addr: SocketAddr,
    method: &str,
    path: &str,
    headers: &[(&str, &str)],
    body: Option<Vec<u8>>,
) -> Answer {
    let tcp = TcpStream::connect(addr).await.unwrap();
    let (mut sender, conn) = hyper::client::conn::http1::handshake(TokioIo::new(tcp))
        .await
        .unwrap();
    tokio::spawn(conn);
    let mut req = hyper::Request::builder().method(method).uri(path);
    if !headers.iter().any(|(k, _)| k.eq_ignore_ascii_case("host")) {
        req = req.header("host", addr.to_string());
    }
    let has_type = headers
        .iter()
        .any(|(k, _)| k.eq_ignore_ascii_case("content-type"));
    if body.is_some() && !has_type {
        req = req.header("content-type", "application/json");
    }
    for (k, v) in headers {
        if k.eq_ignore_ascii_case("cookie") && v.is_empty() {
            continue;
        }
        req = req.header(*k, *v);
    }
    let req = req
        .body(Full::new(Bytes::from(body.unwrap_or_default())))
        .unwrap();
    let response = sender.send_request(req).await.unwrap();
    let status = response.status().as_u16();
    let headers = response.headers().clone();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    let body = if bytes.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&bytes)
            .unwrap_or_else(|_| panic!("not JSON: {}", String::from_utf8_lossy(&bytes)))
    };
    Answer {
        status,
        headers,
        body,
    }
}

/// The default session cookie of the backend at `addr`.
pub fn cookie_of(addr: SocketAddr) -> String {
    COOKIES
        .lock()
        .unwrap()
        .get(&addr)
        .cloned()
        .unwrap_or_default()
}

pub async fn get(addr: SocketAddr, path: &str) -> Answer {
    request(addr, "GET", path, &[], None).await
}

pub async fn send_json(addr: SocketAddr, method: &str, path: &str, body: &Value) -> Answer {
    request(
        addr,
        method,
        path,
        &[],
        Some(serde_json::to_vec(body).unwrap()),
    )
    .await
}

/// A board's key pair, as the test plays the board.
#[derive(Clone)]
pub struct Player {
    pkcs8: Vec<u8>,
    pub key: BoardKey,
}

impl Player {
    pub fn new() -> Self {
        let rng = SystemRandom::new();
        let pkcs8 = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &rng)
            .unwrap()
            .as_ref()
            .to_vec();
        let pair =
            EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &pkcs8, &rng).unwrap();
        let key = pair.public_key().as_ref().try_into().unwrap();
        Self { pkcs8, key }
    }

    pub fn auth(&self, nonce: &[u8]) -> Vec<u8> {
        let rng = SystemRandom::new();
        let pair =
            EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &self.pkcs8, &rng).unwrap();
        let signature = pair.sign(&rng, &signed_bytes(nonce)).unwrap();
        encode(&BoardMessage::Auth(WireAuth {
            public_key: base64url(&self.key),
            signature: base64url(signature.as_ref()),
        }))
    }
}

/// A connection of a board that proved its key; it derefs to the socket.
pub struct TestBoard {
    pub ws: Ws,
    pub player: Player,
}

impl std::ops::Deref for TestBoard {
    type Target = Ws;
    fn deref(&self) -> &Ws {
        &self.ws
    }
}

impl std::ops::DerefMut for TestBoard {
    fn deref_mut(&mut self) -> &mut Ws {
        &mut self.ws
    }
}

/// The next frame, decoded.
pub async fn next_message(ws: &mut Ws, wait: Duration) -> Option<BackendMessage> {
    next_binary(ws, wait)
        .await
        .map(|b| decode_backend_message(&b).expect("a backend message"))
}

/// Connects, says hello, answers the challenge; the connection is `player`'s once the backend
/// counts it as connected (or, for a released key, is about to be sent `factory_reset`).
pub async fn connect_as(addr: SocketAddr, player: &Player, width: u16, height: u16) -> Ws {
    let mut ws = connect_async(format!("ws://{addr}/relay"))
        .await
        .expect("connect")
        .0;
    let hello = BoardMessage::Hello(Hello {
        assets: None,
        firmware_version: "0.4.1".into(),
        panel: Panel { width, height },
    });
    ws.send(Message::Binary(encode(&hello).into()))
        .await
        .unwrap();
    let Some(BackendMessage::Challenge(c)) = next_message(&mut ws, Duration::from_secs(3)).await
    else {
        panic!("no challenge");
    };
    let nonce = decode_base64url(&c.nonce, 32).unwrap();
    ws.send(Message::Binary(player.auth(&nonce).into()))
        .await
        .unwrap();
    ws
}

/// [`connect_as`] with a hello that lists `held` (spec 349 AC-3).
pub async fn connect_holding(
    addr: SocketAddr,
    player: &Player,
    width: u16,
    height: u16,
    held: Vec<panelator_wire::HeldAsset>,
) -> Ws {
    let mut ws = connect_async(format!("ws://{addr}/relay"))
        .await
        .expect("connect")
        .0;
    let hello = BoardMessage::Hello(Hello {
        assets: Some(held),
        firmware_version: "0.4.1".into(),
        panel: Panel { width, height },
    });
    ws.send(Message::Binary(encode(&hello).into()))
        .await
        .unwrap();
    let Some(BackendMessage::Challenge(c)) = next_message(&mut ws, Duration::from_secs(3)).await
    else {
        panic!("no challenge");
    };
    let nonce = decode_base64url(&c.nonce, 32).unwrap();
    ws.send(Message::Binary(player.auth(&nonce).into()))
        .await
        .unwrap();
    ws
}

/// An unclaimed board: connects and returns it with the code it was shown.
pub async fn unclaimed(
    addr: SocketAddr,
    relay: &Relay,
    width: u16,
    height: u16,
) -> (TestBoard, String) {
    let player = Player::new();
    let mut ws = connect_as(addr, &player, width, height).await;
    let Some(BackendMessage::ClaimCode(code)) = next_message(&mut ws, Duration::from_secs(3)).await
    else {
        panic!("no claim code");
    };
    assert!(relay.is_connected(&player.key));
    (TestBoard { ws, player }, code.code)
}

/// A board claimed by the default account under `name`: connects, claims, reads `claimed`.
pub async fn board(
    addr: SocketAddr,
    relay: &Relay,
    name: &str,
    width: u16,
    height: u16,
) -> TestBoard {
    let (mut board, code) = unclaimed(addr, relay, width, height).await;
    let claim = send_json(
        addr,
        "POST",
        "/api/v0/boards/claim",
        &serde_json::json!({ "code": code, "name": name }),
    )
    .await;
    assert_eq!(claim.status, 201, "{}", claim.body);
    assert!(matches!(
        next_message(&mut board.ws, Duration::from_secs(3)).await,
        Some(BackendMessage::Claimed(c)) if c.name == name
    ));
    board
}

/// A claimed board connecting again: its `claimed` is read, a push (if any) is left to the test.
pub async fn reconnect(
    addr: SocketAddr,
    relay: &Relay,
    player: &Player,
    width: u16,
    height: u16,
) -> TestBoard {
    let mut ws = connect_as(addr, player, width, height).await;
    assert!(matches!(
        next_message(&mut ws, Duration::from_secs(3)).await,
        Some(BackendMessage::Claimed(_))
    ));
    assert!(relay.is_connected(&player.key));
    TestBoard {
        ws,
        player: player.clone(),
    }
}

/// The next binary frame that is not a `time` (spec 233: every connection is sent one after its
/// first frames, and these tests are about the other frames), or `None` when none arrives in `wait`.
pub async fn next_binary(ws: &mut Ws, wait: Duration) -> Option<Vec<u8>> {
    let deadline = tokio::time::Instant::now() + wait;
    loop {
        let left = deadline.saturating_duration_since(tokio::time::Instant::now());
        let frame = next_raw(ws, left).await?;
        if !matches!(decode_backend_message(&frame), Ok(BackendMessage::Time(_))) {
            return Some(frame);
        }
    }
}

/// The next binary frame of any kind, or `None` when none arrives in `wait`.
pub async fn next_raw(ws: &mut Ws, wait: Duration) -> Option<Vec<u8>> {
    tokio::time::timeout(wait, async {
        loop {
            match ws.next().await {
                Some(Ok(Message::Binary(b))) => return Some(b.to_vec()),
                Some(Ok(Message::Ping(_) | Message::Pong(_))) => {}
                _ => return None,
            }
        }
    })
    .await
    .ok()
    .flatten()
}

/// The next frame, which must be a `time`, or `None` when none arrives in `wait`.
pub async fn next_time(ws: &mut Ws, wait: Duration) -> Option<panelator_wire::Time> {
    let frame = next_raw(ws, wait).await?;
    match decode_backend_message(&frame).expect("a backend message") {
        BackendMessage::Time(t) => Some(t),
        other => panic!("expected time, got {other:?}"),
    }
}

pub async fn board_id(addr: SocketAddr, name: &str) -> String {
    let list = get(addr, "/api/v0/boards").await;
    list.body["boards"]
        .as_array()
        .unwrap()
        .iter()
        .find(|b| b["name"] == name)
        .unwrap_or_else(|| panic!("no board {name}"))["id"]
        .as_str()
        .unwrap()
        .to_owned()
}

/// An open `live` stream (spec 348 AC-8), read field by field.
pub struct Sse {
    pub status: u16,
    pub headers: hyper::HeaderMap,
    body: hyper::body::Incoming,
    buffer: String,
    // Keeps the connection.
    _sender: hyper::client::conn::http1::SendRequest<Full<Bytes>>,
}

/// One block of a stream: its lines, up to the blank line.
pub type Block = Vec<String>;

impl Sse {
    /// Opens `path` with the default session and `headers` over `tcp`.
    pub async fn open_over(
        tcp: TcpStream,
        addr: SocketAddr,
        path: &str,
        headers: &[(&str, &str)],
    ) -> Self {
        let (mut sender, conn) = hyper::client::conn::http1::handshake(TokioIo::new(tcp))
            .await
            .unwrap();
        tokio::spawn(conn);
        let cookie = COOKIES.lock().unwrap().get(&addr).cloned().unwrap();
        let mut req = hyper::Request::builder()
            .method("GET")
            .uri(path)
            .header("host", addr.to_string())
            .header("cookie", cookie);
        for (k, v) in headers {
            req = req.header(*k, *v);
        }
        let response = sender
            .send_request(req.body(Full::new(Bytes::new())).unwrap())
            .await
            .unwrap();
        Self {
            status: response.status().as_u16(),
            headers: response.headers().clone(),
            body: response.into_body(),
            buffer: String::new(),
            _sender: sender,
        }
    }

    pub async fn open(addr: SocketAddr, path: &str) -> Self {
        Self::open_over(TcpStream::connect(addr).await.unwrap(), addr, path, &[]).await
    }

    /// The next block; `None` when the response completes. Fails after a generous wait, and when
    /// the response ends without completing.
    pub async fn block(&mut self) -> Option<Block> {
        loop {
            if let Some((block, rest)) = self.buffer.split_once("\n\n") {
                let block = block.lines().map(str::to_owned).collect();
                rest.to_owned().clone_into(&mut self.buffer);
                return Some(block);
            }
            let frame = tokio::time::timeout(Duration::from_secs(20), self.body.frame())
                .await
                .expect("the stream went quiet")?;
            let data = frame.expect("the response completes normally");
            if let Some(data) = data.data_ref() {
                self.buffer
                    .push_str(std::str::from_utf8(data).expect("UTF-8"));
            }
        }
    }

    /// The next event's data, comments skipped.
    pub async fn event(&mut self) -> Option<Value> {
        loop {
            let block = self.block().await?;
            if let Some(data) = block.iter().find_map(|l| l.strip_prefix("data: ")) {
                return Some(serde_json::from_str(data).expect("JSON"));
            }
        }
    }
}
