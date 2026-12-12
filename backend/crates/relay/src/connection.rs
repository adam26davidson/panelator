//! One WebSocket connection: downlink, uplink counting, liveness, and the reason it ended.

use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::time::Duration;

use axum::extract::ws::{CloseFrame, Message, WebSocket};
use bytes::Bytes;
use futures_util::stream::{SplitSink, SplitStream};
use futures_util::{SinkExt, StreamExt};
use panelator_wire::{BoardMessage, decode_board_message};
use tokio::sync::{mpsc, watch};
use tokio::task::JoinHandle;
use tokio::time::{Instant, interval_at, sleep_until, timeout};

use crate::cbor::is_well_formed;
use crate::events::{Event, EventSink, Reason};
use crate::push::Push;
use crate::server::Timings;
use crate::traffic::{Counters, Slot, generate};

/// What a connection needs besides its socket.
pub struct Context {
    /// The connection's number.
    pub conn: u64,
    /// Where events go.
    pub events: EventSink,
    /// The peer's address.
    pub peer: std::net::SocketAddr,
    /// Frames per second down.
    pub down_rate: u32,
    /// The frame sent down, built once.
    pub frame: Bytes,
    /// The content length of the frame.
    pub down_size: u64,
    /// Largest binary frame accepted.
    pub max_up_size: usize,
    /// Seconds between stats.
    pub stats_interval: Duration,
    /// The timings.
    pub timings: Timings,
    /// True once the stub is stopping.
    pub shutdown: watch::Receiver<bool>,
    /// The config push sent after a board's hello.
    pub push: Option<Push>,
}

enum Ctl {
    Ping,
    Send(Bytes),
    Close(u16),
}

fn close_message(code: u16) -> Message {
    Message::Close(Some(CloseFrame {
        code,
        reason: "".into(),
    }))
}

/// Whether a read error means the transport was lost rather than the protocol broken.
fn classify(e: &axum::Error) -> Reason {
    let text = e.to_string();
    if text.contains("Space limit") {
        Reason::TooBig
    } else if text.contains("IO error")
        || text.contains("without closing handshake")
        || text.contains("Connection closed")
    {
        Reason::PeerLost
    } else {
        Reason::Error
    }
}

fn spawn_writer(
    mut sink: SplitSink<WebSocket, Message>,
    mut ctl_rx: mpsc::Receiver<Ctl>,
    slot: Arc<Slot>,
    counters: Arc<Counters>,
    down_size: u64,
) -> JoinHandle<()> {
    tokio::spawn(async move {
        loop {
            tokio::select! {
                biased;
                ctl = ctl_rx.recv() => match ctl {
                    Some(Ctl::Ping) => if sink.send(Message::Ping(Bytes::new())).await.is_err() { break },
                    Some(Ctl::Send(frame)) => if sink.send(Message::Binary(frame)).await.is_err() { break },
                    Some(Ctl::Close(code)) => {
                        let _ = sink.send(close_message(code)).await;
                        break;
                    }
                    None => break,
                },
                f = slot.next_frame() => {
                    if sink.send(Message::Binary(f)).await.is_err() { break }
                    slot.written(&counters, down_size);
                }
            }
        }
    })
}

/// Counts one binary frame received: its length, and whether it was well-formed CBOR.
fn count_received(counters: &Counters, frame: &[u8]) {
    counters.received.fetch_add(1, Ordering::Relaxed);
    counters
        .received_bytes
        .fetch_add(frame.len() as u64, Ordering::Relaxed);
    if !is_well_formed(frame) {
        counters.malformed.fetch_add(1, Ordering::Relaxed);
    }
}

/// A connection's first binary frame: when it decodes as a hello, reports it and sends the configured push.
fn greet(
    conn: u64,
    frame: &[u8],
    push: Option<&Push>,
    events: &EventSink,
    ctl_tx: &mpsc::Sender<Ctl>,
) {
    let Ok(BoardMessage::Hello(hello)) = decode_board_message(frame) else {
        return;
    };
    events.emit(&Event::Hello {
        conn,
        firmware_version: hello.firmware_version,
        panel: hello.panel,
        bytes: frame.len(),
    });
    if let Some(push) = push
        && ctl_tx.try_send(Ctl::Send(push.bytes.clone())).is_ok()
    {
        events.emit(&Event::Push {
            conn,
            bytes: push.bytes.len(),
            sha256: push.sha256.clone(),
        });
    }
}

