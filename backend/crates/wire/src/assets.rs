//! Image assets (spec 349 AC-1 to AC-3, ADR 0036): the limits, the reference a stored config
//! holds, what a widget reads in its place, and the asset messages.
//!
//! The contract a board builds to: the chunks after an [`AssetBegin`] are that asset's, in order
//! from offset 0 with no gap, and the asset is complete when `bytes` have arrived. A new begin, a
//! drop that names it, or the end of the connection discards an incomplete asset. The board sends
//! one [`AssetResult`] for each asset completed or refused. It removes what an [`AssetDrop`]
//! names. A name it already holds is replaced.

use std::collections::HashSet;

use schemars::JsonSchema;
use serde::{Deserialize, Deserializer, Serialize, Serializer};

use crate::message::{base64url, decode_base64url};
use crate::problem::{Problem, Problems, short_name};

/// The most bytes of one asset's frames: `width * height * 3 * frames`.
pub const MAX_ASSET_BYTES: u32 = 3_000_000;
/// A board's budget: the bytes of its applied frames together.
pub const BOARD_ASSET_BYTES: u32 = 3_500_000;
/// The most frames of one asset.
pub const MAX_ASSET_FRAMES: u16 = 512;
/// The most distinct frames a screen names.
pub const MAX_SCREEN_ASSETS: usize = 32;
/// The most entries in a hello, and names in a drop.
pub const MAX_HELD_ASSETS: usize = 64;
/// The most bytes of one chunk.
pub const ASSET_CHUNK_BYTES: usize = 16384;

/// The shortest delay of a frame, in milliseconds.
const MIN_DELAY_MS: u16 = 20;
/// The longest delay of a frame, in milliseconds.
const MAX_DELAY_MS: u16 = 60000;

/// `^[a-z0-9][a-z0-9-]{0,63}$`: an asset name on the wire.
const ASSET_NAME_PATTERN: &str = "^[a-z0-9][a-z0-9-]{0,63}$";

/// Whether `text` is an asset name on the wire.
#[must_use]
pub fn is_asset_name(text: &str) -> bool {
    short_name(text, 63)
}

fn check_asset_name(at: &str, text: &str, problems: &mut Problems) {
    problems.pattern(at, text, ASSET_NAME_PATTERN, is_asset_name);
}

fn is_uuid(text: &str) -> bool {
    text.len() == 36
        && text.bytes().enumerate().all(|(i, c)| match i {
            8 | 13 | 18 | 23 => c == b'-',
            _ => c.is_ascii_digit() || (b'a'..=b'f').contains(&c),
        })
}

/// How a picture is fitted to a placement.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Fit {
    /// The whole picture, centred, the rest black.
    #[default]
    Contain,
    /// The centred part of the picture that fills the size.
    Cover,
    /// The picture stretched to the size.
    Stretch,
}

impl Fit {
    /// The name on the wire.
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Contain => "contain",
            Self::Cover => "cover",
            Self::Stretch => "stretch",
        }
    }
}

/// The name of an asset's frames at a size and fit: `<asset>-<width>x<height>-<fit>`.
#[must_use]
pub fn frames_name(asset: &str, width: u16, height: u16, fit: Fit) -> String {
    format!("{asset}-{width}x{height}-{}", fit.as_str())
}

/// The shortest list such that frame `i` shows for `list[i mod length]` milliseconds, given the
/// delay of every frame: empty for one frame or none.
#[must_use]
pub fn shortest_delays(delays: &[u16]) -> Vec<u16> {
    if delays.len() < 2 {
        return Vec::new();
    }
    let period = (1..delays.len())
        .find(|&p| (p..delays.len()).all(|i| delays[i] == delays[i - p]))
        .unwrap_or(delays.len());
    delays[..period].to_vec()
}

/// An image as a stored screen config names it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ImageAsset {
    /// The upload's id: a UUID in its hyphenated lower-case form.
    #[schemars(regex(
        pattern = r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"
    ))]
    pub asset: String,
    /// How it is fitted; absent means `contain`.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "fit_not_null"
    )]
    #[schemars(with = "Fit")]
    pub fit: Option<Fit>,
}

/// An absent `fit` is `None`; an explicit `null` is an error.
fn fit_not_null<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<Fit>, D::Error> {
    Fit::deserialize(d).map(Some)
}

