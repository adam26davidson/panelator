#!/usr/bin/env python3
"""Turns the fixture index of schemas/product/fixtures/ into C tables for the host tests (spec 224 AC-4).

Every applicable .cbor fixture of a supported (schema, message_type) pair becomes a row, with the original error
kind for backend rejections. Accepted values come from the named .json twin. Unsupported types are reported, not
sent to a different codec. The tables are written when the host tests are built (spec 410).
"""
import argparse
import base64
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

def b64url_bytes(text, length):
    """The bytes of canonical base64url text of an expected length (spec 232), decoded here and not by the board's code."""
    data = base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))
    assert len(data) == length, (text, length)
    return data


# Positive codec coverage, extended by the firmware child that adds a codec and its table tests.
# Backend children add fixtures without synchronising a filename exclusion list (spec 410 AC-2).
HANDLERS = {
    (BACKEND, "config_push"): "pushes",
    (BACKEND, "challenge"): "backends",
    (BACKEND, "claim_code"): "backends",
    (BACKEND, "claimed"): "backends",
    (BACKEND, "factory_reset"): "backends",
    (BACKEND, "time"): "times",
    (BACKEND, "asset_begin"): "assets",
    (BACKEND, "asset_chunk"): "assets",
    (BACKEND, "asset_drop"): "assets",
    (BOARD, "hello"): "hellos",
    (BOARD, "auth"): "auths",
    (BOARD, "asset_result"): "asset_results",
}


class FixtureError(ValueError):
    """Invalid classification, never an unsupported-codec exclusion."""


def message_type(entry):
    tag = entry.get("message_type")
    if not isinstance(tag, str) or not tag:
        raise FixtureError("%s: message_type must be a nonempty string" % entry["file"])
    return tag


def accepted_value(directory, entry):
    """Read and check the twin before any type-specific access, even for an unsupported type."""
    with open(os.path.join(directory, entry["value"]), encoding="utf-8") as f:
        value = json.load(f)
    if not isinstance(value, dict) or value.get("type") != message_type(entry):
        raise FixtureError("%s: message_type mismatch with value %s type" % (entry["file"], entry["value"]))
    return value


def rows(fixtures):
    """All relay CBOR candidates in filename order, with required classification validated."""
    result = []
    for entry in sorted(fixtures["entries"], key=lambda e: e["file"]):
        if entry["schema"] not in (BACKEND, BOARD) or not entry["file"].endswith(".cbor"):
            continue
        message_type(entry)
        result.append(entry)
    return result


CASE_MEMBERS = ("name", "screen", "table", "panel", "placements", "missing")
ROW_MEMBERS = ("namespace", "name", "version", "module")
PLACEMENT_MEMBERS = ("module", "x", "y", "width", "height", "z", "opacity", "config")


class CaseError(ValueError):
    """A case of the screen-scene vectors that the tables cannot hold (spec 242 AC-3); the message names the case."""


def scene_cases(directory, vectors):
    """The C text of the screen-scene cases of sdk/conformance/screen-scene/vectors.json (spec 242 AC-3)."""
    with open(vectors, encoding="utf-8") as f:
        cases = json.load(f)["cases"]
    lines = []
    entries = []
    for n, case in enumerate(cases):
        label = case.get("name", "#%d" % n) if isinstance(case, dict) else "#%d" % n
        for member in CASE_MEMBERS:
            if member not in case:
                raise CaseError("case %s: lacks the member %s" % (label, member))
        for member in ("width", "height"):
            if member not in case["panel"]:
                raise CaseError("case %s: panel lacks %s" % (label, member))
        for row in case["table"]:
            for member in ROW_MEMBERS:
                if member not in row:
                    raise CaseError("case %s: a table row lacks %s" % (label, member))
        for p in case["placements"]:
            for member in PLACEMENT_MEMBERS:
                if member not in p:
                    raise CaseError("case %s: a placement lacks %s" % (label, member))
        push = case["screen"]
        if not os.path.isfile(os.path.join(directory, "config-push-%s.cbor" % push)):
            raise CaseError("case %s: the screen %s names no config-push-%s.cbor" % (label, push, push))
        ident = "case_%d" % n
        lines.append(
            "static const fx_scene_row_t rows_%s[] = {%s};"
            % (
                ident,
                ",".join(
                    "{%s,%s,%s,%s}" % tuple(c_text(r[m]) for m in ROW_MEMBERS) for r in case["table"]
                )
                or "{0}",
            )
        )
        items = []
        for p in case["placements"]:
            items.append(
                "{%s,%d,%d,%d,%d,%d,%d,%s,%d}"
                % (
                    c_text(p["module"]),
                    p["x"],
                    p["y"],
                    p["width"],
                    p["height"],
                    p["z"],
                    p["opacity"],
                    c_text(p["config"]),
                    len(p["config"].encode("utf-8")),
                )
            )
        lines.append("static const fx_scene_placement_t placements_%s[] = {%s};" % (ident, ",".join(items) or "{0}"))
        lines.append(
            "static const char* const missing_%s[] = {%s};" % (ident, ",".join(c_text(m) for m in case["missing"]) or "NULL")
        )
        entries.append(
            "{%s,%s,rows_%s,%d,%d,%d,placements_%s,%d,missing_%s,%d}"
            % (
                c_text(case["name"]),
                c_text("config-push-%s.cbor" % push),
                ident,
                len(case["table"]),
                case["panel"]["width"],
                case["panel"]["height"],
                ident,
                len(case["placements"]),
                ident,
                len(case["missing"]),
            )
        )
    lines.append("const fx_scene_case_t fx_scene_cases[] = {%s};" % ",".join(entries or ["{0}"]))
    lines.append("const size_t fx_scene_case_count = %d;" % len(entries))
    return lines


