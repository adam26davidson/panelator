#!/usr/bin/env python3
"""The canonical form of gen_tables.py, against the suite's vectors when they exist (spec 128 AC-9)."""
import hashlib
import json
import re
import os
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from gen_tables import NotExpressible, TooDeep, canonical, deep_placement, scene_path  # noqa: E402

VECTORS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "sdk", "conformance", "config", "vectors.json")


class Canonical(unittest.TestCase):
    def test_sorts_and_drops_whitespace(self):
        self.assertEqual(canonical(json.loads('{"b":1,"a":2}')), '{"a":2,"b":1}')
        self.assertEqual(canonical(json.loads('{ "text": "panelator 60 Hz" }')), '{"text":"panelator 60 Hz"}')
        self.assertEqual(canonical({"דּ": 1, "\U0001f600": 2}), '{"\U0001f600":2,"דּ":1}')
        self.assertEqual(canonical([None, True, False, -0.0, 1e2, "\x01\n\x7f"]), '[null,true,false,0,100,"\\u0001\\n\x7f"]')

    def test_refuses_what_it_cannot_write(self):
        for text in ["0.5", "1e21", "9007199254740992", '"\\ud800"']:
            with self.assertRaises(NotExpressible):
                canonical(json.loads(text))

    @unittest.skipUnless(os.path.exists(VECTORS), "the suite has no config vectors yet")
    def test_vectors(self):
        with open(VECTORS, encoding="utf-8") as handle:
            vectors = json.load(handle)
        for case in vectors["cases"]:
            try:
                got = canonical(json.loads(case["config"]))
            except NotExpressible:
                continue
            self.assertEqual(got, case["canonical"], case["name"])


def nested(shape, depth):
    """A config of `depth` containers, the root included."""
    text = ""
    for level in reversed(range(depth)):
        if level == 0 or shape == "objects" or (shape == "alternating" and level % 2 == 0):
            text = '{"a":%s}' % text if text else "{}"
        else:
            text = "[%s]" % text
    return text


def scene_text(*configs):
    placements = ",".join(
        '{"module":"spike-clock","x":0,"y":0,"width":1,"height":1,"z":0,"opacity":255,"config":%s,"seed":1}' % c
        for c in configs)
    return ('{"abi":"0.1","panel":{"width":1,"height":1},"start_unix_ms":0,"utc_offset_s":0,"ticks":[0],'
            '"assets":[],"placements":[%s]}' % placements)


class Depth(unittest.TestCase):
    shapes = ("objects", "arrays", "alternating")

    def test_every_depth_vector(self):
        with open(VECTORS, encoding="utf-8") as handle:
            vectors = json.load(handle)
        accepted = [c for c in vectors["cases"] if c["name"].startswith("depth-")]
        refused = [c for c in vectors["rejected"] if c["name"].startswith("depth-")]
        self.assertGreaterEqual(len(accepted), 3)
        self.assertGreaterEqual(len(refused), 3)
        for case in accepted:
            self.assertIsNone(deep_placement(scene_text(case["config"])), case["name"])
            self.assertEqual(canonical(json.loads(case["config"])), case["canonical"], case["name"])
        for case in refused:
            self.assertEqual(deep_placement(scene_text("{}", case["config"])), 1, case["name"])
            with self.assertRaises(TooDeep):
                canonical(json.loads(case["config"]))

    def test_text_and_direct_values(self):
        for shape in self.shapes:
            for depth in (1, 63, 64):
                self.assertIsNone(deep_placement(scene_text(nested(shape, depth))))
                self.assertEqual(canonical(json.loads(nested(shape, depth))), nested(shape, depth))
            for depth in (65, 2048):
                self.assertEqual(deep_placement(scene_text("{}", nested(shape, depth))), 1)
        value = []
        for _ in range(2048):
            value = [value]
        with self.assertRaises(TooDeep):
            canonical({"a": value})

    def test_overwritten_escaped_quoted_and_reset(self):
        deep = nested("arrays", 65)
        self.assertEqual(deep_placement(scene_text('{"a":%s,"a":1}' % deep)), 0)
        self.assertEqual(deep_placement(scene_text(deep).replace('"config"', '"c\\u006fnfig"')), 0)
        quoted = "[{" * 100
        self.assertIsNone(deep_placement(scene_text('{"%s":"\\"%s"}' % (quoted, quoted))))
        full = nested("objects", 64)
        self.assertIsNone(deep_placement(scene_text(full, full)))

    def test_a_scene_fails_cleanly(self):
        here = os.path.dirname(os.path.abspath(__file__))
        root = os.path.join(here, "..", "..", "sdk", "conformance")
        for depth in (65, 2048):
            with tempfile.TemporaryDirectory() as tmp:
                wasm = os.path.join(tmp, "m.wasm")
                with open(wasm, "wb") as handle:
                    handle.write(b"x")
                with open(os.path.join(tmp, "deep.json"), "w", encoding="utf-8") as handle:
                    handle.write(scene_text("{}", '{"a":%s,"a":1}' % nested("arrays", depth)))
                names = ["spike-clock", "spike-scroll", "spike-image", "clock", "image"]
                args = [sys.executable, "-B", os.path.join(here, "gen_tables.py"), "--conformance", root,
                        "--scenes", tmp, "--live", "deep", "--out", os.path.join(tmp, "t.c")]
                args += [a for n in names for a in ("--module", f"{n}={wasm}")]
                run = subprocess.run(args, capture_output=True, text=True)
                self.assertNotEqual(run.returncode, 0)
                self.assertEqual(run.stderr.strip(), "scene deep, placement 1: config: config depth is over 64")


