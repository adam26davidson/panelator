//! The one entry of every decode and transcode (spec 349 AC-13): at most two at once and at most
//! one for an account, others wait; a wait that lasts too long is [`Error::Busy`]. This is where
//! the shared-budget stop of transcoding (`backend-shared-budget`) will act.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use tokio::sync::{OwnedSemaphorePermit, Semaphore};
use tokio::time::timeout;

use crate::Error;

/// The limits of a [`Pool`].
#[derive(Clone, Copy, Debug)]
pub struct PoolLimits {
    /// Jobs at once.
    pub total: usize,
    /// Jobs at once for one account.
    pub per_account: usize,
    /// How long a job waits for its turn.
    pub wait: Duration,
}

impl Default for PoolLimits {
    fn default() -> Self {
        Self {
            total: 2,
            per_account: 1,
            wait: Duration::from_secs(30),
        }
    }
}

/// The entry.
#[derive(Clone)]
pub struct Pool {
    limits: PoolLimits,
    total: Arc<Semaphore>,
    accounts: Arc<Mutex<HashMap<String, Arc<Semaphore>>>>,
}

impl Pool {
    /// A pool with `limits`.
    #[must_use]
    pub fn new(limits: PoolLimits) -> Self {
        Self {
            limits,
            total: Arc::new(Semaphore::new(limits.total)),
            accounts: Arc::default(),
        }
    }

    /// Waits for the account's turn: its permit and the pool's, up to the limit.
    ///
    /// A route that must read something before its job takes the turn first, reads while it holds
    /// it, and runs the job with [`Turn::run`], so that a request that waits holds nothing
    /// (spec 522 AC-1). Dropping a turn that has not run gives its permits back.
    ///
    /// # Errors
    /// [`Error::Busy`] after the wait.
    ///
    /// # Panics
    /// Only if another thread panicked holding the account map.
    pub async fn turn(&self, account: &str) -> Result<Turn, Error> {
        let account_gate = {
            let mut map = self.accounts.lock().expect("the account map");
            map.retain(|_, s| Arc::strong_count(s) > 1);
            map.entry(account.to_owned())
                .or_insert_with(|| Arc::new(Semaphore::new(self.limits.per_account)))
                .clone()
        };
        let permits = timeout(self.limits.wait, async {
            let a = account_gate.acquire_owned().await;
            let t = self.total.clone().acquire_owned().await;
            (a, t)
        })
        .await
        .map_err(|_| Error::Busy)?;
        let (Ok(a), Ok(t)) = permits else {
            return Err(Error::Busy);
        };
        Ok(Turn {
            _account: a,
            _total: t,
        })
    }

    /// Takes a turn and runs `job` in it on a blocking thread.
    ///
    /// # Errors
    /// [`Error::Busy`] after the wait; the job's own error otherwise.
    ///
    /// # Panics
    /// Only if another thread panicked holding the account map.
    pub async fn run<T: Send + 'static>(
        &self,
        account: &str,
        job: impl FnOnce() -> Result<T, Error> + Send + 'static,
    ) -> Result<T, Error> {
        self.turn(account).await?.run(job).await
    }
}

/// A turn at the pool: the account's permit and the pool's. Dropping it gives both back.
pub struct Turn {
    _account: OwnedSemaphorePermit,
    _total: OwnedSemaphorePermit,
}

impl Turn {
    /// Runs `job` on a blocking thread in this turn.
    ///
    /// The turn moves into the blocking task: a dropped caller does not stop the job, so the
    /// permits last as long as the job does (spec 349 AC-13).
    ///
    /// # Errors
    /// The job's own error.
    pub async fn run<T: Send + 'static>(
        self,
        job: impl FnOnce() -> Result<T, Error> + Send + 'static,
    ) -> Result<T, Error> {
        let result = tokio::task::spawn_blocking(move || {
            let _held = self;
            job()
        })
        .await;
        result.unwrap_or(Err(Error::Busy))
    }
}
