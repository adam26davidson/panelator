//! Image assets (spec 349, ADR 0036): the limits, the reference a stored config holds
//! ([`ImageAsset`]) and the value a board's config holds in its place ([`ImageFrames`]).

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::problem::{Problem, Problems, short_name};

/// One asset's frames: `width * height * 3 * frames`, at most this many bytes (spec 349 AC-1).
pub const MAX_ASSET_BYTES: usize = 3_000_000;
/// A board's budget: its applied frames together.
pub const BOARD_ASSET_BYTES: usize = 3_500_000;
/// Frames of one asset.
pub const MAX_ASSET_FRAMES: usize = 512;
/// Distinct frames a screen names.
pub const MAX_SCREEN_ASSETS: usize = 32;
/// Entries in a hello, names in a drop.
pub const MAX_HELD_ASSETS: usize = 64;
/// Bytes of one chunk.
pub const ASSET_CHUNK_BYTES: usize = 16384;
/// The longest frame delay, in milliseconds.
pub const MAX_DELAY_MS: u32 = 60_000;
/// The shortest frame delay, in milliseconds.
pub const MIN_DELAY_MS: u32 = 20;

/// How a picture fills a placement.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Fit {
    /// The whole picture, centred, the rest black.
    #[default]
    Contain,
    /// The centred part of the picture that fills the placement.
    Cover,
    /// The picture scaled to the placement's shape.
    Stretch,
}

impl Fit {
    /// The word used in JSON and in a frames name.
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Contain => "contain",
            Self::Cover => "cover",
            Self::Stretch => "stretch",
        }
    }
}

#[allow(clippy::trivially_copy_pass_by_ref)] // serde passes a reference
fn is_contain(fit: &Fit) -> bool {
    *fit == Fit::Contain
}

/// The value an image property of a stored config holds: an upload and how to fit it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ImageAsset {
    /// The upload's id: a UUID in its hyphenated lower-case form.
    #[schemars(
        length(min = 36, max = 36),
        regex(pattern = r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
    )]
    pub asset: String,
    /// How the picture fills the placement; absent means `contain`. An explicit `null` is not a fit.
    #[serde(default, skip_serializing_if = "is_contain")]
    pub fit: Fit,
}

/// Whether `text` is a UUID in its hyphenated lower-case form.
#[must_use]
pub fn is_uuid(text: &str) -> bool {
    let b = text.as_bytes();
    b.len() == 36
        && b.iter().enumerate().all(|(i, c)| match i {
            8 | 13 | 18 | 23 => *c == b'-',
            _ => c.is_ascii_digit() || (b'a'..=b'f').contains(c),
        })
}

impl ImageAsset {
    /// Checks the id's form.
    ///
    /// # Errors
    /// Every problem found.
    pub fn validate(&self) -> Result<(), Vec<Problem>> {
        let mut problems = Problems::default();
        if !is_uuid(&self.asset) {
            problems.push("/asset", "must be a UUID in its hyphenated lower-case form");
        }
        problems.finish()
    }

    /// The name of this asset's frames at `width` by `height`.
    #[must_use]
    pub fn frames_name(&self, width: u32, height: u32) -> String {
        frames_name(&self.asset, width, height, self.fit)
    }
}

/// `<asset>-<width>x<height>-<fit>`.
#[must_use]
pub fn frames_name(asset: &str, width: u32, height: u32, fit: Fit) -> String {
    format!("{asset}-{width}x{height}-{}", fit.as_str())
}

/// The pattern of an asset name on the wire.
pub const ASSET_NAME_PATTERN: &str = "^[a-z0-9][a-z0-9-]{0,63}$";

/// Whether `text` is an asset name on the wire: 1 to 64 bytes matching [`ASSET_NAME_PATTERN`].
#[must_use]
pub fn is_asset_name(text: &str) -> bool {
    short_name(text, 63)
}

/// The value the board's config holds in place of an [`ImageAsset`].
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ImageFrames {
    /// The frames' name, `<asset>-<width>x<height>-<fit>`.
    #[schemars(
        length(min = 1, max = 64),
        regex(pattern = r"^[a-z0-9][a-z0-9-]{0,63}$")
    )]
    pub name: String,
    /// A frame's width in pixels: 1 to 4096.
    #[schemars(range(min = 1, max = 4096))]
    pub width: u32,
    /// A frame's height in pixels: 1 to 4096.
    #[schemars(range(min = 1, max = 4096))]
    pub height: u32,
    /// The number of frames: 1 to 512.
    #[schemars(range(min = 1, max = 512))]
    pub frames: u32,
    /// Empty for one frame; otherwise the shortest list such that frame `i` shows for
    /// `delays_ms[i mod length]` milliseconds, each 20 to 60000.
    #[schemars(length(max = 512), inner(range(min = 20, max = 60000)))]
    pub delays_ms: Vec<u32>,
}

/// The shortest list that gives every frame's delay by `delays[i mod length]`.
#[must_use]
pub fn shortest_delays(all: &[u32]) -> Vec<u32> {
    if all.len() < 2 {
        return Vec::new();
    }
    for p in 1..=all.len() {
        if all.iter().enumerate().all(|(i, d)| *d == all[i % p]) {
            return all[..p].to_vec();
        }
    }
    all.to_vec()
}

impl ImageFrames {
    /// The bytes of the frames: `width * height * 3 * frames`.
    #[must_use]
    pub fn bytes(&self) -> u64 {
        u64::from(self.width) * u64::from(self.height) * 3 * u64::from(self.frames)
    }

    /// Checks every limit.
    ///
    /// # Errors
    /// Every problem found.
    pub fn validate(&self) -> Result<(), Vec<Problem>> {
        let mut problems = Problems::default();
        if !is_asset_name(&self.name) {
            problems.push("/name", format!("must match {ASSET_NAME_PATTERN}"));
        }
        problems.range("/width", i64::from(self.width), 1, 4096);
        problems.range("/height", i64::from(self.height), 1, 4096);
        problems.range(
            "/frames",
            i64::from(self.frames),
            1,
            i64::try_from(MAX_ASSET_FRAMES).unwrap_or(i64::MAX),
        );
        if self.bytes() > MAX_ASSET_BYTES as u64 {
            problems.push(
                "/frames",
                format!("the frames must hold at most {MAX_ASSET_BYTES} bytes"),
            );
        }
        if self.frames == 1 {
            if !self.delays_ms.is_empty() {
                problems.push("/delays_ms", "must be empty for one frame");
            }
        } else if self.frames > 1 {
            let len = self.delays_ms.len();
            if len == 0 || len > self.frames as usize {
                problems.push(
                    "/delays_ms",
                    "must hold 1 to `frames` delays for more than one frame",
                );
            } else {
                for (i, d) in self.delays_ms.iter().enumerate() {
                    if !(MIN_DELAY_MS..=MAX_DELAY_MS).contains(d) {
                        problems.push(
                            format!("/delays_ms/{i}"),
                            format!(
                                "must be an integer from {MIN_DELAY_MS} to {MAX_DELAY_MS}, is {d}"
                            ),
                        );
                    }
                }
                let expanded: Vec<u32> = (0..self.frames as usize)
                    .map(|i| self.delays_ms[i % len])
                    .collect();
                if shortest_delays(&expanded).len() != len {
                    problems.push("/delays_ms", "must be the shortest list that repeats");
                }
            }
        }
        problems.finish()
    }
}
