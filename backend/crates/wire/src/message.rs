//! The relay messages of milestone 2 (spec 210 AC-6, AC-7, ADR 0027): one enum per direction,
//! internally tagged by `type`, and their CBOR form.

use std::fmt;

use ciborium::Value as Cbor;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::canonical::canonical_json;
use crate::problem::{Problem, Problems};
use crate::screen::{
    Geometry, MAX_CONFIG_BYTES, MAX_MESSAGE_BYTES, Panel, ScreenConfig, WidgetRef, check_placements,
};

/// A message from a board to the backend.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum BoardMessage {
    /// The first message of a connection.
    Hello(Hello),
}

/// The board's hello: its firmware version and panel geometry.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(inline)]
pub struct Hello {
    /// The firmware's version: 1 to 64 bytes, each 0x20 to 0x7e.
    #[schemars(length(min = 1, max = 64), regex(pattern = r"^[ -~]+$"))]
    pub firmware_version: String,
    /// The panel the board drives.
    pub panel: Panel,
}

impl Hello {
    /// Checks every limit of a hello: the firmware version's length and bytes, the panel's sides.
    ///
    /// # Errors
    /// Every problem found.
    pub fn validate(&self) -> Result<(), Vec<Problem>> {
        let mut problems = Problems::default();
        let version = &self.firmware_version;
        problems.bytes("/firmware_version", version, 1, 64);
        if !version.bytes().all(|b| (0x20..=0x7e).contains(&b)) {
            problems.push(
                "/firmware_version",
                "must hold only the bytes 0x20 to 0x7e (printable ASCII)",
            );
        }
        self.panel.check("/panel", &mut problems);
        problems.finish()
    }
}

/// A message from the backend to a board.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum BackendMessage {
    /// The screen the board is to run.
    ConfigPush(ConfigPush),
}

/// A config push: the screen as the board runs it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(inline)]
pub struct ConfigPush {
    /// The screen.
    pub screen: BoardScreen,
}

/// A screen as the board runs it: each placement's config is its RFC 8785 text.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct BoardScreen {
    /// The geometry the screen is laid out for.
    pub panel: Panel,
    /// At most 16 placements, in order.
    #[schemars(length(max = 16))]
    pub placements: Vec<BoardPlacement>,
}

/// A placement as the board runs it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct BoardPlacement {
    /// The placement's identity, unique within the screen.
    #[schemars(regex(pattern = r"^[a-z0-9][a-z0-9-]{0,31}$"))]
    pub id: String,
    /// The widget it shows.
    pub widget: WidgetRef,
    /// The column of its top-left LED, 0 to 16383.
    #[schemars(range(max = 16383))]
    pub x: u16,
    /// The row of its top-left LED, 0 to 16383.
    #[schemars(range(max = 16383))]
    pub y: u16,
    /// Its width in LEDs, 1 to 4096.
    #[schemars(range(min = 1, max = 4096))]
    pub width: u16,
    /// Its height in LEDs, 1 to 4096.
    #[schemars(range(min = 1, max = 4096))]
    pub height: u16,
    /// Its order, as in the screen config.
    pub z: i16,
    /// The RFC 8785 text of its config, at most 8192 bytes: the bytes the widget reads through
    /// `config_read`.
    #[schemars(length(max = 8192))]
    pub config: String,
}

impl BoardPlacement {
    fn geometry(&self) -> Geometry<'_> {
        Geometry {
            id: &self.id,
            widget: &self.widget,
            x: self.x,
            y: self.y,
            width: self.width,
            height: self.height,
        }
    }
}

