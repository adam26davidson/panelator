import { describe, expect, it, vi } from "vitest";
import { driveChain, step, type DriverDeps } from "../src/chain/driver.ts";
import type { Claim } from "../src/state/claims.ts";
import { routes, setup as loopSetup, serviceRecords } from "./helpers/loop-harness.ts";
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
