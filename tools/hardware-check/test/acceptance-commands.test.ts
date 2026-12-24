import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stringify } from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import { readSummaryV5, summarizeV5 } from "../src/evidence-summary.ts";
import { FAILURE_MESSAGE, runAcceptanceSummary, USAGE_MESSAGE } from "../src/acceptance-summary.ts";
import { FAILURE_MESSAGE as REPORT_FAILURE, LAST_LINE, renderReadinessReport, runReadinessReport, USAGE_MESSAGE as REPORT_USAGE } from "../src/readiness-report.ts";
import { INSIDE_MESSAGE, repositoryRoot, type CommandIo } from "../src/register-summary.ts";
import { World } from "./fixtures/reconciliation.ts";
import { canaryNamedDir, emptyDir, removeMade, safeCanary, REGISTER_CANARIES as CAN } from "./fixtures/registers.ts";
import { allMet, assign, NOW, passAll, result, sum5, unit, unitsRegister } from "./fixtures/units.ts";

afterEach(removeMade);

type Run = (argv: string[], io: CommandIo) => number;
const exec = (fn: Run, argv: string[], now: () => Date = () => NOW) => {
  const out: string[] = [];
  const err: string[] = [];
  const code = fn(argv, { out: (t) => out.push(t), err: (t) => err.push(t), now });
  return { code, out: out.join(""), err: err.join("") };
};
const summary = (argv: string[], now?: () => Date) => exec(runAcceptanceSummary, argv, now);
const report = (argv: string[], now?: () => Date) => exec(runReadinessReport, argv, now);
const flags = (dir: string, zone = "UTC", hour = "9") => ["--register", dir, "--zone", zone, "--hour", hour];

function world(): { w: World; argv: string[] } {
  const w = new World(7);
  w.full();
  const reg = w.reg as any;
  reg.units = [unit("a"), unit("b", "bare")];
  reg.unit_log = [...passAll("a"), assign("a", "rig", "2026-12-16", ["devkit", "panel"])];
  reg.acceptances = [];
  reg.receipts.push({ attempt: "try-1", boards: 2, observed: "2026-12-12" });
  writeFileSync(join(w.regDir, "register.yaml"), stringify(w.reg));
  return { w, argv: [...flags(w.regDir), "--requirements", w.fx.reqPath] };
}

const CHECK_LINE = (c: string, p: number, f = 0, d = 0, u = 0, un = 0, k = 0) => `${c}: ${p} passed, ${f} failed, ${d} deferred, ${u} untested, ${un} unavailable, ${k} unknown`;
const CHECKS = ["inspection", "fit", "polarity", "power_up", "electrical", "firmware", "optical"];
const GATES = [
  "receipt_counted", "units_identified", "assembled_unit_passes_every_check", "human_acceptance_recorded", "acceptance_covers_evidence",
  "unit_records_consistent", "earlier_gates_passed", "supplier_checks_met", "no_open_action",
];

