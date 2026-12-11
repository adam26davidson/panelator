//! Shared helpers: an in-process backend on a test database, an HTTP client and a board.
#![allow(dead_code, reason = "each test file uses some of the helpers")]

use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use bytes::Bytes;
use futures_util::{SinkExt, StreamExt};
use http_body_util::{BodyExt, Full};
use hyper_util::rt::TokioIo;
use panelator_backend::RelayStore;
use panelator_backend::api::{AppState, router};
use panelator_backend::catalogue::Catalogue;
use panelator_backend::listener::Server;
use panelator_relay::service::{Relay, RelayConfig};
use panelator_screens::Store;
use panelator_wire::{BoardMessage, Hello, Panel, encode};
use serde_json::Value;
use sqlx::PgPool;
use tokio::net::TcpStream;
use tokio::sync::oneshot;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream, connect_async};

pub type Ws = WebSocketStream<MaybeTlsStream<TcpStream>>;

pub fn fixtures() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../schemas/product/fixtures")
}

pub fn fixture(name: &str) -> Vec<u8> {
    std::fs::read(fixtures().join(name)).unwrap_or_else(|e| panic!("{name}: {e}"))
}

pub fn fixture_json(name: &str) -> Value {
    serde_json::from_slice(&fixture(name)).expect("json")
}

/// A catalogue directory holding the accepted manifest fixtures, one per subdirectory.
pub fn manifests_dir() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    for name in ["widget-manifest-fixed-size", "widget-manifest-resizable"] {
        let sub = dir.path().join(name);
        std::fs::create_dir(&sub).unwrap();
        std::fs::write(sub.join("manifest.json"), fixture(&format!("{name}.json"))).unwrap();
    }
    dir
}

pub struct Backend {
    pub addr: SocketAddr,
    pub relay: Relay,
    stop: Option<oneshot::Sender<()>>,
    done: Option<tokio::task::JoinHandle<()>>,
}

impl Backend {
    pub async fn stop(mut self) {
        let _ = self.stop.take().unwrap().send(());
        self.done.take().unwrap().await.unwrap();
    }
}

pub async fn start_with(pool: PgPool, catalogue: Option<&Path>, allowed: &[&str]) -> Backend {
    let store = Store::from_pool(pool);
    let catalogue = match catalogue {
        Some(dir) => Catalogue::load(dir).expect("catalogue"),
        None => Catalogue::default(),
    };
    let relay = Relay::new(
        Arc::new(RelayStore(store.clone())),
        RelayConfig {
            close_grace: Duration::from_millis(300),
            ..RelayConfig::default()
        },
    );
    let state = AppState {
        store,
        relay: relay.clone(),
        catalogue: Arc::new(catalogue),
        allowed_origins: Arc::new(allowed.iter().map(|s| (*s).to_owned()).collect()),
    };
    let server = Server::bind("127.0.0.1:0".parse().unwrap(), None, router(state))
        .await
        .unwrap();
    let addr = server.local_addr().unwrap();
    let (tx, rx) = oneshot::channel::<()>();
    let r = relay.clone();
    let done = tokio::spawn(async move {
        server
            .run(
                async {
                    let _ = rx.await;
                },
                r,
            )
            .await
            .unwrap();
    });
    Backend {
        addr,
        relay,
        stop: Some(tx),
        done: Some(done),
    }
}

pub async fn start(pool: PgPool) -> (Backend, tempfile::TempDir) {
    let dir = manifests_dir();
    (start_with(pool, Some(dir.path()), &[]).await, dir)
}

pub struct Answer {
    pub status: u16,
    pub headers: hyper::HeaderMap,
    pub body: Value,
}

/// One request; `body` is sent as `application/json` unless a content type is given in `headers`.
pub async fn request(
    addr: SocketAddr,
    method: &str,
    path: &str,
    headers: &[(&str, &str)],
    body: Option<Vec<u8>>,
) -> Answer {
    let tcp = TcpStream::connect(addr).await.unwrap();
    let (mut sender, conn) = hyper::client::conn::http1::handshake(TokioIo::new(tcp))
        .await
        .unwrap();
    tokio::spawn(conn);
    let mut req = hyper::Request::builder()
        .method(method)
        .uri(path);
    if !headers.iter().any(|(k, _)| k.eq_ignore_ascii_case("host")) {
        req = req.header("host", addr.to_string());
    }
    let has_type = headers
        .iter()
        .any(|(k, _)| k.eq_ignore_ascii_case("content-type"));
    if body.is_some() && !has_type {
        req = req.header("content-type", "application/json");
    }
    for (k, v) in headers {
        req = req.header(*k, *v);
    }
    let req = req
        .body(Full::new(Bytes::from(body.unwrap_or_default())))
        .unwrap();
    let response = sender.send_request(req).await.unwrap();
    let status = response.status().as_u16();
    let headers = response.headers().clone();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    let body = if bytes.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&bytes)
            .unwrap_or_else(|_| panic!("not JSON: {}", String::from_utf8_lossy(&bytes)))
    };
    Answer {
        status,
        headers,
        body,
    }
}

pub async fn get(addr: SocketAddr, path: &str) -> Answer {
    request(addr, "GET", path, &[], None).await
}

pub async fn send_json(addr: SocketAddr, method: &str, path: &str, body: &Value) -> Answer {
    request(
        addr,
        method,
        path,
        &[],
        Some(serde_json::to_vec(body).unwrap()),
    )
    .await
}

/// A board that connects and says hello; waits until the backend counts it as connected.
pub async fn board(addr: SocketAddr, relay: &Relay, name: &str, width: u16, height: u16) -> Ws {
    let mut ws = connect_async(format!("ws://{addr}/relay/{name}"))
        .await
        .expect("connect")
        .0;
    let hello = BoardMessage::Hello(Hello {
        firmware_version: "0.4.1".into(),
        panel: Panel { width, height },
    });
    ws.send(Message::Binary(encode(&hello).into()))
        .await
        .unwrap();
    for _ in 0..100 {
        if relay.is_connected(name) {
            return ws;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    panic!("{name} never counted as connected");
}

/// The next binary frame, or `None` when none arrives in `wait`.
pub async fn next_binary(ws: &mut Ws, wait: Duration) -> Option<Vec<u8>> {
    tokio::time::timeout(wait, async {
        loop {
            match ws.next().await {
                Some(Ok(Message::Binary(b))) => return Some(b.to_vec()),
                Some(Ok(Message::Ping(_) | Message::Pong(_))) => {}
                _ => return None,
            }
        }
    })
    .await
    .ok()
    .flatten()
}

pub async fn board_id(addr: SocketAddr, name: &str) -> String {
    let list = get(addr, "/api/v0/boards").await;
    list.body["boards"]
        .as_array()
        .unwrap()
        .iter()
        .find(|b| b["name"] == name)
        .unwrap_or_else(|| panic!("no board {name}"))["id"]
        .as_str()
        .unwrap()
        .to_owned()
}
