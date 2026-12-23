import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_QUOTA_PARAMS, noteRunStarted, observeRun, planLaunch, readBook } from "../src/quota/book.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";
import { writeUsageRecord, type UsageRecord } from "../src/state/runs.ts";
import {
  applyCompletion, emptyUsage, generalRate, lowerMedian, measureAt, modelRate, project, settle, usableReport,
  type ClaudeUsage, type Completion, type Sample,
} from "../src/quota/utilisation.ts";

const FM = "claude-fable-5-2";
const at = (s: string) => new Date(s);
const R5 = "2026-12-23T16:00:00Z", R7 = "2026-12-26T10:00:00Z";
const rl = (five: number, seven: number, when: string | null, r5 = R5, r7 = R7) => ({ at: when, five_hour: { utilization: five, resets_at: r5 }, seven_day: { utilization: seven, resets_at: r7 } });
let n = 0;
const comp = (over: Partial<Completion> = {}): Completion => ({ run_id: `c${n++}`, model: FM, cost_usd: 1, started_at: "2026-12-23T11:00:00Z", ended_at: "2026-12-23T11:05:00Z", ...over });
const sample = (points: number, usd: number, bucket = "mixed", closed = "2026-12-22T10:00:00Z"): Sample => ({ resets_at: R5, points, usd, model_usd: { [bucket]: usd }, closed_at: closed, bucket });

describe("the report of a completion (spec 380 section 3)", () => {
  it("takes `at` when it lies in the run and the start otherwise; a usable report needs both windows and later resets", () => {
    expect(usableReport(comp({ rate_limits: rl(0.1, 0.1, "2026-12-23T11:02:00Z") }))!.t).toBe(Date.parse("2026-12-23T11:02:00Z"));
    expect(usableReport(comp({ rate_limits: rl(0.1, 0.1, "2026-12-23T12:02:00Z") }))!.t).toBe(Date.parse("2026-12-23T11:00:00Z"));
    expect(usableReport(comp({ rate_limits: { at: null, five_hour: null, seven_day: { utilization: 0, resets_at: R7 } } }))).toBeNull();
    expect(usableReport(comp({ rate_limits: rl(0.1, 0.1, null, "2026-12-23T10:59:00Z") }))).toBeNull();
    expect(usableReport(comp())).toBeNull();
  });
});

describe("the latest report (spec 380 AC-1)", () => {
  it("keeps a first report, replaces it with a later one and keeps only the runs after it", () => {
    const cu = emptyUsage();
    applyCompletion(cu, comp({ run_id: "a", rate_limits: rl(0.3, 0.1, "2026-12-23T11:01:00Z") }));
    expect(cu.report).toEqual({ at: "2026-12-23T11:01:00.000Z", run_id: "a", five_hour: { utilization: 0.3, resets_at: R5 }, seven_day: { utilization: 0.1, resets_at: R7 } });
    expect(cu.unreported_at).toBeNull();
    expect(cu.since.map((s) => s.run_id)).toEqual(["a"]);
    applyCompletion(cu, comp({ run_id: "b", started_at: "2026-12-23T11:10:00Z", ended_at: "2026-12-23T11:15:00Z" }));
    expect(cu.unreported_at).toBe("2026-12-23T11:15:00Z");
    expect(cu.since.map((s) => s.run_id)).toEqual(["a", "b"]);
    applyCompletion(cu, comp({ run_id: "c", started_at: "2026-12-23T11:20:00Z", ended_at: "2026-12-23T11:25:00Z", rate_limits: rl(0.4, 0.1, "2026-12-23T11:22:00Z") }));
    expect(cu.report!.run_id).toBe("c");
    expect(cu.unreported_at).toBeNull();
    // `a` and `b` ended before the report; `c` carried it.
    expect(cu.since.map((s) => s.run_id)).toEqual(["c"]);
  });

  it("lets an older report replace nothing, clear unreported_at and join `since` only when it ended later", () => {
    const cu = emptyUsage();
    applyCompletion(cu, comp({ run_id: "new", started_at: "2026-12-23T17:00:00Z", ended_at: "2026-12-23T17:01:00Z", rate_limits: rl(0.5, 0.2, "2026-12-23T17:01:00Z", "2026-12-23T22:00:00Z") }));
    applyCompletion(cu, comp({ run_id: "late", started_at: "2026-12-23T16:50:00Z", ended_at: "2026-12-23T17:10:00Z", rate_limits: rl(0.4, 0.2, "2026-12-23T16:55:00Z", "2026-12-23T22:00:00Z") }));
    expect(cu.report!.run_id).toBe("new");
    expect(cu.unreported_at).toBeNull();
    expect(cu.since.map((s) => s.run_id)).toEqual(["new", "late"]);
    applyCompletion(cu, comp({ run_id: "early", started_at: "2026-12-23T16:40:00Z", ended_at: "2026-12-23T16:58:00Z", rate_limits: rl(0.3, 0.2, "2026-12-23T16:41:00Z", "2026-12-23T22:00:00Z") }));
    expect(cu.since.map((s) => s.run_id)).toEqual(["new", "late"]);
  });

  it("sets unreported_at for a report with a null window, and counts a cost that is not a number as 0", () => {
    const cu = emptyUsage();
    applyCompletion(cu, comp({ run_id: "a", rate_limits: rl(0.3, 0.1, null) }));
    applyCompletion(cu, comp({ run_id: "b", cost_usd: null, ended_at: "2026-12-23T11:30:00Z", rate_limits: { at: null, five_hour: null, seven_day: { utilization: 0.1, resets_at: R7 } } }));
    expect(cu.unreported_at).toBe("2026-12-23T11:30:00Z");
    expect(cu.since.at(-1)).toMatchObject({ run_id: "b", cost_usd: 0 });
  });

  it("drops the runs that ended before a passed seven-day reset", () => {
    const cu = emptyUsage();
    applyCompletion(cu, comp({ run_id: "a", rate_limits: rl(0.3, 0.9, null, R5, "2026-12-23T12:00:00Z") }));
    applyCompletion(cu, comp({ run_id: "b", started_at: "2026-12-23T11:50:00Z", ended_at: "2026-12-23T12:10:00Z" }));
    settle(cu, at("2026-12-23T11:59:00Z"));
    expect(cu.since.map((s) => s.run_id)).toEqual(["a", "b"]);
    settle(cu, at("2026-12-23T12:20:00Z"));
    expect(cu.since.map((s) => s.run_id)).toEqual(["b"]);
  });
});

