//! The relay domain. It holds two things:
//!
//! - [`service`], the relay proper (spec 217): the WebSocket endpoint a board dials, which reads its
//!   hello and pushes its applied screen in the wire types of spec 210. The backend serves it.
//! - The relay stub of spec 111 (the binary `panelator-relay-stub` and the other modules): test
//!   equipment that loads a board with traffic for the HIL suite. Nothing it sends or accepts is the
//!   relay protocol.

pub mod app;
mod assets;
pub mod cbor;
pub mod certs;
pub mod challenge;
pub(crate) mod cli;
mod connection;
pub mod events;
pub mod push;
pub mod reports;
pub mod server;
pub mod service;
pub use assets::{Applied, AppliedFrames};
mod sha256;
pub mod tls;
mod traffic;
