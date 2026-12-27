//! Image assets against a database, a storage and a test client playing the board (spec 349
//! AC-7 to AC-15, AC-19, AC-22).
#![allow(clippy::cast_possible_truncation, clippy::unused_async)]

mod common;

use std::io::Cursor;
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use common::{
    Answer, Player, board, board_id, connect_holding, eventually, next_message, request,
    request_as, send_json, start_all,
};
use panelator_assets::{AssetStore, Fault, FileStore, MemoryStore, Op};
use panelator_relay::service::RelayConfig;
use panelator_wire::{BackendMessage, base64url};
use panelator_workers::PoolLimits;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::PgPool;

const WAIT: Duration = Duration::from_secs(3);

/// A catalogue holding one widget with an image property and one with a deeper picker.
fn picture_dir() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    let mut manifest = common::fixture_json("widget-manifest-resizable.json");
    manifest["name"] = json!("picture");
    manifest["version"] = json!("1.0.0");
    manifest["feeds"] = json!([]);
    manifest["events"] = json!([]);
    manifest["config_schema"] = json!({
        "type": "object",
        "properties": {
            "image": { "type": "object", "x-picker": "image-asset" },
            "nested": { "type": "object", "properties": { "deep": { "x-picker": "image-asset" } } }
        }
    });
    manifest["config_ui"] = Value::Null;
    let sub = dir.path().join("picture");
    std::fs::create_dir(&sub).unwrap();
    std::fs::write(
        sub.join("manifest.json"),
        serde_json::to_vec(&manifest).unwrap(),
    )
    .unwrap();
    dir
}

fn png(w: u32, h: u32) -> Vec<u8> {
    let img = image::RgbImage::from_fn(w, h, |x, y| image::Rgb([(x * 9) as u8, (y * 5) as u8, 77]));
    let mut out = Vec::new();
    img.write_to(&mut Cursor::new(&mut out), image::ImageFormat::Png)
        .unwrap();
    out
}

fn gif(w: u16, h: u16, frames: u16) -> Vec<u8> {
    let mut out = Vec::new();
    {
        let mut enc =
            gif::Encoder::new(&mut out, w, h, &[255, 0, 0, 0, 255, 0, 0, 0, 255]).unwrap();
        for i in 0..frames {
            let frame = gif::Frame {
                width: w,
                height: h,
                buffer: std::borrow::Cow::Owned(vec![
                    u8::try_from(i % 3).unwrap();
                    usize::from(w) * usize::from(h)
                ]),
                delay: 5 + (i % 2),
                ..gif::Frame::default()
            };
            enc.write_frame(&frame).unwrap();
        }
    }
    out
}

async fn upload(addr: SocketAddr, board: &str, name: &str, kind: &str, body: Vec<u8>) -> Answer {
    request(
        addr,
        "POST",
        &format!("/api/v0/boards/{board}/assets?name={name}"),
        &[("content-type", kind)],
        Some(body),
    )
    .await
}

async fn raw(addr: SocketAddr, path: &str) -> (u16, Vec<u8>, String) {
    use http_body_util::{BodyExt, Full};
    let tcp = tokio::net::TcpStream::connect(addr).await.unwrap();
    let (mut sender, conn) =
        hyper::client::conn::http1::handshake(hyper_util::rt::TokioIo::new(tcp))
            .await
            .unwrap();
    tokio::spawn(conn);
    let cookie = request(addr, "GET", "/api/v0/account", &[], None).await;
    let _ = cookie;
    let req = hyper::Request::builder()
        .uri(path)
        .header("host", addr.to_string())
        .header("cookie", common::cookie_of(addr))
        .body(Full::new(bytes::Bytes::new()))
        .unwrap();
    let response = sender.send_request(req).await.unwrap();
    let status = response.status().as_u16();
    let cache = response
        .headers()
        .get("cache-control")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_owned();
    (
        status,
        response
            .into_body()
            .collect()
            .await
            .unwrap()
            .to_bytes()
            .to_vec(),
        cache,
    )
}

struct Waiting<'a>(&'a str, &'a std::cell::Cell<usize>);
impl std::fmt::Display for Waiting<'_> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "the old frames' file {} to be deleted (2 files left; last saw {})",
            self.0,
            self.1.get()
        )
    }
}

async fn files_in(dir: &std::path::Path) -> usize {
    fn walk(p: &std::path::Path, n: &mut usize) {
        for e in std::fs::read_dir(p).unwrap() {
            let p = e.unwrap().path();
            if p.is_dir() {
                walk(&p, n);
            } else {
                *n += 1;
            }
        }
    }
    let mut n = 0;
    walk(dir, &mut n);
    n
}

