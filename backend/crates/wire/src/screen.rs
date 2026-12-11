//! The screen config (spec 210 AC-2): the JSON value the web app edits and the backend stores, and a
//! placement's size against its widget's manifest (AC-5).

use std::collections::HashSet;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::canonical::canonical_json;
use crate::manifest::WidgetManifest;
use crate::message::BoardScreen;
use crate::problem::{ID_PATTERN, NAME_PATTERN, Problem, Problems, is_id, is_name};
use crate::version::{VERSION_MAX_BYTES, VERSION_PATTERN, is_version};

/// The most placements a screen holds: the widget host's `WH_MAX_PLACEMENTS` in
/// `firmware/components/wasm/include/wh_host.h`, held equal by the `board_limits` test (spec 227,
/// ADR 0029).
pub const MAX_PLACEMENTS: usize = 16;
/// The largest encoded relay message a board receives, in bytes: the top of the range of
/// `PANELATOR_RELAY_MAX_DOWN` in `firmware/main/Kconfig.projbuild`, held equal by the
/// `board_limits` test (spec 227, ADR 0029).
pub const MAX_MESSAGE_BYTES: usize = 65536;
/// The longest RFC 8785 form of a placement's config, in bytes.
pub const MAX_CONFIG_BYTES: usize = 8192;
/// The longest side of a panel, in LEDs (ADR 0018).
pub const MAX_PANEL_SIDE: u16 = 16384;
/// The longest side of a layer, in LEDs (ADR 0018).
pub const MAX_LAYER_SIDE: u16 = 4096;

/// A panel's geometry in LEDs.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Panel {
    /// Width in LEDs, 1 to 16384.
    #[schemars(range(min = 1, max = 16384))]
    pub width: u16,
    /// Height in LEDs, 1 to 16384.
    #[schemars(range(min = 1, max = 16384))]
    pub height: u16,
}

impl Panel {
    pub(crate) fn check(&self, at: &str, problems: &mut Problems) {
        let max = i64::from(MAX_PANEL_SIDE);
        problems.range(&format!("{at}/width"), i64::from(self.width), 1, max);
        problems.range(&format!("{at}/height"), i64::from(self.height), 1, max);
    }
}

/// Which widget a placement shows: its namespace, name and version.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct WidgetRef {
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
}

impl WidgetRef {
    pub(crate) fn check(&self, at: &str, problems: &mut Problems) {
        check_name(&format!("{at}/namespace"), &self.namespace, problems);
        check_name(&format!("{at}/name"), &self.name, problems);
        check_version(&format!("{at}/version"), &self.version, problems);
    }
}

pub(crate) fn check_name(at: &str, text: &str, problems: &mut Problems) {
    problems.pattern(at, text, NAME_PATTERN, is_name);
}

pub(crate) fn check_id(at: &str, text: &str, problems: &mut Problems) {
    problems.pattern(at, text, ID_PATTERN, is_id);
}

pub(crate) fn check_version(at: &str, text: &str, problems: &mut Problems) {
    if text.len() > VERSION_MAX_BYTES {
        problems.bytes(at, text, 0, VERSION_MAX_BYTES);
    } else if !is_version(text) {
        problems.push(
            at,
            format!("must be a version matching {VERSION_PATTERN}, is {text:?}"),
        );
    }
}

/// One widget on a screen, at LED granularity.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Placement {
    /// The placement's identity across edits, unique within the screen.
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
    /// Its order: a higher `z` draws over a lower one, equal `z` in array order (later over earlier).
    pub z: i16,
    /// The placement's config values.
    pub config: Map<String, Value>,
}

/// Checks a placement's fields other than its config, shared by the screen config and the board
/// screen.
pub(crate) struct Geometry<'a> {
    pub id: &'a str,
    pub widget: &'a WidgetRef,
    pub x: u16,
    pub y: u16,
    pub width: u16,
    pub height: u16,
}