describe("AC-16 the report", () => {
  it("prints the lines of the all-met fixture to the letter", () => {
    const { reg, opts } = allMet();
    expect(renderReadinessReport(sum5(reg, opts))).toEqual([
      "Repeat-order readiness: revision A2",
      "units: 5 fabricated, 2 assembled, 5 received, 5 identified, 1 on the rig",
      ...CHECKS.map((c) => CHECK_LINE(c, 2)),
      "acceptance: accepted by the maintainer",
      ...GATES.map((g) => `${g}: met`),
      "conflicts: none",
      "result: every recorded gate is met",
      "This report orders nothing and qualifies nothing; a repeat order is the maintainer's decision.",
    ]);
  });
  it("prints the first case of AC-7 to the letter", () => {
    const reg = unitsRegister();
    reg.units.push(unit("a"));
    reg.unit_log.push(...passAll("a").filter((e: any) => e.check !== "optical"), result("a", "optical", "passed", "2026-12-16", { power: "usb", peripherals: ["devkit"] }));
    const open = new Set(["assembled_unit_passes_every_check", "human_acceptance_recorded", "acceptance_covers_evidence", "earlier_gates_passed"]);
    expect(renderReadinessReport(sum5(reg))).toEqual([
      "Repeat-order readiness: revision A2",
      "units: 5 fabricated, 2 assembled, 5 received, 1 identified, 0 on the rig",
      ...CHECKS.map((c) => (c === "optical" ? CHECK_LINE(c, 0, 0, 0, 0, 1) : CHECK_LINE(c, 1))),
      "acceptance: not recorded",
      ...GATES.map((g) => `${g}: ${open.has(g) ? "open" : "met"}`),
      "conflicts: none",
      "result: 4 of 9 gates open",
      LAST_LINE,
    ]);
  });
  it("prints a missing register with every unknown and every gate open", () => {
    const s = summarizeV5({ now: NOW, register: { ok: false, reason: "source-missing" }, acceptance: { ok: false, reason: "source-missing" } });
    expect(renderReadinessReport(s)).toEqual([
      "Repeat-order readiness: revision unknown",
      "units: unknown fabricated, unknown assembled, unknown received, unknown identified, unknown on the rig",
      ...CHECKS.map((c) => `${c}: unknown passed, unknown failed, unknown deferred, unknown untested, unknown unavailable, unknown unknown`),
      "acceptance: unknown",
      ...GATES.map((g) => `${g}: open`),
      "conflicts: none",
      "result: 9 of 9 gates open",
      LAST_LINE,
    ]);
  });
  it("keeps the units numbers of the units section when current is null, and lists this spec's conflicts", () => {
    const { reg, opts } = allMet();
    reg.units.push(unit("f", "bare"));
    const lines = renderReadinessReport(sum5(reg, { ...opts, acceptance: { ok: true, value: { revision: "A2", other_attempts: 0, current: null, issues: [] } } }));
    expect(lines[1]).toBe("units: 5 fabricated, 2 assembled, 5 received, unknown identified, unknown on the rig");
    expect(lines[2]).toBe(CHECK_LINE("inspection", 0).replace(/\d+/g, "unknown").replace(/unknown (passed)/, "unknown $1"));
    const more = renderReadinessReport(sum5(reg, opts));
    expect(more).toContain("conflicts: acceptance-units-exceed-counts");
    expect(more).toContain("result: 2 of 9 gates open");
  });
});

