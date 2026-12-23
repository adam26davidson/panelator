import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { step } from "../src/chain/driver.ts";
import { writeClaim, type Claim, type ReviewRecord } from "../src/state/claims.ts";
import { REPAIR_MAX_ERRORS, REPAIR_MAX_TURNS, repairPrompt, reviewRepairPrompt } from "../src/runner/repair-prompt.ts";
import type { StageRun } from "../src/adapters/types.ts";
import { at, commitIn, events, plan, scriptedAdapter, setup, type Scripted } from "./helpers/driver-harness.ts";

// Spec 407: `carried` filled where no record was handed, and an invalid review result repaired in its own session.
const E = (criterion: string, judged: string = "met", evidence: string[] = ["a.txt:1"], carried?: boolean) => ({ criterion, judged, evidence, ...(carried === undefined ? {} : { carried }) });
const res = (criteria: unknown, extra: Record<string, unknown> = {}) => ({ verdict: "approve", findings_on_pr: [], declined_to_judge: [], criteria, ...extra });
const finding = { what: "w", where: "x", evidence: "e", noticed_how: "n" };
const bad = () => res([E("AC-1", "partly", ["a.txt:1"], false)]);
const valid = (extra: Record<string, unknown> = {}) => res([E("AC-1", "met", ["a.txt:1"], false)], extra);

async function world(review: Scripted[], opts: { lost?: boolean; limited?: boolean; record?: boolean } = {}) {
  const runs: StageRun[] = [];
  let reviewed = "";
  const w = await setup((sha) => ({ review }), undefined, (_p, wt) => { reviewed = commitIn(wt, { "work.txt": "1\n" }, "first"); commitIn(wt, { "work.txt": "2\n" }, "fix"); });
  const base = w.adapter as ReturnType<typeof scriptedAdapter>;
  const emptyEvents = join(w.pair.root, "empty.jsonl");
  writeFileSync(emptyEvents, "");
  const lostRuns = new Set<string>();
  const adapter = {
    ...base,
    buildCommand(run: StageRun) {
      runs.push(run);
      const cmd = base.buildCommand(run);
      if (run.resume && opts.lost) { lostRuns.add(run.runId); return { ...cmd, argv: [process.execPath, cmd.argv[1]!, emptyEvents, run.resultPath, "1", "0"] }; }
      if (run.resume && opts.limited) { lostRuns.add(run.runId); return { ...cmd, argv: [process.execPath, cmd.argv[1]!, events, run.resultPath, "1", "0"] }; }
      return cmd;
    },
    judge: (e: unknown[], exit: number | null, t: boolean) => opts.limited && exit === 1 ? { outcome: "failed" as const, reason: "You've hit your session limit", apiErrorStatus: 429, finalText: null } : base.judge(e, exit, t),
  };
  w.deps.adapterFor = () => adapter as never;
  const logs: Record<string, unknown>[] = [];
  w.deps.log = (r) => { logs.push(r); };
  const record: ReviewRecord = { pr: 9, head_sha: reviewed, profile: "backend", run_id: "7-review-earlier", verdict: "changes_requested",
    findings_on_pr: [{ criterion: "AC-2", file: "work.txt", line: 1, scenario: "s" }],
    criteria: [{ criterion: "AC-1", judged: "met", evidence: ["a.txt:1"], carried: false }, { criterion: "AC-2", judged: "not_met", evidence: ["work.txt:1"], carried: false }] };
  const claim = (state: object = {}): Claim => at(w.claim, { stage: "review", plan: plan as never, pr: { number: 9, head_sha: w.sha }, ...state }, opts.record ? { review_record: record } : {});
  const run = async (c: Claim) => { await writeClaim(w.paths, c); return step(w.deps, c); };
  const dirs = () => readdirSync(w.paths.runs).sort();
  const out = (id: string) => JSON.parse(readFileSync(join(w.paths.runs, id, "outcome.json"), "utf8"));
  const usage = (id: string) => JSON.parse(readFileSync(join(w.paths.usage, `${id}.json`), "utf8"));
  const queue = () => (existsSync(w.paths.findingsQueue) ? readFileSync(w.paths.findingsQueue, "utf8").trim().split("\n").filter(Boolean) : []);
  return { ...w, runs, logs, claim, run, dirs, out, usage, queue, adapter };
}

