# backend

The Rust workspace of the backend (product spec 5). It is its own Cargo workspace with its own
`Cargo.lock`; the workspace at the repository root (SDK, test host, widgets) excludes it. The two share
the toolchain pinned by the root `rust-toolchain.toml` and the dependency policy in the root
`deny.toml`.

## Crates

A crate under `crates/` is a domain of product spec 5 (relay, accounts, screens, feeds and so on). A new
domain is a new directory under `backend/crates/`. Code on a sensitive path
(`agents/sensitive-paths.txt`) sits in a directory of that name, so the security review sees it: the
relay is `crates/relay/`.

| Crate | What it is |
|---|---|
| `crates/assets/` | The storage of spec 349: the `AssetStore` interface, a filesystem store, an S3 store and an in-memory store for tests. See its [README](crates/assets/README.md). |
| `crates/workers/` | The decoding, checking and transcoding of an upload into raw frames (spec 349), run in a bounded pool. See its [README](crates/workers/README.md). |
| `crates/auth/` | Accounts and login of spec 231: the email link, Google and GitHub flows, the session cookie and its check, the mailers and the routes under `/api/v0/auth/`; it reaches the store through a trait the server implements. Sensitive path. See its [README](crates/auth/README.md). |
| `crates/relay/` | The relay service of spec 217 (the endpoint a board dials, its hello and config push) and the WebSocket relay stub of spec 111, the HIL rig's traffic generator. See its [README](crates/relay/README.md). |
| `crates/screens/` | The screen store of spec 217: boards, their screens and each board's applied screen in Postgres, its migrations and every SQL statement. See its [README](crates/screens/README.md). |
| `crates/server/` | The backend itself, the binary `panelator-backend` (spec 217): the process, the HTTP API, the widget catalogue and the wiring of the store to the relay. See its [README](crates/server/README.md). |
| `crates/wire/` | The wire types of spec 210: screen config, widget manifest and relay messages, their rules and CBOR form, and the emitter of the generated `schemas/product/`. See its [README](crates/wire/README.md). |

## The tz database

