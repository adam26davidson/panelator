#![allow(
    clippy::too_many_lines,
    clippy::format_push_string,
    clippy::manual_split_once,
    clippy::redundant_closure_for_method_calls,
    clippy::useless_format
)] // a test server
//! One set of tests over both stores (spec 349 AC-6, AC-22); S3 is a loopback server of the test's
//! that keeps objects in memory and checks that each request is signed.

use std::collections::HashMap;
use std::convert::Infallible;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};

use bytes::Bytes;
use http_body_util::{BodyExt, Full};
use hyper::body::Incoming;
use hyper::{Method, Request, Response, StatusCode};
use hyper_util::rt::TokioIo;
use panelator_assets::{AssetStore, FileStore, S3Config, S3Store, StoreError, key};

#[derive(Default)]
struct Bucket {
    objects: Mutex<HashMap<String, Bytes>>,
    unsigned: Mutex<u32>,
    calls: Mutex<u32>,
}

fn hmac(key: &[u8], data: &[u8]) -> Vec<u8> {
    ring::hmac::sign(&ring::hmac::Key::new(ring::hmac::HMAC_SHA256, key), data)
        .as_ref()
        .to_vec()
}

fn hex(b: &[u8]) -> String {
    use std::fmt::Write;
    b.iter().fold(String::new(), |mut s, x| {
        let _ = write!(s, "{x:02x}");
        s
    })
}

/// Recomputes AWS Signature Version 4 from what arrived, by the published algorithm.
fn signature_is_right(req: &Request<Incoming>, secret: &str) -> bool {
    let h = |n: &str| req.headers().get(n).and_then(|v| v.to_str().ok());
    let Some(auth) = h("authorization") else {
        return false;
    };
    let Some(rest) = auth.strip_prefix("AWS4-HMAC-SHA256 Credential=") else {
        return false;
    };
    let parts: Vec<&str> = rest.split(", ").collect();
    let [cred, signed, sig] = parts[..] else {
        return false;
    };
    let scope = cred.split_once('/').unwrap().1;
    let signed = signed.strip_prefix("SignedHeaders=").unwrap();
    let sig = sig.strip_prefix("Signature=").unwrap();
    let mut canonical = format!("{}\n{}\n\n", req.method(), req.uri().path());
    for name in signed.split(';') {
        canonical += &format!("{name}:{}\n", h(name).unwrap_or("").trim());
    }
    let payload = h("x-amz-content-sha256").unwrap_or("");
    canonical += &format!("\n{signed}\n{payload}");
    let stamp = h("x-amz-date").unwrap_or("");
    let to_sign = format!(
        "AWS4-HMAC-SHA256\n{stamp}\n{scope}\n{}",
        hex(ring::digest::digest(&ring::digest::SHA256, canonical.as_bytes()).as_ref())
    );
    // The scope is date/region/service/aws4_request, each step keyed by the one before.
    let mut key = format!("AWS4{secret}").into_bytes();
    for part in scope.split('/') {
        key = hmac(&key, part.as_bytes());
    }
    hex(&hmac(&key, to_sign.as_bytes())) == sig
}

