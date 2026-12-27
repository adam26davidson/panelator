import { afterEach, describe, expect, it, vi } from "vitest";
import * as M from "../src/evidence-summary.ts";
import { summarize, summarizeV2, readSummary, readSummaryV2, type RegisterInput } from "../src/evidence-summary.ts";
import { baseRecord, CANARIES, NOW, obs } from "./fixtures/records.ts";

const rec = (v: unknown = baseRecord()) => ({ ok: true as const, value: v });
const day = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString().slice(0, 10);
const evidence = (over: Record<string, string> = {}) => ({
  local_package: "unknown", submission_receipt: "unknown", selected_bom: "unknown", placement_preview: "unknown",
  final_engineering_report: "unknown", ...over,
});
const current = (over: Record<string, unknown> = {}) => ({
  disposition: "submitted", batch_label: "in-production", fabrication: "completed", assembly: "in-production",
  shipment: "not-shipped", replaces_earlier: false, package: "matches-record", evidence: evidence({ local_package: "held" }),
  observed_on: day(3), ...over,
});
const order = (over: Record<string, unknown> = {}) => ({ revision: "A2", attempts: 1, replaced: 0, current: current(), issues: [], ...over });
const units = () => ({ fabricated: null, assembled: null, received: null, installed: null });
const reg = (o: Record<string, unknown> = {}): RegisterInput => ({ ok: true, value: { actions: [], units: units(), order: order(), ...o } });
const sum = (register?: RegisterInput, record: unknown = rec()) => summarizeV2({ now: NOW, record: record as any, register });
const pendingRecord = () => {
  const r = baseRecord() as any;
  for (const x of Object.keys(r.prototype.evidence)) r.prototype.evidence[x] = "pending";
  return rec(r);
};
const ordOf = (s: M.HardwareEvidenceSummaryV2) => {
  if (s.order.status !== "available") throw new Error("unavailable");
  return s.order;
};
const issueCount = (s: M.HardwareEvidenceSummaryV2, section: string, code: string) =>
  s.issues.find((i) => i.section === section && i.code === code)?.count ?? 0;

afterEach(() => vi.restoreAllMocks());

describe("AC-10 version 2", () => {
  it("has exactly the keys and version 2", () => {
    const s = sum(reg());
    expect(Object.keys(s)).toEqual(["schema", "version", "generated_at", "reported_wiring", "host_observation", "prototype", "actions", "units", "order", "conflicts", "issues"]);
    expect(s.version).toBe(2);
  });
  it("shares four parts with summarize", () => {
    const hosts = [obs(new Date(NOW.getTime() - 60_000).toISOString())];
    const a = summarize({ now: NOW, record: rec(), host_observations: hosts });
    const b = summarizeV2({ now: NOW, record: rec(), host_observations: hosts, register: reg() });
    for (const k of ["generated_at", "reported_wiring", "host_observation", "prototype"] as const) expect(b[k]).toEqual(a[k]);
    expect(Object.keys(b.prototype)).toEqual(Object.keys(a.prototype));
  });
  it("version 1 refuses version 2 and the reverse", () => {
    const s = sum(reg());
    expect(readSummary(JSON.parse(JSON.stringify(s)))).toEqual({ ok: false, reason: "unsupported-version" });
    expect(readSummaryV2(summarize({ now: NOW, record: rec() }))).toEqual({ ok: false, reason: "unsupported-version" });
  });
  it("throws only for an invalid now", () => {
    expect(() => summarizeV2({ now: new Date("x") })).toThrow(RangeError);
    expect(() => summarizeV2({ now: NOW, register: 5 as any, record: 7 as any, host_observations: {} })).not.toThrow();
  });
  it("absent register is no-producer for the three sections", () => {
    const s = sum(undefined);
    for (const k of ["actions", "units", "order"] as const) expect(s[k]).toEqual({ status: "unavailable", reason: "no-producer" });
  });
  it.each(["source-missing", "source-unreadable", "source-malformed"] as const)("hands on %s", (reason) => {
    const s = sum({ ok: false, reason });
    for (const k of ["actions", "units", "order"] as const) expect(s[k]).toEqual({ status: "unavailable", reason });
  });
  it("other shapes are source-malformed", () => {
    for (const r of [5, null, { ok: true, value: 5 }, { ok: true, value: [] }, { ok: false, reason: "nope" }, { ok: "yes" }]) {
      const s = sum(r as any);
      for (const k of ["actions", "units", "order"] as const) expect(s[k]).toEqual({ status: "unavailable", reason: "source-malformed" });
    }
  });
  it("each section is judged on its own", () => {
    const s = sum({ ok: true, value: { actions: {}, units: [] } });
    expect(s.actions).toEqual({ status: "unavailable", reason: "source-malformed" });
    expect(s.units).toEqual({ status: "unavailable", reason: "source-malformed" });
    expect(s.order).toEqual({ status: "unavailable", reason: "source-missing" });
    const t = sum({ ok: true, value: { order: [], units: units() } });
    expect(t.actions).toEqual({ status: "unavailable", reason: "source-missing" });
    expect(t.units.status).toBe("available");
    expect(t.order).toEqual({ status: "unavailable", reason: "source-malformed" });
  });
  it("actions and units are built as in version 1", () => {
    const many = Array.from({ length: 20 }, () => ({ category: "hold", owner: "maintainer", state: "open" }));
    const s = sum(reg({ actions: [...many, 5], units: { fabricated: 5, assembled: 2, received: 7, installed: null } }));
    expect(s.actions.status === "available" && s.actions.entries.length).toBe(16);
    expect(issueCount(s, "actions", "truncated")).toBe(4);
    expect(issueCount(s, "actions", "entry-malformed")).toBe(1);
    expect(s.conflicts).toContain("units-exceed-fabricated");
  });
});

