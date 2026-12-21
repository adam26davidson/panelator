//! The server's side of the auth crate's [`AccountStore`] (spec 231 AC-1): the trait over the
//! screen store's accounts module, and the hourly sweep (AC-15).

use std::sync::Arc;
use std::time::Duration;

use panelator_auth::{
    Account, AccountStore, Attempt, Clock, LinkOutcome, Provider, Session, StoreFailure,
    StoreResult, TokenHash,
};
use panelator_relay::service::Relay;
use panelator_screens::{AccountRow, Store, StoreError};
use time::OffsetDateTime;
use uuid::Uuid;

use crate::assets::Assets;

/// The screen store, as the auth crate sees it, with the relay that sends a deleted account's
/// connected boards `factory_reset` (spec 232 AC-12).
#[derive(Clone)]
pub struct ServerStore(pub Store, pub Relay, pub Arc<Assets>);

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
        // Own the committed mutation through notification and bookkeeping even if HTTP is
        // cancelled. No storage I/O may delay notification of any of the released boards.
        let this = self.clone();
        tokio::spawn(async move {
            let deleted = this
                .0
                .delete_account_with_assets(id)
                .await
                .map_err(|e| failure(&e))?;
            let Some(deleted) = deleted else {
                return Ok(false);
            };
            let sent: Vec<_> = deleted
                .keys
                .iter()
                .filter(|key| this.1.release(key))
                .collect();
            for key in sent {
                if let Err(e) = this.0.reset_sent(key).await {
                    tracing::warn!("recording a reset failed: {e}");
                }
            }
            this.2.delete_boards(&deleted.boards).await;
            Ok(true)
        })
        .await
        .unwrap_or(Err(StoreFailure::Other))
    }
}

/// Deletes what AC-15 says to delete, now and then every `every`, until dropped or aborted.
pub async fn sweep_forever(
    store: Store,
    relay: Relay,
    assets: Arc<Assets>,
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
        // Files due: those of swept boards, of writes that never finished and of deletes that
        // failed (spec 349 AC-7).
        assets.delete_due().await;
        tokio::time::sleep(every).await;
    }
}
