// The run log and the schedule model (spec 449 AC-15, AC-19). Nothing here reads a clock or a file.

export type RunOutcome = "stored" | "deferred" | "failed" | "store-failed" | "interrupted";

export interface RunLine {
  format: "panelator-recovery-run"; version: 1; run: string; started_at: string; ended_at: string; checkpoint: string | null;
  outcome: RunOutcome; reasons: string[]; point: string | null; dataset_ids: string[]; files: number; bytes: number;
  bytes_added: number | null; next_check_at: string | null;
}

export const RUN_FORMAT = "panelator-recovery-run";

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function isLine(j: unknown): j is RunLine {
  return isObj(j) && j.format === RUN_FORMAT && j.version === 1 && typeof j.run === "string" && typeof j.outcome === "string"
    && Array.isArray(j.dataset_ids) && (j.checkpoint === null || typeof j.checkpoint === "string");
}

/** The lines of a run log. A line that does not parse, and a last line without its newline, are skipped and counted. */
export function parseRunLog(text: string): { lines: RunLine[]; skipped: number } {
  const parts = text.split("\n");
  const last = parts.pop() ?? "";
  let skipped = last === "" ? 0 : 1;
  const lines: RunLine[] = [];
  for (const p of parts) {
    if (p === "") continue;
    try { const j: unknown = JSON.parse(p); if (isLine(j)) lines.push(j); else skipped++; } catch { skipped++; }
  }
  return { lines, skipped };
}

/** The checkpoint of the newest `stored` line whose set held the dataset, or null. */
export function lastSuccess(lines: RunLine[], dataset: string): string | null {
  let best: string | null = null;
  for (const l of lines) {
    if (l.outcome !== "stored" || l.checkpoint === null || !l.dataset_ids.includes(dataset)) continue;
    if (best === null || l.checkpoint > best) best = l.checkpoint;
  }
  return best;
}

export type DueState = "on-creation" | "never-run" | "overdue" | "due" | "current";
export interface DueCapture { dataset: string; interval_s: number | null; rpo_s: number }
export interface DueRow { dataset: string; state: DueState; age_s: number | null; missed: number; last_success: string | null }

/** For each capture of a plan, whether it is due or overdue, from the run log and the given time. It reads no clock. */
export function due(captures: DueCapture[], lines: RunLine[], nowMs: number): DueRow[] {
  return captures.map((c) => {
    const last = lastSuccess(lines, c.dataset);
    const age = last === null ? null : Math.max(0, Math.floor((nowMs - Date.parse(last)) / 1000));
    if (c.interval_s === null) return { dataset: c.dataset, state: "on-creation", age_s: age, missed: 0, last_success: last };
    if (age === null) return { dataset: c.dataset, state: "never-run", age_s: null, missed: 0, last_success: null };
    const state: DueState = age > c.rpo_s ? "overdue" : age >= c.interval_s ? "due" : "current";
    return { dataset: c.dataset, state, age_s: age, missed: Math.max(0, Math.floor(age / c.interval_s) - 1), last_success: last };
  });
}