impl ImageAsset {
    /// Checks the id's form.
    ///
    /// # Errors
    /// The problem found.
    pub fn validate(&self) -> Result<(), Vec<Problem>> {
        let mut problems = Problems::default();
        if !is_uuid(&self.asset) {
            problems.push("/asset", "must be a UUID in its hyphenated lower-case form");
        }
        problems.finish()
    }
}

/// What the board's config holds in place of an [`ImageAsset`].
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ImageFrames {
    /// The name of the stored frames.
    #[schemars(regex(pattern = r"^[a-z0-9][a-z0-9-]{0,63}$"))]
    pub name: String,
    /// The width of a frame in LEDs, 1 to 4096.
    #[schemars(range(min = 1, max = 4096))]
    pub width: u16,
    /// The height of a frame in LEDs, 1 to 4096.
    #[schemars(range(min = 1, max = 4096))]
    pub height: u16,
    /// How many frames there are, 1 to 512.
    #[schemars(range(min = 1, max = 512))]
    pub frames: u16,
    /// Empty for one frame; otherwise frame `i` shows for `delays_ms[i mod length]` milliseconds,
    /// each 20 to 60000, in the shortest such list.
    #[schemars(length(max = 512), inner(range(min = 20, max = 60000)))]
    pub delays_ms: Vec<u16>,
}

/// The problems of `delays` as the list of an asset of `frames` frames.
fn check_delays(frames: u16, delays: &[u16], problems: &mut Problems) {
    let count = usize::from(frames);
    if frames == 1 {
        if !delays.is_empty() {
            problems.push("/delays_ms", "must be empty for one frame");
        }
        return;
    }
    if delays.is_empty() || delays.len() > count {
        problems.push(
            "/delays_ms",
            format!("must have 1 to {count} entries, has {}", delays.len()),
        );
        return;
    }
    for (i, delay) in delays.iter().enumerate() {
        problems.range(
            &format!("/delays_ms/{i}"),
            i64::from(*delay),
            i64::from(MIN_DELAY_MS),
            i64::from(MAX_DELAY_MS),
        );
    }
    let all: Vec<u16> = delays.iter().copied().cycle().take(count).collect();
    if shortest_delays(&all).len() != delays.len() && count > 1 {
        problems.push(
            "/delays_ms",
            "must be the shortest list that repeats to the delays",
        );
    }
}

fn check_side(at: &str, side: u16, problems: &mut Problems) {
    problems.range(at, i64::from(side), 1, 4096);
}

fn check_frames(frames: u16, problems: &mut Problems) {
    problems.range("/frames", i64::from(frames), 1, i64::from(MAX_ASSET_FRAMES));
}

impl ImageFrames {
    /// Checks every limit and the form of the delay list.
    ///
    /// # Errors
    /// Every problem found.
    pub fn validate(&self) -> Result<(), Vec<Problem>> {
        let mut problems = Problems::default();
        check_asset_name("/name", &self.name, &mut problems);
        check_side("/width", self.width, &mut problems);
        check_side("/height", self.height, &mut problems);
        check_frames(self.frames, &mut problems);
        if self.frames >= 1 && self.frames <= MAX_ASSET_FRAMES {
            check_delays(self.frames, &self.delays_ms, &mut problems);
        }
        problems.finish()
    }
}

/// An asset a board holds, as its hello lists it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct HeldAsset {
    /// The asset's name.
    #[schemars(regex(pattern = r"^[a-z0-9][a-z0-9-]{0,63}$"))]
    pub name: String,
    /// The bytes of its frames, 1 to 3000000.
    #[schemars(range(min = 1, max = 3_000_000))]
    pub bytes: u32,
}

/// The problems of the list of assets a hello holds.
pub(crate) fn check_held(assets: &[HeldAsset], problems: &mut Problems) {
    problems.items("/assets", assets.len(), MAX_HELD_ASSETS);
    let mut seen = HashSet::new();
    for (i, asset) in assets.iter().enumerate() {
        check_asset_name(&format!("/assets/{i}/name"), &asset.name, problems);
        if !seen.insert(asset.name.as_str()) {
            problems.push(format!("/assets/{i}/name"), "appears twice");
        }
        problems.range(
            &format!("/assets/{i}/bytes"),
            i64::from(asset.bytes),
            1,
            i64::from(MAX_ASSET_BYTES),
        );
    }
}

