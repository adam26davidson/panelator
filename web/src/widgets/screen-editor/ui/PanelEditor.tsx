import { type RefObject, useCallback, useRef } from "react";
import { CHIP } from "@/entities/board";
import { canResize, drawOrder, useDraftStore } from "@/entities/screen";
import { manifestFor } from "@/entities/widget";
import type { Placement, WidgetManifest } from "@/shared/api";
import { Dot, LedPanel, type LedPanelHandle, type Look } from "@/shared/ui";
import { onHandle, topmostAt } from "../model/geometry";

/** The tap size token (`--size-tap`), read from the stylesheet so the handle's hit area is the design's 44px. */
function tapSize(): number {
  const v = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--size-tap"));
  return Number.isFinite(v) && v > 0 ? v : 44;
}

type Gesture = { kind: "move" | "resize"; id: string; px: number; py: number; from: Placement; moved: boolean };

const outline = (p: Placement, scale: number) => ({
  left: p.x * scale,
  top: p.y * scale,
  width: p.width * scale,
  height: p.height * scale,
});

/**
 * The panel view with the editor's overlay: outlines, the handle, the hatched `missing` fill, pointer selection, drag
 * move and resize by whole LEDs, and the keys (spec 230 AC-9, flow.md "Pointer and keys"). Read-only when `editable` is false.
 */
