//! Decodes uploaded images and transcodes them to raw RGB frames (spec 349 AC-5, AC-9, AC-11,
//! AC-13). No database, HTTP or relay.

mod decode;
mod gate;
mod scale;

pub use decode::{Info, Invalid, inspect};
pub use gate::{Busy, Workers};
pub use scale::{Fit, Target, transcode};
