//! Accounts, sessions, login links and OAuth attempts (spec 231 AC-2, AC-7, AC-9, AC-14, AC-15).
//! Tokens arrive as their SHA-256 digests; the store never sees one in clear. Every time is a
//! parameter, so a test controls the clock.

use panelator_wire::api::LoginKind;
use time::{Duration, OffsetDateTime};
use uuid::Uuid;

use crate::{BoardKey, Result, Store};

/// An account with the ways it can sign in.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AccountRow {
    /// Its id.
    pub id: Uuid,
    /// Its address, lower-cased.
    pub email: String,
    /// When it was created.
    pub created_at: OffsetDateTime,
    /// `Email`, then the providers it has an identity for.
    pub logins: Vec<LoginKind>,
}

/// A session.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SessionRow {
    /// The account it signs in.
    pub account_id: Uuid,
    /// When it was last used.
    pub last_seen_at: OffsetDateTime,
    /// When it expires.
    pub expires_at: OffsetDateTime,
}

/// What asking for a login link came to.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LinkOutcome {
    /// The link was stored.
    Created,
    /// The address has its links of the last hour already.
    AddressLimit,
    /// The backend has its links of the last hour already.
    GlobalLimit,
}

/// A stored attempt at an OAuth login, taken (deleted) by its state.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AttemptRow {
    /// `google` or `github`.
    pub provider: String,
    /// The PKCE verifier.
    pub pkce_verifier: String,
    /// When it expires.
    pub expires_at: OffsetDateTime,
}

/// A committed account deletion: reset these keys and clean only these boards' files.
#[derive(Clone, Debug)]
pub struct DeletedAccount {
    /// Released board identities.
    pub keys: Vec<BoardKey>,
    /// Deleted board ids, used to scope post-commit file cleanup.
    pub boards: Vec<Uuid>,
}

/// What a sweep deleted.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Swept {
    /// Sessions past their expiry.
    pub sessions: u64,
    /// Login links made over an hour ago.
    pub links: u64,
    /// Attempts past their expiry.
    pub attempts: u64,
    /// Unclaimed boards not heard from for 30 days.
    pub boards: u64,
    /// Released keys whose reset was sent over 30 days ago.
    pub released_keys: u64,
}

fn provider_kind(provider: &str) -> Option<LoginKind> {
    match provider {
        "google" => Some(LoginKind::Google),
        "github" => Some(LoginKind::Github),
        _ => None,
    }
}

impl Store {
    /// Stores a login link for `email`, unless the address already has `per_address` links made
    /// within the hour before `now` or the backend has `global`.
    ///
    /// # Errors
    /// The database's failure.
    pub async fn create_login_link(
        &self,
        email: &str,
        token_hash: &[u8],
        now: OffsetDateTime,
        expires_at: OffsetDateTime,
        per_address: i64,
        global: i64,
    ) -> Result<LinkOutcome> {
        let since = now - Duration::hours(1);
        let mut tx = self.pool.begin().await?;
        sqlx::query!("SELECT pg_advisory_xact_lock(4420231)")
            .fetch_one(&mut *tx)
            .await?;
        let for_address = sqlx::query_scalar!(
            r#"SELECT count(*) AS "n!" FROM login_links WHERE email = $1 AND created_at > $2"#,
            email,
            since
        )
        .fetch_one(&mut *tx)
        .await?;
        if for_address >= per_address {
            return Ok(LinkOutcome::AddressLimit);
        }
        let all = sqlx::query_scalar!(
            r#"SELECT count(*) AS "n!" FROM login_links WHERE created_at > $1"#,
            since
        )
        .fetch_one(&mut *tx)
        .await?;
        if all >= global {
            return Ok(LinkOutcome::GlobalLimit);
        }
        sqlx::query!(
            "INSERT INTO login_links (id, email, token_hash, created_at, expires_at)
             VALUES ($1, $2, $3, $4, $5)",
            Uuid::new_v4(),
            email,
            token_hash,
            now,
            expires_at
        )
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(LinkOutcome::Created)
    }

