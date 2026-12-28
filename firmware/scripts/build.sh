#!/usr/bin/env bash
# Builds the firmware with idf.py inside the one container image of idf-image.txt. The only way firmware is built.
# PANELATOR_COMMIT (40 hex) names the commit the image is built from. Unset or empty, HEAD is read here on the host,
# because a linked worktree's git directory lies outside the mount; where the host cannot tell, CMake asks git.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
root="$(cd "$here/.." && pwd -P)"
image="$(tr -d '[:space:]' <"$here/idf-image.txt")"

mode="${PANELATOR_WASM_MODE:-interp}"
if [ "$mode" != interp ] && [ "$mode" != aot ]; then
  echo "build.sh: PANELATOR_WASM_MODE must be interp or aot, got '$mode'" >&2
  exit 1
fi

# The live scene and the per-call budget of a measurement run (spec 191 AC-5). Unset or empty, the Kconfig defaults hold.
scene="${PANELATOR_LIVE_SCENE:-}"
budget="${PANELATOR_WIDGET_BUDGET_US:-}"
up_rate="${PANELATOR_RELAY_UP_RATE:-}"
if [ -n "$scene" ] && ! [[ "$scene" =~ ^[a-z0-9][a-z0-9-]*$ ]]; then
  echo "build.sh: PANELATOR_LIVE_SCENE must match [a-z0-9][a-z0-9-]*, got '$scene'" >&2
  exit 1
fi
# Kconfig's range for PANELATOR_WIDGET_BUDGET_US is 100 to 1000000.
if [ -n "$budget" ] && { ! [[ "$budget" =~ ^[1-9][0-9]{2,6}$ ]] || [ "$budget" -gt 1000000 ]; }; then
  echo "build.sh: PANELATOR_WIDGET_BUDGET_US must be a decimal integer from 100 to 1000000, got '$budget'" >&2
  exit 1
fi
# Kconfig's range for PANELATOR_RELAY_UP_RATE is 0 to 100 (spec 224 AC-12).
if [ -n "$up_rate" ] && { ! [[ "$up_rate" =~ ^(0|[1-9][0-9]{0,2})$ ]] || [ "$up_rate" -gt 100 ]; }; then
  echo "build.sh: PANELATOR_RELAY_UP_RATE must be a decimal integer from 0 to 100, got '$up_rate'" >&2
  exit 1
fi
# Test equipment (spec 280 AC-1): the frame dump and the portal's diagnostic lines.
frame_dump="${PANELATOR_FRAME_DUMP-0}"
if [ "$frame_dump" != 0 ] && [ "$frame_dump" != 1 ]; then
  echo "build.sh: PANELATOR_FRAME_DUMP must be 0 or 1, got '$frame_dump'" >&2
  exit 1
fi
portal_diag="${PANELATOR_PORTAL_DIAG-0}"
if [ "$portal_diag" != 0 ] && [ "$portal_diag" != 1 ]; then
  echo "build.sh: PANELATOR_PORTAL_DIAG must be 0 or 1, got '$portal_diag'" >&2
  exit 1
fi
# Test equipment (spec 309 AC-1): the rig's CA in the certificate bundle, beside the common list.
extra_ca="${PANELATOR_EXTRA_CA_FILE:-}"
if [ -n "$extra_ca" ]; then
  bad_ca() {
    echo "build.sh: PANELATOR_EXTRA_CA_FILE must $1, got '$extra_ca'" >&2
    exit 1
  }
  [ -f "$extra_ca" ] || bad_ca "name a file"
  [ "$(wc -c <"$extra_ca")" -le 2048 ] || bad_ca "be at most 2048 bytes"
  [ "$(grep -c -e '^-----BEGIN .*CERTIFICATE-----' "$extra_ca" || true)" = 1 ] || bad_ca "hold exactly one PEM certificate"
  # The extension alone, not the whole text: a subject or another field may hold these words.
  openssl x509 -in "$extra_ca" -noout -ext basicConstraints 2>/dev/null | grep -q '^[[:space:]]*CA:TRUE' ||
    bad_ca "be a PEM certificate with basicConstraints CA:TRUE"
fi
# The image's default backend (spec 235 AC-9): refused before the build when the portal's rule for the backend field
# (spec 235 AC-8, pc_form_relay_url) would refuse it. Empty means none.
default_backend="${PANELATOR_DEFAULT_BACKEND_URL:-}"
backend_ok() {
  local rest="$1" authority path host port
  rest="${rest#https://}"
  authority="${rest%%/*}"
  path="${rest#"$authority"}"
  host="${authority%%:*}"
  port=""
  if [ "$host" != "$authority" ]; then port="${authority#*:}"; fi
  [[ "$host" =~ ^[0-9A-Za-z.-]+$ ]] || return 1
  if [ "$host" != "$authority" ]; then
    [[ "$port" =~ ^[0-9]{1,5}$ ]] && [ "$((10#$port))" -ge 1 ] && [ "$((10#$port))" -le 65535 ] || return 1
  fi
  if [ -n "$path" ]; then
    [[ "$path" =~ ^[[:graph:]]+$ ]] || return 1
    case "$path" in *\?* | *\#* | *//* | */) return 1 ;; esac
  fi
  # wss://<authority><path>/relay is at most 256 bytes (spec 182 AC-2).
  [ "$((6 + ${#authority} + ${#path} + 6))" -le 256 ]
}
if [ -n "$default_backend" ] && ! (export LC_ALL=C; backend_ok "$default_backend"); then
  echo "build.sh: PANELATOR_DEFAULT_BACKEND_URL must be https://<host>[:<port>][<path>] (or without https://), got '$default_backend'" >&2
  exit 1
