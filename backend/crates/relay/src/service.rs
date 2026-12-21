//! The relay service of spec 217 (AC-8 to AC-11) as spec 232 changes it: the WebSocket endpoint a
//! board dials, which reads the board's hello, challenges it, checks its key's signature, tells it
//! a claim code or its name, and sends it a config push when it connects and whenever a screen is
//! applied, in the types and CBOR form of spec 210.
//!
//! A board whose hello lists the assets it holds is sent the frames it lacks before the config
//! that draws them (spec 349 AC-16 to AC-18).
//!
//! The relay reaches the store only through [`BoardStore`], which the server crate implements; it
//! knows nothing of the database.

use std::collections::{HashMap, HashSet, VecDeque};
use std::future::Future;
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use axum::Router;
use axum::extract::State;
use axum::extract::ws::rejection::WebSocketUpgradeRejection;
use axum::extract::ws::{CloseFrame, Message, WebSocket, WebSocketUpgrade};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use bytes::Bytes;
use futures_util::stream::{SplitSink, SplitStream};
use futures_util::{SinkExt, StreamExt};
use panelator_wire::{
    ASSET_CHUNK_BYTES, AssetBegin, AssetChunk, AssetDrop, AssetOutcome, Auth, BOARD_ASSET_BYTES,
    BackendMessage, BoardMessage, BoardScreen, Challenge, ClaimCode, Claimed, ConfigPush,
    DecodeError, Hello, MAX_HELD_ASSETS, Panel, ScreenConfig, Time, base64url, decode_base64url,
    decode_board_message, encode,
};
use ring::rand::{SecureRandom, SystemRandom};
use ring::signature::{ECDSA_P256_SHA256_FIXED, UnparsedPublicKey};
use tokio::sync::{Notify, Semaphore, mpsc, watch};
use tokio::task::JoinHandle;
use tokio::time::{Instant, MissedTickBehavior, interval_at, sleep_until, timeout};

use crate::reports::{Record, Screen};
use crate::sha256::sha256_hex;

/// The largest frame or message a board may send, in bytes (AC-11 b).
pub const MAX_FRAME: usize = 65536;

/// The close status for a connection replaced by a newer one under the same key (AC-11 d).
pub const CLOSE_REPLACED: u16 = 4001;

/// The close status for a key or signature that fails (spec 232 AC-5).
pub const CLOSE_BAD_SIGNATURE: u16 = 4003;

/// A board's key: the 65 bytes of its SEC1 uncompressed P-256 point.
pub type BoardKey = [u8; 65];

/// The bytes before the nonce in what a board signs (spec 232 AC-5).
pub const SIGNED_PREFIX: &[u8] = b"panelator-relay-auth-v1\0";

/// The Crockford alphabet of claim codes.
const CROCKFORD: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/// The bytes a board signs for `nonce`.
#[must_use]
pub fn signed_bytes(nonce: &[u8]) -> Vec<u8> {
    let mut out = SIGNED_PREFIX.to_vec();
    out.extend_from_slice(nonce);
    out
}

/// Reads a typed claim code (spec 232 AC-8): spaces and `-` taken out, upper-cased, `O` as `0`,
/// `I` and `L` as `1`; the result is the canonical `XXXX-XXXX`, or `None` when what is left is not
/// 8 symbols of the Crockford alphabet.
#[must_use]
pub fn normalize_code(typed: &str) -> Option<String> {
    let symbols: Vec<char> = typed
        .chars()
        .filter(|c| *c != ' ' && *c != '-')
        .map(|c| match c.to_ascii_uppercase() {
            'O' => '0',
            'I' | 'L' => '1',
            other => other,
        })
        .collect();
    if symbols.len() != 8
        || !symbols
            .iter()
            .all(|c| c.is_ascii() && CROCKFORD.contains(&(*c as u8)))
    {
        return None;
    }
    let (a, b) = symbols.split_at(4);
    Some(format!(
        "{}-{}",
        a.iter().collect::<String>(),
        b.iter().collect::<String>()
    ))
}

/// A failure of the store behind the relay.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StoreError(pub String);

impl std::fmt::Display for StoreError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for StoreError {}

/// A boxed future, so the trait can be used as an object.
pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// A board's timezone and that zone's POSIX TZ rule, as the server's tz database gives them (spec
/// 233 AC-12): the relay holds no tz database.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Zone {
    /// The IANA zone name.
    pub timezone: String,
    /// The zone's rule.
    pub rule: String,
}

/// The backend's clock: milliseconds since the Unix epoch, in UTC.
pub type Clock = Arc<dyn Fn() -> u64 + Send + Sync>;

/// The system clock as a [`Clock`].
#[must_use]
pub fn system_clock() -> Clock {
    Arc::new(|| {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
            .min(panelator_wire::MAX_UNIX_MS)
    })
}

/// Leave two chunks of the 262144-byte connection budget for chunk construction and CBOR
/// encoding while a range is held. The rest is read as the transfer goes (spec 349 AC-17).
const READ_AHEAD: u32 = 229_376;

/// One asset's frames of an applied screen.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AssetFrames {
    /// Their name.
    pub name: String,
    /// The width of a frame.
    pub width: u16,
    /// The height of a frame.
    pub height: u16,
    /// How many frames.
    pub frames: u16,
    /// Their length in bytes.
    pub bytes: u32,
    /// The SHA-256 of the bytes.
    pub sha256: [u8; 32],
}

/// A board's applied screen as it is sent.
#[derive(Debug, Clone, PartialEq)]
pub struct Applied {
    /// The resolved config.
    pub config: ScreenConfig,
    /// The frames it names, each once, in the order it names them.
    pub frames: Vec<AssetFrames>,
}

impl From<ScreenConfig> for Applied {
    /// A screen with no image.
    fn from(config: ScreenConfig) -> Self {
        Self {
            config,
            frames: Vec::new(),
        }
    }
}

