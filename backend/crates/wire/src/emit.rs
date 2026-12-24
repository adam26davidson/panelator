//! Builds every file of `schemas/product/` in memory (spec 210 AC-8, AC-9; spec 217 AC-13): the
//! schemas of the four wire types and of the API bodies, the fixtures and their index.

use schemars::{JsonSchema, schema_for};
use serde::Serialize;

use crate::api::{
    Account, ApiError, AppliedScreen, ApplyRequest, ApplyResult, Asset, AssetList, Board,
    BoardList, BoardLiveEvent, BoardReports, BoardTimezone, ClaimRequest, EmailLoginRequest,
    EmailVerifyRequest, FactoryResetResult, LoginMethods, ScreenList, ScreenWrite, TimezoneList,
    TimezoneResult, WidgetList,
};
use crate::fixtures::{self, Expect};
use crate::{BackendMessage, BoardMessage, ImageAsset, ImageFrames, ScreenConfig, WidgetManifest};

/// The schema of the screen config.
pub const SCREEN_CONFIG_SCHEMA: &str = "screen-config.schema.json";
/// The schema of the widget manifest.
pub const WIDGET_MANIFEST_SCHEMA: &str = "widget-manifest.schema.json";
/// The schema of a message from a board.
pub const BOARD_MESSAGE_SCHEMA: &str = "board-message.schema.json";
/// The schema of a message from the backend.
pub const BACKEND_MESSAGE_SCHEMA: &str = "backend-message.schema.json";

/// The schema of the list of boards.
pub const API_BOARD_LIST_SCHEMA: &str = "api-board-list.schema.json";
/// The schema of a board.
pub const API_BOARD_SCHEMA: &str = "api-board.schema.json";
/// The schema of a board's list of screens.
pub const API_SCREEN_LIST_SCHEMA: &str = "api-screen-list.schema.json";
/// The schema of a screen.
pub const API_SCREEN_SCHEMA: &str = "api-screen.schema.json";
/// The schema of a screen's write.
pub const API_SCREEN_WRITE_SCHEMA: &str = "api-screen-write.schema.json";
/// The schema of an apply's request.
pub const API_APPLY_REQUEST_SCHEMA: &str = "api-apply-request.schema.json";
/// The schema of an apply's result.
pub const API_APPLY_RESULT_SCHEMA: &str = "api-apply-result.schema.json";
/// The schema of a board's applied screen.
pub const API_APPLIED_SCREEN_SCHEMA: &str = "api-applied-screen.schema.json";
/// The schema of the catalogue.
pub const API_WIDGET_LIST_SCHEMA: &str = "api-widget-list.schema.json";
/// The schema of an email login request.
pub const API_EMAIL_LOGIN_REQUEST_SCHEMA: &str = "api-email-login-request.schema.json";
/// The schema of an email verify request.
pub const API_EMAIL_VERIFY_REQUEST_SCHEMA: &str = "api-email-verify-request.schema.json";
/// The schema of the login methods.
pub const API_LOGIN_METHODS_SCHEMA: &str = "api-login-methods.schema.json";
/// The schema of an account.
pub const API_ACCOUNT_SCHEMA: &str = "api-account.schema.json";
/// The schema of a claim request.
pub const API_CLAIM_REQUEST_SCHEMA: &str = "api-claim-request.schema.json";
/// The schema of a factory reset's result.
pub const API_FACTORY_RESET_RESULT_SCHEMA: &str = "api-factory-reset-result.schema.json";
/// The schema of a board's timezone.
pub const API_BOARD_TIMEZONE_SCHEMA: &str = "api-board-timezone.schema.json";
/// The schema of a timezone write's result.
pub const API_TIMEZONE_RESULT_SCHEMA: &str = "api-timezone-result.schema.json";
/// The schema of the list of zones.
pub const API_TIMEZONE_LIST_SCHEMA: &str = "api-timezone-list.schema.json";
/// The schema of a board's reports.
pub const API_BOARD_REPORTS_SCHEMA: &str = "api-board-reports.schema.json";
/// The schema of one event of a board's live stream.
pub const API_BOARD_LIVE_EVENT_SCHEMA: &str = "api-board-live-event.schema.json";
/// The schema of an upload.
pub const API_ASSET_SCHEMA: &str = "api-asset.schema.json";
/// The schema of a board's uploads and budget.
pub const API_ASSET_LIST_SCHEMA: &str = "api-asset-list.schema.json";
/// The schema of an image property's value.
pub const IMAGE_ASSET_SCHEMA: &str = "image-asset.schema.json";
/// The schema of the frames a board's config holds in its place.
pub const IMAGE_FRAMES_SCHEMA: &str = "image-frames.schema.json";
/// The schema of a failure.
pub const API_ERROR_SCHEMA: &str = "api-error.schema.json";

