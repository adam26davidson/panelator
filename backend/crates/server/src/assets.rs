//! Assets in the server (spec 349): the optional file store and the workers joined to the screen
//! store, the deletion of files, the four routes, and the frames an apply records.

use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;
use std::time::Duration;

use futures_util::{StreamExt, stream};

use axum::body::Body;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode, Uri, header};
use axum::response::{IntoResponse, Response};
use panelator_assets::{AssetStore, new_key};
use panelator_auth::SignedIn;
use panelator_screens::{AssetRow, FramesRow, NewAsset, Resolved, Store, StoreError};
use panelator_wire::api::{Asset, AssetBudget, AssetList};
use panelator_wire::{
    BOARD_ASSET_BYTES, Fit, ImageFrames, MAX_ASSET_BYTES, MAX_SCREEN_ASSETS, Panel, Problem,
    ScreenConfig, frames_name,
};
use panelator_workers::{Target, Workers, inspect, transcode};
use sha2::{Digest, Sha256};
use time::OffsetDateTime;
use uuid::Uuid;

use crate::api::{ApiResult, AppState, Failure, Path, id, json, stamp};
use crate::catalogue::ImageRef;

/// The largest upload, in bytes (AC-8).
pub const MAX_UPLOAD: usize = 10_485_760;

/// The screen store, the file store when one is configured, and the workers.
pub struct Assets {
    db: Store,
    files: Option<Arc<dyn AssetStore>>,
    workers: Workers,
    /// How long the sweep gives one key, the wait for a database connection included.
    sweep_key: Duration,
}

fn unavailable(message: &str) -> Failure {
    Failure::new(StatusCode::SERVICE_UNAVAILABLE, "unavailable", message)
}

fn storage_failed(e: &panelator_assets::StoreError) -> Failure {
    tracing::warn!("the asset store failed: {e}");
    unavailable("the images cannot be reached; nothing was changed")
}

fn busy(e: panelator_workers::Busy) -> Failure {
    Failure::new(StatusCode::SERVICE_UNAVAILABLE, "busy", e.to_string())
}

fn refused(pointer: &str, message: impl Into<String>) -> Failure {
    Failure::invalid(vec![Problem::new(pointer, message)])
}

fn target(width: u16, height: u16, fit: Fit) -> Target {
    let fit = match fit {
        Fit::Contain => panelator_workers::Fit::Contain,
        Fit::Cover => panelator_workers::Fit::Cover,
        Fit::Stretch => panelator_workers::Fit::Stretch,
    };
    Target { width, height, fit }
}

fn frame_bytes(width: u16, height: u16, frames: u16) -> u64 {
    u64::from(width) * u64::from(height) * 3 * u64::from(frames)
}

/// How long a request waits for its own files' deletion.
const REQUEST_CLEANUP: Duration = Duration::from_secs(5);
/// How long a request gives one key.
const REQUEST_KEY: Duration = Duration::from_secs(2);

impl Assets {
    /// Assets over `db`, stored in `files`; without a store, uploads and frames answer
    /// `unavailable`.
    #[must_use]
    pub fn new(db: Store, files: Option<Arc<dyn AssetStore>>, workers: Workers) -> Self {
        Self {
            db,
            files,
            workers,
            sweep_key: Duration::from_secs(10),
        }
    }

    fn files(&self) -> ApiResult<&dyn AssetStore> {
        self.files
            .as_deref()
            .ok_or_else(|| unavailable("this server stores no images"))
    }

    /// Deletes the files that are due and their entries. One that fails stays listed, for the
    /// hourly sweep; no failure reaches the caller (AC-7).
    ///
    /// This is the background sweep's cleanup: it works through the whole backlog, each key
    /// bounded on its own, so a prefix of hanging keys cannot starve the ones after it.
    pub async fn delete_due(&self) {
        let Some(files) = &self.files else { return };
        let keys = match self.db.due_keys().await {
            Ok(keys) => keys,
            Err(e) => return tracing::warn!("reading the files to delete failed: {e}"),
        };
        self.delete_keys(files.as_ref(), keys, self.sweep_key, None)
            .await;
    }

    /// A request only cleans its boards, never waits for the instance's unrelated backlog.
    pub(crate) async fn delete_boards(&self, boards: &[Uuid]) {
        let Some(files) = &self.files else { return };
        match self.db.due_board_keys(boards).await {
            Ok(keys) => {
                self.delete_keys(files.as_ref(), keys, REQUEST_KEY, Some(REQUEST_CLEANUP))
                    .await;
            }
            Err(e) => tracing::warn!("reading the board's files to delete failed: {e}"),
        }
    }

