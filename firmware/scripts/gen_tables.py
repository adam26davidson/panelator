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
import sys

SCENES = ["spike-clock", "spike-scroll", "spike-image", "spike", "clock-default", "clock-formats", "clock-minimum", "clock-zones"]
LIMIT = 2**53


class NotExpressible(ValueError):
    """A value this generator does not write in canonical form."""


def canonical(value):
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
        return "[" + ",".join(canonical(v) for v in value) + "]"
    names = sorted(value, key=lambda k: k.encode("utf-16-be", "surrogatepass"))
    return "{" + ",".join(canonical(k) + ":" + canonical(value[k]) for k in names) + "}"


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


def scene_tables(out, conformance, name, symbol, modules, scenes=None):
    scene = json.loads(read(scene_path(conformance, name, scenes)))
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
        except NotExpressible as error:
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
    return (
        f"{{{c_string(name)}, {scene['panel']['width']}U, {scene['panel']['height']}U, INT64_C({scene['start_unix_ms']}), "
        f"{scene['utc_offset_s']}, k_{symbol}_ticks, {len(scene['ticks'])}U, "
        f"{{k_{symbol}_placements, {len(placements)}U, k_{symbol}_assets, {len(assets)}U}}}}"
    )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--conformance", required=True)
    parser.add_argument("--live", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--module", action="append", default=[])
    parser.add_argument("--widget", action="append", default=[], help="a built-in widget: its module's name and manifest.json")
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
            handle.write("\n".join(["static const char* const k_golden_lines[] = {", *lines, "};", ""]))


if __name__ == "__main__":
    main()
