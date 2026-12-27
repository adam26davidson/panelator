//! Board identity and claiming against a database and a test client playing the board (spec 232
//! AC-16, last bullet).

mod common;

use std::net::SocketAddr;
use std::time::Duration;

use common::{
    Answer, Player, board, board_id, connect_as, disconnected, eventually, fixture, fixture_json,
    next_binary, next_message, reconnect, request, send_json, start, unclaimed,
};
use futures_util::StreamExt;
use panelator_wire::BackendMessage;
use serde_json::{Value, json};
use sqlx::PgPool;
use tokio_tungstenite::tungstenite::Message;

const WAIT: Duration = Duration::from_secs(3);
const NONE: Duration = Duration::from_millis(300);

async fn as_account(
    addr: SocketAddr,
    cookie: &str,
    method: &str,
    path: &str,
    body: Option<&Value>,
) -> Answer {
    request(
        addr,
        method,
        path,
        &[("cookie", cookie)],
        body.map(|b| serde_json::to_vec(b).unwrap()),
    )
    .await
}

async fn claim_as(addr: SocketAddr, cookie: &str, code: &str, name: &str) -> Answer {
    as_account(
        addr,
        cookie,
        "POST",
        "/api/v0/boards/claim",
        Some(&json!({ "code": code, "name": name })),
    )
    .await
}

async fn close_code(ws: &mut common::Ws) -> Option<u16> {
    loop {
        match tokio::time::timeout(WAIT, ws.next()).await {
            Ok(Some(Ok(Message::Close(frame)))) => return frame.map(|f| u16::from(f.code)),
            Ok(Some(Ok(_))) => {}
            _ => return None,
        }
    }
}

async fn count(pool: &PgPool, sql: &'static str) -> i64 {
    sqlx::query_scalar(sql).fetch_one(pool).await.unwrap()
}

