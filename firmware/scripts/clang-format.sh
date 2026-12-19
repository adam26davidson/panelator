#!/usr/bin/env bash
# clang-format at the one release of firmware/clang-format-version.txt (spec 318); arguments pass through.
# Another release, even another 18.x patch, can format the same file differently, so it is refused.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
required="$(cat "$here/clang-format-version.txt")"

refuse() {
  echo "clang-format.sh: required $required, observed: $1" >&2
  echo "clang-format.sh: see 'Host checks' in firmware/README.md for the setup" >&2
  exit 1
}

formatter="$(type -P clang-format || true)"
[ -n "$formatter" ] || refuse "clang-format not found on PATH"
output="$("$formatter" --version)" || refuse "$formatter --version failed"
pattern='(^|[[:space:]])clang-format version ([0-9]+(\.[0-9]+)*[^[:space:]]*)'
[[ "$output" =~ $pattern ]] || refuse "unrecognised version output from $formatter: '$output'"
observed="${BASH_REMATCH[2]}"
[ "$observed" = "$required" ] || refuse "$observed ($formatter)"

exec "$formatter" "$@"
