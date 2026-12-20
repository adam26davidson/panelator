// The pixel model behind the spec 347 design stories. Not a story file.
//
// It follows the drawing rules of docs/widget-abi.md and spec 347's AC-4 to AC-7 (the content, the
// scroll, the fade and the composition) closely enough that a story's frame can be laid beside the
// golden frame of the same scene and tick. The scenes, configs, positions and colours below are the
// design; flow.md lists the same values and the implementation takes them from there. Where this file
// and docs/widget-abi.md differ on a pixel, the document wins.

import { type Glyph, SPLEEN16, UNIFONT, UNSCII8 } from "./conf-glyphs.ts";

/* ------------------------------------------------------------------ fonts */

export interface Font {
  id: number;
  name: string;
  /** Cell height. */
  h: number;
  /** The advance of a code point with no glyph. */
  missing: number;
  glyphs: Record<string, Glyph>;
}

export const SPLEEN_8X16: Font = { id: 2, name: "Spleen 8x16", h: 16, missing: 8, glyphs: SPLEEN16 };
export const UNIFONT_FONT: Font = { id: 3, name: "Unifont", h: 16, missing: 16, glyphs: UNIFONT };
export const UNSCII_8: Font = { id: 4, name: "Unscii-8", h: 8, missing: 8, glyphs: UNSCII8 };

export const FONTS: Record<number, Font> = { 2: SPLEEN_8X16, 3: UNIFONT_FONT, 4: UNSCII_8 };

/** One code point is one glyph in its own cell: no shaping (spec 347 section 2). */
export function textWidth(font: Font, s: string): number {
  let w = 0;
  for (const ch of s) w += font.glyphs[ch]?.w ?? font.missing;
  return w;
}

/** Glyphs drawn and their cell pixels (width times height, summed), as AC-13's `cost` counts them. */
export function textCells(font: Font, s: string): { glyphs: number; cells: number } {
  let glyphs = 0;
  let cells = 0;
  for (const ch of s) {
    const g = font.glyphs[ch];
    if (g) {
      glyphs++;
      cells += g.w * font.h;
    }
  }
  return { glyphs, cells };
}

/* ------------------------------------------------------------------ a layer and its content (AC-4) */

/** One axis of the scroll (AC-5): speed v, position P at tick T. */
interface Axis {
  v: number;
  p: number;
  t: number;
}

export interface Layer {
  /** The layer's size: the placement's. */
  w: number;
  h: number;
  /** The content: what draw calls write. At first as large as the layer. */
  cw: number;
  ch: number;
  px: Uint32Array;
  x: Axis;
  y: Axis;
  fade: { from: number; level: number; ticks: number; t: number; called: boolean };
}

export function newLayer(w: number, h: number): Layer {
  return {
    w,
    h,
    cw: w,
    ch: h,
    px: new Uint32Array(w * h),
    x: { v: 0, p: 0, t: 0 },
    y: { v: 0, p: 0, t: 0 },
    fade: { from: 255, level: 255, ticks: 0, t: 0, called: false },
  };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.trunc(v)));
const mod = (a: number, n: number) => ((a % n) + n) % n;

/** AC-4: returns 0 and a cleared content at (0, 0) with speed (0, 0), or -1 and no change. */
export function layerContent(l: Layer, w: number, h: number, tick: number): number {
  const ok = w >= l.w && h >= l.h && w <= 4096 && h <= 4096 && w * h <= Math.max(32768, l.w * l.h);
  if (!ok) return -1;
  l.cw = w;
  l.ch = h;
  l.px = new Uint32Array(w * h);
  l.x = { v: 0, p: 0, t: tick };
  l.y = { v: 0, p: 0, t: tick };
  return 0;
}

function axisAt(a: Axis, c: number, tick: number): number {
  const n = Math.trunc((Math.abs(a.v) * (tick - a.t)) / 60);
  return mod(a.p + Math.sign(a.v) * n, c);
}