class Directories(unittest.TestCase):
    def test_live_scene_resolution(self):
        with tempfile.TemporaryDirectory() as tmp:
            suite, mine = os.path.join(tmp, "suite"), os.path.join(tmp, "fw")
            os.makedirs(os.path.join(suite, "scenes"))
            os.makedirs(mine)
            for path in (os.path.join(suite, "scenes", "a.json"), os.path.join(mine, "b.json")):
                open(path, "w").close()
            self.assertEqual(scene_path(suite, "a", mine), os.path.join(suite, "scenes", "a.json"))
            self.assertEqual(scene_path(suite, "b", mine), os.path.join(mine, "b.json"))
            self.assertEqual(scene_path(suite, "a"), os.path.join(suite, "scenes", "a.json"))
            open(os.path.join(mine, "a.json"), "w").close()
            with self.assertRaises(SystemExit) as caught:
                scene_path(suite, "a", mine)
            self.assertIn(os.path.join(mine, "a.json"), str(caught.exception))
            self.assertIn(os.path.join(suite, "scenes", "a.json"), str(caught.exception))

    def test_module_hash_is_of_the_wasm(self):
        root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "sdk", "conformance")
        with tempfile.TemporaryDirectory() as tmp:
            wasm, aot = os.path.join(tmp, "m.wasm"), os.path.join(tmp, "aot.bin")
            with open(wasm, "wb") as handle:
                handle.write(b"wasm bytes")
            with open(aot, "wb") as handle:
                handle.write(b"aot bytes")
            out = os.path.join(tmp, "t.c")
            args = [sys.executable, "-B", os.path.join(os.path.dirname(os.path.abspath(__file__)), "gen_tables.py"),
                    "--conformance", root, "--live", "spike", "--out", out]
            names = ["spike-clock", "spike-scroll", "spike-image", "clock", "image"]
            modules = [a for n in names for a in ("--module", f"{n}={aot}")]
            for n in names:
                with open(os.path.join(tmp, f"{n}.wasm"), "wb") as handle:
                    handle.write(b"wasm bytes")
            manifest = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "widgets", "clock", "manifest.json")
            subprocess.run(args + modules + ["--widget", f"clock={manifest}", "--wasm-dir", tmp], check=True)
            with open(out, encoding="utf-8") as handle:
                text = handle.read()
            self.assertIn(hashlib.sha256(b"wasm bytes").hexdigest(), text)
            self.assertNotIn(hashlib.sha256(b"aot bytes").hexdigest(), text)

    def test_builtin_widget_table_is_read_from_the_manifest(self):
        root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "sdk", "conformance")
        manifest = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "widgets", "clock", "manifest.json")
        with open(manifest, encoding="utf-8") as handle:
            data = json.load(handle)
        with tempfile.TemporaryDirectory() as tmp:
            wasm = os.path.join(tmp, "m.wasm")
            with open(wasm, "wb") as handle:
                handle.write(b"x")
            out = os.path.join(tmp, "t.c")
            args = [sys.executable, "-B", os.path.join(os.path.dirname(os.path.abspath(__file__)), "gen_tables.py"),
                    "--conformance", root, "--live", "spike", "--out", out]
            modules = [a for n in ["spike-clock", "spike-scroll", "spike-image", "clock", "image"] for a in ("--module", f"{n}={wasm}")]
            subprocess.run(args + modules + ["--widget", f"clock={manifest}"], check=True)
            with open(out, encoding="utf-8") as handle:
                text = handle.read()
            self.assertIn(f'{{"{data["namespace"]}", "{data["name"]}", "{data["version"]}", "clock", ', text)
            self.assertIn("pn_builtin_count = 1U", text)
            self.assertIn('"clock-zones"', text)
            refused = subprocess.run(args + modules + ["--widget", f"nothing={manifest}"], capture_output=True)
            self.assertNotEqual(refused.returncode, 0)

    def test_two_widget_arguments_give_two_rows(self):
        here = os.path.dirname(os.path.abspath(__file__))
        root = os.path.join(here, "..", "..", "sdk", "conformance")
        manifests = {n: os.path.join(here, "..", "..", "widgets", n, "manifest.json") for n in ("clock", "image")}
        with tempfile.TemporaryDirectory() as tmp:
            # Modules of different lengths, so that a row tied to the wrong module fails.
            lengths = {"spike-clock": 1, "spike-scroll": 2, "spike-image": 3, "clock": 11, "image": 22}
            modules = []
            for name, length in lengths.items():
                path = os.path.join(tmp, f"{name}.wasm")
                with open(path, "wb") as handle:
                    handle.write(b"x" * length)
                modules += ["--module", f"{name}={path}"]
            out = os.path.join(tmp, "t.c")
            args = [sys.executable, "-B", os.path.join(here, "gen_tables.py"), "--conformance", root,
                    "--live", "spike", "--out", out]
            subprocess.run(args + modules + [a for n in ("clock", "image") for a in ("--widget", f"{n}={manifests[n]}")],
                           check=True)
            with open(out, encoding="utf-8") as handle:
                text = handle.read()
            for name in ("clock", "image"):
                with open(manifests[name], encoding="utf-8") as handle:
                    data = json.load(handle)
                row = re.search(
                    r'\{"%s", "%s", "%s", "%s", (k_module_\d+), (\d+)U\}' % (
                        data["namespace"], data["name"], data["version"], name), text)
                self.assertIsNotNone(row, name)
                self.assertEqual(int(row.group(2)), lengths[name], name)
            self.assertIn("pn_builtin_count = 2U", text)
            self.assertIn('"image-default"', text)
            self.assertIn('"image-minimum"', text)

    def test_test_widget_row_only_with_the_option(self):
        root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "sdk", "conformance")
        with tempfile.TemporaryDirectory() as tmp:
            wasm = os.path.join(tmp, "m.wasm")
            with open(wasm, "wb") as handle:
                handle.write(b"x")
            out = os.path.join(tmp, "t.c")
            args = [sys.executable, "-B", os.path.join(os.path.dirname(os.path.abspath(__file__)), "gen_tables.py"),
                    "--conformance", root, "--live", "spike", "--out", out]
            modules = [a for n in ["spike-clock", "spike-scroll", "spike-image", "clock", "image"] for a in ("--module", f"{n}={wasm}")]
            subprocess.run(args + modules, check=True)
            with open(out, encoding="utf-8") as handle:
                self.assertNotIn("panelator-test", handle.read())
            subprocess.run(args + modules + ["--test-widget"], check=True)
            with open(out, encoding="utf-8") as handle:
                text = handle.read()
            self.assertIn('{"panelator-test", "spike-image", "0.1.0", "spike-image", ', text)
            self.assertIn("pn_builtin_count = 1U", text)


