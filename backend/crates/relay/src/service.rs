//! The relay service of spec 217 (AC-8 to AC-11) as spec 232 changes it: the WebSocket endpoint a
//! board dials, which reads the board's hello, challenges it, checks its key's signature, tells it
//! a claim code or its name, and sends it a config push when it connects and whenever a screen is
//! applied, in the types and CBOR form of spec 210.
//!
//! The relay reaches the store only through [`BoardStore`], which the server crate implements; it
//! knows nothing of the database.

use std::collections::{HashMap, HashSet};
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
    ASSET_CHUNK_BYTES, AssetBegin, AssetChunk, AssetDrop, AssetOutcome, Auth, BackendMessage,
    BoardMessage, BoardScreen, Challenge, ClaimCode, Claimed, ConfigPush, DecodeError, Hello,
    Panel, ScreenConfig, Time, base64url, decode_base64url, decode_board_message, encode,
};
use ring::rand::{SecureRandom, SystemRandom};
use ring::signature::{ECDSA_P256_SHA256_FIXED, UnparsedPublicKey};
use tokio::sync::{Notify, Semaphore, mpsc, watch};
use tokio::task::JoinHandle;
use tokio::time::{Instant, MissedTickBehavior, interval_at, sleep_until, timeout, timeout_at};

pub use crate::assets::{Applied, AppliedFrames};
use crate::assets::{AssetState, Plan};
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
        /// Its applied config, resolved, with the frames it names.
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

    /// Reads the board's applied config again, resolved, with the frames it names, for a push after
    /// an apply (AC-11 e).
    fn applied<'a>(
        &'a self,
        key: &'a BoardKey,
    ) -> BoxFuture<'a, Result<Option<Applied>, StoreError>>;

    /// Reads `len` bytes from `start` of the board's applied frames `name` (spec 349 AC-17).
    fn read_frames<'a>(
        &'a self,
        key: &'a BoardKey,
        name: &'a str,
        start: u64,
        len: u64,
    ) -> BoxFuture<'a, Result<Bytes, StoreError>>;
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
    /// For the board's close after our close frame was written (1 s).
    pub close_wait: Duration,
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
            close_wait: Duration::from_secs(1),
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
    /// Return the sink after all preceding control frames, without writing the close yet.
    Finish,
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
    /// Race bookkeeping only for pending authenticated hellos. One shared record per key,
    /// bounded by the connection slots, not by the number of keys ever announced.
    handshakes: HashMap<BoardKey, PendingHandshakes>,
    /// What each board's widgets reported, and who follows it (spec 348); in memory only.
    pub(crate) reports: HashMap<BoardKey, Record>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
struct Generations {
    applies: u64,
    releases: u64,
    timezones: u64,
}

#[derive(Default)]
struct PendingHandshakes {
    generations: Generations,
    owners: usize,
}

/// Owns the generations from before a store hello until its registration decision. Each owner
/// has an independent baseline; cancellation releases only its own share of the record.
struct PendingHello<'a> {
    relay: &'a Relay,
    key: BoardKey,
    seen: Generations,
    active: bool,
}

impl<'a> PendingHello<'a> {
    fn begin(relay: &'a Relay, key: BoardKey) -> Self {
        let mut boards = relay.boards();
        let pending = boards.handshakes.entry(key).or_default();
        pending.owners += 1;
        Self {
            relay,
            key,
            seen: pending.generations,
            active: true,
        }
    }

    /// Ends ownership under the registration lock, without Drop trying to acquire it again.
    /// The caller compares the returned generations and installs connection signals under this
    /// same lock, so a notification always has either a pending owner or the connected entry.
    fn finish(&mut self, boards: &mut Boards) -> Generations {
        assert!(self.active, "a hello lifetime ends exactly once");
        let pending = boards.handshakes.get_mut(&self.key).expect("owned hello");
        let generations = pending.generations;
        pending.owners -= 1;
        if pending.owners == 0 {
            boards.handshakes.remove(&self.key);
        }
        self.active = false;
        generations
    }
}

impl Drop for PendingHello<'_> {
    fn drop(&mut self) {
        if self.active {
            let relay = self.relay;
            self.finish(&mut relay.boards());
        }
    }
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
        if let Some(pending) = boards.handshakes.get_mut(key) {
            pending.generations.applies += 1;
        }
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
        if let Some(pending) = boards.handshakes.get_mut(key) {
            pending.generations.timezones += 1;
        }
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
        if let Some(pending) = boards.handshakes.get_mut(key) {
            pending.generations.releases += 1;
        }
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
        let wait =
            self.inner.cfg.close_grace + self.inner.cfg.close_wait + Duration::from_millis(500);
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

/// Why application reads stopped. A size-limit error leaves the library unable to drain.
#[derive(Clone, Copy)]
enum End {
    Peer,
    Local { code: u16, readable: bool },
    Lost,
}

impl End {
    fn local(code: u16) -> Self {
        Self::Local {
            code,
            readable: true,
        }
    }

    fn read_error(error: &axum::Error) -> Self {
        read_error_status(error).map_or(Self::Lost, |code| Self::Local {
            code,
            readable: false,
        })
    }
}

/// Axum erases the WebSocket error type. As in the stub, distinguish transport loss from a
/// terminal protocol/size error by the library's error descriptions, without another dependency.
fn transport_ended(error: &axum::Error) -> bool {
    let text = error.to_string();
    text.contains("IO error")
        || text.contains("without closing handshake")
        || text.contains("Connection closed")
        || text.contains("already closed")
}

/// After a successful close write, discard uplink until the echo or one absolute deadline.
/// A terminal protocol error cannot be retried: hold the socket for the remainder instead.
async fn wait_for_close(socket: &mut WebSocket, mut readable: bool, wait: Duration) {
    let deadline = Instant::now() + wait;
    if readable {
        loop {
            match timeout_at(deadline, socket.recv()).await {
                Ok(None | Some(Ok(Message::Close(_)))) | Err(_) => return,
                Ok(Some(Err(error))) if transport_ended(&error) => return,
                Ok(Some(Err(_))) => {
                    readable = false;
                    break;
                }
                Ok(Some(Ok(_))) => {}
            }
        }
    }
    if !readable {
        sleep_until(deadline).await;
    }
}

