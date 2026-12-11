#!/usr/bin/env python3
"""The canonical form of gen_tables.py, against the suite's vectors when they exist (spec 128 AC-9)."""
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from gen_tables import NotExpressible, canonical, scene_path  # noqa: E402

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
            names = ["spike-clock", "spike-scroll", "spike-image", "clock"]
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
            modules = [a for n in ["spike-clock", "spike-scroll", "spike-image", "clock"] for a in ("--module", f"{n}={wasm}")]
            subprocess.run(args + modules + ["--widget", f"clock={manifest}"], check=True)
            with open(out, encoding="utf-8") as handle:
                text = handle.read()
            self.assertIn(f'{{"{data["namespace"]}", "{data["name"]}", "{data["version"]}", "clock", ', text)
            self.assertIn("pn_builtin_count = 1U", text)
            self.assertIn('"clock-zones"', text)
            refused = subprocess.run(args + modules + ["--widget", f"nothing={manifest}"], capture_output=True)
            self.assertNotEqual(refused.returncode, 0)


if __name__ == "__main__":
    unittest.main()
