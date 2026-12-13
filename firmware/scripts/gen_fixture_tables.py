#!/usr/bin/env python3
"""Turns the fixture index of schemas/product/fixtures/ into C tables for the host tests (spec 224 AC-4).

Every .cbor file the index lists for a relay message schema becomes a row (its bytes, whether it is accepted, the error
kind the index names); the value of an accepted one is read from the .json twin the index names. Nothing is copied by
hand: the tables are written when the host tests are built.
"""
import argparse
import json
import os
import sys

BACKEND = "backend-message.schema.json"
BOARD = "board-message.schema.json"


def c_bytes(data):
    """A C initializer list of bytes."""
    if not data:
        return "{0}"
    return "{" + ",".join(str(b) for b in data) + "}"


def c_text(text):
    """A C string literal for UTF-8 text, every non-printable byte as a three-digit octal escape."""
    out = []
    for b in text.encode("utf-8"):
        ch = chr(b)
        if ch in '"\\':
            out.append("\\" + ch)
        elif 0x20 <= b < 0x7F and ch != "?":
            out.append(ch)
        else:
            out.append("\\%03o" % b)
    return '"' + "".join(out) + '"'

# Fixtures of the messages spec 232 added (auth, challenge, claim_code, claimed, factory_reset).
RELAY_AUTH_PREFIXES = ("auth", "challenge", "claim-code", "claimed", "factory-reset")
# Fixtures of the backend's `time` message (spec 233); the board's decoder of it is firmware-board-time's.
TIME_PREFIX = "time-"


def rows(fixtures):
    """The relay-message rows of an index, each with its twin value read: (entry, bytes, value or None)."""
    result = []
    for entry in sorted(fixtures["entries"], key=lambda e: e["file"]):
        if entry["schema"] not in (BACKEND, BOARD) or not entry["file"].endswith(".cbor"):
            continue
        result.append(entry)
    return result


def generate(directory):
    with open(os.path.join(directory, "index.json"), encoding="utf-8") as f:
        index = json.load(f)
    lines = ['#include "fixture_tables.h"', ""]
    pushes = []
    hellos = []
    for entry in rows({"entries": index["fixtures"]}):
        with open(os.path.join(directory, entry["file"]), "rb") as f:
            data = f.read()
        ident = entry["file"][: -len(".cbor")].replace("-", "_")
        accept = entry["expect"] == "accept"
        if entry["file"].startswith(RELAY_AUTH_PREFIXES):
            continue  # the identity messages of spec 232 are not read by this board yet
        if entry["file"].startswith(TIME_PREFIX):
            continue  # the `time` message of spec 233 is not read by this board yet
        if entry["schema"] == BOARD and not accept:
            continue  # a rejected board message is not for the hello encoder
        lines.append("static const uint8_t bytes_%s[] = %s;" % (ident, c_bytes(data)))
        error = entry.get("error", "")
        if entry["schema"] == BACKEND:
            placements = ""
            panel = (0, 0)
            count = 0
            if accept:
                with open(os.path.join(directory, entry["value"]), encoding="utf-8") as f:
                    value = json.load(f)
                screen = value["screen"]
                panel = (screen["panel"]["width"], screen["panel"]["height"])
                count = len(screen["placements"])
                items = []
                for p in screen["placements"]:
                    w = p["widget"]
                    items.append(
                        "{%s,%s,%s,%s,%d,%d,%d,%d,%d,%s}"
                        % (
                            c_text(p["id"]),
                            c_text(w["namespace"]),
                            c_text(w["name"]),
                            c_text(w["version"]),
                            p["x"],
                            p["y"],
                            p["width"],
                            p["height"],
                            p["z"],
                            c_text(p["config"]),
                        )
                    )
                placements = ",".join(items)
                lines.append("static const fx_placement_t placements_%s[] = {%s};" % (ident, placements or "{0}"))
            pushes.append(
                '{"%s",bytes_%s,sizeof(bytes_%s),%d,"%s",%d,%d,%d,%s}'
                % (
                    entry["file"],
                    ident,
                    ident,
                    1 if accept else 0,
                    error,
                    panel[0],
                    panel[1],
                    count,
                    ("placements_" + ident) if accept else "NULL",
                )
            )
        elif accept:
            with open(os.path.join(directory, entry["value"]), encoding="utf-8") as f:
                value = json.load(f)
            hellos.append(
                '{"%s",bytes_%s,sizeof(bytes_%s),%s,%d,%d}'
                % (
                    entry["file"],
                    ident,
                    ident,
                    c_text(value["firmware_version"]),
                    value["panel"]["width"],
                    value["panel"]["height"],
                )
            )
    lines.append("const fx_push_t fx_pushes[] = {%s};" % ",".join(pushes or ["{0}"]))
    lines.append("const size_t fx_push_count = %d;" % len(pushes))
    lines.append("const fx_hello_t fx_hellos[] = {%s};" % ",".join(hellos or ["{0}"]))
    lines.append("const size_t fx_hello_count = %d;" % len(hellos))
    return "\n".join(lines) + "\n"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--fixtures", required=True)
    parser.add_argument("--out", required=True)
    args = parser.parse_args()
    text = generate(args.fixtures)
    with open(args.out, "w", encoding="utf-8") as f:
        f.write(text)
    return 0


if __name__ == "__main__":
    sys.exit(main())
