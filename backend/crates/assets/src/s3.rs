//! The S3 store: a small client of this crate's own (ADR 0040). It needs only PUT, ranged GET and
//! DELETE of single objects, signs with AWS Signature Version 4 and parses no XML.

use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use bytes::Bytes;
use http_body_util::{BodyExt, Full};
use hyper::{Method, Request, header};
use hyper_util::rt::TokioIo;
use ring::{digest, hmac};
use rustls::crypto::ring as ring_provider;
use rustls::{ClientConfig, RootCertStore};
use rustls_pki_types::ServerName;
use time::OffsetDateTime;
use tokio::net::TcpStream;
use tokio::sync::Mutex;
use tokio_rustls::TlsConnector;
use url::Url;

use crate::{AssetStore, StoreError, is_key};

/// How long one S3 call may take, connecting and the answer included.
const CALL: Duration = Duration::from_secs(20);
/// The most an answer may hold (a range read is at most a few chunks).
const MAX_ANSWER: usize = 8 * 1024 * 1024;
/// Credentials are renewed this long before they expire.
const RENEW_AHEAD: Duration = Duration::from_secs(300);
const IMDS: &str = "http://169.254.169.254";

/// Where the bucket is.
#[derive(Clone)]
pub struct S3Config {
    /// The bucket's name.
    pub bucket: String,
    /// Its region.
    pub region: String,
    /// Another S3 server, for example `MinIO`; optional. Addressed path-style.
    pub endpoint: Option<String>,
    /// Credentials given outright (tests); otherwise AWS's standard environment variables or the
    /// instance's role are used.
    pub credentials: Option<(String, String)>,
    /// The instance metadata service's address (tests); otherwise `AWS_EC2_METADATA_SERVICE_ENDPOINT`
    /// or the usual link-local address.
    pub metadata_endpoint: Option<String>,
}

// Not derived: the credentials must never reach a log.
impl std::fmt::Debug for S3Config {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("S3Config")
            .field("bucket", &self.bucket)
            .field("region", &self.region)
            .finish_non_exhaustive()
    }
}

#[derive(Clone)]
struct Credentials {
    id: String,
    secret: String,
    token: Option<String>,
    expires: Option<OffsetDateTime>,
}

/// Files in a bucket, one object per key.
pub struct S3Store {
    bucket: String,
    region: String,
    base: Url,
    path_style: bool,
    tls: Arc<ClientConfig>,
    fixed: Option<Credentials>,
    cached: Mutex<Option<Credentials>>,
    imds: String,
}

impl std::fmt::Debug for S3Store {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("S3Store")
            .field("bucket", &self.bucket)
            .finish_non_exhaustive()
    }
}

fn failed(what: &str) -> StoreError {
    StoreError::Failed(what.to_string())
}

fn hmac_sha256(key: &[u8], data: &[u8]) -> hmac::Tag {
    hmac::sign(&hmac::Key::new(hmac::HMAC_SHA256, key), data)
}

fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write;
    bytes.iter().fold(String::new(), |mut s, b| {
        let _ = write!(s, "{b:02x}");
        s
    })
}

fn sha256_hex(data: &[u8]) -> String {
    hex(digest::digest(&digest::SHA256, data).as_ref())
}

fn amz_date(now: OffsetDateTime) -> (String, String) {
    let date = format!(
        "{:04}{:02}{:02}",
        now.year(),
        u8::from(now.month()),
        now.day()
    );
    let stamp = format!(
        "{date}T{:02}{:02}{:02}Z",
        now.hour(),
        now.minute(),
        now.second()
    );
    (date, stamp)
}