/** The content's position (px, py) at a tick (AC-5). */
export function positionAt(l: Layer, tick: number): { px: number; py: number } {
  return { px: axisAt(l.x, l.cw, tick), py: axisAt(l.y, l.ch, tick) };
}

/** AC-5: each axis on its own; a call with the speed already in force on an axis leaves that axis alone. */
export function layerScroll(l: Layer, vx: number, vy: number, tick: number): void {
  const set = (a: Axis, c: number, v: number): Axis => {
    const s = clamp(v, -4096, 4096);
    return s === a.v ? a : { v: s, p: axisAt(a, c, tick), t: tick };
  };
  l.x = set(l.x, l.cw, vx);
  l.y = set(l.y, l.ch, vy);
}

/** The layer's level at a tick (AC-6). Division truncates toward zero, as 64-bit integers do. */
export function levelAt(l: Layer, tick: number): number {
  const f = l.fade;
  const k = tick - f.t;
  if (f.ticks <= 0 || k >= f.ticks) return f.level;
  return f.from + Math.trunc(((f.level - f.from) * k) / f.ticks);
}

/** AC-6: a call with the same clamped level and the same ticks as the last one changes nothing. */
export function layerFade(l: Layer, level: number, ticks: number, tick: number): void {
  const lv = clamp(level, 0, 255);
  if (l.fade.called && lv === l.fade.level && ticks === l.fade.ticks) return;
  l.fade = { from: levelAt(l, tick), level: lv, ticks, t: tick, called: true };
}

/* ------------------------------------------------------------------ draw calls: they write the content */

function set(l: Layer, x: number, y: number, color: number): void {
  if (x >= 0 && y >= 0 && x < l.cw && y < l.ch) l.px[y * l.cw + x] = color >>> 0;
}

export function drawFill(l: Layer, color: number): void {
  l.px.fill(color >>> 0);
}

/** A vertical or horizontal line is all these stories draw: both ends included. */
export function drawLine(l: Layer, x0: number, y0: number, x1: number, y1: number, color: number): void {
  for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++)
    for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) set(l, x, y, color);
}

/** The outline: the pixels of the w by h rectangle from (x, y) on its edge. */
export function drawRectOutline(l: Layer, x: number, y: number, w: number, h: number, color: number): void {
  if (w <= 0 || h <= 0) return;
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) if (j === 0 || j === h - 1 || i === 0 || i === w - 1) set(l, x + i, y + j, color);
}

/** Sets only the glyphs' set pixels; (x, y) is the first cell's top-left. Returns the advance. */
export function drawText(l: Layer, font: Font, x: number, y: number, s: string, color: number): number {
  let pen = x;
  for (const ch of s) {
    const g = font.glyphs[ch];
    if (g) {
      const digits = g.w / 4;
      const rows = g.rows.length / digits;
      for (let j = 0; j < rows; j++) {
        const bits = Number.parseInt(g.rows.slice(j * digits, (j + 1) * digits), 16);
        for (let i = 0; i < g.w; i++) if (bits & (1 << (g.w - 1 - i))) set(l, pen + i, y + j, color);
      }
      pen += g.w;
    } else pen += font.missing;
  }
  return pen - x;
}

/** assets/spike-image.rgb of spec 107 AC-12: 128 by 64, R by x, G by y, B a checkerboard of 8-pixel squares. */
function spikeImagePixel(x: number, y: number): number {
  const r = Math.trunc((x * 255) / 127);
  const g = Math.trunc((y * 255) / 63);
  const b = (Math.trunc(x / 8) + Math.trunc(y / 8)) % 2 === 0 ? 255 : 0;
  return ((r << 24) | (g << 16) | (b << 8) | 0xff) >>> 0;
}

/** spike-image's update (spec 107): two blits at x = -o and x = W - o, o = (tick / 2) % W. */
function updateSpikeImage(l: Layer, tick: number): void {
  const o = Math.trunc(tick / 2) % l.w;
  for (const bx of [-o, l.w - o])
    for (let y = 0; y < 64; y++) for (let x = 0; x < 128; x++) set(l, bx + x, y, spikeImagePixel(x, y));
}

