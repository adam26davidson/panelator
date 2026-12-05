#!/usr/bin/env bash
# Builds the firmware with idf.py inside the one container image of idf-image.txt. The only way firmware is built.
# PANELATOR_COMMIT (40 hex) names the commit the image is built from; unset, CMake asks git.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
root="$(cd "$here/.." && pwd)"
image="$(tr -d '[:space:]' <"$here/idf-image.txt")"

mode="${PANELATOR_WASM_MODE:-interp}"
if [ "$mode" != interp ] && [ "$mode" != aot ]; then
  echo "build.sh: PANELATOR_WASM_MODE must be interp or aot, got '$mode'" >&2
  exit 1
fi

# What the image embeds, built on the host before the container (spec 128 AC-12).
embed="$root/target/firmware"
"$root/sdk/rust/build-widgets.sh"
(cd "$root" && cargo run -q -p panelator-assemble-fixtures -- firmware/test/host/fixtures "$embed/fixtures")
mkdir -p "$embed/modules"
cp "$root"/target/widgets/spike-{clock,scroll,image}.wasm "$embed/fixtures/overrun.wasm" "$embed/fixtures/recursion.wasm" "$embed/modules/"
if [ "$mode" = aot ]; then
  "$here/scripts/build-wamrc.sh"
  commit="$(tr -d '[:space:]' <"$here/wamr-commit.txt")"
  "$here/scripts/compile-aot.sh" "${PANELATOR_WAMRC_DIR:-$HOME/.cache/panelator-wamrc}/$commit/wamrc" "$embed/aot" \
    "$embed"/modules/*.wasm
fi

env_args=(-e HOME=/tmp/idf-home -e IDF_TARGET=esp32s3 -e "PANELATOR_WASM_MODE=$mode")
if [ -n "${PANELATOR_COMMIT:-}" ]; then
  env_args+=(-e "PANELATOR_COMMIT=$PANELATOR_COMMIT")
fi

# Reconfigure every time so a different PANELATOR_COMMIT always reaches the image.
# The component manager writes under /opt/esp, which only root owns: give it a scratch directory.
exec docker run --rm --user "$(id -u):$(id -g)" --tmpfs /opt/esp/root_managed_components:rw,mode=1777 "${env_args[@]}" -v "$root:/work" -w /work/firmware "$image" \
  idf.py reconfigure build
