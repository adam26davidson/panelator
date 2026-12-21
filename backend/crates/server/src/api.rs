//! The HTTP API (spec 217 AC-13 to AC-18), `/healthz`, and the rules every request under `/api/`
//! or to the relay meets (AC-7).

use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex, PoisonError};

use axum::Router;
use axum::body::Body;
use axum::extract::{FromRequestParts, Request, State};
use axum::http::request::Parts;
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode, header};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use bytes::Bytes;
use panelator_auth::{AccountStore, Auth, Clock, Mailer, SignedIn};
use panelator_relay::service::{Relay, normalize_code};
use panelator_screens::{BoardRow, ScreenRow, Store, StoreError};
use panelator_wire::api::{
    ApiError, AppliedScreen, ApplyRequest, ApplyResult, Board, BoardApplied, BoardList,
    BoardTimezone, ClaimRequest, FactoryResetResult, Screen, ScreenList, ScreenSummary,
    ScreenWrite, TimezoneResult, WidgetList,
};
use panelator_wire::{Problem, board_name_problems};
use serde::Serialize;
use serde::de::DeserializeOwned;
use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;
use tokio::sync::Barrier;
use uuid::Uuid;

use crate::assets::{self, Apply, Assets};
use crate::catalogue::Catalogue;
use crate::live;
use crate::tz;

/// The largest request body, in bytes.
pub const MAX_BODY: usize = 1024 * 1024;

/// What every handler shares.
#[derive(Clone)]
pub struct AppState {
    /// The store.
    pub store: Store,
    /// The relay service.
    pub relay: Relay,
    /// The catalogue.
    pub catalogue: Arc<Catalogue>,
    /// Uploads and their files.
    pub assets: Arc<Assets>,
    /// The web origins allowed besides a request's own.
    pub allowed_origins: Arc<Vec<String>>,
    /// The clock the claim limit reads; a test controls it.
    pub clock: Clock,
    /// When each account's claims were answered `not_found`, in memory (spec 232 AC-8).
    pub claim_misses: Arc<Mutex<HashMap<Uuid, VecDeque<OffsetDateTime>>>>,
    /// Only a test sets it: a `live` stream, its follower registered and nothing of it yet sent,
    /// waits on it twice, so the test can act between the two.
    pub opening: Option<Arc<Barrier>>,
}

/// Claims answered `not_found` that an account may have in an hour.
const CLAIM_MISSES_PER_HOUR: usize = 10;

/// A failure, answered with AC-13's body.
#[derive(Debug)]
pub struct Failure(StatusCode, ApiError);

impl Failure {
    pub(crate) fn new(status: StatusCode, code: &str, message: impl Into<String>) -> Self {
        Self(status, ApiError::new(code, message))
    }
    pub(crate) fn bad_request(message: impl Into<String>) -> Self {
        Self::new(StatusCode::BAD_REQUEST, "bad_request", message)
    }
    fn not_found(message: impl Into<String>) -> Self {
        Self::new(StatusCode::NOT_FOUND, "not_found", message)
    }
    pub(crate) fn invalid(problems: Vec<Problem>) -> Self {
        let n = problems.len();
        let mut e = ApiError::new(
            "invalid",
            format!(
                "the request has {n} problem{}",
                if n == 1 { "" } else { "s" }
            ),
        );
        e.problems = Some(problems);
        Self(StatusCode::UNPROCESSABLE_ENTITY, e)
    }
}

impl IntoResponse for Failure {
    fn into_response(self) -> Response {
        (self.0, axum::Json(self.1)).into_response()
    }
}

