// The rehearsal runner (spec 483 AC-9, AC-10). It runs the runbook's stages through the actions it is given and
// measures them with the clock it is given. It reads no file and starts nothing itself: what an action does is the
// caller's. The record names no path and no file name.
import type { Catalog } from "./catalog.ts";
import type { Custody } from "./custody-register.ts";
import { COVERAGE_CLASSES, holdingGaps, recoveryCoverage, type CoverageClass, type HoldingRow } from "./runbook.ts";
import type { Runbook } from "./runbook-steps.ts";

export interface LossRow { priority: string; window_s: number; rpo_s: number; met: boolean }
export interface Facts {
  restored?: string[]; verified?: string[]; loss?: LossRow[]; point?: "latest" | "older"; hold?: boolean;
  held_items?: number; reissue_pending?: number; truth_unavailable?: boolean;
}
export interface ActionResult { outcome: "passed" | "stopped"; codes: string[]; facts: Facts }
export type Action = () => ActionResult | Promise<ActionResult>;
export type Rollback = () => void | Promise<void>;
export interface RehearsalInput {
  runbook: Runbook;
  catalog: Catalog;
  register: Custody;
  statement: unknown;
  rto_s: number | null;
  at: string;
  actions: Record<string, Action>;
  rollbacks: Record<string, Rollback>;
  /** Milliseconds. */
  clock: () => number;
}
export type StageOutcome = "passed" | "stopped" | "not-reached" | "operator-only";
export interface StageRecord { id: string; outcome: StageOutcome; codes: string[]; elapsed_s: number; rolled_back: boolean }
export interface Gap { code: string; count: number }
export interface RehearsalRecord {
  format: "panelator-recovery-rehearsal";
  version: 1;
  evidence: "synthetic";
  at: string;
  runbook_version: number;
  outcome: "completed-held" | "stopped";
  stopped_at: string | null;
  stages: StageRecord[];
  timing: { total_s: number; rto_s: number | null; met: boolean | null };
  loss: LossRow[];
  point: "latest" | "older" | null;
  coverage: Record<CoverageClass, number> | null;
  held: { hold: boolean; items: number };
  holdings: HoldingRow[];
  gaps: Gap[];
}
export type RehearsalResult = { ok: true; record: RehearsalRecord } | { ok: false; code: string; subject: string };

const CODE = /^[a-z][a-z0-9-]{0,47}$/;
const FACT_KEYS = ["restored", "verified", "loss", "point", "hold", "held_items", "reissue_pending", "truth_unavailable"];
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
const count = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
const lossRow = (v: unknown): v is LossRow =>
  isObj(v) && typeof v["priority"] === "string" && typeof v["window_s"] === "number" && typeof v["rpo_s"] === "number" && typeof v["met"] === "boolean";

function factsValid(f: unknown, catalog: Catalog): f is Facts {
  if (!isObj(f)) return false;
  for (const [k, v] of Object.entries(f)) {
    if (!FACT_KEYS.includes(k)) return false;
    const ok = k === "restored" || k === "verified" ? strings(v)
      : k === "loss" ? Array.isArray(v) && v.every(lossRow)
      : k === "point" ? v === "latest" || v === "older"
      : k === "hold" || k === "truth_unavailable" ? typeof v === "boolean"
      : count(v);
    if (!ok) return false;
  }
  try { recoveryCoverage(catalog, f["restored"] as string[] ?? [], f["verified"] as string[] ?? []); } catch { return false; }
  return true;
}