HERE = os.path.dirname(os.path.abspath(__file__))
SUITE = os.path.join(HERE, "..", "..", "sdk", "conformance")
MODULES = ["spike-clock", "spike-scroll", "spike-image", "clock", "image"]


def bounds_scene(panel=(8, 8), assets=(), placements=()):
    """The scene `bounds` of spec 452 AC-4: an asset is (width, height, frames[, file]), a placement (width, height)."""
    return {
        "abi": "0.1",
        "panel": {"width": panel[0], "height": panel[1]},
        "start_unix_ms": 0,
        "utc_offset_s": 0,
        "ticks": [0],
        "assets": [
            {"name": "ab"[i], "file": a[3] if len(a) > 3 else "spike-image.rgb", "width": a[0], "height": a[1], "frames": a[2]}
            for i, a in enumerate(assets)
        ],
        "placements": [
            {"module": "spike-clock", "x": 0, "y": 0, "width": w, "height": h, "z": 0, "opacity": 255, "config": {}, "seed": 1}
            for w, h in placements
        ],
    }


def run_bounds(scene):
    """Run the generator on `scene` as `bounds`; returns (completed process, text of --out or None)."""
    with tempfile.TemporaryDirectory() as tmp:
        wasm = os.path.join(tmp, "m.wasm")
        with open(wasm, "wb") as handle:
            handle.write(b"x")
        with open(os.path.join(tmp, "bounds.json"), "w", encoding="utf-8") as handle:
            handle.write(json.dumps(scene))
        out = os.path.join(tmp, "t.c")
        args = [sys.executable, "-B", os.path.join(HERE, "gen_tables.py"), "--conformance", SUITE,
                "--scenes", tmp, "--live", "bounds", "--out", out]
        args += [a for n in MODULES for a in ("--module", f"{n}={wasm}")]
        run = subprocess.run(args, capture_output=True, text=True)
        text = None
        if os.path.exists(out):
            with open(out, encoding="utf-8") as handle:
                text = handle.read()
        return run, text


