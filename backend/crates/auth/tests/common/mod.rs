//! A store, a mailer and a clock of the tests' own, and a stand-in for Google's and GitHub's
//! endpoints (spec 231 AC-18).
#![allow(
    dead_code,
    missing_docs,
    clippy::unused_async_trait_impl,
    clippy::unused_async,
    clippy::too_many_lines,
    clippy::items_after_statements
)]

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use axum::Router;
use axum::body::Body;
use axum::http::{HeaderMap, Request, StatusCode, header};
use axum::routing::{get, post};
use panelator_auth::{
    Account, AccountStore, Attempt, Auth, AuthConfig, Client, Endpoints, LinkOutcome, MailError,
    Mailer, Provider, Providers, Session, StoreResult, TokenHash,
};
use panelator_wire::api::LoginKind;
use time::{Duration, OffsetDateTime};
use tower::ServiceExt;
use uuid::Uuid;

pub fn t0() -> OffsetDateTime {
    OffsetDateTime::from_unix_timestamp(1_800_000_000).expect("a time")
}

#[derive(Clone)]
pub struct TestClock(pub Arc<Mutex<OffsetDateTime>>);

impl TestClock {
    pub fn advance(&self, by: Duration) {
        *self.0.lock().unwrap() += by;
    }
    pub fn now(&self) -> OffsetDateTime {
        *self.0.lock().unwrap()
    }
}

struct Link {
    email: String,
    hash: TokenHash,
    created: OffsetDateTime,
    expires: OffsetDateTime,
    used: bool,
}

#[derive(Default)]
pub struct State {
    links: Vec<Link>,
    attempts: HashMap<TokenHash, (Attempt, OffsetDateTime)>,
    pub accounts: Vec<(Uuid, String, OffsetDateTime)>,
    pub identities: Vec<(Provider, String, Uuid)>,
    pub sessions: HashMap<TokenHash, (Uuid, OffsetDateTime, OffsetDateTime)>,
}

#[derive(Clone, Default)]
pub struct MemStore(pub Arc<Mutex<State>>);

impl MemStore {
    fn logins(s: &State, id: Uuid) -> Vec<LoginKind> {
        let mut logins = vec![LoginKind::Email];
        for (p, _, a) in &s.identities {
            if *a == id {
                logins.push(match p {
                    Provider::Google => LoginKind::Google,
                    Provider::Github => LoginKind::Github,
                });
            }
        }
        logins
    }
    fn account_of(s: &State, id: Uuid) -> Option<Account> {
        let (_, email, created) = s.accounts.iter().find(|a| a.0 == id)?;
        Some(Account {
            id,
            email: email.clone(),
            created_at: *created,
            logins: Self::logins(s, id),
        })
    }
    fn upsert(s: &mut State, email: &str, now: OffsetDateTime) -> Uuid {
        if let Some(a) = s.accounts.iter().find(|a| a.1 == email) {
            return a.0;
        }
        let id = Uuid::new_v4();
        s.accounts.push((id, email.to_string(), now));
        id
    }
    pub fn link_count(&self) -> usize {
        self.0.lock().unwrap().links.len()
    }
    pub fn account_count(&self) -> usize {
        self.0.lock().unwrap().accounts.len()
    }
    pub fn session_count(&self) -> usize {
        self.0.lock().unwrap().sessions.len()
    }
    pub fn attempt_count(&self) -> usize {
        self.0.lock().unwrap().attempts.len()
    }
}

impl AccountStore for MemStore {
    async fn create_login_link(
        &self,
        email: &str,
        token_hash: TokenHash,
        now: OffsetDateTime,
        expires_at: OffsetDateTime,
        per_address: i64,
        global: i64,
    ) -> StoreResult<LinkOutcome> {
        let mut s = self.0.lock().unwrap();
        let since = now - Duration::hours(1);
        let recent = s.links.iter().filter(|l| l.created > since);
        if i64::try_from(recent.clone().filter(|l| l.email == email).count()).unwrap()
            >= per_address
        {
            return Ok(LinkOutcome::AddressLimit);
        }
        if i64::try_from(recent.count()).unwrap() >= global {
            return Ok(LinkOutcome::GlobalLimit);
        }
        s.links.push(Link {
            email: email.into(),
            hash: token_hash,
            created: now,
            expires: expires_at,
            used: false,
        });
        Ok(LinkOutcome::Created)
    }

    async fn delete_login_link(&self, token_hash: TokenHash) -> StoreResult<()> {
        self.0
            .lock()
            .unwrap()
            .links
            .retain(|l| l.hash != token_hash);
        Ok(())
    }

