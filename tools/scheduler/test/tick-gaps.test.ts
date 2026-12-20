import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { agentsDir } from "../src/config.ts";
import { claimOpen } from "../src/events/claimed.ts";
import { openIndex } from "../src/events/index.ts";
import { GAP_MINUTES, GAP_TOTAL_MINUTES, IDLE_MINUTES, LIST_MAX, readTickGaps } from "../src/events/tick-gaps.ts";
import { computeMetrics } from "../src/metrics/compute.ts";
import { loadMetricDefinitions } from "../src/metrics/definitions.ts";
import { ensureStateDirs, statePaths, type StatePaths } from "../src/state/paths.ts";

const MIN = 60_000;
/** A Monday. */
const T0 = Date.parse("2026-12-07T00:00:00.000Z");
const at = (m: number) => new Date(T0 + m * MIN).toISOString();

async function world(): Promise<StatePaths> {
  const paths = statePaths(mkdtempSync(join(tmpdir(), "tick-gaps-")));
  await ensureStateDirs(paths);
  return paths;
}
let n = 0;
type Ev = [when: number, kind: string, payload?: Record<string, unknown>, issue?: number, run_id?: string];
function put(paths: StatePaths, events: Ev[]): void {
  mkdirSync(paths.events, { recursive: true });
  for (const [when, kind, payload = {}, issue, run_id] of events) {
    appendFileSync(join(paths.events, `${at(when).slice(0, 7)}.jsonl`), JSON.stringify({ id: `e${++n}`, at: at(when), kind, ...(issue === undefined ? {} : { issue }), ...(run_id ? { run_id } : {}), payload }) + "\n");
  }
}
const sample = (when: number, chains = 0, active = chains): Ev => [when, "slots.sample", { active, slots: 4, chains, standing: 0 }];
/** A sample every `step` minutes from `a` to `b`, both included. */
const ticks = (a: number, b: number, step = 5, active = 0): Ev[] => Array.from({ length: Math.floor((b - a) / step) + 1 }, (_, i) => sample(a + i * step, active, active));
const claimed = (when: number, issue: number): Ev => [when, "issue.claimed", {}, issue];
const released = (when: number, issue: number, reason: string): Ev => [when, "issue.released", { reason }, issue];
const moved = (when: number, issue: number, to: string, quota = false): Ev => [when, "chain.transition", { to, ...(quota ? { quota: true } : {}) }, issue];
const run = (start: number, end: number, issue: number, run_id: string): Ev => [end, "run.ended", { stage: "implement", started_at: at(start), ended_at: at(end) }, issue, run_id];

async function read(paths: StatePaths, from: number, to: number) {
  const db = openIndex(paths, { readOnly: true });
  try {
    return await readTickGaps(paths, db, { from: at(from), to: at(to) });
  } finally {
    db.close();
  }
}
const host = (paths: StatePaths, downtime: [number, number, string][]) =>
  writeFileSync(paths.host, JSON.stringify({ paused: null, last_seen_at: null, downtime: downtime.map(([a, b, reason]) => ({ from: at(a), to: at(b), reason })) }));
const serviceLog = (paths: StatePaths, lines: object[]) => writeFileSync(paths.serviceLog, lines.map((l) => JSON.stringify(l) + "\n").join(""));

it("has the constants of spec 342", () => {
  expect([GAP_MINUTES, GAP_TOTAL_MINUTES, IDLE_MINUTES, LIST_MAX]).toEqual([15, 10, 60, 20]);
});

