import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compatibleMix, exceedsCapacity, freshObservation, retainObservations, selectCapacity, type CapacityObservation, type ModelSpend } from "../src/quota/capacity.ts";

interface Snapshot {
  id: string;
  kind: "wait" | "cut";
  at: string;
  window_start: string;
  what: string;
  stage: string;
  model: string;
  estimate: number;
  spent: number;
  in_flight: number;
  projected_model_spend_usd: ModelSpend;
  observations: string[];
  eligible: boolean;
  expected_capacity: number | null;
  expected_gate: boolean;
  prior_capacity: number | null;
  prior_gate: boolean;
  run_id?: string;
}
interface WindowResult {
  label: string;
  start: string;
  spent_usd: number;
  cuts: number;
  waits: number;
  prior_wait_gates: number;
  new_wait_gates: number;
  prior_cut_gates: number;
  new_cut_gates: number;
}
const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/quota-capacity/${name}.json`, import.meta.url), "utf8"));
const data = fixture("replay") as { format: number; observations: (CapacityObservation & { id: string })[]; snapshots: Snapshot[] };
const windows = fixture("windows") as WindowResult[];
const byId = new Map(data.observations.map((o) => [o.id, o]));
const evidence = (q: Snapshot) => q.observations.map((id) => {
  const o = byId.get(id);
  if (!o) throw new Error(`${q.id}: missing observation ${id}`);
  return o;
});
const capacity = (q: Snapshot) => selectCapacity(evidence(q), new Date(q.at), q.estimate, q.projected_model_spend_usd);
const gate = (q: Snapshot, guard = capacity(q)) => q.eligible && exceedsCapacity(q.spent, q.in_flight, q.estimate, guard);

/** Deliberately rejected alternative, ONLY for the safety experiment. The normative
 * replay above always calls production's selector; this permits ONE later close.
 */
function singleCloseExperiment(q: Snapshot): number | null {
  const recent = retainObservations(evidence(q)).filter((o) => freshObservation(o, new Date(q.at)));
  const guards = recent.filter((h) => h.kind === "hit").map((h) => Math.max(h.spent_usd, ...recent.filter((c) => c.kind === "closed" && Date.parse(c.observed_at) > Date.parse(h.observed_at) && c.window_start !== h.window_start && c.spent_usd > h.spent_usd && compatibleMix(c.model_spend_usd, q.projected_model_spend_usd)).map((c) => c.spent_usd))).filter((g) => g >= 2 * q.estimate);
  return guards.length ? Math.min(...guards) : null;
}

describe("spec 363 independent historical decision snapshots (not rescheduled chains)", () => {
  it("preserves every normalized input at supplied precision, including both versions of the December 15 hit", () => {
    const source = readFileSync(new URL("../../../specs/363-window-capacity-keeps-its-evidence/replay-input.md", import.meta.url), "utf8");
    const normalized = JSON.parse(source.split("```json\n")[1].split("\n```")[0]);
    expect(data).toEqual(normalized);
    expect(data.format).toBe(1);
    expect(data.observations).toHaveLength(24);
    expect(data.snapshots).toHaveLength(96);
    expect(byId.size).toBe(24);
    expect(new Set(data.snapshots.map((q) => q.id)).size).toBe(96);
    expect(byId.get("o007")!.window_start).toBe(byId.get("o008")!.window_start);
    expect(byId.get("o007")!.spent_usd).toBe(32.498507);
    expect(byId.get("o008")!.spent_usd).toBe(33.423432);
  });

  it.each(data.snapshots)("$id $kind $at $what/$stage: uses only its contemporaneous evidence", (q) => {
    const observations = evidence(q);
    expect(new Set(observations.map((o) => `${o.kind}|${o.window_start}`)).size).toBe(observations.length);
    for (const o of observations) {
      expect(Date.parse(o.observed_at), `${q.id} cannot see future evidence ${o.id}`).toBeLessThanOrEqual(Date.parse(q.at));
      // A reference must use the latest version already visible at the query time.
      const newer = data.observations.filter((p) => p.kind === o.kind && p.window_start === o.window_start && Date.parse(p.observed_at) <= Date.parse(q.at) && Date.parse(p.observed_at) > Date.parse(o.observed_at));
      expect(newer).toEqual([]);
    }
    expect(capacity(q)).toBe(q.expected_capacity);
    expect(gate(q)).toBe(q.expected_gate);
    expect(gate(q, q.prior_capacity)).toBe(q.prior_gate);
  });

  it.each(windows)("$label: reproduces all wait/cut counts, including zero and partial windows", (w) => {
    const queries = data.snapshots.filter((q) => q.window_start === w.start);
    const waits = queries.filter((q) => q.kind === "wait"), cuts = queries.filter((q) => q.kind === "cut");
    expect(waits).toHaveLength(w.waits);
    expect(cuts).toHaveLength(w.cuts);
    expect(waits.filter((q) => gate(q, q.prior_capacity))).toHaveLength(w.prior_wait_gates);
    expect(waits.filter((q) => gate(q))).toHaveLength(w.new_wait_gates);
    expect(cuts.filter((q) => gate(q, q.prior_capacity))).toHaveLength(w.prior_cut_gates);
    expect(cuts.filter((q) => gate(q))).toHaveLength(w.new_cut_gates);
    const versions = data.observations.filter((o) => o.window_start === w.start);
    if (versions.length) expect(versions.at(-1)!.spent_usd).toBe(w.spent_usd);
  });

  it("pins the 25-row published table, 77 actual waits / 74 prior gates / 43 new gates, and 19 cuts / 7 prior gates / 9 new gates", () => {
    expect(windows).toHaveLength(25);
    const source = readFileSync(new URL("../../../specs/363-window-capacity-keeps-its-evidence/replay.md", import.meta.url), "utf8");
    const table = source.split("\n").filter((line) => line.startsWith("| 12-")).slice(0, 25).map((line) => line.split("|").slice(1, -1).map((cell) => cell.trim()));
    expect(windows.map((w) => [w.label, `$${w.spent_usd.toFixed(6)}`, String(w.cuts), String(w.waits), String(w.prior_wait_gates), String(w.new_wait_gates), `${w.prior_cut_gates} → ${w.new_cut_gates}`])).toEqual(table);
    const waits = data.snapshots.filter((q) => q.kind === "wait"), cuts = data.snapshots.filter((q) => q.kind === "cut");
    expect(waits).toHaveLength(77);
    expect(waits.filter((q) => gate(q, q.prior_capacity))).toHaveLength(74);
    expect(waits.filter((q) => gate(q))).toHaveLength(43);
    expect(cuts).toHaveLength(19);
    expect(cuts.filter((q) => gate(q, q.prior_capacity))).toHaveLength(7);
    expect(cuts.filter((q) => gate(q))).toHaveLength(9);
    expect(cuts.filter((q) => gate(q, q.prior_capacity) && !gate(q))).toEqual([]);
    console.info("Spec 363 replay: 25 windows; actual waits 77, prior gates 74, new gates 43; actual cuts 19, prior gates 7, new gates 9; formerly protected cuts admitted 0. Independent snapshots, not completed chains or quota_hours.");
  });

  it("shows why one higher close loses BOTH December 18 review guards", () => {
    const reviews = data.snapshots.filter((q) => q.kind === "cut" && q.at.startsWith("2026-12-18"));
    expect(reviews.map((q) => q.what)).toEqual(["issue:1191", "issue:1220"]);
    for (const q of reviews) {
      expect(q.stage).toBe("review");
      expect(capacity(q)).toBe(33.423432);
      expect(gate(q)).toBe(true);
      expect(singleCloseExperiment(q)).toBe(48.836015);
      expect(gate(q, singleCloseExperiment(q))).toBe(false);
    }
  });

  it("admits #862 at 15:52 with unchanged maximum reservations, and all 13 afternoon wait snapshots", () => {
    const q = data.snapshots.find((q) => q.id === "q084")!;
    expect(q.at).toBe("2026-12-20T15:52:22.698Z");
    expect(q.what).toBe("issue:862");
    expect(q.spent).toBe(39.528791);
    expect(q.in_flight).toBeCloseTo(11.1335366, 12);
    expect(q.estimate).toBe(2.7005438);
    expect(q.spent + q.in_flight + q.estimate).toBeCloseTo(53.3628714, 12);
    expect(capacity(q)).toBe(55.526453);
    expect(gate(q, q.prior_capacity)).toBe(true);
    const afternoon = data.snapshots.filter((p) => p.window_start === q.window_start);
    expect(afternoon).toHaveLength(13);
    expect(afternoon.every((p) => p.kind === "wait" && !gate(p) && gate(p, p.prior_capacity))).toBe(true);
  });

  it("keeps ten unprotected cuts visible: three actual cold starts, six standard-tier candidates and one fitting rescue", () => {
    const cuts = data.snapshots.filter((q) => q.kind === "cut" && !gate(q));
    expect(cuts).toHaveLength(10);
    expect(cuts.filter((q) => capacity(q) === null)).toHaveLength(3);
    expect(cuts.filter((q) => !q.eligible)).toHaveLength(6);
    const fitting = cuts.filter((q) => q.eligible && capacity(q) !== null);
    expect(fitting.map((q) => q.run_id)).toEqual(["1141-fix-1-20261215T145211-rescue"]);
    expect(windows.at(-1)!.label).toContain("partial");
  });
});