fi
# The values reach the build as one more sdkconfig defaults file (firmware/CMakeLists.txt).
extra="$here/build/sdkconfig.run"
mkdir -p "$here/build"
wanted=""
if [ -n "$scene" ]; then wanted+="CONFIG_PANELATOR_LIVE_SCENE=\"$scene\""$'\n'; fi
if [ -n "$budget" ]; then wanted+="CONFIG_PANELATOR_WIDGET_BUDGET_US=$budget"$'\n'; fi
if [ -n "$up_rate" ]; then wanted+="CONFIG_PANELATOR_RELAY_UP_RATE=$up_rate"$'\n'; fi
if [ -n "$default_backend" ]; then wanted+="CONFIG_PANELATOR_DEFAULT_BACKEND_URL=\"$default_backend\""$'\n'; fi
if [ "$frame_dump" = 1 ]; then wanted+="CONFIG_PANELATOR_FRAME_DUMP=y"$'\n'; fi
if [ "$portal_diag" = 1 ]; then wanted+="CONFIG_PANELATOR_PORTAL_DIAG=y"$'\n'; fi
if [ -n "$extra_ca" ]; then
  # The container sees the repository at /work only, so the certificate goes under build/.
  cp "$extra_ca" "$here/build/extra-ca.pem"
  wanted+="CONFIG_MBEDTLS_CUSTOM_CERTIFICATE_BUNDLE=y"$'\n'
  wanted+="CONFIG_MBEDTLS_CUSTOM_CERTIFICATE_BUNDLE_PATH=\"/work/firmware/build/extra-ca.pem\""$'\n'
else
  rm -f "$here/build/extra-ca.pem"
fi
# A generated sdkconfig wins over the defaults, so one left by an earlier build would keep settings the defaults no
# longer assign (spec 326): every configure starts without one, as in a fresh checkout.
rm -f "$here/sdkconfig" "$here/build/sdkconfig" "$here/build/sdkconfig.aot"
if [ -n "$wanted" ]; then printf '%s' "$wanted" >"$extra"; else rm -f "$extra"; fi

# What the image embeds, built on the host before the container (spec 128 AC-12).
embed="$root/target/firmware"
"$root/sdk/rust/build-widgets.sh"
(cd "$root" && cargo run -q -p panelator-assemble-fixtures -- firmware/test/host/fixtures "$embed/fixtures")
mkdir -p "$embed/modules"
cp "$root"/target/widgets/spike-{clock,scroll,image}.wasm "$root/target/widgets/clock.wasm" "$root/target/widgets/image.wasm" "$embed/fixtures/overrun.wasm" "$embed/modules/"
# Only the bounded board-check subset, not the exhaustive host-only fixture matrix.
for fixture in decl-{abi,hz,width,height}-{random-u32,draw-pixel} decl-healthy; do
  cp "$embed/fixtures/$fixture.wasm" "$embed/modules/"
done
if [ "$mode" = aot ]; then
  "$here/scripts/build-wamrc.sh"
  commit="$(tr -d '[:space:]' <"$here/wamr-commit.txt")"
  "$here/scripts/wasm/compile-aot.sh" "${PANELATOR_WAMRC_DIR:-$HOME/.cache/panelator-wamrc}/$commit/wamrc" "$embed/aot" \
    "$embed"/modules/*.wasm
fi

env_args=(-e HOME=/tmp/idf-home -e IDF_TARGET=esp32s3 -e "PANELATOR_WASM_MODE=$mode")
if [ -n "${PANELATOR_COMMIT:-}" ]; then
  env_args+=(-e "PANELATOR_COMMIT=$PANELATOR_COMMIT")
# Only this checkout's own .git: git would otherwise answer for a repository that merely contains the sources.
elif [ -e "$root/.git" ] && head="$(git -C "$root" rev-parse --verify HEAD 2>/dev/null)"; then
  env_args+=(-e "PANELATOR_COMMIT=$head")
  git -C "$root" diff --quiet HEAD -- 2>/dev/null || env_args+=(-e PANELATOR_COMMIT_DIRTY=1)
fi

# Each invocation retains its own handle, even after this shell becomes Docker.
# Refuse redirected build/tree ancestors: the handle must stay in this checkout.
runs="$root/firmware/build/container-runs"
mkdir -p "$runs"
if [ "$(cd "$runs" && pwd -P)" != "$runs" ]; then
  echo "build.sh: container-runs must be physically inside this checkout: $runs" >&2
  exit 1
fi
run_dir="$(mktemp -d "$runs/run.XXXXXXXXXX")"
cid_file="$run_dir/container.cid"

# Reconfigure every time so a different PANELATOR_COMMIT always reaches the image.
# The component manager writes under /opt/esp, which only root owns: give it a scratch directory.
echo "build.sh: this invocation's CID file: $cid_file (usable only after Docker has written the ID)" >&2
exec docker run --rm --user "$(id -u):$(id -g)" \
  --cidfile "$cid_file" --label panelator.firmware-build=1 --label "panelator.worktree=$root" --tmpfs /opt/esp/root_managed_components:rw,mode=1777 "${env_args[@]}" -v "$root:/work" -w /work/firmware "$image" \
  idf.py reconfigure build
