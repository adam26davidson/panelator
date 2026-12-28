import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stringify } from "yaml";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_SUMMARY_BYTES_V5, readSummaryV5 } from "../src/evidence-summary.ts";
import { loadRegister, MAX_REGISTER_BYTES, projectRegister } from "../src/order-register.ts";
import { projectAcceptance } from "../src/unit-acceptance.ts";
import { renderReadinessReport } from "../src/readiness-report.ts";
import { baseRecord } from "./fixtures/records.ts";
import { removeMade, REGISTER_CANARIES as CAN, writeRegisterDir } from "./fixtures/registers.ts";
import {
  accept, allMet, assign, COMMIT, current, NOW, ok, passAll, passedRecord, project, result, rework, sum5, TRY, unit, unitsRegister,
} from "./fixtures/units.ts";

afterEach(removeMade);

const here = dirname(fileURLToPath(import.meta.url));
const src = (f: string) => readFileSync(resolve(here, "../src", f), "utf8");
const states = (c: any, check: string) => c.checks[check];

describe("AC-1 the three lists", () => {
  it("an absent list is empty, a list that is not a sequence is empty with unrecognized-value", () => {
    const reg = unitsRegister();
    delete (reg as any).units;
    delete (reg as any).unit_log;
    delete (reg as any).acceptances;
    const p = project(reg);
    expect(p.current.registered).toBe(0);
    expect(p.issues).toEqual([]);
    const bad = project({ ...reg, units: "x", unit_log: { a: 1 }, acceptances: 3 });
    expect(bad.issues).toEqual([{ code: "unrecognized-value", count: 3 }]);
  });
  it("hands an unreadable register on and refuses another schema or version", () => {
    for (const reason of ["source-missing", "source-unreadable", "source-malformed"] as const) {
      expect(projectAcceptance({ ok: false, reason }, undefined, NOW)).toEqual({ ok: false, reason });
    }
    expect(projectAcceptance(ok({ schema: "other", version: 1 }), undefined, NOW)).toEqual({ ok: false, reason: "source-malformed" });
    expect(projectAcceptance(ok({ schema: "panelator-hardware-register", version: 2 }), undefined, NOW)).toEqual({ ok: false, reason: "source-malformed" });
    expect(projectAcceptance(null as any, undefined, NOW)).toEqual({ ok: false, reason: "source-malformed" });
    expect(projectAcceptance(ok(unitsRegister()), undefined, new Date("x"))).toEqual({ ok: false, reason: "source-malformed" });
  });
  it("leaves the projection of spec 427 alone", () => {
    const { reg } = allMet();
    const bare = { ...reg } as any;
    delete bare.units;
    delete bare.unit_log;
    delete bare.acceptances;
    const rec = ok(baseRecord());
    expect(projectRegister(ok(reg), rec, NOW)).toEqual(projectRegister(ok(bare), rec, NOW));
  });
  it("skips unknown keys without an issue", () => {
    const reg = unitsRegister();
    reg.units.push({ ...unit("a"), note: "x", measured: 3 });
    reg.unit_log.push({ ...result("a", "fit", "passed", "2026-12-15"), run: "r", photo: "p" });
    expect(project(reg).issues).toEqual([]);
  });
});

describe("AC-2 units", () => {
  it("drops an entry without a valid id, a repeated id and an unknown attempt", () => {
    const reg = unitsRegister();
    reg.units.push(unit("a"), unit("a"), unit(""), unit("x".repeat(65)), unit("z", "assembled", "nope"), "text" as any, { id: "q", kind: "bare" });
    const p = project(reg);
    expect(p.current.registered).toBe(1);
    expect(p.issues).toEqual([{ code: "entry-malformed", count: 6 }]);
  });
  it("keeps a unit of an unrecognised kind, counted in registered, assigned and reworked only", () => {
    const reg = unitsRegister();
    reg.units.push(unit("a", "prototype"));
    reg.unit_log.push(assign("a", "bench", "2026-12-14"), rework("a", "2026-12-15"), result("a", "fit", "passed", "2026-12-16"));
    const p = project(reg);
    const c = p.current;
    expect(p.issues).toEqual([{ code: "unrecognized-value", count: 1 }]);
    expect([c.registered, c.assembled, c.bare, c.reworked, c.passing_units]).toEqual([1, 0, 0, 1, 0]);
    expect(c.assigned.bench).toBe(1);
    expect(Object.values(c.assigned).reduce((a: number, b: any) => a + b, 0)).toBe(1);
    expect(Object.values(states(c, "fit")).reduce((a: number, b: any) => a + b, 0)).toBe(0);
    expect(c.observed_on).toBe("2026-12-16");
  });
  it("counts units of other attempts once and reads nothing else of them", () => {
    const reg = unitsRegister();
    reg.attempts.push({ id: "try-2", package: "pkg-a", replaces: TRY });
    reg.units.push(unit("a"), unit("b"), unit("c", "assembled", "try-2"));
    reg.unit_log.push(...passAll("a"));
    const p = project(reg);
    expect(p.other_attempts).toBe(2);
    expect(p.current.registered).toBe(1);
    expect(p.current.passing_units).toBe(0);
    reg.attempts.pop();
    expect(project(reg).current.registered).toBe(2);
  });
  it("has no current when no attempt exists", () => {
    const reg = unitsRegister();
    reg.attempts = [];
    reg.units.push(unit("a"));
    const p = project(reg);
    expect(p.current).toBeNull();
    expect(p.other_attempts).toBe(0);
  });
});

