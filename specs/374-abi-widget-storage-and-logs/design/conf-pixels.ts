// The model behind the spec 374 design stories. Not a story file.
//
// It follows spec 374's AC-2 to AC-5 (the store), AC-7 and AC-8 (the log and its rate) and AC-11 (the
// SDK's cut of a long line) closely enough that a story's frame can be laid beside the golden frame of
// the same scene and tick, and its log beside the scene's log.json. The scenes, configs, cells, positions,
// colours and value bytes below are the design; flow.md lists the same values and the implementation
// takes them from there. Where this file and docs/widget-abi.md differ, the document wins.

import { SPLEEN_5X8, SPLEEN_8X16 } from "./conf-glyphs.ts";

/* ------------------------------------------------------------------ fonts */

export interface Font {
  id: number;
  name: string;
  /** Cell width: every glyph's advance, and a missing glyph's. */
  w: number;
  /** Cell height. */
  h: number;
  glyphs: Record<string, string>;
}

export const FONT_1: Font = { id: 1, name: "Spleen 5x8", w: 5, h: 8, glyphs: SPLEEN_5X8 };
export const FONT_2: Font = { id: 2, name: "Spleen 8x16", w: 8, h: 16, glyphs: SPLEEN_8X16 };

/** One code point is one cell. */
export function textWidth(font: Font, s: string): number {
  return [...s].length * font.w;
}

/* ------------------------------------------------------------------ a layer and its draw calls */

export interface Layer {
  w: number;
  h: number;
  px: Uint32Array;
}

function newLayer(w: number, h: number): Layer {
  return { w, h, px: new Uint32Array(w * h) };
}

function drawFill(l: Layer, color: number): void {
  l.px.fill(color >>> 0);
}

/** Sets only the glyphs' set pixels; (x, y) is the first cell's top-left. Returns the advance. */
function drawText(l: Layer, font: Font, x: number, y: number, s: string, color: number): number {
  let pen = x;
  for (const ch of s) {
    const g = font.glyphs[ch];
    if (g)
      for (let j = 0; j < font.h; j++) {
        const bits = Number.parseInt(g.slice(j * 2, j * 2 + 2), 16);
        for (let i = 0; i < font.w; i++) {
          const px = pen + i;
          const py = y + j;
          if (bits & (0x80 >> i) && px >= 0 && py >= 0 && px < l.w && py < l.h) l.px[py * l.w + px] = color >>> 0;
        }
      }
    pen += font.w;
  }
  return pen - x;
}

/* ------------------------------------------------------------------ the design: colours */

export const COLOR = {
  transparent: 0x00000000,
  white: 0xffffffff,
  amber: 0xffb000ff,
  cyan: 0x4fd8ffff,
} as const;

export function hex(color: number): string {
  return `0x${(color >>> 0).toString(16).toUpperCase().padStart(8, "0")}`;
}

/* ------------------------------------------------------------------ the store (AC-2 to AC-5) */

export const CAPS = { keyBytes: 32, valueBytes: 1024, entries: 64, bytes: 4096 } as const;

const utf8 = new TextEncoder();

/** AC-2: 1 to 32 bytes, each from 0x21 to 0x7E. */
function keyValid(key: Uint8Array): boolean {
  return key.length >= 1 && key.length <= CAPS.keyBytes && key.every((b) => b >= 0x21 && b <= 0x7e);
}

export class Store {
  /** Valid keys are ASCII, so a key's string length is its length in bytes. */
  private readonly map = new Map<string, Uint8Array>();

  constructor(start: Record<string, string>) {
    for (const [k, v] of Object.entries(start)) this.map.set(k, utf8.encode(v));
  }

  get entries(): number {
    return this.map.size;
  }

  /** AC-2: the sum over the entries of the key's length plus the value's length. */
  get bytes(): number {
    let n = 0;
    for (const [k, v] of this.map) n += k.length + v.length;
    return n;
  }

