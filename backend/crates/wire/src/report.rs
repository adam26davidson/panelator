//! The reports a board sends about a running screen (spec 348 AC-1): a batch of a placement's log
//! lines and a widget error. No problem found here quotes a line's text or an error's detail: a
//! problem may be logged, and those are the widget's own words.

use ciborium::Value as Cbor;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::message::{BoardMessage, DecodeError, Fields, shape};
use crate::problem::{ID_PATTERN, Problem, Problems, is_id};

/// The most lines one `widget_logs` carries.
pub const MAX_LOG_LINES: usize = 16;
/// The longest text of a log line, in bytes of UTF-8.
pub const MAX_LOG_TEXT_BYTES: usize = 256;
/// The longest detail of a widget error, in bytes.
pub const MAX_ERROR_DETAIL_BYTES: usize = 64;

const DIGEST_PATTERN: &str = "^[0-9a-f]{64}$";

fn is_digest(text: &str) -> bool {
    text.len() == 64 && text.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// How much a log line matters.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum LogLevel {
    /// For the widget's author.
    Debug,
    /// What happened.
    Info,
    /// Something is not as it should be.
    Warn,
    /// Something failed.
    Error,
}

impl LogLevel {
    fn from_name(name: &str) -> Option<Self> {
        match name {
            "debug" => Some(Self::Debug),
            "info" => Some(Self::Info),
            "warn" => Some(Self::Warn),
            "error" => Some(Self::Error),
            _ => None,
        }
    }
}

/// Why a widget is not running.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum WidgetErrorKind {
    /// It used more time than its budget and was stopped, after repeated overruns or in its start.
    Overruns,
    /// Its code trapped.
    Trap,
    /// Its module could not be loaded or started.
    Load,
    /// The board's firmware does not hold that widget and version.
    Missing,
}

impl WidgetErrorKind {
    fn from_name(name: &str) -> Option<Self> {
        match name {
            "overruns" => Some(Self::Overruns),
            "trap" => Some(Self::Trap),
            "load" => Some(Self::Load),
            "missing" => Some(Self::Missing),
            _ => None,
        }
    }
}

/// One line a widget wrote.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(inline)]
pub struct LogLine {
    /// The placement's id.
    #[schemars(regex(pattern = r"^[a-z0-9][a-z0-9-]{0,31}$"))]
    pub placement: String,
    /// The line's level.
    pub level: LogLevel,
    /// The line: 0 to 256 bytes of UTF-8.
    #[schemars(length(max = 256))]
    pub text: String,
}

/// A batch of log lines of the screen a board runs.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(inline)]
pub struct WidgetLogs {
    /// The SHA-256 of the config push frame of the running screen, 64 lower-case hex digits.
    #[schemars(regex(pattern = r"^[0-9a-f]{64}$"))]
    pub screen: String,
    /// 1 to 16 lines, oldest first.
    #[schemars(length(min = 1, max = 16))]
    pub lines: Vec<LogLine>,
}

/// A widget of the screen a board runs has failed.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(inline)]
pub struct WidgetError {
    /// The SHA-256 of the config push frame of the running screen, 64 lower-case hex digits.
    #[schemars(regex(pattern = r"^[0-9a-f]{64}$"))]
    pub screen: String,
    /// The placement's id.
    #[schemars(regex(pattern = r"^[a-z0-9][a-z0-9-]{0,31}$"))]
    pub placement: String,
    /// What failed.
    pub error: WidgetErrorKind,
    /// The firmware's own word for the cause, empty when there is none: 0 to 64 bytes, each 0x20
    /// to 0x7e.
    #[schemars(length(max = 64), regex(pattern = r"^[ -~]*$"))]
    pub detail: String,
}

fn check_report(pointer: &str, screen: &str, problems: &mut Problems) {
    problems.pattern(pointer, screen, DIGEST_PATTERN, is_digest);
}