describe("AC-11 order section", () => {
  it("passes a good section through", () => {
    const o = ordOf(sum(reg()));
    expect(Object.keys(o)).toEqual(["status", "revision", "attempts", "replaced", "current"]);
    expect(o.current).toMatchObject({ fabrication: "completed", assembly: "in-production", age_days: 3, freshness: "current", package: "matches-record" });
    expect(Object.keys(o.current!.evidence)).toEqual([...M.EVIDENCE_KINDS]);
  });
  it("falls back for bad values", () => {
    const o = ordOf(sum(reg({ order: { revision: "x", attempts: 100, replaced: -1, current: current({
      disposition: "zzz", batch_label: 4, fabrication: null, assembly: {}, shipment: [], replaces_earlier: "true", package: "?", evidence: evidence({ local_package: "ok" }),
    }) } })));
    expect(o).toMatchObject({ revision: "unknown", attempts: 0, replaced: 0 });
    expect(o.current).toMatchObject({ disposition: "unknown", batch_label: "unknown", fabrication: "unknown", assembly: "unknown", shipment: "unknown", replaces_earlier: false, package: "unknown" });
    expect(o.current!.evidence.local_package).toBe("unknown");
    const s = sum(reg({ order: { revision: "x", attempts: 100, current: "no" } }));
    expect(ordOf(s).current).toBeNull();
    expect(issueCount(s, "order", "unrecognized-value")).toBe(2);
  });
  it("current is null when absent or not a mapping", () => {
    expect(ordOf(sum(reg({ order: { revision: "A2", attempts: 0, replaced: 0 } }))).current).toBeNull();
    expect(ordOf(sum(reg({ order: { revision: "A2", attempts: 0, replaced: 0, current: [] } }))).current).toBeNull();
  });
  it("replaces_earlier is true only for true", () => {
    expect(ordOf(sum(reg({ order: order({ current: current({ replaces_earlier: true }) }) }))).current!.replaces_earlier).toBe(true);
  });
  it("age boundary at 14 and 15 days", () => {
    const f = (n: number) => ordOf(sum(reg({ order: order({ current: current({ observed_on: day(n) }) }) }))).current!;
    expect(f(14)).toMatchObject({ age_days: 14, freshness: "current" });
    expect(f(15)).toMatchObject({ age_days: 15, freshness: "stale" });
    expect(f(0)).toMatchObject({ age_days: 0, freshness: "current" });
  });
  it("null observed_on is unknown with no issue (spec 563 AC-1)", () => {
    const s = sum(reg({ order: order({ current: current({ observed_on: null }) }) }));
    expect(ordOf(s).current).toMatchObject({ age_days: null, freshness: "unknown" });
    expect(s.issues).toEqual([]);
  });
  it("counts a missing, malformed and future day (spec 563 AC-1)", () => {
    const c = current();
    delete (c as any).observed_on;
    expect(issueCount(sum(reg({ order: order({ current: c }) })), "order", "field-missing")).toBe(1);
    expect(issueCount(sum(reg({ order: order({ current: current({ observed_on: "2026-13-01" }) }) })), "order", "time-malformed")).toBe(1);
    expect(issueCount(sum(reg({ order: order({ current: current({ observed_on: day(-2) }) }) })), "order", "time-in-future")).toBe(1);
    expect(ordOf(sum(reg({ order: order({ current: current({ observed_on: day(-1) }) }) }))).current!.age_days).toBe(0);
  });
  it("joins issues and drops bad ones", () => {
    const s = sum(reg({ order: order({ issues: [
      { code: "entry-malformed", count: 3 }, { code: "time-malformed", count: 0 }, { code: "bogus", count: 1 }, { code: "truncated", count: 1000 },
      { code: "truncated", count: 1.5 }, "x", null, { code: CANARIES[0], count: 2 },
    ] }) }));
    expect(s.issues).toEqual([{ section: "order", code: "entry-malformed", count: 3 }]);
  });
});

