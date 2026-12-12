//! The relay service of spec 217 (AC-8 to AC-11): the WebSocket endpoint a board dials, which reads
//! the board's hello and sends it a config push when it connects and whenever a screen is applied,
//! in the types and CBOR form of spec 210.
//!
//! The relay reaches the store only through [`BoardStore`], which the server crate implements; it
//! knows nothing of the database.

use std::collections::HashMap;
use std::future::Future;
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use axum::Router;
use axum::extract::rejection::PathRejection;
use axum::extract::ws::rejection::WebSocketUpgradeRejection;
use axum::extract::ws::{CloseFrame, Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use bytes::Bytes;
use futures_util::stream::{SplitSink, SplitStream};
use futures_util::{SinkExt, StreamExt};
use panelator_wire::{
    BackendMessage, BoardMessage, BoardScreen, ConfigPush, DecodeError, Hello, Panel, ScreenConfig,
    decode_board_message, encode,
};
use tokio::sync::{Notify, Semaphore, mpsc, watch};
use tokio::task::JoinHandle;
use tokio::time::{Instant, interval_at, sleep_until, timeout};

/// The largest frame or message a board may send, in bytes (AC-11 b).
pub const MAX_FRAME: usize = 65536;

/// The close status for a connection replaced by a newer one under the same name (AC-11 d).
pub const CLOSE_REPLACED: u16 = 4001;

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

/// The store as the relay sees it; the server crate implements it over Postgres.
pub trait BoardStore: Send + Sync + 'static {
    /// Records a hello under `name`, creating the board when the name is new, and returns the
    /// board's applied config (AC-9, AC-10).
    fn hello<'a>(
        &'a self,
        name: &'a str,
        hello: &'a Hello,
    ) -> BoxFuture<'a, Result<Option<ScreenConfig>, StoreError>>;

    /// Reads the board's applied config again, for a push after an apply (AC-11 e).
    fn applied<'a>(
        &'a self,
        name: &'a str,
    ) -> BoxFuture<'a, Result<Option<ScreenConfig>, StoreError>>;
}

/// The relay's limits and intervals; a test may shorten the intervals.
#[derive(Debug, Clone, Copy)]
pub struct RelayConfig {
    /// Open board connections at most (`--max-boards`).
    pub max_boards: usize,
    /// For the first frame to arrive (10 s).
    pub hello_timeout: Duration,
    /// Between pings (10 s).
    pub ping_interval: Duration,
    /// Without any frame, after which a connection is closed (30 s).
    pub idle_timeout: Duration,
    /// For a close frame to be written before the writer is given up.
    pub close_grace: Duration,
}

impl Default for RelayConfig {
    fn default() -> Self {
        Self {
            max_boards: 64,
            hello_timeout: Duration::from_secs(10),
            ping_interval: Duration::from_secs(10),
            idle_timeout: Duration::from_secs(30),
            close_grace: Duration::from_secs(1),
        }
    }
}

/// Whether `name` is a board name of AC-8.
#[must_use]
pub fn is_board_name(name: &str) -> bool {
    let b = name.as_bytes();
    !b.is_empty()
        && b.len() <= 39
        && (b[0].is_ascii_lowercase() || b[0].is_ascii_digit())
        && b[1..]
            .iter()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'-')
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

struct Entry {
    id: u64,
    push: Arc<Push>,
    replaced: Arc<Notify>,
}

#[derive(Default)]
struct Boards {
    connected: HashMap<String, Entry>,
    /// How many applies were announced per name, to catch one that lands between a hello's read
    /// of the store and the connection's registration.
    applies: HashMap<String, u64>,
}

