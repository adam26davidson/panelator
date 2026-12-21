//! Uploads, frames and images in screens (spec 349 AC-8, AC-10, AC-12, AC-14, AC-15, AC-19,
//! AC-22), against a database and a test client playing the board.

mod common;

use std::io::Cursor;
use std::net::SocketAddr;
use std::ops::Range;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use common::{
    Answer, Backend, board, board_id, connect_holding, next_message, request, request_as,
    send_json, start_storing, start_with,
};
use image::codecs::gif::GifEncoder;
use image::{Delay, Frame, Rgba, RgbaImage};
use panelator_assets::{AssetStore, FileStore, StoreError};
use panelator_wire::{BackendMessage, HeldAsset};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::PgPool;

const WAIT: Duration = Duration::from_secs(5);

/// A catalogue of one widget, `example/picture`, with an image property and a nested picker.
fn catalogue() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    let manifest = json!({
        "namespace": "example", "name": "picture", "version": "1.0.0",
        "license": "MIT", "abi": "0.1",
        "size": {
            "min": { "width": 1, "height": 1 }, "max": { "width": 4096, "height": 4096 },
            "default": { "width": 8, "height": 8 }, "resizable": true
        },
        "update_hz": 1, "feeds": [], "events": [], "storage_bytes": 0,
        "config_schema": { "type": "object", "properties": {
            "image": { "x-picker": "image-asset" },
            "deep": { "type": "object", "properties": { "image": { "x-picker": "image-asset" } } }
        } }
    });
    std::fs::write(dir.path().join("manifest.json"), manifest.to_string()).unwrap();
    dir
}

fn gif(frames: usize) -> Vec<u8> {
    let mut out = Vec::new();
    let mut encoder = GifEncoder::new(&mut out);
    for i in 0..frames {
        let shade = u8::try_from(i * 80 % 256).unwrap();
        let buffer = RgbaImage::from_pixel(4, 4, Rgba([shade, 0, 0, 255]));
        let delay = Delay::from_numer_denom_ms(100, 1);
        encoder
            .encode_frame(Frame::from_parts(buffer, 0, 0, delay))
            .unwrap();
    }
    drop(encoder);
    out
}

fn png() -> Vec<u8> {
    let mut out = Cursor::new(Vec::new());
    RgbaImage::from_pixel(2, 2, Rgba([1, 2, 3, 255]))
        .write_to(&mut out, image::ImageFormat::Png)
        .unwrap();
    out.into_inner()
}

struct Rig {
    backend: Backend,
    board: common::TestBoard,
    id: String,
    pool: PgPool,
}

async fn rig_of(backend: Backend, pool: PgPool) -> Rig {
    let board = board(backend.addr, &backend.relay, "b", 64, 32).await;
    let id = board_id(backend.addr, "b").await;
    Rig {
        backend,
        board,
        id,
        pool,
    }
}

async fn rig(pool: PgPool) -> (Rig, tempfile::TempDir) {
    let dir = catalogue();
    let backend = start_with(pool.clone(), Some(dir.path()), &[]).await;
    (rig_of(backend, pool).await, dir)
}

impl Rig {
    fn addr(&self) -> SocketAddr {
        self.backend.addr
    }

    fn path(&self, rest: &str) -> String {
        format!("/api/v0/boards/{}{rest}", self.id)
    }

    async fn upload(&self, name: &str, kind: &str, body: Vec<u8>) -> Answer {
        let path = self.path(&format!("/assets?name={name}"));
        request(
            self.addr(),
            "POST",
            &path,
            &[("content-type", kind)],
            Some(body),
        )
        .await
    }

    async fn uploaded(&self, body: Vec<u8>) -> String {
        let a = self.upload("rain", "image/gif", body).await;
        assert_eq!(a.status, 201, "{}", a.body);
        a.body["id"].as_str().unwrap().to_owned()
    }

    async fn get(&self, rest: &str) -> Answer {
        request(self.addr(), "GET", &self.path(rest), &[], None).await
    }

    async fn delete(&self, asset: &str) -> Answer {
        let path = self.path(&format!("/assets/{asset}"));
        request(self.addr(), "DELETE", &path, &[], None).await
    }

