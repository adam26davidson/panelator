import type { StatePaths } from "../state/paths.ts";
import { openIndex } from "./index.ts";

export const LIVENESS_WINDOW_MS = 7 * 24 * 3600_000;

export interface LivenessRelease { at: string; issue: number | null; from: string }

/** Spec 282 AC-4: the `chain.transition` events with `event: "liveness_expired"` in the 7 days up to `now`, oldest first. Reads only. */
export function livenessReleases(paths: StatePaths, now: Date): LivenessRelease[] {
  const since = new Date(now.getTime() - LIVENESS_WINDOW_MS).toISOString();
  const db = openIndex(paths, { readOnly: true });
  try {
    const rows = db.prepare("SELECT at, issue, payload FROM events WHERE kind = 'chain.transition' AND at >= ? AND at <= ? ORDER BY at, rowid").all(since, now.toISOString()) as { at: string; issue: number | null; payload: string }[];
    const out: LivenessRelease[] = [];
    for (const r of rows) {
      const p = JSON.parse(r.payload) as { event?: string; from?: string };
      if (p.event === "liveness_expired") out.push({ at: r.at, issue: r.issue, from: p.from ?? "?" });
    }
    return out;
  } finally {
    db.close();
  }
}
