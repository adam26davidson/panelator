//! The server's routes of a board's reports (spec 348 AC-7 to AC-9, AC-12, third bullet), against a
//! database and a WebSocket client playing the board.

mod common;

use std::io::Write;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use common::*;
use futures_util::SinkExt;
use panelator_relay::service::RelayConfig;
use panelator_wire::{
    BoardMessage, LogLevel, LogLine, WidgetError, WidgetErrorKind, WidgetLogs, encode,
};
use serde_json::{Value, json};
use sqlx::PgPool;
use tokio::net::TcpSocket;
use tokio::sync::Barrier;
use tokio_tungstenite::tungstenite::Message;

const WAIT: Duration = Duration::from_secs(5);

fn hex(frame: &[u8]) -> String {
    ring::digest::digest(&ring::digest::SHA256, frame)
        .as_ref()
        .iter()
        .fold(String::new(), |mut out, b| {
            std::fmt::Write::write_fmt(&mut out, format_args!("{b:02x}")).unwrap();
            out
        })
}

/// A claimed board running a screen with the placement `p`.
struct Running {
    board: TestBoard,
    id: String,
    /// The digest of the push.
    screen: String,
    /// The path of the screen's apply.
    apply: String,
}

impl Running {
    fn reports(&self) -> String {
        format!("/api/v0/boards/{}/reports", self.id)
    }
    fn live(&self) -> String {
        format!("/api/v0/boards/{}/live", self.id)
    }

    async fn send(&mut self, message: &BoardMessage) {
        self.board
            .send(Message::Binary(encode(message).into()))
            .await
            .unwrap();
    }

    async fn log(&mut self, texts: &[&str]) {
        let message = BoardMessage::WidgetLogs(WidgetLogs {
            screen: self.screen.clone(),
            lines: texts
                .iter()
                .map(|text| LogLine {
                    placement: "p".into(),
                    level: LogLevel::Warn,
                    text: (*text).into(),
                })
                .collect(),
        });
        self.send(&message).await;
    }

    async fn error(&mut self, detail: &str) {
        let message = BoardMessage::WidgetError(WidgetError {
            screen: self.screen.clone(),
            placement: "p".into(),
            error: WidgetErrorKind::Load,
            detail: detail.into(),
        });
        self.send(&message).await;
    }

    async fn apply_again(&mut self, a: SocketAddr) {
        let r = send_json(a, "POST", &self.apply, &json!({ "revision": 1 })).await;
        assert_eq!(r.status, 200, "{}", r.body);
    }
}

async fn running(backend: &Backend, name: &str) -> Running {
    let a = backend.addr;
    let mut board = board(a, &backend.relay, name, 64, 32).await;
    let id = board_id(a, name).await;
    let config = json!({
        "panel": { "width": 64, "height": 32 },
        "placements": [{
            "id": "p",
            "widget": { "namespace": "example", "name": "digital-clock", "version": "1.0.0" },
            "x": 0, "y": 0, "width": 64, "height": 32, "z": 0, "config": {}
        }]
    });
    let created = send_json(
        a,
        "POST",
        &format!("/api/v0/boards/{id}/screens"),
        &json!({ "name": "s", "config": config }),
    )
    .await;
    assert_eq!(created.status, 201, "{}", created.body);
    let apply = format!(
        "/api/v0/boards/{id}/screens/{}/apply",
        created.body["id"].as_str().unwrap()
    );
    let r = send_json(a, "POST", &apply, &json!({ "revision": 1 })).await;
    assert_eq!(r.status, 200, "{}", r.body);
    let frame = next_binary(&mut board.ws, WAIT).await.expect("a push");
    Running {
        board,
        id,
        screen: hex(&frame),
        apply,
    }
}