The server crate (`crates/server/`, module `tz`) holds the tz database, compiled into the binary by the `jiff-tzdb` crate; the backend never reads the host's zoneinfo. A board's timezone is a zone name of it and its rule (the footer of the zone's TZif data) is sent with `time` (spec 233). A new tz release reaches boards when that dependency is bumped and the backend is rebuilt; its tests fail when a release changes a fixture zone's rule or produces a name or rule a board cannot hold.

## Checks

```
backend/check.sh               # fmt, clippy pedantic as errors, cargo-deny, migrations, sqlx prepare --check,
                               # cargo-nextest against a Postgres, release builds
backend/build-relay-stub.sh    # builds the stub in release mode, prints the binary's path
backend/dev-db.sh              # a throwaway Postgres in Docker; prints its URL, removed when you stop the script
backend/compose-smoke.sh       # starts compose.yaml once, checks /healthz and GET /api/v0/boards, removes it all
```

A crate version yanked upstream is a warning in the cargo-deny step; `tools/check-yanked.sh`, run daily
on `main` by `.github/workflows/yanked.yml`, is what fails for one (spec 220).

All run from any directory. You need the toolchain `rust-toolchain.toml` pins (rustup installs it on
first use), `cargo-nextest` 0.9.152, `cargo-deny` 0.22.0 and `sqlx-cli` 0.9.1 (the versions
`.github/workflows/ci.yml` installs), and Docker:

```
cargo install --locked --version 0.9.152 cargo-nextest
cargo install --locked --version 0.22.0 cargo-deny
cargo install --locked --version 0.9.1 sqlx-cli --no-default-features --features postgres,rustls
```

The build, clippy and the release builds run with `SQLX_OFFLINE=true`: the queries are checked
against the committed data in `backend/.sqlx/`, so the workspace builds with no database. The tests
need a real Postgres: `check.sh` uses `DATABASE_URL` when it is set, and otherwise starts one with
`dev-db.sh` under a name of its own and removes it when it exits, however it exits. With neither it
fails naming both. `pnpm test` runs none of this.

CI's `test` job runs `backend/check.sh`, uploads the stub as the artifact `relay-stub`, and runs
`backend/compose-smoke.sh`.

## The database

To work on the store or the server, start a database and point `DATABASE_URL` at it:

```
backend/dev-db.sh                       # prints postgres://panelator:panelator@127.0.0.1:<port>/panelator
export DATABASE_URL=<that URL>
cargo sqlx migrate run --source backend/crates/screens/migrations
cargo nextest run --manifest-path backend/Cargo.toml --workspace
```

**A migration** is a new file in `crates/screens/migrations/`, named `<UTC timestamp>_<what>.sql`
(`cd backend && cargo sqlx migrate add --source crates/screens/migrations <what>` writes one). A migration that has merged to `main` is never edited:
a change is always a new file.

**After changing a query** (or adding one) in `crates/screens/src/`, refresh the offline data with the
database migrated and commit `backend/.sqlx/`:

```
cd backend && cargo sqlx prepare --workspace -- --all-targets
```

`check.sh` fails at its prepare check when the data is missing or stale.

## Running it with Docker Compose

`compose.yaml` runs the backend (built from `Dockerfile`, the repository root as context) and
Postgres; it is the file later given to self-hosters. The database's data is in a named volume and
its port is published nowhere.

```
POSTGRES_PASSWORD=<a password> docker compose -f backend/compose.yaml up --build -d
curl http://127.0.0.1:8080/healthz
```

Variables: `POSTGRES_PASSWORD` (required), `PANELATOR_PUBLISH` (where the backend's port is
published, default `127.0.0.1:8080`), `PANELATOR_ALLOWED_ORIGINS`, `PANELATOR_LOG_LEVEL`, and
`PANELATOR_TLS_CERT` with `PANELATOR_TLS_KEY`. Login (spec 231): `PANELATOR_PUBLIC_URL`,
`PANELATOR_WEB_URL`, `PANELATOR_SMTP_URL` with `PANELATOR_MAIL_FROM`, and the client id and secret
variables of Google and GitHub, all empty by default. With no SMTP URL the sign-in link is written to
the backend's log: read it with `docker compose -f backend/compose.yaml logs backend`. Accounts own
boards, and anyone who can reach the address can create an account and claim any board whose code
they can see: keep the backend on a loopback address or a network you trust (see `crates/server/README.md`).

**Uploaded images and gifs (spec 349).** The backend keeps the files of an upload and the frames it
transcodes for a panel in storage you choose: a directory (`PANELATOR_ASSET_DIR`, by default the named
volume `asset-data`, which the container's user can write) or an S3 bucket (`PANELATOR_ASSET_S3_BUCKET`
with `PANELATOR_ASSET_S3_REGION`, and `PANELATOR_ASSET_S3_ENDPOINT` for a compatible service; set
`PANELATOR_ASSET_DIR` empty to use a bucket). Naming both, a bucket without a region, or a directory
that cannot be written is a start failure (exit 2). With neither, the backend starts, logs a warning,
and the asset routes answer `unavailable` (503). The S3 store reads its credentials from AWS's
standard environment variables `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and `AWS_SESSION_TOKEN`
(the last for temporary keys), never from an option, and never logs them. `backend/compose.yaml`
passes them to the backend from the environment of `docker compose`, each empty by default. With no
keys set the backend uses the instance's role; a bucket on another S3 server named with
`PANELATOR_ASSET_S3_ENDPOINT` has no role and needs them. The files and the database go together: back the volume (or
the bucket) up when you back up Postgres, because a restored database that names files the storage
no longer holds has frames it cannot send.

**A certificate.** A board connects only over TLS. To serve TLS from the container, mount a
directory holding the PEM certificate (with its chain) and key, and name the files as the container
sees them, for example in a `compose.override.yaml` beside `compose.yaml`:

```yaml
services:
  backend:
    volumes:
      - ./certs:/certs:ro
```

```
PANELATOR_TLS_CERT=/certs/server.pem PANELATOR_TLS_KEY=/certs/server.key \
POSTGRES_PASSWORD=<a password> docker compose -f backend/compose.yaml -f backend/compose.override.yaml up -d
```

The container's health check (`panelator-backend health`) then asks over https, trusting exactly
that certificate. The key must be readable by the container's user (uid 10001). `panelator-relay-stub
gen-cert` makes a certificate and key for a development machine or the rig.