/// Both unsplit and reunited sockets finish here. The caller starts the grace at the decision,
/// not after handing over the writer (or sending a preceding `factory_reset`).
async fn finish_close(mut socket: WebSocket, end: End, cfg: RelayConfig, deadline: Instant) {
    match end {
        End::Peer => {
            // Reading Close queued tungstenite's exact reply, including its status validation.
            let _ = timeout_at(deadline, socket.flush()).await;
        }
        End::Local { code, readable } => {
            if matches!(
                timeout_at(deadline, socket.send(close_message(code))).await,
                Ok(Ok(()))
            ) {
                wait_for_close(&mut socket, readable, cfg.close_wait).await;
            }
        }
        End::Lost => {}
    }
}

/// Sends a close directly, when no writer task exists yet.
async fn close_now(socket: WebSocket, code: u16, cfg: RelayConfig) {
    finish_close(
        socket,
        End::local(code),
        cfg,
        Instant::now() + cfg.close_grace,
    )
    .await;
}

/// What happened to a frame read before the connection has a writer.
enum First<T> {
    Got(T),
    End(End),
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
            () = sleep_until(deadline) => return First::End(End::local(1008)),
        };
        match msg {
            None => return First::End(End::Lost),
            Some(Ok(Message::Close(_))) => return First::End(End::Peer),
            Some(Err(e)) => return First::End(End::read_error(&e)),
            Some(Ok(Message::Text(_))) => return First::End(End::local(1003)),
            Some(Ok(Message::Ping(_) | Message::Pong(_))) => {}
            Some(Ok(Message::Binary(b))) => {
                return match decode(&b) {
                    Ok(v) => First::Got(v),
                    Err(code) => First::End(End::local(code)),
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
    /// What the connection knows of the board's assets; `None` when the hello had no `assets` or
    /// the board is unclaimed, and then no asset message is ever sent (AC-18).
    assets: Option<Arc<Mutex<AssetState>>>,
    /// The timezone last read for this connection, from the hello or for a `time` since. The
    /// hourly `time` carries it, so every place that reads the zone, between two chunks of an
    /// asset included, writes it here (spec 233 AC-10).
    zone: Zone,
    /// Reached the ordered close boundary, rather than returning after a failed write.
    at_close_boundary: bool,
}

struct WriterExit {
    sink: SplitSink<WebSocket, Message>,
    at_close_boundary: bool,
}

/// How a delivery of an applied screen ended.
enum Delivery {
    Done,
    /// The connection is closed or a write failed.
    Gone,
    /// The store failed; the connection is to end with 1011.
    StoreFailed,
}

/// How the sending of one asset ended.
enum Step {
    Done,
    Refused,
    /// A newer apply was read; the asset's progress is kept for the new plan.
    Newer(Option<Applied>, u32),
    Gone,
    StoreFailed,
}

fn lock(state: &Mutex<AssetState>) -> std::sync::MutexGuard<'_, AssetState> {
    state.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Writer {
    /// The config push frame and its placements' ids, or `None` when there is nothing to send.
    fn frame_for(&self, config: Option<&ScreenConfig>) -> Option<(Bytes, Vec<String>)> {
        let frame = push_frame(&self.board, &self.panel, config)?;
        let placements = config
            .into_iter()
            .flat_map(|c| c.placements.iter().map(|p| p.id.clone()))
            .collect();
        Some((frame, placements))
    }

    async fn send_frame(&mut self, frame: Bytes) -> bool {
        self.sink.send(Message::Binary(frame)).await.is_ok()
    }

    async fn send_push(&mut self, config: Option<&ScreenConfig>) -> bool {
        match self.frame_for(config) {
            Some((frame, placements)) => {
                self.relay
                    .pushing(&self.key, self.id, &self.push, &frame, placements);
                self.send_frame(frame).await
            }
            None => true,
        }
    }

    /// Whether `applied` has asset messages to send on connecting (AC-16 b).
    fn has_asset_work(&self, applied: Option<&Applied>) -> bool {
        let (Some(state), Some(applied)) = (&self.assets, applied) else {
            return false;
        };
        if self.frame_for(Some(&applied.config)).is_none() {
            return false;
        }
        let plan = lock(state).plan(&applied.frames, &HashSet::new());
        !plan.missing.is_empty() || plan.drop_first || !plan.stale.is_empty()
    }

    async fn send_drop(&mut self, names: &[String]) -> bool {
        for chunk in names.chunks(panelator_wire::MAX_HELD_ASSETS) {
            let frame = Bytes::from(encode(&BackendMessage::AssetDrop(AssetDrop {
                names: chunk.to_vec(),
            })));
            if !self.send_frame(frame).await {
                return false;
            }
        }
        if let Some(state) = &self.assets {
            let mut st = lock(state);
            for n in names {
                st.held.remove(n);
            }
        }
        true
    }

    /// Sends `applied` to the board: its missing frames, then the config push, then a drop of what
    /// the screen no longer uses (AC-16), with a newer apply or a refusal handled between chunks
    /// (AC-17, AC-18).
    async fn deliver(&mut self, applied: Option<Applied>) -> Delivery {
        let out = self.deliver_inner(applied).await;
        if let Some(state) = &self.assets {
            let mut st = lock(state);
            st.sending = None;
            st.refused = false;
        }
        out
    }

    async fn deliver_inner(&mut self, applied: Option<Applied>) -> Delivery {
        let mut applied = applied;
        let mut gave_up: HashSet<String> = HashSet::new();
        let mut resume: Option<(String, u32)> = None;
        loop {
            let Some(current) = applied.clone() else {
                return Delivery::Done;
            };
            let Some(state) = self.assets.clone() else {
                return if self.send_push(Some(&current.config)).await {
                    Delivery::Done
                } else {
                    Delivery::Gone
                };
            };
            if self.frame_for(Some(&current.config)).is_none() {
                return Delivery::Done;
            }
            let Plan {
                mut missing,
                stale,
                drop_first,
            } = lock(&state).plan(&current.frames, &gave_up);
            if let Some((name, _)) = &resume {
                if let Some(at) = missing
                    .iter()
                    .position(|i| current.frames[*i].name == *name)
                {
                    let first = missing.remove(at);
                    missing.insert(0, first);
                } else {
                    resume = None;
                }
            }
            if resume.is_none() {
                // An asset left over from before the newer apply is abandoned; its refusal, if
                // any, already removed the name from `held`.
                if let Some(state) = &self.assets {
                    let mut st = lock(state);
                    st.sending = None;
                    st.refused = false;
                }
            }
            if drop_first && !self.send_drop(&stale).await {
                return Delivery::Gone;
            }
            let mut replan = false;
            for index in missing {
                let frames = &current.frames[index];
                let start = match &resume {
                    Some((name, offset)) if *name == frames.name => *offset,
                    _ => 0,
                };
                resume = None;
                match self.send_asset(frames, start).await {
                    Step::Done => {}
                    Step::Refused => {
                        gave_up.insert(frames.name.clone());
                    }
                    Step::Newer(newer, offset) => {
                        resume = Some((frames.name.clone(), offset));
                        applied = newer;
                        replan = true;
                        break;
                    }
                    Step::Gone => return Delivery::Gone,
                    Step::StoreFailed => return Delivery::StoreFailed,
                }
            }
            if replan {
                continue;
            }
            if !self.send_push(Some(&current.config)).await {
                return Delivery::Gone;
            }
            if !drop_first && !stale.is_empty() && !self.send_drop(&stale).await {
                return Delivery::Gone;
            }
            return Delivery::Done;
        }
    }

    /// Sends one asset in full from `start`: a begin (at 0) and its chunks. Between two chunks the
    /// waiting pings, `time`, `factory_reset` and close are written, a newer apply is looked for,
    /// and a refusal from the board ends the asset.
    async fn send_asset(&mut self, frames: &AppliedFrames, start: u32) -> Step {
        let Some(state) = self.assets.clone() else {
            return Step::Done;
        };
        if start == 0 {
            let begin = BackendMessage::AssetBegin(AssetBegin {
                name: frames.name.clone(),
                width: frames.width,
                height: frames.height,
                frames: frames.frames,
                bytes: frames.bytes,
                sha256: base64url(&frames.sha256),
            });
            {
                lock(&state).begin(&frames.name);
            }
            if !self.send_frame(Bytes::from(encode(&begin))).await {
                return Step::Gone;
            }
        } else {
            lock(&state).sending = Some(frames.name.clone());
        }
        let mut offset = start;
        let mut window: (u32, Bytes) = (0, Bytes::new());
        while offset < frames.bytes {
            if let Some(step) = self.between_chunks(frames, offset).await {
                // A newer apply keeps `sending` and `refused`: a refusal that arrives while the
                // screen is planned anew still belongs to this asset (AC-18).
                if !matches!(step, Step::Newer(..)) {
                    lock(&state).sending = None;
                }
                return step;
            }
            if lock(&state).refused {
                lock(&state).sending = None;
                return Step::Refused;
            }
            let end = window.0 + u32::try_from(window.1.len()).unwrap_or(0);
            if offset < window.0 || offset >= end {
                let want = (frames.bytes - offset).min(ASSET_WINDOW_BYTES);
                match self
                    .relay
                    .inner
                    .store
                    .read_frames(&self.key, &frames.name, u64::from(offset), u64::from(want))
                    .await
                {
                    Ok(bytes) if !bytes.is_empty() => window = (offset, bytes),
                    other => {
                        let step = self.read_failed(frames, offset, other.err()).await;
                        if !matches!(step, Step::Newer(..)) {
                            lock(&state).sending = None;
                        }
                        return step;
                    }
                }
            }
            let from = (offset - window.0) as usize;
            let len = (window.1.len() - from).min(ASSET_CHUNK_BYTES);
            let chunk = BackendMessage::AssetChunk(AssetChunk {
                offset,
                data: window.1[from..from + len].to_vec(),
            });
            if !self.send_frame(Bytes::from(encode(&chunk))).await {
                lock(&state).sending = None;
                return Step::Gone;
            }
            offset += u32::try_from(len).unwrap_or(0);
        }
        let mut st = lock(&state);
        st.sending = None;
        if st.refused {
            st.refused = false;
            return Step::Refused;
        }
        st.held.insert(frames.name.clone(), frames.bytes);
        Step::Done
    }

    /// A failed read of an asset's bytes: when the applied screen no longer names the frames the
    /// relay goes on as for a newer apply, otherwise it closes with 1011 (AC-17).
    async fn read_failed(
        &mut self,
        frames: &AppliedFrames,
        offset: u32,
        error: Option<StoreError>,
    ) -> Step {
        tracing::warn!(
            board = %self.board,
            asset = %frames.name,
            "reading an asset from storage failed: {}",
            error.map_or_else(|| "an empty read".into(), |e| e.to_string())
        );
        match self.relay.inner.store.applied(&self.key).await {
            Ok(applied) => {
                if applied
                    .as_ref()
                    .is_some_and(|a| a.frames.iter().any(|f| f.name == frames.name))
                {
                    Step::StoreFailed
                } else {
                    Step::Newer(applied, offset)
                }
            }
            Err(_) => Step::StoreFailed,
        }
    }

    /// What the connection owes between two chunks: pings, `time`, a message to send, a close, and
    /// a newer apply. `Some` ends the asset.
    async fn between_chunks(&mut self, frames: &AppliedFrames, offset: u32) -> Option<Step> {
        loop {
            match self.ctl.try_recv() {
                Ok(Ctl::Ping) => {
                    if self.sink.send(Message::Ping(Bytes::new())).await.is_err() {
                        return Some(Step::Gone);
                    }
                }
                Ok(Ctl::Send(frame)) => {
                    if !self.send_frame(frame).await {
                        return Some(Step::Gone);
                    }
                }
                Ok(Ctl::Finish) => {
                    self.at_close_boundary = true;
                    return Some(Step::Gone);
                }
                Err(mpsc::error::TryRecvError::Disconnected) => return Some(Step::Gone),
                Err(mpsc::error::TryRecvError::Empty) => break,
            }
        }
        if self.time.wanted.swap(false, Ordering::SeqCst) {
            match self.relay.inner.store.zone(&self.key).await {
                Ok(zone) => {
                    self.zone = zone;
                    if !self.send_time().await {
                        return Some(Step::Gone);
                    }
                }
                Err(e) => {
                    tracing::warn!(board = %self.board, "reading the timezone failed: {e}");
                    return Some(Step::StoreFailed);
                }
            }
        }
        if self.push.wanted.swap(false, Ordering::SeqCst) {
            return match self.relay.inner.store.applied(&self.key).await {
                Ok(applied) => {
                    let _ = frames;
                    Some(Step::Newer(applied, offset))
                }
                Err(e) => {
                    tracing::warn!(board = %self.board, "reading the applied screen failed: {e}");
                    Some(Step::StoreFailed)
                }
            };
        }
        None
    }

    /// Writes `time` with the zone last read, the clock read now, as the frame is encoded for
    /// writing.
    async fn send_time(&mut self) -> bool {
        let zone = &self.zone;
        let frame = Bytes::from(encode(&BackendMessage::Time(Time {
            unix_ms: (self.relay.inner.clock)(),
            timezone: zone.timezone.clone(),
            rule: zone.rule.clone(),
        })));
        tracing::debug!(board = %self.board, timezone = %zone.timezone, "sending time");
        self.sink.send(Message::Binary(frame)).await.is_ok()
    }

    async fn run(
        mut self,
        first: Bytes,
        initial: Option<Applied>,
        interrupt: Arc<Notify>,
    ) -> WriterExit {
        tokio::select! {
            biased;
            // A peer close must interrupt even pending store/asset work. Reuniting drops any
            // pending SplitSink application frame; the library's queued close reply is retained.
            () = interrupt.notified() => {}
            () = self.run_inner(first, initial) => {}
        }
        WriterExit {
            sink: self.sink,
            at_close_boundary: self.at_close_boundary,
        }
    }

    async fn run_inner(&mut self, first: Bytes, initial: Option<Applied>) {
        if self.sink.send(Message::Binary(first)).await.is_err() {
            return;
        }
        let mut failed = false;
        if self.has_asset_work(initial.as_ref()) {
            // `time` goes before the assets, so that the clock does not wait for images.
            if !self.send_time().await {
                return;
            }
            match self.deliver(initial).await {
                Delivery::Done => {}
                Delivery::Gone => return,
                Delivery::StoreFailed => {
                    failed = true;
                    self.store_failed.notify_one();
                }
            }
        } else {
            if !self.send_push(initial.as_ref().map(|a| &a.config)).await {
                return;
            }
            if !self.send_time().await {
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
                    Some(Ctl::Finish) => {
                        self.at_close_boundary = true;
                        return;
                    }
                    None => return,
                },
                () = self.push.wake.notified(), if !failed => {
                    if !self.push.wanted.swap(false, Ordering::SeqCst) {
                        continue;
                    }
                    match self.relay.inner.store.applied(&self.key).await {
                        Ok(applied) => match self.deliver(applied).await {
                            Delivery::Done => {}
                            Delivery::Gone => return,
                            Delivery::StoreFailed => {
                                failed = true;
                                self.store_failed.notify_one();
                            }
                        },
                        Err(e) => {
                            tracing::warn!(
                                board = %self.board,
                                "reading the applied screen failed, closing the connection: {e}"
                            );
                            failed = true;
                            self.store_failed.notify_one();
                        }
                    }
                }
                () = self.time.wake.notified(), if !failed => {
                    if !self.time.wanted.swap(false, Ordering::SeqCst) {
                        continue;
                    }
                    match self.relay.inner.store.zone(&self.key).await {
                        Ok(zone) => {
                            self.zone = zone;
                            if !self.send_time().await { return }
                        }
                        Err(e) => {
                            tracing::warn!(
                                board = %self.board,
                                "reading the timezone failed, closing the connection: {e}"
                            );
                            failed = true;
                            self.store_failed.notify_one();
                        }
                    }
                }
                _ = hour.tick(), if !failed => {
                    if !self.send_time().await { return }
                }
            }
        }
    }
}

/// The most of an asset the relay holds for a connection (spec 349 AC-17).
const ASSET_WINDOW_BYTES: u32 = 262_144;

/// The authenticated hello's decision, with all connected signals already installed. No pending
/// generation ownership escapes this phase, including on reset, store failure or cancellation.
struct Registration {
    board: String,
    name: Option<String>,
    id: u64,
    initial: Option<Applied>,
    zone: Zone,
    push: Arc<Push>,
    time: Arc<Push>,
    replaced: Arc<Notify>,
    released: Arc<Notify>,
    ctl_tx: mpsc::Sender<Ctl>,
    ctl_rx: mpsc::Receiver<Ctl>,
    first_frame: Bytes,
}

impl Relay {
    /// `None` means reset. Called only after authentication, with a connection slot held.
    async fn authenticated_hello(
        &self,
        key: &BoardKey,
        hello: &Hello,
    ) -> Result<Option<Registration>, StoreError> {
        let mut pending = PendingHello::begin(self, *key);
        let welcome = self.inner.store.hello(key, hello).await?;
        let (board, name, initial, zone) = match welcome {
            Welcome::Released => return Ok(None),
            Welcome::Board {
                id,
                name,
                applied,
                zone,
            } => (id, name, applied, zone),
        };
        let id = self.fresh_id();
        let push = Arc::new(Push::default());
        let time = Arc::new(Push::default());
        let replaced = Arc::new(Notify::new());
        let released = Arc::new(Notify::new());
        let (ctl_tx, ctl_rx) = mpsc::channel(16);
        let first_frame = {
            // This guard is declared after `pending`, and so is dropped first on unwinding.
            // finish disarms pending under this lock; Drop only locks on an early exit above.
            let mut boards = self.boards();
            let current = pending.finish(&mut boards);
            if current.releases != pending.seen.releases {
                return Ok(None);
            }
            let code = name.is_none().then(|| self.fresh_code(&boards));
            let frame = match (&name, &code) {
                (Some(name), _) => encode(&BackendMessage::Claimed(Claimed { name: name.clone() })),
                (None, Some(code)) => {
                    encode(&BackendMessage::ClaimCode(ClaimCode { code: code.clone() }))
                }
                (None, None) => unreachable!("an unclaimed board gets a code"),
            };
            if let Some(code) = &code {
                boards.codes.insert(code.clone(), *key);
            }
            let earlier = boards.connected.insert(
                *key,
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
            if current.applies != pending.seen.applies {
                push.request();
            }
            if current.timezones != pending.seen.timezones {
                time.request();
            }
            Bytes::from(frame)
        };
        Ok(Some(Registration {
            board,
            name,
            id,
            initial,
            zone,
            push,
            time,
            replaced,
            released,
            ctl_tx,
            ctl_rx,
            first_frame,
        }))
    }
}

#[allow(clippy::too_many_lines)] // the connection's steps, in order
async fn run(relay: Relay, mut socket: WebSocket) {
    let cfg = relay.inner.cfg;
    let mut stop = relay.inner.stop.subscribe();
    let first = tokio::select! {
        first = next_frame(&mut socket, cfg.hello_timeout, decode_hello) => first,
        _ = stop.wait_for(|s| *s) => First::End(End::local(1001)),
    };
    let hello = match first {
        First::Got(hello) => hello,
        First::End(end) => {
            return finish_close(socket, end, cfg, Instant::now() + cfg.close_grace).await;
        }
    };
    let mut nonce = [0u8; 32];
    if relay.inner.rng.fill(&mut nonce).is_err() {
        return close_now(socket, 1011, cfg).await;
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
        _ = stop.wait_for(|s| *s) => First::End(End::local(1001)),
    };
    let auth = match second {
        First::Got(auth) => auth,
        First::End(end) => {
            return finish_close(socket, end, cfg, Instant::now() + cfg.close_grace).await;
        }
    };
    let Some(key) = verify_auth(&auth, &nonce) else {
        return close_now(socket, CLOSE_BAD_SIGNATURE, cfg).await;
    };
    // PendingHello's drop removes its generation ownership if a stop cancels the store read.
    let registration = tokio::select! {
        biased;
        () = async { let _ = stop.wait_for(|s| *s).await; } => return close_now(socket, 1001, cfg).await,
        result = relay.authenticated_hello(&key, &hello) => result,
    };
    let Registration {
        board,
        name,
        id,
        initial,
        zone,
        push,
        time,
        replaced,
        released,
        ctl_tx,
        ctl_rx,
        first_frame,
    } = match registration {
        Ok(Some(registration)) => registration,
        Ok(None) => return send_reset(&relay, &key, socket, cfg).await,
        Err(e) => {
            tracing::warn!("recording a hello failed: {e}");
            return close_now(socket, 1011, cfg).await;
        }
    };
    let assets = (name.is_some() && hello.assets.is_some()).then(|| {
        let mut state = AssetState::default();
        for held in hello.assets.iter().flatten() {
            state.held.insert(held.name.clone(), held.bytes);
        }
        Arc::new(Mutex::new(state))
    });
    let store_failed = Arc::new(Notify::new());
    tracing::info!(
        board = %board,
        firmware = %hello.firmware_version,
        "board connected with a {}x{} panel",
        hello.panel.width,
        hello.panel.height
    );
    let (sink, mut stream) = socket.split();
    let interrupt = Arc::new(Notify::new());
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
            assets: assets.clone(),
            zone,
            at_close_boundary: false,
        }
        .run(first_frame, initial, interrupt.clone()),
    );
    let end = read_loop(
        &relay,
        &Sender {
            key: &key,
            id,
            board: &board,
        },
        &mut stream,
        &ctl_tx,
        &Signals {
            replaced: &replaced,
            released: &released,
            store_failed: &store_failed,
            assets: assets.as_ref(),
        },
        &mut stop,
    )
    .await;
    let deadline = Instant::now() + cfg.close_grace;
    {
        let mut boards = relay.boards();
        if boards.connected.get(&key).is_some_and(|e| e.id == id)
            && let Some(entry) = boards.connected.remove(&key)
            && let Some(code) = entry.code
        {
            boards.codes.remove(&code);
        }
    }
    finish(writer, stream, ctl_tx, &interrupt, end, cfg, deadline).await;
    tracing::info!(board = %board, "board disconnected");
}

