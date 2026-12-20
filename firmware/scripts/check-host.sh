#!/usr/bin/env bash
# The firmware's host-side checks: clang-format, the generator-target check (spec 287), the host build with sanitizers, clang-tidy, ctest.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
build="${PANELATOR_HOST_BUILD:-$here/build/host}"
cd "$here"

echo "check-host: clang-format"
# The pinned release or nothing (spec 318), checked before any work, even with no source to format.
"$here/scripts/clang-format.sh" --version >/dev/null
find . \( -path ./build -o -path ./managed_components -o -path '*/third_party' \) -prune -o \
  \( -name '*.c' -o -name '*.h' -o -name '*.cpp' -o -name '*.hpp' \) -print0 |
  xargs -0 "$here/scripts/clang-format.sh" --dry-run --Werror

# What the host build embeds: the widgets and the fixtures, built by the Rust toolchain.
echo "check-host: widgets and fixtures"
"$here/../sdk/rust/build-widgets.sh"
(cd "$here/.." && cargo run -q -p panelator-assemble-fixtures -- firmware/test/host/fixtures "$build/fixtures")

echo "check-host: generator targets"
python3 -B scripts/check_generator_targets.py test/host/CMakeLists.txt

echo "check-host: host build"
cmake -S test/host -B "$build" -DCMAKE_BUILD_TYPE=Debug >/dev/null
cmake --build "$build" --parallel

echo "check-host: clang-tidy"
# The portable components and their tests only: the ESP-IDF glue is not in the host compile database.
find components/panelator_core components/wasm test/host -path '*/third_party' -prune -o -name '*.c' -print0 |
  xargs -0 clang-tidy-18 -p "$build" --quiet

echo "check-host: ctest"
ctest --test-dir "$build" --output-on-failure

echo "check-host: ok"
