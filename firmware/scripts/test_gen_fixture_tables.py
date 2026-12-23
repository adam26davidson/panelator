#!/usr/bin/env python3
"""gen_fixture_tables.py reads the index of the fixtures and nothing else (spec 224 AC-4)."""
import contextlib
import io
import json
import os
import re
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from gen_fixture_tables import BACKEND, BOARD, CaseError, c_text, generate, rows  # noqa: E402

REAL = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "schemas", "product", "fixtures")


def synthetic(entries, values=None):
    """Generate from an independent temporary index; missing rejected twins are intentional."""
    with tempfile.TemporaryDirectory() as directory:
        for entry in entries:
            with open(os.path.join(directory, entry["file"]), "wb") as f:
                f.write(b"\xa0")
        for name, value in (values or {}).items():
            with open(os.path.join(directory, name), "w", encoding="utf-8") as f:
                json.dump(value, f)
        with open(os.path.join(directory, "index.json"), "w", encoding="utf-8") as f:
            json.dump({"fixtures": entries}, f)
        report = io.StringIO()
        with contextlib.redirect_stderr(report):
            text = generate(directory)
        return text, report.getvalue()


class Dispatch(unittest.TestCase):
    def test_unknown_backend_with_no_screen_and_twinless_rejections_is_excluded(self):
        entries = [
            {"file": "config-push-future.cbor", "schema": BACKEND, "message_type": "future", "expect": "accept", "value": "future.json"},
            {"file": "a.cbor", "schema": BACKEND, "message_type": "future", "expect": "reject", "error": "shape"},
            {"file": "z.cbor", "schema": BACKEND, "message_type": "future", "expect": "reject", "error": "limit"},
        ]
        text, report = synthetic(entries, {"future.json": {"type": "future"}})
        self.assertIn("fx_push_count = 0;", text)
        for entry in entries:
            self.assertNotIn(entry["file"], text)
        self.assertNotIn("static const uint8_t bytes_", text)
        self.assertEqual(report.splitlines(), [
            "gen_fixture_tables: excluded a.cbor (backend-message, message_type=future)",
            "gen_fixture_tables: excluded config-push-future.cbor (backend-message, message_type=future)",
            "gen_fixture_tables: excluded z.cbor (backend-message, message_type=future)",
        ])

    def test_metadata_is_required_before_dispatch(self):
        for tag in (None, "", 1, False, [], {}):
            with self.subTest(tag=tag):
                entry = {"file": "bad.cbor", "schema": BACKEND, "expect": "reject", "error": "shape", "message_type": tag}
                with self.assertRaisesRegex(ValueError, "bad.cbor.*message_type"):
                    synthetic([entry])
        with self.assertRaisesRegex(ValueError, "missing.cbor.*message_type"):
            synthetic([{"file": "missing.cbor", "schema": BOARD, "expect": "reject", "error": "shape"}])

    def test_twin_type_is_checked_even_for_unsupported_messages(self):
        for tag in ("config_push", "future"):
            with self.subTest(tag=tag), self.assertRaisesRegex(ValueError, "bad.cbor.*message_type.*mismatch"):
                synthetic([{"file": "bad.cbor", "schema": BACKEND, "expect": "accept", "message_type": tag, "value": "bad.json"}],
                          {"bad.json": {"type": "other"}})


# Independent coverage contract of spec 410 AC-2: table, count symbol and an accepted value fixture.
ROUTES = {
    (BACKEND, "config_push"): ("pushes", "push", "config-push-three-placements.json"),
    (BACKEND, "challenge"): ("backends", "backend", "challenge.json"),
    (BACKEND, "claim_code"): ("backends", "backend", "claim-code.json"),
    (BACKEND, "claimed"): ("backends", "backend", "claimed.json"),
    (BACKEND, "factory_reset"): ("backends", "backend", "factory-reset.json"),
    (BACKEND, "time"): ("times", "time", "time-europe-berlin.json"),
    (BACKEND, "asset_begin"): ("assets", "asset", "asset-begin.json"),
    (BACKEND, "asset_chunk"): ("assets", "asset", "asset-chunk.json"),
    (BACKEND, "asset_drop"): ("assets", "asset", "asset-drop.json"),
    (BOARD, "hello"): ("hellos", "hello", "hello-assets.json"),
    (BOARD, "auth"): ("auths", "auth", "auth.json"),
    (BOARD, "asset_result"): ("asset_results", "asset_result", "asset-result.json"),
}