export async function runRehearsal(input: RehearsalInput): Promise<RehearsalResult> {
  const { runbook, catalog, register, clock } = input;
  const refuse = (code: string, subject: string): RehearsalResult => ({ ok: false, code, subject });
  for (const s of runbook.stages) {
    const has = Object.hasOwn(input.actions, s.id);
    if (s.operator_only && has) return refuse("operator-only-action", s.id);
    if (!s.operator_only && !has) return refuse("action-missing", s.id);
  }
  for (const id of Object.keys(input.actions)) if (!runbook.stages.some((s) => s.id === id)) return refuse("action-unknown", id);
  const holdings = holdingGaps(register, input.statement);
  if (!holdings.ok) return refuse(holdings.code, "statement");

  const stages: StageRecord[] = runbook.stages.map((s) => ({
    id: s.id, outcome: s.operator_only ? "operator-only" : "not-reached", codes: [], elapsed_s: 0, rolled_back: false,
  }));
  const facts: Record<string, Facts> = {};
  let stoppedAt: number | null = null;
  for (let i = 0; i < runbook.stages.length; i++) {
    const s = runbook.stages[i]!;
    if (s.operator_only) continue;
    const before = clock();
    let outcome: "passed" | "stopped" = "stopped";
    let codes: string[] = [];
    let got: Facts = {};
    try {
      const r = (await input.actions[s.id]!()) as unknown;
      if (!isObj(r) || (r["outcome"] !== "passed" && r["outcome"] !== "stopped") || !strings(r["codes"])) {
        codes = ["result-invalid"];
      } else {
        outcome = r["outcome"];
        codes = r["codes"].map((c) => (CODE.test(c) ? c : "code-invalid"));
        if (factsValid(r["facts"] ?? {}, catalog)) got = (r["facts"] ?? {}) as Facts;
        else { outcome = "stopped"; codes = [...codes, "facts-invalid"]; }
      }
    } catch {
      codes = ["action-threw"];
    }
    const after = clock();
    const rec = stages[i]!;
    rec.outcome = outcome;
    rec.codes = [...new Set(codes)].sort();
    rec.elapsed_s = (after - before) / 1000;
    facts[s.id] = got;
    if (outcome === "stopped") { stoppedAt = i; break; }
  }
  if (stoppedAt !== null) {
    for (let i = stoppedAt; i >= 0; i--) {
      const s = runbook.stages[i]!;
      if (s.operator_only || !Object.hasOwn(input.rollbacks, s.id)) continue;
      try { await input.rollbacks[s.id]!(); stages[i]!.rolled_back = true; } catch { /* the stage stays not rolled back */ }
    }
  }

  const all = Object.values(facts);
  const set = stages.find((s) => s.id === "restore-set")!;
  const setFacts = facts["restore-set"] ?? {};
  let coverage: Record<CoverageClass, number> | null = null;
  if (set.outcome === "passed") {
    coverage = Object.fromEntries(COVERAGE_CLASSES.map((c) => [c, 0])) as Record<CoverageClass, number>;
    for (const r of recoveryCoverage(catalog, setFacts.restored ?? [], setFacts.verified ?? [])) coverage[r.class]++;
  }
  const total = stages.reduce((n, s) => n + s.elapsed_s, 0);
  const stopped = stoppedAt !== null;
  const held = { hold: all.some((f) => f.hold === true), items: all.reduce((n, f) => n + (f.held_items ?? 0), 0) };
  const gapList: Gap[] = [
    { code: "key-missing", count: holdings.rows.filter((r) => r.state === "missing").length },
    { code: "point-fallback", count: setFacts.point === "older" ? 1 : 0 },
    { code: "planned-not-in-point", count: coverage?.["planned-not-in-point"] ?? 0 },
    { code: "out-of-scope", count: coverage?.["out-of-scope"] ?? 0 },
    { code: "external-truth-unavailable", count: all.some((f) => f.truth_unavailable === true) ? 1 : 0 },
    { code: "reissue-pending", count: all.reduce((n, f) => n + (f.reissue_pending ?? 0), 0) },
    { code: "operator-release-pending", count: stopped ? 0 : 1 },
    { code: "stage-stopped", count: stopped ? 1 : 0 },
  ];
  const record: RehearsalRecord = {
    format: "panelator-recovery-rehearsal",
    version: 1,
    evidence: "synthetic",
    at: input.at,
    runbook_version: runbook.version,
    outcome: stopped ? "stopped" : "completed-held",
    stopped_at: stoppedAt === null ? null : runbook.stages[stoppedAt]!.id,
    stages,
    timing: { total_s: total, rto_s: input.rto_s, met: stopped || input.rto_s === null ? null : total <= input.rto_s },
    loss: setFacts.loss ?? [],
    point: set.outcome === "passed" ? (setFacts.point ?? null) : null,
    coverage,
    held,
    holdings: holdings.rows,
    gaps: gapList.filter((g) => g.count > 0).sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0)),
  };
  return { ok: true, record };
}

export function rehearsalText(record: RehearsalRecord): string {
  const text = JSON.stringify(record);
  if (new TextEncoder().encode(text).length > 8192) throw new Error("record-too-large");
  return text;
}
