import { describe, expect, it } from "vitest";
import {
  CONFLICTS_V5, ISSUE_SECTIONS_V5, READINESS_GATES, readSummary, readSummaryV2, readSummaryV3, readSummaryV4, readSummaryV5,
  summarizeV2, summarizeV3, summarizeV4, summarizeV5,
} from "../src/evidence-summary.ts";
import { projectRegister } from "../src/order-register.ts";
import { projectAcceptance } from "../src/unit-acceptance.ts";
import { baseRecord } from "./fixtures/records.ts";
import { allMet, assign, NOW, ok, passAll, project, reconciliationValue, result, sum5, unit, unitsRegister } from "./fixtures/units.ts";

const gates = (s: any) => READINESS_GATES.filter((g) => s.acceptance.readiness[g] === "open");
const acc = (s: any) => s.acceptance;
const mk = () => {
  const { reg, opts } = allMet();
  return { reg, opts, s: sum5(reg, opts) };
};

describe("AC-11 version 5 of the summary", () => {
  it("is version 4 with the acceptance section, every other section equal apart from installed, conflicts and issues", () => {
    const { reg, opts } = mk();
    const rg = ok(reg);
    const record = opts.record as any;
    const input = { now: NOW, record, register: projectRegister(rg, record, NOW), reconciliation: ok(reconciliationValue()) as any };
    const v4 = summarizeV4(input) as any;
    const v5 = summarizeV5({ ...input, acceptance: projectAcceptance(rg, record, NOW) }) as any;
    expect(v5.version).toBe(5);
    for (const k of Object.keys(v4)) if (!["version", "units", "conflicts", "issues"].includes(k)) expect(v5[k]).toEqual(v4[k]);
    expect(v5.units).toEqual({ ...v4.units, installed: 1 });
    expect(Object.keys(v5)).toEqual([...Object.keys(v4).slice(0, -2), "acceptance", "conflicts", "issues"]);
  });
  it("is no-producer, the input's reason or source-malformed when it has no section", () => {
    const { reg } = mk();
    const base = { now: NOW, record: ok(baseRecord()) as any, register: projectRegister(ok(reg), ok(baseRecord()), NOW) };
    expect(summarizeV5(base).acceptance).toEqual({ status: "unavailable", reason: "no-producer" });
    expect(summarizeV5({ ...base, acceptance: { ok: false, reason: "source-unreadable" } }).acceptance).toEqual({ status: "unavailable", reason: "source-unreadable" });
    expect((summarizeV5({ ...base, acceptance: ok("x") as any }).acceptance as any).reason).toBe("source-malformed");
    expect((summarizeV5({ ...base, acceptance: "x" as any }).acceptance as any).reason).toBe("source-malformed");
  });
  it("is available with a null current for an input without a mapping current", () => {
    const { reg } = mk();
    const a = sum5(reg, { acceptance: ok({ revision: "A2", other_attempts: 0, current: null, issues: [] }) });
    expect(acc(a)).toMatchObject({ status: "available", revision: "A2", current: null, open_gates: 9 });
    expect(a.units.installed).toBeNull();
  });
  it("replaces a count that is not a count with 0 and one unrecognized-value", () => {
    const { reg } = mk();
    const p = project(reg);
    const s = sum5(reg, { acceptance: ok({ ...p, current: { ...p.current, passing_units: "x", reworked: 1000 } }) });
    expect(acc(s).current.passing_units).toBe(0);
    expect(s.issues.filter((i: any) => i.section === "acceptance")).toEqual([{ section: "acceptance", code: "unrecognized-value", count: 2 }]);
  });
  it("keeps the section and drops a current whose sanitised counts break a sum", () => {
    const { reg, opts } = mk();
    const p = project(reg);
    const cases = [
      { ...p.current, registered: "x", assigned: { rig: 1, bench: 0, storage: 0, retired: 0, unassigned: 1, unknown: 0 } },
      { ...p.current, checks: { ...p.current.checks, fit: { ...p.current.checks.fit, passed: 0 } } },
    ];
    for (const current of cases) {
      const s = sum5(reg, { ...opts, acceptance: ok({ ...p, current }) });
      expect(acc(s)).toMatchObject({ status: "available", revision: "A2", other_attempts: 0, current: null, open_gates: 9 });
      const mine = s.issues.filter((i: any) => i.section === "acceptance" && i.code === "entry-malformed");
      expect(mine).toEqual([{ section: "acceptance", code: "entry-malformed", count: 1 }]);
      expect(s.units.installed).toBeNull();
      expect(readSummaryV5(s).ok).toBe(true);
    }
  });
  it("ages observed_on with 30 days, carries no day, and a stale section keeps its counts", () => {
    const { reg, opts } = mk();
    const p = project(reg);
    const at = (day: string | null) => acc(sum5(reg, { ...opts, acceptance: ok({ ...p, current: { ...p.current, observed_on: day } }) })).current;
    expect(at("2026-11-24")).toMatchObject({ age_days: 30, freshness: "current" });
    expect(at("2026-11-23")).toMatchObject({ age_days: 31, freshness: "stale", registered: 5, passing_units: 2 });
    expect(at(null)).toMatchObject({ age_days: null, freshness: "unknown" });
    expect(JSON.stringify(sum5(reg, opts).acceptance)).not.toContain("2026-1");
    const bad = sum5(reg, { ...opts, acceptance: ok({ ...p, current: { ...p.current, observed_on: "soon" } }) });
    expect(bad.issues).toContainEqual({ section: "acceptance", code: "time-malformed", count: 1 });
  });
  it("joins the input's issues under acceptance", () => {
    const { reg } = mk();
    const p = project(reg);
    const s = sum5(reg, { acceptance: ok({ ...p, issues: [{ code: "entry-malformed", count: 3 }, { code: "nope", count: 1 }, { code: "truncated", count: 0 }] }) });
    expect(s.issues.filter((i: any) => i.section === "acceptance")).toEqual([{ section: "acceptance", code: "entry-malformed", count: 3 }]);
  });
  it("reads no clock and throws only for a bad now", () => {
    expect(() => summarizeV5({ now: new Date("x") })).toThrow(RangeError);
    expect(() => summarizeV5({ now: NOW })).not.toThrow();
  });
});

