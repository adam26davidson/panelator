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
    expect(p.holdsStanding(ev, st, true)).toBe("event-agent");
    expect(p.holdsStanding(infra, st, true)).toBeNull();
    expect(p.holdsStanding(sched, st, true)).toBeNull();
    expect(p.holdsStanding(ev, { known: true, stoppers: [] }, true)).toBeNull();
  });
  it("AC-7: unknown labels hold non-infra agents only while claims exist", () => {
    const p = new PipelinePriority(L);
    const st = { known: false, stoppers: [] };
    const sched = { input: "audit-input", trigger: {} } as never;
    expect(p.holdsStanding(sched, st, true)).toBe("unknown-priority");
    expect(p.holdsStanding(sched, st, false)).toBeNull();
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
