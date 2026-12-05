#!/usr/bin/env bash
# Compiles every embedded module for the ESP32-S3 with wamrc (spec 128 AC-2). All of wamrc's flags are here.
# compile-aot.sh <wamrc> <output directory> <module.wasm>...
set -euo pipefail
wamrc="$1"
out="$2"
shift 2
# --enable-multi-thread: emits the check that lets running code notice wasm_runtime_terminate (spec 128 AC-8); with
# build-wamrc.sh's change it does so for a module whose memory is not shared. No SIMD, which the ABI excludes.
# --bounds-checks=1 --stack-bounds-checks=1: the checks that hold a module to its memory and to the native stack floor
# of the platform table; they are wamrc's defaults for this target, named here because the sandbox rests on them.
flags=(--target=xtensa --cpu=esp32s3 --enable-multi-thread --disable-simd --bounds-checks=1 --stack-bounds-checks=1)
mkdir -p "$out"
for module in "$@"; do
  name="$(basename "$module" .wasm)"
  "$wamrc" "${flags[@]}" -o "$out/$name.aot" "$module"
done