it("reads the worked example of the 12-08 stall (spec 342 AC-6)", async () => {
  const paths = await world();
  mkdirSync(paths.events, { recursive: true });
  copyFileSync(join(import.meta.dirname, "fixtures", "tick-gaps", "2026-12.jsonl"), join(paths.events, "2026-12.jsonl"));
  writeFileSync(paths.host, JSON.stringify({ paused: null, last_seen_at: null, downtime: [{ from: "2026-12-08T14:21:04.608Z", to: "2026-12-09T09:17:01.119Z", reason: "stopped" }] }));
  serviceLog(paths, [{ at: "2026-12-09T09:17:01.101Z", kind: "started", previous: "unclean" }]);
  const db = openIndex(paths, { readOnly: true });
  const out = await readTickGaps(paths, db, { from: "2026-12-08T13:00:00.000Z", to: "2026-12-09T14:00:00.000Z" }).finally(() => db.close());

  const claim = (issue: number, stage: string, since: string, quota = false) => ({ issue, stage, since, quota });
  expect(out.tick_gaps).toEqual({
    threshold_minutes: 15, total: { count: 1, minutes: 1135.9 }, omitted: 0,
    gaps: [{
      from: "2026-12-08T14:21:04.512Z", to: "2026-12-09T09:17:01.123Z", minutes: 1135.9, chains_from: 4, chains_to: 0,
      claims: [
        claim(390, "verify", "2026-12-08T14:00:15.248Z"), claim(391, "implement", "2026-12-08T13:13:37.362Z"),
        claim(392, "review", "2026-12-08T14:20:09.088Z"), claim(433, "fix", "2026-12-08T13:54:48.670Z"),
      ],
      claims_to: [390, 391, 392, 433], cause: "stopped", downtime: [{ reason: "stopped", minutes: 1135.9 }],
      restarted: { at: "2026-12-09T09:17:01.101Z", previous: "unclean" },
    }],
  });
  expect(out.idle_windows.total).toEqual({ count: 1, minutes: 160 });
  expect(out.idle_windows.windows).toEqual([{
    from: "2026-12-09T10:50:00.000Z", to: "2026-12-09T13:30:00.000Z", minutes: 160, open: false,
    claims: [claim(391, "verify", "2026-12-09T10:10:00.000Z"), claim(392, "waiting", "2026-12-09T10:40:00.000Z", true), claim(433, "waiting", "2026-12-09T10:50:00.000Z", true)],
    runs: [], samples: { count: expect.any(Number), full: 0 },
  }]);
});

describe("tick gaps (spec 342 AC-1)", () => {
  it("lists a gap of exactly 15 minutes and not one a millisecond shorter, and makes none for the first sample", async () => {
    const paths = await world();
    put(paths, [sample(100), sample(115), sample(130 - 1 / MIN)]);
    const { tick_gaps } = await read(paths, 0, 200);
    expect(tick_gaps.gaps.map((g) => [g.from, g.to])).toEqual([[at(100), at(115)]]);
    expect(tick_gaps.total.count).toBe(2);
  });

  it("counts in the total only intervals of more than 10 minutes", async () => {
    const paths = await world();
    put(paths, [sample(0), sample(10), sample(22)]);
    const { tick_gaps } = await read(paths, 0, 100);
    expect(tick_gaps).toEqual({ threshold_minutes: 15, total: { count: 1, minutes: 12 }, gaps: [], omitted: 0 });
  });

  it("finds a gap whose first sample lies before the range, and nulls for absent chain counts", async () => {
    const paths = await world();
    put(paths, [claimed(-100, 7), [-90, "slots.sample"], [30, "slots.sample"]]);
    const { tick_gaps } = await read(paths, 0, 100);
    expect(tick_gaps.gaps).toEqual([expect.objectContaining({ from: at(-90), to: at(30), minutes: 120, chains_from: null, chains_to: null, claims: [{ issue: 7, stage: null, since: null, quota: false }], claims_to: [7] })]);
    expect((await read(paths, 31, 100)).tick_gaps.total.count).toBe(0);
  });

  it("matches scheduler_idle_hours over a Monday-to-Monday week", async () => {
    const paths = await world();
    const week = 7 * 24 * 60;
    put(paths, [sample(-60), sample(5), sample(17), sample(27), sample(500), sample(505), sample(515.5), sample(week - 30), sample(week + 40)]);
    const { tick_gaps } = await read(paths, 0, week);
    const db = openIndex(paths, { readOnly: true });
    const report = computeMetrics(db, loadMetricDefinitions(join(agentsDir, "metrics")), { from: new Date(at(0)), to: new Date(at(week)), names: ["scheduler_idle_hours"] });
    db.close();
    const bucket = report.metrics[0]!.buckets[0]!;
    expect(tick_gaps.total.count).toBe(bucket.n);
    expect(Math.abs(tick_gaps.total.minutes - bucket.value! * 60)).toBeLessThan(0.1);
  });
});