describe("AC-12 conflicts", () => {
  it("lists a package that differs", () => {
    expect(sum(reg({ order: order({ current: current({ package: "differs-from-record" }) }) }), pendingRecord()).conflicts).toEqual(["order-package-differs-from-record"]);
  });
  it("lists a passed gate without held evidence, for each pair", () => {
    const pairs = [["local_design_checks", "local_package"], ["selected_bom_match", "selected_bom"], ["placement_preview", "placement_preview"], ["final_assembly_report", "final_engineering_report"]] as const;
    for (const [g, k] of pairs) {
      const r = baseRecord() as any;
      for (const x of Object.keys(r.prototype.evidence)) r.prototype.evidence[x] = "pending";
      r.prototype.evidence[g] = "passed";
      const held = reg({ order: order({ current: current({ evidence: evidence({ [k]: "held" }) }) }) });
      const none = reg({ order: order({ current: current({ evidence: evidence({ [k]: "pending" }) }) }) });
      expect(sum(held, rec(r)).conflicts).toEqual([]);
      expect(sum(none, rec(r)).conflicts).toEqual(["order-gate-passed-without-evidence"]);
    }
  });
  it("replacement case: a passed report from a cancelled attempt", () => {
    const r = baseRecord() as any;
    r.prototype.evidence.final_assembly_report = "passed";
    const s = sum(reg({ order: order({ attempts: 2, replaced: 1, current: current({ replaces_earlier: true, evidence: evidence() }) }) }), rec(r));
    expect(s.conflicts).toContain("order-gate-passed-without-evidence");
  });
  it("needs a current attempt and an available record", () => {
    expect(sum(reg({ order: order({ current: null }) }), rec({ ...baseRecord(), prototype: { ...(baseRecord().prototype as object), evidence: { ...(baseRecord().prototype as any).evidence } } })).conflicts).toEqual([]);
    expect(sum(reg(), { ok: false, reason: "source-missing" }).conflicts).toEqual([]);
  });
  it("keeps version 1 conflicts in list order", () => {
    const s = sum(reg({ units: { fabricated: 1, assembled: null, received: 2, installed: null }, order: order({ current: current({ package: "differs-from-record" }) }) }), pendingRecord());
    expect(s.conflicts).toEqual(["units-exceed-fabricated", "order-package-differs-from-record"]);
  });
});

