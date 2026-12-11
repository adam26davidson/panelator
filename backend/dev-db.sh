#!/usr/bin/env bash
# A throwaway Postgres for development and for check.sh (spec 217 AC-19), in Docker, on a free
# loopback port, with no named volume. The image is the one compose.yaml pins.
#
#   dev-db.sh                 start one, print its URL, remove it when you stop the script (Ctrl-C)
#   dev-db.sh start <name>    start one named <name>, print its URL as the only line on stdout, return
#   dev-db.sh stop <name>     remove the container <name> and its anonymous volume
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"

image() {
  sed -n 's/^ *image: *\(postgres:[^ ]*\) *$/\1/p' "$here/compose.yaml" | head -n 1
}

start() {
  local name="$1" image port
  image="$(image)"
  [ -n "$image" ] || { echo "dev-db.sh: no postgres image in $here/compose.yaml" >&2; exit 1; }
  docker run -d --rm --name "$name" --label panelator.dev-db=1 \
    -e POSTGRES_USER=panelator -e POSTGRES_PASSWORD=panelator -e POSTGRES_DB=panelator \
    -p 127.0.0.1::5432 "$image" >/dev/null
  for _ in $(seq 1 120); do
    if docker exec "$name" pg_isready -q -h 127.0.0.1 -U panelator -d panelator 2>/dev/null; then
      port="$(docker port "$name" 5432/tcp | sed -n 's/^127\.0\.0\.1:\([0-9]*\)$/\1/p' | head -n 1)"
      if [ -n "$port" ]; then
        echo "postgres://panelator:panelator@127.0.0.1:$port/panelator"
        return 0
      fi
    fi
    sleep 0.5
  done
  echo "dev-db.sh: Postgres in $name did not accept connections within 60 seconds" >&2
  docker logs "$name" >&2 || true
  stop "$name"
  exit 1
}

stop() {
  docker rm -f -v "$1" >/dev/null 2>&1 || true
}

case "${1:-}" in
  start) start "${2:?dev-db.sh start <name>}" ;;
  stop) stop "${2:?dev-db.sh stop <name>}" ;;
  "")
    name="panelator-dev-db-$$-$RANDOM"
    trap 'stop "$name"' EXIT
    trap 'exit 130' INT TERM
    start "$name"
    echo "dev-db.sh: running as $name; Ctrl-C stops and removes it" >&2
    while docker inspect "$name" >/dev/null 2>&1; do sleep 2; done
    ;;
  *) echo "usage: dev-db.sh [start <name> | stop <name>]" >&2; exit 2 ;;
esac