/// What the store says of a key that passed the challenge.
#[derive(Debug, Clone, PartialEq)]
pub enum Welcome {
    /// The key was released: the board is to wipe itself.
    Released,
    /// The board the key stands for.
    Board {
        /// The board's id, for log lines.
        id: String,
        /// Its name when claimed.
        name: Option<String>,
        /// Its applied screen.
        applied: Option<Applied>,
        /// Its timezone and rule (spec 233 AC-9).
        zone: Zone,
    },
}

/// The store as the relay sees it; the server crate implements it over Postgres.
pub trait BoardStore: Send + Sync + 'static {
    /// Records a hello under `key`, creating an unclaimed board when the key is new (spec 232
    /// AC-5), unless the key is released.
    fn hello<'a>(
        &'a self,
        key: &'a BoardKey,
        hello: &'a Hello,
    ) -> BoxFuture<'a, Result<Welcome, StoreError>>;

    /// Records that a released key was sent `factory_reset`.
    fn reset_sent<'a>(&'a self, key: &'a BoardKey) -> BoxFuture<'a, Result<(), StoreError>>;

    /// Reads the board's timezone and rule again, for a `time` after a change (spec 233 AC-10 d).
    fn zone<'a>(&'a self, key: &'a BoardKey) -> BoxFuture<'a, Result<Zone, StoreError>>;

    /// Reads the board's applied screen again, for a push after an apply (AC-11 e).
    fn applied<'a>(
        &'a self,
        key: &'a BoardKey,
    ) -> BoxFuture<'a, Result<Option<Applied>, StoreError>>;

    /// The `len` bytes from `offset` of the board's applied frames named `name`.
    fn read_frames<'a>(
        &'a self,
        key: &'a BoardKey,
        name: &'a str,
        offset: u64,
        len: usize,
    ) -> BoxFuture<'a, Result<Vec<u8>, StoreError>>;
}

/// The relay's limits and intervals; a test may shorten the intervals.
#[derive(Debug, Clone, Copy)]
pub struct RelayConfig {
    /// Open board connections at most (`--max-boards`).
    pub max_boards: usize,
    /// For the first frame to arrive (10 s).
    pub hello_timeout: Duration,
    /// For the `auth` to arrive after the challenge (10 s).
    pub auth_timeout: Duration,
    /// Between pings (10 s).
    pub ping_interval: Duration,
    /// Without any frame, after which a connection is closed (30 s).
    pub idle_timeout: Duration,
    /// For a close frame to be written before the writer is given up.
    pub close_grace: Duration,
    /// Between a connection's `time` frames (3600 s, spec 233 AC-11).
    pub time_interval: Duration,
    /// How long a log line is kept (1 hour, spec 348 AC-4).
    pub report_retention: Duration,
    /// How long a follower of a board's reports stays open (5 minutes, spec 348 AC-9).
    pub stream_lifetime: Duration,
    /// Without an event, after which a follower is told it is idle (15 s, spec 348 AC-8).
    pub stream_keep_alive: Duration,
}

impl Default for RelayConfig {
    fn default() -> Self {
        Self {
            max_boards: 64,
            hello_timeout: Duration::from_secs(10),
            auth_timeout: Duration::from_secs(10),
            ping_interval: Duration::from_secs(10),
            idle_timeout: Duration::from_secs(30),
            close_grace: Duration::from_secs(1),
            time_interval: Duration::from_secs(3600),
            report_retention: Duration::from_secs(3600),
            stream_lifetime: Duration::from_secs(300),
            stream_keep_alive: Duration::from_secs(15),
        }
    }
}

/// A pending push: at most one waits, a newer request replaces it (AC-11 e).
#[derive(Default)]
struct Push {
    wanted: AtomicBool,
    wake: Notify,
}

impl Push {
    fn request(&self) {
        self.wanted.store(true, Ordering::SeqCst);
        self.wake.notify_one();
    }
}

enum Ctl {
    Ping,
    Send(Bytes),
    Close(u16),
}

struct Entry {
    id: u64,
    push: Arc<Push>,
    /// A wanted `time` with the zone now in the store; at most one waits (spec 233 AC-10 c).
    time: Arc<Push>,
    replaced: Arc<Notify>,
    released: Arc<Notify>,
    ctl: mpsc::Sender<Ctl>,
    /// The claim code this connection holds while its board is unclaimed.
    code: Option<String>,
    claimed: bool,
    released_board: bool,
    /// The screen of the config push last sent on this connection; `None` before the first and
    /// from an apply's announcement until its push is sent.
    current: Option<Screen>,
}

#[derive(Default)]
pub(crate) struct Boards {
    connected: HashMap<BoardKey, Entry>,
    /// The codes valid now, kept in memory only (spec 232 AC-7).
    codes: HashMap<String, BoardKey>,
    /// How many applies were announced per key, to catch one that lands between a hello's read
    /// of the store and the connection's registration.
    applies: HashMap<BoardKey, u64>,
    /// How many releases were made per key, even for a key with no connection, to catch one that
    /// lands between a hello's read of the store and the connection's registration.
    releases: HashMap<BoardKey, u64>,
    /// The same for timezone changes (spec 233 AC-10 d).
    timezones: HashMap<BoardKey, u64>,
    /// What each board's widgets reported, and who follows it (spec 348); in memory only.
    pub(crate) reports: HashMap<BoardKey, Record>,
}

struct Inner {
    store: Arc<dyn BoardStore>,
    cfg: RelayConfig,
    slots: Arc<Semaphore>,
    boards: Mutex<Boards>,
    next_id: AtomicU64,
    unknown_frames: AtomicU64,
    stop: watch::Sender<bool>,
    rng: SystemRandom,
    clock: Clock,
}

/// The relay service. Cheap to clone.
#[derive(Clone)]
pub struct Relay {
    inner: Arc<Inner>,
}

impl Relay {
    /// A relay over `store`.
    #[must_use]
    pub fn new(store: Arc<dyn BoardStore>, cfg: RelayConfig) -> Self {
        Self::with_clock(store, cfg, system_clock())
    }