async fn serve(
    bucket: Arc<Bucket>,
    req: Request<Incoming>,
) -> Result<Response<Full<Bytes>>, Infallible> {
    *bucket.calls.lock().unwrap() += 1;
    let signed = signature_is_right(&req, "secret");
    if !signed {
        *bucket.unsigned.lock().unwrap() += 1;
        return Ok(Response::builder()
            .status(403)
            .body(Full::default())
            .unwrap());
    }
    // Path style: /<bucket>/<key>.
    let object = req
        .uri()
        .path()
        .trim_start_matches('/')
        .splitn(2, '/')
        .nth(1)
        .unwrap_or("")
        .to_owned();
    let method = req.method().clone();
    let bulk_delete = method == Method::POST && req.uri().query() == Some("delete");
    let range = req
        .headers()
        .get("range")
        .and_then(|v| v.to_str().ok())
        .map(str::to_owned);
    let body = req
        .into_body()
        .collect()
        .await
        .map(|b| b.to_bytes())
        .unwrap_or_default();
    let mut objects = bucket.objects.lock().unwrap();
    let response = match method {
        Method::PUT => {
            objects.insert(object, body);
            Response::builder()
                .status(200)
                .header("etag", "\"x\"")
                .body(Full::default())
        }
        Method::POST if bulk_delete => {
            let text = String::from_utf8_lossy(&body).into_owned();
            let mut answer = String::from("<DeleteResult>");
            for part in text.split("<Key>").skip(1) {
                let name = part.split("</Key>").next().unwrap_or("");
                objects.remove(&format!("{name}"));
                answer.push_str(&format!("<Deleted><Key>{name}</Key></Deleted>"));
            }
            answer.push_str("</DeleteResult>");
            Response::builder().status(200).body(Full::from(answer))
        }
        Method::DELETE => {
            objects.remove(&object);
            Response::builder()
                .status(StatusCode::NO_CONTENT)
                .body(Full::default())
        }
        Method::GET | Method::HEAD => match objects.get(&object) {
            None => Response::builder()
                .status(404)
                .body(Full::from("<Error><Code>NoSuchKey</Code></Error>")),
            Some(data) => {
                let (status, slice, extra) =
                    match range.as_deref().and_then(|r| r.strip_prefix("bytes=")) {
                        Some(r) => {
                            let (a, b) = r.split_once('-').unwrap();
                            let a: usize = a.parse().unwrap();
                            let b = b
                                .parse::<usize>()
                                .map_or(data.len(), |b| (b + 1).min(data.len()));
                            (
                                206,
                                data.slice(a.min(b)..b),
                                Some(format!("bytes {a}-{}/{}", b.saturating_sub(1), data.len())),
                            )
                        }
                        None => (200, data.clone(), None),
                    };
                let mut r = Response::builder()
                    .status(status)
                    .header("content-length", slice.len())
                    .header("etag", "\"x\"")
                    .header("last-modified", "Wed, 21 Oct 2026 07:28:00 GMT");
                if let Some(extra) = extra {
                    r = r.header("content-range", extra);
                }
                r.body(if method == Method::HEAD {
                    Full::default()
                } else {
                    Full::new(slice)
                })
            }
        },
        _ => Response::builder().status(405).body(Full::default()),
    };
    Ok(response.unwrap())
}

async fn s3() -> (S3Store, Arc<Bucket>) {
    s3_with(Some(("AKIDEXAMPLE".into(), "secret".into())), None).await
}

async fn s3_with(
    credentials: Option<(String, String)>,
    metadata: Option<String>,
) -> (S3Store, Arc<Bucket>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr: SocketAddr = listener.local_addr().unwrap();
    let bucket = Arc::new(Bucket::default());
    let shared = bucket.clone();
    tokio::spawn(async move {
        loop {
            let (stream, _) = listener.accept().await.unwrap();
            let b = shared.clone();
            tokio::spawn(async move {
                let svc = hyper::service::service_fn(move |r| serve(b.clone(), r));
                let _ = hyper::server::conn::http1::Builder::new()
                    .serve_connection(TokioIo::new(stream), svc)
                    .await;
            });
        }
    });
    let store = S3Store::new(&S3Config {
        bucket: "assets".into(),
        region: "us-east-1".into(),
        endpoint: Some(format!("http://{addr}")),
        credentials,
        metadata_endpoint: metadata,
    })
    .unwrap();
    (store, bucket)
}

async fn contract(store: &dyn AssetStore) {
    let k = key("2b1d1c1e-5a0b-4f0e-9d52-0c7a4f7f2b11");
    assert_eq!(store.read_range(&k, 0, 4).await, Err(StoreError::NotFound));
    store
        .delete(&k)
        .await
        .expect("deleting a missing file succeeds");
    store
        .put(&k, Bytes::from_static(b"0123456789"))
        .await
        .unwrap();
    assert_eq!(
        store.read_range(&k, 2, 3).await.unwrap(),
        Bytes::from_static(b"234")
    );
    assert_eq!(
        store.read_range(&k, 0, 10).await.unwrap(),
        Bytes::from_static(b"0123456789")
    );
    store.put(&k, Bytes::from_static(b"abc")).await.unwrap();
    assert_eq!(
        store.read_range(&k, 0, 10).await.unwrap(),
        Bytes::from_static(b"abc")
    );
    store.delete(&k).await.unwrap();
    assert_eq!(store.read_range(&k, 0, 1).await, Err(StoreError::NotFound));
    store.delete(&k).await.unwrap();
    assert_eq!(
        store.put("../escape", Bytes::new()).await,
        Err(StoreError::BadKey)
    );
}

#[tokio::test]
async fn the_file_store_keeps_the_contract() {
    let dir = tempfile::tempdir().unwrap();
    let store = FileStore::open(dir.path().join("assets")).await.unwrap();
    contract(&store).await;
}