export function PanelEditor({
  panel,
  placements,
  missing,
  catalogue,
  selected,
  editable,
  look,
  label,
  describedBy,
  handle,
  id,
  onSupport,
  say,
  notes = {},
  stopped = new Set<string>(),
}: {
  panel: { width: number; height: number };
  placements: Placement[];
  missing: ReadonlySet<string>;
  catalogue: WidgetManifest[];
  selected: string | null;
  editable: boolean;
  look: Look;
  label: string;
  describedBy: string;
  handle: RefObject<LedPanelHandle | null>;
  id: string;
  onSupport: (s: { scale: number; reason: string | null }) => void;
  say: (text: string) => void;
  /** AC-15's note on a placement's outline while its image is not ready. */
  notes?: Record<string, "loading image" | "image failed">;
  /** The placements the board stopped that are shown: outlined in the danger colour with a chip (spec 382 AC-12). */
  stopped?: ReadonlySet<string>;
}) {
  const store = useDraftStore;
  const scaleRef = useRef(1);
  const gesture = useRef<Gesture | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const sizeOf = useCallback((p: Placement) => manifestFor(catalogue, p.widget)?.size, [catalogue]);
  const current = (pid: string) => store.getState().draft?.config.placements.find((p) => p.id === pid);
  const announceEnd = (pid: string, kind: "move" | "resize") => {
    const p = current(pid);
    if (p)
      say(kind === "move" ? `${p.id} moved to x ${p.x}, y ${p.y}.` : `${p.id} resized to ${p.width} by ${p.height}.`);
  };
  const announceLater = (pid: string, kind: "move" | "resize") => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => announceEnd(pid, kind), 500);
  };

  const select = (p: Placement | undefined) => {
    store.getState().select(p?.id ?? null);
    if (p) {
      const m = manifestFor(catalogue, p.widget);
      say(`${p.id} selected, ${m?.name ?? p.widget.name} at x ${p.x}, y ${p.y}, ${p.width} by ${p.height}.`);
    }
  };

  const local = (e: React.PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { px: e.clientX - r.left, py: e.clientY - r.top };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!editable || e.button > 0) return;
    const { px, py } = local(e);
    const scale = scaleRef.current;
    const live = store.getState();
    const sel = live.draft?.config.placements.find((p) => p.id === live.selected);
    if (sel && canResize(sizeOf(sel)) && onHandle(sel, scale, px, py, tapSize())) {
      gesture.current = { kind: "resize", id: sel.id, px: e.clientX, py: e.clientY, from: sel, moved: false };
    } else {
      const hit = topmostAt(
        live.draft?.config.placements ?? placements,
        Math.floor(px / scale),
        Math.floor(py / scale),
      );
      select(hit);
      gesture.current = hit
        ? { kind: "move", id: hit.id, px: e.clientX, py: e.clientY, from: hit, moved: false }
        : null;
    }
    if (gesture.current) e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g) {
      // The cursor says what a press here does: resize over the handle, move over a placement, nothing elsewhere.
      const { px, py } = local(e);
      const scale = scaleRef.current;
      const live = store.getState();
      const sel = live.draft?.config.placements.find((p) => p.id === live.selected);
      const over = sel && canResize(sizeOf(sel)) && onHandle(sel, scale, px, py, tapSize());
      const hit = topmostAt(
        live.draft?.config.placements ?? placements,
        Math.floor(px / scale),
        Math.floor(py / scale),
      );
      e.currentTarget.style.cursor = over ? "nwse-resize" : hit ? "move" : "default";
      return;
    }
    const scale = scaleRef.current;
    const dx = Math.round((e.clientX - g.px) / scale);
    const dy = Math.round((e.clientY - g.py) / scale);
    if (dx === 0 && dy === 0 && !g.moved) return;
    g.moved = true;
    const s = store.getState();
    if (g.kind === "move") s.move(g.id, g.from.x + dx, g.from.y + dy);
    else s.resize(g.id, g.from.width + dx, g.from.height + dy, sizeOf(g.from));
  };

  const onPointerUp = () => {
    const g = gesture.current;
    gesture.current = null;
    if (g?.moved) announceEnd(g.id, g.kind);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!editable) return;
    const s = store.getState();
    if (e.key === "Escape") return s.select(null);
    const chosen = s.selected;
    const sel = chosen ? current(chosen) : undefined;
    if (!sel) return;
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      s.remove(sel.id);
      say(`${sel.id} deleted.`);
      return;
    }
    const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!dir) return;
    e.preventDefault();
    const step = e.shiftKey ? 8 : 1;
    const [dx, dy] = dir as [number, number];
    if (e.altKey) {
      if (!canResize(sizeOf(sel))) return;
      // left and right change the width, up and down the height
      s.resize(sel.id, sel.width + dx * step, sel.height + dy * step, sizeOf(sel));
      announceLater(sel.id, "resize");
    } else {
      s.move(sel.id, sel.x + dx * step, sel.y + dy * step);
      announceLater(sel.id, "move");
    }
  };

  const interactive = editable
    ? {
        role: "application",
        "aria-roledescription": "panel editor",
        tabIndex: 0,
        onPointerDown,
        onPointerMove,
        onPointerUp,
        onPointerCancel: onPointerUp,
        onKeyDown,
      }
    : { role: "group" };
  return (
    <LedPanel
      panel={panel}
      look={look}
      label={label}
      handle={handle}
      id={id}
      aria-label={label}
      aria-describedby={describedBy}
      style={{ touchAction: "none" }}
      onSupport={(s) => {
        scaleRef.current = s.scale;
        onSupport(s);
      }}
      overlay={(scale) => (
        <>
          {placements
            .filter((p) => missing.has(p.id) && notes[p.id] === undefined)
            .map((p) => (
              <div
                key={`h-${p.id}`}
                className="hatch pointer-events-none absolute flex items-center justify-center"
                style={outline(p, scale)}
              >
                <span className="rounded-sm bg-surface px-2 text-sm font-semibold text-text">no preview</span>
              </div>
            ))}
          {placements
            .filter((p) => notes[p.id] !== undefined)
            .map((p) => (
              <div
                key={`n-${p.id}`}
                aria-hidden="true"
                data-note={p.id}
                className="pointer-events-none absolute flex items-center justify-center"
                style={outline(p, scale)}
              >
                <span className="inline-flex items-center gap-2 rounded-sm bg-surface px-2 text-sm font-semibold whitespace-nowrap text-text">
                  <Dot look={notes[p.id] === "image failed" ? "danger" : "ring"} />
                  {notes[p.id]}
                </span>
              </div>
            ))}
          {drawOrder(placements)
            .filter((p) => p.id !== selected && (editable || stopped.has(p.id)))
            .map((p) => (
              <div
                key={`o-${p.id}`}
                aria-hidden="true"
                data-outline={p.id}
                className={`pointer-events-none absolute shadow-[0_0_0_1px_var(--color-panel-off)] ${
                  stopped.has(p.id)
                    ? "border-(length:--line-focus) border-danger"
                    : "border-(length:--line) border-dashed border-placement"
                }`}
                style={outline(p, scale)}
              />
            ))}
          {editable &&
            placements
              .filter((p) => p.id === selected)
              .map((p) => (
                <div
                  key={`s-${p.id}`}
                  aria-hidden="true"
                  data-selection={p.id}
                  className="pointer-events-none absolute border-(length:--line-focus) border-select shadow-[0_0_0_1px_var(--color-panel-off),inset_0_0_0_1px_var(--color-panel-off)]"
                  style={outline(p, scale)}
                >
                  {canResize(sizeOf(p)) && (
                    <span
                      data-handle=""
                      className="absolute right-[-9px] bottom-[-9px] size-[14px] border-(length:--line) border-panel-off bg-select"
                    />
                  )}
                </div>
              ))}
          {drawOrder(placements)
            .filter((p) => stopped.has(p.id))
            .map((p) => (
              <div
                key={`x-${p.id}`}
                aria-hidden="true"
                data-stopped={p.id}
                className="pointer-events-none absolute"
                style={outline(p, scale)}
              >
                <span className="absolute top-1 left-1 inline-flex items-center gap-2 rounded-sm bg-surface px-2 text-sm font-semibold whitespace-nowrap text-text">
                  <Dot look="danger" />
                  {CHIP}
                </span>
              </div>
            ))}
        </>
      )}
      {...interactive}
    />
  );
}
