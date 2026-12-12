//! The trait the server implements over the store (spec 231 AC-1, section 4): the auth crate
//! depends on no sqlx and reaches the database through it. Tokens arrive as digests; every time is
//! a parameter, so a test controls the clock.

use std::future::Future;

use panelator_wire::api::LoginKind;
use time::OffsetDateTime;
use uuid::Uuid;

use crate::TokenHash;

/// A provider of a login.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Provider {
    /// Google.
    Google,
    /// GitHub.
    Github,
}

impl Provider {
    /// The name in the routes and the tables.
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Google => "google",
            Self::Github => "github",
        }
    }

    /// The provider a route's name means.
    #[must_use]
    pub fn parse(name: &str) -> Option<Self> {
        match name {
            "google" => Some(Self::Google),
            "github" => Some(Self::Github),
            _ => None,
        }
    }
}

/// An account with the ways it can sign in.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Account {
    /// Its id.
    pub id: Uuid,
    /// Its address.
    pub email: String,
    /// When it was created.
    pub created_at: OffsetDateTime,
    /// `Email`, then the providers it has an identity for.
    pub logins: Vec<LoginKind>,
}

/// A session.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Session {
    /// The account it signs in.
    pub account_id: Uuid,
    /// When it was last used.
    pub last_seen_at: OffsetDateTime,
}

/// What asking for a login link came to in the store.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LinkOutcome {
    /// The link was stored.
    Created,
    /// The address has its links of the last hour.
    AddressLimit,
    /// The backend has its links of the last hour.
    GlobalLimit,
}

/// An OAuth attempt, taken from the store by its state.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Attempt {
    /// Whose login it began.
    pub provider: Provider,
    /// The PKCE verifier.
    pub pkce_verifier: String,
    /// When it expires.
    pub expires_at: OffsetDateTime,
}

/// A store failure.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StoreFailure {
    /// The database cannot be reached; nothing was changed.
    Unavailable,
    /// Any other failure.
    Other,
}

/// What the store answers.
pub type StoreResult<T> = Result<T, StoreFailure>;

/// The store of accounts, each operation in the transaction AC-7, AC-9 and AC-14 ask for.
pub trait AccountStore: Clone + Send + Sync + 'static {
    /// Stores a login link unless the address has `per_address` links made in the hour before
    /// `now` or the backend has `global`.
    fn create_login_link(
        &self,
        email: &str,
        token_hash: TokenHash,
        now: OffsetDateTime,
        expires_at: OffsetDateTime,
        per_address: i64,
        global: i64,
    ) -> impl Future<Output = StoreResult<LinkOutcome>> + Send;

    /// Deletes a link.
    fn delete_login_link(
        &self,
        token_hash: TokenHash,
    ) -> impl Future<Output = StoreResult<()>> + Send;

    /// In one transaction: uses the link (unused and unexpired at `now`), finds or creates the
    /// account with its address, sets `last_login_at` and creates a session. `None` when the link
    /// is unknown, used or expired; of two calls with one token, one gets `Some`.
    fn consume_login_link(
        &self,
        token_hash: TokenHash,
        now: OffsetDateTime,
        session_hash: TokenHash,
        session_expires: OffsetDateTime,
    ) -> impl Future<Output = StoreResult<Option<Account>>> + Send;

    /// Stores an OAuth attempt.
    fn create_attempt(
        &self,
        provider: Provider,
        state_hash: TokenHash,
        pkce_verifier: &str,
        now: OffsetDateTime,
        expires_at: OffsetDateTime,
    ) -> impl Future<Output = StoreResult<()>> + Send;

    /// Deletes the attempt and returns it; of two calls, one gets it.
    fn take_attempt(
        &self,
        state_hash: TokenHash,
    ) -> impl Future<Output = StoreResult<Option<Attempt>>> + Send;

    /// In one transaction: the account with the identity, else the account with the verified
    /// address (created when none), to which the identity is added; then a session. `None` when
    /// the identity is unknown and there is no verified address. An identity never moves.
    fn sign_in_identity(
        &self,
        provider: Provider,
        subject: &str,
        verified_email: Option<&str>,
        now: OffsetDateTime,
        session_hash: TokenHash,
        session_expires: OffsetDateTime,
    ) -> impl Future<Output = StoreResult<Option<Account>>> + Send;

    /// The session that has not expired at `now`.
    fn find_session(
        &self,
        token_hash: TokenHash,
        now: OffsetDateTime,
    ) -> impl Future<Output = StoreResult<Option<Session>>> + Send;

    /// Moves a session's `last_seen_at` to `now` and its expiry on.
    fn touch_session(
        &self,
        token_hash: TokenHash,
        now: OffsetDateTime,
        expires_at: OffsetDateTime,
    ) -> impl Future<Output = StoreResult<()>> + Send;

    /// Deletes a session.
    fn delete_session(&self, token_hash: TokenHash)
    -> impl Future<Output = StoreResult<()>> + Send;

    /// Reads an account.
    fn account(&self, id: Uuid) -> impl Future<Output = StoreResult<Option<Account>>> + Send;

    /// Deletes an account and everything it owns (AC-14), in one transaction.
    fn delete_account(&self, id: Uuid) -> impl Future<Output = StoreResult<bool>> + Send;
}
