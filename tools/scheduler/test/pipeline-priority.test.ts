import { describe, expect, it } from "vitest";
import { PipelinePriority } from "../src/service/pipeline-priority.ts";

const claim = (issue: number, at: string, stage = "implement") => ({ issue, started_at: at, state: { stage } }) as never;
const ok = (...n: number[]) => ({ ok: true as const, labelled: new Set(n) });

describe("PipelinePriority (spec 370 AC-1 to AC-3, AC-7)", () => {
  it("orders stoppers by started_at then issue number; unlabelled claims are ordinary", () => {
    const p = new PipelinePriority();
    p.observe(ok(5, 3, 9), [claim(5, "2026-12-01T00:00:00Z"), claim(3, "2026-12-01T00:00:00Z"), claim(9, "2026-11-30T00:00:00Z"), claim(4, "2026-11-01T00:00:00Z")]);
    expect(p.stoppers()).toEqual([9, 3, 5]);
    expect(p.mayClaimNew()).toBe(false);
    const q = new PipelinePriority();
    q.observe(ok(), [claim(4, "2026-11-01T00:00:00Z")]);
    expect(q.mayClaimNew()).toBe(true);
  });

  it("does not treat a claim in terminal cleanup as active", () => {
    const p = new PipelinePriority();
    p.observe(ok(5, 6, 7), [claim(5, "2026-12-01T00:00:00Z", "done"), ({ ...(claim(6, "2026-12-01T00:00:00Z") as object), pendingActions: [{}] } as never), claim(7, "2026-12-01T00:00:00Z", "abandoned")]);
    expect(p.stoppers()).toEqual([]);
  });

  it("follows label add and remove at a refresh, and queries never change the order", () => {
    const p = new PipelinePriority();
    const cs = [claim(1, "2026-12-01T00:00:00Z"), claim(2, "2026-12-02T00:00:00Z")];
    p.observe(ok(2), cs);
    expect(p.stoppers()).toEqual([2]);
    p.mustHold(1); p.stoppersFor(2); p.standingHeld({ trigger: { events: ["x"] } });
    expect(p.stoppers()).toEqual([2]);
    p.observe(ok(1, 2), cs);
    expect(p.stoppers()).toEqual([1, 2]);
    p.observe(ok(), cs);
    expect(p.stoppers()).toEqual([]);
  });

  it("keeps the previous labels on a failed refresh, drops ended claims, and knows nothing before a first success", () => {
    const p = new PipelinePriority();
    p.observe({ ok: false, error: "boom" }, []);
    expect(p.known()).toBe(false);
    expect(p.mayClaimNew()).toBe(false);
    expect(p.mustHold(7)).toBe("unknown-priority-state");
    p.observe(ok(2, 3), [claim(2, "2026-12-01T00:00:00Z"), claim(3, "2026-12-02T00:00:00Z")]);
    p.observe({ ok: false, error: "boom" }, [claim(2, "2026-12-01T00:00:00Z", "done"), claim(3, "2026-12-02T00:00:00Z")]);
    expect(p.stoppers()).toEqual([3]);
    expect(p.lastError).toBe("boom");
    p.observe(ok(), [claim(3, "2026-12-02T00:00:00Z")]);
    expect(p.lastError).toBeNull();
    expect(p.mayClaimNew()).toBe(true);
  });

  it("holds event-subscribing standing agents except infra health; schedule-only agents stay eligible", () => {
    const p = new PipelinePriority();
    p.observe(ok(2), [claim(2, "2026-12-01T00:00:00Z")]);
    expect(p.standingHeld({ trigger: { events: ["issue.opened"] } })).toBe(true);
    expect(p.standingHeld({ input: "infra-health-input", trigger: { events: ["x"] } })).toBe(false);
    expect(p.standingHeld({ trigger: { schedule: "24h" } })).toBe(false);
    const none = new PipelinePriority();
    none.observe(ok(), []);
    expect(none.standingHeld({ trigger: { events: ["x"] } })).toBe(false);
  });

  it("keeps a stopper unserved across ticks and label reads until it is served, and reopens it when its child exits", () => {
    const p = new PipelinePriority();
    const cs = [claim(2, "2026-12-01T00:00:00Z"), claim(8, "2026-12-02T00:00:00Z")];
    p.observe(ok(2), cs);
    expect(p.mustHold(8)).toBe("launch-order");
    for (let i = 0; i < 3; i++) p.observe(ok(2), cs);
    expect(p.mustHold(8)).toBe("launch-order");
    const g = p.beginLaunch(2);
    expect(p.mustHold(8)).toBe("launch-order");
    g.started();
    expect(p.mustHold(8)).toBeNull();
    p.childExited(2);
    expect(p.mustHold(8)).toBe("launch-order");
  });

  it("returns the grant on a non-starting exit, so the priority group is never stranded", () => {
    const p = new PipelinePriority();
    p.observe(ok(2), [claim(2, "2026-12-01T00:00:00Z")]);
    const g = p.beginLaunch(2);
    g.notStarted();
    g.started(); // idempotent: a later call changes nothing
    expect(p.mustHold(9)).toBeNull();
    expect(p.opportunity(2)).toBe("not-ready");
    p.markReady(2);
    expect(p.mustHold(9)).toBe("launch-order");
  });

  it("holds the later of two stoppers behind the earlier one, never the reverse", () => {
    const p = new PipelinePriority();
    p.observe(ok(2, 3), [claim(2, "2026-12-01T00:00:00Z"), claim(3, "2026-12-02T00:00:00Z")]);
    expect(p.mustHold(2)).toBeNull();
    expect(p.mustHold(3)).toBe("launch-order");
    p.beginLaunch(2).started();
    expect(p.mustHold(3)).toBeNull();
  });

  it("registers a labelled claim at once, and reports an unchanged decision only once", () => {
    const p = new PipelinePriority();
    p.observe(ok(), []);
    p.claimWritten(claim(4, "2026-12-03T00:00:00Z"), true);
    expect(p.mayClaimNew()).toBe(false);
    const held = [{ candidate: "issue:9", reason: "launch-order" as const }];
    expect(p.summary(held)).toEqual({ kind: "priority", known: true, stoppers: [4], held });
    expect(p.summary(held)).toBeNull();
    const c = new PipelinePriority();
    c.observe(ok(), []);
    c.claimWritten(claim(4, "2026-12-03T00:00:00Z"), false);
    expect(c.mayClaimNew()).toBe(true);
  });
});
