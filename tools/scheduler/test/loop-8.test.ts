import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { initialChainState } from "../src/chain/machine.ts";
import { Scheduler } from "../src/service/loop.ts";
import { listClaims, writeClaim } from "../src/state/claims.ts";
import { git } from "./helpers/repo-pair.ts";
import { routes, setup, serviceRecords, type Harness } from "./helpers/loop-harness.ts";

const MIN = 60_000;
const HOUR = 3_600_000;
type Step = { wall?: number; mono?: number; reject?: boolean };

/** Spec 164: a loop with a 60 s interval whose ticks and sleeps move the two clocks by the given steps; it stops after the last sleep. */
async function loop(ticks: Step[], sleeps: Step[], start = "2026-10-12T12:00:00Z") {
  const h = await setup(routes([]));
  h.deps.cfg.poll_interval_s = 60;
  let wall = Date.parse(start);
  let mono = 0;
  const move = (s: Step = {}) => { wall += s.wall ?? 0; mono += s.mono ?? 0; h.setNow(new Date(wall)); h.setMono(mono); };
  move();
  const refreshes: number[] = [];
  h.deps.refreshToken = async () => { refreshes.push(wall); };
  const recordSleep = vi.spyOn(h.deps.host!, "recordSleep");
  let ran = 0;
  let slept = 0;
  const beforeSleep: string[][] = [];
  h.s.tick = async () => {
    const step = ticks[ran++] ?? {};
    move(step);
    if (step.reject) throw new Error("tick failed");
    return {} as Awaited<ReturnType<typeof h.s.tick>>;
  };
  h.deps.sleep = async () => {
    beforeSleep.push(kinds(h));
    move(sleeps[slept++]);
    if (slept === sleeps.length) h.s.stop("test");
  };
  return { h, move, refreshes, recordSleep, beforeSleep, ticks: () => ran };
}

const records = (h: Harness, ...of: string[]) => serviceRecords(h.paths).filter((r) => of.includes(r.kind)).map(({ at, ...r }) => r);
const lines = (h: Harness) => records(h, "resumed", "tick-overran");
const kinds = (h: Harness) => lines(h).map((r) => r.kind as string);

describe("Scheduler.run: wake detection across the tick (spec 164)", () => {
  for (const reject of [false, true]) {
    it(`reports a suspend during a tick that ${reject ? "rejects" : "returns"}, before the loop sleeps (AC-1)`, async () => {
      const t = await loop([{ wall: HOUR, mono: 2_000, reject }], [{}]);
      await t.h.s.run();
      expect(lines(t.h)).toEqual([{ kind: "resumed", slept_ms: 3_598_000, during: "tick" }]);
      expect(t.beforeSleep).toEqual([["resumed"]]);
      expect(t.recordSleep.mock.calls).toEqual([[3_598_000]]);
      expect(t.refreshes).toHaveLength(1);
    }, 30_000);
  }

  it("names a suspend during the sleep, and ticks again at once (AC-2)", async () => {
    const t = await loop([], [{ wall: HOUR, mono: 1_000 }, {}]);
    await t.h.s.run();
    expect(lines(t.h)).toEqual([{ kind: "resumed", slept_ms: HOUR - 1_000, during: "sleep" }]);
    expect(t.beforeSleep).toEqual([[], ["resumed"]]);
    expect(t.ticks()).toBe(2);
    expect(t.recordSleep.mock.calls).toEqual([[HOUR - 1_000]]);
    expect(t.refreshes).toHaveLength(1);
  }, 30_000);

  it("reports each span's suspend once, and nothing for a span at the threshold (AC-3)", async () => {
    const t = await loop([{ wall: HOUR }, { wall: MIN }], [{ wall: 2 * HOUR }, {}]);
    await t.h.s.run();
    expect(lines(t.h)).toEqual([
      { kind: "resumed", slept_ms: HOUR, during: "tick" },
      { kind: "resumed", slept_ms: 2 * HOUR, during: "sleep" },
    ]);
    expect(t.recordSleep.mock.calls).toEqual([[HOUR], [2 * HOUR]]);
    expect(t.refreshes).toHaveLength(2);
  }, 30_000);

  it("counts time spent in a check's own awaits in the next span (AC-3)", async () => {
    const t = await loop([{ wall: HOUR }], [{}]);
    let first = true;
    t.h.deps.refreshToken = async () => { if (first) { first = false; t.move({ wall: 2 * HOUR }); } };
    await t.h.s.run();
    expect(lines(t.h)).toEqual([
      { kind: "resumed", slept_ms: HOUR, during: "tick" },
      { kind: "resumed", slept_ms: 2 * HOUR, during: "sleep" },
    ]);
  }, 30_000);

  for (const reject of [false, true]) {
    it(`logs a tick that ${reject ? "rejects" : "returns"} after running past the interval (AC-4)`, async () => {
      const t = await loop([{ wall: MIN + 1, mono: MIN + 1, reject }], [{}]);
      await t.h.s.run();
      expect(lines(t.h)).toEqual([{ kind: "tick-overran", ms: MIN + 1, started_at: "2026-10-12T12:00:00.000Z" }]);
      expect(t.recordSleep).not.toHaveBeenCalled();
      expect(t.refreshes).toHaveLength(0);
    }, 30_000);
  }

  it("logs no overrun for a tick that ran exactly the interval (AC-4)", async () => {
    const t = await loop([{ wall: MIN, mono: MIN }], [{}]);
    await t.h.s.run();
    expect(lines(t.h)).toEqual([]);
  }, 30_000);

  it("writes both lines, the overrun first, for a long tick that held a suspend (AC-4)", async () => {
    const t = await loop([{ wall: HOUR + 2 * MIN, mono: 2 * MIN }], [{}]);
    await t.h.s.run();
    expect(lines(t.h)).toEqual([
      { kind: "tick-overran", ms: 2 * MIN, started_at: "2026-10-12T12:00:00.000Z" },
      { kind: "resumed", slept_ms: HOUR, during: "tick" },
    ]);
  }, 30_000);
});

