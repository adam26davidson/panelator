// Spec 472 AC-1 to AC-7 and AC-10: the health event from values and a clock value.
import { describe, expect, it } from "vitest";
import { HEALTH_CONDITIONS, HEALTH_INTERVAL_S, HEARTBEAT_MISSES, assessHealth, healthEventText, type HealthInput } from "../src/health.ts";
import { CAPS, DAY, HOUR, IDS, POLICY, T0, at, codesOf, drill, goodDrills, healthyInput, iso, notStored, runLine, stored, synthetic } from "./health-fixtures.ts";

const cond = (e: ReturnType<typeof assessHealth>, code: string) => e.conditions.find((c) => c.code === code);

describe("spec 472 AC-1: never enabled", () => {
  const raising = (): HealthInput => ({
    activation: "never-enabled", policy: POLICY, captures: CAPS, runs: [notStored(T0 - 100_000, "failed", ["wrong-key"])],
    drills: [drill("full", T0 - 200 * DAY * 1000, { outcome: "failed" })], headroom: { decision: "defer", reasons: ["volume-low"], next_check_at: null }, estimate: { fits: false, reasons: ["over-cap"] },
  });
  it("is disabled in every area, whatever the inputs hold", () => {
    for (const word of ["never-enabled", "yes", "", "ENABLED", undefined as never]) {
      const e = assessHealth({ ...raising(), activation: word }, T0);
      expect([e.state, e.heartbeat.state, e.backup.state, e.restore.state, e.restore.sample.state, e.restore.full.state, e.capacity.state]).toEqual(Array(7).fill("disabled"));
      expect(e.conditions).toEqual([]);
      expect(e.activation).toBe("never-enabled");
    }
    expect(assessHealth({ ...raising(), activation: "enabled" }, T0).conditions.length).toBeGreaterThan(3);
  });
  it("reads none of the other inputs", () => {
    const trap = new Proxy({ activation: "never-enabled" }, { get: (t, k) => { if (k === "activation") return t.activation; throw new Error(`read ${String(k)}`); } });
    expect(assessHealth(trap as unknown as HealthInput, T0).state).toBe("disabled");
  });
});

describe("spec 472 AC-2: the event", () => {
  it("has the fields, the times and the order of conditions", () => {
    const e = assessHealth(healthyInput(T0), T0);
    expect(Object.keys(e)).toEqual(["format", "version", "at", "fresh_until", "activation", "state", "heartbeat", "backup", "restore", "capacity", "conditions"]);
    expect(e.at).toBe(iso(T0));
    expect(e.fresh_until).toBe(iso(T0 + 2 * HEALTH_INTERVAL_S * 1000));
    expect(HEALTH_INTERVAL_S).toBe(3600);
    expect(HEALTH_CONDITIONS).toHaveLength(13);
    expect(e.state).toBe("verified");
    expect([e.heartbeat.state, e.backup.state, e.capacity.state]).toEqual(["current", "current", "current"]);
    expect(e.restore.state).toBe("verified");
    expect(e.backup.by_priority).toEqual({ critical: { "on-creation": 0, "never-run": 0, overdue: 0, due: 0, current: 1 }, standard: { "on-creation": 0, "never-run": 0, overdue: 0, due: 0, current: 1 } });
  });
  it("makes only restore verified", () => {
    const e = assessHealth(healthyInput(T0), T0);
    expect([e.heartbeat.state, e.backup.state, e.capacity.state]).not.toContain("verified");
  });
  it("counts an unknown priority under other", () => {
    const caps = [{ ...CAPS[0]!, priority: "Weird Name" }, { ...CAPS[1]!, priority: "nope" }];
    const e = assessHealth(healthyInput(T0, { captures: caps, runs: [stored(T0 - 100_000)] }), T0);
    expect(Object.keys(e.backup.by_priority)).toEqual(["other"]);
    expect(e.backup.by_priority.other!.current).toBe(2);
  });
  it("keeps 5,000 captures, 5,000 lines and 500 records under 16 KiB of text", () => {
    const caps = Array.from({ length: 5000 }, (_, i) => ({ dataset: `ds-${i}`, priority: i % 3 === 0 ? "critical" : i % 3 === 1 ? "standard" : `p${i}`, interval_s: i % 2 === 0 ? 3600 : null, rpo_s: 7200 }));
    const reason = (i: number): string => `reason-${i % 1000}`;
    const runs = Array.from({ length: 5000 }, (_, i) => notStored(T0 - (5000 - i) * 60_000, i % 2 === 0 ? "failed" : "deferred", [reason(i), reason(i + 1)], { dataset_ids: [] }));
    const drills = Array.from({ length: 500 }, (_, i) => drill(i % 2 === 0 ? "sample" : "full", T0 - (i + 1) * 3600_000, { outcome: "failed", gaps: [{ code: reason(i), count: i + 1 }] }));
    const e = assessHealth(healthyInput(T0, { captures: caps, runs, drills, headroom: { decision: "defer", reasons: Array.from({ length: 1000 }, (_, i) => reason(i)), next_check_at: "x" }, estimate: { fits: false, reasons: [reason(3)] } }), T0);
    expect(e.conditions.length).toBeGreaterThan(3);
    expect(Buffer.byteLength(healthEventText(e))).toBeLessThan(16_384);
    for (const c of e.conditions) expect(c.reasons.length).toBeLessThanOrEqual(8);
  });
});