    async fn consume_login_link(
        &self,
        token_hash: TokenHash,
        now: OffsetDateTime,
        session_hash: TokenHash,
        session_expires: OffsetDateTime,
    ) -> StoreResult<Option<Account>> {
        let mut s = self.0.lock().unwrap();
        let Some(link) = s
            .links
            .iter_mut()
            .find(|l| l.hash == token_hash && !l.used && l.expires > now)
        else {
            return Ok(None);
        };
        link.used = true;
        let email = link.email.clone();
        let id = Self::upsert(&mut s, &email, now);
        s.sessions.insert(session_hash, (id, now, session_expires));
        Ok(Self::account_of(&s, id))
    }

    async fn create_attempt(
        &self,
        provider: Provider,
        state_hash: TokenHash,
        pkce_verifier: &str,
        now: OffsetDateTime,
        expires_at: OffsetDateTime,
    ) -> StoreResult<()> {
        self.0.lock().unwrap().attempts.insert(
            state_hash,
            (
                Attempt {
                    provider,
                    pkce_verifier: pkce_verifier.into(),
                    expires_at,
                },
                now,
            ),
        );
        Ok(())
    }

    async fn take_attempt(&self, state_hash: TokenHash) -> StoreResult<Option<Attempt>> {
        Ok(self
            .0
            .lock()
            .unwrap()
            .attempts
            .remove(&state_hash)
            .map(|a| a.0))
    }

    async fn sign_in_identity(
        &self,
        provider: Provider,
        subject: &str,
        verified_email: Option<&str>,
        now: OffsetDateTime,
        session_hash: TokenHash,
        session_expires: OffsetDateTime,
    ) -> StoreResult<Option<Account>> {
        let mut s = self.0.lock().unwrap();
        let known = s
            .identities
            .iter()
            .find(|i| i.0 == provider && i.1 == subject)
            .map(|i| i.2);
        let id = if let Some(id) = known {
            id
        } else if let Some(email) = verified_email {
            let id = Self::upsert(&mut s, email, now);
            s.identities.push((provider, subject.into(), id));
            id
        } else {
            return Ok(None);
        };
        s.sessions.insert(session_hash, (id, now, session_expires));
        Ok(Self::account_of(&s, id))
    }

    async fn find_session(
        &self,
        token_hash: TokenHash,
        now: OffsetDateTime,
    ) -> StoreResult<Option<Session>> {
        Ok(self
            .0
            .lock()
            .unwrap()
            .sessions
            .get(&token_hash)
            .filter(|s| s.2 > now)
            .map(|s| Session {
                account_id: s.0,
                last_seen_at: s.1,
            }))
    }

    async fn touch_session(
        &self,
        token_hash: TokenHash,
        now: OffsetDateTime,
        expires_at: OffsetDateTime,
    ) -> StoreResult<()> {
        if let Some(s) = self.0.lock().unwrap().sessions.get_mut(&token_hash) {
            s.1 = now;
            s.2 = expires_at;
        }
        Ok(())
    }

    async fn delete_session(&self, token_hash: TokenHash) -> StoreResult<()> {
        self.0.lock().unwrap().sessions.remove(&token_hash);
        Ok(())
    }

    async fn account(&self, id: Uuid) -> StoreResult<Option<Account>> {
        Ok(Self::account_of(&self.0.lock().unwrap(), id))
    }

    async fn delete_account(&self, id: Uuid) -> StoreResult<bool> {
        let mut s = self.0.lock().unwrap();
        let Some(email) = s.accounts.iter().find(|a| a.0 == id).map(|a| a.1.clone()) else {
            return Ok(false);
        };
        s.accounts.retain(|a| a.0 != id);
        s.identities.retain(|i| i.2 != id);
        s.sessions.retain(|_, v| v.0 != id);
        s.links.retain(|l| l.email != email);
        Ok(true)
    }
}

/// Keeps what it was asked to mail; fails when told to.
#[derive(Clone, Default)]
pub struct CaptureMailer {
    pub sent: Arc<Mutex<Vec<(String, String)>>>,
    pub fail: Arc<Mutex<bool>>,
}

impl Mailer for CaptureMailer {
    async fn send_login_link(&self, address: &str, link: &str) -> Result<(), MailError> {
        if *self.fail.lock().unwrap() {
            return Err(MailError("refused".into()));
        }
        self.sent
            .lock()
            .unwrap()
            .push((address.into(), link.into()));
        Ok(())
    }
}

impl CaptureMailer {
    pub fn last_token(&self) -> String {
        let sent = self.sent.lock().unwrap();
        let link = &sent.last().expect("a mail").1;
        link.split_once("#token=").expect("a token").1.to_string()
    }
}

pub const WEB: &str = "http://web.test";
pub const PUBLIC: &str = "http://backend.test";

pub struct Harness {
    pub app: Router,
    pub store: MemStore,
    pub mailer: CaptureMailer,
    pub clock: TestClock,
    pub provider: Option<StandIn>,
}