describe("Scheduler.run: the 2026-11-19 silence (spec 164 AC-5)", () => {
  const WALL = Date.parse("2026-11-19T14:28:12Z") - Date.parse("2026-11-19T10:51:47Z");

  /** The first tick and sleep take the loop to 10:51:47Z; the second tick is a real one, with the clocks moved after it. */
  async function live(mono: number) {
    const t = await loop([], [{ wall: MIN, mono: MIN }, {}], "2026-11-19T10:50:47Z");
    let ran = 0;
    t.h.s.tick = async () => {
      const info = await Scheduler.prototype.tick.call(t.h.s);
      expect(info.errors).toEqual([]);
      if (++ran === 2) t.move({ wall: WALL, mono });
      return info;
    };
    let atSecondSleep: string[] = [];
    const sleep = t.h.deps.sleep;
    let sleeps = 0;
    t.h.deps.sleep = async (ms) => {
      if (++sleeps === 2) atSecondSleep = serviceRecords(t.h.paths).map((r) => r.kind).filter((k) => ["tick", "resumed", "tick-overran"].includes(k));
      await sleep(ms);
    };
    await t.h.s.run();
    return { t, atSecondSleep };
  }

  it("reads as a suspend when the monotonic clock stood still", async () => {
    const { t, atSecondSleep } = await live(25_000);
    expect(lines(t.h)).toEqual([{ kind: "resumed", slept_ms: 12_960_000, during: "tick" }]);
    expect(atSecondSleep).toEqual(["tick", "tick", "resumed"]);
  }, 30_000);

  it("reads as a slow tick when the monotonic clock advanced with the wall clock", async () => {
    const { t, atSecondSleep } = await live(WALL);
    expect(lines(t.h)).toEqual([{ kind: "tick-overran", ms: 12_985_000, started_at: "2026-11-19T10:51:47.000Z" }]);
    expect(atSecondSleep).toEqual(["tick", "tick", "tick-overran"]);
  }, 30_000);
});

/** Spec 336: one real tick under run(), judging a claim with no run that was last active `idle` before it starts. */
async function judged(idle = HOUR, sleeps: Step[] = [{}]) {
  const t = await loop([], sleeps);
  const { h } = t;
  h.deps.cfg.liveness_hours = 2;
  const worktree = join(h.pair.worktrees, "issue-7");
  git(h.pair.repo, "worktree", "add", "-q", "-B", "issue-7", worktree, "origin/main");
  const start = h.deps.now().getTime();
  await writeClaim(h.paths, { issue: 7, state: { ...initialChainState(7), stage: "implement" }, worktree, started_at: new Date(start - idle).toISOString(), last_activity_at: new Date(start - idle).toISOString(), run_id: null });
  const ticks: Awaited<ReturnType<typeof h.s.tick>>[] = [];
  h.s.tick = async () => {
    const info = await Scheduler.prototype.tick.call(h.s);
    ticks.push(info);
    return info;
  };
  return { ...t, ticks };
}

