#!/usr/bin/env bash
# Spec 220 AC-3: fail when a lockfile pins a crate version that was yanked upstream.
# The required test check only warns for a yank (deny.toml sets yanked = "warn"); this script denies it,
# run daily on main by .github/workflows/yanked.yml. Exit 1: a yank; exit 2: cargo deny reached no verdict; else 0.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
yanked=0
no_verdict=0

# Reads one run's output (stdout and stderr together) and records its verdict for <workspace>.
judge() {
  local workspace="$1" out="$2"
  if grep -q '^error\[yanked\]' <<<"$out"; then
    echo "yanked: $workspace pins a crate version that was yanked upstream; update its lockfile (cargo update -p <crate>) on main"
    yanked=1
  elif grep -qx 'advisories FAILED' <<<"$out"; then
    echo "yanked: $workspace fails cargo deny for another advisory; the test check reports it"
  elif ! grep -qx 'advisories ok' <<<"$out"; then
    echo "yanked: cargo deny reached no verdict for $workspace"
    no_verdict=1
  fi
}

# Both runs always happen: a failing command must not stop the script under set -e.
root_out="$(cd "$root" && cargo deny check -D yanked advisories 2>&1)" || true
printf '%s\n' "$root_out"
backend_out="$(cd "$root/backend" && cargo deny --manifest-path Cargo.toml --locked --config ../deny.toml check -D yanked advisories 2>&1)" || true
printf '%s\n' "$backend_out"

judge "the root workspace (Cargo.lock)" "$root_out"
judge "backend/ (backend/Cargo.lock)" "$backend_out"

if ((yanked)); then exit 1; fi
if ((no_verdict)); then exit 2; fi
exit 0
