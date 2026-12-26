import { describe, expect, it } from "vitest";
import { initialChainState } from "../src/chain/machine.ts";
import { ensureWorktree } from "../src/runner/worktree.ts";
import { readClaim, writeClaim } from "../src/state/claims.ts";
import { holdingDrive, issue, routes, setup } from "./helpers/loop-harness.ts";
import { git } from "./helpers/repo-pair.ts";
import { stackedRepo } from "./helpers/stacked-repo.ts";

// Spec 482 AC-3: a stacked claim that got no driver step in a tick is checked by the tick.
const prRead = { method: "GET" as const, path: /^\/repos\/o\/r\/pulls\/(\d+)$/, reply: (m: RegExpExecArray) => ({ body: { number: Number(m[1]), head: { ref: `issue-${m[1]}`, sha: "0".repeat(40) }, base: { ref: "main" }, state: "open", merged: false, draft: false, mergeable: true, mergeable_state: "clean", html_url: "u", body: "", user: { login: "x" } } }) };

describe("the tick checks a stacked claim that waits (spec 482 AC-3)", () => {
  it("undoes the stack of a claim in a postponed wait whose claim ahead is not on the path", async () => {
    const { drive } = holdingDrive();
    const h = await setup([prRead, ...routes([issue(7)])], 1, drive);
    const wt = await ensureWorktree(h.pair.repo, h.pair.worktrees, 7);
    const s = stackedRepo(wt.path, { "holder.txt": "h\n" }, { "own.txt": "own\n" });
    git(wt.path, "push", "-q", "-u", "origin", "HEAD:refs/heads/issue-7");
    const now = h.deps.now();
    const since = new Date(now.getTime() - 60_000).toISOString();
    await writeClaim(h.paths, {
      issue: 7, worktree: wt.path, started_at: since, last_activity_at: now.toISOString(), run_id: null,
      state: { ...initialChainState(7), stage: "waiting", resumeStage: "review", postponedUntil: new Date(now.getTime() + 3600_000).toISOString(), pr: { number: 9, head_sha: s.H }, stack: s.stack, stackKept: null, mergeHold: { pr: 9, head: s.H, since } },
    });
    await h.s.tick();
    expect(git(h.pair.origin, "rev-parse", "refs/heads/issue-7").trim()).toBe(s.before);
    const c = await readClaim(h.paths, 7);
    expect(c?.state).toMatchObject({ stack: null, pr: { head_sha: s.before }, mergeHold: null });
  }, 60_000);
});