struct Inner {
    store: Arc<dyn BoardStore>,
    cfg: RelayConfig,
    slots: Arc<Semaphore>,
    boards: Mutex<Boards>,
    next_id: AtomicU64,
    unknown_frames: AtomicU64,
    stop: watch::Sender<bool>,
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
        Self {
            inner: Arc::new(Inner {
                store,
                cfg,
                slots: Arc::new(Semaphore::new(cfg.max_boards)),
                boards: Mutex::new(Boards::default()),
                next_id: AtomicU64::new(0),
                unknown_frames: AtomicU64::new(0),
                stop: watch::channel(false).0,
            }),
        }
    }

    /// The routes of AC-8: `GET /relay/{name}`.
    pub fn router(&self) -> Router {
        Router::new()
            .route("/relay/{name}", get(upgrade))
            .with_state(self.clone())
    }

    fn boards(&self) -> std::sync::MutexGuard<'_, Boards> {
        self.inner
            .boards
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    /// Whether a connection under `name` that completed its hello is open now.
    #[must_use]
    pub fn is_connected(&self, name: &str) -> bool {
        self.boards().connected.contains_key(name)
    }

    /// Asks for a push of the board's applied screen, read from the store when it is sent, and says
    /// whether an open connection that completed its hello took it (AC-17).
    #[must_use]
    pub fn notify_applied(&self, name: &str) -> bool {
        let mut boards = self.boards();
        *boards.applies.entry(name.to_owned()).or_default() += 1;
        match boards.connected.get(name) {
            Some(entry) => {
                entry.push.request();
                true
            }
            None => false,
        }
    }

    /// How many frames of an unknown type were ignored (AC-11 a).
    #[must_use]
    pub fn unknown_frames(&self) -> u64 {
        self.inner.unknown_frames.load(Ordering::Relaxed)
    }

    /// Closes every connection with status 1001 and waits, briefly, for them to end.
    pub async fn shutdown(&self) {
        let _ = self.inner.stop.send(true);
        let all = u32::try_from(self.inner.cfg.max_boards).unwrap_or(u32::MAX);
        let wait = self.inner.cfg.close_grace + Duration::from_millis(500);
        let _ = timeout(wait, self.inner.slots.acquire_many(all)).await;
    }
}

async fn upgrade(
    State(relay): State<Relay>,
    name: Result<Path<String>, PathRejection>,
    ws: Result<WebSocketUpgrade, WebSocketUpgradeRejection>,
) -> Response {
    let Ok(Path(name)) = name else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if !is_board_name(&name) {
        return StatusCode::NOT_FOUND.into_response();
    }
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
            run(relay, name, socket).await;
            drop(permit);
        })
}

enum Ctl {
    Ping,
    Close(u16),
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

/// What happened to the first frame.
enum First {
    Hello(Hello),
    Close(u16),
    Gone,
}

async fn first_frame(socket: &mut WebSocket, cfg: &RelayConfig) -> First {
    let deadline = Instant::now() + cfg.hello_timeout;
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
                return match decode_board_message(&b) {
                    Ok(BoardMessage::Hello(hello)) => First::Hello(hello),
                    Err(e) => {
                        tracing::debug!("first frame refused: {}", e.kind());
                        First::Close(1007)
                    }
                };
            }
        }
    }
}

/// The frame of a config push for a board whose hello gave `panel`, or `None` (logged) when there
/// is nothing to send (AC-10).
fn push_frame(name: &str, panel: &Panel, config: Option<&ScreenConfig>) -> Option<Bytes> {
    let config = config?;
    if &config.panel != panel {
        tracing::warn!(
            board = name,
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
                board = name,
                problems = problems.len(),
                "the applied screen no longer converts to a board screen; nothing sent"
            );
            None
        }
    }
}

struct Writer {
    relay: Relay,
    name: String,
    panel: Panel,
    sink: SplitSink<WebSocket, Message>,
    ctl: mpsc::Receiver<Ctl>,
    push: Arc<Push>,
    /// Told when the applied screen could not be read for a push: the reader then ends the
    /// connection with 1011, so the board reconnects and is sent the screen after its hello.
    store_failed: Arc<Notify>,
}

impl Writer {
    async fn send_push(&mut self, config: Option<&ScreenConfig>) -> bool {
        match push_frame(&self.name, &self.panel, config) {
            Some(frame) => self.sink.send(Message::Binary(frame)).await.is_ok(),
            None => true,
        }
    }

