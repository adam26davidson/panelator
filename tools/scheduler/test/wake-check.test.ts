import { describe, expect, it, vi } from "vitest";
import { driveChain, step, type DriverDeps } from "../src/chain/driver.ts";
import type { Claim } from "../src/state/claims.ts";
import { join } from "node:path";
import { git } from "./helpers/repo-pair.ts";
import { initialChainState } from "../src/chain/machine.ts";
import { writeClaim } from "../src/state/claims.ts";
import { listBlocked, writeBlocked } from "../src/state/blocked.ts";
import { readAgentState, writeAgentState } from "../src/standing/state.ts";
import { standingWorld, NETWORK_DOWN } from "./helpers/e2e-routes.ts";
import { dns, holdingDrive, outageSetup, routes, setup as loopSetup, serviceRecords, settled, waiting } from "./helpers/loop-harness.ts";
import { BLOCK_PATHS_MAX_S } from "../src/service/loop.ts";
import { ghRoutes, setup, plan, impl } from "./helpers/driver-harness.ts";

const HOUR = 3_600_000;

/** Spec 505: a real loop and HostMonitor, with the clocks moved by the test inside the tick and the sleep. */
async function loop(sleeps = 1) {
  const h = await loopSetup(routes([]));
  h.deps.cfg.poll_interval_s = 60;
  let wall = Date.parse("2026-12-26T12:00:00Z");
  let mono = 0;
  const move = (w = 0, m = 0) => { wall += w; mono += m; h.setNow(new Date(wall)); h.setMono(mono); };
  move();
  const refreshes: number[] = [];
  h.deps.refreshToken = async () => { refreshes.push(wall); };
  return { h, move, refreshes, sleeps };
}
const resumed = (h: Awaited<ReturnType<typeof loop>>["h"]) => serviceRecords(h.paths).filter((r) => r.kind === "resumed").map(({ at, ...r }) => r);

describe("HostMonitor.wakeCheck (spec 505 AC-1 to AC-3)", () => {
  it("resolves null and does nothing when no run() is running (AC-1)", async () => {
    const { h, refreshes } = await loop();
    const recordSleep = vi.spyOn(h.deps.host!, "recordSleep");
    expect(await h.deps.host!.wakeCheck()).toBeNull();
    expect(recordSleep).not.toHaveBeenCalled();
    expect(refreshes).toEqual([]);
    expect(resumed(h)).toEqual([]);
  }, 30_000);

  it("names a suspend found in the sleep, once, and the check after the sleep adds none (AC-1, AC-2)", async () => {
    const t = await loop();
    const { h } = t;
    h.s.tick = async () => ({}) as Awaited<ReturnType<typeof h.s.tick>>;
    const recordSleep = vi.spyOn(h.deps.host!, "recordSleep");
    let reading: number | null = null;
    h.deps.sleep = async () => {
      t.move(HOUR, 2_000);
      reading = await h.deps.host!.wakeCheck();
      expect(resumed(h)).toEqual([{ kind: "resumed", slept_ms: 3_598_000, during: "sleep" }]);
      h.s.stop("test");
    };
    await h.s.run();
    expect(reading).toBe(Date.parse("2026-12-26T13:00:00Z"));
    expect(resumed(h)).toEqual([{ kind: "resumed", slept_ms: 3_598_000, during: "sleep" }]);
    expect(recordSleep.mock.calls).toEqual([[3_598_000]]);
    expect(t.refreshes).toHaveLength(1);
    expect(await h.deps.host!.wakeCheck()).toBeNull();
  }, 30_000);

  it("two checks in one turn make one report, and neither resolves before it settles (AC-3)", async () => {
    const t = await loop();
    const { h } = t;
    h.s.tick = async () => ({}) as Awaited<ReturnType<typeof h.s.tick>>;
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const recordSleep = vi.spyOn(h.deps.host!, "recordSleep");
    h.deps.refreshToken = async () => { await gate; t.refreshes.push(1); };
    const settledAt: string[] = [];
    h.deps.sleep = async () => {
      const start = Date.parse("2026-12-26T12:00:00Z");
      t.move(HOUR, 2_000);
      const calls = [h.deps.host!.wakeCheck(), h.deps.host!.wakeCheck()].map((p) => p.then(() => settledAt.push(t.refreshes.length ? "after" : "before")));
      await new Promise((r) => setTimeout(r, 20));
      expect(settledAt).toEqual([]);
      release();
      await Promise.all(calls);
      expect(settledAt).toEqual(["after", "after"]);
      expect(h.deps.host!.downtimeMs(new Date(start).toISOString(), start + HOUR)).toBe(3_598_000);
      h.s.stop("test");
    };
    await h.s.run();
    expect(resumed(h)).toHaveLength(1);
    expect(recordSleep).toHaveBeenCalledTimes(1);
  }, 30_000);
});