/// Sends `factory_reset`, records it as sent and closes with 1000.
async fn send_reset(relay: &Relay, key: &BoardKey, mut socket: WebSocket, cfg: RelayConfig) {
    let deadline = Instant::now() + cfg.close_grace;
    let frame = Bytes::from(encode(&BackendMessage::FactoryReset));
    let _ = timeout_at(deadline, socket.send(Message::Binary(frame))).await;
    // The record runs beside the close exchange and is never cancelled by the
    // close grace (spec 232 AC-5, AC-13); a spawned task keeps it off the
    // close's critical path.
    let relay = relay.clone();
    let key = *key;
    tokio::spawn(async move {
        if let Err(e) = relay.inner.store.reset_sent(&key).await {
            tracing::warn!("recording a reset failed: {e}");
        }
    });
    finish_close(socket, End::local(1000), cfg, deadline).await;
}

async fn finish(
    mut writer: JoinHandle<WriterExit>,
    stream: SplitStream<WebSocket>,
    ctl_tx: mpsc::Sender<Ctl>,
    interrupt: &Notify,
    end: End,
    cfg: RelayConfig,
    deadline: Instant,
) {
    match end {
        End::Local { .. } => {
            // One grace span covers queuing, the ordered writer handoff and the close write.
            let _ = timeout_at(deadline, ctl_tx.send(Ctl::Finish)).await;
        }
        End::Peer | End::Lost => interrupt.notify_one(),
    }
    drop(ctl_tx);
    let exit = match timeout_at(deadline, &mut writer).await {
        Ok(Ok(exit)) => exit,
        Ok(Err(_)) => return,
        Err(_) => {
            writer.abort();
            // Do not detach a task still holding the sink and hence a connection slot.
            let _ = writer.await;
            return;
        }
    };
    if matches!(end, End::Local { .. }) && !exit.at_close_boundary {
        return;
    }
    if let Ok(socket) = exit.sink.reunite(stream) {
        // Also flush on Peer after a writer failed: a write refused because Close was read
        // must not lose the library's queued reply.
        finish_close(socket, end, cfg, deadline).await;
    }
}