def table(text, name):
    return next(line for line in text.splitlines() if re.match(r"const fx_\w+_t fx_" + name + r"\[\]", line))


class TypeRouting(unittest.TestCase):
    def test_every_supported_type_routes_once_despite_misleading_or_neutral_names(self):
        for (schema, tag), (target, count, twin) in ROUTES.items():
            for stem in ("neutral", "widget-logs-misleading", "asset-misleading", "time-misleading", "config-push-misleading", "auth-misleading"):
                with self.subTest(schema=schema, tag=tag, stem=stem):
                    with open(os.path.join(REAL, twin), encoding="utf-8") as f:
                        value = json.load(f)
                    entries = [
                        {"file": stem + ".cbor", "schema": schema, "message_type": tag, "expect": "accept", "value": "v.json"},
                        {"file": "rejected.cbor", "schema": schema, "message_type": tag, "expect": "reject", "error": "shape", "value": "no-twin.json"},
                    ]
                    text, report = synthetic(entries, {"v.json": value})
                    self.assertEqual(report, "")
                    expected = 2 if schema == BACKEND else 1
                    self.assertIn("fx_%s_count = %d;" % (count, expected), text)
                    target_table = table(text, target)
                    self.assertEqual(target_table.count('"%s.cbor"' % stem), 1)
                    self.assertEqual(text.count("static const uint8_t bytes_%s[]" % stem.replace("-", "_")), 1)
                    for other in set(route[0] for route in ROUTES.values()) - {target}:
                        self.assertNotIn('"%s.cbor"' % stem, table(text, other))
                    if schema == BACKEND:
                        self.assertIn('"rejected.cbor",bytes_rejected,sizeof(bytes_rejected),0,"shape"', target_table)
                    else:
                        self.assertNotIn("rejected.cbor", text)
                        self.assertNotIn("bytes_rejected", text)

    def test_rejected_backend_errors_are_unchanged_without_loading_a_twin(self):
        for (schema, tag), (target, _, _) in ROUTES.items():
            if schema != BACKEND:
                continue
            entries = [{"file": "r%d.cbor" % n, "schema": schema, "message_type": tag, "expect": "reject", "error": error,
                        "value": "does-not-exist.json"}
                       for n, error in enumerate(("shape", "limit", "malformed", "trailing-bytes", "unknown-type"))]
            text, report = synthetic(entries)
            self.assertEqual(report, "")
            for entry in entries:
                self.assertIn('"%s",bytes_%s,sizeof(bytes_%s),0,"%s"' % (
                    entry["file"], entry["file"][:-5], entry["file"][:-5], entry["error"]), table(text, target))

    def test_direction_is_part_of_support_for_every_mapped_tag(self):
        for schema, tag in ROUTES:
            opposite = BOARD if schema == BACKEND else BACKEND
            with self.subTest(schema=opposite, tag=tag):
                entries = [
                    {"file": "hello-future.cbor", "schema": opposite, "message_type": tag, "expect": "accept", "value": "v.json"},
                    {"file": "auth-rejected.cbor", "schema": opposite, "message_type": tag, "expect": "reject", "error": "limit"},
                ]
                text, report = synthetic(entries, {"v.json": {"type": tag}})
                self.assertNotIn("static const uint8_t bytes_", text)
                self.assertEqual(len(report.splitlines()), 2)
                self.assertIn("message_type=" + tag, report)
                self.assertIn(opposite.removesuffix(".schema.json"), report)

    def test_unsupported_in_both_directions_reports_all_error_kinds_in_sorted_order(self):
        entries, values = [], {}
        for direction, schema in enumerate((BACKEND, BOARD)):
            name = "accepted%d.cbor" % direction
            values[name + ".json"] = {"type": "made_up"}
            entries.append({"file": name, "schema": schema, "message_type": "made_up", "expect": "accept", "value": name + ".json"})
            for n, error in enumerate(("shape", "limit", "malformed", "trailing-bytes", "unknown-type")):
                entries.append({"file": "time-future%d%d.cbor" % (direction, n), "schema": schema, "message_type": "made_up", "expect": "reject", "error": error})
        text, report = synthetic(list(reversed(entries)), values)
        self.assertNotIn("static const uint8_t bytes_", text)
        self.assertEqual(report.splitlines(), [
            "gen_fixture_tables: excluded %s (%s, message_type=made_up)" % (entry["file"], entry["schema"].removesuffix(".schema.json"))
            for entry in sorted(entries, key=lambda e: e["file"])
        ])
        for entry in entries:
            self.assertNotIn(entry["file"], text)

    def test_bad_metadata_and_twin_types_cannot_disguise_a_supported_or_unsupported_entry(self):
        for schema in (BACKEND, BOARD):
            for expect in ("accept", "reject"):
                for bad in (None, "", 42, False, [], {}):
                    with self.subTest(schema=schema, expect=expect, bad=bad):
                        with self.assertRaisesRegex(ValueError, "bad.cbor.*message_type"):
                            synthetic([{"file": "bad.cbor", "schema": schema, "expect": expect, "message_type": bad}])
                with self.assertRaisesRegex(ValueError, "bad.cbor.*message_type"):
                    synthetic([{"file": "bad.cbor", "schema": schema, "expect": expect}])
            for tag in ("future", "config_push" if schema == BACKEND else "hello"):
                for value in ({}, {"type": None}, {"type": "other"}, []):
                    with self.subTest(schema=schema, tag=tag, value=value):
                        with self.assertRaisesRegex(ValueError, "bad.cbor.*message_type.*mismatch.*bad.json"):
                            synthetic([{"file": "bad.cbor", "schema": schema, "expect": "accept", "message_type": tag, "value": "bad.json"}], {"bad.json": value})

    def test_real_index_has_exact_supported_membership_and_complete_exclusion_report(self):
        with open(os.path.join(REAL, "index.json"), encoding="utf-8") as f:
            entries = json.load(f)["fixtures"]
        report = io.StringIO()
        with contextlib.redirect_stderr(report):
            text = generate(REAL)
        wanted = {route[0]: [] for route in ROUTES.values()}
        excluded = []
        for entry in sorted(entries, key=lambda e: e["file"]):
            if not entry["file"].endswith(".cbor") or entry["schema"] not in (BACKEND, BOARD):
                continue
            route = ROUTES.get((entry["schema"], entry["message_type"]))
            if route is None:
                excluded.append("gen_fixture_tables: excluded %s (%s, message_type=%s)" % (
                    entry["file"], entry["schema"].removesuffix(".schema.json"), entry["message_type"]))
                self.assertNotIn(entry["file"], text)
            elif entry["schema"] == BACKEND or entry["expect"] == "accept":
                wanted[route[0]].append(entry["file"])
                if entry["expect"] == "reject":
                    self.assertIn('0,"%s"' % entry["error"], table(text, route[0]))
        self.assertEqual(report.getvalue().splitlines(), excluded)
        self.assertEqual(len(excluded), 10)
        for target, names in wanted.items():
            self.assertEqual(re.findall(r'\{"([^"\n]+\.cbor)"', table(text, target)), names)
        self.assertIn("config-push-three-placements-reordered.cbor", wanted["pushes"])
        self.assertEqual({name: len(members) for name, members in wanted.items()},
                         {"pushes": 8, "backends": 5, "times": 6, "assets": 6, "hellos": 3, "auths": 1, "asset_results": 1})


