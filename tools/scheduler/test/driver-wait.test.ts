import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { applyActions, step } from "../src/chain/driver.ts";
import { blockOnIssues, transition } from "../src/chain/machine.ts";
import type { ChainEvent, ChainState } from "../src/chain/types.ts";
import type { StageRun } from "../src/adapters/types.ts";
import { openIndex } from "../src/events/index.ts";
import { validate } from "../src/schema/validate.ts";
import { readClaim, writeClaim } from "../src/state/claims.ts";
import { git } from "./helpers/repo-pair.ts";
import { at, commitIn, plan, setup, writes } from "./helpers/driver-harness.ts";

vi.mock("../src/chain/machine.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/chain/machine.ts")>();
  return { ...actual, transition: vi.fn((state: ChainState, event: ChainEvent) => {
    // These driver tests inspect the checked event; machine delegation is tested in chain.test.ts.
    if (event.type === "stage_ok" && event.stage === "plan" && "verdict" in event.result && event.result.verdict === "waiting") return { state, actions: [] };
    return actual.transition(state, event);
  }) };
});
const lastEvent = () => vi.mocked(transition).mock.lastCall![1];
const waiting = (waits_for: number[]) => ({ verdict: "waiting", waits_for, reason: "needs their types", findings: [] });
const RECOVERY = "Plan on main as it is; wait only for an open issue that carries the missing work, and return spec_gap when none does.";

// Spec 390 AC-3, AC-5: a block on issues has no PR; the resume plans again and pushes nothing.
describe("driver: checked plan waits (spec 391)", () => {
  const issue = (state: "open" | "closed", labels: string[] = []) => ({ state, labels });
  async function run(numbers: number[], states: Record<number, ReturnType<typeof issue> | null>, records: Record<number, unknown> = {}, kept = false) {
    const w = await setup(() => ({ plan: [waiting(numbers)] }));
    const read = vi.spyOn(w.deps.gh, "issue").mockImplementation(async (n) => (states[n] ?? null) as never);
    for (const [n, record] of Object.entries(records)) writeFileSync(join(w.paths.blocked, `${n}.json`), JSON.stringify(record));
    const c = at(w.claim, { stage: "plan" }, kept ? { stageRun: { stage: "plan", attempt: 1, run_id: "kept", result: waiting(numbers), start: w.sha, security: false, sensitive: false } } : {});
    await writeClaim(w.paths, c);
    const result = await step(w.deps, c);
    return { ...w, result, read, event: lastEvent() };
  }
  it("normalizes all numbers, drops self/unknown/done, skips I4 and fetches main when accepting", async () => {
    const w = await run([8, 7, 5, 2, 1, 8], { 8: issue("open"), 5: issue("closed"), 2: null, 1: issue("open", ["abandoned"]) });
    expect(w.read.mock.calls.map(([n]) => n)).toEqual([1, 2, 5, 8]);
    expect(w.event).toEqual({ type: "stage_ok", stage: "plan", result: waiting([8, 7, 5, 2, 1, 8]), wait: {
      issues: [1, 8], dropped: [{ issue: 2, class: "unknown" }, { issue: 5, class: "done" }, { issue: 7, class: "self" }], main_sha: w.sha,
    } });
  }, 60_000);
  it("reads origin/main again after the plan ran", async () => {
    let newHead = "";
    const w = await setup(() => ({ plan: [() => {
      newHead = commitIn(w.pair.repo, { "new-main.txt": "landed\n" });
      git(w.pair.repo, "push", "-q", "origin", "main");
      git(w.pair.repo, "update-ref", "refs/remotes/origin/main", w.sha);
      return waiting([5]);
    }] }));
    vi.spyOn(w.deps.gh, "issue").mockResolvedValue(issue("open") as never);
    await step(w.deps, at(w.claim, { stage: "plan" }));
    expect(lastEvent()).toMatchObject({ type: "stage_ok", wait: { main_sha: newHead } });
    expect(newHead).not.toBe(w.sha);
  }, 60_000);
  for (const [name, numbers, states, records, descriptions] of [
    ["only dropped", [7, 2, 5], { 5: issue("closed") }, {}, "#2 is not an issue; #5 is already done; #7 is this issue"],
    ["abandoned and open", [8, 5], { 5: issue("closed", ["abandoned"]), 8: issue("open") }, {}, "#5 was closed as abandoned and will not be done; #8 is open"],
    ["mutual and open", [8, 5], { 5: issue("open"), 8: issue("open") }, { 5: { condition: { kind: "issues", issues: [7] } } }, "#5 itself waits for this issue; #8 is open"],
  ] as const) {
    it(`rejects ${name} with every classification and the ordinary retry`, async () => {
      const w = await run([...numbers], states, records);
      expect(w.event).toEqual({ type: "stage_failed", stage: "plan", reason: `waiting: ${descriptions}. ${RECOVERY}` });
      expect(w.result.claim.state).toMatchObject({ stage: "plan", attempt: 2, waits: 0, specAnswers: 0 });
      expect(w.result.claim.state.history.join("\n")).toContain(`waiting: ${descriptions}`);
      expect(writes(w.gh).some((s) => /comments/.test(s))).toBe(false);
    }, 60_000);
  }
  it("classifies closed issues before consulting stale mutual records", async () => {
    const w = await run([5, 8], { 5: issue("closed"), 8: issue("open") }, { 5: { condition: { kind: "issues", issues: [7] } } });
    expect(w.event).toMatchObject({ type: "stage_ok", wait: { issues: [8], dropped: [{ issue: 5, class: "done" }] } });
  }, 60_000);
  it("reclassifies a kept result rather than trusting its old open listing", async () => {
    const w = await run([5], { 5: issue("closed") }, {}, true);
    expect(w.event).toEqual({ type: "stage_failed", stage: "plan", reason: `waiting: #5 is already done. ${RECOVERY}` });
    expect(w.adapter.ran).toEqual([]);
    expect(w.read).toHaveBeenCalledWith(5);
  }, 60_000);
  for (const failure of ["issue read", "record parse", "record read"] as const) {
    it(`propagates ${failure} instead of treating it as unknown or non-mutual`, async () => {
      const w = await setup(() => ({ plan: [waiting([5])] }));
      const read = vi.spyOn(w.deps.gh, "issue");
      if (failure === "issue read") read.mockRejectedValue(new Error("GitHub unavailable"));
      else {
        read.mockResolvedValue(issue("open") as never);
        const path = join(w.paths.blocked, "5.json");
        if (failure === "record parse") writeFileSync(path, "not json");
        else mkdirSync(path);
      }
      await expect(step(w.deps, at(w.claim, { stage: "plan" }))).rejects.toThrow();
    }, 60_000);
  }
});

