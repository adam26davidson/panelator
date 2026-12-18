#!/usr/bin/env python3
"""check_generator_targets.py keeps every generator of the host build to one owning target (spec 287 AC-3)."""
import os
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from check_generator_targets import analyse  # noqa: E402

REAL = os.path.join(HERE, "..", "test", "host", "CMakeLists.txt")
GEN = """set(G ${CMAKE_BINARY_DIR}/g_generated.c)
add_custom_command(OUTPUT ${G}
  COMMAND gen ${G}
  DEPENDS gen.py VERBATIM)
"""


def breaks(body):
    return analyse(GEN + body)[1]


class Refuses(unittest.TestCase):
    def test_1_two_executables_no_custom_target(self):
        b = breaks("add_executable(ta a.c ${G})\nadd_executable(tb b.c ${G})\n")
        self.assertEqual(len(b), 1)
        for word in ("g_generated.c", "ta", "tb"):
            self.assertIn(word, b[0])

    def test_2_library_does_not_depend_on_custom_target(self):
        b = breaks("add_custom_target(gen DEPENDS ${G})\nadd_library(lib STATIC ${G})\n")
        self.assertEqual(len(b), 1)
        self.assertIn("lib", b[0])

    def test_3_executable_does_not_depend_on_custom_target(self):
        b = breaks("add_custom_target(gen DEPENDS ${G})\nadd_library(lib STATIC ${G})\nadd_dependencies(lib gen)\n"
                   "add_executable(tx x.c ${G})\n")
        self.assertEqual(len(b), 1)
        self.assertIn("tx", b[0])

    def test_4_two_custom_targets(self):
        b = breaks("add_custom_target(g1 DEPENDS ${G})\nadd_custom_target(g2 DEPENDS ${G})\n")
        self.assertEqual(len(b), 1)
        self.assertIn("g1", b[0])
        self.assertIn("g2", b[0])

    def test_5_second_executable_gives_the_path(self):
        b = breaks("add_executable(ta a.c ${G})\nadd_executable(tb b.c ${CMAKE_BINARY_DIR}/g_generated.c)\n")
        self.assertEqual(len(b), 1)
        self.assertIn("tb", b[0])

    def test_6_target_sources(self):
        b = breaks("add_executable(ta a.c ${G})\nadd_executable(tb b.c)\ntarget_sources(tb PRIVATE ${G})\n")
        self.assertEqual(len(b), 1)
        self.assertIn("tb", b[0])

    def test_7_generator_of_two_files(self):
        text = ("add_custom_command(OUTPUT ${CMAKE_BINARY_DIR}/t.c ${CMAKE_BINARY_DIR}/t.h\n  COMMAND gen VERBATIM)\n"
                "add_library(lib STATIC ${CMAKE_BINARY_DIR}/t.c)\nadd_executable(ex e.c ${CMAKE_BINARY_DIR}/t.h)\n")
        b = analyse(text)[1]
        self.assertEqual(len(b), 1)
        self.assertIn("lib", b[0])
        self.assertIn("ex", b[0])


class Accepts(unittest.TestCase):
    def test_8_one_library(self):
        self.assertEqual(breaks("add_library(lib STATIC ${G})\n"), [])

    def test_8_custom_target_and_two_dependents(self):
        body = ("add_custom_target(gen DEPENDS ${G})\nadd_library(l1 STATIC ${G})\nadd_executable(e1 e.c ${G})\n"
                "add_dependencies(l1 gen)\nadd_dependencies(e1 gen)\n")
        self.assertEqual(breaks(body), [])

    def test_9_comments_are_not_read(self):
        body = "# add_executable(ta a.c ${G})\nadd_library(lib STATIC ${G}) # add_executable(tb ${G})\n"
        self.assertEqual(breaks(body), [])
        self.assertEqual(len(analyse("# add_custom_command(OUTPUT x.c)\n")[0]), 0)


class Real(unittest.TestCase):
    def test_real_file_passes_and_is_read(self):
        with open(REAL, encoding="utf-8") as f:
            generators, found = analyse(f.read())
        self.assertEqual(found, [])
        files = [x for g in generators for x in g["files"]]
        for name in ("pc_fonts_generated.c", "pn_tables_generated.c", "golden_generated.h", "fixture_tables_generated.c"):
            self.assertTrue(any(x.endswith(name) for x in files), name)


class CommandLine(unittest.TestCase):
    def run_on(self, text):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "CMakeLists.txt")
            with open(path, "w", encoding="utf-8") as f:
                f.write(text)
            return subprocess.run([sys.executable, "-B", os.path.join(HERE, "check_generator_targets.py"), path],
                                  capture_output=True, text=True, check=False)

    def test_passing_file(self):
        r = self.run_on(GEN + "add_library(lib STATIC ${G})\n")
        self.assertEqual(r.returncode, 0)
        self.assertIn("1 generators checked", r.stdout)

    def test_breaking_file(self):
        r = self.run_on(GEN + "add_executable(ta a.c ${G})\nadd_executable(tb b.c ${G})\n")
        self.assertEqual(r.returncode, 1)
        self.assertIn("g_generated.c", r.stdout)
        self.assertEqual(len(r.stdout.strip().splitlines()), 1)


if __name__ == "__main__":
    unittest.main()
