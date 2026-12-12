//! The login flows over a store and a mailer of the tests' own (spec 231 AC-18, second bullet):
//! AC-3, AC-5, AC-6, AC-7, AC-8 to AC-11, AC-13 and AC-14's route.

#![allow(clippy::too_many_lines)]

mod common;

use axum::http::StatusCode;
use common::{PUBLIC, StandIn, WEB, cookie_value, get_req, harness, method_req, send};
use serde_json::json;
use time::Duration;

async fn ask(h: &common::Harness, email: &str) -> common::Answer {
    send(
        &h.app,
        method_req(
            "POST",
            "/api/v0/auth/email",
            Some(json!({ "email": email })),
            None,
        ),
    )
    .await
}

#[tokio::test]
async fn a_good_address_gets_a_link_and_a_bad_one_a_problem() {
    let h = harness(false, None);
    let a = ask(&h, "  Person@Example.COM ").await;
    assert_eq!(a.status, StatusCode::ACCEPTED);
    assert_eq!(a.json(), json!({}));
    let (to, link) = h.mailer.sent.lock().unwrap()[0].clone();
    assert_eq!(to, "person@example.com");
    assert!(
        link.starts_with(&format!("{WEB}/login/email#token=")),
        "{link}"
    );
    assert_eq!(link.len(), WEB.len() + "/login/email#token=".len() + 43);
    for bad in ["", "a", "a@b", "a b@c.d", "a@@b.c"] {
        let a = ask(&h, bad).await;
        assert_eq!(a.status, StatusCode::UNPROCESSABLE_ENTITY, "{bad:?}");
        assert_eq!(a.json()["error"], "invalid");
        assert_eq!(a.json()["problems"][0]["pointer"], "/email");
    }
    assert_eq!(h.mailer.sent.lock().unwrap().len(), 1);
    let a = send(
        &h.app,
        method_req(
            "POST",
            "/api/v0/auth/email",
            Some(json!({"email": "a@b.c", "x": 1})),
            None,
        ),
    )
    .await;
    assert_eq!(a.status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn the_answer_is_the_same_whether_or_not_an_account_has_the_address() {
    let h = harness(false, None);
    h.sign_in("known@example.com").await;
    let known = ask(&h, "known@example.com").await;
    let unknown = ask(&h, "unknown@example.com").await;
    assert_eq!((known.status, known.body), (unknown.status, unknown.body));
}

#[tokio::test]
async fn five_links_an_hour_per_address_and_500_overall() {
    let h = harness(false, None);
    for _ in 0..5 {
        assert_eq!(ask(&h, "a@b.c").await.status, StatusCode::ACCEPTED);
    }
    let a = ask(&h, "a@b.c").await;
    assert_eq!(a.status, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(a.json()["error"], "too_many_requests");
    assert_eq!(h.mailer.sent.lock().unwrap().len(), 5);
    assert_eq!(h.store.link_count(), 5);
    h.clock.advance(Duration::minutes(61));
    assert_eq!(ask(&h, "a@b.c").await.status, StatusCode::ACCEPTED);
    for n in 0..499 {
        assert_eq!(
            ask(&h, &format!("u{n}@b.c")).await.status,
            StatusCode::ACCEPTED,
            "{n}"
        );
    }
    let a = ask(&h, "last@b.c").await;
    assert_eq!(a.status, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(h.mailer.sent.lock().unwrap().len(), 5 + 500);
}

#[tokio::test]
async fn a_refused_mail_is_503_and_the_link_is_deleted() {
    let h = harness(false, None);
    *h.mailer.fail.lock().unwrap() = true;
    let a = ask(&h, "a@b.c").await;
    assert_eq!(a.status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(a.json()["error"], "unavailable");
    assert_eq!(h.store.link_count(), 0);
}

#[tokio::test]
async fn a_link_signs_in_once_and_sets_the_cookie() {
    let h = harness(false, None);
    ask(&h, "Person@example.com").await;
    let token = h.mailer.last_token();
    let verify = || {
        method_req(
            "POST",
            "/api/v0/auth/email/verify",
            Some(json!({"token": token})),
            None,
        )
    };
    let a = send(&h.app, verify()).await;
    assert_eq!(a.status, StatusCode::OK);
    let body = a.json();
    assert_eq!(body["email"], "person@example.com");
    assert_eq!(body["logins"], json!(["email"]));
    let cookie = a.cookie("panelator_session").expect("a session cookie");
    for part in ["HttpOnly", "SameSite=Lax", "Path=/", "Max-Age=2592000"] {
        assert!(cookie.contains(part), "{cookie}");
    }
    assert!(!cookie.contains("Secure"), "http public URL: {cookie}");
    assert_eq!(cookie_value(&cookie).len(), 43);
    // Used once.
    let again = send(&h.app, verify()).await;
    assert_eq!(again.status, StatusCode::UNAUTHORIZED);
    assert_eq!(again.json()["error"], "invalid_token");
    assert_eq!(h.store.account_count(), 1);
    assert_eq!(h.store.session_count(), 1);
}

#[tokio::test]
async fn unknown_used_and_expired_tokens_are_the_same_answer() {
    let h = harness(false, None);
    ask(&h, "a@b.c").await;
    let token = h.mailer.last_token();
    h.clock.advance(Duration::minutes(15));
    let post = |t: &str| {
        method_req(
            "POST",
            "/api/v0/auth/email/verify",
            Some(json!({"token": t})),
            None,
        )
    };
    let expired = send(&h.app, post(&token)).await;
    let unknown = send(&h.app, post("nope")).await;
    assert_eq!(expired.status, StatusCode::UNAUTHORIZED);
    assert_eq!(
        (expired.status, expired.body),
        (unknown.status, unknown.body)
    );
    assert_eq!(h.store.account_count(), 0);
    assert_eq!(h.store.session_count(), 0);
}

#[tokio::test]
async fn methods_and_the_session_guard() {
    let h = harness(false, None);
    let m = send(&h.app, get_req("/api/v0/auth/methods", None)).await;
    assert_eq!(
        m.json(),
        json!({"email": true, "google": false, "github": false})
    );
    let h2 = harness(true, None);
    let m = send(&h2.app, get_req("/api/v0/auth/methods", None)).await;
    assert_eq!(
        m.json(),
        json!({"email": true, "google": true, "github": true})
    );

    for path in ["/api/v0/thing", "/api/v0/account", "/api/v0/nothing/here"] {
        let a = send(&h.app, get_req(path, None)).await;
        assert_eq!(a.status, StatusCode::UNAUTHORIZED, "{path}");
        assert_eq!(a.json()["error"], "unauthenticated");
    }
    assert_eq!(
        send(&h.app, get_req("/healthz", None)).await.status,
        StatusCode::OK
    );
    let cookie = h.sign_in("a@b.c").await;
    assert_eq!(
        send(&h.app, get_req("/api/v0/thing", Some(&cookie)))
            .await
            .status,
        StatusCode::OK
    );
    let bad = send(
        &h.app,
        get_req("/api/v0/thing", Some("panelator_session=forged")),
    )
    .await;
    assert_eq!(bad.status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn the_session_slides_after_an_hour_and_expires_after_30_days() {
    let h = harness(false, None);
    let cookie = h.sign_in("a@b.c").await;
    let thing = || get_req("/api/v0/thing", Some(&cookie));
    h.clock.advance(Duration::minutes(59));
    let a = send(&h.app, thing()).await;
    assert_eq!(a.status, StatusCode::OK);
    assert!(
        a.cookie("panelator_session").is_none(),
        "no new cookie within the hour"
    );
    h.clock.advance(Duration::minutes(2));
    let a = send(&h.app, thing()).await;
    assert_eq!(a.status, StatusCode::OK);
    let renewed = a
        .cookie("panelator_session")
        .expect("the cookie is sent again");
    assert!(renewed.contains("Max-Age=2592000") && renewed.contains("HttpOnly"));
    assert_eq!(
        format!("panelator_session={}", cookie_value(&renewed)),
        cookie
    );
    // 30 days after last use: still in; one second past: out.
    h.clock.advance(Duration::days(30) - Duration::seconds(1));
    assert_eq!(send(&h.app, thing()).await.status, StatusCode::OK);
    h.clock.advance(Duration::days(30) + Duration::seconds(1));
    assert_eq!(send(&h.app, thing()).await.status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn account_logout_and_delete() {
    let h = harness(false, None);
    let cookie = h.sign_in("a@b.c").await;
    let other = h.sign_in("a@b.c").await;
    assert_ne!(cookie, other);
    let a = send(&h.app, get_req("/api/v0/account", Some(&cookie))).await;
    assert_eq!(a.status, StatusCode::OK);
    assert_eq!(a.json()["email"], "a@b.c");
    assert_eq!(a.json()["logins"], json!(["email"]));
    // Logout ends only this session; without a session it is 204 too.
    let out = send(
        &h.app,
        method_req("POST", "/api/v0/auth/logout", None, Some(&cookie)),
    )
    .await;
    assert_eq!(out.status, StatusCode::NO_CONTENT);
    assert!(
        out.cookie("panelator_session")
            .unwrap()
            .contains("Max-Age=0")
    );
    assert_eq!(
        send(&h.app, get_req("/api/v0/account", Some(&cookie)))
            .await
            .status,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        send(&h.app, get_req("/api/v0/account", Some(&other)))
            .await
            .status,
        StatusCode::OK
    );
    let none = send(
        &h.app,
        method_req("POST", "/api/v0/auth/logout", None, None),
    )
    .await;
    assert_eq!(none.status, StatusCode::NO_CONTENT);
    // Delete.
    let third = h.sign_in("a@b.c").await;
    assert_eq!(
        send(&h.app, method_req("DELETE", "/api/v0/account", None, None))
            .await
            .status,
        StatusCode::UNAUTHORIZED
    );
    let d = send(
        &h.app,
        method_req("DELETE", "/api/v0/account", None, Some(&third)),
    )
    .await;
    assert_eq!(d.status, StatusCode::NO_CONTENT);
    assert!(d.cookie("panelator_session").unwrap().contains("Max-Age=0"));
    assert_eq!(h.store.account_count(), 0);
    assert_eq!(
        send(&h.app, get_req("/api/v0/account", Some(&other)))
            .await
            .status,
        StatusCode::UNAUTHORIZED
    );
}

fn query(location: &str, name: &str) -> Option<String> {
    let url = url::Url::parse(location).unwrap();
    url.query_pairs()
        .find(|(k, _)| k == name)
        .map(|(_, v)| v.into_owned())
}

async fn start(h: &common::Harness, provider: &str) -> (common::Answer, String, String) {
    let a = send(
        &h.app,
        get_req(&format!("/api/v0/auth/{provider}/start"), None),
    )
    .await;
    assert_eq!(
        a.status,
        StatusCode::FOUND,
        "{}",
        String::from_utf8_lossy(&a.body)
    );
    let state = query(&a.location(), "state").unwrap();
    let challenge = query(&a.location(), "code_challenge").unwrap();
    (a, state, challenge)
}

fn callback_req(
    provider: &str,
    query: &str,
    cookie: Option<&str>,
) -> axum::http::Request<axum::body::Body> {
    get_req(&format!("/api/v0/auth/{provider}/callback?{query}"), cookie)
}

#[tokio::test]
async fn start_redirects_with_pkce_and_sets_the_cookie() {
    let provider = StandIn::start().await;
    let h = harness(true, Some(provider));
    for (name, scope, client) in [
        ("google", "openid email", "g-id"),
        ("github", "read:user user:email", "h-id"),
    ] {
        let (a, state, challenge) = start(&h, name).await;
        let loc = a.location();
        assert!(
            loc.starts_with(&format!(
                "{}/{name}/authorize?",
                h.provider.as_ref().unwrap().base
            )),
            "{loc}"
        );
        assert_eq!(query(&loc, "response_type").unwrap(), "code");
        assert_eq!(query(&loc, "client_id").unwrap(), client);
        assert_eq!(
            query(&loc, "redirect_uri").unwrap(),
            format!("{PUBLIC}/api/v0/auth/{name}/callback")
        );
        assert_eq!(query(&loc, "scope").unwrap(), scope);
        assert_eq!(query(&loc, "code_challenge_method").unwrap(), "S256");
        assert_eq!(challenge.len(), 43);
        let cookie = a.cookie("panelator_oauth").unwrap();
        assert_eq!(cookie_value(&cookie), state);
        for part in [
            "HttpOnly",
            "SameSite=Lax",
            "Path=/api/v0/auth/",
            "Max-Age=600",
        ] {
            assert!(cookie.contains(part), "{cookie}");
        }
        assert!(!cookie.contains("Secure"));
    }
    assert_eq!(h.store.attempt_count(), 2);
    // Off, or another name: 404.
    let off = harness(false, None);
    assert_eq!(
        send(&off.app, get_req("/api/v0/auth/google/start", None))
            .await
            .status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        send(&h.app, get_req("/api/v0/auth/facebook/start", None))
            .await
            .status,
        StatusCode::NOT_FOUND
    );
}

async fn full_login(h: &common::Harness, provider: &str) -> common::Answer {
    let (_, state, challenge) = start(h, provider).await;
    h.provider
        .as_ref()
        .unwrap()
        .script
        .lock()
        .unwrap()
        .challenge = Some(challenge);
    send(
        &h.app,
        callback_req(
            provider,
            &format!("code=good-code&state={state}"),
            Some(&format!("panelator_oauth={state}")),
        ),
    )
    .await
}

#[tokio::test]
async fn google_creates_links_and_finds_accounts() {
    let provider = StandIn::start().await;
    let h = harness(true, Some(provider.clone()));
    // Created, with the address lower-cased.
    let a = full_login(&h, "google").await;
    assert_eq!(a.status, StatusCode::FOUND);
    assert_eq!(a.location(), format!("{WEB}/"));
    let session = a.cookie("panelator_session").expect("a session");
    assert!(a.cookie("panelator_oauth").unwrap().contains("Max-Age=0"));
    let acct = send(
        &h.app,
        get_req(
            "/api/v0/account",
            Some(&format!("panelator_session={}", cookie_value(&session))),
        ),
    )
    .await;
    assert_eq!(acct.json()["email"], "person@example.com");
    assert_eq!(acct.json()["logins"], json!(["email", "google"]));
    assert_eq!(h.store.account_count(), 1);
    // The access token went to the reads only: the stand-in saw it as a bearer.
    assert!(
        provider
            .script
            .lock()
            .unwrap()
            .bearers
            .iter()
            .all(|b| b == "Bearer at-google")
    );
    // Found by identity even when the address changed.
    provider.script.lock().unwrap().google_user =
        json!({"sub": "g-1", "email": "new@example.com", "email_verified": true});
    assert_eq!(full_login(&h, "google").await.location(), format!("{WEB}/"));
    assert_eq!(h.store.account_count(), 1);
    // Linked by a verified address to the account a mailed link made.
    h.sign_in("link@example.com").await;
    provider.script.lock().unwrap().google_user =
        json!({"sub": "g-2", "email": "link@example.com", "email_verified": true});
    assert_eq!(full_login(&h, "google").await.location(), format!("{WEB}/"));
    assert_eq!(h.store.account_count(), 2);
    // An unverified address is refused and creates nothing.
    provider.script.lock().unwrap().google_user =
        json!({"sub": "g-3", "email": "link@example.com", "email_verified": false});
    let sessions = h.store.session_count();
    let a = full_login(&h, "google").await;
    assert_eq!(a.location(), format!("{WEB}/login?error=no_verified_email"));
    assert!(a.cookie("panelator_session").is_none());
    assert!(a.cookie("panelator_oauth").unwrap().contains("Max-Age=0"));
    assert_eq!(
        (h.store.account_count(), h.store.session_count()),
        (2, sessions)
    );
}

#[tokio::test]
async fn github_reads_the_primary_verified_address() {
    let provider = StandIn::start().await;
    let h = harness(true, Some(provider.clone()));
    let a = full_login(&h, "github").await;
    assert_eq!(a.location(), format!("{WEB}/"));
    let session = format!(
        "panelator_session={}",
        cookie_value(&a.cookie("panelator_session").unwrap())
    );
    let acct = send(&h.app, get_req("/api/v0/account", Some(&session))).await;
    assert_eq!(acct.json()["email"], "person@example.com");
    assert_eq!(acct.json()["logins"], json!(["email", "github"]));
    // No primary verified address, and an identity not seen before: refused.
    provider.script.lock().unwrap().github_user = json!({"id": 99});
    provider.script.lock().unwrap().github_emails =
        json!([{"email": "x@y.z", "primary": true, "verified": false}]);
    assert_eq!(
        full_login(&h, "github").await.location(),
        format!("{WEB}/login?error=no_verified_email")
    );
    // The known identity still signs in without one.
    provider.script.lock().unwrap().github_user = json!({"id": 4242});
    assert_eq!(full_login(&h, "github").await.location(), format!("{WEB}/"));
}

#[tokio::test]
async fn every_failure_has_its_code_and_uses_the_attempt() {
    let provider = StandIn::start().await;
    let h = harness(true, Some(provider.clone()));
    let go = |h: &common::Harness, q: String, c: Option<String>| {
        let req = callback_req("google", &q, c.as_deref());
        let app = h.app.clone();
        async move { send(&app, req).await }
    };
    let fails = |a: &common::Answer, code: &str| {
        assert_eq!(a.status, StatusCode::FOUND);
        assert_eq!(a.location(), format!("{WEB}/login?error={code}"));
        assert!(a.cookie("panelator_session").is_none());
        assert!(a.cookie("panelator_oauth").unwrap().contains("Max-Age=0"));
    };
    // No cookie.
    let (_, state, challenge) = start(&h, "google").await;
    provider.script.lock().unwrap().challenge = Some(challenge.clone());
    fails(
        &go(&h, format!("code=good-code&state={state}"), None).await,
        "state",
    );
    assert_eq!(h.store.attempt_count(), 0, "the attempt was used");
    // A mismatch.
    let (_, state, _) = start(&h, "google").await;
    fails(
        &go(
            &h,
            format!("code=good-code&state={state}"),
            Some("panelator_oauth=other".into()),
        )
        .await,
        "state",
    );
    // Unknown state.
    fails(
        &go(
            &h,
            "code=good-code&state=zzz".into(),
            Some("panelator_oauth=zzz".into()),
        )
        .await,
        "state",
    );
    // The state of another provider's attempt.
    let (_, state, _) = start(&h, "github").await;
    let a = send(
        &h.app,
        callback_req(
            "google",
            &format!("code=good-code&state={state}"),
            Some(&format!("panelator_oauth={state}")),
        ),
    )
    .await;
    fails(&a, "state");
    // Expired.
    let (_, state, _) = start(&h, "google").await;
    h.clock.advance(Duration::minutes(10));
    fails(
        &go(
            &h,
            format!("code=good-code&state={state}"),
            Some(format!("panelator_oauth={state}")),
        )
        .await,
        "state",
    );
    // Declined.
    let (_, state, _) = start(&h, "google").await;
    fails(
        &go(
            &h,
            format!("error=access_denied&state={state}"),
            Some(format!("panelator_oauth={state}")),
        )
        .await,
        "denied",
    );
    // The exchange fails: a wrong code, then a wrong verifier, then the provider's refusal.
    let (_, state, challenge) = start(&h, "google").await;
    provider.script.lock().unwrap().challenge = Some(challenge);
    fails(
        &go(
            &h,
            format!("code=bad&state={state}"),
            Some(format!("panelator_oauth={state}")),
        )
        .await,
        "provider",
    );
    let (_, state, _) = start(&h, "google").await;
    provider.script.lock().unwrap().challenge = Some("not-the-challenge".into());
    fails(
        &go(
            &h,
            format!("code=good-code&state={state}"),
            Some(format!("panelator_oauth={state}")),
        )
        .await,
        "provider",
    );
    let (_, state, challenge) = start(&h, "google").await;
    {
        let mut s = provider.script.lock().unwrap();
        s.challenge = Some(challenge);
        s.token_status = 500;
    }
    fails(
        &go(
            &h,
            format!("code=good-code&state={state}"),
            Some(format!("panelator_oauth={state}")),
        )
        .await,
        "provider",
    );
    // The read fails: no usable user.
    {
        let mut s = provider.script.lock().unwrap();
        s.token_status = 200;
        s.google_user = json!({"email": "a@b.c", "email_verified": true});
    }
    let (_, state, challenge) = start(&h, "google").await;
    provider.script.lock().unwrap().challenge = Some(challenge);
    fails(
        &go(
            &h,
            format!("code=good-code&state={state}"),
            Some(format!("panelator_oauth={state}")),
        )
        .await,
        "provider",
    );
    assert_eq!((h.store.account_count(), h.store.session_count()), (0, 0));
    // A provider that is off: 404.
    let off = harness(false, None);
    assert_eq!(
        send(&off.app, callback_req("github", "state=x", None))
            .await
            .status,
        StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn an_attempt_is_used_once() {
    let provider = StandIn::start().await;
    let h = harness(true, Some(provider));
    let (_, state, challenge) = start(&h, "google").await;
    h.provider
        .as_ref()
        .unwrap()
        .script
        .lock()
        .unwrap()
        .challenge = Some(challenge);
    let req = || {
        callback_req(
            "google",
            &format!("code=good-code&state={state}"),
            Some(&format!("panelator_oauth={state}")),
        )
    };
    assert_eq!(send(&h.app, req()).await.location(), format!("{WEB}/"));
    assert_eq!(
        send(&h.app, req()).await.location(),
        format!("{WEB}/login?error=state")
    );
}

#[tokio::test]
async fn cookies_are_secure_on_an_https_public_url() {
    use panelator_auth::{Auth, LogMailer};
    use std::sync::{Arc, Mutex};
    let clock = common::TestClock(Arc::new(Mutex::new(common::t0())));
    let mut config = common::config(&clock, common::unused_providers(), true);
    config.public_url = "https://backend.test".into();
    let store = common::MemStore::default();
    let auth = Auth::new(store, LogMailer, config);
    let app = auth.router();
    let a = send(&app, get_req("/api/v0/auth/google/start", None)).await;
    assert!(a.cookie("panelator_oauth").unwrap().contains("; Secure"));
}
