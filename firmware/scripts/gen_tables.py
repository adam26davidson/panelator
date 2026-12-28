#!/usr/bin/env python3
"""Writes the C tables of the conformance scenes, the live scene, the assets and the embedded modules.

gen_tables.py --conformance DIR --live NAME --out FILE --module NAME=PATH... [--widget NAME=MANIFEST]... [--scenes DIR] [--wasm-dir DIR] [--golden FILE]

The live scene is DIR/NAME.json (--scenes, firmware/scenes/) when that file exists and the suite's scenes/NAME.json
otherwise; a name both directories hold is refused (spec 191 AC-2). A module line's hash (AC-4) is the SHA-256 of
--wasm-dir/NAME.wasm when given, else of the file of --module.

Standard library only (spec 128 AC-6, AC-9). Nothing it writes is committed."""
import argparse
import hashlib
import json
import os
import re
import sys

SCENES = ["spike-clock", "spike-scroll", "spike-image", "spike", "clock-default", "clock-formats", "clock-minimum", "clock-zones", "image-default", "image-minimum"]
LIMIT = 2**53
# The most objects and arrays on a path from a config's root object, the root included (docs/widget-abi.md, "Config").
MAX_DEPTH = 64
TOO_DEEP = f"config depth is over {MAX_DEPTH}"
TOKEN = re.compile(r'"(?:[^"\\]|\\.)*"|[{}\[\]:,]', re.DOTALL)


class NotExpressible(ValueError):
    """A value this generator does not write in canonical form."""


class TooDeep(ValueError):
    """A config past the depth bound."""


def deep_placement(text):
    """The index of the first placement of a scene's text whose config is deeper than the bound, or None.

    Without recursion, and over every member written, also one a repeated name overwrites. No syntax check."""
    opened = []  # [is an array, an array's index, an object's member name]
    last = ""
    for match in TOKEN.finditer(text):
        token = match.group()
        top = opened[-1] if opened else None
        if token[0] == '"':
            if len(opened) <= 3:  # only the names down to a placement's config are read
                last = token
        elif token == ":":
            if top and not top[0] and len(opened) <= 3:
                try:
                    top[2] = json.loads(last)
                except ValueError:
                    top[2] = last
        elif token == ",":
            if top and top[0]:
                top[1] += 1
        elif token in "{[":
            opened.append([token == "[", 0, ""])
            # The scene, its list and a placement are around the config.
            if len(opened) - 3 > MAX_DEPTH:
                scene, items, placement = opened[:3]
                if (not scene[0] and scene[2] == "placements" and items[0] and not placement[0]
                        and placement[2] == "config"):
                    return items[1]
        elif opened:
            opened.pop()
    return None


def canonical(value, depth=0):
    """The canonical form (RFC 8785) of what scenes hold: no number but an integer below 2^53 in magnitude."""
    if value is None:
        return "null"
    if value is True:
        return "true"
    if value is False:
        return "false"
    if isinstance(value, (int, float)):
        if not -LIMIT < value < LIMIT or value != int(value):
            raise NotExpressible(f"number {value!r} is not an integer below 2^53 in magnitude")
        return str(int(value))
    if isinstance(value, str):
        try:
            value.encode("utf-8")
        except UnicodeEncodeError as error:
            raise NotExpressible("a string with an unpaired surrogate") from error
        return json.dumps(value, ensure_ascii=False)
    if isinstance(value, list):
        if depth >= MAX_DEPTH:
            raise TooDeep(TOO_DEEP)
        return "[" + ",".join(canonical(v, depth + 1) for v in value) + "]"
    if depth >= MAX_DEPTH:
        raise TooDeep(TOO_DEEP)
    names = sorted(value, key=lambda k: k.encode("utf-16-be", "surrogatepass"))
    return "{" + ",".join(canonical(k) + ":" + canonical(value[k], depth + 1) for k in names) + "}"