describe("AC-13 readSummaryV2", () => {
  const fixtures = () => [
    sum(reg()), sum(undefined), sum({ ok: false, reason: "source-missing" }),
    sum(reg({ order: order({ current: null }) })),
    sum(reg({ order: order({ current: current({ observed_on: null, package: "differs-from-record" }) }) })),
    sum(reg({ actions: [1, { category: "x" }], order: { current: { evidence: 3 }, issues: [{ code: "truncated", count: 5 }] } })),
  ];
  it("accepts every fixture, also after a JSON round trip", () => {
    for (const s of fixtures()) {
      expect(readSummaryV2(s)).toEqual({ ok: true, summary: s });
      expect(readSummaryV2(JSON.parse(JSON.stringify(s))).ok).toBe(true);
    }
  });
  it("refuses non-objects, versions and wrong schema", () => {
    expect(readSummaryV2(null)).toEqual({ ok: false, reason: "not-an-object" });
    expect(readSummaryV2([])).toEqual({ ok: false, reason: "not-an-object" });
    const s = JSON.parse(JSON.stringify(sum(reg())));
    expect(readSummaryV2({ ...s, version: 1 })).toEqual({ ok: false, reason: "unsupported-version" });
    expect(readSummaryV2({ ...s, version: 3 })).toEqual({ ok: false, reason: "unsupported-version" });
    expect(readSummaryV2({ ...s, schema: "x" })).toEqual({ ok: false, reason: "invalid" });
  });
  const bad = (mut: (s: any) => void) => {
    const s = JSON.parse(JSON.stringify(sum(reg())));
    mut(s);
    const r = readSummaryV2(s);
    expect(r).toEqual({ ok: false, reason: "invalid" });
  };
  it("refuses extra keys at every level of order", () => {
    bad((s) => (s.extra = 1));
    bad((s) => (s.order.extra = 1));
    bad((s) => (s.order.current.extra = 1));
    bad((s) => (s.order.current.evidence.extra = "held"));
    bad((s) => delete s.order);
    bad((s) => delete s.order.current.evidence.local_package);
  });
  it("refuses wrong members, bounds and lengths", () => {
    bad((s) => (s.order.revision = "a1"));
    bad((s) => (s.order.attempts = 100));
    bad((s) => (s.order.replaced = 1.5));
    bad((s) => (s.order.current.fabrication = "done"));
    bad((s) => (s.order.current.package = "x"));
    bad((s) => (s.order.current.evidence.selected_bom = "ok"));
    bad((s) => (s.order.current.replaces_earlier = "true"));
    bad((s) => (s.order.current.age_days = -1));
    bad((s) => (s.order.current.freshness = "old"));
    bad((s) => (s.order = { status: "unavailable", reason: "x" }));
    bad((s) => (s.conflicts = ["order-package-differs-from-record", "units-exceed-fabricated"]));
    bad((s) => (s.conflicts = ["x"]));
    bad((s) => (s.conflicts = new Array(10).fill("order-package-differs-from-record")));
    bad((s) => (s.issues = [{ section: "order", code: "truncated", count: 0 }]));
    bad((s) => (s.issues = [{ section: "order", code: "truncated", count: 1 }, { section: "actions", code: "truncated", count: 1 }]));
    bad((s) => (s.issues = new Array(50).fill({ section: "order", code: "truncated", count: 1 })));
  });
  it("accepts conflicts of version 2 in order", () => {
    const s = JSON.parse(JSON.stringify(sum(reg())));
    s.conflicts = ["units-exceed-fabricated", "order-package-differs-from-record", "order-gate-passed-without-evidence"];
    s.issues = [{ section: "units", code: "truncated", count: 1 }, { section: "order", code: "truncated", count: 1 }];
    expect(readSummaryV2(s).ok).toBe(true);
  });
  it("never throws and returns no part of a refused value", () => {
    const evil = { get schema(): string { throw new Error("x"); } };
    expect(readSummaryV2(evil)).toEqual({ ok: false, reason: "invalid" });
    expect(Object.keys(readSummaryV2({ schema: M.SCHEMA, version: 2 }))).toEqual(["ok", "reason"]);
  });
});

describe("canaries in order input", () => {
  it("leave nothing in the summary and write nothing", () => {
    const spies = [vi.spyOn(console, "log"), vi.spyOn(console, "error"), vi.spyOn(process.stdout, "write"), vi.spyOn(process.stderr, "write")];
    const c = (i: number) => CANARIES[i % CANARIES.length]!;
    const o: Record<string, unknown> = {
      revision: c(0), attempts: c(1), replaced: c(2), [c(3)]: c(4),
      current: {
        disposition: c(0), batch_label: c(1), fabrication: c(2), assembly: c(3), shipment: c(4), replaces_earlier: c(5), package: c(6),
        evidence: { local_package: c(7), submission_receipt: c(8), [c(1)]: c(2) }, observed_on: c(3), [c(5)]: c(6),
      },
      issues: [{ code: c(0), count: c(1) }, c(2), { code: "truncated", count: 2, [c(3)]: c(4) }],
    };
    const s = sum({ ok: true, value: { actions: [{ category: c(0), owner: c(1), state: c(2), [c(3)]: c(4) }], units: { fabricated: c(0), [c(1)]: c(2) }, order: o, [c(4)]: c(5) } });
    const text = JSON.stringify(s);
    for (const k of CANARIES) expect(text).not.toContain(k);
    for (const sp of spies) expect(sp).not.toHaveBeenCalled();
    expect(readSummaryV2(s).ok).toBe(true);
  });
});