describe("AC-3 counts against the receipt", () => {
  const conflicts = (reg: any) => sum5(reg).conflicts.filter((c: string) => c.startsWith("acceptance-units"));
  const fill = (reg: any, assembled: number, bare: number) => {
    for (let i = 0; i < assembled; i++) reg.units.push(unit(`a${i}`));
    for (let i = 0; i < bare; i++) reg.units.push(unit(`b${i}`, "bare"));
    return reg;
  };
  it("five units against receipts of 2 and 3 conflict with nothing", () => {
    const reg = fill(unitsRegister(), 2, 3);
    const s = sum5(reg);
    expect(s.acceptance.current.registered).toBe(5);
    expect(conflicts(reg)).toEqual([]);
    expect(JSON.stringify(s.units)).not.toContain("7");
    expect(s.units.received).toBe(5);
  });
  it("a third assembled unit, a sixth unit and a unit with no receipt", () => {
    expect(conflicts(fill(unitsRegister(), 3, 2))).toEqual(["acceptance-units-exceed-counts"]);
    expect(conflicts(fill(unitsRegister(), 2, 4))).toEqual(["acceptance-units-exceed-counts"]);
    expect(conflicts(fill(unitsRegister([2]), 2, 0))).toEqual([]);
    expect(conflicts(fill(unitsRegister([2]), 2, 1))).toEqual(["acceptance-units-exceed-counts"]);
    expect(conflicts(fill(unitsRegister([]), 1, 0))).toEqual(["acceptance-units-without-receipt"]);
  });
});

describe("AC-4 log entries", () => {
  it("drops what is not an entry, a bad time and an unknown check", () => {
    const reg = unitsRegister();
    reg.units.push(unit("a"));
    reg.unit_log.push(
      "x" as any, { unit: "nope", event: "rework", observed: "2026-12-15" }, { unit: "a", event: "other", observed: "2026-12-15" },
      result("a", "weird", "passed", "2026-12-15"), result("a", "fit", "passed", "soon"), result("a", "fit", "passed", "2027-02-01"),
    );
    const p = project(reg);
    expect(p.issues).toEqual([{ code: "time-malformed", count: 1 }, { code: "time-in-future", count: 1 }, { code: "entry-malformed", count: 4 }]);
    expect(p.current.observed_on).toBeNull();
  });
  it("reads unknown words as unknown, and only a 40-digit commit as a commit", () => {
    const reg = unitsRegister();
    reg.units.push(unit("a"));
    reg.unit_log.push(
      result("a", "fit", "maybe", "2026-12-15"), result("a", "polarity", "passed", "2026-12-15", { source: "robot" }),
      result("a", "inspection", "passed", "2026-12-15", { power: "both" }),
      result("a", "optical", "passed", "2026-12-15", { firmware: "ABC" }),
      result("a", "firmware", "passed", "2026-12-15", { peripherals: ["devkit", "laser"] }),
      result("a", "power_up", "passed", "2026-12-15", { peripherals: "devkit" }),
      assign("a", "moon", "2026-12-15"),
    );
    const p = project(reg);
    const c = p.current;
    expect(states(c, "fit").unknown).toBe(1);
    expect(states(c, "polarity").unavailable).toBe(1);
    expect(states(c, "inspection").unavailable).toBe(1);
    expect(states(c, "optical").unavailable).toBe(1);
    expect(states(c, "firmware").passed).toBe(1);
    expect(states(c, "power_up").passed).toBe(1);
    expect(c.assigned.unknown).toBe(1);
    expect(p.issues).toEqual([{ code: "unrecognized-value", count: 6 }]);
  });
});

