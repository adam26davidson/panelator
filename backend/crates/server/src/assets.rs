//! Image assets (spec 349 AC-7 to AC-15, AC-19): the routes, the apply that transcodes and stores
//! the frames a screen names, and the deletion of files, which only ever goes through the list of
//! keys in the screen store.

use std::sync::Arc;
use std::time::Duration;

use axum::extract::{Request, State};
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use bytes::Bytes;
use futures_util::StreamExt;
use panelator_assets::AssetStore;
use panelator_auth::SignedIn;
use panelator_screens::{
    AssetRow, BoardRow, FramesRow, FramesWrite, NewAsset, ScreenRow, Store, StoreError,
};
use panelator_wire::api::{Asset, AssetBudget, AssetList};
use panelator_wire::{
    BOARD_ASSET_BYTES, Fit, ImageAsset, ImageFrames, MAX_ASSET_BYTES, MAX_SCREEN_ASSETS, Problem,
    frames_name,
};
use panelator_workers::Error as WorkError;
use serde_json::Value;
use sha2::{Digest, Sha256};
use time::OffsetDateTime;
use uuid::Uuid;

use crate::api::{ApiResult, AppState, Failure, Path, id, json, stamp};

/// The largest upload, in bytes.
pub const MAX_UPLOAD: usize = 10_485_760;

/// How long a request spends deleting files after it has done what it owes (AC-7).
const REQUEST_DELETE_BUDGET: Duration = Duration::from_secs(5);
/// How long one delete may take.
const ONE_DELETE: Duration = Duration::from_secs(10);
/// How long the read of an original inside a turn may take (spec 522 AC-2).
const ORIGINAL_READ: Duration = Duration::from_secs(10);

fn unavailable(what: &str) -> Failure {
    Failure::new(
        StatusCode::SERVICE_UNAVAILABLE,
        "unavailable",
        format!("{what}; nothing was changed"),
    )
}

fn work_failure(e: WorkError) -> Failure {
    match e {
        WorkError::Invalid(message) => Failure::invalid(vec![Problem::new("", message)]),
        WorkError::Busy => Failure::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "busy",
            "the image workers are busy; try again",
        ),
    }
}

/// Takes the account's turn at the workers' pool, reads the original inside it (limited in time)
/// and transcodes it in the same turn (spec 522 AC-1, AC-2). A request that waits holds no bytes.
async fn transcode_in_turn(
    st: &AppState,
    files: &Arc<dyn AssetStore>,
    account: &str,
    key: &str,
    file_bytes: i64,
    params: (u32, u32, Fit, bool),
) -> Result<panelator_workers::Frames, TurnFailure> {
    let turn = st.workers.turn(account).await.map_err(TurnFailure::Work)?;
    let read = tokio::time::timeout(
        ORIGINAL_READ,
        files.read_range(key, 0, u64::try_from(file_bytes).unwrap_or(0)),
    )
    .await;
    let original = match read {
        Ok(Ok(b)) => b,
        Ok(Err(e)) => {
            tracing::warn!("reading an upload failed: {e}");
            drop(turn);
            return Err(TurnFailure::Storage);
        }
        Err(_) => {
            tracing::warn!("reading an upload timed out");
            drop(turn);
            return Err(TurnFailure::Storage);
        }
    };
    let (width, height, fit, still) = params;
    turn.run(move || {
        panelator_workers::transcode(&original, width, height, fit, still, MAX_ASSET_BYTES as u64)
    })
    .await
    .map_err(TurnFailure::Work)
}

enum TurnFailure {
    Storage,
    Work(WorkError),
}

impl From<TurnFailure> for Failure {
    fn from(f: TurnFailure) -> Self {
        match f {
            TurnFailure::Storage => unavailable("the asset storage failed"),
            TurnFailure::Work(e) => work_failure(e),
        }
    }
}

fn files(st: &AppState) -> ApiResult<&Arc<dyn AssetStore>> {
    st.assets
        .as_ref()
        .ok_or_else(|| unavailable("no asset storage is configured"))
}

