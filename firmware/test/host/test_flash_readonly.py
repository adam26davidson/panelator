#!/usr/bin/env python3
"""The pinned-IDF linker-template adaptation changes only the output qualifier, before linking."""
import pathlib
import re
import subprocess
import sys
import tempfile
import unittest

CMAKE = pathlib.Path(__file__).resolve().parents[2] / "main/CMakeLists.txt"


class Readonly(unittest.TestCase):
    def adapt(self, source):
        match = re.search(r"set\(readonly_script \[=\[(.*?)\]=\]\)", CMAKE.read_text(), re.S)
        self.assertIsNotNone(match)
        with tempfile.TemporaryDirectory() as directory:
            path = pathlib.Path(directory) / "sections.ld.in"
            output = pathlib.Path(directory) / "readonly.ld.in"
            path.write_text(source)
            result = subprocess.run([sys.executable, "-c", match[1], str(path), str(output)], capture_output=True, text=True)
            return result, output.read_text() if output.exists() else None

    def test_only_the_flash_rodata_output_qualifier_changes(self):
        source = 'SECTIONS {\n  .flash.rodata :\n  {\n    KEEP(*(.ctors))\n    mapping[flash_rodata]\n  } >drom0_0_seg\n}\n'
        result, output = self.adapt(source)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(output, source.replace('.flash.rodata :', '.flash.rodata (READONLY) :'))

    def test_missing_duplicate_or_changed_output_declarations_fail_closed(self):
        for source in ('', '.flash.rodata :\n.flash.rodata :\n', '.flash.rodata (NOLOAD) :\n'):
            result, output = self.adapt(source)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('sections.ld.in', result.stderr)
            self.assertIn('.flash.rodata', result.stderr)
            self.assertIsNone(output)


if __name__ == '__main__':
    unittest.main()