impl WidgetLogs {
    /// Checks every limit of a `widget_logs`.
    ///
    /// # Errors
    /// Every problem found.
    pub fn validate(&self) -> Result<(), Vec<Problem>> {
        let mut problems = Problems::default();
        check_report("/screen", &self.screen, &mut problems);
        if self.lines.is_empty() {
            problems.push("/lines", "must have at least 1 item");
        }
        problems.items("/lines", self.lines.len(), MAX_LOG_LINES);
        for (i, line) in self.lines.iter().enumerate() {
            problems.pattern(
                &format!("/lines/{i}/placement"),
                &line.placement,
                ID_PATTERN,
                is_id,
            );
            problems.bytes(
                &format!("/lines/{i}/text"),
                &line.text,
                0,
                MAX_LOG_TEXT_BYTES,
            );
        }
        problems.finish()
    }
}

impl WidgetError {
    /// Checks every limit of a `widget_error`.
    ///
    /// # Errors
    /// Every problem found.
    pub fn validate(&self) -> Result<(), Vec<Problem>> {
        let mut problems = Problems::default();
        check_report("/screen", &self.screen, &mut problems);
        problems.pattern("/placement", &self.placement, ID_PATTERN, is_id);
        problems.bytes("/detail", &self.detail, 0, MAX_ERROR_DETAIL_BYTES);
        if !self.detail.bytes().all(|b| (0x20..=0x7e).contains(&b)) {
            problems.push("/detail", "must hold only the bytes 0x20 to 0x7e");
        }
        problems.finish()
    }
}

/// Reads the members of a `widget_logs`: every member's shape first, then the limits.
pub(crate) fn decode_widget_logs(mut f: Fields<'_>) -> Result<BoardMessage, DecodeError> {
    let screen = f.text("screen")?;
    let (list_at, list) = f.take("lines")?;
    let Cbor::Array(items) = list else {
        return Err(shape(&list_at, "must be an array"));
    };
    let mut unknown = Vec::new();
    let mut lines = Vec::with_capacity(items.len());
    for (i, item) in items.iter().enumerate() {
        let at = format!("{list_at}/{i}");
        let mut line = Fields::of(&at, item)?;
        let placement = line.text("placement")?;
        let level = line.text("level")?;
        let text = line.text("text")?;
        line.finish()?;
        let level = LogLevel::from_name(&level).unwrap_or_else(|| {
            unknown.push(Problem::new(
                format!("{at}/level"),
                "must be debug, info, warn or error",
            ));
            LogLevel::Debug
        });
        lines.push(LogLine {
            placement,
            level,
            text,
        });
    }
    f.finish()?;
    let logs = WidgetLogs { screen, lines };
    limits(logs.validate(), unknown)?;
    Ok(BoardMessage::WidgetLogs(logs))
}

/// Reads the members of a `widget_error`: every member's shape first, then the limits.
pub(crate) fn decode_widget_error(mut f: Fields<'_>) -> Result<BoardMessage, DecodeError> {
    let screen = f.text("screen")?;
    let placement = f.text("placement")?;
    let name = f.text("error")?;
    let detail = f.text("detail")?;
    f.finish()?;
    let mut unknown = Vec::new();
    let error = WidgetErrorKind::from_name(&name).unwrap_or_else(|| {
        unknown.push(Problem::new(
            "/error",
            "must be overruns, trap, load or missing",
        ));
        WidgetErrorKind::Trap
    });
    let report = WidgetError {
        screen,
        placement,
        error,
        detail,
    };
    limits(report.validate(), unknown)?;
    Ok(BoardMessage::WidgetError(report))
}

fn limits(found: Result<(), Vec<Problem>>, mut problems: Vec<Problem>) -> Result<(), DecodeError> {
    problems.extend(found.err().unwrap_or_default());
    if problems.is_empty() {
        Ok(())
    } else {
        Err(DecodeError::Limit(problems))
    }
}