impl From<StoreError> for Failure {
    fn from(e: StoreError) -> Self {
        match e {
            StoreError::NotFound => Self::not_found("no such board or screen"),
            StoreError::Stale(revision) => {
                let mut body = ApiError::new(
                    "stale",
                    format!("the screen is at revision {revision}; read it again"),
                );
                body.revision = Some(revision);
                Self(StatusCode::CONFLICT, body)
            }
            StoreError::NameTaken => Self::new(
                StatusCode::CONFLICT,
                "name_taken",
                "another screen of the board, or another board of the account, has that name",
            ),
            StoreError::TooMany => Self::new(
                StatusCode::CONFLICT,
                "too_many",
                format!(
                    "a board holds at most {} screens",
                    panelator_screens::MAX_SCREENS
                ),
            ),
            StoreError::LibraryFull => {
                Self::new(StatusCode::CONFLICT, "library_full", e.to_string())
            }
            StoreError::InUse => Self::new(StatusCode::CONFLICT, "in_use", e.to_string()),
            StoreError::AssetMissing => {
                Self::invalid(vec![Problem::new("/config/placements", e.to_string())])
            }
            StoreError::FramesGone => Self::new(
                StatusCode::SERVICE_UNAVAILABLE,
                "unavailable",
                e.to_string(),
            ),
            StoreError::PanelChanged => Self::invalid(vec![Problem::new(
                "/config/panel",
                "the board's panel changed since the screen was checked",
            )]),
            StoreError::Unavailable(e) => {
                tracing::warn!("the store cannot be reached: {e}");
                Self::new(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "unavailable",
                    "the store cannot be reached; nothing was changed",
                )
            }
            StoreError::Other(e) => {
                tracing::error!("store error: {e}");
                Self::new(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "internal",
                    "the store failed",
                )
            }
        }
    }
}

pub(crate) type ApiResult<T> = Result<T, Failure>;

pub(crate) fn json<T: Serialize>(status: StatusCode, value: &T) -> Response {
    (status, axum::Json(value)).into_response()
}

pub(crate) fn stamp(t: OffsetDateTime) -> String {
    t.to_offset(time::UtcOffset::UTC)
        .format(&Rfc3339)
        .unwrap_or_default()
}

/// The path parameters, with axum's rejection (a segment whose percent-decoding is not UTF-8, for
/// one) answered as `bad_request` in the API's error body (AC-13).
pub(crate) struct Path<T>(pub(crate) T);

impl<T, S> FromRequestParts<S> for Path<T>
where
    T: DeserializeOwned + Send,
    S: Send + Sync,
{
    type Rejection = Failure;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        axum::extract::Path::<T>::from_request_parts(parts, state)
            .await
            .map(|axum::extract::Path(value)| Self(value))
            .map_err(|rejection| Failure::bad_request(rejection.body_text()))
    }
}

pub(crate) fn id(text: &str) -> ApiResult<Uuid> {
    Uuid::parse_str(text).map_err(|_| Failure::bad_request(format!("{text:?} is not a UUID")))
}

fn body<T: DeserializeOwned>(bytes: &Bytes) -> ApiResult<T> {
    serde_json::from_slice(bytes).map_err(|e| Failure::bad_request(e.to_string()))
}

fn board_body(state: &AppState, b: BoardRow) -> Board {
    Board {
        id: b.id.to_string(),
        connected: state.relay.is_connected(&b.public_key),
        name: b.name,
        firmware_version: b.firmware_version,
        panel: b.panel,
        last_hello_at: stamp(b.last_hello_at),
        applied: b.applied_at.map(|at| BoardApplied {
            screen_id: b.applied_screen_id.map(|i| i.to_string()),
            applied_at: stamp(at),
        }),
    }
}

fn screen_body(s: ScreenRow) -> Screen {
    Screen {
        id: s.id.to_string(),
        board_id: s.board_id.to_string(),
        name: s.name,
        revision: s.revision,
        config: s.config,
        created_at: stamp(s.created_at),
        updated_at: stamp(s.updated_at),
    }
}

async fn boards(State(st): State<AppState>, SignedIn(account): SignedIn) -> ApiResult<Response> {
    let rows = st.store.boards(account).await?;
    let boards = rows.into_iter().map(|b| board_body(&st, b)).collect();
    Ok(json(StatusCode::OK, &BoardList { boards }))
}

