// Shared page markup and tokens for the clock's design stories (spec 216 section 7).
// Not a story file: both <screen>.stories.tsx compose these pieces, so the two screens use one token
// set (recorded in tokens.html) and one page layout. The pixels come from clock-pixels.ts.
import type { CSSProperties, ReactNode } from "react";
import {
  COLOR,
  type Frame,
  SCENE,
  type Settings,
  blackFrame,
  busyFrame,
  clip,
  composeOnto,
  dateText,
  drawClock,
  hex,
  newLayer,
  timeText,
} from "./clock-pixels.ts";

/* ------------------------------------------------------------------ tokens and styles */

const CSS = `
.c-root {
  --color-border: #d5d9e0;
  --color-stage: #000000;
  --color-stage-text: #e6e9ee;
  --color-stage-edge: #8a94a3;
  min-height: 100vh; box-sizing: border-box; padding: var(--space-4);
  background: var(--color-surface); color: var(--color-text);
  font-family: var(--font-sans); font-size: var(--text-base); line-height: 1.45;
}
.c-root *, .c-root *::before, .c-root *::after { box-sizing: border-box; }
.c-root h1, .c-root h2, .c-root h3, .c-root p, .c-root figure { margin: 0; }
.c-inner { max-width: 1120px; margin: 0 auto; display: flex; flex-direction: column; gap: var(--space-6); }
.c-head { display: flex; flex-direction: column; gap: var(--space-2); }
.c-eyebrow { font-size: var(--text-sm); color: var(--color-muted); }
.c-title { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3); }
.c-title h1 { font-size: var(--text-xl); line-height: 1.2; font-family: var(--font-mono); }
.c-chip { font-size: var(--text-sm); font-family: var(--font-mono); padding: var(--space-1) var(--space-3);
  border-radius: var(--radius-lg); border: 1px solid var(--color-border); background: var(--color-bg); }
.c-root h2 { font-size: var(--text-lg); line-height: 1.3; }
.c-section { display: flex; flex-direction: column; gap: var(--space-3); }
.c-muted { color: var(--color-muted); }
.c-sm { font-size: var(--text-sm); }
.c-mono { font-family: var(--font-mono); font-size: var(--text-sm); overflow-wrap: anywhere; }

/* the stage: one state, its layer as raw pixels, one flat square per LED, on black and over an image */
.c-stage { background: var(--color-stage); color: var(--color-stage-text); border-radius: var(--radius-md);
  padding: var(--space-4); display: flex; flex-direction: column; gap: var(--space-4); }
.c-stage h3 { font-family: var(--font-mono); font-size: var(--text-base); font-weight: 600; color: #ffffff; }
.c-stage p { font-size: var(--text-sm); }
.c-views { display: flex; flex-direction: column; align-items: center; gap: var(--space-6); }
.c-fig { --led: calc(var(--led-m) * 1px); display: flex; flex-direction: column; gap: var(--space-2);
  width: calc(var(--led) * var(--pw)); }
.c-fig figcaption { font-size: var(--text-sm); }
.c-panel { position: relative; width: 100%; outline: 1px solid var(--color-stage-edge); }
.c-px { display: block; width: 100%; height: auto; image-rendering: pixelated; }
/* the layer's edge: a marking of the sheet, not pixels of the frame */
.c-edge { position: absolute; left: calc(var(--led) * var(--lx)); top: calc(var(--led) * var(--ly));
  width: calc(var(--led) * var(--lw)); height: calc(var(--led) * var(--lh));
  outline: 1px dashed #ffffff; box-shadow: 0 0 0 1px #000000; pointer-events: none; }

/* tables: stacked on mobile, three columns from tablet up */
.c-table { background: var(--color-bg); border: 1px solid var(--color-border); border-radius: var(--radius-md); overflow: hidden; }
.c-tr { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-2); padding: var(--space-3) var(--space-4);
  border-top: 1px solid var(--color-border); }
.c-tr:first-child, .c-th + .c-tr { border-top: 0; }
.c-th { display: none; }
.c-cell { display: flex; flex-direction: column; gap: var(--space-1); min-width: 0; }
.c-k { font-size: var(--text-sm); color: var(--color-muted); }
.c-name { font-weight: 600; }
.c-color { display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; }
.c-swatch { width: 24px; height: 24px; flex: none; border-radius: var(--radius-sm); border: 1px solid var(--color-border);
  background: var(--color-stage); overflow: hidden; }
.c-swatch > span { display: block; width: 100%; height: 100%; }

@media (min-width: 720px) {
  .c-fig { --led: calc(var(--led-t) * 1px); }
  .c-tr { grid-template-columns: minmax(0, 1.1fr) minmax(0, 1.6fr) minmax(0, 1fr); gap: var(--space-6); }
  .c-th { display: grid; background: var(--color-surface); font-weight: 600; font-size: var(--text-sm); }
  .c-th + .c-tr { border-top: 1px solid var(--color-border); }
  .c-k { display: none; }
}
@media (min-width: 1200px) {
  .c-root { padding: var(--space-8); }
  .c-fig { --led: calc(var(--led-d) * 1px); }
  .c-views { flex-direction: row; justify-content: center; align-items: flex-start; }
}
`;