pub(crate) fn check_placements<'a>(
    panel: &Panel,
    placements: impl ExactSizeIterator<Item = Geometry<'a>>,
    problems: &mut Problems,
) {
    problems.items("/placements", placements.len(), MAX_PLACEMENTS);
    let mut ids = HashSet::new();
    for (i, p) in placements.enumerate() {
        let at = format!("/placements/{i}");
        check_id(&format!("{at}/id"), p.id, problems);
        if !ids.insert(p.id) {
            problems.push(
                format!("{at}/id"),
                format!(
                    "placement ids must be unique within the screen: {:?} is used before",
                    p.id
                ),
            );
        }
        p.widget.check(&format!("{at}/widget"), problems);
        problems.range(&format!("{at}/x"), i64::from(p.x), 0, 16383);
        problems.range(&format!("{at}/y"), i64::from(p.y), 0, 16383);
        let side = i64::from(MAX_LAYER_SIDE);
        problems.range(&format!("{at}/width"), i64::from(p.width), 1, side);
        problems.range(&format!("{at}/height"), i64::from(p.height), 1, side);
        if u32::from(p.x) + u32::from(p.width) > u32::from(panel.width) {
            problems.push(
                at.clone(),
                format!(
                    "the placement must lie inside the panel: x + width = {} is more than the panel's width {}",
                    u32::from(p.x) + u32::from(p.width),
                    panel.width
                ),
            );
        }
        if u32::from(p.y) + u32::from(p.height) > u32::from(panel.height) {
            problems.push(
                at,
                format!(
                    "the placement must lie inside the panel: y + height = {} is more than the panel's height {}",
                    u32::from(p.y) + u32::from(p.height),
                    panel.height
                ),
            );
        }
    }
}

impl Placement {
    pub(crate) fn geometry(&self) -> Geometry<'_> {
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

/// A screen: the panel it is laid out for and its placements, in order.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ScreenConfig {
    /// The geometry the screen is laid out for.
    pub panel: Panel,
    /// At most 16 placements, in order.
    #[schemars(length(max = 16))]
    pub placements: Vec<Placement>,
}

impl ScreenConfig {
    /// Checks every limit of spec 210 AC-2 and the rules a schema cannot state: unique placement
    /// ids, each placement inside the panel, each config's RFC 8785 form at most 8192 bytes.
    /// The screen's encoded config push is also at most [`MAX_MESSAGE_BYTES`] (spec 227 AC-2).
    ///
    /// # Errors
    /// Every problem found.
    pub fn validate(&self) -> Result<(), Vec<Problem>> {
        let mut problems = Problems::default();
        self.panel.check("/panel", &mut problems);
        check_placements(
            &self.panel,
            self.placements.iter().map(Placement::geometry),
            &mut problems,
        );
        let mut configs = Vec::with_capacity(self.placements.len());
        for (i, p) in self.placements.iter().enumerate() {
            let at = format!("/placements/{i}/config");
            match canonical_json(&p.config) {
                Ok(text) => {
                    if text.len() > MAX_CONFIG_BYTES {
                        problems.push(
                            at,
                            format!(
                                "the config's RFC 8785 form must be at most {MAX_CONFIG_BYTES} bytes, is {}",
                                text.len()
                            ),
                        );
                    }
                    configs.push(text);
                }
                Err(message) => problems.push(at, message),
            }
        }
        if configs.len() == self.placements.len() {
            let board = BoardScreen::with_configs(self, configs);
            board.check_push_size(&mut problems);
        }
        problems.finish()
    }
}

/// Checks a placement's size against the manifest of the widget it references (spec 210 AC-5):
/// within `min` and `max` in each dimension and, for a widget that is not resizable, equal to
/// `default`. It does not compare the reference with the manifest; finding the manifest is the
/// caller's.
///
/// # Errors
/// A problem naming the placement's `width` or `height` and the bound, for each that fails.
pub fn check_placement_size(
    placement: &Placement,
    manifest: &WidgetManifest,
) -> Result<(), Vec<Problem>> {
    let mut problems = Problems::default();
    let size = &manifest.size;
    for (field, value, min, max, default) in [
        (
            "width",
            placement.width,
            size.min.width,
            size.max.width,
            size.default.width,
        ),
        (
            "height",
            placement.height,
            size.min.height,
            size.max.height,
            size.default.height,
        ),
    ] {
        if value < min {
            problems.push(
                format!("/{field}"),
                format!("must be at least the manifest's min.{field} {min}, is {value}"),
            );
        } else if value > max {
            problems.push(
                format!("/{field}"),
                format!("must be at most the manifest's max.{field} {max}, is {value}"),
            );
        } else if !size.resizable && value != default {
            problems.push(
                format!("/{field}"),
                format!("the widget is not resizable: must equal the manifest's default.{field} {default}, is {value}"),
            );
        }
    }
    problems.finish()
}
