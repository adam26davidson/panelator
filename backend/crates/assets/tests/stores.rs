//! One set of tests over both stores (spec 349 AC-6, AC-22). S3 is a loopback server of this file's
//! that keeps objects in memory and refuses a request that is not signed.

use std::collections::HashMap;
use std::fmt::Write as _;
use std::sync::{Arc, Mutex};

use axum::Router;
use axum::body::Bytes;
use axum::extract::State;
use axum::http::{HeaderMap, Method, StatusCode, Uri, header};
use axum::response::{IntoResponse, Response};
use panelator_assets::{AssetStore, FileStore, S3Config, S3Store, new_key};
use uuid::Uuid;

type Objects = Arc<Mutex<HashMap<String, Vec<u8>>>>;

async fn serve(
    State(objects): State<Objects>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let signed = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.starts_with("AWS4-HMAC-SHA256 Credential=test-id/"));
    if !signed {
        return StatusCode::FORBIDDEN.into_response();
    }
    let path = uri.path().trim_start_matches('/');
    let mut objects = objects.lock().unwrap();
    let key = path.strip_prefix("bucket/").unwrap_or_default().to_owned();
    match method {
        Method::PUT => {
            objects.insert(key, body.to_vec());
            [(header::ETAG, "\"e\"")].into_response()
        }
        Method::GET => {
            let Some(object) = objects.get(&key) else {
                return StatusCode::NOT_FOUND.into_response();
            };
            let range = headers[header::RANGE].to_str().unwrap();
            let (from, to) = range.trim_start_matches("bytes=").split_once('-').unwrap();
            let from: usize = from.parse().unwrap();
            let to: usize = to.parse::<usize>().unwrap().min(object.len() - 1);
            (
                StatusCode::PARTIAL_CONTENT,
                [
                    (header::ETAG, "\"e\"".to_owned()),
                    (
                        header::LAST_MODIFIED,
                        "Thu, 01 Jan 2026 00:00:00 GMT".to_owned(),
                    ),
                    (
                        header::CONTENT_RANGE,
                        format!("bytes {from}-{to}/{}", object.len()),
                    ),
                ],
                object[from..=to].to_vec(),
            )
                .into_response()
        }
        Method::DELETE => {
            objects.remove(&key);
            StatusCode::NO_CONTENT.into_response()
        }
        // DeleteObjects.
        Method::POST if uri.query().is_some_and(|q| q.starts_with("delete")) => {
            let body = String::from_utf8_lossy(&body);
            let mut answer = String::from("<DeleteResult>");
            for part in body.split("<Key>").skip(1) {
                let key = part.split("</Key>").next().unwrap();
                objects.remove(key);
                write!(answer, "<Deleted><Key>{key}</Key></Deleted>").unwrap();
            }
            (answer + "</DeleteResult>").into_response()
        }
        _ => StatusCode::METHOD_NOT_ALLOWED.into_response(),
    }
}

async fn s3() -> (S3Store, Objects) {
    let objects = Objects::default();
    let app = Router::new().fallback(serve).with_state(objects.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let store = S3Store::new(S3Config {
        bucket: "bucket".into(),
        region: "us-east-1".into(),
        endpoint: Some(format!("http://{address}")),
        keys: Some(("test-id".into(), "test-secret".into())),
    })
    .unwrap();
    (store, objects)
}

async fn behaves(store: &dyn AssetStore) {
    let key = new_key(Uuid::new_v4());
    let other = new_key(Uuid::new_v4());
    assert!(store.read(&key, 0..1).await.is_err());
    store.put(&key, (0..100).collect()).await.unwrap();
    store.put(&other, vec![1]).await.unwrap();
    assert_eq!(store.read(&key, 0..3).await.unwrap(), [0, 1, 2]);
    assert_eq!(store.read(&key, 98..100).await.unwrap(), [98, 99]);
    assert!(store.read(&key, 98..101).await.is_err());
    store.put(&key, vec![7; 4]).await.unwrap();
    assert_eq!(store.read(&key, 0..4).await.unwrap(), [7; 4]);
    store.delete(&key).await.unwrap();
    store.delete(&key).await.unwrap();
    assert!(store.read(&key, 0..1).await.is_err());
    assert_eq!(store.read(&other, 0..1).await.unwrap(), [1]);
}

#[tokio::test]
async fn the_file_store() {
    let dir = tempfile::tempdir().unwrap();
    let store = FileStore::new(dir.path().join("assets")).unwrap();
    behaves(&store).await;
    assert!(store.put("../out", vec![1]).await.is_err());
    assert!(store.put("boards//a", vec![1]).await.is_err());
    // Only the board whose file is left has a directory.
    let boards = std::fs::read_dir(dir.path().join("assets/boards")).unwrap();
    assert_eq!(boards.count(), 1);
    assert!(FileStore::new("/proc/panelator-no").is_err());
}

#[tokio::test]
async fn deletion_finds_a_write_interrupted_before_publication() {
    let dir = tempfile::tempdir().unwrap();
    let store = FileStore::new(dir.path()).unwrap();
    let key = new_key(Uuid::new_v4());
    let path = dir.path().join(&key);
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    // The durable trash key must identify even a partial write left by a process crash.
    std::fs::write(path.with_extension("partial"), b"private image fragment").unwrap();
    assert!(store.read(&key, 0..1).await.is_err());
    store.delete(&key).await.unwrap();
    assert!(!path.with_extension("partial").exists());
    // Both names are cleaned even if publication happened before the crash.
    store.put(&key, vec![1, 2, 3]).await.unwrap();
    std::fs::write(path.with_extension("partial"), b"unfinished replacement").unwrap();
    store.delete(&key).await.unwrap();
    assert!(!path.exists());
    assert!(!path.with_extension("partial").exists());
}

#[tokio::test]
async fn the_s3_store() {
    let (store, objects) = s3().await;
    behaves(&store).await;
    assert_eq!(objects.lock().unwrap().len(), 1);
    assert!(!format!("{store:?}").contains("test-"));
}

#[tokio::test]
async fn a_failing_server_is_an_error() {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    drop(listener);
    let store = S3Store::new(S3Config {
        bucket: "bucket".into(),
        region: "us-east-1".into(),
        endpoint: Some(format!("http://{address}")),
        keys: Some(("test-id".into(), "test-secret".into())),
    })
    .unwrap();
    assert!(store.put("boards/a/b", vec![1]).await.is_err());
    assert!(store.delete("boards/a/b").await.is_err());
}
