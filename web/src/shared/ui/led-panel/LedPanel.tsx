import {
  type HTMLAttributes,
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ledDrawer, toRgba, webgl2Available } from "./shader";

export type Look = "led" | "raw";

const STORAGE_KEY = "panelator.look";
/** Below this many CSS pixels per LED a disc and its gap cannot be told apart (spec 230 AC-15). */
const MIN_LED_SCALE = 3;

/** The look the user chose, `led` by default, remembered in `localStorage`. */
export function useLook(initial: Look = "led"): [Look, (look: Look) => void] {
  const [look, setLook] = useState<Look>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      return stored === "raw" || stored === "led" ? stored : initial;
    } catch {
      return initial;
    }
  });
  const choose = useCallback((next: Look) => {
    setLook(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // storage is unavailable: the choice lasts for this page only
    }
  }, []);
  return [look, choose];
}

/** Why the LED look cannot be drawn at this scale, or null when it can. */
function lookReason(scale: number, webgl: boolean): string | null {
  if (scale < MIN_LED_SCALE)
    return `LED look needs at least ${MIN_LED_SCALE} screen pixels per LED; this panel has ${scale}.`;
  if (!webgl) return "LED look is unavailable: this browser cannot create WebGL2.";
  return null;
}

export interface LedPanelHandle {
  /** Draws a frame (RGB, `width * height * 3` bytes), or the unlit panel for null. Never part of any state. */
  draw(frame: Uint8Array | null): void;
}

/**
 * The panel view with the two looks (spec 230 AC-15). A well holds the panel at the largest whole number of CSS pixels
 * per LED that fits (spec 115's rule). The canvas's backing store is that scale times the device pixel ratio. `look` is
 * the wanted look; the drawn one is on `data-look`, and `data-webgl="unavailable"` says WebGL2 could not be created.
 * `overlay` is drawn over the canvas in CSS pixels and is never part of the frame.
 */
export function LedPanel({
  panel,
  look,
  label,
  handle,
  overlay,
  onSupport,
  style,
  ...box
}: {
  panel: { width: number; height: number };
  look: Look;
  label: string;
  handle?: Ref<LedPanelHandle>;
  overlay?: (scale: number) => ReactNode;
  /** Told the scale and why the LED look is unavailable (null when it is available). */
  onSupport?: (support: { scale: number; reason: string | null }) => void;
} & Omit<HTMLAttributes<HTMLDivElement>, "children">) {
  const well = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [scale, setScale] = useState(1);
  const [scrolls, setScrolls] = useState(false);
  const webgl = webgl2Available();
  const [glFailed, setGlFailed] = useState(false);
  const reason = lookReason(scale, webgl && !glFailed);
  const drawn: Look = look === "led" && reason === null ? "led" : "raw";
  const dpr = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
  const last = useRef<Uint8Array | null | undefined>(undefined);
  const drawer = useRef<((frame: Uint8Array | null) => void) | null>(null);

  useLayoutEffect(() => {
    const el = well.current;
    if (!el) return;
    const fit = () => {
      const cs = getComputedStyle(el);
      const room =
        el.clientWidth - Number.parseFloat(cs.paddingLeft || "0") - Number.parseFloat(cs.paddingRight || "0") - 2;
      const next = Math.max(1, Math.floor(room / panel.width));
      setScale(next);
      setScrolls(next * panel.width > room);
    };
    fit();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [panel.width]);

  const told = useRef(onSupport);
  told.current = onSupport;
  useEffect(() => told.current?.({ scale, reason }), [scale, reason]);

  // The drawer of the current canvas, made when the first frame arrives (a canvas is never touched before that).
  const ensure = useCallback((): ((frame: Uint8Array | null) => void) | null => {
    const el = canvas.current;
    if (!el) return null;
    if (drawn === "led") {
      let made: ((frame: Uint8Array | null) => void) | null = null;
      try {
        made = ledDrawer(el, panel, scale * dpr);
      } catch {
        made = null;
      }
      if (!made) setGlFailed(true);
      drawer.current = made;
      return made;
    }
    const context = el.getContext("2d");
    if (!context) return null;
    const small = document.createElement("canvas");
    small.width = panel.width;
    small.height = panel.height;
    const smallContext = small.getContext("2d");
    context.imageSmoothingEnabled = false;
    const draw = (frame: Uint8Array | null) => {
      const rgba = frame ? toRgba(frame, panel.width, panel.height) : new Uint8Array(panel.width * panel.height * 4);
      smallContext?.putImageData(new ImageData(new Uint8ClampedArray(rgba), panel.width, panel.height), 0, 0);
      context.imageSmoothingEnabled = false;
      context.drawImage(small, 0, 0, el.width, el.height);
    };
    drawer.current = draw;
    return draw;
  }, [drawn, scale, dpr, panel]);

  // A new canvas (look, size or ratio changed) draws the last frame again.
  useEffect(() => {
    drawer.current = null;
    if (last.current !== undefined) ensure()?.(last.current);
  }, [ensure]);

  useImperativeHandle(
    handle,
    () => ({
      draw(frame) {
        last.current = frame;
        (drawer.current ?? ensure())?.(frame);
      },
    }),
    [ensure],
  );

  const width = panel.width * scale;
  const height = panel.height * scale;
  return (
    <div
      ref={well}
      {...(scrolls ? { tabIndex: 0, role: "group", "aria-label": "Panel" } : {})}
      data-look={drawn}
      data-scale={scale}
      {...(webgl && !glFailed ? {} : { "data-webgl": "unavailable" })}
      className="-mx-4 overflow-x-auto border-y-(length:--line) border-border bg-surface py-3 tablet:mx-[0px] tablet:rounded-md tablet:border-(length:--line) tablet:p-4"
    >
      <div className="mx-auto w-fit border-(length:--line) border-border-strong bg-panel-off">
        <div {...box} className="relative isolate" style={{ ...style, width, height }}>
          <canvas
            key={`${drawn}-${scale}-${dpr}`}
            ref={canvas}
            role="img"
            aria-label={label}
            width={Math.round(width * dpr)}
            height={Math.round(height * dpr)}
            className="block max-w-none bg-panel-off"
            style={{ width, height }}
          />
          {overlay?.(scale)}
        </div>
      </div>
    </div>
  );
}