async fn board(
    State(st): State<AppState>,
    SignedIn(account): SignedIn,
    Path(board): Path<String>,
) -> ApiResult<Response> {
    let row = st.store.board(account, id(&board)?).await?;
    Ok(json(StatusCode::OK, &board_body(&st, row)))
}

async fn screens(
    State(st): State<AppState>,
    SignedIn(account): SignedIn,
    Path(board): Path<String>,
) -> ApiResult<Response> {
    let board = st.store.board(account, id(&board)?).await?;
    let rows = st.store.screens(board.id).await?;
    let screens = rows
        .into_iter()
        .map(|s| ScreenSummary {
            applied: board.applied_screen_id == Some(s.id),
            id: s.id.to_string(),
            name: s.name,
            revision: s.revision,
            updated_at: stamp(s.updated_at),
        })
        .collect();
    Ok(json(StatusCode::OK, &ScreenList { screens }))
}

async fn create_screen(
    State(st): State<AppState>,
    SignedIn(account): SignedIn,
    Path(board): Path<String>,
    bytes: Bytes,
) -> ApiResult<Response> {
    let board = id(&board)?;
    let row = st.store.board(account, board).await?;
    let write: ScreenWrite = body(&bytes)?;
    if write.revision.is_some() {
        return Err(Failure::bad_request(
            "a new screen has no revision: leave it out",
        ));
    }
    let problems = st
        .catalogue
        .check(Some(&write.name), &write.config, &row.panel);
    if !problems.is_empty() {
        return Err(Failure::invalid(problems));
    }
    let screen = st
        .store
        .create_screen(board, &write.name, &write.config)
        .await?;
    Ok(json(StatusCode::CREATED, &screen_body(screen)))
}

async fn get_screen(
    State(st): State<AppState>,
    SignedIn(account): SignedIn,
    Path((board, screen)): Path<(String, String)>,
) -> ApiResult<Response> {
    let board = st.store.board(account, id(&board)?).await?;
    let row = st.store.screen(board.id, id(&screen)?).await?;
    Ok(json(StatusCode::OK, &screen_body(row)))
}

async fn put_screen(
    State(st): State<AppState>,
    SignedIn(account): SignedIn,
    Path((board, screen)): Path<(String, String)>,
    bytes: Bytes,
) -> ApiResult<Response> {
    let (board, screen) = (id(&board)?, id(&screen)?);
    let row = st.store.board(account, board).await?;
    let write: ScreenWrite = body(&bytes)?;
    let Some(revision) = write.revision else {
        return Err(Failure::bad_request(
            "a replacement carries the revision it read",
        ));
    };
    let current = st.store.screen(board, screen).await?;
    if current.revision != revision {
        return Err(StoreError::Stale(current.revision).into());
    }
    let problems = st
        .catalogue
        .check(Some(&write.name), &write.config, &row.panel);
    if !problems.is_empty() {
        return Err(Failure::invalid(problems));
    }
    let saved = st
        .store
        .replace_screen(board, screen, revision, &write.name, &write.config)
        .await?;
    Ok(json(StatusCode::OK, &screen_body(saved)))
}

async fn delete_screen(
    State(st): State<AppState>,
    SignedIn(account): SignedIn,
    Path((board, screen)): Path<(String, String)>,
) -> ApiResult<Response> {
    let board = st.store.board(account, id(&board)?).await?;
    st.store.delete_screen(board.id, id(&screen)?).await?;
    Ok(StatusCode::NO_CONTENT.into_response())
}