describe("AC-5 the state of a check", () => {
  const one = (...entries: any[]) => {
    const reg = unitsRegister();
    reg.units.push(unit("a"));
    reg.unit_log.push(...entries);
    return current(reg);
  };
  it("an untested check, a unit that is not assembled and a table row each way", () => {
    expect(states(one(), "fit").untested).toBe(1);
    const reg = unitsRegister();
    reg.units.push(unit("a", "bare"));
    reg.unit_log.push(result("a", "fit", "passed", "2026-12-15"));
    expect(Object.values(states(current(reg), "fit")).reduce((a: number, b: any) => a + b, 0)).toBe(0);
    const t = (check: string, o: any) => states(one(result("a", check, "passed", "2026-12-15", o)), check);
    expect(t("inspection", { power: "none", peripherals: [], firmware: undefined }).passed).toBe(1);
    expect(t("inspection", { source: "hil" }).unavailable).toBe(1);
    expect(t("power_up", { power: "none" }).unavailable).toBe(1);
    expect(t("electrical", { power: "usb" }).passed).toBe(1);
    expect(t("firmware", { source: "hil", power: "usb", peripherals: ["devkit"] }).passed).toBe(1);
    expect(t("firmware", { power: "none", peripherals: ["devkit"] }).unavailable).toBe(1);
    expect(t("firmware", { peripherals: ["panel"] }).unavailable).toBe(1);
    expect(t("firmware", { firmware: undefined }).unavailable).toBe(1);
    expect(t("optical", {}).passed).toBe(1);
  });
  it("failed and deferred stand as written, unavailable for a setup that cannot show a failure only as passed or failed", () => {
    expect(states(one(result("a", "fit", "deferred", "2026-12-15", { source: "hil" })), "fit").deferred).toBe(1);
    expect(states(one(result("a", "optical", "failed", "2026-12-15", { power: "usb" })), "optical").unavailable).toBe(1);
    expect(states(one(result("a", "fit", "failed", "2026-12-15")), "fit").failed).toBe(1);
  });
  it("a newer unreadable word never shows the older result", () => {
    const c = one(result("a", "fit", "passed", "2026-12-15"), result("a", "fit", "maybe", "2026-12-16"));
    expect(states(c, "fit").unknown).toBe(1);
    expect(states(c, "fit").passed).toBe(0);
  });
  it("passing_units needs all seven passed; a state other than passed never counts", () => {
    const reg = unitsRegister();
    reg.units.push(unit("a"), unit("b"));
    reg.unit_log.push(...passAll("a"), ...passAll("b").slice(0, 6), result("b", "optical", "deferred", "2026-12-15"));
    expect(current(reg).passing_units).toBe(1);
  });
});

describe("AC-6 rework and retests", () => {
  const reg1 = (...entries: any[]) => {
    const reg = unitsRegister();
    reg.units.push(unit("a"), unit("b"));
    reg.unit_log.push(...entries);
    return reg;
  };
  it("a retest replaces the result before it, whatever the order of writing", () => {
    expect(states(current(reg1(result("a", "power_up", "failed", "2026-12-14"), result("a", "power_up", "passed", "2026-12-15"))), "power_up").passed).toBe(1);
    expect(states(current(reg1(result("a", "power_up", "passed", "2026-12-15"), result("a", "power_up", "failed", "2026-12-14"))), "power_up").passed).toBe(1);
    expect(states(current(reg1(result("a", "power_up", "passed", "2026-12-15"), result("a", "power_up", "failed", "2026-12-15"))), "power_up").failed).toBe(1);
  });
  it("a rework sets every check back to untested, and only later results stand", () => {
    const c = current(reg1(...passAll("a"), rework("a", "2026-12-16")));
    expect(UNIT_CHECKS_ALL.every((k) => states(c, k).untested === 2)).toBe(true);
    expect([c.passing_units, c.reworked]).toEqual([0, 1]);
    const d = current(reg1(...passAll("a"), rework("a", "2026-12-16"), result("a", "fit", "passed", "2026-12-17"), result("a", "polarity", "failed", "2026-12-17"), result("a", "inspection", "passed", "2026-12-17")));
    expect(states(d, "fit").passed).toBe(1);
    expect(states(d, "polarity").failed).toBe(1);
    expect(UNIT_CHECKS_ALL.filter((k) => states(d, k).untested === 2)).toHaveLength(4);
    const same = current(reg1(result("a", "fit", "passed", "2026-12-16"), rework("a", "2026-12-16"), result("a", "polarity", "passed", "2026-12-16")));
    expect(states(same, "fit").untested).toBe(2);
    expect(states(same, "polarity").passed).toBe(1);
  });
  it("a deferral after a pass stands, and units are counted apart", () => {
    const c = current(reg1(result("a", "fit", "passed", "2026-12-14"), result("a", "fit", "deferred", "2026-12-15"), result("b", "fit", "failed", "2026-12-15")));
    expect(states(c, "fit")).toMatchObject({ deferred: 1, failed: 1, passed: 0 });
  });
});
const UNIT_CHECKS_ALL = ["inspection", "fit", "polarity", "power_up", "electrical", "firmware", "optical"];

