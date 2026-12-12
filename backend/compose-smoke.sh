#!/usr/bin/env bash
# Starts backend/compose.yaml once and asks it for its health (spec 217 AC-22): a generated password, a project of its
# own and a free loopback port; /healthz answers 200, GET /api/v0/boards answers 401 unauthenticated (spec 231 AC-17) and
# GET /api/v0/auth/methods answers {"email":true,"google":false,"github":false}. Every run ends with
# `docker compose down --volumes` for its project; a failure prints the services' logs and exits non-zero.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"

project="panelator-smoke-$$-$RANDOM"
port="$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')"
POSTGRES_PASSWORD="$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')"
export POSTGRES_PASSWORD
export PANELATOR_PUBLISH="127.0.0.1:$port"
unset PANELATOR_TLS_CERT PANELATOR_TLS_KEY PANELATOR_ALLOWED_ORIGINS PANELATOR_PUBLIC_URL PANELATOR_WEB_URL \
  PANELATOR_SMTP_URL PANELATOR_MAIL_FROM PANELATOR_GOOGLE_CLIENT_ID PANELATOR_GOOGLE_CLIENT_SECRET \
  PANELATOR_GITHUB_CLIENT_ID PANELATOR_GITHUB_CLIENT_SECRET
compose=(docker compose -f "$here/compose.yaml" -p "$project")

finish() {
  status=$?
  if [ "$status" -ne 0 ]; then
    echo "compose-smoke.sh: failed; the services' logs:" >&2
    "${compose[@]}" logs --no-color >&2 || true
  fi
  "${compose[@]}" down --volumes --remove-orphans --rmi local >&2 || true
  exit "$status"
}
trap finish EXIT

"${compose[@]}" up --build --wait --wait-timeout 600

health="$(curl -sS -o /dev/null -w '%{http_code}' "http://127.0.0.1:$port/healthz")"
[ "$health" = 200 ] || { echo "compose-smoke.sh: /healthz answered $health" >&2; exit 1; }
boards="$(curl -sS -w '\n%{http_code}' "http://127.0.0.1:$port/api/v0/boards")"
case "$boards" in
  *'"error":"unauthenticated"'*$'\n401') ;;
  *) echo "compose-smoke.sh: GET /api/v0/boards answered $boards, not 401 unauthenticated" >&2; exit 1 ;;
esac
methods="$(curl -fsS "http://127.0.0.1:$port/api/v0/auth/methods")"
[ "$methods" = '{"email":true,"google":false,"github":false}' ] \
  || { echo "compose-smoke.sh: GET /api/v0/auth/methods answered $methods" >&2; exit 1; }
echo "compose-smoke.sh: healthy; /healthz 200, GET /api/v0/boards 401 unauthenticated, GET /api/v0/auth/methods $methods"