describe("verify pending counts a suspend no check has recorded yet (spec 505 AC-4)", () => {
  const run = async (wakeCheck: () => Promise<number | null>, downtime: () => number, ageH = 5, skew = false) => {
    const { deps, claim } = await setup((sha) => ({ plan: [plan], implement: [impl(sha)] }), (sha) => ghRoutes(sha, { checks: [{ id: 1, name: "test", status: "in_progress", conclusion: null }] }));
    deps.host = { wakeCheck, downtimeMs: downtime } as unknown as DriverDeps["host"];
    const r = await driveChain(deps, claim, () => false);
    expect(r.state.stage).toBe("verify");
    const since = new Date(Date.now() - ageH * HOUR).toISOString();
    const c: Claim = { ...r, state: { ...r.state, pendingSince: since } };
    // The suspend happened during the step: the clock reads three hours on when the step reads it.
    if (skew) deps.now = () => new Date(Date.now() + 3 * HOUR);
    return (await step(deps, c)).claim.state;
  };

  it("reads the downtime as of the check's reading, so five running hours stay in verify", async () => {
    let recorded = false;
    const state = await run(async () => { recorded = true; return Date.now() + 3 * HOUR; }, () => (recorded ? 10_798_000 : 0), 5, true);
    expect(state).toMatchObject({ stage: "verify" });
    expect(state.pendingSince).toBeTruthy();
    expect(state.checksRerun).toBeFalsy();
  }, 60_000);

  it("falls back to deps.now() when the check resolves null, and the window is judged as today", async () => {
    const state = await run(async () => null, () => 0, 8);
    expect(state).toMatchObject({ stage: "fix", checksRerun: true });
  }, 60_000);
});

describe("a registered check with no suspend writes nothing (spec 505 AC-9)", () => {
  it("under run(), checks that find no suspend write, record and refresh nothing", async () => {
    const t = await loop();
    const { h } = t;
    h.s.tick = async () => ({}) as Awaited<ReturnType<typeof h.s.tick>>;
    const recordSleep = vi.spyOn(h.deps.host!, "recordSleep");
    const readings: (number | null)[] = [];
    h.deps.sleep = async () => {
      t.move(5_000, 5_000);
      readings.push(await h.deps.host!.wakeCheck());
      h.s.stop("test");
    };
    await h.s.run();
    expect(readings).toEqual([Date.parse("2026-12-26T12:00:05Z")]);
    expect(recordSleep).not.toHaveBeenCalled();
    expect(t.refreshes).toEqual([]);
    expect(resumed(h)).toEqual([]);
  }, 30_000);
});

/** A host whose check records a suspend of `sleptMs` ending at the loop's clock before it resolves (spec 505: the window reads after it). */
const recordingCheck = (h: Awaited<ReturnType<typeof loop>>["h"], sleptMs: number) => {
  const host = h.deps.host!;
  let calls = 0;
  host.wakeCheck = async () => { calls++; await host.recordSleep(sleptMs); return h.deps.now().getTime(); };
  return () => calls;
};

describe("a chain outage's age counts a suspend no check has recorded yet (spec 505 AC-6)", () => {
  const T0 = Date.parse("2026-10-12T12:00:00Z");
  const run = async (check: boolean) => {
    const t = await outageSetup(async () => { throw dns(); });
    const c = await t.claim();
    t.advance(3 * 3600 + 2);
    // The claim was active a moment ago, so liveness keeps it; its outage began three hours before.
    await writeClaim(t.paths, { ...c!, last_activity_at: t.deps.now().toISOString(), outage: { since: new Date(T0).toISOString(), count: 1, last: "x", retry_at: new Date(T0).toISOString(), alarmed: false } });
    const calls = check ? recordingCheck(t as never, 7_200_000) : () => 0;
    await t.s.tick();
    await settled(t.s);
    return { t, calls };
  };
  const alarms = (t: Awaited<ReturnType<typeof run>>["t"]) => ({
    notified: t.notifications.filter((n) => n.gate === "infra"),
    logged: serviceRecords(t.paths).filter((r) => r.kind === "transient-outage-alarm"),
    events: t.events.filter((e) => e.event === "infra_alarm"),
  });

  it("ages the outage at one hour and 2 s, raises no alarm and counts the failure", async () => {
    const { t, calls } = await run(true);
    expect(calls()).toBeGreaterThan(0);
    expect((await t.claim())!.outage).toMatchObject({ count: 2, alarmed: false });
    expect(alarms(t)).toEqual({ notified: [], logged: [], events: [] });
  }, 60_000);

  it("with no registered check the age is three hours and 2 s, and the alarm follows as today", async () => {
    const { t } = await run(false);
    expect((await t.claim())!.outage).toMatchObject({ count: 2, alarmed: true });
    expect(alarms(t).notified).toHaveLength(1);
  }, 60_000);
});