/// Deletes the files of `keys` that are listed, then their entries; each delete is limited in time
/// and a key that fails or hangs stays listed.
async fn delete_keys(store: &Store, files: &Arc<dyn AssetStore>, keys: Vec<String>) {
    let done: Vec<String> = futures_util::stream::iter(keys)
        .map(|key| {
            let files = files.clone();
            async move {
                match tokio::time::timeout(ONE_DELETE, files.delete(&key)).await {
                    Ok(Ok(())) => Some(key),
                    Ok(Err(e)) => {
                        tracing::warn!("deleting a stored file failed: {e}");
                        None
                    }
                    Err(_) => {
                        tracing::warn!("deleting a stored file timed out");
                        None
                    }
                }
            }
        })
        .buffer_unordered(8)
        .filter_map(|k| async move { k })
        .collect()
        .await;
    if !done.is_empty()
        && let Err(e) = store.remove_keys(&done).await
    {
        tracing::warn!("taking deleted files off the list failed: {e}");
    }
}

/// After a commit: deletes the keys the request's own transaction made due before any other due
/// key, in at most five seconds (AC-7); what is left stays listed.
pub(crate) async fn delete_files(st: &AppState, own: Vec<String>) {
    delete_listed(&st.store, st.assets.as_ref(), own).await;
}

/// [`delete_files`] without the application state.
pub(crate) async fn delete_listed(
    store: &Store,
    files: Option<&Arc<dyn AssetStore>>,
    own: Vec<String>,
) {
    let Some(files) = files.cloned() else {
        return;
    };
    let store = store.clone();
    let work = async move {
        let mut keys = own.clone();
        match store.due_keys(None, 100).await {
            Ok(due) => keys.extend(due.into_iter().filter(|k| !own.contains(k))),
            Err(e) => tracing::warn!("reading the due files failed: {e}"),
        }
        delete_keys(&store, &files, keys).await;
    };
    if tokio::time::timeout(REQUEST_DELETE_BUDGET, work)
        .await
        .is_err()
    {
        tracing::warn!("deleting files took over the request's bound; the rest stays listed");
    }
}

/// The hourly sweep's deletion: every due key, page by page, each try limited in time, so that a
/// key that fails or hangs keeps no later key from its try.
pub async fn sweep_files(store: &Store, files: &Arc<dyn AssetStore>) {
    let mut after: Option<String> = None;
    loop {
        let page = match store.due_keys(after.as_deref(), 100).await {
            Ok(page) => page,
            Err(e) => {
                tracing::warn!("reading the due files failed: {e}");
                return;
            }
        };
        let Some(last) = page.last().cloned() else {
            return;
        };
        delete_keys(store, files, page).await;
        after = Some(last);
    }
}

/// A recording transaction returned an error, its commit included: the error does not show that
/// nothing was committed, so the new files are made due where still listed and what is due is
/// deleted. A key the transaction took off the list is no longer listed, so its file stays.
async fn discard(st: &AppState, keys: &[String]) {
    if keys.is_empty() {
        return;
    }
    match st.store.make_due(keys).await {
        Ok(made_due) => delete_files(st, made_due).await,
        Err(e) => tracing::warn!("listing unused files failed: {e}"),
    }
}

fn asset_body(a: &AssetRow, applied: bool) -> Asset {
    Asset {
        id: a.id.to_string(),
        name: a.name.clone(),
        width: a.width,
        height: a.height,
        frames: a.frames,
        delays_ms: a.delays_ms.clone(),
        created_at: stamp(a.created_at),
        applied,
    }
}

fn media_type(req: &Request) -> Option<&'static str> {
    let value = req.headers().get(header::CONTENT_TYPE)?.to_str().ok()?;
    match value
        .split(';')
        .next()?
        .trim()
        .to_ascii_lowercase()
        .as_str()
    {
        "image/png" => Some("image/png"),
        "image/jpeg" => Some("image/jpeg"),
        "image/gif" => Some("image/gif"),
        _ => None,
    }
}