/// The `Authorization` header's value for a request without a query string (AWS Signature
/// Version 4). `headers` are the lower-case names and values to sign, sorted by name.
fn authorization(
    creds: &Credentials,
    region: &str,
    method: &str,
    path: &str,
    headers: &[(&str, String)],
    payload_hash: &str,
    now: OffsetDateTime,
) -> String {
    use std::fmt::Write;
    let (date, stamp) = amz_date(now);
    let names: Vec<&str> = headers.iter().map(|(n, _)| *n).collect();
    let signed = names.join(";");
    let mut canonical = format!("{method}\n{path}\n\n");
    for (n, v) in headers {
        let _ = writeln!(canonical, "{n}:{}", v.trim());
    }
    let _ = write!(canonical, "\n{signed}\n{payload_hash}");
    let scope = format!("{date}/{region}/s3/aws4_request");
    let to_sign = format!(
        "AWS4-HMAC-SHA256\n{stamp}\n{scope}\n{}",
        sha256_hex(canonical.as_bytes())
    );
    let k = hmac_sha256(format!("AWS4{}", creds.secret).as_bytes(), date.as_bytes());
    let k = hmac_sha256(k.as_ref(), region.as_bytes());
    let k = hmac_sha256(k.as_ref(), b"s3");
    let k = hmac_sha256(k.as_ref(), b"aws4_request");
    let signature = hex(hmac_sha256(k.as_ref(), to_sign.as_bytes()).as_ref());
    format!(
        "AWS4-HMAC-SHA256 Credential={}/{scope}, SignedHeaders={signed}, Signature={signature}",
        creds.id
    )
}

impl S3Store {
    /// A store for `config`.
    ///
    /// # Errors
    /// The configuration is refused.
    ///
    /// # Panics
    /// When the TLS library has no protocol version to offer.
    pub fn new(config: &S3Config) -> Result<Self, StoreError> {
        let refused = || failed("the S3 configuration is refused");
        let (base, path_style) = match &config.endpoint {
            Some(endpoint) => (Url::parse(endpoint).map_err(|_| refused())?, true),
            None => (
                Url::parse(&format!(
                    "https://{}.s3.{}.amazonaws.com",
                    config.bucket, config.region
                ))
                .map_err(|_| refused())?,
                false,
            ),
        };
        if !matches!(base.scheme(), "http" | "https") || base.host_str().is_none() {
            return Err(refused());
        }
        let mut roots = RootCertStore::empty();
        roots.add_parsable_certificates(rustls_native_certs::load_native_certs().certs);
        let mut tls =
            ClientConfig::builder_with_provider(Arc::new(ring_provider::default_provider()))
                .with_protocol_versions(&[&rustls::version::TLS13, &rustls::version::TLS12])
                .expect("TLS versions")
                .with_root_certificates(roots)
                .with_no_client_auth();
        tls.alpn_protocols = vec![b"http/1.1".to_vec()];
        let env = |name: &str| std::env::var(name).ok().filter(|v| !v.is_empty());
        let fixed = match &config.credentials {
            Some((id, secret)) => Some(Credentials {
                id: id.clone(),
                secret: secret.clone(),
                token: None,
                expires: None,
            }),
            None => env("AWS_ACCESS_KEY_ID")
                .zip(env("AWS_SECRET_ACCESS_KEY"))
                .map(|(id, secret)| Credentials {
                    id,
                    secret,
                    token: env("AWS_SESSION_TOKEN"),
                    expires: None,
                }),
        };
        Ok(Self {
            bucket: config.bucket.clone(),
            region: config.region.clone(),
            base,
            path_style,
            tls: Arc::new(tls),
            fixed,
            cached: Mutex::new(None),
            imds: config
                .metadata_endpoint
                .clone()
                .or_else(|| env("AWS_EC2_METADATA_SERVICE_ENDPOINT"))
                .unwrap_or_else(|| IMDS.to_string()),
        })
    }