  /** AC-3: the value's whole length and its first min(cap, length) bytes; -2 a key not valid, -1 no entry. */
  get(key: string, cap: number): { result: number; copied: Uint8Array } {
    const none = new Uint8Array(0);
    if (!keyValid(utf8.encode(key))) return { result: -2, copied: none };
    const v = this.map.get(key);
    if (!v) return { result: -1, copied: none };
    return { result: v.length, copied: v.slice(0, Math.min(cap, v.length)) };
  }

  /** AC-4, in its order: -2 a key not valid, -3 a value over 1024 bytes, -4 a store that would be over a cap. */
  set(key: string, value: Uint8Array): number {
    if (!keyValid(utf8.encode(key))) return -2;
    if (value.length > CAPS.valueBytes) return -3;
    const old = this.map.get(key);
    const entries = this.map.size + (old ? 0 : 1);
    const bytes = this.bytes - (old ? key.length + old.length : 0) + key.length + value.length;
    if (entries > CAPS.entries || bytes > CAPS.bytes) return -4;
    this.map.set(key, value);
    return 0;
  }

  /** AC-5: -2 a key not valid, -1 no entry, else 0. */
  delete(key: string): number {
    if (!keyValid(utf8.encode(key))) return -2;
    return this.map.delete(key) ? 0 : -1;
  }
}

/* ------------------------------------------------------------------ the design: conf-store */

export type Op =
  | { op: "set"; key: string; text: string }
  | { op: "set"; key: string; len: number; byte: number }
  | { op: "get"; key: string; cap: number }
  | { op: "delete"; key: string }
  | { op: "fill"; count: number };

/** conf-store, rate 0. Everything is drawn once, in pn_init, in font 1 on a grid of cells. */
export const CONF_STORE = {
  rate: 0,
  font: FONT_1,
  /** The grid's pitch. A number is at most four characters (20 columns) in these scenes. */
  cell: { w: 24, h: 10 },
  /** A result of 0 or more, and the count a fill draws. */
  ok: COLOR.cyan,
  /** A negative result. */
  refused: COLOR.amber,
  /** The bytes a get copied. */
  text: COLOR.white,
} as const;

/** What one op drew: its number's cell, its text's cells when a get copied bytes, and the store after it. */
export interface Drawn {
  op: Op;
  result: number;
  col: number;
  row: number;
  text?: { s: string; col: number; row: number; cells: number };
  bytes: number;
  entries: number;
}

/** The name of the fill's key number i: `k` and i in decimal, at least two digits. */
function fillKey(i: number): string {
  return `k${String(i).padStart(2, "0")}`;
}

function confStoreInit(l: Layer, ops: Op[], store: Store): Drawn[] {
  const { cell, font } = CONF_STORE;
  const columns = Math.max(1, Math.trunc(l.w / cell.w));
  let col = 0;
  let row = 0;
  /** Move to the next row's first cell when `cells` cells do not remain in this one. */
  const room = (cells: number) => {
    if (col > 0 && col + cells > columns) {
      col = 0;
      row++;
    }
  };
  const out: Drawn[] = [];
  for (const op of ops) {
    let result: number;
    let copied = "";
    if (op.op === "set") {
      const value = "text" in op ? utf8.encode(op.text) : new Uint8Array(op.len).fill(op.byte);
      result = store.set(op.key, value);
    } else if (op.op === "get") {
      const got = store.get(op.key, op.cap);
      result = got.result;
      copied = new TextDecoder().decode(got.copied);
    } else if (op.op === "delete") result = store.delete(op.key);
    else {
      result = 0;
      for (let i = 0; i < op.count; i++) if (store.set(fillKey(i), new Uint8Array(0)) === 0) result++;
    }
    const cells = copied ? Math.min(columns, Math.ceil(textWidth(font, copied) / cell.w)) : 0;
    room(1 + cells);
    const d: Drawn = { op, result, col, row, bytes: store.bytes, entries: store.entries };
    drawText(l, font, col * cell.w, row * cell.h, String(result), result < 0 ? CONF_STORE.refused : CONF_STORE.ok);
    col++;
    if (cells > 0) {
      room(cells);
      d.text = { s: copied, col, row, cells };
      drawText(l, font, col * cell.w, row * cell.h, copied, CONF_STORE.text);
      col += cells;
    }
    out.push(d);
  }
  return out;
}