impl BoardScreen {
    /// Checks every limit of spec 210 AC-6 and AC-2 (counts, ranges, patterns, byte lengths) and the
    /// rules of AC-2 a schema cannot state (unique ids, each placement inside the panel).
    ///
    /// # Errors
    /// Every problem found.
    pub fn validate(&self) -> Result<(), Vec<Problem>> {
        let mut problems = Problems::default();
        self.panel.check("/panel", &mut problems);
        check_placements(
            &self.panel,
            self.placements.iter().map(BoardPlacement::geometry),
            &mut problems,
        );
        for (i, p) in self.placements.iter().enumerate() {
            problems.bytes(
                &format!("/placements/{i}/config"),
                &p.config,
                0,
                MAX_CONFIG_BYTES,
            );
        }
        self.check_push_size(&mut problems);
        problems.finish()
    }

    /// Adds a problem at `/placements` when the encoded config push of this screen is longer than
    /// [`MAX_MESSAGE_BYTES`] (spec 227 AC-2).
    pub(crate) fn check_push_size(&self, problems: &mut Problems) {
        let len = encode(&BackendMessage::ConfigPush(ConfigPush {
            screen: self.clone(),
        }))
        .len();
        if len > MAX_MESSAGE_BYTES {
            problems.push(
                "/placements",
                format!(
                    "the encoded config push must be at most {MAX_MESSAGE_BYTES} bytes, is {len}"
                ),
            );
        }
    }

    /// The screen of `screen` with each placement's config text given, in order.
    pub(crate) fn with_configs(screen: &ScreenConfig, configs: Vec<String>) -> Self {
        let placements = screen
            .placements
            .iter()
            .zip(configs)
            .map(|(p, config)| BoardPlacement {
                id: p.id.clone(),
                widget: p.widget.clone(),
                x: p.x,
                y: p.y,
                width: p.width,
                height: p.height,
                z: p.z,
                config,
            })
            .collect();
        Self {
            panel: screen.panel.clone(),
            placements,
        }
    }

    /// The screen as the board runs it: the same panel, the placements in the same order with the
    /// same fields, each config as its RFC 8785 text.
    ///
    /// # Errors
    /// The problems of [`ScreenConfig::validate`], when the screen config fails it.
    pub fn from_screen_config(screen: &ScreenConfig) -> Result<Self, Vec<Problem>> {
        screen.validate()?;
        let configs = screen
            .placements
            .iter()
            .enumerate()
            .map(|(i, p)| {
                canonical_json(&p.config).map_err(|message| {
                    vec![Problem::new(format!("/placements/{i}/config"), message)]
                })
            })
            .collect::<Result<Vec<_>, _>>()?;
        Ok(Self::with_configs(screen, configs))
    }
}

mod sealed {
    pub trait Sealed {}
    impl Sealed for super::BoardMessage {}
    impl Sealed for super::BackendMessage {}
}

/// A relay message: [`BoardMessage`] or [`BackendMessage`].
pub trait RelayMessage: Serialize + sealed::Sealed {}
impl RelayMessage for BoardMessage {}
impl RelayMessage for BackendMessage {}

/// The CBOR form of a relay message (ADR 0027): one map with text keys equal to the JSON names,
/// `type` first, then the fields in the order the Rust type declares them, with definite lengths,
/// every head in its shortest form, no tags and no floating-point values.
///
/// # Panics
/// Never: writing a relay message to memory cannot fail.
#[must_use]
pub fn encode<M: RelayMessage>(message: &M) -> Vec<u8> {
    let mut out = Vec::new();
    ciborium::into_writer(message, &mut out).expect("a relay message always encodes");
    out
}

/// Why bytes are not a relay message.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum DecodeError {
    /// Not one well-formed CBOR data item.
    Malformed(String),
    /// Bytes after the item: how many.
    TrailingBytes(usize),
    /// A `type` the enum lacks: its name, so a receiver can skip a family it does not know.
    UnknownType(String),
    /// A missing, unknown or mistyped field.
    Shape {
        /// The JSON Pointer of the field.
        field: String,
        /// What is wrong with it.
        message: String,
    },
    /// A value of the right type that breaks a limit or rule `validate` checks.
    Limit(Vec<Problem>),
}