fn query(req_query: Option<&str>) -> Vec<(String, String)> {
    url::form_urlencoded::parse(req_query.unwrap_or("").as_bytes())
        .into_owned()
        .collect()
}

/// `POST /api/v0/boards/{board}/assets?name=<name>` (AC-8): the origin rule and the session came
/// first; the board's owner, the type and the name are checked before the body is read.
pub(crate) async fn upload(
    State(st): State<AppState>,
    SignedIn(account): SignedIn,
    Path(board): Path<String>,
    req: Request,
) -> ApiResult<Response> {
    let board = id(&board)?;
    st.store.board(account, board).await?;
    let Some(_) = media_type(&req) else {
        return Err(Failure::new(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "unsupported_media_type",
            "an upload is image/png, image/jpeg or image/gif",
        ));
    };
    let name = query(req.uri().query())
        .into_iter()
        .find(|(k, _)| k == "name")
        .map(|(_, v)| v)
        .unwrap_or_default();
    let chars = name.chars().count();
    let mut problems = Vec::new();
    if !(1..=64).contains(&chars) {
        problems.push(Problem::new(
            "/name",
            format!("must be 1 to 64 characters, is {chars}"),
        ));
    }
    if name.chars().any(char::is_control) {
        problems.push(Problem::new("/name", "must hold no control character"));
    }
    if !problems.is_empty() {
        return Err(Failure::invalid(problems));
    }
    let files = files(&st)?.clone();
    let (_, body) = req.into_parts();
    let bytes = axum::body::to_bytes(body, MAX_UPLOAD).await.map_err(|_| {
        Failure::new(
            StatusCode::PAYLOAD_TOO_LARGE,
            "payload_too_large",
            format!("an upload holds at most {MAX_UPLOAD} bytes"),
        )
    })?;
    let info = {
        let bytes = bytes.clone();
        st.workers
            .run(&account.to_string(), move || {
                panelator_workers::inspect(&bytes)
            })
            .await
            .map_err(work_failure)?
    };
    let key = panelator_assets::key(&board.to_string());
    st.store.reserve_key(&key).await?;
    if let Err(e) = files.put(&key, bytes.clone()).await {
        tracing::warn!("storing an upload failed: {e}");
        discard(&st, std::slice::from_ref(&key)).await;
        return Err(unavailable("the asset storage failed"));
    }
    let new = NewAsset {
        id: Uuid::new_v4(),
        name,
        format: info.format.as_str().into(),
        width: info.width,
        height: info.height,
        frames: info.frames,
        delays_ms: info.delays_ms,
        file_bytes: i64::try_from(bytes.len()).unwrap_or(i64::MAX),
        key: key.clone(),
    };
    match st.store.record_upload(board, &new).await {
        Ok(row) => Ok(json(StatusCode::CREATED, &asset_body(&row, false))),
        Err(e) => {
            discard(&st, std::slice::from_ref(&key)).await;
            Err(e.into())
        }
    }
}

/// `GET /api/v0/boards/{board}/assets` (AC-10).
pub(crate) async fn list(
    State(st): State<AppState>,
    SignedIn(account): SignedIn,
    Path(board): Path<String>,
) -> ApiResult<Response> {
    let board = st.store.board(account, id(&board)?).await?;
    let rows = st.store.asset_list(board.id).await?;
    let to_u32 = |n: usize| u32::try_from(n).unwrap_or(u32::MAX);
    Ok(json(
        StatusCode::OK,
        &AssetList {
            assets: rows
                .assets
                .iter()
                .map(|(a, applied)| asset_body(a, *applied))
                .collect(),
            budget: AssetBudget {
                asset_bytes: to_u32(MAX_ASSET_BYTES),
                board_bytes: to_u32(BOARD_ASSET_BYTES),
                used_bytes: u32::try_from(rows.used_bytes).unwrap_or(u32::MAX),
            },
        },
    ))
}