    /// A relay over `store` whose `time` frames read `clock` (a test sets it).
    #[must_use]
    pub fn with_clock(store: Arc<dyn BoardStore>, cfg: RelayConfig, clock: Clock) -> Self {
        Self {
            inner: Arc::new(Inner {
                store,
                cfg,
                slots: Arc::new(Semaphore::new(cfg.max_boards)),
                boards: Mutex::new(Boards::default()),
                next_id: AtomicU64::new(0),
                unknown_frames: AtomicU64::new(0),
                stop: watch::channel(false).0,
                rng: SystemRandom::new(),
                clock,
            }),
        }
    }

    /// The routes of spec 232 AC-4: `GET /relay`. Nothing under `/relay/` is routed.
    pub fn router(&self) -> Router {
        Router::new()
            .route("/relay", get(upgrade))
            .with_state(self.clone())
    }

    pub(crate) fn config(&self) -> RelayConfig {
        self.inner.cfg
    }

    pub(crate) fn now_ms(&self) -> u64 {
        (self.inner.clock)()
    }

    pub(crate) fn fresh_id(&self) -> u64 {
        self.inner.next_id.fetch_add(1, Ordering::Relaxed)
    }

    pub(crate) fn stopping(&self) -> watch::Receiver<bool> {
        self.inner.stop.subscribe()
    }

    pub(crate) fn boards(&self) -> std::sync::MutexGuard<'_, Boards> {
        self.inner
            .boards
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    /// Whether a connection under `key` that passed the challenge is open now.
    #[must_use]
    pub fn is_connected(&self, key: &BoardKey) -> bool {
        self.boards().connected.contains_key(key)
    }

    /// The keys of the boards connected now.
    #[must_use]
    pub fn connected_keys(&self) -> Vec<BoardKey> {
        self.boards().connected.keys().copied().collect()
    }

    /// Asks for a push of the board's applied screen, read from the store when it is sent, and says
    /// whether an open connection that passed the challenge took it (AC-17). The board's widget
    /// errors are removed, connected or not (spec 348 AC-5).
    #[must_use]
    pub fn notify_applied(&self, key: &BoardKey) -> bool {
        let mut boards = self.boards();
        *boards.applies.entry(*key).or_default() += 1;
        if let Some(record) = boards.reports.get_mut(key) {
            record.clear_errors(None);
        }
        match boards.connected.get_mut(key) {
            Some(entry) => {
                entry.current = None;
                entry.push.request();
                true
            }
            None => false,
        }
    }

    /// Asks for a `time` with the board's current zone, read from the store when it is sent, and
    /// says whether an open connection that passed the challenge took it (spec 233 AC-7).
    #[must_use]
    pub fn notify_timezone(&self, key: &BoardKey) -> bool {
        let mut boards = self.boards();
        *boards.timezones.entry(*key).or_default() += 1;
        match boards.connected.get(key) {
            Some(entry) => {
                entry.time.request();
                true
            }
            None => false,
        }
    }

    /// The key of the connected, unclaimed board that shows `code` (the canonical `XXXX-XXXX`).
    #[must_use]
    pub fn board_with_code(&self, code: &str) -> Option<BoardKey> {
        self.boards().codes.get(code).copied()
    }

    /// Spends the code of `key`'s connection and sends it `claimed` with `name`; false when the
    /// board is not connected or holds no code.
    #[must_use]
    pub fn claimed(&self, key: &BoardKey, name: &str) -> bool {
        let frame = Bytes::from(encode(&BackendMessage::Claimed(Claimed {
            name: name.to_owned(),
        })));
        let mut boards = self.boards();
        let Some(code) = boards.connected.get_mut(key).and_then(|e| e.code.take()) else {
            return false;
        };
        boards.codes.remove(&code);
        if let Some(entry) = boards.connected.get_mut(key) {
            entry.claimed = true;
        }
        boards
            .connected
            .get(key)
            .is_some_and(|e| e.ctl.try_send(Ctl::Send(frame)).is_ok())
    }

    /// Sends `factory_reset` to the connection of `key` and closes it with 1000; says whether a
    /// connection took it. A release for a key not yet registered is counted, so a handshake in
    /// flight sends `factory_reset` instead of `claimed`. The board's reports are removed and its
    /// followers ended, connected or not (spec 348 AC-6).
    #[must_use]
    pub fn release(&self, key: &BoardKey) -> bool {
        let frame = Bytes::from(encode(&BackendMessage::FactoryReset));
        let mut boards = self.boards();
        *boards.releases.entry(*key).or_default() += 1;
        if let Some(record) = boards.reports.remove(key) {
            record.end_followers();
        }
        let Some(entry) = boards.connected.get_mut(key) else {
            return false;
        };
        entry.released_board = true;
        entry.current = None;
        if let Some(code) = entry.code.take() {
            boards.codes.remove(&code);
        }
        let Some(entry) = boards.connected.get(key) else {
            return false;
        };
        let sent = entry.ctl.try_send(Ctl::Send(frame)).is_ok();
        entry.released.notify_one();
        sent
    }

    /// How many frames of an unknown type were ignored (AC-11 a).
    #[must_use]
    pub fn unknown_frames(&self) -> u64 {
        self.inner.unknown_frames.load(Ordering::Relaxed)
    }

    /// Closes every connection with status 1001 and waits, briefly, for them to end.
    pub async fn shutdown(&self) {
        self.inner.stop.send_replace(true);
        let all = u32::try_from(self.inner.cfg.max_boards).unwrap_or(u32::MAX);
        let wait = self.inner.cfg.close_grace + Duration::from_millis(500);
        let _ = timeout(wait, self.inner.slots.acquire_many(all)).await;
    }

