//! The binary started as a process (spec 217 AC-23, fourth bullet): the listening line with port 0,
//! each start failure's status 2, TLS with a certificate from the relay crate's `gen-cert` code,
//! the signalled stop and `health`.

use std::io::{BufRead, BufReader};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

use futures_util::{SinkExt, StreamExt};
use panelator_relay::certs::write_set;
use panelator_wire::{BoardMessage, Hello, Panel, encode};
use serde_json::Value;
use sqlx::PgPool;
use tokio_tungstenite::tungstenite::Message;

const BIN: &str = env!("CARGO_BIN_EXE_panelator-backend");

fn database_url() -> String {
    std::env::var("DATABASE_URL").expect("DATABASE_URL: the backend's tests need a Postgres")
}

/// The URL of the test's own database.
fn url_of(pool: &PgPool) -> String {
    let base = database_url();
    let name = pool
        .connect_options()
        .get_database()
        .expect("a database")
        .to_owned();
    let (head, _) = base.rsplit_once('/').expect("a URL with a path");
    format!("{head}/{name}")
}

/// `panelator-backend serve`, with no variable of the backend's set.
fn serve_cmd() -> Command {
    let mut c = backend();
    c.arg("serve");
    c
}

fn backend() -> Command {
    let mut c = Command::new(BIN);
    for var in [
        "PANELATOR_LISTEN",
        "PANELATOR_TLS_CERT",
        "PANELATOR_TLS_KEY",
        "PANELATOR_MANIFESTS",
        "PANELATOR_ALLOWED_ORIGINS",
        "PANELATOR_MAX_BOARDS",
        "PANELATOR_LOG_LEVEL",
        "PANELATOR_PUBLIC_URL",
        "PANELATOR_WEB_URL",
        "PANELATOR_SMTP_URL",
        "PANELATOR_MAIL_FROM",
        "PANELATOR_GOOGLE_CLIENT_ID",
        "PANELATOR_GOOGLE_CLIENT_SECRET",
        "PANELATOR_GITHUB_CLIENT_ID",
        "PANELATOR_GITHUB_CLIENT_SECRET",
        "PANELATOR_ASSET_DIR",
        "PANELATOR_ASSET_S3_BUCKET",
        "PANELATOR_ASSET_S3_REGION",
        "PANELATOR_ASSET_S3_ENDPOINT",
    ] {
        c.env_remove(var);
    }
    c
}

struct Running {
    child: Child,
    line: Value,
    raw: String,
}

impl Running {
    fn port(&self) -> u16 {
        let addr: std::net::SocketAddr = self.line["addr"].as_str().unwrap().parse().unwrap();
        addr.port()
    }
    fn terminate(&mut self) -> (i32, Duration) {
        let started = Instant::now();
        Command::new("kill")
            .args(["-TERM", &self.child.id().to_string()])
            .status()
            .unwrap();
        let status = self.child.wait().unwrap();
        (status.code().unwrap_or(-1), started.elapsed())
    }
}

impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn serve(mut c: Command) -> Running {
    c.stdout(Stdio::piped()).stderr(Stdio::inherit());
    let mut child = c.spawn().unwrap();
    let stdout = child.stdout.take().unwrap();
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut line = String::new();
        let _ = BufReader::new(stdout).read_line(&mut line);
        let _ = tx.send(line);
    });
    let line = rx
        .recv_timeout(Duration::from_secs(40))
        .expect("the listening line");
    let raw = line.trim_end().to_owned();
    let line: Value = serde_json::from_str(&raw).unwrap_or_else(|_| panic!("{raw:?}"));
    Running { child, line, raw }
}

fn start_status(mut c: Command) -> (i32, String) {
    let out = c.output().unwrap();
    assert!(out.stdout.is_empty(), "nothing on stdout without listening");
    (
        out.status.code().unwrap_or(-1),
        String::from_utf8_lossy(&out.stderr).into_owned(),
    )
}

fn health(c: &mut Command) -> i32 {
    c.arg("health")
        .output()
        .unwrap()
        .status
        .code()
        .unwrap_or(-1)
}

