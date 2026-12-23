import type { LogLine } from "@panelator/simulator";
import { useSyncExternalStore } from "react";
import type { AppliedScreen, Placement } from "@/shared/api";

/** The newest entries of one placement that the preview keeps (spec 382 AC-5). */
export const PREVIEW_LOG_CAP = 200;

/** One entry of a placement's preview log: a line, or a mark that a new scene started. `at` is the browser's time. */
export type PreviewEntry =
  | { kind: "line"; level: LogLine["level"]; text: string; at: number }
  | { kind: "restart"; at: number };

const widgetOf = (p: Pick<Placement, "widget">) => `${p.widget.namespace}/${p.widget.name}@${p.widget.version}`;
const NONE: readonly PreviewEntry[] = [];

/**
 * The lines the draft's widgets wrote in the preview, by the draft placement's `id` (spec 382 AC-5). Kept in the browser
 * only, never persisted or sent. It follows the rules of `DraftStores` (spec 378 AC-18) without importing it.
 */
export class PreviewLog {
  readonly #entries = new Map<string, readonly PreviewEntry[]>();
  readonly #held = new Map<string, string>();
  readonly #listeners = new Set<() => void>();
  #opening: number | undefined;

  /** Drops the entries of another opening, of an `id` no longer placed, and of an `id` whose widget changed. */
  reconcile(opening: number, placements: readonly Pick<Placement, "id" | "widget">[]): void {
    let changed = false;
    if (this.#opening !== opening) {
      changed = this.#entries.size > 0;
      this.#entries.clear();
      this.#held.clear();
    }
    this.#opening = opening;
    const next = new Map(placements.map((p) => [p.id, widgetOf(p)]));
    for (const id of [...this.#held.keys()])
      if (next.get(id) !== this.#held.get(id)) {
        this.#held.delete(id);
        changed = this.#entries.delete(id) || changed;
      }
    for (const [id, widget] of next) this.#held.set(id, widget);
    if (changed) this.#emit();
  }

  /** Adds a restart entry to each held `id` in `ids`, except where its last entry is already one. */
  started(ids: readonly string[], at = Date.now()): void {
    let changed = false;
    for (const id of ids) {
      if (!this.#held.has(id)) continue;
      const have = this.#entries.get(id) ?? NONE;
      if (have.at(-1)?.kind === "restart") continue;
      this.#entries.set(id, [...have, { kind: "restart", at } as PreviewEntry].slice(-PREVIEW_LOG_CAP));
      changed = true;
    }
    if (changed) this.#emit();
  }

  /** Adds a line to an `id` the last `reconcile` held; any other `id` keeps nothing. */
  add(id: string, level: LogLine["level"], text: string, at = Date.now()): void {
    if (!this.#held.has(id)) return;
    const have = this.#entries.get(id) ?? NONE;
    this.#entries.set(id, [...have, { kind: "line", level, text, at } as PreviewEntry].slice(-PREVIEW_LOG_CAP));
    this.#emit();
  }

  entries(id: string): readonly PreviewEntry[] {
    return this.#entries.get(id) ?? NONE;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  #emit(): void {
    for (const listener of [...this.#listeners]) {
      try {
        listener();
      } catch {
        // a listener that throws must not reach the engine's callback
      }
    }
  }
}

/** The log of the open draft: in this module and `usePreview.ts` only. */
export const previewLog = new PreviewLog();

/**
 * An `onLog` for the engine of a scene built from `ids` (the draft's placement ids in the scene's order). It never
 * throws.
 */
export function logSink(log: PreviewLog, ids: readonly string[]): (line: LogLine) => void {
  return (line) => {
    try {
      const id = ids[line.placement];
      if (id !== undefined) log.add(id, line.level, String(line.text));
    } catch {
      // never throws
    }
  };
}

/** One placement's entries, followed live. */
export function usePreviewEntries(id: string | undefined): readonly PreviewEntry[] {
  return useSyncExternalStore(
    previewLog.subscribe,
    () => (id === undefined ? NONE : previewLog.entries(id)),
    () => NONE,
  );
}

/** Whether a draft placement is on the board: the applied screen has a placement of its `id` with the same widget. */
export function isOnBoard(placement: Pick<Placement, "id" | "widget">, applied: AppliedScreen | undefined): boolean {
  const there = applied?.config.placements.find((p) => p.id === placement.id);
  return there !== undefined && widgetOf(there) === widgetOf(placement);
}
