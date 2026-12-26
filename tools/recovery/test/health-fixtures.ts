// Test-only fixtures of the health model (spec 472): hand-built inputs, run lines and drill records, each with a clock value
// the test gives. Nothing here reads a clock, a file or the network.
import { DRILL_FORMAT, emptyCoverage, type DrillRecord } from "../src/drill-record.ts";
import type { HealthCapture, HealthInput } from "../src/health.ts";
import type { RunLine } from "../src/schedule.ts";

export const T0 = Date.parse("2026-03-10T00:00:00Z");
export const HOUR = 3600;
export const DAY = 86_400;
export const iso = (ms: number): string => `${new Date(ms).toISOString().slice(0, 19)}Z`;
export const at = (ms: number, offsetS: number): string => iso(ms + offsetS * 1000);

export const POLICY = { priorities: { critical: {}, standard: {} }, evidence: { max_future_s: 300 } };
export const CAPS: HealthCapture[] = [
  { dataset: "alpha-hourly", priority: "critical", interval_s: HOUR, rpo_s: 2 * HOUR },
  { dataset: "beta-daily", priority: "standard", interval_s: DAY, rpo_s: 2 * DAY },
];
export const IDS = CAPS.map((c) => c.dataset);

export function runLine(endedMs: number, over: Partial<RunLine> = {}): RunLine {
  return {
    format: "panelator-recovery-run", version: 1, run: "r".repeat(32), started_at: iso(endedMs), ended_at: iso(endedMs), checkpoint: iso(endedMs),
    outcome: "stored", reasons: [], point: "p".repeat(64), dataset_ids: IDS, files: 1, bytes: 1, bytes_added: 1, next_check_at: null, ...over,
  };
}
export const stored = (ms: number, ids: string[] = IDS): RunLine => runLine(ms, { dataset_ids: ids });
export const notStored = (ms: number, outcome: RunLine["outcome"], reasons: string[] = [], over: Partial<RunLine> = {}): RunLine =>
  runLine(ms, { outcome, reasons, checkpoint: null, point: null, dataset_ids: [], ...over });

export function drill(kind: "sample" | "full", atMs: number, over: Partial<DrillRecord> = {}): DrillRecord {
  return {
    format: DRILL_FORMAT, version: 1, kind, evidence: "real" as never, at: iso(atMs), outcome: "verified", integrity: "ok",
    attempts: [{ rank: 0, outcome: "verified", codes: {} }], used_rank: 0, checkpoint: iso(atMs - 3600_000),
    loss: [], timing: { verify_s: 1, restore_s: 1, checks_s: 1, total_s: 3, rto_s: null, met: null },
    datasets: [{ id: "alpha-hourly", priority: "critical", state: "restore-verified", checks: [] }],
    coverage: { ...emptyCoverage(), "restore-verified": 1 }, gaps: [], scratch: "removed", ...over,
  };
}
export const synthetic = (kind: "sample" | "full", atMs: number, over: Partial<DrillRecord> = {}): DrillRecord => drill(kind, atMs, { evidence: "synthetic", ...over });
export const goodDrills = (nowMs: number): DrillRecord[] => [drill("sample", nowMs - DAY * 1000), drill("full", nowMs - DAY * 1000)];

/** An `enabled` input that raises no condition at `nowMs`: a recent stored run, verified drills, room and a fitting estimate. */
export function healthyInput(nowMs: number, over: Partial<HealthInput> = {}): HealthInput {
  return {
    activation: "enabled", policy: POLICY, captures: CAPS, runs: [stored(nowMs - 1800_000)], drills: goodDrills(nowMs),
    headroom: { decision: "proceed", reasons: [], next_check_at: null }, estimate: { fits: true, reasons: [] }, ...over,
  };
}
export const codesOf = (e: { conditions: Array<{ code: string }> }): string[] => e.conditions.map((c) => c.code);