async fn apply(
    State(st): State<AppState>,
    SignedIn(account): SignedIn,
    Path((board, screen)): Path<(String, String)>,
    bytes: Bytes,
) -> ApiResult<Response> {
    let (board, screen) = (id(&board)?, id(&screen)?);
    let row = st.store.board(account, board).await?;
    let request: ApplyRequest = body(&bytes)?;
    let current = st.store.screen(board, screen).await?;
    if current.revision != request.revision {
        return Err(StoreError::Stale(current.revision).into());
    }
    let problems = st.catalogue.check(None, &current.config, &row.panel);
    let images = st.catalogue.images(&current.config);
    let at = if images.is_empty() {
        if !problems.is_empty() {
            return Err(Failure::invalid(problems));
        }
        st.store
            .apply(board, screen, request.revision, &row.panel)
            .await?
    } else {
        let apply = Apply {
            account,
            board,
            screen,
            revision: request.revision,
            panel: &row.panel,
        };
        st.assets
            .apply(&apply, &current.config, &images, problems)
            .await?
    };
    let pushed = st.relay.notify_applied(&row.public_key);
    // Notify before awaiting storage, then clean only this board's obsolete frames.
    st.assets.delete_boards(&[board]).await;
    tracing::info!(board = %row.id, %screen, revision = request.revision, pushed, "screen applied");
    Ok(json(
        StatusCode::OK,
        &ApplyResult {
            applied_at: stamp(at),
            pushed,
        },
    ))
}

async fn applied(
    State(st): State<AppState>,
    SignedIn(account): SignedIn,
    Path(board): Path<String>,
) -> ApiResult<Response> {
    let board = st.store.board(account, id(&board)?).await?;
    let applied = st
        .store
        .applied(board.id)
        .await?
        .ok_or_else(|| Failure::not_found("the board has no applied screen"))?;
    Ok(json(
        StatusCode::OK,
        &AppliedScreen {
            screen_id: applied.screen_id.map(|i| i.to_string()),
            applied_at: stamp(applied.applied_at),
            config: applied.config,
        },
    ))
}

/// `POST /api/v0/boards/claim` (spec 232 AC-8).
async fn claim(
    State(st): State<AppState>,
    SignedIn(account): SignedIn,
    bytes: Bytes,
) -> ApiResult<Response> {
    let request: ClaimRequest = body(&bytes)?;
    let code = normalize_code(&request.code);
    let mut problems = Vec::new();
    if code.is_none() {
        problems.push(Problem::new(
            "/code",
            "must be 8 symbols of 0123456789ABCDEFGHJKMNPQRSTVWXYZ, spaces and - aside",
        ));
    }
    problems.extend(board_name_problems("/name", &request.name));
    let Some(code) = code.filter(|_| problems.is_empty()) else {
        return Err(Failure::invalid(problems));
    };
    let now = (st.clock)();
    {
        let mut misses = st
            .claim_misses
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        let list = misses.entry(account).or_default();
        while list
            .front()
            .is_some_and(|t| *t <= now - time::Duration::hours(1))
        {
            list.pop_front();
        }
        if list.len() >= CLAIM_MISSES_PER_HOUR {
            return Err(Failure::new(
                StatusCode::TOO_MANY_REQUESTS,
                "too_many_requests",
                "too many codes were not found; try again later",
            ));
        }
    }
    let missed = |st: &AppState| {
        st.claim_misses
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .entry(account)
            .or_default()
            .push_back(now);
        Failure::not_found("no board shows that code")
    };
    let Some(key) = st.relay.board_with_code(&code) else {
        return Err(missed(&st));
    };
    let row = match st.store.claim(account, &key, &request.name).await {
        Ok(row) => row,
        Err(StoreError::NotFound) => return Err(missed(&st)),
        Err(e) => return Err(e.into()),
    };
    let told = st.relay.claimed(&key, &row.name);
    tracing::info!(board = %row.id, told, "board claimed");
    Ok(json(StatusCode::CREATED, &board_body(&st, row)))
}