describe("pairs, spans and samples (spec 380 AC-2)", () => {
  const first = () => {
    const cu = emptyUsage();
    applyCompletion(cu, comp({ run_id: "r1", started_at: "2026-12-23T17:00:00Z", ended_at: "2026-12-23T17:01:00Z", cost_usd: 0, rate_limits: rl(0.31, 0.09, "2026-12-23T17:01:00Z", "2026-12-23T22:00:00Z") }));
    return cu;
  };
  const second = (cu: ClaudeUsage, usd: number, five: number, seven: number, at: string, model = "claude-fable-5-2") => {
    const ended = new Date(Date.parse(at) - 1000).toISOString();
    applyCompletion(cu, comp({ model, cost_usd: usd, started_at: "2026-12-23T17:02:00Z", ended_at: ended }));
    applyCompletion(cu, comp({ cost_usd: 0, started_at: at, ended_at: at, rate_limits: rl(five, seven, at, "2026-12-23T22:00:00Z") }));
  };

  it("adds the points and dollars between two reports, and closes a span at 10 USD (five-hour) but not 40 (week)", () => {
    const cu = first();
    second(cu, 3, 0.37, 0.10, "2026-12-23T17:20:00Z");
    expect(cu.open.five_hour!.points).toBeCloseTo(0.06, 10);
    expect(cu.open.five_hour!.usd).toBe(3);
    expect(cu.open.seven_day!.points).toBeCloseTo(0.01, 10);
    expect(cu.open.seven_day!.usd).toBe(3);
    expect(cu.samples.five_hour).toEqual([]);
    second(cu, 8, 0.45, 0.11, "2026-12-23T17:40:00Z");
    expect(cu.samples.five_hour).toHaveLength(1);
    expect(cu.samples.five_hour[0]).toMatchObject({ usd: 11, bucket: FM, closed_at: "2026-12-23T17:40:00.000Z" });
    expect(cu.samples.five_hour[0]!.points).toBeCloseTo(0.14, 10);
    expect(cu.open.five_hour).toBeNull();
    expect(cu.open.seven_day!.usd).toBe(11);
    expect(cu.samples.seven_day).toEqual([]);
    second(cu, 29, 0.6, 0.15, "2026-12-23T18:00:00Z");
    expect(cu.samples.seven_day).toHaveLength(1);
    expect(cu.open.seven_day).toBeNull();
  });

  it("drops the open span when the reset changes, and forms no pair for zero dollars or a fallen utilisation", () => {
    const cu = first();
    second(cu, 3, 0.37, 0.10, "2026-12-23T17:20:00Z");
    // same resets, no dollars: nothing changes
    applyCompletion(cu, comp({ cost_usd: 0, started_at: "2026-12-23T17:30:00Z", ended_at: "2026-12-23T17:30:00Z", rate_limits: rl(0.38, 0.1, "2026-12-23T17:30:00Z", "2026-12-23T22:00:00Z") }));
    expect(cu.open.five_hour).toMatchObject({ usd: 3 });
    // a fallen utilisation: no pair
    second(cu, 2, 0.1, 0.05, "2026-12-23T17:40:00Z");
    expect(cu.open.five_hour).toMatchObject({ usd: 3 });
    // a new five-hour reset: the span is dropped, the week's stays
    second(cu, 2, 0.2, 0.06, "2026-12-23T17:50:00Z");
    applyCompletion(cu, comp({ cost_usd: 1, started_at: "2026-12-23T18:00:00Z", ended_at: "2026-12-23T18:01:00Z" }));
    applyCompletion(cu, comp({ cost_usd: 0, started_at: "2026-12-23T18:05:00Z", ended_at: "2026-12-23T18:05:00Z", rate_limits: rl(0.0, 0.07, "2026-12-23T18:05:00Z", "2026-12-24T03:00:00Z", R7) }));
    expect(cu.open.five_hour).toBeNull();
    expect(cu.open.seven_day).not.toBeNull();
  });

  it("calls a span a model's sample at a 0.9 share, and mixed otherwise; each bucket keeps its 12 latest", () => {
    const cu = first();
    applyCompletion(cu, comp({ model: "m-a", cost_usd: 6, started_at: "2026-12-23T17:02:00Z", ended_at: "2026-12-23T17:03:00Z" }));
    second(cu, 5, 0.5, 0.1, "2026-12-23T17:20:00Z", "m-b");
    expect(cu.samples.five_hour[0]!.bucket).toBe("mixed");
    const many = Array.from({ length: 13 }, (_, i) => sample(0.1, 10, "m-a", `2026-12-${String(1 + i).padStart(2, "0")}T00:00:00Z`));
    const kept = emptyUsage();
    kept.samples.five_hour = many;
    kept.report = { at: "2026-12-23T11:00:00.000Z", run_id: "x", five_hour: { utilization: 0, resets_at: R5 }, seven_day: { utilization: 0, resets_at: R7 } };
    applyCompletion(kept, comp({ model: "m-a", cost_usd: 10, started_at: "2026-12-23T11:01:00Z", ended_at: "2026-12-23T11:02:00Z" }));
    applyCompletion(kept, comp({ cost_usd: 0, started_at: "2026-12-23T11:10:00Z", ended_at: "2026-12-23T11:10:00Z", rate_limits: rl(0.1, 0.01, null) }));
    expect(kept.samples.five_hour).toHaveLength(12);
    expect(kept.samples.five_hour[0]!.closed_at).toBe("2026-12-03T00:00:00Z");
    expect(kept.samples.five_hour.at(-1)!.closed_at).toBe("2026-12-23T11:10:00.000Z");
  });
});

