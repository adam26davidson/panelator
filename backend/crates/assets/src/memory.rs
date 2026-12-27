//! A store in memory whose calls a test can make fail or hang.

use std::collections::{HashMap, HashSet};
use std::sync::Mutex;

use async_trait::async_trait;
use bytes::Bytes;

use crate::{AssetStore, StoreError};

/// A call of the interface.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Op {
    /// `put`.
    Put,
    /// `read_range`.
    Read,
    /// `delete`.
    Delete,
}

/// What a call does.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Fault {
    /// Works.
    None,
    /// Fails at once.
    Fail,
    /// Never answers.
    Hang,
}

/// The store.
#[derive(Default)]
pub struct MemoryStore {
    files: Mutex<HashMap<String, Bytes>>,
    faults: Mutex<HashMap<Op, Fault>>,
    hung_keys: Mutex<HashSet<String>>,
    held_reads: Mutex<HashSet<String>>,
    reads: Mutex<HashMap<String, usize>>,
    changed: tokio::sync::Notify,
}

impl MemoryStore {
    /// An empty store.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Makes every call of `op` do `fault` from now on.
    ///
    /// # Panics
    /// If a lock is poisoned.
    pub fn set(&self, op: Op, fault: Fault) {
        self.faults.lock().expect("faults").insert(op, fault);
    }

    /// Makes the delete of `key` hang while other keys work.
    ///
    /// # Panics
    /// If a lock is poisoned.
    pub fn hang_delete_of(&self, key: &str) {
        self.hung_keys.lock().expect("keys").insert(key.into());
    }

    /// Holds every read of `key` until [`Self::release_reads_of`]; a read counts when it starts.
    ///
    /// # Panics
    /// If a lock is poisoned.
    pub fn hold_reads_of(&self, key: &str) {
        self.held_reads.lock().expect("held").insert(key.into());
    }

    /// Lets the held reads of `key` go on, now and later.
    ///
    /// # Panics
    /// If a lock is poisoned.
    pub fn release_reads_of(&self, key: &str) {
        self.held_reads.lock().expect("held").remove(key);
        self.changed.notify_waiters();
    }

    /// How many reads of `key` have started.
    ///
    /// # Panics
    /// If a lock is poisoned.
    #[must_use]
    pub fn reads_of(&self, key: &str) -> usize {
        self.reads
            .lock()
            .expect("reads")
            .get(key)
            .copied()
            .unwrap_or(0)
    }

    /// Waits until at least `n` reads of `key` have started.
    ///
    /// # Panics
    /// If a lock is poisoned.
    pub async fn wait_for_reads(&self, key: &str, n: usize) {
        loop {
            let notified = self.changed.notified();
            tokio::pin!(notified);
            notified.as_mut().enable();
            if self.reads_of(key) >= n {
                return;
            }
            notified.await;
        }
    }

    /// The keys held, sorted.
    ///
    /// # Panics
    /// If a lock is poisoned.
    #[must_use]
    pub fn keys(&self) -> Vec<String> {
        let mut keys: Vec<String> = self.files.lock().expect("files").keys().cloned().collect();
        keys.sort();
        keys
    }

    /// The whole file under `key`.
    ///
    /// # Panics
    /// If a lock is poisoned.
    #[must_use]
    pub fn get(&self, key: &str) -> Option<Bytes> {
        self.files.lock().expect("files").get(key).cloned()
    }

    async fn gate(&self, op: Op) -> Result<(), StoreError> {
        let fault = self
            .faults
            .lock()
            .expect("faults")
            .get(&op)
            .copied()
            .unwrap_or(Fault::None);
        match fault {
            Fault::None => Ok(()),
            Fault::Fail => Err(StoreError::Failed("injected".into())),
            Fault::Hang => std::future::pending().await,
        }
    }
}

#[async_trait]
impl AssetStore for MemoryStore {
    async fn put(&self, key: &str, bytes: Bytes) -> Result<(), StoreError> {
        self.gate(Op::Put).await?;
        self.files.lock().expect("files").insert(key.into(), bytes);
        Ok(())
    }

    async fn read_range(&self, key: &str, start: u64, len: u64) -> Result<Bytes, StoreError> {
        *self
            .reads
            .lock()
            .expect("reads")
            .entry(key.into())
            .or_insert(0) += 1;
        self.changed.notify_waiters();
        loop {
            let notified = self.changed.notified();
            tokio::pin!(notified);
            notified.as_mut().enable();
            if !self.held_reads.lock().expect("held").contains(key) {
                break;
            }
            notified.await;
        }
        self.gate(Op::Read).await?;
        let files = self.files.lock().expect("files");
        let file = files.get(key).ok_or(StoreError::NotFound)?;
        let from = usize::try_from(start).unwrap_or(usize::MAX).min(file.len());
        let to = usize::try_from(start.saturating_add(len))
            .unwrap_or(usize::MAX)
            .min(file.len());
        Ok(file.slice(from..to))
    }

    async fn delete(&self, key: &str) -> Result<(), StoreError> {
        self.gate(Op::Delete).await?;
        let hung = self.hung_keys.lock().expect("keys").contains(key);
        if hung {
            std::future::pending::<()>().await;
        }
        self.files.lock().expect("files").remove(key);
        Ok(())
    }
}
