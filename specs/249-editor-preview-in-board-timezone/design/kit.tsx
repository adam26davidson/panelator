// Shared pieces of spec 249's design stories. Not a story file.
//
// `@panelator/web` is on main, so the frame, the column, the switches, the marks, the buttons and the message box are
// the app's own components, imported from its source, and the classes are the app's Tailwind utilities (design.css
// loads the app's token set). The engine does not run in the stories (spec 249 section 7): as in spec 230's design,
// the panel draws the golden frame of the clock (sdk/conformance/golden/clock-default/tick-0.png) enlarged without
// smoothing, once per placement, in raw pixels and in a still of the LED look. The app's `LedPanel` draws with WebGL2
// and the engine's frames, which a story does not run, so the panel is redrawn here exactly as spec 230's design kit
// draws it.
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
}

/** Draw order (spec 210): ascending `z`, equal `z` in array order. */
export function drawOrder(placements: Placed[]): Placed[] {
  return placements
    .map((p, i) => ({ p, i }))
    .sort((a, b) => a.p.z - b.p.z || a.i - b.i)
    .map((e) => e.p);
}

// The clock's default config, at 64 × 32, draws its ground (the opaque black block around its ink) at x 0, y 3,
// 64 × 26 of its layer, and nothing outside it (spec 216's design). The stand-in crops the golden frame to it.
const GROUND = { x: 0, y: 3, width: 64, height: 26 };

function FrameLayer({ placements, scale }: { placements: Placed[]; scale: number }) {
  return (
    <>
      {drawOrder(placements).map((p) => (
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
 * The panel view of the editor, as spec 230's design draws it: the well, the scale rule of spec 115's PanelView (the
 * largest whole number of CSS pixels per LED at which the panel fits), the outlines and the handle while the draft is
 * shown. `lit` false holds the panel's place at its size, unlit: the state `pending` of this design (spec 249 AC-2).
 */
export function LedPanel({
  panel,
  placements,
  look,
  selected,
  outlines,
  lit = true,
  label,
}: {
  panel: Panel;
  placements: Placed[];
  look: "led" | "raw";
  selected?: string;
  outlines: boolean;
  lit?: boolean;
  label: string;
}) {
  const well = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const el = well.current;
    if (!el) return;
    const fit = () => {
      const cs = getComputedStyle(el);
      const room = el.clientWidth - Number.parseFloat(cs.paddingLeft) - Number.parseFloat(cs.paddingRight) - 2;
      setScale(Math.max(1, Math.floor(room / panel.width)));
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [panel.width]);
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
        <div role="img" aria-label={label} tabIndex={outlines ? 0 : undefined} className="relative isolate" style={size}>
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
              <span className="absolute right-[-9px] bottom-[-9px] size-[14px] border-(length:--line) border-panel-off bg-select" />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** The disc mask of the LED look's still: each cell keeps a centred disc of diameter 0.75 of the cell. */
const DISCS: CSSProperties = {
  maskImage:
    "radial-gradient(circle at center, #000 calc(var(--led) * 0.375 - 0.5px), transparent calc(var(--led) * 0.375 + 0.5px))",
  maskSize: "var(--led) var(--led)",
  maskRepeat: "repeat",
};

/* ------------------------------------------------------------------ fixtures shared by the stories */

export const CLOCK = { namespace: "panelator", name: "clock", version: "0.1.0" };

export const PANEL: Panel = { width: 128, height: 64 };

/**
 * Two clocks that overlap, as in spec 230's design: clock-1 with the default config (`timezone` `board`), clock-2 in
 * front with seconds shown. Both follow the board's timezone, which is what this design is about.
 */
export const TWO_CLOCKS: Placed[] = [
  { id: "clock-1", widget: CLOCK, x: 0, y: 0, width: 64, height: 32, z: 0, config: {} },
  { id: "clock-2", widget: CLOCK, x: 40, y: 22, width: 64, height: 32, z: 1, config: { show_seconds: true } },
];
