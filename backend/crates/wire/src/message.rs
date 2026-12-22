//! The relay messages of milestone 2 (spec 210 AC-6, AC-7, ADR 0027): one enum per direction,
//! internally tagged by `type`, and their CBOR form.

use std::fmt;

use ciborium::Value as Cbor;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::assets::{
    ASSET_CHUNK_BYTES, ASSET_NAME_PATTERN, MAX_ASSET_BYTES, MAX_ASSET_FRAMES, MAX_HELD_ASSETS,
    is_asset_name,
};
use crate::canonical::canonical_json;
use crate::config_depth::{text_too_deep, too_deep};
use crate::problem::{Problem, Problems};
use crate::report::{WidgetError, WidgetLogs, decode_widget_error, decode_widget_logs};
use crate::screen::{
    Geometry, MAX_CONFIG_BYTES, MAX_MESSAGE_BYTES, Panel, ScreenConfig, WidgetRef, check_placements,
};

/// A message from a board to the backend.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum BoardMessage {
    /// The first message of a connection.
    Hello(Hello),
    /// The answer to a challenge: the board's key and a signature over the nonce (spec 232 AC-1).
    Auth(Auth),
    /// Log lines of the running screen's widgets (spec 348 AC-1).
    WidgetLogs(WidgetLogs),
    /// A widget of the running screen has failed.
    WidgetError(WidgetError),
    /// The board's result for one asset it completed or refused (spec 349 AC-3).
    AssetResult(AssetResult),
}

/// The base64url alphabet of RFC 4648 section 5.
const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/// Decodes `text` when it is canonical base64url of exactly `len` bytes: no padding, only the
/// alphabet, and the unused bits of the last character zero (so encoding gives the text back).
fn canonical_b64(text: &str, len: usize) -> Option<Vec<u8>> {
    let chars = text.as_bytes();
    if chars.len() != (len * 4).div_ceil(3) {
        return None;
    }
    let mut out = Vec::with_capacity(len);
    let (mut acc, mut bits) = (0u32, 0u32);
    for c in chars {
        let v = u32::try_from(B64.iter().position(|a| a == c)?).ok()?;
        acc = (acc << 6) | v;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(u8::try_from((acc >> bits) & 0xff).ok()?);
            acc &= (1 << bits) - 1;
        }
    }
    (acc == 0 && out.len() == len).then_some(out)
}

/// `n` bytes as canonical base64url: the form `auth` and `challenge` carry.
#[must_use]
pub fn base64url(bytes: &[u8]) -> String {
    let mut out = String::with_capacity((bytes.len() * 4).div_ceil(3));
    let (mut acc, mut bits) = (0u32, 0u32);
    for b in bytes {
        acc = (acc << 8) | u32::from(*b);
        bits += 8;
        while bits >= 6 {
            bits -= 6;
            out.push(char::from(B64[((acc >> bits) & 63) as usize]));
        }
        acc &= (1 << bits) - 1;
    }
    if bits > 0 {
        out.push(char::from(B64[((acc << (6 - bits)) & 63) as usize]));
    }
    out
}

/// The bytes of canonical base64url `text` of exactly `len` bytes, or `None`.
#[must_use]
pub fn decode_base64url(text: &str, len: usize) -> Option<Vec<u8>> {
    canonical_b64(text, len)
}

/// The problems of `name` as a board name (spec 232 AC-2): 1 to 32 bytes, each 0x20 to 0x7e, the
/// first and last not a space.
#[must_use]
pub fn board_name_problems(pointer: &str, name: &str) -> Vec<Problem> {
    let mut problems = Problems::default();
    problems.bytes(pointer, name, 1, 32);
    if !name.bytes().all(|b| (0x20..=0x7e).contains(&b)) {
        problems.push(
            pointer,
            "must hold only the bytes 0x20 to 0x7e (printable ASCII)",
        );
    }
    if name.starts_with(' ') || name.ends_with(' ') {
        problems.push(pointer, "must not start or end with a space");
    }
    problems.0
}

