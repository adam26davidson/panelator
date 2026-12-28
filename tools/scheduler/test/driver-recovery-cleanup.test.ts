import { appendFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { applyActions, step } from "../src/chain/driver.ts";
import { removeWorktree } from "../src/runner/worktree.ts";
import { readClaim, writeClaim } from "../src/state/claims.ts";
import { at, ghRoutes, plan, setup } from "./helpers/driver-harness.ts";
import { git } from "./helpers/repo-pair.ts";

type Cleanup = "stale-branch" | "closed-pr" | "stray-pr";

async function recoverySetup(kind: Cleanup, large = false) {
  const branch = kind === "stray-pr" ? "stray-7" : "issue-7";
  const env = await setup(sha => ({ implement: kind === "stray-pr" ? [{ pr_number: 20, head_sha: sha, tasks_done: ["T1"] }] : [] }), sha => ghRoutes(sha, { prs: { 20: { headRef: branch } } }));
  const { pair, claim, deps, paths, sha } = env;
  // The PR head is newer than both the worktree and its origin tracking ref.
  git(pair.repo, "checkout", "-qb", "remote-work");
  if (large) {
    const chunk = `${"x".repeat(1023)}\n`.repeat(1024);
    for (let i = 0; i < 64; i++) appendFileSync(join(pair.repo, "remote.txt"), chunk);
  } else writeFileSync(join(pair.repo, "remote.txt"), "remote-only draft\n");
  git(pair.repo, "add", "remote.txt");
  git(pair.repo, "commit", "-qm", "remote draft");
  const head = git(pair.repo, "rev-parse", "HEAD").trim();
  const blob = git(pair.repo, "rev-parse", "HEAD:remote.txt").trim();
  git(pair.repo, "push", "-q", "origin", `HEAD:refs/heads/${branch}`);
  if (kind === "stray-pr") git(pair.repo, "push", "-q", "origin", "HEAD:refs/pull/20/head");
  git(pair.repo, "update-ref", `refs/remotes/origin/${branch}`, sha);
  const c = at(claim, { stage: "implement", plan: plan as never, ...(kind === "closed-pr" ? { closedWork: [{ pr: 9, branch, head: sha, patch: null, at: null }] } : {}) });
  await writeClaim(paths, c);
  const deleteBranch = vi.spyOn(deps.gh, "deleteBranch").mockImplementation(async b => {
    const patches = readdirSync(paths.patches).filter(p => p.includes(kind));
    expect(patches).toHaveLength(1);
    if (large) expect(statSync(join(paths.patches, patches[0])).size).toBeGreaterThan(64 * 2 ** 20);
    git(pair.origin, "update-ref", "-d", `refs/heads/${b}`);
  });
  const run = () => kind === "closed-pr"
    ? applyActions(deps, c, [{ type: "close_pr", pr: 9, branch, comment: "closing draft" }])
    : step(deps, c);
  return { ...env, c, branch, head, blob, run, deleteBranch };
}

it.each<Cleanup>(["stale-branch", "closed-pr", "stray-pr"])("streams an oversized %s mailbox before deleting the refreshed remote branch", async kind => {
  const t = await recoverySetup(kind, true);
  await t.run();
  expect(t.deleteBranch).toHaveBeenCalledWith(t.branch);
  const mailbox = join(t.paths.patches, readdirSync(t.paths.patches).find(p => p.includes(kind))!);
  git(t.claim.worktree, "apply", mailbox);
  expect(git(t.claim.worktree, "hash-object", "remote.txt").trim()).toBe(t.blob);
}, 60_000);

it.each<Cleanup>(["stale-branch", "closed-pr", "stray-pr"])("keeps the source branch and PR when saving %s fails", async kind => {
  const t = await recoverySetup(kind);
  const missing = join(t.paths.root, "missing-patches");
  if (kind === "stray-pr") {
    // Let preparation finish; the failure belongs to the cleanup after the mismatched stage result.
    const build = t.adapter.buildCommand;
    vi.spyOn(t.adapter, "buildCommand").mockImplementation(run => {
      const command = build(run);
      t.paths.patches = missing;
      return command;
    });
  } else t.paths.patches = missing;
  if (kind === "stray-pr") await t.run(); // Its cleanup is deliberately best effort, but may not delete anything.
  else await expect(t.run()).rejects.toMatchObject({ code: "ENOENT" });
  expect(t.deleteBranch).not.toHaveBeenCalled();
  expect(t.gh.calls.filter(c => c.method === "PATCH" && c.url.includes("/pulls/"))).toEqual([]);
  expect(git(t.pair.origin, "rev-parse", `refs/heads/${t.branch}`).trim()).toBe(t.head);
  expect(await readClaim(t.paths, 7)).not.toBeNull();
}, 60_000);

it("replays a saved close after the source branch, tracking ref and worktree have gone", async () => {
  const t = await recoverySetup("closed-pr");
  await t.run();
  const saved = await readClaim(t.paths, 7);
  expect(saved?.state.closedWork[0]).toMatchObject({ head: t.head, patch: expect.any(String), at: expect.any(String) });
  const patches = readdirSync(t.paths.patches);
  git(t.pair.repo, "update-ref", "-d", "refs/remotes/origin/issue-7");
  await removeWorktree(t.pair.repo, t.claim.worktree);
  const reads = t.gh.calls.filter(c => c.method === "GET" && c.url === "/repos/o/r/pulls/9").length;
  await expect(applyActions(t.deps, saved!, [{ type: "close_pr", pr: 9, branch: t.branch, comment: "closing draft" }])).resolves.toBe("continue");
  expect(readdirSync(t.paths.patches)).toEqual(patches);
  expect(t.gh.calls.filter(c => c.method === "GET" && c.url === "/repos/o/r/pulls/9")).toHaveLength(reads);
});