describe("the rate (spec 380 AC-3)", () => {
  const withRatios = (ratios: number[], bucket = "mixed") => {
    const cu = emptyUsage();
    cu.samples.five_hour = ratios.map((r, i) => sample(r * 10, 10, bucket, `2026-12-0${i + 1}T00:00:00Z`));
    return cu;
  };
  it("is the lower median of the samples, 0 being a rate", () => {
    expect(lowerMedian([3, 1, 2])).toBe(2);
    expect(lowerMedian([4, 1, 3, 2])).toBe(2);
    expect(generalRate(withRatios([0.05, 0.018, 0.02, 0.02]), "five_hour")).toBeCloseTo(0.02, 10);
    expect(generalRate(withRatios([0.05, 0.018, 0.02]), "five_hour")).toBeNull();
    expect(generalRate(withRatios([0.05, 0.018, 0.02, 0.02, 0.5]), "five_hour")).toBeCloseTo(0.02, 10);
    expect(generalRate(withRatios([0, 0, 0, 0]), "five_hour")).toBe(0);
  });
  it("is a model's own rate with four samples of its bucket, and the general rate with three", () => {
    const cu = withRatios([0.02, 0.02, 0.02, 0.02]);
    cu.samples.five_hour.push(...[0.1, 0.1, 0.1, 0.1].map((r, i) => sample(r * 10, 10, "m-a", `2026-12-1${i}T00:00:00Z`)));
    cu.samples.five_hour.push(...[0.5, 0.5, 0.5].map((r, i) => sample(r * 10, 10, "m-b", `2026-12-2${i}T00:00:00Z`)));
    expect(modelRate(cu, "five_hour", "m-a")).toBeCloseTo(0.1, 10);
    expect(modelRate(cu, "five_hour", "m-b")).toBe(generalRate(cu, "five_hour"));
    expect(modelRate(emptyUsage(), "five_hour", "m-a")).toBeNull();
  });
});

describe("which measure decides (spec 380 AC-4)", () => {
  const now = at("2026-12-23T12:00:00Z");
  const ready = (): ClaudeUsage => {
    const cu = emptyUsage();
    for (const k of ["five_hour", "seven_day"] as const) cu.samples[k] = [0, 1, 2, 3].map((i) => sample(0.2, 10, "mixed", `2026-12-0${i + 1}T00:00:00Z`));
    cu.report = { at: "2026-12-23T11:30:00.000Z", run_id: "r", five_hour: { utilization: 0.5, resets_at: R5 }, seven_day: { utilization: 0.1, resets_at: R7 } };
    return cu;
  };
  it("names the first reason that fails", () => {
    expect(measureAt(ready(), now)).toMatchObject({ measure: "utilisation", five_hour_rate: 0.02, seven_day_rate: 0.02 });
    expect(measureAt({ ...ready(), report: null }, now)).toMatchObject({ measure: "dollars", reason: "no-report", report_at: null });
    const norate = ready(); norate.samples.seven_day.pop();
    expect(measureAt(norate, now)).toMatchObject({ measure: "dollars", reason: "no-rate", seven_day_rate: null });
    const stale = { ...ready(), unreported_at: "2026-12-23T11:50:00Z" };
    expect(measureAt(stale, now)).toMatchObject({ measure: "dollars", reason: "stale-report" });
  });
  it("is current again once the latest report's reset has passed with no run since", () => {
    const cu = { ...ready(), unreported_at: "2026-12-23T11:50:00Z" };
    cu.report!.five_hour.resets_at = "2026-12-23T11:55:00Z";
    expect(measureAt(cu, now).measure).toBe("utilisation");
    cu.unreported_at = "2026-12-23T11:56:00Z";
    expect(measureAt(cu, now)).toMatchObject({ measure: "dollars", reason: "stale-report" });
  });
});

