//! The server's side of the auth crate's [`AccountStore`] (spec 231 AC-1): the trait over the
//! screen store's accounts module, and the hourly sweep (AC-15).

use std::time::Duration;

use panelator_auth::{
    Account, AccountStore, Attempt, Clock, LinkOutcome, Provider, Session, StoreFailure,
    StoreResult, TokenHash,
};
use panelator_relay::service::Relay;
use panelator_screens::{AccountRow, Store, StoreError};
use time::OffsetDateTime;
use uuid::Uuid;

/// The screen store, as the auth crate sees it, with the relay that sends a deleted account's
/// connected boards `factory_reset` (spec 232 AC-12).
#[derive(Clone)]
pub struct ServerStore(
    pub Store,
    pub Relay,
    pub Option<std::sync::Arc<dyn panelator_assets::AssetStore>>,
);

fn failure(e: &StoreError) -> StoreFailure {
    if matches!(e, StoreError::Unavailable(_)) {
        StoreFailure::Unavailable
    } else {
        tracing::error!("store error: {e}");
        StoreFailure::Other
    }
}

fn account(row: AccountRow) -> Account {
    Account {
        id: row.id,
        email: row.email,
        created_at: row.created_at,
        logins: row.logins,
    }
}

fn provider(name: &str) -> Option<Provider> {
    Provider::parse(name)
}

impl AccountStore for ServerStore {
    async fn create_login_link(
        &self,
        email: &str,
        token_hash: TokenHash,
        now: OffsetDateTime,
        expires_at: OffsetDateTime,
        per_address: i64,
        global: i64,
    ) -> StoreResult<LinkOutcome> {
        self.0
            .create_login_link(email, &token_hash, now, expires_at, per_address, global)
            .await
            .map(|o| match o {
                panelator_screens::LinkOutcome::Created => LinkOutcome::Created,
                panelator_screens::LinkOutcome::AddressLimit => LinkOutcome::AddressLimit,
                panelator_screens::LinkOutcome::GlobalLimit => LinkOutcome::GlobalLimit,
            })
            .map_err(|e| failure(&e))
    }

    async fn delete_login_link(&self, token_hash: TokenHash) -> StoreResult<()> {
        self.0
            .delete_login_link(&token_hash)
            .await
            .map_err(|e| failure(&e))
    }

    async fn consume_login_link(
        &self,
        token_hash: TokenHash,
        now: OffsetDateTime,
        session_hash: TokenHash,
        session_expires: OffsetDateTime,
    ) -> StoreResult<Option<Account>> {
        self.0
            .consume_login_link(&token_hash, now, &session_hash, session_expires)
            .await
            .map(|a| a.map(account))
            .map_err(|e| failure(&e))
    }

    async fn create_attempt(
        &self,
        provider: Provider,
        state_hash: TokenHash,
        pkce_verifier: &str,
        now: OffsetDateTime,
        expires_at: OffsetDateTime,
    ) -> StoreResult<()> {
        self.0
            .create_attempt(
                provider.as_str(),
                &state_hash,
                pkce_verifier,
                now,
                expires_at,
            )
            .await
            .map_err(|e| failure(&e))
    }

    async fn take_attempt(&self, state_hash: TokenHash) -> StoreResult<Option<Attempt>> {
        let row = self
            .0
            .take_attempt(&state_hash)
            .await
            .map_err(|e| failure(&e))?;
        Ok(row.and_then(|r| {
            Some(Attempt {
                provider: provider(&r.provider)?,
                pkce_verifier: r.pkce_verifier,
                expires_at: r.expires_at,
            })
        }))
    }

    async fn sign_in_identity(
        &self,
        provider: Provider,
        subject: &str,
        verified_email: Option<&str>,
        now: OffsetDateTime,
        session_hash: TokenHash,
        session_expires: OffsetDateTime,
    ) -> StoreResult<Option<Account>> {
        self.0
            .sign_in_identity(
                provider.as_str(),
                subject,
                verified_email,
                now,
                &session_hash,
                session_expires,
            )
            .await
            .map(|a| a.map(account))
            .map_err(|e| failure(&e))
    }

    async fn find_session(
        &self,
        token_hash: TokenHash,
        now: OffsetDateTime,
    ) -> StoreResult<Option<Session>> {
        self.0
            .find_session(&token_hash, now)
            .await
            .map(|s| {
                s.map(|s| Session {
                    account_id: s.account_id,
                    last_seen_at: s.last_seen_at,
                })
            })
            .map_err(|e| failure(&e))
    }

    async fn touch_session(
        &self,
        token_hash: TokenHash,
        now: OffsetDateTime,
        expires_at: OffsetDateTime,
    ) -> StoreResult<()> {
        self.0
            .touch_session(&token_hash, now, expires_at)
            .await
            .map_err(|e| failure(&e))
    }

    async fn delete_session(&self, token_hash: TokenHash) -> StoreResult<()> {
        self.0
            .delete_session(&token_hash)
            .await
            .map_err(|e| failure(&e))
    }

    async fn account(&self, id: Uuid) -> StoreResult<Option<Account>> {
        self.0
            .account(id)
            .await
            .map(|a| a.map(account))
            .map_err(|e| failure(&e))
    }

    async fn delete_account(&self, id: Uuid) -> StoreResult<bool> {
        let released = self
            .0
            .delete_account_with_keys(id)
            .await
            .map_err(|e| failure(&e))?;
        let Some((keys, files)) = released else {
            return Ok(false);
        };
        // After the commit: each connected board is sent `factory_reset` and closed; the others
        // get it when they next connect.
        for key in keys {
            if self.1.release(&key)
                && let Err(e) = self.0.reset_sent(&key).await
            {
                tracing::warn!("recording a reset failed: {e}");
            }
        }
        // Then the boards' files, within the request's bound; the sweep deletes what is left.
        crate::assets::delete_listed(&self.0, self.2.as_ref(), files).await;
        Ok(true)
    }
}

/// Deletes what AC-15 says to delete, now and then every `every`, until dropped or aborted.
pub async fn sweep_forever(
    store: Store,
    relay: Relay,
    files: Option<std::sync::Arc<dyn panelator_assets::AssetStore>>,
    clock: Clock,
    every: Duration,
) {
    loop {
        match store.sweep(clock(), &relay.connected_keys()).await {
            Ok(s) if s.sessions + s.links + s.attempts + s.boards + s.released_keys > 0 => {
                tracing::info!(
                    sessions = s.sessions,
                    links = s.links,
                    attempts = s.attempts,
                    boards = s.boards,
                    released_keys = s.released_keys,
                    "swept expired sign-in records, stale unclaimed boards and sent resets"
                );
            }
            Ok(_) => {}
            Err(e) => tracing::warn!("the sweep of sign-in records failed: {e}"),
        }
        if let Some(files) = &files {
            crate::assets::sweep_files(&store, files).await;
        }
        tokio::time::sleep(every).await;
    }
}