fn error(a: &Answer) -> (u16, Option<&str>) {
    (a.status, a.body["error"].as_str())
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn the_path_of_the_milestone(pool: PgPool) {
    let (backend, _dir) = start(pool).await;
    let a = backend.addr;
    let (mut ws, code) = unclaimed(a, &backend.relay, 64, 32).await;
    // The code is shown as XXXX-XXXX; the account types it in lower case with a space.
    let typed = format!("{} {}", code[..4].to_lowercase(), code[5..].to_lowercase());
    let claim = send_json(
        a,
        "POST",
        "/api/v0/boards/claim",
        &json!({ "code": typed, "name": "Kitchen" }),
    )
    .await;
    assert_eq!(claim.status, 201, "{}", claim.body);
    assert_eq!(claim.body["name"], "Kitchen");
    assert_eq!(claim.body["connected"], true);
    let b = claim.body["id"].as_str().unwrap().to_owned();
    assert_eq!(
        next_message(&mut ws, WAIT).await,
        Some(BackendMessage::Claimed(panelator_wire::Claimed {
            name: "Kitchen".into()
        }))
    );
    let s = send_json(
        a,
        "POST",
        &format!("/api/v0/boards/{b}/screens"),
        &json!({ "name": "Morning", "config": fixture_json("screen-config-one-placement.json") }),
    )
    .await;
    assert_eq!(s.status, 201, "{}", s.body);
    let apply = send_json(
        a,
        "POST",
        &format!(
            "/api/v0/boards/{b}/screens/{}/apply",
            s.body["id"].as_str().unwrap()
        ),
        &json!({ "revision": 1 }),
    )
    .await;
    assert_eq!(apply.body["pushed"], true);
    let push = fixture("config-push-one-placement.cbor");
    assert_eq!(next_binary(&mut ws, WAIT).await, Some(push.clone()));
    let player = ws.player.clone();
    drop(ws);
    disconnected(&backend.relay, &player.key).await;
    // The board reconnects: `claimed`, then the push; no code.
    let mut ws = reconnect(a, &backend.relay, &player, 64, 32).await;
    assert_eq!(next_binary(&mut ws, WAIT).await, Some(push));
    assert_eq!(next_binary(&mut ws, NONE).await, None);
    // The code is spent.
    let again = send_json(
        a,
        "POST",
        "/api/v0/boards/claim",
        &json!({ "code": code, "name": "Other" }),
    )
    .await;
    assert_eq!(error(&again), (404, Some("not_found")));
    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn every_answer_of_a_claim(pool: PgPool) {
    let (backend, _dir) = start(pool).await;
    let a = backend.addr;
    let (mut ws, code) = unclaimed(a, &backend.relay, 64, 32).await;
    // Every problem is returned, with its pointer.
    let bad = send_json(
        a,
        "POST",
        "/api/v0/boards/claim",
        &json!({ "code": "12345", "name": " x" }),
    )
    .await;
    assert_eq!(error(&bad), (422, Some("invalid")));
    let pointers: Vec<_> = bad.body["problems"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["pointer"].as_str().unwrap())
        .collect();
    assert_eq!(pointers, ["/code", "/name"]);
    // Letters outside the alphabet.
    let u = send_json(
        a,
        "POST",
        "/api/v0/boards/claim",
        &json!({ "code": "UUUU-UUUU", "name": "x" }),
    )
    .await;
    assert_eq!(error(&u), (422, Some("invalid")));
    // A code no board shows.
    let missing = send_json(
        a,
        "POST",
        "/api/v0/boards/claim",
        &json!({ "code": "0000-0000", "name": "x" }),
    )
    .await;
    assert_eq!(error(&missing), (404, Some("not_found")));
    // A name another board of the account has: the code stays valid.
    let _first = board(a, &backend.relay, "Kitchen", 64, 32).await;
    let taken = send_json(
        a,
        "POST",
        "/api/v0/boards/claim",
        &json!({ "code": code, "name": "Kitchen" }),
    )
    .await;
    assert_eq!(error(&taken), (409, Some("name_taken")));
    assert!(backend.relay.board_with_code(&code).is_some());
    // O reads as 0, I and L as 1: the code is read as typed on a panel.
    let ok = send_json(
        a,
        "POST",
        "/api/v0/boards/claim",
        &json!({ "code": code.to_lowercase(), "name": "Hall" }),
    )
    .await;
    assert_eq!(ok.status, 201, "{}", ok.body);
    assert!(matches!(
        next_message(&mut ws, WAIT).await,
        Some(BackendMessage::Claimed(_))
    ));
    // The account lists both boards.
    let list = common::get(a, "/api/v0/boards").await;
    assert_eq!(list.body["boards"].as_array().unwrap().len(), 2);
    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn ten_codes_not_found_in_an_hour_stop_the_lookups(pool: PgPool) {
    let (backend, _dir) = start(pool).await;
    let a = backend.addr;
    let (_ws, code) = unclaimed(a, &backend.relay, 64, 32).await;
    for _ in 0..10 {
        let r = send_json(
            a,
            "POST",
            "/api/v0/boards/claim",
            &json!({ "code": "0000-0000", "name": "x" }),
        )
        .await;
        assert_eq!(error(&r), (404, Some("not_found")));
    }
    // Now even the right code is not looked up.
    let r = send_json(
        a,
        "POST",
        "/api/v0/boards/claim",
        &json!({ "code": code, "name": "x" }),
    )
    .await;
    assert_eq!(error(&r), (429, Some("too_many_requests")));
    // Another account is not limited by this one's misses.
    let other = backend.sign_in("other@example.com").await;
    let r = claim_as(a, &other, "0000-0000", "x").await;
    assert_eq!(error(&r), (404, Some("not_found")));
    // An hour later the account may try again.
    backend.clock.advance(time::Duration::minutes(61));
    let r = send_json(
        a,
        "POST",
        "/api/v0/boards/claim",
        &json!({ "code": code, "name": "x" }),
    )
    .await;
    assert_eq!(r.status, 201, "{}", r.body);
    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn two_claims_of_one_code_one_succeeds(pool: PgPool) {
    let (backend, _dir) = start(pool).await;
    let a = backend.addr;
    let (_ws, code) = unclaimed(a, &backend.relay, 64, 32).await;
    let two = backend.sign_in("two@example.com").await;
    let one = backend.cookie.clone();
    let (x, y) = tokio::join!(
        claim_as(a, &one, &code, "one"),
        claim_as(a, &two, &code, "two")
    );
    let mut statuses = [x.status, y.status];
    statuses.sort_unstable();
    assert_eq!(statuses, [201, 404]);
    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn an_account_sees_only_its_boards(pool: PgPool) {
    let (backend, _dir) = start(pool.clone()).await;
    let a = backend.addr;
    let _mine = board(a, &backend.relay, "Kitchen", 64, 32).await;
    let b = board_id(a, "Kitchen").await;
    let s = send_json(
        a,
        "POST",
        &format!("/api/v0/boards/{b}/screens"),
        &json!({ "name": "Morning", "config": fixture_json("screen-config-one-placement.json") }),
    )
    .await
    .body;
    let screen = s["id"].as_str().unwrap().to_owned();
    // An unclaimed board.
    let (_ws, _code) = unclaimed(a, &backend.relay, 64, 32).await;
    let unclaimed_id: uuid::Uuid =
        sqlx::query_scalar("SELECT id FROM boards WHERE account_id IS NULL")
            .fetch_one(&pool)
            .await
            .unwrap();
    let other = backend.sign_in("other@example.com").await;
    assert_eq!(
        as_account(a, &other, "GET", "/api/v0/boards", None)
            .await
            .body,
        json!({ "boards": [] })
    );
    let write = json!({ "name": "X", "config": fixture_json("screen-config-one-placement.json"), "revision": 1 });
    let rev = json!({ "revision": 1 });
    for board_id in [
        b.clone(),
        unclaimed_id.to_string(),
        uuid::Uuid::new_v4().to_string(),
    ] {
        let base = format!("/api/v0/boards/{board_id}");
        let routes: Vec<(&str, String, Option<&Value>)> = vec![
            ("GET", base.clone(), None),
            ("GET", format!("{base}/screens"), None),
            ("POST", format!("{base}/screens"), Some(&write)),
            ("GET", format!("{base}/screens/{screen}"), None),
            ("PUT", format!("{base}/screens/{screen}"), Some(&write)),
            ("DELETE", format!("{base}/screens/{screen}"), None),
            ("POST", format!("{base}/screens/{screen}/apply"), Some(&rev)),
            ("GET", format!("{base}/applied"), None),
            ("POST", format!("{base}/factory-reset"), None),
        ];
        // The first is the first account's board, for the second account; the others for both.
        for (method, path, body) in &routes {
            let r = as_account(a, &other, method, path, body.as_ref().copied()).await;
            assert_eq!(error(&r), (404, Some("not_found")), "{method} {path}");
            if board_id != b {
                let r = as_account(a, &backend.cookie, method, path, body.as_ref().copied()).await;
                assert_eq!(error(&r), (404, Some("not_found")), "{method} {path}");
            }
        }
    }
    // Nothing was read or changed: the board, its screen and its connection are intact.
    let still = common::get(a, &format!("/api/v0/boards/{b}/screens/{screen}")).await;
    assert_eq!(
        (still.status, still.body["revision"].clone()),
        (200, json!(1))
    );
    assert_eq!(count(&pool, "SELECT count(*) FROM boards").await, 2);
    assert_eq!(count(&pool, "SELECT count(*) FROM released_keys").await, 0);
    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn factory_reset_of_a_connected_board(pool: PgPool) {
    let (backend, _dir) = start(pool.clone()).await;
    let a = backend.addr;
    let mut ws = board(a, &backend.relay, "Kitchen", 64, 32).await;
    let player = ws.player.clone();
    let b = board_id(a, "Kitchen").await;
    let r = send_json(
        a,
        "POST",
        &format!("/api/v0/boards/{b}/factory-reset"),
        &json!(null),
    )
    .await;
    assert_eq!((r.status, r.body.clone()), (200, json!({ "sent": true })));
    assert_eq!(
        next_message(&mut ws, WAIT).await,
        Some(BackendMessage::FactoryReset)
    );
    assert_eq!(close_code(&mut ws).await, Some(1000));
    assert_eq!(
        common::get(a, &format!("/api/v0/boards/{b}")).await.status,
        404
    );
    assert_eq!(count(&pool, "SELECT count(*) FROM boards").await, 0);
    assert_eq!(
        count(
            &pool,
            "SELECT count(*) FROM released_keys WHERE reset_sent_at IS NOT NULL"
        )
        .await,
        1
    );
    // AC-11: the released key is sent factory_reset again, and no board is made.
    let mut again = connect_as(a, &player, 64, 32).await;
    assert_eq!(
        next_message(&mut again, WAIT).await,
        Some(BackendMessage::FactoryReset)
    );
    assert_eq!(close_code(&mut again).await, Some(1000));
    assert_eq!(count(&pool, "SELECT count(*) FROM boards").await, 0);
    // A board with a new key is a new unclaimed board with a code.
    let (_new, code) = unclaimed(a, &backend.relay, 64, 32).await;
    assert_eq!(code.len(), 9);
    assert_eq!(
        count(
            &pool,
            "SELECT count(*) FROM boards WHERE account_id IS NULL"
        )
        .await,
        1
    );
    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn factory_reset_of_a_board_that_is_away(pool: PgPool) {
    let (backend, _dir) = start(pool.clone()).await;
    let a = backend.addr;
    let ws = board(a, &backend.relay, "Kitchen", 64, 32).await;
    let player = ws.player.clone();
    drop(ws);
    disconnected(&backend.relay, &player.key).await;
    let b = board_id(a, "Kitchen").await;
    let r = send_json(
        a,
        "POST",
        &format!("/api/v0/boards/{b}/factory-reset"),
        &json!(null),
    )
    .await;
    assert_eq!((r.status, r.body.clone()), (200, json!({ "sent": false })));
    assert_eq!(
        count(
            &pool,
            "SELECT count(*) FROM released_keys WHERE reset_sent_at IS NULL"
        )
        .await,
        1
    );
    // It gets the reset when it next connects.
    let mut ws = connect_as(a, &player, 64, 32).await;
    assert_eq!(
        next_message(&mut ws, WAIT).await,
        Some(BackendMessage::FactoryReset)
    );
    assert_eq!(close_code(&mut ws).await, Some(1000));
    eventually("the reset to be recorded as sent", || async {
        count(
            &pool,
            "SELECT count(*) FROM released_keys WHERE reset_sent_at IS NOT NULL",
        )
        .await
            == 1
    })
    .await;
    backend.stop().await;
}

async fn rows_about(pool: &PgPool, account: uuid::Uuid) -> i64 {
    let mut total = 0;
    for table in ["boards", "sessions", "login_identities"] {
        let n: i64 = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
            "SELECT count(*) FROM {table} WHERE account_id = $1"
        )))
        .bind(account)
        .fetch_one(pool)
        .await
        .unwrap();
        total += n;
    }
    total
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn delete_account_releases_its_boards(pool: PgPool) {
    let (backend, _dir) = start(pool.clone()).await;
    let a = backend.addr;
    let doomed = backend.sign_in("doomed@example.com").await;
    let me = as_account(a, &doomed, "GET", "/api/v0/account", None).await;
    let account: uuid::Uuid = me.body["id"].as_str().unwrap().parse().unwrap();
    // Two boards of the doomed account, one connected; one board of the default account.
    let mut keep = Vec::new();
    for (name, w) in [("One", 64), ("Two", 64)] {
        let (ws, code) = unclaimed(a, &backend.relay, w, 32).await;
        let r = claim_as(a, &doomed, &code, name).await;
        assert_eq!(r.status, 201, "{}", r.body);
        keep.push(ws);
    }
    let two = keep.pop().unwrap();
    let two_player: Player = two.player.clone();
    drop(two);
    let mut one = keep.pop().unwrap();
    let _ = next_message(&mut one, WAIT).await; // claimed
    let _other = board(a, &backend.relay, "Mine", 64, 32).await;
    disconnected(&backend.relay, &two_player.key).await;
    eventually("the three boards to be stored", || async {
        count(&pool, "SELECT count(*) FROM boards").await == 3
    })
    .await;

    let r = as_account(a, &doomed, "DELETE", "/api/v0/account", None).await;
    assert_eq!(r.status, 204, "{}", r.body);
    // The connected one is sent factory_reset and closed.
    assert_eq!(
        next_message(&mut one, WAIT).await,
        Some(BackendMessage::FactoryReset)
    );
    assert_eq!(close_code(&mut one).await, Some(1000));
    assert_eq!(rows_about(&pool, account).await, 0);
    assert_eq!(count(&pool, "SELECT count(*) FROM boards").await, 1);
    assert_eq!(count(&pool, "SELECT count(*) FROM released_keys").await, 2);
    // The one that was away is sent it when it connects.
    let mut ws = connect_as(a, &two_player, 64, 32).await;
    assert_eq!(
        next_message(&mut ws, WAIT).await,
        Some(BackendMessage::FactoryReset)
    );
    assert_eq!(close_code(&mut ws).await, Some(1000));
    backend.stop().await;
}
