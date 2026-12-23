// Shared page markup and tokens for the image widget's design stories (spec 384 section 7).
// Not a story file: both <screen>.stories.tsx compose these pieces, so the two screens use one token
// set (recorded in tokens.html) and one page layout. The view of a layer is spec 216's raw-pixel
// view: one flat square per LED, the layer's edge dashed, four LEDs of surrounding shown, once on
// black and once over the busy image. The pixels come from image-pixels.ts and spec 216's model.
import type { CSSProperties, ReactNode } from "react";
import {
  type Frame,
  blackFrame,
  busyFrame,
  composeOnto,
  hex,
  newLayer,
} from "../../216-first-builtin-widget/design/clock-pixels.ts";
import { type Asset, COLOR, MARKS, args, drawImage, noImage, run } from "./image-pixels.ts";

/* ------------------------------------------------------------------ tokens and styles */

const CSS = `
.i-root {
  --color-border: #d5d9e0;
  --color-stage: #000000;
  --color-stage-text: #e6e9ee;
  --color-stage-edge: #8a94a3;
  min-height: 100vh; box-sizing: border-box; padding: var(--space-4);
  background: var(--color-surface); color: var(--color-text);
  font-family: var(--font-sans); font-size: var(--text-base); line-height: 1.45;
}
.i-root *, .i-root *::before, .i-root *::after { box-sizing: border-box; }
.i-root h1, .i-root h2, .i-root h3, .i-root h4, .i-root p, .i-root figure { margin: 0; }
.i-inner { max-width: 1120px; margin: 0 auto; display: flex; flex-direction: column; gap: var(--space-6); }
.i-head { display: flex; flex-direction: column; gap: var(--space-2); }
.i-eyebrow { font-size: var(--text-sm); color: var(--color-muted); }
.i-title { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3); }
.i-title h1 { font-size: var(--text-xl); line-height: 1.2; font-family: var(--font-mono); }
.i-chip { font-size: var(--text-sm); font-family: var(--font-mono); padding: var(--space-1) var(--space-3);
  border-radius: var(--radius-lg); border: 1px solid var(--color-border); background: var(--color-bg); }
.i-root h2 { font-size: var(--text-lg); line-height: 1.3; }
.i-section { display: flex; flex-direction: column; gap: var(--space-3); }
.i-muted { color: var(--color-muted); }
.i-sm { font-size: var(--text-sm); }
.i-mono { font-family: var(--font-mono); font-size: var(--text-sm); overflow-wrap: anywhere; }

/* the stage: one state, its layer as raw pixels, one flat square per LED, on black and over an image */
.i-stage { background: var(--color-stage); color: var(--color-stage-text); border-radius: var(--radius-md);
  padding: var(--space-4); display: flex; flex-direction: column; gap: var(--space-4); }
.i-stage h3 { font-family: var(--font-mono); font-size: var(--text-base); font-weight: 600; color: #ffffff; }
.i-stage h4 { font-size: var(--text-sm); font-weight: 600; color: #ffffff; }
.i-stage p { font-size: var(--text-sm); }
.i-views { display: flex; flex-direction: column; align-items: center; gap: var(--space-6); }
.i-fig { --led: calc(var(--led-m) * 1px); display: flex; flex-direction: column; gap: var(--space-2);
  width: calc(var(--led) * var(--pw)); max-width: 100%; }
.i-fig figcaption { font-size: var(--text-sm); }
.i-panel { position: relative; width: calc(var(--led) * var(--pw)); outline: 1px solid var(--color-stage-edge); }
.i-px { display: block; width: 100%; height: auto; image-rendering: pixelated; }
/* the layer's edge: a marking of the sheet, not pixels of the frame */
.i-edge { position: absolute; left: calc(var(--led) * var(--lx)); top: calc(var(--led) * var(--ly));
  width: calc(var(--led) * var(--lw)); height: calc(var(--led) * var(--lh));
  outline: 1px dashed #ffffff; box-shadow: 0 0 0 1px #000000; pointer-events: none; }

/* a gif's frames: side by side and in order at every viewport, one row on black and one over the image */
.i-strip { display: flex; flex-direction: column; gap: var(--space-2); }
.i-row { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--space-2); justify-items: center;
  align-items: start; }
.i-row .i-fig { width: 100%; align-items: center; text-align: center; }
/* the same frames again, enlarged and stacked, where the row's LEDs are too small to judge */
.i-zoom { display: flex; flex-direction: column; align-items: center; gap: var(--space-4); }

/* tables: stacked on mobile, three columns from tablet up */
.i-table { background: var(--color-bg); border: 1px solid var(--color-border); border-radius: var(--radius-md); overflow: hidden; }
.i-tr { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-2); padding: var(--space-3) var(--space-4);
  border-top: 1px solid var(--color-border); }
.i-tr:first-child, .i-th + .i-tr { border-top: 0; }
.i-th { display: none; }
.i-cell { display: flex; flex-direction: column; gap: var(--space-1); min-width: 0; }
.i-k { font-size: var(--text-sm); color: var(--color-muted); }
.i-name { font-weight: 600; }
.i-color { display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; }
.i-swatch { width: 24px; height: 24px; flex: none; border-radius: var(--radius-sm); border: 1px solid var(--color-border);
  background: var(--color-stage); overflow: hidden; }
.i-swatch > span { display: block; width: 100%; height: 100%; }

@media (min-width: 720px) {
  .i-fig { --led: calc(var(--led-t) * 1px); }
  .i-row { gap: var(--space-4); }
  .i-zoom { display: none; }
  .i-tr { grid-template-columns: minmax(0, 1.1fr) minmax(0, 1.6fr) minmax(0, 1fr); gap: var(--space-6); }
  .i-th { display: grid; background: var(--color-surface); font-weight: 600; font-size: var(--text-sm); }
  .i-th + .i-tr { border-top: 1px solid var(--color-border); }
  .i-k { display: none; }
}
@media (min-width: 1200px) {
  .i-root { padding: var(--space-8); }
  .i-fig { --led: calc(var(--led-d) * 1px); }
  .i-row { gap: var(--space-6); }
  .i-views { flex-direction: row; justify-content: center; align-items: flex-start; }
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
/** The largest LED, in CSS pixels: an 8 by 8 layer is enlarged no further. */
const LED_MAX = 24;

/** The width, in CSS pixels, a figure may take at mobile, tablet and desktop. */
type Room = { m: number; t: number; d: number };
/** One figure in the column (mobile, tablet) or two side by side (desktop). */
const ROOM_ONE: Room = { m: 326, t: 724, d: 508 };
/** Three figures side by side at every viewport. */
const ROOM_THREE: Room = { m: 103, t: 241, d: 346 };

/** Whole CSS pixels per LED at each viewport, so every LED is the same square. */
function led(pw: number, room: Room): Room {
  const fit = (px: number) => Math.max(1, Math.min(LED_MAX, Math.floor(px / pw)));
  return { m: fit(room.m), t: fit(room.t), d: fit(room.d) };
}

type Ground = "black" | "image";
const GROUNDS: [Ground, string, string][] = [
  ["black", "On black", "a black panel"],
  ["image", "Over an image", "a busy image"],
];

/** A layer composed at (MARGIN, MARGIN) onto a panel that is MARGIN larger on every side. */
function Fig(p: {
  layer: ReturnType<typeof newLayer>;
  ground: Ground;
  room: Room;
  caption: ReactNode;
  alt: string;
  /** Fixed LED size at every viewport, for the enlarged copies. */
  fixed?: number;
}) {
  const pw = p.layer.w + 2 * MARGIN;
  const ph = p.layer.h + 2 * MARGIN;
  const size = p.fixed ? { m: p.fixed, t: p.fixed, d: p.fixed } : led(pw, p.room);
  const vars = {
    "--pw": pw,
    "--lx": MARGIN,
    "--ly": MARGIN,
    "--lw": p.layer.w,
    "--lh": p.layer.h,
    "--led-m": size.m,
    "--led-t": size.t,
    "--led-d": size.d,
  } as CSSProperties;
  const base = p.ground === "black" ? blackFrame(pw, ph) : busyFrame(pw, ph);
  return (
    <figure className="i-fig" style={vars}>
      <div className="i-panel">
        <img
          className="i-px"
          src={bmpUrl(composeOnto(base, p.layer, MARGIN, MARGIN))}
          width={pw}
          height={ph}
          alt={p.alt}
        />
        <div className="i-edge" aria-hidden="true" />
      </div>
      <figcaption>{p.caption}</figcaption>
    </figure>
  );
}

const SHEET_NOTE = `One flat square per LED. The dashed line marks the layer's edge and the grey line the edge of what is shown; neither is part of the frame. ${MARGIN} LEDs of what lies under the layer are shown past it on every side.`;

