import { describe, expect, it } from "vitest";
import { PipelinePriority } from "../src/service/pipeline-priority.ts";

const claim = (issue: number, started_at: string) => ({ issue, started_at });
const L = "stops-pipeline";

describe("PipelinePriority (spec 370)", () => {
  it("AC-1: stoppers are live claims whose issue carries the label, ordered by start then number", () => {
    const p = new PipelinePriority(L);
    p.observe([{ number: 5, labels: [L] }, { number: 3, labels: [L] }, { number: 9, labels: [] }, { number: 4, labels: [L] }]);
    const st = p.state([claim(5, "2026-01-01T00:00:02Z"), claim(3, "2026-01-01T00:00:02Z"), claim(9, "2026-01-01T00:00:00Z")]);
    expect(st).toEqual({ known: true, stoppers: [3, 5] });
  });
  it("AC-2: asking about one claim with peek leaves the stopper order, so an earlier deciding stopper still holds a later one", () => {
    const p = new PipelinePriority(L);
    p.observe([{ number: 1, labels: [L] }, { number: 2, labels: [L] }, { number: 3, labels: [] }]);
    p.state([claim(1, "a"), claim(2, "b"), claim(3, "c")]);
    p.driveStarted(1);
    expect(p.peek([claim(2, "b")])).toEqual({ known: true, stoppers: [2] });
    expect(p.peek([claim(3, "c")]).stoppers).toEqual([]);
    expect(p.holds(2)).toBe(true);
    expect(p.holds(3)).toBe(true);
    expect(p.holds(1)).toBe(false);
    expect(p.reservedFor(2, [1, 2])).toEqual([1]);
    expect(p.reservedFor(3, [1, 2])).toEqual([1, 2]);
    expect(p.reservedFor(1, [1, 2])).toEqual([]);
  });
  it("AC-8: a reserved-headroom hold carries its budget in the summary", () => {
    const p = new PipelinePriority(L);
    p.observe([{ number: 1, labels: [L] }]);
    const budget = { window_end: "e", spent: 10, in_flight: 4, estimate: 8, capacity: 40, reserved: 20, known: [{ issue: 1, stage: "review", model: "m", usd: 20 }], unknown: [] };
    p.noteBudgetHold(3, "implement", budget);
    const rec = p.summary(p.state([claim(1, "a")]), p.takeHeld());
    expect(rec).toMatchObject({ kind: "pipeline-priority", stoppers: [1], held: [{ what: "issue 3 implement", reason: "reserved-headroom", budget }] });
  });
  it("a labelled issue with no live claim is not active", () => {
    const p = new PipelinePriority(L);
    p.observe([{ number: 5, labels: [L] }]);
    expect(p.state([]).stoppers).toEqual([]);
  });
  it("AC-7: no snapshot is unknown, and a failed refresh keeps the previous one", () => {
    const p = new PipelinePriority(L);
    expect(p.state([claim(5, "a")])).toEqual({ known: false, stoppers: [] });
    p.observe([{ number: 5, labels: [L] }]);
    p.observe(null);
    expect(p.state([claim(5, "a")])).toEqual({ known: true, stoppers: [5] });
    p.observe([{ number: 5, labels: [] }]);
    expect(p.state([claim(5, "a")]).stoppers).toEqual([]);
  });
  it("AC-2: prefer puts stoppers first in stopper order and keeps the rest stable", () => {
    const p = new PipelinePriority(L);
    const out = p.prefer([{ issue: 1 }, { issue: 7 }, { issue: 2 }, { issue: 6 }], [6, 7]);
    expect(out.map((x) => x.issue)).toEqual([6, 7, 1, 2]);
    expect(p.prefer([{ issue: 2 }, { issue: 1 }], [])).toEqual([{ issue: 2 }, { issue: 1 }]);
  });
  it("AC-3: event agents wait, infra health and schedule-only agents do not", () => {
    const p = new PipelinePriority(L);
    const st = { known: true, stoppers: [5] };
    const ev = { input: "filer-input", trigger: { events: ["x"] } } as never;
    const infra = { input: "infra-health-input", trigger: { events: ["x"] } } as never;
    const sched = { input: "audit-input", trigger: { schedule: "daily" } } as never;
    expect(p.holdsStanding(ev, st)).toBe("event-agent");
    expect(p.holdsStanding(infra, st)).toBeNull();
    expect(p.holdsStanding(sched, st)).toBeNull();
    expect(p.holdsStanding(ev, { known: true, stoppers: [] })).toBeNull();
  });
  it("AC-7: unknown labels hold every non-infra agent", () => {
    const p = new PipelinePriority(L);
    const st = { known: false, stoppers: [] };
    const sched = { input: "audit-input", trigger: {} } as never;
    expect(p.holdsStanding(sched, st)).toBe("unknown-priority");
  });
  it("AC-8: a summary is written once per changed decision", () => {
    const p = new PipelinePriority(L);
    const st = { known: true, stoppers: [5] };
    const held = [{ what: "new-claim", reason: "active-stopper" }];
    expect(p.summary(st, held)).toMatchObject({ stoppers: [5], held });
    expect(p.summary(st, held)).toBeNull();
    expect(p.summary({ known: true, stoppers: [] }, [])).toBeNull();
  });
});

