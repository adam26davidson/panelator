//! The bodies of the backend's HTTP API (spec 217 AC-13 to AC-18), by the rules of spec 210 AC-1:
//! `snake_case`, unknown fields refused, a JSON Schema each. The crate gains no dependency, so ids
//! are strings holding a UUID in its hyphenated lower-case form and times are strings holding
//! RFC 3339 in UTC; the server converts.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::{
    LogLevel, Panel, Problem, ScreenConfig, WidgetErrorKind, WidgetManifest, timezone_problems,
};

/// `GET /api/v0/boards`: every board, ordered by name.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct BoardList {
    /// The boards, ordered by name.
    pub boards: Vec<Board>,
}

/// A board as its latest hello describes it, and its applied screen.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Board {
    /// The board's id, a UUID.
    pub id: String,
    /// The name the account gave the board when it claimed it (spec 232 AC-9).
    pub name: String,
    /// The firmware version of its latest hello.
    pub firmware_version: String,
    /// The panel of its latest hello.
    pub panel: Panel,
    /// Whether a connection that completed its hello is open now.
    pub connected: bool,
    /// When its latest hello arrived, RFC 3339 in UTC.
    pub last_hello_at: String,
    /// Its applied screen, null when none was ever applied.
    pub applied: Option<BoardApplied>,
}

/// Which screen a board was last given, and when.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct BoardApplied {
    /// The applied screen's id, null when that screen was deleted since.
    pub screen_id: Option<String>,
    /// When it was applied, RFC 3339 in UTC.
    pub applied_at: String,
}

/// `GET /api/v0/boards/{board}/screens`: a board's screens, ordered by name.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ScreenList {
    /// The screens, ordered by name.
    pub screens: Vec<ScreenSummary>,
}

/// A screen without its config.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ScreenSummary {
    /// The screen's id, a UUID.
    pub id: String,
    /// Its name, unique within the board.
    pub name: String,
    /// Its revision: 1 when created, one more on every write.
    #[schemars(range(min = 1))]
    pub revision: u32,
    /// When it was last written, RFC 3339 in UTC.
    pub updated_at: String,
    /// Whether it is the board's applied screen.
    pub applied: bool,
}

/// A screen: a saved draft of a board's layout.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Screen {
    /// The screen's id, a UUID.
    pub id: String,
    /// The id of the board it belongs to.
    pub board_id: String,
    /// Its name: 1 to 64 characters, none a control character, unique within the board.
    pub name: String,
    /// Its revision: 1 when created, one more on every write.
    #[schemars(range(min = 1))]
    pub revision: u32,
    /// Its config.
    pub config: ScreenConfig,
    /// When it was created, RFC 3339 in UTC.
    pub created_at: String,
    /// When it was last written, RFC 3339 in UTC.
    pub updated_at: String,
}

/// The body of a screen's creation (`POST`, no `revision`) or replacement (`PUT`, with the
/// `revision` the writer read).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ScreenWrite {
    /// The screen's name: 1 to 64 characters, none a control character.
    pub name: String,
    /// The screen's config.
    pub config: ScreenConfig,
    /// The revision the writer read; required by `PUT`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 1))]
    pub revision: Option<u32>,
}

/// The body of an apply: the revision of the screen the caller means.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ApplyRequest {
    /// The screen's revision.
    #[schemars(range(min = 1))]
    pub revision: u32,
}

/// The answer to an apply.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ApplyResult {
    /// When it was applied, RFC 3339 in UTC.
    pub applied_at: String,
    /// Whether the push was handed to an open connection; false when the board is not connected,
    /// in which case it receives the screen when it next connects.
    pub pushed: bool,
}

/// `GET /api/v0/boards/{board}/applied`: the config the board was sent.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct AppliedScreen {
    /// The applied screen's id, null when that screen was deleted since.
    pub screen_id: Option<String>,
    /// When it was applied, RFC 3339 in UTC.
    pub applied_at: String,
    /// The config as it was applied.
    pub config: ScreenConfig,
}

