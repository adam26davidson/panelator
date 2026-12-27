//! The board's timezone through the API and the relay (spec 233 AC-5 to AC-8, AC-15, last bullet).

mod common;

use std::time::Duration;

use common::{
    Answer, board, board_id, connect_as, disconnected, get, next_raw, next_time, request,
    send_json, start, unclaimed,
};
use panelator_wire::{BackendMessage, decode_backend_message};
use serde_json::{Value, json};
use sqlx::PgPool;

const WAIT: Duration = Duration::from_secs(3);
const NONE: Duration = Duration::from_millis(300);

fn error(r: &Answer) -> (u16, Option<&str>) {
    (r.status, r.body["error"].as_str())
}

async fn put(addr: std::net::SocketAddr, board: &str, body: &Value) -> Answer {
    send_json(
        addr,
        "PUT",
        &format!("/api/v0/boards/{board}/timezone"),
        body,
    )
    .await
}

async fn stored(pool: &PgPool) -> String {
    sqlx::query_scalar("SELECT timezone FROM boards")
        .fetch_one(pool)
        .await
        .expect("timezone")
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn every_board_is_utc_until_set_and_a_set_is_sent_at_once(pool: PgPool) {
    let (backend, _dir) = start(pool.clone()).await;
    let a = backend.addr;
    // AC-9: a board connecting is sent time with the store's zone, UTC until set.
    let mut ws = board(a, &backend.relay, "Kitchen", 64, 32).await;
    let b = board_id(a, "Kitchen").await;
    let path = format!("/api/v0/boards/{b}/timezone");
    let r = get(a, &path).await;
    assert_eq!((r.status, r.body), (200, json!({ "timezone": "UTC" })));
    // AC-7: a zone name is stored and a connected board is sent time with it at once.
    let r = put(a, &b, &json!({ "timezone": "Europe/Berlin" })).await;
    assert_eq!(
        (r.status, r.body),
        (200, json!({ "timezone": "Europe/Berlin", "sent": true }))
    );
    let t = next_time(&mut ws, WAIT).await.expect("time");
    assert_eq!(
        (t.timezone.as_str(), t.rule.as_str()),
        ("Europe/Berlin", "CET-1CEST,M3.5.0,M10.5.0/3")
    );
    assert!(t.unix_ms > 1_700_000_000_000);
    let r = get(a, &path).await;
    assert_eq!(r.body, json!({ "timezone": "Europe/Berlin" }));
    // Setting the same zone again sends again.
    let r = put(a, &b, &json!({ "timezone": "Europe/Berlin" })).await;
    assert_eq!(r.body["sent"], json!(true));
    assert!(next_time(&mut ws, WAIT).await.is_some());
    // A board that is not connected gets the zone when it connects.
    let player = ws.player.clone();
    drop(ws);
    disconnected(&backend.relay, &player.key).await;
    let r = put(a, &b, &json!({ "timezone": "Asia/Kolkata" })).await;
    assert_eq!(
        (r.status, r.body),
        (200, json!({ "timezone": "Asia/Kolkata", "sent": false }))
    );
    let mut ws = connect_as(a, &player, 64, 32).await;
    // Its name, then time with the zone and rule.
    assert!(matches!(
        decode_backend_message(&next_raw(&mut ws, WAIT).await.unwrap()),
        Ok(BackendMessage::Claimed(_))
    ));
    let t = next_time(&mut ws, WAIT).await.expect("time");
    assert_eq!(
        (t.timezone.as_str(), t.rule.as_str()),
        ("Asia/Kolkata", "IST-5:30")
    );
    assert_eq!(stored(&pool).await, "Asia/Kolkata");
    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn a_name_the_database_lacks_changes_and_sends_nothing(pool: PgPool) {
    let (backend, _dir) = start(pool.clone()).await;
    let a = backend.addr;
    let mut ws = board(a, &backend.relay, "Kitchen", 64, 32).await;
    let b = board_id(a, "Kitchen").await;
    let long = "a".repeat(65);
    for name in ["europe/berlin", "Mars/Olympus", "", "UTC ", long.as_str()] {
        let r = put(a, &b, &json!({ "timezone": name })).await;
        assert_eq!(error(&r), (422, Some("invalid")), "{name:?}");
        assert_eq!(
            r.body["problems"][0]["pointer"],
            json!("/timezone"),
            "{name:?}"
        );
        assert_eq!(r.body["problems"].as_array().unwrap().len(), 1, "{name:?}");
    }
    for body in [
        json!({}),
        json!({ "timezone": "UTC", "more": 1 }),
        json!({ "timezone": 5 }),
        json!(null),
    ] {
        let r = put(a, &b, &body).await;
        assert_eq!(error(&r), (400, Some("bad_request")), "{body}");
    }
    assert_eq!(stored(&pool).await, "UTC");
    assert!(next_raw(&mut ws, NONE).await.is_none());
    // A board that does not exist, or is another account's, is not found.
    let missing = "0b7c6f1e-3d2a-4c5b-9e8f-1a2b3c4d5e6f";
    let r = get(a, &format!("/api/v0/boards/{missing}/timezone")).await;
    assert_eq!(error(&r), (404, Some("not_found")));
    let r = put(a, missing, &json!({ "timezone": "UTC" })).await;
    assert_eq!(error(&r), (404, Some("not_found")));
    let other = backend.sign_in("other@example.com").await;
    let r = request(
        a,
        "GET",
        &format!("/api/v0/boards/{b}/timezone"),
        &[("cookie", &other)],
        None,
    )
    .await;
    assert_eq!(error(&r), (404, Some("not_found")));
    let r = request(
        a,
        "PUT",
        &format!("/api/v0/boards/{b}/timezone"),
        &[("cookie", &other)],
        Some(br#"{"timezone":"Europe/Berlin"}"#.to_vec()),
    )
    .await;
    assert_eq!(error(&r), (404, Some("not_found")));
    assert_eq!(stored(&pool).await, "UTC");
    // A request with no session is refused.
    let r = request(
        a,
        "GET",
        &format!("/api/v0/boards/{b}/timezone"),
        &[("cookie", "")],
        None,
    )
    .await;
    assert_eq!(error(&r), (401, Some("unauthenticated")));
    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn the_zone_list_is_what_a_put_accepts(pool: PgPool) {
    let (backend, _dir) = start(pool).await;
    let a = backend.addr;
    let r = get(a, "/api/v0/timezones").await;
    assert_eq!(r.status, 200);
    let zones = r.body["zones"].as_array().unwrap();
    let names: Vec<&str> = zones.iter().map(|z| z["name"].as_str().unwrap()).collect();
    assert!(names.windows(2).all(|w| w[0] < w[1]));
    assert!(names.contains(&"UTC") && names.contains(&"Europe/Berlin"));
    let berlin = zones.iter().find(|z| z["name"] == "Europe/Berlin").unwrap();
    assert!([3600, 7200].contains(&berlin["utc_offset_s"].as_i64().unwrap()));
    let (_unclaimed, code) = unclaimed(a, &backend.relay, 64, 32).await;
    let _ = code;
    let r = request(a, "GET", "/api/v0/timezones", &[("cookie", "")], None).await;
    assert_eq!(error(&r), (401, Some("unauthenticated")));
    // Every listed name is accepted (a sample: all of them would be one request each).
    let board = board(a, &backend.relay, "Kitchen", 64, 32).await;
    drop(board);
    let b = board_id(a, "Kitchen").await;
    for name in names.iter().step_by(40) {
        let r = put(a, &b, &json!({ "timezone": name })).await;
        assert_eq!(r.status, 200, "{name}");
    }
    backend.stop().await;
}