describe("AC-7 a pass on USB alone", () => {
  const base = () => {
    const reg = unitsRegister();
    reg.units.push(unit("a"));
    reg.unit_log.push(...passAll("a").filter((e: any) => e.check !== "optical"));
    return reg;
  };
  const usbOptical = (o: any) => {
    const reg = base();
    reg.unit_log.push(result("a", "optical", "passed", "2026-12-16", o));
    return reg;
  };
  it("cannot establish the optical check", () => {
    for (const o of [
      { power: "usb", peripherals: ["devkit"] }, { peripherals: ["devkit"] }, { firmware: undefined }, { source: "hil" },
    ]) {
      const c = current(usbOptical(o));
      expect(states(c, "optical").unavailable, JSON.stringify(o)).toBe(1);
      expect(c.passing_units).toBe(0);
      expect(c.supports.optical_validation).toBe(false);
    }
  });
  it("a HIL firmware pass on USB stands and leaves optical as it was", () => {
    const reg = usbOptical({ power: "usb", peripherals: ["devkit"] });
    reg.unit_log.push(result("a", "firmware", "passed", "2026-12-17", { source: "hil", power: "usb", peripherals: ["devkit"] }));
    const c = current(reg);
    expect(states(c, "firmware").passed).toBe(1);
    expect(states(c, "optical").unavailable).toBe(1);
  });
  it("a later external pass with the panel and a commit is a pass", () => {
    const reg = usbOptical({ power: "usb", peripherals: ["devkit"] });
    reg.unit_log.push(result("a", "optical", "passed", "2026-12-17"));
    const c = current(reg);
    expect([c.passing_units, c.supports.optical_validation]).toEqual([1, true]);
  });
  it("an acceptance that names the unit stays accepted, lists the conflict and keeps the gates open", () => {
    const reg = usbOptical({ power: "usb", peripherals: ["devkit"] });
    reg.units.push(unit("b", "bare"));
    reg.acceptances.push(accept(["a"], "2026-12-18"));
    const s = sum5(reg);
    expect(s.acceptance.current.qualification).toBe("accepted");
    expect(s.conflicts).toContain("acceptance-recorded-without-passing-unit");
    expect(s.acceptance.readiness.assembled_unit_passes_every_check).toBe("open");
    expect(s.acceptance.readiness.acceptance_covers_evidence).toBe("open");
    expect(s.acceptance.readiness.human_acceptance_recorded).toBe("met");
  });
});