/// Asks for the reports until `done` accepts them.
async fn reports_until(a: SocketAddr, path: &str, done: impl Fn(&Value) -> bool) -> Value {
    tokio::time::timeout(Duration::from_secs(20), async {
        loop {
            let r = get(a, path).await;
            assert_eq!(r.status, 200, "{}", r.body);
            if done(&r.body) {
                return r.body;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("the reports")
}

fn texts(lines: &Value) -> Vec<String> {
    lines
        .as_array()
        .unwrap()
        .iter()
        .map(|l| l["text"].as_str().unwrap().to_owned())
        .collect()
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn a_report_reaches_the_reads_and_an_open_stream_until_an_apply(pool: PgPool) {
    let (backend, _dir) = start(pool).await;
    let a = backend.addr;
    let mut r = running(&backend, "kitchen").await;
    let empty = json!({ "errors": [], "logs": [] });
    assert_eq!(get(a, &r.reports()).await.body, empty);
    let mut stream = Sse::open(a, &r.live()).await;
    assert_eq!(stream.status, 200);
    assert_eq!(stream.headers["content-type"], "text/event-stream");
    assert_eq!(stream.headers["cache-control"], "no-store");
    let first = stream.block().await.unwrap();
    assert_eq!(first[0], "retry: 1000");
    assert_eq!(first.len(), 2, "{first:?}");
    assert_eq!(
        first[1]
            .strip_prefix("data: ")
            .map(serde_json::from_str::<Value>)
            .unwrap()
            .unwrap(),
        json!({ "type": "reports", "reports": empty })
    );
    r.log(&["no forecast\nyet"]).await;
    let event = stream.event().await.unwrap();
    assert_eq!(event["type"], "widget_logs");
    assert_eq!(event["lines"][0]["text"], "no forecast\nyet");
    assert_eq!(event["lines"][0]["level"], "warn");
    assert_eq!(event["lines"][0]["placement"], "p");
    let received = event["lines"][0]["received_at"].as_str().unwrap();
    assert!(received.ends_with('Z'), "{received}");
    r.error("import").await;
    let event = stream.event().await.unwrap();
    assert_eq!(event["type"], "widget_errors");
    assert_eq!(event["errors"][0]["error"], "load");
    assert_eq!(event["errors"][0]["detail"], "import");
    let read = get(a, &r.reports()).await.body;
    assert_eq!(read["errors"], event["errors"]);
    assert_eq!(texts(&read["logs"]), ["no forecast\nyet"]);
    r.apply_again(a).await;
    assert_eq!(
        stream.event().await.unwrap(),
        json!({ "type": "widget_errors", "errors": [] })
    );
    let read = get(a, &r.reports()).await.body;
    assert_eq!(read["errors"], json!([]));
    assert_eq!(texts(&read["logs"]).len(), 1);
    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn a_report_accepted_while_a_stream_opens_is_seen_exactly_once(pool: PgPool) {
    let dir = manifests_dir();
    let opening = Arc::new(Barrier::new(2));
    let cfg = RelayConfig::default();
    let backend = start_gated(pool, Some(dir.path()), &[], cfg, Some(opening.clone())).await;
    let a = backend.addr;
    let mut r = running(&backend, "kitchen").await;
    let live = r.live();
    let open = tokio::spawn(async move { Sse::open(a, &live).await });
    let step = || async {
        tokio::time::timeout(Duration::from_secs(20), opening.wait())
            .await
            .expect("the stream is opening");
    };
    // The follower is registered and the stream has sent nothing: a report is accepted now.
    step().await;
    r.log(&["during"]).await;
    reports_until(a, &r.reports(), |body| texts(&body["logs"]) == ["during"]).await;
    step().await;
    let mut stream = open.await.unwrap();
    let first = stream.event().await.unwrap();
    assert_eq!(first["type"], "reports");
    assert_eq!(texts(&first["reports"]["logs"]), ["during"]);
    // The next event is the next report: the first one is not given again.
    r.log(&["after"]).await;
    let event = stream.event().await.unwrap();
    assert_eq!(event["type"], "widget_logs");
    assert_eq!(texts(&event["lines"]), ["after"]);
    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn only_the_owner_reads_and_an_allowed_origin_has_its_headers(pool: PgPool) {
    let dir = manifests_dir();
    let origin = "http://editor.test:5173";
    let backend = start_with(pool, Some(dir.path()), &[origin]).await;
    let a = backend.addr;
    let r = running(&backend, "kitchen").await;
    let other = backend.sign_in("other@example.com").await;
    for path in [r.reports(), r.live()] {
        let answer = request(a, "GET", &path, &[("cookie", &other)], None).await;
        assert_eq!(
            (answer.status, answer.body["error"].as_str()),
            (404, Some("not_found")),
            "{path}"
        );
        let answer = request(a, "GET", &path, &[("cookie", "")], None).await;
        assert_eq!(answer.status, 401, "{path}");
        let answer = request(a, "GET", &path, &[("origin", "http://else.test")], None).await;
        assert_eq!(answer.status, 403, "{path}");
    }
    for path in ["/api/v0/boards/x/reports", "/api/v0/boards/x/live"] {
        let answer = get(a, path).await;
        assert_eq!(
            (answer.status, answer.body["error"].as_str()),
            (400, Some("bad_request")),
            "{path}"
        );
    }
    let tcp = tokio::net::TcpStream::connect(a).await.unwrap();
    let stream = Sse::open_over(tcp, a, &r.live(), &[("origin", origin)]).await;
    assert_eq!(stream.status, 200);
    assert_eq!(stream.headers["access-control-allow-origin"], origin);
    assert_eq!(stream.headers["access-control-allow-credentials"], "true");
    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn a_stream_ends_by_age_with_a_comment_while_quiet(pool: PgPool) {
    let dir = manifests_dir();
    let cfg = RelayConfig {
        stream_lifetime: Duration::from_secs(40),
        stream_keep_alive: Duration::from_secs(15),
        ..RelayConfig::default()
    };
    let backend = start_configured(pool, Some(dir.path()), &[], cfg).await;
    let r = running(&backend, "kitchen").await;
    let mut stream = Sse::open(backend.addr, &r.live()).await;
    assert!(stream.event().await.is_some());
    // From here the clock is the test's: it moves only as far as the test says, or, with
    // everything idle, to the next timer. A slow machine changes neither.
    tokio::time::pause();
    let paused = tokio::time::Instant::now();
    for seconds in [15, 30] {
        tokio::time::advance(Duration::from_secs(seconds).saturating_sub(paused.elapsed())).await;
        let comment = stream.block().await.unwrap();
        assert!(comment[0].starts_with(':'), "{comment:?}");
        assert!(paused.elapsed() < Duration::from_secs(40));
    }
    tokio::time::advance(Duration::from_secs(40).saturating_sub(paused.elapsed())).await;
    assert_eq!(stream.block().await, None);
    tokio::time::resume();
    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn a_stream_ends_with_a_factory_reset_an_account_deletion_and_a_stop(pool: PgPool) {
    let (backend, _dir) = start(pool).await;
    let a = backend.addr;
    let reset = running(&backend, "reset").await;
    let deleted = running(&backend, "deleted").await;
    let mut first = Sse::open(a, &reset.live()).await;
    let mut second = Sse::open(a, &deleted.live()).await;
    assert!(first.event().await.is_some());
    assert!(second.event().await.is_some());
    let answer = request(
        a,
        "POST",
        &format!("/api/v0/boards/{}/factory-reset", reset.id),
        &[],
        None,
    )
    .await;
    assert_eq!(answer.status, 200, "{}", answer.body);
    assert_eq!(first.block().await, None);
    assert_eq!(get(a, &reset.reports()).await.status, 404);
    let answer = request(a, "DELETE", "/api/v0/account", &[], None).await;
    assert_eq!(answer.status, 204, "{}", answer.body);
    assert_eq!(second.block().await, None);

    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn a_stop_ends_open_streams_within_five_seconds(pool: PgPool) {
    let (backend, _dir) = start(pool).await;
    let a = backend.addr;
    let r = running(&backend, "kitchen").await;
    let mut read = Sse::open(a, &r.live()).await;
    // One whose client reads nothing, with more waiting than the sockets hold.
    let mut r = r;
    let socket = TcpSocket::new_v4().unwrap();
    socket.set_recv_buffer_size(4096).unwrap();
    let tcp = socket.connect(a).await.unwrap();
    let _unread = Sse::open_over(tcp, a, &r.live(), &[]).await;
    assert!(read.event().await.is_some());
    let long = "\u{1}".repeat(256);
    for _ in 0..600 {
        r.log(&[long.as_str(); 16]).await;
        assert!(read.event().await.is_some());
    }
    let stopping = tokio::time::Instant::now();
    let stopped = tokio::spawn(backend.stop());
    assert_eq!(read.block().await, None);
    stopped.await.unwrap();
    assert!(stopping.elapsed() < Duration::from_secs(5));
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn the_seventeenth_stream_is_refused_until_one_leaves(pool: PgPool) {
    let dir = manifests_dir();
    // A short keep-alive: a client that left is noticed when the server next writes.
    let cfg = RelayConfig {
        stream_keep_alive: Duration::from_millis(50),
        ..RelayConfig::default()
    };
    let backend = start_configured(pool, Some(dir.path()), &[], cfg).await;
    let a = backend.addr;
    let r = running(&backend, "kitchen").await;
    let mut open = Vec::new();
    for _ in 0..16 {
        let stream = Sse::open(a, &r.live()).await;
        assert_eq!(stream.status, 200);
        open.push(stream);
    }
    let refused = get(a, &r.live()).await;
    assert_eq!(
        (refused.status, refused.body["error"].as_str()),
        (429, Some("too_many_requests"))
    );
    drop(open.pop());
    tokio::time::timeout(Duration::from_secs(20), async {
        while Sse::open(a, &r.live()).await.status != 200 {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("a place comes free");
    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn a_slow_client_is_sent_the_state_again_and_delays_nobody(pool: PgPool) {
    let (backend, _dir) = start(pool).await;
    let a = backend.addr;
    let mut r = running(&backend, "kitchen").await;
    let socket = TcpSocket::new_v4().unwrap();
    socket.set_recv_buffer_size(4096).unwrap();
    let tcp = socket.connect(a).await.unwrap();
    let mut slow = Sse::open_over(tcp, a, &r.live(), &[]).await;
    let mut quick = Sse::open(a, &r.live()).await;
    assert_eq!(quick.event().await.unwrap()["type"], "reports");
    // A batch is some 25 KB of JSON; 600 of them are more than the socket buffers hold.
    let long = "\u{1}".repeat(256);
    // Read all along, while the slow one is not: it has the last line.
    let reading = tokio::spawn(async move {
        loop {
            let event = quick.event().await.unwrap();
            // A state in place of a backlog holds the newest lines too.
            let lines = if event["type"] == "reports" {
                &event["reports"]["logs"]
            } else {
                &event["lines"]
            };
            if texts(lines).last().map(String::as_str) == Some("last") {
                return;
            }
        }
    });
    for _ in 0..600 {
        r.log(&[long.as_str(); 16]).await;
        tokio::time::sleep(Duration::from_millis(1)).await;
    }
    r.log(&["last"]).await;
    reports_until(a, &r.reports(), |body| {
        body["logs"].as_array().unwrap().last().map(|l| &l["text"]) == Some(&json!("last"))
    })
    .await;
    reading.await.unwrap();
    let mut seen = 0;
    loop {
        let event = slow.event().await.unwrap();
        seen += 1;
        assert!(seen < 700, "no state came");
        if event["type"] == "reports" && seen > 1 {
            let lines = texts(&event["reports"]["logs"]);
            if lines.last().map(String::as_str) == Some("last") {
                break;
            }
        }
    }
    assert!(seen < 600, "{seen} events: none was dropped");
    backend.stop().await;
}

#[derive(Clone, Default)]
struct Capture(Arc<Mutex<Vec<u8>>>);

impl Write for Capture {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(buf);
        Ok(buf.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

/// Run by nextest, which gives each test its own process: the subscriber is the process's.
#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn nothing_logged_holds_a_reported_text(pool: PgPool) {
    let capture = Capture::default();
    let writer = capture.clone();
    tracing::subscriber::set_global_default(
        tracing_subscriber::fmt()
            .with_max_level(tracing::Level::TRACE)
            .with_writer(move || writer.clone())
            .finish(),
    )
    .expect("this test runs in its own process");
    let (backend, _dir) = start(pool).await;
    let a = backend.addr;
    let mut r = running(&backend, "kitchen").await;
    let mut stream = Sse::open(a, &r.live()).await;
    assert!(stream.event().await.is_some());
    r.log(&["kept-s3cret"]).await;
    r.error("detail-s3cret").await;
    // Dropped ones: another screen, and a placement the screen lacks.
    let mut dropped = WidgetLogs {
        screen: "0".repeat(64),
        lines: vec![LogLine {
            placement: "p".into(),
            level: LogLevel::Info,
            text: "stale-s3cret".into(),
        }],
    };
    r.send(&BoardMessage::WidgetLogs(dropped.clone())).await;
    dropped.screen.clone_from(&r.screen);
    dropped.lines[0].placement = "q".into();
    r.send(&BoardMessage::WidgetLogs(dropped)).await;
    r.log(&["marker"]).await;
    reports_until(a, &r.reports(), |body| {
        body["logs"].as_array().unwrap().len() == 2
    })
    .await;
    // One that does not decode closes the connection and is logged.
    r.error(&"s3cret".repeat(20)).await;
    let _ = next_binary(&mut r.board.ws, WAIT).await;
    backend.stop().await;
    let logged = String::from_utf8(capture.0.lock().unwrap().clone()).unwrap();
    assert!(logged.contains("dropped a report"), "{logged}");
    assert!(!logged.contains("s3cret"));
}
