//! The routes (spec 231 AC-5 to AC-14) and the session check (AC-11, AC-12).

use std::time::Duration;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{FromRequestParts, Request, State};
use axum::http::request::Parts;
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use panelator_wire::api::{ApiError, EmailLoginRequest, EmailVerifyRequest, LoginMethods};
use panelator_wire::{Problem, api};
use time::format_description::well_known::Rfc3339;
use time::{Duration as Span, OffsetDateTime};
use url::Url;
use uuid::Uuid;

use crate::store::{Account, AccountStore, LinkOutcome, Provider, StoreFailure};
use crate::{Auth, Mailer, address, providers, token};

/// How long each call to a provider, and all of them together, may take (AC-9).
pub const PROVIDER_TIMEOUT: Duration = Duration::from_secs(10);
const SESSION_COOKIE: &str = "panelator_session";
const OAUTH_COOKIE: &str = "panelator_oauth";
const SESSION_LIFE: Span = Span::days(30);
const LINK_LIFE: Span = Span::minutes(15);
const ATTEMPT_LIFE: Span = Span::minutes(10);
const TOUCH_AFTER: Span = Span::hours(1);
const PER_ADDRESS: i64 = 5;
const GLOBAL: i64 = 500;
const MAIL_TIMEOUT: Duration = Duration::from_secs(10);

/// The id of the account a signed-in request belongs to, put there by [`Auth::protect`].
#[derive(Clone, Copy, Debug)]
pub struct SignedIn(pub Uuid);

struct Failure(StatusCode, ApiError);

impl Failure {
    fn new(status: StatusCode, code: &str, message: &str) -> Self {
        Self(status, ApiError::new(code, message))
    }
    fn unauthenticated() -> Self {
        Self::new(
            StatusCode::UNAUTHORIZED,
            "unauthenticated",
            "sign in to use the API",
        )
    }
    fn store(e: StoreFailure) -> Self {
        match e {
            StoreFailure::Unavailable => Self::new(
                StatusCode::SERVICE_UNAVAILABLE,
                "unavailable",
                "the store cannot be reached; nothing was changed",
            ),
            StoreFailure::Other => Self::new(
                StatusCode::INTERNAL_SERVER_ERROR,
                "internal",
                "the store failed",
            ),
        }
    }
}

impl IntoResponse for Failure {
    fn into_response(self) -> Response {
        (self.0, axum::Json(self.1)).into_response()
    }
}

impl<S: Send + Sync> FromRequestParts<S> for SignedIn {
    type Rejection = Response;

    #[allow(clippy::unused_async_trait_impl)]
    async fn from_request_parts(parts: &mut Parts, _: &S) -> Result<Self, Self::Rejection> {
        parts
            .extensions
            .get::<SignedIn>()
            .copied()
            .ok_or_else(|| Failure::unauthenticated().into_response())
    }
}

fn stamp(t: OffsetDateTime) -> String {
    t.to_offset(time::UtcOffset::UTC)
        .format(&Rfc3339)
        .unwrap_or_default()
}

fn account_body(a: Account) -> api::Account {
    api::Account {
        id: a.id.to_string(),
        email: a.email,
        created_at: stamp(a.created_at),
        logins: a.logins,
    }
}

fn cookie_value(headers: &HeaderMap, name: &str) -> Option<String> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .filter_map(|pair| pair.trim().split_once('='))
        .find(|(k, _)| *k == name)
        .map(|(_, v)| v.to_string())
}

fn set_cookie(response: &mut Response, text: &str) {
    if let Ok(v) = HeaderValue::from_str(text) {
        response.headers_mut().append(header::SET_COOKIE, v);
    }
}

fn json_body<T: serde::de::DeserializeOwned>(bytes: &Bytes) -> Result<T, Failure> {
    serde_json::from_slice(bytes)
        .map_err(|e| Failure::new(StatusCode::BAD_REQUEST, "bad_request", &e.to_string()))
}

fn redirect(to: &str) -> Response {
    let mut response = StatusCode::FOUND.into_response();
    if let Ok(v) = HeaderValue::from_str(to) {
        response.headers_mut().insert(header::LOCATION, v);
    }
    response
}

impl<S: AccountStore, M: Mailer> Auth<S, M> {
    fn now(&self) -> OffsetDateTime {
        (self.inner.config.clock)()
    }