def refusal(field, value, low, high):
    return f"scene bounds: {field}: {json.dumps(value)} is not an integer from {low} to {high}"


MAX_FRAMES = {(4096, 4096): 42, (1, 1): 715827882}
P, A, Q = 16384, 4096, 4096
REFUSED = [
    ("R1", dict(panel=(0, 8)), "panel.width", 0, 1, P),
    ("R2", dict(panel=(8, 0)), "panel.height", 0, 1, P),
    ("R3", dict(panel=(16385, 8)), "panel.width", 16385, 1, P),
    ("R4", dict(panel=(8, 16385)), "panel.height", 16385, 1, P),
    ("R5", dict(assets=[(0, 1, 1)]), "assets[0].width", 0, 1, A),
    ("R6", dict(assets=[(1, 0, 1)]), "assets[0].height", 0, 1, A),
    ("R7", dict(assets=[(1, 1, 0)]), "assets[0].frames", 0, 1, 715827882),
    ("R8", dict(assets=[(4097, 1, 1)]), "assets[0].width", 4097, 1, A),
    ("R9", dict(assets=[(1, 4097, 1)]), "assets[0].height", 4097, 1, A),
    ("R10", dict(assets=[(4096, 4096, 43)]), "assets[0].frames", 43, 1, 42),
    ("R11", dict(assets=[(1, 1, 715827883)]), "assets[0].frames", 715827883, 1, 715827882),
    ("R12", dict(assets=[(2**32, 2**32, 2**32)]), "assets[0].width", 2**32, 1, A),
    ("R13", dict(assets=[(1, 1, 6148914691236517206)]), "assets[0].frames", 6148914691236517206, 1, 715827882),
    ("R14", dict(placements=[(0, 1)]), "placements[0].width", 0, 1, Q),
    ("R15", dict(placements=[(1, 0)]), "placements[0].height", 0, 1, Q),
    ("R16", dict(placements=[(4097, 1)]), "placements[0].width", 4097, 1, Q),
    ("R17", dict(placements=[(1, 4097)]), "placements[0].height", 4097, 1, Q),
    ("R18", dict(assets=[(128, 64, 1), (0, 1, 1)]), "assets[1].width", 0, 1, A),
    ("R19", dict(placements=[(1, 1), (1, 4097)]), "placements[1].height", 4097, 1, Q),
    ("R20", dict(panel=(True, 8)), "panel.width", True, 1, P),
    ("R21", dict(assets=[(128.0, 64, 1)]), "assets[0].width", 128.0, 1, A),
    ("R22", dict(assets=[(1, 1, "1")]), "assets[0].frames", "1", 1, 715827882),
    ("R23", dict(placements=[(1, -1)]), "placements[0].height", -1, 1, Q),
    ("R24", dict(panel=(8, 0), assets=[(0, 1, 1)], placements=[(0, 1)]), "panel.height", 0, 1, P),
    ("R25", dict(assets=[(0, 1, 1)], placements=[(0, 1)]), "assets[0].width", 0, 1, A),
    ("R26", dict(assets=[(0, 1, 1, "no-such-file.rgb")]), "assets[0].width", 0, 1, A),
]
ACCEPTED = [
    ("A1", dict(panel=(1, 16384)), '{"bounds", 1U, 16384U, '),
    ("A2", dict(panel=(16384, 1)), '{"bounds", 16384U, 1U, '),
    ("A3", dict(assets=[(128, 64, 1)]), '{"a", k_live_asset_0, 128U, 64U, 1U},'),
    ("A4", dict(assets=[(4096, 2, 1)]), '{"a", k_live_asset_0, 4096U, 2U, 1U},'),
    ("A5", dict(assets=[(2, 4096, 1)]), '{"a", k_live_asset_0, 2U, 4096U, 1U},'),
    ("A6", dict(assets=[(1, 1, 8192)]), '{"a", k_live_asset_0, 1U, 1U, 8192U},'),
    ("A7", dict(placements=[(4096, 1)]), ", 0, 0, 4096U, 1U, 0, 255, "),
    ("A8", dict(placements=[(1, 4096)]), ", 0, 0, 1U, 4096U, 0, 255, "),
]
WRONG_LENGTH = [("L1", dict(assets=[(4096, 4096, 42)])), ("L2", dict(assets=[(1, 1, 715827882)]))]


