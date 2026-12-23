#!/usr/bin/env python3
"""Generate ABI host fonts: gen_fonts.py <spleen5.bdf> <spleen8.bdf> <unifont.bdf.gz> <unscii.hex> <out.c>."""
import gzip
import sys


def parse(path, strict=False):
    box = ascent = declared = None
    glyphs = {}
    opener = gzip.open if str(path).endswith(".gz") else open
    with opener(path, "rt", encoding="utf-8") as handle:
        lines = iter(handle.read().splitlines())
    for line in lines:
        words = line.split()
        if not words:
            continue
        if words[0] == "FONTBOUNDINGBOX":
            box = (int(words[1]), int(words[2]))
        elif words[0] == "FONT_ASCENT":
            ascent = int(words[1])
        elif words[0] == "CHARS":
            declared = int(words[1])
        elif words[0] == "STARTCHAR":
            code, advance, bbx, rows, bitmap = None, 0, None, [], False
            for inner in lines:
                parts = inner.split()
                if not parts:
                    continue
                if parts[0] == "ENDCHAR":
                    break
                if bitmap:
                    rows.append(bytes.fromhex(parts[0]))
                elif parts[0] == "ENCODING":
                    code = int(parts[1])
                elif parts[0] == "DWIDTH":
                    advance = int(parts[1])
                    if strict and parts[2] != "0":
                        raise ValueError("DWIDTH y must be zero")
                elif parts[0] == "BBX":
                    bbx = tuple(int(v) for v in parts[1:5])
                elif parts[0] == "BITMAP":
                    bitmap = True
            else:
                raise ValueError("missing ENDCHAR")
            if code is not None and code >= 0 and bbx is not None:
                stride = (bbx[0] + 7) // 8
                if strict:
                    if code in glyphs:
                        raise ValueError(f"duplicate ENCODING {code}")
                    if bbx not in ((8, 16, 0, -2), (16, 16, 0, -2)) or advance != bbx[0]:
                        raise ValueError(f"ENCODING {code}: invalid BBX or DWIDTH")
                    if len(rows) != 16 or any(len(row) != stride for row in rows):
                        raise ValueError(f"ENCODING {code}: invalid BITMAP")
                data = b"".join((rows[i] if i < len(rows) else b"")[:stride].ljust(stride, b"\0") for i in range(bbx[1]))
                glyphs[code] = (advance, bbx, data)
            elif strict:
                raise ValueError("missing ENCODING or BBX")
    if box is None or ascent is None or not glyphs:
        raise ValueError("not a font this generator reads")
    if strict and declared != len(glyphs):
        raise ValueError("CHARS does not match glyph count")
    return box, ascent, glyphs


def parse_unifont(path):
    try:
        box, ascent, glyphs = parse(path, strict=True)
        codes = sorted(glyphs)
        if codes != list(range(0xD800)) + list(range(0xF900, 0xFFFE)):
            raise ValueError("ENCODING ranges must be U+0000..D7FF and U+F900..FFFD (57086 glyphs)")
        if sum(g[0] == 8 for g in glyphs.values()) != 7309 or sum(len(g[2]) for g in glyphs.values()) != 1709808:
            raise ValueError("wrong width counts or BITMAP size")
        if box != (16, 16) or ascent != 14:
            raise ValueError("wrong FONTBOUNDINGBOX or FONT_ASCENT")
        return box, ascent, {code: glyphs[code] for code in codes}
    except (ValueError, IndexError, OSError) as error:
        raise ValueError(f"{path}: {error}") from error


def parse_unscii(path):
    try:
        glyphs = {}
        with open(path, encoding="ascii") as handle:
            for line in handle:
                code_text, bits = line.strip().split(":")
                code = int(code_text, 16)
                data = bytes.fromhex(bits)
                if code in glyphs or code > 0x10FFFF or 0xD800 <= code <= 0xDFFF or len(data) not in (8, 16):
                    raise ValueError(f"invalid or duplicate glyph {code_text}")
                width = len(data)
                glyphs[code] = (width, (width, 8, 0, 0), data)
        if len(glyphs) != 3191 or sum(g[0] == 8 for g in glyphs.values()) != 3190:
            raise ValueError("expected 3191 glyphs: 3190 narrow and one wide")
        return (8, 8), 8, glyphs
    except (ValueError, OSError) as error:
        raise ValueError(f"{path}: {error}") from error


def generate(paths, output):
    out = ["/* Generated from the licensed conformance fonts; do not edit. */", '#include "pc_text.h"', ""]
    table = []
    sizes = []
    for n, path in enumerate(paths, start=1):
        parser = parse_unifont if n == 3 else parse_unscii if n == 4 else parse
        (width, height), ascent, glyphs = parser(path)
        bitmap = bytearray()
        entries = []
        for code in sorted(glyphs):
            advance, (w, h, x_off, y_off), data = glyphs[code]
            # Unifont's fixed metrics need only offset and width, not a sparse glyph structure.
            if n == 3:
                entries.append(f"    {(len(bitmap) << 1) | (w == 16)}U,")
            else:
                entries.append(f"    {{{code}U, {len(bitmap)}U, {advance}, {w}, {h}, {x_off}, {y_off}}},")
            bitmap += data
        size = len(bitmap) + len(entries) * (4 if n == 3 else 16)
        if n == 3 and size > 2000000:
            raise ValueError(f"{path}: font 3 tables exceed 2000000 bytes")
        sizes.append(size)
        out.append(f"static const uint8_t k_bitmap_{n}[] = {{")
        out += ["    " + "".join(f"{b}," for b in bitmap[i:i + 24]) for i in range(0, len(bitmap), 24)]
        entry_type = "uint32_t" if n == 3 else "pc_glyph_t"
        out += ["};", "", f"static const {entry_type} k_glyphs_{n}[] = {{", *entries, "};", ""]
        glyph_ptr = "NULL" if n == 3 else f"k_glyphs_{n}"
        index_ptr = f"k_glyphs_{n}" if n == 3 else "NULL"
        table.append(f"    {{{glyph_ptr}, {len(entries)}U, k_bitmap_{n}, {height}, {width}, {ascent}, {index_ptr}}},")
    out += ["const pc_font_t pc_fonts[4] = {", *table, "};", ""]
    with open(output, "w", encoding="utf-8") as handle:
        handle.write("\n".join(out))
    return sizes


def main():
    if len(sys.argv) != 6:
        sys.exit(__doc__)
    try:
        generate(sys.argv[1:5], sys.argv[5])
    except (ValueError, OSError) as error:
        sys.exit(str(error))


if __name__ == "__main__":
    main()
