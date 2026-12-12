//! The mailers (spec 231 AC-5, AC-6): `SmtpMailer` hands the login mail to a mail server,
//! `LogMailer` writes the link to the log.

use std::future::Future;
use std::time::Duration;

use lettre::message::header::ContentType;
use lettre::transport::smtp::authentication::Credentials;
use lettre::transport::smtp::client::{Certificate, Tls, TlsParameters};
use lettre::{AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor};
use url::Url;

/// How long the mail server has to take the mail (AC-5).
pub const SMTP_TIMEOUT: Duration = Duration::from_secs(10);

/// The mail's subject.
pub const SUBJECT: &str = "Sign in to panelator";

/// Why a mail was not sent. The text never holds a credential.
#[derive(Debug)]
pub struct MailError(pub String);

impl std::fmt::Display for MailError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for MailError {}

/// Sends the mail that holds a login link.
pub trait Mailer: Send + Sync + 'static {
    /// Mails `link` to `address`, which passed the address rule.
    fn send_login_link(
        &self,
        address: &str,
        link: &str,
    ) -> impl Future<Output = Result<(), MailError>> + Send;
}

/// The plain-text body of the login mail (AC-5).
#[must_use]
pub fn body(link: &str) -> String {
    format!(
        "Open this link to sign in to panelator:\n\n{link}\n\n\
         The link works once, within 15 minutes. If you did not ask for it, ignore this mail.\n"
    )
}

/// Local mail mode (AC-6): the link goes to the log.
#[derive(Clone, Copy, Debug, Default)]
pub struct LogMailer;

impl Mailer for LogMailer {
    #[allow(clippy::unused_async_trait_impl)]
    async fn send_login_link(&self, address: &str, link: &str) -> Result<(), MailError> {
        tracing::warn!("login link for {address}: {link}");
        Ok(())
    }
}

/// Mail through an SMTP server over TLS from the start (`smtps://`) or STARTTLS, required
/// (`smtp://`).
pub struct SmtpMailer {
    transport: AsyncSmtpTransport<Tokio1Executor>,
    from: String,
}

impl std::fmt::Debug for SmtpMailer {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SmtpMailer")
            .field("from", &self.from)
            .finish_non_exhaustive()
    }
}

impl SmtpMailer {
    /// A mailer for `smtp_url` (`smtps://user:pass@host:port` or `smtp://user:pass@host:port`)
    /// sending from `from`, trusting the system's roots, and `root_pem` besides when given (a
    /// test's; the binary passes `None`).
    ///
    /// # Errors
    /// A URL of another scheme, without a host, or a sender that is not an address. The message
    /// never holds the URL's password.
    pub fn new(smtp_url: &str, from: &str, root_pem: Option<&[u8]>) -> Result<Self, MailError> {
        let url =
            Url::parse(smtp_url).map_err(|_| MailError("the SMTP URL does not parse".into()))?;
        let implicit = match url.scheme() {
            "smtps" => true,
            "smtp" => false,
            _ => {
                return Err(MailError(
                    "the SMTP URL must start with smtps:// or smtp://".into(),
                ));
            }
        };
        let host = url
            .host_str()
            .filter(|h| !h.is_empty())
            .ok_or_else(|| MailError("the SMTP URL has no host".into()))?
            .to_string();
        from.parse::<lettre::message::Mailbox>()
            .map_err(|_| MailError("the sender is not an address".into()))?;
        let mut tls = TlsParameters::builder(host.clone());
        if let Some(pem) = root_pem {
            let cert = Certificate::from_pem(pem)
                .map_err(|_| MailError("the extra root certificate is not PEM".into()))?;
            tls = tls.add_root_certificate(cert);
        }
        let tls = tls
            .build_rustls()
            .map_err(|_| MailError("the TLS configuration failed".into()))?;
        let mut builder = AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous(host)
            .port(url.port().unwrap_or(if implicit { 465 } else { 587 }))
            .tls(if implicit {
                Tls::Wrapper(tls)
            } else {
                Tls::Required(tls)
            })
            .timeout(Some(SMTP_TIMEOUT));
        if !url.username().is_empty() {
            let user = percent(url.username()).unwrap_or_default();
            let pass = percent(url.password().unwrap_or("")).unwrap_or_default();
            builder = builder.credentials(Credentials::new(user, pass));
        }
        Ok(Self {
            transport: builder.build(),
            from: from.to_string(),
        })
    }
}

/// Percent-decodes a URL's user or password.
fn percent(text: &str) -> Option<String> {
    let mut bytes = Vec::with_capacity(text.len());
    let raw = text.as_bytes();
    let mut i = 0;
    while i < raw.len() {
        if raw[i] == b'%' {
            let hex = std::str::from_utf8(raw.get(i + 1..i + 3)?).ok()?;
            bytes.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            bytes.push(raw[i]);
            i += 1;
        }
    }
    String::from_utf8(bytes).ok()
}

impl Mailer for SmtpMailer {
    async fn send_login_link(&self, address: &str, link: &str) -> Result<(), MailError> {
        let message = Message::builder()
            .from(
                self.from
                    .parse()
                    .map_err(|_| MailError("the sender is not an address".into()))?,
            )
            .to(address
                .parse()
                .map_err(|_| MailError("the address is not accepted by the mailer".into()))?)
            .subject(SUBJECT)
            .header(ContentType::TEXT_PLAIN)
            .body(body(link))
            .map_err(|_| MailError("the mail could not be built".into()))?;
        match tokio::time::timeout(SMTP_TIMEOUT, self.transport.send(message)).await {
            Ok(Ok(_)) => Ok(()),
            Ok(Err(_)) => Err(MailError(
                "the mail server refused the mail or cannot be reached".into(),
            )),
            Err(_) => Err(MailError("the mail server did not answer in time".into())),
        }
    }
}

/// The mailer the binary uses: SMTP when `--smtp-url` is set, else the log.
#[derive(Debug)]
pub enum AnyMailer {
    /// Local mail mode.
    Log(LogMailer),
    /// An SMTP server.
    Smtp(Box<SmtpMailer>),
}

impl Mailer for AnyMailer {
    async fn send_login_link(&self, address: &str, link: &str) -> Result<(), MailError> {
        match self {
            Self::Log(m) => m.send_login_link(address, link).await,
            Self::Smtp(m) => m.send_login_link(address, link).await,
        }
    }
}