function frameLayer(a: Asset, frame: number) {
  const layer = newLayer(a.w, a.h);
  drawImage(layer, a, frame, 0, 0);
  return layer;
}

/* ------------------------------------------------------------------ the three states */

/** The state `still`: the one frame of a still, drawn once by one call. */
export function StillStage({ asset, formula }: { asset: Asset; formula: string }) {
  const layer = frameLayer(asset, 0);
  return (
    <section className="i-stage" aria-label="State still">
      <h3>still</h3>
      <p>
        Layer {asset.w} × {asset.h}, asset <span className="i-mono">{asset.name}</span> (
        <span className="i-mono">{asset.file}</span>, pixel <span className="i-mono">{formula}</span>), one frame. The
        widget makes one call, <span className="i-mono">draw_image(name, 0, 0, 0)</span>, in{" "}
        <span className="i-mono">pn_init</span>, and no call at any tick after it. Every pixel of the layer is the
        picture's, opaque: nothing is drawn over or around it.
      </p>
      <div className="i-views">
        {GROUNDS.map(([ground, title, under]) => (
          <Fig
            key={ground}
            layer={layer}
            ground={ground}
            room={ROOM_ONE}
            caption={title}
            alt={`The ${asset.w} by ${asset.h} still filling its layer, on ${under}`}
          />
        ))}
      </div>
      <p>{SHEET_NOTE}</p>
    </section>
  );
}