describe("spec 472 AC-3: the heartbeat", () => {
  const withSilence = (s: number) => assessHealth(healthyInput(T0, { runs: [stored(T0 - s * 1000)] }), T0);
  it("holds each state at the boundary", () => {
    expect(HEARTBEAT_MISSES).toBe(2);
    const exact = withSilence(2 * HOUR);
    expect(exact.heartbeat).toEqual({ state: "current", last_at: at(T0, -2 * HOUR), silence_s: 2 * HOUR, expected_s: HOUR });
    expect(cond(exact, "heartbeat-missing")).toBeUndefined();
    const over = withSilence(2 * HOUR + 1);
    expect(over.heartbeat.state).toBe("stale");
    expect(cond(over, "heartbeat-missing")).toMatchObject({ area: "heartbeat", count: 2, age_s: 2 * HOUR + 1 });
  });
  it("is never-run without a line, with its condition", () => {
    const e = assessHealth(healthyInput(T0, { runs: [] }), T0);
    expect(e.heartbeat.state).toBe("never-run");
    expect(e.heartbeat.last_at).toBeNull();
    expect(codesOf(e)).toEqual(["never-run"]);
    expect(e.backup.state).toBe("never-run");
  });
  it("takes the smallest interval and ignores captures without one", () => {
    const caps = [{ ...CAPS[1]! }, { ...CAPS[0]!, interval_s: 7200 }, { dataset: "c", priority: "critical", interval_s: null, rpo_s: 1 }];
    expect(assessHealth(healthyInput(T0, { captures: caps }), T0).heartbeat.expected_s).toBe(7200);
  });
  it("counts the whole intervals of the silence", () => {
    expect(cond(withSilence(3 * DAY), "heartbeat-missing")).toMatchObject({ count: 72, age_s: 3 * DAY });
  });
});

