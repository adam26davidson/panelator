import { describe, expect, it } from "vitest";
import {
  CONFLICTS_V4, MAX_SUMMARY_BYTES, RECONCILIATION_CHECKS, RECONCILIATION_COUNTS, readSummary, readSummaryV2, readSummaryV3, readSummaryV4,
  summarizeV3, summarizeV4,
} from "../src/evidence-summary.ts";
import { projectRegisterV3 } from "../src/order-register.ts";
import { baseRecord, NOW } from "./fixtures/records.ts";
import { withActions } from "./fixtures/reminders.ts";

const RULE = { zone: "UTC", hour: 9 };
const record = { ok: true as const, value: baseRecord() };
const register = projectRegisterV3({ ok: true, value: withActions([{ category: "follow-up", owner: "maintainer", state: "open", due_on: "2026-12-25" }]) }, record, NOW, RULE);

const met = { state: "met", reasons: [] };
const open = (...r: string[]) => ({ state: "open", reasons: r });
function value(over: Record<string, unknown> = {}, checks: Record<string, unknown> = {}) {
  return {
    revision: "A2",
    checks: { ...Object.fromEntries(RECONCILIATION_CHECKS.map((k) => [k, met])), ...checks },
    counts: { required: 7, selected: 7, assembled: 7, omitted: 0, substituted: 0, rotation_changes: 0, exports_other_attempts: 0 },
    observed_on: "2026-12-20",
    issues: [],
    ...over,
  };
}
const sum4 = (rec: unknown, rg = register, rc = record as any) => summarizeV4({ now: NOW, record: rc, register: rg, reconciliation: rec as any });
const rec = (s: any) => s.reconciliation as any;