/** Moves the clocks by `step` while the first call of the named method is awaited. */
function during<T extends object>(t: { move: (s?: Step) => void }, target: T, name: keyof T, step: Step) {
  const original = (target[name] as (...a: unknown[]) => Promise<unknown>).bind(target);
  let first = true;
  target[name] = (async (...args: unknown[]) => {
    const out = await original(...args);
    if (first) { first = false; t.move(step); }
    return out;
  }) as T[keyof T];
}

const SUSPEND: Step = { wall: 3 * HOUR, mono: 2_000 };
const SLEPT = 3 * HOUR - 2_000;
const serviceKinds = (h: Harness) => records(h, "resumed", "tick-overran", "liveness-released", "tick").map((r) => r.kind as string);
const released = (h: Harness) => records(h, "liveness-released");

async function expectKept(t: Awaited<ReturnType<typeof judged>>) {
  expect(t.ticks.map((i) => i.errors)).toEqual([[]]);
  expect(t.ticks[0]!.released).toEqual([]);
  expect((await listClaims(t.h.paths)).map((c) => c.issue)).toEqual([7]);
  expect(released(t.h)).toEqual([]);
}

describe("Scheduler liveness: a suspend inside the judging tick (spec 336)", () => {
  for (const [name, target] of [["AC-1: earlier in the tick (fetchOrigin)", "fetchOrigin"], ["AC-2: in the claim's own GitHub reads (issueActivityAt)", "issueActivityAt"]] as const) {
    it(`counts a suspend before judging the claim, ${name}`, async () => {
      const t = await judged();
      if (target === "fetchOrigin") during(t, t.h.deps, "fetchOrigin", SUSPEND);
      else during(t, t.h.deps.gh, "issueActivityAt", SUSPEND);
      await t.h.s.run();
      await expectKept(t);
      expect(lines(t.h)).toEqual([{ kind: "resumed", slept_ms: SLEPT, during: "tick" }]);
      expect(serviceKinds(t.h)).toEqual(["resumed", "tick"]);
      expect(t.recordSleep.mock.calls).toEqual([[SLEPT]]);
      expect(t.refreshes).toHaveLength(1);
    }, 30_000);
  }

  it("judges as of the check's reading, leaving a suspend during the token refresh to the next check (AC-3)", async () => {
    const t = await judged();
    during(t, t.h.deps, "fetchOrigin", SUSPEND);
    during(t, t.h.deps, "refreshToken", { wall: 3 * HOUR });
    await t.h.s.run();
    await expectKept(t);
    expect(lines(t.h)).toEqual([
      { kind: "resumed", slept_ms: SLEPT, during: "tick" },
      { kind: "resumed", slept_ms: 3 * HOUR, during: "tick" },
    ]);
    expect(serviceKinds(t.h)).toEqual(["resumed", "tick", "resumed"]);
    expect(t.recordSleep.mock.calls).toEqual([[SLEPT], [3 * HOUR]]);
    expect(t.refreshes).toHaveLength(2);
  }, 30_000);

  it("reports suspends before and after the liveness step separately (AC-4)", async () => {
    const t = await judged();
    during(t, t.h.deps, "fetchOrigin", { wall: HOUR });
    during(t, t.h.deps.host!, "markSeen", { wall: 2 * HOUR });
    await t.h.s.run();
    await expectKept(t);
    expect(serviceKinds(t.h)).toEqual(["resumed", "tick", "resumed"]);
    expect(lines(t.h)).toEqual([
      { kind: "resumed", slept_ms: HOUR, during: "tick" },
      { kind: "resumed", slept_ms: 2 * HOUR, during: "tick" },
    ]);
  }, 30_000);

  it("leaves the references alone when it finds nothing, so the whole tick is measured (AC-4)", async () => {
    const t = await judged();
    during(t, t.h.deps, "fetchOrigin", { wall: 40_000 });
    during(t, t.h.deps.host!, "markSeen", { wall: 40_000 });
    await t.h.s.run();
    await expectKept(t);
    expect(serviceKinds(t.h)).toEqual(["tick", "resumed"]);
    expect(lines(t.h)).toEqual([{ kind: "resumed", slept_ms: 80_000, during: "tick" }]);
    expect(t.recordSleep.mock.calls).toEqual([[80_000]]);
    expect(t.refreshes).toHaveLength(1);
  }, 30_000);

  it("logs the whole tick's overrun after the liveness check's resumed line (AC-5)", async () => {
    const t = await judged();
    during(t, t.h.deps, "fetchOrigin", { wall: HOUR + 2 * MIN, mono: 2 * MIN });
    await t.h.s.run();
    await expectKept(t);
    expect(serviceKinds(t.h)).toEqual(["resumed", "tick", "tick-overran"]);
    expect(lines(t.h)).toEqual([
      { kind: "resumed", slept_ms: HOUR, during: "tick" },
      { kind: "tick-overran", ms: 2 * MIN, started_at: "2026-10-12T12:00:00.000Z", steps: [{ step: "fetch", ms: 2 * MIN }] },
    ]);
  }, 30_000);

  for (const slept of [HOUR, 0]) {
    it(`releases a claim idle for three running hours after a suspend of ${slept} ms (AC-6, AC-3)`, async () => {
      const t = await judged(3 * HOUR);
      during(t, t.h.deps, "fetchOrigin", { wall: slept });
      // Only a tick with a suspend refreshes; what passes then is not in the line.
      during(t, t.h.deps, "refreshToken", { wall: 3 * HOUR });
      await t.h.s.run();
      expect(t.ticks.map((i) => i.errors)).toEqual([[]]);
      expect(t.ticks[0]!.released).toEqual([7]);
      expect(await listClaims(t.h.paths)).toEqual([]);
      expect(released(t.h)).toEqual([expect.objectContaining({ issue: 7, idle_ms: 3 * HOUR, downtime_ms: slept })]);
    }, 30_000);
  }
});