    /// Deletes `keys`; a request passes a total bound, the sweep none.
    async fn delete_keys(
        &self,
        files: &dyn AssetStore,
        keys: Vec<String>,
        per_key: Duration,
        total: Option<Duration>,
    ) {
        let cleanup = stream::iter(keys).for_each_concurrent(8, |key| async move {
            let deletion = async {
                // Hold the row lock until the object is deleted and acknowledged. A recorder
                // cannot take this reservation off the list while deletion is in flight.
                let Some(claim) = self.db.claim_trash(&key).await? else {
                    return Ok(());
                };
                if let Err(e) = files.delete(claim.key()).await {
                    tracing::warn!("deleting a file failed: {e}");
                    return Ok(());
                }
                claim.acknowledge().await
            };
            match tokio::time::timeout(per_key, deletion).await {
                Ok(Ok(())) => {}
                Ok(Err(e)) => tracing::warn!("asset cleanup failed: {e}"),
                Err(_) => tracing::warn!("asset cleanup timed out; the key stays queued"),
            }
        });
        let Some(total) = total else {
            return cleanup.await;
        };
        if tokio::time::timeout(total, cleanup).await.is_err() {
            tracing::warn!("asset cleanup deferred to the sweep");
        }
    }

    /// After an ambiguous recording error, only the database can authorize deleting files.
    async fn discard(&self, keys: &[String]) {
        let Some(files) = &self.files else { return };
        match self.db.expedite_keys(keys).await {
            Ok(()) => {
                self.delete_keys(
                    files.as_ref(),
                    keys.to_vec(),
                    REQUEST_KEY,
                    Some(REQUEST_CLEANUP),
                )
                .await;
            }
            Err(e) => tracing::warn!("expediting unused files failed; left for the sweep: {e}"),
        }
    }

    /// Lists a new key of `board`, then writes its file (AC-7).
    async fn write(&self, board: Uuid, bytes: Vec<u8>) -> ApiResult<String> {
        let files = self.files()?;
        let key = new_key(board);
        self.db.list_key(&key).await?;
        if let Err(e) = files.put(&key, bytes).await {
            self.discard(std::slice::from_ref(&key)).await;
            return Err(storage_failed(&e));
        }
        Ok(key)
    }

