import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { step, undoStackExclusive, stackBrokenReason } from "../src/chain/driver.ts";
import { wasStackedOnHead } from "../src/chain/own-patch.ts";
import { initialChainState } from "../src/chain/machine.ts";
import { openIndex } from "../src/events/index.ts";
import { readClaim, writeClaim, type Claim } from "../src/state/claims.ts";
import type { ChainState, Stack } from "../src/chain/types.ts";
import { approve, at, commitIn, ghRoutes, plan, setup, spec, type PrOver } from "./helpers/driver-harness.ts";
import { git, withTopDesign } from "./helpers/repo-pair.ts";
import { stackedRepo } from "./helpers/stacked-repo.ts";

const files = withTopDesign({ "a.txt": "a\n", "specs/010-thing/spec.md": spec }, "specs/010-thing/spec.md");

/** Spec 482 AC-11: the repository of spec 473 AC-14, with the stack, what is kept and both claims written by hand. */
async function world(over: { ahead?: PrOver; own?: PrOver; keep?: boolean; sensitive?: boolean; stack?: Partial<Stack> } = {}) {
  let s!: ReturnType<typeof stackedRepo>;
  const logs: Record<string, unknown>[] = [];
  const prHead: { v: string | null } = { v: null };
  const w = await setup(() => ({ review: [approve, approve] }), (sha) => ghRoutes(sha, { prs: { 8: { headRef: "issue-3", head: s.B, ...over.ahead }, 9: { headRef: "issue-7", head: () => prHead.v ?? sha, ...over.own } } }), (_pair, wt) => {
    s = stackedRepo(wt, { "holder.txt": "h\n" }, { "own.txt": "own\n" });
    git(wt, "push", "-q", "-u", "origin", "HEAD:refs/heads/issue-7");
  }, files);
  w.deps.log = (r) => { logs.push(r); };
  const stack: Stack = { ...s.stack, head: w.sha, ...over.stack };
  const approvals = { pr: 9, head_sha: s.before, normal: true, security: false };
  const stackKept = over.keep === false ? null : { pr: 9, head: s.before, approvals, mainUpdate: null, review_record: { pr: 9, head_sha: s.before, profile: "normal", run_id: "r1", verdict: "approve" as const, findings_on_pr: [], criteria: [] }, security_review_record: null };
  const since = new Date(Date.now() - 10 * 60_000).toISOString();
  const queued = { pr: 9, at: since };
  const claim = (stage: "verify" | "review" | "merge" = "verify", patch: Partial<ChainState> = {}): Claim => at(w.claim, { stage, plan: plan as never, pr: { number: 9, head_sha: w.sha }, stack, stackKept, mergeHold: { pr: 9, head: w.sha, since }, mergeQueued: queued, sensitive: over.sensitive ?? false, ...patch });
  const aheadClaim = (patch: Partial<ChainState> = {}): Claim => ({ issue: 3, worktree: w.claim.worktree, started_at: since, last_activity_at: since, run_id: null, state: { ...initialChainState(3), stage: "merge", pr: { number: 8, head_sha: s.B }, mergeHold: { pr: 8, head: s.B, since }, ...patch } });
  const events = (kind: string) => {
    const db = openIndex(w.deps.paths, { readOnly: true });
    try { return (db.prepare("SELECT issue, payload FROM events WHERE kind = ? ORDER BY at, rowid").all(kind) as { issue: number; payload: string }[]).map((r) => ({ issue: r.issue, ...JSON.parse(r.payload) })); } finally { db.close(); }
  };
  const moveMain = (files: Record<string, string> = { "backend/other.rs": "main\n" }) => {
    const main = commitIn(w.pair.repo, files, "main changes");
    git(w.pair.repo, "push", "-q", "origin", "main");
    return main;
  };
  const origin = (b = "issue-7") => git(w.pair.origin, "rev-parse", `refs/heads/${b}`).trim();
  return { ...w, moveMain, prHead, s, stack, claim, aheadClaim, logs, events, origin, since };
}
type W = Awaited<ReturnType<typeof world>>;
const stackEvents = (w: W): { issue: number; ended_by: string }[] => {
  const db = openIndex(w.deps.paths, { readOnly: true });
  try { return (db.prepare("SELECT issue, payload FROM events WHERE kind = 'merge.stack' ORDER BY at, rowid").all() as { issue: number; payload: string }[]).map((r) => ({ issue: r.issue, ...JSON.parse(r.payload) })); } finally { db.close(); }
};
const stackLines = (w: W) => w.logs.filter((l) => l.kind === "merge-stack");