/* ------------------------------------------------------------------ pixels */

/** The frame as a 24-bit BMP data URL: shown with `image-rendering: pixelated`, every LED is one flat square. */
function bmpUrl(f: Frame): string {
  const stride = (f.w * 3 + 3) & ~3;
  const size = 54 + stride * f.h;
  const b = new Uint8Array(size);
  const v = new DataView(b.buffer);
  b[0] = 0x42;
  b[1] = 0x4d;
  v.setUint32(2, size, true);
  v.setUint32(10, 54, true);
  v.setUint32(14, 40, true);
  v.setInt32(18, f.w, true);
  v.setInt32(22, f.h, true);
  v.setUint16(26, 1, true);
  v.setUint16(28, 24, true);
  v.setUint32(34, stride * f.h, true);
  for (let y = 0; y < f.h; y++)
    for (let x = 0; x < f.w; x++) {
      const s = (y * f.w + x) * 3;
      const d = 54 + (f.h - 1 - y) * stride + x * 3;
      b[d] = f.rgb[s + 2];
      b[d + 1] = f.rgb[s + 1];
      b[d + 2] = f.rgb[s];
    }
  let bin = "";
  for (const byte of b) bin += String.fromCharCode(byte);
  return `data:image/bmp;base64,${btoa(bin)}`;
}

/** LEDs of surrounding shown past the layer's edge on every side, so the edge can be judged. */
const MARGIN = 4;

/** One state of a screen: the layer drawn by the design's rule, on black and over the busy image. */
export interface StateSpec {
  name: string;
  /** The layer's size in LEDs. */
  w: number;
  h: number;
  /** The config as the placement writes it, and the settings it gives. */
  config: string;
  settings: Settings;
}

const rect = (r: { x: number; y: number; w: number; h: number }) => `x ${r.x}, y ${r.y}, ${r.w} × ${r.h}`;

export function Shot({ spec }: { spec: StateSpec }) {
  const layer = newLayer(spec.w, spec.h);
  const { content, placed } = drawClock(layer, spec.settings, SCENE.startUnixMs, SCENE.utcOffsetS);
  const time = timeText(SCENE.startUnixMs, SCENE.utcOffsetS, spec.settings, content);
  const date = placed.date ? dateText(SCENE.startUnixMs, SCENE.utcOffsetS, spec.settings) : null;
  const pw = spec.w + 2 * MARGIN;
  const ph = spec.h + 2 * MARGIN;
  // Whole pixels per LED at each viewport, so every LED is the same square.
  const vars = {
    "--pw": pw,
    "--lx": MARGIN,
    "--ly": MARGIN,
    "--lw": spec.w,
    "--lh": spec.h,
    "--led-m": Math.floor(326 / pw),
    "--led-t": Math.floor(724 / pw),
    "--led-d": Math.floor(508 / pw),
  } as CSSProperties;
  const ground = clip(placed.ground, spec.w, spec.h);
  const says = date ? `${time.trim()} over ${date}` : time.trim();
  const views: [string, string, Frame][] = [
    ["On black", "a black panel", blackFrame(pw, ph)],
    ["Over an image", "a busy image", busyFrame(pw, ph)],
  ];
  return (
    <section className="c-stage" aria-label={`State ${spec.name}`}>
      <h3>{spec.name}</h3>
      <p>
        Layer {spec.w} × {spec.h}, config <span className="c-mono">{spec.config}</span>, at 23:59:58 on 31 December
        2026. Time <span className="c-mono">{time}</span> in font {content.font.id} at ({placed.time.x},{" "}
        {placed.time.y})
        {placed.date && date ? (
          <>
            , date <span className="c-mono">{date}</span> in font 1 at ({placed.date.x}, {placed.date.y})
          </>
        ) : (
          ", no date"
        )}
        . Ground {rect(ground)}
        {ground.w === spec.w && ground.h === spec.h ? ", the whole layer" : ""}.
      </p>
      <div className="c-views">
        {views.map(([title, under, base]) => (
          <figure className="c-fig" style={vars} key={title}>
            <div className="c-panel">
              <img
                className="c-px"
                src={bmpUrl(composeOnto(base, layer, MARGIN, MARGIN))}
                width={pw}
                height={ph}
                alt={`The ${spec.w} by ${spec.h} clock layer on ${under}, showing ${says}`}
              />
              <div className="c-edge" aria-hidden="true" />
            </div>
            <figcaption>{title}</figcaption>
          </figure>
        ))}
      </div>
      <p>
        One flat square per LED. The dashed line marks the layer's edge and the grey line the edge of what is shown;
        neither is part of the frame. {MARGIN} LEDs of what lies under the layer are shown past it on every side.
      </p>
    </section>
  );
}

/* ------------------------------------------------------------------ page */

