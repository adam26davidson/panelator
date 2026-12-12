// The pixel model behind the clock's design stories (spec 216 section 7). Not a story file.
//
// It follows the ABI's drawing and composition rules (docs/widget-abi.md) closely enough that a
// story's frame can be laid beside a golden frame: a draw call sets pixels, nothing blends inside a
// layer, composition is the integer formula. `choose` is AC-3's rule, which the spec owns; `place`,
// `COLOR` and `drawClock` are the design, flow.md lists the same values and the implementation takes
// them. Where this file and docs/widget-abi.md differ on a pixel, the document wins.
//
// The glyph tables are a subset (the characters the clock draws) of Spleen 5x8 and Spleen 8x16,
// release 2.3.0, https://github.com/fcambus/spleen, each row of a glyph's BDF bitmap as two hex
// digits, copied from sdk/conformance/fonts/:
//
//   Copyright (c) 2018-2026, Frederic Cambus
//   All rights reserved.
//
//   Redistribution and use in source and binary forms, with or without
//   modification, are permitted provided that the following conditions are met:
//
//     * Redistributions of source code must retain the above copyright
//       notice, this list of conditions and the following disclaimer.
//
//     * Redistributions in binary form must reproduce the above copyright
//       notice, this list of conditions and the following disclaimer in the
//       documentation and/or other materials provided with the distribution.
//
//   THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
//   AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
//   IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
//   ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS
//   BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
//   CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
//   SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
//   INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
//   CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
//   ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE
//   POSSIBILITY OF SUCH DAMAGE.

/* ------------------------------------------------------------------ fonts */

export interface Font {
  id: 1 | 2;
  name: string;
  /** Cell width (the advance of every glyph) and cell height. */
  w: number;
  h: number;
  glyphs: Record<string, string>;
}

/** Font 1 of the ABI: Spleen 5x8. Every glyph here leaves column 4 of its cell empty; digits ink rows 1 to 6. */
export const FONT1: Font = {
  id: 1,
  name: "Spleen 5x8",
  w: 5,
  h: 8,
  glyphs: {
    " ": "0000000000000000",
    "-": "00000000F0000000",
    ".": "0000000000002000",
    "/": "1010202040408080",
    "0": "006090B0D0906000",
    "1": "0020602020207000",
    "2": "006090106080F000",
    "3": "0060902010906000",
    "4": "0080A0A0F0202000",
    "5": "00F080E01010E000",
    "6": "006080E090906000",
    "7": "00F0901020404000",
    "8": "0060906090906000",
    "9": "0060909070106000",
    ":": "0000002000002000",
    A: "00609090F0909000",
    M: "0090F0F090909000",
    P: "00E09090E0808000",
  },
};

/** Font 2 of the ABI: Spleen 8x16. Every glyph here leaves column 7 of its cell empty and inks rows 2 to 11. */
export const FONT2: Font = {
  id: 2,
  name: "Spleen 8x16",
  w: 8,
  h: 16,
  glyphs: {
    " ": "00000000000000000000000000000000",
    "0": "00007CC6C6CEDEF6E6C6C67C00000000",
    "1": "00001838785818181818187E00000000",
    "2": "00007CC606060C183060C6FE00000000",
    "3": "00007CC606063C060606C67C00000000",
    "4": "0000C0C0CCCCCCCCFE0C0C0C00000000",
    "5": "0000FEC6C0C0FC060606C67C00000000",
    "6": "00007CC6C0C0FCC6C6C6C67C00000000",
    "7": "0000FEC606060C183030303000000000",
    "8": "00007CC6C6C67CC6C6C6C67C00000000",
    "9": "00007CC6C6C6C67E0606C67C00000000",
    ":": "00000000001818000000181800000000",
    A: "00007CC6C6C6FEC6C6C6C6C600000000",
    M: "0000C6EEFED6C6C6C6C6C6C600000000",
    P: "0000FCC6C6C6FCC0C0C0C0C000000000",
  },
};

/* ------------------------------------------------------------------ layers and draw calls */

/** A placement's layer: one 0xRRGGBBAA value per LED, all 0x00000000 at the start. */
export interface Layer {
  w: number;
  h: number;
  px: Uint32Array;
}

export function newLayer(w: number, h: number): Layer {
  return { w, h, px: new Uint32Array(w * h) };
}

function set(l: Layer, x: number, y: number, color: number): void {
  if (x >= 0 && y >= 0 && x < l.w && y < l.h) l.px[y * l.w + x] = color >>> 0;
}

export function drawFill(l: Layer, color: number): void {
  l.px.fill(color >>> 0);
}

/** draw_rect, filled: the w by h pixels from (x, y), clipped. Nothing when w or h is 0 or less. */
export function fillRect(l: Layer, x: number, y: number, w: number, h: number, color: number): void {
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) set(l, x + i, y + j, color);
}