describe("launch decisions in progress (spec 370 AC-2)", () => {
  const world = () => {
    const p = new PipelinePriority("stops-pipeline");
    p.observe([{ number: 5, labels: ["stops-pipeline"] }, { number: 6, labels: ["stops-pipeline"] }, { number: 3, labels: [] }]);
    p.state([{ issue: 6, started_at: "2026-12-01T00:00:02Z" }, { issue: 5, started_at: "2026-12-01T00:00:01Z" }, { issue: 3, started_at: "2026-12-01T00:00:00Z" }]);
    return p;
  };
  const inv = (issue: number) => ({ issue, stage: "implement", runId: `r${issue}`, standing: false });
  const settled = async (pr: Promise<unknown>) => { let done = false; void pr.then(() => { done = true; }); await new Promise((r) => setTimeout(r, 5)); return done; };

  it("an ordinary invocation waits until the stopper's child has spawned", async () => {
    const p = world();
    p.reserve(5);
    const ordinary = p.admit(inv(3));
    expect(await settled(ordinary)).toBe(false);
    const own = await p.admit(inv(5)); // the stopper's own reservation is no barrier to it
    expect(await settled(ordinary)).toBe(false); // admitted, still preparing: not served
    own.started();
    expect(await settled(ordinary)).toBe(true);
    expect(p.takeHeld()).toEqual([{ what: "issue 3 implement", reason: "launch-order" }]);
    expect(p.takeHeld()).toEqual([]);
  });
  it("a stopper's launch that cannot start now releases the waiting work", async () => {
    const p = world();
    p.reserve(5);
    const ordinary = p.admit(inv(3));
    (await p.admit(inv(5))).release(); // preparation or spawn failed
    expect(await settled(ordinary)).toBe(true);
    p.reserve(5);
    const next = p.admit(inv(3));
    p.served(5); // the drive ended without a launch
    p.served(5);
    expect(await settled(next)).toBe(true);
  });
  it("two stoppers: the later waits for the earlier, never the reverse", async () => {
    const p = world();
    p.reserve(6);
    expect(await settled(p.admit(inv(5)))).toBe(true);
    p.reserve(5);
    const later = p.admit(inv(6));
    expect(await settled(later)).toBe(false);
    p.served(5);
    expect(await settled(later)).toBe(true);
  });
  it("an ordinary drive yields at a boundary for a ready stopper without a slot, across label reads, until it is served", () => {
    const p = world();
    expect(p.mustYield(3)).toBe(false);
    p.setReady([6]);
    expect(p.mustYield(3)).toBe(true);
    expect(p.mustYield(5)).toBe(false); // an earlier stopper does not yield to a later one
    expect(p.mustYield(6)).toBe(false);
    // The next tick's label read, successful or failed, does not forget the unserved stopper.
    p.observe(null);
    expect(p.mustYield(3)).toBe(true);
    p.observe([{ number: 5, labels: ["stops-pipeline"] }, { number: 6, labels: ["stops-pipeline"] }, { number: 3, labels: [] }]);
    expect(p.mustYield(3)).toBe(true);
    p.driveStarted(6); // started: deciding its launch, so ordinary work still yields
    expect(p.holds(3)).toBe(true);
    p.served(6); // its child spawned
    expect(p.mustYield(3)).toBe(false);
    // A ready stopper that lost its label or its claim holds nothing.
    p.setReady([5]);
    p.state([{ issue: 3, started_at: "2026-12-01T00:00:00Z" }]);
    expect(p.mustYield(3)).toBe(false);
    p.driveEnded(6);
  });
  it("a stopper's drive reserves each of its launches: the run after one that ended, and the fresh run after a failed resume", async () => {
    const p = world();
    p.driveStarted(5);
    const review = await p.admit(inv(5));
    review.started();
    expect(await settled(p.admit(inv(3)))).toBe(true); // the stopper's review is running: nothing is reserved
    review.release(); // the review ended; the drive prepares the security review
    expect(p.holds(3)).toBe(true);
    const ordinary = p.admit(inv(3));
    expect(await settled(ordinary)).toBe(false);
    const security = await p.admit(inv(5));
    expect(await settled(ordinary)).toBe(false);
    security.started();
    expect(await settled(ordinary)).toBe(true);
    // A failed resume releases its grant; the fresh run is admitted against the same drive's reservation.
    security.release();
    const behind = p.admit(inv(3));
    const fresh = await p.admit(inv(5));
    fresh.release(); // the fresh run could not start: still the drive's decision
    expect(await settled(behind)).toBe(false);
    p.driveEnded(5);
    expect(await settled(behind)).toBe(true);
    // Control: an ordinary drive's grants reserve nothing.
    p.driveStarted(3);
    (await p.admit(inv(3))).release();
    expect(p.holds(6)).toBe(false);
    expect(await settled(p.admit(inv(6)))).toBe(true);
  });
  it("control: with no reservation every invocation is admitted at once", async () => {
    const p = world();
    expect(await settled(p.admit(inv(3)))).toBe(true);
    expect(await settled(p.admit({ issue: 0, stage: "findings-filer", runId: "s", standing: true }))).toBe(true);
    expect(p.takeHeld()).toEqual([]);
  });
});
