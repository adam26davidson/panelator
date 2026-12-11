//! The built-in clock (spec 216): the time and, when asked, the date, in a configurable format
//! and timezone, for any layer from 25 by 8 to 128 by 32. Placement and colours:
//! `specs/216-first-builtin-widget/design/flow.md`.

#![cfg_attr(target_arch = "wasm32", no_std)]
#![forbid(unsafe_code)]

pub mod zone;
#[rustfmt::skip]
pub mod zones;
pub mod format;
pub mod layout;
pub mod settings;
