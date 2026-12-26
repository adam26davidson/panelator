import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { rehearsalText, runRehearsal, type Action, type ActionResult, type RehearsalInput, type RehearsalRecord } from "../src/rehearsal.ts";
import { RUNBOOK } from "../src/runbook-steps.ts";
import { mainCatalog, mainRegister } from "./helpers.ts";
import { pkg } from "./runbook-world.ts";

const STAGES = RUNBOOK.stages.map((s) => s.id);
const OPS = STAGES.filter((id) => id !== "release");
const ok = (facts: ActionResult["facts"] = {}): ActionResult => ({ outcome: "passed", codes: [], facts });
const GOOD = { evidence: "synthetic", holdings: { "backup-repository-key": 2, "account-access": 2, "rig-network-settings": 1 } };

function setup(over: Partial<RehearsalInput> = {}, acts: Record<string, Action> = {}) {
  const log: string[] = [];
  let n = 0;
  const actions: Record<string, Action> = {};
  const rollbacks: Record<string, () => void> = {};
  for (const id of OPS) {
    actions[id] = acts[id] ?? (() => { log.push(`run ${id}`); return ok(); });
    rollbacks[id] = () => { log.push(`back ${id}`); };
  }
  const input: RehearsalInput = {
    runbook: RUNBOOK, catalog: mainCatalog(), register: mainRegister(), statement: GOOD, rto_s: 14400, at: "2026-03-02T12:00:00Z",
    actions, rollbacks, clock: () => (n++) * 1000, ...over,
  };
  return { input, log, readings: () => n };
}
const run = async (o: Partial<RehearsalInput> = {}, a: Record<string, Action> = {}) => {
  const w = setup(o, a);
  const r = await runRehearsal(w.input);
  if (!r.ok) throw new Error(r.code);
  return { rec: r.record, log: w.log, readings: w.readings };
};

describe("spec 483 AC-9: refusals", () => {
  it("refuses a missing, unknown and operator-only action before any runs", async () => {
    const w = setup();
    delete w.input.actions["reconcile"];
    expect(await runRehearsal(w.input)).toMatchObject({ ok: false, code: "action-missing", subject: "reconcile" });
    const u = setup(); u.input.actions["nothing"] = () => ok();
    expect(await runRehearsal(u.input)).toMatchObject({ ok: false, code: "action-unknown" });
    const o = setup(); o.input.actions["release"] = () => ok();
    expect(await runRehearsal(o.input)).toMatchObject({ ok: false, code: "operator-only-action" });
    for (const x of [w, u, o]) { expect(x.log).toEqual([]); expect(x.readings()).toBe(0); }
  });
  it("refuses an invalid statement", async () => {
    const w = setup({ statement: { evidence: "stated", holdings: {} } });
    expect(await runRehearsal(w.input)).toMatchObject({ ok: false, code: "evidence-invalid" });
  });
});

describe("spec 483 AC-9, AC-10: a run", () => {
  it("runs in order, one at a time, and reads the clock twice per action", async () => {
    let busy = false;
    const acts: Record<string, Action> = {};
    const order: string[] = [];
    for (const id of OPS) acts[id] = async () => { expect(busy).toBe(false); busy = true; await Promise.resolve(); order.push(id); busy = false; return ok(); };
    const every = mainCatalog().datasets.filter((d) => d.treatment === "protect").map((d) => d.id);
    acts["restore-set"] = async () => { order.push("restore-set"); return ok({ restored: every, verified: every }); };
    const { rec, readings } = await run({}, acts);
    expect(order).toEqual(OPS);
    expect(readings()).toBe(OPS.length * 2);
    expect(rec.stages.map((s) => s.outcome)).toEqual([...OPS.map(() => "passed"), "operator-only"]);
    expect(rec.stages.every((s) => s.elapsed_s === 1 || s.id === "release")).toBe(true);
    expect(rec.outcome).toBe("completed-held");
    expect(rec.stopped_at).toBeNull();
    expect(rec.timing).toEqual({ total_s: 9, rto_s: 14400, met: true });
    expect(rec.gaps).toEqual([{ code: "operator-release-pending", count: 1 }, { code: "out-of-scope", count: 2 }]);
    expect(rec.format).toBe("panelator-recovery-rehearsal");
    expect(rec.evidence).toBe("synthetic");
    expect(Object.keys(rec)).toEqual(["format", "version", "evidence", "at", "runbook_version", "outcome", "stopped_at", "stages", "timing", "loss", "point", "coverage", "held", "holdings", "gaps"]);
  });
  it("says timing.met false past the target, and null for a stopped run", async () => {
    expect((await run({ rto_s: 5 })).rec.timing.met).toBe(false);
    const s = await run({}, { "restore-set": () => ({ outcome: "stopped", codes: ["x"], facts: {} }) });
    expect(s.rec.timing.met).toBeNull();
  });
  it("counts a thrown action as stopped with action-threw", async () => {
    const { rec } = await run({}, { "restore-set": () => { throw new Error("secret detail"); } });
    expect(rec.stages.find((s) => s.id === "restore-set")).toMatchObject({ outcome: "stopped", codes: ["action-threw"] });
    expect(JSON.stringify(rec)).not.toContain("secret detail");
  });
  it("replaces an invalid code", async () => {
    const { rec } = await run({}, { "restore-set": () => ({ outcome: "stopped", codes: ["/some/path", "fine-code"], facts: {} }) });
    expect(rec.stages.find((s) => s.id === "restore-set")!.codes).toEqual(["code-invalid", "fine-code"]);
  });
  const bad: Array<[string, unknown]> = [
    ["an unknown key", { other: 1 }], ["restored of another shape", { restored: "x" }], ["an unknown dataset", { restored: ["nope"] }],
    ["an excluded dataset", { restored: ["scheduler-run-records"] }], ["a loss row of another shape", { loss: [{ priority: 1 }] }],
    ["a point of another word", { point: "newest" }], ["hold as a number", { hold: 1 }], ["a negative count", { held_items: -1 }], ["a fractional count", { reissue_pending: 1.5 }],
    ["truth_unavailable as text", { truth_unavailable: "yes" }],
  ];
  for (const [name, facts] of bad) it(`stops a stage with facts-invalid for ${name}`, async () => {
    const { rec, log } = await run({}, { "restore-set": () => ok(facts as any) });
    const s = rec.stages.find((x) => x.id === "restore-set")!;
    expect(s.outcome).toBe("stopped");
    expect(s.codes).toContain("facts-invalid");
    expect(log).not.toContain("run restore-source");
  });
  it("stops after a stopped stage and rolls back in reverse order", async () => {
    const { rec, log } = await run({}, { "restore-source": () => ({ outcome: "stopped", codes: ["bad"], facts: {} }) });
    expect(rec.outcome).toBe("stopped");
    expect(rec.stopped_at).toBe("restore-source");
    expect(log.filter((l) => l.startsWith("run"))).toEqual(["run prepare-host", "run recover-access", "run open-repository", "run restore-set"]);
    expect(log.filter((l) => l.startsWith("back"))).toEqual(["back restore-source", "back restore-set", "back open-repository", "back recover-access", "back prepare-host"]);
    expect(rec.stages.map((s) => s.rolled_back)).toEqual([true, true, true, true, true, false, false, false, false, false]);
    expect(rec.stages.slice(5).map((s) => s.outcome)).toEqual(["not-reached", "not-reached", "not-reached", "not-reached", "operator-only"]);
    expect(rec.gaps.map((g) => g.code)).toContain("stage-stopped");
    expect(rec.gaps.map((g) => g.code)).not.toContain("operator-release-pending");
  });
  it("never runs the operator-only stage", async () => {
    const { log } = await run();
    expect(log.some((l) => l.includes("release"))).toBe(false);
  });
});