def tz_points(points):
    return ",".join("{%dLL,%d}" % (p["unix_s"], p["offset_s"]) for p in points)


def tz_cases(path):
    """The C text of firmware/test/host/fixtures/tz-offsets.json (spec 247 AC-5): zones, rules and refused rules."""
    if path is None:
        return [
            "const fx_tz_case_t fx_tz_cases[] = {{0}};",
            "const size_t fx_tz_case_count = 0;",
            "const char* const fx_tz_refused[] = {NULL};",
            "const size_t fx_tz_refused_count = 0;",
        ]
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    lines = []
    entries = []
    n = 0
    for kind, items in (("zone", sorted(data["zones"].items())), ("rule", [(r["name"], r) for r in data["rules"]])):
        for name, item in items:
            lines.append("static const fx_tz_point_t tz_points_%d[] = {%s};" % (n, tz_points(item["offsets"])))
            entries.append('{"%s",%s,%s,tz_points_%d,%d}' % (kind, c_text(name), c_text(item["rule"]), n, len(item["offsets"])))
            n += 1
    lines.append("const fx_tz_case_t fx_tz_cases[] = {%s};" % ",".join(entries or ["{0}"]))
    lines.append("const size_t fx_tz_case_count = %d;" % len(entries))
    lines.append("const char* const fx_tz_refused[] = {%s};" % ",".join(c_text(r) for r in data["refused"]))
    lines.append("const size_t fx_tz_refused_count = %d;" % len(data["refused"]))
    return lines