#[tokio::test]
async fn listens_and_stops_on_a_signal() {
    let mut c = serve_cmd();
    // Empty variables, as Compose passes unset ones, count as absent.
    c.env("DATABASE_URL", database_url())
        .env("PANELATOR_TLS_CERT", "")
        .env("PANELATOR_TLS_KEY", "")
        .env("PANELATOR_MANIFESTS", "")
        .env("PANELATOR_ALLOWED_ORIGINS", "")
        .args(["--listen", "127.0.0.1:0"]);
    let mut running = serve(c);
    assert!(
        running
            .raw
            .starts_with(r#"{"event":"listening","addr":"127.0.0.1:"#)
            && running.raw.ends_with(r#","tls":false}"#),
        "{}",
        running.raw
    );
    assert_eq!(running.line["event"], "listening");
    assert_eq!(running.line["tls"], false);
    let port = running.port();
    assert_ne!(port, 0);

    // health against the plain listener, its port from the variable.
    let mut h = backend();
    h.env("PANELATOR_LISTEN", format!("127.0.0.1:{port}"))
        .env("PANELATOR_TLS_CERT", "");
    assert_eq!(health(&mut h), 0);

    let (mut ws, _) = tokio_tungstenite::connect_async(format!("ws://127.0.0.1:{port}/relay"))
        .await
        .unwrap();
    let hello = BoardMessage::Hello(Hello {
        firmware_version: "0.1.0".into(),
        panel: Panel {
            width: 8,
            height: 8,
        },
        assets: None,
    });
    ws.send(Message::Binary(encode(&hello).into()))
        .await
        .unwrap();
    tokio::time::sleep(Duration::from_millis(300)).await;
    let (code, took) = tokio::task::spawn_blocking(move || running.terminate())
        .await
        .unwrap();
    assert_eq!(code, 0);
    assert!(took < Duration::from_secs(5), "{took:?}");
    let close = loop {
        match ws.next().await {
            Some(Ok(Message::Close(frame))) => break frame.map(|f| u16::from(f.code)),
            Some(Ok(_)) => {}
            _ => break None,
        }
    };
    assert_eq!(close, Some(1001));
    // Nothing listens now.
    let mut h = backend();
    h.env("PANELATOR_LISTEN", format!("127.0.0.1:{port}"));
    assert_eq!(health(&mut h), 1);
}

#[test]
fn start_failures_exit_2() {
    let manifests = tempfile::tempdir().unwrap();
    std::fs::write(manifests.path().join("manifest.json"), "{}").unwrap();
    let cases: Vec<(&str, Vec<String>, bool)> = vec![
        ("no database URL", vec![], false),
        (
            "max-boards 0",
            vec!["--max-boards".into(), "0".into()],
            true,
        ),
        (
            "max-boards 4097",
            vec!["--max-boards".into(), "4097".into()],
            true,
        ),
        (
            "bad listen",
            vec!["--listen".into(), "nowhere".into()],
            true,
        ),
        (
            "bad log level",
            vec!["--log-level".into(), "loud".into()],
            true,
        ),
        ("unknown option", vec!["--colour".into()], true),
        (
            "unreadable certificate",
            vec![
                "--tls-cert".into(),
                "/nonexistent.pem".into(),
                "--tls-key".into(),
                "/nonexistent.key".into(),
            ],
            true,
        ),
        (
            "a certificate without a key",
            vec!["--tls-cert".into(), "/nonexistent.pem".into()],
            true,
        ),
        (
            "invalid catalogue",
            vec!["--manifests".into(), manifests.path().display().to_string()],
            true,
        ),
    ];
    for (what, args, with_db) in cases {
        let mut c = backend();
        c.env_remove("DATABASE_URL");
        if with_db {
            c.env("DATABASE_URL", database_url());
        }
        c.arg("serve").args(&args).arg("--listen=127.0.0.1:0");
        // `serve` is already the first argument here.
        let out = c.output().unwrap();
        assert_eq!(
            out.status.code(),
            Some(2),
            "{what}: {}",
            String::from_utf8_lossy(&out.stderr)
        );
        assert!(out.stdout.is_empty(), "{what}");
    }
}

#[test]
fn a_database_that_does_not_answer_exits_2_and_is_not_printed() {
    let mut c = serve_cmd();
    c.env("DATABASE_URL", "postgres://user:sekrit@127.0.0.1:1/nothing")
        .args(["--listen", "127.0.0.1:0"]);
    let started = Instant::now();
    let (code, stderr) = start_status(c);
    assert_eq!(code, 2);
    assert!(
        started.elapsed() >= Duration::from_secs(25),
        "it waits for the database"
    );
    assert!(!stderr.contains("sekrit"), "{stderr}");
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn a_failing_migration_exits_2(pool: PgPool) {
    sqlx::query("UPDATE _sqlx_migrations SET checksum = '\\x00'::bytea")
        .execute(&pool)
        .await
        .unwrap();
    let mut c = serve_cmd();
    c.env("DATABASE_URL", url_of(&pool))
        .args(["--listen", "127.0.0.1:0"]);
    let (code, stderr) = tokio::task::spawn_blocking(move || start_status(c))
        .await
        .unwrap();
    assert_eq!(code, 2);
    assert!(stderr.contains("migration"), "{stderr}");
}

fn cert_set(dir: &Path) -> (String, String) {
    write_set(dir, &["panelator.example".into()], 1, false).unwrap();
    (
        dir.join("server.pem").display().to_string(),
        dir.join("server.key").display().to_string(),
    )
}

#[test]
fn tls_and_health() {
    let (one, two) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (cert, key) = cert_set(one.path());
    let (other_cert, _) = cert_set(two.path());
    let mut c = serve_cmd();
    c.env("DATABASE_URL", database_url())
        .env("PANELATOR_LISTEN", "127.0.0.1:0")
        .env("PANELATOR_TLS_CERT", &cert)
        .env("PANELATOR_TLS_KEY", &key);
    let running = serve(c);
    assert_eq!(running.line["tls"], true);
    let port = running.port();
    let listen = format!("127.0.0.1:{port}");

    // The same variables and no option: https, trusting the certificate, whatever its names.
    let mut h = backend();
    h.env("PANELATOR_LISTEN", &listen)
        .env("PANELATOR_TLS_CERT", &cert)
        .env("PANELATOR_TLS_KEY", &key);
    assert_eq!(health(&mut h), 0);

    // Another certificate is not trusted.
    let mut h = backend();
    h.env("PANELATOR_LISTEN", &listen)
        .args(["health", "--tls-cert", &other_cert]);
    assert_eq!(h.output().unwrap().status.code(), Some(1));

    // No certificate and an http URL: the TLS listener does not answer it.
    let mut h = backend();
    h.args(["health", "--url", &format!("http://{listen}/healthz")]);
    assert_eq!(h.output().unwrap().status.code(), Some(1));

    // An https URL without a certificate, and a file that is not a certificate.
    let mut h = backend();
    h.args(["health", "--url", &format!("https://{listen}/healthz")]);
    let out = h.output().unwrap();
    assert_eq!(out.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&out.stderr).contains("tls-cert"));
    let mut h = backend();
    h.env("PANELATOR_LISTEN", &listen)
        .args(["health", "--tls-cert", &key]);
    assert_eq!(h.output().unwrap().status.code(), Some(1));
    drop(running);
}

/// Spec 231 AC-4: each login option's failure exits 2 without listening and without a secret in
/// its output; an empty variable counts as unset.
#[test]
fn login_option_failures_exit_2_without_the_secret() {
    let cases: Vec<(&str, Vec<&str>)> = vec![
        ("a Google id alone", vec!["--google-client-id", "id"]),
        (
            "a Google secret alone",
            vec!["--google-client-secret", "SECRETPW"],
        ),
        ("a GitHub id alone", vec!["--github-client-id", "id"]),
        (
            "a GitHub secret alone",
            vec!["--github-client-secret", "SECRETPW"],
        ),
        (
            "an SMTP URL without a sender",
            vec!["--smtp-url", "smtp://u:SECRETPW@mail.test:587"],
        ),
        (
            "a sender that is no address",
            vec![
                "--smtp-url",
                "smtps://u:SECRETPW@mail.test",
                "--mail-from",
                "nonsense",
            ],
        ),
        (
            "an SMTP URL of another scheme",
            vec![
                "--smtp-url",
                "http://u:SECRETPW@mail.test",
                "--mail-from",
                "a@b.c",
            ],
        ),
        (
            "an SMTP URL without a host",
            vec!["--smtp-url", "smtp://", "--mail-from", "a@b.c"],
        ),
        (
            "a public URL that does not parse",
            vec!["--public-url", "not a url"],
        ),
        (
            "a public URL of another scheme",
            vec!["--public-url", "ftp://backend.test"],
        ),
        (
            "a public URL with a path",
            vec!["--public-url", "https://backend.test/api"],
        ),
        (
            "a public URL with a query",
            vec!["--public-url", "https://backend.test/?a=b"],
        ),
        (
            "a public URL with a fragment",
            vec!["--public-url", "https://backend.test/#a"],
        ),
        (
            "a web URL of another scheme",
            vec!["--web-url", "gopher://web.test"],
        ),
        ("a web URL that does not parse", vec!["--web-url", "::"]),
    ];
    for (what, args) in cases {
        let mut c = backend();
        c.env("DATABASE_URL", "postgres://user:sekrit@127.0.0.1:1/nothing");
        c.arg("serve").args(&args).arg("--listen=127.0.0.1:0");
        let out = c.output().unwrap();
        let stderr = String::from_utf8_lossy(&out.stderr).into_owned();
        assert_eq!(out.status.code(), Some(2), "{what}: {stderr}");
        assert!(out.stdout.is_empty(), "{what}");
        assert!(!stderr.is_empty(), "{what} names its cause");
        assert!(!stderr.contains("SECRETPW"), "{what}: {stderr}");
        assert!(!stderr.contains("sekrit"), "{what}: {stderr}");
    }
    // The secret in a variable, with its pair missing, is not printed either.
    let mut c = backend();
    c.env("DATABASE_URL", "postgres://user:sekrit@127.0.0.1:1/nothing")
        .env("PANELATOR_GITHUB_CLIENT_SECRET", "SECRETPW");
    c.arg("serve").arg("--listen=127.0.0.1:0");
    let out = c.output().unwrap();
    assert_eq!(out.status.code(), Some(2));
    assert!(!String::from_utf8_lossy(&out.stderr).contains("SECRETPW"));
}

#[sqlx::test(migrator = "panelator_screens::MIGRATOR")]
async fn with_no_login_option_it_starts_and_warns_that_links_go_to_the_log(pool: PgPool) {
    let mut c = serve_cmd();
    c.env("DATABASE_URL", url_of(&pool))
        // Compose passes an unset variable as an empty one.
        .env("PANELATOR_SMTP_URL", "")
        .env("PANELATOR_MAIL_FROM", "")
        .env("PANELATOR_GOOGLE_CLIENT_ID", "")
        .env("PANELATOR_GOOGLE_CLIENT_SECRET", "")
        .env("PANELATOR_PUBLIC_URL", "")
        .env("PANELATOR_WEB_URL", "")
        .args(["--listen", "127.0.0.1:0"]);
    c.stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = c.spawn().unwrap();
    let stdout = child.stdout.take().unwrap();
    let mut line = String::new();
    BufReader::new(stdout).read_line(&mut line).unwrap();
    let listening: Value = serde_json::from_str(line.trim_end()).expect("the listening line");
    let addr = listening["addr"].as_str().unwrap().to_owned();
    // Asking for a link in local mail mode writes it to the log.
    let url = format!("http://{addr}/api/v0/auth/email");
    let status = Command::new("curl")
        .args([
            "-s",
            "-o",
            "/dev/null",
            "-w",
            "%{http_code}",
            "-H",
            "content-type: application/json",
        ])
        .args(["-d", r#"{"email":"Person@Example.com"}"#, &url])
        .output()
        .unwrap();
    assert_eq!(String::from_utf8_lossy(&status.stdout), "202");
    Command::new("kill")
        .args(["-TERM", &child.id().to_string()])
        .status()
        .unwrap();
    let out = child.wait_with_output().unwrap();
    let stderr = String::from_utf8_lossy(&out.stderr).into_owned();
    assert!(
        stderr.contains("login links are written to this log"),
        "{stderr}"
    );
    assert!(stderr.contains("login methods on: email"), "{stderr}");
    let link_line = stderr
        .lines()
        .find(|l| l.contains("login link for person@example.com: "))
        .unwrap_or_else(|| panic!("{stderr}"));
    assert!(link_line.contains("WARN"), "{link_line}");
    assert!(
        link_line.contains("http://localhost:0/login/email#token="),
        "{link_line}"
    );
}

#[test]
fn asset_options_that_do_not_go_together_exit_2() {
    let file = tempfile::NamedTempFile::new().unwrap();
    let inside = file.path().join("assets");
    let cases: [(&[&str], &str); 5] = [
        (
            &["--asset-dir", "/tmp/a", "--asset-s3-bucket", "b"],
            "--asset-dir",
        ),
        (&["--asset-s3-bucket", "b"], "--asset-s3-region"),
        (&["--asset-s3-region", "r"], "--asset-s3-region"),
        (&["--asset-s3-endpoint", "http://x"], "--asset-s3-endpoint"),
        (&["--asset-dir", inside.to_str().unwrap()], "--asset-dir"),
    ];
    for (args, named) in cases {
        let out = backend()
            .arg("serve")
            .args(args)
            .env("DATABASE_URL", "postgres://nobody@127.0.0.1:1/none")
            .output()
            .unwrap();
        assert_eq!(out.status.code(), Some(2), "{args:?}");
        let text = String::from_utf8_lossy(&out.stderr);
        assert!(text.contains(named), "{args:?}: {text}");
    }
}