class Text(unittest.TestCase):
    def test_octal_escapes_do_not_run_on(self):
        self.assertEqual(c_text('a"\\?\u00fc1'), '"a\\"\\\\\\077\\303\\2741"')


class Tables(unittest.TestCase):
    def test_real_index_has_pushes_and_hellos(self):
        out = generate(REAL)
        self.assertIn("config_push_three_placements", out)
        self.assertIn("fx_hello_count = 3;", out)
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
                json.dump({"fixtures": [{"file": "x.cbor", "schema": "backend-message.schema.json", "message_type": "config_push", "expect": "reject", "error": "shape"}]}, f)
            out = generate(d)
            self.assertIn("fx_push_count = 1", out)
            self.assertIn("fx_hello_count = 0", out)

    def test_time_fixtures_are_rows_of_their_own_table(self):
        entries = []
        with tempfile.TemporaryDirectory() as d:
            for name, expect in (("time-a.cbor", "accept"), ("time-b.cbor", "reject")):
                with open(os.path.join(d, name), "wb") as f:
                    f.write(b"\xa0")
                entry = {"file": name, "schema": BACKEND, "message_type": "time", "expect": expect}
                if expect == "reject":
                    entry["error"] = "limit"
                else:
                    entry["value"] = "time-a.json"
                    entry["encoding"] = name
                    with open(os.path.join(d, "time-a.json"), "w") as f:
                        json.dump({"type": "time", "unix_ms": 1798761600000, "timezone": "Asia/Kolkata", "rule": "IST-5:30"}, f)
                entries.append(entry)
            with open(os.path.join(d, "index.json"), "w") as f:
                json.dump({"fixtures": entries}, f)
            out = generate(d)
            self.assertIn("fx_push_count = 0", out)
            self.assertIn("fx_time_count = 2", out)
            self.assertIn('{"time-a.cbor",bytes_time_a,sizeof(bytes_time_a),1,"",1798761600000ULL,"Asia/Kolkata","IST-5:30"}', out)
            self.assertIn('{"time-b.cbor",bytes_time_b,sizeof(bytes_time_b),0,"limit",0ULL,"",""}', out)

    def test_real_index_with_time_fixtures_generates(self):
        out = generate(REAL)
        self.assertIn("bytes_time_europe_berlin", out)
        self.assertIn("fx_time_count = 6", out)

    def test_tz_vectors_become_cases(self):
        with tempfile.TemporaryDirectory() as d:
            with open(os.path.join(d, "index.json"), "w") as f:
                json.dump({"fixtures": []}, f)
            tz = os.path.join(d, "tz.json")
            with open(tz, "w") as f:
                json.dump({"zones": {"UTC": {"rule": "UTC0", "offsets": [{"unix_s": 0, "offset_s": 0}]}},
                           "rules": [{"name": "r", "rule": "A-1", "offsets": [{"unix_s": 5, "offset_s": 3600}]}],
                           "refused": ["EST5EDT"]}, f)
            out = generate(d, None, tz)
            self.assertIn("fx_tz_case_count = 2", out)
            self.assertIn("fx_tz_refused_count = 1", out)
            self.assertIn("{5LL,3600}", out)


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


