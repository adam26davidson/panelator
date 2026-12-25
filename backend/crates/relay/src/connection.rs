//! One WebSocket connection: downlink, uplink counting, liveness, and the reason it ended.

use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::time::Duration;

use axum::extract::ws::{CloseFrame, Message, WebSocket};
use bytes::Bytes;
use futures_util::stream::{SplitSink, SplitStream};
use futures_util::{SinkExt, StreamExt};
use panelator_wire::{
    AssetOutcome, AssetResult, BoardMessage, HeldAsset, Hello, decode_board_message,
};

use crate::service::{CLOSE_BAD_SIGNATURE, verify_auth};
use tokio::sync::{Notify, mpsc, oneshot, watch};
use tokio::task::JoinHandle;
use tokio::time::{Instant, interval_at, sleep_until, timeout};

use crate::cbor::is_well_formed;
use crate::challenge::{ChallengeConfig, key_sha256, new_challenge};
use crate::events::{Event, EventSink, Reason};
use crate::push::TimeConfig;
use crate::push::{AssetConfig, Push, drop_frame};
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
    /// The challenge mode, when asked for (spec 235 AC-18).
    pub challenge: Option<ChallengeConfig>,
    /// The `time` message sent after the frames that follow the hello (spec 247 AC-11).
    pub time: Option<TimeConfig>,
    /// The assets and drops of spec 376 AC-17, when asked for.
    pub assets: Option<AssetConfig>,
}

/// How long the stub waits after a begin for the board's answer to a refused asset before it sends the chunks.
const BEGIN_GRACE: Duration = Duration::from_millis(100);

