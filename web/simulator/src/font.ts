import { SimulatorError } from "./errors.ts";

interface Glyph {
  /** DWIDTH x. */
  advance: number;
  bbxW: number;
  bbxH: number;
  bbxX: number;
  bbxY: number;
  /** One byte array per row, most significant bit first. */
  rows: Uint8Array[];
}

export interface Font {
  /** FONTBOUNDINGBOX width: the advance of a missing glyph. */
  cellWidth: number;
  /** FONTBOUNDINGBOX height: the cell height. */
  cellHeight: number;
  ascent: number;
  glyphs: ReadonlyMap<number, Glyph>;
}

/** Parses a BDF file (ENCODING, DWIDTH, BBX, BITMAP, FONT_ASCENT, FONTBOUNDINGBOX); the engine holds no font data. */
export function parseFont(bdf: string): Font {
  const glyphs = new Map<number, Glyph>();
  let cell: [number, number] | undefined;
  let ascent: number | undefined;
  let encoding = -1;
  let advance = 0;
  let bbx: number[] = [0, 0, 0, 0];
  let rows: Uint8Array[] | undefined;
  for (const raw of bdf.split(/\r?\n/)) {
    const line = raw.trim();
    if (rows) {
      if (line === "ENDCHAR") {
        if (encoding >= 0) {
          glyphs.set(encoding, {
            advance,
            bbxW: bbx[0] as number,
            bbxH: bbx[1] as number,
            bbxX: bbx[2] as number,
            bbxY: bbx[3] as number,
            rows,
          });
        }
        rows = undefined;
      } else if (line !== "") {
        const row = new Uint8Array(line.length / 2);
        for (let i = 0; i < row.length; i++) row[i] = Number.parseInt(line.slice(i * 2, i * 2 + 2), 16);
        rows.push(row);
      }
      continue;
    }
    const [key, ...rest] = line.split(/\s+/);
    const nums = rest.map(Number);
    if (key === "FONTBOUNDINGBOX") cell = [nums[0] as number, nums[1] as number];
    else if (key === "FONT_ASCENT") ascent = nums[0];
    else if (key === "STARTCHAR") encoding = -1;
    else if (key === "ENCODING") encoding = nums[0] as number;
    else if (key === "DWIDTH") advance = nums[0] as number;
    else if (key === "BBX") bbx = nums;
    else if (key === "BITMAP") rows = [];
  }
  if (!cell || ascent === undefined || Number.isNaN(ascent))
    throw new SimulatorError("font: the BDF has no FONTBOUNDINGBOX or FONT_ASCENT", { rule: "font" });
  return { cellWidth: cell[0], cellHeight: cell[1], ascent, glyphs };
}

/** Parses the Unscii-8 `.hex` file of the document's "Font 4": `<code point>:<bits>`, 8 rows, 8 or 16 wide. */
export function parseHexFont(text: string): Font {
  const glyphs = new Map<number, Glyph>();
  const lines = text.split(/\r?\n/);
  for (const [n, raw] of lines.entries()) {
    const line = raw.trim();
    if (line === "") continue;
    const m = /^([0-9A-Fa-f]{1,6}):([0-9A-Fa-f]{16}|[0-9A-Fa-f]{32})$/.exec(line);
    if (!m) throw new SimulatorError(`font: line ${n + 1} is not <code point>:<16 or 32 hex digits>`, { rule: "font" });
    const bits = m[2] as string;
    const bytesPerRow = bits.length / 16;
    const rows: Uint8Array[] = [];
    for (let r = 0; r < 8; r++) {
      const row = new Uint8Array(bytesPerRow);
      for (let b = 0; b < bytesPerRow; b++)
        row[b] = Number.parseInt(bits.slice((r * bytesPerRow + b) * 2, (r * bytesPerRow + b) * 2 + 2), 16);
      rows.push(row);
    }
    const width = bytesPerRow * 8;
    glyphs.set(Number.parseInt(m[1] as string, 16), { advance: width, bbxW: width, bbxH: 8, bbxX: 0, bbxY: 0, rows });
  }
  return { cellWidth: 8, cellHeight: 8, ascent: 8, glyphs };
}

/** The text of a font file's bytes: gzip (it starts `0x1f 0x8b`) is gunzipped first, any others are decoded as they are. */
export async function fontText(bytes: Uint8Array): Promise<string> {
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    const body = new Response(bytes as BodyInit).body as ReadableStream;
    const stream = body.pipeThrough(new DecompressionStream("gzip") as ReadableWritablePair);
    return new TextDecoder().decode(await new Response(stream).arrayBuffer());
  }
  return new TextDecoder().decode(bytes);
}
