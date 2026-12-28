import { appendFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { applyActions } from "../src/chain/driver.ts";
import { transition } from "../src/chain/machine.ts";
import { writeRecoveryPatch } from "../src/runner/worktree.ts";
import { savePatchOutput } from "../src/state/patches.ts";
import { at, setup } from "./helpers/driver-harness.ts";
import { git } from "./helpers/repo-pair.ts";

it("releases a failed design after saving a mailbox larger than the 64 MiB git buffer and the uncommitted work", async () => {
  const { claim, deps, paths } = await setup(() => ({}));
  const wt = claim.worktree;
  git(wt, "checkout", "-q", "-b", "design-7");
  const block = "x".repeat(1023) + "\n";
  const chunk = block.repeat(1024);
  for (let i = 0; i < 64; i++) appendFileSync(join(wt, "large.txt"), chunk);
  git(wt, "add", "large.txt");
  git(wt, "commit", "-qm", "design draft");
  const blob = git(wt, "rev-parse", "HEAD:large.txt").trim();
  writeFileSync(join(wt, "draft.txt"), "not committed\n");
  const c = at(claim, { stage: "design", track: "design" });
  const { state, actions } = transition(c.state, { type: "chain_error", error: "scheduler failure" });
  expect(await applyActions(deps, { ...c, state }, actions)).toBe("ended");
  expect(git(wt, "branch", "--list", "design-7")).toBe("");
  const files = readdirSync(paths.patches);
  expect(files).toHaveLength(2);
  const mailbox = join(paths.patches, files.find(f => f.includes("deleted-branch"))!);
  expect(statSync(mailbox).size).toBeGreaterThan(64 * 2 ** 20);
  git(wt, "apply", mailbox);
  expect(git(wt, "hash-object", "large.txt").trim()).toBe(blob);
  git(wt, "apply", "--check", join(paths.patches, files.find(f => f.includes("uncommitted"))!));
}, 60_000);

it("publishes no empty or failed output and preserves an earlier patch at the same timestamp", async () => {
  const { claim, deps, paths } = await setup(() => ({}));
  const now = deps.now();
  const save = (base: string) => savePatchOutput(paths, 7, now, "commits", fd => writeRecoveryPatch(claim.worktree, { base }, fd));
  await expect(save("HEAD")).resolves.toBeNull();
  await expect(save("missing-ref")).rejects.toThrow("git format-patch");
  expect(readdirSync(paths.patches)).toEqual([]);
  writeFileSync(join(claim.worktree, "a.txt"), "draft\n");
  git(claim.worktree, "commit", "-qam", "draft");
  const first = await save("origin/main");
  expect(first).toMatch(/-commits\.patch$/);
  expect(await save("origin/main")).toBe(first!.replace(".patch", "-1.patch"));
});

it.runIf(process.platform === "linux").each(["uncommitted", "commits"])("keeps ENOSPC from a failed streaming %s write and finishes the git child", async (kind) => {
  const { claim } = await setup(() => ({}));
  writeFileSync(join(claim.worktree, "draft.txt"), "draft\n".repeat(100_000));
  if (kind === "commits") {
    git(claim.worktree, "add", "draft.txt");
    git(claim.worktree, "commit", "-qm", "draft");
  }
  const file = await open("/dev/full", "w");
  try {
    const source = kind === "commits" ? { base: "origin/main" } : "uncommitted";
    await expect(writeRecoveryPatch(claim.worktree, source, file)).rejects.toMatchObject({ code: "ENOSPC" });
    // The intent-to-add used by the diff is reset even when the pipe fails.
    expect(git(claim.worktree, "status", "--porcelain").trim()).toBe(kind === "commits" ? "" : "?? draft.txt");
  } finally {
    await file.close();
  }
});

it("rejects a git spawn error without publishing a patch or leaving a child promise pending", async () => {
  const { claim, deps, paths } = await setup(() => ({}));
  await expect(savePatchOutput(paths, 7, deps.now(), "commits", fd => writeRecoveryPatch(join(claim.worktree, "missing"), { base: "HEAD" }, fd))).rejects.toMatchObject({ code: "ENOENT" });
  expect(readdirSync(paths.patches)).toEqual([]);
});