describe("Scheduler.run: a slow tick names its slow steps (spec 343 AC-7)", () => {
  /** A real tick on a harness whose monotonic clock only `pass` moves; the loop stops at its first sleep. */
  async function world() {
    const h = await setup(routes([]));
    h.deps.cfg.poll_interval_s = 60;
    let mono = 0;
    const pass = (ms: number) => { mono += ms; h.setMono(mono); };
    h.deps.sleep = async () => { h.s.stop("test"); };
    return { h, pass };
  }
  const overrun = { kind: "tick-overran", ms: 2 * MIN, started_at: "2026-10-12T12:00:00.000Z" };

  it("names the fetch that took two minutes, whatever a refused call does meanwhile", async () => {
    const { h, pass } = await world();
    const fetch = h.deps.fetchOrigin;
    const refused: string[][] = [];
    h.deps.fetchOrigin = async () => {
      pass(2 * MIN);
      refused.push((await h.s.tick()).errors);
      await fetch();
    };
    h.allowErrors(/^tick already in progress$/);
    await h.s.run();
    expect(refused).toEqual([["tick already in progress"]]);
    expect(lines(h)).toEqual([{ ...overrun, steps: [{ step: "fetch", ms: 2 * MIN }] }]);
  }, 30_000);

  it("names the steps of a tick that rejects", async () => {
    const { h, pass } = await world();
    vi.spyOn(h.deps.host!, "beginTick").mockImplementationOnce(async () => { pass(2 * MIN); throw new Error("tick failed"); });
    await h.s.run();
    expect(lines(h)).toEqual([{ ...overrun, steps: [{ step: "start", ms: 2 * MIN }] }]);
  }, 30_000);

  it("counts the snapshot build of a due console push in the end of the tick", async () => {
    const { h, pass } = await world();
    const { ConsolePusher } = await import("../src/console/push.ts");
    const puts: string[] = [];
    const pusher = new ConsolePusher({
      cfg: { url: "https://c.example", credentials_path: "/none", github_client_id: "", push_min_s: 30, long_poll_s: 25 },
      // A console that never answers: the tick must not wait for it.
      fetch: (url) => { puts.push(url); return new Promise<Response>(() => {}); }, readKey: async () => "k", now: () => new Date("2026-10-12T12:00:00Z"), log: () => {},
      build: async () => { pass(2 * MIN); return { generated_at: "x" }; },
    });
    h.deps.console = { pusher, view: { issues: new Map(), next: [] } };
    expect(h.deps.cfg.firmware).toBeUndefined();
    await h.s.run();
    expect(lines(h)).toEqual([{ ...overrun, steps: [{ step: "end", ms: 2 * MIN }] }]);
    await vi.waitFor(() => expect(puts).toEqual(["https://c.example/state"]));
  }, 30_000);

  it("counts the listing apart from the step that asked for it", async () => {
    const { h, pass } = await world();
    const list = h.deps.gh.listOpenIssues.bind(h.deps.gh);
    h.deps.gh.listOpenIssues = async () => { pass(2 * MIN); return list(); };
    await h.s.run();
    expect(lines(h)).toEqual([{ ...overrun, steps: [{ step: "listing", ms: 2 * MIN }] }]);
  }, 30_000);
});
