// The pixel model behind the image widget's design stories (spec 384 section 7). Not a story file.
//
// The layer, the frame, the busy image and the composition are spec 216's raw-pixel model
// (../../216-first-builtin-widget/design/clock-pixels.ts), imported and not copied. This file adds the
// three draw calls that model lacks (docs/widget-abi.md, "The layer and the drawing rules" and
// "Assets"), the four pictures of AC-8, and the design itself: `COLOR` and `noImage`, the rule for the
// no-image state. flow.md lists the same values and the implementation takes them. Where this file
// and docs/widget-abi.md differ on a pixel, the document wins.
import { type Layer, drawFill, fillRect } from "../../216-first-builtin-widget/design/clock-pixels.ts";

/* ------------------------------------------------------------------ draw calls */

function set(l: Layer, x: number, y: number, color: number): void {
  if (x >= 0 && y >= 0 && x < l.w && y < l.h) l.px[y * l.w + x] = color >>> 0;
}

/** draw_line: Bresenham's line as the ABI document writes it, both ends included. */
function drawLine(l: Layer, x0: number, y0: number, x1: number, y1: number, color: number): void {
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  let x = x0;
  let y = y0;
  for (;;) {
    set(l, x, y, color);
    if (x === x1 && y === y1) return;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y += sy;
    }
  }
}

/** draw_rect with `filled` 0: the one-pixel border of the w by h rectangle from (x, y). */
function rectOutline(l: Layer, x: number, y: number, w: number, h: number, color: number): void {
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) if (i === 0 || j === 0 || i === w - 1 || j === h - 1) set(l, x + i, y + j, color);
}

/* ------------------------------------------------------------------ assets (AC-8) */

/** An asset as a host holds it: frames of raw RGB, rows top to bottom, frames one after another. */
export interface Asset {
  /** The name a scene of AC-9 gives it, and the file of AC-8 that holds these bytes. */
  name: string;
  file: string;
  w: number;
  h: number;
  frames: number;
  rgb: Uint8Array;
}

function asset(
  name: string,
  file: string,
  w: number,
  h: number,
  frames: number,
  pixel: (x: number, y: number, f: number) => [number, number, number],
): Asset {
  const rgb = new Uint8Array(w * h * frames * 3);
  let o = 0;
  for (let f = 0; f < frames; f++)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const p = pixel(x, y, f);
        rgb[o++] = p[0];
        rgb[o++] = p[1];
        rgb[o++] = p[2];
      }
  return { name, file, w, h, frames, rgb };
}

const still64 = (x: number, y: number): [number, number, number] => [x * 4, y * 8, 255 - x * 4];

/** AC-8's four files, each computed from its row of the table. */
export const ASSETS = {
  still64: asset("image-still-64x32-contain", "image-still-64x32.rgb", 64, 32, 1, (x, y) => still64(x, y)),
  gif64: asset("image-gif-64x32-cover", "image-gif-64x32.rgb", 64, 32, 3, (x, y, f) => {
    const [r, g, b] = still64(x, y);
    return f === 0 ? [r, g, b] : f === 1 ? [g, b, r] : [b, r, g];
  }),
  still8: asset("image-still-8x8-stretch", "image-still-8x8.rgb", 8, 8, 1, (x, y) => [x * 32, y * 32, 255 - x * 32]),
  gif8: asset("image-gif-8x8-contain", "image-gif-8x8.rgb", 8, 8, 5, (x, y, f) => [
    f * 60,
    255 - f * 60,
    (x + y) * 16,
  ]),
} as const;

/** draw_image: sets the pixels of frame `frame`, each with alpha 255, clipped; 0, or -2 for a frame the asset lacks. */
export function drawImage(l: Layer, a: Asset, frame: number, x: number, y: number): number {
  if (frame < 0 || frame >= a.frames) return -2;
  const base = frame * a.w * a.h * 3;
  for (let j = 0; j < a.h; j++)
    for (let i = 0; i < a.w; i++) {
      const o = base + (j * a.w + i) * 3;
      set(l, x + i, y + j, ((a.rgb[o] << 24) | (a.rgb[o + 1] << 16) | (a.rgb[o + 2] << 8) | 0xff) >>> 0);
    }
  return 0;
}

/* ------------------------------------------------------------------ the design: colours */

/** Every colour the no-image state uses, as 0xRRGGBBAA. They are the clock's four (spec 216). */
export const COLOR = {
  /** Every pixel of the layer outside the ground. */
  transparent: 0x00000000,
  /** The ground under the mark. */
  black: 0x000000ff,
  /** The mark's frame and its peaks. */
  white: 0xffffffff,
  /** The mark's sun. */
  amber: 0xffb000ff,
} as const;