/// What a board did with an asset.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum AssetOutcome {
    /// The asset is held.
    Stored,
    /// There is no room for it.
    NoSpace,
    /// Its size or hash is wrong.
    Corrupt,
    /// It could not be stored for another reason.
    Failed,
}

impl AssetOutcome {
    /// The name on the wire.
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Stored => "stored",
            Self::NoSpace => "no_space",
            Self::Corrupt => "corrupt",
            Self::Failed => "failed",
        }
    }
}

/// The board's answer for one asset completed or refused.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(inline)]
pub struct AssetResult {
    /// The asset's name.
    #[schemars(regex(pattern = r"^[a-z0-9][a-z0-9-]{0,63}$"))]
    pub name: String,
    /// What the board did with it.
    pub result: AssetOutcome,
}

impl AssetResult {
    /// Checks the name.
    ///
    /// # Errors
    /// The problem found.
    pub fn validate(&self) -> Result<(), Vec<Problem>> {
        let mut problems = Problems::default();
        check_asset_name("/name", &self.name, &mut problems);
        problems.finish()
    }
}

/// The start of an asset: its name, size and digest. The chunks after it are this asset's, in order
/// from offset 0 with no gap, and the asset is complete when `bytes` have arrived. A new begin, a
/// drop that names it, or the end of the connection discards an incomplete asset. The board sends
/// one `asset_result` for each asset completed or refused.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(inline)]
pub struct AssetBegin {
    /// The asset's name; a name the board holds is replaced.
    #[schemars(regex(pattern = r"^[a-z0-9][a-z0-9-]{0,63}$"))]
    pub name: String,
    /// The width of a frame, 1 to 4096.
    #[schemars(range(min = 1, max = 4096))]
    pub width: u16,
    /// The height of a frame, 1 to 4096.
    #[schemars(range(min = 1, max = 4096))]
    pub height: u16,
    /// How many frames, 1 to 512.
    #[schemars(range(min = 1, max = 512))]
    pub frames: u16,
    /// `width * height * 3 * frames`, at most 3000000.
    #[schemars(range(min = 3, max = 3_000_000))]
    pub bytes: u32,
    /// The SHA-256 of all the frames' bytes, as canonical base64url (43 characters).
    #[schemars(
        length(min = 43, max = 43),
        regex(pattern = r"^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$")
    )]
    pub sha256: String,
}

impl AssetBegin {
    /// Checks every limit, and that `bytes` is the product of the sizes.
    ///
    /// # Errors
    /// Every problem found.
    pub fn validate(&self) -> Result<(), Vec<Problem>> {
        let mut problems = Problems::default();
        check_asset_name("/name", &self.name, &mut problems);
        check_side("/width", self.width, &mut problems);
        check_side("/height", self.height, &mut problems);
        check_frames(self.frames, &mut problems);
        let product = u64::from(self.width) * u64::from(self.height) * 3 * u64::from(self.frames);
        if u64::from(self.bytes) != product || self.bytes > MAX_ASSET_BYTES {
            problems.push(
                "/bytes",
                format!(
                    "must be width * height * 3 * frames ({product}) and at most {MAX_ASSET_BYTES}"
                ),
            );
        }
        if decode_base64url(&self.sha256, 32).is_none() {
            problems.push(
                "/sha256",
                "must be canonical base64url of 32 bytes (43 characters)",
            );
        }
        problems.finish()
    }
}

/// The next bytes of the asset begun.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(inline)]
pub struct AssetChunk {
    /// Where these bytes start in the asset.
    pub offset: u32,
    /// 1 to 16384 bytes: a CBOR byte string in a message, canonical base64url in JSON.
    #[serde(
        serialize_with = "serialize_data",
        deserialize_with = "deserialize_data"
    )]
    #[schemars(schema_with = "data_schema")]
    pub data: Vec<u8>,
}

fn serialize_data<S: Serializer>(data: &[u8], serializer: S) -> Result<S::Ok, S::Error> {
    if serializer.is_human_readable() {
        serializer.serialize_str(&base64url(data))
    } else {
        serializer.serialize_bytes(data)
    }
}