    fn session_cookie(&self, token: &str) -> String {
        let secure = if self.inner.secure { "; Secure" } else { "" };
        format!(
            "{SESSION_COOKIE}={token}; HttpOnly; SameSite=Lax; Path=/; Max-Age={}{secure}",
            SESSION_LIFE.whole_seconds()
        )
    }

    fn clear_session_cookie(&self) -> String {
        let secure = if self.inner.secure { "; Secure" } else { "" };
        format!("{SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0{secure}")
    }

    fn oauth_cookie(&self, state: &str, max_age: i64) -> String {
        let secure = if self.inner.secure { "; Secure" } else { "" };
        format!(
            "{OAUTH_COOKIE}={state}; HttpOnly; SameSite=Lax; Path=/api/v0/auth/; Max-Age={max_age}{secure}"
        )
    }

    fn client(&self, provider: Provider) -> Option<&crate::Client> {
        match provider {
            Provider::Google => self.inner.config.google.as_ref(),
            Provider::Github => self.inner.config.github.as_ref(),
        }
    }

    /// The routes under `/api/v0/auth/` and `/api/v0/account`. The account routes answer
    /// `unauthenticated` unless [`Auth::protect`] covers them.
    pub fn router(&self) -> Router {
        let mut router = Router::new()
            .route("/api/v0/auth/methods", get(methods::<S, M>))
            .route("/api/v0/auth/email", post(email_login::<S, M>))
            .route("/api/v0/auth/email/verify", post(email_verify::<S, M>))
            .route("/api/v0/auth/logout", post(logout::<S, M>))
            .route(
                "/api/v0/account",
                get(account::<S, M>).delete(delete_account::<S, M>),
            );
        for name in ["google", "github"] {
            router = router
                .route(&format!("/api/v0/auth/{name}/start"), get(start::<S, M>))
                .route(
                    &format!("/api/v0/auth/{name}/callback"),
                    get(callback::<S, M>),
                );
        }
        router.with_state(self.clone())
    }

    /// Puts the session check over `router` (AC-12): a request to a path under `/api/v0/` other
    /// than those under `/api/v0/auth/` that is not signed in is answered `unauthenticated` 401.
    /// Other paths (`/healthz`, the relay's) pass.
    pub fn protect(&self, router: Router) -> Router {
        router.layer(middleware::from_fn_with_state(
            self.clone(),
            require_session::<S, M>,
        ))
    }
}

async fn require_session<S: AccountStore, M: Mailer>(
    State(auth): State<Auth<S, M>>,
    mut req: Request,
    next: Next,
) -> Response {
    let path = req.uri().path();
    let under_api = path == "/api/v0" || path.starts_with("/api/v0/");
    if !under_api || path == "/api/v0/auth" || path.starts_with("/api/v0/auth/") {
        return next.run(req).await;
    }
    let Some(token) = cookie_value(req.headers(), SESSION_COOKIE) else {
        return Failure::unauthenticated().into_response();
    };
    let hash = token::hash(&token);
    let now = auth.now();
    let session = match auth.inner.store.find_session(hash, now).await {
        Ok(Some(s)) => s,
        Ok(None) => return Failure::unauthenticated().into_response(),
        Err(e) => return Failure::store(e).into_response(),
    };
    let mut touched = false;
    if now - session.last_seen_at > TOUCH_AFTER {
        match auth
            .inner
            .store
            .touch_session(hash, now, now + SESSION_LIFE)
            .await
        {
            Ok(()) => touched = true,
            Err(e) => tracing::warn!("a session could not be renewed: {e:?}"),
        }
    }
    req.extensions_mut().insert(SignedIn(session.account_id));
    let mut response = next.run(req).await;
    if touched {
        set_cookie(&mut response, &auth.session_cookie(&token));
    }
    response
}

async fn methods<S: AccountStore, M: Mailer>(State(auth): State<Auth<S, M>>) -> Response {
    axum::Json(LoginMethods {
        email: true,
        google: auth.client(Provider::Google).is_some(),
        github: auth.client(Provider::Github).is_some(),
    })
    .into_response()
}