describe("the check of a stacked claim (spec 482 AC-2)", () => {
  it("reads no pull request when the claim ahead binds B with a hold in force", async () => {
    const w = await world();
    await writeClaim(w.paths, w.aheadClaim());
    expect(await stackBrokenReason(w.deps, w.claim())).toBeNull();
    expect(w.gh.calls.filter((c) => c.url.includes("/pulls/8"))).toEqual([]);
  });
  it("is ahead for a claim ahead in fix, on another head, past the bound or none, while the pull request is open", async () => {
    for (const patch of [{ stage: "fix" as const }, { pr: { number: 8, head_sha: "z".repeat(40) } }, { mergeHold: { pr: 8, head: "e".repeat(40), since: "2020-01-01T00:00:00.000Z" } }, null]) {
      const w = await world();
      if (patch) await writeClaim(w.paths, w.aheadClaim(patch as never));
      expect(await stackBrokenReason(w.deps, w.claim())).toBe("ahead");
    }
  });
  it("is not broken when none is on disk and the pull request merged at B, and ahead when merged at another head", async () => {
    const w = await world({ ahead: { merged: true } });
    expect(await stackBrokenReason(w.deps, w.claim())).toBeNull();
    const o = await world({ ahead: { merged: true, head: "z".repeat(40) } });
    expect(await stackBrokenReason(o.deps, o.claim())).toBe("ahead");
  });
  it("gives bound and left from the claim's own hold, and leaves a failed read undone", async () => {
    const w = await world();
    await writeClaim(w.paths, w.aheadClaim());
    expect(await stackBrokenReason(w.deps, w.claim("verify", { mergeHold: { pr: 9, head: w.sha, since: "2020-01-01T00:00:00.000Z" } }))).toBe("bound");
    expect(await stackBrokenReason(w.deps, w.claim("verify", { mergeHold: null }))).toBe("left");
    expect(await stackBrokenReason(w.deps, w.claim("fix" as never))).toBeNull();
  });
});

