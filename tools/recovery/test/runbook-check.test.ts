import { describe, expect, it } from "vitest";
import { checkRunbook, holdingGaps, recoveryCoverage, type RunbookProblem } from "../src/runbook.ts";
import { RUNBOOK } from "../src/runbook-steps.ts";
import { mainCatalog, mainRegister } from "./helpers.ts";
import { clone, mainOptions } from "./runbook-world.ts";

const run = (rb: any = RUNBOOK, cat: any = mainCatalog(), reg: any = mainRegister(), opt: any = mainOptions()): string[] =>
  checkRunbook(rb, cat, reg, opt).map((p: RunbookProblem) => `${p.code} ${p.subject}`);
const stage = (rb: any, id: string) => rb.stages.find((s: any) => s.id === id);

describe("spec 483 AC-3: checkRunbook", () => {
  it("finds nothing in the files on the branch", () => { expect(run()).toEqual([]); });
  it("dataset-unplaced", () => { const r = clone(RUNBOOK); stage(r, "layout-scheduler").places.pop(); expect(run(r)).toEqual(["dataset-unplaced scheduler-approvals"]); });
  it("dataset-twice", () => { const r = clone(RUNBOOK); stage(r, "restore-evidence").places.push("hil-last-good"); expect(run(r)).toEqual(["dataset-twice hil-last-good"]); });
  it("dataset-unknown", () => { const r = clone(RUNBOOK); stage(r, "restore-evidence").places.push("nothing-here"); expect(run(r)).toEqual(["dataset-unknown nothing-here"]); });
  it("dataset-not-protected", () => { const r = clone(RUNBOOK); stage(r, "restore-evidence").places.push("git-working-tree"); expect(run(r)).toEqual(["dataset-not-protected git-working-tree"]); });
  it("dataset-wrong-stage", () => {
    const r = clone(RUNBOOK);
    stage(r, "layout-scheduler").places = stage(r, "layout-scheduler").places.filter((x: string) => x !== "scheduler-events");
    stage(r, "restore-evidence").places.push("scheduler-events");
    expect(run(r)).toEqual(["dataset-wrong-stage scheduler-events"]);
    const q = clone(RUNBOOK);
    stage(q, "restore-source").places = ["git-repository"];
    stage(q, "restore-evidence").places.push("github-hosting-metadata");
    expect(run(q)).toEqual(["dataset-wrong-stage github-hosting-metadata"]);
  });
  it("class-unnamed", () => { const r = clone(RUNBOOK); stage(r, "recover-access").needs = stage(r, "recover-access").needs.filter((n: string) => n !== "holding-account-access"); expect(run(r)).toEqual(["class-unnamed account-access"]); });
  it("class-unknown", () => { const r = clone(RUNBOOK); r.prerequisites.find((p: any) => p.kind === "holding")!.class = "other-class"; expect(run(r)).toContain("class-unknown other-class"); });
  it("preflight-untopiced", () => { const r = clone(RUNBOOK); r.activation.topics[0].preflight = []; expect(run(r)).toEqual(["preflight-untopiced account-and-region"]); });
  it("preflight-twice", () => { const r = clone(RUNBOOK); r.activation.topics[1].preflight.push("account-and-region"); expect(run(r)).toEqual(["preflight-twice account-and-region"]); });
  it("preflight-unknown", () => { const r = clone(RUNBOOK); r.activation.topics[1].preflight.push("made-up"); expect(run(r)).toEqual(["preflight-unknown made-up"]); });
  it("need-unknown", () => { const r = clone(RUNBOOK); stage(r, "prepare-host").needs.push("tool-gone"); expect(run(r)).toEqual(["need-unknown prepare-host.tool-gone"]); });
  it("id-invalid", () => { const r = clone(RUNBOOK); r.activation.acts[0].id = "Bad Id"; expect(run(r)).toEqual(["id-invalid acts.Bad Id"]); });
  it("id-twice", () => { const r = clone(RUNBOOK); stage(r, "prepare-host").steps[1].id = stage(r, "prepare-host").steps[0].id; expect(run(r)).toEqual(["id-twice prepare-host.steps.prepare-1"]); });
  it("sorts its list", () => {
    const r = clone(RUNBOOK);
    stage(r, "prepare-host").needs.push("zz");
    r.activation.topics[1].preflight.push("aa-unknown");
    const out = run(r);
    expect(out).toEqual([...out].sort());
  });
});

describe("spec 483 AC-6: recoveryCoverage", () => {
  const cat = mainCatalog();
  it("gives one row per dataset in catalog order, with the closed classes", () => {
    const rows = recoveryCoverage(cat, [], []);
    expect(rows.map((r) => r.id)).toEqual(cat.datasets.map((d) => d.id));
    const by = (id: string) => rows.find((r) => r.id === id)!.class;
    expect(by("scheduler-events")).toBe("planned-not-in-point");
    expect(by("scheduler-events-index")).toBe("rebuilt");
    expect(by("scheduler-run-records")).toBe("disposable");
    expect(by("scheduler-app-token")).toBe("reissued");
    expect(by("credential-store")).toBe("independent-recovery");
    expect(by("agent-sessions")).toBe("out-of-scope");
  });
  it("separates restored and verified", () => {
    const rows = recoveryCoverage(cat, ["scheduler-events", "hil-last-good"], ["scheduler-events"]);
    expect(rows.find((r) => r.id === "scheduler-events")!.class).toBe("restored-verified");
    expect(rows.find((r) => r.id === "hil-last-good")!.class).toBe("restored-unverified");
  });
  it("throws for an unknown id and for an excluded dataset", () => {
    expect(() => recoveryCoverage(cat, ["nope"], [])).toThrow();
    expect(() => recoveryCoverage(cat, ["scheduler-run-records"], [])).toThrow();
    expect(() => recoveryCoverage(cat, [], ["scheduler-run-records"])).toThrow();
  });
});

describe("spec 483 AC-7: holdingGaps", () => {
  const reg = mainRegister();
  const rows = (s: unknown) => { const r = holdingGaps(reg, s); if (!r.ok) throw new Error(r.code); return r.rows; };
  it("is unknown without a statement", () => {
    const r = rows(null);
    expect(r.map((x) => x.class)).toEqual(["backup-repository-key", "account-access", "rig-network-settings"]);
    expect(r.map((x) => x.state)).toEqual(["unknown", "unknown", "unknown"]);
    expect(r.map((x) => x.required)).toEqual([2, 2, 1]);
  });
  it("gives missing, short, test and unknown", () => {
    const r = rows({ evidence: "synthetic", holdings: { "backup-repository-key": 0, "account-access": 1, "rig-network-settings": 1 } });
    expect(r.map((x) => x.state)).toEqual(["missing", "short", "test"]);
    expect(rows({ evidence: "synthetic", holdings: { "rig-network-settings": 3 } }).map((x) => x.state)).toEqual(["unknown", "unknown", "test"]);
  });
  it("refuses with a code and no row", () => {
    const code = (s: unknown) => { const r = holdingGaps(reg, s); return r.ok ? "ok" : r.code; };
    expect(code({ evidence: "stated", holdings: {} })).toBe("evidence-invalid");
    expect(code({ evidence: "synthetic", holdings: { nothing: 1 } })).toBe("class-unknown");
    expect(code({ evidence: "synthetic", holdings: { "account-access": -1 } })).toBe("count-invalid");
    expect(code({ evidence: "synthetic", holdings: { "account-access": 1.5 } })).toBe("count-invalid");
  });
});
