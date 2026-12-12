//! Accounts and login (spec 231): the email link, Google and GitHub flows, the session cookie and
//! the check that a request is signed in, the mailers, and the axum routes under `/api/v0/auth/`
//! and `/api/v0/account`. The crate depends on no sqlx: it reaches the store through
//! [`AccountStore`], which the server implements.
//!
//! No log line of this crate holds an address (except local mail mode's), a token, a state, a code
//! or a secret, and no provider token is kept.

mod address;
mod http;
mod mail;
mod providers;
mod routes;
mod store;
mod token;

use std::fmt;
use std::sync::Arc;

use time::OffsetDateTime;

pub use address::normalize as normalize_address;
pub use http::{HttpClient, HttpError};
pub use mail::{AnyMailer, LogMailer, MailError, Mailer, SmtpMailer};
pub use providers::{Endpoints, Person, Providers};
pub use routes::SignedIn;
pub use store::{
    Account, AccountStore, Attempt, LinkOutcome, Provider, Session, StoreFailure, StoreResult,
};
pub use token::{TokenHash, hash as hash_token, new_token, pkce_challenge};

/// The clock the flows read, so a test controls expiry.
pub type Clock = Arc<dyn Fn() -> OffsetDateTime + Send + Sync>;

/// The system's clock.
#[must_use]
pub fn system_clock() -> Clock {
    Arc::new(OffsetDateTime::now_utc)
}

/// An OAuth client registered at a provider.
#[derive(Clone)]
pub struct Client {
    /// The client id.
    pub id: String,
    /// The client secret; never printed or logged.
    pub secret: String,
}

impl fmt::Debug for Client {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Client")
            .field("id", &self.id)
            .finish_non_exhaustive()
    }
}

/// How the flows are set up.
#[derive(Clone)]
pub struct AuthConfig {
    /// The backend's origin as browsers reach it, `http` or `https`, no path, no trailing slash.
    pub public_url: String,
    /// The web app's base URL, no trailing slash.
    pub web_url: String,
    /// Google login is on when set.
    pub google: Option<Client>,
    /// GitHub login is on when set.
    pub github: Option<Client>,
    /// The providers' endpoints.
    pub providers: Providers,
    /// The clock.
    pub clock: Clock,
}

impl fmt::Debug for AuthConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("AuthConfig")
            .field("public_url", &self.public_url)
            .field("web_url", &self.web_url)
            .field("google", &self.google)
            .field("github", &self.github)
            .finish_non_exhaustive()
    }
}

struct Inner<S, M> {
    store: S,
    mailer: M,
    config: AuthConfig,
    http: HttpClient,
    secure: bool,
}

/// The login flows over a store and a mailer.
pub struct Auth<S, M> {
    inner: Arc<Inner<S, M>>,
}

impl<S, M> Clone for Auth<S, M> {
    fn clone(&self) -> Self {
        Self {
            inner: self.inner.clone(),
        }
    }
}

impl<S: AccountStore, M: Mailer> Auth<S, M> {
    /// The flows over `store` and `mailer`.
    #[must_use]
    pub fn new(store: S, mailer: M, config: AuthConfig) -> Self {
        let secure = config.public_url.starts_with("https://");
        Self {
            inner: Arc::new(Inner {
                store,
                mailer,
                http: HttpClient::new(&[], routes::PROVIDER_TIMEOUT),
                secure,
                config,
            }),
        }
    }
}