pub fn config(clock: &TestClock, providers: Providers, on: bool) -> AuthConfig {
    let c = clock.clone();
    AuthConfig {
        public_url: PUBLIC.into(),
        web_url: WEB.into(),
        google: on.then(|| Client {
            id: "g-id".into(),
            secret: "g-secret".into(),
        }),
        github: on.then(|| Client {
            id: "h-id".into(),
            secret: "h-secret".into(),
        }),
        providers,
        clock: Arc::new(move || c.now()),
    }
}

pub fn unused_providers() -> Providers {
    let e = Endpoints {
        authorize: "http://127.0.0.1:1/authorize".into(),
        token: "http://127.0.0.1:1/token".into(),
        user: "http://127.0.0.1:1/user".into(),
        emails: "http://127.0.0.1:1/emails".into(),
    };
    Providers {
        google: e.clone(),
        github: e,
    }
}

async fn thing() -> &'static str {
    "thing"
}

pub fn harness(on: bool, provider: Option<StandIn>) -> Harness {
    let clock = TestClock(Arc::new(Mutex::new(t0())));
    let store = MemStore::default();
    let mailer = CaptureMailer::default();
    let providers = provider
        .as_ref()
        .map_or_else(unused_providers, StandIn::providers);
    let auth = Auth::new(store.clone(), mailer.clone(), config(&clock, providers, on));
    let app = auth.protect(
        auth.router()
            .route("/api/v0/thing", get(thing))
            .route("/healthz", get(thing)),
    );
    Harness {
        app,
        store,
        mailer,
        clock,
        provider,
    }
}

pub struct Answer {
    pub status: StatusCode,
    pub headers: HeaderMap,
    pub body: Vec<u8>,
}

impl Answer {
    pub fn json(&self) -> serde_json::Value {
        serde_json::from_slice(&self.body).unwrap_or(serde_json::Value::Null)
    }
    pub fn set_cookies(&self) -> Vec<String> {
        self.headers
            .get_all(header::SET_COOKIE)
            .iter()
            .map(|v| v.to_str().unwrap().to_string())
            .collect()
    }
    /// The `Set-Cookie` of `name`.
    pub fn cookie(&self, name: &str) -> Option<String> {
        self.set_cookies()
            .into_iter()
            .find(|c| c.starts_with(&format!("{name}=")))
    }
    pub fn location(&self) -> String {
        self.headers[header::LOCATION].to_str().unwrap().to_string()
    }
}

/// The value of a `Set-Cookie` line.
pub fn cookie_value(set_cookie: &str) -> String {
    set_cookie
        .split(';')
        .next()
        .unwrap()
        .split_once('=')
        .unwrap()
        .1
        .to_string()
}

pub async fn send(app: &Router, req: Request<Body>) -> Answer {
    let response = app.clone().oneshot(req).await.unwrap();
    let status = response.status();
    let headers = response.headers().clone();
    let body = axum::body::to_bytes(response.into_body(), 1 << 20)
        .await
        .unwrap()
        .to_vec();
    Answer {
        status,
        headers,
        body,
    }
}

pub fn get_req(path: &str, cookie: Option<&str>) -> Request<Body> {
    let mut b = Request::builder().method("GET").uri(path);
    if let Some(c) = cookie {
        b = b.header(header::COOKIE, c);
    }
    b.body(Body::empty()).unwrap()
}

pub fn method_req(
    method: &str,
    path: &str,
    json: Option<serde_json::Value>,
    cookie: Option<&str>,
) -> Request<Body> {
    let mut b = Request::builder().method(method).uri(path);
    if let Some(c) = cookie {
        b = b.header(header::COOKIE, c);
    }
    match json {
        Some(v) => b
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(v.to_string()))
            .unwrap(),
        None => b.body(Body::empty()).unwrap(),
    }
}

impl Harness {
    /// Asks for a link for `email`, uses it, and returns the session cookie header value.
    pub async fn sign_in(&self, email: &str) -> String {
        let a = send(
            &self.app,
            method_req(
                "POST",
                "/api/v0/auth/email",
                Some(serde_json::json!({"email": email})),
                None,
            ),
        )
        .await;
        assert_eq!(a.status, StatusCode::ACCEPTED);
        let token = self.mailer.last_token();
        let a = send(
            &self.app,
            method_req(
                "POST",
                "/api/v0/auth/email/verify",
                Some(serde_json::json!({"token": token})),
                None,
            ),
        )
        .await;
        assert_eq!(
            a.status,
            StatusCode::OK,
            "{}",
            String::from_utf8_lossy(&a.body)
        );
        format!(
            "panelator_session={}",
            cookie_value(&a.cookie("panelator_session").unwrap())
        )
    }
}