/** draw_text: sets only the pixels the glyphs have set; (x, y) is the first cell's top-left. */
export function drawText(l: Layer, font: Font, x: number, y: number, s: string, color: number): void {
  let pen = x;
  for (const ch of s) {
    const hex = font.glyphs[ch];
    if (hex)
      for (let j = 0; j < font.h; j++) {
        const bits = Number.parseInt(hex.slice(j * 2, j * 2 + 2), 16);
        for (let i = 0; i < font.w; i++) if (bits & (0x80 >> i)) set(l, pen + i, y + j, color);
      }
    pen += font.w;
  }
}

/* ------------------------------------------------------------------ composition */

/** A composed frame: RGB, 8 bits a channel, rows top to bottom. */
export interface Frame {
  w: number;
  h: number;
  rgb: Uint8Array;
}

export function blackFrame(w: number, h: number): Frame {
  return { w, h, rgb: new Uint8Array(w * h * 3) };
}

/**
 * The busy image the over-an-image views use: the pattern of spec 107's `spike-image` asset at any
 * size. R rises with x, G with y, B is a checkerboard of 8-pixel squares; every pixel is opaque.
 */
export function busyFrame(w: number, h: number): Frame {
  const f = blackFrame(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 3;
      f.rgb[o] = Math.trunc((x * 255) / (w - 1));
      f.rgb[o + 1] = Math.trunc((y * 255) / (h - 1));
      f.rgb[o + 2] = (Math.trunc(x / 8) + Math.trunc(y / 8)) % 2 === 0 ? 255 : 0;
    }
  return f;
}

/** Composes the layer onto the frame at (x, y) with opacity 255: the ABI's integer blend. */
export function composeOnto(frame: Frame, l: Layer, x: number, y: number): Frame {
  const rgb = frame.rgb.slice();
  for (let j = 0; j < l.h; j++)
    for (let i = 0; i < l.w; i++) {
      const fx = x + i;
      const fy = y + j;
      if (fx < 0 || fy < 0 || fx >= frame.w || fy >= frame.h) continue;
      const c = l.px[j * l.w + i];
      const a = c & 0xff;
      const o = (fy * frame.w + fx) * 3;
      for (let k = 0; k < 3; k++) {
        const s = (c >>> (24 - 8 * k)) & 0xff;
        rgb[o + k] = Math.trunc((s * a + rgb[o + k] * (255 - a) + 127) / 255);
      }
    }
  return { w: frame.w, h: frame.h, rgb };
}

/* ------------------------------------------------------------------ the config and the texts (AC-1, AC-2) */

export interface Settings {
  hourFormat: "24h" | "12h";
  showSeconds: boolean;
  showDate: boolean;
  dateFormat: "iso" | "dmy" | "mdy";
}

export const DEFAULTS: Settings = { hourFormat: "24h", showSeconds: true, showDate: true, dateFormat: "iso" };

/** What AC-3 chooses: the time's font and the parts shown. */
export interface Content {
  font: Font;
  seconds: boolean;
  /** The ` AM` or ` PM` marker; always false in 24-hour time. */
  marker: boolean;
  date: boolean;
}

const two = (n: number) => String(n).padStart(2, "0");

/** AC-2's time text for a content. */
export function timeText(unixMs: number, offsetS: number, s: Settings, c: Content): string {
  const d = new Date(unixMs + offsetS * 1000);
  const h = d.getUTCHours();
  const tail = `:${two(d.getUTCMinutes())}${c.seconds ? `:${two(d.getUTCSeconds())}` : ""}`;
  if (s.hourFormat === "24h") return `${two(h)}${tail}`;
  return `${String(h % 12 === 0 ? 12 : h % 12).padStart(2, " ")}${tail}${c.marker ? (h < 12 ? " AM" : " PM") : ""}`;
}

/** AC-2's date text: always ten characters. */
export function dateText(unixMs: number, offsetS: number, s: Settings): string {
  const d = new Date(unixMs + offsetS * 1000);
  const y = String(d.getUTCFullYear()).padStart(4, "0");
  const m = two(d.getUTCMonth() + 1);
  const day = two(d.getUTCDate());
  if (s.dateFormat === "dmy") return `${day}.${m}.${y}`;
  if (s.dateFormat === "mdy") return `${m}/${day}/${y}`;
  return `${y}-${m}-${day}`;
}

/** The number of characters of the time text: it does not change with the instant. */
export function timeChars(c: Content): number {
  return 5 + (c.seconds ? 3 : 0) + (c.marker ? 3 : 0);
}

/* ------------------------------------------------------------------ AC-3: what is drawn at a size */

const DATE_W = 50;
const DATE_H = 8;

function fits(c: Content, w: number, h: number): boolean {
  return (
    w >= timeChars(c) * c.font.w && (!c.date || w >= DATE_W) && h >= c.font.h + (c.date ? DATE_H : 0)
  );
}