describe("the projection (spec 380 AC-5)", () => {
  const now = at("2026-12-23T12:00:00Z");
  const cu = (u: number, rate: number): ClaudeUsage => {
    const c = emptyUsage();
    for (const k of ["five_hour", "seven_day"] as const) c.samples[k] = [0, 1, 2, 3].map((i) => sample(rate * 10, 10, "mixed", `2026-12-0${i + 1}T00:00:00Z`));
    c.report = { at: "2026-12-23T11:30:00.000Z", run_id: "r", five_hour: { utilization: u, resets_at: R5 }, seven_day: { utilization: 0.1, resets_at: R7 } };
    return c;
  };
  it("adds the rate times the dollars to the reported figure", () => {
    const c = cu(0.62, 0.02);
    c.since = [{ run_id: "s", model: FM, cost_usd: 6, ended_at: "2026-12-23T11:40:00Z" }];
    expect(project(c, "five_hour", now, { [FM]: 9 }, 5 * 3_600_000)).toMatchObject({ projection: expect.closeTo(0.92, 10), over: false, since_usd: 6, end: R5 });
    expect(project(c, "five_hour", now, { [FM]: 14 }, 5 * 3_600_000)).toMatchObject({ projection: expect.closeTo(1.02, 10), over: true });
  });
  it("counts from 0 and only the runs after a passed reset", () => {
    const c = cu(0.9, 0.02);
    c.report!.five_hour.resets_at = "2026-12-23T11:45:00Z";
    c.since = [{ run_id: "a", model: FM, cost_usd: 6, ended_at: "2026-12-23T11:40:00Z" }, { run_id: "b", model: FM, cost_usd: 2, ended_at: "2026-12-23T11:50:00Z" }];
    const p = project(c, "five_hour", now, {}, 5 * 3_600_000)!;
    expect(p).toMatchObject({ utilization: 0, since_usd: 2, end: "2026-12-23T17:00:00.000Z" });
    expect(p.projection).toBeCloseTo(0.04, 10);
  });
  it("launches at exactly 1 (binary-exact figures)", () => {
    const p = project(cu(0.5, 1 / 32), "five_hour", now, { [FM]: 16 }, 5 * 3_600_000)!;
    expect(p.projection).toBe(1);
    expect(p.over).toBe(false);
  });
});

