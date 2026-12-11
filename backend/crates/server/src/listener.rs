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
        relay.shutdown().await;
        let _ = timeout(DRAIN, async { while tasks.join_next().await.is_some() {} }).await;
        tasks.abort_all();
        result
    }
}
