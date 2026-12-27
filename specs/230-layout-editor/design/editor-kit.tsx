// Shared pieces of spec 230's design stories. Not a story file.
//
// `@panelator/web` is on main, so the frame, the heading, the buttons and the router providers are the app's own
// components, imported from its source, and the classes are the app's Tailwind utilities (design.css loads the app's
// token set and adds this design's tokens). The engine does not run in the stories (spec 230 section 7): the panel
// draws the golden frame of the clock (sdk/conformance/golden/clock-default/tick-0.png) enlarged without smoothing,
// once per placement, in raw pixels and in a still of the LED look. flow.md maps every piece here to its slice.
import { type CSSProperties, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import clockTick0 from "../../../sdk/conformance/golden/clock-default/tick-0.png";
import { WithProviders } from "../../../web/src/shared/lib/index.ts";
import { Frame } from "../../../web/src/shared/ui/index.ts";
import "./design.css";

/** The app's frame with the router it needs. Every story renders inside it. */
export function Screen({ children }: { children: ReactNode }) {
  return (
    <div className="design-root">
      <WithProviders>
        <Frame>{children}</Frame>
      </WithProviders>
    </div>
  );
}

/** A full-width screen's main region (spec 115's wide column): at most 1376px plus the frame's side padding. */
export function WideColumn({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto flex w-full max-w-[calc(var(--size-wide)+2*var(--pad-x))] flex-col gap-6 px-(--pad-x) pt-6 pb-12 [--pad-x:var(--space-4)] tablet:pt-8 tablet:[--pad-x:var(--space-6)] desktop:[--pad-x:var(--space-8)]">
      {children}
    </div>
  );
}

/** A group's heading: the eyebrow look, as an `h2`. */
export function GroupHeading({ children, id }: { children: ReactNode; id?: string }) {
  return (
    <h2 id={id} className="text-sm font-semibold tracking-wide text-muted uppercase">
      {children}
    </h2>
  );
}

/* ------------------------------------------------------------------ marks */

/** A 12px state mark before a word; decorative, the word carries the meaning. */
export function Dot({ look }: { look: "ok" | "warn" | "ring" | "muted" | "danger" }) {
  const cls = {
    ok: "border-ok bg-ok",
    warn: "border-warn bg-warn",
    ring: "border-border-strong",
    muted: "border-border bg-border",
    danger: "border-danger bg-danger",
  }[look];
  return <span aria-hidden="true" className={`size-3 flex-none rounded-full border-(length:--line-focus) ${cls}`} />;
}

/** The connection state, by word and mark: a filled green dot for Connected, a hollow ring for Offline. */
export function Connection({ connected }: { connected: boolean }) {
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      <Dot look={connected ? "ok" : "ring"} />
      <span className={connected ? "text-text" : "text-muted"}>{connected ? "Connected" : "Offline"}</span>
    </span>
  );
}

/** A small outlined tag: `default`, `no preview`, `not in catalogue`, a problem count. 14px. */
export function Tag({ children, tone }: { children: ReactNode; tone?: "danger" | "warn" }) {
  const cls =
    tone === "danger" ? "border-danger text-danger" : tone === "warn" ? "border-warn text-warn" : "border-border-strong text-muted";
  return (
    <span className={`inline-flex items-center rounded-sm border-(length:--line) px-2 text-sm leading-normal whitespace-nowrap ${cls}`}>
      {children}
    </span>
  );
}

/** A message region: a bordered box on the surface with a 4px bar in its tone at the start. */
export function Message({
  tone,
  title,
  children,
  role = "status",
}: {
  tone: "ok" | "warn" | "danger" | "info";
  title: string;
  children?: ReactNode;
  role?: "status" | "alert";
}) {
  const bar = { ok: "bg-ok", warn: "bg-warn", danger: "bg-danger", info: "bg-accent" }[tone];
  return (
    <div
      role={role}
      className="relative flex flex-col gap-2 overflow-hidden rounded-md border-(length:--line) border-border bg-surface py-3 pr-4 pl-6"
    >
      <span aria-hidden="true" className={`absolute inset-y-[0px] left-[0px] w-1 ${bar}`} />
      <p className="font-semibold leading-tight">{title}</p>
      {children}
    </div>
  );
}