/// Reads the JSON form; the CBOR form is read by the message decoder.
fn deserialize_data<'de, D: Deserializer<'de>>(deserializer: D) -> Result<Vec<u8>, D::Error> {
    let text = String::deserialize(deserializer)?;
    decode_base64url(&text, text.len() * 3 / 4)
        .ok_or_else(|| serde::de::Error::custom("data must be canonical base64url"))
}

fn data_schema(_: &mut schemars::SchemaGenerator) -> schemars::Schema {
    schemars::json_schema!({
        "description": "1 to 16384 bytes: a CBOR byte string in a message, canonical base64url in JSON.",
        "type": "string",
        "minLength": 2,
        "maxLength": 21846,
        "pattern": "^([A-Za-z0-9_-]{4})*([A-Za-z0-9_-][AQgw]|[A-Za-z0-9_-]{2}[AEIMQUYcgkosw048])?$"
    })
}

impl AssetChunk {
    /// Checks the length of the data.
    ///
    /// # Errors
    /// The problem found.
    pub fn validate(&self) -> Result<(), Vec<Problem>> {
        let len = self.data.len();
        if len == 0 || len > ASSET_CHUNK_BYTES {
            return Err(vec![Problem::new(
                "/data",
                format!("must be 1 to {ASSET_CHUNK_BYTES} bytes long, is {len}"),
            )]);
        }
        Ok(())
    }
}

/// The assets the board is to remove: it removes what a drop names. A name it already holds is
/// replaced by a new begin of that name.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(inline)]
pub struct AssetDrop {
    /// 1 to 64 distinct names.
    #[schemars(
        length(min = 1, max = 64),
        inner(regex(pattern = r"^[a-z0-9][a-z0-9-]{0,63}$")),
        extend("uniqueItems" = true)
    )]
    pub names: Vec<String>,
}

impl AssetDrop {
    /// Checks the count, each name and that none appears twice.
    ///
    /// # Errors
    /// Every problem found.
    pub fn validate(&self) -> Result<(), Vec<Problem>> {
        let mut problems = Problems::default();
        if self.names.is_empty() {
            problems.push("/names", "must have at least 1 item");
        }
        problems.items("/names", self.names.len(), MAX_HELD_ASSETS);
        let mut seen = HashSet::new();
        for (i, name) in self.names.iter().enumerate() {
            check_asset_name(&format!("/names/{i}"), name, &mut problems);
            if !seen.insert(name.as_str()) {
                problems.push(format!("/names/{i}"), "appears twice");
            }
        }
        problems.finish()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shortest_lists() {
        assert!(shortest_delays(&[100]).is_empty());
        assert_eq!(shortest_delays(&[100, 100, 100]), [100]);
        assert_eq!(shortest_delays(&[20, 30, 20, 30, 20]), [20, 30]);
        assert_eq!(shortest_delays(&[20, 30, 40]), [20, 30, 40]);
    }

    #[test]
    fn image_frames_rules() {
        let mut frames = ImageFrames {
            name: frames_name("6f1c1c2e-5a0b-4f0e-9d52-0c7a4f7f2b11", 64, 32, Fit::Cover),
            width: 64,
            height: 32,
            frames: 3,
            delays_ms: vec![100],
        };
        assert_eq!(
            frames.name,
            "6f1c1c2e-5a0b-4f0e-9d52-0c7a4f7f2b11-64x32-cover"
        );
        assert!(frames.validate().is_ok());
        for bad in [vec![], vec![100, 100], vec![19], vec![100, 200, 300, 400]] {
            frames.delays_ms = bad;
            assert!(frames.validate().is_err());
        }
        frames.frames = 1;
        frames.delays_ms = vec![];
        assert!(frames.validate().is_ok());
    }

    #[test]
    fn image_asset_id() {
        let good = ImageAsset {
            asset: "6f1c1c2e-5a0b-4f0e-9d52-0c7a4f7f2b11".into(),
            fit: None,
        };
        assert!(good.validate().is_ok());
        let bad = ImageAsset {
            asset: good.asset.to_uppercase(),
            fit: None,
        };
        assert!(bad.validate().is_err());
    }
}
