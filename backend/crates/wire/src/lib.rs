//! The wire types of milestone 2 (spec 210, ADR 0027): the screen config the web app edits and the
//! backend stores, the widget manifest of product spec 10, and the relay messages between a board and
//! the backend, with the rules a type alone cannot state, the CBOR form of the relay messages and the
//! emitter of `schemas/product/`.
//!
//! Every type that crosses a boundary derives `Serialize`, `Deserialize` and `JsonSchema`, refuses
//! unknown fields, and has a `validate` that checks every limit its schema states and the rules the
//! schema cannot state, so a value that passes `validate` validates against its schema.

pub mod api;
mod assets;
mod canonical;
mod config_depth;
pub mod emit;
pub mod fixtures;
mod manifest;
mod message;
mod problem;
mod report;
mod screen;
mod version;

pub use assets::{
    ASSET_CHUNK_BYTES, ASSET_NAME_PATTERN, BOARD_ASSET_BYTES, Fit, ImageAsset, ImageFrames,
    MAX_ASSET_BYTES, MAX_ASSET_FRAMES, MAX_DELAY_MS, MAX_HELD_ASSETS, MAX_SCREEN_ASSETS,
    MIN_DELAY_MS, frames_name, is_asset_name, is_uuid, shortest_delays,
};
pub use canonical::canonical_json;
pub use manifest::{EventDeclaration, FeedDeclaration, Size, SizeConstraints, WidgetManifest};
pub use message::{
    AssetBegin, AssetChunk, AssetDrop, AssetOutcome, AssetResult, Auth, BackendMessage,
    BoardMessage, BoardPlacement, BoardScreen, Challenge, ClaimCode, Claimed, ConfigPush,
    DecodeError, HeldAsset, Hello, MAX_TIMEZONE_BYTES, MAX_TZ_RULE_BYTES, MAX_UNIX_MS,
    RelayMessage, Time, base64url, board_name_problems, decode_backend_message, decode_base64url,
    decode_board_message, encode, is_zone_name, timezone_problems,
};
pub use problem::Problem;
pub use report::{
    LogLevel, LogLine, MAX_ERROR_DETAIL_BYTES, MAX_LOG_LINES, MAX_LOG_TEXT_BYTES, WidgetError,
    WidgetErrorKind, WidgetLogs,
};
pub use screen::{
    MAX_MESSAGE_BYTES, MAX_PLACEMENTS, Panel, Placement, ScreenConfig, WidgetRef,
    check_placement_size,
};
pub use version::is_version;

/// The command that writes `schemas/product/` and the generated TypeScript again.
pub const REGENERATE_COMMAND: &str = "pnpm -F @panelator/schema-types generate";
