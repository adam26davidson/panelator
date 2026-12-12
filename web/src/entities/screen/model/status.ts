import type { AppliedScreen, Screen, ScreenConfig } from "@/shared/api";

export type Status = "Unsaved changes" | "Saved, not applied" | "Applied";

/** Deep equality of JSON values, whatever the order of an object's keys. */
export function equalValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a).filter((k) => (a as Record<string, unknown>)[k] !== undefined);
  const kb = Object.keys(b).filter((k) => (b as Record<string, unknown>)[k] !== undefined);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => equalValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** The editor's one status (AC-16), the draft compared by value with the saved screen and the applied screen. */
export function statusOf(
  draft: { name: string; config: ScreenConfig },
  saved: Pick<Screen, "id" | "name" | "config"> | null | undefined,
  applied: Pick<AppliedScreen, "screen_id" | "config"> | null | undefined,
): Status {
  if (!saved || saved.name !== draft.name || !equalValue(saved.config, draft.config)) return "Unsaved changes";
  if (applied && applied.screen_id === saved.id && equalValue(applied.config, saved.config)) return "Applied";
  return "Saved, not applied";
}