describe("AC-8 assignment", () => {
  const two = (...entries: any[]) => {
    const reg = unitsRegister([2]);
    reg.units.push(unit("a"), unit("b"));
    reg.unit_log.push(...entries);
    return reg;
  };
  it("a test never assigns a unit", () => {
    const reg = two(result("a", "firmware", "passed", "2026-12-15", { source: "hil", power: "usb", peripherals: ["devkit"] }));
    const s = sum5(reg);
    expect(s.acceptance.current.assigned).toMatchObject({ rig: 0, unassigned: 2 });
    expect(s.units.installed).toBe(0);
  });
  it("the latest assignment decides, and a late older one changes nothing", () => {
    const moved = two(assign("a", "rig", "2026-12-14", ["panel"]), assign("a", "bench", "2026-12-15"), assign("b", "rig", "2026-12-15"));
    const s = sum5(moved);
    expect(s.acceptance.current.assigned).toMatchObject({ rig: 1, bench: 1, unassigned: 0 });
    expect(s.units.installed).toBe(1);
    expect(s.conflicts).not.toContain("acceptance-rig-assigned-to-several");
    const late = two(assign("a", "rig", "2026-12-14"), assign("a", "bench", "2026-12-15"), assign("b", "rig", "2026-12-15"), assign("b", "storage", "2026-12-10"));
    expect(current(late).assigned).toMatchObject({ rig: 1, bench: 1 });
    const both = two(assign("a", "rig", "2026-12-14"), assign("b", "rig", "2026-12-15"));
    expect(sum5(both).conflicts).toContain("acceptance-rig-assigned-to-several");
  });
  it("rig_panel is the panel of the one unit on the rig", () => {
    expect(current(two(assign("a", "rig", "2026-12-14", ["panel"]))).rig_panel).toBe(true);
    expect(current(two(assign("a", "rig", "2026-12-14", ["devkit"]))).rig_panel).toBe(false);
    expect(current(two(assign("a", "bench", "2026-12-14"))).rig_panel).toBe("unknown");
    expect(current(two(assign("a", "rig", "2026-12-14", ["panel"]), assign("b", "rig", "2026-12-14", ["panel"]))).rig_panel).toBe("unknown");
  });
  it("lists the wiring conflict in each case, and nothing for an unknown side", () => {
    const wiring = (rig: any) => ok({ ...(baseRecord() as any), rig: { ...(baseRecord() as any).rig, ...rig } });
    const c = (reg: any, rig: any) => sum5(reg, { record: wiring(rig) }).conflicts.includes("acceptance-rig-differs-from-reported-wiring");
    const onRig = (panel: boolean) => two(assign("a", "rig", "2026-12-14", panel ? ["panel"] : []));
    expect(c(onRig(true), { carrier_attached: false, panel_attached: false })).toBe(true);
    expect(c(onRig(true), { carrier_attached: true, panel_attached: true })).toBe(false);
    expect(c(two(), { carrier_attached: true, panel_attached: false })).toBe(true);
    expect(c(two(), { carrier_attached: false, panel_attached: false })).toBe(false);
    expect(c(onRig(false), { carrier_attached: true, panel_attached: true })).toBe(true);
    expect(c(onRig(false), { carrier_attached: true, panel_attached: null })).toBe(false);
    expect(c(onRig(true), { carrier_attached: true, panel_attached: null })).toBe(false);
    expect(c(two(), { carrier_attached: null, panel_attached: null })).toBe(false);
  });
  it("two units on the rig against a receipt of 1 or 2", () => {
    const both = (receipts: number[]) => {
      const reg = unitsRegister(receipts);
      reg.units.push(unit("a"), unit("b"));
      reg.unit_log.push(assign("a", "rig", "2026-12-14"), assign("b", "rig", "2026-12-14"));
      return sum5(reg).conflicts;
    };
    expect(both([1])).toEqual(expect.arrayContaining(["units-installed-exceed-received", "acceptance-units-exceed-counts", "acceptance-rig-assigned-to-several"]));
    const c2 = both([2]);
    expect(c2).toContain("acceptance-rig-assigned-to-several");
    expect(c2).not.toContain("units-installed-exceed-received");
    expect(c2).not.toContain("acceptance-units-exceed-counts");
  });
});

describe("AC-9 recorded acceptance", () => {
  it("no entry is not-recorded; another by is unknown; a later rejection withdraws", () => {
    const { reg } = allMet();
    reg.acceptances = [];
    expect(current(reg).qualification).toBe("not-recorded");
    reg.acceptances.push(accept(["a"], "2026-12-17", { by: "robot" }));
    const p = project(reg);
    expect(p.current.qualification).toBe("unknown");
    expect(p.issues).toEqual([{ code: "unrecognized-value", count: 1 }]);
    reg.acceptances = [accept(["a"], "2026-12-17"), accept(["a"], "2026-12-18", { decision: "rejected" })];
    expect(current(reg)).toMatchObject({ qualification: "rejected", accepted_passing: 0 });
    reg.acceptances = [accept(["a", "a", "b", "zz"], "2026-12-18")];
    expect(current(reg)).toMatchObject({ qualification: "accepted", accepted_passing: 2 });
  });
  it("an acceptance of a replaced attempt does not carry over", () => {
    const { reg } = allMet();
    reg.attempts.push({ id: "try-2", package: "pkg-a", replaces: TRY });
    const p = project(reg);
    expect(p.current).toMatchObject({ qualification: "not-recorded", registered: 0 });
    expect(p.other_attempts).toBe(5);
  });
  it("an acceptance that names only a unit of another attempt lists the first conflict", () => {
    const { reg } = allMet();
    reg.attempts.push({ id: "try-0", package: "pkg-a" });
    reg.attempts.reverse();
    reg.units.push(unit("old", "assembled", "try-0"), ...[]);
    reg.unit_log.push(...passAll("old"));
    reg.acceptances = [accept(["old", "c"], "2026-12-17")];
    const s = sum5(reg);
    expect(s.conflicts).toContain("acceptance-recorded-without-passing-unit");
  });
  it("a failure or a rework dated after the acceptance lists the second conflict", () => {
    for (const later of [result("a", "fit", "failed", "2026-12-18"), rework("b", "2026-12-18")]) {
      const { reg } = allMet();
      reg.unit_log.push(later);
      const s = sum5(reg);
      expect(s.conflicts).toContain("acceptance-older-than-unit-evidence");
      expect(s.acceptance.readiness.acceptance_covers_evidence).toBe("open");
    }
    const { reg } = allMet();
    expect(sum5(reg).conflicts).not.toContain("acceptance-older-than-unit-evidence");
  });
});

