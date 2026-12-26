import { writeFileSync, chmodSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { applyActions, recordHoldEnd, step } from "../src/chain/driver.ts";
import { openIndex } from "../src/events/index.ts";
import { listClaims, writeClaim } from "../src/state/claims.ts";
import { mergeHolder } from "../src/chain/merge-freshness.ts";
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
    { method: "GET", path: /^\/repos\/o\/r\/pulls\/(9|10|11)$/, reply: (m) => {
      const ref = m[1] === "9" ? branch : m[1] === "10" ? "issue-8" : "issue-9";
      return { body: { number: Number(m[1]), user: { login: "panelator-pipeline[bot]" }, base: { ref: "main" }, head: { ref, sha: git(pair.origin, "rev-parse", ref).trim() }, mergeable: true, mergeable_state: "clean", state: "open", merged } };
    } },
    { method: "PUT", path: /^\/repos\/o\/r\/pulls\/(9|10|11)\/merge$/, reply: (m, b) => {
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

describe("spec 439 the update takes the hold", () => {
  type W = Awaited<ReturnType<typeof world>>;
  const eventsOf = (w: W, kind: string) => {
    const db = openIndex(w.deps.paths, { readOnly: true });
    try { return (db.prepare("SELECT issue, payload FROM events WHERE kind = ? ORDER BY at, rowid").all(kind) as { issue: number; payload: string }[]).map((r) => ({ issue: r.issue, ...JSON.parse(r.payload) })); } finally { db.close(); }
  };
  const two = async () => {
    const w = await world();
    const wt = await ensureWorktree(w.pair.repo, w.pair.worktrees, 8);
    const head = commitIn(wt.path, { "other.txt": "second PR\n" });
    git(wt.path, "push", "-qu", "origin", "issue-8");
    const b: Claim = { ...w.claim, issue: 8, worktree: wt.path, state: { ...initialChainState(8), stage: "merge", plan: plan as never, pr: { number: 10, head_sha: head }, approvals: { pr: 10, head_sha: head, normal: true, security: false } } };
    return { w, a: w.claim, b };
  };
  const synthetic = (issue: number, over: Record<string, unknown> = {}, extra: Record<string, unknown> = {}): Claim => ({
    issue, worktree: "/nowhere", started_at: "2026-12-24T00:00:00.000Z", last_activity_at: "2026-12-24T00:00:00.000Z", run_id: null,
    state: { ...initialChainState(issue), pr: { number: 100 + issue, head_sha: String(issue).padStart(40, "e") }, ...over }, ...extra,
  } as Claim);
  const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

  it("AC-1, AC-2, AC-9 (spec 486 AC-1 to AC-3): the first chain updates and holds; the other is stacked on its head with no update from main", async () => {
    const { w, a, b } = await two();
    await writeClaim(w.deps.paths, a); await writeClaim(w.deps.paths, b);
    w.moveMain();
    const first = await step(w.deps, a);
    expect(first.claim.state).toMatchObject({ stage: "verify", mergeHold: { pr: 9, head: first.claim.state.pr!.head_sha }, mergeQueued: { pr: 9 } });
    expect(w.logs).toContainEqual(expect.objectContaining({ kind: "merge-order", issue: 7, result: "hold-taken", head: first.claim.state.pr!.head_sha }));
    const head = first.claim.state.pr!.head_sha;
    const second = await step(w.deps, b);
    expect(second.claim.state).toMatchObject({ stage: "verify", attempt: 1, approvals: null, stack: { pr: 10, before: b.state.pr!.head_sha, base: head, base_pr: 9, base_issue: 7, judged_paths: null }, stackKept: { pr: 10, head: b.state.pr!.head_sha }, mergeHold: { pr: 10 } });
    const stackedHead = second.claim.state.pr!.head_sha;
    expect(git(w.pair.origin, "rev-parse", "issue-8").trim()).toBe(stackedHead);
    expect(git(w.pair.origin, "rev-list", "--parents", "-n", "1", "issue-8").trim().split(" ").slice(1)).toEqual([b.state.pr!.head_sha, head]);
    expect(w.puts).toEqual([]);
    expect(w.logs).toContainEqual(expect.objectContaining({ kind: "merge-stack", issue: 8, head: stackedHead, before: b.state.pr!.head_sha, base: head, base_pr: 9, result: "stacked" }));
    // The holder merges without a second update. The fake GitHub reports the holder's pull request as open, so the stacked claim's check undoes the stack (the test of AC-6 is the end-to-end file's).
    const back: Claim = { ...first.claim, state: { ...first.claim.state, stage: "merge", approvals: { pr: 9, head_sha: head, normal: true, security: false } } };
    const merged = await step(w.deps, back);
    expect(merged.claim.state.stage).toBe("done");
    expect(w.puts).toEqual([{ pr: 9, sha: head }]);
    expect(eventsOf(w, "merge.main_update").map((e) => e.pr)).toEqual([9]);
    expect(eventsOf(w, "merge.hold")).toEqual([expect.objectContaining({ issue: 7, pr: 9, head, ended_by: "merged" })]);
    await writeClaim(w.deps.paths, merged.claim);
    const atMerge: Claim = { ...second.claim, state: { ...second.claim.state, stage: "merge", approvals: { pr: 10, head_sha: stackedHead, normal: true, security: false }, stack: { ...second.claim.state.stack!, judged_paths: ["other.txt"] } } };
    const tested = await step(w.deps, atMerge);
    expect(w.puts).toEqual([{ pr: 9, sha: head }]);
    expect(tested.claim.state.pr!.head_sha).toBe(b.state.pr!.head_sha);
    expect(eventsOf(w, "merge.stack")).toEqual([expect.objectContaining({ issue: 8, pr: 10, ended_by: "ahead" })]);
  }, 120_000);

  it("spec 486 AC-1: a waiting chain waits with hold-wait and no fetch when a condition fails: stacked once on its head, a claim ahead outside the train", async () => {
    const { w, a, b } = await two();
    await writeClaim(w.deps.paths, a);
    w.moveMain();
    const first = await step(w.deps, a);
    const branchB = git(w.pair.origin, "rev-parse", "issue-8").trim();
    const before = w.trace.length;
    const once = { ...b, state: { ...b.state, stackedOnce: { pr: 10, head: b.state.pr!.head_sha } } };
    const r1 = await step(w.deps, once);
    expect(r1.status).toBe("waiting");
    const ahead = synthetic(5, { stage: "merge", mergeQueued: { pr: 105, at: minutesAgo(30) } });
    await writeClaim(w.deps.paths, ahead);
    const r2 = await step(w.deps, { ...b, state: { ...b.state, mergeQueued: { pr: 10, at: minutesAgo(5) } } });
    expect(r2.status).toBe("waiting");
    expect(w.trace.length).toBe(before);
    expect(git(w.pair.origin, "rev-parse", "issue-8").trim()).toBe(branchB);
    expect(w.puts).toEqual([]);
    expect(first.claim.state.stage).toBe("verify");
  }, 120_000);

  const third = async (w: Awaited<ReturnType<typeof world>>): Promise<Claim> => {
    const wt = await ensureWorktree(w.pair.repo, w.pair.worktrees, 9);
    const head = commitIn(wt.path, { "third.txt": "third PR\n" });
    git(wt.path, "push", "-qu", "origin", "issue-9");
    return { ...w.claim, issue: 9, worktree: wt.path, state: { ...initialChainState(9), stage: "merge", plan: plan as never, pr: { number: 11, head_sha: head }, approvals: { pr: 11, head_sha: head, normal: true, security: false } } };
  };
  const stackedSynthetic = (issue: number, baseIssue: number, base: { pr: number; head: string }, since: string, extra: Record<string, unknown> = {}): Claim => {
    const head = String(issue).padStart(40, "d");
    return synthetic(issue, { stage: "verify", pr: { number: 100 + issue, head_sha: head }, mergeHold: { pr: 100 + issue, head, since },
      stack: { pr: 100 + issue, before: "a".repeat(40), head, base: base.head, base_pr: base.pr, base_issue: baseIssue, main_sha: "b".repeat(40), since, patch_unchanged: true, judged_paths: null }, ...extra });
  };
  // A holder (chain 7) on disk with its head on origin, the chain 8 behind it, and what each case does to the conditions.
  const behindHolder = async () => {
    const { w, a, b } = await two();
    await writeClaim(w.deps.paths, a); await writeClaim(w.deps.paths, b);
    w.moveMain();
    const holder = await step(w.deps, a);
    await writeClaim(w.deps.paths, holder.claim);
    return { w, a, b, holder: holder.claim, head: holder.claim.state.pr!.head_sha };
  };
  // A time after the holder's own hold, so the holder stays the holder (mergeHolder takes the earliest `since`).
  const laterThan = (holder: Claim, seconds: number) => new Date(Date.parse(holder.state.mergeHold!.since) + seconds * 1000).toISOString();
  // `fetches`: the conditions that need a fetch (main past B, the branch ahead) are read after it; the others wait before it.
  const waits = async (w: Awaited<ReturnType<typeof world>>, c: Claim, fetches = false) => {
    const branchBefore = git(w.pair.origin, "rev-parse", "issue-8").trim();
    const traceBefore = w.trace.length;
    const logsBefore = w.logs.length;
    const r = await step(w.deps, c);
    if (!fetches) expect(w.trace.length).toBe(traceBefore);
    expect(w.logs.slice(logsBefore)).toContainEqual(expect.objectContaining({ kind: "merge-order", issue: 8, result: "hold-wait" }));
    expect(r.status).toBe("waiting");
    expect(git(w.pair.origin, "rev-parse", "issue-8").trim()).toBe(branchBefore);
    expect(w.puts).toEqual([]);
    expect(eventsOf(w, "merge.stack")).toEqual([]);
    return r;
  };

  it("spec 486 AC-1: a stacked claim on disk outside the train makes the waiting chain wait", async () => {
    const { w, b, holder } = await behindHolder();
    await writeClaim(w.deps.paths, stackedSynthetic(5, 99, { pr: 199, head: "c".repeat(40) }, laterThan(holder, 30)));
    await waits(w, b);
  }, 120_000);

  it("spec 486 AC-1: three stacked claims in the train make a fourth chain wait", async () => {
    const { w, b, head, holder } = await behindHolder();
    const s1 = stackedSynthetic(3, 7, { pr: 9, head }, laterThan(holder, 10));
    const s2 = stackedSynthetic(4, 3, { pr: s1.state.pr!.number, head: s1.state.pr!.head_sha }, laterThan(holder, 20));
    const s3 = stackedSynthetic(5, 4, { pr: s2.state.pr!.number, head: s2.state.pr!.head_sha }, laterThan(holder, 30));
    for (const c of [s1, s2, s3]) await writeClaim(w.deps.paths, c);
    await waits(w, b);
  }, 120_000);

  it("spec 486 AC-1: a main moved past the head ahead makes the waiting chain wait", async () => {
    const { w, b } = await behindHolder();
    w.moveMain({ "backend/moved-by-hand.rs": "hand\n" });
    await waits(w, b, true);
  }, 120_000);

  it("spec 486 AC-1: a branch ahead whose head on origin is not the one the claim records makes the waiting chain wait", async () => {
    const { w, a, b } = await behindHolder();
    commitIn(a.worktree, { "late.txt": "pushed after the claim\n" });
    git(a.worktree, "push", "-q", "origin", "issue-7");
    await waits(w, b, true);
  }, 120_000);

  it("spec 486 AC-4: while a stacked claim holds, a third chain takes no update and sends no merge request", async () => {
    const { w, b, holder } = await behindHolder();
    const c = await third(w);
    await writeClaim(w.deps.paths, c);
    const stacked = await step(w.deps, b);
    expect(stacked.claim.state.stack).toBeTruthy();
    const stackedHead = stacked.claim.state.pr!.head_sha;
    // The holder merged; the stacked claim is at merge and holds. The third chain's step finds main moved by hand.
    await writeClaim(w.deps.paths, { ...holder, state: { ...holder.state, stage: "done" } });
    await writeClaim(w.deps.paths, { ...stacked.claim, state: { ...stacked.claim.state, stage: "merge", approvals: { pr: 10, head_sha: stackedHead, normal: true, security: false } } });
    w.moveMain({ "backend/by-hand.rs": "hand\n" });
    const branchC = git(w.pair.origin, "rev-parse", "issue-9").trim();
    const before = w.trace.length;
    const r = await step(w.deps, c);
    expect(r.status).toBe("waiting");
    expect(git(w.pair.origin, "rev-parse", "issue-9").trim()).toBe(branchC);
    expect(w.puts).toEqual([]);
    expect(eventsOf(w, "merge.main_update").map((e) => e.pr)).toEqual([9]);
    expect(w.logs).toContainEqual(expect.objectContaining({ kind: "merge-order", issue: 9, result: "hold-wait" }));
    expect(w.trace.slice(before)).not.toContain("put:11");
  }, 120_000);

  it("spec 486 AC-9: two waiting chains whose steps start together end as one stacked on the holder and the other on the first", async () => {
    const { w, b, head } = await behindHolder();
    const c = await third(w);
    await writeClaim(w.deps.paths, c);
    const before = { 8: b.state.pr!.head_sha, 9: c.state.pr!.head_sha };
    const results = await Promise.all([step(w.deps, b), step(w.deps, c)]);
    const stacks = results.map((r) => r.claim.state.stack);
    expect(stacks.every((s) => !!s)).toBe(true);
    const [first, second] = stacks[0]!.base === head ? [results[0]!, results[1]!] : [results[1]!, results[0]!];
    expect(first.claim.state.stack!.base).toBe(head);
    expect(second.claim.state.stack).toMatchObject({ base: first.claim.state.pr!.head_sha, base_issue: first.claim.issue, base_pr: first.claim.state.pr!.number });
    const parents = (br: string) => git(w.pair.origin, "rev-list", "--parents", "-n", "1", br).trim().split(" ").slice(1);
    const branchOf = (r: typeof first) => (r.claim.issue === 8 ? "issue-8" : "issue-9");
    expect(parents(branchOf(first))).toEqual([before[first.claim.issue as 8 | 9], head]);
    expect(parents(branchOf(second))).toEqual([before[second.claim.issue as 8 | 9], first.claim.state.pr!.head_sha]);
    expect(eventsOf(w, "merge.main_update").map((e) => e.pr)).toEqual([9]);
  }, 120_000);

  it("AC-2: a documentation-only pull request waits during a hold and merges on its first step after, with docs_only", async () => {
    const w = await world("specs/403/spec.md");
    w.moveMain();
    const holder = synthetic(3, { stage: "verify", mergeHold: { pr: 103, head: "3".padStart(40, "e"), since: minutesAgo(5) } });
    holder.state.mergeHold!.head = holder.state.pr!.head_sha;
    await writeClaim(w.deps.paths, holder);
    const waited = await step(w.deps, w.claim);
    expect(waited.status).toBe("waiting");
    expect(w.puts).toEqual([]);
    await writeClaim(w.deps.paths, { ...holder, state: { ...holder.state, stage: "done" } });
    const r = await step(w.deps, waited.claim);
    expect(r.claim.state.stage).toBe("done");
    expect(w.logs).toContainEqual(expect.objectContaining({ kind: "merge-freshness", result: "docs_only" }));
  }, 60_000);

  it("AC-3: with no hold the chain approved first updates next; a fresh head and a claim in an outage do not wait", async () => {
    const w = await world();
    w.moveMain();
    const ahead = synthetic(3, { stage: "merge", mergeQueued: { pr: 103, at: minutesAgo(30) } });
    await writeClaim(w.deps.paths, ahead);
    w.claim.state.mergeQueued = { pr: 9, at: minutesAgo(10) };
    const waited = await step(w.deps, w.claim);
    expect(waited.status).toBe("waiting");
    expect(w.logs).toContainEqual(expect.objectContaining({ kind: "merge-order", issue: 7, result: "queue-wait", behind: 3, behind_pr: 103 }));
    expect(w.puts).toEqual([]);
    expect(git(w.pair.origin, "rev-parse", "issue-7").trim()).toBe(w.sha);
    expect(waited.claim.state.mergeQueued).toEqual(w.claim.state.mergeQueued);
    // The claim ahead is in a transient outage: no wait.
    await writeClaim(w.deps.paths, { ...ahead, outage: { since: minutesAgo(5), count: 1, last: "x", retry_at: new Date(Date.now() + 600_000).toISOString(), alarmed: false } });
    const r = await step(w.deps, waited.claim);
    expect(r.claim.state).toMatchObject({ stage: "verify", mergeHold: { pr: 9 }, mergeQueued: waited.claim.state.mergeQueued });
  }, 60_000);

  it("AC-2, AC-3: chains arriving during a hold are ordered by their waiting steps, whatever the listing order", async () => {
    const { w, a, b } = await two();
    w.moveMain();
    const holder = synthetic(3, { stage: "verify" });
    holder.state.mergeHold = { pr: holder.state.pr!.number, head: holder.state.pr!.head_sha, since: minutesAgo(5) };
    await writeClaim(w.deps.paths, holder);
    // A reaches merge first, B second; both wait and record their order.
    const aw = await step(w.deps, a);
    await new Promise((r) => setTimeout(r, 5));
    const bw = await step(w.deps, b);
    expect([aw.status, bw.status]).toEqual(["waiting", "waiting"]);
    expect(aw.claim.state.mergeQueued).toMatchObject({ pr: 9 });
    expect(bw.claim.state.mergeQueued).toMatchObject({ pr: 10 });
    await writeClaim(w.deps.paths, aw.claim); await writeClaim(w.deps.paths, bw.claim);
    // The holder merges and leaves; B is stepped first.
    await writeClaim(w.deps.paths, { ...holder, state: { ...holder.state, stage: "done" } });
    const bTurn = await step(w.deps, bw.claim);
    expect(bTurn.status).toBe("waiting");
    expect(w.logs).toContainEqual(expect.objectContaining({ kind: "merge-order", issue: 8, result: "queue-wait", behind: 7, behind_pr: 9 }));
    expect(git(w.pair.origin, "rev-parse", "issue-8").trim()).toBe(b.state.pr!.head_sha);
    const aTurn = await step(w.deps, aw.claim);
    expect(aTurn.claim.state).toMatchObject({ stage: "verify", mergeHold: { pr: 9 } });
  }, 120_000);

  it("AC-5, AC-8: a pushed rebase ends the hold at once and records it as left", async () => {
    const w = await world({}.constructor === Object ? "a.txt" : "a.txt");
    w.moveMain({ "other.txt": "main moved\n" });
    const c: Claim = { ...w.claim, state: { ...w.claim.state, stage: "verify", mergeHold: { pr: 9, head: w.sha, since: minutesAgo(125) } } };
    await applyActions(w.deps, c, [{ type: "rebase_push" }]);
    expect(c.state.pr!.head_sha).not.toBe(w.sha);
    expect(c.state.mergeHold ?? null).toBeNull();
    expect(eventsOf(w, "merge.hold")).toEqual([expect.objectContaining({ issue: 7, pr: 9, head: w.sha, ended_by: "bound" })]);
    const d: Claim = { ...w.claim, state: { ...w.claim.state, stage: "verify", mergeHold: { pr: 9, head: w.sha, since: minutesAgo(5) } } };
    w.moveMain({ "other2.txt": "again\n" });
    await applyActions(w.deps, d, [{ type: "rebase_push" }]);
    expect(d.state.mergeHold ?? null).toBeNull();
  }, 60_000);

  it("AC-3: a fresh head with a later mergeQueued merges at once", async () => {
    const w = await world();
    await writeClaim(w.deps.paths, synthetic(3, { stage: "merge", mergeQueued: { pr: 103, at: minutesAgo(30) } }));
    w.claim.state.mergeQueued = { pr: 9, at: minutesAgo(10) };
    const r = await step(w.deps, w.claim);
    expect(r.claim.state.stage).toBe("done");
    expect(w.puts).toHaveLength(1);
  }, 60_000);

  it("AC-5: a hold past 120 minutes of running time holds nothing; downtime inside the window does not count", async () => {
    const w = await world();
    w.moveMain();
    const holder = synthetic(3, { stage: "verify" });
    holder.state.mergeHold = { pr: holder.state.pr!.number, head: holder.state.pr!.head_sha, since: minutesAgo(121) };
    await writeClaim(w.deps.paths, holder);
    w.deps.host = { downtimeMs: () => 30 * 60_000 } as never;
    expect((await step(w.deps, w.claim)).status).toBe("waiting");
    w.deps.host = { downtimeMs: () => 0 } as never;
    expect((await step(w.deps, w.claim)).claim.state.stage).toBe("verify");
  }, 60_000);

  it("AC-4 (spec 486 AC-9): two steps started together that both need an update: one is updated from main, the other is stacked on it", async () => {
    const { w, a, b } = await two();
    w.moveMain();
    const wtB = git(b.worktree, "rev-parse", "HEAD").trim();
    const results = await Promise.all([step(w.deps, a), step(w.deps, b)]);
    expect(results.map((r) => r.claim.state.stage)).toEqual(["verify", "verify"]);
    expect(git(w.pair.origin, "rev-list", "--parents", "-n", "1", "issue-8").trim().split(" ").slice(1)).toEqual([wtB, git(w.pair.origin, "rev-parse", "issue-7").trim()]);
    expect(eventsOf(w, "merge.main_update").map((e) => e.pr)).toEqual([9]);
  }, 60_000);

  it("AC-4: a restart finds the same holder with the same since", async () => {
    const { w, a, b } = await two();
    await writeClaim(w.deps.paths, a); await writeClaim(w.deps.paths, b);
    w.moveMain();
    const first = await step(w.deps, a);
    const reread = await listClaims(w.deps.paths);
    const holder = mergeHolder(reread, new Date());
    expect(holder?.issue).toBe(7);
    expect(holder?.state.mergeHold).toEqual(first.claim.state.mergeHold);
  }, 60_000);

  it("AC-8: a removed hold is recorded once with merged, left or bound; a renewal with the same since records nothing", async () => {
    const w = await world();
    const state = (since: string) => ({ ...w.claim.state, mergeHold: { pr: 9, head: w.sha, since } });
    const recent = minutesAgo(10);
    await recordHoldEnd(w.deps, 7, state(recent), { ...w.claim.state, mergeHold: null }, { type: "merge_result", status: "merged" });
    await recordHoldEnd(w.deps, 7, state(recent), { ...w.claim.state, mergeHold: null }, { type: "head_moved", head_sha: "f".repeat(40) });
    await recordHoldEnd(w.deps, 7, state(minutesAgo(130)), { ...w.claim.state, mergeHold: null }, { type: "merge_result", status: "merged" });
    await recordHoldEnd(w.deps, 7, state(recent), state(recent));
    expect(eventsOf(w, "merge.hold").map((e) => e.ended_by).sort()).toEqual(["bound", "left", "merged"]);
  }, 60_000);
});

describe("spec 486: the merge step stacks a waiting chain (AC-2, AC-3, AC-4, AC-5)", () => {
  const second = async (files: Record<string, string>) => {
    const w = await world();
    const wt = await ensureWorktree(w.pair.repo, w.pair.worktrees, 8);
    const head = commitIn(wt.path, files);
    git(wt.path, "push", "-qu", "origin", "issue-8");
    const b: Claim = { ...w.claim, issue: 8, worktree: wt.path, state: { ...initialChainState(8), stage: "merge", plan: plan as never, pr: { number: 10, head_sha: head }, approvals: { pr: 10, head_sha: head, normal: true, security: false } } };
    await writeClaim(w.deps.paths, w.claim); await writeClaim(w.deps.paths, b);
    w.moveMain();
    const holder = await step(w.deps, w.claim);
    return { w, b, head, holder };
  };
  const stackLines = (w: Awaited<ReturnType<typeof world>>) => w.logs.filter((l) => l.kind === "merge-stack" && l.issue === 8);
  const branch8 = (w: Awaited<ReturnType<typeof world>>) => git(w.pair.origin, "rev-parse", "issue-8").trim();

  it("AC-2: a patch that touches the holder's lines is not stacked: the branch and claim are unchanged, one line, and no second attempt", async () => {
    const { w, b, head } = await second({ "a.txt": "second PR on the same file\n" });
    const r1 = await step(w.deps, b);
    expect(r1.status).toBe("waiting");
    expect(branch8(w)).toBe(head);
    expect(git(b.worktree, "rev-parse", "HEAD").trim()).toBe(head);
    expect(r1.claim.state).toEqual({ ...b.state, mergeQueued: { pr: 10, at: expect.any(String) } });
    expect(stackLines(w)).toEqual([expect.objectContaining({ result: "not-stacked", reason: "conflict", head, base_pr: 9 })]);
    await step(w.deps, r1.claim);
    expect(stackLines(w)).toHaveLength(1);
    expect(w.puts).toEqual([]);
  }, 120_000);

  it("AC-3: a refused push undoes the stack in the same step: the claim is at merge on `before` with its approvals and stackedOnce", async () => {
    const { w, b, head } = await second({ "other.txt": "second PR\n" });
    const hook = join(w.pair.origin, "hooks", "pre-receive");
    writeFileSync(hook, "#!/bin/sh\necho 'reject update' >&2\nexit 1\n"); chmodSync(hook, 0o755);
    const r = await step(w.deps, b);
    expect(r.claim.state).toMatchObject({ stage: "merge", pr: { number: 10, head_sha: head }, stack: null, stackedOnce: { pr: 10, head }, approvals: { pr: 10, head_sha: head } });
    expect(branch8(w)).toBe(head);
    expect(w.logs).toContainEqual(expect.objectContaining({ kind: "merge-stack", issue: 8, result: "undone", reason: "left" }));
  }, 120_000);

  it("AC-3, AC-4, AC-5: a claim written as stacked whose head was never pushed is restored by its next step; a stacked claim behind its holder only waits", async () => {
    const { w, b, head, holder } = await second({ "other.txt": "second PR\n" });
    const stacked = await step(w.deps, b);
    expect(stacked.claim.state.stack).toBeTruthy();
    // The stacked claim at merge, behind the holder: a wait with its line and no freshness line of its own.
    const at = { ...stacked.claim, state: { ...stacked.claim.state, stage: "merge" as const, approvals: { pr: 10, head_sha: stacked.claim.state.pr!.head_sha, normal: true, security: false } } };
    const lines = w.logs.length;
    const waited = await step(w.deps, at);
    expect(waited.status).toBe("waiting");
    expect(w.logs.slice(lines).filter((l) => l.kind === "merge-freshness" && l.issue === 8)).toEqual([]);
    expect(w.puts).toEqual([]);
    // The push never happened (a stop between the write and the push): the branch is on `before`.
    git(b.worktree, "push", "-q", "-f", "origin", `${head}:refs/heads/issue-8`);
    const restored = await step(w.deps, waited.claim);
    expect(restored.claim.state).toMatchObject({ stage: "merge", stack: null, pr: { head_sha: head }, approvals: { pr: 10, head_sha: head } });
    expect(holder.claim.state.stage).toBe("verify");
  }, 120_000);
});