describe("spec 407 AC-1: the issue's case", () => {
  it("accepts a first review lacking carried on every entry with one run and no repair", async () => {
    const w = await world([res([E("AC-1"), E("AC-2")])]);
    const r = await w.run(w.claim());
    expect(w.runs).toHaveLength(1);
    expect(w.dirs().filter((d) => d.endsWith("-repair"))).toEqual([]);
    expect(r.claim.state.attempt).toBe(1);
    expect(r.claim.state.stage).not.toBe("review");
    expect(w.logs.some((l) => l.kind === "review-carried-filled")).toBe(true);
  });
});

describe("spec 407 AC-2, AC-4, AC-6: the repair turn", () => {
  it("resumes the refused run's session, counts no failure and queues findings once", async () => {
    const w = await world([{ ...bad(), findings: [finding] }, valid({ findings: [finding] })]);
    const r = await w.run(w.claim());
    expect(w.runs).toHaveLength(2);
    const [first, second] = w.runs as [StageRun, StageRun];
    expect(second.resume?.sessionId).toBe(first.sessionId);
    expect(second.runId).toBe(`${first.runId}-repair`);
    expect(second.bounds.max_turns).toBe(REPAIR_MAX_TURNS);
    expect(second.model).toBe(first.model);
    expect(second.prompt).toContain("Your result failed validation:");
    expect(second.prompt).toContain(join(w.paths.runs, second.runId, "result.json"));
    expect(r.claim.state.history.join("\n")).not.toContain("review attempt 1 failed");
    expect(r.claim.state.attempt).toBe(1);
    expect(r.claim.state.rescues).toBe(0);
    expect(r.claim.state.stage).not.toBe("review");
    expect(w.out(first.runId)).toMatchObject({ outcome: "failed", reason: "result: invalid" });
    expect(w.out(first.runId).resultErrors.length).toBeGreaterThan(0);
    expect(w.usage(first.runId)).toMatchObject({ stage: "review", attempt: 1 });
    expect(w.usage(second.runId)).toMatchObject({ stage: "review", attempt: 1 });
    expect(w.queue()).toHaveLength(1);
    expect(w.logs).toContainEqual({ kind: "review-repair", issue: 7, run_id: first.runId, errors: w.out(first.runId).resultErrors.length });
  });

  it("re-review: nothing is filled, the repair runs, and a forbidden carry is refused as spec 228 AC-7 refuses it", async () => {
    const lacking = res([E("AC-1", "met", ["a.txt:1"]), E("AC-2", "not_met", ["work.txt:1"])]);
    const forbidden = res([E("AC-1", "met", ["a.txt:1"], true), E("AC-2", "not_met", ["work.txt:1"], true)]);
    const w = await world([lacking, forbidden], { record: true });
    const r = await w.run(w.claim());
    expect(w.runs).toHaveLength(2);
    expect(w.runs[1]!.runId).toMatch(/-repair$/);
    expect(w.logs.some((l) => l.kind === "review-carried-filled")).toBe(false);
    expect(r.claim.review_record).toBeUndefined();
    expect(JSON.stringify(r.claim.state.history)).toContain("review: re-review carries AC-2");
  });
});

