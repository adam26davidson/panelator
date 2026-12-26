// Spec 472 AC-8 and AC-9: the closed list of reasons, and the event as text and its age.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { capture } from "../src/capture.ts";
import { assess, type AssessInput } from "../src/headroom-assess.ts";
import { HEALTH_REASONS, assessHealth, healthEventText, parseHealthEvent, readHealth, type HealthEvent, type HealthInput } from "../src/health.ts";
import { healthNotices } from "../src/health-notice.ts";
import { estimate, type Inputs } from "../src/s3-cost.ts";
import type { Prices } from "../src/s3-options.ts";
import { world, type CapSpec } from "./capture-helpers.ts";
import { HOUR, T0, drill, healthyInput, notStored, stored } from "./health-fixtures.ts";
import { cleanTemp } from "./helpers.ts";

afterEach(cleanTemp);
const MARK = "MARKER-91c4";

describe("spec 472 AC-8: reason codes are a closed list", () => {
  it("never lets a marker through", () => {
    const caps = [{ dataset: MARK, priority: MARK, interval_s: 3600, rpo_s: 7200 }, { dataset: `${MARK}-2`, priority: "standard", interval_s: 86400, rpo_s: 1 }];
    const input: HealthInput = healthyInput(T0, {
      captures: caps,
      runs: [{ ...stored(T0 - 9 * HOUR * 1000, [MARK]), run: MARK, point: MARK }, notStored(T0 - 100_000, "failed", [MARK, "wrong-key"], { run: MARK, dataset_ids: [MARK], next_check_at: MARK })],
      drills: [drill("sample", T0 - 1000, { outcome: "failed", gaps: [{ code: MARK, count: 3 }], datasets: [{ id: MARK, priority: MARK, state: "check-failed", checks: [{ name: MARK, status: "failed", codes: [MARK] }] }] }), drill("full", T0 - 1000, { outcome: "fallback", integrity: MARK, gaps: [{ code: MARK, count: 1 }] })],
      headroom: { decision: "defer", reasons: [MARK], next_check_at: MARK },
      estimate: { fits: false, reasons: [MARK] },
    });
    const e = assessHealth(input, T0);
    expect(e.conditions.length).toBeGreaterThan(5);
    const n = healthNotices(e);
    expect(n.notify.length).toBe(e.conditions.length);
    for (const s of [healthEventText(e), JSON.stringify(n)]) expect(s).not.toContain(MARK);
    expect(e.conditions.find((c) => c.code === "restore-failed")!.reasons).toEqual([{ code: "other", count: 3 }]);
  });
  it("keeps at most eight codes, the largest first, the rest under other, last", () => {
    const reasons = ["a", ...HEALTH_REASONS.slice(0, 12)].flatMap((r, i) => Array(13 - i).fill(r));
    const e = assessHealth(healthyInput(T0, { runs: [notStored(T0 - 1000, "failed", reasons)] }), T0);
    const r = e.conditions.find((c) => c.code === "backup-failing")!.reasons;
    expect(r).toHaveLength(8);
    expect(r[7]!.code).toBe("other");
    expect(r[7]!.count).toBe(13 + 5 + 4 + 3 + 2 + 1);
    expect(r.slice(0, 7).map((x) => x.count)).toEqual([12, 11, 10, 9, 8, 7, 6]);
    const tie = assessHealth(healthyInput(T0, { runs: [notStored(T0 - 1000, "failed", ["wrong-key", "locked", "failed"])] }), T0);
    expect(tie.conditions.find((c) => c.code === "backup-failing")!.reasons.map((x) => x.code)).toEqual(["failed", "locked", "wrong-key"]);
  });
  it("is frozen and holds the gap vocabulary", () => {
    expect(Object.isFrozen(HEALTH_REASONS)).toBe(true);
    for (const c of ["digest-mismatch", "sqlite-corrupt", "no-schedule", "future", "volume-low", "over-cap", "source-missing", "scratch-limit", "wrong-key"]) expect(HEALTH_REASONS).toContain(c);
  });
  it("holds every reason that assess, estimate and capture give on these fixtures", () => {
    const given = new Set<string>();
    const GB = 2 ** 30;
    const inv = (complete: boolean): unknown => ({
      format: "panelator-recovery-inventory", version: 1, catalog_version: 3, observed_at: "2026-12-25T11:59:00Z", host_label: "h",
      roots: [{ index: 0, kind: "alpha", datasets: [{ id: "a", state: "local-copy-only", complete, privacy: "internal", treatment: "protect", files: 10, directories: 2, links: 1, other: 0, bytes: 1000, allocated_bytes: 4096 }] }],
    });
    const base = (o: Partial<AssessInput>): AssessInput => ({
      paths: [{ role: "source", status: "ok", dev: 1 }, { role: "staging", status: "ok", dev: 2 }], readings: [{ bytes: 100 * GB, inodes: 1e7, used: 1 }, { bytes: 100 * GB, inodes: 1e7, used: 1 }],
      inventory: inv(true), previousInventory: null, previous: null, windowS: 900, maxScratchBytes: null, maxScratchInodes: null, hostLabel: "h", now: new Date("2026-12-25T12:00:00Z"), ...o,
    });
    const reads = (o: Partial<AssessInput>): void => { for (const r of (assess(base(o)).document as { reasons: Array<{ code: string }> }).reasons) given.add(r.code); };
    reads({ paths: [{ role: "source", status: "missing", dev: null }, { role: "staging", status: "ok", dev: 2 }], readings: [null as never, { bytes: 1, inodes: 1 }] });
    reads({ inventory: inv(false), maxScratchBytes: 1 });
    reads({ readings: [{ bytes: 100 * GB, inodes: 1e7 }, { bytes: 1000, inodes: 10 }] });
    for (const status of ["link", "not-a-directory", "denied", "unreadable"] as const) reads({ paths: [{ role: "source", status, dev: null }, { role: "staging", status: "ok", dev: 2 }] });
    const prices: Prices = { version: 1, currency: "USD", price_date: "2026-01-01", source: ["synthetic"], max_age_days: 90, regions: { r1: { storage_gb_month: 0.02, put_per_1000: 0.005, list_per_1000: 0.005, get_per_1000: 0.0004, transfer_out_gb: 0.09, inter_region_gb: 0.1, alarm_month: 0.1 } } };
    const inputs: Inputs = {
      format: "panelator-recovery-s3-inputs", version: 1, basis: "synthetic", region: "r1", protection: "versioned", lock_days: null, copy: "none", repository_bytes: 10 * GB, objects_now: 1000,
      added_bytes_per_day: GB, objects_per_run: 5, runs_per_day: 24, spread: { low: 0.5, high: 2 }, horizon_months: 2, drills: { sample_per_month: 0, sample_bytes: 0, sample_objects: 0, full_per_year: 0 }, alarms: 0, cap_usd: 1, committed_usd: 0,
    };
    for (const o of [{}, { cap_usd: 0 }, { cap_usd: 2.5 }, { basis: "measured" as const, cap_usd: 1000 }]) {
      const r = estimate({ ...inputs, ...o }, prices, new Date("2026-06-01T00:00:00Z"));
      if (!("problems" in r)) for (const c of r.reasons) given.add(c);
    }
    const w = world();
    mkdirSync(join(w.src, "alpha"), { recursive: true });
    writeFileSync(join(w.src, "alpha", "f.txt"), "data");
    const ok: CapSpec = { dataset: "alpha", sources: [join(w.src, "alpha")] };
    const note = (r: unknown): void => { for (const c of (r as { reasons?: string[] }).reasons ?? []) given.add(c); };
    w.headroom.next = () => ({ decision: "defer", reasons: ["volume-low"], next_check_at: "2026-03-01T13:00:00Z" });
    note(capture(w.request([ok]), w.deps));
    w.headroom.next = () => ({ decision: "proceed", reasons: [], next_check_at: null });
    note(capture(w.request([{ dataset: "beta", sources: [join(w.src, "missing")] }]), w.deps));
    w.repo.failNext = ["wrong-key"];
    note(capture(w.request([ok]), w.deps));
    expect(given.size).toBeGreaterThan(10);
    for (const c of given) expect(HEALTH_REASONS, c).toContain(c);
  });
});