fn screen_json(w: u16, h: u16, asset: &str, fit: Option<&str>) -> Value {
    let mut image = json!({ "asset": asset });
    if let Some(fit) = fit {
        image["fit"] = json!(fit);
    }
    json!({
        "name": "pictures",
        "config": {
            "panel": { "width": 64, "height": 32 },
            "placements": [{
                "id": "pic",
                "widget": { "namespace": "example", "name": "picture", "version": "1.0.0" },
                "x": 0, "y": 0, "width": w, "height": h, "z": 0,
                "config": { "image": image }
            }]
        }
    })
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn the_routes_codes_and_not_found(pool: PgPool) {
    let dir = picture_dir();
    let store = Arc::new(MemoryStore::new());
    let backend = start_all(
        pool.clone(),
        Some(dir.path()),
        &[],
        RelayConfig::default(),
        None,
        Some(store.clone()),
        PoolLimits::default(),
    )
    .await;
    let a = backend.addr;
    let _board = board(a, &backend.relay, "Kitchen", 64, 32).await;
    let b = board_id(a, "Kitchen").await;

    let up = upload(a, &b, "party.gif", "image/gif", gif(16, 8, 4)).await;
    assert_eq!(up.status, 201, "{}", up.body);
    assert_eq!(up.body["frames"], 4);
    assert_eq!(up.body["delays_ms"], json!([50, 60]));
    assert_eq!(up.body["applied"], false);
    let asset = up.body["id"].as_str().unwrap().to_owned();
    assert_eq!(store.keys().len(), 1);

    // Types, names, bodies.
    assert_eq!(upload(a, &b, "x", "text/plain", vec![1]).await.status, 415);
    assert_eq!(upload(a, &b, "x", "image/png", vec![]).await.status, 422);
    assert_eq!(
        upload(a, &b, "", "image/png", png(2, 2)).await.body["problems"][0]["pointer"],
        "/name"
    );
    assert_eq!(
        upload(a, &b, "bad%07name", "image/png", png(2, 2))
            .await
            .status,
        422
    );
    assert_eq!(
        upload(a, &b, "x", "image/png", b"nope".to_vec())
            .await
            .status,
        422
    );
    assert_eq!(
        upload(a, &b, "x", "image/png", vec![0; 10_485_761])
            .await
            .status,
        413
    );
    // The JSON routes keep their type and size.
    let r = request(
        a,
        "POST",
        &format!("/api/v0/boards/{b}/screens"),
        &[("content-type", "image/png")],
        Some(vec![1]),
    )
    .await;
    assert_eq!(r.status, 415);

    // The list, the budget, the frames.
    let list = request(a, "GET", &format!("/api/v0/boards/{b}/assets"), &[], None).await;
    assert_eq!(list.body["assets"].as_array().unwrap().len(), 1);
    assert_eq!(
        list.body["budget"],
        json!({ "asset_bytes": 3_000_000, "board_bytes": 3_500_000, "used_bytes": 0 })
    );
    let (status, bytes, cache) = raw(
        a,
        &format!("/api/v0/boards/{b}/assets/{asset}/frames?width=32&height=16"),
    )
    .await;
    assert_eq!((status, bytes.len()), (200, 32 * 16 * 3 * 4));
    assert_eq!(cache, "private, max-age=31536000, immutable");
    let (_, still, _) = raw(
        a,
        &format!("/api/v0/boards/{b}/assets/{asset}/frames?width=32&height=16&still=true"),
    )
    .await;
    assert_eq!(still.len(), 32 * 16 * 3);
    assert_eq!(&still[..], &bytes[..still.len()]);
    for q in [
        "width=0&height=8",
        "width=5000&height=8",
        "width=8",
        "width=32&height=16&fit=bad",
        "width=4096&height=4096",
    ] {
        let r = request(
            a,
            "GET",
            &format!("/api/v0/boards/{b}/assets/{asset}/frames?{q}"),
            &[],
            None,
        )
        .await;
        assert_eq!(r.status, 422, "{q}");
    }

    // Another account, another board: not_found on every route.
    let other = backend.sign_in("other@example.com").await;
    let paths = [
        ("GET", format!("/api/v0/boards/{b}/assets")),
        ("DELETE", format!("/api/v0/boards/{b}/assets/{asset}")),
        (
            "GET",
            format!("/api/v0/boards/{b}/assets/{asset}/frames?width=1&height=1"),
        ),
    ];
    for (m, path) in &paths {
        let r = request(a, m, path, &[("cookie", &other)], None).await;
        assert_eq!(r.status, 404, "{m} {path}");
    }
    let r = request(
        a,
        "POST",
        &format!("/api/v0/boards/{b}/assets?name=x"),
        &[("cookie", &other), ("content-type", "image/png")],
        Some(png(2, 2)),
    )
    .await;
    assert_eq!(r.status, 404);
    let _second = board(a, &backend.relay, "Second", 64, 32).await;
    let b2 = board_id(a, "Second").await;
    let r = request(
        a,
        "DELETE",
        &format!("/api/v0/boards/{b2}/assets/{asset}"),
        &[],
        None,
    )
    .await;
    assert_eq!(r.status, 404, "an asset of another board");
    let r = request(
        a,
        "GET",
        &format!("/api/v0/boards/{b2}/assets/{asset}/frames?width=1&height=1"),
        &[],
        None,
    )
    .await;
    assert_eq!(r.status, 404);

    // No session: refused before the body is read.
    let r = request_as(
        a,
        "POST",
        &format!("/api/v0/boards/{b}/assets?name=x"),
        &[("content-type", "image/png")],
        Some(vec![0; 1000]),
    )
    .await;
    assert_eq!(r.status, 401);

    // Delete, then not found.
    let r = request(
        a,
        "DELETE",
        &format!("/api/v0/boards/{b}/assets/{asset}"),
        &[],
        None,
    )
    .await;
    assert_eq!(r.status, 204);
    assert!(
        store.keys().is_empty(),
        "the file was deleted through the list"
    );
    let r = request(
        a,
        "DELETE",
        &format!("/api/v0/boards/{b}/assets/{asset}"),
        &[],
        None,
    )
    .await;
    assert_eq!(r.status, 404);
    // Nothing is left on the list.
    let left: i64 = sqlx::query_scalar("SELECT count(*) FROM asset_trash")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(left, 0);
    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn without_storage_assets_answer_unavailable(pool: PgPool) {
    let dir = picture_dir();
    let backend = start_all(
        pool,
        Some(dir.path()),
        &[],
        RelayConfig::default(),
        None,
        None,
        PoolLimits::default(),
    )
    .await;
    let a = backend.addr;
    let _board = board(a, &backend.relay, "Kitchen", 64, 32).await;
    let b = board_id(a, "Kitchen").await;
    assert_eq!(upload(a, &b, "x", "image/png", png(2, 2)).await.status, 503);
    // A screen without an image applies as today.
    let s = send_json(
        a,
        "POST",
        &format!("/api/v0/boards/{b}/screens"),
        &json!({
            "name": "plain", "config": { "panel": { "width": 64, "height": 32 }, "placements": [] }
        }),
    )
    .await;
    assert_eq!(s.status, 201, "{}", s.body);
    let sid = s.body["id"].as_str().unwrap();
    let r = send_json(
        a,
        "POST",
        &format!("/api/v0/boards/{b}/screens/{sid}/apply"),
        &json!({ "revision": 1 }),
    )
    .await;
    assert_eq!(r.status, 200, "{}", r.body);
    // A screen that names an image does not.
    let asset = "6f1c1c2e-5a0b-4f0e-9d52-0c7a4f7f2b11";
    let s = send_json(
        a,
        "POST",
        &format!("/api/v0/boards/{b}/screens"),
        &screen_json(32, 16, asset, None),
    )
    .await;
    let sid = s.body["id"].as_str().unwrap();
    let r = send_json(
        a,
        "POST",
        &format!("/api/v0/boards/{b}/screens/{sid}/apply"),
        &json!({ "revision": 1 }),
    )
    .await;
    assert_eq!(r.status, 503, "{}", r.body);
    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn a_write_checks_image_values_and_an_apply_checks_the_limits(pool: PgPool) {
    let dir = picture_dir();
    let store = Arc::new(MemoryStore::new());
    let backend = start_all(
        pool,
        Some(dir.path()),
        &[],
        RelayConfig::default(),
        None,
        Some(store),
        PoolLimits::default(),
    )
    .await;
    let a = backend.addr;
    let _board = board(a, &backend.relay, "Kitchen", 64, 32).await;
    let b = board_id(a, "Kitchen").await;
    let asset = upload(a, &b, "big.gif", "image/gif", gif(8, 8, 3))
        .await
        .body["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let uuid = "6f1c1c2e-5a0b-4f0e-9d52-0c7a4f7f2b11";
    let path = format!("/api/v0/boards/{b}/screens");
    // `fit: null`, a wrong value and a wrong shape are not image assets.
    for bad in [
        json!({ "asset": asset, "fit": null }),
        json!({ "asset": asset, "fit": "zoom" }),
        json!({ "asset": "NOT-A-UUID" }),
        json!({ "asset": asset, "extra": 1 }),
    ] {
        let mut s = screen_json(32, 16, &asset, None);
        s["config"]["placements"][0]["config"]["image"] = bad;
        let r = send_json(a, "POST", &path, &s).await;
        assert_eq!(r.status, 422, "{}", r.body);
        assert_eq!(
            r.body["problems"][0]["pointer"],
            "/config/placements/0/config/image"
        );
    }
    // A picker deeper is not an image property; a draft may name a missing asset.
    let mut s = screen_json(32, 16, uuid, Some("cover"));
    s["config"]["placements"][0]["config"]["nested"] = json!({ "deep": 5 });
    let r = send_json(a, "POST", &path, &s).await;
    assert_eq!(r.status, 201, "{}", r.body);
    let sid = r.body["id"].as_str().unwrap().to_owned();
    // Applying it: the asset does not exist on this board.
    let apply = format!("{path}/{sid}/apply");
    let r = send_json(a, "POST", &apply, &json!({ "revision": 1 })).await;
    assert_eq!(r.status, 422);
    assert_eq!(
        r.body["problems"][0]["pointer"],
        "/config/placements/0/config/image"
    );
    // 500 frames at 64x32 are 3,072,000 bytes: over the cap, with the size and the most that fit.
    let many = upload(a, &b, "many.gif", "image/gif", gif(4, 4, 500)).await;
    assert_eq!(many.status, 201, "{}", many.body);
    let many = many.body["id"].as_str().unwrap().to_owned();
    let mut s = screen_json(64, 32, &many, None);
    s["name"] = json!("cap");
    let r = send_json(a, "POST", &path, &s).await;
    let big = r.body["id"].as_str().unwrap().to_owned();
    let r = send_json(
        a,
        "POST",
        &format!("{path}/{big}/apply"),
        &json!({ "revision": 1 }),
    )
    .await;
    assert_eq!(r.status, 422, "{}", r.body);
    let message = r.body["problems"][0]["message"].as_str().unwrap();
    assert!(
        message.contains("3072000") && message.contains("488"),
        "{message}"
    );
    // At 32x16 they are 768,000 bytes and the screen applies; the board's budget then holds.
    let mut s = screen_json(32, 16, &many, None);
    s["name"] = json!("fits");
    let r = send_json(a, "POST", &path, &s).await;
    let fits = r.body["id"].as_str().unwrap().to_owned();
    let r = send_json(
        a,
        "POST",
        &format!("{path}/{fits}/apply"),
        &json!({ "revision": 1 }),
    )
    .await;
    assert_eq!(r.status, 200, "{}", r.body);
    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn the_whole_path_of_a_gif(pool: PgPool) {
    let dir = picture_dir();
    let storage = tempfile::tempdir().unwrap();
    let files: Arc<dyn AssetStore> = Arc::new(FileStore::open(storage.path()).await.unwrap());
    let backend = start_all(
        pool.clone(),
        Some(dir.path()),
        &[],
        RelayConfig::default(),
        None,
        Some(files),
        PoolLimits::default(),
    )
    .await;
    let a = backend.addr;
    let first = board(a, &backend.relay, "Kitchen", 64, 32).await;
    let player: Player = first.player.clone();
    drop(first);
    let b = board_id(a, "Kitchen").await;
    let up = upload(a, &b, "party.gif", "image/gif", gif(16, 8, 4)).await;
    let asset = up.body["id"].as_str().unwrap().to_owned();
    let s = send_json(
        a,
        "POST",
        &format!("/api/v0/boards/{b}/screens"),
        &screen_json(32, 16, &asset, Some("cover")),
    )
    .await;
    let sid = s.body["id"].as_str().unwrap().to_owned();
    let apply = format!("/api/v0/boards/{b}/screens/{sid}/apply");

    // A board that holds nothing is sent the frames, then the config.
    let mut ws = connect_holding(a, &player, 64, 32, vec![]).await;
    assert!(matches!(
        next_message(&mut ws, WAIT).await,
        Some(BackendMessage::Claimed(_))
    ));
    let r = send_json(a, "POST", &apply, &json!({ "revision": 1 })).await;
    assert_eq!(r.status, 200, "{}", r.body);
    let Some(BackendMessage::AssetBegin(begin)) = next_message(&mut ws, WAIT).await else {
        panic!("a begin");
    };
    assert_eq!(begin.name, format!("{asset}-32x16-cover"));
    let mut got = Vec::new();
    while got.len() < begin.bytes as usize {
        let Some(BackendMessage::AssetChunk(c)) = next_message(&mut ws, WAIT).await else {
            panic!("a chunk");
        };
        assert_eq!(c.offset as usize, got.len());
        got.extend(c.data);
    }
    assert_eq!(base64url(Sha256::digest(&got).as_slice()), begin.sha256);
    let (_, route, _) = raw(
        a,
        &format!("/api/v0/boards/{b}/assets/{asset}/frames?width=32&height=16&fit=cover"),
    )
    .await;
    assert_eq!(
        got, route,
        "the frames the board got are the frames route's"
    );
    let Some(BackendMessage::ConfigPush(push)) = next_message(&mut ws, WAIT).await else {
        panic!("the config");
    };
    let image = &push.screen.placements[0].config;
    assert!(
        image.contains(&begin.name),
        "the board's config holds the frames: {image}"
    );
    assert_eq!(
        files_in(storage.path()).await,
        2,
        "the upload and the frames"
    );
    // The asset is in use.
    let r = request(
        a,
        "DELETE",
        &format!("/api/v0/boards/{b}/assets/{asset}"),
        &[],
        None,
    )
    .await;
    assert_eq!((r.status, r.body["error"].as_str()), (409, Some("in_use")));
    drop(ws);

    // It reconnects holding them and gets only the config.
    let held = vec![panelator_wire::HeldAsset {
        name: begin.name.clone(),
        bytes: begin.bytes,
    }];
    let mut ws = connect_holding(a, &player, 64, 32, held).await;
    assert!(matches!(
        next_message(&mut ws, WAIT).await,
        Some(BackendMessage::Claimed(_))
    ));
    assert!(matches!(
        next_message(&mut ws, WAIT).await,
        Some(BackendMessage::ConfigPush(_))
    ));

    // The placement is resized and applied: new frames come, the old are dropped.
    let put = send_json(a, "PUT", &format!("/api/v0/boards/{b}/screens/{sid}"), &{
        let mut s = screen_json(64, 32, &asset, Some("cover"));
        s["revision"] = json!(1);
        s
    })
    .await;
    assert_eq!(put.status, 200, "{}", put.body);
    let r = send_json(a, "POST", &apply, &json!({ "revision": 2 })).await;
    assert_eq!(r.status, 200, "{}", r.body);
    let Some(BackendMessage::AssetBegin(new)) = next_message(&mut ws, WAIT).await else {
        panic!("a begin");
    };
    assert_eq!(new.name, format!("{asset}-64x32-cover"));
    let mut n = 0usize;
    while n < new.bytes as usize {
        let Some(BackendMessage::AssetChunk(c)) = next_message(&mut ws, WAIT).await else {
            panic!("a chunk");
        };
        n += c.data.len();
    }
    assert!(matches!(
        next_message(&mut ws, WAIT).await,
        Some(BackendMessage::ConfigPush(_))
    ));
    let Some(BackendMessage::AssetDrop(drop)) = next_message(&mut ws, WAIT).await else {
        panic!("a drop");
    };
    assert_eq!(drop.names, vec![begin.name.clone()]);
    let seen = std::cell::Cell::new(usize::MAX);
    eventually(Waiting(&begin.name, &seen), || async {
        seen.set(files_in(storage.path()).await);
        seen.get() == 2
    })
    .await;

    // The account is deleted: the storage directory holds no file.
    let r = request(a, "DELETE", "/api/v0/account", &[], None).await;
    assert_eq!(r.status, 204);
    assert_eq!(files_in(storage.path()).await, 0);
    let left: i64 = sqlx::query_scalar("SELECT count(*) FROM asset_trash")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(left, 0);
    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn a_failing_or_hanging_store_never_holds_back_a_request(pool: PgPool) {
    let dir = picture_dir();
    let store = Arc::new(MemoryStore::new());
    let backend = start_all(
        pool.clone(),
        Some(dir.path()),
        &[],
        RelayConfig::default(),
        None,
        Some(store.clone()),
        PoolLimits::default(),
    )
    .await;
    let a = backend.addr;
    let _board = board(a, &backend.relay, "Kitchen", 64, 32).await;
    let b = board_id(a, "Kitchen").await;
    let up = upload(a, &b, "one.png", "image/png", png(4, 4)).await;
    let asset = up.body["id"].as_str().unwrap().to_owned();
    // Deletes hang: the request is answered within its bound and the key stays listed.
    store.set(Op::Delete, Fault::Hang);
    let started = std::time::Instant::now();
    let r = request(
        a,
        "DELETE",
        &format!("/api/v0/boards/{b}/assets/{asset}"),
        &[],
        None,
    )
    .await;
    assert_eq!(r.status, 204);
    assert!(
        started.elapsed() < Duration::from_secs(8),
        "{:?}",
        started.elapsed()
    );
    let left: i64 = sqlx::query_scalar("SELECT count(*) FROM asset_trash")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(left, 1, "the key stays listed");
    // The sweep gets past a key that hangs to one that works.
    let other = panelator_assets::key(&b);
    sqlx::query("INSERT INTO asset_trash (key, due_at) VALUES ($1, now())")
        .bind(&other)
        .execute(&pool)
        .await
        .unwrap();
    store
        .put(&other, bytes::Bytes::from_static(b"x"))
        .await
        .unwrap();
    let stuck: String = sqlx::query_scalar("SELECT key FROM asset_trash WHERE key <> $1")
        .bind(&other)
        .fetch_one(&pool)
        .await
        .unwrap();
    store.hang_delete_of(&stuck);
    store.set(Op::Delete, Fault::None);
    let files: Arc<dyn AssetStore> = store.clone();
    let swept = tokio::time::timeout(
        Duration::from_secs(30),
        panelator_backend::assets::sweep_files(&backend.store, &files),
    )
    .await;
    assert!(
        swept.is_err() || store.get(&other).is_none(),
        "the later key was tried"
    );
    assert!(store.get(&other).is_none());
    // A failing storage on upload: unavailable, and nothing stays but a listed key.
    store.set(Op::Put, Fault::Fail);
    let r = upload(a, &b, "two.png", "image/png", png(4, 4)).await;
    assert_eq!(r.status, 503);
    backend.stop().await;
}

async fn started(pool: PgPool, store: Arc<MemoryStore>) -> (common::Backend, tempfile::TempDir) {
    let dir = picture_dir();
    let backend = start_all(
        pool,
        Some(dir.path()),
        &[],
        RelayConfig::default(),
        None,
        Some(store),
        PoolLimits::default(),
    )
    .await;
    (backend, dir)
}

/// The status of a request whose head claims a large body that is never sent.
async fn status_without_body(addr: SocketAddr, path: &str, cookie: Option<&str>) -> String {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let mut tcp = tokio::net::TcpStream::connect(addr).await.unwrap();
    let mut head = format!(
        "POST {path} HTTP/1.1\r\nhost: {addr}\r\ncontent-type: image/png\r\ncontent-length: 5000000\r\n"
    );
    if let Some(c) = cookie {
        head.push_str("cookie: ");
        head.push_str(c);
        head.push_str("\r\n");
    }
    head.push_str("\r\n");
    tcp.write_all(head.as_bytes()).await.unwrap();
    let mut buf = vec![0u8; 64];
    let n = tokio::time::timeout(WAIT, tcp.read(&mut buf))
        .await
        .expect("an answer without the body")
        .unwrap();
    String::from_utf8_lossy(&buf[..n])
        .split(' ')
        .nth(1)
        .unwrap_or("")
        .to_owned()
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn an_upload_is_refused_before_its_body_is_read(pool: PgPool) {
    let store = Arc::new(MemoryStore::new());
    let (backend, _dir) = started(pool, store).await;
    let a = backend.addr;
    let _board = board(a, &backend.relay, "Kitchen", 64, 32).await;
    let b = board_id(a, "Kitchen").await;
    let path = format!("/api/v0/boards/{b}/assets?name=x");
    // No session, and a board of another account: answered while the body has not been sent.
    assert_eq!(status_without_body(a, &path, None).await, "401");
    let other = backend.sign_in("second@example.com").await;
    assert_eq!(status_without_body(a, &path, Some(&other)).await, "404");
    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn the_library_is_full_at_32_assets_and_a_screen_over_the_budget_is_refused(pool: PgPool) {
    let store = Arc::new(MemoryStore::new());
    let (backend, _dir) = started(pool, store).await;
    let a = backend.addr;
    let _board = board(a, &backend.relay, "Kitchen", 64, 32).await;
    let b = board_id(a, "Kitchen").await;
    let mut ids = Vec::new();
    for i in 0..2 {
        let r = upload(a, &b, &format!("long{i}.gif"), "image/gif", gif(2, 2, 300)).await;
        assert_eq!(r.status, 201, "{}", r.body);
        ids.push(r.body["id"].as_str().unwrap().to_owned());
    }
    // Two assets of 300 frames at 64x32 are 1,843,200 bytes each: 3,686,400 over the budget.
    let mut s = screen_json(64, 32, &ids[0], None);
    let mut second = s["config"]["placements"][0].clone();
    second["id"] = json!("pic2");
    second["z"] = json!(1);
    second["config"]["image"]["asset"] = json!(ids[1]);
    s["config"]["placements"]
        .as_array_mut()
        .unwrap()
        .push(second);
    let path = format!("/api/v0/boards/{b}/screens");
    let r = send_json(a, "POST", &path, &s).await;
    assert_eq!(r.status, 201, "{}", r.body);
    let sid = r.body["id"].as_str().unwrap().to_owned();
    let r = send_json(
        a,
        "POST",
        &format!("{path}/{sid}/apply"),
        &json!({ "revision": 1 }),
    )
    .await;
    assert_eq!(r.status, 422, "{}", r.body);
    assert_eq!(r.body["problems"][0]["pointer"], "/config/placements");
    let message = r.body["problems"][0]["message"].as_str().unwrap();
    assert!(
        message.contains("3686400") && message.contains("3500000"),
        "{message}"
    );
    // The library holds 32 assets.
    for i in 2..32 {
        let r = upload(a, &b, &format!("p{i}"), "image/png", png(2, 2)).await;
        assert_eq!(r.status, 201, "{}", r.body);
    }
    let r = upload(a, &b, "one-too-many", "image/png", png(2, 2)).await;
    assert_eq!(
        (r.status, r.body["error"].as_str()),
        (409, Some("library_full"))
    );
    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn applied_frames_that_cannot_be_read_are_not_made_again(pool: PgPool) {
    let store = Arc::new(MemoryStore::new());
    let (backend, _dir) = started(pool.clone(), store.clone()).await;
    let a = backend.addr;
    let _board = board(a, &backend.relay, "Kitchen", 64, 32).await;
    let b = board_id(a, "Kitchen").await;
    let asset = upload(a, &b, "one.png", "image/png", png(8, 8)).await.body["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let path = format!("/api/v0/boards/{b}/screens");
    let s = send_json(a, "POST", &path, &screen_json(32, 16, &asset, None)).await;
    let sid = s.body["id"].as_str().unwrap().to_owned();
    let r = send_json(
        a,
        "POST",
        &format!("{path}/{sid}/apply"),
        &json!({ "revision": 1 }),
    )
    .await;
    assert_eq!(r.status, 200, "{}", r.body);
    let frames = format!("/api/v0/boards/{b}/assets/{asset}/frames?width=32&height=16");
    assert_eq!(raw(a, &frames).await.0, 200);
    // The applied frames' file is gone while the original is readable: unavailable, not made anew.
    let key: String = sqlx::query_scalar("SELECT key FROM applied_frames")
        .fetch_one(&pool)
        .await
        .unwrap();
    store.delete(&key).await.unwrap();
    let before = store.keys().len();
    assert_eq!(raw(a, &frames).await.0, 503);
    assert_eq!(
        store.keys().len(),
        before,
        "nothing was stored for the request"
    );
    // A newer apply removes them: the frames are then made for the request.
    let r = send_json(a, "PUT", &format!("{path}/{sid}"), &{
        let mut s = screen_json(40, 20, &asset, None);
        s["revision"] = json!(1);
        s
    })
    .await;
    assert_eq!(r.status, 200, "{}", r.body);
    let rev = r.body["revision"].clone();
    let r = send_json(
        a,
        "POST",
        &format!("{path}/{sid}/apply"),
        &json!({ "revision": rev }),
    )
    .await;
    assert_eq!(r.status, 200, "{}", r.body);
    assert_eq!(raw(a, &frames).await.0, 200);
    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn a_commit_that_reports_an_error_keeps_the_files_it_recorded(pool: PgPool) {
    let store = Arc::new(MemoryStore::new());
    let (backend, _dir) = started(pool.clone(), store.clone()).await;
    let a = backend.addr;
    let _board = board(a, &backend.relay, "Kitchen", 64, 32).await;
    let b = board_id(a, "Kitchen").await;
    // An upload whose recording transaction commits and then reports an error.
    backend.store.fail_after_commit(true);
    let r = upload(a, &b, "one.png", "image/png", png(8, 8)).await;
    assert!(r.status >= 500, "{} {}", r.status, r.body);
    backend.store.fail_after_commit(false);
    let key: String = sqlx::query_scalar("SELECT key FROM assets")
        .fetch_one(&pool)
        .await
        .expect("the upload was committed");
    assert!(store.get(&key).is_some(), "the recorded file was kept");
    let listed: i64 = sqlx::query_scalar("SELECT count(*) FROM asset_trash")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(listed, 0, "a recorded key is not listed");
    // An apply whose recording transaction commits and then reports an error.
    let asset: String = sqlx::query_scalar("SELECT id::text FROM assets")
        .fetch_one(&pool)
        .await
        .unwrap();
    let path = format!("/api/v0/boards/{b}/screens");
    let s = send_json(a, "POST", &path, &screen_json(32, 16, &asset, None)).await;
    let sid = s.body["id"].as_str().unwrap().to_owned();
    backend.store.fail_after_commit(true);
    let r = send_json(
        a,
        "POST",
        &format!("{path}/{sid}/apply"),
        &json!({ "revision": 1 }),
    )
    .await;
    assert!(r.status >= 500, "{} {}", r.status, r.body);
    backend.store.fail_after_commit(false);
    let frames_key: String = sqlx::query_scalar("SELECT key FROM applied_frames")
        .fetch_one(&pool)
        .await
        .expect("the apply was committed");
    assert!(
        store.get(&frames_key).is_some(),
        "the applied file was kept"
    );
    let listed: i64 = sqlx::query_scalar("SELECT count(*) FROM asset_trash")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(listed, 0, "no key of a recorded file is listed");
    // A key still listed (its transaction never committed) is made due and deleted.
    let files: Arc<dyn AssetStore> = store.clone();
    let lost = panelator_assets::key(&b);
    backend.store.reserve_key(&lost).await.unwrap();
    store
        .put(&lost, bytes::Bytes::from_static(b"x"))
        .await
        .unwrap();
    assert_eq!(
        backend
            .store
            .make_due(std::slice::from_ref(&lost))
            .await
            .unwrap(),
        vec![lost.clone()]
    );
    panelator_backend::assets::sweep_files(&backend.store, &files).await;
    assert!(store.get(&lost).is_none());
    assert!(store.get(&key).is_some() && store.get(&frames_key).is_some());
    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn a_release_tells_the_relay_before_its_files_hang_and_answers_within_its_bound(
    pool: PgPool,
) {
    let store = Arc::new(MemoryStore::new());
    let (backend, _dir) = started(pool.clone(), store.clone()).await;
    let a = backend.addr;
    let mut ws = board(a, &backend.relay, "Kitchen", 64, 32).await;
    let b = board_id(a, "Kitchen").await;
    assert_eq!(
        upload(a, &b, "one.png", "image/png", png(8, 8))
            .await
            .status,
        201
    );
    store.set(Op::Delete, Fault::Hang);
    let started = std::time::Instant::now();
    let reset = tokio::spawn(async move {
        send_json(
            a,
            "POST",
            &format!("/api/v0/boards/{b}/factory-reset"),
            &json!(null),
        )
        .await
    });
    // The board is told while the deletes are still hanging.
    assert_eq!(
        next_message(&mut ws.ws, Duration::from_secs(2)).await,
        Some(BackendMessage::FactoryReset)
    );
    assert!(!reset.is_finished(), "the request waits on its deletes");
    let r = tokio::time::timeout(Duration::from_secs(8), reset)
        .await
        .expect("within the bound")
        .unwrap();
    assert_eq!(r.status, 200, "{}", r.body);
    assert!(started.elapsed() >= Duration::from_secs(4));
    let left: i64 = sqlx::query_scalar("SELECT count(*) FROM asset_trash")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(left, 1, "the sweep deletes it later");
    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn the_sweep_gets_past_many_hanging_keys_to_a_later_one(pool: PgPool) {
    let store = Arc::new(MemoryStore::new());
    let (backend, _dir) = started(pool.clone(), store.clone()).await;
    // Twelve keys that sort first and hang, then one that works.
    for i in 0..12 {
        let key = format!("boards/a/00000000-0000-0000-0000-0000000000{i:02}");
        sqlx::query("INSERT INTO asset_trash (key, due_at) VALUES ($1, now())")
            .bind(&key)
            .execute(&pool)
            .await
            .unwrap();
        store
            .put(&key, bytes::Bytes::from_static(b"x"))
            .await
            .unwrap();
        store.hang_delete_of(&key);
    }
    let ok = "boards/z/ffffffff-ffff-ffff-ffff-ffffffffffff";
    sqlx::query("INSERT INTO asset_trash (key, due_at) VALUES ($1, now())")
        .bind(ok)
        .execute(&pool)
        .await
        .unwrap();
    store
        .put(ok, bytes::Bytes::from_static(b"x"))
        .await
        .unwrap();
    let files: Arc<dyn AssetStore> = store.clone();
    tokio::time::timeout(
        Duration::from_secs(90),
        panelator_backend::assets::sweep_files(&backend.store, &files),
    )
    .await
    .expect("the sweep ends");
    assert!(store.get(ok).is_none(), "the later key was deleted");
    let left: i64 = sqlx::query_scalar("SELECT count(*) FROM asset_trash")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(left, 12, "the hanging ones stay listed");
    backend.stop().await;
}

// Spec 392: an image reference and U+0000 in the same config, in a string and in a member name.
#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn an_image_config_with_u0000_resolves_pushes_and_reads_back(pool: PgPool) {
    for others in [
        json!({ "text": "a\u{0}b", "nested": { "k": ["\u{0}"] } }),
        json!({ "a\u{0}b": 1, "nested": { "\u{0}": [{ "k\u{0}": true }] } }),
    ] {
        let dir = picture_dir();
        let backend = start_all(
            pool.clone(),
            Some(dir.path()),
            &[],
            RelayConfig::default(),
            None,
            Some(Arc::new(MemoryStore::new())),
            PoolLimits::default(),
        )
        .await;
        let a = backend.addr;
        let first = board(a, &backend.relay, "Kitchen", 64, 32).await;
        let player: Player = first.player.clone();
        drop(first);
        let b = board_id(a, "Kitchen").await;
        let up = upload(a, &b, "still.png", "image/png", png(16, 8)).await;
        let asset = up.body["id"].as_str().unwrap().to_owned();
        let mut sent = screen_json(32, 16, &asset, Some("cover"));
        for (k, v) in others.as_object().unwrap() {
            sent["config"]["placements"][0]["config"][k] = v.clone();
        }
        let s = send_json(a, "POST", &format!("/api/v0/boards/{b}/screens"), &sent).await;
        assert_eq!(s.status, 201, "{}", s.body);
        assert_eq!(s.body["config"], sent["config"]);
        let sid = s.body["id"].as_str().unwrap().to_owned();

        let mut ws = connect_holding(a, &player, 64, 32, vec![]).await;
        assert!(matches!(
            next_message(&mut ws, WAIT).await,
            Some(BackendMessage::Claimed(_))
        ));
        let r = send_json(
            a,
            "POST",
            &format!("/api/v0/boards/{b}/screens/{sid}/apply"),
            &json!({ "revision": 1 }),
        )
        .await;
        assert_eq!(r.status, 200, "{}", r.body);
        let Some(BackendMessage::AssetBegin(begin)) = next_message(&mut ws, WAIT).await else {
            panic!("a begin");
        };
        let mut n = 0usize;
        while n < begin.bytes as usize {
            let Some(BackendMessage::AssetChunk(c)) = next_message(&mut ws, WAIT).await else {
                panic!("a chunk");
            };
            n += c.data.len();
        }
        let Some(BackendMessage::ConfigPush(push)) = next_message(&mut ws, WAIT).await else {
            panic!("the config");
        };
        let bytes = push.screen.placements[0].config.clone();
        assert!(bytes.contains(&begin.name), "{bytes}");
        assert!(bytes.contains("\\u0000"), "{bytes}");
        let pushed: Value = serde_json::from_str(&bytes).unwrap();
        for (k, v) in others.as_object().unwrap() {
            assert_eq!(&pushed[k], v);
        }
        assert_ne!(
            pushed["image"],
            sent["config"]["placements"][0]["config"]["image"]
        );
        assert_eq!(
            bytes,
            panelator_wire::canonical_json(pushed.as_object().unwrap()).unwrap()
        );

        // The applied route has the config as written.
        let applied = request(a, "GET", &format!("/api/v0/boards/{b}/applied"), &[], None).await;
        assert_eq!(applied.body["config"], sent["config"]);
        drop(ws);

        // Reconnecting, holding the frames, is sent the same config.
        let held = vec![panelator_wire::HeldAsset {
            name: begin.name.clone(),
            bytes: begin.bytes,
        }];
        let mut ws = connect_holding(a, &player, 64, 32, held).await;
        assert!(matches!(
            next_message(&mut ws, WAIT).await,
            Some(BackendMessage::Claimed(_))
        ));
        let Some(BackendMessage::ConfigPush(again)) = next_message(&mut ws, WAIT).await else {
            panic!("the config again");
        };
        assert_eq!(again.screen.placements[0].config, bytes);
        drop(ws);
        backend.stop().await;
        sqlx::query("DELETE FROM accounts")
            .execute(&pool)
            .await
            .unwrap();
    }
}

/// Two placements: the first shows `first`, the second `second`, side by side.
fn two_pictures(first: &str, second: &str) -> Value {
    let mut s = screen_json(32, 16, first, None);
    let mut p = s["config"]["placements"][0].clone();
    p["id"] = json!("pic2");
    p["x"] = json!(32);
    p["config"]["image"] = json!({ "asset": second });
    s["config"]["placements"].as_array_mut().unwrap().push(p);
    s
}

async fn one_turn_backend(
    pool: PgPool,
    store: Arc<MemoryStore>,
) -> (common::Backend, tempfile::TempDir) {
    let dir = picture_dir();
    let backend = start_all(
        pool,
        Some(dir.path()),
        &[],
        RelayConfig::default(),
        None,
        Some(store),
        PoolLimits {
            total: 1,
            per_account: 1,
            wait: Duration::from_secs(1),
        },
    )
    .await;
    (backend, dir)
}

async fn key_of(pool: &PgPool, asset: &str) -> String {
    sqlx::query_scalar("SELECT key FROM assets WHERE id::text = $1")
        .bind(asset)
        .fetch_one(pool)
        .await
        .unwrap()
}

async fn applied_count(pool: &PgPool) -> i64 {
    sqlx::query_scalar("SELECT count(*) FROM applied_frames")
        .fetch_one(pool)
        .await
        .unwrap()
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn a_waiting_request_reads_no_upload_and_the_read_is_inside_the_turn(pool: PgPool) {
    let store = Arc::new(MemoryStore::new());
    let (backend, _dir) = one_turn_backend(pool.clone(), store.clone()).await;
    let a = backend.addr;
    let _board = board(a, &backend.relay, "Kitchen", 64, 32).await;
    let b = board_id(a, "Kitchen").await;
    let x = upload(a, &b, "x.png", "image/png", png(8, 8)).await.body["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let y = upload(a, &b, "y.png", "image/png", png(9, 9)).await.body["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let (kx, ky) = (key_of(&pool, &x).await, key_of(&pool, &y).await);
    let path = format!("/api/v0/boards/{b}/screens");
    let s = send_json(a, "POST", &path, &screen_json(32, 16, &y, None)).await;
    let sid = s.body["id"].as_str().unwrap().to_owned();
    let frames = |id: &str| format!("/api/v0/boards/{b}/assets/{id}/frames?width=32&height=16");
    store.hold_reads_of(&kx);
    let first = tokio::spawn({
        let p = frames(&x);
        async move { raw(a, &p).await }
    });
    tokio::time::timeout(Duration::from_secs(10), store.wait_for_reads(&kx, 1))
        .await
        .expect("X's read started");
    // X holds the account's turn: Y's frames request and an apply needing Y are busy and read nothing.
    let r = raw(a, &frames(&y)).await;
    assert_eq!(r.0, 503, "{}", String::from_utf8_lossy(&r.1));
    assert!(String::from_utf8_lossy(&r.1).contains("busy"));
    let r = send_json(
        a,
        "POST",
        &format!("{path}/{sid}/apply"),
        &json!({ "revision": 1 }),
    )
    .await;
    assert_eq!(r.status, 503, "{}", r.body);
    assert_eq!(r.body["error"], "busy", "{}", r.body);
    assert_eq!(store.reads_of(&ky), 0, "a waiting request read the upload");
    assert_eq!(applied_count(&pool).await, 0);
    store.release_reads_of(&kx);
    assert_eq!(first.await.unwrap().0, 200);
    assert_eq!(raw(a, &frames(&y)).await.0, 200);
    assert_eq!(store.reads_of(&ky), 1);
    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn a_read_that_hangs_inside_the_turn_is_given_up_after_its_limit(pool: PgPool) {
    let store = Arc::new(MemoryStore::new());
    let (backend, _dir) = started(pool.clone(), store.clone()).await;
    let a = backend.addr;
    let _board = board(a, &backend.relay, "Kitchen", 64, 32).await;
    let b = board_id(a, "Kitchen").await;
    let x = upload(a, &b, "x.png", "image/png", png(8, 8)).await.body["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let y = upload(a, &b, "y.png", "image/png", png(9, 9)).await.body["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let kx = key_of(&pool, &x).await;
    let originals = store.keys();
    let path = format!("/api/v0/boards/{b}/screens");
    let s = send_json(a, "POST", &path, &two_pictures(&y, &x)).await;
    assert_eq!(s.status, 201, "{}", s.body);
    let sid = s.body["id"].as_str().unwrap().to_owned();
    let frames = |id: &str| format!("/api/v0/boards/{b}/assets/{id}/frames?width=32&height=16");
    store.hold_reads_of(&kx);
    let r = tokio::time::timeout(Duration::from_secs(15), raw(a, &frames(&x)))
        .await
        .expect("answered within 15 seconds");
    assert_eq!(r.0, 503);
    assert!(String::from_utf8_lossy(&r.1).contains("the asset storage failed"));
    let r = tokio::time::timeout(
        Duration::from_secs(15),
        send_json(
            a,
            "POST",
            &format!("{path}/{sid}/apply"),
            &json!({ "revision": 1 }),
        ),
    )
    .await
    .expect("answered within 15 seconds");
    assert_eq!(r.status, 503, "{}", r.body);
    assert_eq!(r.body["error"], "unavailable", "{}", r.body);
    assert!(r.body.to_string().contains("the asset storage failed"));
    assert_eq!(store.keys(), originals, "Y's frames were removed");
    assert_eq!(applied_count(&pool).await, 0);
    assert_eq!(raw(a, &frames(&y)).await.0, 200);
    backend.stop().await;
}