/// `GET /api/v0/widgets`: the catalogue, ordered by namespace, name and version.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct WidgetList {
    /// The manifests.
    pub widgets: Vec<WidgetManifest>,
}

/// An upload (spec 349 AC-20).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Asset {
    /// The asset's id, a UUID.
    pub id: String,
    /// The name its owner gave it, 1 to 64 characters.
    pub name: String,
    /// The width of the picture, after a JPEG's orientation.
    #[schemars(range(min = 1, max = 8192))]
    pub width: u16,
    /// The height of the picture.
    #[schemars(range(min = 1, max = 8192))]
    pub height: u16,
    /// How many frames it has: 1 for a still image.
    #[schemars(range(min = 1, max = 512))]
    pub frames: u16,
    /// Empty for one frame; otherwise frame `i` shows for `delays_ms[i mod length]` milliseconds.
    #[schemars(length(max = 512), inner(range(min = 20, max = 60000)))]
    pub delays_ms: Vec<u16>,
    /// When it was uploaded, RFC 3339 in UTC.
    pub created_at: String,
    /// Whether the applied screen names it.
    pub applied: bool,
}

/// `GET /api/v0/boards/{board}/assets`: the board's uploads and its budget.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct AssetList {
    /// The assets, by name, then by creation.
    pub assets: Vec<Asset>,
    /// The board's budget.
    pub budget: AssetBudget,
}

/// The limits of a board's frames and how much of them is used.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct AssetBudget {
    /// The most bytes of one asset's frames.
    pub asset_bytes: u32,
    /// The most bytes of a board's applied frames together.
    pub board_bytes: u32,
    /// The bytes of the applied frames now.
    pub used_bytes: u32,
}

/// `POST /api/v0/auth/email`: the address a sign-in link is asked for (spec 231 AC-5).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct EmailLoginRequest {
    /// The address, at most 254 bytes; trimmed and lower-cased by the backend.
    pub email: String,
}

/// `POST /api/v0/auth/email/verify`: the token of a mailed link (spec 231 AC-7).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct EmailVerifyRequest {
    /// The token from the link's fragment.
    pub token: String,
}

/// `GET /api/v0/auth/methods`: which login methods the backend offers (spec 231 AC-13).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct LoginMethods {
    /// Email links; always true.
    pub email: bool,
    /// Google login is on.
    pub google: bool,
    /// GitHub login is on.
    pub github: bool,
}

/// How an account can sign in (spec 231 AC-13).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum LoginKind {
    /// A mailed link.
    Email,
    /// Google.
    Google,
    /// GitHub.
    Github,
}

/// The signed-in account (spec 231 AC-13).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Account {
    /// The account's id, a UUID.
    pub id: String,
    /// Its address, lower-cased.
    pub email: String,
    /// When it was created, RFC 3339 in UTC.
    pub created_at: String,
    /// `email` and the providers it has an identity for, in that order.
    pub logins: Vec<LoginKind>,
}

/// `POST /api/v0/boards/claim`: the code a board shows and the name the account gives it (spec 232
/// AC-8).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ClaimRequest {
    /// The code as typed: spaces and `-` are ignored, case is ignored, `O` reads as `0`, `I` and
    /// `L` as `1`; what is left must be 8 symbols of the Crockford alphabet.
    pub code: String,
    /// The board's name: 1 to 32 bytes, each 0x20 to 0x7e, the first and last not a space.
    #[schemars(
        length(min = 1, max = 32),
        regex(pattern = r"^[!-~]([ -~]{0,30}[!-~])?$")
    )]
    pub name: String,
}

/// The answer to `POST /api/v0/boards/{board}/factory-reset` (spec 232 AC-10).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct FactoryResetResult {
    /// True when the reset was handed to an open connection; false when the board gets it on its
    /// next connection.
    pub sent: bool,
}

/// A board's timezone, as `GET` answers and `PUT` takes it (spec 233 AC-6, AC-7).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct BoardTimezone {
    /// An IANA zone name of the backend's tz database: 1 to 64 bytes of `[A-Za-z0-9/_+-]`.
    #[schemars(length(min = 1, max = 64), regex(pattern = r"^[A-Za-z0-9/_+-]+$"))]
    pub timezone: String,
}

