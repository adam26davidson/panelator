//! The one entry for decoding and transcoding (spec 349 AC-13).

use std::collections::HashMap;
use std::fmt;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use tokio::sync::Semaphore;
use tokio::time::{Instant, timeout_at};

/// How many jobs run at once.
const AT_ONCE: usize = 2;

/// No place came free in time.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Busy;

impl fmt::Display for Busy {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("the server is busy with other images, try again")
    }
}

impl std::error::Error for Busy {}

/// Runs jobs off the threads that serve requests: at most two at once and one for an account.
#[derive(Debug)]
pub struct Workers {
    all: Arc<Semaphore>,
    accounts: Mutex<HashMap<u128, Arc<Semaphore>>>,
    wait: Duration,
}

impl Default for Workers {
    fn default() -> Self {
        Self::new(Duration::from_secs(30))
    }
}

impl Workers {
    /// Workers whose jobs wait at most `wait` for their turn.
    #[must_use]
    pub fn new(wait: Duration) -> Self {
        Self {
            all: Arc::new(Semaphore::new(AT_ONCE)),
            accounts: Mutex::default(),
            wait,
        }
    }

    /// Runs `job` for `account` on a blocking thread when its turn comes. The job keeps its place
    /// until it ends, also when the caller goes away.
    ///
    /// # Errors
    /// [`Busy`] when the wait ran out; the job did not run.
    ///
    /// # Panics
    /// When the job panics.
    pub async fn run<T: Send + 'static>(
        &self,
        account: u128,
        job: impl FnOnce() -> T + Send + 'static,
    ) -> Result<T, Busy> {
        let deadline = Instant::now() + self.wait;
        let own = {
            let mut accounts = self.accounts.lock().unwrap_or_else(PoisonError::into_inner);
            // Only the map holds the semaphore of an account with no job running or waiting.
            accounts.retain(|_, s| Arc::strong_count(s) > 1 || s.available_permits() == 0);
            accounts
                .entry(account)
                .or_insert_with(|| Arc::new(Semaphore::new(1)))
                .clone()
        };
        // The account's turn first, so that its queue takes no place from another account.
        let own = timeout_at(deadline, own.acquire_owned())
            .await
            .map_err(|_| Busy)?
            .map_err(|_| Busy)?;
        let place = timeout_at(deadline, self.all.clone().acquire_owned())
            .await
            .map_err(|_| Busy)?
            .map_err(|_| Busy)?;
        let task = tokio::task::spawn_blocking(move || {
            let _held = (own, place);
            job()
        });
        match task.await {
            Ok(done) => Ok(done),
            Err(e) => std::panic::resume_unwind(e.into_panic()),
        }
    }
}
