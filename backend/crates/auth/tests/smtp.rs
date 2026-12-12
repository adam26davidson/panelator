//! The SMTP mailer against a stand-in SMTP server on loopback that offers STARTTLS with a
//! certificate of the relay crate's `gen-cert` code (spec 231 AC-18, last bullet), and local mail
//! mode's log line (AC-6).

use std::io::Write;
use std::sync::{Arc, Mutex};

use panelator_auth::{LogMailer, Mailer, SmtpMailer};
use panelator_relay::certs;
use rustls_pki_types::pem::PemObject;
use rustls_pki_types::{CertificateDer, PrivateKeyDer};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio_rustls::TlsAcceptor;

#[derive(Default)]
struct Seen {
    commands: Vec<String>,
    data: String,
    auth: Option<String>,
}

async fn line<R: tokio::io::AsyncBufRead + Unpin>(r: &mut R) -> Option<String> {
    let mut s = String::new();
    (r.read_line(&mut s).await.ok()? > 0).then(|| s.trim_end().to_string())
}

/// One conversation. `starttls`: whether the server offers STARTTLS; on `Some(acceptor)` it
/// upgrades when asked.
async fn serve(
    stream: TcpStream,
    offer: bool,
    acceptor: Option<TlsAcceptor>,
    seen: Arc<Mutex<Seen>>,
) {
    let mut r = BufReader::new(stream);
    r.get_mut()
        .write_all(b"220 localhost ESMTP\r\n")
        .await
        .unwrap();
    let tls_done = false;
    while let Some(cmd) = line(&mut r).await {
        seen.lock()
            .unwrap()
            .commands
            .push(cmd.split(' ').next().unwrap().to_uppercase());
        let upper = cmd.to_uppercase();
        if upper.starts_with("EHLO") || upper.starts_with("HELO") {
            let mut reply = String::from("250-localhost\r\n");
            if offer && !tls_done {
                reply.push_str("250-STARTTLS\r\n");
            }
            reply.push_str("250-AUTH PLAIN\r\n250 8BITMIME\r\n");
            r.get_mut().write_all(reply.as_bytes()).await.unwrap();
        } else if upper == "STARTTLS" {
            r.get_mut().write_all(b"220 ready\r\n").await.unwrap();
            let acceptor = acceptor.clone().expect("an acceptor");
            let inner = r.into_inner();
            let tls = acceptor.accept(inner).await.expect("a TLS handshake");
            // Continue the conversation over TLS.
            Box::pin(serve_tls(tls, seen.clone())).await;
            return;
        } else if upper.starts_with("AUTH") {
            seen.lock().unwrap().auth = Some(cmd.clone());
            r.get_mut().write_all(b"235 ok\r\n").await.unwrap();
        } else if upper.starts_with("MAIL") || upper.starts_with("RCPT") {
            r.get_mut().write_all(b"250 ok\r\n").await.unwrap();
        } else if upper == "DATA" {
            r.get_mut().write_all(b"354 go\r\n").await.unwrap();
            let mut data = String::new();
            while let Some(l) = line(&mut r).await {
                if l == "." {
                    break;
                }
                data.push_str(&l);
                data.push('\n');
            }
            seen.lock().unwrap().data = data;
            r.get_mut().write_all(b"250 queued\r\n").await.unwrap();
        } else if upper == "QUIT" {
            r.get_mut().write_all(b"221 bye\r\n").await.unwrap();
            return;
        } else {
            r.get_mut().write_all(b"250 ok\r\n").await.unwrap();
        }
    }
}

async fn serve_tls(tls: tokio_rustls::server::TlsStream<TcpStream>, seen: Arc<Mutex<Seen>>) {
    // After STARTTLS the server no longer offers it.
    let mut r = BufReader::new(tls);
    while let Some(cmd) = line(&mut r).await {
        let upper = cmd.to_uppercase();
        seen.lock()
            .unwrap()
            .commands
            .push(upper.split(' ').next().unwrap().to_string());
        let w = r.get_mut();
        if upper.starts_with("EHLO") {
            w.write_all(b"250-localhost\r\n250-AUTH PLAIN\r\n250 8BITMIME\r\n")
                .await
                .unwrap();
        } else if upper.starts_with("AUTH") {
            seen.lock().unwrap().auth = Some(cmd.clone());
            w.write_all(b"235 ok\r\n").await.unwrap();
        } else if upper.starts_with("MAIL") || upper.starts_with("RCPT") {
            w.write_all(b"250 ok\r\n").await.unwrap();
        } else if upper == "DATA" {
            w.write_all(b"354 go\r\n").await.unwrap();
            let mut data = String::new();
            while let Some(l) = line(&mut r).await {
                if l == "." {
                    break;
                }
                data.push_str(&l);
                data.push('\n');
            }
            seen.lock().unwrap().data = data;
            r.get_mut().write_all(b"250 queued\r\n").await.unwrap();
        } else if upper == "QUIT" {
            r.get_mut().write_all(b"221 bye\r\n").await.unwrap();
            return;
        } else {
            r.get_mut().write_all(b"250 ok\r\n").await.unwrap();
        }
    }
}