async fn email_login<S: AccountStore, M: Mailer>(
    State(auth): State<Auth<S, M>>,
    bytes: Bytes,
) -> Result<Response, Failure> {
    let request: EmailLoginRequest = json_body(&bytes)?;
    let Some(email) = address::normalize(&request.email) else {
        let mut body = ApiError::new("invalid", "the address is not accepted");
        body.problems = Some(vec![Problem::new(
            "/email",
            "must be an address: one @ with text on each side and a . after it, at most 254 bytes, no white space",
        )]);
        return Ok((StatusCode::UNPROCESSABLE_ENTITY, axum::Json(body)).into_response());
    };
    let token = token::new_token();
    let hash = token::hash(&token);
    let now = auth.now();
    let outcome = auth
        .inner
        .store
        .create_login_link(&email, hash, now, now + LINK_LIFE, PER_ADDRESS, GLOBAL)
        .await
        .map_err(Failure::store)?;
    if outcome != LinkOutcome::Created {
        return Err(Failure::new(
            StatusCode::TOO_MANY_REQUESTS,
            "too_many_requests",
            "too many sign-in links were asked for; try again later",
        ));
    }
    let link = format!("{}/login/email#token={token}", auth.inner.config.web_url);
    let sent = tokio::time::timeout(
        MAIL_TIMEOUT,
        auth.inner.mailer.send_login_link(&email, &link),
    )
    .await;
    if !matches!(sent, Ok(Ok(()))) {
        tracing::warn!("a login mail could not be sent");
        if let Err(e) = auth.inner.store.delete_login_link(hash).await {
            tracing::warn!("a login link could not be deleted: {e:?}");
        }
        return Err(Failure::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "unavailable",
            "the mail could not be sent; try again later",
        ));
    }
    Ok((StatusCode::ACCEPTED, axum::Json(serde_json::json!({}))).into_response())
}

async fn email_verify<S: AccountStore, M: Mailer>(
    State(auth): State<Auth<S, M>>,
    bytes: Bytes,
) -> Result<Response, Failure> {
    let request: EmailVerifyRequest = json_body(&bytes)?;
    let session = token::new_token();
    let now = auth.now();
    let account = auth
        .inner
        .store
        .consume_login_link(
            token::hash(&request.token),
            now,
            token::hash(&session),
            now + SESSION_LIFE,
        )
        .await
        .map_err(Failure::store)?
        .ok_or_else(|| {
            Failure::new(
                StatusCode::UNAUTHORIZED,
                "invalid_token",
                "the link is not valid; ask for another",
            )
        })?;
    let mut response = (StatusCode::OK, axum::Json(account_body(account))).into_response();
    set_cookie(&mut response, &auth.session_cookie(&session));
    Ok(response)
}

fn provider_of(parts: &Parts) -> Option<Provider> {
    let path = parts.uri.path();
    let rest = path.strip_prefix("/api/v0/auth/")?;
    Provider::parse(rest.split('/').next()?)
}

async fn start<S: AccountStore, M: Mailer>(
    State(auth): State<Auth<S, M>>,
    parts: Parts,
) -> Result<Response, Failure> {
    let not_found = || Failure::new(StatusCode::NOT_FOUND, "not_found", "no such login method");
    let provider = provider_of(&parts).ok_or_else(not_found)?;
    let client = auth.client(provider).ok_or_else(not_found)?;
    let state = token::new_token();
    let verifier = token::new_token();
    let now = auth.now();
    auth.inner
        .store
        .create_attempt(
            provider,
            token::hash(&state),
            &verifier,
            now,
            now + ATTEMPT_LIFE,
        )
        .await
        .map_err(Failure::store)?;
    let mut url =
        Url::parse(&auth.inner.config.providers.of(provider).authorize).map_err(|_| {
            Failure::new(
                StatusCode::INTERNAL_SERVER_ERROR,
                "internal",
                "bad endpoint",
            )
        })?;
    url.query_pairs_mut()
        .append_pair("response_type", "code")
        .append_pair("client_id", &client.id)
        .append_pair("redirect_uri", &redirect_uri(&auth, provider))
        .append_pair("state", &state)
        .append_pair("code_challenge", &token::pkce_challenge(&verifier))
        .append_pair("code_challenge_method", "S256")
        .append_pair("scope", providers::scopes(provider));
    let mut response = redirect(url.as_str());
    set_cookie(&mut response, &auth.oauth_cookie(&state, 600));
    Ok(response)
}

fn redirect_uri<S, M>(auth: &Auth<S, M>, provider: Provider) -> String {
    format!(
        "{}/api/v0/auth/{}/callback",
        auth.inner.config.public_url,
        provider.as_str()
    )
}