/// What the stand-in provider answers next.
pub struct Script {
    pub google_user: serde_json::Value,
    pub github_user: serde_json::Value,
    pub github_emails: serde_json::Value,
    pub token_status: u16,
    /// The challenge the exchange's verifier must hash to.
    pub challenge: Option<String>,
    pub exchanges: Vec<HashMap<String, String>>,
    pub bearers: Vec<String>,
}

/// An axum server on loopback playing Google's and GitHub's endpoints.
#[derive(Clone)]
pub struct StandIn {
    pub base: String,
    pub script: Arc<Mutex<Script>>,
}

impl StandIn {
    pub async fn start() -> Self {
        let script = Arc::new(Mutex::new(Script {
            google_user: serde_json::json!({"sub": "g-1", "email": "Person@Example.com", "email_verified": true}),
            github_user: serde_json::json!({"id": 4242, "login": "person"}),
            github_emails: serde_json::json!([
                {"email": "other@example.com", "primary": false, "verified": true},
                {"email": "person@example.com", "primary": true, "verified": true}
            ]),
            token_status: 200,
            challenge: None,
            exchanges: Vec::new(),
            bearers: Vec::new(),
        }));
        async fn token(
            axum::extract::State(s): axum::extract::State<Arc<Mutex<Script>>>,
            axum::extract::Path(which): axum::extract::Path<String>,
            body: String,
        ) -> axum::response::Response {
            use axum::response::IntoResponse;
            let form: HashMap<String, String> = url::form_urlencoded::parse(body.as_bytes())
                .into_owned()
                .collect();
            let mut s = s.lock().unwrap();
            s.exchanges.push(form.clone());
            let (id, secret) = if which == "google" {
                ("g-id", "g-secret")
            } else {
                ("h-id", "h-secret")
            };
            let verifier_ok = match (&s.challenge, form.get("code_verifier")) {
                (Some(c), Some(v)) => panelator_auth::pkce_challenge(v) == *c,
                _ => false,
            };
            let ok = form.get("grant_type").map(String::as_str) == Some("authorization_code")
                && form.get("code").map(String::as_str) == Some("good-code")
                && form.get("client_id").map(String::as_str) == Some(id)
                && form.get("client_secret").map(String::as_str) == Some(secret)
                && form.get("redirect_uri").map(String::as_str)
                    == Some(&format!("{PUBLIC}/api/v0/auth/{which}/callback"))
                && verifier_ok;
            if !ok || s.token_status != 200 {
                let status = if ok { s.token_status } else { 400 };
                return (
                    StatusCode::from_u16(status).unwrap(),
                    "{\"error\":\"invalid_grant\"}",
                )
                    .into_response();
            }
            axum::Json(
                serde_json::json!({"access_token": format!("at-{which}"), "token_type": "bearer"}),
            )
            .into_response()
        }
        async fn read(
            s: Arc<Mutex<Script>>,
            headers: HeaderMap,
            which: &str,
            pick: fn(&Script) -> serde_json::Value,
        ) -> axum::response::Response {
            use axum::response::IntoResponse;
            let bearer = headers
                .get(header::AUTHORIZATION)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("")
                .to_string();
            let mut s = s.lock().unwrap();
            s.bearers.push(bearer.clone());
            if bearer != format!("Bearer at-{which}") {
                return StatusCode::UNAUTHORIZED.into_response();
            }
            axum::Json(pick(&s)).into_response()
        }
        let app = Router::new()
            .route("/{which}/token", post(token))
            .route(
                "/google/userinfo",
                get(
                    |axum::extract::State(s): axum::extract::State<Arc<Mutex<Script>>>,
                     h: HeaderMap| async move {
                        read(s, h, "google", |s| s.google_user.clone()).await
                    },
                ),
            )
            .route(
                "/github/user",
                get(
                    |axum::extract::State(s): axum::extract::State<Arc<Mutex<Script>>>,
                     h: HeaderMap| async move {
                        read(s, h, "github", |s| s.github_user.clone()).await
                    },
                ),
            )
            .route(
                "/github/emails",
                get(
                    |axum::extract::State(s): axum::extract::State<Arc<Mutex<Script>>>,
                     h: HeaderMap| async move {
                        read(s, h, "github", |s| s.github_emails.clone()).await
                    },
                ),
            )
            .with_state(script.clone());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        Self { base, script }
    }

    pub fn providers(&self) -> Providers {
        let b = &self.base;
        Providers {
            google: Endpoints {
                authorize: format!("{b}/google/authorize"),
                token: format!("{b}/google/token"),
                user: format!("{b}/google/userinfo"),
                emails: String::new(),
            },
            github: Endpoints {
                authorize: format!("{b}/github/authorize"),
                token: format!("{b}/github/token"),
                user: format!("{b}/github/user"),
                emails: format!("{b}/github/emails"),
            },
        }
    }
}