    /// Files a report that the connection `id` of `key` delivered, when it is that key's current
    /// one, the board is claimed and not released, and the report is of the screen last sent and of
    /// a placement of it (spec 348 AC-3); anything else is dropped. `board` is for the log.
    fn accept(&self, key: &BoardKey, id: u64, board: &str, report: BoardMessage) {
        let dropped = |reason: &str| tracing::debug!(board, reason, "dropped a report");
        let mut guard = self.boards();
        let now = self.now_ms();
        let boards = &mut *guard;
        let Some(entry) = boards.connected.get(key).filter(|e| e.id == id) else {
            return dropped("not the board's connection");
        };
        if entry.released_board || !entry.claimed {
            return dropped("the board is not claimed");
        }
        let Some(screen) = &entry.current else {
            return dropped("the board has no current screen");
        };
        match report {
            BoardMessage::WidgetLogs(logs) if logs.screen == screen.digest => {
                let record = boards.reports.entry(*key).or_default();
                if record.add_lines(screen, logs, now) > 0 {
                    dropped("the screen has no such placement");
                }
            }
            BoardMessage::WidgetError(error) if error.screen == screen.digest => {
                if screen.has(&error.placement) {
                    boards
                        .reports
                        .entry(*key)
                        .or_default()
                        .add_error(error, now);
                } else {
                    dropped("the screen has no such placement");
                }
            }
            _ => dropped("another screen"),
        }
    }

    /// Makes the screen of the push `frame`, about to be written, the current one of the connection
    /// `id`, unless a newer apply already waits; errors of another screen are removed.
    fn pushing(&self, key: &BoardKey, id: u64, push: &Push, frame: &[u8], placements: Vec<String>) {
        let mut boards = self.boards();
        let boards = &mut *boards;
        let Some(entry) = boards.connected.get_mut(key).filter(|e| e.id == id) else {
            return;
        };
        if push.wanted.load(Ordering::SeqCst) || entry.released_board {
            return;
        }
        let digest = sha256_hex(frame);
        if let Some(record) = boards.reports.get_mut(key) {
            record.clear_errors(Some(&digest));
        }
        entry.current = Some(Screen { digest, placements });
    }

    /// A code of 8 uniform Crockford symbols that no other valid code equals.
    fn fresh_code(&self, boards: &Boards) -> String {
        loop {
            let mut bytes = [0u8; 8];
            // The system's random source failing is not recoverable; a panic ends the task only.
            self.inner
                .rng
                .fill(&mut bytes)
                .expect("the system random source");
            let symbols: Vec<char> = bytes
                .iter()
                .map(|b| char::from(CROCKFORD[usize::from(b & 31)]))
                .collect();
            let code = format!(
                "{}-{}",
                symbols[..4].iter().collect::<String>(),
                symbols[4..].iter().collect::<String>()
            );
            if !boards.codes.contains_key(&code) {
                return code;
            }
        }
    }
}

async fn upgrade(
    State(relay): State<Relay>,
    ws: Result<WebSocketUpgrade, WebSocketUpgradeRejection>,
) -> Response {
    let ws = match ws {
        Ok(ws) => ws,
        Err(rejection) => return rejection.into_response(),
    };
    if *relay.inner.stop.borrow() {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    }
    let Ok(permit) = relay.inner.slots.clone().try_acquire_owned() else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    ws.max_frame_size(MAX_FRAME)
        .max_message_size(MAX_FRAME)
        .on_upgrade(move |socket| async move {
            run(relay, socket).await;
            drop(permit);
        })
}

fn close_message(code: u16) -> Message {
    Message::Close(Some(CloseFrame {
        code,
        reason: "".into(),
    }))
}

/// How a read ended a connection, as the close status to send (if any).
fn read_error_status(e: &axum::Error) -> Option<u16> {
    let text = e.to_string();
    if text.contains("Space limit") || text.contains("too long") || text.contains("too big") {
        Some(1009)
    } else {
        None
    }
}

/// Sends a close directly, when no writer task exists yet.
async fn close_now(mut socket: WebSocket, code: u16, grace: Duration) {
    let _ = timeout(grace, socket.send(close_message(code))).await;
}

/// What happened to a frame read before the connection has a writer.
enum First<T> {
    Got(T),
    Close(u16),
    Gone,
}

/// Reads the first binary frame within `limit`, decoded by `decode`.
async fn next_frame<T>(
    socket: &mut WebSocket,
    limit: Duration,
    decode: impl Fn(&[u8]) -> Result<T, u16>,
) -> First<T> {
    let deadline = Instant::now() + limit;
    loop {
        let msg = tokio::select! {
            msg = socket.recv() => msg,
            () = sleep_until(deadline) => return First::Close(1008),
        };
        match msg {
            None | Some(Ok(Message::Close(_))) => return First::Gone,
            Some(Err(e)) => return read_error_status(&e).map_or(First::Gone, First::Close),
            Some(Ok(Message::Text(_))) => return First::Close(1003),
            Some(Ok(Message::Ping(_) | Message::Pong(_))) => {}
            Some(Ok(Message::Binary(b))) => {
                return match decode(&b) {
                    Ok(v) => First::Got(v),
                    Err(code) => First::Close(code),
                };
            }
        }
    }
}

fn decode_hello(bytes: &[u8]) -> Result<Hello, u16> {
    match decode_board_message(bytes) {
        Ok(BoardMessage::Hello(hello)) => Ok(hello),
        Ok(
            BoardMessage::Auth(_)
            | BoardMessage::WidgetLogs(_)
            | BoardMessage::WidgetError(_)
            | BoardMessage::AssetResult(_),
        ) => Err(1008),
        Err(e) => {
            tracing::debug!("first frame refused: {}", e.kind());
            Err(1007)
        }
    }
}

fn decode_auth(bytes: &[u8]) -> Result<Auth, u16> {
    match decode_board_message(bytes) {
        Ok(BoardMessage::Auth(auth)) => Ok(auth),
        Ok(
            BoardMessage::Hello(_)
            | BoardMessage::WidgetLogs(_)
            | BoardMessage::WidgetError(_)
            | BoardMessage::AssetResult(_),
        )
        | Err(DecodeError::UnknownType(_)) => Err(1008),
        Err(e) => {
            tracing::debug!("auth frame refused: {}", e.kind());
            Err(1007)
        }
    }
}

/// The key of `auth` when its signature verifies over `nonce` (spec 232 AC-5): ECDSA over P-256
/// with SHA-256, `r` then `s`, a value of `s` in either half of the group order accepted.
#[must_use]
pub fn verify_auth(auth: &Auth, nonce: &[u8]) -> Option<BoardKey> {
    let key: BoardKey = decode_base64url(&auth.public_key, 65)?.try_into().ok()?;
    let signature = decode_base64url(&auth.signature, 64)?;
    UnparsedPublicKey::new(&ECDSA_P256_SHA256_FIXED, &key)
        .verify(&signed_bytes(nonce), &signature)
        .ok()?;
    Some(key)
}