describe("a gap's cause (spec 342 AC-2)", () => {
  /** One gap from 0 to 100. */
  const gapped = async () => {
    const paths = await world();
    put(paths, [sample(0), sample(100)]);
    return paths;
  };
  const only = async (paths: StatePaths) => (await read(paths, 0, 200)).tick_gaps.gaps[0]!;

  it.each(["sleep", "stopped", "restart", "host"])("names %s from the downtime log", async (reason) => {
    const paths = await gapped();
    host(paths, [[-10, 60, reason]]);
    expect(await only(paths)).toMatchObject({ cause: reason, downtime: [{ reason, minutes: 60 }] });
  });

  it("names tick-overran from the service log", async () => {
    const paths = await gapped();
    serviceLog(paths, [{ at: at(99), kind: "tick-overran", ms: 98 * MIN, started_at: at(1) }]);
    expect(await only(paths)).toMatchObject({ cause: "tick-overran", downtime: [{ reason: "tick-overran", minutes: 98 }], restarted: null });
  });

  it("takes the first reason in order covering half, and lists both of two full covers", async () => {
    const paths = await gapped();
    host(paths, [[0, 100, "host"], [0, 100, "stopped"], [0, 40, "sleep"]]);
    expect(await only(paths)).toMatchObject({ cause: "stopped", downtime: [{ reason: "sleep", minutes: 40 }, { reason: "stopped", minutes: 100 }, { reason: "host", minutes: 100 }] });
  });

  it("has no cause under half, and counts overlapping intervals of one reason once", async () => {
    const paths = await gapped();
    host(paths, [[0, 30, "sleep"], [10, 40, "sleep"]]);
    expect(await only(paths)).toMatchObject({ cause: null, downtime: [{ reason: "sleep", minutes: 40 }] });
    host(paths, [[0, 50, "sleep"]]);
    expect((await only(paths)).cause).toBe("sleep");
  });

  it("lists a gap with no evidence, and takes the first started line after its start and not after its end", async () => {
    const paths = await gapped();
    expect(await only(paths)).toMatchObject({ cause: null, downtime: [], restarted: null });
    serviceLog(paths, [{ at: at(0), kind: "started", previous: "unclean" }, { at: at(100), kind: "started", previous: "restart" }, { at: at(101), kind: "started", previous: "none" }]);
    expect((await only(paths)).restarted).toEqual({ at: at(100), previous: "restart" });
  });
});

describe("unreadable evidence (spec 342 AC-3)", () => {
  it("reads a missing host.json as no downtime, with no downtime_error", async () => {
    const paths = await world();
    put(paths, [sample(0), sample(100)]);
    const { tick_gaps } = await read(paths, 0, 200);
    expect(tick_gaps.gaps).toHaveLength(1);
    expect("downtime_error" in tick_gaps).toBe(false);
  });

  it.each(["{", "{}"])("lists the gaps with the service log's part and the error when host.json is %j", async (text) => {
    const paths = await world();
    put(paths, [sample(0), sample(100)]);
    writeFileSync(paths.host, text);
    serviceLog(paths, [{ at: at(99), kind: "tick-overran", ms: 1, started_at: at(1) }]);
    appendFileSync(paths.serviceLog, "torn\n");
    const { tick_gaps } = await read(paths, 0, 200);
    expect(tick_gaps.gaps[0]!.cause).toBe("tick-overran");
    expect(tick_gaps.downtime_error).toEqual(expect.any(String));
    // The skipped line is left to the other readers of the file.
    expect((await import("node:fs")).readFileSync(paths.serviceLog, "utf8")).not.toContain("jsonl-skipped-lines");
  });

  it("does not read the service log without a gap", async () => {
    const paths = await world();
    put(paths, [sample(0), sample(5)]);
    mkdirSync(paths.serviceLog, { recursive: true });
    await expect(read(paths, 0, 200)).resolves.toMatchObject({ tick_gaps: { gaps: [] } });
  });
});