describe("spec 472 AC-9: the event as text, and its age", () => {
  const event = (): HealthEvent => assessHealth(healthyInput(T0, { runs: [stored(T0 - 30 * HOUR * 1000), notStored(T0 - 1000, "failed", ["wrong-key"])], drills: [drill("sample", T0 - 1000, { outcome: "failed", gaps: [{ code: "locked", count: 1 }] })], estimate: { fits: false, reasons: ["over-cap"] } }), T0);
  it("round-trips as one line with a newline", () => {
    const e = event();
    const t = healthEventText(e);
    expect(t.endsWith("\n")).toBe(true);
    expect(t.slice(0, -1)).not.toContain("\n");
    expect(parseHealthEvent(t)).toEqual(e);
    for (const act of ["never-enabled", "test"] as const) { const x = assessHealth(healthyInput(T0, { activation: act }), T0); expect(parseHealthEvent(healthEventText(x))).toEqual(x); }
  });
  it("writes run and drill times in the manifest form, never a host label", () => {
    const odd = `Tue Mar 10 2026 00:00:00 GMT+0000 (${MARK})`;
    const e = assessHealth(healthyInput(T0, { runs: [{ ...stored(T0 - 1000), ended_at: odd }], drills: [drill("sample", T0 - 2000, { at: "2026-03-09T00:00:00.000Z" }), drill("full", T0 - 2000, { at: odd })] }), T0);
    const t = healthEventText(e);
    expect(t).not.toContain(MARK);
    expect(parseHealthEvent(t)).toEqual(e);
    const ms = assessHealth(healthyInput(T0, { runs: [{ ...stored(T0 - 1000), ended_at: "2026-03-09T23:59:59.500Z" }] }), T0);
    expect(parseHealthEvent(healthEventText(ms))).toEqual(ms);
  });
  const mut = (f: (j: any) => void): string => { const j = JSON.parse(healthEventText(event())); f(j); return `${JSON.stringify(j)}\n`; };
  it.each<[string, string]>([
    ["wrong format", mut((j) => { j.format = "x"; })],
    ["wrong version", mut((j) => { j.version = 2; })],
    ["extra key", mut((j) => { j.extra = 1; })],
    ["missing key", mut((j) => { delete j.capacity; })],
    ["time not in form", mut((j) => { j.at = "2026-03-10"; })],
    ["fresh_until not two intervals", mut((j) => { j.fresh_until = j.at; })],
    ["unknown activation", mut((j) => { j.activation = "yes"; })],
    ["unknown state", mut((j) => { j.heartbeat.state = "fine"; })],
    ["verified outside restore", mut((j) => { j.backup.state = "verified"; })],
    ["state not derived from the areas", mut((j) => { j.state = "verified"; })],
    ["negative number", mut((j) => { j.conditions[0].count = -1; })],
    ["fraction", mut((j) => { j.conditions[0].total = 1.5; })],
    ["unknown condition code", mut((j) => { j.conditions[0].code = "x"; })],
    ["condition in the wrong area", mut((j) => { j.conditions[0].area = "capacity"; })],
    ["conditions out of order", mut((j) => { j.conditions.reverse(); })],
    ["reason outside the list", mut((j) => { j.conditions.find((c: any) => c.reasons.length).reasons[0].code = "dataset-alpha"; })],
    ["nine reasons", mut((j) => { j.conditions[0].reasons = Array(9).fill({ code: "other", count: 1 }); })],
    ["bad priority key", mut((j) => { j.backup.by_priority["Bad Key"] = j.backup.by_priority.critical; })],
    ["priority rows incomplete", mut((j) => { j.backup.by_priority.critical = { current: 1 }; })],
    ["bad kind time", mut((j) => { j.restore.sample.last_real_at = "soon"; })],
    ["conditions under never-enabled", mut((j) => { j.activation = "never-enabled"; })],
    ["no newline", healthEventText(event()).trim()],
    ["two lines", healthEventText(event()) + healthEventText(event())],
    ["not json", "nope\n"],
    ["null", "null\n"],
    ["an array", "[]\n"],
  ])("refuses %s", (_n, text) => { expect(parseHealthEvent(text)).toBeNull(); });
  it("reads the states while fresh, and unknown after fresh_until", () => {
    const e = event();
    const until = Date.parse(e.fresh_until);
    expect(readHealth(e, T0)).toMatchObject({ fresh: true, state: e.state, heartbeat: e.heartbeat.state, backup: e.backup.state, restore: e.restore.state, capacity: e.capacity.state });
    expect(readHealth(e, until).fresh).toBe(true);
    const late = readHealth(e, until + 1000);
    expect(late).toEqual({ fresh: false, state: "unknown", heartbeat: "unknown", backup: "unknown", restore: "unknown", capacity: "unknown" });
    const healthy = assessHealth(healthyInput(T0), T0);
    expect(readHealth(healthy, until + 1000).state).toBe("unknown");
    expect(readHealth(assessHealth(healthyInput(T0, { activation: "never-enabled" }), T0), until + 1000).state).toBe("unknown");
  });
  it("is not fresh when it is from more than 300 seconds after the reader's clock", () => {
    const e = event();
    expect(readHealth(e, T0 - 300_000).fresh).toBe(true);
    expect(readHealth(e, T0 - 301_000).fresh).toBe(false);
  });
});