class SceneBounds(unittest.TestCase):
    """Spec 452 AC-1 to AC-4: the generator refuses a size outside the Widget ABI's ranges."""

    def test_refused(self):
        for row, kwargs, field, value, low, high in REFUSED:
            with self.subTest(row=row):
                run, out = run_bounds(bounds_scene(**kwargs))
                self.assertNotEqual(run.returncode, 0)
                self.assertEqual(run.stderr.strip(), refusal(field, value, low, high))
                self.assertIsNone(out)

    def test_accepted(self):
        for row, kwargs, text in ACCEPTED:
            with self.subTest(row=row):
                run, out = run_bounds(bounds_scene(**kwargs))
                self.assertEqual(run.returncode, 0, run.stderr)
                self.assertIn(text, out)

    def test_inside_the_bounds_the_length_is_still_checked(self):
        for row, kwargs in WRONG_LENGTH:
            with self.subTest(row=row):
                run, out = run_bounds(bounds_scene(**kwargs))
                self.assertNotEqual(run.returncode, 0)
                self.assertEqual(run.stderr.strip(), "bounds: asset a has the wrong length")
                self.assertNotIn("is not an integer", run.stderr)

    def test_a_scene_that_is_not_the_live_one(self):
        import gen_tables

        with tempfile.TemporaryDirectory() as tmp:
            os.makedirs(os.path.join(tmp, "scenes"))
            with open(os.path.join(tmp, "scenes", "bounds.json"), "w", encoding="utf-8") as handle:
                handle.write(json.dumps(bounds_scene(panel=(0, 8))))
            with self.assertRaises(SystemExit) as caught:
                gen_tables.scene_tables([], tmp, "bounds", "bounds", {})
            self.assertEqual(str(caught.exception), refusal("panel.width", 0, 1, 16384))