describe("spec 472 AC-4: the backups, and missed runs", () => {
  const S = T0;
  const log = [stored(S), notStored(S + 1 * HOUR * 1000, "interrupted"), notStored(S + 2 * HOUR * 1000, "failed", ["source-missing"]), notStored(S + 3 * HOUR * 1000, "deferred", ["volume-low"])];
  it("keeps the ages growing from the stored checkpoint and goes stale at the rpo", () => {
    const state = (s: number) => assessHealth(healthyInput(S + s * 1000, { runs: log.slice(0, 1) }), S + s * 1000);
    expect(cond(state(2 * HOUR), "backup-stale")).toBeUndefined();
    const stale = state(2 * HOUR + 1);
    expect(cond(stale, "backup-stale")).toMatchObject({ area: "backup", count: 1, total: 2, age_s: 2 * HOUR + 1, by_priority: { critical: 1 } });
    expect(stale.backup.state).toBe("stale");
    const l = assessHealth(healthyInput(S + 20 * HOUR * 1000, { runs: log }), S + 20 * HOUR * 1000);
    expect(l.backup.last_success_at).toBe(iso(S));
    expect(cond(l, "backup-stale")!.age_s).toBe(20 * HOUR);
    expect(l.backup.state).toBe("stale");
  });
  it("lists failing with the newest line's reasons and the trailing count", () => {
    const e = assessHealth(healthyInput(S + 2 * HOUR * 1000, { runs: log.slice(0, 3) }), S + 2 * HOUR * 1000);
    expect(cond(e, "backup-failing")).toMatchObject({ count: 2, total: 3, reasons: [{ code: "source-missing", count: 1 }] });
    expect(e.backup.state).toBe("unhealthy");
    expect(cond(e, "backup-partial")).toBeUndefined();
  });
  it("lists partial when the newest line was interrupted", () => {
    const e = assessHealth(healthyInput(S + HOUR * 1000, { runs: log.slice(0, 2) }), S + HOUR * 1000);
    expect(cond(e, "backup-partial")).toMatchObject({ count: 1, total: 2 });
    expect(e.backup.state).toBe("partial");
  });
  it("is removed by one complete stored run", () => {
    const now = S + 30 * HOUR * 1000;
    const before = assessHealth(healthyInput(now, { runs: log }), now);
    expect(codesOf(before)).toEqual(expect.arrayContaining(["backup-stale"]));
    const after = assessHealth(healthyInput(now, { runs: [...log, stored(now - 60_000)] }), now);
    expect(codesOf(after).filter((c) => c.startsWith("backup-"))).toEqual([]);
    expect(after.backup.state).toBe("current");
  });
  it("lists never-stored datasets when a line exists", () => {
    const e = assessHealth(healthyInput(S, { runs: [stored(S - 100_000, ["alpha-hourly"])] }), S);
    expect(cond(e, "backup-never")).toMatchObject({ count: 1, total: 2, age_s: null, by_priority: { standard: 1 } });
    expect(e.backup.state).toBe("partial");
  });
  it("is never-run when every scheduled row is", () => {
    const e = assessHealth(healthyInput(S, { runs: [stored(S - 100_000, ["other"])] }), S);
    expect(e.backup.state).toBe("never-run");
  });
  it("takes the newest line by ended_at, not by position", () => {
    const e = assessHealth(healthyInput(S, { runs: [stored(S - 100_000), notStored(S - 500_000, "failed")] }), S);
    expect(cond(e, "backup-failing")).toBeUndefined();
  });
});