/// The board's public key and its signature over the challenge's nonce.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(inline)]
pub struct Auth {
    /// The 65 bytes of the SEC1 uncompressed P-256 point, first byte `0x04`, as canonical
    /// base64url (87 characters).
    #[schemars(
        length(min = 87, max = 87),
        regex(pattern = r"^B[A-P][A-Za-z0-9_-]{84}[AEIMQUYcgkosw048]$")
    )]
    pub public_key: String,
    /// `r` then `s`, 32 bytes each, as canonical base64url (86 characters).
    #[schemars(
        length(min = 86, max = 86),
        regex(pattern = r"^[A-Za-z0-9_-]{85}[AQgw]$")
    )]
    pub signature: String,
}

impl Auth {
    /// Checks both texts: canonical base64url of the right length, the key's first byte `0x04`.
    ///
    /// # Errors
    /// Every problem found.
    pub fn validate(&self) -> Result<(), Vec<Problem>> {
        let mut problems = Problems::default();
        match canonical_b64(&self.public_key, 65) {
            None => problems.push(
                "/public_key",
                "must be canonical base64url of 65 bytes (87 characters)",
            ),
            Some(key) if key[0] != 0x04 => {
                problems.push(
                    "/public_key",
                    "must be an uncompressed point, first byte 0x04",
                );
            }
            Some(_) => {}
        }
        if canonical_b64(&self.signature, 64).is_none() {
            problems.push(
                "/signature",
                "must be canonical base64url of 64 bytes (86 characters)",
            );
        }
        problems.finish()
    }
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
    /// The assets the board holds (spec 349 AC-3): at most 64 entries with distinct names. Absent
    /// for a board that knows no assets: the backend then never sends an asset message.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(length(max = 64))]
    pub assets: Option<Vec<HeldAsset>>,
}

/// One asset a board holds, as its hello lists it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct HeldAsset {
    /// The asset's name: 1 to 64 bytes matching `^[a-z0-9][a-z0-9-]{0,63}$`.
    #[schemars(
        length(min = 1, max = 64),
        regex(pattern = r"^[a-z0-9][a-z0-9-]{0,63}$")
    )]
    pub name: String,
    /// The size of its frames in bytes: 1 to 3000000.
    #[schemars(range(min = 1, max = 3_000_000))]
    pub bytes: u32,
}

/// What a board did with an asset (spec 349 AC-3).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum AssetOutcome {
    /// The asset is complete and kept.
    Stored,
    /// There is no room for it.
    NoSpace,
    /// The size or the hash is wrong.
    Corrupt,
    /// Any other failure.
    Failed,
}

impl AssetOutcome {
    /// The word used in JSON and CBOR.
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

/// A board's result for one asset: sent once for each asset it completed or refused (spec 349 AC-3).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(inline)]
pub struct AssetResult {
    /// The asset's name.
    #[schemars(
        length(min = 1, max = 64),
        regex(pattern = r"^[a-z0-9][a-z0-9-]{0,63}$")
    )]
    pub name: String,
    /// What the board did.
    pub result: AssetOutcome,
}

impl AssetResult {
    /// Checks the name.
    ///
    /// # Errors
    /// Every problem found.
    pub fn validate(&self) -> Result<(), Vec<Problem>> {
        let mut problems = Problems::default();
        check_asset_name("/name", &self.name, &mut problems);
        problems.finish()
    }
}

fn check_asset_name(pointer: &str, name: &str, problems: &mut Problems) {
    if !is_asset_name(name) {
        problems.push(
            pointer,
            format!("must match {ASSET_NAME_PATTERN}, is {name:?}"),
        );
    }
}

/// The start of an asset (spec 349 AC-3). The contract `firmware-assets` builds to: the chunks after
/// a begin are that asset's, in order from offset 0 with no gap, and the asset is complete when
/// `bytes` have arrived. A new begin, a drop that names it, or the end of the connection discards an
/// incomplete asset. The board sends one result for each asset completed or refused. It removes what
/// a drop names. A name it already holds is replaced.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(inline)]
pub struct AssetBegin {
    /// The asset's name.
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
    /// All the frames' bytes: `width * height * 3 * frames`, at most 3000000.
    #[schemars(range(min = 1, max = 3_000_000))]
    pub bytes: u32,
    /// The SHA-256 of all the frames' bytes: canonical base64url, 43 characters.
    #[schemars(
        length(min = 43, max = 43),
        regex(pattern = r"^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$")
    )]
    pub sha256: String,
}

