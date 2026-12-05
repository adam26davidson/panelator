#!/usr/bin/env bash
# Compiles every embedded module for the ESP32-S3 with wamrc (spec 128 AC-2). All of wamrc's flags are here.
# compile-aot.sh <wamrc> <output directory> <module.wasm>...
set -euo pipefail
wamrc="$1"
out="$2"
shift 2
# --enable-multi-thread: emits the check that lets running code notice wasm_runtime_terminate (spec 128 AC-8); with
# build-wamrc.sh's change it does so for a module whose memory is not shared. No SIMD, which the ABI excludes.
flags=(--target=xtensa --cpu=esp32s3 --enable-multi-thread --disable-simd)
mkdir -p "$out"
for module in "$@"; do
  name="$(basename "$module" .wasm)"
  "$wamrc" "${flags[@]}" -o "$out/$name.aot" "$module"
done