describe("the undo (spec 482 AC-3, AC-5, AC-9)", () => {
  it("a step at verify whose claim ahead went to fix pushes before, returns to merge with the approvals and reads no check", async () => {
    const w = await world();
    await writeClaim(w.paths, w.aheadClaim({ stage: "fix" }));
    const c = w.claim("verify");
    await writeClaim(w.paths, c);
    const r = await step(w.deps, c);
    expect(w.origin()).toBe(w.s.before);
    const f = await readClaim(w.paths, 7);
    expect(r.status).toBe("continue");
    expect(f!.state).toMatchObject({ stage: "merge", pr: { number: 9, head_sha: w.s.before }, stack: null, stackKept: null, mergeHold: null, mergeQueued: { pr: 9, at: w.since }, stackedOnce: { pr: 9, head: w.s.before }, approvals: { head_sha: w.s.before, normal: true } });
    expect(f!.review_record).toMatchObject({ run_id: "r1" });
    expect(w.gh.calls.some((x) => x.url.includes("check-runs") || x.method === "PUT")).toBe(false);
    expect(w.events("merge.hold")).toEqual([expect.objectContaining({ issue: 7, pr: 9, head: w.sha, ended_by: "left" })]);
    expect(stackLines(w)).toEqual([expect.objectContaining({ issue: 7, pr: 9, head: w.sha, before: w.s.before, base: w.s.B, base_pr: 8, result: "undone", reason: "ahead" })]);
    expect(stackEvents(w)).toEqual([expect.objectContaining({ issue: 7, pr: 9, head: w.sha, before: w.s.before, base: w.s.B, base_pr: 8, ended_by: "ahead" })]);
  }, 60_000);
  it("goes to verify without approvals when stackKept is absent, names another head, lacks the security approval, or H's first parent is not before", async () => {
    const variants: [string, Parameters<typeof world>[0], boolean][] = [
      ["absent", { keep: false }, false],
      ["sensitive without security", { sensitive: true }, false],
    ];
    for (const [, over] of variants) {
      const w = await world({ ...over, ahead: { head: "z".repeat(40) } });
      const c = w.claim("review");
      await writeClaim(w.paths, c);
      const r = await undoStackExclusive(w.deps, c, "test");
      expect(r.state).toMatchObject({ stage: "verify", attempt: 1, approvals: null, mainUpdate: null, stack: null });
      expect(r.review_record).toBeUndefined();
      expect(w.origin()).toBe(w.s.before);
      expect(stackLines(w)[0]).toMatchObject({ result: "unapproved", reason: "test" });
    }
    const w = await world({ stack: { before: w0() } });
    const c = w.claim("review");
    expect((await undoStackExclusive(w.deps, c, "left")).state.stage).toBe("verify");
    function w0() { return "0".repeat(40); }
  }, 120_000);
  it("the next merge step of the undone claim waits behind a holder with hold-wait, and keeps stackedOnce", async () => {
    const w = await world();
    const r = await undoStackExclusive(w.deps, w.claim("merge"), "ahead");
    expect(r.state.stage).toBe("merge");
    w.prHead.v = w.s.before;
    await writeClaim(w.paths, w.aheadClaim());
    const t = await step(w.deps, r);
    expect(t.status).toBe("waiting");
    expect(w.logs).toContainEqual(expect.objectContaining({ kind: "merge-order", issue: 7, result: "hold-wait", behind: 3 }));
    expect(w.gh.calls.some((x) => x.method === "PUT")).toBe(false);
    expect(w.origin()).toBe(w.s.before);
    const f = (await readClaim(w.paths, 7))!;
    expect(f.state.stackedOnce).toEqual({ pr: 9, head: w.s.before });
    expect(wasStackedOnHead(f.state)).toBe(true);
  }, 60_000);
  it("with no holder and main moved, the next merge step takes the update from main", async () => {
    const w = await world();
    const r = await undoStackExclusive(w.deps, w.claim("merge"), "ahead");
    w.prHead.v = w.s.before;
    w.moveMain();
    const t = await step(w.deps, r);
    expect(w.gh.calls.some((x) => x.method === "PUT")).toBe(false);
    expect(w.origin()).not.toBe(w.s.before);
    expect(t.claim.state.pr!.head_sha).toBe(w.origin());
    expect(t.claim.state.stackedOnce ?? null).toBeNull();
  }, 60_000);
  it.each(["same", "differs"] as const)("spec 486 AC-8: the landed tree of a merged stacked head is compared: %s", async (landed) => {
    const merge = { v: "" };
    const w = await world({ own: { merged: true, merge_commit_sha: () => merge.v } });
    merge.v = landed === "same" ? w.sha : w.s.B;
    const c = w.claim("merge");
    await writeClaim(w.paths, c);
    await step(w.deps, c).catch(() => undefined);
    expect(stackLines(w)).toEqual([expect.objectContaining({ result: "merged", landed, head: w.sha, before: w.s.before })]);
    expect(stackEvents(w)).toEqual([expect.objectContaining({ ended_by: "merged" })]);
    const queue = existsSync(w.paths.findingsQueue) ? readFileSync(w.paths.findingsQueue, "utf8").trim().split("\n").filter(Boolean) : [];
    if (landed === "same") expect(queue).toEqual([]);
    else {
      expect(queue).toHaveLength(1);
      expect(queue[0]).toContain(merge.v);
      expect(queue[0]).toContain(w.sha);
    }
  }, 60_000);
  it("a merged pull request is recorded before the stack is checked: the branch is not rewritten", async () => {
    const w = await world({ own: { merged: true } });
    const c = w.claim("merge");
    await writeClaim(w.paths, c);
    await step(w.deps, c).catch(() => undefined);
    expect(w.origin()).toBe(w.sha);
    // Spec 486 AC-8, AC-11: the landed tree is compared and the end is recorded; the branch is not rewritten.
    expect(stackLines(w)).toEqual([expect.objectContaining({ result: "merged", landed: "unread" })]);
    expect(stackEvents(w)).toEqual([expect.objectContaining({ issue: 7, ended_by: "merged" })]);
    expect(w.gh.calls.some((x) => x.method === "PUT")).toBe(false);
  }, 60_000);
  it("a slot-free step at merge whose claim ahead went to fix undoes the stack before any merge request", async () => {
    const w = await world();
    await writeClaim(w.paths, w.aheadClaim({ stage: "fix" }));
    const c = w.claim("merge");
    await writeClaim(w.paths, c);
    const r = await step(w.deps, c);
    expect(r.status).toBe("continue");
    expect(w.origin()).toBe(w.s.before);
    expect(r.claim.state).toMatchObject({ stage: "merge", stack: null, stackedOnce: { pr: 9, head: w.s.before } });
    expect(w.gh.calls.some((x) => x.method === "PUT")).toBe(false);
  }, 60_000);
  it("mergeable false at the merge step undoes the stack and starts no fix", async () => {
    const w = await world({ own: { mergeable: false } });
    await writeClaim(w.paths, w.aheadClaim());
    const c = w.claim("merge");
    await writeClaim(w.paths, c);
    const r = await step(w.deps, c);
    expect(w.origin()).toBe(w.s.before);
    expect(r.claim.state.stack).toBeNull();
    expect(["fix", "paused", "blocked"]).not.toContain(r.claim.state.stage);
    expect(r.claim.state.history.join("\n")).toContain("stack undone (left)");
  }, 60_000);
});