describe("idle windows (spec 342 AC-4)", () => {
  const windows = async (events: Ev[], from = 0, to = 200) => {
    const paths = await world();
    put(paths, events);
    return (await read(paths, from, to)).idle_windows;
  };
  const spans = (w: Awaited<ReturnType<typeof windows>>) => w.windows.map((x) => [x.from, x.to]);

  it("holds a claim through a postponed release", async () => {
    const out = await windows([claimed(0, 7), moved(10, 7, "waiting", true), released(10, 7, "postponed"), ...ticks(0, 100)], 0, 100);
    expect(out).toEqual({
      threshold_minutes: 60, total: { count: 1, minutes: 90 }, omitted: 0,
      windows: [{ from: at(10), to: at(100), minutes: 90, open: true, claims: [{ issue: 7, stage: "waiting", since: at(10), quota: true }], runs: [], samples: { count: 18, full: 0 } }],
    });
  });

  it("lists nothing with no claim held, or with no sample", async () => {
    expect((await windows([claimed(0, 7), released(5, 7, "done"), ...ticks(0, 200)])).windows).toEqual([]);
    expect((await windows([claimed(0, 7), sample(-1)], 0, 200)).windows).toEqual([]);
  });

  it("holds no claim after the stale drop's stopped release of a postponed claim (AC-10)", async () => {
    const paths = await world();
    put(paths, [claimed(0, 7), released(1, 7, "postponed")]);
    expect(claimOpen(paths, 7)).toBe(true);
    put(paths, [released(2, 7, "stopped"), ...ticks(0, 100)]);
    expect(claimOpen(paths, 7)).toBe(false);
    expect((await read(paths, 0, 100)).idle_windows.windows).toEqual([]);
  });

  it("lists a window with a run in flight, with its minutes inside, and counts full slots", async () => {
    // Started before the range and ended after the window's end at a later mark.
    const out = await windows([claimed(-30, 7), run(-10, 80, 7, "r1"), run(200, 300, 7, "r2"), [50, "run.ended", { stage: "tidy", started_at: at(40) }, 0, "s"], ...ticks(0, 100, 5, 4)], 0, 100);
    expect(out.windows).toEqual([expect.objectContaining({ from: at(0), to: at(100), runs: [{ issue: 7, run_id: "r1", stage: "implement", minutes: 80 }], samples: { count: 20, full: 20 } })]);
  });

  it("takes a run's start as a mark", async () => {
    expect(spans(await windows([claimed(0, 7), run(70, 80, 7, "r"), ...ticks(0, 120)], 0, 120))).toEqual([[at(0), at(70)]]);
  });

  it("is cut by a gap, and judges the parts on their own, also when the gap ends after the range", async () => {
    const events = [claimed(0, 7), ...ticks(0, 70), ...ticks(100, 170)];
    const out = await windows(events, 0, 170);
    expect(spans(out)).toEqual([[at(0), at(70)], [at(100), at(170)]]);
    expect(out.windows.map((w) => w.open)).toEqual([false, true]);
    expect(spans(await windows(events, 0, 90))).toEqual([[at(0), at(70)]]);
  });

  it("is cut at the range's start, and needs a full hour", async () => {
    const events = [claimed(-500, 7), moved(100, 7, "verify"), ...ticks(0, 200)];
    expect(spans(await windows(events, 40, 200))).toEqual([[at(40), at(100)], [at(100), at(200)]]);
    expect(spans(await windows(events, 40 + 1 / MIN, 160 - 1 / MIN))).toEqual([]);
  });
});

describe("bounded lists (spec 342 AC-5)", () => {
  it("keeps the 20 longest of 25 gaps and 25 windows, the later on a tie, in time order", async () => {
    const paths = await world();
    const events: Ev[] = [claimed(0, 7)];
    // 25 times: 65 minutes of ticks with no mark, then a silence of `20 + min(i, 10)` minutes.
    let t = 0;
    const gaps: number[] = [], starts: number[] = [];
    for (let i = 0; i < 25; i++) {
      starts.push(t);
      events.push(...ticks(t, t + 65));
      const length = 20 + Math.min(i, 3);
      gaps.push(length);
      t += 65 + length;
    }
    events.push(sample(t));
    put(paths, events);
    const out = await read(paths, 0, t + 1);
    expect(out.tick_gaps.total).toEqual({ count: 25, minutes: gaps.reduce((a, b) => a + b, 0) });
    expect(out.tick_gaps.omitted).toBe(5);
    // Left out: the three shorter ones (0, 1, 2) and, on a tie of 23 minutes, the two earliest (3, 4).
    expect(out.tick_gaps.gaps.map((g) => g.from)).toEqual(starts.slice(5).map((s) => at(s + 65)));
    expect(out.idle_windows.total).toEqual({ count: 25, minutes: 25 * 65 });
    expect(out.idle_windows.omitted).toBe(5);
    expect(out.idle_windows.windows.map((w) => w.from)).toEqual(starts.slice(5).map(at));
  });
});