impl DecodeError {
    /// The error's kind: `malformed`, `trailing-bytes`, `unknown-type`, `shape` or `limit`.
    #[must_use]
    pub fn kind(&self) -> &'static str {
        match self {
            Self::Malformed(_) => "malformed",
            Self::TrailingBytes(_) => "trailing-bytes",
            Self::UnknownType(_) => "unknown-type",
            Self::Shape { .. } => "shape",
            Self::Limit(_) => "limit",
        }
    }
}

impl fmt::Display for DecodeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Malformed(message) => write!(f, "malformed: {message}"),
            Self::TrailingBytes(n) => write!(f, "trailing-bytes: {n} bytes after the item"),
            Self::UnknownType(name) => write!(f, "unknown-type: {name:?}"),
            Self::Shape { field, message } => write!(f, "shape: {field}: {message}"),
            Self::Limit(problems) => {
                write!(f, "limit:")?;
                for p in problems {
                    write!(f, " {p};")?;
                }
                Ok(())
            }
        }
    }
}

impl std::error::Error for DecodeError {}

fn shape(field: &str, message: impl Into<String>) -> DecodeError {
    DecodeError::Shape {
        field: if field.is_empty() {
            "/".into()
        } else {
            field.into()
        },
        message: message.into(),
    }
}

/// One data item, with nothing after it.
fn item(bytes: &[u8]) -> Result<Cbor, DecodeError> {
    let mut rest = bytes;
    let value: Cbor =
        ciborium::from_reader(&mut rest).map_err(|e| DecodeError::Malformed(e.to_string()))?;
    if rest.is_empty() {
        Ok(value)
    } else {
        Err(DecodeError::TrailingBytes(rest.len()))
    }
}

/// The members of a map, taken one by one; a member left over is an unknown field.
struct Fields<'a> {
    at: String,
    members: Vec<(&'a str, &'a Cbor)>,
}

impl<'a> Fields<'a> {
    fn of(at: &str, value: &'a Cbor) -> Result<Self, DecodeError> {
        let Cbor::Map(entries) = value else {
            return Err(shape(at, "must be a map"));
        };
        let mut members: Vec<(&str, &Cbor)> = Vec::with_capacity(entries.len());
        for (key, v) in entries {
            let Cbor::Text(name) = key else {
                return Err(shape(at, "a map's keys must be text"));
            };
            if members.iter().any(|(n, _)| n == name) {
                return Err(shape(&format!("{at}/{name}"), "the member appears twice"));
            }
            members.push((name, v));
        }
        Ok(Self {
            at: at.into(),
            members,
        })
    }

    fn path(&self, name: &str) -> String {
        format!("{}/{name}", self.at)
    }

    fn take(&mut self, name: &str) -> Result<(String, &'a Cbor), DecodeError> {
        let path = self.path(name);
        match self.members.iter().position(|(n, _)| *n == name) {
            Some(i) => Ok((path, self.members.remove(i).1)),
            None => Err(shape(&path, "missing field")),
        }
    }

    fn finish(self) -> Result<(), DecodeError> {
        match self.members.first() {
            None => Ok(()),
            Some((name, _)) => Err(shape(&self.path(name), "unknown field")),
        }
    }

    fn text(&mut self, name: &str) -> Result<String, DecodeError> {
        let (at, value) = self.take(name)?;
        match value {
            Cbor::Text(text) => Ok(text.clone()),
            _ => Err(shape(&at, "must be text")),
        }
    }

    fn int<T: TryFrom<i128>>(&mut self, name: &str, what: &str) -> Result<T, DecodeError> {
        let (at, value) = self.take(name)?;
        match value {
            Cbor::Integer(i) => {
                T::try_from(i128::from(*i)).map_err(|_| shape(&at, format!("must be {what}")))
            }
            _ => Err(shape(&at, format!("must be {what}"))),
        }
    }
}