/// `POST /api/v0/boards/{board}/factory-reset` (spec 232 AC-10).
async fn factory_reset(
    State(st): State<AppState>,
    SignedIn(account): SignedIn,
    Path(board): Path<String>,
) -> ApiResult<Response> {
    let board = id(&board)?;
    // Finish the committed release and reset bookkeeping even if the request disappears.
    tokio::spawn(async move {
        let key = st.store.release(account, board).await?;
        let sent = st.relay.release(&key);
        if sent && let Err(e) = st.store.reset_sent(&key).await {
            tracing::warn!(%board, "recording a reset failed: {e}");
        }
        st.assets.delete_boards(&[board]).await;
        tracing::info!(%board, sent, "board released");
        Ok(json(StatusCode::OK, &FactoryResetResult { sent }))
    })
    .await
    .map_err(|_| {
        Failure::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "unavailable",
            "release interrupted",
        )
    })?
}

/// `GET /api/v0/boards/{board}/reports` (spec 348 AC-7).
async fn reports(
    State(st): State<AppState>,
    SignedIn(account): SignedIn,
    Path(board): Path<String>,
) -> ApiResult<Response> {
    let row = st.store.board(account, id(&board)?).await?;
    let reports = st.relay.reports(&row.public_key);
    Ok(json(StatusCode::OK, &live::reports_body(reports)))
}

/// `GET /api/v0/boards/{board}/live` (spec 348 AC-8, AC-9).
async fn follow(
    State(st): State<AppState>,
    SignedIn(account): SignedIn,
    Path(board): Path<String>,
) -> ApiResult<Response> {
    let board = id(&board)?;
    let row = st.store.board(account, board).await?;
    let follower = st.relay.follow(&row.public_key).map_err(|_| {
        Failure::new(
            StatusCode::TOO_MANY_REQUESTS,
            "too_many_requests",
            "too many live streams are open on this board",
        )
    })?;
    if let Some(opening) = &st.opening {
        opening.wait().await;
        opening.wait().await;
    }
    // A release that committed since the first read may have run before the follower was
    // registered and so not ended it: the board is read again.
    st.store.board(account, board).await?;
    Ok(live::stream(follower))
}

/// `GET /api/v0/boards/{board}/timezone` (spec 233 AC-6).
async fn get_timezone(
    State(st): State<AppState>,
    SignedIn(account): SignedIn,
    Path(board): Path<String>,
) -> ApiResult<Response> {
    let timezone = st.store.board_timezone(account, id(&board)?).await?;
    Ok(json(StatusCode::OK, &BoardTimezone { timezone }))
}

/// `PUT /api/v0/boards/{board}/timezone` (spec 233 AC-7).
async fn put_timezone(
    State(st): State<AppState>,
    SignedIn(account): SignedIn,
    Path(board): Path<String>,
    bytes: Bytes,
) -> ApiResult<Response> {
    let board = id(&board)?;
    st.store.board_timezone(account, board).await?;
    let request: BoardTimezone = body(&bytes)?;
    if !tz::is_zone(&request.timezone) {
        return Err(Failure::invalid(vec![Problem::new(
            "/timezone",
            "must be a zone of the backend's tz database, compared exactly",
        )]));
    }
    let key = st
        .store
        .set_board_timezone(account, board, &request.timezone)
        .await?;
    let sent = st.relay.notify_timezone(&key);
    tracing::info!(%board, timezone = %request.timezone, sent, "board timezone set");
    Ok(json(
        StatusCode::OK,
        &TimezoneResult {
            timezone: request.timezone,
            sent,
        },
    ))
}

/// `GET /api/v0/timezones` (spec 233 AC-8).
async fn timezones(State(st): State<AppState>) -> Response {
    json(StatusCode::OK, &tz::zones((st.clock)().unix_timestamp()))
}

async fn widgets(State(st): State<AppState>) -> Response {
    json(
        StatusCode::OK,
        &WidgetList {
            widgets: st.catalogue.manifests(),
        },
    )
}

async fn healthz(State(st): State<AppState>) -> Response {
    match st.store.health().await {
        Ok(()) => json(StatusCode::OK, &serde_json::json!({ "status": "ok" })),
        Err(e) => {
            tracing::warn!("health check: {e}");
            json(
                StatusCode::SERVICE_UNAVAILABLE,
                &serde_json::json!({ "status": "unavailable" }),
            )
        }
    }
}