/* ------------------------------------------------------------------ the design: colours */

export const COLOR = {
  transparent: 0x00000000,
  white: 0xffffffff,
  amber: 0xffb000ff,
  cyan: 0x4fd8ffff,
  navy: 0x0b1f3aff,
} as const;

export function hex(color: number): string {
  return `0x${(color >>> 0).toString(16).toUpperCase().padStart(8, "0")}`;
}

/* ------------------------------------------------------------------ the design: conf-text */

/** conf-text, rate 0: its one update (tick 0) draws the text, then the advance marker. */
export const CONF_TEXT = {
  rate: 0,
  text: { x: 0, y: 0, color: COLOR.white },
  /** A one-pixel vertical line, the font's height, in the column of the returned advance. */
  marker: { color: COLOR.amber },
} as const;

export interface TextConfig {
  text: string;
  font: number;
}

function confTextUpdate(l: Layer, c: TextConfig): void {
  const font = FONTS[c.font];
  if (!font) return;
  const adv = drawText(l, font, CONF_TEXT.text.x, CONF_TEXT.text.y, c.text, CONF_TEXT.text.color);
  drawLine(l, adv, 0, adv, font.h - 1, CONF_TEXT.marker.color);
}

/* ------------------------------------------------------------------ the design: conf-motion */

/** conf-motion, rate 1. Everything is drawn once, in pn_init; the update at tick 60 only asks again. */
export const CONF_MOTION = {
  rate: 1,
  background: COLOR.navy,
  text: { font: UNIFONT_FONT, x: 4, y: 1, color: COLOR.white },
  border: { color: COLOR.cyan },
} as const;

export interface MotionConfig {
  text: string;
  /** [width, height] for layer_content; the layer's own size when absent. */
  content?: [number, number];
  scroll?: [number, number];
  /** layer_fade calls, in order. */
  fade?: [number, number][];
  scroll_at_60?: [number, number];
  fade_at_60?: [number, number][];
}

function confMotionInit(l: Layer, c: MotionConfig): void {
  const [cw, ch] = c.content ?? [l.w, l.h];
  layerContent(l, cw, ch, 0);
  drawFill(l, CONF_MOTION.background);
  const t = CONF_MOTION.text;
  drawText(l, t.font, t.x, t.y, c.text, t.color);
  drawRectOutline(l, 0, 0, l.cw, l.ch, CONF_MOTION.border.color);
  if (c.scroll) layerScroll(l, c.scroll[0], c.scroll[1], 0);
  for (const [level, ticks] of c.fade ?? []) layerFade(l, level, ticks, 0);
}

function confMotionUpdate(l: Layer, c: MotionConfig, tick: number): void {
  if (tick !== 60) return;
  if (c.scroll_at_60) layerScroll(l, c.scroll_at_60[0], c.scroll_at_60[1], tick);
  for (const [level, ticks] of c.fade_at_60 ?? []) layerFade(l, level, ticks, tick);
}

/* ------------------------------------------------------------------ the design: the three scenes */

export type Placement =
  | { id: string; module: "conf-text"; x: number; y: number; w: number; h: number; z: number; opacity: number; seed: number; config: TextConfig }
  | { id: string; module: "conf-motion"; x: number; y: number; w: number; h: number; z: number; opacity: number; seed: number; config: MotionConfig }
  | { id: string; module: "spike-image"; x: number; y: number; w: number; h: number; z: number; opacity: number; seed: number; config: Record<string, never> };

export interface Scene {
  name: string;
  ticks: number[];
  assets: boolean;
  placements: Placement[];
}

export const PANEL = { w: 128, h: 64 } as const;
export const START = { unixMs: 1798757998000, utcOffsetS: 3600 } as const;