describe("spec 472 AC-5: the restores, and corrupt ones", () => {
  const e = (drills: ReturnType<typeof drill>[]) => assessHealth(healthyInput(T0, { drills }), T0);
  const ok = (k: "sample" | "full") => drill(k, T0 - DAY * 1000);
  it("lists a failed drill with its gap", () => {
    const r = e([ok("sample"), drill("full", T0 - DAY * 1000, { outcome: "failed", used_rank: null, gaps: [{ code: "digest-mismatch", count: 2 }] })]);
    expect(cond(r, "restore-failed")).toMatchObject({ area: "restore", count: 1, total: 2, reasons: [{ code: "digest-mismatch", count: 2 }] });
    expect(r.restore.state).toBe("unhealthy");
  });
  it("lists a fallback as partial", () => {
    const r = e([ok("sample"), drill("full", T0 - DAY * 1000, { outcome: "fallback", used_rank: 1, gaps: [{ code: "bundle-missing", count: 1 }] })]);
    expect(cond(r, "restore-partial")).toMatchObject({ count: 1, reasons: [{ code: "bundle-missing", count: 1 }] });
    expect(r.restore.state).toBe("partial");
  });
  it("lists a check-failed row with sqlite-corrupt", () => {
    const row = { id: "alpha-hourly", priority: "critical", state: "check-failed" as const, checks: [] };
    const r = e([ok("sample"), drill("full", T0 - DAY * 1000, { datasets: [row], gaps: [{ code: "sqlite-corrupt", count: 1 }] })]);
    expect(cond(r, "restore-partial")!.reasons).toEqual([{ code: "sqlite-corrupt", count: 1 }]);
  });
  it("lists a stale kind with its age, and a log of synthetic drills alone as restore-never", () => {
    const old = e([drill("sample", T0 - 10 * DAY * 1000), drill("full", T0 - 100 * DAY * 1000)]);
    expect(cond(old, "restore-stale")).toMatchObject({ count: 2, age_s: 100 * DAY });
    const syn = e([synthetic("sample", T0 - 1000), synthetic("full", T0 - 1000)]);
    expect(codesOf(syn).filter((c) => c.startsWith("restore"))).toEqual(["restore-never"]);
    expect(cond(syn, "restore-never")!.count).toBe(2);
    expect(syn.restore.state).toBe("test");
    expect(e([]).restore.state).toBe("never-run");
  });
  it("uses the gaps of a non-synthetic record only", () => {
    const r = e([ok("sample"), synthetic("full", T0 - 10, { gaps: [{ code: "locked", count: 1 }] }), drill("full", T0 - DAY * 1000, { outcome: "failed", gaps: [{ code: "wrong-key", count: 1 }] })]);
    expect(cond(r, "restore-failed")!.reasons).toEqual([{ code: "wrong-key", count: 1 }]);
  });
});

describe("spec 472 AC-6: the capacity", () => {
  const cap = (over: Partial<HealthInput>) => assessHealth(healthyInput(T0, over), T0);
  it("is deferred when the headroom says defer, with its next check", () => {
    const r = cap({ headroom: { decision: "defer", reasons: ["volume-low", "volume-low", "pressure"], next_check_at: "2026-03-10T01:00:00Z" } });
    expect(cond(r, "capacity-deferred")).toMatchObject({ area: "capacity", reasons: [{ code: "volume-low", count: 2 }, { code: "pressure", count: 1 }] });
    expect(r.capacity).toEqual({ state: "partial", next_check_at: "2026-03-10T01:00:00Z" });
  });
  it("is deferred when the newest line was, and counts the trailing ones", () => {
    const runs = [stored(T0 - 5 * HOUR * 1000), notStored(T0 - 2 * HOUR * 1000, "deferred", ["volume-low"], { next_check_at: "2026-03-10T00:30:00Z" }), notStored(T0 - HOUR * 1000, "deferred", ["pressure"], { next_check_at: "2026-03-10T00:45:00Z" })];
    const r = cap({ runs });
    expect(cond(r, "capacity-deferred")).toMatchObject({ count: 2, total: 3 });
    expect(r.capacity.next_check_at).toBe("2026-03-10T00:45:00Z");
    expect(r.capacity.state).toBe("partial");
  });
  it("copies a next check only in the manifest's form", () => {
    expect(cap({ headroom: { decision: "defer", reasons: [], next_check_at: "tomorrow" } }).capacity.next_check_at).toBeNull();
  });
  it("is unhealthy when the estimate does not fit", () => {
    const r = cap({ estimate: { fits: false, reasons: ["over-cap", "basis-synthetic"] } });
    expect(cond(r, "capacity-cost")!.reasons).toEqual([{ code: "basis-synthetic", count: 1 }, { code: "over-cap", count: 1 }]);
    expect(r.capacity.state).toBe("unhealthy");
    expect(cap({ estimate: { fits: undefined as never, reasons: [] } }).capacity.state).toBe("unhealthy");
  });
});

