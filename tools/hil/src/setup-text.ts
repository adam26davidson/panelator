// The text of a setup screen, read off a frame and drawn for comparison (spec 246 AC-4 c, AC-8): spec 235 AC-11 draws
// the claim code in Spleen 8x16, white on black, centred on the panel.
import { readFileSync } from "node:fs";
import type { Frame } from "./png.ts";

export const CELL_W = 8;
export const CELL_H = 16;
const FONT = new URL("../../../sdk/conformance/fonts/spleen-8x16.bdf", import.meta.url);

/** A glyph as 16 rows of 8 bits, the top row first. */
export type Glyph = readonly number[];

/** The printable ASCII glyphs of a BDF file, by character. */
export function parseBdf(text: string): Map<string, Glyph> {
  const glyphs = new Map<string, Glyph>();
  let ascent = 12;
  const box = /^FONTBOUNDINGBOX (\d+) (\d+) (-?\d+) (-?\d+)/m.exec(text);
  if (box) ascent = Number(box[2]) + Number(box[4]);
  for (const block of text.split("STARTCHAR").slice(1)) {
    const code = /^ENCODING (\d+)/m.exec(block);
    const bbx = /^BBX (\d+) (\d+) (-?\d+) (-?\d+)/m.exec(block);
    const bitmap = /BITMAP\n([\s\S]*?)ENDCHAR/.exec(block);
    if (!code || !bbx || !bitmap) continue;
    const c = Number(code[1]);
    if (c < 0x20 || c > 0x7e) continue;
    const [h, yoff] = [Number(bbx[2]), Number(bbx[4])];
    const rows = bitmap[1]!.split("\n").filter((l) => l.trim() !== "").map((l) => parseInt(l.trim().padEnd(2, "0").slice(0, 2), 16));
    const cell = new Array<number>(CELL_H).fill(0);
    const top = ascent - (yoff + h);
    rows.forEach((r, i) => {
      if (top + i >= 0 && top + i < CELL_H) cell[top + i] = r;
    });
    glyphs.set(String.fromCharCode(c), cell);
  }
  return glyphs;
}

let font: Map<string, Glyph> | undefined;
export const spleen = (): Map<string, Glyph> => (font ??= parseBdf(readFileSync(FONT, "utf8")));

const origin = (frame: Frame, length: number): { x0: number; y0: number } => ({
  x0: Math.floor((frame.width - length * CELL_W) / 2),
  y0: Math.floor((frame.height - CELL_H) / 2),
});

/** The frame spec 235 AC-11 draws for `text` on a panel: white Spleen 8x16 on black, centred. */
export function drawSetupText(text: string, width: number, height: number, glyphs = spleen()): Frame {
  const frame: Frame = { width, height, data: new Uint8Array(width * height * 3) };
  const { x0, y0 } = origin(frame, text.length);
  [...text].forEach((ch, n) => {
    const glyph = glyphs.get(ch);
    if (!glyph) throw new Error(`the font has no glyph for ${JSON.stringify(ch)}`);
    glyph.forEach((row, y) => {
      for (let x = 0; x < CELL_W; x++) {
        if (row & (0x80 >> x)) frame.data.fill(255, ((y0 + y) * width + x0 + n * CELL_W + x) * 3, ((y0 + y) * width + x0 + n * CELL_W + x) * 3 + 3);
      }
    });
  });
  return frame;
}

export class TextError extends Error {}

const lit = (f: Frame, x: number, y: number): boolean | null => {
  const i = (y * f.width + x) * 3;
  const [r, g, b] = [f.data[i]!, f.data[i + 1]!, f.data[i + 2]!];
  if (r === 255 && g === 255 && b === 255) return true;
  return r === 0 && g === 0 && b === 0 ? false : null;
};

/** The `length` characters drawn centred in the frame; fails unless each cell matches exactly one glyph and nothing else is lit. */
export function readSetupText(frame: Frame, length: number, glyphs = spleen()): string {
  const { x0, y0 } = origin(frame, length);
  if (x0 < 0 || y0 < 0) throw new TextError(`${length} characters do not fit a ${frame.width}x${frame.height} frame`);
  for (let y = 0; y < frame.height; y++) {
    for (let x = 0; x < frame.width; x++) {
      const inside = y >= y0 && y < y0 + CELL_H && x >= x0 && x < x0 + length * CELL_W;
      const state = lit(frame, x, y);
      if (state === null) throw new TextError(`the pixel at ${x},${y} is neither white nor black`);
      if (!inside && state) throw new TextError(`a pixel outside the text is lit at ${x},${y}`);
    }
  }
  let text = "";
  for (let n = 0; n < length; n++) {
    const matches = [...glyphs].filter(([, glyph]) =>
      glyph.every((row, y) => Array.from({ length: CELL_W }, (_, x) => lit(frame, x0 + n * CELL_W + x, y0 + y) === ((row & (0x80 >> x)) !== 0)).every(Boolean)),
    );
    if (matches.length !== 1) throw new TextError(`cell ${n + 1} matches ${matches.length} glyphs, not one`);
    text += matches[0]![0];
  }
  return text;
}