    async fn run(mut self, initial: Option<ScreenConfig>) {
        if !self.send_push(initial.as_ref()).await {
            return;
        }
        let mut failed = false;
        loop {
            tokio::select! {
                biased;
                ctl = self.ctl.recv() => match ctl {
                    Some(Ctl::Ping) => {
                        if self.sink.send(Message::Ping(Bytes::new())).await.is_err() { return }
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
                    match self.relay.inner.store.applied(&self.name).await {
                        Ok(config) => {
                            if !self.send_push(config.as_ref()).await { return }
                        }
                        Err(e) => {
                            tracing::warn!(
                                board = %self.name,
                                "reading the applied screen failed, closing the connection: {e}"
                            );
                            failed = true;
                            self.store_failed.notify_one();
                        }
                    }
                }
            }
        }
    }
}

async fn run(relay: Relay, name: String, mut socket: WebSocket) {
    let cfg = relay.inner.cfg;
    let mut stop = relay.inner.stop.subscribe();
    let first = tokio::select! {
        first = first_frame(&mut socket, &cfg) => first,
        _ = stop.wait_for(|s| *s) => First::Close(1001),
    };
    let hello = match first {
        First::Hello(hello) => hello,
        First::Close(code) => return close_now(socket, code, cfg.close_grace).await,
        First::Gone => return,
    };
    let seen = relay.boards().applies.get(&name).copied().unwrap_or(0);
    let initial = match relay.inner.store.hello(&name, &hello).await {
        Ok(applied) => applied,
        Err(e) => {
            tracing::warn!(board = %name, "recording the hello failed: {e}");
            return close_now(socket, 1011, cfg.close_grace).await;
        }
    };
    let id = relay.inner.next_id.fetch_add(1, Ordering::Relaxed);
    let push = Arc::new(Push::default());
    let replaced = Arc::new(Notify::new());
    let store_failed = Arc::new(Notify::new());
    {
        let mut boards = relay.boards();
        let earlier = boards.connected.insert(
            name.clone(),
            Entry {
                id,
                push: push.clone(),
                replaced: replaced.clone(),
            },
        );
        if let Some(earlier) = earlier {
            earlier.replaced.notify_one();
        }
        if boards.applies.get(&name).copied().unwrap_or(0) != seen {
            push.request();
        }
    }
    tracing::info!(
        board = %name,
        firmware = %hello.firmware_version,
        "board connected with a {}x{} panel",
        hello.panel.width,
        hello.panel.height
    );
    let (sink, stream) = socket.split();
    let (ctl_tx, ctl_rx) = mpsc::channel(4);
    let writer = tokio::spawn(
        Writer {
            relay: relay.clone(),
            name: name.clone(),
            panel: hello.panel.clone(),
            sink,
            ctl: ctl_rx,
            push,
            store_failed: store_failed.clone(),
        }
        .run(initial),
    );
    let code = read_loop(
        &relay,
        &name,
        stream,
        &ctl_tx,
        &replaced,
        &store_failed,
        &mut stop,
    )
    .await;
    {
        let mut boards = relay.boards();
        if boards.connected.get(&name).is_some_and(|e| e.id == id) {
            boards.connected.remove(&name);
        }
    }
    finish(writer, ctl_tx, code, cfg.close_grace).await;
    tracing::info!(board = %name, "board disconnected");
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

/// Reads until the connection ends; returns the close status to send, if any.
async fn read_loop(
    relay: &Relay,
    name: &str,
    mut stream: SplitStream<WebSocket>,
    ctl: &mpsc::Sender<Ctl>,
    replaced: &Notify,
    store_failed: &Notify,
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
                        // A second hello, or any failure but an unknown type, ends the connection.
                        let Err(DecodeError::UnknownType(kind)) = decode_board_message(&b) else {
                            return Some(1007);
                        };
                        relay.inner.unknown_frames.fetch_add(1, Ordering::Relaxed);
                        tracing::debug!(board = name, "ignored a frame of the unknown type {kind:?}");
                    }
                }
            }
            _ = ping.tick() => { let _ = ctl.try_send(Ctl::Ping); }
            () = sleep_until(idle) => return Some(1000),
            () = replaced.notified() => return Some(CLOSE_REPLACED),
            () = store_failed.notified() => return Some(1011),
            _ = stop.wait_for(|s| *s) => return Some(1001),
        }
    }
}