/** A button in the danger look (delete): outlined, danger text. 44px tall like the app's buttons. */
export function DangerButton({ children }: { children: ReactNode }) {
  return (
    <button
      type="button"
      className="inline-flex min-h-tap cursor-pointer items-center justify-center rounded-sm border-(length:--line) border-danger bg-transparent px-6 font-semibold leading-tight text-danger hover:bg-raised"
    >
      {children}
    </button>
  );
}

/** A two-way segmented switch: a radio group drawn as one bar of two 44px segments. */
export function Segmented({
  label,
  options,
  value,
  disabled,
}: {
  label: string;
  options: [string, string];
  value: string;
  disabled?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="grid grid-cols-2 overflow-hidden rounded-sm border-(length:--line) border-border-strong tablet:inline-grid">
      {options.map((o) => {
        const on = o === value;
        const off = disabled === o;
        return (
          <button
            key={o}
            type="button"
            role="radio"
            aria-checked={on}
            aria-disabled={off || undefined}
            className={`min-h-tap px-4 text-base font-semibold whitespace-nowrap ${
              on ? "bg-accent text-on-accent" : off ? "cursor-not-allowed text-muted" : "cursor-pointer text-text hover:bg-raised"
            }`}
          >
            {o}
          </button>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ the panel view with the two looks */

export interface Panel {
  width: number;
  height: number;
}

export interface Placed {
  id: string;
  widget: { namespace: string; name: string; version: string };
  x: number;
  y: number;
  width: number;
  height: number;
  z: number;
  config: Record<string, unknown>;
  /** `clock`: drawn from the golden frame; `missing`: no module row (AC-4); `unknown`: not in the catalogue. */
  preview: "clock" | "missing" | "unknown";
}

/** Draw order (spec 210): ascending `z`, equal `z` in array order. */
export function drawOrder(placements: Placed[]): Placed[] {
  return placements.map((p, i) => ({ p, i })).sort((a, b) => a.p.z - b.p.z || a.i - b.i).map((e) => e.p);
}

// The clock's default config, at 64 × 32, draws its ground (the opaque black block around its ink) at x 0, y 3,
// 64 × 26 of its layer, and nothing outside it (spec 216's design). So a clock placed in front covers the clock
// behind it exactly over that block: the stand-in crops the golden frame to it.
const GROUND = { x: 0, y: 3, width: 64, height: 26 };

function FrameLayer({ placements, scale }: { placements: Placed[]; scale: number }) {
  return (
    <>
      {drawOrder(placements)
        .filter((p) => p.preview === "clock")
        .map((p) => (
          <div
            key={p.id}
            className="absolute overflow-hidden"
            style={{
              left: (p.x + GROUND.x) * scale,
              top: (p.y + GROUND.y) * scale,
              width: GROUND.width * scale,
              height: GROUND.height * scale,
            }}
          >
            <img
              src={clockTick0}
              alt=""
              width={64}
              height={32}
              className="block max-w-none [image-rendering:pixelated]"
              style={{ width: 64 * scale, height: 32 * scale, marginLeft: -GROUND.x * scale, marginTop: -GROUND.y * scale }}
            />
          </div>
        ))}
    </>
  );
}

/**
 * The panel view of the editor (`shared/ui/led-panel` draws the frame in either look; `widgets/screen-editor` adds
 * outlines, the handle and the hatched `missing` fill over it). The well and the scale rule are spec 115's PanelView:
 * the largest whole number of CSS pixels per LED at which the panel fits the well's content width less the two edge
 * lines, at least 1. Below 3 the LED look is not drawn (AC-15).
 */
export function LedPanel({
  panel,
  placements,
  look,
  selected,
  outlines,
  lit = true,
  label,
  onScale,
}: {
  panel: Panel;
  placements: Placed[];
  look: "led" | "raw";
  selected?: string;
  /** Outlines and the handle are drawn only while the draft is shown (AC-14). */
  outlines: boolean;
  /** False while loading: the panel's place is held at its size, unlit. */
  lit?: boolean;
  label: string;
  onScale?: (scale: number) => void;
}) {
  const well = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const el = well.current;
    if (!el) return;
    const fit = () => {
      const cs = getComputedStyle(el);
      const room = el.clientWidth - Number.parseFloat(cs.paddingLeft) - Number.parseFloat(cs.paddingRight) - 2;
      const next = Math.max(1, Math.floor(room / panel.width));
      setScale(next);
      onScale?.(next);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [panel.width, onScale]);
  const led = look === "led" && scale >= 3;
  const size = { width: panel.width * scale, height: panel.height * scale, "--led": `${scale}px` } as CSSProperties;
  const order = drawOrder(placements);
  const sel = placements.find((p) => p.id === selected);
  return (
    <div
      ref={well}
      className="-mx-4 overflow-x-auto border-y-(length:--line) border-border bg-surface py-3 tablet:mx-[0px] tablet:rounded-md tablet:border-(length:--line) tablet:p-4"
    >
      <div className="mx-auto w-fit border-(length:--line) border-border-strong bg-panel-off">
        {/* The app: one focusable element (tabindex 0) holding the canvas (role img, this label) and the overlay. */}
        <div
          role="img"
          aria-label={label}
          tabIndex={outlines ? 0 : undefined}
          className="relative isolate"
          style={size}
        >
          {lit && (
            <>
              <div className="absolute inset-[0px] overflow-hidden" style={led ? DISCS : undefined}>
                <FrameLayer placements={placements} scale={scale} />
              </div>
              {led && (
                <div aria-hidden="true" className="led-glow absolute inset-[0px] overflow-hidden">
                  <FrameLayer placements={placements} scale={scale} />
                </div>
              )}
            </>
          )}
          {lit &&
            order
              .filter((p) => p.preview !== "clock")
              .map((p) => (
                <div
                  key={p.id}
                  className="hatch absolute flex items-center justify-center"
                  style={{ left: p.x * scale, top: p.y * scale, width: p.width * scale, height: p.height * scale }}
                >
                  <span className="rounded-sm bg-surface px-2 text-sm font-semibold text-text">no preview</span>
                </div>
              ))}
          {outlines &&
            order
              .filter((p) => p.id !== selected)
              .map((p) => (
                <div
                  key={p.id}
                  aria-hidden="true"
                  className="pointer-events-none absolute border-(length:--line) border-dashed border-placement shadow-[0_0_0_1px_var(--color-panel-off)]"
                  style={{ left: p.x * scale, top: p.y * scale, width: p.width * scale, height: p.height * scale }}
                />
              ))}
          {outlines && sel && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute border-(length:--line-focus) border-select shadow-[0_0_0_1px_var(--color-panel-off),inset_0_0_0_1px_var(--color-panel-off)]"
              style={{ left: sel.x * scale, top: sel.y * scale, width: sel.width * scale, height: sel.height * scale }}
            >
              {sel.preview !== "unknown" && (
                // The handle: a 14px square centred on the bottom-right corner, select-coloured with a black edge. Its
                // hit area is 44 × 44 CSS pixels centred on the same point (spec 230 section 7; flow.md).
                <span className="absolute right-[-9px] bottom-[-9px] size-[14px] border-(length:--line) border-panel-off bg-select" />
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * The disc mask of the LED look's still: each cell keeps a centred disc of diameter 0.75 of the cell, the rest is
 * black. Inline, as the stories' stylesheet build drops a custom property inside a mask's gradient.
 */
const DISCS: CSSProperties = {
  maskImage:
    "radial-gradient(circle at center, #000 calc(var(--led) * 0.375 - 0.5px), transparent calc(var(--led) * 0.375 + 0.5px))",
  maskSize: "var(--led) var(--led)",
  maskRepeat: "repeat",
};

/* ------------------------------------------------------------------ fixtures shared by the stories */

export const CLOCK = { namespace: "panelator", name: "clock", version: "0.1.0" };

export const PANEL: Panel = { width: 128, height: 64 };

/** Two clocks that overlap: clock-2 in front, selected in the stories. */
export const TWO_CLOCKS: Placed[] = [
  { id: "clock-1", widget: CLOCK, x: 0, y: 0, width: 64, height: 32, z: 0, config: {}, preview: "clock" },
  {
    id: "clock-2",
    widget: CLOCK,
    x: 40,
    y: 22,
    width: 64,
    height: 32,
    z: 1,
    config: { show_seconds: true },
    preview: "clock",
  },
];