def c_string(text):
    return '"' + "".join(chr(b) if 32 <= b < 127 and chr(b) not in '"\\?' else f"\\{b:03o}" for b in text.encode()) + '"'


def c_bytes(name, data):
    rows = ["    " + "".join(f"{b}," for b in data[i : i + 24]) for i in range(0, len(data), 24)]
    return [f"static const uint8_t {name}[] = {{", *(rows or ["    0,"]), "};"]


def read(path):
    with open(path, "rb") as handle:
        return handle.read()


def scene_path(conformance, name, scenes=None):
    """The file of a live scene: the firmware's directory first, the suite's otherwise; both is refused."""
    suite = os.path.join(conformance, "scenes", f"{name}.json")
    if scenes is None:
        return suite
    mine = os.path.join(scenes, f"{name}.json")
    if os.path.exists(mine) and os.path.exists(suite):
        sys.exit(f"scene {name} is in both {mine} and {suite}: rename one")
    return mine if os.path.exists(mine) else suite


def check_sizes(name, scene):
    """Refuse a panel, asset or placement size outside the ranges of docs/widget-abi.md (spec 452)."""

    def check(field, value, high):
        if type(value) is not int or not 1 <= value <= high:
            sys.exit(f"scene {name}: {field}: {json.dumps(value)} is not an integer from 1 to {high}")

    check("panel.width", scene["panel"]["width"], 16384)
    check("panel.height", scene["panel"]["height"], 16384)
    for i, asset in enumerate(scene["assets"]):
        check(f"assets[{i}].width", asset["width"], 4096)
        check(f"assets[{i}].height", asset["height"], 4096)
        check(f"assets[{i}].frames", asset["frames"], 2147483647 // (asset["width"] * asset["height"] * 3))
    for i, p in enumerate(scene["placements"]):
        check(f"placements[{i}].width", p["width"], 4096)
        check(f"placements[{i}].height", p["height"], 4096)


def check_shape(name, scene):
    """The firmware reads ABI 0.1 scenes only; config members have their own schema."""

    def refuse(path, message):
        # JSON-escape field names (including controls) without adding quotes to the path.
        sys.exit(f"scene {name}: {json.dumps(path)[1:-1]}: {message}")

    def typed(path, value, kind, label):
        if not isinstance(value, kind):
            refuse(path, f"expected {label}")

    def fields(path, obj, required):
        typed(path or "scene", obj, dict, "object")
        for key in required:
            if key not in obj:
                refuse(f"{path}.{key}" if path else key, "missing field")
        for key in sorted(obj):
            if key not in required:
                refuse(f"{path}.{key}" if path else key, "unknown field")

    fields("", scene, ("abi", "panel", "start_unix_ms", "utc_offset_s", "ticks", "assets", "placements"))
    typed("abi", scene["abi"], str, "string")
    if scene["abi"] != "0.1":
        refuse("abi", f"unsupported ABI {json.dumps(scene['abi'])}; firmware supports 0.1")
    fields("panel", scene["panel"], ("width", "height"))
    for key in ("ticks", "assets", "placements"):
        typed(key, scene[key], list, "array")
    for i, asset in enumerate(scene["assets"]):
        path = f"assets[{i}]"
        fields(path, asset, ("name", "file", "width", "height", "frames"))
        for key in ("name", "file"):
            typed(f"{path}.{key}", asset[key], str, "string")
    for i, placement in enumerate(scene["placements"]):
        path = f"placements[{i}]"
        fields(path, placement, ("module", "x", "y", "width", "height", "z", "opacity", "config", "seed"))
        typed(f"{path}.module", placement["module"], str, "string")
        typed(f"{path}.config", placement["config"], dict, "object")


def check_scalars(name, scene):
    """Representability in the generated C members, without coercion or normalization."""

    def integer(path, value, low, high):
        if type(value) is not int or not low <= value <= high:
            sys.exit(f"scene {name}: {path}: {json.dumps(value)} is not an integer from {low} to {high}")

    integer("start_unix_ms", scene["start_unix_ms"], -(2**63), 2**63 - 1)
    integer("utc_offset_s", scene["utc_offset_s"], -(2**31), 2**31 - 1)
    for i, placement in enumerate(scene["placements"]):
        for key in ("x", "y", "z"):
            integer(f"placements[{i}].{key}", placement[key], -(2**31), 2**31 - 1)
        integer(f"placements[{i}].opacity", placement["opacity"], 0, 255)
        integer(f"placements[{i}].seed", placement["seed"], 1, 2**32 - 1)
    ticks = scene["ticks"]
    for i, tick in enumerate(ticks):
        integer(f"ticks[{i}]", tick, 0, 2**64 - 1)
    if not ticks or any(a >= b for a, b in zip(ticks, ticks[1:])):
        sys.exit(f"scene {name}: ticks: expected a non-empty strictly increasing list")


def scene_tables(out, conformance, name, symbol, modules, scenes=None):
    text = read(scene_path(conformance, name, scenes)).decode("utf-8")
    deep = deep_placement(text)
    if deep is not None:
        sys.exit(f"scene {name}, placement {deep}: config: {TOO_DEEP}")
    scene = json.loads(text)
    check_shape(name, scene)
    check_sizes(name, scene)
    check_scalars(name, scene)
    assets = []
    for i, asset in enumerate(scene["assets"]):
        data = read(os.path.join(conformance, "assets", asset["file"]))
        if len(data) != asset["width"] * asset["height"] * asset["frames"] * 3:
            sys.exit(f"{name}: asset {asset['name']} has the wrong length")
        out += c_bytes(f"k_{symbol}_asset_{i}", data)
        assets.append(
            f"    {{{c_string(asset['name'])}, k_{symbol}_asset_{i}, {asset['width']}U, {asset['height']}U, {asset['frames']}U}},"
        )
    out += [f"static const pc_asset_t k_{symbol}_assets[] = {{", *(assets or ["    {0},"]), "};"]
    placements = []
    for i, p in enumerate(scene["placements"]):
        try:
            config = canonical(p["config"])
        except (NotExpressible, TooDeep) as error:
            sys.exit(f"scene {name}, placement {i}: config: {error}")
        if p["module"] not in modules:
            sys.exit(f"scene {name}, placement {i}: no module {p['module']}")
        index = modules[p["module"]]
        placements.append(
            f"    {{{c_string(p['module'])}, k_module_{index[0]}, {index[1]}U, {p['x']}, {p['y']}, {p['width']}U, {p['height']}U, "
            f"{p['z']}, {p['opacity']}, {c_string(config)}, {len(config.encode())}U, {p['seed']}U, false}},"
        )
    out += [f"static const wh_placement_def_t k_{symbol}_placements[] = {{", *placements, "};"]
    out += [f"static const uint64_t k_{symbol}_ticks[] = {{" + ", ".join(f"{t}U" for t in scene["ticks"]) + "};"]
    start = "INT64_MIN" if scene["start_unix_ms"] == -(2**63) else f"INT64_C({scene['start_unix_ms']})"
    return (
        f"{{{c_string(name)}, {scene['panel']['width']}U, {scene['panel']['height']}U, {start}, "
        f"{scene['utc_offset_s']}, k_{symbol}_ticks, {len(scene['ticks'])}U, "
        f"{{k_{symbol}_placements, {len(placements)}U, k_{symbol}_assets, {len(assets)}U}}}}"
    )


def depth_vectors(conformance):
    """The depth entries of the config vectors as a C table: each text, its length and whether it is accepted."""
    vectors = json.loads(read(os.path.join(conformance, "config", "vectors.json")))
    rows = []
    for key, accepted in (("cases", "true"), ("rejected", "false")):
        for entry in vectors[key]:
            if entry["name"].startswith("depth-"):
                text = entry["config"]
                rows.append(f"    {{{c_string(entry['name'])}, {c_string(text)}, {len(text.encode())}U, {accepted}}},")
    return [
        "typedef struct {",
        "  const char* name;",
        "  const char* text;",
        "  size_t length;",
        "  bool accepted;",
        "} depth_vector_t;",
        "__attribute__((unused)) static const depth_vector_t k_depth_vectors[] = {",
        *rows,
        "};",
    ]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--conformance", required=True)
    parser.add_argument("--live", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--module", action="append", default=[])
    parser.add_argument("--widget", action="append", default=[], help="a built-in widget: its module's name and manifest.json")
    parser.add_argument("--test-widget", action="store_true", help="the frame-dump image's row panelator-test/spike-image/0.1.0 (spec 376 AC-16)")
    parser.add_argument("--scenes", help="the firmware's own scenes directory")
    parser.add_argument("--wasm-dir", help="the directory of the .wasm files the modules were built from")
    parser.add_argument("--golden", help="also write the golden hashes as C (the host tests)")
    args = parser.parse_args()

    out = ["/* Generated by firmware/scripts/gen_tables.py. */", '#include "pn_tables.h"', ""]
    modules = {}
    blobs = []
    for i, spec in enumerate(args.module):
        name, path = spec.split("=", 1)
        data = read(path)
        out += c_bytes(f"k_module_{i}", data)
        modules[name] = (i, len(data))
        source = read(os.path.join(args.wasm_dir, f"{name}.wasm")) if args.wasm_dir else data
        digest = hashlib.sha256(source).hexdigest()
        blobs.append(f"    {{{c_string(name)}, k_module_{i}, {len(data)}U, {c_string(digest)}}},")
    out += ["const pn_blob_t pn_modules[] = {", *blobs, "};", f"const size_t pn_module_count = {len(blobs)}U;"]
    rows = []
    for spec in args.widget:
        name, path = spec.split("=", 1)
        if name not in modules:
            sys.exit(f"widget {name}: no module of that name")
        manifest = json.loads(read(path))
        index = modules[name]
        rows.append(
            f"    {{{c_string(manifest['namespace'])}, {c_string(manifest['name'])}, {c_string(manifest['version'])}, "
            f"{c_string(name)}, k_module_{index[0]}, {index[1]}U}},"
        )
    if args.test_widget:
        if "spike-image" not in modules:
            sys.exit("--test-widget: no module spike-image")
        index = modules["spike-image"]
        rows.append(f'    {{"panelator-test", "spike-image", "0.1.0", "spike-image", k_module_{index[0]}, {index[1]}U}},')
    out += ["const wh_builtin_t pn_builtins[] = {", *(rows or ["    {0},"]), "};", f"const size_t pn_builtin_count = {len(rows)}U;"]
    tables = [scene_tables(out, args.conformance, name, f"scene{i}", modules) for i, name in enumerate(SCENES)]
    out += ["const wh_scene_table_t pn_conformance_scenes[] = {", *(f"    {t}," for t in tables), "};"]
    out += [f"const size_t pn_conformance_count = {len(tables)}U;"]
    live = scene_tables(out, args.conformance, args.live, "live", modules, args.scenes)
    out += [f"const wh_scene_table_t pn_live_scene = {live};", ""]
    with open(args.out, "w", encoding="utf-8") as handle:
        handle.write("\n".join(out))

    if args.golden:
        lines = []
        for name in SCENES:
            golden = json.loads(read(os.path.join(args.conformance, "golden", name, "frames.json")))
            for frame in golden["frames"]:
                lines.append(f'    "panelator frame scene={name} tick={frame["tick"]} sha256={frame["sha256"]}",')
        with open(args.golden, "w", encoding="utf-8") as handle:
            golden = ["#include <stdbool.h>", "#include <stddef.h>",
                      "__attribute__((unused)) static const char* const k_golden_lines[] = {", *lines, "};"]
            handle.write("\n".join([*golden, *depth_vectors(args.conformance), ""]))


if __name__ == "__main__":
    main()