/// `DELETE /api/v0/boards/{board}/assets/{asset}` (AC-10).
pub(crate) async fn delete(
    State(st): State<AppState>,
    SignedIn(account): SignedIn,
    Path((board, asset)): Path<(String, String)>,
) -> ApiResult<Response> {
    let board = st.store.board(account, id(&board)?).await?;
    let keys = st.store.delete_asset(board.id, id(&asset)?).await?;
    delete_files(&st, keys).await;
    Ok(StatusCode::NO_CONTENT.into_response())
}

fn parse_side(params: &[(String, String)], name: &str, problems: &mut Vec<Problem>) -> u32 {
    let value = params
        .iter()
        .find(|(k, _)| k == name)
        .map(|(_, v)| v.as_str());
    match value.and_then(|v| v.parse::<u32>().ok()) {
        Some(n) if (1..=4096).contains(&n) => n,
        _ => {
            problems.push(Problem::new(
                format!("/{name}"),
                "must be an integer from 1 to 4096",
            ));
            0
        }
    }
}

fn octet_stream(bytes: Bytes) -> Response {
    let mut response = (StatusCode::OK, bytes).into_response();
    let headers = response.headers_mut();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/octet-stream"),
    );
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, max-age=31536000, immutable"),
    );
    response
}

/// `GET /api/v0/boards/{board}/assets/{asset}/frames` (AC-12).
pub(crate) async fn frames(
    State(st): State<AppState>,
    SignedIn(account): SignedIn,
    Path((board, asset)): Path<(String, String)>,
    req: Request,
) -> ApiResult<Response> {
    let board = st.store.board(account, id(&board)?).await?;
    let row = st.store.asset(board.id, id(&asset)?).await?;
    let params = query(req.uri().query());
    let mut problems = Vec::new();
    let width = parse_side(&params, "width", &mut problems);
    let height = parse_side(&params, "height", &mut problems);
    let fit = match params
        .iter()
        .find(|(k, _)| k == "fit")
        .map(|(_, v)| v.as_str())
    {
        None | Some("contain") => Fit::Contain,
        Some("cover") => Fit::Cover,
        Some("stretch") => Fit::Stretch,
        Some(_) => {
            problems.push(Problem::new("/fit", "must be contain, cover or stretch"));
            Fit::Contain
        }
    };
    let still = params.iter().any(|(k, v)| k == "still" && v == "true");
    if !problems.is_empty() {
        return Err(Failure::invalid(problems));
    }
    let count = if still { 1 } else { row.frames };
    let total = panelator_workers::frame_bytes(width, height, count);
    if total > MAX_ASSET_BYTES as u64 {
        return Err(Failure::invalid(vec![Problem::new(
            "/width",
            format!(
                "{count} frames of {width}x{height} are {total} bytes, over the cap of {MAX_ASSET_BYTES}; at most {} frames fit",
                panelator_workers::max_frames_within(width, height, MAX_ASSET_BYTES as u64)
            ),
        )]));
    }
    let files = files(&st)?.clone();
    let name = frames_name(&row.id.to_string(), width, height, fit);
    let found = st
        .store
        .applied_frames(board.id)
        .await?
        .into_iter()
        .find(|f| f.name == name);
    if let Some(found) = found {
        let want = if still {
            u64::from(width) * u64::from(height) * 3
        } else {
            u64::from(found.bytes)
        };
        match files.read_range(&found.key, 0, want).await {
            Ok(bytes) => return Ok(octet_stream(bytes)),
            Err(e) => {
                tracing::warn!("reading applied frames failed: {e}");
                // A newer apply may have removed them; otherwise the storage failed.
                let still_applied = st
                    .store
                    .applied_frames(board.id)
                    .await?
                    .iter()
                    .any(|f| f.name == name);
                if still_applied {
                    return Err(unavailable("the applied frames cannot be read"));
                }
            }
        }
    }
    let made = transcode_in_turn(
        &st,
        &files,
        &account.to_string(),
        &row.key,
        row.file_bytes,
        (width, height, fit, still),
    )
    .await?;
    Ok(octet_stream(Bytes::from(made.bytes)))
}

