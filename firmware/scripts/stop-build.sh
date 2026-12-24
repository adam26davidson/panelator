#!/usr/bin/env bash
# Cancel only the invocation whose exact handle the caller retained. No discovery or fallback.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)"

# Python preserves CID bytes (including NULs and extra newlines) and parses Docker's JSON without shell splitting.
exec python3 - "$root" "$@" <<'PY'
import json
from pathlib import Path
import re
import subprocess
import sys


def fail(message):
    print(f"stop-build.sh: {message}", file=sys.stderr)
    sys.exit(1)


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate inspection key")
        result[key] = value
    return result


root = Path(sys.argv[1])
if len(sys.argv) != 3 or not Path(sys.argv[2]).is_absolute():
    fail('usage: firmware/scripts/stop-build.sh "<absolute-cid-file-path>"')
try:
    tree = root / "firmware/build/container-runs"
    # Redirected ancestors must not turn a foreign output tree into local authority.
    if tree.resolve(strict=True) != tree:
        fail("container-runs must be physically inside this checkout")
    handle = Path(sys.argv[2]).resolve(strict=True)
    if handle.name != "container.cid" or handle.parent.parent != tree or not handle.is_file():
        fail("CID file must be in one of this checkout's container-runs directories")
    raw = handle.read_bytes()
    if re.fullmatch(rb"[0-9a-f]{64}\n?", raw) is None:
        fail("CID file must contain one full lowercase hexadecimal container ID")
    cid = raw.rstrip(b"\n").decode("ascii")
except (OSError, RuntimeError, ValueError) as error:
    fail(f"cannot read local CID file: {error}")

try:
    inspected = subprocess.run(["docker", "inspect", "--type", "container", cid],
                               capture_output=True, check=True)
    data = json.loads(inspected.stdout, object_pairs_hook=unique_object)
    if not isinstance(data, list) or len(data) != 1 or not isinstance(data[0], dict):
        fail("unreadable container inspection response")
    entry = data[0]
    config = entry.get("Config")
    labels = config.get("Labels") if isinstance(config, dict) else None
    if (entry.get("Id") != cid or not isinstance(labels, dict)
            or labels.get("panelator.firmware-build") != "1"
            or labels.get("panelator.worktree") != str(root)):
        fail("container ownership does not match this checkout and firmware build purpose")
except (OSError, subprocess.CalledProcessError, ValueError, UnicodeError) as error:
    fail(f"container inspection failed: {error}")

try:
    subprocess.run(["docker", "stop", "--time", "10", cid], check=True)
except (OSError, subprocess.CalledProcessError) as error:
    fail(f"container stop failed (no fallback): {error}")
PY