describe("AC-10 gates of the public record", () => {
  it("a passed optical gate without a unit result lists the conflict", () => {
    const reg = unitsRegister();
    reg.units.push(unit("a"));
    reg.unit_log.push(...passAll("a").filter((e: any) => e.check !== "optical"), result("a", "optical", "passed", "2026-12-16", { power: "usb", peripherals: ["devkit"] }));
    const rec = passedRecord();
    expect(sum5(reg, { record: ok(rec) }).conflicts).toContain("acceptance-gate-passed-without-unit-result");
    expect(sum5(reg).conflicts).not.toContain("acceptance-gate-passed-without-unit-result");
    const { reg: good, opts } = allMet();
    expect(sum5(good, opts).conflicts).not.toContain("acceptance-gate-passed-without-unit-result");
  });
});

describe("AC-14 sensitive input and the bound", () => {
  it("carries no canary and no day but observed_on", () => {
    const reg: any = unitsRegister();
    const c = (i: number) => CAN[i % CAN.length]!;
    reg.units = [
      { id: c(0), attempt: TRY, kind: "assembled", serial: c(1), note: c(2), [c(3)]: c(4) },
      { id: c(5), attempt: TRY, kind: c(6) },
    ];
    reg.unit_log = [
      { unit: c(0), event: "result", check: "fit", state: c(7), source: c(8), power: c(1), peripherals: [c(2), "devkit"], firmware: c(3), observed: "2026-12-11", measured: c(4), run: c(5), photo: c(6) },
      { unit: c(0), event: "assignment", to: c(0), peripherals: c(1), observed: "2026-12-12" },
      { unit: c(0), event: "rework", observed: "2026-12-13", note: c(2) },
      { unit: c(5), event: c(3), check: c(4), observed: "2026-12-14" },
    ];
    reg.acceptances = [{ attempt: TRY, decision: c(1), by: c(2), observed: "2026-12-15", units: [c(0), c(5)], note: c(6) }];
    const log = vi.spyOn(console, "log");
    const w = vi.spyOn(process.stdout, "write");
    const e = vi.spyOn(process.stderr, "write");
    const p = projectAcceptance(ok(reg), ok(baseRecord()), NOW);
    const s = sum5(reg);
    const text = JSON.stringify(p) + JSON.stringify(s.acceptance) + renderReadinessReport(s).join("\n");
    for (const x of CAN) expect(text).not.toContain(x);
    for (const d of ["2026-12-11", "2026-12-12", "2026-12-13", "2026-12-14"]) expect(text).not.toContain(d);
    expect(JSON.stringify(p).match(/2026-12-15/g)).toHaveLength(1);
    expect(JSON.stringify(s.acceptance)).not.toContain("2026-12");
    expect(log).not.toHaveBeenCalled();
    expect(w).not.toHaveBeenCalled();
    expect(e).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
  it("carries no day but current.observed_on in the projection, and none in the section or the report", () => {
    const { reg, opts } = allMet();
    const p = project(reg, NOW, opts.record);
    const days = JSON.stringify(p).match(/\d{4}-\d{2}-\d{2}/g);
    expect(days).toEqual([p.current.observed_on]);
    const s = sum5(reg, opts);
    expect(JSON.stringify(s.acceptance)).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(renderReadinessReport(s).join("\n")).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    const none = project({ ...reg, acceptances: [], unit_log: [], units: [] }, NOW, opts.record);
    expect(JSON.stringify(none).match(/\d{4}-\d{2}-\d{2}/g)).toBeNull();
  });
  it("carries no canary from an accepted commit, a canary attempt id or a canary key name at any level", () => {
    // The current attempt's id is a canary, as is the id of the attempt it replaces; every entry holds canary key names.
    const [OLD, CUR, FW] = [CAN[0]!, CAN[10]!, CAN[9]!];
    const k = (i: number) => CAN[i % CAN.length]!;
    const reg: any = JSON.parse(JSON.stringify(unitsRegister()).replaceAll(`"${TRY}"`, JSON.stringify(CUR)));
    reg.attempts.unshift({ id: OLD, package: "pkg-a", [k(1)]: k(2) });
    reg.attempts[1].replaces = OLD;
    reg.attempts[1][k(3)] = { [k(4)]: [k(5), { [k(6)]: k(7) }] };
    reg[k(8)] = { [k(9)]: k(10), [k(0)]: [k(1)] };
    reg.units = [
      { id: k(4), attempt: CUR, kind: "assembled", [k(5)]: k(6), serial: { [k(7)]: k(8) } },
      { id: k(5), attempt: CUR, kind: "bare", [k(9)]: FW },
      { id: k(6), attempt: OLD, kind: "assembled", [k(10)]: k(0) },
      { id: k(7), attempt: k(8), kind: "assembled" },
    ];
    reg.unit_log = [
      // Each result's setup establishes its check, with a commit-shaped canary as the firmware the unit ran.
      ...passAll(k(4)).map((e: any, i: number) => ({ ...e, firmware: FW, [k(i)]: k(i + 1), measured: { [k(i + 2)]: FW }, run: CUR })),
      { ...assign(k(4), "rig", "2026-12-16", ["devkit", "panel"]), [k(2)]: k(3), photo: { [k(4)]: k(5) } },
      { ...result(k(6), "firmware", "passed", "2026-12-16"), firmware: FW, [k(6)]: k(7) },
      { unit: k(5), event: "rework", observed: "2026-12-16", [k(8)]: { [k(9)]: k(10) } },
    ];
    reg.acceptances = [
      { attempt: OLD, decision: "accepted", by: "maintainer", observed: "2026-12-16", units: [k(6)], [k(0)]: k(1) },
      { attempt: CUR, decision: "accepted", by: "maintainer", observed: "2026-12-17", units: [k(4), k(5), k(6), FW], [k(2)]: { [k(3)]: FW }, note: CUR },
    ];
    const log = vi.spyOn(console, "log");
    const w = vi.spyOn(process.stdout, "write");
    const e = vi.spyOn(process.stderr, "write");
    const p = projectAcceptance(ok(reg), ok(baseRecord()), NOW) as any;
    const s = sum5(reg);
    // The canaries were read, not dropped: the commit established the checks and the canary attempt is the current one.
    expect(p.value.other_attempts).toBe(1);
    expect(p.value.current).toMatchObject({ registered: 2, assembled: 1, bare: 1, passing_units: 1, reworked: 1, qualification: "accepted", accepted_passing: 1 });
    expect(p.value.current.checks.firmware.passed).toBe(1);
    expect(p.value.current.assigned.rig).toBe(1);
    expect(p.value.issues).toEqual([{ code: "entry-malformed", count: 1 }]);
    expect(readSummaryV5(s).ok).toBe(true);
    const text = JSON.stringify(p) + JSON.stringify(s) + renderReadinessReport(s).join("\n");
    for (const x of CAN) expect(text).not.toContain(x);
    expect(log).not.toHaveBeenCalled();
    expect(w).not.toHaveBeenCalled();
    expect(e).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
  it("a register of MAX_REGISTER_BYTES stays within MAX_SUMMARY_BYTES_V5", () => {
    const reg: any = unitsRegister();
    const per = stringify({ u: [unit("u0000")], l: [result("u0000", "fit", "passed", "2026-12-15"), assign("u0000", "rig", "2026-12-15", ["panel"])], a: [accept(["u0000"], "2026-12-16")] }).length;
    for (let i = 0; i < Math.floor((MAX_REGISTER_BYTES - 4000) / per); i++) {
      reg.units.push(unit(`u${String(i).padStart(4, "0")}`, i % 3 === 0 ? "bare" : "assembled"));
      reg.unit_log.push(result(`u${String(i).padStart(4, "0")}`, "fit", i % 2 ? "passed" : "failed", "2026-12-15"), assign(`u${String(i).padStart(4, "0")}`, "rig", "2026-12-15", ["panel"]));
      reg.acceptances.push(accept([`u${String(i).padStart(4, "0")}`], "2026-12-16"));
    }
    const dir = writeRegisterDir(reg);
    const loaded = loadRegister(dir);
    expect(loaded.ok).toBe(true);
    const s = sum5((loaded as any).value);
    expect(JSON.stringify(s).length).toBeLessThanOrEqual(MAX_SUMMARY_BYTES_V5);
    expect(readSummaryV5(JSON.parse(JSON.stringify(s))).ok).toBe(true);
    expect(MAX_REGISTER_BYTES).toBe(1048576);
    expect(s.acceptance.current.registered).toBe(999);
  });
});

describe("AC-17 no access beyond what is named", () => {
  const specifiers = (f: string) => [...src(f).matchAll(/^(?:import|export)[^;]*?from "([^"]+)"/gms)].map((m) => m[1]!);
  const own = /^\.\/[a-z-]+\.ts$/;
  it("the acceptance module imports only the summary and the register module", () => {
    expect(specifiers("unit-acceptance.ts").sort()).toEqual(["./evidence-summary.ts", "./evidence-summary.ts", "./order-register.ts"]);
  });
  it("the two command modules import the package's modules and three node modules", () => {
    for (const f of ["acceptance-summary.ts", "readiness-report.ts"]) {
      const sp = specifiers(f);
      expect(sp.length).toBeGreaterThan(0);
      for (const x of sp) expect(own.test(x) || ["node:fs", "node:path", "node:url"].includes(x), `${f}: ${x}`).toBe(true);
    }
  });
  it("names no environment, home directory, process start, device or writing function", () => {
    const forbidden = new RegExp(
      [
        "process\\.env", "homedir", "\\.local/share", "child_process", "node:(net|http|https|http2|dgram|tls|dns|worker_threads|cluster|vm)\\b", "createServer",
        "(?<![.\\w])(exec|execSync|execFile|spawn|spawnSync|fork)\\s*\\(", "/dev/", "serialport",
        "\\b(writeFile|appendFile|createWriteStream|writeSync|rename|unlink|rm|rmdir|mkdir|mkdtemp|copyFile|cp|truncate|ftruncate|chmod|chown|symlink|link|utimes)(Sync)?\\s*\\(",
      ].join("|"),
    );
    for (const f of ["unit-acceptance.ts", "acceptance-summary.ts", "readiness-report.ts"]) expect(src(f), f).not.toMatch(forbidden);
  });
  it("the acceptance module names no process and the command modules start only as the entry module", () => {
    expect(src("unit-acceptance.ts")).not.toMatch(/process\./);
    for (const f of ["acceptance-summary.ts", "readiness-report.ts"]) {
      const t = src(f);
      for (const w of ["process.argv", "process.stdout", "process.stderr", "process.exitCode"]) expect(t.slice(t.indexOf("if (import.meta.main)"))).toContain(w);
      expect(t.slice(0, t.indexOf("if (import.meta.main)"))).not.toMatch(/process\./);
    }
  });
});
void COMMIT;

describe("AC-18 the guide and the checklist", () => {
  const root = resolve(here, "../../..");
  const guide = readFileSync(resolve(root, "hardware/tracking.md"), "utf8");
  const sectionOf = (title: string): string => {
    const at = guide.indexOf(`\n## ${title}\n`);
    expect(at).toBeGreaterThanOrEqual(0);
    const rest = guide.slice(at + 1);
    const next = rest.indexOf("\n## ", 4);
    return next < 0 ? rest : rest.slice(0, next);
  };
  it("the checklist numbers a step for each check in order, with the four sentences", () => {
    const text = sectionOf("Unit acceptance checklist");
    const steps = text.split("\n").filter((l) => /^\d+\. /.test(l));
    expect(steps.map((l) => Number(/^(\d+)\./.exec(l)![1]))).toEqual(steps.map((_, i) => i + 1));
    const checks = ["inspection", "fit", "polarity", "power_up", "electrical", "firmware", "optical"];
    const at = checks.map((c) => steps.findIndex((l) => l.includes(`\`${c}\``)));
    for (const c of checks) expect(steps.filter((l) => l.includes(`\`${c}\``)), c).toHaveLength(1);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(at[0]).toBe(2);
    expect(steps[0]).toMatch(/^1\. Count the boards that arrived/);
    expect(steps[1]).toMatch(/`units` entry/);
    expect(steps[at[6]! + 1]).toMatch(/`rework`/);
    expect(steps.at(-1)).toMatch(/readiness report/);
    for (const sentence of [
      "Never connect USB and external J4 power at the same time.",
      "A pass on USB alone is not an optical result.",
      "Stop at the first failed step and record it.",
      "The tools read the register; they flash, reset, order and accept nothing.",
    ]) expect(text.split("\n").some((l) => l.includes(sentence)), sentence).toBe(true);
  });
  it("the guide names version 5, its two functions, the commands and the three lists", () => {
    expect(sectionOf("Hardware evidence summary")).toMatch(/summarizeV5.*readSummaryV5/s);
    const text = sectionOf("Unit acceptance");
    for (const w of ["units:", "unit_log:", "acceptances:", "acceptance-summary.ts", "readiness-report.ts", "| `optical` | `maintainer` | `external` |"]) expect(text).toContain(w);
  });
  it("the tools README and the package description name the reader and its commands", () => {
    const readme = readFileSync(resolve(root, "tools/README.md"), "utf8");
    const pkg = JSON.parse(readFileSync(resolve(here, "../package.json"), "utf8")) as { description: string };
    for (const t of [readme, pkg.description]) for (const w of ["unit-acceptance", "acceptance-summary", "readiness-report"]) expect(t).toContain(w);
  });
});