/// Records a board's result for an asset (spec 349 AC-18): one that is not `stored` means the name
/// is no longer held, and an asset still being sent is flagged so that its chunks end; a result for
/// a name this connection did not send is ignored. The warning is written once for each begin of
/// the name (spec 530 AC-1).
fn note_result(
    board: &str,
    state: Option<&Arc<Mutex<AssetState>>>,
    result: &panelator_wire::AssetResult,
) {
    let Some(state) = state else {
        return;
    };
    let mut st = lock(state);
    if !st.sent.contains(&result.name) || result.result == AssetOutcome::Stored {
        return;
    }
    st.held.remove(&result.name);
    if st.sending.as_deref() == Some(result.name.as_str()) {
        st.refused = true;
    }
    let first = st.warned.insert(result.name.clone());
    drop(st);
    if !first {
        return;
    }
    tracing::warn!(
        board,
        asset = %result.name,
        result = result.result.as_str(),
        "the board did not store an asset"
    );
}

/// What ends a connection from outside its reader.
struct Signals<'a> {
    replaced: &'a Notify,
    released: &'a Notify,
    store_failed: &'a Notify,
    assets: Option<&'a Arc<Mutex<AssetState>>>,
}

/// The connection a frame came from.
struct Sender<'a> {
    key: &'a BoardKey,
    id: u64,
    board: &'a str,
}

