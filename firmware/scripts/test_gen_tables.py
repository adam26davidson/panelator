#!/usr/bin/env python3
"""The canonical form of gen_tables.py, against the suite's vectors when they exist (spec 128 AC-9)."""
import json
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from gen_tables import NotExpressible, canonical  # noqa: E402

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


if __name__ == "__main__":
    unittest.main()