impl BoardTimezone {
    /// Checks the zone name's limits (not that the tz database has it).
    ///
    /// # Errors
    /// Every problem found.
    pub fn validate(&self) -> Result<(), Vec<Problem>> {
        let problems = timezone_problems("/timezone", &self.timezone);
        if problems.is_empty() {
            Ok(())
        } else {
            Err(problems)
        }
    }
}

/// The answer to `PUT /api/v0/boards/{board}/timezone` (spec 233 AC-7).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct TimezoneResult {
    /// The timezone now set.
    pub timezone: String,
    /// True when `time` was handed to an open connection; false when the board gets it when it
    /// next connects.
    pub sent: bool,
}

/// `GET /api/v0/timezones`: every zone name the backend accepts, in byte order.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct TimezoneList {
    /// The zones.
    pub zones: Vec<TimezoneZone>,
}

/// An integer from -86400 to 86400 without the `int32` format, which JSON Schema validators refuse.
fn utc_offset_schema(_: &mut schemars::SchemaGenerator) -> schemars::Schema {
    schemars::json_schema!({
        "description": "The offset from UTC in seconds, east positive.",
        "type": "integer",
        "minimum": -86400,
        "maximum": 86400
    })
}

/// A zone and its offset from UTC at the time of the request.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct TimezoneZone {
    /// The zone name.
    pub name: String,
    /// The offset from UTC in seconds, east positive.
    #[schemars(schema_with = "utc_offset_schema")]
    pub utc_offset_s: i32,
}

/// `GET /api/v0/boards/{board}/reports`: what a board's widgets reported (spec 348 AC-7). Kept in
/// the backend's memory only.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct BoardReports {
    /// The widgets that are not running, ordered by placement id in byte order.
    pub errors: Vec<WidgetErrorReport>,
    /// The recent log lines, oldest first.
    pub logs: Vec<WidgetLogLine>,
}

/// A widget of a board that has failed, until the next apply.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct WidgetErrorReport {
    /// The placement's id.
    pub placement: String,
    /// What failed.
    pub error: WidgetErrorKind,
    /// The firmware's own word for the cause, empty when there is none.
    pub detail: String,
    /// When the backend received it, RFC 3339 in UTC.
    pub reported_at: String,
}

/// One log line of a board's widget.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct WidgetLogLine {
    /// The placement's id.
    pub placement: String,
    /// The line's level.
    pub level: LogLevel,
    /// The line.
    pub text: String,
    /// When the backend received it, RFC 3339 in UTC.
    pub received_at: String,
}

/// The data of one event of `GET /api/v0/boards/{board}/live` (spec 348 AC-8, ADR 0034).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub enum BoardLiveEvent {
    /// The whole state: first on every stream, and in place of what a slow client missed.
    Reports {
        /// What the board's widgets reported.
        reports: BoardReports,
    },
    /// Lines just added.
    WidgetLogs {
        /// The lines, oldest first.
        lines: Vec<WidgetLogLine>,
    },
    /// The board's errors changed.
    WidgetErrors {
        /// All of the board's errors now, ordered by placement id in byte order.
        errors: Vec<WidgetErrorReport>,
    },
}

/// The body of every failure.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ApiError {
    /// The code: `bad_request`, `forbidden_origin`, `not_found`, `method_not_allowed`, `stale`,
    /// `name_taken`, `too_many`, `payload_too_large`, `unsupported_media_type`, `invalid`,
    /// `unavailable`, `unauthenticated`, `invalid_token`, `too_many_requests`, `library_full`,
    /// `in_use` or `busy`.
    pub error: String,
    /// What went wrong, for a person.
    pub message: String,
    /// Every problem found, for `invalid`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub problems: Option<Vec<Problem>>,
    /// The current revision, for `stale`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub revision: Option<u32>,
}

impl ApiError {
    /// A failure with no problems and no revision.
    pub fn new(error: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            error: error.into(),
            message: message.into(),
            problems: None,
            revision: None,
        }
    }
}