impl AssetBegin {
    /// Checks every limit of a begin.
    ///
    /// # Errors
    /// Every problem found.
    pub fn validate(&self) -> Result<(), Vec<Problem>> {
        let mut problems = Problems::default();
        check_asset_name("/name", &self.name, &mut problems);
        problems.range("/width", i64::from(self.width), 1, 4096);
        problems.range("/height", i64::from(self.height), 1, 4096);
        problems.range(
            "/frames",
            i64::from(self.frames),
            1,
            i64::try_from(MAX_ASSET_FRAMES).unwrap_or(i64::MAX),
        );
        let product = u64::from(self.width) * u64::from(self.height) * 3 * u64::from(self.frames);
        if u64::from(self.bytes) != product || product > MAX_ASSET_BYTES as u64 {
            problems.push(
                "/bytes",
                format!(
                    "must equal width * height * 3 * frames ({product}) and be at most {MAX_ASSET_BYTES}, is {}",
                    self.bytes
                ),
            );
        }
        if canonical_b64(&self.sha256, 32).is_none() {
            problems.push("/sha256", "must be canonical base64url of 32 bytes");
        }
        problems.finish()
    }
}

/// Up to 16384 bytes of the asset begun last, from `offset`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(inline)]
pub struct AssetChunk {
    /// The offset of `data` in the asset's bytes.
    #[schemars(range(min = 0, max = 3_000_000))]
    pub offset: u32,
    /// 1 to 16384 bytes: a CBOR byte string in a message, canonical base64url in JSON.
    #[serde(with = "chunk_data")]
    #[schemars(schema_with = "chunk_data_schema")]
    pub data: Vec<u8>,
}

impl AssetChunk {
    /// Checks the data's length and the offset.
    ///
    /// # Errors
    /// Every problem found.
    pub fn validate(&self) -> Result<(), Vec<Problem>> {
        let mut problems = Problems::default();
        if self.data.is_empty() || self.data.len() > ASSET_CHUNK_BYTES {
            problems.push(
                "/data",
                format!(
                    "must be 1 to {ASSET_CHUNK_BYTES} bytes, is {}",
                    self.data.len()
                ),
            );
        }
        if self.offset as usize > MAX_ASSET_BYTES {
            problems.push("/offset", format!("must be at most {MAX_ASSET_BYTES}"));
        }
        problems.finish()
    }
}

fn chunk_data_schema(_: &mut schemars::SchemaGenerator) -> schemars::Schema {
    schemars::json_schema!({
        "description": "1 to 16384 bytes: a CBOR byte string in a message, canonical base64url in JSON.",
        "type": "string",
        "minLength": 2,
        "maxLength": 21846,
        "pattern": "^[A-Za-z0-9_-]+$"
    })
}

/// A chunk's bytes: a byte string in a binary format, canonical base64url in a text one.
mod chunk_data {
    use serde::{Deserialize, Deserializer, Serializer, de};

    use super::{base64url, canonical_b64};

    pub fn serialize<S: Serializer>(data: &[u8], s: S) -> Result<S::Ok, S::Error> {
        if s.is_human_readable() {
            s.serialize_str(&base64url(data))
        } else {
            s.serialize_bytes(data)
        }
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<Vec<u8>, D::Error> {
        if d.is_human_readable() {
            let text = String::deserialize(d)?;
            let len = text.len() / 4 * 3
                + match text.len() % 4 {
                    0 => 0,
                    2 => 1,
                    3 => 2,
                    _ => return Err(de::Error::custom("not canonical base64url")),
                };
            canonical_b64(&text, len).ok_or_else(|| de::Error::custom("not canonical base64url"))
        } else {
            serde_bytes_vec(d)
        }
    }

    fn serde_bytes_vec<'de, D: Deserializer<'de>>(d: D) -> Result<Vec<u8>, D::Error> {
        struct V;
        impl de::Visitor<'_> for V {
            type Value = Vec<u8>;
            fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str("a byte string")
            }
            fn visit_bytes<E: de::Error>(self, v: &[u8]) -> Result<Vec<u8>, E> {
                Ok(v.to_vec())
            }
            fn visit_byte_buf<E: de::Error>(self, v: Vec<u8>) -> Result<Vec<u8>, E> {
                Ok(v)
            }
        }
        d.deserialize_bytes(V)
    }
}