describe("spec 472 AC-7: unknown is not healthy", () => {
  const only = (reason: string, over: Partial<HealthInput>) => {
    const e = assessHealth(healthyInput(T0, over), T0);
    expect(cond(e, "evidence-missing")).toMatchObject({ area: "evidence", count: 1, reasons: [{ code: reason, count: 1 }] });
    return e;
  };
  it("holds each reason alone", () => {
    expect([only("runs", { runs: null }).heartbeat.state, only("runs", { runs: null }).backup.state, only("runs", { runs: null }).capacity.state]).toEqual(["unknown", "unknown", "unknown"]);
    const c = only("captures", { captures: null });
    expect([c.heartbeat.state, c.backup.state, c.restore.state, c.capacity.state]).toEqual(["unknown", "unknown", "verified", "current"]);
    const d = only("drills", { drills: null });
    expect([d.heartbeat.state, d.restore.state, d.restore.sample.state]).toEqual(["current", "unknown", "unknown"]);
    expect(only("headroom", { headroom: null }).capacity.state).toBe("unknown");
    expect(only("estimate", { estimate: null }).capacity.state).toBe("unknown");
    expect(only("headroom", { headroom: null }).heartbeat.state).toBe("current");
    expect(only("no-schedule", { captures: [{ ...CAPS[0]!, interval_s: null }] }).backup.state).toBe("unknown");
    const f = only("future", { runs: [stored(T0 + 301_000)] });
    expect([f.heartbeat.state, f.backup.state]).toEqual(["unknown", "unknown"]);
    expect(f.heartbeat.last_at).toBeNull();
    const fr = only("future", { drills: [drill("sample", T0 + 301_000), ...goodDrills(T0)] });
    expect(fr.restore.state).toBe("unknown");
    expect(assessHealth(healthyInput(T0, { runs: [stored(T0 + 300_000)] }), T0).conditions).toEqual([]);
  });
  it("lists none of an unknown area's own conditions", () => {
    const e = assessHealth(healthyInput(T0, { runs: null, drills: null, estimate: { fits: false, reasons: ["over-cap"] } }), T0);
    expect(codesOf(e)).toEqual(["evidence-missing"]);
  });
  it("gives four unknown areas for all inputs null", () => {
    const e = assessHealth({ activation: "enabled", policy: POLICY, captures: null, runs: null, drills: null, headroom: null, estimate: null }, T0);
    expect([e.heartbeat.state, e.backup.state, e.restore.state, e.capacity.state, e.state]).toEqual(Array(5).fill("unknown"));
    expect(codesOf(e)).toEqual(["evidence-missing"]);
    expect(cond(e, "evidence-missing")!.count).toBe(5);
  });
});

describe("spec 472 AC-10: under test", () => {
  it("shows test where the areas would be healthy, and lists the conditions", () => {
    const e = assessHealth(healthyInput(T0, { activation: "test" }), T0);
    expect([e.state, e.heartbeat.state, e.backup.state, e.restore.state, e.capacity.state]).toEqual(Array(5).fill("test"));
    expect(e.activation).toBe("test");
    const bad = assessHealth(healthyInput(T0, { activation: "test", runs: [notStored(T0 - 1000, "failed", ["wrong-key"])], estimate: { fits: false, reasons: [] } }), T0);
    expect(bad.backup.state).toBe("unhealthy");
    expect(bad.capacity.state).toBe("unhealthy");
    expect(bad.state).toBe("unhealthy");
    expect(codesOf(bad)).toContain("backup-failing");
  });
  it("uses the same judgment as enabled otherwise", () => {
    const a = assessHealth(healthyInput(T0, { runs: [runLine(T0 - 9 * HOUR * 1000)] }), T0);
    const b = assessHealth(healthyInput(T0, { runs: [runLine(T0 - 9 * HOUR * 1000)], activation: "test" }), T0);
    expect(b.conditions).toEqual(a.conditions);
    expect(IDS.length).toBe(2);
  });
});