describe("a paths block's age counts a suspend no check has recorded yet (spec 505 AC-7)", () => {
  const SINCE = "2026-10-12T11:00:00.000Z";
  const run = async (check: boolean) => {
    const h = await loopSetup(routes([waiting(["validated", "class:product", "in-progress"])]), 1, holdingDrive().drive);
    const state = { ...initialChainState(7), stage: "blocked" as const, track: "spec" as const, pr: { number: 8, head_sha: "f".repeat(40) }, blocked: { on: null, since: null, check: "test", main_sha: null, blocks: 1 } };
    await writeBlocked(h.paths, { issue: 7, state, worktree: join(h.pair.worktrees, "issue-7"), since: SINCE, condition: { kind: "paths", paths: ["a.txt.never"], main_sha: git(h.pair.repo, "rev-parse", "origin/main").trim(), source: "fix" }, pr: { number: 8, head_sha: "f".repeat(40) }, last_check: null } as never);
    // 25 hours of wall time since the block, two of them asleep.
    h.setNow(new Date(Date.parse(SINCE) + 25 * 3600_000 + 2_000));
    const calls = check ? recordingCheck({ deps: h.deps } as never, 7_200_000) : () => 0;
    const tick = await h.s.tick();
    return { h, tick, calls };
  };

  it("the block's running age is 23 hours and 2 s, so it holds and the record stays", async () => {
    expect(BLOCK_PATHS_MAX_S).toBe(24 * 3600);
    const { h, tick, calls } = await run(true);
    expect(calls()).toBeGreaterThan(0);
    expect(tick.claimed).toEqual([]);
    expect(await listBlocked(h.paths)).toHaveLength(1);
  }, 30_000);

  it("with no registered check the block ends by age as today", async () => {
    const { h, tick } = await run(false);
    expect(tick.claimed).toEqual([7]);
    expect(await listBlocked(h.paths)).toEqual([]);
  }, 30_000);
});

describe("a standing agent's outage age counts a suspend no check has recorded yet (spec 505 AC-8)", () => {
  const T0 = "2026-10-01T00:00:00.000Z";
  const run = async (check: boolean) => {
    const w = await standingWorld({ operator: [NETWORK_DOWN, NETWORK_DOWN] });
    const logs: Record<string, unknown>[] = [];
    w.deps.log = (r) => { logs.push(r as Record<string, unknown>); };
    // The outage began three hours before the run; two of them were a recorded-late suspend.
    const st = (await readAgentState(w.paths, "operator"))!;
    await writeAgentState(w.paths, "operator", { ...st, outage: { since: "2026-09-30T21:00:00.000Z", count: 3, last: "x", alarmed: false }, next_run: T0 });
    if (check) {
      const host = w.deps.host!;
      host.wakeCheck = async () => { await host.recordSleep(2 * 3600_000); return w.deps.now().getTime(); };
    }
    w.setNow(new Date(T0));
    await w.scheduler.tick();
    for (let i = 0; i < 1000 && w.scheduler.active; i++) await new Promise((r) => setTimeout(r, 25));
    return { w, alarmLines: logs.filter((l) => l.kind === "standing-outage-alarm") };
  };

  it("ages the outage at one hour: no alarm line and no notification", async () => {
    const { w, alarmLines } = await run(true);
    expect((await readAgentState(w.paths, "operator"))!.outage).toMatchObject({ count: 4, alarmed: false });
    expect(alarmLines).toEqual([]);
    expect(w.notifications).toEqual([]);
  }, 60_000);

  it("with no registered check the outage is three hours old and the alarm follows as today", async () => {
    const { w, alarmLines } = await run(false);
    expect((await readAgentState(w.paths, "operator"))!.outage).toMatchObject({ count: 4, alarmed: true });
    expect(alarmLines).toHaveLength(1);
    expect(w.notifications).toMatchObject([{ gate: "infra" }]);
  }, 60_000);
});