/** AC-3: the first of the four contents, each in font 2 and then font 1, that fits; else content 4 in font 1. */
export function choose(s: Settings, w: number, h: number): Content {
  const marker = s.hourFormat === "12h";
  const parts = [
    { seconds: s.showSeconds, marker, date: s.showDate },
    { seconds: s.showSeconds, marker, date: false },
    { seconds: false, marker, date: false },
    { seconds: false, marker: false, date: false },
  ];
  for (const p of parts)
    for (const font of [FONT2, FONT1]) {
      const c = { font, ...p };
      if (fits(c, w, h)) return c;
    }
  return { font: FONT1, seconds: false, marker: false, date: false };
}

/* ------------------------------------------------------------------ the design: colours */

/** Every colour the clock uses, as 0xRRGGBBAA. */
export const COLOR = {
  /** Every pixel of the layer outside the ground. */
  transparent: 0x00000000,
  /** The ground under the block. */
  black: 0x000000ff,
  /** The time. */
  white: 0xffffffff,
  /** The date. */
  amber: 0xffb000ff,
} as const;

export function hex(color: number): string {
  return `0x${(color >>> 0).toString(16).toUpperCase().padStart(8, "0")}`;
}

/* ------------------------------------------------------------------ the design: where the block sits */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The placement of a content in a layer, in layer pixels. */
export interface Placed {
  /** The block: the cells of the time line and, when shown, the date line, with the gap between them. */
  block: Rect;
  /** Blank rows between the time's cells and the date's cells. */
  gap: number;
  /** The first cell's top-left of each text. */
  time: { x: number; y: number; w: number };
  date: { x: number; y: number; w: number } | null;
  /** The ground as it is passed to draw_rect; the host clips it to the layer. */
  ground: Rect;
}

/** Integer division towards zero, as Rust's `/` on i32. */
const div = (a: number, b: number) => Math.trunc(a / b);

/** The whole placement rule of the design. flow.md states it in words. */
export function place(c: Content, w: number, h: number): Placed {
  const timeW = timeChars(c) * c.font.w;
  // The gap: none under font 2, whose cells already end in four empty rows; under a font 1 time, up to
  // two rows when the layer is higher than the two lines.
  const gap = c.date && c.font.id === 1 ? Math.max(0, Math.min(2, h - (c.font.h + DATE_H))) : 0;
  const bw = c.date ? Math.max(timeW, DATE_W) : timeW;
  const bh = c.font.h + (c.date ? gap + DATE_H : 0);
  // Spare width: half each side, the odd pixel to the left (every glyph's last column is empty, so this
  // centres the ink). Spare height: half each side, the odd row below. Never negative: a layer too small
  // for the block shows its top-left corner.
  const bx = Math.max(0, div(w - bw + 1, 2));
  const by = Math.max(0, div(h - bh, 2));
  const line = (lw: number) => bx + div(bw - lw + 1, 2);
  return {
    block: { x: bx, y: by, w: bw, h: bh },
    gap,
    time: { x: line(timeW), y: by, w: timeW },
    date: c.date ? { x: line(DATE_W), y: by + c.font.h + gap, w: DATE_W } : null,
    // One pixel of black on every side of the ink: the empty last column is the right-hand one.
    ground: { x: bx - 1, y: by - 1, w: bw + 1, h: bh + 2 },
  };
}

/** One draw of the clock (AC-8): four draw calls, two of them draw_text, in this order. */
export function drawClock(l: Layer, s: Settings, unixMs: number, offsetS: number): { content: Content; placed: Placed } {
  const content = choose(s, l.w, l.h);
  const placed = place(content, l.w, l.h);
  const g = placed.ground;
  drawFill(l, COLOR.transparent);
  fillRect(l, g.x, g.y, g.w, g.h, COLOR.black);
  drawText(l, content.font, placed.time.x, placed.time.y, timeText(unixMs, offsetS, s, content), COLOR.white);
  if (placed.date)
    drawText(l, FONT1, placed.date.x, placed.date.y, dateText(unixMs, offsetS, s), COLOR.amber);
  return { content, placed };
}

/** The part of a rectangle inside a w by h layer. */
export function clip(r: Rect, w: number, h: number): Rect {
  const x0 = Math.max(0, r.x);
  const y0 = Math.max(0, r.y);
  return { x: x0, y: y0, w: Math.min(w, r.x + r.w) - x0, h: Math.min(h, r.y + r.h) - y0 };
}

/* ------------------------------------------------------------------ the scenes' instant */

/** Tick 0 of the scenes `clock-default`, `clock-minimum` and `clock-formats` (AC-12): 23:59:58 on 2026-12-31 at UTC+1. */
export const SCENE = { startUnixMs: 1798757998000, utcOffsetS: 3600 } as const;
