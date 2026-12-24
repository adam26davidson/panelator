import { writeFileSync, chmodSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { step } from "../src/chain/driver.ts";
import { initialChainState } from "../src/chain/machine.ts";
import { ensureWorktree } from "../src/runner/worktree.ts";
import type { Claim } from "../src/state/claims.ts";
import { at, commitIn, ghRoutes, plan, setup } from "./helpers/driver-harness.ts";
import { git, type repoPair } from "./helpers/repo-pair.ts";

async function world(path = "a.txt", track: "issue" | "spec" | "design" = "issue") {
  let pair!: ReturnType<typeof repoPair>;
  const puts: { pr: number; sha: string }[] = [];
  const trace: string[] = [];
  let merged = false;
  const branch = `${track === "issue" ? "issue" : track}-7`;
  const w = await setup(() => ({}), (sha) => [
    { method: "GET", path: /^\/repos\/o\/r\/pulls\/(9|10)$/, reply: (m) => {
      const ref = m[1] === "9" ? branch : "issue-8";
      return { body: { number: Number(m[1]), user: { login: "panelator-pipeline[bot]" }, base: { ref: "main" }, head: { ref, sha: git(pair.origin, "rev-parse", ref).trim() }, mergeable: true, mergeable_state: "clean", state: "open", merged } };
    } },
    { method: "PUT", path: /^\/repos\/o\/r\/pulls\/(9|10)\/merge$/, reply: (m, b) => {
      const sha = (b as { sha: string }).sha;
      trace.push(`put:${m[1]}`); puts.push({ pr: Number(m[1]), sha });
      git(pair.repo, "fetch", "-q", "origin");
      git(pair.repo, "merge", "-q", "--no-edit", sha);
      git(pair.repo, "push", "-q", "origin", "main");
      return { body: { merged: true, message: "ok" } };
    } },
    ...ghRoutes(sha),
  ], (p, wt) => {
    pair = p;
    if (branch !== "issue-7") git(wt, "checkout", "-qb", branch);
    commitIn(wt, { [path]: "PR work\n" });
    git(wt, "push", "-qu", "origin", branch);
  });
  w.deps.cfg.firmware = undefined;
  const logs: Record<string, unknown>[] = [];
  w.deps.log = (r) => { logs.push(r); };
  const fetch = w.deps.fetchOrigin;
  w.deps.fetchOrigin = async () => { trace.push("fetch"); await fetch(); };
  const claim = at(w.claim, { stage: "merge", track, plan: plan as never, pr: { number: 9, head_sha: w.sha }, approvals: { pr: 9, head_sha: w.sha, normal: true, security: false } });
  const moveMain = (files: Record<string, string> = { "backend/other.rs": "main\n" }) => {
    const main = commitIn(pair.repo, files, "main changes"); git(pair.repo, "push", "-q", "origin", "main"); return main;
  };
  return { ...w, claim, puts, trace, logs, moveMain, alreadyMerged: () => { merged = true; } };
}

describe("driver merge freshness (spec 403)", () => {
  it("serializes two chains: the second fetch sees the first merge", async () => {
    const w = await world();
    const wt = await ensureWorktree(w.pair.repo, w.pair.worktrees, 8);
    const head = commitIn(wt.path, { "other.txt": "second PR\n" });
    git(wt.path, "push", "-qu", "origin", "issue-8");
    const c: Claim = { ...w.claim, issue: 8, worktree: wt.path, state: { ...initialChainState(8), stage: "merge", plan: plan as never, pr: { number: 10, head_sha: head }, approvals: { pr: 10, head_sha: head, normal: true, security: false } } };
    const [first, second] = await Promise.all([step(w.deps, w.claim), step(w.deps, c)]);
    expect(first.claim.state.stage).toBe("done");
    expect(second.claim.state.stage).toBe("verify");
    expect(w.puts).toEqual([{ pr: 9, sha: w.sha }]);
    expect(w.trace.slice(0, 3)).toEqual(["fetch", "put:9", "fetch"]);
    const after = second.claim.state.pr!.head_sha;
    expect(git(wt.path, "show", "-s", "--format=%P", after).trim()).toBe(`${head} ${w.sha}`);
  }, 60_000);
  it("releases exclusion on a failed fetch and never sends the failed step's PUT", async () => {
    const first = await world(); const second = await world();
    first.deps.fetchOrigin = async () => { throw new Error("fetch failed"); };
    const results = await Promise.allSettled([step(first.deps, first.claim), step(second.deps, second.claim)]);
    expect(results.map((r) => r.status)).toEqual(["rejected", "fulfilled"]);
    expect(first.puts).toEqual([]); expect(second.puts).toHaveLength(1);
  }, 60_000);
  it.each(["issue", "spec", "design"] as const)("updates a stale %s track without approval context", async (track) => {
    const w = await world("a.txt", track);
    w.claim.state.approvals = undefined;
    const main = w.moveMain();
    const r = await step(w.deps, w.claim);
    expect(r.claim.state).toMatchObject({ stage: "verify", attempt: 1, mainUpdate: null, mainUpdateScope: r.claim.state.pr!.head_sha });
    expect(w.puts).toEqual([]);
    expect(git(w.claim.worktree, "show", "-s", "--format=%P").trim()).toBe(`${w.sha} ${main}`);
  }, 60_000);
  it.each(["specs/403/spec.md", "docs/designs/thing.md", "docs/decisions/0045-x.md"])("skips product-only main changes for documentation path %s", async (path) => {
    const w = await world(path);
    w.moveMain();
    const r = await step(w.deps, w.claim);
    expect(r.claim.state.stage).toBe("done");
    expect(w.puts).toEqual([{ pr: 9, sha: w.sha }]);
    expect(w.logs).toContainEqual(expect.objectContaining({ kind: "merge-freshness", result: "docs_only" }));
  }, 60_000);
  it("rejudges committed scope on updated heads even without earlier approval evidence", async () => {
    const w = await world();
    w.claim.state.approvals = undefined;
    w.moveMain();
    const update = await step(w.deps, w.claim);
    expect(update.claim.state.mainUpdate).toBeNull();
    update.claim.state.plan = { ...plan, tasks: [{ id: "T1", description: "d", files: [] }] } as never;
    const failed = await step(w.deps, update.claim);
    expect(failed.claim.state).toMatchObject({ stage: "fix", scopeViolations: 1, mainUpdate: null });
    expect(failed.claim.state.pendingFixInput).toContain("a.txt");
    expect(w.puts).toEqual([]);
    // The existing one-fix scope bound remains in force on a later update.
    const again = await step(w.deps, { ...update.claim, state: { ...update.claim.state, stage: "verify", scopeViolations: 1, mainUpdateScope: update.claim.state.pr!.head_sha } });
    expect(again.claim.state.history.join("\n")).toContain("scope violated a second time");
  }, 60_000);
  it("takes a conflict to the existing fix bounds without pushing", async () => {
    const w = await world(); w.moveMain({ "a.txt": "conflicting main\n" });
    const r = await step(w.deps, w.claim);
    expect(r.claim.state).toMatchObject({ stage: "fix", conflictPending: true, approvals: null });
    expect(w.puts).toEqual([]);
    expect(git(w.pair.origin, "rev-parse", "issue-7").trim()).toBe(w.sha);
    expect(git(w.claim.worktree, "rev-parse", "HEAD").trim()).toBe(w.sha);
    expect(w.logs).toContainEqual(expect.objectContaining({ kind: "merge-freshness", result: "conflict" }));
  }, 60_000);
  it("does not fetch an already merged PR", async () => {
    const w = await world(); w.alreadyMerged();
    w.deps.fetchOrigin = async () => { throw new Error("must not fetch"); };
    expect((await step(w.deps, w.claim)).claim.state.stage).toBe("done");
    expect(w.puts).toEqual([]);
  }, 60_000);
  it("does not force or retry a rejected push, and recovers the pushed head after a crash", async () => {
    const w = await world(); w.moveMain();
    const hook = join(w.pair.origin, "hooks", "pre-receive");
    writeFileSync(hook, "#!/bin/sh\necho 'reject update' >&2\nexit 1\n"); chmodSync(hook, 0o755);
    await expect(step(w.deps, w.claim)).rejects.toThrow(/reject update/);
    expect(w.claim.state.pr!.head_sha).toBe(w.sha);
    expect(git(w.pair.origin, "rev-parse", "issue-7").trim()).toBe(w.sha);
    expect(w.puts).toEqual([]);
    // Emulate successful push then crash before writing the claim. The old
    // claim must take head_moved and never resurrect its old approvals/context.
    writeFileSync(hook, "#!/bin/sh\nexit 0\n");
    git(w.claim.worktree, "push", "-q", "origin", "HEAD:issue-7");
    const after = git(w.claim.worktree, "rev-parse", "HEAD").trim();
    const r = await step(w.deps, w.claim);
    expect(r.claim.state).toMatchObject({ stage: "verify", pr: { head_sha: after }, approvals: null, mainUpdate: null });
    expect(w.puts).toEqual([]);
  }, 60_000);
});