// The book level: a fixture book with a current report and a rate for each window.
describe("the launch decision under the utilisation measure (spec 380 AC-4 to AC-8)", () => {
  const NOW = at("2026-12-23T12:00:00Z");
  const params = DEFAULT_QUOTA_PARAMS;
  const rateBook = (o: { five?: number; seven?: number; fiveRate?: number; sevenRate?: number; since?: ClaudeUsage["since"]; deferred?: ClaudeUsage["deferred"]; measure?: "utilisation" | "dollars"; r7?: string; costs?: Record<string, number[]>; inFlight?: Record<string, object>; window?: object }) => {
    const paths = statePaths(mkdtempSync(join(tmpdir(), "quota-util-")));
    const cu = emptyUsage();
    cu.samples.five_hour = [0, 1, 2, 3].map((i) => sample((o.fiveRate ?? 0.02) * 10, 10, "mixed", `2026-12-0${i + 1}T00:00:00Z`));
    cu.samples.seven_day = [0, 1, 2, 3].map((i) => sample((o.sevenRate ?? 0.005) * 10, 10, "mixed", `2026-12-0${i + 1}T00:00:00Z`));
    cu.report = { at: "2026-12-23T11:30:00.000Z", run_id: "r", five_hour: { utilization: o.five ?? 0.62, resets_at: R5 }, seven_day: { utilization: o.seven ?? 0.1, resets_at: o.r7 ?? R7 } };
    cu.since = o.since ?? [{ run_id: "s", model: FM, cost_usd: 6, ended_at: "2026-12-23T11:40:00Z" }];
    cu.measure = o.measure ?? "utilisation";
    if (o.deferred) cu.deferred = o.deferred;
    return ensureStateDirs(paths).then(() => {
      writeFileSync(paths.quota, JSON.stringify({
        limits: {}, backoff: {}, capacity: [], capacity_rule: 3, seeded: true, window: o.window ?? null, claude_usage: cu,
        costs: o.costs ?? { [`review|${FM}`]: [5], [`other|${FM}`]: [4] },
        in_flight: o.inFlight ?? { "issue:9|other": { model: FM, started_at: "2026-12-23T11:55:00Z", confirmed: true } },
      }));
      return paths;
    });
  };
  const req = { what: "issue:1", stage: "review", tier: "strong" as const, harness: "claude" as const, model: FM };
  const events = (paths: ReturnType<typeof statePaths>) => readdirSync(paths.events).flatMap((f) => readFileSync(join(paths.events, f), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { kind: string; payload: Record<string, unknown> }));

  it("runs at a projection of 0.92 and defers to the reported reset at 1.02, with the fields of the deferral", async () => {
    const run = await rateBook({});
    expect(await planLaunch(run, req, params, NOW)).toEqual({ kind: "run", model: FM, harness: "claude" });
    expect(Object.keys((await readBook(run)).in_flight)).toContain("issue:1|review");
    const paths = await rateBook({ costs: { [`review|${FM}`]: [10], [`other|${FM}`]: [4] } });
    const d = await planLaunch(paths, req, params, NOW);
    expect(d).toMatchObject({ kind: "wait", until: R5, key: "claude", scope: "session" });
    if (d.kind !== "wait") throw new Error();
    expect(d.reason).toBe("deferred to the five-hour window's reset: reported 62% + ahead 40% (since the report 6.00 + in flight 4.00 + estimate 10.00 USD) > 100%");
    expect(d.defer).toMatchObject({ measure: "utilisation", window: "five_hour", estimate: 10, in_flight: 4, since_usd: 6, utilization: 0.62, report_at: "2026-12-23T11:30:00.000Z" });
    const ev = events(paths).filter((e) => e.kind === "quota.deferred");
    expect(ev).toHaveLength(1);
    expect(ev[0]!.payload).toMatchObject({ key: "claude", scope: "session", resets_at: R5, stage: "review", model: FM, cause: "window", measure: "utilisation", window: "five_hour", since_usd: 6, utilization: 0.62 });
    expect(ev[0]!.payload).not.toHaveProperty("spent");
    expect(ev[0]!.payload).not.toHaveProperty("capacity");
    // once per stage per window
    expect((await planLaunch(paths, req, params, NOW)).kind).toBe("run");
    expect(events(paths).filter((e) => e.kind === "quota.deferred")).toHaveLength(1);
    expect((await readBook(paths)).claude_usage!.deferred.five_hour["issue:1|review"]).toBe(R5);
  });

  it("discards malformed persisted projection evidence without failing a launch (spec 380 section 5)", async () => {
    const paths = await rateBook({});
    const raw = JSON.parse(readFileSync(paths.quota, "utf8"));
    const valid = raw.claude_usage.since;
    const bad = { run_id: "malformed", model: FM, cost_usd: 100, ended_at: "2026-12-23T11:50:00Z" };
    raw.claude_usage.since = [...valid,
      { ...bad, model: { toString: null, valueOf: null } },
      { ...bad, ended_at: { toString: null, valueOf: null } },
      { ...bad, cost_usd: "100" },
    ];
    writeFileSync(paths.quota, JSON.stringify(raw));
    await expect(planLaunch(paths, req, params, NOW)).resolves.toEqual({ kind: "run", model: FM, harness: "claude" });
    expect((await readBook(paths)).claude_usage!.since).toEqual(valid);
  });

  it("forms pre-reset report pairs before expiring dollars when a completion is observed after the reset (spec 380 AC-1, AC-2)", async () => {
    const paths = await rateBook({
      r7: NOW.toISOString(), measure: "dollars",
      since: [{ run_id: "between", model: FM, cost_usd: 40, ended_at: "2026-12-23T11:40:00Z" }],
    });
    const raw = JSON.parse(readFileSync(paths.quota, "utf8"));
    // Each new span must become the fourth sample, making both rates available.
    raw.claude_usage.samples.five_hour.pop();
    raw.claude_usage.samples.seven_day.pop();
    writeFileSync(paths.quota, JSON.stringify(raw));
    const usage: UsageRecord = {
      ...comp({
        run_id: "delayed",
        started_at: "2026-12-23T11:45:00Z", ended_at: "2026-12-23T11:55:00Z",
      }),
      cost_usd: 0, rate_limits: rl(0.72, 0.2, "2026-12-23T11:50:00Z", R5, NOW.toISOString()),
      issue: 1, stage: "review", harness: "claude", outcome: "ok",
      attempt: 1, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0,
      turns: 1, tool_calls: 0, wall_seconds: 600, events_path: "",
    };
    const lines: Record<string, unknown>[] = [];
    await observeRun(paths, usage, { outcome: "ok", reason: null, apiErrorStatus: null, finalText: null }, at("2026-12-23T12:01:00Z"), params.sessionWindowMs, { log: (r) => lines.push(r) });
    const cu = (await readBook(paths)).claude_usage!;
    for (const window of ["five_hour", "seven_day"] as const) {
      expect(cu.samples[window]).toHaveLength(4);
      const closed = cu.samples[window].find((s) => s.closed_at === "2026-12-23T11:50:00.000Z")!;
      expect(closed).toMatchObject({ usd: 40, model_usd: { [FM]: 40 }, bucket: FM });
      expect(closed.points).toBeCloseTo(0.1);
      expect(cu.open[window]).toBeNull();
    }
    expect(cu.report!.run_id).toBe("delayed");
    // Step 4 still removes the old week's dollars, but only after the pairs used them.
    expect(cu.since).toEqual([]);
    expect(cu.measure).toBe("utilisation");
    expect(lines.filter((r) => r.kind === "quota-measure")).toMatchObject([{ measure: "utilisation" }]);
  });

  it("expires utilisation keys on non-Claude completions and other clocked updates (spec 380 AC-5)", async () => {
    const paths = await rateBook({});
    const raw = JSON.parse(readFileSync(paths.quota, "utf8"));
    for (const k of ["five_hour", "seven_day"]) raw.claude_usage.deferred[k] = {
      expired: "2026-12-23T11:59:00Z", boundary: NOW.toISOString(), future: R7,
    };
    writeFileSync(paths.quota, JSON.stringify(raw));
    const openai: UsageRecord = {
      ...comp(), cost_usd: 1, rate_limits: undefined, issue: 1, stage: "review", harness: "pi", model: "openai/gpt-6.1-sol", outcome: "ok",
      attempt: 1, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0,
      turns: 1, tool_calls: 0, wall_seconds: 60, events_path: "",
    };
    const lines: Record<string, unknown>[] = [];
    await observeRun(paths, openai, { outcome: "ok", reason: null, apiErrorStatus: null, finalText: null }, NOW, params.sessionWindowMs, { log: (r) => lines.push(r) });
    const after = (await readBook(paths)).claude_usage!;
    expect(after.deferred).toEqual({ five_hour: { future: R7 }, seven_day: { future: R7 } });
    expect(after.report).toEqual(raw.claude_usage.report);
    expect(after.samples).toEqual(raw.claude_usage.samples);
    expect(lines).toEqual([]);
    await noteRunStarted(paths, { what: "issue:2", stage: "review", model: FM, started_at: R7 });
    expect((await readBook(paths)).claude_usage!.deferred).toEqual({ five_hour: {}, seven_day: {} });

    const unseeded = statePaths(mkdtempSync(join(tmpdir(), "quota-no-seed-")));
    await ensureStateDirs(unseeded);
    await noteRunStarted(unseeded, { what: "issue:2", stage: "review", model: FM, started_at: NOW.toISOString() });
    expect((await readBook(unseeded)).claude_usage).toBeUndefined();
  });

  it("launches at exactly a projection of 1", async () => {
    const paths = await rateBook({ five: 0.5, fiveRate: 1 / 32, since: [], costs: { [`review|${FM}`]: [16] }, inFlight: {} });
    expect((await planLaunch(paths, req, params, NOW)).kind).toBe("run");
  });

  it("judges the week first: a weekly wait to the reported weekly reset, then the five-hour window once the week's key is held", async () => {
    const paths = await rateBook({ seven: 0.9, sevenRate: 0.01, five: 0.9 });
    const d = await planLaunch(paths, req, params, NOW);
    expect(d).toMatchObject({ kind: "wait", until: R7, scope: "weekly", defer: { window: "seven_day" } });
    if (d.kind !== "wait") throw new Error();
    expect(d.reason).toMatch(/^deferred to the week's reset: reported 90% \+ ahead /);
    expect(events(paths).find((e) => e.kind === "quota.deferred")!.payload).toMatchObject({ scope: "weekly", window: "seven_day", resets_at: R7 });
    const again = await planLaunch(paths, req, params, NOW);
    expect(again).toMatchObject({ kind: "wait", until: R5, scope: "session", defer: { window: "five_hour" } });
    expect((await planLaunch(paths, req, params, NOW)).kind).toBe("run");
    // the key expires with the reported reset
    const later = await planLaunch(paths, req, params, at("2026-12-26T10:00:01Z"));
    expect(later.kind).toBe("run");
  });

  it("routes a deferral to the request's peer, with no event, key or in-flight entry, and gives noSessionRoute none", async () => {
    const paths = await rateBook({ seven: 0.9, sevenRate: 0.01 });
    const sol = "openai/gpt-6.1-sol";
    const d = await planLaunch(paths, { ...req, fallback: sol, independent: false }, params, NOW);
    expect(d).toMatchObject({ kind: "run", model: sol, harness: "pi", note: { kind: "quota-fallback", from: FM, key: "claude", cause: "window", defer: { measure: "utilisation", window: "seven_day" } } });
    expect(events(paths).filter((e) => e.kind === "quota.deferred")).toHaveLength(0);
    const b = await readBook(paths);
    expect(b.claude_usage!.deferred.seven_day).toEqual({});
    expect(Object.keys(b.in_flight)).toEqual(["issue:9|other"]);
    const pinned = await planLaunch(paths, { ...req, fallback: sol, noSessionRoute: true }, params, NOW);
    expect(pinned).toMatchObject({ kind: "wait", until: R7, scope: "weekly" });
  });

  it("waits for a limited peer's earlier reset without keeping the key", async () => {
    const paths = await rateBook({ seven: 0.9, sevenRate: 0.01 });
    const raw = JSON.parse(readFileSync(paths.quota, "utf8"));
    raw.limits["pi:openai"] = { key: "pi:openai", scope: "unknown", resets_at: "2026-12-23T13:00:00Z", source: "backoff", reason: "", hit_at: "2026-12-23T11:00:00Z", run_id: "x" };
    writeFileSync(paths.quota, JSON.stringify(raw));
    const d = await planLaunch(paths, { ...req, fallback: "openai/gpt-6.1-sol" }, params, NOW);
    expect(d).toMatchObject({ kind: "wait", until: "2026-12-23T13:00:00Z", scope: "weekly" });
    expect((await readBook(paths)).claude_usage!.deferred.seven_day).toEqual({});
  });

  it("never reads the dollar window under the utilisation measure, and does not defer a standard-tier stage", async () => {
    const win = { start: "2026-12-23T08:00:00.000Z", end: "2026-12-23T13:00:00.000Z", spent_usd: 500, model_spend_usd: { [FM]: 500 }, sampled: false };
    const capacity = [1, 2, 3].map((i) => ({ kind: "hit", window_start: `2026-12-2${i - 1}T00:00:00Z`, window_end: `2026-12-2${i - 1}T05:00:00Z`, observed_at: `2026-12-2${i - 1}T04:00:00Z`, spent_usd: 40, model_spend_usd: { [FM]: 40 }, run_id: `h${i}` }));
    const paths = await rateBook({ window: win });
    const raw = JSON.parse(readFileSync(paths.quota, "utf8"));
    raw.capacity = capacity;
    writeFileSync(paths.quota, JSON.stringify(raw));
    expect((await planLaunch(paths, req, params, NOW)).kind).toBe("run");
    expect((await readBook(paths)).window).toMatchObject({ spent_usd: 500 });
    expect((await readBook(paths)).window!.deferred).toBeUndefined();
    const heavy = await rateBook({ costs: { [`review|${FM}`]: [100] } });
    expect((await planLaunch(heavy, { ...req, tier: "standard" }, params, NOW)).kind).toBe("run");
    expect((await planLaunch(heavy, req, { ...params, planWindows: false }, NOW)).kind).toBe("run");
  });

  it("writes one quota-measure line on each change, through the caller's log or the service log", async () => {
    const paths = await rateBook({ measure: "dollars" });
    const lines: Record<string, unknown>[] = [];
    await planLaunch(paths, req, params, NOW, (r) => lines.push(r));
    await planLaunch(paths, { ...req, what: "issue:2" }, params, NOW, (r) => lines.push(r));
    expect(lines).toEqual([{ kind: "quota-measure", measure: "utilisation", report_at: "2026-12-23T11:30:00.000Z", five_hour_rate: 0.02, seven_day_rate: 0.005 }]);
    // the report is stale from now on: one line with the reason, written to the service log
    const raw = JSON.parse(readFileSync(paths.quota, "utf8"));
    raw.claude_usage.unreported_at = "2026-12-23T11:50:00Z";
    writeFileSync(paths.quota, JSON.stringify(raw));
    await planLaunch(paths, req, params, NOW);
    await planLaunch(paths, req, params, NOW);
    const logged = readFileSync(paths.serviceLog, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({ kind: "quota-measure", measure: "dollars", reason: "stale-report", report_at: "2026-12-23T11:30:00.000Z" });
  });

  it("keeps the dollar comparison, with no measure field in its payload, when there is no rate", async () => {
    const paths = await rateBook({ measure: "dollars", fiveRate: 0.02 });
    const raw = JSON.parse(readFileSync(paths.quota, "utf8"));
    raw.claude_usage.samples.five_hour = [];
    raw.window = { start: "2026-12-23T08:00:00.000Z", end: "2026-12-23T13:00:00.000Z", spent_usd: 40, model_spend_usd: { [FM]: 40 }, sampled: false };
    raw.capacity = [1, 2, 3].map((i) => ({ kind: "hit", window_start: `2026-12-2${i - 1}T00:00:00Z`, window_end: `2026-12-2${i - 1}T05:00:00Z`, observed_at: `2026-12-2${i - 1}T04:00:00Z`, spent_usd: 45, model_spend_usd: { [FM]: 45 }, run_id: `h${i}` }));
    writeFileSync(paths.quota, JSON.stringify(raw));
    const d = await planLaunch(paths, req, params, NOW);
    expect(d).toMatchObject({ kind: "wait", until: "2026-12-23T13:00:00.000Z", scope: "session" });
    expect(events(paths).find((e) => e.kind === "quota.deferred")!.payload).not.toHaveProperty("measure");
    expect(events(paths).find((e) => e.kind === "quota.deferred")!.payload).toHaveProperty("capacity");
  });
});

describe("the usage records seed the evidence once (spec 380 AC-9)", () => {
  const record = (i: number, over: Partial<UsageRecord> = {}): UsageRecord => {
    const start = new Date(Date.parse("2026-12-22T10:00:00Z") + i * 1_200_000);
    const end = new Date(start.getTime() + 60_000);
    return {
      run_id: `u${i}`, issue: 1, stage: "review", attempt: 1, outcome: "ok", harness: "claude", model: FM, cost_usd: 25, input_tokens: 0, output_tokens: 0,
      cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, tool_calls: 0, wall_seconds: 60, started_at: start.toISOString(), ended_at: end.toISOString(), events_path: "",
      rate_limits: { at: end.toISOString(), five_hour: { utilization: 0.02 * i, resets_at: "2026-12-23T22:00:00Z" }, seven_day: { utilization: 0.005 * i, resets_at: "2026-12-29T22:00:00Z" } },
      ...over,
    };
  };
  const ok = { outcome: "ok" as const, reason: null, apiErrorStatus: null, finalText: null };
  const fresh = async () => { const p = statePaths(mkdtempSync(join(tmpdir(), "quota-seed-"))); await ensureStateDirs(p); return p; };

  it("builds the same book from the records as from observing the same runs in order, and seeds only once", async () => {
    const records = Array.from({ length: 12 }, (_, i) => record(i));
    const seeded = await fresh();
    for (const r of records) await writeUsageRecord(seeded, r);
    const lines: Record<string, unknown>[] = [];
    const now = at("2026-12-22T20:00:00Z");
    await planLaunch(seeded, { what: "issue:1", stage: "review", tier: "standard", harness: "claude", model: FM }, DEFAULT_QUOTA_PARAMS, now, (r) => lines.push(r));
    expect(lines.filter((l) => l.kind === "quota-measure")).toEqual([expect.objectContaining({ measure: "utilisation" })]);
    const observed = await fresh();
    for (const r of records) await observeRun(observed, r, ok, now);
    const a = (await readBook(seeded)).claude_usage!, b = (await readBook(observed)).claude_usage!;
    expect(a.samples.five_hour.length).toBeGreaterThanOrEqual(4);
    expect(a).toEqual(b);
    // no second seed: a record written later is not applied by a locked update
    await writeUsageRecord(seeded, record(30));
    await planLaunch(seeded, { what: "issue:1", stage: "review", tier: "standard", harness: "claude", model: FM }, DEFAULT_QUOTA_PARAMS, now, (r) => lines.push(r));
    expect((await readBook(seeded)).claude_usage).toEqual(a);
  });

  it("checks and logs the seeded measure when the first update is a non-Claude completion (spec 380 AC-9)", async () => {
    const paths = await fresh();
    for (let i = 0; i < 12; i++) await writeUsageRecord(paths, record(i));
    const lines: Record<string, unknown>[] = [];
    const now = at("2026-12-22T20:00:00Z");
    const openai = record(20, { harness: "pi", model: "openai/gpt-6.1-sol", rate_limits: undefined });
    await observeRun(paths, openai, ok, now, DEFAULT_QUOTA_PARAMS.sessionWindowMs, { log: (r) => lines.push(r) });
    const cu = (await readBook(paths)).claude_usage!;
    expect(cu.measure).toBe("utilisation");
    expect(lines.filter((l) => l.kind === "quota-measure")).toEqual([{
      kind: "quota-measure", measure: "utilisation", report_at: record(11).ended_at,
      five_hour_rate: generalRate(cu, "five_hour"), seven_day_rate: generalRate(cu, "seven_day"),
    }]);
    await observeRun(paths, openai, ok, now, DEFAULT_QUOTA_PARAMS.sessionWindowMs, { log: (r) => lines.push(r) });
    expect(lines.filter((l) => l.kind === "quota-measure")).toHaveLength(1);
  });

  it("leaves the run it observes out of the seed and applies it once", async () => {
    const paths = await fresh();
    const r0 = record(0), r1 = record(1);
    await writeUsageRecord(paths, r0);
    await writeUsageRecord(paths, r1);
    await observeRun(paths, r1, ok, at("2026-12-22T11:00:00Z"));
    expect((await readBook(paths)).claude_usage!.since.map((s) => s.run_id)).toEqual(["u1"]);
  });

  it("creates the key with no report and writes no line for a usage directory with none", async () => {
    const paths = await fresh();
    await writeUsageRecord(paths, record(0, { rate_limits: undefined }));
    await planLaunch(paths, { what: "issue:1", stage: "review", tier: "standard", harness: "claude", model: FM }, DEFAULT_QUOTA_PARAMS, at("2026-12-22T12:00:00Z"));
    expect((await readBook(paths)).claude_usage).toEqual({ report: null, unreported_at: "2026-12-22T10:01:00.000Z", since: [], open: { five_hour: null, seven_day: null }, samples: { five_hour: [], seven_day: [] }, deferred: { five_hour: {}, seven_day: {} }, measure: "dollars" });
    expect(existsSync(paths.serviceLog) ? readFileSync(paths.serviceLog, "utf8") : "").not.toContain("quota-measure");
  });
});