describe("AC-13 version 4 of the summary", () => {
  it("equals version 3 section by section, conflicts and issues apart", () => {
    const v3 = summarizeV3({ now: NOW, record, register }) as any;
    const v4 = sum4({ ok: true, value: value() }) as any;
    expect(v4.version).toBe(4);
    for (const k of Object.keys(v3)) if (!["version", "conflicts", "issues"].includes(k)) expect(v4[k]).toEqual(v3[k]);
    expect(Object.keys(v4)).toEqual([...Object.keys(v3).slice(0, -2), "reconciliation", "conflicts", "issues"]);
  });
  it("has the three unavailable forms", () => {
    expect(rec(summarizeV4({ now: NOW, record, register }))).toEqual({ status: "unavailable", reason: "no-producer" });
    expect(rec(sum4({ ok: false, reason: "source-unreadable" }))).toEqual({ status: "unavailable", reason: "source-unreadable" });
    expect(rec(sum4({ ok: true, value: "x" }))).toEqual({ status: "unavailable", reason: "source-malformed" });
    expect(rec(sum4(7))).toEqual({ status: "unavailable", reason: "source-malformed" });
    expect(readSummaryV4(summarizeV4({ now: NOW, record, register })).ok).toBe(true);
  });
  it("coerces bad states, reasons and counts, and keeps at most three reasons in list order", () => {
    const s = sum4({
      ok: true,
      value: value(
        { revision: "ORD-1", counts: { required: 10000, selected: -1, assembled: "9", omitted: 2.5, substituted: 1, extra: 3 } },
        {
          local_package: { state: "fine", reasons: ["omission"] },
          selected_bom: { state: "open", reasons: ["omission", "bogus", "export-missing", "package-changed", "substitution", "preview-only"] },
          all_placements: { state: "met", reasons: ["omission"] },
          orientations: "x",
        },
      ),
    });
    const r = rec(s);
    expect(r.revision).toBe("unknown");
    expect(r.checks.local_package).toEqual({ state: "open", reasons: ["omission"] });
    expect(r.checks.selected_bom.reasons).toEqual(["package-changed", "export-missing", "preview-only"]);
    expect(r.checks.all_placements).toEqual({ state: "met", reasons: [] });
    expect(r.checks.orientations).toEqual({ state: "open", reasons: [] });
    expect(r.open_checks).toBe(3);
    expect(r.counts).toEqual({ required: null, selected: null, assembled: null, omitted: null, substituted: 1, rotation_changes: null, exports_other_attempts: null });
    expect(Object.keys(r.counts)).toEqual([...RECONCILIATION_COUNTS]);
    expect(JSON.stringify(s)).not.toMatch(/ORD-1|bogus/);
    expect(readSummaryV4(JSON.parse(JSON.stringify(s))).ok).toBe(true);
  });
  it("ages from the observed day with 14 days fresh, and does not carry the day", () => {
    const at = (d: string) => rec(sum4({ ok: true, value: value({ observed_on: d }) }));
    expect(at("2026-12-10")).toMatchObject({ age_days: 14, freshness: "current" });
    expect(at("2026-12-09")).toMatchObject({ age_days: 15, freshness: "stale" });
    const stale = at("2026-11-01");
    expect(stale.freshness).toBe("stale");
    expect(stale.open_checks).toBe(0);
    expect(JSON.stringify(stale)).not.toContain("2026-11-01");
    expect(rec(sum4({ ok: true, value: value({ observed_on: null }) }))).toMatchObject({ age_days: null, freshness: "unknown" });
  });
  it("counts the result's issues under reconciliation", () => {
    const s = sum4({ ok: true, value: value({ issues: [{ code: "entry-malformed", count: 2 }, { code: "zzz", count: 1 }] }) });
    expect(s.issues.find((i) => i.section === "reconciliation")).toEqual({ section: "reconciliation", code: "entry-malformed", count: 2 });
  });
  const gateOf = (g: string, state = "passed") => {
    const r = baseRecord() as any;
    r.prototype.evidence[g] = state;
    return { ok: true as const, value: r };
  };
  it("flags each passed gate whose check is open", () => {
    const pairs: [string, string][] = [
      ["selected_bom_match", "selected_bom"], ["final_assembly_report", "all_placements"], ["final_assembly_report", "matching_parts"],
      ["j4_four_contacts_and_two_anchors", "connector_confirmations"], ["j3_max_220C_10s_process", "process_confirmations"],
      ["manual_placement_approval", "human_disposition"],
    ];
    for (const [g, c] of pairs) {
      const withOpen = sum4({ ok: true, value: value({}, { [c]: open("omission") }) }, register, gateOf(g));
      expect(withOpen.conflicts).toContain("reconciliation-open-for-passed-gate");
      const allMet = sum4({ ok: true, value: value() }, register, gateOf(g));
      expect(allMet.conflicts).not.toContain("reconciliation-open-for-passed-gate");
      const pending = sum4({ ok: true, value: value({}, { [c]: open("omission") }) }, register, gateOf(g, "pending"));
      expect(pending.conflicts).not.toContain("reconciliation-open-for-passed-gate");
      expect(rec(withOpen).checks[c].state).toBe("open");
      expect((withOpen.prototype as any).gates[g]).toBe("passed");
    }
  });
  it("flags differing revisions only when both are labels", () => {
    expect(sum4({ ok: true, value: value({ revision: "A3" }) }).conflicts).toContain("reconciliation-revision-differs");
    expect(sum4({ ok: true, value: value({ revision: "A2" }) }).conflicts).not.toContain("reconciliation-revision-differs");
    expect(sum4({ ok: true, value: value({ revision: "free text" }) }).conflicts).not.toContain("reconciliation-revision-differs");
    expect(sum4({ ok: true, value: value({ revision: "A3" }) }, register, { ok: true, value: { prototype: {} } }).conflicts).not.toContain("reconciliation-revision-differs");
  });
  it("is refused by the earlier readers, and refuses theirs", () => {
    const s = JSON.parse(JSON.stringify(sum4({ ok: true, value: value() })));
    expect(readSummary(s)).toEqual({ ok: false, reason: "unsupported-version" });
    expect(readSummaryV2(s)).toEqual({ ok: false, reason: "unsupported-version" });
    expect(readSummaryV3(s)).toEqual({ ok: false, reason: "unsupported-version" });
    const v3 = JSON.parse(JSON.stringify(summarizeV3({ now: NOW, record, register })));
    expect(readSummaryV4(v3)).toEqual({ ok: false, reason: "unsupported-version" });
    expect(readSummaryV4(null)).toEqual({ ok: false, reason: "not-an-object" });
  });
  it("reads the exact shape only, after a round trip, within the bound", () => {
    const s = JSON.parse(JSON.stringify(sum4({ ok: true, value: value({}, { selected_bom: open("omission", "substitution") }) })));
    expect(readSummaryV4(s).ok).toBe(true);
    const bad = (f: (x: any) => void) => {
      const c = JSON.parse(JSON.stringify(s));
      f(c);
      return readSummaryV4(c);
    };
    expect(bad((c) => (c.extra = 1))).toEqual({ ok: false, reason: "invalid" });
    expect(bad((c) => (c.reconciliation.open_checks = 0)).ok).toBe(false);
    expect(bad((c) => (c.reconciliation.checks.selected_bom.reasons = ["substitution", "omission"])).ok).toBe(false);
    expect(bad((c) => (c.reconciliation.checks.local_package.reasons = ["omission"])).ok).toBe(false);
    expect(bad((c) => (c.reconciliation.counts.required = 10000)).ok).toBe(false);
    expect(bad((c) => (c.reconciliation.counts.extra = 1)).ok).toBe(false);
    expect(bad((c) => (c.conflicts = ["reconciliation-revision-differs", "order-package-differs-from-record"])).ok).toBe(false);
    expect(CONFLICTS_V4.length).toBe(11);
    expect(JSON.stringify(s).length).toBeLessThanOrEqual(MAX_SUMMARY_BYTES);
  });
});