async fn not_found() -> Failure {
    Failure::not_found("no such path")
}

async fn method_not_allowed() -> Failure {
    Failure::new(
        StatusCode::METHOD_NOT_ALLOWED,
        "method_not_allowed",
        "the path does not take that method",
    )
}

/// `Origin`'s host and port, when it is an `http` or `https` origin.
fn origin_authority(origin: &str) -> Option<String> {
    let (scheme, rest) = origin.split_once("://")?;
    let default = match scheme {
        "http" => "80",
        "https" => "443",
        _ => return None,
    };
    let rest = rest.to_ascii_lowercase();
    Some(if rest.contains(':') && !rest.ends_with(']') {
        rest
    } else {
        format!("{rest}:{default}")
    })
}

/// `Host` with its port, a `Host` without one taking the default of the `Origin`'s scheme.
fn host_authority(host: &str, origin: &str) -> String {
    let host = host.to_ascii_lowercase();
    if host.contains(':') && !host.ends_with(']') {
        host
    } else {
        let default = if origin.starts_with("https://") {
            443
        } else {
            80
        };
        format!("{host}:{default}")
    }
}

/// Whether the request is a CORS preflight.
fn is_preflight(req: &Request) -> bool {
    req.method() == Method::OPTIONS
        && req
            .headers()
            .contains_key(header::ACCESS_CONTROL_REQUEST_METHOD)
}

fn cors_headers(headers: &mut HeaderMap, origin: &HeaderValue) {
    headers.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin.clone());
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_CREDENTIALS,
        HeaderValue::from_static("true"),
    );
    headers.insert(header::VARY, HeaderValue::from_static("Origin"));
}

fn with_cors(mut response: Response, origin: Option<&HeaderValue>) -> Response {
    if let Some(origin) = origin {
        cors_headers(response.headers_mut(), origin);
    }
    response
}

/// Whether a request carries a body (a declared length above 0, or a chunked one).
fn has_body(headers: &HeaderMap) -> bool {
    headers.contains_key(header::TRANSFER_ENCODING)
        || headers
            .get(header::CONTENT_LENGTH)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse::<u64>().ok())
            .is_some_and(|n| n > 0)
}

fn is_json(headers: &HeaderMap) -> bool {
    headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split(';').next())
        .is_some_and(|v| v.trim().eq_ignore_ascii_case("application/json"))
}

/// Whether the listener serves TLS, for the default port of a `Host` without one.
#[derive(Clone, Copy)]
pub struct Tls(pub bool);

/// Whether the request is an upload (spec 349 AC-8), whose body its handler reads and checks.
fn is_upload(req: &Request) -> bool {
    let mut parts = req.uri().path().split('/').skip(1);
    req.method() == Method::POST
        && parts.next() == Some("api")
        && parts.next() == Some("v0")
        && parts.next() == Some("boards")
        && parts.next().is_some_and(|board| !board.is_empty())
        && parts.next() == Some("assets")
        && parts.next().is_none()
}