/// Reads until application handling ends, retaining the read half for the closing handshake.
async fn read_loop(
    relay: &Relay,
    from: &Sender<'_>,
    stream: &mut SplitStream<WebSocket>,
    ctl: &mpsc::Sender<Ctl>,
    signals: &Signals<'_>,
    stop: &mut watch::Receiver<bool>,
) -> End {
    let cfg = relay.inner.cfg;
    let mut ping = interval_at(Instant::now() + cfg.ping_interval, cfg.ping_interval);
    let mut idle = Instant::now() + cfg.idle_timeout;
    loop {
        tokio::select! {
            msg = stream.next() => {
                idle = Instant::now() + cfg.idle_timeout;
                match msg {
                    None => return End::Lost,
                    Some(Ok(Message::Close(_))) => return End::Peer,
                    Some(Err(e)) => return End::read_error(&e),
                    Some(Ok(Message::Text(_))) => return End::local(1003),
                    Some(Ok(Message::Ping(_) | Message::Pong(_))) => {}
                    Some(Ok(Message::Binary(b))) => {
                        // A second hello or auth, or any failure but an unknown type, ends the
                        // connection.
                        match decode_board_message(&b) {
                            Ok(
                                report @ (BoardMessage::WidgetLogs(_)
                                | BoardMessage::WidgetError(_)),
                            ) => relay.accept(from.key, from.id, from.board, report),
                            Ok(BoardMessage::AssetResult(result)) => {
                                note_result(from.board, signals.assets, &result);
                            }
                            Err(DecodeError::UnknownType(kind)) => {
                                relay.inner.unknown_frames.fetch_add(1, Ordering::Relaxed);
                                tracing::debug!(
                                    board = from.board,
                                    "ignored a frame of the unknown type {kind:?}"
                                );
                            }
                            _ => return End::local(1007),
                        }
                    }
                }
            }
            _ = ping.tick() => { let _ = ctl.try_send(Ctl::Ping); }
            () = sleep_until(idle) => return End::local(1000),
            () = signals.replaced.notified() => return End::local(CLOSE_REPLACED),
            () = signals.released.notified() => return End::local(1000),
            () = signals.store_failed.notified() => return End::local(1011),
            _ = stop.wait_for(|s| *s) => return End::local(1001),
        }
    }
}

