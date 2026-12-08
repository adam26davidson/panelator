#!/usr/bin/env bash
# The AOT compile script's memory check (spec 130 AC-6), with a stand-in for wamrc that records its calls.
# test_compile_aot.sh <compile-aot.sh> <directory of assembled fixtures>
set -euo pipefail
script="$1"
fixtures="$2"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

cat >"$work/wamrc" <<'STANDIN'
#!/usr/bin/env bash
echo "$*" >>"$(dirname "$0")/calls"
STANDIN
chmod +x "$work/wamrc"

fail() {
  echo "test_compile_aot: $*" >&2
  exit 1
}

for name in memory-no-max-grow memory-no-max memory-max-5; do
  : >"$work/calls"
  if "$script" "$work/wamrc" "$work/out" "$fixtures/$name.wasm" 2>"$work/message"; then
    fail "$name: the script succeeded"
  fi
  grep -q "$name.wasm: memory: " "$work/message" || fail "$name: no file and 'memory' in: $(cat "$work/message")"
  [ ! -s "$work/calls" ] || fail "$name: wamrc was called: $(cat "$work/calls")"
done
grep -q "initial 1, maximum 5" "$work/message" || fail "the declared limits are not in: $(cat "$work/message")"

# A refused module stops the build before wamrc sees it, and one before it was compiled.
: >"$work/calls"
if "$script" "$work/wamrc" "$work/out" "$fixtures/grow.wasm" "$fixtures/memory-no-max.wasm" 2>/dev/null; then
  fail "a list with a refused module succeeded"
fi
[ "$(wc -l <"$work/calls")" = 1 ] || fail "expected one wamrc call, got: $(cat "$work/calls")"

: >"$work/calls"
"$script" "$work/wamrc" "$work/out" "$fixtures/grow.wasm" || fail "grow (1 4): the script failed"
grep -q -- "-o $work/out/grow.aot $fixtures/grow.wasm" "$work/calls" || fail "grow: wamrc was not called: $(cat "$work/calls")"
echo "test_compile_aot: ok"