    /// Deletes the link with this digest.
    ///
    /// # Errors
    /// The database's failure.
    pub async fn delete_login_link(&self, token_hash: &[u8]) -> Result<()> {
        sqlx::query!("DELETE FROM login_links WHERE token_hash = $1", token_hash)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// In one transaction: marks the link unused and unexpired at `now` as used, finds or creates
    /// the account with its address, sets that account's `last_login_at` and creates a session.
    /// `None` when no such link exists; of two callers with one token, one gets `Some`.
    ///
    /// # Errors
    /// The database's failure.
    pub async fn consume_login_link(
        &self,
        token_hash: &[u8],
        now: OffsetDateTime,
        session_hash: &[u8],
        session_expires: OffsetDateTime,
    ) -> Result<Option<AccountRow>> {
        let mut tx = self.pool.begin().await?;
        let email = sqlx::query_scalar!(
            "UPDATE login_links SET used_at = $2
             WHERE token_hash = $1 AND used_at IS NULL AND expires_at > $2
             RETURNING email",
            token_hash,
            now
        )
        .fetch_optional(&mut *tx)
        .await?;
        let Some(email) = email else {
            return Ok(None);
        };
        let id = upsert_account(&mut tx, &email, now).await?;
        insert_session(&mut tx, id, session_hash, now, session_expires).await?;
        let account = read_account(&mut tx, id).await?;
        tx.commit().await?;
        Ok(account)
    }

    /// Stores an OAuth attempt.
    ///
    /// # Errors
    /// The database's failure.
    pub async fn create_attempt(
        &self,
        provider: &str,
        state_hash: &[u8],
        pkce_verifier: &str,
        now: OffsetDateTime,
        expires_at: OffsetDateTime,
    ) -> Result<()> {
        sqlx::query!(
            "INSERT INTO oauth_attempts (id, provider, state_hash, pkce_verifier, created_at, expires_at)
             VALUES ($1, $2, $3, $4, $5, $6)",
            Uuid::new_v4(),
            provider,
            state_hash,
            pkce_verifier,
            now,
            expires_at
        )
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Deletes the attempt with this state digest and returns it; of two callers, one gets it.
    ///
    /// # Errors
    /// The database's failure.
    pub async fn take_attempt(&self, state_hash: &[u8]) -> Result<Option<AttemptRow>> {
        let row = sqlx::query!(
            "DELETE FROM oauth_attempts WHERE state_hash = $1
             RETURNING provider, pkce_verifier, expires_at",
            state_hash
        )
        .fetch_optional(&self.pool)
        .await?;
        Ok(row.map(|r| AttemptRow {
            provider: r.provider,
            pkce_verifier: r.pkce_verifier,
            expires_at: r.expires_at,
        }))
    }

    /// Signs a provider's person in (spec 231 AC-10), in one transaction: the account with the
    /// identity (`provider`, `subject`), else the account with `verified_email`, created when
    /// none has it, to which the identity is added. `None` when the identity is unknown and there
    /// is no verified address. An identity never moves to another account.
    ///
    /// # Errors
    /// The database's failure.
    pub async fn sign_in_identity(
        &self,
        provider: &str,
        subject: &str,
        verified_email: Option<&str>,
        now: OffsetDateTime,
        session_hash: &[u8],
        session_expires: OffsetDateTime,
    ) -> Result<Option<AccountRow>> {
        let mut tx = self.pool.begin().await?;
        let known = sqlx::query_scalar!(
            "SELECT account_id FROM login_identities WHERE provider = $1 AND subject = $2",
            provider,
            subject
        )
        .fetch_optional(&mut *tx)
        .await?;
        let id = if let Some(id) = known {
            sqlx::query!(
                "UPDATE accounts SET last_login_at = $2 WHERE id = $1",
                id,
                now
            )
            .execute(&mut *tx)
            .await?;
            id
        } else if let Some(email) = verified_email {
            let id = upsert_account(&mut tx, email, now).await?;
            sqlx::query!(
                "INSERT INTO login_identities (account_id, provider, subject, created_at)
                 VALUES ($1, $2, $3, $4) ON CONFLICT (provider, subject) DO NOTHING",
                id,
                provider,
                subject,
                now
            )
            .execute(&mut *tx)
            .await?;
            id
        } else {
            return Ok(None);
        };
        insert_session(&mut tx, id, session_hash, now, session_expires).await?;
        let account = read_account(&mut tx, id).await?;
        tx.commit().await?;
        Ok(account)
    }

    /// The session with this digest that has not expired at `now`.
    ///
    /// # Errors
    /// The database's failure.
    pub async fn find_session(
        &self,
        token_hash: &[u8],
        now: OffsetDateTime,
    ) -> Result<Option<SessionRow>> {
        let row = sqlx::query!(
            "SELECT account_id, last_seen_at, expires_at FROM sessions
             WHERE token_hash = $1 AND expires_at > $2",
            token_hash,
            now
        )
        .fetch_optional(&self.pool)
        .await?;
        Ok(row.map(|r| SessionRow {
            account_id: r.account_id,
            last_seen_at: r.last_seen_at,
            expires_at: r.expires_at,
        }))
    }

    /// Moves a session's `last_seen_at` to `now` and its expiry to `expires_at`.
    ///
    /// # Errors
    /// The database's failure.
    pub async fn touch_session(
        &self,
        token_hash: &[u8],
        now: OffsetDateTime,
        expires_at: OffsetDateTime,
    ) -> Result<()> {
        sqlx::query!(
            "UPDATE sessions SET last_seen_at = $2, expires_at = $3 WHERE token_hash = $1",
            token_hash,
            now,
            expires_at
        )
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Deletes the session with this digest.
    ///
    /// # Errors
    /// The database's failure.
    pub async fn delete_session(&self, token_hash: &[u8]) -> Result<()> {
        sqlx::query!("DELETE FROM sessions WHERE token_hash = $1", token_hash)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// The account with this id.
    ///
    /// # Errors
    /// The database's failure.
    pub async fn account(&self, id: Uuid) -> Result<Option<AccountRow>> {
        let mut conn = self.pool.acquire().await?;
        read_account(&mut conn, id).await
    }

    /// Deletes the account, with its sessions and identities (by cascade) and every login link
    /// for its address, in one transaction (spec 231 AC-14), after releasing its boards (spec 232 AC-12).
    /// `None` when there was no such account, else the keys of the boards released.
    ///
    /// # Errors
    /// The database's failure.
    pub async fn delete_account(&self, id: Uuid) -> Result<Option<Vec<BoardKey>>> {
        Ok(self
            .delete_account_with_assets(id)
            .await?
            .map(|deleted| deleted.keys))
    }

    /// Deletes an account and returns the board ids from the same transaction for bounded cleanup.
    ///
    /// # Errors
    /// The database's failure.
    pub async fn delete_account_with_assets(&self, id: Uuid) -> Result<Option<DeletedAccount>> {
        let mut tx = self.pool.begin().await?;
        let email = sqlx::query_scalar!("SELECT email FROM accounts WHERE id = $1 FOR UPDATE", id)
            .fetch_optional(&mut *tx)
            .await?;
        let Some(email) = email else {
            return Ok(None);
        };
        // The boards go with their screens; only their keys stay, with no link to the account
        // (spec 232 AC-12).
        let deleted = sqlx::query!(
            "DELETE FROM boards WHERE account_id = $1 RETURNING id, public_key",
            id
        )
        .fetch_all(&mut *tx)
        .await?;
        let boards = deleted.iter().map(|b| b.id).collect();
        let keys: Vec<Vec<u8>> = deleted.into_iter().map(|b| b.public_key).collect();
        sqlx::query!(
            "INSERT INTO released_keys (public_key) SELECT unnest($1::bytea[])
             ON CONFLICT (public_key) DO NOTHING",
            &keys
        )
        .execute(&mut *tx)
        .await?;
        sqlx::query!("DELETE FROM accounts WHERE id = $1", id)
            .execute(&mut *tx)
            .await?;
        sqlx::query!("DELETE FROM login_links WHERE email = $1", email)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(Some(DeletedAccount {
            keys: keys.into_iter().map(crate::key_of).collect(),
            boards,
        }))
    }

    /// Deletes sessions past `expires_at`, login links made over an hour before `now`, attempts
    /// past `expires_at` (spec 231 AC-15), unclaimed boards not in `connected` whose last hello is
    /// over 30 days before `now`, and released keys whose reset was sent over 30 days before `now`
    /// (spec 232 AC-13).
    ///
    /// # Errors
    /// The database's failure.
    pub async fn sweep(&self, now: OffsetDateTime, connected: &[BoardKey]) -> Result<Swept> {
        let hour_ago = now - Duration::hours(1);
        let sessions = sqlx::query!("DELETE FROM sessions WHERE expires_at <= $1", now)
            .execute(&self.pool)
            .await?
            .rows_affected();
        let links = sqlx::query!("DELETE FROM login_links WHERE created_at <= $1", hour_ago)
            .execute(&self.pool)
            .await?
            .rows_affected();
        let attempts = sqlx::query!("DELETE FROM oauth_attempts WHERE expires_at <= $1", now)
            .execute(&self.pool)
            .await?
            .rows_affected();
        let month_ago = now - Duration::days(30);
        let held: Vec<Vec<u8>> = connected.iter().map(|k| k.to_vec()).collect();
        let boards = sqlx::query!(
            "DELETE FROM boards WHERE account_id IS NULL AND last_hello_at <= $1
             AND public_key <> ALL($2::bytea[])",
            month_ago,
            &held
        )
        .execute(&self.pool)
        .await?
        .rows_affected();
        let released_keys = sqlx::query!(
            "DELETE FROM released_keys WHERE reset_sent_at <= $1",
            month_ago
        )
        .execute(&self.pool)
        .await?
        .rows_affected();
        Ok(Swept {
            sessions,
            links,
            attempts,
            boards,
            released_keys,
        })
    }
}

async fn upsert_account(
    tx: &mut sqlx::PgConnection,
    email: &str,
    now: OffsetDateTime,
) -> Result<Uuid> {
    let id = sqlx::query_scalar!(
        "INSERT INTO accounts (id, email, created_at, last_login_at) VALUES ($1, $2, $3, $3)
         ON CONFLICT (email) DO UPDATE SET last_login_at = EXCLUDED.last_login_at
         RETURNING id",
        Uuid::new_v4(),
        email,
        now
    )
    .fetch_one(tx)
    .await?;
    Ok(id)
}

async fn insert_session(
    tx: &mut sqlx::PgConnection,
    account_id: Uuid,
    token_hash: &[u8],
    now: OffsetDateTime,
    expires_at: OffsetDateTime,
) -> Result<()> {
    sqlx::query!(
        "INSERT INTO sessions (id, account_id, token_hash, created_at, last_seen_at, expires_at)
         VALUES ($1, $2, $3, $4, $4, $5)",
        Uuid::new_v4(),
        account_id,
        token_hash,
        now,
        expires_at
    )
    .execute(tx)
    .await?;
    Ok(())
}

async fn read_account(conn: &mut sqlx::PgConnection, id: Uuid) -> Result<Option<AccountRow>> {
    let Some(row) = sqlx::query!(
        "SELECT id, email, created_at FROM accounts WHERE id = $1",
        id
    )
    .fetch_optional(&mut *conn)
    .await?
    else {
        return Ok(None);
    };
    let providers = sqlx::query_scalar!(
        "SELECT provider FROM login_identities WHERE account_id = $1 ORDER BY created_at, provider",
        id
    )
    .fetch_all(&mut *conn)
    .await?;
    let mut logins = vec![LoginKind::Email];
    logins.extend(providers.iter().filter_map(|p| provider_kind(p)));
    Ok(Some(AccountRow {
        id: row.id,
        email: row.email,
        created_at: row.created_at,
        logins,
    }))
}