/// The names of assets the board is to remove (spec 349 AC-3): 1 to 64, distinct.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(inline)]
pub struct AssetDrop {
    /// The names: 1 to 64 distinct asset names.
    #[schemars(length(min = 1, max = 64), inner(length(min = 1, max = 64)))]
    pub names: Vec<String>,
}

impl AssetDrop {
    /// Checks the count, the names and that they are distinct.
    ///
    /// # Errors
    /// Every problem found.
    pub fn validate(&self) -> Result<(), Vec<Problem>> {
        let mut problems = Problems::default();
        let n = self.names.len();
        if n == 0 || n > MAX_HELD_ASSETS {
            problems.push(
                "/names",
                format!("must have 1 to {MAX_HELD_ASSETS} names, has {n}"),
            );
        }
        distinct_names("/names", self.names.iter(), &mut problems);
        problems.finish()
    }
}

fn distinct_names<'a>(
    pointer: &str,
    names: impl Iterator<Item = &'a String>,
    problems: &mut Problems,
) {
    let mut seen = std::collections::HashSet::new();
    for (i, name) in names.enumerate() {
        check_asset_name(&format!("{pointer}/{i}"), name, problems);
        if !seen.insert(name.as_str()) {
            problems.push(
                format!("{pointer}/{i}"),
                "must differ from the names before it",
            );
        }
    }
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
        if let Some(assets) = &self.assets {
            problems.items("/assets", assets.len(), MAX_HELD_ASSETS);
            let mut seen = std::collections::HashSet::new();
            for (i, a) in assets.iter().enumerate() {
                check_asset_name(&format!("/assets/{i}/name"), &a.name, &mut problems);
                if !(1..=MAX_ASSET_BYTES as u64).contains(&u64::from(a.bytes)) {
                    problems.push(
                        format!("/assets/{i}/bytes"),
                        format!("must be an integer from 1 to {MAX_ASSET_BYTES}"),
                    );
                }
                if !seen.insert(a.name.as_str()) {
                    problems.push(
                        format!("/assets/{i}/name"),
                        "must differ from the names before it",
                    );
                }
            }
        }
        problems.finish()
    }
}

/// A message from the backend to a board.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum BackendMessage {
    /// The screen the board is to run.
    ConfigPush(ConfigPush),
    /// The nonce the board signs (spec 232 AC-1).
    Challenge(Challenge),
    /// The code an unclaimed board shows.
    ClaimCode(ClaimCode),
    /// The board's name, once claimed.
    Claimed(Claimed),
    /// The board is to wipe itself.
    FactoryReset,
    /// The backend's time and the board's timezone (spec 233 AC-1).
    Time(Time),
    /// The start of an asset (spec 349 AC-3).
    AssetBegin(AssetBegin),
    /// Bytes of the asset begun last.
    AssetChunk(AssetChunk),
    /// Assets the board is to remove.
    AssetDrop(AssetDrop),
}

/// The longest zone name a `time` carries, in bytes.
pub const MAX_TIMEZONE_BYTES: usize = 64;
/// The longest rule a `time` carries, in bytes.
pub const MAX_TZ_RULE_BYTES: usize = 64;
/// The largest `unix_ms`: 2^53 - 1, so the JSON form is exact in a browser.
pub const MAX_UNIX_MS: u64 = 9_007_199_254_740_991;