/// AC-7: the origin rule, CORS for the allowed origins, 415 and 413.
async fn guard(State(st): State<AppState>, req: Request, next: Next) -> Response {
    let relay = req.uri().path() == "/relay" || req.uri().path().starts_with("/relay/");
    let origin = req.headers().get(header::ORIGIN).cloned();
    let mut allowed_cors = false;
    if let Some(origin) = &origin {
        let text = origin.to_str().unwrap_or("");
        let listed = st.allowed_origins.iter().any(|o| o == text);
        let own = !relay
            && origin_authority(text).is_some_and(|o| {
                req.headers()
                    .get(header::HOST)
                    .and_then(|h| h.to_str().ok())
                    .is_some_and(|h| host_authority(h, text) == o)
            });
        if !listed && !own {
            return Failure::new(
                StatusCode::FORBIDDEN,
                "forbidden_origin",
                "requests from this origin are not allowed",
            )
            .into_response();
        }
        allowed_cors = listed;
    }
    if allowed_cors && is_preflight(&req) {
        let mut response = StatusCode::NO_CONTENT.into_response();
        let headers = response.headers_mut();
        if let Some(origin) = &origin {
            cors_headers(headers, origin);
        }
        headers.insert(
            header::ACCESS_CONTROL_ALLOW_METHODS,
            HeaderValue::from_static("GET, POST, PUT, DELETE"),
        );
        headers.insert(
            header::ACCESS_CONTROL_ALLOW_HEADERS,
            HeaderValue::from_static("content-type"),
        );
        headers.insert(
            header::ACCESS_CONTROL_MAX_AGE,
            HeaderValue::from_static("600"),
        );
        return response;
    }
    let cors_origin = origin.as_ref().filter(|_| allowed_cors);
    let req = if !relay && !is_upload(&req) && has_body(req.headers()) {
        if !is_json(req.headers()) {
            return with_cors(
                Failure::new(
                    StatusCode::UNSUPPORTED_MEDIA_TYPE,
                    "unsupported_media_type",
                    "a body must be application/json",
                )
                .into_response(),
                cors_origin,
            );
        }
        let (parts, body) = req.into_parts();
        match axum::body::to_bytes(body, MAX_BODY).await {
            Ok(bytes) => Request::from_parts(parts, Body::from(bytes)),
            Err(_) => {
                return with_cors(
                    Failure::new(
                        StatusCode::PAYLOAD_TOO_LARGE,
                        "payload_too_large",
                        format!("a body holds at most {MAX_BODY} bytes"),
                    )
                    .into_response(),
                    cors_origin,
                );
            }
        }
    } else {
        req
    };
    with_cors(next.run(req).await, cors_origin)
}

/// Every route: the API (behind the session of spec 231 AC-12, except the routes of `auth`),
/// `/healthz` and the relay's, behind [`guard`] where AC-7 asks.
pub fn router<S, M>(state: AppState, auth: &Auth<S, M>) -> Router
where
    S: AccountStore,
    M: Mailer,
{
    let api = Router::new()
        .route("/api/v0/boards", get(boards))
        .route("/api/v0/boards/claim", axum::routing::post(claim))
        .route(
            "/api/v0/boards/{board}/factory-reset",
            axum::routing::post(factory_reset),
        )
        .route("/api/v0/boards/{board}", get(board))
        .route(
            "/api/v0/boards/{board}/screens",
            get(screens).post(create_screen),
        )
        .route(
            "/api/v0/boards/{board}/screens/{screen}",
            get(get_screen).put(put_screen).delete(delete_screen),
        )
        .route(
            "/api/v0/boards/{board}/screens/{screen}/apply",
            axum::routing::post(apply),
        )
        .route("/api/v0/boards/{board}/applied", get(applied))
        .route("/api/v0/boards/{board}/reports", get(reports))
        .route("/api/v0/boards/{board}/live", get(follow))
        .route(
            "/api/v0/boards/{board}/assets",
            get(assets::list).post(assets::upload),
        )
        .route(
            "/api/v0/boards/{board}/assets/{asset}",
            axum::routing::delete(assets::delete),
        )
        .route(
            "/api/v0/boards/{board}/assets/{asset}/frames",
            get(assets::frames),
        )
        .route(
            "/api/v0/boards/{board}/timezone",
            get(get_timezone).put(put_timezone),
        )
        .route("/api/v0/timezones", get(timezones))
        .route("/api/v0/widgets", get(widgets))
        .with_state(state.clone())
        .merge(auth.router())
        .method_not_allowed_fallback(method_not_allowed)
        .fallback(not_found);
    let guarded = auth
        .protect(api)
        .merge(state.relay.router())
        .layer(middleware::from_fn_with_state(state.clone(), guard));
    Router::new()
        .route("/healthz", get(healthz))
        .with_state(state)
        .merge(guarded)
}
