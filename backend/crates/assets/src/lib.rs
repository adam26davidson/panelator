//! The storage of asset files behind one interface (spec 349 AC-5, AC-6): a filesystem store for
//! tests and self-hosters, an S3 store for the hosted instance, and a memory store whose calls a
//! test can make fail or hang.
//!
//! A key is `boards/<board id>/<random UUID>` and holds nothing a user typed. A file is there whole
//! or not at all: a write that is cut short leaves nothing that deleting the same key does not
//! remove.

mod file;
mod memory;
mod s3;

use std::fmt;

use async_trait::async_trait;
use bytes::Bytes;

pub use file::FileStore;
pub use memory::{Fault, MemoryStore, Op};
pub use s3::{S3Config, S3Store};

/// Why a storage call failed. It holds no credential and no file content.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum StoreError {
    /// The key names no file.
    NotFound,
    /// The key is not of the form of [`key`].
    BadKey,
    /// The storage failed or did not answer in time.
    Failed(String),
}

impl fmt::Display for StoreError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NotFound => f.write_str("no such file"),
            Self::BadKey => f.write_str("not a storage key"),
            Self::Failed(m) => write!(f, "storage failed: {m}"),
        }
    }
}

impl std::error::Error for StoreError {}

/// A new key for a file of `board` (a UUID's text): `boards/<board>/<random UUID>`.
#[must_use]
pub fn key(board: &str) -> String {
    format!("boards/{board}/{}", uuid::Uuid::new_v4())
}

/// Whether `key` has the form `boards/<segment>/<segment>`, each segment `[A-Za-z0-9-]+`.
#[must_use]
pub fn is_key(key: &str) -> bool {
    let parts: Vec<&str> = key.split('/').collect();
    parts.len() == 3
        && parts[0] == "boards"
        && parts[1..]
            .iter()
            .all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'))
}

/// The interface of every store.
#[async_trait]
pub trait AssetStore: Send + Sync {
    /// Stores `bytes` under `key`, replacing a file there. The file is there whole or not at all.
    ///
    /// # Errors
    /// [`StoreError`].
    async fn put(&self, key: &str, bytes: Bytes) -> Result<(), StoreError>;

    /// Reads `len` bytes of the file from `start` (fewer at its end).
    ///
    /// # Errors
    /// [`StoreError::NotFound`] when there is no file, otherwise [`StoreError`].
    async fn read_range(&self, key: &str, start: u64, len: u64) -> Result<Bytes, StoreError>;

    /// Deletes the file; deleting a missing file succeeds. Also removes what a write cut short
    /// left for this key.
    ///
    /// # Errors
    /// [`StoreError`].
    async fn delete(&self, key: &str) -> Result<(), StoreError>;
}
