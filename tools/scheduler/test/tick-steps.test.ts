import { describe, expect, it } from "vitest";
import { TickSteps, type TickStep } from "../src/service/tick-steps.ts";

/** A timer on a clock the test advances; `spend` enters a step and lets it take `ms`. */
function timer() {
  let now = 500;
  const steps = new TickSteps(() => now);
  const pass = (ms: number) => { now += ms; };
  const spend = (step: TickStep, ms: number) => { steps.enter(step); pass(ms); };
  return { steps, pass, spend };
}

describe("the tick's step timer (spec 343 AC-7)", () => {
  it("charges every moment to one step, longest first", () => {
    const t = timer();
    t.pass(1_500);
    t.spend("fetch", 9_000);
    t.spend("end", 2_000);
    t.steps.end();
    t.pass(60_000);
    expect(t.steps.slowest()).toEqual([{ step: "fetch", ms: 9_000 }, { step: "end", ms: 2_000 }, { step: "start", ms: 1_500 }]);
  });

  it("returns the step left, and sums a step entered twice", () => {
    const t = timer();
    t.spend("paused", 700);
    const left = t.steps.enter("listing");
    expect(left).toBe("paused");
    t.pass(5_000);
    t.steps.enter(left);
    t.pass(800);
    t.steps.end();
    expect(t.steps.slowest()).toEqual([{ step: "listing", ms: 5_000 }, { step: "paused", ms: 1_500 }]);
  });

  it("leads with the step entered first on equal times", () => {
    const t = timer();
    t.spend("sweep", 500);
    t.spend("aws", 2_000);
    t.spend("sweep", 1_500);
    t.steps.end();
    expect(t.steps.slowest().map((s) => s.step)).toEqual(["sweep", "aws"]);
  });

  it("keeps the five longest of at least 1 000 ms", () => {
    const t = timer();
    for (const [step, ms] of [["fetch", 1_000], ["children", 999], ["merges", 1_001], ["sweep", 1_002], ["claims", 1_003], ["paused", 1_004], ["blocked", 1_005]] as const) t.spend(step, ms);
    t.steps.end();
    expect(t.steps.slowest().map((s) => s.ms)).toEqual([1_005, 1_004, 1_003, 1_002, 1_001]);
  });

  it("includes exactly 1 000 ms and gives nothing when no step reaches it", () => {
    const one = timer();
    one.spend("fetch", 1_000);
    one.steps.end();
    expect(one.steps.slowest()).toEqual([{ step: "fetch", ms: 1_000 }]);
    const none = timer();
    none.spend("fetch", 999);
    none.steps.end();
    expect(none.steps.slowest()).toEqual([]);
  });
});