async fn start(offer: bool) -> (u16, String, Arc<Mutex<Seen>>) {
    let set = certs::generate(&["127.0.0.1".to_string()], 1).expect("a certificate set");
    let chain: Vec<CertificateDer<'static>> =
        CertificateDer::pem_slice_iter(set.server_pem.as_bytes())
            .collect::<Result<_, _>>()
            .unwrap();
    let key = PrivateKeyDer::from_pem_slice(set.server_key_pem.as_bytes()).unwrap();
    let config = rustls::ServerConfig::builder_with_provider(Arc::new(
        rustls::crypto::ring::default_provider(),
    ))
    .with_safe_default_protocol_versions()
    .unwrap()
    .with_no_client_auth()
    .with_single_cert(chain, key)
    .unwrap();
    let acceptor = TlsAcceptor::from(Arc::new(config));
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let seen = Arc::new(Mutex::new(Seen::default()));
    let s = seen.clone();
    tokio::spawn(async move {
        loop {
            let (stream, _) = listener.accept().await.unwrap();
            tokio::spawn(serve(stream, offer, Some(acceptor.clone()), s.clone()));
        }
    });
    (port, set.ca_pem, seen)
}

/// Quoted-printable's soft line breaks and `=3D`, undone.
fn unquote(data: &str) -> String {
    data.replace("=\n", "").replace("=3D", "=")
}

#[tokio::test]
async fn the_mailer_sends_the_mail_over_starttls() {
    let (port, ca, seen) = start(true).await;
    let mailer = SmtpMailer::new(
        &format!("smtp://user:p%40ss@127.0.0.1:{port}"),
        "panelator <login@example.com>",
        Some(ca.as_bytes()),
    )
    .expect("a mailer");
    let link = "http://web.test/login/email#token=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOP";
    mailer
        .send_login_link("person@example.com", link)
        .await
        .expect("sent");
    let seen = seen.lock().unwrap();
    assert!(
        seen.commands.contains(&"STARTTLS".to_string()),
        "{:?}",
        seen.commands
    );
    assert!(seen.auth.is_some(), "credentials were offered after TLS");
    let data = unquote(&seen.data);
    assert!(data.contains("Subject: Sign in to panelator"), "{data}");
    assert!(data.contains("To: person@example.com"), "{data}");
    assert!(data.contains("login@example.com"), "{data}");
    assert!(data.contains(link), "{data}");
    assert!(
        data.contains("once") && data.contains("15 minutes") && data.contains("ignore"),
        "{data}"
    );
}

#[tokio::test]
async fn without_starttls_on_smtp_the_mailer_fails_without_sending() {
    let (port, ca, seen) = start(false).await;
    let mailer = SmtpMailer::new(
        &format!("smtp://127.0.0.1:{port}"),
        "login@example.com",
        Some(ca.as_bytes()),
    )
    .unwrap();
    let r = mailer
        .send_login_link("person@example.com", "http://x/y#token=t")
        .await;
    assert!(r.is_err());
    let seen = seen.lock().unwrap();
    assert!(seen.data.is_empty());
    assert!(
        !seen
            .commands
            .iter()
            .any(|c| c == "MAIL" || c == "RCPT" || c == "DATA" || c == "AUTH"),
        "{:?}",
        seen.commands
    );
}

#[tokio::test]
async fn an_untrusted_certificate_is_refused() {
    let (port, _ca, seen) = start(true).await;
    let mailer = SmtpMailer::new(
        &format!("smtp://127.0.0.1:{port}"),
        "login@example.com",
        None,
    )
    .unwrap();
    assert!(
        mailer
            .send_login_link("person@example.com", "http://x/y#token=t")
            .await
            .is_err()
    );
    assert!(seen.lock().unwrap().data.is_empty());
}

#[test]
fn bad_urls_and_senders_are_refused_without_the_password() {
    for url in [
        "http://u:secretpw@host:25",
        "smtp://",
        "smtp:///x",
        "not a url secretpw",
    ] {
        let e = SmtpMailer::new(url, "a@b.c", None).unwrap_err().to_string();
        assert!(!e.contains("secretpw"), "{e}");
    }
    let e = SmtpMailer::new("smtp://u:secretpw@host", "nonsense", None)
        .unwrap_err()
        .to_string();
    assert!(!e.contains("secretpw"), "{e}");
}

#[derive(Clone, Default)]
struct Buf(Arc<Mutex<Vec<u8>>>);

impl Write for Buf {
    fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(b);
        Ok(b.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

impl<'a> tracing_subscriber::fmt::MakeWriter<'a> for Buf {
    type Writer = Buf;
    fn make_writer(&'a self) -> Buf {
        self.clone()
    }
}

#[tokio::test]
async fn local_mail_mode_writes_one_warn_line() {
    let buf = Buf::default();
    let subscriber = tracing_subscriber::fmt()
        .with_writer(buf.clone())
        .with_ansi(false)
        .finish();
    let guard = tracing::subscriber::set_default(subscriber);
    LogMailer
        .send_login_link(
            "person@example.com",
            "http://web.test/login/email#token=abc",
        )
        .await
        .unwrap();
    drop(guard);
    let out = String::from_utf8(buf.0.lock().unwrap().clone()).unwrap();
    assert_eq!(out.lines().count(), 1, "{out}");
    assert!(out.contains("WARN"), "{out}");
    assert!(
        out.contains("login link for person@example.com: http://web.test/login/email#token=abc"),
        "{out}"
    );
}