/// Reads on until the board echoes the close. Dropping a socket with unread data resets the connection, and the
/// reset can discard the close frame before the board has read it. A short wait: a client that does not echo
/// must not hold the stub.
async fn drain_after_shutdown(
    reason: &Reason,
    stream: &mut SplitStream<WebSocket>,
    grace: Duration,
) {
    if *reason != Reason::Shutdown {
        return;
    }
    let _ = timeout(grace.min(Duration::from_millis(250)), async {
        while let Some(Ok(message)) = stream.next().await {
            if matches!(message, Message::Close(_)) {
                break;
            }
        }
    })
    .await;
}

/// Runs the connection until one reason ends it, then emits `disconnected`.
pub async fn run(socket: WebSocket, ctx: Context) {
    let Context {
        conn,
        events,
        peer,
        down_rate,
        frame,
        down_size,
        max_up_size,
        stats_interval,
        timings,
        mut shutdown,
        push,
    } = ctx;
    events.emit(&Event::Connected { conn, peer });
    let counters = Arc::new(Counters::default());
    let slot = Arc::new(Slot::default());
    let (sink, mut stream) = socket.split();
    let (ctl_tx, ctl_rx) = mpsc::channel::<Ctl>(4);

    let writer = spawn_writer(sink, ctl_rx, slot.clone(), counters.clone(), down_size);
    // With a screen to push, the filler waits for the first frame so that the push comes before any of it.
    let start_filler = || {
        tokio::spawn(generate(
            down_rate,
            frame.clone(),
            slot.clone(),
            counters.clone(),
        ))
    };
    let mut generator = if push.is_some() {
        None
    } else {
        Some(start_filler())
    };
    let mut first_frame = true;

    let mut ping = interval_at(
        Instant::now() + timings.ping_interval,
        timings.ping_interval,
    );
    let mut stats = interval_at(Instant::now() + stats_interval, stats_interval);
    let mut idle_deadline = Instant::now() + timings.idle_timeout;
    let mut close_code = None;
    let reason = loop {
        tokio::select! {
            msg = stream.next() => {
                idle_deadline = Instant::now() + timings.idle_timeout;
                match msg {
                    None => break Reason::PeerLost,
                    Some(Err(e)) => {
                        let reason = classify(&e);
                        if reason == Reason::TooBig { close_code = Some(1009); }
                        break reason;
                    }
                    Some(Ok(Message::Binary(b))) => {
                        if b.len() > max_up_size {
                            close_code = Some(1009);
                            break Reason::TooBig;
                        }
                        count_received(&counters, &b);
                        if std::mem::take(&mut first_frame) {
                            greet(conn, &b, push.as_ref(), &events, &ctl_tx);
                            if generator.is_none() {
                                generator = Some(start_filler());
                            }
                        }
                    }
                    Some(Ok(Message::Text(_))) => {
                        close_code = Some(1003);
                        break Reason::TextFrame;
                    }
                    Some(Ok(Message::Close(_))) => break Reason::PeerClosed,
                    Some(Ok(Message::Ping(_) | Message::Pong(_))) => {}
                }
            }
            _ = ping.tick() => { let _ = ctl_tx.try_send(Ctl::Ping); }
            _ = stats.tick() => events.emit(&Event::Stats { conn, counts: counters.snapshot() }),
            () = sleep_until(idle_deadline) => break Reason::Timeout,
            _ = shutdown.wait_for(|stopping| *stopping) => {
                close_code = Some(1001);
                break Reason::Shutdown;
            }
        }
    };

    if let Some(generator) = generator {
        generator.abort();
    }
    if let Some(code) = close_code {
        let _ = ctl_tx.try_send(Ctl::Close(code));
    }
    drop(ctl_tx);
    let mut writer = writer;
    if timeout(timings.close_grace, &mut writer).await.is_err() {
        writer.abort();
    }
    drain_after_shutdown(&reason, &mut stream, timings.close_grace).await;
    events.emit(&Event::Disconnected {
        conn,
        reason,
        counts: counters.snapshot(),
    });
}
