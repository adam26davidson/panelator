#!/usr/bin/env python3
"""The shipped sources and strict, file-identifying font validation (spec 375)."""
import collections
import gzip
import pathlib
import tempfile
import unittest

import gen_fonts

FONTS = pathlib.Path(__file__).resolve().parents[2] / "sdk/conformance/fonts"


class Fonts(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.source = gzip.decompress((FONTS / "unifont-18.0.02.bdf.gz").read_bytes()).decode()

    def test_unifont_ranges_metrics_and_storage(self):
        _, ascent, glyphs = gen_fonts.parse_unifont(FONTS / "unifont-18.0.02.bdf.gz")
        self.assertEqual(ascent, 14)
        self.assertEqual(list(glyphs), list(range(0xD800)) + list(range(0xF900, 0xFFFE)))
        self.assertEqual(collections.Counter(g[0] for g in glyphs.values()), {8: 7309, 16: 49777})
        self.assertEqual(sum(len(g[2]) for g in glyphs.values()), 1709808)
        with tempfile.TemporaryDirectory() as directory:
            out = pathlib.Path(directory) / "fonts.c"
            size = gen_fonts.generate([FONTS / "spleen-5x8.bdf", FONTS / "spleen-8x16.bdf",
                                       FONTS / "unifont-18.0.02.bdf.gz", FONTS / "unscii-8.hex"], out)
            self.assertEqual(size[2], 1709808 + 57086 * 4)
            self.assertLessEqual(size[2], 2000000)
            self.assertIn("static const uint8_t k_bitmap_3[]", out.read_text())
            self.assertIn("static const uint8_t k_bitmap_4[]", out.read_text())

    def reject_bdf(self, source):
        with tempfile.TemporaryDirectory() as directory:
            path = pathlib.Path(directory) / "bad.bdf.gz"
            path.write_bytes(gzip.compress(source.encode()))
            with self.assertRaisesRegex(ValueError, "bad.bdf.gz"):
                gen_fonts.parse_unifont(path)

    def test_unifont_rejects_bad_metrics_duplicates_ranges_and_bitmap(self):
        for old, new in [("BBX 8 16 0 -2", "BBX 8 16 1 -2"),
                         ("DWIDTH 8 0", "DWIDTH 9 0"),
                         ("ENCODING 1\n", "ENCODING 0\n"),
                         ("ENCODING 1\n", "ENCODING 65535\n"),
                         ("BITMAP \nAAAA\n", "BITMAP \nAA\n"),
                         ("CHARS 57086", "CHARS 57085")]:
            with self.subTest(old=old):
                self.assertTrue(old in self.source, repr(old))
                self.reject_bdf(self.source.replace(old, new, 1))
        self.reject_bdf(self.source.replace("ENDCHAR", "", 1))

    def test_unscii_counts_and_wide_glyph(self):
        box, ascent, glyphs = gen_fonts.parse_unscii(FONTS / "unscii-8.hex")
        self.assertEqual((box, ascent), ((8, 8), 8))
        self.assertEqual(len(glyphs), 3191)
        self.assertEqual(collections.Counter(g[0] for g in glyphs.values()), {8: 3190, 16: 1})

    def test_unscii_rejects_duplicate_and_invalid_rows(self):
        source = (FONTS / "unscii-8.hex").read_text()
        for bad in [source + source.splitlines()[0] + "\n", source.replace(":", ":ZZ", 1), source[:-20]]:
            with tempfile.TemporaryDirectory() as directory:
                path = pathlib.Path(directory) / "bad.hex"
                path.write_text(bad)
                with self.assertRaisesRegex(ValueError, "bad.hex"):
                    gen_fonts.parse_unscii(path)


if __name__ == "__main__":
    unittest.main()
