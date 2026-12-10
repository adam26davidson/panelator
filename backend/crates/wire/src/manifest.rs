//! The widget manifest of product spec 10 (spec 210 AC-3).

use std::collections::HashSet;

use schemars::JsonSchema;
use serde::{Deserialize, Deserializer, Serialize, de::Error as _};
use serde_json::{Map, Value};

use crate::Problem;
use crate::problem::{ID_PATTERN, Problems, is_id};
use crate::screen::{MAX_LAYER_SIDE, check_name, check_version};
use crate::version::{ABI_PATTERN, is_abi};

/// The most feeds, and the most events, a manifest declares.
pub const MAX_DECLARATIONS: usize = 16;

/// A size in LEDs, each side 1 to 4096.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Size {
    /// Width in LEDs, 1 to 4096.
    #[schemars(range(min = 1, max = 4096))]
    pub width: u16,
    /// Height in LEDs, 1 to 4096.
    #[schemars(range(min = 1, max = 4096))]
    pub height: u16,
}

/// The sizes a widget can be placed at.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct SizeConstraints {
    /// The smallest size.
    pub min: Size,
    /// The largest size.
    pub max: Size,
    /// The size a new placement gets.
    pub default: Size,
    /// Whether a placement may have another size than `default`.
    pub resizable: bool,
}

/// A data feed the widget declares.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct FeedDeclaration {
    /// The feed's name.
    #[schemars(regex(pattern = r"^[a-z0-9][a-z0-9-]{0,31}$"))]
    pub name: String,
}

/// An event the widget emits.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct EventDeclaration {
    /// The event's name.
    #[schemars(regex(pattern = r"^[a-z0-9][a-z0-9-]{0,31}$"))]
    pub name: String,
}

/// A widget's manifest (product spec 10).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct WidgetManifest {
    /// The widget's namespace.
    #[schemars(regex(pattern = r"^[a-z0-9][a-z0-9-]{0,38}$"))]
    pub namespace: String,
    /// The widget's name within its namespace.
    #[schemars(regex(pattern = r"^[a-z0-9][a-z0-9-]{0,38}$"))]
    pub name: String,
    /// The widget's version.
    #[schemars(
        length(max = 64),
        regex(pattern = r"^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?$")
    )]
    pub version: String,
    /// The licence's SPDX expression, 1 to 64 bytes.
    #[schemars(length(min = 1, max = 64))]
    pub license: String,
    /// The ABI version the widget is built for, as spec 107 AC-2 writes it (`0.1`).
    #[schemars(regex(pattern = r"^(0|[1-9][0-9]{0,4})\.(0|[1-9][0-9]{0,4})$"))]
    pub abi: String,
    /// The sizes it can be placed at.
    pub size: SizeConstraints,
    /// Updates per second, 0 to 60: 0 for "on data change only".
    #[schemars(range(max = 60))]
    pub update_hz: u8,
    /// The data feeds it declares, at most 16.
    #[schemars(length(max = 16))]
    pub feeds: Vec<FeedDeclaration>,
    /// The events it emits, at most 16; empty when it emits none.
    #[schemars(length(max = 16))]
    pub events: Vec<EventDeclaration>,
    /// The key-value storage it uses, in bytes.
    pub storage_bytes: u32,
    /// The JSON Schema of its config.
    pub config_schema: Map<String, Value>,
    /// Reserved for custom config UI (product spec 7.4): absent or `null` in v0.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "reserved"
    )]
    #[schemars(with = "Option<()>")]
    pub config_ui: Option<()>,
}

/// `config_ui` is absent or `null`; any other value is refused, naming the field.
fn reserved<'de, D: Deserializer<'de>>(deserializer: D) -> Result<Option<()>, D::Error> {
    match Option::<Value>::deserialize(deserializer)? {
        None => Ok(None),
        Some(_) => Err(D::Error::custom(
            "config_ui is reserved for custom config UI and must be absent or null in v0",
        )),
    }
}

fn check_size(at: &str, size: Size, problems: &mut Problems) {
    let max = i64::from(MAX_LAYER_SIDE);
    problems.range(&format!("{at}/width"), i64::from(size.width), 1, max);
    problems.range(&format!("{at}/height"), i64::from(size.height), 1, max);
}

fn check_names<'a>(
    at: &str,
    names: impl ExactSizeIterator<Item = &'a str>,
    problems: &mut Problems,
) {
    problems.items(at, names.len(), MAX_DECLARATIONS);
    let mut seen = HashSet::new();
    for (i, name) in names.enumerate() {
        let pointer = format!("{at}/{i}/name");
        problems.pattern(&pointer, name, ID_PATTERN, is_id);
        if !seen.insert(name) {
            problems.push(
                pointer,
                format!("names must be unique: {name:?} is declared before"),
            );
        }
    }
}

impl WidgetManifest {
    /// Checks every limit of spec 210 AC-3 and AC-4 and the rules a schema cannot state: unique
    /// feed names and event names, `min <= default <= max` in each dimension, and the three sizes
    /// equal for a widget that is not resizable.
    ///
    /// # Errors
    /// Every problem found.
    pub fn validate(&self) -> Result<(), Vec<Problem>> {
        let mut problems = Problems::default();
        check_name("/namespace", &self.namespace, &mut problems);
        check_name("/name", &self.name, &mut problems);
        check_version("/version", &self.version, &mut problems);
        problems.bytes("/license", &self.license, 1, 64);
        problems.pattern("/abi", &self.abi, ABI_PATTERN, is_abi);
        let size = &self.size;
        check_size("/size/min", size.min, &mut problems);
        check_size("/size/max", size.max, &mut problems);
        check_size("/size/default", size.default, &mut problems);
        for (field, min, default, max) in [
            ("width", size.min.width, size.default.width, size.max.width),
            (
                "height",
                size.min.height,
                size.default.height,
                size.max.height,
            ),
        ] {
            if min > max {
                problems.push(
                    format!("/size/min/{field}"),
                    format!("min.{field} {min} must be at most max.{field} {max}"),
                );
            }
            if default < min {
                problems.push(
                    format!("/size/default/{field}"),
                    format!("default.{field} {default} must be at least min.{field} {min}"),
                );
            }
            if default > max {
                problems.push(
                    format!("/size/default/{field}"),
                    format!("default.{field} {default} must be at most max.{field} {max}"),
                );
            }
        }
        if !size.resizable && (size.min != size.default || size.max != size.default) {
            problems.push(
                "/size",
                "a widget that is not resizable has min, default and max equal",
            );
        }
        problems.range("/update_hz", i64::from(self.update_hz), 0, 60);
        check_names(
            "/feeds",
            self.feeds.iter().map(|f| f.name.as_str()),
            &mut problems,
        );
        check_names(
            "/events",
            self.events.iter().map(|e| e.name.as_str()),
            &mut problems,
        );
        problems.finish()
    }
}