/// What the callback came to: the account's session token, or a failure code.
async fn finish_callback<S: AccountStore, M: Mailer>(
    auth: &Auth<S, M>,
    provider: Provider,
    headers: &HeaderMap,
    query: &str,
) -> Result<String, &'static str> {
    let param = |name: &str| {
        url::form_urlencoded::parse(query.as_bytes())
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.into_owned())
    };
    let cookie = cookie_value(headers, OAUTH_COOKIE);
    let state = param("state");
    let now = auth.now();
    // The attempt is used once whatever follows.
    let attempt = match &state {
        Some(s) => auth
            .inner
            .store
            .take_attempt(token::hash(s))
            .await
            .map_err(|_| "state")?,
        None => None,
    };
    let valid = matches!((&state, &cookie), (Some(s), Some(c)) if s == c)
        && attempt
            .as_ref()
            .is_some_and(|a| a.provider == provider && a.expires_at > now);
    let Some(attempt) = attempt.filter(|_| valid) else {
        return Err("state");
    };
    if param("error").is_some() {
        return Err("denied");
    }
    let code = param("code").filter(|c| !c.is_empty()).ok_or("provider")?;
    let client = auth.client(provider).ok_or("provider")?;
    let endpoints = auth.inner.config.providers.of(provider);
    let person = tokio::time::timeout(
        PROVIDER_TIMEOUT,
        providers::exchange_and_read(
            &auth.inner.http,
            endpoints,
            provider,
            (&client.id, &client.secret),
            &redirect_uri(auth, provider),
            &code,
            &attempt.pkce_verifier,
        ),
    )
    .await
    .map_err(|_| "provider")?
    .map_err(|_| "provider")?;
    if person.subject.chars().count() > 255 {
        return Err("provider");
    }
    let email = person
        .verified_email
        .as_deref()
        .and_then(address::normalize);
    let session = token::new_token();
    let account = auth
        .inner
        .store
        .sign_in_identity(
            provider,
            &person.subject,
            email.as_deref(),
            now,
            token::hash(&session),
            now + SESSION_LIFE,
        )
        .await
        .map_err(|_| "provider")?;
    account.map(|_| session).ok_or("no_verified_email")
}

async fn callback<S: AccountStore, M: Mailer>(
    State(auth): State<Auth<S, M>>,
    parts: Parts,
) -> Result<Response, Failure> {
    let provider = provider_of(&parts)
        .filter(|p| auth.client(*p).is_some())
        .ok_or_else(|| Failure::new(StatusCode::NOT_FOUND, "not_found", "no such login method"))?;
    let query = parts.uri.query().unwrap_or("");
    let mut response = match finish_callback(&auth, provider, &parts.headers, query).await {
        Ok(session) => {
            let mut r = redirect(&format!("{}/", auth.inner.config.web_url));
            set_cookie(&mut r, &auth.session_cookie(&session));
            r
        }
        Err(code) => {
            tracing::info!(provider = provider.as_str(), code, "a login failed");
            redirect(&format!("{}/login?error={code}", auth.inner.config.web_url))
        }
    };
    set_cookie(&mut response, &auth.oauth_cookie("", 0));
    Ok(response)
}

async fn logout<S: AccountStore, M: Mailer>(
    State(auth): State<Auth<S, M>>,
    headers: HeaderMap,
) -> Result<Response, Failure> {
    if let Some(token) = cookie_value(&headers, SESSION_COOKIE) {
        auth.inner
            .store
            .delete_session(token::hash(&token))
            .await
            .map_err(Failure::store)?;
    }
    let mut response = StatusCode::NO_CONTENT.into_response();
    set_cookie(&mut response, &auth.clear_session_cookie());
    Ok(response)
}

async fn account<S: AccountStore, M: Mailer>(
    State(auth): State<Auth<S, M>>,
    SignedIn(id): SignedIn,
) -> Result<Response, Failure> {
    let account = auth
        .inner
        .store
        .account(id)
        .await
        .map_err(Failure::store)?
        .ok_or_else(Failure::unauthenticated)?;
    Ok(axum::Json(account_body(account)).into_response())
}

async fn delete_account<S: AccountStore, M: Mailer>(
    State(auth): State<Auth<S, M>>,
    SignedIn(id): SignedIn,
) -> Result<Response, Failure> {
    auth.inner
        .store
        .delete_account(id)
        .await
        .map_err(Failure::store)?;
    let mut response = StatusCode::NO_CONTENT.into_response();
    set_cookie(&mut response, &auth.clear_session_cookie());
    Ok(response)
}
