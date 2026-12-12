#!/usr/bin/env bash
# The Rust checks of product spec 13 for the backend workspace (specs 111 and 217). Fails when any step fails.
# Needs the toolchain of ../rust-toolchain.toml, cargo-nextest, cargo-deny, sqlx-cli at SQLX_CLI_VERSION, and either
# DATABASE_URL (a Postgres the tests may create databases in) or Docker, with which it starts a throwaway Postgres
# (dev-db.sh) and removes it however the script ends.
set -euo pipefail
cd "$(dirname "$0")"

# The sqlx-cli release CI installs (.github/workflows/ci.yml); the same release as the sqlx crate in Cargo.lock.
SQLX_CLI_VERSION=0.9.1
SQLX_CLI_INSTALL="cargo install --locked --version $SQLX_CLI_VERSION sqlx-cli --no-default-features --features postgres,rustls"

step() { printf '\n== %s\n' "$*"; }

# The build, lints and release build read the committed query data (backend/.sqlx/), never a database.
export SQLX_OFFLINE=true

step "sqlx-cli $SQLX_CLI_VERSION"
if ! found="$(cargo sqlx --version 2>/dev/null)"; then
  echo "check.sh: sqlx-cli is not installed; install it with: $SQLX_CLI_INSTALL" >&2
  exit 1
fi
case "$found" in
  *" $SQLX_CLI_VERSION") echo "$found" ;;
  *) echo "check.sh: sqlx-cli $SQLX_CLI_VERSION is needed, found '$found'; install it with: $SQLX_CLI_INSTALL" >&2; exit 1 ;;
esac

step "cargo fmt --all --check"
cargo fmt --all --check

step "cargo clippy --workspace --all-targets (pedantic as errors)"
cargo clippy --workspace --all-targets --locked -- -D warnings -D clippy::pedantic

step "cargo deny check (the repository's deny.toml)"
cargo deny --manifest-path Cargo.toml --locked --config ../deny.toml check

step "a Postgres for the tests"
db_container=""
cleanup() {
  if [ -n "$db_container" ]; then
    ./dev-db.sh stop "$db_container"
  fi
}
trap cleanup EXIT
if [ -n "${DATABASE_URL:-}" ]; then
  echo "using DATABASE_URL"
elif command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
  db_container="panelator-check-$$-$RANDOM"
  DATABASE_URL="$(./dev-db.sh start "$db_container")"
  export DATABASE_URL
  echo "started $db_container"
else
  echo "check.sh: the tests need a Postgres: set DATABASE_URL, or make Docker usable so check.sh can start one" >&2
  exit 1
fi

step "migrations, and the committed query data (cargo sqlx prepare --check)"
cargo sqlx migrate run --source crates/screens/migrations
SQLX_OFFLINE=false cargo sqlx prepare --workspace --check -- --all-targets --locked

step "cargo nextest run --workspace"
cargo nextest run --workspace --locked

step "release build of the relay stub"
./build-relay-stub.sh

step "release build of the backend"
cargo build --release --locked -p panelator-backend