def generate(directory, vectors=None, tz_vectors=None):
    with open(os.path.join(directory, "index.json"), encoding="utf-8") as f:
        index = json.load(f)
    lines = ['#include "fixture_tables.h"', ""]
    pushes = []
    hellos = []
    backends = []  # the messages spec 232 added, read by the one decoder (spec 235 AC-4)
    auths = []
    times = []  # the `time` message (spec 247 AC-2)
    assets = []
    asset_results = []
    for entry in rows({"entries": index["fixtures"]}):
        accept = entry["expect"] == "accept"
        value = accepted_value(directory, entry) if accept else {}
        handler = HANDLERS.get((entry["schema"], entry["message_type"]))
        if handler is None:
            print("gen_fixture_tables: excluded %s (%s, message_type=%s)" % (
                entry["file"], entry["schema"].removesuffix(".schema.json"), entry["message_type"]), file=sys.stderr)
            continue
        if entry["schema"] == BOARD and not accept:
            continue  # a rejected board message is not for the encoders
        with open(os.path.join(directory, entry["file"]), "rb") as f:
            data = f.read()
        ident = entry["file"][: -len(".cbor")].replace("-", "_")
        lines.append("static const uint8_t bytes_%s[] = %s;" % (ident, c_bytes(data)))
        error = entry.get("error", "")
        if handler in ("assets", "asset_results"):
            if handler == "asset_results":
                asset_results.append('{%s,bytes_%s,sizeof(bytes_%s),%s,%s}' % (
                    c_text(entry["file"]), ident, ident, c_text(value["name"]), c_text(value["result"])))
                continue
            text = value.get("data", "")
            data = base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))
            lines.append("static const uint8_t data_%s[] = %s;" % (ident, c_bytes(data)))
            names = value.get("names", [])
            lines.append("static const char* const names_%s[] = {%s};" % (
                ident, ",".join(c_text(n) for n in names) or "NULL"))
            assets.append('{%s,bytes_%s,sizeof(bytes_%s),%d,%s,%s,%s,%d,%d,%d,%d,%s,%d,data_%s,%d,names_%s,%d}' % (
                c_text(entry["file"]), ident, ident, int(accept), c_text(error), c_text(value.get("type", "")),
                c_text(value.get("name", "")), value.get("width", 0), value.get("height", 0), value.get("frames", 0),
                value.get("bytes", 0), c_bytes(b64url_bytes(value["sha256"], 32) if "sha256" in value else bytes(32)),
                value.get("offset", 0), ident, len(data), ident, len(names)))
            continue
        if handler == "times":
            unix_ms, zone, rule = 0, "", ""
            if accept:
                unix_ms, zone, rule = value["unix_ms"], value["timezone"], value["rule"]
            times.append(
                '{"%s",bytes_%s,sizeof(bytes_%s),%d,"%s",%dULL,%s,%s}'
                % (entry["file"], ident, ident, 1 if accept else 0, error, unix_ms, c_text(zone), c_text(rule))
            )
            continue
        if handler in ("auths", "backends"):
            if handler == "auths":
                auths.append(
                    '{"%s",bytes_%s,sizeof(bytes_%s),%s,%s}'
                    % (
                        entry["file"],
                        ident,
                        ident,
                        c_bytes(b64url_bytes(value["public_key"], 65)),
                        c_bytes(b64url_bytes(value["signature"], 64)),
                    )
                )
                continue
            kind, nonce, code, name = "", [0] * 32, "", ""
            if accept:
                kind = value["type"]
                if kind == "challenge":
                    nonce = list(b64url_bytes(value["nonce"], 32))
                code = value.get("code", "")
                name = value.get("name", "")
            backends.append(
                '{"%s",bytes_%s,sizeof(bytes_%s),%d,"%s","%s",%s,%s,%s}'
                % (entry["file"], ident, ident, 1 if accept else 0, error, kind, c_bytes(nonce), c_text(code), c_text(name))
            )
            continue
        if handler == "pushes":
            placements = ""
            panel = (0, 0)
            count = 0
            if accept:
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
        elif handler == "hellos":
            inventory = value.get("assets", [])
            lines.append("static const pc_asset_inventory_entry_t inventory_%s[] = {%s};" % (
                ident, ",".join("{%s,%d}" % (c_text(a["name"]), a["bytes"]) for a in inventory) or "{0}"))
            hellos.append(
                '{"%s",bytes_%s,sizeof(bytes_%s),%s,%d,%d,%d,{inventory_%s,%d}}'
                % (
                    entry["file"],
                    ident,
                    ident,
                    c_text(value["firmware_version"]),
                    value["panel"]["width"],
                    value["panel"]["height"],
                    int("assets" in value),
                    ident,
                    len(inventory),
                )
            )
    lines.append("const fx_push_t fx_pushes[] = {%s};" % ",".join(pushes or ["{0}"]))
    lines.append("const size_t fx_push_count = %d;" % len(pushes))
    lines.append("const fx_hello_t fx_hellos[] = {%s};" % ",".join(hellos or ["{0}"]))
    lines.append("const size_t fx_hello_count = %d;" % len(hellos))
    lines.append("const fx_backend_t fx_backends[] = {%s};" % ",".join(backends or ["{0}"]))
    lines.append("const size_t fx_backend_count = %d;" % len(backends))
    lines.append("const fx_auth_t fx_auths[] = {%s};" % ",".join(auths or ["{0}"]))
    lines.append("const size_t fx_auth_count = %d;" % len(auths))
    lines.append("const fx_time_t fx_times[] = {%s};" % ",".join(times or ["{0}"]))
    lines.append("const size_t fx_time_count = %d;" % len(times))
    lines.append("const fx_asset_t fx_assets[] = {%s};" % ",".join(assets or ["{0}"]))
    lines.append("const size_t fx_asset_count = %d;" % len(assets))
    lines.append("const fx_asset_result_t fx_asset_results[] = {%s};" % ",".join(asset_results or ["{0}"]))
    lines.append("const size_t fx_asset_result_count = %d;" % len(asset_results))
    lines.extend(tz_cases(tz_vectors))
    if vectors is not None:
        lines.extend(scene_cases(directory, vectors))
    else:
        lines.append("const fx_scene_case_t fx_scene_cases[] = {{0}};")
        lines.append("const size_t fx_scene_case_count = 0;")
    return "\n".join(lines) + "\n"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--fixtures", required=True)
    parser.add_argument("--vectors", help="sdk/conformance/screen-scene/vectors.json (spec 242)")
    parser.add_argument("--tz-vectors", help="firmware/test/host/fixtures/tz-offsets.json (spec 247)")
    parser.add_argument("--out", required=True)
    args = parser.parse_args()
    try:
        text = generate(args.fixtures, args.vectors, args.tz_vectors)
    except (CaseError, FixtureError) as e:
        print("gen_fixture_tables: %s" % e, file=sys.stderr)
        return 1
    with open(args.out, "w", encoding="utf-8") as f:
        f.write(text)
    return 0


if __name__ == "__main__":
    sys.exit(main())
