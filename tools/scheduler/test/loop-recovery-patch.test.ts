import { appendFileSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { initialChainState } from "../src/chain/machine.ts";
import { ensureWorktree, removeWorktree } from "../src/runner/worktree.ts";
import { readClaim, writeClaim } from "../src/state/claims.ts";
import type { ChainStage } from "../src/chain/types.ts";
import { holdingDrive, issue, routes, setup } from "./helpers/loop-harness.ts";
import { git } from "./helpers/repo-pair.ts";

it.each<ChainStage>(["implement", "verify", "merge"])("keeps a stale %s claim after its diff fails, excludes it from every dispatch path, and serves another claim", async stage => {
  const { drive, st } = holdingDrive();
  const h = await setup(routes([issue(5), issue(7)], { 7: [] }), 1, drive);
  h.allowErrors(/^liveness 7:/);
  const wt = await ensureWorktree(h.pair.repo, h.pair.worktrees, 7);
  writeFileSync(join(wt.path, "draft.txt"), "not saved yet\n");
  const t = h.deps.now().toISOString();
  await writeClaim(h.paths, { issue: 7, state: { ...initialChainState(7), stage, pr: { number: 9, head_sha: "a".repeat(40) }, stack: { pr: 9, base_pr: 8, base_issue: 3, before: "b".repeat(40), head: "a".repeat(40), base: "c".repeat(40), main_sha: "d".repeat(40), since: t, patch_unchanged: true, judged_paths: null } }, worktree: wt.path, started_at: t, last_activity_at: t, run_id: null });
  await writeClaim(h.paths, { issue: 5, state: { ...initialChainState(5), stage: "implement" }, worktree: "/w/5", started_at: t, last_activity_at: t, run_id: null });
  const prRead = vi.spyOn(h.deps.gh, "pullRequest");
  renameSync(join(wt.path, ".git"), join(wt.path, ".git.hidden"));
  try {
    const tick = await h.s.tick();
    expect(tick.errors).toEqual([expect.stringMatching(/^liveness 7:/)]);
    expect(tick.released).not.toContain(7);
    expect((await readClaim(h.paths, 7))?.state.stage).toBe(stage);
    expect(st.started).toEqual([5]);
    expect(prRead).not.toHaveBeenCalled();
    expect(readdirSync(h.paths.patches)).toEqual([]);
  } finally {
    renameSync(join(wt.path, ".git.hidden"), join(wt.path, ".git"));
    st.release();
  }
});

it("saves an oversized stale claim diff with its existing filename format before releasing it", async () => {
  const h = await setup(routes([], { 7: [] }));
  const wt = await ensureWorktree(h.pair.repo, h.pair.worktrees, 7);
  const chunk = `${"x".repeat(1023)}\n`.repeat(1024);
  for (let i = 0; i < 64; i++) appendFileSync(join(wt.path, "draft.txt"), chunk);
  const blob = git(wt.path, "hash-object", "draft.txt").trim();
  const t = h.deps.now().toISOString();
  await writeClaim(h.paths, { issue: 7, state: { ...initialChainState(7), stage: "implement" }, worktree: wt.path, started_at: t, last_activity_at: t, run_id: null });
  expect((await h.s.tick()).released).toContain(7);
  expect(await readClaim(h.paths, 7)).toBeNull();
  const [filename] = readdirSync(h.paths.patches);
  expect(filename).toMatch(/^7-\d{8}T\d{6}\.patch$/);
  const patch = join(h.paths.patches, filename);
  expect(statSync(patch).size).toBeGreaterThan(64 * 2 ** 20);
  git(h.pair.repo, "apply", patch);
  expect(git(h.pair.repo, "hash-object", "draft.txt").trim()).toBe(blob);
}, 60_000);

it("releases a stale claim whose worktree is already absent without inventing a failed patch", async () => {
  const h = await setup(routes([], { 7: [] }));
  const wt = await ensureWorktree(h.pair.repo, h.pair.worktrees, 7);
  const t = h.deps.now().toISOString();
  await writeClaim(h.paths, { issue: 7, state: initialChainState(7), worktree: wt.path, started_at: t, last_activity_at: t, run_id: null });
  await removeWorktree(h.pair.repo, wt.path);
  expect((await h.s.tick()).released).toContain(7);
  expect(await readClaim(h.paths, 7)).toBeNull();
  expect(readdirSync(h.paths.patches)).toEqual([]);
});