/// One image reference of a screen: where it is and what it names.
struct Reference {
    pointer: String,
    placement: usize,
    property: String,
    asset: ImageAsset,
    width: u32,
    height: u32,
}

fn references(st: &AppState, config: &panelator_wire::ScreenConfig) -> Vec<Reference> {
    let mut out = Vec::new();
    for (i, p) in config.placements.iter().enumerate() {
        for property in st.catalogue.image_properties(&p.widget) {
            let Some(value) = p.config.get(&property).filter(|v| !v.is_null()) else {
                continue;
            };
            if let Ok(asset) = serde_json::from_value::<ImageAsset>(value.clone()) {
                out.push(Reference {
                    pointer: format!("/config/placements/{i}/config/{property}"),
                    placement: i,
                    property,
                    asset,
                    width: u32::from(p.width),
                    height: u32::from(p.height),
                });
            }
        }
    }
    out
}

/// What a reference needs: its upload and the frames it makes.
struct Needed {
    upload: AssetRow,
    name: String,
}

/// Apply (AC-15): the checks of every limit before anything is transcoded, then the frames not yet
/// applied are made and stored, and one transaction records the screen, its resolved config and
/// exactly the frames it names. `problems` are those already found (spec 217 AC-17's checks); they
/// are returned with the asset checks'. Returns the time and the keys that transaction made due.
#[allow(clippy::too_many_lines)] // the apply's steps, in order
pub(crate) async fn apply(
    st: &AppState,
    account: Uuid,
    board: &BoardRow,
    screen: &ScreenRow,
    revision: u32,
    mut problems: Vec<Problem>,
) -> ApiResult<(OffsetDateTime, Vec<String>)> {
    let refs = references(st, &screen.config);
    if refs.is_empty() {
        if !problems.is_empty() {
            return Err(Failure::invalid(problems));
        }
        let (at, due) = st
            .store
            .apply_resolved(
                board.id,
                screen.id,
                revision,
                &board.panel,
                &screen.config,
                &[],
            )
            .await?;
        return Ok((at, due));
    }
    let files = match files(st) {
        Ok(f) => f.clone(),
        Err(_) if !problems.is_empty() => return Err(Failure::invalid(problems)),
        Err(e) => return Err(e),
    };
    let mut needed: Vec<Option<Needed>> = Vec::new();
    for r in &refs {
        let upload = match Uuid::parse_str(&r.asset.asset) {
            Ok(u) => st.store.asset(board.id, u).await.ok(),
            Err(_) => None,
        };
        let Some(upload) = upload else {
            problems.push(Problem::new(
                r.pointer.clone(),
                "no such asset on this board",
            ));
            needed.push(None);
            continue;
        };
        let total = panelator_workers::frame_bytes(r.width, r.height, upload.frames);
        if total > MAX_ASSET_BYTES as u64 {
            problems.push(Problem::new(
                r.pointer.clone(),
                format!(
                    "the asset's {} frames at {}x{} are {total} bytes, over the cap of {MAX_ASSET_BYTES}; at most {} frames fit that size",
                    upload.frames,
                    r.width,
                    r.height,
                    panelator_workers::max_frames_within(r.width, r.height, MAX_ASSET_BYTES as u64)
                ),
            ));
        }
        needed.push(Some(Needed {
            name: r.asset.frames_name(r.width, r.height),
            upload,
        }));
    }
    // The distinct frames, in the order the screen names them.
    let mut distinct: Vec<(&Needed, u32, u32)> = Vec::new();
    for (r, n) in refs.iter().zip(&needed) {
        if let Some(n) = n
            && !distinct.iter().any(|(d, _, _)| d.name == n.name)
        {
            distinct.push((n, r.width, r.height));
        }
    }
    let total: u64 = distinct
        .iter()
        .map(|(n, w, h)| panelator_workers::frame_bytes(*w, *h, n.upload.frames))
        .sum();
    if distinct.len() > MAX_SCREEN_ASSETS || total > BOARD_ASSET_BYTES as u64 {
        problems.push(Problem::new(
            "/config/placements",
            format!(
                "the screen names {} distinct frames ({MAX_SCREEN_ASSETS} at most) of {total} bytes together ({BOARD_ASSET_BYTES} at most)",
                distinct.len()
            ),
        ));
    }
    // The config with each reference replaced by its frames.
    let mut resolved_json = serde_json::to_value(&screen.config).unwrap_or(Value::Null);
    for (r, n) in refs.iter().zip(&needed) {
        let Some(n) = n else { continue };
        let frames = ImageFrames {
            name: n.name.clone(),
            width: r.width,
            height: r.height,
            frames: n.upload.frames,
            delays_ms: n.upload.delays_ms.clone(),
        };
        if let Some(slot) = resolved_json.pointer_mut(&format!(
            "/placements/{}/config/{}",
            r.placement, r.property
        )) {
            *slot = serde_json::to_value(&frames).unwrap_or(Value::Null);
        }
    }
    let resolved: Option<panelator_wire::ScreenConfig> = serde_json::from_value(resolved_json).ok();
    if let Some(resolved) = &resolved
        && let Err(found) = resolved.validate()
    {
        problems.extend(
            found
                .into_iter()
                .map(|p| Problem::new(format!("/config{}", p.pointer), p.message)),
        );
    }
    if !problems.is_empty() {
        return Err(Failure::invalid(problems));
    }
    let Some(resolved) = resolved else {
        return Err(Failure::invalid(vec![Problem::new(
            "/config",
            "the config with its images resolved is not a screen config",
        )]));
    };
    // Frames already applied are kept; the missing ones are made and stored.
    let applied = st.store.applied_frames(board.id).await?;
    let mut writes: Vec<FramesWrite> = Vec::new();
    let mut new_keys: Vec<String> = Vec::new();
    for (n, w, h) in &distinct {
        if let Some(kept) = applied.iter().find(|f| f.name == n.name) {
            writes.push(FramesWrite {
                row: kept.clone(),
                new: false,
            });
            continue;
        }
        let fit = refs
            .iter()
            .zip(&needed)
            .find(|(_, m)| m.as_ref().is_some_and(|m| m.name == n.name))
            .map_or(Fit::Contain, |(r, _)| r.asset.fit);
        let (width, height) = (*w, *h);
        let made = match transcode_in_turn(
            st,
            &files,
            &account.to_string(),
            &n.upload.key,
            n.upload.file_bytes,
            (width, height, fit, false),
        )
        .await
        {
            Ok(m) => m,
            Err(e) => {
                discard(st, &new_keys).await;
                return Err(e.into());
            }
        };
        let key = panelator_assets::key(&board.id.to_string());
        st.store.reserve_key(&key).await?;
        new_keys.push(key.clone());
        let sha256: [u8; 32] = Sha256::digest(&made.bytes).into();
        let size = made.bytes.len();
        if let Err(e) = files.put(&key, Bytes::from(made.bytes)).await {
            tracing::warn!("storing frames failed: {e}");
            discard(st, &new_keys).await;
            return Err(unavailable("the asset storage failed"));
        }
        writes.push(FramesWrite {
            row: FramesRow {
                name: n.name.clone(),
                asset_id: n.upload.id,
                width,
                height,
                frames: made.frames,
                bytes: u32::try_from(size).unwrap_or(u32::MAX),
                sha256,
                key,
            },
            new: true,
        });
    }
    let mut recorded = st
        .store
        .apply_resolved(
            board.id,
            screen.id,
            revision,
            &board.panel,
            &resolved,
            &writes,
        )
        .await;
    if matches!(recorded, Err(StoreError::FramesChanged)) {
        // Frames meant to be kept were replaced by a concurrent apply; nothing was changed.
        recorded = Err(StoreError::Stale(revision));
    }
    match recorded {
        Ok(done) => Ok(done),
        Err(e) => {
            discard(st, &new_keys).await;
            Err(e.into())
        }
    }
}