describe("AC-12 readiness gates", () => {
  it("all nine are met for the all-met fixture", () => {
    const { s } = mk();
    expect(gates(s)).toEqual([]);
    expect(acc(s).open_gates).toBe(0);
    expect(s.conflicts).toEqual([]);
  });
  it("removing the acceptance entry opens the fourth and fifth gates and nothing else", () => {
    const { reg, opts } = mk();
    reg.acceptances = [];
    expect(gates(sum5(reg, opts))).toEqual(["human_acceptance_recorded", "acceptance_covers_evidence"]);
  });
  it("an absent reconciliation, an unavailable register and a missing public record open their gates", () => {
    const { reg, opts } = mk();
    const noRec = { ...opts, reconciliation: undefined };
    const s1 = summarizeV5({ now: NOW, record: opts.record as any, register: projectRegister(ok(reg), opts.record as any, NOW), acceptance: projectAcceptance(ok(reg), opts.record as any, NOW) });
    expect(gates(s1)).toEqual(["supplier_checks_met"]);
    void noRec;
    const s2 = sum5(reg, { ...opts, record: { ok: false, reason: "source-missing" } });
    expect(gates(s2)).toEqual(["unit_records_consistent", "earlier_gates_passed"]);
    const s3 = summarizeV5({ now: NOW, record: opts.record as any, register: { ok: false, reason: "source-unreadable" }, reconciliation: ok(reconciliationValue()) as any, acceptance: projectAcceptance(ok(reg), opts.record as any, NOW) });
    expect(s3.units).toEqual({ status: "unavailable", reason: "source-unreadable" });
    expect(gates(s3)).toEqual(["receipt_counted", "units_identified", "unit_records_consistent", "no_open_action"]);
    for (const c of ["acceptance-units-exceed-counts", "acceptance-units-without-receipt", "units-installed-exceed-received"]) expect(s3.conflicts).not.toContain(c);
  });
  it("no gate is met while a section it reads is unavailable", () => {
    const { reg, opts } = mk();
    const reads: Record<string, string[]> = {
      reported_wiring: ["unit_records_consistent"], prototype: ["unit_records_consistent", "earlier_gates_passed"], units: ["receipt_counted", "units_identified", "unit_records_consistent"],
      actions: ["no_open_action"], reconciliation: ["supplier_checks_met"],
    };
    const rg = ok(reg);
    const rec = opts.record as any;
    const input = (): any => ({ now: NOW, record: rec, register: projectRegister(rg, rec, NOW), reconciliation: ok(reconciliationValue()), acceptance: projectAcceptance(rg, rec, NOW) });
    for (const [section, expected] of Object.entries(reads)) {
      const i = input();
      if (section === "reported_wiring" || section === "prototype") i.record = { ok: true, value: { [section === "prototype" ? "rig" : "prototype"]: (rec.value as any)[section === "prototype" ? "rig" : "prototype"] } };
      else if (section === "reconciliation") i.reconciliation = { ok: false, reason: "source-missing" };
      else i.register = { ok: true, value: { ...(i.register.value as any), [section]: section === "units" ? "x" : "x" } };
      const s = summarizeV5(i) as any;
      expect((s as any)[section].status, section).toBe("unavailable");
      for (const g of expected) expect(s.acceptance.readiness[g], `${section}: ${g}`).toBe("open");
      expect(gates(s), section).toEqual(expected);
    }
  });
  it("an unavailable units section beside a current attempt compares nothing", () => {
    const { reg, opts } = mk();
    reg.units.push(unit("f", "bare"));
    const rec = opts.record as any;
    const rg = ok(reg);
    const acceptance = projectAcceptance(rg, rec, NOW);
    const base = { now: NOW, record: rec, reconciliation: ok(reconciliationValue()) as any, acceptance };
    const readable = summarizeV5({ ...base, register: projectRegister(rg, rec, NOW) }) as any;
    expect(readable.conflicts).toContain("acceptance-units-exceed-counts");
    const s = summarizeV5({ ...base, register: { ok: false, reason: "source-unreadable" } }) as any;
    expect(s.units).toEqual({ status: "unavailable", reason: "source-unreadable" });
    expect(s.acceptance.status).toBe("available");
    expect(s.acceptance.current).not.toBeNull();
    for (const c of ["acceptance-units-exceed-counts", "acceptance-units-without-receipt", "units-installed-exceed-received"]) expect(s.conflicts).not.toContain(c);
    expect(gates(s)).toEqual(["receipt_counted", "units_identified", "unit_records_consistent", "no_open_action"]);
  });
  it("an open or truncated action and unmet earlier gates open their gates", () => {
    const { reg, opts } = mk();
    expect(gates(sum5(reg, { ...opts, actions: [{ category: "follow-up", owner: "maintainer", state: "open" }] }))).toEqual(["no_open_action"]);
    expect(gates(sum5(reg, { ...opts, actions: [{ category: "follow-up", owner: "maintainer", state: "resolved" }] }))).toEqual([]);
    expect(gates(sum5(reg, { record: ok(baseRecord()) }))).toContain("earlier_gates_passed");
  });
  it("the first six gates read the units of the section: more units than the receipt, a conflict", () => {
    const { reg, opts } = mk();
    reg.units.push(unit("f", "bare"));
    const s = sum5(reg, opts);
    expect(s.conflicts).toContain("acceptance-units-exceed-counts");
    expect(gates(s)).toEqual(["units_identified", "unit_records_consistent"]);
  });
  it("every gate is open while the section holds no current", () => {
    const { reg } = mk();
    const s = sum5(reg, { acceptance: { ok: false, reason: "source-missing" } });
    expect(s.acceptance).toEqual({ status: "unavailable", reason: "source-missing" });
  });
});