describe("driver: a wait on issues (spec 390)", () => {
  const sha = "c".repeat(40);
  it("writes a record without pr, removes the claim and records block.started", async () => {
    const { deps, claim, paths } = await setup(() => ({}));
    const c = at(claim, { stage: "plan" });
    const { state, actions } = blockOnIssues(c.state, "plan", { issues: [9, 5], main_sha: sha, reason: "needs them" });
    expect(await applyActions(deps, { ...c, state }, actions)).toBe("ended");
    const file = join(paths.blocked, "7.json");
    const rec = JSON.parse(readFileSync(file, "utf8"));
    expect(rec).not.toHaveProperty("pr");
    expect(validate("blocked", rec)).toEqual({ ok: true });
    expect(await readClaim(paths, 7)).toBeNull();
    const db = openIndex(paths);
    const rows = db.prepare("SELECT payload FROM events WHERE issue = 7 AND kind = 'block.started'").all() as { payload: string }[];
    db.close();
    expect(rows.map((r) => JSON.parse(r.payload))).toMatchObject([{ kind: "issues", reason: "issues", issues: [5, 9], check: null }]);
  }, 60_000);

  it("still refuses a main_green block on a state without a PR", async () => {
    const { deps, claim } = await setup(() => ({}));
    await expect(applyActions(deps, claim, [{ type: "block", condition: { kind: "main_green", check: "test", main_sha: sha } }])).rejects.toThrow("block without a PR");
  }, 60_000);

  it("a claim holding unblocked posts one comment, launches a plan run and pushes nothing", async () => {
    let mainHead: string;
    const { deps, claim, gh, paths, pair, adapter } = await setup(() => ({ plan: [(run: StageRun) => {
      expect(git(run.worktree, "rev-parse", "HEAD").trim()).toBe(mainHead);
      expect(readFileSync(join(run.worktree, "a.txt"), "utf8")).toBe("predecessor work\n");
      return plan;
    }] }));
    const blocked = blockOnIssues(at(claim, { stage: "plan" }).state, "plan", { issues: [5], main_sha: sha, reason: "r" }).state;
    const c = { ...claim, state: blocked, pendingEvent: { type: "unblocked" as const, main_sha: sha } };
    await writeClaim(paths, c);
    // Main moves while the chain waits; leave the worktree and its shared tracking ref stale.
    const oldMain = git(c.worktree, "rev-parse", "origin/main").trim();
    mainHead = commitIn(pair.repo, { "a.txt": "predecessor work\n" }, "predecessor work");
    git(pair.repo, "push", "-q", "origin", "main");
    git(pair.repo, "update-ref", "refs/remotes/origin/main", oldMain);
    expect(git(c.worktree, "rev-parse", "origin/main").trim()).not.toBe(mainHead);
    const before = git(pair.origin, "for-each-ref").trim();
    const resumed = await step(deps, c);
    expect(resumed.claim.state.stage).toBe("plan");
    expect(resumed.claim.state.plan).toBeNull();
    expect(adapter.ran).toEqual([]);
    const executed = await step(deps, resumed.claim);
    expect(adapter.ran.map((run) => run.split(":")[0])).toEqual(["plan"]);
    expect(executed.claim.state.plan).toEqual(plan);
    expect(writes(gh).filter((w) => /\/issues\/7\/comments$/.test(w))).toHaveLength(1);
    expect(writes(gh).some((w) => /git\/refs|\/pulls/.test(w))).toBe(false);
    expect(git(pair.origin, "for-each-ref").trim()).toBe(before);
  }, 60_000);
});
