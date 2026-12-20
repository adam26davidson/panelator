//! The backend of spec 217: `panelator-backend serve` runs the HTTP API and the relay endpoint over
//! one listener, on the screen store; `panelator-backend health` asks a running one for its health.
//!
//! The API is behind a session (spec 231): a person signs in with an emailed link, Google or GitHub.
//! A board belongs to the account that claimed it (spec 232), with its screens and images.

pub mod accounts;
pub mod api;
pub mod assets;
mod board_store;
pub mod catalogue;
pub mod health;
pub mod listener;
mod live;
pub mod login;
pub mod tz;

use std::ffi::OsString;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::process::ExitCode;
use std::sync::Arc;
use std::time::Duration;

use accounts::ServerStore;
use assets::Assets;
use clap::{Parser, Subcommand, ValueEnum};
use panelator_assets::{AssetStore, FileStore, S3Config, S3Store};
use panelator_auth::{Auth, AuthConfig, Providers};
use panelator_relay::service::{Relay, RelayConfig};
use panelator_screens::Store;
use panelator_workers::Workers;
use tracing_subscriber::filter::LevelFilter;

pub use board_store::RelayStore;

/// How often the sign-in records are swept (spec 231 AC-15).
pub const SWEEP_EVERY: Duration = Duration::from_secs(3600);

/// How often the boards' expired log lines are taken out of memory (spec 348 AC-4).
pub const REPORT_SWEEP_EVERY: Duration = Duration::from_secs(60);

/// How long `serve` waits for the database to accept connections.
pub const DATABASE_WAIT: Duration = Duration::from_secs(30);

#[derive(Parser, Debug)]
#[command(
    name = "panelator-backend",
    version,
    about = "The panelator backend (spec 217)."
)]
struct Cli {
    #[command(subcommand)]
    command: Command,
}

#[derive(Clone, Copy, Debug, ValueEnum)]
enum Level {
    Trace,
    Debug,
    Info,
    Warn,
    Error,
}

/// The options of `serve` (AC-5).
#[derive(clap::Args, Debug, Clone)]
pub struct ServeArgs {
    /// The Postgres to use. Never printed or logged.
    #[arg(long, env = "DATABASE_URL", hide_env_values = true)]
    database_url: String,
    /// Where to listen; port 0 takes a free port.
    #[arg(long, env = "PANELATOR_LISTEN", default_value = "127.0.0.1:8080")]
    listen: SocketAddr,
    /// The PEM certificate (and its chain); with --tls-key.
    #[arg(long, env = "PANELATOR_TLS_CERT")]
    tls_cert: Option<String>,
    /// The PEM private key; with --tls-cert.
    #[arg(long, env = "PANELATOR_TLS_KEY")]
    tls_key: Option<String>,
    /// The catalogue's directory of widget manifests.
    #[arg(long, env = "PANELATOR_MANIFESTS")]
    manifests: Option<String>,
    /// A web origin allowed to call the API; repeat for more.
    #[arg(
        long = "allowed-origin",
        env = "PANELATOR_ALLOWED_ORIGINS",
        value_delimiter = ','
    )]
    allowed_origins: Vec<String>,
    /// Open board connections at most, 1 to 4096.
    #[arg(long, env = "PANELATOR_MAX_BOARDS", default_value_t = 64,
          value_parser = clap::value_parser!(u16).range(1..=4096))]
    max_boards: u16,
    /// trace, debug, info, warn or error.
    #[arg(long, env = "PANELATOR_LOG_LEVEL", value_enum, default_value = "info")]
    log_level: Level,
    #[command(flatten)]
    login: login::LoginArgs,
    #[command(flatten)]
    assets: AssetArgs,
}

/// Where images are stored (spec 349 AC-6).
#[allow(clippy::struct_field_names)] // the fields are the options' names
#[derive(clap::Args, Debug, Clone)]
pub struct AssetArgs {
    /// Store uploads and frames under this directory.
    #[arg(long, env = "PANELATOR_ASSET_DIR")]
    asset_dir: Option<String>,
    /// Store them in this S3 bucket, with AWS's standard credentials.
    #[arg(long, env = "PANELATOR_ASSET_S3_BUCKET")]
    asset_s3_bucket: Option<String>,
    /// The bucket's region.
    #[arg(long, env = "PANELATOR_ASSET_S3_REGION")]
    asset_s3_region: Option<String>,
    /// Another S3 server.
    #[arg(long, env = "PANELATOR_ASSET_S3_ENDPOINT")]
    asset_s3_endpoint: Option<String>,
}