/* ------------------------------------------------------------------ the log (AC-7, AC-8) */

export const LEVELS = ["debug", "info", "warn", "error"] as const;
export const LOG = { lineBytes: 256, allowance: 16, gainEvery: 60 } as const;

export interface LogLine {
  tick: number;
  placement: number;
  level: (typeof LEVELS)[number];
  text: string;
}

/** AC-11: the longest prefix of at most 256 bytes that ends between two characters. */
function sdkCut(text: string): string {
  let out = "";
  let n = 0;
  for (const ch of text) {
    n += utf8.encode(ch).length;
    if (n > LOG.lineBytes) break;
    out += ch;
  }
  return out;
}

/** AC-7: each byte from 0x00 to 0x1F and each 0x7F is a space in the line the host takes. */
function asOneLine(text: string): string {
  return [...text].map((ch) => ((ch.codePointAt(0) ?? 0) < 0x20 || ch === "\x7f" ? " " : ch)).join("");
}

/* ------------------------------------------------------------------ the design: conf-log */

/** conf-log, rate 60. Two lines of font 2: a white label at x 0 and its number at x 64. */
export const CONF_LOG = {
  rate: 60,
  font: FONT_2,
  label: COLOR.white,
  numberX: 64,
  taken: { text: "taken", y: 0, color: COLOR.cyan },
  dropped: { text: "dropped", y: 16, color: COLOR.amber },
} as const;

export type LogConfig = { burst: number } | { probe: true };

/** The 257-byte text of AC-11: the digits 0 to 9 over and over for 255 bytes, then é (2 bytes). */
export const PROBE_LONG = `${"0123456789".repeat(25)}01234é`;

/** What the probe writes in pn_init, in order. */
export const PROBE_LINES: { level: number; text: string; what: string }[] = [
  { level: 1, text: "", what: "an empty line" },
  { level: 1, text: "a\tb\nc", what: "a tab (0x09) and a line feed (0x0A), each taken as a space" },
  { level: 1, text: PROBE_LONG, what: "257 bytes: the SDK hands the host the first 255" },
  { level: 0, text: "debug", what: "level 0" },
  { level: 1, text: "info", what: "level 1" },
  { level: 2, text: "warn", what: "level 2" },
  { level: 3, text: "error", what: "level 3" },
];

/* ------------------------------------------------------------------ the design: the three scenes */

export type Placement = {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
  opacity: number;
  seed: number;
  store: Record<string, string>;
} & ({ module: "conf-store"; config: { ops: Op[] } } | { module: "conf-log"; config: LogConfig });

export interface Scene {
  name: string;
  ticks: number[];
  placements: Placement[];
}

export const PANEL = { w: 128, h: 64 } as const;
export const START = { unixMs: 1798757998000, utcOffsetS: 3600 } as const;

export const KEY_32 = "abcdefghijklmnopqrstuvwxyz012345";
export const KEY_33 = "abcdefghijklmnopqrstuvwxyz0123456";

export const CONF_STORE_FULL: Scene = {
  name: "conf-store-full",
  ticks: [0],
  placements: [
    {
      id: "kept",
      module: "conf-store",
      x: 0,
      y: 0,
      w: 96,
      h: 64,
      z: 0,
      opacity: 255,
      seed: 1,
      store: { kept: "from the prior run" },
      config: {
        ops: [
          { op: "get", key: "kept", cap: 32 },
          { op: "set", key: "a", len: 1024, byte: 97 },
          { op: "set", key: "b", len: 1024, byte: 98 },
          { op: "set", key: "c", len: 1024, byte: 99 },
          { op: "set", key: "d", len: 998, byte: 100 },
          { op: "set", key: "e", len: 0, byte: 101 },
          { op: "set", key: "d", len: 999, byte: 100 },
          { op: "get", key: "d", cap: 0 },
          { op: "set", key: "d", len: 998, byte: 68 },
          { op: "delete", key: "a" },
          { op: "delete", key: "a" },
          { op: "get", key: "a", cap: 32 },
          { op: "set", key: "e", len: 1024, byte: 101 },
        ],
      },
    },
    {
      id: "empty",
      module: "conf-store",
      x: 104,
      y: 0,
      w: 24,
      h: 64,
      z: 0,
      opacity: 255,
      seed: 2,
      store: {},
      config: {
        ops: [
          { op: "get", key: "kept", cap: 32 },
          { op: "fill", count: 64 },
          { op: "set", key: "k64", len: 0, byte: 107 },
          { op: "set", key: "k00", len: 8, byte: 107 },
          { op: "delete", key: "k00" },
          { op: "set", key: "k64", len: 0, byte: 107 },
        ],
      },
    },
  ],
};