enum Ctl {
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
    ping: Arc<Notify>,
    slot: Arc<Slot>,
    counters: Arc<Counters>,
    down_size: u64,
) -> JoinHandle<bool> {
    tokio::spawn(async move {
        loop {
            tokio::select! {
                biased;
                () = ping.notified() => if sink.send(Message::Ping(Bytes::new())).await.is_err() { break },
                ctl = ctl_rx.recv() => match ctl {
                    Some(Ctl::Send(frame)) => if sink.send(Message::Binary(frame)).await.is_err() { break },
                    Some(Ctl::Close(code)) => {
                        return sink.send(close_message(code)).await.is_ok();
                    }
                    // The peer closed or the connection ended.
                    None => break,
                },
                f = slot.next_frame() => {
                    if sink.send(Message::Binary(f)).await.is_err() { break }
                    slot.written(&counters, down_size);
                }
            }
        }
        // Every exit but the stub's own close: a send the library refused because the peer had closed leaves
        // its reply queued, so flush it here too.
        let _ = sink.flush().await;
        false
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

/// A connection's first binary frame: when it decodes as a hello, reports it and returns true.
fn greet(conn: u64, frame: &[u8], events: &EventSink) -> Option<Hello> {
    let Ok(BoardMessage::Hello(hello)) = decode_board_message(frame) else {
        return None;
    };
    events.emit(&Event::Hello {
        conn,
        firmware_version: hello.firmware_version.clone(),
        panel: hello.panel.clone(),
        bytes: frame.len(),
        assets: hello.assets.clone(),
    });
    Some(hello)
}

/// Sends the drop and the assets the hello does not list (spec 376 AC-17), waiting for nothing but the writer.
/// A result other than `stored` for the asset being sent ends its chunks.
async fn send_assets(
    conn: u64,
    cfg: AssetConfig,
    held: Vec<HeldAsset>,
    events: EventSink,
    ctl_tx: mpsc::Sender<Ctl>,
    mut results: mpsc::UnboundedReceiver<AssetResult>,
) {
    let names = cfg.drops(&held);
    if !names.is_empty() {
        if ctl_tx.send(Ctl::Send(drop_frame(&names))).await.is_err() {
            return;
        }
        events.emit(&Event::Drop { conn, names });
    }
    let refused = |results: &mut mpsc::UnboundedReceiver<AssetResult>, name: &str| {
        let mut refused = false;
        while let Ok(r) = results.try_recv() {
            refused |= r.name == name && r.result != AssetOutcome::Stored;
        }
        refused
    };
    for asset in cfg.pushes(&held) {
        let name = asset.begin.name.clone();
        if ctl_tx.send(Ctl::Send(asset.begin_frame())).await.is_err() {
            return;
        }
        // A board that refuses a begin answers at once; give it the time before the chunks go.
        let early = timeout(BEGIN_GRACE, async {
            while let Some(r) = results.recv().await {
                if r.name == name {
                    return Some(r.result);
                }
            }
            None
        })
        .await;
        let mut stop = matches!(early, Ok(Some(o)) if o != AssetOutcome::Stored);
        if !stop {
            for chunk in asset.chunk_frames() {
                if refused(&mut results, &name) {
                    stop = true;
                    break;
                }
                if ctl_tx.send(Ctl::Send(chunk)).await.is_err() {
                    return;
                }
            }
        }
        if !stop {
            events.emit(&Event::Asset {
                conn,
                name,
                bytes: asset.begin.bytes,
            });
        }
    }
    // What follows (the push, the `time`) is sent without waiting, and is lost when the queue is full: a board
    // that refused an asset may still be reading the chunks sent before its answer. Wait until it has them all.
    if let Ok(room) = ctl_tx.reserve_many(ctl_tx.max_capacity()).await {
        drop(room);
    }
}

/// Sends the configured push, when there is one, and reports it.
fn send_push(conn: u64, push: Option<&Push>, events: &EventSink, ctl_tx: &mpsc::Sender<Ctl>) {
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

/// Sends the `time` message, when asked for, and reports it.
fn send_time(conn: u64, time: Option<&TimeConfig>, events: &EventSink, ctl_tx: &mpsc::Sender<Ctl>) {
    if let Some(time) = time {
        let frame = time.frame();
        if ctl_tx.try_send(Ctl::Send(frame.bytes.clone())).is_ok() {
            events.emit(&Event::Time {
                conn,
                unix_ms: frame.unix_ms,
                timezone: time.timezone.clone(),
                rule: time.rule.clone(),
                bytes: frame.bytes.len(),
            });
        }
    }
}

/// How a board's answer to the challenge ended.
enum Answer {
    /// Valid; the connection goes on.
    Continue,
    /// Valid, and the board was told to reset; the connection closes with 1000.
    Reset,
    /// Not valid: close with this code.
    Fail(u16),
}

/// Checks the first binary frame after a challenge that is not a filler frame (spec 470: the
/// caller passes filler over and does not move the moment the answer is due), reports it, and sends what the options ask for.
fn check_auth(
    conn: u64,
    frame: &[u8],
    nonce: &[u8],
    cfg: &ChallengeConfig,
    events: &EventSink,
    ctl_tx: &mpsc::Sender<Ctl>,
) -> Answer {
    let Ok(BoardMessage::Auth(auth)) = decode_board_message(frame) else {
        return Answer::Fail(1008);
    };
    let key = verify_auth(&auth, nonce);
    let point = key
        .map(|k| k.to_vec())
        .or_else(|| panelator_wire::decode_base64url(&auth.public_key, 65));
    events.emit(&Event::Auth {
        conn,
        key_sha256: key_sha256(&point.unwrap_or_default()),
        valid: key.is_some(),
    });
    if key.is_none() {
        return Answer::Fail(CLOSE_BAD_SIGNATURE);
    }
    if let Some(followup) = &cfg.followup {
        if ctl_tx.try_send(Ctl::Send(followup.frame())).is_err() {
            return Answer::Fail(1011);
        }
        events.emit(&Event::Sent {
            conn,
            message_type: followup.type_name(),
        });
        if *followup == crate::challenge::Followup::FactoryReset {
            return Answer::Reset;
        }
    }
    Answer::Continue
}

/// Reads on, discarding every frame, until the peer's close, the end of the stream or the close wait. Dropping a
/// socket with unread data resets the connection, and the reset can discard the close frame before the peer has
/// read it. A short wait: a peer that does not echo must not hold the stub.
///
/// `errored`: the library's stream ended on a read error that is not the transport ending (a frame over its
/// limits, a text frame that is not UTF-8, another protocol violation), after which it reads nothing more; the
/// same holds when such an error comes during the wait. The socket is then held for the rest of the wait, so
/// that the peer can read the close frame before the unread data it sent makes the dropped socket reset. A read
/// error that is the transport ending (`PeerLost`) ends the wait at once.
async fn drain_after_close(stream: &mut SplitStream<WebSocket>, wait: Duration, errored: bool) {
    let _ = timeout(wait, async {
        let mut hold = errored;
        loop {
            match stream.next().await {
                Some(Ok(Message::Close(_))) => return,
                Some(Ok(_)) => {}
                Some(Err(e)) => {
                    hold |= classify(&e) != Reason::PeerLost;
                    break;
                }
                None => break,
            }
        }
        if hold {
            std::future::pending::<()>().await;
        }
    })
    .await;
}

/// Runs the connection until one reason ends it, then emits `disconnected`.
#[allow(
    clippy::too_many_lines,
    reason = "one select loop holds the connection's whole state machine"
)]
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
        challenge,
        time,
        assets,
    } = ctx;
    events.emit(&Event::Connected { conn, peer });
    let counters = Arc::new(Counters::default());
    let slot = Arc::new(Slot::default());
    let (sink, mut stream) = socket.split();
    let (ctl_tx, ctl_rx) = mpsc::channel::<Ctl>(4);

    let ping_notify = Arc::new(Notify::new());
    let writer = spawn_writer(
        sink,
        ctl_rx,
        ping_notify.clone(),
        slot.clone(),
        counters.clone(),
        down_size,
    );
    // With a screen to push, the filler waits for the first frame so that the push comes before any of it.
    let start_filler = || {
        tokio::spawn(generate(
            down_rate,
            frame.clone(),
            slot.clone(),
            counters.clone(),
        ))
    };
    let mut generator =
        if push.is_some() || challenge.is_some() || time.is_some() || assets.is_some() {
            None
        } else {
            Some(start_filler())
        };
    let mut first_frame = true;
    // The assets a hello listed, the task sending them and its end, and where the board's results go.
    let mut hello_assets: Option<Vec<HeldAsset>> = None;
    let mut asset_task: Option<JoinHandle<()>> = None;
    let mut asset_done: Option<oneshot::Receiver<()>> = None;
    let mut results_tx: Option<mpsc::UnboundedSender<AssetResult>> = None;
    // What follows the assets: the push, the `time` and the filler.
    macro_rules! finish_hello {
        () => {{
            send_push(conn, push.as_ref(), &events, &ctl_tx);
            send_time(conn, time.as_ref(), &events, &ctl_tx);
            if generator.is_none() {
                generator = Some(start_filler());
            }
        }};
    }
    macro_rules! after_hello {
        () => {{
            if let (Some(cfg), Some(held)) = (&assets, &hello_assets) {
                let (rtx, rrx) = mpsc::unbounded_channel();
                results_tx = Some(rtx);
                let (done_tx, done_rx) = oneshot::channel();
                asset_done = Some(done_rx);
                let (cfg, held, events, ctl_tx) =
                    (cfg.clone(), held.clone(), events.clone(), ctl_tx.clone());
                asset_task = Some(tokio::spawn(async move {
                    send_assets(conn, cfg, held, events, ctl_tx, rrx).await;
                    let _ = done_tx.send(());
                }));
            } else {
                finish_hello!();
            }
        }};
    }
    // After a challenge: the nonce and the moment the answer is due. The answer is the first binary
    // frame that is not a filler frame (spec 470); filler frames do not move the moment it is due.
    let mut awaiting: Option<(Vec<u8>, Instant)> = None;

    let mut ping = interval_at(
        Instant::now() + timings.ping_interval,
        timings.ping_interval,
    );
    let mut stats = interval_at(Instant::now() + stats_interval, stats_interval);
    let mut idle_deadline = Instant::now() + timings.idle_timeout;
    let mut close_code = None;
    let mut errored = false;
    let reason = loop {
        tokio::select! {
            msg = stream.next() => {
                idle_deadline = Instant::now() + timings.idle_timeout;
                match msg {
                    None => break Reason::PeerLost,
                    Some(Err(e)) => {
                        errored = true;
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
                        if awaiting.is_some() && crate::cbor::is_filler_frame(&b) {
                            // The test image's filler while the answer is awaited (spec 470): counted
                            // above, otherwise passed over; `awaiting` and its due moment stay.
                        } else if let Some((nonce, _)) = awaiting.take() {
                            let cfg = challenge.as_ref().expect("a challenge was sent");
                            match check_auth(conn, &b, &nonce, cfg, &events, &ctl_tx) {
                                Answer::Continue => after_hello!(),
                                Answer::Reset => {
                                    close_code = Some(1000);
                                    break Reason::FactoryReset;
                                }
                                Answer::Fail(code) => {
                                    close_code = Some(code);
                                    break Reason::AuthFailed;
                                }
                            }
                        } else if std::mem::take(&mut first_frame) {
                            let greeting = greet(conn, &b, &events);
                            let hello = greeting.is_some();
                            hello_assets = greeting.and_then(|h| h.assets);
                            let challenged = match (&challenge, hello) {
                                (Some(cfg), true) => match new_challenge() {
                                    Ok((nonce, frame)) if ctl_tx.try_send(Ctl::Send(frame.clone())).is_ok() => {
                                        awaiting = Some((nonce, Instant::now() + cfg.auth_timeout));
                                        true
                                    }
                                    _ => {
                                        close_code = Some(1011);
                                        break Reason::Error;
                                    }
                                },
                                _ => false,
                            };
                            if !challenged {
                                if hello {
                                    after_hello!();
                                } else if generator.is_none() {
                                    generator = Some(start_filler());
                                }
                            }
                        } else if let Some(tx) = &results_tx
                            && let Ok(BoardMessage::AssetResult(r)) = decode_board_message(&b)
                        {
                            events.emit(&Event::AssetResult {
                                conn,
                                name: r.name.clone(),
                                result: r.result,
                            });
                            let _ = tx.send(r);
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
            _ = ping.tick() => ping_notify.notify_one(),
            () = async {
                match asset_done.as_mut() {
                    Some(done) => { let _ = done.await; }
                    None => std::future::pending().await,
                }
            } => {
                asset_done = None;
                finish_hello!();
            }
            _ = stats.tick() => events.emit(&Event::Stats { conn, counts: counters.snapshot() }),
            () = sleep_until(idle_deadline) => break Reason::Timeout,
            () = async {
                match &awaiting {
                    Some((_, due)) => sleep_until(*due).await,
                    None => std::future::pending().await,
                }
            } => {
                close_code = Some(1008);
                break Reason::AuthFailed;
            }
            _ = shutdown.wait_for(|stopping| *stopping) => {
                close_code = Some(1001);
                break Reason::Shutdown;
            }
        }
    };

    if let Some(task) = asset_task {
        task.abort();
    }
    if let Some(generator) = generator {
        generator.abort();
    }
    let mut writer = writer;
    // Include a full control queue in the write grace, rather than losing the close
    // to try_send. The writer reports whether our close actually reached the wire.
    let sent_close = timeout(timings.close_grace, async {
        if let Some(code) = close_code {
            let _ = ctl_tx.send(Ctl::Close(code)).await;
        }
        drop(ctl_tx);
        (&mut writer).await.unwrap_or(false)
    })
    .await;
    let sent_close = if let Ok(sent) = sent_close {
        sent
    } else {
        writer.abort();
        let _ = writer.await;
        false
    };
    if sent_close {
        drain_after_close(&mut stream, timings.close_wait, errored).await;
    }
    events.emit(&Event::Disconnected {
        conn,
        reason,
        counts: counters.snapshot(),
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use panelator_wire::ASSET_CHUNK_BYTES;

    /// Spec 376 AC-17 with a slow board: the refusal comes while chunks sent before it still wait in the queue,
    /// and the sender does not end (so the push is not sent, and lost) until the writer has taken them.
    #[tokio::test]
    async fn the_asset_sender_ends_only_once_the_queue_is_empty() {
        // 4096 x 40 x 1: thirty chunks.
        let cfg = AssetConfig::new(
            vec![("big".into(), 4096, 40, 1, vec![7; 30 * ASSET_CHUNK_BYTES])],
            vec![],
        )
        .unwrap();
        let (ctl_tx, mut ctl_rx) = mpsc::channel::<Ctl>(4);
        let (results_tx, results_rx) = mpsc::unbounded_channel();
        let events = EventSink::new(std::io::sink());
        let mut sender = tokio::spawn(send_assets(
            7,
            cfg,
            Vec::new(),
            events,
            ctl_tx.clone(),
            results_rx,
        ));
        // The writer takes nothing: the begin and three chunks fill the queue.
        timeout(Duration::from_secs(5), async {
            while ctl_tx.capacity() > 0 {
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        })
        .await
        .expect("the queue fills");
        results_tx
            .send(AssetResult {
                name: "big".into(),
                result: AssetOutcome::NoSpace,
            })
            .unwrap();
        // The writer takes one frame: the sender sees the refusal and sends no further chunk, but waits.
        assert!(ctl_rx.recv().await.is_some());
        assert!(
            timeout(Duration::from_millis(300), &mut sender)
                .await
                .is_err(),
            "the sender ended with frames still queued"
        );
        // The writer takes the rest; the sender ends once nothing is queued.
        let mut taken = 1;
        timeout(Duration::from_secs(5), async {
            while !sender.is_finished() {
                match ctl_rx.try_recv() {
                    Ok(_) => taken += 1,
                    Err(_) => tokio::time::sleep(Duration::from_millis(5)).await,
                }
            }
        })
        .await
        .expect("the sender ends once the queue is empty");
        sender.await.unwrap();
        assert!(ctl_rx.try_recv().is_err(), "a frame was still queued");
        assert!(
            taken <= 5,
            "{taken} frames were sent, more than the begin and the chunks queued before the refusal"
        );
        assert!(ctl_tx.try_send(Ctl::Close(1000)).is_ok());
    }
}
