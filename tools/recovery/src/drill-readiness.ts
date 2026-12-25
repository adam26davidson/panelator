// What the drills in a log say of readiness (spec 465 AC-16). A synthetic drill is a test and never a verification: only
// a record whose evidence is the real word can make a kind `verified`, and nothing in this package writes one. The
// function reads the clock value it is given and starts nothing.
import type { DrillKind, DrillRecord } from "./drill-record.ts";

export const SAMPLE_INTERVAL_S = 604_800;
export const FULL_INTERVAL_S = 7_862_400;

export type Readiness = "never-run" | "test" | "unhealthy" | "partial" | "stale" | "verified";
export interface KindReadiness { kind: DrillKind; state: Readiness; interval_s: number; last_at: string | null; last_real_at: string | null }

const newest = (records: DrillRecord[]): DrillRecord | null => {
  let best: DrillRecord | null = null;
  for (const r of records) if (best === null || Date.parse(r.at) > Date.parse(best.at)) best = r;
  return best;
};

function judge(kind: DrillKind, records: DrillRecord[], nowMs: number): KindReadiness {
  const interval_s = kind === "sample" ? SAMPLE_INTERVAL_S : FULL_INTERVAL_S;
  const mine = records.filter((r) => r.kind === kind);
  const last = newest(mine);
  const real = newest(mine.filter((r) => r.evidence === "real"));
  const base = { kind, interval_s, last_at: last?.at ?? null, last_real_at: real?.at ?? null };
  if (last === null) return { ...base, state: "never-run" };
  if (real === null) return { ...base, state: "test" };
  if (real.outcome === "failed") return { ...base, state: "unhealthy" };
  if (real.outcome === "fallback" || real.integrity !== "ok" || real.scratch === "left" || real.datasets.some((d) => d.state !== "restore-verified")) return { ...base, state: "partial" };
  if (nowMs - Date.parse(real.at) > interval_s * 1000) return { ...base, state: "stale" };
  return { ...base, state: "verified" };
}

export function drillReadiness(records: DrillRecord[], nowMs: number): KindReadiness[] {
  return [judge("sample", records, nowMs), judge("full", records, nowMs)];
}
