//! The one listener (spec 217 AC-6): plain HTTP/1.1, or TLS 1.2 and 1.3 with ALPN `http/1.1`, for
//! the API and the relay alike, with upgrades; a stop that lets requests in flight finish.

use std::future::Future;
use std::io;
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use axum::Router;
use axum::body::Body;
use hyper::body::Incoming;
use hyper::service::service_fn;
use hyper_util::rt::TokioIo;
use panelator_relay::service::Relay;
use rustls::ServerConfig;
use tokio::io::{AsyncRead, AsyncWrite};
use tokio::net::TcpListener;
use tokio::sync::watch;
use tokio::task::JoinSet;
use tokio::time::timeout;
use tokio_rustls::TlsAcceptor;
use tower::ServiceExt;

use crate::api::Tls;

/// How long a TLS handshake may take.
const HANDSHAKE: Duration = Duration::from_secs(10);
/// How long requests in flight may take to finish once stopping.
const DRAIN: Duration = Duration::from_secs(3);

/// A bound listener.
pub struct Server {
    listener: TcpListener,
    tls: Option<TlsAcceptor>,
    app: Router,
}

async fn serve_conn<S>(io: S, app: Router, tls: bool, mut stop: watch::Receiver<bool>)
where
    S: AsyncRead + AsyncWrite + Unpin + Send + 'static,
{
    let svc = service_fn(move |mut req: hyper::Request<Incoming>| {
        req.extensions_mut().insert(Tls(tls));
        app.clone().oneshot(req.map(Body::new))
    });
    let conn = hyper::server::conn::http1::Builder::new()
        .serve_connection(TokioIo::new(io), svc)
        .with_upgrades();
    tokio::pin!(conn);
    tokio::select! {
        r = conn.as_mut() => if let Err(e) = r { tracing::debug!("connection: {e}") },
        () = async { let _ = stop.wait_for(|s| *s).await; } => {
            conn.as_mut().graceful_shutdown();
            let _ = conn.await;
        }
    }
}

impl Server {
    /// Binds `addr`; TLS when `tls` is given.
    ///
    /// # Errors
    /// The bind failed.
    pub async fn bind(
        addr: SocketAddr,
        tls: Option<Arc<ServerConfig>>,
        app: Router,
    ) -> io::Result<Self> {
        Ok(Self {
            listener: TcpListener::bind(addr).await?,
            tls: tls.map(TlsAcceptor::from),
            app,
        })
    }

    /// The bound address.
    ///
    /// # Errors
    /// The socket has none.
    pub fn local_addr(&self) -> io::Result<SocketAddr> {
        self.listener.local_addr()
    }

    /// Whether it serves TLS.
    #[must_use]
    pub fn is_tls(&self) -> bool {
        self.tls.is_some()
    }

