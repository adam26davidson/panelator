//! The board's timezone against a database and a test client playing the board (spec 233 AC-5 to
//! AC-8, AC-15).

mod common;

use std::time::Duration;

use common::{board, board_id, connect_as, next_message, next_raw, request, send_json, start};
use panelator_wire::{BackendMessage, Time, decode_backend_message};
use serde_json::{Value, json};
use sqlx::PgPool;

const WAIT: Duration = Duration::from_secs(3);
const NONE: Duration = Duration::from_millis(300);

const BERLIN_RULE: &str = "CET-1CEST,M3.5.0,M10.5.0/3";

/// The next frame, which must be a `time`.
async fn time_of(ws: &mut common::Ws) -> Time {
    let frame = next_raw(ws, WAIT).await.expect("a frame");
    match decode_backend_message(&frame).expect("a message") {
        BackendMessage::Time(t) => t,
        other => panic!("expected a time, got {other:?}"),
    }
}

async fn put(addr: std::net::SocketAddr, board: &str, body: &Value) -> common::Answer {
    send_json(
        addr,
        "PUT",
        &format!("/api/v0/boards/{board}/timezone"),
        body,
    )
    .await
}

async fn read(addr: std::net::SocketAddr, board: &str) -> common::Answer {
    common::get(addr, &format!("/api/v0/boards/{board}/timezone")).await
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn utc_until_set_then_the_connected_board_is_sent_the_time(pool: PgPool) {
    let (backend, _dir) = start(pool.clone()).await;
    let a = backend.addr;
    let mut ws = board(a, &backend.relay, "Kitchen", 64, 32).await;
    let b = board_id(a, "Kitchen").await;
    // AC-5, AC-6: every board is UTC until set (the first time, sent on connecting, was skipped
    // by `board`).
    let r = read(a, &b).await;
    assert_eq!((r.status, r.body), (200, json!({ "timezone": "UTC" })));
    // AC-7: a zone name is stored and the connected board is sent time at once.
    let before = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_millis();
    let r = put(a, &b, &json!({ "timezone": "Europe/Berlin" })).await;
    assert_eq!(
        (r.status, r.body),
        (200, json!({ "timezone": "Europe/Berlin", "sent": true }))
    );
    let t = time_of(&mut ws).await;
    assert_eq!(
        (t.timezone.as_str(), t.rule.as_str()),
        ("Europe/Berlin", BERLIN_RULE)
    );
    assert!(u128::from(t.unix_ms) >= before, "the backend's clock");
    assert_eq!(
        read(a, &b).await.body,
        json!({ "timezone": "Europe/Berlin" })
    );
    // The same timezone again is allowed and sends again.
    let r = put(a, &b, &json!({ "timezone": "Europe/Berlin" })).await;
    assert_eq!((r.status, r.body["sent"].clone()), (200, json!(true)));
    assert_eq!(time_of(&mut ws).await.timezone, "Europe/Berlin");
    let stored: String = sqlx::query_scalar("SELECT timezone FROM boards")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(stored, "Europe/Berlin");
    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn a_board_that_is_away_gets_the_timezone_when_it_connects(pool: PgPool) {
    let (backend, _dir) = start(pool).await;
    let a = backend.addr;
    let ws = board(a, &backend.relay, "Kitchen", 64, 32).await;
    let player = ws.player.clone();
    let b = board_id(a, "Kitchen").await;
    drop(ws);
    while backend.relay.is_connected(&player.key) {
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    let r = put(a, &b, &json!({ "timezone": "Asia/Kolkata" })).await;
    assert_eq!(
        (r.status, r.body),
        (200, json!({ "timezone": "Asia/Kolkata", "sent": false }))
    );
    let mut ws = connect_as(a, &player, 64, 32).await;
    assert!(matches!(
        next_message(&mut ws, WAIT).await,
        Some(BackendMessage::Claimed(_))
    ));
    let t = time_of(&mut ws).await;
    assert_eq!(
        (t.timezone.as_str(), t.rule.as_str()),
        ("Asia/Kolkata", "IST-5:30")
    );
    assert_eq!(next_raw(&mut ws, NONE).await, None);
    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn a_refused_name_changes_and_sends_nothing(pool: PgPool) {
    let (backend, _dir) = start(pool).await;
    let a = backend.addr;
    let mut ws = board(a, &backend.relay, "Kitchen", 64, 32).await;
    let b = board_id(a, "Kitchen").await;
    for name in ["europe/berlin", "Mars/Olympus", "", "UTC ", "EUROPE/BERLIN"] {
        let r = put(a, &b, &json!({ "timezone": name })).await;
        assert_eq!(r.status, 422, "{name:?}");
        assert_eq!(r.body["error"], "invalid", "{name:?}");
        let problems = r.body["problems"].as_array().unwrap();
        assert_eq!(problems.len(), 1, "{name:?}");
        assert_eq!(problems[0]["pointer"], "/timezone", "{name:?}");
    }
    // A body that is not a BoardTimezone.
    for body in [
        json!({}),
        json!({ "timezone": 3 }),
        json!({ "timezone": "UTC", "extra": 1 }),
        json!(null),
    ] {
        let r = put(a, &b, &body).await;
        assert_eq!(
            (r.status, r.body["error"].clone()),
            (400, json!("bad_request")),
            "{body}"
        );
    }
    let raw = request(
        a,
        "PUT",
        &format!("/api/v0/boards/{b}/timezone"),
        &[],
        Some(b"not json".to_vec()),
    )
    .await;
    assert_eq!(raw.status, 400);
    assert_eq!(read(a, &b).await.body, json!({ "timezone": "UTC" }));
    assert_eq!(next_raw(&mut ws, NONE).await, None);
    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn another_accounts_or_unknown_board_is_not_found(pool: PgPool) {
    let (backend, _dir) = start(pool).await;
    let a = backend.addr;
    let _ws = board(a, &backend.relay, "Kitchen", 64, 32).await;
    let b = board_id(a, "Kitchen").await;
    let other = backend.sign_in("other@example.com").await;
    let unknown = uuid::Uuid::new_v4().to_string();
    for id in [b.clone(), unknown] {
        let path = format!("/api/v0/boards/{id}/timezone");
        for (method, body) in [
            ("GET", None),
            (
                "PUT",
                Some(serde_json::to_vec(&json!({ "timezone": "UTC" })).unwrap()),
            ),
        ] {
            let r = request(a, method, &path, &[("cookie", &other)], body.clone()).await;
            assert_eq!(
                (r.status, r.body["error"].clone()),
                (404, json!("not_found")),
                "{method} {id}"
            );
            if id != b {
                let r = request(a, method, &path, &[], body).await;
                assert_eq!(r.status, 404, "{method} {id}");
            }
        }
    }
    // No session, no answer.
    let r = request(
        a,
        "GET",
        &format!("/api/v0/boards/{b}/timezone"),
        &[("cookie", "")],
        None,
    )
    .await;
    assert_eq!(r.status, 401);
    let r = request(a, "GET", "/api/v0/timezones", &[("cookie", "")], None).await;
    assert_eq!(r.status, 401);
    assert_eq!(read(a, &b).await.body, json!({ "timezone": "UTC" }));
    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn the_list_of_zones_is_what_a_write_accepts(pool: PgPool) {
    let (backend, _dir) = start(pool).await;
    let a = backend.addr;
    let _ws = board(a, &backend.relay, "Kitchen", 64, 32).await;
    let b = board_id(a, "Kitchen").await;
    let list = common::get(a, "/api/v0/timezones").await;
    assert_eq!(list.status, 200);
    let zones = list.body["zones"].as_array().unwrap();
    let names: Vec<&str> = zones.iter().map(|z| z["name"].as_str().unwrap()).collect();
    assert!(
        names.windows(2).all(|w| w[0] < w[1]),
        "byte order, each once"
    );
    let offset = |name: &str| {
        zones
            .iter()
            .find(|z| z["name"] == name)
            .map(|z| z["utc_offset_s"].clone())
    };
    assert_eq!(offset("UTC"), Some(json!(0)));
    assert_eq!(offset("Asia/Kolkata"), Some(json!(19800)));
    assert_eq!(offset("America/Sao_Paulo"), Some(json!(-10800)));
    assert!(
        offset("Europe/Berlin") == Some(json!(3600))
            || offset("Europe/Berlin") == Some(json!(7200))
    );
    assert!(offset("Asia/Calcutta").is_some(), "links are kept");
    // Every name of a sample is accepted: the first, the last, the middle and a link.
    for name in [
        names[0],
        names[names.len() / 2],
        names[names.len() - 1],
        "Asia/Calcutta",
    ] {
        let r = put(a, &b, &json!({ "timezone": name })).await;
        assert_eq!(r.status, 200, "{name}");
    }
    backend.stop().await;
}
