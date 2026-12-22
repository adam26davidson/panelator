//! The filesystem store.

use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use async_trait::async_trait;
use bytes::Bytes;
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};

use crate::{AssetStore, StoreError, is_key};

/// Files under a directory, one per key. A write goes to `<key>.partial` beside the final path and
/// is renamed when whole, so that the temporary file is named by the key and `delete` removes it.
#[derive(Clone, Debug)]
pub struct FileStore {
    root: PathBuf,
}

fn failed(e: &std::io::Error) -> StoreError {
    StoreError::Failed(e.kind().to_string())
}

impl FileStore {
    /// A store under `root`, which is created and checked writable.
    ///
    /// # Errors
    /// The directory cannot be created or written.
    pub async fn open(root: impl Into<PathBuf>) -> Result<Self, StoreError> {
        let root = root.into();
        tokio::fs::create_dir_all(&root)
            .await
            .map_err(|e| failed(&e))?;
        let probe = root.join(format!(".probe-{}", uuid::Uuid::new_v4()));
        tokio::fs::write(&probe, b"")
            .await
            .map_err(|e| failed(&e))?;
        tokio::fs::remove_file(&probe)
            .await
            .map_err(|e| failed(&e))?;
        Ok(Self { root })
    }

    /// The directory.
    #[must_use]
    pub fn root(&self) -> &Path {
        &self.root
    }

    fn path(&self, key: &str) -> Result<PathBuf, StoreError> {
        if is_key(key) {
            Ok(self.root.join(key))
        } else {
            Err(StoreError::BadKey)
        }
    }
}

fn partial(path: &Path) -> PathBuf {
    let mut name = path.file_name().unwrap_or_default().to_os_string();
    name.push(".partial");
    path.with_file_name(name)
}

#[async_trait]
impl AssetStore for FileStore {
    async fn put(&self, key: &str, bytes: Bytes) -> Result<(), StoreError> {
        let path = self.path(key)?;
        let temp = partial(&path);
        if let Some(dir) = path.parent() {
            tokio::fs::create_dir_all(dir)
                .await
                .map_err(|e| failed(&e))?;
        }
        let result: std::io::Result<()> = async {
            let mut file = tokio::fs::File::create(&temp).await?;
            file.write_all(&bytes).await?;
            file.sync_all().await?;
            drop(file);
            tokio::fs::rename(&temp, &path).await
        }
        .await;
        if let Err(e) = result {
            let _ = tokio::fs::remove_file(&temp).await;
            return Err(failed(&e));
        }
        Ok(())
    }

    async fn read_range(&self, key: &str, start: u64, len: u64) -> Result<Bytes, StoreError> {
        let path = self.path(key)?;
        let mut file = tokio::fs::File::open(&path).await.map_err(|e| {
            if e.kind() == ErrorKind::NotFound {
                StoreError::NotFound
            } else {
                failed(&e)
            }
        })?;
        file.seek(std::io::SeekFrom::Start(start))
            .await
            .map_err(|e| failed(&e))?;
        let mut out = Vec::new();
        file.take(len)
            .read_to_end(&mut out)
            .await
            .map_err(|e| failed(&e))?;
        Ok(Bytes::from(out))
    }

    async fn delete(&self, key: &str) -> Result<(), StoreError> {
        let path = self.path(key)?;
        for p in [partial(&path), path] {
            match tokio::fs::remove_file(&p).await {
                Ok(()) => {}
                Err(e) if e.kind() == ErrorKind::NotFound => {}
                Err(e) => return Err(failed(&e)),
            }
        }
        Ok(())
    }
}
