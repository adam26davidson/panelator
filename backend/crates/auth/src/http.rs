//! A small HTTP client for the provider calls (spec 231 AC-9, AC-10): one request over TCP, with
//! TLS (the system's roots, plus any a test adds) for `https`. Redirects are not followed.

use std::sync::Arc;
use std::time::Duration;

use http_body_util::{BodyExt, Full};
use hyper::body::Bytes;
use hyper::{Method, Request, header};
use hyper_util::rt::TokioIo;
use rustls::crypto::ring;
use rustls::{ClientConfig, RootCertStore};
use rustls_pki_types::ServerName;
use tokio::net::TcpStream;
use tokio_rustls::TlsConnector;
use url::Url;

/// The most a provider's answer may hold.
const MAX_ANSWER: usize = 1024 * 1024;

/// Why a call failed; the text never holds a URL's query, a header or a body.
#[derive(Debug)]
pub struct HttpError(pub String);

/// The client.
#[derive(Clone)]
pub struct HttpClient {
    tls: Arc<ClientConfig>,
    timeout: Duration,
}

impl std::fmt::Debug for HttpClient {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("HttpClient")
    }
}

impl HttpClient {
    /// A client trusting the system's roots, and `extra` besides.
    ///
    /// # Panics
    /// When the TLS library has no protocol version to offer.
    #[must_use]
    pub fn new(extra: &[rustls_pki_types::CertificateDer<'static>], timeout: Duration) -> Self {
        let mut roots = RootCertStore::empty();
        let native = rustls_native_certs::load_native_certs();
        roots.add_parsable_certificates(native.certs);
        for cert in extra {
            let _ = roots.add(cert.clone());
        }
        let mut config = ClientConfig::builder_with_provider(Arc::new(ring::default_provider()))
            .with_protocol_versions(&[&rustls::version::TLS13, &rustls::version::TLS12])
            .expect("TLS versions")
            .with_root_certificates(roots)
            .with_no_client_auth();
        config.alpn_protocols = vec![b"http/1.1".to_vec()];
        Self {
            tls: Arc::new(config),
            timeout,
        }
    }

    /// Sends one request and returns the status and the body.
    ///
    /// # Errors
    /// A connection, TLS or protocol failure, or the timeout.
    pub async fn send(
        &self,
        method: Method,
        url: &str,
        headers: &[(&str, String)],
        form: Option<Vec<(&str, String)>>,
    ) -> Result<(u16, Vec<u8>), HttpError> {
        tokio::time::timeout(self.timeout, self.send_inner(method, url, headers, form))
            .await
            .map_err(|_| HttpError("timed out".into()))?
    }

    async fn send_inner(
        &self,
        method: Method,
        url: &str,
        headers: &[(&str, String)],
        form: Option<Vec<(&str, String)>>,
    ) -> Result<(u16, Vec<u8>), HttpError> {
        let err = |what: &str| HttpError(what.to_string());
        let url = Url::parse(url).map_err(|_| err("the URL does not parse"))?;
        let host = url.host_str().ok_or_else(|| err("the URL has no host"))?;
        let https = match url.scheme() {
            "https" => true,
            "http" => false,
            _ => return Err(err("the URL is neither http nor https")),
        };
        let port = url
            .port_or_known_default()
            .ok_or_else(|| err("the URL has no port"))?;
        let tcp = TcpStream::connect((host.trim_matches(['[', ']']), port))
            .await
            .map_err(|_| err("cannot connect"))?;
        let target = match url.query() {
            Some(q) => format!("{}?{q}", url.path()),
            None => url.path().to_string(),
        };
        let mut builder = Request::builder()
            .method(method)
            .uri(target)
            .header(header::HOST, url.host_str().unwrap_or_default());
        for (name, value) in headers {
            builder = builder.header(*name, value.as_str());
        }
        let body = if let Some(fields) = form {
            builder = builder.header(header::CONTENT_TYPE, "application/x-www-form-urlencoded");
            let mut ser = url::form_urlencoded::Serializer::new(String::new());
            for (k, v) in fields {
                ser.append_pair(k, &v);
            }
            Bytes::from(ser.finish())
        } else {
            Bytes::new()
        };
        let request = builder
            .header(header::CONTENT_LENGTH, body.len())
            .header(header::CONNECTION, "close")
            .body(Full::new(body))
            .map_err(|_| err("the request is malformed"))?;
        if https {
            let name = ServerName::try_from(host.trim_matches(['[', ']']).to_string())
                .map_err(|_| err("the host is not a valid name"))?;
            let stream = TlsConnector::from(self.tls.clone())
                .connect(name, tcp)
                .await
                .map_err(|_| err("the TLS handshake failed"))?;
            exchange(TokioIo::new(stream), request).await
        } else {
            exchange(TokioIo::new(tcp), request).await
        }
    }
}

async fn exchange<T>(io: T, request: Request<Full<Bytes>>) -> Result<(u16, Vec<u8>), HttpError>
where
    T: hyper::rt::Read + hyper::rt::Write + Unpin + Send + 'static,
{
    let err = |what: &str| HttpError(what.to_string());
    let (mut sender, connection) = hyper::client::conn::http1::handshake(io)
        .await
        .map_err(|_| err("the HTTP handshake failed"))?;
    tokio::spawn(connection);
    let response = sender
        .send_request(request)
        .await
        .map_err(|_| err("the request failed"))?;
    let status = response.status().as_u16();
    let mut body = response.into_body();
    let mut bytes = Vec::new();
    while let Some(frame) = body.frame().await {
        let frame = frame.map_err(|_| err("the answer was cut off"))?;
        if let Some(data) = frame.data_ref() {
            bytes.extend_from_slice(data);
            if bytes.len() > MAX_ANSWER {
                return Err(err("the answer is too large"));
            }
        }
    }
    Ok((status, bytes))
}
