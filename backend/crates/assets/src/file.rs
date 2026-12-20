//! Files under a directory.

use std::io::{self, SeekFrom};
use std::ops::Range;
use std::path::{Path, PathBuf};

use async_trait::async_trait;
use tokio::fs;
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};
use uuid::Uuid;

use crate::{AssetStore, StoreError};

/// A store in a directory of the file system.
#[derive(Debug)]
pub struct FileStore {
    root: PathBuf,
}

fn error(what: &str, e: &io::Error) -> StoreError {
    StoreError(format!("{what}: {e}"))
}

impl FileStore {
    /// A store under `root`, which is created when missing.
    ///
    /// # Errors
    /// The directory cannot be created or written.
    pub fn new(root: impl Into<PathBuf>) -> Result<Self, StoreError> {
        let root = root.into();
        std::fs::create_dir_all(&root).map_err(|e| error("cannot create the directory", &e))?;
        let probe = root.join(format!(".probe-{}", Uuid::new_v4()));
        std::fs::write(&probe, b"")
            .and_then(|()| std::fs::remove_file(&probe))
            .map_err(|e| error("cannot write in the directory", &e))?;
        Ok(Self { root })
    }

    /// The path of `key`, which must not leave the directory.
    fn path(&self, key: &str) -> Result<PathBuf, StoreError> {
        let safe = key.split('/').all(|part| {
            !part.is_empty() && part.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        });
        if safe {
            Ok(self.root.join(key))
        } else {
            Err(StoreError(format!("not a key: {key:?}")))
        }
    }

    /// Where the bytes of `key`, already checked, are before the file is whole. It is found from the
    /// key, so that deleting the key deletes what a write that was cut short left. A key holds no
    /// dot, so no two keys share one.
    fn partial(&self, key: &str) -> PathBuf {
        self.root
            .join(format!(".partial-{}", key.replace('/', ".")))
    }

    async fn move_into_place(from: &Path, to: &Path) -> io::Result<()> {
        let parent = to.parent().unwrap_or(to);
        // A delete may remove the empty directory between its creation and the rename.
        let mut tries = 0;
        loop {
            fs::create_dir_all(parent).await?;
            match fs::rename(from, to).await {
                Err(e) if e.kind() == io::ErrorKind::NotFound && tries < 3 => tries += 1,
                done => {
                    done?;
                    return fs::File::open(parent).await?.sync_all().await;
                }
            }
        }
    }
}

#[async_trait]
impl AssetStore for FileStore {
    async fn put(&self, key: &str, bytes: Vec<u8>) -> Result<(), StoreError> {
        let path = self.path(key)?;
        let temporary = self.partial(key);
        let written = async {
            let mut file = fs::File::create(&temporary).await?;
            file.write_all(&bytes).await?;
            file.sync_all().await?;
            Self::move_into_place(&temporary, &path).await
        }
        .await;
        if written.is_err() {
            let _ = fs::remove_file(&temporary).await;
        }
        written.map_err(|e| error("cannot write a file", &e))
    }

    async fn read(&self, key: &str, range: Range<u64>) -> Result<Vec<u8>, StoreError> {
        let path = self.path(key)?;
        let len = usize::try_from(range.end.saturating_sub(range.start))
            .map_err(|_| StoreError("the range is too long".into()))?;
        let read = async {
            let mut file = fs::File::open(&path).await?;
            file.seek(SeekFrom::Start(range.start)).await?;
            let mut bytes = vec![0; len];
            file.read_exact(&mut bytes).await?;
            Ok(bytes)
        }
        .await;
        read.map_err(|e| error("cannot read a file", &e))
    }

    async fn delete(&self, key: &str) -> Result<(), StoreError> {
        let path = self.path(key)?;
        for file in [&self.partial(key), &path] {
            match fs::remove_file(file).await {
                Err(e) if e.kind() != io::ErrorKind::NotFound => {
                    return Err(error("cannot delete a file", &e));
                }
                _ => {}
            }
        }
        // Fails, and may, while the directory holds other files.
        if let Some(parent) = path.parent().filter(|p| *p != self.root) {
            let _ = fs::remove_dir(parent).await;
        }
        Ok(())
    }
}