#[cfg(test)]
mod handshake_tests {
    use super::*;
    use std::collections::VecDeque;
    use std::task::Poll;
    use tokio::sync::oneshot;

    type HelloReply = Result<Welcome, StoreError>;

    #[derive(Default)]
    struct GatedStore {
        replies: Mutex<VecDeque<oneshot::Receiver<HelloReply>>>,
    }

    impl GatedStore {
        fn gate(&self) -> oneshot::Sender<HelloReply> {
            let (tx, rx) = oneshot::channel();
            self.replies.lock().unwrap().push_back(rx);
            tx
        }
    }

    impl BoardStore for GatedStore {
        fn hello<'a>(&'a self, _: &'a BoardKey, _: &'a Hello) -> BoxFuture<'a, HelloReply> {
            let rx = self
                .replies
                .lock()
                .unwrap()
                .pop_front()
                .expect("a hello gate");
            Box::pin(async move { rx.await.expect("the test replies") })
        }
        fn reset_sent<'a>(&'a self, _: &'a BoardKey) -> BoxFuture<'a, Result<(), StoreError>> {
            unreachable!("reset writes happen after the scoped phase")
        }
        fn zone<'a>(&'a self, _: &'a BoardKey) -> BoxFuture<'a, Result<Zone, StoreError>> {
            unreachable!()
        }
        fn applied<'a>(
            &'a self,
            _: &'a BoardKey,
        ) -> BoxFuture<'a, Result<Option<Applied>, StoreError>> {
            unreachable!()
        }
        fn read_frames<'a>(
            &'a self,
            _: &'a BoardKey,
            _: &'a str,
            _: u64,
            _: u64,
        ) -> BoxFuture<'a, Result<Bytes, StoreError>> {
            unreachable!()
        }
    }

    fn key(n: u64) -> BoardKey {
        // Distinct beyond 256 keys, exercising all bytes rather than a truncated counter.
        let mut key = [0; 65];
        key[0] = 4;
        for (i, chunk) in key[1..].as_chunks_mut::<8>().0.iter_mut().enumerate() {
            chunk.copy_from_slice(&n.wrapping_add(i as u64).to_le_bytes());
        }
        key
    }

    fn hello() -> Hello {
        Hello {
            assets: None,
            firmware_version: "test".into(),
            panel: Panel {
                width: 64,
                height: 32,
            },
        }
    }

    fn welcome() -> Welcome {
        Welcome::Board {
            id: "board".into(),
            name: Some("Kitchen".into()),
            applied: None,
            zone: Zone {
                timezone: "UTC".into(),
                rule: "UTC0".into(),
            },
        }
    }

    fn announce(relay: &Relay, key: &BoardKey) {
        let _ = relay.notify_applied(key);
        let _ = relay.notify_timezone(key);
        let _ = relay.release(key);
    }

    #[test]
    fn offline_announcements_retain_no_keys_or_capacity() {
        let relay = Relay::new(Arc::new(GatedStore::default()), RelayConfig::default());
        for n in 0..4096 {
            let key = key(n);
            assert!(!relay.notify_applied(&key));
            assert!(!relay.notify_timezone(&key));
            assert!(!relay.release(&key));
        }
        let boards = relay.boards();
        assert!(boards.handshakes.is_empty());
        assert_eq!(boards.handshakes.capacity(), 0);
    }

    #[test]
    fn scoped_records_follow_simultaneous_keys_not_key_history() {
        let relay = Relay::new(Arc::new(GatedStore::default()), RelayConfig::default());
        for n in 0..4096 {
            let key = key(n);
            let owner = PendingHello::begin(&relay, key);
            announce(&relay, &key);
            {
                let boards = relay.boards();
                assert_eq!(boards.handshakes.len(), 1);
                assert_eq!(boards.handshakes[&key].owners, 1);
                assert_eq!(
                    boards.handshakes[&key].generations,
                    Generations {
                        applies: 1,
                        releases: 1,
                        timezones: 1
                    }
                );
                assert!(
                    boards.handshakes.capacity() <= 7,
                    "only one simultaneous key"
                );
            }
            drop(owner);
            assert!(relay.boards().handshakes.is_empty());
        }
        let active: Vec<_> = (5000..5003)
            .map(|n| PendingHello::begin(&relay, key(n)))
            .collect();
        let capacity = {
            let extra = PendingHello::begin(&relay, key(6000));
            let capacity = relay.boards().handshakes.capacity();
            drop(extra);
            capacity
        };
        for n in 10000..14096 {
            let k = key(n);
            announce(&relay, &k); // Unrelated idle notifications must not allocate.
            let owner = PendingHello::begin(&relay, k);
            let second = PendingHello::begin(&relay, k);
            announce(&relay, &k);
            assert_eq!(relay.boards().handshakes[&k].owners, 2);
            drop(owner);
            assert_eq!(relay.boards().handshakes[&k].owners, 1);
            drop(second);
            let boards = relay.boards();
            assert_eq!(boards.handshakes.len(), 3);
            assert!(
                boards
                    .handshakes
                    .keys()
                    .all(|k| (5000..5003).any(|n| *k == key(n)))
            );
            assert_eq!(boards.handshakes.capacity(), capacity);
        }
        drop(active);
        assert!(relay.boards().handshakes.is_empty());
        let fresh = PendingHello::begin(&relay, key(0));
        assert_eq!(fresh.seen, Generations::default());
        drop(fresh);
        assert!(relay.boards().handshakes.is_empty());
    }

    #[tokio::test]
    async fn actual_handshake_phase_cleans_up_every_exit() {
        for exit in ["registered", "error", "released", "race", "cancel"] {
            let store = Arc::new(GatedStore::default());
            let relay = Relay::new(store.clone(), RelayConfig::default());
            let k = key(1);
            let hello = hello();
            let reply = store.gate();
            let mut phase = Box::pin(relay.authenticated_hello(&k, &hello));
            assert!(matches!(futures_util::poll!(&mut phase), Poll::Pending));
            assert_eq!(relay.boards().handshakes[&k].owners, 1, "{exit}");
            if exit == "cancel" {
                drop(phase);
            } else {
                if exit == "race" {
                    assert!(!relay.release(&k));
                }
                reply
                    .send(match exit {
                        "error" => Err(StoreError("failed hello".into())),
                        "released" => Ok(Welcome::Released),
                        _ => Ok(welcome()),
                    })
                    .unwrap();
                let result = phase.await;
                match exit {
                    "registered" => assert!(result.unwrap().is_some()),
                    "error" => assert!(result.is_err()),
                    _ => assert!(result.unwrap().is_none()),
                }
            }
            assert!(relay.boards().handshakes.is_empty(), "{exit}");
            assert_eq!(relay.is_connected(&k), exit == "registered");
            // Reusing the key starts independently, even after a release or cancellation.
            let reply = store.gate();
            reply.send(Ok(welcome())).unwrap();
            let registration = relay
                .authenticated_hello(&k, &hello)
                .await
                .unwrap()
                .unwrap();
            assert!(!registration.push.wanted.load(Ordering::SeqCst));
            assert!(!registration.time.wanted.load(Ordering::SeqCst));
            assert!(relay.boards().handshakes.is_empty());
        }
    }

    #[tokio::test]
    async fn overlapping_hellos_keep_independent_snapshots_in_either_completion_order() {
        for older_first in [true, false] {
            for cancel_first in [true, false] {
                let store = Arc::new(GatedStore::default());
                let relay = Relay::new(store.clone(), RelayConfig::default());
                let k = key(1);
                let hello = hello();
                let old_reply = store.gate();
                let mut old = Box::pin(relay.authenticated_hello(&k, &hello));
                assert!(matches!(futures_util::poll!(&mut old), Poll::Pending));
                assert!(!relay.notify_applied(&k));
                assert!(!relay.notify_timezone(&k));
                let new_reply = store.gate();
                let mut new = Box::pin(relay.authenticated_hello(&k, &hello));
                assert!(matches!(futures_util::poll!(&mut new), Poll::Pending));
                assert_eq!(relay.boards().handshakes[&k].owners, 2);
                let (first, last, first_reply, last_reply) = if older_first {
                    (old, new, old_reply, new_reply)
                } else {
                    (new, old, new_reply, old_reply)
                };
                if cancel_first {
                    drop(first);
                } else {
                    first_reply.send(Ok(welcome())).unwrap();
                    let registered = first.await.unwrap().unwrap();
                    assert_eq!(registered.push.wanted.load(Ordering::SeqCst), older_first);
                    assert_eq!(registered.time.wanted.load(Ordering::SeqCst), older_first);
                }
                {
                    let boards = relay.boards();
                    let pending = &boards.handshakes[&k];
                    assert_eq!(pending.owners, 1);
                    assert_eq!(pending.generations.applies, 1);
                    assert_eq!(pending.generations.timezones, 1);
                }
                last_reply.send(Ok(welcome())).unwrap();
                let registered = last.await.unwrap().unwrap();
                assert_eq!(registered.push.wanted.load(Ordering::SeqCst), !older_first);
                assert_eq!(registered.time.wanted.load(Ordering::SeqCst), !older_first);
                assert!(relay.boards().handshakes.is_empty());
            }
        }
    }

    #[tokio::test]
    async fn overlapping_release_survives_either_owners_cleanup() {
        for older_first in [true, false] {
            for cancel_first in [true, false] {
                let store = Arc::new(GatedStore::default());
                let relay = Relay::new(store.clone(), RelayConfig::default());
                let k = key(1);
                let hello = hello();
                let old_reply = store.gate();
                let mut old = Box::pin(relay.authenticated_hello(&k, &hello));
                assert!(matches!(futures_util::poll!(&mut old), Poll::Pending));
                assert!(!relay.release(&k));
                let new_reply = store.gate();
                let mut new = Box::pin(relay.authenticated_hello(&k, &hello));
                assert!(matches!(futures_util::poll!(&mut new), Poll::Pending));
                assert_eq!(relay.boards().handshakes[&k].owners, 2);
                let (first, last, first_reply, last_reply) = if older_first {
                    (old, new, old_reply, new_reply)
                } else {
                    (new, old, new_reply, old_reply)
                };
                if cancel_first {
                    drop(first);
                } else {
                    first_reply.send(Ok(welcome())).unwrap();
                    assert_eq!(first.await.unwrap().is_none(), older_first);
                }
                {
                    let boards = relay.boards();
                    assert_eq!(boards.handshakes[&k].owners, 1);
                    assert_eq!(boards.handshakes[&k].generations.releases, 1);
                }
                last_reply.send(Ok(welcome())).unwrap();
                assert_eq!(
                    last.await.unwrap().is_none(),
                    !older_first,
                    "only a baseline from before the release resets"
                );
                assert!(relay.boards().handshakes.is_empty());
            }
        }
    }
}

