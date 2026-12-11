//! `panelator-backend health` (spec 217 AC-5): asks a running backend for `/healthz`, so a
//! container needs no other tool for its health check. Over `https` it trusts exactly the
//! certificate it is given, as the listener's leaf, whatever names the certificate holds.

use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::Arc;
use std::time::Duration;

use bytes::Bytes;
use http_body_util::Empty;
use hyper_util::rt::TokioIo;
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::crypto::{CryptoProvider, ring};
use rustls::{ClientConfig, DigitallySignedStruct, SignatureScheme};
use rustls_pki_types::pem::PemObject;
use rustls_pki_types::{CertificateDer, ServerName, UnixTime};
use tokio::io::{AsyncRead, AsyncWrite};
use tokio::net::TcpStream;
use tokio_rustls::TlsConnector;

/// How long the whole check may take.
pub const LIMIT: Duration = Duration::from_secs(5);

/// Trusts one certificate as the server's leaf and still checks the handshake's signatures.
#[derive(Debug)]
struct Pinned {
    cert: CertificateDer<'static>,
    provider: Arc<CryptoProvider>,
}

impl ServerCertVerifier for Pinned {
    fn verify_server_cert(
        &self,
        end_entity: &CertificateDer<'_>,
        _intermediates: &[CertificateDer<'_>],
        _server_name: &ServerName<'_>,
        _ocsp_response: &[u8],
        _now: UnixTime,
    ) -> Result<ServerCertVerified, rustls::Error> {
        if end_entity.as_ref() == self.cert.as_ref() {
            Ok(ServerCertVerified::assertion())
        } else {
            Err(rustls::Error::General(
                "the listener's certificate is not the one given".into(),
            ))
        }
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls12_signature(
            message,
            cert,
            dss,
            &self.provider.signature_verification_algorithms,
        )
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls13_signature(
            message,
            cert,
            dss,
            &self.provider.signature_verification_algorithms,
        )
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.provider
            .signature_verification_algorithms
            .supported_schemes()
    }
}

/// The first certificate of a PEM file.
fn read_cert(path: &Path) -> Result<CertificateDer<'static>, String> {
    CertificateDer::pem_file_iter(path)
        .map_err(|e| format!("{}: {e}", path.display()))?
        .next()
        .ok_or_else(|| format!("{}: no PEM certificate found", path.display()))?
        .map_err(|e| format!("{}: {e}", path.display()))
}

struct Target {
    https: bool,
    host: String,
    port: u16,
    path: String,
}

fn parse(url: &str) -> Result<Target, String> {
    let (scheme, rest) = url
        .split_once("://")
        .ok_or_else(|| format!("{url}: not a URL"))?;
    let https = match scheme {
        "http" => false,
        "https" => true,
        _ => return Err(format!("{url}: the scheme must be http or https")),
    };
    let (authority, path) = match rest.find('/') {
        Some(i) => (&rest[..i], rest[i..].to_owned()),
        None => (rest, "/".to_owned()),
    };
    let default = if https { 443 } else { 80 };
    let (host, port) = match authority.rsplit_once(':') {
        Some((h, p)) if !p.contains(']') => (
            h.to_owned(),
            p.parse().map_err(|_| format!("{url}: bad port"))?,
        ),
        _ => (authority.to_owned(), default),
    };
    if host.is_empty() {
        return Err(format!("{url}: no host"));
    }
    Ok(Target {
        https,
        host,
        port,
        path,
    })
}

async fn get<S: AsyncRead + AsyncWrite + Unpin + Send + 'static>(
    io: S,
    target: &Target,
) -> Result<u16, String> {
    let (mut sender, conn) = hyper::client::conn::http1::handshake(TokioIo::new(io))
        .await
        .map_err(|e| e.to_string())?;
    tokio::spawn(conn);
    let request = hyper::Request::get(&target.path)
        .header(
            hyper::header::HOST,
            format!("{}:{}", target.host, target.port),
        )
        .body(Empty::<Bytes>::new())
        .map_err(|e| e.to_string())?;
    let response = sender
        .send_request(request)
        .await
        .map_err(|e| e.to_string())?;
    Ok(response.status().as_u16())
}

async fn check(target: Target, cert: Option<PathBuf>) -> Result<u16, String> {
    let pinned = match (&cert, target.https) {
        (Some(path), true) => Some(read_cert(path)?),
        (None, true) => return Err("an https URL needs --tls-cert".into()),
        (Some(path), false) => {
            read_cert(path)?;
            None
        }
        (None, false) => None,
    };
    let host = target.host.trim_start_matches('[').trim_end_matches(']');
    let tcp = TcpStream::connect((host, target.port))
        .await
        .map_err(|e| format!("connect: {e}"))?;
    match pinned {
        None => get(tcp, &target).await,
        Some(cert) => {
            let provider = Arc::new(ring::default_provider());
            let mut config = ClientConfig::builder_with_provider(provider.clone())
                .with_protocol_versions(&[&rustls::version::TLS13, &rustls::version::TLS12])
                .map_err(|e| e.to_string())?
                .dangerous()
                .with_custom_certificate_verifier(Arc::new(Pinned { cert, provider }))
                .with_no_client_auth();
            config.alpn_protocols = vec![b"http/1.1".to_vec()];
            let name = ServerName::try_from(host.to_owned()).map_err(|e| e.to_string())?;
            let tls = TlsConnector::from(Arc::new(config))
                .connect(name, tcp)
                .await
                .map_err(|e| format!("TLS: {e}"))?;
            get(tls, &target).await
        }
    }
}

/// The default URL: `/healthz` on the loopback address and the port of `listen`
/// (`PANELATOR_LISTEN`, 8080 when unset), over https when a certificate is given.
#[must_use]
pub fn default_url(listen: Option<&str>, tls: bool) -> String {
    let port = listen
        .and_then(|l| l.rsplit_once(':'))
        .and_then(|(_, p)| p.parse::<u16>().ok())
        .unwrap_or(8080);
    let scheme = if tls { "https" } else { "http" };
    format!("{scheme}://127.0.0.1:{port}/healthz")
}

/// Runs `health`: 0 when the URL answers 200 within [`LIMIT`], 1 otherwise, naming the cause.
pub async fn run(url: Option<String>, cert: Option<PathBuf>, listen: Option<String>) -> ExitCode {
    let url = url.unwrap_or_else(|| default_url(listen.as_deref(), cert.is_some()));
    let outcome = match parse(&url) {
        Ok(target) => match tokio::time::timeout(LIMIT, check(target, cert)).await {
            Ok(r) => r,
            Err(_) => Err(format!("no answer within {} seconds", LIMIT.as_secs())),
        },
        Err(e) => Err(e),
    };
    match outcome {
        Ok(200) => ExitCode::SUCCESS,
        Ok(status) => {
            eprintln!("panelator-backend health: {url} answered {status}");
            ExitCode::from(1)
        }
        Err(e) => {
            eprintln!("panelator-backend health: {url}: {e}");
            ExitCode::from(1)
        }
    }
}