/// One file of `schemas/product/`: its path relative to that directory, with `/` between
/// components, and its bytes.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct File {
    /// The path relative to `schemas/product/`.
    pub path: String,
    /// The file's bytes.
    pub bytes: Vec<u8>,
}

/// `serde_json`'s pretty form with a final newline.
pub(crate) fn pretty<T: Serialize + ?Sized>(value: &T) -> Vec<u8> {
    let mut bytes = serde_json::to_vec_pretty(value).unwrap_or_default();
    bytes.push(b'\n');
    bytes
}

fn schema<T: JsonSchema>(path: &str) -> File {
    File {
        path: path.into(),
        bytes: pretty(&schema_for!(T)),
    }
}

/// Every file of `schemas/product/`, in the order of their paths.
#[must_use]
pub fn files() -> Vec<File> {
    let mut files = vec![
        schema::<ScreenConfig>(SCREEN_CONFIG_SCHEMA),
        schema::<WidgetManifest>(WIDGET_MANIFEST_SCHEMA),
        schema::<BoardMessage>(BOARD_MESSAGE_SCHEMA),
        schema::<BackendMessage>(BACKEND_MESSAGE_SCHEMA),
        schema::<BoardList>(API_BOARD_LIST_SCHEMA),
        schema::<Board>(API_BOARD_SCHEMA),
        schema::<ScreenList>(API_SCREEN_LIST_SCHEMA),
        schema::<crate::api::Screen>(API_SCREEN_SCHEMA),
        schema::<ScreenWrite>(API_SCREEN_WRITE_SCHEMA),
        schema::<ApplyRequest>(API_APPLY_REQUEST_SCHEMA),
        schema::<ApplyResult>(API_APPLY_RESULT_SCHEMA),
        schema::<AppliedScreen>(API_APPLIED_SCREEN_SCHEMA),
        schema::<WidgetList>(API_WIDGET_LIST_SCHEMA),
        schema::<ApiError>(API_ERROR_SCHEMA),
        schema::<EmailLoginRequest>(API_EMAIL_LOGIN_REQUEST_SCHEMA),
        schema::<EmailVerifyRequest>(API_EMAIL_VERIFY_REQUEST_SCHEMA),
        schema::<LoginMethods>(API_LOGIN_METHODS_SCHEMA),
        schema::<Account>(API_ACCOUNT_SCHEMA),
        schema::<ClaimRequest>(API_CLAIM_REQUEST_SCHEMA),
        schema::<FactoryResetResult>(API_FACTORY_RESET_RESULT_SCHEMA),
        schema::<BoardTimezone>(API_BOARD_TIMEZONE_SCHEMA),
        schema::<TimezoneResult>(API_TIMEZONE_RESULT_SCHEMA),
        schema::<TimezoneList>(API_TIMEZONE_LIST_SCHEMA),
        schema::<BoardReports>(API_BOARD_REPORTS_SCHEMA),
        schema::<BoardLiveEvent>(API_BOARD_LIVE_EVENT_SCHEMA),
        schema::<Asset>(API_ASSET_SCHEMA),
        schema::<AssetList>(API_ASSET_LIST_SCHEMA),
        schema::<ImageAsset>(IMAGE_ASSET_SCHEMA),
        schema::<ImageFrames>(IMAGE_FRAMES_SCHEMA),
    ];
    let all = fixtures::all();
    let index: Vec<serde_json::Value> = all
        .iter()
        .map(|f| {
            let mut entry = serde_json::Map::new();
            entry.insert("file".into(), f.file.clone().into());
            entry.insert("schema".into(), f.schema.into());
            if let Some(message_type) = &f.message_type {
                entry.insert("message_type".into(), message_type.clone().into());
            }
            match &f.expect {
                Expect::Accept { value, encoding } => {
                    entry.insert("expect".into(), "accept".into());
                    if let Some(value) = value {
                        entry.insert("value".into(), value.clone().into());
                    }
                    if let Some(encoding) = encoding {
                        entry.insert("encoding".into(), encoding.clone().into());
                    }
                }
                Expect::Reject(kind) => {
                    entry.insert("expect".into(), "reject".into());
                    entry.insert("error".into(), (*kind).into());
                }
            }
            serde_json::Value::Object(entry)
        })
        .collect();
    files.push(File {
        path: "fixtures/index.json".into(),
        bytes: pretty(&serde_json::json!({ "fixtures": index })),
    });
    files.extend(all.into_iter().map(|f| File {
        path: format!("fixtures/{}", f.file),
        bytes: f.bytes,
    }));
    files.sort_by(|a, b| a.path.cmp(&b.path));
    files
}