impl AssetArgs {
    /// The store the options name, `None` when they name none.
    fn store(self) -> Result<Option<Arc<dyn AssetStore>>, String> {
        let given = |v: Option<String>| v.filter(|v| !v.is_empty());
        let (dir, bucket) = (given(self.asset_dir), given(self.asset_s3_bucket));
        let region = given(self.asset_s3_region);
        let endpoint = given(self.asset_s3_endpoint);
        if dir.is_some() && bucket.is_some() {
            return Err("--asset-dir and --asset-s3-bucket: give one, not both".into());
        }
        if bucket.is_none() && (region.is_some() || endpoint.is_some()) {
            let option = if region.is_some() {
                "--asset-s3-region"
            } else {
                "--asset-s3-endpoint"
            };
            return Err(format!("{option} needs --asset-s3-bucket"));
        }
        if let Some(bucket) = bucket {
            let Some(region) = region else {
                return Err("--asset-s3-bucket needs --asset-s3-region".into());
            };
            let store = S3Store::new(S3Config {
                bucket,
                region,
                endpoint,
                keys: None,
            })
            .map_err(|e| format!("--asset-s3-bucket: {e}"))?;
            return Ok(Some(Arc::new(store)));
        }
        match dir {
            Some(dir) => {
                let store = FileStore::new(dir).map_err(|e| format!("--asset-dir: {e}"))?;
                Ok(Some(Arc::new(store)))
            }
            None => Ok(None),
        }
    }
}

/// The options of `health` (AC-5).
#[derive(clap::Args, Debug, Clone)]
pub struct HealthArgs {
    /// The URL to ask; by default `/healthz` on the loopback address and the port of
    /// `PANELATOR_LISTEN`, over https when a certificate is given.
    #[arg(long)]
    url: Option<String>,
    /// The listener's certificate, the only one trusted over https.
    #[arg(long, env = "PANELATOR_TLS_CERT")]
    tls_cert: Option<String>,
}

#[derive(Subcommand, Debug)]
enum Command {
    /// Run the backend.
    Serve(Box<ServeArgs>),
    /// Exit 0 when the backend answers 200 within 5 seconds, 1 otherwise.
    Health(HealthArgs),
}

/// An empty value (as Compose passes an unset variable) counts as absent.
fn present(p: Option<String>) -> Option<PathBuf> {
    p.filter(|p| !p.is_empty()).map(PathBuf::from)
}

/// Runs the command line; `main` only calls this.
pub fn main_with_args(args: impl IntoIterator<Item = OsString>) -> ExitCode {
    let cli = match Cli::try_parse_from(args) {
        Ok(cli) => cli,
        Err(e) => {
            let _ = e.print();
            return match e.kind() {
                clap::error::ErrorKind::DisplayHelp | clap::error::ErrorKind::DisplayVersion => {
                    ExitCode::SUCCESS
                }
                _ => ExitCode::from(2),
            };
        }
    };
    let runtime = match tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
    {
        Ok(r) => r,
        Err(e) => {
            eprintln!("panelator-backend: cannot start the runtime: {e}");
            return ExitCode::from(1);
        }
    };
    match cli.command {
        Command::Serve(args) => runtime.block_on(serve(*args)),
        Command::Health(args) => runtime.block_on(health::run(
            args.url,
            present(args.tls_cert),
            std::env::var("PANELATOR_LISTEN").ok(),
        )),
    }
}

fn fail(message: &str) -> ExitCode {
    tracing::error!("{message}");
    eprintln!("panelator-backend: {message}");
    ExitCode::from(2)
}