describe("spec 407 AC-5: a repair that returns no valid result", () => {
  it("fails the attempt, runs attempt 2 fresh, and gives it a repair turn of its own", async () => {
    const w = await world([bad(), bad(), valid()]);
    let c = (await w.run(w.claim())).claim;
    expect(c.state.history.join("\n")).toContain("review attempt 1 failed: result: invalid");
    expect(w.runs).toHaveLength(2);
    c = (await w.run(c)).claim;
    expect(c.state.attempt).toBe(2);
    expect(w.runs[2]!.resume).toBeUndefined();
    expect(w.runs[2]!.attempt).toBe(2);
    expect(w.runs).toHaveLength(3);
  });

  it("gives attempt 2 its own repair turn", async () => {
    const w = await world([bad(), bad(), bad(), valid()]);
    let c = (await w.run(w.claim())).claim;
    c = (await w.run(c)).claim;
    expect(w.runs).toHaveLength(4);
    expect(w.runs[3]!.runId).toBe(`${w.runs[2]!.runId}-repair`);
    expect(c.state.attempt).toBe(2);
    expect(c.state.stage).not.toBe("review");
  });

  it("four invalid results in a row reach the rescue as two failures do today", async () => {
    const w = await world([bad(), bad(), bad(), bad(), valid()]);
    let c = (await w.run(w.claim())).claim;
    c = (await w.run(c)).claim;
    expect(w.runs).toHaveLength(4);
    expect(c.state.history.join("\n")).toContain("review attempt 2 failed: result: invalid");
    expect(c.state.rescueRun || c.state.rescues > 0 || c.state.stage !== "review").toBe(true);
  });

  it("starts no fresh run after a lost repair session and goes to attempt 2", async () => {
    const w = await world([bad(), valid()], { lost: true });
    const r = await w.run(w.claim());
    expect(w.dirs().filter((d) => d.endsWith("-repair-fresh"))).toEqual([]);
    expect(w.logs.filter((l) => l.kind === "review-repair-lost")).toHaveLength(1);
    expect(r.claim.state.history.join("\n")).toContain("review attempt 1 failed: result: invalid");
    expect(r.claim.state.attempt).toBe(2);
  });

  it("postpones on a rate-limited repair turn and counts no failure", async () => {
    const w = await world([bad(), valid()], { limited: true });
    const r = await w.run(w.claim());
    expect(w.runs).toHaveLength(2);
    expect(r.claim.state.attempt).toBe(1);
    expect(r.claim.state.history.join("\n")).not.toContain("review attempt");
  });

  it("is not held by the priority admission once the review has started", async () => {
    let held = false;
    const w = await world([bad(), valid()]);
    const base = w.adapter;
    w.deps.adapterFor = () => ({ ...base, buildCommand: (run: StageRun) => { held = true; return base.buildCommand(run); } }) as never;
    w.deps.priority = { mustHold: () => (held ? "stopper" : null), beginLaunch: () => ({ started() {}, notStarted() {} }), childExited() {}, stoppersFor: () => [], markReady() {}, markNotReady() {}, settleNotStarted() {} } as never;
    const r = await w.run(w.claim());
    expect(w.runs).toHaveLength(2);
    expect(r.claim.state.history.join("\n")).not.toContain("review attempt 1 failed");
  });
});

describe("spec 407 AC-3: the repair prompts", () => {
  const errors = Array.from({ length: 45 }, (_, i) => `/criteria/${i} must have required property carried`);
  it("holds the errors, the overflow line, the path and the four statements", () => {
    const p = reviewRepairPrompt(errors, "/runs/x-repair/result.json");
    expect(p).toContain("- /criteria/0 must have required property carried");
    expect(p).toContain(`- /criteria/${REPAIR_MAX_ERRORS - 1} `);
    expect(p).not.toContain(`- /criteria/${REPAIR_MAX_ERRORS} `);
    expect(p).toContain("- and 5 more");
    expect(p).toContain("/runs/x-repair/result.json");
    expect(p).toContain("review result object the stage prompt describes");
    expect(p).toContain("`conversation` or `decision`");
    expect(p).toContain("additional property");
    expect(p).toContain("as your final message");
    expect(p).toContain("Read nothing again and investigate nothing further");
    expect(p).toContain("Keep the verdict, every finding and every judgement as they are, and change only what these errors name");
    expect(reviewRepairPrompt(errors.slice(0, 2), "/p")).not.toContain("more");
  });
  it("leaves the standing agents' prompt as it was", () => {
    expect(repairPrompt(["a", "b"])).toBe("Your result failed validation:\n- a\n- b\n\nDo not investigate further and call no tools. Return the complete corrected result JSON as your final message, every decision included, changing only what these errors name. Keep your decisions as they are.");
  });
});