class SceneValidation(unittest.TestCase):
    """Spec 583: exercise the reader, with no validation-helper imports."""

    def scene(self):
        return bounds_scene(assets=[(128, 64, 1), (128, 64, 1)], placements=[(1, 1), (1, 1)])

    def generate(self, scene, raw=None, suite_only=False):
        import gen_tables

        with tempfile.TemporaryDirectory() as tmp:
            directory = os.path.join(tmp, "scenes") if suite_only else tmp
            os.makedirs(directory, exist_ok=True)
            with open(os.path.join(directory, "bounds.json"), "w", encoding="utf-8") as handle:
                handle.write(json.dumps(scene) if raw is None else raw)
            out = []
            table = gen_tables.scene_tables(out, tmp if suite_only else SUITE, "bounds", "bounds",
                                            {n: (i, 1) for i, n in enumerate(MODULES)},
                                            None if suite_only else directory)
            return out, table

    def refused(self, scene, message, **kwargs):
        with self.assertRaises(SystemExit) as caught:
            self.generate(scene, **kwargs)
        self.assertEqual(str(caught.exception), "scene bounds: " + message)
        self.assertEqual(len(str(caught.exception).splitlines()), 1)

    def objects(self, scene):
        return [("", scene), ("panel", scene["panel"])] + [
            (f"{kind}[{i}]", obj) for kind in ("assets", "placements") for i, obj in enumerate(scene[kind])]

    def test_missing_and_unknown_fields(self):
        for path, obj in self.objects(self.scene()):
            for key in obj:
                with self.subTest(path=path, missing=key):
                    scene = self.scene()
                    target = dict(self.objects(scene))[path]
                    del target[key]
                    self.refused(scene, f"{path + '.' if path else ''}{key}: missing field")
            for key in ("unexpected", "line\nbreak\t\x00\x7f"):
                with self.subTest(path=path, unknown=key):
                    scene = self.scene()
                    dict(self.objects(scene))[path][key] = None
                    escaped = json.dumps(key)[1:-1]
                    self.refused(scene, f"{path + '.' if path else ''}{escaped}: unknown field")

    def test_container_and_string_types(self):
        for value in (None, 7, []):
            self.refused(value, "scene: expected object")
        cases = [("panel", "object"), ("assets", "array"), ("placements", "array"), ("ticks", "array"),
                 ("assets[1]", "object"), ("placements[1]", "object"),
                 ("assets[1].name", "string"), ("assets[1].file", "string"),
                 ("placements[1].module", "string"), ("placements[1].config", "object"), ("abi", "string")]
        for path, kind in cases:
            for value in (None, 7, [] if kind != "array" else {}):
                with self.subTest(path=path, value=value):
                    scene = self.scene()
                    self.set_field(scene, path, value)
                    self.refused(scene, f"{path}: expected {kind}")

    @staticmethod
    def set_field(scene, path, value):
        parts = re.findall(r"[^.\[\]]+", path)
        obj = scene
        for key in parts[:-1]:
            obj = obj[int(key) if isinstance(obj, list) else key]
        obj[int(parts[-1]) if isinstance(obj, list) else parts[-1]] = value

    def test_abi_and_store(self):
        self.generate(self.scene())
        for abi in ("0.2", "0.3", "0.10", "1.0", "0.0", "not a version", "bad\nversion"):
            scene = self.scene()
            scene["abi"] = abi
            scene["placements"][1]["store"] = {}
            self.refused(scene, f"abi: unsupported ABI {json.dumps(abi)}; firmware supports 0.1")
        for store in ({}, None, {"key": "value"}):
            scene = self.scene()
            scene["placements"][1]["store"] = store
            self.refused(scene, "placements[1].store: unknown field")

    def test_structure_precedes_sizes_and_downstream_config_and_module_checks(self):
        scene = self.scene()
        scene["panel"]["width"] = 0
        scene["placements"][0]["module"] = "no-such-module"
        scene["placements"][0]["config"] = {"fraction": 0.5}
        del scene["placements"][1]["seed"]
        self.refused(scene, "placements[1].seed: missing field")
        # Required-key order, then sorted unknown-key order, makes multiple faults deterministic.
        scene = bounds_scene()
        del scene["abi"]
        scene["unexpected"] = None
        self.refused(scene, "abi: missing field")
        scene = bounds_scene()
        scene.update({"z-unknown": 1, "a-unknown": 2})
        self.refused(scene, "a-unknown: unknown field")

    scalar_fields = [
        ("placements[0].x", -(2**31), 2**31 - 1, 3),
        ("placements[0].y", -(2**31), 2**31 - 1, 4),
        ("placements[0].z", -(2**31), 2**31 - 1, 7),
        ("placements[0].opacity", 0, 255, 8),
        ("placements[0].seed", 1, 2**32 - 1, 11),
        ("start_unix_ms", -(2**63), 2**63 - 1, 3),
        ("utc_offset_s", -(2**31), 2**31 - 1, 4),
        ("ticks[0]", 0, 2**64 - 1, None),
    ]

    def test_scalar_endpoints_and_refusals(self):
        for path, low, high, member in self.scalar_fields:
            for value in (low, high):
                with self.subTest(path=path, accepted=value):
                    scene = bounds_scene(placements=[(1, 1)])
                    self.set_field(scene, path, value)
                    out, table = self.generate(scene)
                    if path.startswith("placements"):
                        row = out[out.index("static const wh_placement_def_t k_bounds_placements[] = {") + 1]
                        emitted = row.strip()[1:-2].split(", ")[member]
                        self.assertEqual(emitted, f"{value}U" if path.endswith("seed") else str(value))
                    elif path.startswith("ticks"):
                        self.assertEqual(out[-1], f"static const uint64_t k_bounds_ticks[] = {{{value}U}};")
                    else:
                        emitted = table[1:-1].split(", ")[member]
                        expected = ("INT64_MIN" if value == -(2**63) else f"INT64_C({value})") if member == 3 else str(value)
                        self.assertEqual(emitted, expected)
            for value in (low - 1, high + 1, True, False, 1.0, "1", None):
                with self.subTest(path=path, refused=value):
                    scene = bounds_scene(placements=[(1, 1)])
                    self.set_field(scene, path, value)
                    self.refused(scene, refusal(path, value, low, high).removeprefix("scene bounds: "))
            scene = bounds_scene(placements=[(1, 1)])
            self.set_field(scene, path, "EXPONENT")
            raw = json.dumps(scene).replace('"EXPONENT"', '1e0')
            self.refused(scene, refusal(path, 1.0, low, high).removeprefix("scene bounds: "), raw=raw)

    def test_capture_ticks(self):
        for ticks in ([], [0, 0], [1, 0]):
            scene = bounds_scene()
            scene["ticks"] = ticks
            self.refused(scene, "ticks: expected a non-empty strictly increasing list")
        for ticks in ([0], [1], [0, 2]):
            scene = bounds_scene()
            scene["ticks"] = ticks
            out, _ = self.generate(scene)
            self.assertEqual(out[-1], "static const uint64_t k_bounds_ticks[] = {" + ", ".join(f"{t}U" for t in ticks) + "};")
        scene["ticks"] = [0, True]
        self.refused(scene, refusal("ticks[1]", True, 0, 2**64 - 1).removeprefix("scene bounds: "))

    def test_whole_scene_validation_precedes_asset_io(self):
        cases = [("missing", "placements[1].seed: missing field"),
                 ("unknown", "placements[1].unexpected: unknown field"),
                 ("opacity", refusal("placements[1].opacity", 256, 0, 255).removeprefix("scene bounds: ")),
                 ("seed", refusal("placements[1].seed", 0, 1, 2**32 - 1).removeprefix("scene bounds: ")),
                 ("tick", refusal("ticks[0]", -1, 0, 2**64 - 1).removeprefix("scene bounds: "))]
        for fault, message in cases:
            with self.subTest(fault=fault):
                scene = bounds_scene(assets=[(1, 1, 1, "does-not-exist.rgb")], placements=[(1, 1), (1, 1)])
                p = scene["placements"][1]
                if fault == "missing":
                    del p["seed"]
                elif fault == "unknown":
                    p["unexpected"] = None
                elif fault == "tick":
                    scene["ticks"] = [-1]
                else:
                    p[fault] = 256 if fault == "opacity" else 0
                self.refused(scene, message)
        scene = bounds_scene(placements=[(1, 1)])
        scene["panel"]["width"] = 0
        scene["placements"][0]["seed"] = 0
        self.refused(scene, refusal("panel.width", 0, 1, 16384).removeprefix("scene bounds: "))
        scene["panel"]["width"] = 8
        scene["placements"][0].update(module="no-such-module", config={"fraction": 0.5})
        self.refused(scene, refusal("placements[0].seed", 0, 1, 2**32 - 1).removeprefix("scene bounds: "))

    def test_cli_refusal_preserves_both_outputs(self):
        cases = [("missing", "placements[0].seed: missing field"),
                 ("abi", 'abi: unsupported ABI "0.3"; firmware supports 0.1'),
                 ("store", "placements[0].store: unknown field"),
                 ("opacity", refusal("placements[0].opacity", 256, 0, 255).removeprefix("scene bounds: ")),
                 ("seed", refusal("placements[0].seed", 0, 1, 2**32 - 1).removeprefix("scene bounds: ")),
                 ("ticks", "ticks: expected a non-empty strictly increasing list")]
        for index, (fault, message) in enumerate(cases + [cases[0]]):
            # The final repetition begins with existing files, after all ten suite scenes have compiled.
            sentinel = index == len(cases)
            with self.subTest(fault=fault, sentinel=sentinel), tempfile.TemporaryDirectory() as tmp:
                scene = bounds_scene(placements=[(1, 1)])
                if fault == "missing":
                    del scene["placements"][0]["seed"]
                elif fault == "abi":
                    scene["abi"] = "0.3"
                elif fault == "ticks":
                    scene["ticks"] = [0, 0]
                else:
                    scene["placements"][0][fault] = {"key": 1} if fault == "store" else 256 if fault == "opacity" else 0
                with open(os.path.join(tmp, "bounds.json"), "w", encoding="utf-8") as handle:
                    json.dump(scene, handle)
                wasm = os.path.join(tmp, "m.wasm")
                with open(wasm, "wb") as handle:
                    handle.write(b"x")
                paths = [os.path.join(tmp, "tables.c"), os.path.join(tmp, "golden.c")]
                sentinels = [b"tables sentinel\x00\xff", b"golden sentinel\n"]
                if sentinel:
                    for path, data in zip(paths, sentinels):
                        with open(path, "wb") as handle:
                            handle.write(data)
                args = [sys.executable, "-B", os.path.join(HERE, "gen_tables.py"), "--conformance", SUITE,
                        "--scenes", tmp, "--live", "bounds", "--out", paths[0], "--golden", paths[1]]
                args += [a for n in MODULES for a in ("--module", f"{n}={wasm}")]
                run = subprocess.run(args, capture_output=True, text=True)
                self.assertNotEqual(run.returncode, 0)
                self.assertEqual(run.stderr.strip(), "scene bounds: " + message)
                for path, data in zip(paths, sentinels):
                    if sentinel:
                        with open(path, "rb") as handle:
                            self.assertEqual(handle.read(), data)
                    else:
                        self.assertFalse(os.path.exists(path))

    def test_complete_valid_table(self):
        scene = bounds_scene(placements=[(1, 1)])
        scene.update(start_unix_ms=-10, utc_offset_s=-11, ticks=[1, 3])
        scene["placements"][0].update(x=-7, y=-8, z=-9, opacity=0, seed=4294967295,
                                        config={"z": 0, "store": 1, "unexpected": 2, "a": 3})
        out, table = self.generate(scene)
        config = '{"a":3,"store":1,"unexpected":2,"z":0}'
        c_config = r'"{\042a\042:3,\042store\042:1,\042unexpected\042:2,\042z\042:0}"'
        self.assertEqual(out, [
            "static const pc_asset_t k_bounds_assets[] = {", "    {0},", "};",
            "static const wh_placement_def_t k_bounds_placements[] = {",
            f'    {{"spike-clock", k_module_0, 1U, -7, -8, 1U, 1U, -9, 0, {c_config}, {len(config)}U, 4294967295U, false}},',
            "};", "static const uint64_t k_bounds_ticks[] = {1U, 3U};",
        ])
        self.assertEqual(table, '{"bounds", 8U, 8U, INT64_C(-10), -11, k_bounds_ticks, 2U, '
                                '{k_bounds_placements, 1U, k_bounds_assets, 0U}}')

    def test_arbitrary_config_and_suite_only_reader(self):
        scene = bounds_scene(placements=[(1, 1)])
        scene["placements"][0]["config"] = {"store": {"unexpected": [None, True, {"x": "y"}]}, "unexpected": 1}
        self.generate(scene, suite_only=True)
        del scene["placements"][0]["seed"]
        self.refused(scene, "placements[0].seed: missing field", suite_only=True)
        self.generate(bounds_scene(), suite_only=True)


if __name__ == "__main__":
    unittest.main()
