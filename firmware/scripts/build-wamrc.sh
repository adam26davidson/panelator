#!/usr/bin/env bash
# Builds `wamrc` with an Xtensa backend from the WAMR commit of firmware/wamr-commit.txt and installs it under
# ${PANELATOR_WAMRC_DIR:-$HOME/.cache/panelator-wamrc}/<commit>/. Does nothing when it is already there. WAMR's released
# binaries have no Xtensa backend, so LLVM is built from source with WAMR's own wamr-compiler/build_llvm_xtensa.sh
# (the only path: Espressif releases no LLVM libraries to link against). Needs git, CMake, a C++ compiler and Python 3.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
commit="$(tr -d '[:space:]' <"$here/wamr-commit.txt")"
cache="${PANELATOR_WAMRC_DIR:-$HOME/.cache/panelator-wamrc}"
dest="$cache/$commit"

if [ -x "$dest/wamrc" ]; then
  echo "build-wamrc: $dest/wamrc is already there"
  exit 0
fi

started="$(date +%s)"
mkdir -p "$cache"
# The work tree is large (LLVM's objects): beside the cache by default, never kept.
work="$(mktemp -d "${PANELATOR_WAMRC_WORK:-${TMPDIR:-/var/tmp}}/panelator-wamrc.XXXXXX")"
trap 'rm -rf "$work"' EXIT

git init -q "$work/wamr"
git -C "$work/wamr" fetch -q --depth 1 https://github.com/bytecodealliance/wasm-micro-runtime "$commit"
git -C "$work/wamr" checkout -q FETCH_HEAD
# WAMR 2.4.6 emits the check that makes AOT code notice wasm_runtime_terminate only for a module with a shared memory,
# which ABI 0.1 excludes. Without this change a widget that never returns cannot be ended in AOT (spec 128 AC-8).
# The change is in this script, so the cache key (this file and the pin) covers it.
emit="$work/wamr/core/iwasm/compilation/aot_emit_control.c"
grep -q 'bool is_shared_memory =' "$emit"
sed -i '/bool is_shared_memory =/,/Offset of suspend_flags/{/Offset of suspend_flags/!d}' "$emit"
if grep -q 'is_shared_memory' "$emit"; then
  echo 'build-wamrc: the edit of aot_emit_control.c left is_shared_memory' >&2
  exit 1
fi

# WAMR's script installs its Python needs with `pip --user`; a virtual environment holds them (and Ninja) instead, so
# nothing is installed into the user's or the system's Python.
python3 -m venv "$work/venv"
"$work/venv/bin/pip" install -q requests==2.32.3 ninja==1.11.1.4

# One host backend beside Xtensa (the script's default is five); no ccache is assumed.
(cd "$work/wamr/wamr-compiler" &&
  PATH="$work/venv/bin:$PATH" sh ./build_llvm_xtensa.sh --arch X86 --extra-cmake-flags=-DLLVM_CCACHE_BUILD=OFF)

PATH="$work/venv/bin:$PATH" cmake -S "$work/wamr/wamr-compiler" -B "$work/wamrc-build" -G Ninja -DCMAKE_BUILD_TYPE=Release
PATH="$work/venv/bin:$PATH" cmake --build "$work/wamrc-build"

mkdir -p "$dest"
install -m 755 "$work/wamrc-build/wamrc" "$dest/wamrc.partial"
mv "$dest/wamrc.partial" "$dest/wamrc"
echo "build-wamrc: built $dest/wamrc in $(($(date +%s) - started)) s"
