import { describe, expect, it, vi } from "vitest";
import { Scheduler } from "../src/service/loop.ts";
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