/// The frame of a config push for a board whose hello gave `panel`, or `None` (logged) when there
/// is nothing to send (AC-10).
fn push_frame(board: &str, panel: &Panel, config: Option<&ScreenConfig>) -> Option<Bytes> {
    let config = config?;
    if &config.panel != panel {
        tracing::warn!(
            board,
            "the applied screen is laid out for a {}x{} panel and the board reports {}x{}; nothing sent",
            config.panel.width,
            config.panel.height,
            panel.width,
            panel.height
        );
        return None;
    }
    match BoardScreen::from_screen_config(config) {
        Ok(screen) => Some(Bytes::from(encode(&BackendMessage::ConfigPush(
            ConfigPush { screen },
        )))),
        Err(problems) => {
            tracing::error!(
                board,
                problems = problems.len(),
                "the applied screen no longer converts to a board screen; nothing sent"
            );
            None
        }
    }
}

/// What the reader tells the writer of a connection's assets. It is shared state, not a message,
/// so that the reader never waits for a writer stuck on a slow board.
#[derive(Default)]
struct Results {
    /// The names this connection was sent.
    sent: HashSet<String>,
    /// The names, of those sent, that the board did not store.
    failed: HashSet<String>,
}

type SharedResults = Arc<Mutex<Results>>;

fn lock(results: &SharedResults) -> std::sync::MutexGuard<'_, Results> {
    results.lock().unwrap_or_else(PoisonError::into_inner)
}

/// An asset being sent.
struct Sending {
    asset: AssetFrames,
    /// The bytes sent so far.
    offset: u32,
    /// The bytes read ahead, which start at `read_at`.
    read: Vec<u8>,
    read_at: u32,
}

/// What is left to send of one applied screen (spec 349 AC-16).
struct Job {
    drop_first: Vec<String>,
    current: Option<Sending>,
    queue: VecDeque<AssetFrames>,
    push: Bytes,
    placements: Vec<String>,
    drop_after: Vec<String>,
}

/// Why a step of a job did not happen.
enum Halt {
    /// The socket is gone.
    Gone,
    /// The store failed, and the connection is to close.
    Store(StoreError),
}

struct Writer {
    relay: Relay,
    key: BoardKey,
    id: u64,
    board: String,
    panel: Panel,
    sink: SplitSink<WebSocket, Message>,
    ctl: mpsc::Receiver<Ctl>,
    push: Arc<Push>,
    time: Arc<Push>,
    /// Told when the applied screen could not be read for a push: the reader then ends the
    /// connection with 1011, so the board reconnects and is sent the screen after its hello.
    store_failed: Arc<Notify>,
    /// Whether the hello listed assets; a board that did not is sent no asset message.
    knows_assets: bool,
    /// The assets the board holds, by name, with their bytes.
    held: HashMap<String, u32>,
    results: SharedResults,
    job: Option<Job>,
    /// A single bounded range read, polled alongside controls rather than awaited in a step.
    reading: Option<BoxFuture<'static, Result<Vec<u8>, StoreError>>>,
}

impl Writer {
    async fn send(&mut self, frame: Bytes) -> Result<(), Halt> {
        self.sink
            .send(Message::Binary(frame))
            .await
            .map_err(|_| Halt::Gone)
    }

    async fn send_message(&mut self, message: &BackendMessage) -> Result<(), Halt> {
        self.send(Bytes::from(encode(message))).await
    }

    async fn send_drop(&mut self, names: Vec<String>) -> Result<(), Halt> {
        for names in names.chunks(MAX_HELD_ASSETS) {
            for name in names {
                self.held.remove(name);
                let mut results = lock(&self.results);
                results.sent.remove(name);
                results.failed.remove(name);
            }
            self.send_message(&BackendMessage::AssetDrop(AssetDrop {
                names: names.to_vec(),
            }))
            .await?;
        }
        Ok(())
    }

    /// Works out what to send for `applied` in place of any job under way, finishing the asset
    /// being sent when the screen still names it.
    fn plan(&mut self, applied: Option<Applied>) {
        let current = self.job.take().and_then(|job| job.current);
        let Some(applied) = applied else {
            self.reading = None;
            return;
        };
        let Some(push) = push_frame(&self.board, &self.panel, Some(&applied.config)) else {
            self.reading = None;
            return;
        };
        let mut job = Job {
            drop_first: Vec::new(),
            current: None,
            queue: VecDeque::new(),
            push,
            placements: applied
                .config
                .placements
                .iter()
                .map(|p| p.id.clone())
                .collect(),
            drop_after: Vec::new(),
        };
        if self.knows_assets {
            // Keep a refusal until a new begin. In particular, replanning must not forget a
            // refusal of the current transfer before its final chunk is written.
            for name in &lock(&self.results).failed {
                self.held.remove(name);
            }
            let abandoned = current
                .as_ref()
                .filter(|c| !applied.frames.contains(&c.asset))
                .map(|c| c.asset.name.clone());
            job.current = current.filter(|c| applied.frames.contains(&c.asset));
            let mut total: u64 = self.held.values().map(|&b| u64::from(b)).sum();
            for asset in &applied.frames {
                if !self.held.contains_key(&asset.name) {
                    total += u64::from(asset.bytes);
                    if job
                        .current
                        .as_ref()
                        .is_none_or(|c| c.asset.name != asset.name)
                    {
                        job.queue.push_back(asset.clone());
                    }
                }
            }
            let mut unused: Vec<String> = self
                .held
                .keys()
                .filter(|held| !applied.frames.iter().any(|a| &a.name == *held))
                .cloned()
                .collect();
            unused.sort();
            if total <= u64::from(BOARD_ASSET_BYTES) {
                job.drop_after = unused;
            } else {
                job.drop_first = unused;
            }
            // A new begin discards an abandoned partial asset. With no begin to send, name it
            // in a drop so the board can free its incomplete file before running the new config.
            if job.current.is_none()
                && job.queue.is_empty()
                && let Some(name) = abandoned
            {
                job.drop_first.push(name);
            }
            let mut results = lock(&self.results);
            results
                .sent
                .retain(|name| applied.frames.iter().any(|a| &a.name == name));
            let sent = results.sent.clone();
            results.failed.retain(|name| sent.contains(name));
        }
        if job.current.is_none() {
            self.reading = None;
        }
        self.job = Some(job);
    }