export const CONF_STORE_OVERSIZE: Scene = {
  name: "conf-store-oversize",
  ticks: [0],
  placements: [
    {
      id: "caps",
      module: "conf-store",
      x: 0,
      y: 0,
      w: 128,
      h: 64,
      z: 0,
      opacity: 255,
      seed: 1,
      store: {},
      config: {
        ops: [
          { op: "set", key: "v", len: 1024, byte: 118 },
          { op: "set", key: "v", len: 1025, byte: 118 },
          { op: "get", key: "v", cap: 0 },
          { op: "set", key: "w", len: 1025, byte: 119 },
          { op: "get", key: "w", cap: 32 },
          { op: "set", key: KEY_32, text: "x" },
          { op: "set", key: KEY_33, text: "x" },
          { op: "set", key: "a b", text: "x" },
          { op: "set", key: "é", text: "x" },
          { op: "set", key: "a b", len: 1025, byte: 120 },
          { op: "get", key: KEY_33, cap: 32 },
          { op: "set", key: "t", text: "panelator" },
          { op: "get", key: "t", cap: 4 },
          { op: "get", key: "t", cap: 32 },
          { op: "set", key: "", text: "x" },
        ],
      },
    },
  ],
};

export const CONF_LOG_FLOOD: Scene = {
  name: "conf-log-flood",
  ticks: [0, 3, 4, 59, 60, 61, 600],
  placements: [
    { id: "burst", module: "conf-log", x: 0, y: 0, w: 128, h: 32, z: 0, opacity: 255, seed: 1, store: {}, config: { burst: 4 } },
    { id: "probe", module: "conf-log", x: 0, y: 48, w: 128, h: 16, z: 0, opacity: 255, seed: 2, store: {}, config: { probe: true } },
  ],
};

/* ------------------------------------------------------------------ running a scene */

export interface Frame {
  w: number;
  h: number;
  rgb: Uint8Array;
}

/** A black frame, then each layer's pixels that are not transparent (every placement has opacity 255). */
function compose(scene: Scene, layers: Layer[]): Frame {
  const rgb = new Uint8Array(PANEL.w * PANEL.h * 3);
  scene.placements.forEach((p, n) => {
    const l = layers[n];
    for (let j = 0; j < l.h; j++)
      for (let i = 0; i < l.w; i++) {
        const c = l.px[j * l.w + i];
        const x = p.x + i;
        const y = p.y + j;
        if ((c & 0xff) === 0 || x < 0 || y < 0 || x >= PANEL.w || y >= PANEL.h) continue;
        const d = (y * PANEL.w + x) * 3;
        rgb[d] = c >>> 24;
        rgb[d + 1] = (c >>> 16) & 0xff;
        rgb[d + 2] = (c >>> 8) & 0xff;
      }
  });
  return { w: PANEL.w, h: PANEL.h, rgb };
}

export interface Run {
  frame: Frame;
  /** conf-store placements: what each op drew. Empty for conf-log. */
  drawn: Drawn[][];
  /** conf-log placements: lines taken and calls that returned -1, after the tick's update. */
  counts: { taken: number; dropped: number }[];
  /** The scene's log up to and including the tick: the lines the host took, in order. */
  lines: LogLine[];
}