/** One frame of a gif that the scene's captured ticks show. */
export interface Shown {
  frame: number;
  ticks: string;
}

/** The state `gif`: the frames AC-9's ticks show, side by side and in order, each with its ticks. */
export function GifStage(p: { asset: Asset; formula: string; delays: string; shown: Shown[]; note: string }) {
  const { asset } = p;
  const pw = asset.w + 2 * MARGIN;
  const zoom = led(pw, ROOM_THREE).m < 3 ? led(pw, ROOM_ONE).m : 0;
  return (
    <section className="i-stage" aria-label="State gif">
      <h3>gif</h3>
      <p>
        Layer {asset.w} × {asset.h}, asset <span className="i-mono">{asset.name}</span> (
        <span className="i-mono">{asset.file}</span>, pixel <span className="i-mono">{p.formula}</span>),{" "}
        {asset.frames} frames, <span className="i-mono">delays_ms {p.delays}</span>. {p.note} A draw is one call,{" "}
        <span className="i-mono">draw_image(name, f, 0, 0)</span>, made only at a tick whose frame differs from the one
        last drawn. Each frame replaces every pixel of the one before: nothing is drawn over or around it, and nothing
        marks the layer as a gif.
      </p>
      {GROUNDS.map(([ground, title, under]) => (
        <div className="i-strip" key={ground}>
          <h4>{title}</h4>
          <div className="i-row">
            {p.shown.map((s) => (
              <Fig
                key={s.frame}
                layer={frameLayer(asset, s.frame)}
                ground={ground}
                room={ROOM_THREE}
                caption={
                  <>
                    frame {s.frame}
                    <br />
                    {s.ticks}
                  </>
                }
                alt={`Frame ${s.frame} of the ${asset.w} by ${asset.h} gif, shown at ${s.ticks}, on ${under}`}
              />
            ))}
          </div>
        </div>
      ))}
      {zoom ? (
        <div className="i-zoom">
          <p>The same frames, in order, at {zoom} CSS pixels to the LED:</p>
          {GROUNDS.map(([ground, title, under]) =>
            p.shown.map((s) => (
              <Fig
                key={`${ground}-${s.frame}`}
                layer={frameLayer(asset, s.frame)}
                ground={ground}
                room={ROOM_ONE}
                fixed={zoom}
                caption={`${title}: frame ${s.frame}, ${s.ticks}`}
                alt={`Frame ${s.frame} of the ${asset.w} by ${asset.h} gif enlarged, on ${under}`}
              />
            )),
          )}
        </div>
      ) : null}
      <p>{SHEET_NOTE}</p>
    </section>
  );
}