    /// Sends the next frame of the job, if any.
    async fn step(&mut self) -> Result<(), Halt> {
        let Some(mut job) = self.job.take() else {
            return Ok(());
        };
        if !job.drop_first.is_empty() {
            self.send_drop(std::mem::take(&mut job.drop_first)).await?;
        } else if let Some(mut sending) = job.current.take() {
            match self.send_chunk(&mut sending).await {
                Ok(()) if sending.offset < sending.asset.bytes => job.current = Some(sending),
                Ok(()) => {
                    if !lock(&self.results).failed.contains(&sending.asset.name) {
                        self.held
                            .insert(sending.asset.name.clone(), sending.asset.bytes);
                    }
                }
                Err(Halt::Store(e)) => return self.read_failed(job, sending, e).await,
                Err(halt) => return Err(halt),
            }
        } else if let Some(asset) = job.queue.pop_front() {
            self.held.remove(&asset.name);
            {
                let mut results = lock(&self.results);
                results.failed.remove(&asset.name);
                results.sent.insert(asset.name.clone());
            }
            self.send_message(&BackendMessage::AssetBegin(AssetBegin {
                name: asset.name.clone(),
                width: asset.width,
                height: asset.height,
                frames: asset.frames,
                bytes: asset.bytes,
                sha256: base64url(&asset.sha256),
            }))
            .await?;
            job.current = Some(Sending {
                asset,
                offset: 0,
                read: Vec::new(),
                read_at: 0,
            });
        } else {
            self.relay
                .pushing(&self.key, self.id, &self.push, &job.push, job.placements);
            self.send(job.push).await?;
            return self.send_drop(job.drop_after).await;
        }
        self.job = Some(job);
        Ok(())
    }

    async fn send_chunk(&mut self, sending: &mut Sending) -> Result<(), Halt> {
        let end = sending.read_at + u32::try_from(sending.read.len()).unwrap_or(u32::MAX);
        if sending.offset >= end {
            let len = (sending.asset.bytes - sending.offset).min(READ_AHEAD) as usize;
            sending.read = Vec::new();
            let store = self.relay.inner.store.clone();
            let key = self.key;
            let name = sending.asset.name.clone();
            let offset = u64::from(sending.offset);
            self.reading = Some(Box::pin(async move {
                let bytes = store.read_frames(&key, &name, offset, len).await?;
                if bytes.len() != len {
                    return Err(StoreError("a short read".into()));
                }
                Ok(bytes)
            }));
            return Ok(());
        }
        let from = (sending.offset - sending.read_at) as usize;
        let to = sending.read.len().min(from + ASSET_CHUNK_BYTES);
        let chunk = AssetChunk {
            offset: sending.offset,
            data: sending.read[from..to].to_vec(),
        };
        self.send_message(&BackendMessage::AssetChunk(chunk))
            .await?;
        sending.offset += u32::try_from(to - from).unwrap_or(u32::MAX);
        Ok(())
    }

    async fn read_complete(&mut self, result: Result<Vec<u8>, StoreError>) -> Result<(), Halt> {
        self.reading = None;
        let Some(mut job) = self.job.take() else {
            return Ok(());
        };
        let Some(mut sending) = job.current.take() else {
            self.job = Some(job);
            return Ok(());
        };
        match result {
            Ok(bytes) => {
                sending.read = bytes;
                sending.read_at = sending.offset;
                job.current = Some(sending);
                self.job = Some(job);
                Ok(())
            }
            Err(e) => self.read_failed(job, sending, e).await,
        }
    }

    /// After a failed read: when the applied screen no longer names the asset, goes on as for a
    /// newer apply.
    async fn read_failed(
        &mut self,
        job: Job,
        sending: Sending,
        error: StoreError,
    ) -> Result<(), Halt> {
        let applied = self
            .relay
            .inner
            .store
            .applied(&self.key)
            .await
            .map_err(Halt::Store)?;
        let named = applied
            .as_ref()
            .is_some_and(|a| a.frames.iter().any(|f| f.name == sending.asset.name));
        if named {
            return Err(Halt::Store(error));
        }
        let mut job = job;
        job.current = Some(sending);
        self.job = Some(job);
        self.plan(applied);
        Ok(())
    }

    /// Writes `time` with `zone`, the clock read now, as the frame is encoded for writing.
    async fn send_time(&mut self, zone: &Zone) -> bool {
        let frame = Bytes::from(encode(&BackendMessage::Time(Time {
            unix_ms: (self.relay.inner.clock)(),
            timezone: zone.timezone.clone(),
            rule: zone.rule.clone(),
        })));
        tracing::debug!(board = %self.board, timezone = %zone.timezone, "sending time");
        self.sink.send(Message::Binary(frame)).await.is_ok()
    }

    fn fail(&mut self, what: &str, e: &StoreError) {
        tracing::warn!(board = %self.board, "{what} failed, closing the connection: {e}");
        self.job = None;
        self.reading = None;
        self.store_failed.notify_one();
    }

