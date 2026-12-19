#!/usr/bin/env bash
# build-wamrc.sh stops when its edit of WAMR's compiler is incomplete (spec 321 AC-1 to AC-4), with stand-ins for git
# and python3: no network, no LLVM, and a cache and work directory of its own.
# test_build_wamrc.sh <build-wamrc.sh>
set -euo pipefail
script="$1"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

fail() {
  echo "test_build_wamrc: $*" >&2
  exit 1
}

mkdir "$tmp/bin"
# The checkout puts the case's file where the fetched WAMR would have it; every other git call does nothing.
cat >"$tmp/bin/git" <<'STANDIN'
#!/usr/bin/env bash
if [ "${1:-}" = -C ] && [ "${3:-}" = checkout ]; then
  mkdir -p "$2/core/iwasm/compilation"
  cp "$CASE_INPUT" "$2/core/iwasm/compilation/aot_emit_control.c"
fi
STANDIN
# The first python3 call makes the virtual environment: it records the call, keeps the edited file and ends the script.
cat >"$tmp/bin/python3" <<'STANDIN'
#!/usr/bin/env bash
echo "$*" >>"$CASE_DIR/python-calls"
cp "$(dirname "$3")/wamr/core/iwasm/compilation/aot_emit_control.c" "$CASE_DIR/edited.c"
exit 7
STANDIN
chmod +x "$tmp/bin/git" "$tmp/bin/python3"

# The pinned WAMR's form of the condition.
cat >"$tmp/pinned.c" <<'INPUT'
check_suspend_flags(AOTCompContext *comp_ctx)
{
    LLVMValueRef terminate_addr, terminate_flags;
    bool is_shared_memory =
        comp_ctx->comp_data->memories[0].memory_flags & 0x02 ? true : false;

    /* Only need to check the suspend flags when memory is shared */
    if (!is_shared_memory) {
        return true;
    }

    /* Offset of suspend_flags */
    offset = I32_FIVE;
    return true;
}
INPUT
cat >"$tmp/expected.c" <<'EXPECTED'
check_suspend_flags(AOTCompContext *comp_ctx)
{
    LLVMValueRef terminate_addr, terminate_flags;
    /* Offset of suspend_flags */
    offset = I32_FIVE;
    return true;
}
EXPECTED
# The same, with one more use of the variable after the removed lines.
sed 's/    offset = I32_FIVE;/    offset = is_shared_memory ? I32_FIVE : I32_ONE;/' "$tmp/pinned.c" >"$tmp/later-use.c"
# No variable at all.
cat >"$tmp/no-anchor.c" <<'INPUT'
check_suspend_flags(AOTCompContext *comp_ctx)
{
    /* Offset of suspend_flags */
    offset = I32_FIVE;
    return true;
}
INPUT

# run_case <name>: runs the script on <name>.c, leaving its exit status in $status and its files in $case_dir.
run_case() {
  case_dir="$tmp/case-$1"
  mkdir -p "$case_dir/cache" "$case_dir/work"
  status=0
  CASE_INPUT="$tmp/$1.c" CASE_DIR="$case_dir" PATH="$tmp/bin:$PATH" PANELATOR_WAMRC_DIR="$case_dir/cache" \
    PANELATOR_WAMRC_WORK="$case_dir/work" "$script" >"$case_dir/stdout" 2>"$case_dir/stderr" || status=$?
}

message='build-wamrc: the edit of aot_emit_control.c left is_shared_memory'

# AC-1: an incomplete edit stops the script before the virtual environment.
run_case later-use
[ "$status" = 1 ] || fail "incomplete edit: expected status 1, got $status: $(cat "$case_dir/stderr")"
grep -qxF "$message" "$case_dir/stderr" || fail "incomplete edit: no message in: $(cat "$case_dir/stderr")"
[ ! -e "$case_dir/python-calls" ] || fail "incomplete edit: python3 was called: $(cat "$case_dir/python-calls")"
[ -z "$(find "$case_dir/cache" -name wamrc)" ] || fail "incomplete edit: a wamrc is in the cache"
[ -z "$(ls -A "$case_dir/work")" ] || fail "incomplete edit: a work tree was left behind"

# AC-2: a complete edit goes on to the virtual environment.
run_case pinned
[ "$status" = 7 ] || fail "complete edit: expected the stand-in's status 7, got $status: $(cat "$case_dir/stderr")"
grep -q '^-m venv ' "$case_dir/python-calls" || fail "complete edit: no virtual environment was asked for"
if grep -qF "$message" "$case_dir/stderr"; then
  fail "complete edit: the message was printed"
fi
diff "$tmp/expected.c" "$case_dir/edited.c" >&2 || fail "complete edit: the edited file is not the expected one"

# AC-3: a missing anchor stops the script.
run_case no-anchor
[ "$status" != 0 ] || fail "missing anchor: the script succeeded"
[ ! -e "$case_dir/python-calls" ] || fail "missing anchor: python3 was called: $(cat "$case_dir/python-calls")"

echo "test_build_wamrc: ok"