describe("AC-15 the commands", () => {
  it("acceptance-summary writes one line of version 5 JSON and returns 0", () => {
    const { argv } = world();
    const r = summary(argv);
    expect(r.code).toBe(0);
    expect(r.err).toBe("");
    expect(r.out.endsWith("\n")).toBe(true);
    expect(r.out.slice(0, -1)).not.toContain("\n");
    const parsed = JSON.parse(r.out);
    expect(readSummaryV5(parsed).ok).toBe(true);
    expect(parsed.acceptance.current).toMatchObject({ registered: 2, assembled: 1, bare: 1, passing_units: 1 });
    expect(parsed.units.installed).toBe(1);
  });
  it("returns 0 and says so for a register that cannot be read", () => {
    const unreadable = emptyDir();
    mkdirSync(join(unreadable, "register.yaml"));
    for (const [dir, reason] of [[emptyDir(), "source-missing"], [unreadable, "source-unreadable"]] as const) {
      const r = summary(flags(dir));
      expect(r.code).toBe(0);
      expect(JSON.parse(r.out).acceptance).toEqual({ status: "unavailable", reason });
    }
  });
  it("readiness-report writes the lines and returns 1 while a gate is open", () => {
    const { argv } = world();
    const r = report(argv);
    const lines = r.out.split("\n");
    expect(r.code).toBe(1);
    expect(r.err).toBe("");
    expect(lines.at(-1)).toBe("");
    expect(lines.at(-2)).toBe(LAST_LINE);
    expect(lines[0]).toBe("Repeat-order readiness: revision A2");
    expect(r.out).toContain("human_acceptance_recorded: open");
    const missing = report(flags(emptyDir()));
    expect(missing.code).toBe(1);
    expect(missing.out).toContain("result: 9 of 9 gates open");
  });
  it("returns 2 with one fixed message for bad arguments", () => {
    const d = emptyDir();
    const bad = [
      [], ["--register", d], ["--register", d, "--zone", "UTC"], [...flags(d), "--extra", "x"], [...flags(d), "--hour", "9"],
      [...flags(d), "--requirements"], flags(d, "UTC", "9x"), flags(d, "UTC", "24"), flags(d, "Nowhere/Fictional", "9"),
    ];
    for (const argv of bad) {
      for (const [r, msg] of [[summary(argv), USAGE_MESSAGE], [report(argv), REPORT_USAGE]] as const) {
        expect(r.code, JSON.stringify(argv)).toBe(2);
        expect(r.out).toBe("");
        expect(r.err).toBe(`${msg}\n`);
      }
    }
  });
  it("refuses a register directory inside its own repository, also through a link", () => {
    const root = repositoryRoot();
    for (const f of [summary, report]) {
      for (const dir of [root, join(root, "hardware")]) expect(f(flags(dir))).toEqual({ code: 2, out: "", err: `${INSIDE_MESSAGE}\n` });
      const link = join(emptyDir(), "link");
      symlinkSync(join(root, "hardware"), link);
      expect(f(flags(link)).code).toBe(2);
    }
  });
  it("returns 1 with a fixed message for another failure", () => {
    const d = emptyDir();
    const boom = () => {
      throw new Error(`boom ${d}`);
    };
    expect(summary(flags(d), boom)).toEqual({ code: 1, out: "", err: `${FAILURE_MESSAGE}\n` });
    expect(report(flags(d), boom)).toEqual({ code: 1, out: "", err: `${REPORT_FAILURE}\n` });
  });
  it("holds no canary or path in either stream, for a canary as each path", () => {
    const reg: any = unitsRegister();
    reg.units = [{ id: CAN[0], attempt: "try-1", kind: "assembled", serial: CAN[1] }];
    reg.unit_log = [{ unit: CAN[0], event: "result", check: "fit", state: "passed", source: "maintainer", power: CAN[2], observed: "2026-12-15", note: CAN[3] }];
    reg.acceptances = [{ attempt: "try-1", decision: CAN[4], by: CAN[5], observed: "2026-12-15", units: [CAN[0]] }];
    const named = [canaryNamedDir(reg), canaryNamedDir("a: [unclosed"), canaryNamedDir("unreadable"), canaryNamedDir("missing")];
    const runs = named.flatMap((d) => [summary(flags(d)), report(flags(d))]);
    runs.push(summary(["--register", named[3]!, "--zone", safeCanary(CAN[0]!), "--hour", "9"]), report(["--register", named[3]!, "--zone", safeCanary(CAN[0]!), "--hour", "9"]));
    // A canary as each --requirements path: a missing file and a malformed one (spec 429 AC-15's test).
    const reqDir = emptyDir();
    const reqs = [join(reqDir, safeCanary(CAN[0]!)), join(reqDir, `${safeCanary(CAN[1]!)}.yaml`)];
    writeFileSync(reqs[1]!, `schema: ${safeCanary(CAN[2]!)}\n`);
    for (const q of reqs) {
      for (const d of [emptyDir(), named[0]!]) runs.push(summary([...flags(d), "--requirements", q]), report([...flags(d), "--requirements", q]));
    }
    expect(runs).toHaveLength(18);
    for (const r of runs) {
      const text = r.out + r.err;
      for (const c of CAN) {
        expect(text).not.toContain(c);
        expect(text).not.toContain(safeCanary(c));
      }
      expect(text).not.toContain("panelator-test-hwcheck");
      expect(text).not.toContain(reqDir);
    }
    // Every run with a requirements path still wrote its summary or its report, so the path was read.
    for (const r of runs.slice(10)) expect(r.out).not.toBe("");
    expect(JSON.parse(runs[10]!.out).version).toBe(5);
    expect(JSON.parse(runs[0]!.out).version).toBe(5);
  });
});