class Reports(unittest.TestCase):
    """The board's reports (spec 348 AC-2) are left out until the firmware has their encoders."""

    def test_a_report_gives_no_row(self):
        entries = [
            {"file": "neutral-logs.cbor", "schema": BOARD, "message_type": "widget_logs", "expect": "accept", "value": "logs.json"},
            {"file": "widget-logs-no-lines.cbor", "schema": BOARD, "message_type": "widget_logs", "expect": "reject", "error": "limit"},
            {"file": "neutral-error.cbor", "schema": BOARD, "message_type": "widget_error", "expect": "accept", "value": "error.json"},
            {"file": "widget-error-without-screen.cbor", "schema": BOARD, "message_type": "widget_error", "expect": "reject", "error": "shape"},
        ]
        out, report = synthetic(entries, {"logs.json": {"type": "widget_logs"}, "error.json": {"type": "widget_error"}})
        self.assertIn("fx_hello_count = 0;", out)
        self.assertNotIn("static const uint8_t bytes_", out)
        self.assertEqual(len(report.splitlines()), 4)
        self.assertIn("neutral-logs.cbor (board-message, message_type=widget_logs)", report)
        self.assertIn("neutral-error.cbor (board-message, message_type=widget_error)", report)

    def test_the_real_index_gives_three_hellos(self):
        out = generate(REAL)
        self.assertIn("fx_hello_count = 3;", out)
        self.assertNotIn("bytes_widget", out)


class Assets(unittest.TestCase):
    def test_asset_rows_include_twin_values(self):
        out = generate(REAL)
        self.assertIn("fx_asset_count = 6;", out)
        self.assertIn("fx_asset_result_count = 1;", out)
        self.assertIn("data_asset_chunk[] = {0,1,2,3", out)
        self.assertIn("inventory_hello_assets[]", out)

    def test_asset_fixtures_and_plain_ones_are_rows(self):
        entries = [
            {"file": "neutral-begin.cbor", "schema": BACKEND, "message_type": "asset_begin", "expect": "accept"},
            {"file": "asset-drop-empty.cbor", "schema": BACKEND, "message_type": "asset_drop", "expect": "reject"},
            {"file": "neutral-result.cbor", "schema": BOARD, "message_type": "asset_result", "expect": "accept"},
            {"file": "hello-assets.cbor", "schema": BOARD, "message_type": "hello", "expect": "accept"},
            {"file": "hello-assets-name-twice.cbor", "schema": BOARD, "message_type": "hello", "expect": "reject"},
            {"file": "hello.cbor", "schema": BOARD, "message_type": "hello", "expect": "accept"},
            {"file": "config-push-one-placement.cbor", "schema": BACKEND, "message_type": "config_push", "expect": "accept"},
        ]
        self.assertEqual(
            [e["file"] for e in rows({"entries": entries})],
            sorted(e["file"] for e in entries),
        )


if __name__ == "__main__":
    unittest.main()
