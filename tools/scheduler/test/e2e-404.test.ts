import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { StageRun } from "../src/adapters/types.ts";
import type { BlockedRecord } from "../src/state/blocked.ts";
import { listClaims } from "../src/state/claims.ts";
import { chainWorld, type ChainWorld } from "./helpers/e2e-routes.ts";
import { git } from "./helpers/repo-pair.ts";
import { repoFiles, PLAN, APPROVE, agents, serviceRecords } from "./helpers/e2e-chain.ts";


// Spec 404 AC-8: an issue-track chain at verify whose PR's `test` check failed, with main red or green.
describe("end to end: an implementation PR whose check also fails on main waits for main (spec 404)", () => {
  const FAILED = { status: "completed", conclusion: "failure" };
  const GREEN = { status: "completed", conclusion: "success" };
  const blockedRecord = (w: ChainWorld): BlockedRecord | null => (existsSync(join(w.paths.blocked, "7.json")) ? JSON.parse(readFileSync(join(w.paths.blocked, "7.json"), "utf8")) : null);
  const queued = (w: ChainWorld) => (existsSync(w.paths.findingsQueue) ? readFileSync(w.paths.findingsQueue, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  const mainSha = (w: ChainWorld) => git(w.pair.origin, "rev-parse", "main").trim();
  
  const world = async (opts: { labels?: string[]; fix?: unknown[]; review?: unknown[] } = {}) => {
    let w!: ChainWorld;
    const a = agents(() => w);
    const state = { bad: "" };
    const implement = a.implement(9);
    w = await chainWorld({
      files: repoFiles(), labels: opts.labels,
      results: { plan: [PLAN], implement: [(run: StageRun) => { const r = implement(run); state.bad = r.head_sha; return r; }], review: opts.review ?? [APPROVE], fix: opts.fix ?? [a.fix({ "a.txt": "fixed\n" })] },
    });
    return { w, state };
  };

  it("(a) main red, not labelled: blocks with no fix, one finding; resumes when main is green and reaches review", async () => {
    const { w, state } = await world();
    w.setChecks(() => FAILED);
    await w.tick();
    // Spec 424 AC-4: the first failure of the head is re-run and waited for; the second, still red on main, blocks.
    expect(blockedRecord(w)).toBeNull();
    expect(w.rerunFailedJobs).toHaveLength(1);
    await w.tick();
    expect(w.adapter.ran).toEqual(["plan", "implement"]);
    expect(await listClaims(w.paths)).toEqual([]);
    expect(blockedRecord(w)).toMatchObject({ issue: 7, condition: { kind: "main_green", check: "test" } });
    expect(JSON.parse(readFileSync(join(w.paths.escalations, "7.json"), "utf8"))).toMatchObject({ blocks: 1 });
    expect(blockedRecord(w)!.state.fixes).toBe(0);
    expect(queued(w)).toHaveLength(1);
    expect(queued(w)[0].finding.what).toBe("required check test fails on origin/main and on an implementation PR");

    const bad = state.bad;
    w.moveMain({ "fix.txt": "main is fixed\n" });
    w.setChecks((sha) => (sha === bad ? FAILED : GREEN));
    await w.tick();
    expect(w.adapter.ran).toEqual(["plan", "implement", "review"]);
    expect(blockedRecord(w)).toBeNull();
    expect(w.mergeRequests).toEqual([9]);
  }, 120_000);

  it("(b) main red, labelled stops-pipeline: the fix runs and main's check runs are not requested", async () => {
    const { w, state } = await world({ labels: ["validated", "class:product", "stops-pipeline"] });
    const main = mainSha(w);
    w.setChecks((sha) => (sha === state.bad ? FAILED : sha === main ? FAILED : GREEN));
    await w.tick();
    await w.tick();
    // The watcher reads main's head at each tick's start; the verify itself makes no comparison, and says why.
    expect(w.checkRequests).toContain(state.bad);
    expect(w.logs.filter((r) => r.kind === "main-comparison-skipped").length + serviceRecords(w).filter((r) => r.kind === "main-comparison-skipped").length).toBeGreaterThanOrEqual(2);
    expect(blockedRecord(w)).toBeNull();
    expect(w.adapter.ran.slice(0, 3)).toEqual(["plan", "implement", "fix"]);
    expect(w.adapter.ran.filter((s) => s === "fix")).toHaveLength(1);
    expect(serviceRecords(w).some((r) => r.kind === "main-comparison-skipped") || w.logs.some((r) => r.kind === "main-comparison-skipped")).toBe(true);
  }, 120_000);

  it("(c) blocked, then labelled with main still red: released by stops_pipeline, and a failing head takes a fix", async () => {
    const { w, state } = await world();
    w.setChecks(() => FAILED);
    await w.tick();
    await w.tick();
    expect(blockedRecord(w)).not.toBeNull();
    w.labels.add("stops-pipeline");
    await w.tick();
    expect(serviceRecords(w).find((r) => r.kind === "block-ended")).toMatchObject({ issue: 7, by: "stops_pipeline" });
    const ended = readdirSync(w.paths.events).filter((f) => f.endsWith(".jsonl")).flatMap((f) => readFileSync(join(w.paths.events, f), "utf8").trim().split("\n")).map((l) => JSON.parse(l) as { kind: string; payload: Record<string, unknown> }).filter((e) => e.kind === "block.ended");
    expect(ended).toHaveLength(1);
    expect(ended[0].payload).toMatchObject({ by: "stops_pipeline" });
    expect(w.adapter.ran).toContain("fix");
    expect(state.bad).toHaveLength(40);
  }, 120_000);

  it("(d) main green, not labelled: one fix with the log excerpt and exactly the one re-run of the PR's jobs before it (spec 424 AC-4)", async () => {
    const { w, state } = await world();
    w.setChecks((sha) => (sha === state.bad ? FAILED : GREEN));
    await w.tick();
    await w.tick();
    expect(w.adapter.ran.filter((s) => s === "fix")).toHaveLength(1);
    const input = w.adapter.runs.find((r) => r.stage === "fix")!.input.fix_input as string;
    expect(input.startsWith("A required check failed:\n")).toBe(true);
    expect(w.rerunFailedJobs).toHaveLength(1);
    expect(blockedRecord(w)).toBeNull();
  }, 120_000);
});