/// Whether `text` is a zone name by the limits of `time`: `^[A-Za-z0-9/_+-]+$`, at most 64 bytes.
#[must_use]
pub fn is_zone_name(text: &str) -> bool {
    !text.is_empty()
        && text.len() <= MAX_TIMEZONE_BYTES
        && text
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'/' | b'_' | b'+' | b'-'))
}

/// The problems of `text` as a zone name, at `pointer`.
#[must_use]
pub fn timezone_problems(pointer: &str, text: &str) -> Vec<Problem> {
    let mut problems = Problems::default();
    problems.bytes(pointer, text, 1, MAX_TIMEZONE_BYTES);
    if !text
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'/' | b'_' | b'+' | b'-'))
    {
        problems.push(pointer, "must match ^[A-Za-z0-9/_+-]+$");
    }
    problems.0
}

/// The time at the backend and the board's timezone with its POSIX TZ rule.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(inline)]
pub struct Time {
    /// Milliseconds since 1970-01-01T00:00:00Z, leap seconds not counted: 0 to 2^53 - 1.
    #[schemars(schema_with = "unix_ms_schema")]
    pub unix_ms: u64,
    /// The board's timezone as an IANA zone name: 1 to 64 bytes of `[A-Za-z0-9/_+-]`.
    #[schemars(length(min = 1, max = 64), regex(pattern = r"^[A-Za-z0-9/_+-]+$"))]
    pub timezone: String,
    /// The zone's POSIX TZ rule: 1 to 64 bytes, each 0x21 to 0x7e.
    #[schemars(length(min = 1, max = 64), regex(pattern = r"^[!-~]+$"))]
    pub rule: String,
}

/// An integer from 0 to 2^53 - 1 without the `uint64` format, which JSON Schema validators refuse.
fn unix_ms_schema(_: &mut schemars::SchemaGenerator) -> schemars::Schema {
    schemars::json_schema!({
        "description": "Milliseconds since 1970-01-01T00:00:00Z, leap seconds not counted: 0 to 2^53 - 1.",
        "type": "integer",
        "minimum": 0,
        "maximum": 9_007_199_254_740_991_u64
    })
}

impl Time {
    /// Checks every limit of a `time`.
    ///
    /// # Errors
    /// Every problem found.
    pub fn validate(&self) -> Result<(), Vec<Problem>> {
        let mut problems = Problems::default();
        if self.unix_ms > MAX_UNIX_MS {
            problems.push(
                "/unix_ms",
                format!(
                    "must be an integer from 0 to {MAX_UNIX_MS}, is {}",
                    self.unix_ms
                ),
            );
        }
        problems
            .0
            .extend(timezone_problems("/timezone", &self.timezone));
        problems.bytes("/rule", &self.rule, 1, MAX_TZ_RULE_BYTES);
        if !self.rule.bytes().all(|b| (0x21..=0x7e).contains(&b)) {
            problems.push("/rule", "must hold only the bytes 0x21 to 0x7e");
        }
        problems.finish()
    }
}

/// A challenge: 32 random bytes.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(inline)]
pub struct Challenge {
    /// 32 bytes as canonical base64url (43 characters).
    #[schemars(
        length(min = 43, max = 43),
        regex(pattern = r"^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$")
    )]
    pub nonce: String,
}

impl Challenge {
    /// Checks the nonce is canonical base64url of 32 bytes.
    ///
    /// # Errors
    /// The problem found.
    pub fn validate(&self) -> Result<(), Vec<Problem>> {
        if canonical_b64(&self.nonce, 32).is_some() {
            Ok(())
        } else {
            Err(vec![Problem::new(
                "/nonce",
                "must be canonical base64url of 32 bytes (43 characters)",
            )])
        }
    }
}

/// The code of the Crockford alphabet an unclaimed board shows.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(inline)]
pub struct ClaimCode {
    /// Two groups of four symbols of `0123456789ABCDEFGHJKMNPQRSTVWXYZ` joined by `-`.
    #[schemars(regex(pattern = r"^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$"))]
    pub code: String,
}