    /// The bytes of the frames named `name` of the board with that key.
    ///
    /// # Errors
    /// No storage, no such frames, or the failure of a store.
    pub(crate) async fn read_frames(
        &self,
        board_key: &[u8; 65],
        name: &str,
        offset: u64,
        len: usize,
    ) -> Result<Vec<u8>, String> {
        let files = self.files.as_deref().ok_or("no asset storage")?;
        let row = self
            .db
            .frames_by_key(board_key, name)
            .await
            .map_err(|e| e.to_string())?
            .ok_or("no such frames")?;
        let end = offset
            .checked_add(u64::try_from(len).map_err(|_| "invalid range")?)
            .filter(|end| *end <= u64::from(row.bytes))
            .ok_or("invalid range")?;
        files
            .read(&row.key, offset..end)
            .await
            .map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod cleanup_tests;

/// The query's parameters.
fn query(uri: &Uri) -> HashMap<String, String> {
    url::form_urlencoded::parse(uri.query().unwrap_or_default().as_bytes())
        .into_owned()
        .collect()
}

fn asset_body(a: AssetRow) -> Asset {
    Asset {
        id: a.id.to_string(),
        name: a.name,
        width: a.width,
        height: a.height,
        frames: a.frames,
        delays_ms: a.delays_ms,
        created_at: stamp(a.created_at),
        applied: a.applied,
    }
}

/// `POST /api/v0/boards/{board}/assets?name=` (AC-8). The guard has read nothing of the body, which
/// is read here only after every check that needs none.
pub(crate) async fn upload(
    State(st): State<AppState>,
    SignedIn(account): SignedIn,
    Path(board): Path<String>,
    uri: Uri,
    headers: HeaderMap,
    body: Body,
) -> ApiResult<Response> {
    let board = st.store.board(account, id(&board)?).await?.id;
    let name = query(&uri).remove("name").unwrap_or_default();
    let chars = name.chars().count();
    if !(1..=64).contains(&chars) || name.chars().any(char::is_control) {
        return Err(refused(
            "/name",
            "must be 1 to 64 characters, none a control character",
        ));
    }
    st.assets.files()?;
    let kind = headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split(';').next())
        .map(|v| v.trim().to_ascii_lowercase());
    if !matches!(
        kind.as_deref(),
        Some("image/png" | "image/jpeg" | "image/gif")
    ) {
        return Err(Failure::new(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "unsupported_media_type",
            "an upload must be image/png, image/jpeg or image/gif",
        ));
    }
    let too_large = || {
        Failure::new(
            StatusCode::PAYLOAD_TOO_LARGE,
            "payload_too_large",
            format!("an upload holds at most {MAX_UPLOAD} bytes"),
        )
    };
    let declared = headers
        .get(header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<u64>().ok());
    if declared.is_some_and(|n| n > MAX_UPLOAD as u64) {
        return Err(too_large());
    }
    let bytes = axum::body::to_bytes(body, MAX_UPLOAD)
        .await
        .map_err(|_| too_large())?;
    let file = bytes.to_vec();
    let (info, file) = st
        .assets
        .workers
        .run(account.as_u128(), move || (inspect(&file), file))
        .await
        .map_err(busy)?;
    let info = info.map_err(|e| refused("", e.0))?;
    let file_bytes = file.len() as u64;
    let key = st.assets.write(board, file).await?;
    let added = st
        .store
        .add_asset(&NewAsset {
            board,
            name,
            width: info.width,
            height: info.height,
            frames: info.frames,
            delays_ms: panelator_wire::shortest_delays(&info.delays_ms),
            file_bytes,
            key: key.clone(),
        })
        .await;
    match added {
        Ok(row) => {
            st.assets.delete_boards(&[board]).await;
            Ok(json(StatusCode::CREATED, &asset_body(row)))
        }
        Err(e) => {
            st.assets.discard(&[key]).await;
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
    let board = st.store.board(account, id(&board)?).await?.id;
    let assets = st.store.assets(board).await?;
    let used = st.store.applied_frames(board).await?;
    Ok(json(
        StatusCode::OK,
        &AssetList {
            assets: assets.into_iter().map(asset_body).collect(),
            budget: AssetBudget {
                asset_bytes: MAX_ASSET_BYTES,
                board_bytes: BOARD_ASSET_BYTES,
                used_bytes: used.iter().map(|f| f.bytes).sum(),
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
    let board = st.store.board(account, id(&board)?).await?.id;
    st.store.delete_asset(board, id(&asset)?).await?;
    st.assets.delete_boards(&[board]).await;
    Ok(StatusCode::NO_CONTENT.into_response())
}

/// `GET /api/v0/boards/{board}/assets/{asset}/frames` (AC-12).
pub(crate) async fn frames(
    State(st): State<AppState>,
    SignedIn(account): SignedIn,
    Path((board, asset)): Path<(String, String)>,
    uri: Uri,
) -> ApiResult<Response> {
    let board = st.store.board(account, id(&board)?).await?.id;
    let asset = id(&asset)?;
    let row = st
        .store
        .assets(board)
        .await?
        .into_iter()
        .find(|a| a.id == asset)
        .ok_or(StoreError::NotFound)?;
    let mut params = query(&uri);
    let mut side = |name: &str| {
        let text = params.remove(name).unwrap_or_default();
        let side: i64 = text
            .parse()
            .map_err(|_| Failure::bad_request(format!("{name} must be an integer")))?;
        u16::try_from(side)
            .ok()
            .filter(|s| (1..=4096).contains(s))
            .ok_or_else(|| refused(&format!("/{name}"), "must be 1 to 4096"))
    };
    let (width, height) = (side("width")?, side("height")?);
    let fit = match params.get("fit").map(String::as_str) {
        None | Some("contain") => Fit::Contain,
        Some("cover") => Fit::Cover,
        Some("stretch") => Fit::Stretch,
        Some(_) => return Err(Failure::bad_request("fit is contain, cover or stretch")),
    };
    let still = match params.get("still").map(String::as_str) {
        None | Some("false") => false,
        Some("true") => true,
        Some(_) => return Err(Failure::bad_request("still is true or false")),
    };
    let len = frame_bytes(width, height, if still { 1 } else { row.frames });
    if len > u64::from(MAX_ASSET_BYTES) {
        return Err(refused(
            "",
            format!("the frames would be {len} bytes, over the {MAX_ASSET_BYTES} of one asset"),
        ));
    }
    let files = st.assets.files()?;
    let name = frames_name(&row.id.to_string(), width, height, fit);
    let applied = st.store.applied_frames(board).await?;
    let stored = match applied.iter().find(|f| f.name == name) {
        Some(f) => match files.read(&f.key, 0..len).await {
            Ok(bytes) => Some(bytes),
            Err(e) => {
                // Frames a newer apply dropped meanwhile are made again; frames still applied
                // that cannot be read are a storage failure, as the relay sees them.
                let again = st.store.applied_frames(board).await?;
                match again.iter().find(|f| f.name == name) {
                    None => None,
                    Some(now) if now.key != f.key => Some(
                        files
                            .read(&now.key, 0..len)
                            .await
                            .map_err(|e| storage_failed(&e))?,
                    ),
                    Some(_) => return Err(storage_failed(&e)),
                }
            }
        },
        None => None,
    };
    let bytes = if let Some(bytes) = stored {
        bytes
    } else {
        let file = files
            .read(&row.key, 0..row.file_bytes)
            .await
            .map_err(|e| storage_failed(&e))?;
        let target = target(width, height, fit);
        st.assets
            .workers
            .run(account.as_u128(), move || {
                transcode(&file, &[target], still)
            })
            .await
            .map_err(busy)?
            .map_err(|e| refused("", e.0))?
            .pop()
            .unwrap_or_default()
    };
    Ok((
        [
            (header::CONTENT_TYPE, "application/octet-stream"),
            (
                header::CACHE_CONTROL,
                "private, max-age=31536000, immutable",
            ),
        ],
        bytes,
    )
        .into_response())
}

/// Frames a screen names, before they are made.
struct Wanted {
    name: String,
    asset: AssetRow,
    target: Target,
}

/// What an apply of a screen with images records.
struct Plan {
    config: ScreenConfig,
    wanted: Vec<Wanted>,
}

/// Checks every image of a screen and resolves the config, transcoding nothing (AC-15). `problems`
/// holds those already found.
fn plan(
    config: &ScreenConfig,
    images: &[ImageRef],
    assets: &[AssetRow],
    mut problems: Vec<Problem>,
) -> ApiResult<Plan> {
    let mut resolved = config.clone();
    let mut wanted: Vec<Wanted> = Vec::new();
    for image in images {
        let Some(placement) = resolved.placements.get_mut(image.placement) else {
            continue;
        };
        let at = image.pointer();
        let Some(asset) = assets
            .iter()
            .find(|a| a.id.to_string() == image.reference.asset)
        else {
            problems.push(Problem::new(at, "the board has no such image"));
            continue;
        };
        let (width, height) = (placement.width, placement.height);
        let fit = image.reference.fit.unwrap_or_default();
        let bytes = frame_bytes(width, height, asset.frames);
        if bytes > u64::from(MAX_ASSET_BYTES) {
            let fit_frames = u64::from(MAX_ASSET_BYTES) / frame_bytes(width, height, 1).max(1);
            problems.push(Problem::new(
                at,
                format!(
                    "at {width} by {height} the image is {bytes} bytes, over {MAX_ASSET_BYTES}; \
                     at most {fit_frames} frames fit"
                ),
            ));
        }
        let name = frames_name(&image.reference.asset, width, height, fit);
        let value = ImageFrames {
            name: name.clone(),
            width,
            height,
            frames: asset.frames,
            delays_ms: asset.delays_ms.clone(),
        };
        placement.config.insert(
            image.property.clone(),
            serde_json::to_value(value).unwrap_or_default(),
        );
        if wanted.iter().all(|w| w.name != name) {
            wanted.push(Wanted {
                name,
                asset: asset.clone(),
                target: target(width, height, fit),
            });
        }
    }
    let total: u64 = wanted
        .iter()
        .map(|w| frame_bytes(w.target.width, w.target.height, w.asset.frames))
        .sum();
    if wanted.len() > MAX_SCREEN_ASSETS || total > u64::from(BOARD_ASSET_BYTES) {
        problems.push(Problem::new(
            "/config/placements",
            format!(
                "the screen names {} images of {total} bytes; a board holds at most \
                 {MAX_SCREEN_ASSETS} of {BOARD_ASSET_BYTES} bytes",
                wanted.len()
            ),
        ));
    }
    if let Err(found) = resolved.validate() {
        for p in found {
            let p = Problem::new(format!("/config{}", p.pointer), p.message);
            if !problems.contains(&p) {
                problems.push(p);
            }
        }
    }
    if problems.is_empty() {
        Ok(Plan {
            config: resolved,
            wanted,
        })
    } else {
        Err(Failure::invalid(problems))
    }
}

/// What an apply is of.
pub(crate) struct Apply<'a> {
    pub account: Uuid,
    pub board: Uuid,
    pub screen: Uuid,
    pub revision: u32,
    pub panel: &'a Panel,
}

impl Assets {
    /// Makes the frames of `plan` the board does not have, one decode an upload, adding each new
    /// key to `made`.
    async fn make(
        &self,
        apply: &Apply<'_>,
        wanted: &[Wanted],
        made: &mut Vec<String>,
    ) -> ApiResult<Vec<(FramesRow, bool)>> {
        let applied = self.db.applied_frames(apply.board).await?;
        let mut rows: BTreeMap<usize, (FramesRow, bool)> = BTreeMap::new();
        let mut missing: BTreeMap<Uuid, Vec<usize>> = BTreeMap::new();
        for (i, w) in wanted.iter().enumerate() {
            match applied.iter().find(|f| f.name == w.name) {
                Some(f) => drop(rows.insert(i, (f.clone(), false))),
                None => missing.entry(w.asset.id).or_default().push(i),
            }
        }
        for (asset, at) in missing {
            let first = &wanted[at[0]].asset;
            let file = match self.files()?.read(&first.key, 0..first.file_bytes).await {
                Ok(file) => file,
                Err(e) => {
                    let held = self.db.assets(apply.board).await?;
                    return Err(if held.iter().any(|a| a.id == asset) {
                        storage_failed(&e)
                    } else {
                        StoreError::AssetMissing.into()
                    });
                }
            };
            let targets: Vec<Target> = at.iter().map(|&i| wanted[i].target).collect();
            let frames = self
                .workers
                .run(apply.account.as_u128(), move || {
                    transcode(&file, &targets, false).map(|all| {
                        all.into_iter()
                            .map(|bytes| {
                                let sha256: [u8; 32] = Sha256::digest(&bytes).into();
                                (bytes, sha256)
                            })
                            .collect::<Vec<_>>()
                    })
                })
                .await
                .map_err(busy)?
                .map_err(|e| refused("/config/placements", e.0))?;
            for (i, (bytes, sha256)) in at.into_iter().zip(frames) {
                let w = &wanted[i];
                let len = u32::try_from(bytes.len()).unwrap_or(u32::MAX);
                let key = self.write(apply.board, bytes).await?;
                made.push(key.clone());
                let row = FramesRow {
                    name: w.name.clone(),
                    asset,
                    width: w.target.width,
                    height: w.target.height,
                    frames: w.asset.frames,
                    bytes: len,
                    sha256,
                    key,
                };
                rows.insert(i, (row, true));
            }
        }
        Ok(rows.into_values().collect())
    }

    /// Applies a screen that names images: every check, then the missing frames, then one
    /// transaction (AC-15). On any failure the applied screen and its frames stay as they were.
    pub(crate) async fn apply(
        &self,
        apply: &Apply<'_>,
        config: &ScreenConfig,
        images: &[ImageRef],
        problems: Vec<Problem>,
    ) -> ApiResult<OffsetDateTime> {
        self.files()?;
        // Another apply of the board may remove frames this one meant to keep: then once more.
        let mut again = true;
        loop {
            let assets = self.db.assets(apply.board).await?;
            let plan = plan(config, images, &assets, problems.clone())?;
            let mut made = Vec::new();
            let done = match self.make(apply, &plan.wanted, &mut made).await {
                Ok(frames) => {
                    let resolved = Resolved {
                        config: &plan.config,
                        frames: &frames,
                    };
                    self.db
                        .apply_resolved(
                            apply.board,
                            apply.screen,
                            apply.revision,
                            apply.panel,
                            Some(resolved),
                        )
                        .await
                }
                Err(e) => {
                    self.discard(&made).await;
                    return Err(e);
                }
            };
            match done {
                Ok(at) => return Ok(at),
                Err(e) => {
                    self.discard(&made).await;
                    if again && matches!(e, StoreError::FramesGone) {
                        again = false;
                    } else {
                        return Err(e.into());
                    }
                }
            }
        }
    }
}