/** The state `no-image`: the design's rule applied to a W by H layer. */
export function NoImageStage({ w, h }: { w: number; h: number }) {
  const rule = noImage(w, h);
  const layer = newLayer(w, h);
  run(layer, rule.calls);
  const mark = rule.mark ? MARKS[rule.mark] : null;
  const whole = mark !== null && mark.w + 2 > w && mark.h + 2 > h;
  return (
    <section className="i-stage" aria-label="State no-image">
      <h3>no-image</h3>
      <p>
        Layer {w} × {h}, with no config, an image no host resolved, or an asset the host does not have.{" "}
        {mark && rule.mark ? (
          <>
            The {rule.mark} mark, {mark.w} × {mark.h}, at ({rule.mx}, {rule.my}): a picture's frame and peaks in white
            and its sun in amber, on a black ground{" "}
            {whole
              ? "that the layer clips to its own size, so the whole layer is opaque"
              : "one pixel larger on every side; every other pixel of the layer is transparent"}
            . {rule.calls.length} draw calls, the same at every tick.
          </>
        ) : (
          "The layer is wholly transparent."
        )}
      </p>
      <div className="i-views">
        {GROUNDS.map(([ground, title, under]) => (
          <Fig
            key={ground}
            layer={layer}
            ground={ground}
            room={ROOM_ONE}
            caption={title}
            alt={`The ${w} by ${h} layer in the no-image state, a small picture mark at its centre, on ${under}`}
          />
        ))}
      </div>
      <p>{SHEET_NOTE}</p>
    </section>
  );
}

/* ------------------------------------------------------------------ page */