describe("AC-13 reading version 5", () => {
  it("accepts every fixture, also after a JSON round trip", () => {
    const { reg, opts } = mk();
    const many = [sum5(reg, opts), sum5(reg), sum5(unitsRegister(), opts), sum5(reg, { acceptance: undefined }), sum5(reg, { record: { ok: false, reason: "source-missing" } })];
    const r2 = unitsRegister();
    r2.units.push(unit("a"), unit("b"));
    r2.unit_log.push(...passAll("a"), assign("a", "rig", "2026-12-16", ["panel"]), assign("b", "rig", "2026-12-16"), result("b", "fit", "failed", "2026-12-17"));
    many.push(sum5(r2));
    for (const s of many) {
      expect(readSummaryV5(s).ok).toBe(true);
      expect(readSummaryV5(JSON.parse(JSON.stringify(s))).ok).toBe(true);
    }
  });
  it("refuses versions 1 to 4 and is refused by the four earlier readers", () => {
    const { reg, opts } = mk();
    const rec = opts.record as any;
    const register = projectRegister(ok(reg), rec, NOW);
    const older = [summarizeV2({ now: NOW, record: rec, register }), summarizeV3({ now: NOW, record: rec, register }), summarizeV4({ now: NOW, record: rec, register })];
    for (const o of older) expect(readSummaryV5(o)).toEqual({ ok: false, reason: "unsupported-version" });
    const v5 = sum5(reg, opts);
    for (const r of [readSummary, readSummaryV2, readSummaryV3, readSummaryV4]) expect(r(v5)).toEqual({ ok: false, reason: "unsupported-version" });
    expect(readSummaryV5(null)).toEqual({ ok: false, reason: "not-an-object" });
  });
  it("rejects a changed shape, a broken sum, a wrong open_gates and a stray key without throwing", () => {
    const { reg, opts } = mk();
    const good = JSON.parse(JSON.stringify(sum5(reg, opts)));
    const edit = (f: (s: any) => void) => {
      const s = JSON.parse(JSON.stringify(good));
      f(s);
      return readSummaryV5(s);
    };
    expect(edit((s) => (s.acceptance.open_gates = 3)).ok).toBe(false);
    expect(edit((s) => (s.acceptance.current.registered = 4)).ok).toBe(false);
    expect(edit((s) => (s.acceptance.current.checks.fit.passed = 1)).ok).toBe(false);
    expect(edit((s) => (s.acceptance.extra = 1)).ok).toBe(false);
    expect(edit((s) => (s.acceptance.current.qualification = "yes")).ok).toBe(false);
    expect(edit((s) => (s.conflicts = ["acceptance-units-exceed-counts", "units-exceed-fabricated"])).ok).toBe(false);
    expect(edit((s) => (s.issues = [{ section: "acceptance", code: "truncated", count: 1000 }])).ok).toBe(false);
    expect(edit(() => undefined).ok).toBe(true);
    expect(readSummaryV5(new Proxy({}, { get() { throw new Error("x"); } })).ok).toBe(false);
  });
  it("holds the bounds of version 5", () => {
    expect(CONFLICTS_V5).toHaveLength(18);
    expect(ISSUE_SECTIONS_V5).toHaveLength(9);
    expect(READINESS_GATES).toHaveLength(9);
  });
});