    /// Creates a screen of placements `(width, height, config)` and returns its id.
    async fn screen(&self, name: &str, placements: &[(u16, u16, Value)]) -> Answer {
        let placements: Vec<Value> = placements
            .iter()
            .enumerate()
            .map(|(i, (width, height, config))| {
                json!({
                    "id": format!("p{i}"),
                    "widget": { "namespace": "example", "name": "picture", "version": "1.0.0" },
                    "x": 0, "y": 0, "width": width, "height": height, "z": 0, "config": config
                })
            })
            .collect();
        send_json(
            self.addr(),
            "POST",
            &self.path("/screens"),
            &json!({ "name": name, "config": {
                "panel": { "width": 64, "height": 32 }, "placements": placements
            } }),
        )
        .await
    }

    async fn apply(&self, screen: &Answer) -> Answer {
        assert_eq!(screen.status, 201, "{}", screen.body);
        let id = screen.body["id"].as_str().unwrap();
        send_json(
            self.addr(),
            "POST",
            &self.path(&format!("/screens/{id}/apply")),
            &json!({ "revision": 1 }),
        )
        .await
    }

    fn files(&self) -> usize {
        fn count(dir: &std::path::Path) -> usize {
            std::fs::read_dir(dir).unwrap().fold(0, |n, entry| {
                let path = entry.unwrap().path();
                n + if path.is_dir() { count(&path) } else { 1 }
            })
        }
        count(self.backend.asset_dir.as_ref().unwrap().path())
    }
}

fn error(a: &Answer) -> (u16, &str) {
    (a.status, a.body["error"].as_str().unwrap_or(""))
}

fn pointers(a: &Answer) -> Vec<String> {
    assert_eq!(error(a), (422, "invalid"), "{}", a.body);
    a.body["problems"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["pointer"].as_str().unwrap().to_owned())
        .collect()
}

fn image(asset: &str) -> Value {
    json!({ "image": { "asset": asset, "fit": "cover" } })
}

/// The messages up to and including the config push.
async fn until_push(ws: &mut common::Ws) -> Vec<BackendMessage> {
    let mut messages = Vec::new();
    loop {
        let m = next_message(ws, WAIT).await.expect("a message");
        let done = matches!(m, BackendMessage::ConfigPush(_));
        messages.push(m);
        if done {
            return messages;
        }
    }
}