    async fn run(mut self, first: Bytes, initial: Option<Applied>, zone: Zone) {
        if self.sink.send(Message::Binary(first)).await.is_err() {
            return;
        }
        let mut last = zone;
        let mut failed = false;
        self.plan(initial);
        // The clock does not wait for images.
        if self.knows_assets {
            if !self.send_time(&last).await {
                return;
            }
        } else {
            while self.job.is_some() {
                match self.step().await {
                    Ok(()) => {}
                    Err(Halt::Gone) => return,
                    Err(Halt::Store(e)) => {
                        failed = true;
                        self.fail("sending the applied screen", &e);
                    }
                }
            }
            if !self.send_time(&last).await {
                return;
            }
        }
        let every = self.relay.inner.cfg.time_interval;
        let mut hour = interval_at(Instant::now() + every, every);
        hour.set_missed_tick_behavior(MissedTickBehavior::Delay);
        loop {
            tokio::select! {
                biased;
                ctl = self.ctl.recv() => match ctl {
                    Some(Ctl::Ping) => {
                        if self.sink.send(Message::Ping(Bytes::new())).await.is_err() { return }
                    }
                    Some(Ctl::Send(frame)) => {
                        if self.sink.send(Message::Binary(frame)).await.is_err() { return }
                    }
                    Some(Ctl::Close(code)) => {
                        let _ = self.sink.send(close_message(code)).await;
                        return;
                    }
                    None => return,
                },
                () = self.push.wake.notified(), if !failed => {
                    if !self.push.wanted.swap(false, Ordering::SeqCst) {
                        continue;
                    }
                    match self.relay.inner.store.applied(&self.key).await {
                        Ok(applied) => self.plan(applied),
                        Err(e) => {
                            failed = true;
                            self.fail("reading the applied screen", &e);
                        }
                    }
                }
                () = self.time.wake.notified(), if !failed => {
                    if !self.time.wanted.swap(false, Ordering::SeqCst) {
                        continue;
                    }
                    match self.relay.inner.store.zone(&self.key).await {
                        Ok(zone) => {
                            last = zone;
                            if !self.send_time(&last).await { return }
                        }
                        Err(e) => {
                            failed = true;
                            self.fail("reading the timezone", &e);
                        }
                    }
                }
                _ = hour.tick(), if !failed => {
                    if !self.send_time(&last).await { return }
                }
                result = async { self.reading.as_mut().expect("guarded read").await }, if self.reading.is_some() => {
                    match self.read_complete(result).await {
                        Ok(()) => {}
                        Err(Halt::Gone) => return,
                        Err(Halt::Store(e)) => {
                            failed = true;
                            self.fail("reading an asset", &e);
                        }
                    }
                }
                () = std::future::ready(()), if self.job.is_some() && self.reading.is_none() => {
                    match self.step().await {
                        Ok(()) => {}
                        Err(Halt::Gone) => return,
                        Err(Halt::Store(e)) => {
                            failed = true;
                            self.fail("reading an asset", &e);
                        }
                    }
                }
            }
        }
    }
}

#[allow(clippy::too_many_lines)] // the connection's steps, in order
async fn run(relay: Relay, mut socket: WebSocket) {
    let cfg = relay.inner.cfg;
    let mut stop = relay.inner.stop.subscribe();
    let first = tokio::select! {
        first = next_frame(&mut socket, cfg.hello_timeout, decode_hello) => first,
        _ = stop.wait_for(|s| *s) => First::Close(1001),
    };
    let hello = match first {
        First::Got(hello) => hello,
        First::Close(code) => return close_now(socket, code, cfg.close_grace).await,
        First::Gone => return,
    };
    let mut nonce = [0u8; 32];
    if relay.inner.rng.fill(&mut nonce).is_err() {
        return close_now(socket, 1011, cfg.close_grace).await;
    }
    let challenge = Challenge {
        nonce: base64url(&nonce),
    };
    let sent = timeout(
        cfg.close_grace,
        socket.send(Message::Binary(Bytes::from(encode(
            &BackendMessage::Challenge(challenge),
        )))),
    )
    .await;
    if !matches!(sent, Ok(Ok(()))) {
        return;
    }
    let second = tokio::select! {
        second = next_frame(&mut socket, cfg.auth_timeout, decode_auth) => second,
        _ = stop.wait_for(|s| *s) => First::Close(1001),
    };
    let auth = match second {
        First::Got(auth) => auth,
        First::Close(code) => return close_now(socket, code, cfg.close_grace).await,
        First::Gone => return,
    };
    let Some(key) = verify_auth(&auth, &nonce) else {
        return close_now(socket, CLOSE_BAD_SIGNATURE, cfg.close_grace).await;
    };
    let (seen, seen_releases, seen_tz) = {
        let boards = relay.boards();
        (
            boards.applies.get(&key).copied().unwrap_or(0),
            boards.releases.get(&key).copied().unwrap_or(0),
            boards.timezones.get(&key).copied().unwrap_or(0),
        )
    };
    let welcome = match relay.inner.store.hello(&key, &hello).await {
        Ok(welcome) => welcome,
        Err(e) => {
            tracing::warn!("recording a hello failed: {e}");
            return close_now(socket, 1011, cfg.close_grace).await;
        }
    };
    let (board, name, initial, zone) = match welcome {
        Welcome::Released => return send_reset(&relay, &key, socket, cfg.close_grace).await,
        Welcome::Board {
            id,
            name,
            applied,
            zone,
        } => (id, name, applied, zone),
    };
    let id = relay.fresh_id();
    let push = Arc::new(Push::default());
    let time = Arc::new(Push::default());
    let replaced = Arc::new(Notify::new());
    let released = Arc::new(Notify::new());
    let store_failed = Arc::new(Notify::new());
    let (ctl_tx, ctl_rx) = mpsc::channel(16);
    let results = SharedResults::default();
    let registered = {
        let mut boards = relay.boards();
        if boards.releases.get(&key).copied().unwrap_or(0) == seen_releases {
            let code = name.is_none().then(|| relay.fresh_code(&boards));
            let frame = match (&name, &code) {
                (Some(name), _) => encode(&BackendMessage::Claimed(Claimed { name: name.clone() })),
                (None, Some(code)) => {
                    encode(&BackendMessage::ClaimCode(ClaimCode { code: code.clone() }))
                }
                (None, None) => unreachable!("an unclaimed board gets a code"),
            };
            if let Some(code) = &code {
                boards.codes.insert(code.clone(), key);
            }
            let earlier = boards.connected.insert(
                key,
                Entry {
                    id,
                    push: push.clone(),
                    time: time.clone(),
                    replaced: replaced.clone(),
                    released: released.clone(),
                    ctl: ctl_tx.clone(),
                    code,
                    claimed: name.is_some(),
                    released_board: false,
                    current: None,
                },
            );
            if let Some(earlier) = earlier {
                if let Some(code) = earlier.code {
                    boards.codes.remove(&code);
                }
                earlier.replaced.notify_one();
            }
            if boards.applies.get(&key).copied().unwrap_or(0) != seen {
                push.request();
            }
            if boards.timezones.get(&key).copied().unwrap_or(0) != seen_tz {
                time.request();
            }
            Some(Bytes::from(frame))
        } else {
            None
        }
    };
    let Some(first_frame) = registered else {
        return send_reset(&relay, &key, socket, cfg.close_grace).await;
    };
    tracing::info!(
        board = %board,
        firmware = %hello.firmware_version,
        "board connected with a {}x{} panel",
        hello.panel.width,
        hello.panel.height
    );
    let (sink, stream) = socket.split();
    let writer = tokio::spawn(
        Writer {
            relay: relay.clone(),
            key,
            id,
            board: board.clone(),
            panel: hello.panel.clone(),
            sink,
            ctl: ctl_rx,
            push,
            time,
            store_failed: store_failed.clone(),
            knows_assets: hello.assets.is_some(),
            held: hello
                .assets
                .iter()
                .flatten()
                .map(|a| (a.name.clone(), a.bytes))
                .collect(),
            results: results.clone(),
            job: None,
            reading: None,
        }
        .run(first_frame, initial, zone),
    );
    let code = read_loop(
        &relay,
        &Sender {
            key: &key,
            id,
            board: &board,
        },
        stream,
        &ctl_tx,
        &results,
        &Signals {
            replaced: &replaced,
            released: &released,
            store_failed: &store_failed,
        },
        &mut stop,
    )
    .await;
    {
        let mut boards = relay.boards();
        if boards.connected.get(&key).is_some_and(|e| e.id == id)
            && let Some(entry) = boards.connected.remove(&key)
            && let Some(code) = entry.code
        {
            boards.codes.remove(&code);
        }
    }
    finish(writer, ctl_tx, code, cfg.close_grace).await;
    tracing::info!(board = %board, "board disconnected");
}