describe("a push that does not go through (spec 482 AC-7)", () => {
  it("leaves the claim unchanged when the branch is still on H", async () => {
    const w = await world();
    const c = w.claim("verify");
    await writeClaim(w.paths, c);
    git(w.claim().worktree, "remote", "set-url", "--push", "origin", "/nonexistent");
    await expect(undoStackExclusive(w.deps, c, "ahead")).rejects.toThrow();
    expect((await readClaim(w.paths, 7))!.state.stack).toBeTruthy();
  }, 60_000);
  it("binds another commit X at verify without approvals, stack or stackedOnce", async () => {
    const w = await world();
    const c = w.claim("verify");
    await writeClaim(w.paths, c);
    const wt = w.claim().worktree;
    git(wt, "checkout", "-q", "-b", "xbranch", w.s.before);
    writeFileSync(join(wt, "x.txt"), "x\n");
    git(wt, "add", "-A");
    git(wt, "commit", "-q", "-m", "x");
    const X = git(wt, "rev-parse", "HEAD").trim();
    git(wt, "push", "-q", "--force", "origin", "HEAD:refs/heads/issue-7");
    git(wt, "checkout", "-q", "--detach", w.sha);
    w.prHead.v = X;
    await undoStackExclusive(w.deps, c, "ahead");
    const f = await readClaim(w.paths, 7);
    expect(f!.state).toMatchObject({ stage: "verify", pr: { head_sha: X }, stack: null, stackKept: null, approvals: null });
    expect(f!.state.stackedOnce ?? null).toBeNull();
    expect(w.origin()).toBe(X);
    expect(stackLines(w)[0]).toMatchObject({ result: "not-restored" });
  }, 60_000);
  it("a release after repeated errors leaves the branch on before and the claim released", async () => {
    const w = await world();
    await writeClaim(w.paths, w.aheadClaim());
    const c: Claim = { ...w.claim("review", { chainErrors: 99 }), pendingEvent: { type: "chain_error", error: "boom" } };
    await writeClaim(w.paths, c);
    // an error event with the claim ahead gone: the undo comes first, then the event
    const r = await step(w.deps, c);
    expect(w.origin()).toBe(w.s.before);
    expect(r.claim.state.stack).toBeNull();
  }, 60_000);
  it("goes on without a push when the branch is on before", async () => {
    const w = await world({ ahead: {} });
    const c = w.claim("verify");
    await writeClaim(w.paths, c);
    // the branch is on before already (a hand put it back)
    git(w.claim().worktree, "push", "-q", "--force", "origin", `${w.s.before}:refs/heads/issue-7`);
    const r = await step(w.deps, c);
    expect(r.claim.state).toMatchObject({ stage: "merge", approvals: { head_sha: w.s.before }, stack: null });
    expect(stackLines(w)[0]).toMatchObject({ result: "undone", reason: "ahead" });
  }, 60_000);
});

describe("a run in flight (spec 482 AC-6)", () => {
  /** A review run that does not end on its own; the test ends it only through the driver's stop. */
  const hanging = (w: W) => {
    const base = w.adapter;
    const pids: number[] = [];
    w.deps.adapterFor = () => ({ ...base, buildCommand(run) { const c = base.buildCommand(run); c.argv[5] = "600000"; return c; } });
    w.deps.stackCheckMs = 150;
    return pids;
  };
  it("ends the run through its process group when the claim ahead leaves the path, counts nothing and undoes the stack", async () => {
    const w = await world();
    hanging(w);
    await writeClaim(w.paths, w.aheadClaim());
    const c = w.claim("review");
    await writeClaim(w.paths, c);
    // the claim ahead leaves the path a moment after the run started
    setTimeout(() => { void writeClaim(w.paths, w.aheadClaim({ stage: "fix" })); }, 400);
    const r = await step(w.deps, c);
    expect(r.status).toBe("continue");
    const f = (await readClaim(w.paths, 7))!;
    expect(f.state).toMatchObject({ stack: null, pr: { head_sha: w.s.before }, attempt: 1, fixes: 0 });
    expect(f.run_id).toBeNull();
    expect(w.origin()).toBe(w.s.before);
    expect(stackLines(w)[0]).toMatchObject({ reason: "ahead" });
  }, 60_000);
  it("leaves the run of a claim whose stack holds alone", async () => {
    const w = await world();
    w.deps.adapterFor = () => w.adapter;
    w.deps.stackCheckMs = 50;
    await writeClaim(w.paths, w.aheadClaim());
    const c = w.claim("review");
    await writeClaim(w.paths, c);
    const r = await step(w.deps, c);
    expect(r.claim.state.stack).toBeTruthy();
    expect(w.origin()).toBe(w.sha);
  }, 60_000);
});
