//! Storage of uploads and frames behind one trait (spec 349 AC-5, AC-6): a directory or an S3
//! bucket.

use std::fmt;
use std::ops::Range;

use async_trait::async_trait;
use uuid::Uuid;

mod file;
mod s3;

pub use file::FileStore;
pub use s3::{S3Config, S3Store};

/// A store failed. The message never holds a credential or a file's bytes.
#[derive(Debug)]
pub struct StoreError(pub String);

impl fmt::Display for StoreError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for StoreError {}

/// Files under keys. A file is there whole or not at all.
#[async_trait]
pub trait AssetStore: fmt::Debug + Send + Sync {
    /// Stores `bytes` under `key`, replacing what is there.
    async fn put(&self, key: &str, bytes: Vec<u8>) -> Result<(), StoreError>;
    /// The bytes of `range` of the file under `key`, all of them.
    async fn read(&self, key: &str, range: Range<u64>) -> Result<Vec<u8>, StoreError>;
    /// Deletes the file under `key`; a missing file is a success.
    async fn delete(&self, key: &str) -> Result<(), StoreError>;
}

/// Refuses anything other than a server-generated board/UUID key.
pub(crate) fn check_key(key: &str) -> Result<(), StoreError> {
    let mut parts = key.split('/');
    let valid_uuid = |text: Option<&str>| {
        text.is_some_and(|s| Uuid::parse_str(s).is_ok_and(|id| id.to_string() == s))
    };
    if parts.next() == Some("boards")
        && valid_uuid(parts.next())
        && valid_uuid(parts.next())
        && parts.next().is_none()
    {
        Ok(())
    } else {
        Err(StoreError("invalid asset storage key".into()))
    }
}

/// A new key for a file of a board: `boards/<board id>/<random UUID>`.
#[must_use]
pub fn new_key(board: Uuid) -> String {
    format!("boards/{board}/{}", Uuid::new_v4())
}