    /// One request, no redirects; gives the status and body.
    async fn http(
        &self,
        method: Method,
        url: &Url,
        headers: &[(String, String)],
        body: Bytes,
    ) -> Result<(u16, Bytes), StoreError> {
        let call = async {
            let host = url.host_str().ok_or_else(|| failed("no host"))?;
            let host = host.trim_matches(['[', ']']);
            let port = url
                .port_or_known_default()
                .ok_or_else(|| failed("no port"))?;
            let tcp = TcpStream::connect((host, port))
                .await
                .map_err(|_| failed("cannot connect"))?;
            let target = url[url::Position::BeforePath..].to_string();
            let mut builder = Request::builder().method(method).uri(target);
            for (n, v) in headers {
                builder = builder.header(n.as_str(), v.as_str());
            }
            let request = builder
                .header(header::CONTENT_LENGTH, body.len())
                .header(header::CONNECTION, "close")
                .body(Full::new(body))
                .map_err(|_| failed("the request is malformed"))?;
            if url.scheme() == "https" {
                let name = ServerName::try_from(host.to_string())
                    .map_err(|_| failed("the host is not a valid name"))?;
                let stream = TlsConnector::from(self.tls.clone())
                    .connect(name, tcp)
                    .await
                    .map_err(|_| failed("the TLS handshake failed"))?;
                exchange(TokioIo::new(stream), request).await
            } else {
                exchange(TokioIo::new(tcp), request).await
            }
        };
        tokio::time::timeout(CALL, call)
            .await
            .map_err(|_| failed("the S3 call timed out"))?
    }

    async fn credentials(&self) -> Result<Credentials, StoreError> {
        if let Some(c) = &self.fixed {
            return Ok(c.clone());
        }
        let mut cached = self.cached.lock().await;
        if let Some(c) = cached.as_ref() {
            let fresh = c
                .expires
                .is_some_and(|e| e > OffsetDateTime::now_utc() + RENEW_AHEAD);
            if fresh {
                return Ok(c.clone());
            }
        }
        let c = self.role_credentials().await?;
        *cached = Some(c.clone());
        Ok(c)
    }

    /// The instance's role, through the metadata service (`IMDSv2`).
    async fn role_credentials(&self) -> Result<Credentials, StoreError> {
        let no = || {
            failed(
                "no S3 credentials: set AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY or use an instance role",
            )
        };
        let url = |path: &str| Url::parse(&format!("{}{path}", self.imds)).map_err(|_| no());
        let (status, token) = self
            .http(
                Method::PUT,
                &url("/latest/api/token")?,
                &[(
                    "x-aws-ec2-metadata-token-ttl-seconds".into(),
                    "21600".into(),
                )],
                Bytes::new(),
            )
            .await
            .map_err(|_| no())?;
        if status != 200 {
            return Err(no());
        }
        let hdr = vec![(
            "x-aws-ec2-metadata-token".to_string(),
            String::from_utf8_lossy(&token).into_owned(),
        )];
        let base = "/latest/meta-data/iam/security-credentials/";
        let (status, role) = self
            .http(Method::GET, &url(base)?, &hdr, Bytes::new())
            .await
            .map_err(|_| no())?;
        let role = String::from_utf8_lossy(&role);
        let role = role.lines().next().unwrap_or("").trim().to_string();
        if status != 200 || role.is_empty() {
            return Err(no());
        }
        let (status, doc) = self
            .http(
                Method::GET,
                &url(&format!("{base}{role}"))?,
                &hdr,
                Bytes::new(),
            )
            .await
            .map_err(|_| no())?;
        let json: serde_json::Value = serde_json::from_slice(&doc).map_err(|_| no())?;
        let text = |k: &str| json.get(k).and_then(|v| v.as_str()).map(str::to_owned);
        let expires = text("Expiration").and_then(|e| {
            OffsetDateTime::parse(&e, &time::format_description::well_known::Rfc3339).ok()
        });
        match (status, text("AccessKeyId"), text("SecretAccessKey")) {
            (200, Some(id), Some(secret)) => Ok(Credentials {
                id,
                secret,
                token: text("Token"),
                expires,
            }),
            _ => Err(no()),
        }
    }

