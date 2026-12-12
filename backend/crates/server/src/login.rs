//! The login options of `serve` (spec 231 AC-4): their checks, and what they set up.

use std::convert::Infallible;
use std::fmt;
use std::net::SocketAddr;
use std::str::FromStr;

use panelator_auth::{AnyMailer, Client, LogMailer, SmtpMailer};
use url::Url;

/// An option's value that is never printed: its `Debug` hides it.
#[derive(Clone)]
pub struct Secret(String);

impl FromStr for Secret {
    type Err = Infallible;
    fn from_str(s: &str) -> Result<Self, Infallible> {
        Ok(Self(s.to_string()))
    }
}

impl fmt::Debug for Secret {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("<hidden>")
    }
}

/// The login options of `serve` (AC-4); an empty value counts as unset.
#[derive(clap::Args, Debug, Clone, Default)]
pub struct LoginArgs {
    /// The backend's origin as browsers reach it: `http` or `https`, no path. Default
    /// `http://localhost:<port of --listen>`.
    #[arg(long, env = "PANELATOR_PUBLIC_URL")]
    public_url: Option<String>,
    /// The web app's base URL, where links and redirects land. Default the public URL.
    #[arg(long, env = "PANELATOR_WEB_URL")]
    web_url: Option<String>,
    /// `smtps://user:pass@host:port` (TLS from the start) or `smtp://user:pass@host:port`
    /// (STARTTLS required). Unset: login links are written to the log. Never printed or logged.
    #[arg(long, env = "PANELATOR_SMTP_URL", hide_env_values = true)]
    smtp_url: Option<Secret>,
    /// The sender of the login mail; required with --smtp-url.
    #[arg(long, env = "PANELATOR_MAIL_FROM")]
    mail_from: Option<String>,
    /// Google login: the OAuth client id; with --google-client-secret.
    #[arg(long, env = "PANELATOR_GOOGLE_CLIENT_ID")]
    google_client_id: Option<String>,
    /// Google login: the OAuth client secret. Never printed or logged.
    #[arg(long, env = "PANELATOR_GOOGLE_CLIENT_SECRET", hide_env_values = true)]
    google_client_secret: Option<Secret>,
    /// GitHub login: the OAuth client id; with --github-client-secret.
    #[arg(long, env = "PANELATOR_GITHUB_CLIENT_ID")]
    github_client_id: Option<String>,
    /// GitHub login: the OAuth client secret. Never printed or logged.
    #[arg(long, env = "PANELATOR_GITHUB_CLIENT_SECRET", hide_env_values = true)]
    github_client_secret: Option<Secret>,
}

/// What the options set up.
pub struct Login {
    /// The backend's origin, without a trailing slash.
    pub public_url: String,
    /// The web app's base URL, without a trailing slash.
    pub web_url: String,
    /// The Google client, when Google login is on.
    pub google: Option<Client>,
    /// The GitHub client, when GitHub login is on.
    pub github: Option<Client>,
    /// SMTP, or the log in local mail mode.
    pub mailer: AnyMailer,
    /// Whether mail goes to an SMTP server.
    pub smtp: bool,
}

fn set(v: Option<&String>) -> Option<&str> {
    v.map(String::as_str).filter(|s| !s.is_empty())
}

fn set_secret(v: Option<&Secret>) -> Option<&str> {
    v.map(|s| s.0.as_str()).filter(|s| !s.is_empty())
}

fn pair(
    flag: &str,
    id: Option<&String>,
    secret: Option<&Secret>,
) -> Result<Option<Client>, String> {
    match (set(id), set_secret(secret)) {
        (Some(id), Some(secret)) => Ok(Some(Client {
            id: id.to_string(),
            secret: secret.to_string(),
        })),
        (None, None) => Ok(None),
        _ => Err(format!(
            "--{flag}-client-id and --{flag}-client-secret go together: give both or neither"
        )),
    }
}

fn origin(flag: &str, text: &str, bare: bool) -> Result<String, String> {
    let bad = |what: &str| format!("--{flag} {what}");
    let url = Url::parse(text).map_err(|_| bad("is not a URL"))?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() {
        return Err(bad("must be an http or https URL with a host"));
    }
    if bare && (url.path() != "/" || url.query().is_some() || url.fragment().is_some()) {
        return Err(bad("must be an origin: no path, query or fragment"));
    }
    if !bare && (url.query().is_some() || url.fragment().is_some()) {
        return Err(bad("must have no query or fragment"));
    }
    Ok(url.as_str().trim_end_matches('/').to_string())
}

impl LoginArgs {
    /// Checks the options and builds what they set up.
    ///
    /// # Errors
    /// The cause, which never holds the SMTP URL, a client secret or any URL given.
    pub fn setup(&self, listen: SocketAddr) -> Result<Login, String> {
        let google = pair(
            "google",
            self.google_client_id.as_ref(),
            self.google_client_secret.as_ref(),
        )?;
        let github = pair(
            "github",
            self.github_client_id.as_ref(),
            self.github_client_secret.as_ref(),
        )?;
        let public_url = match set(self.public_url.as_ref()) {
            Some(u) => origin("public-url", u, true)?,
            None => format!("http://localhost:{}", listen.port()),
        };
        let web_url = match set(self.web_url.as_ref()) {
            Some(u) => origin("web-url", u, false)?,
            None => public_url.clone(),
        };
        let (mailer, smtp) = match set_secret(self.smtp_url.as_ref()) {
            Some(url) => {
                let from = set(self.mail_from.as_ref())
                    .ok_or("--mail-from is required with --smtp-url")?;
                let from = panelator_auth::normalize_address(from)
                    .ok_or("--mail-from is not an address")?;
                let mailer =
                    SmtpMailer::new(url, &from, None).map_err(|e| format!("--smtp-url: {e}"))?;
                (AnyMailer::Smtp(Box::new(mailer)), true)
            }
            None => (AnyMailer::Log(LogMailer), false),
        };
        Ok(Login {
            public_url,
            web_url,
            google,
            github,
            mailer,
            smtp,
        })
    }
}