/* ------------------------------------------------------------------ the design: the no-image state */

/** One draw call of the no-image state, with the arguments the widget passes. */
export type Call =
  | { call: "draw_fill"; part: string; color: number }
  | { call: "draw_rect"; part: string; x: number; y: number; w: number; h: number; color: number; filled: 0 | 1 }
  | { call: "draw_line"; part: string; x0: number; y0: number; x1: number; y1: number; color: number }
  | { call: "draw_pixel"; part: string; x: number; y: number; color: number };

/** The two marks: a picture, drawn as a frame, peaks and a sun. Offsets are from the mark's top-left. */
export const MARKS = {
  /** Shown where the layer is at least 18 by 14: the mark with one pixel of ground on every side. */
  large: {
    w: 16,
    h: 12,
    minW: 18,
    minH: 14,
    peaks: [
      [1, 10, 5, 6],
      [5, 6, 8, 9],
      [8, 9, 10, 7],
      [10, 7, 13, 10],
    ],
    sun: { x: 11, y: 2, size: 2 },
  },
  /** Shown in every smaller layer of at least 8 by 8. */
  small: {
    w: 8,
    h: 8,
    minW: 8,
    minH: 8,
    peaks: [
      [1, 6, 3, 4],
      [3, 4, 5, 6],
    ],
    sun: { x: 5, y: 2, size: 1 },
  },
} as const;

export type MarkName = keyof typeof MARKS;

export interface NoImage {
  /** Which mark the layer's size gives, or none: the layer is then wholly transparent. */
  mark: MarkName | null;
  /** The mark's top-left on the layer. */
  mx: number;
  my: number;
  /** The calls, in order: at most eight. */
  calls: Call[];
}

/**
 * The no-image state of a W by H layer. It depends on the size alone. The clear comes first, so every
 * pixel of the layer is set; the ground is passed as written and the host clips it at the layer's edge.
 */
export function noImage(W: number, H: number): NoImage {
  const calls: Call[] = [{ call: "draw_fill", part: "Clear", color: COLOR.transparent }];
  const name: MarkName | null =
    W >= MARKS.large.minW && H >= MARKS.large.minH
      ? "large"
      : W >= MARKS.small.minW && H >= MARKS.small.minH
        ? "small"
        : null;
  if (name === null) return { mark: null, mx: 0, my: 0, calls };
  const m = MARKS[name];
  const mx = Math.floor((W - m.w) / 2);
  const my = Math.floor((H - m.h) / 2);
  calls.push({
    call: "draw_rect",
    part: "Ground",
    x: mx - 1,
    y: my - 1,
    w: m.w + 2,
    h: m.h + 2,
    color: COLOR.black,
    filled: 1,
  });
  calls.push({ call: "draw_rect", part: "Frame", x: mx, y: my, w: m.w, h: m.h, color: COLOR.white, filled: 0 });
  m.peaks.forEach(([x0, y0, x1, y1], i) => {
    calls.push({
      call: "draw_line",
      part: `Peak line ${i + 1}`,
      x0: mx + x0,
      y0: my + y0,
      x1: mx + x1,
      y1: my + y1,
      color: COLOR.white,
    });
  });
  calls.push(
    m.sun.size === 1
      ? { call: "draw_pixel", part: "Sun", x: mx + m.sun.x, y: my + m.sun.y, color: COLOR.amber }
      : {
          call: "draw_rect",
          part: "Sun",
          x: mx + m.sun.x,
          y: my + m.sun.y,
          w: m.sun.size,
          h: m.sun.size,
          color: COLOR.amber,
          filled: 1,
        },
  );
  return { mark: name, mx, my, calls };
}

/** Makes the calls on the layer, as a host would. */
export function run(l: Layer, calls: Call[]): void {
  for (const c of calls) {
    if (c.call === "draw_fill") drawFill(l, c.color);
    else if (c.call === "draw_pixel") set(l, c.x, c.y, c.color);
    else if (c.call === "draw_line") drawLine(l, c.x0, c.y0, c.x1, c.y1, c.color);
    else if (c.filled) fillRect(l, c.x, c.y, c.w, c.h, c.color);
    else rectOutline(l, c.x, c.y, c.w, c.h, c.color);
  }
}

/** A call's arguments as the ABI lists them, the colour left to the table's own column. */
export function args(c: Call): string {
  if (c.call === "draw_fill") return "the whole layer";
  if (c.call === "draw_pixel") return `x ${c.x}, y ${c.y}`;
  if (c.call === "draw_line") return `(${c.x0}, ${c.y0}) to (${c.x1}, ${c.y1})`;
  return `x ${c.x}, y ${c.y}, ${c.w} × ${c.h}, ${c.filled ? "filled" : "outline"}`;
}