export function Sheet(p: { screen: string; state?: string; lead: ReactNode; shots: ReactNode; children: ReactNode }) {
  return (
    <div className="c-root">
      <style>{CSS}</style>
      <main className="c-inner">
        <header className="c-head">
          <p className="c-eyebrow">Spec 216 · the built-in clock · raw layer pixels, one square per LED</p>
          <div className="c-title">
            <h1>{p.screen}</h1>
            {p.state ? <span className="c-chip">state: {p.state}</span> : null}
          </div>
          <p>{p.lead}</p>
        </header>
        {p.shots}
        {p.children}
      </main>
    </div>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="c-section">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

export type Row = [ReactNode, ReactNode, ReactNode];

/** Three columns from tablet up; on mobile each row stacks and every value carries its column's name. */
export function Table({ head, rows }: { head: [string, string, string]; rows: Row[] }) {
  return (
    <div className="c-table" role="table">
      <div className="c-tr c-th" role="row">
        {head.map((h) => (
          <span key={h} role="columnheader">
            {h}
          </span>
        ))}
      </div>
      {rows.map((cells, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: static rows
        <div className="c-tr" role="row" key={i}>
          {cells.map((c, j) => (
            <div className="c-cell" role="cell" key={head[j]}>
              {j > 0 ? <span className="c-k">{head[j]}</span> : null}
              {c}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/** The first cell of a row: the element's name and how it is drawn. */
export function Name({ name, children }: { name: string; children?: ReactNode }) {
  return (
    <>
      <span className="c-name">{name}</span>
      {children ? <span className="c-sm c-muted">{children}</span> : null}
    </>
  );
}

export function Mono({ children }: { children: ReactNode }) {
  return <span className="c-mono">{children}</span>;
}

export function Note({ children }: { children: ReactNode }) {
  return <span className="c-sm c-muted">{children}</span>;
}

/** A colour as the ABI writes it, 0xRRGGBBAA, with a swatch of it on black. */
export function Color({ color, name }: { color: number; name: string }) {
  const c = color >>> 0;
  const css = `rgb(${c >>> 24} ${(c >>> 16) & 255} ${(c >>> 8) & 255} / ${(c & 255) / 255})`;
  return (
    <span className="c-color">
      <span className="c-swatch" aria-hidden="true">
        <span style={{ background: css }} />
      </span>
      <span className="c-mono">{hex(c)}</span>
      <span className="c-sm c-muted">{name}</span>
    </span>
  );
}

/* ------------------------------------------------------------------ the tables both screens show */

/** The four draw calls of one draw, in order. */
export const ELEMENTS: Row[] = [
  [
    <Name name="1. Clear">
      <Mono>draw_fill</Mono>
    </Name>,
    <Mono>the whole layer</Mono>,
    <Color color={COLOR.transparent} name="transparent" />,
  ],
  [
    <Name name="2. Ground">
      <Mono>draw_rect</Mono>, filled
    </Name>,
    <>
      <Mono>x bx − 1, y by − 1, (bw + 1) × (bh + 2)</Mono>
      <Note>
        One pixel of black on every side of the block's ink; the host clips it at the layer's edge. It is what keeps
        the texts readable over an image.
      </Note>
    </>,
    <Color color={COLOR.black} name="black, opaque" />,
  ],
  [
    <Name name="3. Time">
      <Mono>draw_text</Mono>, once, font 2 or font 1 as AC-3 chooses
    </Name>,
    <>
      <Mono>x bx + (bw − time width + 1) / 2, y by</Mono>
      <Note>The whole time text in one call, the AM or PM marker included.</Note>
    </>,
    <Color color={COLOR.white} name="white" />,
  ],
  [
    <Name name="4. Date, when shown">
      <Mono>draw_text</Mono>, once, font 1
    </Name>,
    <>
      <Mono>x bx + (bw − 50 + 1) / 2, y by + time cell height + gap</Mono>
      <Note>Ten cells of 5 × 8 under the time.</Note>
    </>,
    <Color color={COLOR.amber} name="amber" />,
  ],
];

/** The placement rule, as flow.md states it. */
export const RULE: Row[] = [
  [
    <Name name="Block size, bw × bh" />,
    <>
      <Mono>bw = the wider of the time and, when shown, the date (50)</Mono>
      <Mono>bh = time cell height + (gap + 8 when the date is shown)</Mono>
    </>,
    <Note>The time is its characters times 8 (font 2) or 5 (font 1) wide.</Note>,
  ],
  [
    <Name name="Gap between the lines" />,
    <>
      <Mono>font 2 time: 0</Mono>
      <Mono>font 1 time: H − 16, at most 2</Mono>
    </>,
    <Note>Font 2's cells end in four empty rows; two lines of font 1 get up to two rows of air.</Note>,
  ],
  [
    <Name name="Spare width" />,
    <Mono>bx = (W − bw + 1) / 2, rounded down</Mono>,
    <Note>Half each side, the odd pixel to the left: every glyph's last column is empty, so the ink is centred.</Note>,
  ],
  [
    <Name name="Spare height" />,
    <Mono>by = (H − bh) / 2, rounded down</Mono>,
    <Note>Half above and half below, the odd row below.</Note>,
  ],
  [
    <Name name="Each line in the block" />,
    <Mono>x = bx + (bw − line width + 1) / 2, rounded down</Mono>,
    <Note>The narrower line is centred on the wider one by the same rule.</Note>,
  ],
];