export function Sheet(p: { screen: string; state?: string; lead: ReactNode; shots: ReactNode; children: ReactNode }) {
  return (
    <div className="i-root">
      <style>{CSS}</style>
      <main className="i-inner">
        <header className="i-head">
          <p className="i-eyebrow">Spec 384 · the built-in image widget · raw layer pixels, one square per LED</p>
          <div className="i-title">
            <h1>{p.screen}</h1>
            {p.state ? <span className="i-chip">state: {p.state}</span> : null}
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
    <section className="i-section">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

type Row = [ReactNode, ReactNode, ReactNode];

/** Three columns from tablet up; on mobile each row stacks and every value carries its column's name. */
export function Table({ head, rows }: { head: [string, string, string]; rows: Row[] }) {
  return (
    <div className="i-table" role="table">
      <div className="i-tr i-th" role="row">
        {head.map((h) => (
          <span key={h} role="columnheader">
            {h}
          </span>
        ))}
      </div>
      {rows.map((cells, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: static rows
        <div className="i-tr" role="row" key={i}>
          {cells.map((c, j) => (
            <div className="i-cell" role="cell" key={head[j]}>
              {j > 0 ? <span className="i-k">{head[j]}</span> : null}
              {c}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/** The first cell of a row: the element's name and how it is drawn. */
function Name({ name, children }: { name: string; children?: ReactNode }) {
  return (
    <>
      <span className="i-name">{name}</span>
      {children ? <span className="i-sm i-muted">{children}</span> : null}
    </>
  );
}

function Mono({ children }: { children: ReactNode }) {
  return <span className="i-mono">{children}</span>;
}

function Note({ children }: { children: ReactNode }) {
  return <span className="i-sm i-muted">{children}</span>;
}

const COLOR_NAME: Record<number, string> = {
  [COLOR.transparent]: "transparent",
  [COLOR.black]: "black, opaque",
  [COLOR.white]: "white",
  [COLOR.amber]: "amber",
};

/** A colour as the ABI writes it, 0xRRGGBBAA, with a swatch of it on black. */
function Color({ color }: { color: number }) {
  const c = color >>> 0;
  const css = `rgb(${c >>> 24} ${(c >>> 16) & 255} ${(c >>> 8) & 255} / ${(c & 255) / 255})`;
  return (
    <span className="i-color">
      <span className="i-swatch" aria-hidden="true">
        <span style={{ background: css }} />
      </span>
      <span className="i-mono">{hex(c)}</span>
      <span className="i-sm i-muted">{COLOR_NAME[c]}</span>
    </span>
  );
}

/* ------------------------------------------------------------------ the tables both screens show */

/** What the widget draws in each state of a W by H layer: the picture's one call, then the no-image calls in order. */
export function draws(w: number, h: number): Row[] {
  const rule = noImage(w, h);
  return [
    [
      <Name name="A still, or a frame of a gif">
        <Mono>draw_image(name, f, 0, 0)</Mono>, the only call
      </Name>,
      <>
        <Mono>the whole layer</Mono>
        <Note>The frames are the layer's size as the backend made them; the widget scales and pads nothing.</Note>
      </>,
      <Note>The frame's own pixels, each opaque.</Note>,
    ],
    ...rule.calls.map((c, i): Row => [
      <Name name={`No image, ${i + 1}. ${c.part}`}>
        <Mono>{c.call}</Mono>
      </Name>,
      <Mono>{args(c)}</Mono>,
      <Color color={c.color} />,
    ]),
  ];
}

const size = (m: { w: number; h: number }) => `${m.w} × ${m.h}`;

/** The rule for the no-image state at any layer size, as flow.md states it. */
export const RULE: Row[] = [
  [
    <Name name="Which mark" />,
    <>
      <Mono>
        W ≥ {MARKS.large.minW} and H ≥ {MARKS.large.minH}: the large mark, {size(MARKS.large)}
      </Mono>
      <Mono>
        otherwise, W ≥ {MARKS.small.minW} and H ≥ {MARKS.small.minH}: the small mark, {size(MARKS.small)}
      </Mono>
      <Mono>otherwise: no mark, the clear alone</Mono>
    </>,
    <Note>
      The large mark is shown where it fits with its ground whole. The manifest's minimum is 8 by 8, so every size a
      user can give the widget shows a mark.
    </Note>,
  ],
  [
    <Name name="Where the mark sits" />,
    <>
      <Mono>mx = (W − mark width) / 2, rounded down</Mono>
      <Mono>my = (H − mark height) / 2, rounded down</Mono>
    </>,
    <Note>Centred; an odd spare pixel goes to the right and below.</Note>,
  ],
  [
    <Name name="Ground" />,
    <Mono>x mx − 1, y my − 1, (mark width + 2) × (mark height + 2), filled</Mono>,
    <Note>
      One pixel of black round the mark keeps it readable over an image. It is passed as written; the host clips it at
      the layer's edge.
    </Note>,
  ],
  [
    <Name name="The rest of the layer" />,
    <Mono>draw_fill, first, with 0x00000000</Mono>,
    <Note>
      Transparent: a placement without an image hides nothing under it. The clear also removes a frame drawn before a
      later one failed.
    </Note>,
  ],
  [
    <Name name="The mark's parts" />,
    <>
      <Mono>large: frame 16 × 12; lines (1, 10)–(5, 6), (5, 6)–(8, 9), (8, 9)–(10, 7), (10, 7)–(13, 10); sun 2 × 2 at (11, 2)</Mono>
      <Mono>small: frame 8 × 8; lines (1, 6)–(3, 4), (3, 4)–(5, 6); sun one pixel at (5, 2)</Mono>
    </>,
    <Note>Offsets from (mx, my). Frame and lines white, sun amber.</Note>,
  ],
];