#[tokio::test]
async fn the_s3_store_keeps_the_contract_and_signs_every_request() {
    let (store, bucket) = s3().await;
    contract(&store).await;
    assert!(*bucket.calls.lock().unwrap() > 0);
    assert_eq!(
        *bucket.unsigned.lock().unwrap(),
        0,
        "every request carries a signature"
    );
    assert!(bucket.objects.lock().unwrap().is_empty());
}

fn files_under(dir: &std::path::Path) -> Vec<std::path::PathBuf> {
    let mut out = Vec::new();
    for entry in std::fs::read_dir(dir).unwrap() {
        let p = entry.unwrap().path();
        if p.is_dir() {
            out.extend(files_under(&p));
        } else {
            out.push(p);
        }
    }
    out
}

#[tokio::test]
async fn a_write_cut_short_leaves_nothing_that_delete_does_not_remove() {
    let dir = tempfile::tempdir().unwrap();
    let store = FileStore::open(dir.path()).await.unwrap();
    let k = key("2b1d1c1e-5a0b-4f0e-9d52-0c7a4f7f2b11");
    // The state a kill leaves: the temporary file is there, the final one is not.
    let path = dir.path().join(&k);
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(format!("{}.partial", path.display()), b"half").unwrap();
    assert_eq!(
        store.read_range(&k, 0, 4).await,
        Err(StoreError::NotFound),
        "a partial file is never read"
    );
    store.delete(&k).await.unwrap();
    assert!(
        files_under(dir.path()).is_empty(),
        "{:?}",
        files_under(dir.path())
    );

    // The future dropped in the middle of a write.
    let big = Bytes::from(vec![7u8; 64 * 1024 * 1024]);
    let k2 = key("2b1d1c1e-5a0b-4f0e-9d52-0c7a4f7f2b11");
    let put = store.put(&k2, big);
    let _ = tokio::time::timeout(std::time::Duration::from_micros(200), put).await;
    store.delete(&k2).await.unwrap();
    assert!(
        files_under(dir.path()).is_empty(),
        "{:?}",
        files_under(dir.path())
    );
}

#[tokio::test]
async fn an_unwritable_directory_is_refused() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("a-file");
    std::fs::write(&file, b"x").unwrap();
    assert!(FileStore::open(file.join("below")).await.is_err());
}

#[tokio::test]
async fn credentials_come_from_the_instance_role_and_are_renewed() {
    // A loopback metadata service (IMDSv2): a token, the role's name, and its credentials.
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let meta: SocketAddr = listener.local_addr().unwrap();
    let hits = Arc::new(Mutex::new(Vec::<String>::new()));
    let seen = hits.clone();
    tokio::spawn(async move {
        loop {
            let (stream, _) = listener.accept().await.unwrap();
            let seen = seen.clone();
            tokio::spawn(async move {
                let svc = hyper::service::service_fn(move |r: Request<Incoming>| {
                    let seen = seen.clone();
                    async move {
                        let path = r.uri().path().to_owned();
                        seen.lock().unwrap().push(format!("{} {path}", r.method()));
                        let ok = r.method() == Method::PUT
                            || r.headers()
                                .get("x-aws-ec2-metadata-token")
                                .map(|v| v.as_bytes())
                                == Some(b"tok");
                        let body = if !ok {
                            String::new()
                        } else if path == "/latest/api/token" {
                            "tok".into()
                        } else if path.ends_with("security-credentials/") {
                            "role\n".into()
                        } else {
                            // Already inside the renewal window, so every call fetches again.
                            r#"{"AccessKeyId":"ROLEID","SecretAccessKey":"secret","Token":"t","Expiration":"2020-01-01T00:00:00Z"}"#.into()
                        };
                        let status = if ok { 200 } else { 401 };
                        Ok::<_, Infallible>(
                            Response::builder()
                                .status(status)
                                .body(Full::<Bytes>::from(body))
                                .unwrap(),
                        )
                    }
                });
                let _ = hyper::server::conn::http1::Builder::new()
                    .serve_connection(TokioIo::new(stream), svc)
                    .await;
            });
        }
    });
    let (store, bucket) = s3_with(None, Some(format!("http://{meta}"))).await;
    let k = key("2b1d1c1e-5a0b-4f0e-9d52-0c7a4f7f2b11");
    store.put(&k, Bytes::from_static(b"x")).await.unwrap();
    store.delete(&k).await.unwrap();
    assert_eq!(*bucket.unsigned.lock().unwrap(), 0);
    let hits = hits.lock().unwrap().clone();
    assert_eq!(
        hits.iter()
            .filter(|h| h.starts_with("PUT /latest/api/token"))
            .count(),
        2,
        "expired credentials are fetched again: {hits:?}"
    );
}