/// Sends `factory_reset`, records it as sent and closes with 1000.
async fn send_reset(relay: &Relay, key: &BoardKey, mut socket: WebSocket, grace: Duration) {
    let frame = Bytes::from(encode(&BackendMessage::FactoryReset));
    let _ = timeout(grace, socket.send(Message::Binary(frame))).await;
    if let Err(e) = relay.inner.store.reset_sent(key).await {
        tracing::warn!("recording a reset failed: {e}");
    }
    close_now(socket, 1000, grace).await;
}

async fn finish(
    mut writer: JoinHandle<()>,
    ctl_tx: mpsc::Sender<Ctl>,
    code: Option<u16>,
    grace: Duration,
) {
    if let Some(code) = code {
        // The writer may be stuck on a peer that stopped reading; the grace bounds the wait.
        let _ = timeout(grace, ctl_tx.send(Ctl::Close(code))).await;
    }
    drop(ctl_tx);
    if timeout(grace, &mut writer).await.is_err() {
        writer.abort();
    }
}

/// What ends a connection from outside its reader.
struct Signals<'a> {
    replaced: &'a Notify,
    released: &'a Notify,
    store_failed: &'a Notify,
}

/// The connection a frame came from.
struct Sender<'a> {
    key: &'a BoardKey,
    id: u64,
    board: &'a str,
}

/// Notes an `asset_result`; one for a name this connection was not sent is ignored.
fn take_result(board: &str, results: &SharedResults, name: &str, result: AssetOutcome) {
    let mut results = lock(results);
    if result == AssetOutcome::Stored || !results.sent.contains(name) {
        return;
    }
    results.failed.insert(name.to_owned());
    tracing::warn!(
        board,
        asset = name,
        result = result.as_str(),
        "the board did not store an asset"
    );
}

/// Reads until the connection ends; returns the close status to send, if any.
async fn read_loop(
    relay: &Relay,
    from: &Sender<'_>,
    mut stream: SplitStream<WebSocket>,
    ctl: &mpsc::Sender<Ctl>,
    results: &SharedResults,
    signals: &Signals<'_>,
    stop: &mut watch::Receiver<bool>,
) -> Option<u16> {
    let cfg = relay.inner.cfg;
    let mut ping = interval_at(Instant::now() + cfg.ping_interval, cfg.ping_interval);
    let mut idle = Instant::now() + cfg.idle_timeout;
    loop {
        tokio::select! {
            msg = stream.next() => {
                idle = Instant::now() + cfg.idle_timeout;
                match msg {
                    None | Some(Ok(Message::Close(_))) => return None,
                    Some(Err(e)) => return read_error_status(&e),
                    Some(Ok(Message::Text(_))) => return Some(1003),
                    Some(Ok(Message::Ping(_) | Message::Pong(_))) => {}
                    Some(Ok(Message::Binary(b))) => {
                        // A second hello or auth, or any failure but an unknown type, ends the
                        // connection.
                        match decode_board_message(&b) {
                            Ok(
                                report @ (BoardMessage::WidgetLogs(_)
                                | BoardMessage::WidgetError(_)),
                            ) => relay.accept(from.key, from.id, from.board, report),
                            Ok(BoardMessage::AssetResult(answer)) => {
                                take_result(from.board, results, &answer.name, answer.result);
                            }
                            Err(DecodeError::UnknownType(kind)) => {
                                relay.inner.unknown_frames.fetch_add(1, Ordering::Relaxed);
                                tracing::debug!(board = from.board, "ignored a frame of the unknown type {kind:?}");
                            }
                            _ => return Some(1007),
                        }
                    }
                }
            }
            _ = ping.tick() => { let _ = ctl.try_send(Ctl::Ping); }
            () = sleep_until(idle) => return Some(1000),
            () = signals.replaced.notified() => return Some(CLOSE_REPLACED),
            () = signals.released.notified() => return Some(1000),
            () = signals.store_failed.notified() => return Some(1011),
            _ = stop.wait_for(|s| *s) => return Some(1001),
        }
    }
}
