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
                names = ["spike-clock", "spike-scroll", "spike-image", "clock", "image", "conf-text", "conf-motion"]
                args = [sys.executable, "-B", os.path.join(here, "gen_tables.py"), "--conformance", root,
                        "--scenes", tmp, "--live", "deep", "--out", os.path.join(tmp, "t.c")]
                args += [a for n in names for a in ("--module", f"{n}={wasm}")]
                run = subprocess.run(args, capture_output=True, text=True)
                self.assertNotEqual(run.returncode, 0)
                self.assertEqual(run.stderr.strip(), "scene deep, placement 1: config: config depth is over 64")


class Directories(unittest.TestCase):
    def test_scene_abi_versions(self):
        from gen_tables import scene_tables
        with tempfile.TemporaryDirectory() as tmp:
            os.makedirs(os.path.join(tmp, "scenes"))
            path = os.path.join(tmp, "scenes", "version.json")
            for version in ("0.1", "0.2", "0.3", "1.0", 2, None):
                scene = json.loads(scene_text())
                scene["abi"] = version
                with open(path, "w", encoding="utf-8") as handle:
                    json.dump(scene, handle)
                if version in ("0.1", "0.2"):
                    scene_tables([], tmp, "version", "version", {})
                else:
                    with self.assertRaisesRegex(SystemExit, "abi"):
                        scene_tables([], tmp, "version", "version", {})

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
            names = ["spike-clock", "spike-scroll", "spike-image", "clock", "image", "conf-text", "conf-motion"]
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
            modules = [a for n in ["spike-clock", "spike-scroll", "spike-image", "clock", "image", "conf-text", "conf-motion"] for a in ("--module", f"{n}={wasm}")]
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
            lengths = {"spike-clock": 1, "spike-scroll": 2, "spike-image": 3, "clock": 11, "image": 22, "conf-text": 5, "conf-motion": 6}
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
            modules = [a for n in ["spike-clock", "spike-scroll", "spike-image", "clock", "image", "conf-text", "conf-motion"] for a in ("--module", f"{n}={wasm}")]
            subprocess.run(args + modules, check=True)
            with open(out, encoding="utf-8") as handle:
                self.assertNotIn("panelator-test", handle.read())
            subprocess.run(args + modules + ["--test-widget"], check=True)
            with open(out, encoding="utf-8") as handle:
                text = handle.read()
            self.assertIn('{"panelator-test", "spike-image", "0.1.0", "spike-image", ', text)
            self.assertIn("pn_builtin_count = 1U", text)


if __name__ == "__main__":
    unittest.main()
