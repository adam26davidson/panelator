#!/usr/bin/env python3
"""gen_fixture_tables.py reads the index of the fixtures and nothing else (spec 224 AC-4)."""
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from gen_fixture_tables import c_text, generate  # noqa: E402

REAL = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "schemas", "product", "fixtures")


class Text(unittest.TestCase):
    def test_octal_escapes_do_not_run_on(self):
        self.assertEqual(c_text('a"\\?\u00fc1'), '"a\\"\\\\\\077\\303\\2741"')


class Tables(unittest.TestCase):
    def test_real_index_has_pushes_and_hellos(self):
        out = generate(REAL)
        self.assertIn("config_push_three_placements", out)
        self.assertIn("fx_hello_count = 1", out)
        self.assertIn('"trailing-bytes"', out)

    def test_real_index_has_the_identity_messages(self):
        out = generate(REAL)
        self.assertIn("fx_backend_count = 5", out)
        self.assertIn("fx_auth_count = 1", out)
        self.assertIn('"claim_code"', out)

    def test_a_fixture_added_to_the_index_is_a_row(self):
        with tempfile.TemporaryDirectory() as d:
            with open(os.path.join(d, "x.cbor"), "wb") as f:
                f.write(b"\xa0")
            with open(os.path.join(d, "index.json"), "w") as f:
                json.dump({"fixtures": [{"file": "x.cbor", "schema": "backend-message.schema.json", "expect": "reject", "error": "shape"}]}, f)
            out = generate(d)
            self.assertIn("fx_push_count = 1", out)
            self.assertIn("fx_hello_count = 0", out)

    def test_time_fixtures_give_no_row(self):
        entries = []
        with tempfile.TemporaryDirectory() as d:
            for name, expect in (("time-a.cbor", "accept"), ("time-b.cbor", "reject")):
                with open(os.path.join(d, name), "wb") as f:
                    f.write(b"\xa0")
                entry = {"file": name, "schema": "backend-message.schema.json", "expect": expect}
                if expect == "reject":
                    entry["error"] = "limit"
                else:
                    entry["value"] = "time-a.json"
                    entry["encoding"] = name
                entries.append(entry)
            with open(os.path.join(d, "index.json"), "w") as f:
                json.dump({"fixtures": entries}, f)
            out = generate(d)
            self.assertIn("fx_push_count = 0", out)
            self.assertNotIn("time_a", out)
            self.assertNotIn("time_b", out)

    def test_real_index_with_time_fixtures_generates(self):
        self.assertNotIn("time_europe_berlin", generate(REAL))


if __name__ == "__main__":
    unittest.main()