#[cfg(test)]
mod note_result_tests {
    use super::*;
    use panelator_wire::AssetResult;

    #[derive(Clone, Default)]
    struct Buf(Arc<std::sync::Mutex<Vec<u8>>>);
    impl std::io::Write for Buf {
        fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
            self.0.lock().unwrap().extend_from_slice(b);
            Ok(b.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    fn res(name: &str, result: AssetOutcome) -> AssetResult {
        AssetResult {
            name: name.to_owned(),
            result,
        }
    }

    #[test]
    fn a_refusal_warns_once_for_each_begin() {
        let buf = Buf::default();
        let w = buf.clone();
        let sub = tracing_subscriber::fmt()
            .with_writer(move || w.clone())
            .with_ansi(false)
            .with_max_level(tracing::Level::TRACE)
            .finish();
        let state = Arc::new(Mutex::new(AssetState::default()));
        let lines = || String::from_utf8(buf.0.lock().unwrap().clone()).unwrap();
        tracing::subscriber::with_default(sub, || {
            let st = Some(&state);
            lock(&state).held.insert("a".into(), 10);
            lock(&state).begin("a");
            note_result("b1", st, &res("never", AssetOutcome::NoSpace));
            note_result("b1", st, &res("a", AssetOutcome::Stored));
            assert_eq!(lines(), "");
            let outs = [
                AssetOutcome::NoSpace,
                AssetOutcome::Corrupt,
                AssetOutcome::Failed,
            ];
            for i in 0..100 {
                note_result("b1", st, &res("a", outs[i % 3]));
            }
            let l = lines();
            assert_eq!(l.lines().count(), 1, "{l}");
            assert!(
                l.contains("WARN")
                    && l.contains("board=\"b1\"")
                    && l.contains("result=\"no_space\""),
                "{l}"
            );
            assert!(l.contains("asset=a "), "{l}");
            assert!(!lock(&state).held.contains_key("a"));
            assert!(lock(&state).refused);
            note_result("b1", st, &res("a", AssetOutcome::Stored));
            note_result("b1", st, &res("a", AssetOutcome::Failed));
            assert_eq!(lines().lines().count(), 1);
            lock(&state).begin("a");
            assert!(!lock(&state).refused);
            for _ in 0..10 {
                note_result("b1", st, &res("a", AssetOutcome::Corrupt));
            }
            let l = lines();
            assert_eq!(l.lines().count(), 2, "{l}");
            let second = l.lines().nth(1).unwrap();
            assert!(
                second.contains("asset=a ") && second.contains("result=\"corrupt\""),
                "{l}"
            );
            lock(&state).begin("c");
            for _ in 0..5 {
                note_result("b1", st, &res("c", AssetOutcome::Failed));
            }
            let l = lines();
            assert_eq!(l.lines().count(), 3, "{l}");
            assert!(l.lines().nth(2).unwrap().contains("asset=c "), "{l}");
        });
    }
}
