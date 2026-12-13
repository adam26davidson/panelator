#!/usr/bin/env python3
"""gen_fixture_tables.py reads the index of the fixtures and nothing else (spec 224 AC-4)."""
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from gen_fixture_tables import CaseError, c_text, generate  # noqa: E402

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

    def test_time_fixtures_give_one_row_each(self):
        entries = []
        with tempfile.TemporaryDirectory() as d:
            with open(os.path.join(d, "time-a.json"), "w") as f:
                json.dump({"type": "time", "unix_ms": 5, "timezone": "Zone/A", "rule": "AAA-1"}, f)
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
            self.assertIn("fx_time_count = 2", out)
            self.assertIn('{"time-a.cbor",bytes_time_a,sizeof(bytes_time_a),1,"",5LL,"Zone/A","AAA-1"}', out)
            self.assertIn('{"time-b.cbor",bytes_time_b,sizeof(bytes_time_b),0,"limit",0LL,"",""}', out)

    def test_real_index_with_time_fixtures_generates(self):
        out = generate(REAL)
        self.assertIn("time_europe_berlin", out)
        self.assertIn('"Europe/Berlin"', out)


class TzTables(unittest.TestCase):
    def test_vectors_become_tables(self):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "tz.json")
            with open(path, "w") as f:
                json.dump(
                    {
                        "zones": [{"zone": "Z/A", "rule": "AAA1", "offsets": [[0, 3600]]}],
                        "rules": [{"name": "r", "rule": "BBB2", "offsets": [[5, -7200], [6, 0]]}],
                        "refused": ["", "x"],
                    },
                    f,
                )
            out = generate(REAL, None, path)
            self.assertIn("fx_tz_zones_count = 1", out)
            self.assertIn("fx_tz_rules_count = 1", out)
            self.assertIn("fx_tz_refused_count = 2", out)
            self.assertIn('{"Z/A","AAA1",offsets_zones_0,1}', out)
            self.assertIn("{5LL,-7200},{6LL,0}", out)

    def test_the_real_vectors_generate(self):
        path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "test", "host", "fixtures", "tz-offsets.json")
        out = generate(REAL, None, path)
        self.assertNotIn("fx_tz_zones_count = 0", out)
        self.assertNotIn("fx_tz_refused_count = 0", out)


VECTORS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "sdk", "conformance", "screen-scene", "vectors.json")


class SceneCases(unittest.TestCase):
    def write(self, d, cases):
        path = os.path.join(d, "vectors.json")
        with open(path, "w") as f:
            json.dump({"cases": cases}, f)
        return path

    def case(self, **over):
        c = {"name": "c", "screen": "three-placements", "table": [], "panel": {"width": 1, "height": 1}, "placements": [], "missing": []}
        c.update(over)
        return c

    def test_real_vectors_are_written(self):
        out = generate(REAL, VECTORS)
        self.assertIn("fx_scene_case_count = 3", out)
        self.assertIn('"every-widget-has-a-row"', out)

    def test_a_case_lacking_a_member_is_refused_by_name(self):
        with tempfile.TemporaryDirectory() as d:
            c = self.case(name="lacking")
            del c["missing"]
            with self.assertRaisesRegex(CaseError, "lacking.*missing"):
                generate(REAL, self.write(d, [c]))

    def test_a_case_naming_no_push_is_refused_by_name(self):
        with tempfile.TemporaryDirectory() as d:
            with self.assertRaisesRegex(CaseError, "no-push.*no-such-stem"):
                generate(REAL, self.write(d, [self.case(name="no-push", screen="no-such-stem")]))


if __name__ == "__main__":
    unittest.main()
