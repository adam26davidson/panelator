import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { StageRun } from "../src/adapters/types.ts";
import { applyActions, step } from "../src/chain/driver.ts";
import type { Claim } from "../src/state/claims.ts";
import { approve, at, conflicting, head, mergeMainResolved, plan, setup } from "./helpers/driver-harness.ts";
import { git, type repoPair } from "./helpers/repo-pair.ts";

// Spec 504: a resume's rebase_push merges origin/main into a branch that already holds a merge of main.

const mainMoves = (pair: ReturnType<typeof repoPair>): string => {
  writeFileSync(join(pair.repo, "other.txt"), "main moved on\n");
  git(pair.repo, "add", "other.txt");
  git(pair.repo, "commit", "-q", "-m", "main moves on");
  git(pair.repo, "push", "-q", "origin", "main");
  return git(pair.repo, "rev-parse", "HEAD").trim();
};

/** issue-7 holds a merge of main (PR #77's shape) and is pushed; then main gains an unrelated commit when `moved`. */
async function world(moved: boolean, results: (sha: string) => Record<string, unknown[]> = () => ({})) {
  let mainSha = "";
  const logs: Record<string, unknown>[] = [];
  const w = await setup(results as never, undefined, (pair, wt) => {
    conflicting(pair, wt);
    mergeMainResolved(wt);
    git(wt, "push", "-q", "-u", "origin", "issue-7");
    if (moved) mainMoves(pair);
    mainSha = git(pair.repo, "rev-parse", "main").trim();
  });
  w.deps.log = (e) => { logs.push(e as Record<string, unknown>); };
  const originHead = () => git(w.pair.origin, "rev-parse", "issue-7").trim();
  const base = { stage: "verify" as const, plan: plan as never, pr: { number: 9, head_sha: w.sha }, approvals: { pr: 9, head_sha: w.sha, normal: true, security: true } };
  return { ...w, logs, originHead, mainSha, base };
}

const blocked = (w: Awaited<ReturnType<typeof world>>): Claim =>
  at(w.claim, { ...w.base, stage: "blocked" }, { pendingEvent: { type: "unblocked", main_sha: w.mainSha } });

describe("driver: a resume merges main into a branch holding a merge (spec 504)", () => {
  it("after a block, a branch behind main gets main merged in and pushed (AC-1, AC-2, AC-5a)", async () => {
    const w = await world(true);
    const oldHead = w.sha;
    const r = await step(w.deps, blocked(w));
    const pushed = w.originHead();
    expect(pushed).not.toBe(oldHead);
    const parents = git(w.pair.origin, "rev-list", "--parents", "-n1", pushed).trim().split(" ").slice(1);
    expect(parents).toEqual([oldHead, w.mainSha]);
    expect(() => git(w.pair.origin, "merge-base", "--is-ancestor", w.mainSha, pushed)).not.toThrow();
    expect(() => git(w.pair.origin, "merge-base", "--is-ancestor", oldHead, pushed)).not.toThrow();
    expect(r.claim.state).toMatchObject({ stage: "verify", approvals: null, pr: { number: 9, head_sha: pushed } });
    expect(w.logs).toContainEqual({ kind: "resume-merged-main", issue: 7, from: oldHead, to: pushed, main_sha: w.mainSha });
    expect(w.logs).toContainEqual({ kind: "rebase-pushed", issue: 7, from: oldHead, to: pushed });
  }, 60_000);

  it("with main unchanged since the merge nothing is pushed (AC-1, AC-5b)", async () => {
    const w = await world(false);
    const r = await step(w.deps, blocked(w));
    expect(w.originHead()).toBe(w.sha);
    expect(head(w.claim.worktree)).toBe(w.sha);
    expect(r.claim.state.pr?.head_sha).toBe(w.sha);
    expect(w.logs.filter((l) => l.kind === "resume-merged-main")).toEqual([]);
  }, 60_000);

  it("a refused merge's recovery gets a new head: refusal_rebased moves it and spends a conflict round (AC-2, AC-5c)", async () => {
    const w = await world(true);
    const refusal = { phase: "recovering" as const, pr: 9, head_sha: w.sha, main_sha: null, mergeable_state: "blocked", detail: "Base branch was modified", count: 0, since: null, next_poll_at: null };
    const r = await step(w.deps, at(w.claim, { ...w.base, refusal }));
    const pushed = w.originHead();
    expect(pushed).not.toBe(w.sha);
    expect(r.claim.state).toMatchObject({ stage: "verify", approvals: null, refusal: null, conflictRounds: 1, pr: { head_sha: pushed } });
    expect(w.logs).toContainEqual({ kind: "resume-merged-main", issue: 7, from: w.sha, to: pushed, main_sha: w.mainSha });
  }, 60_000);

  it("a stacked head is left alone (AC-3, AC-5d)", async () => {
    const w = await world(true);
    const stack = { pr: 9, base_pr: 8, base_issue: 3, before: w.sha, head: w.sha, base: w.sha, main_sha: w.mainSha, since: "2026-12-26T00:00:00.000Z", patch_unchanged: true, judged_paths: null };
    const claim = at(w.claim, { ...w.base, stack });
    await applyActions(w.deps, claim, [{ type: "rebase_push" }]);
    expect(w.originHead()).toBe(w.sha);
    expect(head(claim.worktree)).toBe(w.sha);
    expect(w.logs.filter((l) => l.kind === "resume-merged-main")).toEqual([]);
  }, 60_000);

  it("the rebase before a stage merges and pushes nothing (AC-4, AC-5e)", async () => {
    const seen: string[] = [];
    const w = await world(true, () => ({ review: [(run: StageRun) => { seen.push(head(run.worktree)); return approve; }] }));
    await step(w.deps, at(w.claim, { ...w.base, stage: "review", approvals: null }));
    expect(seen).toEqual([w.sha]);
    expect(w.originHead()).toBe(w.sha);
    expect(head(w.claim.worktree)).toBe(w.sha);
    expect(w.logs.filter((l) => l.kind === "resume-merged-main")).toEqual([]);
  }, 60_000);
});