/// The name, bytes and digest of each asset sent.
fn sent(messages: &[BackendMessage]) -> Vec<(String, Vec<u8>, String)> {
    let mut out: Vec<(String, Vec<u8>, String)> = Vec::new();
    for m in messages {
        match m {
            BackendMessage::AssetBegin(b) => {
                out.push((b.name.clone(), Vec::new(), b.sha256.clone()));
            }
            BackendMessage::AssetChunk(c) => {
                let last = out.last_mut().expect("a begin");
                assert_eq!(c.offset as usize, last.1.len());
                last.1.extend(&c.data);
            }
            _ => {}
        }
    }
    out
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn the_whole_path(pool: PgPool) {
    let (rig, _dir) = rig(pool).await;
    let a = rig.addr();
    // The board's connection that knows assets.
    let player = rig.board.player.clone();
    let mut ws = connect_holding(a, &player, 64, 32, Some(Vec::new())).await;
    assert!(matches!(
        next_message(&mut ws, WAIT).await,
        Some(BackendMessage::Claimed(_))
    ));
    let asset = rig.uploaded(gif(3)).await;
    let screen = rig.screen("one", &[(8, 8, image(&asset))]).await;
    let applied = rig.apply(&screen).await;
    assert_eq!(applied.status, 200, "{}", applied.body);
    let messages = until_push(&mut ws).await;
    let assets = sent(&messages);
    let name = format!("{asset}-8x8-cover");
    assert_eq!(assets.len(), 1);
    let (sent_name, bytes, sha256) = &assets[0];
    assert_eq!(sent_name, &name);
    assert_eq!(bytes.len(), 8 * 8 * 3 * 3);
    assert_eq!(sha256, &panelator_wire::base64url(&Sha256::digest(bytes)));
    let frames = rig
        .get(&format!(
            "/assets/{asset}/frames?width=8&height=8&fit=cover"
        ))
        .await;
    assert_eq!(frames.status, 200);
    assert_eq!(
        frames.headers["cache-control"],
        "private, max-age=31536000, immutable"
    );
    assert_eq!(frames.bytes.as_ref(), bytes.as_slice());
    let still = rig
        .get(&format!(
            "/assets/{asset}/frames?width=8&height=8&fit=cover&still=true"
        ))
        .await;
    assert_eq!(still.bytes.as_ref(), &bytes[..8 * 8 * 3]);
    let Some(BackendMessage::ConfigPush(push)) = messages.last() else {
        panic!("no push");
    };
    let config: Value = serde_json::from_str(&push.screen.placements[0].config).unwrap();
    assert_eq!(
        config["image"],
        json!({ "name": name, "width": 8, "height": 8, "frames": 3, "delays_ms": [100] })
    );
    // The config read back is the one written.
    let read = rig.get("/applied").await;
    assert_eq!(
        read.body["config"]["placements"][0]["config"],
        image(&asset)
    );
    let list = rig.get("/assets").await;
    assert_eq!(list.body["assets"][0]["applied"], true);
    assert_eq!(list.body["budget"]["used_bytes"], 8 * 8 * 3 * 3);
    assert_eq!(error(&rig.delete(&asset).await), (409, "in_use"));

    // Holding the frames, the board gets only the config.
    let held = vec![HeldAsset {
        name: name.clone(),
        bytes: 576,
    }];
    let mut ws = connect_holding(a, &player, 64, 32, Some(held)).await;
    assert!(matches!(
        next_message(&mut ws, WAIT).await,
        Some(BackendMessage::Claimed(_))
    ));
    assert_eq!(until_push(&mut ws).await.len(), 1);

    // Resized: the new frames come and the old are dropped.
    let resized = rig.screen("two", &[(4, 2, image(&asset))]).await;
    assert_eq!(rig.apply(&resized).await.status, 200);
    let messages = until_push(&mut ws).await;
    assert_eq!(sent(&messages)[0].0, format!("{asset}-4x2-cover"));
    let Some(BackendMessage::AssetDrop(drop)) = next_message(&mut ws, WAIT).await else {
        panic!("no drop");
    };
    assert_eq!(drop.names, [name]);
    // The upload and one file of frames.
    assert_eq!(rig.files(), 2);

    let deleted = request(a, "DELETE", "/api/v0/account", &[], None).await;
    assert_eq!(deleted.status, 204, "{}", deleted.body);
    assert_eq!(rig.files(), 0);
    rig.backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn each_answer_of_an_upload_and_a_list(pool: PgPool) {
    let (rig, _dir) = rig(pool).await;
    let a = rig.addr();
    let made = rig.upload("a%20name", "image/jpeg", png()).await;
    assert_eq!(made.status, 201, "{}", made.body);
    assert_eq!(made.body["name"], "a name");
    assert_eq!(made.body["width"], 2);
    assert_eq!(made.body["delays_ms"], json!([]));
    let long = "x".repeat(65);
    for name in ["", long.as_str(), "a%00"] {
        assert_eq!(
            pointers(&rig.upload(name, "image/png", png()).await),
            ["/name"]
        );
    }
    let kind = rig.upload("a", "application/json", png()).await;
    assert_eq!(error(&kind), (415, "unsupported_media_type"));
    let bad = rig.upload("a", "image/png", b"nothing".to_vec()).await;
    assert_eq!(error(&bad), (422, "invalid"));
    let big = rig.upload("a", "image/png", vec![0; 10_485_761]).await;
    assert_eq!(error(&big), (413, "payload_too_large"));
    // A JSON route keeps its own limit and type.
    let screens = rig.path("/screens");
    let text = request(
        a,
        "POST",
        &screens,
        &[("content-type", "image/png")],
        Some(png()),
    )
    .await;
    assert_eq!(error(&text), (415, "unsupported_media_type"));

    // Refused before the body is read: a declared length that never arrives.
    let path = rig.path("/assets?name=a");
    let headers = [("cookie", ""), ("content-type", "image/png")];
    let anonymous = request_as(a, "POST", &path, &headers, Some(png())).await;
    assert_eq!(anonymous.status, 401);
    for (cookie, status) in [("", "401"), (rig.backend.cookie.as_str(), "404")] {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let path = if status == "404" {
            "/api/v0/boards/00000000-0000-0000-0000-000000000000/assets?name=a".to_owned()
        } else {
            path.clone()
        };
        let cookie = if cookie.is_empty() {
            String::new()
        } else {
            format!("cookie: {cookie}\r\n")
        };
        let mut tcp = tokio::net::TcpStream::connect(a).await.unwrap();
        let head = format!(
            "POST {path} HTTP/1.1\r\nhost: {a}\r\n{cookie}content-type: image/png\r\ncontent-length: 10000000\r\n\r\n"
        );
        tcp.write_all(head.as_bytes()).await.unwrap();
        let mut answer = [0; 64];
        let n = tokio::time::timeout(WAIT, tcp.read(&mut answer))
            .await
            .expect("an answer without the body")
            .unwrap();
        assert!(String::from_utf8_lossy(&answer[..n]).contains(status));
    }

    let asset = made.body["id"].as_str().unwrap();
    let frames = |q: &str| format!("/assets/{asset}/frames?{q}");
    assert_eq!(
        pointers(&rig.get(&frames("width=0&height=1")).await),
        ["/width"]
    );
    assert_eq!(
        pointers(&rig.get(&frames("width=1&height=4097")).await),
        ["/height"]
    );
    assert_eq!(
        pointers(&rig.get(&frames("width=4096&height=4096")).await),
        [""]
    );
    for q in ["width=x&height=1", "height=1", "width=1&height=1&fit=no"] {
        assert_eq!(
            error(&rig.get(&frames(q)).await),
            (400, "bad_request"),
            "{q}"
        );
    }
    let other = "/assets/00000000-0000-0000-0000-000000000000";
    assert_eq!(error(&rig.delete(&other[8..]).await), (404, "not_found"));
    assert_eq!(rig.delete(asset).await.status, 204);
    assert_eq!(rig.get("/assets").await.body["assets"], json!([]));
    assert_eq!(rig.files(), 0);

    // A released board's uploads go with it.
    rig.uploaded(gif(1)).await;
    assert_eq!(rig.files(), 1);
    let reset = send_json(a, "POST", &rig.path("/factory-reset"), &json!({})).await;
    assert_eq!(reset.status, 200, "{}", reset.body);
    assert_eq!(rig.files(), 0);
    rig.backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn the_images_of_a_screen_are_checked(pool: PgPool) {
    let (rig, _dir) = rig(pool).await;
    for (i, bad) in [json!("x"), json!({ "asset": "x" }), json!([]), json!({})]
        .into_iter()
        .enumerate()
    {
        let a = rig
            .screen(&format!("bad{i}"), &[(8, 8, json!({ "image": bad }))])
            .await;
        assert_eq!(pointers(&a), ["/config/placements/0/config/image"]);
    }
    // Null and a nested picker are not images.
    let plain = json!({ "image": null, "deep": { "image": 5 } });
    let screen = rig.screen("plain", &[(8, 8, plain)]).await;
    assert_eq!(rig.apply(&screen).await.status, 200);

    // A draft may name an image the board does not have; an apply may not.
    let gone = "00000000-0000-0000-0000-000000000000";
    let long = rig.uploaded(gif(500)).await;
    let screen = rig
        .screen("missing", &[(8, 8, image(gone)), (64, 32, image(&long))])
        .await;
    let answer = rig.apply(&screen).await;
    let found = pointers(&answer);
    assert!(found.contains(&"/config/placements/0/config/image".to_owned()));
    assert!(found.contains(&"/config/placements/1/config/image".to_owned()));
    // The budget: two of 300 frames at about the panel's size are over it together.
    let half = rig.uploaded(gif(300)).await;
    let screen = rig
        .screen("big", &[(64, 32, image(&half)), (64, 31, image(&half))])
        .await;
    assert!(pointers(&rig.apply(&screen).await).contains(&"/config/placements".to_owned()));
    assert_eq!(rig.files(), 2);
    rig.backend.stop().await;
}

/// A file store that can be made to fail, or to run a statement at its next read.
#[derive(Debug)]
struct Failing(FileStore, Arc<AtomicBool>, Hook);

type Hook = Arc<Mutex<Option<(PgPool, &'static str)>>>;

#[async_trait::async_trait]
impl AssetStore for Failing {
    async fn put(&self, key: &str, bytes: Vec<u8>) -> Result<(), StoreError> {
        if self.1.load(Ordering::SeqCst) {
            return Err(StoreError("down".into()));
        }
        self.0.put(key, bytes).await
    }
    async fn read(&self, key: &str, range: Range<u64>) -> Result<Vec<u8>, StoreError> {
        let hook = self.2.lock().unwrap().take();
        if let Some((pool, sql)) = hook {
            sqlx::query(sql).execute(&pool).await.unwrap();
        }
        self.0.read(key, range).await
    }
    async fn delete(&self, key: &str) -> Result<(), StoreError> {
        if self.1.load(Ordering::SeqCst) {
            return Err(StoreError("down".into()));
        }
        self.0.delete(key).await
    }
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn storage_that_fails_changes_nothing(pool: PgPool) {
    let dir = catalogue();
    let files = tempfile::tempdir().unwrap();
    let down = Arc::new(AtomicBool::new(false));
    let hook = Hook::default();
    let store = Failing(
        FileStore::new(files.path()).unwrap(),
        down.clone(),
        hook.clone(),
    );
    let backend = start_storing(pool.clone(), Some(dir.path()), &[], Some(Arc::new(store))).await;
    let rig = rig_of(backend, pool).await;
    let asset = rig.uploaded(gif(2)).await;
    let screen = rig.screen("one", &[(8, 8, image(&asset))]).await;
    down.store(true, Ordering::SeqCst);
    assert_eq!(error(&rig.apply(&screen).await), (503, "unavailable"));
    assert_eq!(rig.get("/applied").await.status, 404);
    down.store(false, Ordering::SeqCst);
    // The screen changes, then the upload goes, while the frames are being made.
    let changed = rig.screen("changed", &[(8, 8, image(&asset))]).await;
    *hook.lock().unwrap() = Some((rig.pool.clone(), "UPDATE screens SET revision = 2"));
    assert_eq!(error(&rig.apply(&changed).await), (409, "stale"));
    let deleted = rig.screen("deleted", &[(8, 8, image(&asset))]).await;
    *hook.lock().unwrap() = Some((rig.pool.clone(), "DELETE FROM assets"));
    assert_eq!(pointers(&rig.apply(&deleted).await), ["/config/placements"]);
    assert_eq!(rig.get("/applied").await.status, 404);
    rig.backend.assets.delete_due().await;
    let asset = rig.uploaded(gif(2)).await;
    assert!(!asset.is_empty());
    down.store(true, Ordering::SeqCst);
    // A release succeeds all the same, and the sweep's deletion takes the file later.
    let reset = send_json(rig.addr(), "POST", &rig.path("/factory-reset"), &json!({})).await;
    assert_eq!(reset.status, 200, "{}", reset.body);
    let due: i64 = sqlx::query_scalar("SELECT count(*) FROM asset_trash WHERE due_at <= now()")
        .fetch_one(&rig.pool)
        .await
        .unwrap();
    assert_eq!(due, 1);
    down.store(false, Ordering::SeqCst);
    rig.backend.assets.delete_due().await;
    assert!(
        !files.path().join("boards").exists()
            || std::fs::read_dir(files.path().join("boards"))
                .unwrap()
                .next()
                .is_none()
    );
    rig.backend.stop().await;
}

/// Deletions can hang, without delaying a board's reset or losing the durable trash entry.
#[derive(Debug)]
struct SlowDelete(
    FileStore,
    Arc<tokio::sync::Semaphore>,
    Arc<tokio::sync::Notify>,
);

#[async_trait::async_trait]
impl AssetStore for SlowDelete {
    async fn put(&self, key: &str, bytes: Vec<u8>) -> Result<(), StoreError> {
        self.0.put(key, bytes).await
    }
    async fn read(&self, key: &str, range: Range<u64>) -> Result<Vec<u8>, StoreError> {
        self.0.read(key, range).await
    }
    async fn delete(&self, key: &str) -> Result<(), StoreError> {
        self.2.notify_one();
        let _permit = self.1.acquire().await.unwrap();
        self.0.delete(key).await
    }
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn account_reset_precedes_slow_cleanup_and_survives_http_cancellation(pool: PgPool) {
    let dir = catalogue();
    let files = tempfile::tempdir().unwrap();
    let gate = Arc::new(tokio::sync::Semaphore::new(0));
    let deleting = Arc::new(tokio::sync::Notify::new());
    let store = SlowDelete(
        FileStore::new(files.path()).unwrap(),
        gate.clone(),
        deleting.clone(),
    );
    let backend = start_storing(pool.clone(), Some(dir.path()), &[], Some(Arc::new(store))).await;
    let mut rig = rig_of(backend, pool.clone()).await;
    rig.uploaded(png()).await;
    let addr = rig.addr();
    let request =
        tokio::spawn(async move { request(addr, "DELETE", "/api/v0/account", &[], None).await });
    tokio::time::timeout(WAIT, deleting.notified())
        .await
        .unwrap();
    // Cleanup is now blocked, but every board has already been told to reset.
    let reset = next_message(&mut rig.board.ws, Duration::from_secs(1)).await;
    assert!(matches!(reset, Some(BackendMessage::FactoryReset)));
    request.abort();
    let _ = request.await;
    let sent: bool =
        sqlx::query_scalar("SELECT reset_sent_at IS NOT NULL FROM released_keys LIMIT 1")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert!(sent);
    // Let the bounded cleanup timeout leave the key recoverable by the hourly sweep.
    tokio::time::sleep(Duration::from_millis(2200)).await;
    let due = rig.backend.store.due_keys().await.unwrap();
    assert_eq!(due.len(), 1);
    gate.add_permits(8);
    rig.backend.assets.delete_due().await;
    assert!(rig.backend.store.due_keys().await.unwrap().is_empty());
    rig.backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn a_full_library_is_refused(pool: PgPool) {
    let (rig, _dir) = rig(pool).await;
    for _ in 0..32 {
        rig.uploaded(png()).await;
    }
    let full = rig.upload("a", "image/png", png()).await;
    assert_eq!(error(&full), (409, "library_full"));
    assert_eq!(rig.files(), 32);
    rig.backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn without_storage(pool: PgPool) {
    let dir = catalogue();
    let backend = start_storing(pool.clone(), Some(dir.path()), &[], None).await;
    let rig = rig_of(backend, pool).await;
    assert_eq!(
        error(&rig.upload("a", "image/png", png()).await),
        (503, "unavailable")
    );
    let gone = "00000000-0000-0000-0000-000000000000";
    let screen = rig.screen("image", &[(8, 8, image(gone))]).await;
    assert_eq!(error(&rig.apply(&screen).await), (503, "unavailable"));
    let screen = rig.screen("plain", &[(8, 8, json!({}))]).await;
    assert_eq!(rig.apply(&screen).await.status, 200);
    rig.backend.stop().await;
}

/// A second account with a board of its own: its cookie and the board's id.
async fn stranger(rig: &Rig) -> (String, String) {
    let cookie = rig.backend.sign_in("stranger@example.com").await;
    let (mut other, code) = common::unclaimed(rig.addr(), &rig.backend.relay, 64, 32).await;
    let claim = request_as(
        rig.addr(),
        "POST",
        "/api/v0/boards/claim",
        &[("cookie", &cookie)],
        Some(serde_json::to_vec(&json!({ "code": code, "name": "theirs" })).unwrap()),
    )
    .await;
    assert_eq!(claim.status, 201, "{}", claim.body);
    assert!(matches!(
        next_message(&mut other.ws, WAIT).await,
        Some(BackendMessage::Claimed(_))
    ));
    let list = request_as(
        rig.addr(),
        "GET",
        "/api/v0/boards",
        &[("cookie", &cookie)],
        None,
    )
    .await;
    let id = list.body["boards"][0]["id"].as_str().unwrap().to_owned();
    // Keep the board's connection open for the length of the test.
    std::mem::forget(other);
    (cookie, id)
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn another_accounts_boards_and_assets_are_not_found_on_every_route(pool: PgPool) {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let (rig, _dir) = rig(pool).await;
    let a = rig.addr();
    let asset = rig.uploaded(gif(2)).await;
    let (cookie, theirs) = stranger(&rig).await;
    let as_them =
        |method: &'static str, path: String, kind: &'static str, body: Option<Vec<u8>>| {
            let cookie = cookie.clone();
            async move {
                request_as(
                    a,
                    method,
                    &path,
                    &[("cookie", &cookie), ("content-type", kind)],
                    body,
                )
                .await
            }
        };
    // Another account's board: every route.
    let mine = rig.path("");
    for (method, path, body) in [
        ("GET", format!("{mine}/assets"), None),
        ("POST", format!("{mine}/assets?name=x"), Some(png())),
        ("DELETE", format!("{mine}/assets/{asset}"), None),
        (
            "GET",
            format!("{mine}/assets/{asset}/frames?width=4&height=4"),
            None,
        ),
    ] {
        let kind = if body.is_some() {
            "image/png"
        } else {
            "application/json"
        };
        let answer = as_them(method, path.clone(), kind, body).await;
        assert_eq!(error(&answer), (404, "not_found"), "{method} {path}");
    }
    // Its own board with the other board's asset.
    let own = format!("/api/v0/boards/{theirs}");
    for (method, path) in [
        ("DELETE", format!("{own}/assets/{asset}")),
        (
            "GET",
            format!("{own}/assets/{asset}/frames?width=4&height=4"),
        ),
    ] {
        let answer = as_them(method, path.clone(), "application/json", None).await;
        assert_eq!(error(&answer), (404, "not_found"), "{method} {path}");
    }
    assert_eq!(
        as_them("GET", format!("{own}/assets"), "application/json", None)
            .await
            .body["assets"],
        json!([])
    );
    // Nothing of the owner's changed.
    assert_eq!(
        rig.get("/assets").await.body["assets"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert_eq!(rig.files(), 1);

    // An upload to a board of another account is refused before its body is read.
    let mut tcp = tokio::net::TcpStream::connect(a).await.unwrap();
    let head = format!(
        "POST {mine}/assets?name=x HTTP/1.1\r\nhost: {a}\r\ncookie: {cookie}\r\n\
         content-type: image/png\r\ncontent-length: 10000000\r\n\r\n"
    );
    tcp.write_all(head.as_bytes()).await.unwrap();
    let mut answer = [0; 64];
    let n = tokio::time::timeout(WAIT, tcp.read(&mut answer))
        .await
        .expect("an answer without the body")
        .unwrap();
    assert!(String::from_utf8_lossy(&answer[..n]).contains("404"));
    rig.backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn applied_frames_that_cannot_be_read_are_a_storage_failure(pool: PgPool) {
    let (rig, _dir) = rig(pool).await;
    let asset = rig.uploaded(gif(2)).await;
    let screen = rig.screen("s", &[(4, 4, image(&asset))]).await;
    assert_eq!(rig.apply(&screen).await.status, 200);
    let query = "/frames?width=4&height=4&fit=cover";
    let path = format!("/assets/{asset}{query}");
    assert_eq!(rig.get(&path).await.status, 200);
    let board = rig.id.parse().unwrap();
    let applied = rig.backend.store.applied_frames(board).await.unwrap();
    assert_eq!(applied.len(), 1);
    let file = rig
        .backend
        .asset_dir
        .as_ref()
        .unwrap()
        .path()
        .join(&applied[0].key);
    std::fs::remove_file(file).unwrap();
    // The frames are still applied, so the failure is reported, not made again.
    let failed = rig.get(&path).await;
    assert_eq!(error(&failed), (503, "unavailable"), "{}", failed.body);
    // An unapplied size is still made for the request.
    let other = format!("/assets/{asset}/frames?width=2&height=2");
    assert_eq!(rig.get(&other).await.status, 200);
    rig.backend.stop().await;
}