describe("spec 483 AC-10: the record's parts", () => {
  const catalog = mainCatalog();
  const all = catalog.datasets.filter((d) => d.treatment === "protect").map((d) => d.id);
  it("holds coverage, loss, point, held and gaps from the stages' facts", async () => {
    const loss = [{ priority: "critical", window_s: 100, rpo_s: 3600, met: true }];
    const { rec } = await run({ statement: { evidence: "synthetic", holdings: { "backup-repository-key": 0, "account-access": 1, "rig-network-settings": 1 } } }, {
      "restore-set": () => ok({ restored: all.slice(1), verified: all.slice(2), loss, point: "older" }),
      "layout-scheduler": () => ok({ hold: true }),
      reconcile: () => ok({ held_items: 3, truth_unavailable: true }),
      "reissue-secrets": () => ok({ reissue_pending: 4 }),
    });
    expect(rec.loss).toEqual(loss);
    expect(rec.point).toBe("older");
    expect(rec.coverage).toMatchObject({ "restored-verified": all.length - 2, "restored-unverified": 1, "planned-not-in-point": 1, "out-of-scope": 2 });
    expect(rec.held).toEqual({ hold: true, items: 3 });
    expect(rec.holdings.map((h) => h.state)).toEqual(["missing", "short", "test"]);
    expect(rec.gaps).toEqual([
      { code: "external-truth-unavailable", count: 1 }, { code: "key-missing", count: 1 }, { code: "operator-release-pending", count: 1 },
      { code: "out-of-scope", count: 2 }, { code: "planned-not-in-point", count: 1 }, { code: "point-fallback", count: 1 }, { code: "reissue-pending", count: 4 },
    ]);
  });
  it("has null coverage when restore-set did not pass", async () => {
    const { rec } = await run({}, { "restore-set": () => ({ outcome: "stopped", codes: [], facts: {} }) });
    expect(rec.coverage).toBeNull();
    expect(rec.point).toBeNull();
    expect(rec.loss).toEqual([]);
  });
  it("gives one line of JSON of at most 8192 bytes", async () => {
    const { rec } = await run();
    const t = rehearsalText(rec);
    expect(t).not.toContain("\n");
    expect(JSON.parse(t)).toEqual(rec);
    expect(t.length).toBeLessThanOrEqual(8192);
    expect(() => rehearsalText({ ...rec, loss: Array.from({ length: 400 }, () => ({ priority: "critical", window_s: 1, rpo_s: 1, met: true })) } as RehearsalRecord)).toThrow();
  });
});

describe("spec 483 AC-9: the source", () => {
  it("imports only ./ modules", () => {
    const t = readFileSync(join(pkg, "src", "rehearsal.ts"), "utf8");
    const mods = [...t.matchAll(/(?:from|import)\s+["']([^"']+)["']/g)].map((m) => m[1]!);
    expect(mods.length).toBeGreaterThan(0);
    for (const m of mods) expect(m.startsWith("./"), m).toBe(true);
    expect(/node:/.test(t)).toBe(false);
  });
});
