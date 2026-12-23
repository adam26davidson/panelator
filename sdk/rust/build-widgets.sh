#!/usr/bin/env bash
# Builds the three spike widgets, the built-in clock and image widgets and the four conformance modules of ABI 0.2 and 0.3 for wasm32-unknown-unknown in release mode
# and copies them to target/widgets/. The toolchain and target come from rust-toolchain.toml; the
# stack and memory limits from .cargo/config.toml. Modules are not committed: the golden frames are
# the contract.
set -euo pipefail
cd "$(dirname "$0")/../.."
cargo build --release --target wasm32-unknown-unknown -p spike-clock -p spike-scroll -p spike-image -p clock -p image-widget -p conf-text -p conf-motion -p conf-store -p conf-log
mkdir -p target/widgets
check_size() {
  size=$(stat -c %s "target/widgets/$1")
  echo "target/widgets/$1: $size bytes"
  if [ "$size" -gt 65536 ]; then echo "$1 is over 64 KiB" >&2; exit 1; fi
}
for w in clock scroll image; do
  cp "target/wasm32-unknown-unknown/release/spike_$w.wasm" "target/widgets/spike-$w.wasm"
  check_size "spike-$w.wasm"
done
cp target/wasm32-unknown-unknown/release/clock.wasm target/widgets/clock.wasm
check_size clock.wasm
cp target/wasm32-unknown-unknown/release/image_widget.wasm target/widgets/image.wasm
check_size image.wasm
for w in text motion store log; do
  cp "target/wasm32-unknown-unknown/release/conf_$w.wasm" "target/widgets/conf-$w.wasm"
  check_size "conf-$w.wasm"
done