fn panel(at: &str, value: &Cbor) -> Result<Panel, DecodeError> {
    let mut f = Fields::of(at, value)?;
    let panel = Panel {
        width: f.int("width", "an integer from 0 to 65535")?,
        height: f.int("height", "an integer from 0 to 65535")?,
    };
    f.finish()?;
    Ok(panel)
}

fn widget(at: &str, value: &Cbor) -> Result<WidgetRef, DecodeError> {
    let mut f = Fields::of(at, value)?;
    let widget = WidgetRef {
        namespace: f.text("namespace")?,
        name: f.text("name")?,
        version: f.text("version")?,
    };
    f.finish()?;
    Ok(widget)
}

fn placement(at: &str, value: &Cbor) -> Result<BoardPlacement, DecodeError> {
    const U16: &str = "an integer from 0 to 65535";
    let mut f = Fields::of(at, value)?;
    let id = f.text("id")?;
    let (widget_at, widget_value) = f.take("widget")?;
    let placement = BoardPlacement {
        id,
        widget: widget(&widget_at, widget_value)?,
        x: f.int("x", U16)?,
        y: f.int("y", U16)?,
        width: f.int("width", U16)?,
        height: f.int("height", U16)?,
        z: f.int("z", "an integer from -32768 to 32767")?,
        config: f.text("config")?,
    };
    f.finish()?;
    Ok(placement)
}

fn board_screen(at: &str, value: &Cbor) -> Result<BoardScreen, DecodeError> {
    let mut f = Fields::of(at, value)?;
    let (panel_at, panel_value) = f.take("panel")?;
    let panel = panel(&panel_at, panel_value)?;
    let (list_at, list) = f.take("placements")?;
    let Cbor::Array(items) = list else {
        return Err(shape(&list_at, "must be an array"));
    };
    let placements = items
        .iter()
        .enumerate()
        .map(|(i, item)| placement(&format!("{list_at}/{i}"), item))
        .collect::<Result<Vec<_>, _>>()?;
    f.finish()?;
    Ok(BoardScreen { panel, placements })
}

/// Reads a message from a board: one CBOR data item, its members in any order, then checks the
/// limits of its variant.
///
/// # Errors
/// A [`DecodeError`] of the kind spec 210 AC-6 names.
pub fn decode_board_message(bytes: &[u8]) -> Result<BoardMessage, DecodeError> {
    let value = item(bytes)?;
    let mut f = Fields::of("", &value)?;
    let name = f.text("type")?;
    match name.as_str() {
        "hello" => {
            let firmware_version = f.text("firmware_version")?;
            let (panel_at, panel_value) = f.take("panel")?;
            let hello = Hello {
                firmware_version,
                panel: panel(&panel_at, panel_value)?,
            };
            f.finish()?;
            hello.validate().map_err(DecodeError::Limit)?;
            Ok(BoardMessage::Hello(hello))
        }
        _ => Err(DecodeError::UnknownType(name)),
    }
}

/// Reads a message from the backend: one CBOR data item, its members in any order, then checks the
/// limits of its variant.
///
/// # Errors
/// A [`DecodeError`] of the kind spec 210 AC-6 names.
pub fn decode_backend_message(bytes: &[u8]) -> Result<BackendMessage, DecodeError> {
    let value = item(bytes)?;
    let mut f = Fields::of("", &value)?;
    let name = f.text("type")?;
    match name.as_str() {
        "config_push" => {
            let (screen_at, screen_value) = f.take("screen")?;
            let screen = board_screen(&screen_at, screen_value)?;
            f.finish()?;
            screen.validate().map_err(|problems| {
                DecodeError::Limit(
                    problems
                        .into_iter()
                        .map(|p| Problem::new(format!("/screen{}", p.pointer), p.message))
                        .collect(),
                )
            })?;
            Ok(BackendMessage::ConfigPush(ConfigPush { screen }))
        }
        _ => Err(DecodeError::UnknownType(name)),
    }
}