    /// Serves until `stop` resolves; then stops accepting, closes every board's connection with
    /// 1001, lets requests in flight finish and returns.
    ///
    /// # Errors
    /// The listener failed for good.
    pub async fn run(self, stop: impl Future<Output = ()>, relay: Relay) -> io::Result<()> {
        let (stop_tx, stop_rx) = watch::channel(false);
        let mut tasks = JoinSet::new();
        tokio::pin!(stop);
        let mut result = Ok(());
        loop {
            tokio::select! {
                () = &mut stop => break,
                accepted = self.listener.accept() => match accepted {
                    Ok((tcp, peer)) => {
                        let (app, stop_rx, tls) = (self.app.clone(), stop_rx.clone(), self.tls.clone());
                        tasks.spawn(async move {
                            match tls {
                                None => serve_conn(tcp, app, false, stop_rx).await,
                                Some(tls) => match timeout(HANDSHAKE, tls.accept(tcp)).await {
                                    Ok(Ok(s)) => serve_conn(s, app, true, stop_rx).await,
                                    Ok(Err(e)) => tracing::debug!("TLS handshake from {peer}: {e}"),
                                    Err(_) => tracing::debug!("TLS handshake from {peer} timed out"),
                                },
                            }
                        });
                    }
                    Err(e) if matches!(e.kind(), io::ErrorKind::InvalidInput | io::ErrorKind::NotConnected) => {
                        result = Err(e);
                        break;
                    }
                    Err(e) => {
                        tracing::warn!("accept failed: {e}");
                        tokio::time::sleep(Duration::from_millis(50)).await;
                    }
                },
                Some(_) = tasks.join_next(), if !tasks.is_empty() => {}
            }
        }
        drop(self.listener);
        let _ = stop_tx.send(true);
        // Both budgets start at the stop, not one after the other: the default board close
        // exchange (up to 2.5 s) must not add to the request drain's 3 s process budget.
        let _ = tokio::join!(
            relay.shutdown(),
            timeout(DRAIN, async { while tasks.join_next().await.is_some() {} }),
        );
        tasks.abort_all();
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bytes::Bytes;
    use futures_util::StreamExt;
    use panelator_relay::Applied;
    use panelator_relay::service::{
        BoardKey, BoardStore, BoxFuture, RelayConfig, StoreError, Welcome, Zone,
    };
    use panelator_wire::Hello;
    use tokio::io::AsyncWriteExt;
    use tokio::net::TcpStream;
    use tokio::sync::{Notify, oneshot};
    use tokio::time::Instant;
    use tokio_tungstenite::{connect_async, tungstenite::Message};

    // This connection stops before hello, so no store operation should be reached.
    struct UnusedStore;
    impl BoardStore for UnusedStore {
        fn hello<'a>(
            &'a self,
            _: &'a BoardKey,
            _: &'a Hello,
        ) -> BoxFuture<'a, Result<Welcome, StoreError>> {
            unreachable!()
        }
        fn reset_sent<'a>(&'a self, _: &'a BoardKey) -> BoxFuture<'a, Result<(), StoreError>> {
            unreachable!()
        }
        fn zone<'a>(&'a self, _: &'a BoardKey) -> BoxFuture<'a, Result<Zone, StoreError>> {
            unreachable!()
        }
        fn applied<'a>(
            &'a self,
            _: &'a BoardKey,
        ) -> BoxFuture<'a, Result<Option<Applied>, StoreError>> {
            unreachable!()
        }
        fn read_frames<'a>(
            &'a self,
            _: &'a BoardKey,
            _: &'a str,
            _: u64,
            _: u64,
        ) -> BoxFuture<'a, Result<Bytes, StoreError>> {
            unreachable!()
        }
    }

    #[tokio::test]
    async fn stop_drains_requests_and_unanswered_board_close_concurrently() {
        let relay = Relay::new(
            Arc::new(UnusedStore),
            RelayConfig {
                close_grace: Duration::from_millis(100),
                close_wait: Duration::from_millis(2200),
                ..RelayConfig::default()
            },
        );
        let entered = Arc::new(Notify::new());
        let route_entered = entered.clone();
        let app = relay.router().route(
            "/pending",
            axum::routing::get(move || {
                let entered = route_entered.clone();
                async move {
                    entered.notify_one();
                    std::future::pending::<()>().await;
                    "never completes"
                }
            }),
        );
        let server = Server::bind("127.0.0.1:0".parse().unwrap(), None, app)
            .await
            .unwrap();
        let addr = server.local_addr().unwrap();
        let (stop_tx, stop_rx) = oneshot::channel();
        let server = tokio::spawn(server.run(
            async {
                stop_rx.await.unwrap();
            },
            relay,
        ));
        let mut request = TcpStream::connect(addr).await.unwrap();
        request
            .write_all(b"GET /pending HTTP/1.1\r\nHost: localhost\r\n\r\n")
            .await
            .unwrap();
        timeout(Duration::from_secs(3), entered.notified())
            .await
            .unwrap();
        let (mut board, _) = connect_async(format!("ws://{addr}/relay")).await.unwrap();
        let began = Instant::now();
        stop_tx.send(()).unwrap();
        let close = timeout(Duration::from_secs(2), board.next())
            .await
            .unwrap()
            .unwrap()
            .unwrap();
        assert!(matches!(close, Message::Close(Some(f)) if u16::from(f.code) == 1001));
        // Do not flush the board's reply, and keep the HTTP request in flight. These waits used
        // to add up to over five seconds; the request's three seconds now start at the stop.
        timeout(Duration::from_millis(4500), server)
            .await
            .expect("non-additive shutdown budgets")
            .unwrap()
            .unwrap();
        assert!(
            began.elapsed() >= DRAIN,
            "pending request received its drain budget"
        );
    }
}
