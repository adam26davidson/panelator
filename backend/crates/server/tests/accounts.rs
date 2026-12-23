//! The server's accounts against a database (spec 231 AC-18, third bullet): every route of spec 217
//! AC-14 to AC-18 answering 401 without a session and as before with one; AC-11's cookie
//! attributes, sliding expiry and `Allow-Credentials`; AC-13; AC-14 ending another session; the
//! sweep; and the path of the milestone.

mod common;

use std::sync::Arc;
use std::time::Duration;

use common::{board, board_id, fixture_json, get, request, send_json, start, start_with};
use panelator_backend::accounts::sweep_forever;
use serde_json::{Value, json};
use sqlx::PgPool;

const NO_SESSION: [(&str, &str); 1] = [("cookie", "")];

fn cookie_of(a: &common::Answer, name: &str) -> Option<String> {
    a.headers
        .get_all("set-cookie")
        .iter()
        .filter_map(|v| v.to_str().ok())
        .find(|c| c.starts_with(&format!("{name}=")))
        .map(str::to_string)
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn every_route_needs_a_session_and_changes_nothing_without_one(pool: PgPool) {
    let (backend, _dir) = start(pool.clone()).await;
    let a = backend.addr;
    let _ws = board(a, &backend.relay, "kitchen", 64, 32).await;
    let b = board_id(a, "kitchen").await;
    let config = fixture_json("screen-config-one-placement.json");
    let created = send_json(
        a,
        "POST",
        &format!("/api/v0/boards/{b}/screens"),
        &json!({ "name": "One", "config": config }),
    )
    .await;
    assert_eq!(created.status, 201);
    let screen = created.body["id"].as_str().unwrap().to_owned();
    let write =
        serde_json::to_vec(&json!({ "name": "Two", "config": config, "revision": 1 })).unwrap();
    let apply = serde_json::to_vec(&json!({ "revision": 1 })).unwrap();
    let routes: Vec<(&str, String, Option<Vec<u8>>)> = vec![
        ("GET", "/api/v0/boards".into(), None),
        ("GET", format!("/api/v0/boards/{b}"), None),
        ("GET", format!("/api/v0/boards/{b}/screens"), None),
        (
            "POST",
            format!("/api/v0/boards/{b}/screens"),
            Some(write.clone()),
        ),
        ("GET", format!("/api/v0/boards/{b}/screens/{screen}"), None),
        (
            "PUT",
            format!("/api/v0/boards/{b}/screens/{screen}"),
            Some(write),
        ),
        (
            "POST",
            format!("/api/v0/boards/{b}/screens/{screen}/apply"),
            Some(apply),
        ),
        ("GET", format!("/api/v0/boards/{b}/applied"), None),
        ("GET", format!("/api/v0/boards/{b}/reports"), None),
        ("GET", format!("/api/v0/boards/{b}/live"), None),
        ("GET", "/api/v0/widgets".into(), None),
        (
            "DELETE",
            format!("/api/v0/boards/{b}/screens/{screen}"),
            None,
        ),
        ("GET", "/api/v0/nothing/here".into(), None),
        ("GET", "/api/v0/account".into(), None),
        ("DELETE", "/api/v0/account".into(), None),
    ];
    for (method, path, body) in routes {
        let r = request(a, method, &path, &NO_SESSION, body).await;
        assert_eq!(
            (r.status, r.body["error"].as_str()),
            (401, Some("unauthenticated")),
            "{method} {path}"
        );
    }
    // A forged or unknown session is the same.
    let forged = request(
        a,
        "GET",
        "/api/v0/boards",
        &[("cookie", "panelator_session=forged")],
        None,
    )
    .await;
    assert_eq!(forged.status, 401);
    // Nothing was changed: the screen is still there at revision 1, not applied, and the account lives.
    let still = get(a, &format!("/api/v0/boards/{b}/screens/{screen}")).await;
    assert_eq!(
        (
            still.status,
            still.body["revision"].clone(),
            still.body["name"].clone()
        ),
        (200, json!(1), json!("One"))
    );
    assert_eq!(
        get(a, &format!("/api/v0/boards/{b}/applied")).await.status,
        404
    );
    assert_eq!(get(a, "/api/v0/account").await.status, 200);
    // The health check and the relay endpoint need no session.
    assert_eq!(
        request(a, "GET", "/healthz", &NO_SESSION, None)
            .await
            .status,
        200
    );
    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn the_origin_rule_and_body_limits_come_before_the_session(pool: PgPool) {
    let backend = start_with(pool, None, &["http://editor.test:5173"]).await;
    let a = backend.addr;
    let r = request(
        a,
        "GET",
        "/api/v0/boards",
        &[("cookie", ""), ("origin", "http://evil.test")],
        None,
    )
    .await;
    assert_eq!(
        (r.status, r.body["error"].as_str()),
        (403, Some("forbidden_origin"))
    );
    let r = request(
        a,
        "POST",
        "/api/v0/boards/x/screens",
        &[("cookie", ""), ("content-type", "text/plain")],
        Some(b"x".to_vec()),
    )
    .await;
    assert_eq!(
        (r.status, r.body["error"].as_str()),
        (415, Some("unsupported_media_type"))
    );
    let r = request(
        a,
        "POST",
        "/api/v0/boards/x/screens",
        &[("cookie", "")],
        Some(vec![b' '; 1024 * 1024 + 1]),
    )
    .await;
    assert_eq!(
        (r.status, r.body["error"].as_str()),
        (413, Some("payload_too_large"))
    );
    // Then the session.
    let r = request(
        a,
        "GET",
        "/api/v0/boards",
        &[("cookie", ""), ("origin", "http://editor.test:5173")],
        None,
    )
    .await;
    assert_eq!(
        (r.status, r.body["error"].as_str()),
        (401, Some("unauthenticated"))
    );
    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn allow_credentials_goes_with_an_allowed_origin(pool: PgPool) {
    let backend = start_with(pool, None, &["http://editor.test:5173"]).await;
    let a = backend.addr;
    let origin = "http://editor.test:5173";
    let ok = request(a, "GET", "/api/v0/boards", &[("origin", origin)], None).await;
    assert_eq!(ok.status, 200);
    assert_eq!(ok.headers["access-control-allow-origin"], origin);
    assert_eq!(ok.headers["access-control-allow-credentials"], "true");
    let denied = request(
        a,
        "GET",
        "/api/v0/boards",
        &[("origin", origin), ("cookie", "")],
        None,
    )
    .await;
    assert_eq!(denied.status, 401);
    assert_eq!(denied.headers["access-control-allow-credentials"], "true");
    let pre = request(
        a,
        "OPTIONS",
        "/api/v0/boards",
        &[
            ("origin", origin),
            ("access-control-request-method", "GET"),
            ("cookie", ""),
        ],
        None,
    )
    .await;
    assert_eq!(pre.status, 204);
    assert_eq!(pre.headers["access-control-allow-credentials"], "true");
    // A request of the backend's own origin gets no CORS headers.
    let own = format!("http://{a}");
    let same = request(
        a,
        "GET",
        "/api/v0/boards",
        &[("origin", own.as_str())],
        None,
    )
    .await;
    assert!(
        same.headers
            .get("access-control-allow-credentials")
            .is_none()
    );
    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn the_milestone_path_of_an_account(pool: PgPool) {
    let backend = start_with(pool, None, &[]).await;
    let a = backend.addr;
    let none = |method: &'static str, path: &'static str, body: Option<Value>| {
        let body = body.map(|b| serde_json::to_vec(&b).unwrap());
        async move { request(a, method, path, &NO_SESSION, body).await }
    };
    let methods = none("GET", "/api/v0/auth/methods", None).await;
    assert_eq!(
        methods.body,
        json!({ "email": true, "google": false, "github": false })
    );
    // A link asked for: 202 {} and a mail.
    let asked = none(
        "POST",
        "/api/v0/auth/email",
        Some(json!({ "email": " New@Example.com " })),
    )
    .await;
    assert_eq!((asked.status, asked.body), (202, json!({})));
    let sent = backend.mailer.0.lock().unwrap().last().cloned().unwrap();
    assert_eq!(sent.0, "new@example.com");
    assert!(
        sent.1
            .starts_with(&format!("{}/login/email#token=", common::WEB))
    );
    let token = backend.mailer.last_token();
    // Used: 200 with the account and the cookie.
    let used = none(
        "POST",
        "/api/v0/auth/email/verify",
        Some(json!({ "token": token })),
    )
    .await;
    assert_eq!(used.status, 200, "{}", used.body);
    assert_eq!(used.body["email"], "new@example.com");
    assert_eq!(used.body["logins"], json!(["email"]));
    assert!(uuid::Uuid::parse_str(used.body["id"].as_str().unwrap()).is_ok());
    let set = cookie_of(&used, "panelator_session").expect("a cookie");
    for part in ["HttpOnly", "SameSite=Lax", "Path=/", "Max-Age=2592000"] {
        assert!(set.contains(part), "{set}");
    }
    assert!(!set.contains("Secure"), "an http public URL: {set}");
    let cookie = set.split(';').next().unwrap().to_owned();
    // The account lists its boards: the default account's board is not among them (spec 232 AC-9).
    let _ws = board(a, &backend.relay, "kitchen", 64, 32).await;
    let boards = request(a, "GET", "/api/v0/boards", &[("cookie", &cookie)], None).await;
    assert_eq!(boards.status, 200);
    assert_eq!(boards.body["boards"].as_array().unwrap().len(), 0);
    let me = request(a, "GET", "/api/v0/account", &[("cookie", &cookie)], None).await;
    assert_eq!(
        (me.status, me.body["email"].clone()),
        (200, json!("new@example.com"))
    );
    // Another use of the token is refused.
    let again = none(
        "POST",
        "/api/v0/auth/email/verify",
        Some(json!({ "token": token })),
    )
    .await;
    assert_eq!(
        (again.status, again.body["error"].as_str()),
        (401, Some("invalid_token"))
    );
    // Signing out ends the session and clears the cookie.
    let out = request(
        a,
        "POST",
        "/api/v0/auth/logout",
        &[("cookie", &cookie)],
        None,
    )
    .await;
    assert_eq!(out.status, 204);
    assert!(
        cookie_of(&out, "panelator_session")
            .unwrap()
            .contains("Max-Age=0")
    );
    let after = request(a, "GET", "/api/v0/boards", &[("cookie", &cookie)], None).await;
    assert_eq!(
        (after.status, after.body["error"].as_str()),
        (401, Some("unauthenticated"))
    );
    assert_eq!(none("POST", "/api/v0/auth/logout", None).await.status, 204);
    // A wrong method on an auth route is answered in the API's error body.
    let wrong = none("GET", "/api/v0/auth/logout", None).await;
    assert_eq!(
        (wrong.status, wrong.body["error"].as_str()),
        (405, Some("method_not_allowed"))
    );
    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn the_session_slides_on_the_clock_and_expires(pool: PgPool) {
    let backend = start_with(pool, None, &[]).await;
    let a = backend.addr;
    let cookie = backend.cookie.clone();
    let boards = || async {
        request(
            a,
            "GET",
            "/api/v0/boards",
            &[("cookie", cookie.as_str())],
            None,
        )
        .await
    };
    backend.clock.advance(time::Duration::minutes(59));
    let r = boards().await;
    assert_eq!(r.status, 200);
    assert!(cookie_of(&r, "panelator_session").is_none());
    backend.clock.advance(time::Duration::minutes(2));
    let r = boards().await;
    assert_eq!(r.status, 200);
    let renewed = cookie_of(&r, "panelator_session").expect("the cookie is sent again");
    assert!(
        renewed.starts_with(&cookie) && renewed.contains("Max-Age=2592000"),
        "{renewed}"
    );
    backend
        .clock
        .advance(time::Duration::days(30) - time::Duration::seconds(1));
    assert_eq!(boards().await.status, 200);
    backend
        .clock
        .advance(time::Duration::days(30) + time::Duration::seconds(1));
    assert_eq!(boards().await.status, 401);
    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn delete_account_ends_every_session_and_the_address_can_sign_up_again(pool: PgPool) {
    let backend = start_with(pool.clone(), None, &[]).await;
    let a = backend.addr;
    let first = backend.cookie.clone();
    let second = backend.sign_in("person@example.com").await;
    assert_ne!(first, second);
    let other = backend.sign_in("other@example.com").await;
    let me = request(
        a,
        "GET",
        "/api/v0/account",
        &[("cookie", first.as_str())],
        None,
    )
    .await
    .body;
    // A link still unused for the address goes with the account.
    let asked = request(
        a,
        "POST",
        "/api/v0/auth/email",
        &NO_SESSION,
        Some(br#"{"email":"person@example.com"}"#.to_vec()),
    )
    .await;
    assert_eq!(asked.status, 202);
    let pending = backend.mailer.last_token();
    let d = request(
        a,
        "DELETE",
        "/api/v0/account",
        &[("cookie", first.as_str())],
        None,
    )
    .await;
    assert_eq!(d.status, 204);
    assert!(
        cookie_of(&d, "panelator_session")
            .unwrap()
            .contains("Max-Age=0")
    );
    for c in [&first, &second] {
        let r = request(a, "GET", "/api/v0/account", &[("cookie", c.as_str())], None).await;
        assert_eq!(r.status, 401);
    }
    assert_eq!(
        request(
            a,
            "GET",
            "/api/v0/account",
            &[("cookie", other.as_str())],
            None
        )
        .await
        .status,
        200
    );
    let gone = request(
        a,
        "POST",
        "/api/v0/auth/email/verify",
        &NO_SESSION,
        Some(serde_json::to_vec(&json!({"token": pending})).unwrap()),
    )
    .await;
    assert_eq!(gone.status, 401);
    let rows: i64 =
        sqlx::query_scalar("SELECT count(*) FROM login_links WHERE email = 'person@example.com'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(rows, 0);
    // The address signs up again as a new account.
    let fresh = backend.sign_in("person@example.com").await;
    let again = request(
        a,
        "GET",
        "/api/v0/account",
        &[("cookie", fresh.as_str())],
        None,
    )
    .await
    .body;
    assert_eq!(again["email"], me["email"]);
    assert_ne!(again["id"], me["id"]);
    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn email_limits_and_validation(pool: PgPool) {
    let backend = start_with(pool, None, &[]).await;
    let a = backend.addr;
    let ask = |email: &'static str| {
        request(
            a,
            "POST",
            "/api/v0/auth/email",
            &NO_SESSION,
            Some(serde_json::to_vec(&json!({ "email": email })).unwrap()),
        )
    };
    let bad = ask("nope").await;
    assert_eq!(
        (bad.status, bad.body["problems"][0]["pointer"].clone()),
        (422, json!("/email"))
    );
    let mails = backend.mailer.0.lock().unwrap().len();
    for _ in 0..5 {
        assert_eq!(ask("many@example.com").await.status, 202);
    }
    let r = ask("many@example.com").await;
    assert_eq!(
        (r.status, r.body["error"].as_str()),
        (429, Some("too_many_requests"))
    );
    assert_eq!(backend.mailer.0.lock().unwrap().len(), mails + 5);
    backend.stop().await;
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn the_sweep_runs_at_start_and_deletes_what_expired(pool: PgPool) {
    let backend = start_with(pool.clone(), None, &[]).await;
    let a = backend.addr;
    let expired = backend.sign_in("person@example.com").await;
    backend.clock.advance(time::Duration::days(31));
    let fresh = backend.sign_in("fresh@example.com").await;
    let clock = backend.clock.clone();
    let task = tokio::spawn(sweep_forever(
        backend.store.clone(),
        backend.relay.clone(),
        None,
        Arc::new(move || *clock.0.lock().unwrap()),
        // Far longer than the wait below: only the pass made at start can delete.
        Duration::from_secs(3600),
    ));
    let count = |sql: &'static str| {
        let pool = pool.clone();
        async move {
            sqlx::query_scalar::<_, i64>(sql)
                .fetch_one(&pool)
                .await
                .unwrap()
        }
    };
    let mut sessions_left = None;
    let mut links_left = None;
    let waited = tokio::time::timeout(Duration::from_secs(20), async {
        loop {
            sessions_left = Some(count("SELECT count(*) FROM sessions").await);
            links_left = Some(count("SELECT count(*) FROM login_links").await);
            if sessions_left == Some(1) && links_left == Some(1) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(15)).await;
        }
    })
    .await;
    task.abort();
    assert!(
        waited.is_ok(),
        "the sweep had not finished in 20 s: {sessions_left:?} sessions, {links_left:?} login links left"
    );
    let sessions: i64 = sqlx::query_scalar("SELECT count(*) FROM sessions")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(sessions, 1, "only the fresh account's session is left");
    let links_of = |email: &'static str| {
        let pool = pool.clone();
        async move {
            sqlx::query_scalar::<_, i64>("SELECT count(*) FROM login_links WHERE email = $1")
                .bind(email)
                .fetch_one(&pool)
                .await
                .unwrap()
        }
    };
    assert_eq!(links_of("person@example.com").await, 0);
    assert_eq!(links_of("fresh@example.com").await, 1);
    assert_eq!(
        request(
            a,
            "GET",
            "/api/v0/account",
            &[("cookie", fresh.as_str())],
            None
        )
        .await
        .status,
        200
    );
    assert_eq!(
        request(
            a,
            "GET",
            "/api/v0/account",
            &[("cookie", expired.as_str())],
            None
        )
        .await
        .status,
        401
    );
    backend.stop().await;
}
