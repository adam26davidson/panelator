#!/usr/bin/env python3
"""Post-link check fixtures: no IDF, real ELF or cross-toolchain required."""
import os
import pathlib
import subprocess
import sys
import tempfile
import unittest

CHECKER = pathlib.Path(__file__).with_name("check_font_storage.py")
OUTPUT = """
Sections:
Idx Name          Size      VMA       LMA       File off  Algn
  2 .flash.rodata  00200000  3c000000  3c000000  00010000  2**4
                  CONTENTS, ALLOC, LOAD, READONLY, DATA
SYMBOL TABLE:
3c000010 l     O .flash.rodata 001a16f0 k_bitmap_3
3c1b0000 l     O .flash.rodata 000063c0 k_bitmap_4
"""


class Storage(unittest.TestCase):
    def run_check(self, mode="interp", config=None, output=OUTPUT, missing=None, fail=False, cache=None):
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            (root / "build").mkdir()
            config_path = "sdkconfig" if mode == "interp" else "build/sdkconfig.aot"
            files = {config_path: config if config is not None else
                     "# CONFIG_SPIRAM_RODATA is not set\nCONFIG_SPIRAM_FETCH_INSTRUCTIONS=y\n",
                     "build/panelator.elf": "ELF fixture", "build/output": output}
            tool = root / "selected-objdump"
            tool.write_text("#!/bin/sh\n[ \"$*\" = '-h -t build/panelator.elf' ] || exit 98\n" +
                            ("exit 9\n" if fail else "cat build/output\n"))
            tool.chmod(0o755)
            files["build/CMakeCache.txt"] = cache if cache is not None else f"CMAKE_OBJDUMP:FILEPATH={tool}\n"
            for path, data in files.items():
                (root / path).write_text(data)
            if missing:
                (root / missing).unlink()
            result = subprocess.run([sys.executable, str(CHECKER)], cwd=root, env={**os.environ, "PANELATOR_WASM_MODE": mode},
                                    capture_output=True, text=True)
            return result.returncode, result.stdout + result.stderr

    def test_both_effective_configurations_and_explicit_n(self):
        for mode in ("interp", "aot"):
            self.assertEqual(self.run_check(mode)[0], 0)
        self.assertEqual(self.run_check(config="CONFIG_SPIRAM_RODATA=n\nCONFIG_SPIRAM_FETCH_INSTRUCTIONS=y\n")[0], 0)

    def test_psram_copy_at_identical_addresses_is_refused(self):
        for mode in ("interp", "aot"):
            code, message = self.run_check(mode, config="CONFIG_SPIRAM_RODATA=y\nCONFIG_SPIRAM_FETCH_INSTRUCTIONS=y\n")
            self.assertNotEqual(code, 0)
            self.assertIn("SPIRAM_RODATA", message)
            self.assertIn("sdkconfig", message)

    def test_missing_or_disabled_settings(self):
        for config, setting in [("", "SPIRAM_RODATA"),
                                ("CONFIG_SPIRAM_RODATA=n\nCONFIG_SPIRAM_FETCH_INSTRUCTIONS=n", "SPIRAM_FETCH_INSTRUCTIONS")]:
            code, message = self.run_check(config=config)
            self.assertNotEqual(code, 0)
            self.assertIn(setting, message)

    def test_missing_inputs_and_tool_selection(self):
        for path in ("sdkconfig", "build/sdkconfig.aot", "build/CMakeCache.txt", "build/panelator.elf", "selected-objdump"):
            mode = "aot" if path.endswith(".aot") else "interp"
            code, message = self.run_check(mode, missing=path)
            self.assertNotEqual(code, 0)
            self.assertIn(path, message)
        code, message = self.run_check(missing="build/CMakeCache.txt")
        self.assertNotEqual(code, 0)
        self.assertIn("CMakeCache", message)

    def test_missing_cmake_tool_selection(self):
        for cache in ("", "CMAKE_OBJDUMP:FILEPATH=\n", "CMAKE_OBJDUMP:FILEPATH=/not/a/tool\n"):
            code, message = self.run_check(cache=cache)
            self.assertNotEqual(code, 0)
            self.assertIn("CMAKE_OBJDUMP", message)
            self.assertIn("CMakeCache.txt", message)

    def test_failed_objdump(self):
        code, message = self.run_check(fail=True)
        self.assertNotEqual(code, 0)
        self.assertIn("objdump", message)
        self.assertIn("panelator.elf", message)

    def test_sections_symbols_and_malformed_output(self):
        for old, new, diagnostic in [
            ("3c000010 l     O .flash.rodata 001a16f0 k_bitmap_3", "", "k_bitmap_3"),
            ("001a16f0 k_bitmap_3", "00000000 k_bitmap_3", "k_bitmap_3"),
            ("3c000010 l", "3bffffff l", "k_bitmap_3"),
            ("3c1b0000 l", "3c1fffff l", "k_bitmap_4"),
            ("O .flash.rodata", "O .dram0.data", "k_bitmap_3"),
            ("READONLY, ", "", ".flash.rodata"),
            ("ALLOC, ", "", ".flash.rodata"),
            ("LOAD, ", "", ".flash.rodata"),
            (", DATA", "", ".flash.rodata"),
            ("  2 .flash.rodata", "  2 .wrong", ".flash.rodata"),
            ("00200000  3c000000", "nonsense  3c000000", ".flash.rodata"),
        ]:
            with self.subTest(old=old):
                code, message = self.run_check(output=OUTPUT.replace(old, new))
                self.assertNotEqual(code, 0)
                self.assertIn(diagnostic, message)
        self.assertNotEqual(self.run_check(output="malformed")[0], 0)


if __name__ == "__main__":
    unittest.main()