/// Whether `text` is a claim code as the board shows it: `XXXX-XXXX`.
fn is_claim_code(text: &str) -> bool {
    let b = text.as_bytes();
    b.len() == 9
        && b[4] == b'-'
        && b.iter().enumerate().all(|(i, c)| {
            i == 4 || c.is_ascii_digit() || (c.is_ascii_uppercase() && !b"ILOU".contains(c))
        })
}

impl ClaimCode {
    /// Checks the code's pattern.
    ///
    /// # Errors
    /// The problem found.
    pub fn validate(&self) -> Result<(), Vec<Problem>> {
        let mut problems = Problems::default();
        problems.pattern(
            "/code",
            &self.code,
            "^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$",
            is_claim_code,
        );
        problems.finish()
    }
}

/// The board's name, told to a claimed board.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(inline)]
pub struct Claimed {
    /// A board name: 1 to 32 bytes, each 0x20 to 0x7e, the first and last not a space.
    #[schemars(
        length(min = 1, max = 32),
        regex(pattern = r"^[!-~]([ -~]{0,30}[!-~])?$")
    )]
    pub name: String,
}

impl Claimed {
    /// Checks the name by spec 232 AC-2.
    ///
    /// # Errors
    /// Every problem found.
    pub fn validate(&self) -> Result<(), Vec<Problem>> {
        let problems = board_name_problems("/name", &self.name);
        if problems.is_empty() {
            Ok(())
        } else {
            Err(problems)
        }
    }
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
            if text_too_deep(&p.config) {
                problems.push(format!("/placements/{i}/config"), too_deep());
            }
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

pub(crate) fn shape(field: &str, message: impl Into<String>) -> DecodeError {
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
pub(crate) struct Fields<'a> {
    at: String,
    members: Vec<(&'a str, &'a Cbor)>,
}

impl<'a> Fields<'a> {
    pub(crate) fn of(at: &str, value: &'a Cbor) -> Result<Self, DecodeError> {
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

    pub(crate) fn take(&mut self, name: &str) -> Result<(String, &'a Cbor), DecodeError> {
        let path = self.path(name);
        match self.members.iter().position(|(n, _)| *n == name) {
            Some(i) => Ok((path, self.members.remove(i).1)),
            None => Err(shape(&path, "missing field")),
        }
    }

    /// A member that may be absent.
    pub(crate) fn take_optional(&mut self, name: &str) -> Option<(String, &'a Cbor)> {
        let path = self.path(name);
        let i = self.members.iter().position(|(n, _)| *n == name)?;
        Some((path, self.members.remove(i).1))
    }

    pub(crate) fn finish(self) -> Result<(), DecodeError> {
        match self.members.first() {
            None => Ok(()),
            Some((name, _)) => Err(shape(&self.path(name), "unknown field")),
        }
    }

    pub(crate) fn text(&mut self, name: &str) -> Result<String, DecodeError> {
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

fn held_assets((at, value): (String, &Cbor)) -> Result<Vec<HeldAsset>, DecodeError> {
    let Cbor::Array(items) = value else {
        return Err(shape(&at, "must be an array"));
    };
    items
        .iter()
        .enumerate()
        .map(|(i, v)| {
            let at = format!("{at}/{i}");
            let mut f = Fields::of(&at, v)?;
            let held = HeldAsset {
                name: f.text("name")?,
                bytes: f.int("bytes", "an integer from 0 to 4294967295")?,
            };
            f.finish()?;
            Ok(held)
        })
        .collect()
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
            let panel = panel(&panel_at, panel_value)?;
            let assets = f.take_optional("assets").map(held_assets).transpose()?;
            let hello = Hello {
                firmware_version,
                panel,
                assets,
            };
            f.finish()?;
            hello.validate().map_err(DecodeError::Limit)?;
            Ok(BoardMessage::Hello(hello))
        }
        "auth" => {
            let auth = Auth {
                public_key: f.text("public_key")?,
                signature: f.text("signature")?,
            };
            f.finish()?;
            auth.validate().map_err(DecodeError::Limit)?;
            Ok(BoardMessage::Auth(auth))
        }
        "asset_result" => {
            let result = AssetResult {
                name: f.text("name")?,
                result: {
                    let word = f.text("result")?;
                    match word.as_str() {
                        "stored" => AssetOutcome::Stored,
                        "no_space" => AssetOutcome::NoSpace,
                        "corrupt" => AssetOutcome::Corrupt,
                        "failed" => AssetOutcome::Failed,
                        _ => {
                            return Err(shape(
                                "/result",
                                "must be stored, no_space, corrupt or failed",
                            ));
                        }
                    }
                },
            };
            f.finish()?;
            result.validate().map_err(DecodeError::Limit)?;
            Ok(BoardMessage::AssetResult(result))
        }
        "widget_logs" => decode_widget_logs(f),
        "widget_error" => decode_widget_error(f),
        _ => Err(DecodeError::UnknownType(name)),
    }
}

/// Reads a message from the backend: one CBOR data item, its members in any order, then checks the
/// limits of its variant.
///
/// # Errors
/// A [`DecodeError`] of the kind spec 210 AC-6 names.
#[allow(clippy::too_many_lines)] // one arm per message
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
        "challenge" => {
            let challenge = Challenge {
                nonce: f.text("nonce")?,
            };
            f.finish()?;
            challenge.validate().map_err(DecodeError::Limit)?;
            Ok(BackendMessage::Challenge(challenge))
        }
        "claim_code" => {
            let code = ClaimCode {
                code: f.text("code")?,
            };
            f.finish()?;
            code.validate().map_err(DecodeError::Limit)?;
            Ok(BackendMessage::ClaimCode(code))
        }
        "claimed" => {
            let claimed = Claimed {
                name: f.text("name")?,
            };
            f.finish()?;
            claimed.validate().map_err(DecodeError::Limit)?;
            Ok(BackendMessage::Claimed(claimed))
        }
        "factory_reset" => {
            f.finish()?;
            Ok(BackendMessage::FactoryReset)
        }
        "asset_begin" => {
            let begin = AssetBegin {
                name: f.text("name")?,
                width: f.int("width", "an integer from 0 to 4294967295")?,
                height: f.int("height", "an integer from 0 to 4294967295")?,
                frames: f.int("frames", "an integer from 0 to 4294967295")?,
                bytes: f.int("bytes", "an integer from 0 to 4294967295")?,
                sha256: f.text("sha256")?,
            };
            f.finish()?;
            begin.validate().map_err(DecodeError::Limit)?;
            Ok(BackendMessage::AssetBegin(begin))
        }
        "asset_chunk" => {
            let offset = f.int("offset", "an integer from 0 to 4294967295")?;
            let (at, value) = f.take("data")?;
            let Cbor::Bytes(data) = value else {
                return Err(shape(&at, "must be a byte string"));
            };
            f.finish()?;
            let chunk = AssetChunk {
                offset,
                data: data.clone(),
            };
            chunk.validate().map_err(DecodeError::Limit)?;
            Ok(BackendMessage::AssetChunk(chunk))
        }
        "asset_drop" => {
            let (at, value) = f.take("names")?;
            let Cbor::Array(items) = value else {
                return Err(shape(&at, "must be an array"));
            };
            let names = items
                .iter()
                .enumerate()
                .map(|(i, v)| match v {
                    Cbor::Text(t) => Ok(t.clone()),
                    _ => Err(shape(&format!("{at}/{i}"), "must be text")),
                })
                .collect::<Result<Vec<_>, _>>()?;
            f.finish()?;
            let drop = AssetDrop { names };
            drop.validate().map_err(DecodeError::Limit)?;
            Ok(BackendMessage::AssetDrop(drop))
        }
        "time" => {
            let time = Time {
                unix_ms: f.int("unix_ms", "an integer from 0 to 9007199254740991")?,
                timezone: f.text("timezone")?,
                rule: f.text("rule")?,
            };
            f.finish()?;
            time.validate().map_err(DecodeError::Limit)?;
            Ok(BackendMessage::Time(time))
        }
        _ => Err(DecodeError::UnknownType(name)),
    }
}