    /// A signed request for `key`; gives the status and body.
    async fn call(
        &self,
        method: Method,
        key: &str,
        range: Option<String>,
        body: Bytes,
    ) -> Result<(u16, Bytes), StoreError> {
        if !is_key(key) {
            return Err(StoreError::BadKey);
        }
        let creds = self.credentials().await?;
        let path = if self.path_style {
            let prefix = self.base.path().trim_end_matches('/');
            format!("{prefix}/{}/{key}", self.bucket)
        } else {
            format!("/{key}")
        };
        let mut url = self.base.clone();
        url.set_path(&path);
        let host = match url.port() {
            Some(p) => format!("{}:{p}", url.host_str().unwrap_or_default()),
            None => url.host_str().unwrap_or_default().to_string(),
        };
        let payload_hash = sha256_hex(&body);
        let now = OffsetDateTime::now_utc();
        let (_, stamp) = amz_date(now);
        let mut signed = vec![("host", host)];
        if let Some(r) = &range {
            signed.push(("range", r.clone()));
        }
        signed.push(("x-amz-content-sha256", payload_hash.clone()));
        signed.push(("x-amz-date", stamp));
        if let Some(t) = &creds.token {
            signed.push(("x-amz-security-token", t.clone()));
        }
        let auth = authorization(
            &creds,
            &self.region,
            method.as_str(),
            url.path(),
            &signed,
            &payload_hash,
            now,
        );
        let mut headers: Vec<(String, String)> = signed
            .into_iter()
            .map(|(n, v)| (n.to_string(), v))
            .collect();
        headers.push(("authorization".into(), auth));
        self.http(method, &url, &headers, body).await
    }
}

async fn exchange<T>(io: T, request: Request<Full<Bytes>>) -> Result<(u16, Bytes), StoreError>
where
    T: hyper::rt::Read + hyper::rt::Write + Unpin + Send + 'static,
{
    let (mut sender, connection) = hyper::client::conn::http1::handshake(io)
        .await
        .map_err(|_| failed("the HTTP handshake failed"))?;
    tokio::spawn(connection);
    let response = sender
        .send_request(request)
        .await
        .map_err(|_| failed("the request failed"))?;
    let status = response.status().as_u16();
    let mut body = response.into_body();
    let mut out = Vec::new();
    while let Some(frame) = body.frame().await {
        let frame = frame.map_err(|_| failed("the answer was cut off"))?;
        if let Some(data) = frame.data_ref() {
            out.extend_from_slice(data);
            if out.len() > MAX_ANSWER {
                return Err(failed("the answer is too large"));
            }
        }
    }
    Ok((status, Bytes::from(out)))
}

// The text of an error never holds the URL, a header or the body: it may name the bucket or a key.
fn status_error(status: u16) -> StoreError {
    StoreError::Failed(format!("the S3 call was answered {status}"))
}

#[async_trait]
impl AssetStore for S3Store {
    async fn put(&self, key: &str, bytes: Bytes) -> Result<(), StoreError> {
        match self.call(Method::PUT, key, None, bytes).await? {
            (200 | 201 | 204, _) => Ok(()),
            (s, _) => Err(status_error(s)),
        }
    }

    async fn read_range(&self, key: &str, start: u64, len: u64) -> Result<Bytes, StoreError> {
        if len == 0 {
            return Ok(Bytes::new());
        }
        let range = format!("bytes={start}-{}", start.saturating_add(len) - 1);
        match self
            .call(Method::GET, key, Some(range), Bytes::new())
            .await?
        {
            (206, b) => Ok(b),
            (404, _) => Err(StoreError::NotFound),
            (416, _) => Ok(Bytes::new()),
            (s, _) => Err(status_error(s)),
        }
    }

    async fn delete(&self, key: &str) -> Result<(), StoreError> {
        match self.call(Method::DELETE, key, None, Bytes::new()).await? {
            (200 | 204 | 404, _) => Ok(()),
            (s, _) => Err(status_error(s)),
        }
    }
}
