//! Decoding and transcoding of uploaded images and gifs (spec 349 AC-5, AC-9, AC-11, AC-13).
//!
//! Knows no database, HTTP or relay. [`inspect`] decodes a whole upload once and reports what the
//! API stores about it; [`transcode`] turns an upload into the raw RGB frames a placement draws;
//! [`Pool`] is the one entry through which the server runs either, off its request threads.

mod container;
mod decode;
mod pool;
mod transcode;

use std::fmt;

pub use decode::{Format, Inspected, inspect, sniff};
pub use panelator_wire::Fit;
pub use pool::{Pool, PoolLimits, Turn};
pub use transcode::{Frames, frame_bytes, max_frames_within, transcode};

/// Why a job did not give a result.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Error {
    /// The file breaks a rule of spec 349 AC-9; the message names the rule and its number.
    Invalid(String),
    /// The job waited for its turn longer than the pool allows (AC-13).
    Busy,
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Invalid(message) => f.write_str(message),
            Self::Busy => f.write_str("the image workers are busy"),
        }
    }
}

impl std::error::Error for Error {}

/// A side of an upload is at most this many pixels (AC-9 rule 2).
pub const MAX_SIDE: u32 = 8192;
/// An upload's picture is at most this many pixels (AC-9 rule 2).
pub const MAX_PIXELS: u64 = 25_000_000;
/// A gif's picture times its frames is at most this many pixels (AC-9 rule 3).
pub const MAX_GIF_WORK: u64 = 500_000_000;

pub(crate) fn invalid(rule: u8, message: impl fmt::Display) -> Error {
    Error::Invalid(format!(
        "rule {rule} of the upload rules (spec 349 AC-9): {message}"
    ))
}
