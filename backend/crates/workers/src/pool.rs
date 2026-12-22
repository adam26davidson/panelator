//! The one entry of every decode and transcode (spec 349 AC-13): at most two at once and at most
//! one for an account, others wait; a wait that lasts too long is [`Error::Busy`]. This is where
//! the shared-budget stop of transcoding (`backend-shared-budget`) will act.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use tokio::sync::Semaphore;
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

    /// Runs `job` on a blocking thread when the account and the pool have room, waiting up to the
    /// limit for it.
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
        // The permits move into the blocking task: a dropped caller does not stop the job, so the
        // permits must last as long as the job does (AC-13).
        let result = tokio::task::spawn_blocking(move || {
            let _held = (a, t);
            job()
        })
        .await;
        result.unwrap_or(Err(Error::Busy))
    }
}