/** pn_init in scene order, then for each tick from 0 the allowance's gain and the updates; the frame of `tick`. */
export function runScene(scene: Scene, tick: number): Run {
  const layers = scene.placements.map((p) => newLayer(p.w, p.h));
  const drawn: Drawn[][] = scene.placements.map(() => []);
  const counts = scene.placements.map(() => ({ taken: 0, dropped: 0 }));
  const allowance = scene.placements.map(() => LOG.allowance as number);
  const lines: LogLine[] = [];

  /** The SDK's log::write and the host's log import together. */
  const write = (n: number, t: number, level: number, text: string) => {
    const cut = sdkCut(text);
    if (allowance[n] === 0) {
      counts[n].dropped++;
      return;
    }
    allowance[n]--;
    counts[n].taken++;
    lines.push({ tick: t, placement: n, level: LEVELS[level], text: asOneLine(cut) });
  };
  const drawCount = (l: Layer, line: { text: string; y: number; color: number }, n: number) => {
    drawText(l, CONF_LOG.font, 0, line.y, line.text, CONF_LOG.label);
    drawText(l, CONF_LOG.font, CONF_LOG.numberX, line.y, String(n), line.color);
  };

  scene.placements.forEach((p, n) => {
    if (p.module === "conf-store") drawn[n] = confStoreInit(layers[n], p.config.ops, new Store(p.store));
    else if ("probe" in p.config) {
      for (const line of PROBE_LINES) write(n, 0, line.level, line.text);
      drawCount(layers[n], CONF_LOG.taken, counts[n].taken);
    }
  });
  for (let t = 0; t <= tick; t++) {
    if (t > 0 && t % LOG.gainEvery === 0) allowance.forEach((a, n) => {
      if (a < LOG.allowance) allowance[n] = a + 1;
    });
    scene.placements.forEach((p, n) => {
      if (p.module !== "conf-log" || !("burst" in p.config)) return;
      for (let i = 0; i < p.config.burst; i++) write(n, t, 1, `${t}.${i}`);
      drawFill(layers[n], COLOR.transparent);
      drawCount(layers[n], CONF_LOG.taken, counts[n].taken);
      drawCount(layers[n], CONF_LOG.dropped, counts[n].dropped);
    });
  }
  return { frame: compose(scene, layers), drawn, counts, lines };
}

/* ------------------------------------------------------------------ the files */

/** An op as the scene file writes it. */
export function opJson(op: Op): string {
  return JSON.stringify(op);
}

/** The scene file as the implementation writes it under sdk/conformance/scenes/. */
export function sceneJson(scene: Scene): string {
  const placements = scene.placements.map((p) => {
    const head = `"module": "${p.module}", "x": ${p.x}, "y": ${p.y}, "width": ${p.w}, "height": ${p.h}, "z": ${p.z}, "opacity": ${p.opacity}, "seed": ${p.seed}, "store": ${JSON.stringify(p.store)}`;
    if (p.module === "conf-log") return `    { ${head}, "config": ${JSON.stringify(p.config)} }`;
    const ops = p.config.ops.map((op) => `        ${opJson(op)}`).join(",\n");
    return `    { ${head},\n      "config": {"ops":[\n${ops}\n      ]} }`;
  });
  return [
    "{",
    `  "abi": "0.3",`,
    `  "panel": { "width": ${PANEL.w}, "height": ${PANEL.h} },`,
    `  "start_unix_ms": ${START.unixMs},`,
    `  "utc_offset_s": ${START.utcOffsetS},`,
    `  "ticks": [${scene.ticks.join(", ")}],`,
    `  "assets": [],`,
    `  "placements": [`,
    placements.join(",\n"),
    "  ]",
    "}",
  ].join("\n");
}

/** The scene's golden log.json (AC-12): the lines of a whole run, to the scene's last captured tick. */
export function logJson(scene: Scene): string {
  const { lines } = runScene(scene, scene.ticks[scene.ticks.length - 1]);
  if (lines.length === 0) return `{ "scene": "${scene.name}", "lines": [] }`;
  const rows = lines.map(
    (l) => `    { "tick": ${l.tick}, "placement": ${l.placement}, "level": "${l.level}", "text": ${JSON.stringify(l.text)} }`,
  );
  return ["{", `  "scene": "${scene.name}",`, `  "lines": [`, rows.join(",\n"), "  ]", "}"].join("\n");
}