export const SCROLL_LINE = "Grüße, 東京 12:34";

export const CONF_FONTS: Scene = {
  name: "conf-fonts",
  ticks: [0],
  assets: false,
  placements: [
    { id: "unifont-scripts", module: "conf-text", x: 0, y: 0, w: 128, h: 16, z: 0, opacity: 255, seed: 1, config: { font: 3, text: "Grüße かな 東京" } },
    { id: "unifont-specials", module: "conf-text", x: 0, y: 16, w: 128, h: 16, z: 0, opacity: 255, seed: 2, config: { font: 3, text: "[\t] [\u0301] [\u{1F600}]" } },
    { id: "unscii", module: "conf-text", x: 0, y: 32, w: 128, h: 16, z: 0, opacity: 255, seed: 3, config: { font: 4, text: "Abc 123 → ╔═╗" } },
    { id: "spleen", module: "conf-text", x: 0, y: 48, w: 128, h: 16, z: 0, opacity: 255, seed: 4, config: { font: 2, text: "Grüße かな 東京" } },
  ],
};

export const CONF_SCROLL: Scene = {
  name: "conf-scroll",
  ticks: [0, 1, 2, 3, 59, 60, 61, 90, 119, 600],
  assets: false,
  placements: [
    { id: "line", module: "conf-motion", x: 0, y: 0, w: 128, h: 18, z: 0, opacity: 255, seed: 1, config: { text: SCROLL_LINE, content: [160, 18], scroll: [-30, 0] } },
    { id: "tall", module: "conf-motion", x: 0, y: 22, w: 60, h: 42, z: 0, opacity: 255, seed: 2, config: { text: "上り 7", content: [60, 64], scroll: [0, -7] } },
    { id: "both", module: "conf-motion", x: 68, y: 22, w: 60, h: 42, z: 0, opacity: 255, seed: 3, config: { text: "↘ ↖", scroll: [20, 10], scroll_at_60: [-20, -10] } },
  ],
};

export const CONF_FADE: Scene = {
  name: "conf-fade",
  ticks: [0, 1, 22, 44, 45, 59, 60, 61, 75, 89, 90],
  assets: true,
  placements: [
    { id: "image", module: "spike-image", x: 0, y: 0, w: 128, h: 64, z: 0, opacity: 255, seed: 1, config: {} },
    { id: "out-in", module: "conf-motion", x: 0, y: 0, w: 128, h: 18, z: 1, opacity: 255, seed: 2, config: { text: "out 45, in 30", fade: [[0, 45]], fade_at_60: [[255, 30]] } },
    { id: "in", module: "conf-motion", x: 0, y: 23, w: 128, h: 18, z: 1, opacity: 128, seed: 3, config: { text: "in 90 at 128", fade: [[0, 0], [255, 90]] } },
    { id: "scrolling", module: "conf-motion", x: 0, y: 46, w: 128, h: 18, z: 1, opacity: 255, seed: 4, config: { text: SCROLL_LINE, content: [160, 18], scroll: [-30, 0], fade: [[0, 90]] } },
  ],
};

/* ------------------------------------------------------------------ running a scene */

export interface Frame {
  w: number;
  h: number;
  rgb: Uint8Array;
}

function rateOf(p: Placement): number {
  return p.module === "conf-text" ? CONF_TEXT.rate : p.module === "conf-motion" ? CONF_MOTION.rate : 30;
}

function due(hz: number, t: number): boolean {
  return t === 0 || (hz > 0 && Math.trunc((t * hz) / 60) !== Math.trunc(((t - 1) * hz) / 60));
}