#[allow(clippy::too_many_lines)] // one start-up sequence, each step a failure that exits 2
async fn serve(args: ServeArgs) -> ExitCode {
    let level = match args.log_level {
        Level::Trace => LevelFilter::TRACE,
        Level::Debug => LevelFilter::DEBUG,
        Level::Info => LevelFilter::INFO,
        Level::Warn => LevelFilter::WARN,
        Level::Error => LevelFilter::ERROR,
    };
    let _ = tracing_subscriber::fmt()
        .with_writer(std::io::stderr)
        .with_max_level(level)
        .with_ansi(false)
        .try_init();
    let login = match args.login.setup(args.listen) {
        Ok(l) => l,
        Err(e) => return fail(&e),
    };
    let tls = match (present(args.tls_cert), present(args.tls_key)) {
        (Some(cert), Some(key)) => match panelator_relay::tls::load_config(&cert, &key) {
            Ok(c) => Some(c),
            Err(e) => return fail(&format!("TLS: {e}")),
        },
        (None, None) => None,
        _ => return fail("--tls-cert and --tls-key go together: give both or neither"),
    };
    let catalogue = match present(args.manifests) {
        Some(dir) => match catalogue::Catalogue::load(&dir) {
            Ok(c) => c,
            Err(e) => return fail(&format!("catalogue: {e}")),
        },
        None => catalogue::Catalogue::default(),
    };
    let files = match args.assets.store() {
        Ok(files) => files,
        Err(e) => return fail(&e),
    };
    if files.is_none() {
        tracing::warn!("no --asset-dir or --asset-s3-bucket: images cannot be uploaded or applied");
    }
    let store = match Store::connect(&args.database_url, DATABASE_WAIT).await {
        Ok(s) => s,
        Err(e) => return fail(&format!("the database did not answer: {e}")),
    };
    if let Err(e) = store.migrate().await {
        return fail(&format!("migration failed: {e}"));
    }
    let allowed: Vec<String> = args
        .allowed_origins
        .into_iter()
        .map(|o| o.trim().to_owned())
        .filter(|o| !o.is_empty())
        .collect();
    let assets = Arc::new(Assets::new(store.clone(), files, Workers::default()));
    let relay = Relay::new(
        Arc::new(RelayStore(store.clone(), assets.clone())),
        RelayConfig {
            max_boards: usize::from(args.max_boards),
            ..RelayConfig::default()
        },
    );
    let clock = panelator_auth::system_clock();
    tracing::info!(
        "login methods on: email{}{}",
        if login.google.is_some() {
            ", google"
        } else {
            ""
        },
        if login.github.is_some() {
            ", github"
        } else {
            ""
        }
    );
    if !login.smtp {
        tracing::warn!(
            "no --smtp-url: login links are written to this log instead of mailed (local mail mode)"
        );
    }
    let auth = Auth::new(
        ServerStore(store.clone(), relay.clone(), assets.clone()),
        login.mailer,
        AuthConfig {
            public_url: login.public_url,
            web_url: login.web_url,
            google: login.google,
            github: login.github,
            providers: Providers::real(),
            clock: clock.clone(),
        },
    );
    let sweeper = tokio::spawn(accounts::sweep_forever(
        store.clone(),
        relay.clone(),
        assets.clone(),
        clock.clone(),
        SWEEP_EVERY,
    ));
    let reports = tokio::spawn({
        let relay = relay.clone();
        async move {
            let mut every = tokio::time::interval(REPORT_SWEEP_EVERY);
            loop {
                every.tick().await;
                relay.sweep_reports();
            }
        }
    });
    let state = api::AppState {
        store,
        relay: relay.clone(),
        catalogue: Arc::new(catalogue),
        assets,
        allowed_origins: Arc::new(allowed),
        clock,
        claim_misses: Arc::default(),
        opening: None,
    };
    let server = match listener::Server::bind(args.listen, tls, api::router(state, &auth)).await {
        Ok(s) => s,
        Err(e) => return fail(&format!("cannot listen on {}: {e}", args.listen)),
    };
    let Ok(addr) = server.local_addr() else {
        return fail("the listener has no address");
    };
    if !addr.ip().is_loopback() {
        tracing::warn!(
            "listening on {addr}: anyone who can reach this address can create an account and claim any board whose code they can see"
        );
    }
    println!(
        "{{\"event\":\"listening\",\"addr\":\"{addr}\",\"tls\":{}}}",
        server.is_tls()
    );
    let result = server.run(stop_signal(), relay).await;
    sweeper.abort();
    reports.abort();
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            tracing::error!("the listener failed: {e}");
            ExitCode::from(1)
        }
    }
}

async fn stop_signal() {
    let term = async {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut s) => {
                s.recv().await;
            }
            Err(_) => std::future::pending().await,
        }
    };
    tokio::select! {
        _ = tokio::signal::ctrl_c() => {}
        () = term => {}
    }
    tracing::info!("stopping");
}
