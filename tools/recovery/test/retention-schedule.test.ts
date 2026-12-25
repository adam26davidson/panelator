// Spec 449 AC-18 and AC-19: the retention and schedule models.
import { describe, expect, it } from "vitest";
import { planRetention, type RetentionPoint } from "../src/retention.ts";
import { due, type RunLine } from "../src/schedule.ts";
import { mainPolicy } from "./helpers.ts";

const iso = (ms: number): string => `${new Date(ms).toISOString().slice(0, 19)}Z`;
const H = 3600_000;
const T0 = Date.parse("2026-03-01T00:00:00Z");
const hourly = (from: number, count: number, usable = true): RetentionPoint[] => Array.from({ length: count }, (_, i) => ({ id: `p${from + i}`, checkpoint: iso(T0 + (from + i) * H), usable }));
const tally = (plan: ReturnType<typeof planRetention>): Record<string, number> => {
  const t: Record<string, number> = {};
  for (const k of plan.keep) for (const r of k.reasons) t[r] = (t[r] ?? 0) + 1;
  for (const e of plan.expire) t[e.reason] = (t[e.reason] ?? 0) + 1;
  return t;
};
const model = mainPolicy().retention["modelled-default"]!;

describe("spec 449 AC-18: retention, dry", () => {
  it("keeps what modelled-default says over hourly points for 800 days", () => {
    const n = 800 * 24;
    const pts = hourly(0, n);
    const now = T0 + (n - 1) * H;
    const plan = planRetention(pts, model, now);
    expect(plan).toMatchObject({ format: "panelator-recovery-retention-plan", version: 1, dry_run: true });
    const t = tally(plan);
    expect(t).toMatchObject({ hourly: 24, daily: 14, weekly: 8, monthly: 12, "last-usable": 1, "outside-model": n - plan.keep.length });
    expect(t.unusable).toBeUndefined();
    expect(plan.keep.length + plan.expire.length).toBe(n);
    expect(new Set([...plan.keep, ...plan.expire].map((p) => p.id)).size).toBe(n);
    expect(plan.keep.at(-1)!.reasons).toEqual(["daily", "hourly", "last-usable", "monthly", "weekly"]);
    const sorted = [...plan.keep].sort((a, b) => (a.checkpoint < b.checkpoint ? -1 : 1));
    expect(plan.keep).toEqual(sorted);
  });
  it("lets the hourly keeps reach back across a gap of 30 days", () => {
    const pts = [...hourly(0, 100 * 24), ...hourly(100 * 24 + 30 * 24, 3)];
    const now = T0 + (100 * 24 + 30 * 24 + 2) * H;
    const plan = planRetention(pts, model, now);
    const hourlyKeeps = plan.keep.filter((k) => k.reasons.includes("hourly"));
    expect(hourlyKeeps).toHaveLength(24);
    expect(hourlyKeeps.filter((k) => Date.parse(k.checkpoint) < T0 + 100 * 24 * H)).toHaveLength(21);
  });
  it("keeps an old point when every other is unusable, and the newest usable point with all counts 0", () => {
    const pts = [...hourly(0, 1), ...hourly(1, 50, false)];
    const plan = planRetention(pts, { ...model, hourly: 0, daily: 0, weekly: 0, monthly: 0 }, T0 + 100 * H);
    expect(plan.keep).toEqual([{ id: "p0", checkpoint: iso(T0), reasons: ["last-usable"] }]);
    expect(plan.expire.every((e) => e.reason === "unusable")).toBe(true);
    expect(planRetention(hourly(0, 30), { hourly: 0, daily: 0, weekly: 0, monthly: 0, keep_last_usable: true }, T0 + 100 * H).keep.map((k) => k.id)).toEqual(["p29"]);
  });
  it("keeps a point from the future, and planning again over the kept points expires nothing", () => {
    const pts = [...hourly(0, 3000), { id: "fut", checkpoint: iso(T0 + 9999 * H), usable: true }];
    const now = T0 + 2999 * H;
    const plan = planRetention(pts, model, now);
    expect(plan.keep.find((k) => k.id === "fut")!.reasons).toEqual(["future"]);
    const again = planRetention(plan.keep.map((k) => ({ id: k.id, checkpoint: k.checkpoint, usable: true })), model, now);
    expect(again.expire).toEqual([]);
    expect(again.keep.map((k) => k.id)).toEqual(plan.keep.map((k) => k.id));
  });
  it("groups by ISO week in UTC", () => {
    // 2026-12-28 is a Monday of ISO week 53; 2027-01-01 is in the same week.
    const pts: RetentionPoint[] = ["2026-12-28T10:00:00Z", "2027-01-01T10:00:00Z", "2027-01-04T10:00:00Z"].map((c, i) => ({ id: `w${i}`, checkpoint: c, usable: true }));
    const plan = planRetention(pts, { hourly: 0, daily: 0, weekly: 2, monthly: 0, keep_last_usable: true }, Date.parse("2027-01-05T00:00:00Z"));
    expect(plan.keep.map((k) => k.id)).toEqual(["w1", "w2"]);
  });
});

const line = (o: Partial<RunLine>): RunLine => ({
  format: "panelator-recovery-run", version: 1, run: "r", started_at: "x", ended_at: "x", checkpoint: null, outcome: "stored", reasons: [], point: null,
  dataset_ids: ["ds"], files: 0, bytes: 0, bytes_added: null, next_check_at: null, ...o,
});
const cap = { dataset: "ds", interval_s: 3600, rpo_s: 3600 };

describe("spec 449 AC-19: missed runs", () => {
  const now = Date.parse("2026-03-01T12:00:00Z");
  it("calls a dataset overdue after ten missed intervals and current after one capture", () => {
    const lines = [line({ checkpoint: iso(now - 10 * 3600_000 - 5000) })];
    expect(due([cap], lines, now)).toEqual([{ dataset: "ds", state: "overdue", age_s: 36005, missed: 9, last_success: iso(now - 36005_000) }]);
    const after = [...lines, line({ checkpoint: iso(now), outcome: "stored" })];
    expect(due([cap], after, now)[0]).toMatchObject({ state: "current", age_s: 0, missed: 0 });
  });
  it("is not moved by deferred, failed, store-failed or interrupted runs, nor by a set without the dataset", () => {
    const stored = line({ checkpoint: iso(now - 7200_000) });
    const base = due([cap], [stored], now);
    const others = (["deferred", "failed", "store-failed", "interrupted"] as const).map((o) => line({ outcome: o, checkpoint: iso(now - 60_000) }));
    others.push(line({ outcome: "stored", checkpoint: iso(now - 60_000), dataset_ids: ["other"] }));
    expect(due([cap], [stored, ...others], now)).toEqual(base);
    expect(base[0]).toMatchObject({ state: "overdue", age_s: 7200, missed: 1 });
  });
  it("measures age from the checkpoint, not the end of the store, and knows never-run, on-creation, due and current", () => {
    const l = line({ checkpoint: iso(now - 3700_000), ended_at: iso(now) });
    expect(due([{ ...cap, rpo_s: 7200 }], [l], now)[0]).toMatchObject({ state: "due", age_s: 3700, missed: 0 });
    expect(due([cap], [], now)[0]).toEqual({ dataset: "ds", state: "never-run", age_s: null, missed: 0, last_success: null });
    expect(due([{ dataset: "ds", interval_s: null, rpo_s: 86400 }], [l], now)[0]).toMatchObject({ state: "on-creation", missed: 0 });
    expect(due([{ ...cap, rpo_s: 7200 }], [line({ checkpoint: iso(now - 600_000) })], now)[0].state).toBe("current");
  });
});