/** The composition of AC-7: a black frame, layers in ascending z, each at its tick's position and level. */
function compose(scene: Scene, layers: Layer[], tick: number): Frame {
  const rgb = new Uint8Array(PANEL.w * PANEL.h * 3);
  const order = scene.placements.map((p, i) => ({ p, i })).sort((a, b) => a.p.z - b.p.z || a.i - b.i);
  for (const { p, i: n } of order) {
    const l = layers[n];
    const { px, py } = positionAt(l, tick);
    const o = Math.trunc((p.opacity * levelAt(l, tick) + 127) / 255);
    for (let j = 0; j < l.h; j++)
      for (let i = 0; i < l.w; i++) {
        const x = p.x + i;
        const y = p.y + j;
        if (x < 0 || y < 0 || x >= PANEL.w || y >= PANEL.h) continue;
        const c = l.px[mod(j - py, l.ch) * l.cw + mod(i - px, l.cw)];
        const a = Math.trunc(((c & 0xff) * o + 127) / 255);
        const d = (y * PANEL.w + x) * 3;
        for (let k = 0; k < 3; k++) {
          const s = (c >>> (24 - 8 * k)) & 0xff;
          rgb[d + k] = Math.trunc((s * a + rgb[d + k] * (255 - a) + 127) / 255);
        }
      }
  }
  return { w: PANEL.w, h: PANEL.h, rgb };
}

export interface Run {
  frame: Frame;
  /** Each placement's layer as it is at the tick. */
  layers: Layer[];
  /** Calls of pn_update up to and including the tick, per placement. */
  updates: number[];
}

/** pn_init in scene order, then for each tick from 0 the due updates in ascending z; the frame of `tick`. */
export function runScene(scene: Scene, tick: number): Run {
  const layers = scene.placements.map((p) => newLayer(p.w, p.h));
  const updates = scene.placements.map(() => 0);
  scene.placements.forEach((p, i) => {
    if (p.module === "conf-motion") confMotionInit(layers[i], p.config);
  });
  const order = scene.placements.map((p, i) => ({ p, i })).sort((a, b) => a.p.z - b.p.z || a.i - b.i);
  for (let t = 0; t <= tick; t++)
    for (const { p, i } of order) {
      if (!due(rateOf(p), t)) continue;
      updates[i]++;
      if (p.module === "conf-text") confTextUpdate(layers[i], p.config);
      else if (p.module === "conf-motion") confMotionUpdate(layers[i], p.config, t);
      else updateSpikeImage(layers[i], t);
    }
  return { frame: compose(scene, layers, tick), layers, updates };
}

/** JSON with the code points a reader cannot see written as escapes: combining marks and those beyond U+FFFF. */
export function jsonText(v: unknown): string {
  const u = (n: number) => `\\u${n.toString(16).padStart(4, "0")}`;
  return [...JSON.stringify(v)]
    .map((ch) => {
      const cp = ch.codePointAt(0) ?? 0;
      if (cp >= 0x300 && cp <= 0x36f) return u(cp);
      if (cp > 0xffff) return u(ch.charCodeAt(0)) + u(ch.charCodeAt(1));
      return ch;
    })
    .join("");
}

/** The scene file as the implementation writes it under sdk/conformance/scenes/. */
export function sceneJson(scene: Scene): string {
  const placements = scene.placements.map(
    (p) =>
      `    { "module": "${p.module}", "x": ${p.x}, "y": ${p.y}, "width": ${p.w}, "height": ${p.h}, "z": ${p.z}, "opacity": ${p.opacity}, "config": ${jsonText(p.config)}, "seed": ${p.seed} }`,
  );
  const assets = scene.assets
    ? `[\n    { "name": "spike-image", "file": "spike-image.rgb", "width": 128, "height": 64, "frames": 1 }\n  ]`
    : "[]";
  return [
    "{",
    `  "abi": "0.2",`,
    `  "panel": { "width": ${PANEL.w}, "height": ${PANEL.h} },`,
    `  "start_unix_ms": ${START.unixMs},`,
    `  "utc_offset_s": ${START.utcOffsetS},`,
    `  "ticks": [${scene.ticks.join(", ")}],`,
    `  "assets": ${assets},`,
    `  "placements": [`,
    placements.join(",\n"),
    "  ]",
    "}",
  ].join("\n");
}
