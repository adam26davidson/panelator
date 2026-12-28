import { recordTransition, AGED_PATHS_PARAGRAPH, OUT_OF_SCOPE_PARAGRAPH, UNCHANGED_WITHOUT_VERDICT_PARAGRAPH, specMoveReason } from "../src/chain/driver.ts";
import { PROBE } from "./helpers/probe-file.ts";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Octokit } from "octokit";
import { describe, expect, it, vi } from "vitest";
import type { StageRun } from "../src/adapters/types.ts";
import { transientCause } from "../src/chain/transient.ts";
import { initialChainState, ledgerOf, transition } from "../src/chain/machine.ts";
import { readLedger, writeLedger } from "../src/state/ledger.ts";
import type { Action, ChainState } from "../src/chain/types.ts";
import { writeBlocked } from "../src/state/blocked.ts";
import { writePaused } from "../src/state/paused.ts";
import { CLOSING_KEYWORD, driveChain, step, type DriverDeps } from "../src/chain/driver.ts";
import { recordEvent } from "../src/events/store.ts";
import { openIndex } from "../src/events/index.ts";
import { GitHubClient } from "../src/github/client.ts";
import { ensureWorktree } from "../src/runner/worktree.ts";
import { BUILD_FLOOR_BYTES, BUILD_RESERVE_BYTES, LIGHT_RESERVE_BYTES, createBuildSpace } from "../src/runner/build-space.ts";
import { listClaims, readClaim, writeClaim, type Claim } from "../src/state/claims.ts";
import { appendQuestionLog } from "../src/state/questions.ts";
import type { Question } from "../src/types.ts";
import { mockGitHub, type Route } from "./helpers/mock-github.ts";
import { validate } from "../src/schema/validate.ts";
import { git, repoPair, withTopDesign } from "./helpers/repo-pair.ts";
import { script, events, spec, type Scripted, scriptedAdapter, type RouteOver, type PrOver, ghRoutes, setup, plan, impl, settled, outside, approve, fakeSystemdRun, conflicting, steps, Q, at, writes, inputOf, commitIn, head, ledgerFile, onSpec7, prBehindMain, rateLimited, dnsFailure, patchFiles, mergeMainResolved, judgedAs, UNREACHABLE, strayBranch, deletingRoutes, strayComment, watchMerges } from "./helpers/driver-harness.ts";

// Spec 169 AC-8: `step` does not return its event, so the transition is passed through a spy that keeps it.
vi.mock("../src/chain/machine.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/chain/machine.ts")>();
  return { ...actual, transition: vi.fn(actual.transition) };
});
const lastEvent = () => vi.mocked(transition).mock.lastCall![1];

/** Spec 334 AC-1's guidance, written out here so the test does not follow the code. */
const CONFLICT_GUIDANCE_334 = "The scheduler's attempt to bring origin/main in stopped on this conflict and pushed nothing. Resolving it means pushing a new head that contains origin/main: merge origin/main into this branch, resolve the conflicts in the merge commit, and push with `git push origin HEAD`, without force. Do not rebase, whether or not the branch already holds a merge of main: a rebased head does not build on the pull request's head, so a plain push of it is rejected, and a force-push is forbidden. Returning the head you started from does not end the conflict: the conflict fix runs again.";

describe("driveChain", () => {
  it("runs a full chain to done, applying labels and recording a merge (AC-1, AC-3, AC-14)", async () => {
    const { deps, claim, gh, adapter, paths, sha } = await setup((sha) => ({ plan: [plan], implement: [impl(sha)], review: [approve] }));
    const final = await driveChain(deps, claim, () => false);
    expect(final.state.stage).toBe("done");
    expect(adapter.ran).toEqual(["plan:claude-fable-5-2", "implement:claude-sonnet-5-5", "review:claude-opus-5-5"]);
    expect(gh.calls.find((c) => c.method === "PUT")?.body).toEqual({ merge_method: "squash", sha });
    expect(gh.calls.filter((c) => c.method === "DELETE").map((c) => c.url)).toContain("/repos/o/r/issues/7/labels/in-progress");
    expect(await listClaims(paths)).toEqual([]);
    expect(readFileSync(join(paths.root, "merges.jsonl"), "utf8")).toContain('"cls":"feature"');
    // The review prompt gets the PR head's check conclusions, so it never tries to run the suite itself.
    const reviewRun = readdirSync(paths.runs).find((d) => d.startsWith("7-review-"))!;
    const reviewInput = JSON.parse(readFileSync(join(paths.runs, reviewRun, "input.json"), "utf8"));
    expect(reviewInput.ci).toBe(`All required checks passed for ${sha}.\ntest: success`);
  }, 60_000);

  it("gives the review run the pull request's description, and does not start it when the read fails (spec 080 AC-3, AC-4)", async () => {
    const withBody = (sha: string) => ghRoutes(sha, { prs: { 9: { headRef: "issue-7", head: sha, body: "Closes #7\n\nran `pnpm test` {{spec}}" } } });
    const a = await setup(() => ({ review: [approve] }), withBody);
    const atReview = (c: Claim): Claim => ({ ...c, state: { ...c.state, stage: "review", plan: plan as never, pr: { number: 9, head_sha: a.sha } } });
    await writeClaim(a.paths, atReview(a.claim));
    await step(a.deps, atReview(a.claim));
    const run = readdirSync(a.paths.runs).find((d) => d.startsWith("7-review-"))!;
    expect(JSON.parse(readFileSync(join(a.paths.runs, run, "input.json"), "utf8")).pr.body).toBe("Closes #7\n\nran `pnpm test` {{spec}}");
    expect(readFileSync(join(a.paths.runs, run, "prompt.md"), "utf8")).toContain("Closes #7\n\nran `pnpm test` {{spec}}");

    const b = await setup(() => ({ review: [approve] }), (sha) => ghRoutes(sha).map((r) =>
      r.method === "GET" && String(r.path) === String(/^\/repos\/o\/r\/pulls\/(\d+)$/) ? { ...r, reply: () => ({ status: 500, body: { message: "boom" } }) } : r));
    b.deps.gh = new GitHubClient(new Octokit({ auth: "x", throttle: { enabled: false }, request: { fetch: b.gh.fetch }, retry: { enabled: false } }), "o/r");
    const c = atReview(b.claim);
    await writeClaim(b.paths, c);
    const r = await step(b.deps, c);
    expect(b.adapter.ran).toEqual([]);
    expect(r.claim.state).toMatchObject({ stage: "waiting", resumeStage: "review", attempt: c.state.attempt });
  }, 60_000);

  it("a pending verify carries the downtime inside its window, so a long gap does not spend a fix (spec 100 AC-7)", async () => {
    const run = async (host: DriverDeps["host"]) => {
      const { deps, claim, sha } = await setup((sha) => ({ plan: [plan], implement: [impl(sha)] }), (sha) => ghRoutes(sha, { checks: [{ id: 1, name: "test", status: "in_progress", conclusion: null }] }));
      deps.host = host;
      const r = await driveChain(deps, claim, () => false);
      expect(r.state.stage).toBe("verify");
      const since = new Date(Date.now() - 7 * 3_600_000).toISOString();
      const c: Claim = { ...r, state: { ...r.state, pendingSince: since } };
      return (await step(deps, c)).claim.state;
    };
    const seen: [string, number][] = [];
    const host = { wakeCheck: async () => null, downtimeMs: (from: string, to: number) => { seen.push([from, to]); return 6 * 3_600_000; } } as unknown as DriverDeps["host"];
    expect(await run(host)).toMatchObject({ stage: "verify" });
    expect(seen).toHaveLength(1);
    expect(await run(undefined)).toMatchObject({ stage: "fix", checksRerun: true });
  }, 60_000);

  it("waits on pending checks and starts fix with the failing log (AC-14)", async () => {
    const { deps, claim, sha } = await setup((sha) => ({ plan: [plan], implement: [impl(sha)] }), (sha) => ghRoutes(sha, { checks: [{ id: 1, name: "test", status: "in_progress", conclusion: null }] }));
    const r = await driveChain(deps, claim, () => false);
    expect(r.state.stage).toBe("verify");
    // Spec 404: main's head must be green for the fix to start; the PR's own read fails and main's read passes.
    let reads = 0;
    const failing = ghRoutes(sha, {}).map((rt) => /check-runs/.test(String(rt.path)) && rt.method === "GET"
      ? { ...rt, reply: () => { const ok = reads++ > 0; return { body: { total_count: 1, check_runs: [{ id: 1, name: "test", status: "completed", conclusion: ok ? "success" : "failure" }] } }; } }
      : rt);
    deps.gh = new GitHubClient(new Octokit({ auth: "x", throttle: { enabled: false }, request: { fetch: mockGitHub(failing).fetch } }), "o/r");
    // Spec 424 AC-4: the head's one re-run is already spent, so the failure goes to the fix.
    const s = await step(deps, { ...r, state: { ...r.state, checkReruns: { head: r.state.pr!.head_sha, checks: ["test"] } } });
    expect(s.claim.state.stage).toBe("fix");
    expect(s.claim.state.pendingFixInput).toMatch(/check failed/);
  }, 60_000);

  it("retries a failed plan once, then escalates to a rescue plan with no label or notification (spec 006 AC-1)", async () => {
    const { deps, claim, notifications, adapter, gh } = await setup(() => ({ plan: [] }));
    const c = await steps(deps, claim, 3);
    expect(adapter.ran).toEqual(["plan:claude-fable-5-2", "plan:claude-fable-5-2"]);
    expect(c.state).toMatchObject({ stage: "plan", attempt: 1, rescues: 1, rescueRun: true });
    expect(c.state.history.at(-1)).toMatch(/^plan: failed twice/);
    expect(notifications).toEqual([]);
    expect(gh.calls.some((call) => call.method === "POST" && call.url.endsWith("/labels"))).toBe(false);
  }, 60_000);

  it("stops between stages when asked to stop (AC-31)", async () => {
    const { deps, claim } = await setup((sha) => ({ plan: [plan], implement: [impl(sha)], review: [approve] }));
    // Spec 345 AC-4: each check sees the claim the next step would take, as it was saved.
    const seen: string[] = [];
    const r = await driveChain(deps, claim, (current) => { seen.push(current.state.stage); return seen.length > 2; });
    expect(seen).toEqual(["claimed", "plan", "implement"]);
    expect(r.state.stage).toBe("implement");
    expect((await listClaims(deps.paths))[0]?.state.stage).toBe("implement");
  }, 60_000);

  it("refuses an implement result whose head_sha is not the worktree HEAD and PR head, retrying then escalating (AC-10, AC-11; spec 006 AC-1)", async () => {
    const bad = { pr_number: 9, head_sha: "a".repeat(40), tasks_done: ["T1"] };
    const { deps, claim, gh, adapter, notifications } = await setup(() => ({ plan: [plan], implement: [bad, { ...bad }] }));
    let c = (await step(deps, claim)).claim;
    expect(c.state.stage).toBe("plan");
    c = (await step(deps, c)).claim;
    expect(c.state.stage).toBe("implement");
    c = (await step(deps, c)).claim;
    expect(c.state.stage).toBe("implement");
    expect(c.state.attempt).toBe(2);
    expect(c.state.pr).toBeNull();
    c = (await step(deps, c)).claim;
    expect(c.state).toMatchObject({ stage: "implement", rescues: 1, rescueRun: true, pr: null });
    expect(c.state.history).toContain("implement attempt 2 failed: result: pr mismatch");
    expect(adapter.ran).toEqual(["plan:claude-fable-5-2", "implement:claude-sonnet-5-5", "implement:claude-sonnet-5-5"]);
    expect(notifications).toEqual([]);
    expect(gh.calls.find((call) => call.method === "PUT")).toBeUndefined();
  }, 60_000);

  it("merges although the issue carries security-review: no label refuses a merge (spec 006 AC-9)", async () => {
    const { deps, claim, gh, notifications, paths, sha } = await setup(
      (sha) => ({ plan: [plan], implement: [impl(sha)], review: [approve] }),
      (sha) => ghRoutes(sha, { issueLabels: ["security-review"] }),
    );
    const final = await driveChain(deps, claim, () => false);
    expect(final.state.stage).toBe("done");
    expect(gh.calls.find((c) => c.method === "PUT")?.body).toEqual({ merge_method: "squash", sha });
    expect(gh.calls.some((c) => c.method === "GET" && c.url.endsWith("/issues/9"))).toBe(false);
    expect(notifications).toEqual([]);
    expect(await listClaims(paths)).toEqual([]);
  }, 60_000);

  it("persists a cleared run_id when a stage throws, so liveness can still expire the claim (AC-15)", async () => {
    const { deps, claim, paths } = await setup(() => ({}));
    const planning = (await step(deps, claim)).claim;
    expect(planning.state.stage).toBe("plan");
    const broken = scriptedAdapter({});
    deps.adapterFor = () => ({ ...broken, buildCommand: () => { throw new Error("boom"); } });
    await expect(step(deps, planning)).rejects.toThrow("boom");
    expect((await readClaim(paths, 7))?.run_id).toBeNull();
  }, 60_000);

  it("treats an already merged PR as merged without another merge PUT (crash after merge)", async () => {
    const { deps, claim, gh, paths, sha } = await setup(() => ({}), (sha) => ghRoutes(sha, { merged: true }));
    const atMerge: Claim = { ...claim, state: { ...claim.state, stage: "merge", pr: { number: 9, head_sha: sha } } };
    await writeClaim(paths, atMerge);
    const w0 = watchMerges(deps, paths);
    const r = await step(deps, atMerge);
    // Spec 253 AC-4: an implementation merge is one store event without `pr_type`, one merges.jsonl line, one standing event.
    expect(w0.emitted).toEqual([{ issue: 7, pr: 9, sha }]);
    expect(w0.stored()).toEqual([expect.objectContaining({ issue: 7, pr: 9 })]);
    expect(w0.stored()[0]).not.toHaveProperty("pr_type");
    expect(w0.stored()[0]).not.toHaveProperty("split_into");
    expect(w0.jsonl()).toBe(1);
    expect(r.claim.state.stage).toBe("done");
    expect(r.status).toBe("ended");
    expect(gh.calls.find((c) => c.method === "PUT")).toBeUndefined();
    expect(readFileSync(join(paths.root, "merges.jsonl"), "utf8")).toContain('"pr":9');
  }, 60_000);

  it("runs one fix after a rebase conflict without rebasing again, and reaches verify (C1, AC-16; spec 334 AC-3)", async () => {
    // The fix resolves the conflict by merging main and pushes plainly; the next review runs on that head (spec 024).
    let originPath = "";
    const remoteHead = () => git(originPath, "rev-parse", "refs/heads/issue-7").trim();
    const resolve = (run: StageRun) => { mergeMainResolved(run.worktree); git(run.worktree, "push", "-q", "origin", "HEAD"); return { head_sha: head(run.worktree), addressed: [] }; };
    const { deps, claim, adapter, paths, sha } = await setup(() => ({ fix: [resolve], review: [approve] }), (sha) => ghRoutes(sha, { prs: { 9: { head: remoteHead } } }), (pair, wt) => {
      originPath = pair.origin;
      conflicting(pair, wt);
      git(wt, "push", "-q", "-u", "origin", "issue-7");
    });
    expect(remoteHead()).toBe(sha);
    expect(git(originPath, "rev-list", "--merges", "--count", `main..${sha}`).trim()).toBe("0");
    const atReview: Claim = { ...claim, state: { ...claim.state, stage: "review", plan: plan as never, pr: { number: 9, head_sha: sha } } };
    let r = await step(deps, atReview);
    expect(r.claim.state.stage).toBe("fix");
    expect(r.claim.state.conflictPending).toBe(true);
    r = await step(deps, r.claim);
    expect(adapter.ran).toEqual(["fix:claude-sonnet-5-5"]);
    expect(r.claim.state.stage).toBe("verify");
    expect(r.claim.state.conflictPending).toBe(false);
    expect(r.claim.state.fixes).toBe(0);
    expect(r.claim.state.conflictRounds).toBe(1);
    const fixed = head(claim.worktree);
    expect(remoteHead()).toBe(fixed);
    expect(git(originPath, "rev-list", "--parents", "-n", "1", fixed).trim().split(" ")).toEqual([fixed, sha, git(originPath, "rev-parse", "main").trim()]);
    expect(r.claim.state.pr?.head_sha).toBe(fixed);
    expect((await steps(deps, r.claim, 2)).state.stage).toBe("merge");
    expect(head(claim.worktree)).toBe(fixed);
    expect(adapter.ran).toEqual(["fix:claude-sonnet-5-5", "review:claude-opus-5-5"]);
    const fixRun = readdirSync(paths.runs).find((d) => d.startsWith("7-fix-"))!;
    const input = JSON.parse(readFileSync(join(paths.runs, fixRun, "input.json"), "utf8"));
    expect(input.fix_input).toMatch(/^Bring this branch up to date with origin\/main and resolve the conflicts before addressing the items below\.\norigin\/main conflicts with this branch:/);
    expect(input.fix_input.endsWith(`\n\n${CONFLICT_GUIDANCE_334}`)).toBe(true);
  }, 60_000);

  it("starts plan from origin/main even when the worktree carries a stray commit (C1)", async () => {
    const { deps, claim, adapter, pair, paths } = await setup(() => ({ plan: [plan] }), undefined, (_pair, wt) => {
      writeFileSync(join(wt, "stray.txt"), "stray\n");
      git(wt, "add", "stray.txt");
      git(wt, "commit", "-q", "-m", "stray");
    });
    const logs: Record<string, unknown>[] = [];
    deps.log = (r) => { logs.push(r); };
    let c = (await step(deps, claim)).claim;
    c = (await step(deps, c)).claim;
    expect(adapter.ran).toEqual(["plan:claude-fable-5-2"]);
    expect(c.state.stage).toBe("implement");
    expect(git(claim.worktree, "rev-parse", "HEAD").trim()).toBe(git(pair.repo, "rev-parse", "origin/main").trim());
    // Spec 005, AC-2: the stray commit was saved as a patch before the reset.
    const saved = readdirSync(paths.patches).filter((f) => /^7-.*\.patch$/.test(f));
    expect(saved).toHaveLength(1);
    const patchPath = join(paths.patches, saved[0]);
    const text = readFileSync(patchPath, "utf8");
    expect(text.startsWith("From ")).toBe(true);
    expect(text).toContain("stray.txt");
    expect(logs).toContainEqual({ kind: "recovered-commits", issue: 7, patch: patchPath, base: "origin/main" });
  }, 60_000);

  it("writes no patch and no recovered-commits record when the reset has nothing to discard (spec 005, AC-4)", async () => {
    const { deps, claim, paths } = await setup(() => ({ plan: [plan] }));
    const logs: Record<string, unknown>[] = [];
    deps.log = (r) => { logs.push(r); };
    let c = (await step(deps, claim)).claim;
    c = (await step(deps, c)).claim;
    expect(readdirSync(paths.patches)).toEqual([]);
    expect(logs.find((r) => r.kind === "recovered-commits")).toBeUndefined();
  }, 60_000);

  it("goes back to verify with the new head instead of merging when the PR head moved after review (C2)", async () => {
    const moved = "f".repeat(40);
    const { deps, claim, gh, paths, sha } = await setup(() => ({}), (sha) => ghRoutes(sha, { prHead: moved }));
    const atMerge: Claim = { ...claim, state: { ...claim.state, stage: "merge", pr: { number: 9, head_sha: sha }, approvals: { pr: 9, head_sha: sha, normal: true, security: false } } };
    await writeClaim(paths, atMerge);
    const r = await step(deps, atMerge);
    expect(r.claim.state.stage).toBe("verify");
    // Spec 352 AC-5: approvals of the old head do not carry over.
    expect(r.claim.state.approvals).toBeNull();
    expect(r.claim.state.pr).toEqual({ number: 9, head_sha: moved });
    expect(gh.calls.find((c) => c.method === "PUT")).toBeUndefined();
  }, 60_000);

  it("syncs the worktree to the moved PR head before verify, so sensitivity is judged on the pushed diff (R1)", async () => {
    const over: { prHead?: string } = {};
    const { deps, claim, paths, sha } = await setup(() => ({}), (sha) => ghRoutes(sha, over), (pair, worktree) => {
      // The PR branch is on origin; a commit touching a sensitive path is pushed to it from another clone.
      git(worktree, "push", "-q", "-u", "origin", "issue-7");
      const other = join(pair.root, "other");
      git(pair.root, "clone", "-q", "-b", "issue-7", pair.origin, other);
      mkdirSync(join(other, "backend", "api", "auth"), { recursive: true });
      writeFileSync(join(other, "backend", "api", "auth", "token.rs"), "// pushed from elsewhere\n");
      git(other, "add", "-A");
      git(other, "commit", "-q", "-m", "auth change");
      git(other, "push", "-q", "origin", "issue-7");
      over.prHead = git(other, "rev-parse", "HEAD").trim();
    });
    const atMerge: Claim = { ...claim, state: { ...claim.state, stage: "merge", pr: { number: 9, head_sha: sha } } };
    await writeClaim(paths, atMerge);
    const logs: Record<string, unknown>[] = [];
    deps.log = (r) => { logs.push(r); };
    const r1 = await step(deps, atMerge);
    expect(r1.claim.state.stage).toBe("verify");
    expect(git(claim.worktree, "rev-parse", "HEAD").trim()).toBe(sha);
    const r2 = await step(deps, r1.claim);
    expect(git(claim.worktree, "rev-parse", "HEAD").trim()).toBe(over.prHead);
    expect(r2.claim.state.sensitive).toBe(true);
    expect(r2.claim.state.stage).toBe("review");
    // A fast-forward drops nothing (spec 005, AC-4).
    expect(logs).toContainEqual({ kind: "worktree-synced", issue: 7, pr: 9, dropped: null, patch: null });
    expect(readdirSync(paths.patches)).toEqual([]);
  }, 60_000);

  it("saves the local commits it drops when the worktree diverged from the PR head (spec 005, AC-3)", async () => {
    const over: { prHead?: string } = {};
    let other = "";
    let local = "";
    const { deps, claim, paths, sha } = await setup(() => ({}), (sha) => ghRoutes(sha, over), (pair, worktree) => {
      git(worktree, "push", "-q", "-u", "origin", "issue-7");
      other = join(pair.root, "other");
      git(pair.root, "clone", "-q", "-b", "issue-7", pair.origin, other);
      writeFileSync(join(other, "remote.txt"), "pushed from elsewhere\n");
      git(other, "add", "-A");
      git(other, "commit", "-q", "-m", "remote change");
      git(other, "push", "-q", "origin", "issue-7");
      over.prHead = git(other, "rev-parse", "HEAD").trim();
      writeFileSync(join(worktree, "local.txt"), "local only\n");
      git(worktree, "add", "local.txt");
      git(worktree, "commit", "-q", "-m", "local change");
      local = git(worktree, "rev-parse", "HEAD").trim();
    });
    const atMerge: Claim = { ...claim, state: { ...claim.state, stage: "merge", pr: { number: 9, head_sha: sha } } };
    await writeClaim(paths, atMerge);
    const logs: Record<string, unknown>[] = [];
    deps.log = (r) => { logs.push(r); };
    const r1 = await step(deps, atMerge);
    expect(r1.claim.state.stage).toBe("verify");
    await step(deps, r1.claim);
    expect(git(claim.worktree, "rev-parse", "HEAD").trim()).toBe(over.prHead);
    const saved = readdirSync(paths.patches).filter((f) => /^7-.*\.patch$/.test(f));
    expect(saved).toHaveLength(1);
    const patchPath = join(paths.patches, saved[0]);
    const text = readFileSync(patchPath, "utf8");
    expect(text).toContain("local.txt");
    expect(text).not.toContain("remote.txt");
    expect(logs).toContainEqual({ kind: "worktree-synced", issue: 7, pr: 9, dropped: local, patch: patchPath, rebased: false });
    expect(logs.find((r) => r.kind === "recovered-commits")).toBeUndefined();
    // The patch applies onto the remote head it was cut against.
    git(other, "am", patchPath);
    expect(readFileSync(join(other, "local.txt"), "utf8")).toBe("local only\n");
  }, 60_000);

  it("saves the local commits it drops when the worktree diverged from the PR head (spec 415 AC-4, bytes)", async () => {
    const over: { prHead?: string } = {};
    let other = "";
    let local = "";
    const { deps, claim, paths, sha } = await setup(() => ({}), (sha) => ghRoutes(sha, over), (pair, worktree) => {
      git(worktree, "push", "-q", "-u", "origin", "issue-7");
      other = join(pair.root, "other");
      git(pair.root, "clone", "-q", "-b", "issue-7", pair.origin, other);
      writeFileSync(join(other, "remote.txt"), "pushed from elsewhere\n");
      git(other, "add", "-A");
      git(other, "commit", "-q", "-m", "remote change");
      git(other, "push", "-q", "origin", "issue-7");
      over.prHead = git(other, "rev-parse", "HEAD").trim();
      writeFileSync(join(worktree, "local.txt"), PROBE);
      git(worktree, "add", "local.txt");
      git(worktree, "commit", "-q", "-m", "local change");
      local = git(worktree, "rev-parse", "HEAD").trim();
    });
    const atMerge: Claim = { ...claim, state: { ...claim.state, stage: "merge", pr: { number: 9, head_sha: sha } } };
    await writeClaim(paths, atMerge);
    const logs: Record<string, unknown>[] = [];
    deps.log = (r) => { logs.push(r); };
    const r1 = await step(deps, atMerge);
    expect(r1.claim.state.stage).toBe("verify");
    await step(deps, r1.claim);
    expect(git(claim.worktree, "rev-parse", "HEAD").trim()).toBe(over.prHead);
    const saved = readdirSync(paths.patches).filter((f) => /^7-.*\.patch$/.test(f));
    expect(saved).toHaveLength(1);
    const patchPath = join(paths.patches, saved[0]);
    // The patch applies onto the remote head it was cut against.
    git(other, "am", patchPath);
    expect(readFileSync(join(other, "local.txt")).equals(PROBE)).toBe(true);
  }, 60_000);

  it("refuses an implement result whose PR is not issue-7 into main (I1, AC-10; spec 006 AC-1)", async () => {
    const { deps, claim, gh } = await setup((sha) => ({ plan: [plan], implement: [impl(sha), impl(sha)] }), (sha) => ghRoutes(sha, { headRef: "other" }));
    const c = await steps(deps, claim, 4);
    expect(c.state).toMatchObject({ stage: "implement", rescues: 1, rescueRun: true, pr: null });
    expect(c.state.history).toContain("implement attempt 1 failed: result: pr mismatch");
    expect(gh.calls.find((call) => call.method === "PUT")).toBeUndefined();
  }, 60_000);

  it("fails a plain review run returning the conversation shape as a run, not a chain failure, then continues on approve (spec 044 AC-2, spec 091 AC-2)", async () => {
    const { deps, claim, gh, adapter, sha } = await setup(() => ({ review: [settled, approve] }), undefined);
    const logs: Record<string, unknown>[] = [];
    deps.log = (r) => { logs.push(r); };
    const c: Claim = { ...claim, state: { ...claim.state, stage: "review", attempt: 1, plan: plan as never, pr: { number: 9, head_sha: sha } } };
    const r = await step(deps, c);
    expect(r.claim.state.history).toContain(`review attempt 1 failed: result: invalid: ${outside}`);
    expect(r.claim.state).toMatchObject({ stage: "review", attempt: 2, chainFailures: null, chainErrors: 0 });
    expect(logs.filter((l) => l.kind === "chain-error" || l.kind === "pending-work-failing")).toEqual([]);
    expect(gh.calls.some((x) => /\/pulls\/9\/(reviews|merge)/.test(x.url))).toBe(false);
    const r2 = await step(deps, r.claim);
    expect(adapter.ran.filter((x: string) => x.startsWith("review:"))).toHaveLength(2);
    expect(r2.claim.state.history.some((h: string) => h.startsWith("review attempt 2 failed"))).toBe(false);
    expect(r2.claim.state).toMatchObject({ stage: "merge", chainFailures: null, chainErrors: 0 });
  }, 60_000);

  it("fails an implement run returning the conversation shape with the same reason, not pr mismatch (spec 044 AC-3)", async () => {
    const { deps, claim, gh } = await setup(() => ({ plan: [plan], implement: [settled] }));
    let c2 = claim;
    let before = 0;
    for (let i = 0; i < 6 && !c2.state.history.some((h: string) => h.startsWith("implement attempt 1 failed")); i++) {
      before = gh.calls.length;
      c2 = (await step(deps, c2)).claim;
    }
    expect(c2.state.history).toContain(`implement attempt 1 failed: result: invalid: ${outside}`);
    expect(c2.state.history.some((h: string) => h.endsWith("result: pr mismatch"))).toBe(false);
    expect(gh.calls.slice(before).some((x) => x.url.includes("/pulls/"))).toBe(false);
  }, 60_000);

  it("waits without running anything while the claim's stage scope is still active (I2)", async () => {
    const { deps, claim, adapter, paths } = await setup(() => ({ plan: [plan] }));
    const asked: string[] = [];
    const stopped: string[] = [];
    deps.systemdScope = true;
    deps.unitActive = async (u) => { asked.push(u); return true; };
    deps.stopUnit = async (u) => { stopped.push(u); };
    const running: Claim = { ...claim, run_id: "7-plan-1-20261012T120000", state: { ...claim.state, stage: "plan" } };
    await writeClaim(paths, running);
    const r = await step(deps, running);
    expect(r.status).toBe("waiting");
    expect(r.claim.state.stage).toBe("plan");
    expect(asked).toEqual(["panelator-stage-7-plan-1-20261012T120000"]);
    expect(adapter.ran).toEqual([]);
    expect(stopped).toEqual([]);
    expect((await readClaim(paths, 7))?.run_id).toBe("7-plan-1-20261012T120000");
  }, 60_000);

  it("persists the real run id and stops the stage scope after a timeout (I2, AC-23)", async () => {
    const { deps, claim, paths, pair } = await setup(() => ({}));
    const stopped: string[] = [];
    const seenRunIds: (string | null)[] = [];
    deps.systemdScope = true;
    deps.systemdRunBin = fakeSystemdRun(pair.root);
    deps.now = () => new Date("2026-10-12T12:00:00Z");
    deps.stopUnit = async (u) => { stopped.push(u); seenRunIds.push((await readClaim(paths, 7))?.run_id ?? null); };
    deps.stages = { ...deps.stages, plan: { ...deps.stages.plan, bounds: { ...deps.stages.plan.bounds, timeout_min: 1 / 60 } } };
    deps.adapterFor = () => ({
      harness: "fake",
      buildCommand: (run) => ({ argv: [process.execPath, script, events, run.resultPath, "0", "30000"], env: {} }),
      judge: (_e, _x, timedOut) => timedOut ? { outcome: "timeout", reason: "stage timeout", apiErrorStatus: null, finalText: null } : { outcome: "failed", reason: "x", apiErrorStatus: null, finalText: null },
      usage: () => ({ cost_usd: null, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, turns: 0, tool_calls: 0 }),
    });
    const planning = (await step(deps, claim)).claim;
    const timedOut = await step(deps, planning);
    // Spec 169 AC-8: the driver marks the wall-clock timeout, and the plan is run again without counting it.
    expect(lastEvent()).toMatchObject({ type: "stage_failed", stage: "plan", timeout: true });
    expect(timedOut.claim.state).toMatchObject({ stage: "plan", attempt: 1, timeoutRetries: 1, planFailures: 0 });
    expect(stopped[0]).toBe("panelator-stage-7-plan-1-20261012T120000");
    expect(seenRunIds[0]).toBe("7-plan-1-20261012T120000");
    expect(readdirSync(paths.runs)).toContain("7-plan-1-20261012T120000");
  }, 60_000);

  it("does not mark a run that exits non-zero as a timeout (spec 169 AC-8)", async () => {
    const { deps, claim } = await setup(() => ({ plan: [] }));
    const planning = (await step(deps, claim)).claim;
    await step(deps, planning);
    expect(lastEvent()).toMatchObject({ type: "stage_failed", stage: "plan" });
    expect(lastEvent()).not.toHaveProperty("timeout");
  }, 60_000);

  it("checks a no-domain waiting result without applying I4 (spec 391 AC-3)", async () => {
    const { deps, claim } = await setup(() => ({ plan: [{ verdict: "waiting", waits_for: [7], reason: "needs work" }] }));
    const c = await steps(deps, claim, 2);
    expect(lastEvent()).toMatchObject({ type: "stage_failed", stage: "plan", reason: expect.stringMatching(/^waiting: #7 is this issue/) });
    expect(c.state.history.join("\n")).not.toContain("profile not available");
  }, 60_000);

  it("fails a plan whose domain names a profile that does not exist, retrying once then escalating (I4; spec 006 AC-1)", async () => {
    const infra = { ...plan, domain: "infra" };
    const { deps, claim, adapter, notifications } = await setup(() => ({ plan: [infra, { ...infra }] }));
    const c = await steps(deps, claim, 3);
    expect(adapter.ran).toEqual(["plan:claude-fable-5-2", "plan:claude-fable-5-2"]);
    expect(c.state).toMatchObject({ stage: "plan", rescues: 1, rescueRun: true });
    expect(c.state.history.at(-1)).toContain("profile not available: infra (implementation profiles: backend, firmware, web-ui, widget)");
    expect(notifications).toEqual([]);
  }, 60_000);

  it("refuses a plan whose domain names a stage profile at the result schema (spec 077 AC-2; spec 154 AC-1)", async () => {
    const spec = { ...plan, domain: "spec" };
    const { deps, claim, adapter } = await setup(() => ({ plan: [spec, { ...spec }] }));
    const c = await steps(deps, claim, 3);
    expect(adapter.ran).toEqual(["plan:claude-fable-5-2", "plan:claude-fable-5-2"]);
    // plan-result.json's domain enum refuses a stage profile before the I4 check runs, so the plan fails as an invalid result.
    expect(c.state.history.at(-1)).toContain("result: invalid");
    expect(c.state.history.at(-1)).not.toContain("profile not available");
    expect(c.state).toMatchObject({ stage: "plan", rescues: 1, rescueRun: true });
  }, 60_000);
});
describe("driver: escalation (spec 006 AC-1 to AC-5, AC-7)", () => {
  it("runs the rescue on the rescue model with the history in its prompt, and mirrors the counts to the ledger (AC-1, AC-7)", async () => {
    const { deps, claim, adapter, paths } = await setup(() => ({ plan: [] }));
    // The plan stage's own model is the configured rescue model, so a distinct id shows which one ran.
    deps.cfg = { ...deps.cfg, rescue_model: "claude-rescue-test" };
    const c = await steps(deps, claim, 4);
    expect(adapter.ran).toEqual(["plan:claude-fable-5-2", "plan:claude-fable-5-2", "plan:claude-rescue-test"]);
    expect(c.state.rescues).toBe(1);
    expect(JSON.parse(readFileSync(ledgerFile(paths), "utf8")).rescues).toBe(1);
    const rescue = readdirSync(paths.runs).find((d) => d.startsWith("7-plan-1-") && d.includes("-rescue"))!;
    expect(readFileSync(join(paths.runs, rescue, "prompt.md"), "utf8")).toContain("plan: failed twice");
  }, 60_000);

  it("runs a rescued implement on the rescue model, not the stage's own (AC-1)", async () => {
    const { deps, claim, adapter } = await setup(() => ({ plan: [plan], implement: [] }));
    await steps(deps, claim, 5);
    expect(adapter.ran).toEqual(["plan:claude-fable-5-2", "implement:claude-sonnet-5-5", "implement:claude-sonnet-5-5", "implement:claude-fable-5-2"]);
  }, 60_000);

  it("re-plans with PR 9 open: comments on it, closes it and deletes issue-7 from the action, saving its branch as a patch (AC-2, review focus 6, C10)", async () => {
    const { deps, claim, gh, paths, sha } = await setup(() => ({ fix: [] }), undefined, (_pair, wt) => {
      commitIn(wt, { "feature.txt": "f\n" });
      git(wt, "push", "-q", "-u", "origin", "issue-7");
    });
    const c = at(claim, { stage: "fix", plan: plan as never, pr: { number: 9, head_sha: sha }, rescues: 1, pendingFixInput: "Fix it." });
    await writeClaim(paths, c);
    const r = await step(deps, c);
    expect(writes(gh)).toEqual(["POST /repos/o/r/issues/9/comments", "PATCH /repos/o/r/pulls/9", "DELETE /repos/o/r/git/refs/heads/issue-7"]);
    expect(gh.calls.find((x) => x.method === "PATCH")?.body).toEqual({ state: "closed" });
    expect(r.claim.state).toMatchObject({ stage: "plan", pr: null, replans: 1, fixes: 0 });
    expect((await readClaim(paths, 7))?.state.pr).toBeNull();
    expect(JSON.parse(readFileSync(ledgerFile(paths), "utf8")).replans).toBe(1);
    const saved = readdirSync(paths.patches).filter((f) => f.includes("closed-pr"));
    expect(saved).toHaveLength(1);
    expect(readFileSync(join(paths.patches, saved[0]), "utf8")).toContain("feature.txt");
  }, 60_000);

  it("abandons in order: both PRs closed from their own branches, a comment with no @, abandoned before -in-progress, one finding, one notification, ledger archived (AC-5, C10, C11)", async () => {
    let issueSha = "";
    let pair!: ReturnType<typeof repoPair>;
    // Spec 474: deletingRoutes removes a closed PR's branch from the fake origin as GitHub does, so the cleanup finds nothing.
    const { deps, claim, gh, paths, notifications, sha } = await setup(() => ({ fix: [] }), (sha) => deletingRoutes(() => pair, sha, {}), (p, wt) => {
      pair = p;
      issueSha = commitIn(wt, { "issue.txt": "i\n" });
      git(wt, "push", "-q", "-u", "origin", "issue-7");
      git(wt, "checkout", "-q", "-b", "spec-7", "origin/main");
      commitIn(wt, { "specs/010-thing/notes.md": "notes\n" });
      git(wt, "push", "-q", "-u", "origin", "spec-7");
    });
    const c = at(claim, {
      stage: "fix", track: "spec", plan: plan as never, pr: { number: 12, head_sha: sha }, parkedPr: { number: 9, head_sha: issueSha },
      rescues: 1, replans: 1, specRevisions: 1, specRescues: 2, pendingFixInput: "Fix the spec PR.", history: ["review: @someone asked for x"],
      droppedWork: [{ branch: "spec-7", head: "d".repeat(40), prs: [3], patch: "/p/x.patch", at: "2026-12-01T00:00:00.000Z" }],
    });
    await writeClaim(paths, c);
    const r = await step(deps, c);
    expect(r.status).toBe("ended");
    expect(writes(gh)).toEqual([
      "POST /repos/o/r/issues/12/comments", "PATCH /repos/o/r/pulls/12", "DELETE /repos/o/r/git/refs/heads/spec-7",
      "POST /repos/o/r/issues/9/comments", "PATCH /repos/o/r/pulls/9", "DELETE /repos/o/r/git/refs/heads/issue-7",
      "POST /repos/o/r/issues/7/comments", "POST /repos/o/r/issues/7/labels", "DELETE /repos/o/r/issues/7/labels/in-progress",
    ]);
    const comment = String((gh.calls.find((x) => x.url === "/repos/o/r/issues/7/comments")?.body as { body: string }).body);
    expect(comment).not.toContain("@");
    expect(comment).toContain("(at)someone");
    expect(comment).toMatch(/`runs\/7-fix-1-\d{8}T\d{6}`/);
    expect(gh.calls.find((x) => x.url === "/repos/o/r/issues/7/labels")?.body).toEqual({ labels: ["abandoned"] });
    expect(readFileSync(paths.findingsQueue, "utf8").trim().split("\n")).toHaveLength(1);
    expect(notifications.map((n) => n.gate)).toEqual(["abandoned"]);
    // Spec 113 AC-1: the comment names each closed PR and the fresh ledger carries them, with the saved patch and the time.
    expect(comment).toContain(`PR #12 (spec-7 at ${sha}) is closed, not lost: its commits are saved as a patch in the scheduler state directory, and a chain retried after this abandonment starts from it.`);
    expect(comment).toContain(`PR #9 (issue-7 at ${issueSha}) is closed, not lost: its commits are saved as a patch in the scheduler state directory; a retried chain plans again and is pointed to it.`);
    const fresh = JSON.parse(readFileSync(ledgerFile(paths), "utf8")) as { rescues: number; history: string[]; closedWork: { pr: number; branch: string; head: string; patch: string | null; at: string | null }[] };
    expect(fresh.rescues).toBe(0);
    expect(fresh.history).toEqual([]);
    expect(fresh.closedWork.map((w) => [w.pr, w.branch, w.head])).toEqual([[12, "spec-7", sha], [9, "issue-7", issueSha]]);
    for (const w of fresh.closedWork) {
      expect(w.patch).toMatch(/closed-pr(-\d+)?\.patch$/);
      expect(existsSync(w.patch!)).toBe(true);
      expect(w.at).not.toBeNull();
    }
    // Spec 284 AC-2: the work the cleanup dropped is carried into the fresh ledger beside the closed PRs, with fresh counts.
    expect((fresh as unknown as { droppedWork: unknown }).droppedWork).toEqual([{ branch: "spec-7", head: "d".repeat(40), prs: [3], patch: "/p/x.patch", at: "2026-12-01T00:00:00.000Z" }]);
    expect(readdirSync(paths.escalations).some((f) => f.startsWith("7.abandoned-"))).toBe(true);
    expect(await listClaims(paths)).toEqual([]);
    const patches = readdirSync(paths.patches).filter((f) => f.includes("closed-pr")).map((f) => readFileSync(join(paths.patches, f), "utf8"));
    expect(patches).toHaveLength(2);
    expect(patches.filter((p) => p.includes("issue.txt") && !p.includes("notes.md"))).toHaveLength(1);
    expect(patches.filter((p) => p.includes("notes.md") && !p.includes("issue.txt"))).toHaveLength(1);
  }, 60_000);

  it("finishes an abandonment from its pending actions after a crash, repeating none that were done (AC-5, review focus 11, D11)", async () => {
    const { deps, claim, gh, paths, notifications } = await setup(() => ({}));
    const pendingActions: Action[] = [
      { type: "label", add: ["abandoned"], remove: ["in-progress"] },
      { type: "finding", stage: "plan", finding: { what: "issue abandoned after the escalation path", where: "issue #7", evidence: "e", noticed_how: "scheduler escalation" } },
      { type: "notify", gate: "abandoned", label: "abandoned", text: "Issue #7 abandoned." },
      { type: "done" },
    ];
    const c = at(claim, { stage: "abandoned" }, { pendingActions });
    await writeClaim(paths, c);
    // The first try dies at the notification: the claim keeps only what was not done.
    let fail = true;
    deps.notifier = { notify: async (n) => { if (fail) { fail = false; throw new Error("crash"); } notifications.push(n); } };
    await expect(step(deps, c)).rejects.toThrow("crash");
    const left = (await readClaim(paths, 7))!;
    expect(left.pendingActions?.map((a) => a.type)).toEqual(["notify", "done"]);
    const r = await step(deps, left);
    expect(r.status).toBe("ended");
    expect(writes(gh)).toEqual(["POST /repos/o/r/issues/7/labels", "DELETE /repos/o/r/issues/7/labels/in-progress"]);
    expect(readFileSync(paths.findingsQueue, "utf8").trim().split("\n")).toHaveLength(1);
    expect(notifications).toHaveLength(1);
    expect(await readClaim(paths, 7)).toBeNull();
  }, 60_000);

  it("saves the last run's uncommitted work and unpushed commits before an abandonment removes the worktree (spec 005)", async () => {
    const lastRun = (run: StageRun) => {
      commitIn(run.worktree, { "work.txt": "w\n" });
      writeFileSync(join(run.worktree, "dirty.txt"), "d\n");
      return undefined; // the run fails
    };
    const { deps, claim, paths } = await setup(() => ({ plan: [lastRun] }));
    const c = at(claim, { stage: "plan", rescueRun: true, rescues: 1, replans: 1, specRevisions: 1 });
    await writeClaim(paths, c);
    const r = await step(deps, c);
    expect(r.status).toBe("ended");
    expect(existsSync(claim.worktree)).toBe(false);
    const saved = (kind: string) => readdirSync(paths.patches).filter((f) => f.includes(kind)).map((f) => readFileSync(join(paths.patches, f), "utf8"));
    expect(saved("abandoned-uncommitted")).toEqual([expect.stringContaining("dirty.txt")]);
    expect(saved("abandoned-commits")).toEqual([expect.stringContaining("work.txt")]);
  }, 60_000);

  describe("spec 474: an abandonment drops the branches the issue's chain left on origin", () => {
    type Pair = ReturnType<typeof repoPair>;
    const ABANDONED_AT = { rescues: 1, replans: 1, specRevisions: 1, specRescues: 2 };
    const AC2 = "Closed by the scheduler: this PR is from a failed attempt at issue #7, and the issue was abandoned after its escalation path. Its commits are saved as a patch, and a retried chain is pointed to it.";
    const onOrigin = (pair: Pair, branch: string) => git(pair.origin, "for-each-ref", `refs/heads/${branch}`).trim() !== "";
    /** Pushes one commit to `branch` on origin from a scratch clone, as a failed attempt leaves it. */
    const leave = (pair: Pair, branch: string) => {
      const scratch = join(pair.root, `left-${branch}`);
      git(pair.root, "clone", "-q", pair.origin, scratch);
      git(scratch, "checkout", "-q", "-b", branch);
      commitIn(scratch, { [`${branch}.txt`]: `${branch}\n` }, `${branch} attempt`);
      git(scratch, "push", "-q", "origin", branch);
    };
    /** Deleting routes, with open PR lookups answered by head branch and an optional refusal of a PR's closing. */
    const routesFor = (getPair: () => Pair, open: Record<string, number>, refuse?: number) => (sha: string): Route[] => [
      { method: "GET", path: /^\/repos\/o\/r\/pulls$/, reply: (_m, _b, url) => {
        const head = (url.searchParams.get("head") ?? "").replace(/^o:/, "");
        return { body: url.searchParams.get("state") === "open" && open[head] ? [{ number: open[head] }] : [] };
      } },
      ...(refuse ? [{ method: "PATCH", path: new RegExp(`^/repos/o/r/pulls/${refuse}$`), reply: () => ({ status: 403, body: { message: "refused" } }) } satisfies Route] : []),
      ...deletingRoutes(getPair, sha, {}),
    ];
    const collect = (deps: { log: (r: Record<string, unknown>) => void }) => {
      const logs: Record<string, unknown>[] = [];
      deps.log = (r) => { logs.push(r); };
      return (kind: string) => logs.filter((r) => r.kind === kind);
    };
    const archived = (paths: { escalations: string }) => readdirSync(paths.escalations).filter((f) => f.startsWith("7.abandoned-")).map((f) => JSON.parse(readFileSync(join(paths.escalations, f), "utf8")));
    const pushIssueBranch = (run: StageRun) => {
      commitIn(run.worktree, { "work.txt": "w\n" });
      git(run.worktree, "push", "-q", "origin", "HEAD:refs/heads/issue-7");
      return undefined;
    };

    it("drops the chain's branch with an open PR: the comment, the closing, the deletion, the patch, the record in both ledgers (AC-1 to AC-3)", async () => {
      let pair!: Pair;
      const { deps, claim, gh, paths } = await setup(() => ({ plan: [pushIssueBranch] }), routesFor(() => pair, { "issue-7": 9 }), (p) => { pair = p; });
      const of = collect(deps);
      const c = at(claim, { stage: "plan", rescueRun: true, ...ABANDONED_AT });
      await writeClaim(paths, c);
      const r = await step(deps, c);
      expect(r.status).toBe("ended");
      const all = writes(gh);
      const from = all.indexOf("DELETE /repos/o/r/issues/7/labels/in-progress") + 1;
      expect(all.slice(from)).toEqual(["POST /repos/o/r/issues/9/comments", "PATCH /repos/o/r/pulls/9", "DELETE /repos/o/r/git/refs/heads/issue-7"]);
      expect(gh.calls.find((x) => x.url === "/repos/o/r/issues/9/comments")?.body).toEqual({ body: AC2 });
      const saved = readdirSync(paths.patches).filter((f) => f.includes("stale-branch"));
      expect(saved).toHaveLength(1);
      const entry = { branch: "issue-7", prs: [9], patch: expect.stringContaining("stale-branch") };
      expect(archived(paths)[0].droppedWork).toEqual([expect.objectContaining(entry)]);
      expect(JSON.parse(readFileSync(ledgerFile(paths), "utf8")).droppedWork).toEqual([expect.objectContaining(entry)]);
      expect(of("stale-branch-dropped")).toEqual([expect.objectContaining({ issue: 7, branch: "issue-7", prs: [9], abandoned: true })]);
      expect(of("stale-branch-dropped")[0]).not.toHaveProperty("held");
      expect(await readClaim(paths, 7)).toBeNull();
      expect(onOrigin(pair, "issue-7")).toBe(false);
    }, 60_000);

    it("drops issue-7 on the spec track when no PR is open from it (AC-1)", async () => {
      let pair!: Pair;
      const { deps, claim, paths } = await setup(() => ({ fix: [] }), routesFor(() => pair, {}), (p) => { pair = p; leave(p, "issue-7"); });
      const c = at(claim, { stage: "fix", track: "spec", pr: null, pendingFixInput: "x", ...ABANDONED_AT });
      await writeClaim(paths, c);
      const r = await step(deps, c);
      expect(r.status).toBe("ended");
      expect(onOrigin(pair, "issue-7")).toBe(false);
      const dropped = JSON.parse(readFileSync(ledgerFile(paths), "utf8")).droppedWork;
      expect(dropped).toEqual([expect.objectContaining({ branch: "issue-7", prs: [], patch: expect.stringContaining("stale-branch") })]);
      expect(existsSync(dropped[0].patch)).toBe(true);
    }, 60_000);

    it("does nothing when no branch of the issue is on origin: no write, no record, no fresh ledger (AC-1, AC-3)", async () => {
      const { deps, claim, gh, paths } = await setup(() => ({ fix: [] }));
      const of = collect(deps);
      const c = at(claim, { stage: "fix", track: "spec", pr: null, pendingFixInput: "x", ...ABANDONED_AT });
      await writeClaim(paths, c);
      const r = await step(deps, c);
      expect(r.status).toBe("ended");
      expect(writes(gh).filter((w) => /\/pulls\/|\/git\/refs\//.test(w))).toEqual([]);
      expect(of("stale-branch-dropped")).toEqual([]);
      expect(of("abandon-cleanup-failed")).toEqual([]);
      expect(existsSync(ledgerFile(paths))).toBe(false);
    }, 60_000);

    it("a refused closing is logged, the other branch is still dropped, and the abandonment ends (AC-4)", async () => {
      let pair!: Pair;
      const lastRun = (run: StageRun) => {
        commitIn(run.worktree, { "work.txt": "w\n" });
        git(run.worktree, "push", "-q", "origin", "HEAD:refs/heads/spec-7");
        return undefined;
      };
      const { deps, claim, paths } = await setup(() => ({ fix: [lastRun] }), routesFor(() => pair, { "spec-7": 9 }, 9), (p) => { pair = p; leave(p, "issue-7"); });
      const of = collect(deps);
      const c = at(claim, { stage: "fix", track: "spec", pr: null, pendingFixInput: "x", ...ABANDONED_AT });
      await writeClaim(paths, c);
      const r = await step(deps, c);
      expect(r.status).toBe("ended");
      expect(of("abandon-cleanup-failed")).toEqual([expect.objectContaining({ issue: 7, branch: "spec-7", msg: expect.any(String) })]);
      expect(onOrigin(pair, "issue-7")).toBe(false);
      expect(JSON.parse(readFileSync(ledgerFile(paths), "utf8")).droppedWork.map((d: { branch: string }) => d.branch).sort()).toEqual(["issue-7", "spec-7"]);
      expect(existsSync(claim.worktree)).toBe(false);
      expect(await readClaim(paths, 7)).toBeNull();
    }, 60_000);

    it("a done at another stage leaves the branches of the issue alone (AC-5)", async () => {
      let pair!: Pair;
      const { deps, claim, gh, paths } = await setup(() => ({}), routesFor(() => pair, {}), (p) => { pair = p; leave(p, "issue-7"); });
      const of = collect(deps);
      const c = at(claim, { stage: "done" }, { pendingActions: [{ type: "done" }] });
      await writeClaim(paths, c);
      const r = await step(deps, c);
      expect(r.status).toBe("ended");
      expect(onOrigin(pair, "issue-7")).toBe(true);
      expect(of("stale-branch-dropped")).toEqual([]);
      expect(of("abandon-cleanup-failed")).toEqual([]);
      expect(writes(gh).filter((w) => /git\/refs/.test(w))).toEqual([]);
    }, 60_000);
  });

  it("applies a resumed issue's answered event as a transition: the fix bound re-plans, closing PR 9, recording the answer first (AC-15, T4)", async () => {
    const { deps, claim, gh, paths, sha } = await setup(() => ({}));
    const c = at(claim, { stage: "paused", askingStage: "review", question: Q, fixes: 2, rescues: 1, pr: { number: 9, head_sha: sha }, plan: plan as never }, {
      pendingEvent: { type: "answered", answer: "use a", questionId: 555 },
    });
    await writeClaim(paths, c);
    const r = await step(deps, c);
    expect(writes(gh)).toContain("PATCH /repos/o/r/pulls/9");
    expect(writes(gh)).toContain("DELETE /repos/o/r/git/refs/heads/issue-7");
    expect(JSON.parse(readFileSync(ledgerFile(paths), "utf8")).replans).toBe(1);
    const stored = (await readClaim(paths, 7))!;
    expect(stored.pendingEvent).toBeUndefined();
    expect(stored.state).toMatchObject({ stage: "spec", specMode: "record", track: "spec", answerQuestionIds: [555] });
    expect(JSON.parse(readFileSync(ledgerFile(paths), "utf8")).pendingAnswer).toEqual({ ids: [555], kind: "technical", text: "Question #555: use a" });
    expect(r.claim.pendingEvent).toBeUndefined();
  }, 60_000);
});
describe("driver: PR binding (spec 006)", () => {
  it("does not bind a result to a closed PR (a crash after a re-plan's close_pr)", async () => {
    const { deps, claim, paths, sha } = await setup((sha) => ({ implement: [impl(sha)] }), (sha) => ghRoutes(sha, { prs: { 9: { headRef: "issue-7", head: sha, state: "closed" } } }));
    const c = at(claim, { stage: "implement", plan: plan as never });
    await writeClaim(paths, c);
    expect((await step(deps, c)).claim.state.history).toContain("implement attempt 1 failed: result: pr mismatch");
  }, 60_000);
});
describe("driver: rate limits (spec 006 AC-26)", () => {
  it("postpones a question check whose primary and fallback runs both hit a 429, with a usage record for each", async () => {
    const { deps, claim, paths } = await setup(() => ({}));
    const ran: string[] = [];
    deps.adapterFor = () => ({
      harness: "fake",
      buildCommand: (run) => { ran.push(`${run.stage}:${run.model}`); return { argv: [process.execPath, script, events, run.resultPath, "1", "0"], env: {} }; },
      judge: () => ({ outcome: "failed", reason: "rate limited (429)", apiErrorStatus: 429, finalText: null }),
      usage: () => ({ cost_usd: null, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, tool_calls: 0 }),
    });
    const c = at(claim, { stage: "question-check", question: Q, askingStage: "plan" });
    await writeClaim(paths, c);
    const r = await step(deps, c);
    expect(r.status).toBe("waiting");
    expect(r.claim.state).toMatchObject({ stage: "waiting", resumeStage: "question-check" });
    expect(ran).toEqual(["question-check:openai/gpt-6.1-sol", "question-check:claude-fable-5-2"]);
    const usage = readdirSync(paths.usage).map((f) => JSON.parse(readFileSync(join(paths.usage, f), "utf8")));
    expect(usage.map((u) => [u.stage, u.model]).sort()).toEqual([["question-check", "claude-fable-5-2"], ["question-check", "openai/gpt-6.1-sol"]]);
  }, 60_000);
});
let addedWt = "";
describe("driver: recorded answers in a fix (spec 006 AC-18)", () => {
  const recording = {
    recordAnswer: true, answerQuestionId: 555, answerQuestionIds: [555], answerKind: "technical" as const, recordIds: [555], recordKind: "technical" as const,
    answer: "Question #555: use a", pendingFixInput: "Record the decision.",
  };
  const adr = (wt: string) => ({ head_sha: commitIn(wt, { "docs/decisions/0001-store.md": "Use a. (maintainer answer, question #555)\n" }), addressed: [] });

  it("accepts a recording fix whose ADR carries the mark of each answer still to record, not of every answer of the chain (T3, TI1)", async () => {
    let wt = "";
    const { deps, claim, paths, sha } = await setup(() => ({ fix: [(run: StageRun) => adr(run.worktree)] }), (sha) => ghRoutes(sha, { prs: { 9: { head: () => head(wt) } } }), (_p, w) => { wt = w; });
    const c = at(claim, { stage: "fix", plan: plan as never, pr: { number: 9, head_sha: sha }, ...recording, answerQuestionId: 556, answerQuestionIds: [554, 555, 556], recordIds: [555] });
    await writeClaim(paths, c);
    expect((await step(deps, c)).claim.state.stage).toBe("verify");
  }, 60_000);

  it("fails a recording fix whose diff adds no marked file under docs/decisions/", async () => {
    const { deps, claim, paths, sha } = await setup((sha) => ({ fix: [{ head_sha: sha, addressed: [] }] }));
    const c = at(claim, { stage: "fix", plan: plan as never, pr: { number: 9, head_sha: sha }, ...recording });
    await writeClaim(paths, c);
    const r = await step(deps, c);
    expect(r.claim.state.history).toContain("fix attempt 1 failed: result: answer not recorded under docs/decisions/");
  }, 60_000);

  it("accepts a recording fix that adds the marked ADR, and needs none after a capability answer", async () => {
    let wt = "";
    const { deps, claim, paths, sha } = await setup(() => ({ fix: [(run: StageRun) => adr(run.worktree)] }), (sha) => ghRoutes(sha, { prs: { 9: { head: () => head(wt) } } }), (_p, w) => { wt = w; });
    const c = at(claim, { stage: "fix", plan: plan as never, pr: { number: 9, head_sha: sha }, ...recording });
    await writeClaim(paths, c);
    expect((await step(deps, c)).claim.state.stage).toBe("verify");

    const cap = await setup((sha) => ({ fix: [{ head_sha: sha, addressed: [] }] }));
    const c2 = at(cap.claim, { stage: "fix", plan: plan as never, pr: { number: 9, head_sha: cap.sha }, answer: "fixed the runner", answerQuestionId: 556, answerKind: "capability" });
    await writeClaim(cap.paths, c2);
    expect((await step(cap.deps, c2)).claim.state.stage).toBe("verify");
  }, 60_000);

  it("an ADR the PR adds is in scope (C6); an edit to an ADR on main is in scope only while its mark is verified for this issue (Task 6 ruling)", async () => {
    const added = await setup(() => ({ fix: [(run: StageRun) => ({ head_sha: commitIn(run.worktree, { "docs/decisions/0002-own-call.md": "We chose b: one clearly right answer.\n" }), addressed: [] })] }),
      (sha) => ghRoutes(sha, { prs: { 9: { head: () => head(addedWt) } } }), (_p, w) => { addedWt = w; });
    const ca = at(added.claim, { stage: "fix", plan: plan as never, pr: { number: 9, head_sha: added.sha }, pendingFixInput: "Address the review." });
    await writeClaim(added.paths, ca);
    expect((await step(added.deps, ca)).claim.state.stage).toBe("verify");

    const files = withTopDesign({ "a.txt": "a\n", "specs/010-thing/spec.md": spec, "docs/decisions/0001-store.md": "Use b.\n" }, "specs/010-thing/spec.md");
    for (const logged of [7, 99, 8, null]) {
      let wt = "";
      const { deps, claim, paths, sha } = await setup(() => ({ fix: [(run: StageRun) => adr(run.worktree)] }), (sha) => ghRoutes(sha, { prs: { 9: { head: () => head(wt) } } }), (_p, w) => { wt = w; }, files);
      // 99 is a predecessor of #7: the filer rewrote it into #7 after the answer (spec 145 AC-5).
      if (logged === 99) {
        mkdirSync(dirname(paths.findingsTriage), { recursive: true });
        writeFileSync(paths.findingsTriage, JSON.stringify({ ref: "issue:99", outcome: "rewrite", reason: "r", run_id: "x", at: "2026-11-01T00:00:00Z", issue: 7 }) + "\n");
      }
      if (logged) await appendQuestionLog(paths, { issue: logged, at: "2026-10-20T00:00:00Z", event: "answered", asking_stage: "review", question_comment_id: 555, reply_comment_id: 600, answer: "use a" });
      const c = at(claim, { stage: "fix", plan: plan as never, pr: { number: 9, head_sha: sha }, pendingFixInput: "Address the review." });
      await writeClaim(paths, c);
      const r = await step(deps, c);
      if (logged === 7 || logged === 99) expect(r.claim.state.stage).toBe("verify");
      else {
        expect(r.claim.state.stage).toBe("fix");
        expect(r.claim.state.pendingFixInput).toContain("docs/decisions/0001-store.md: outside plan file scope");
      }
    }
    // Spec 395 AC-3: an answer logged on another issue that the body names stays in scope while the maintainer's reply stands.
    for (const missing of [false, true]) {
      let wt = "";
      const { deps, claim, paths, sha } = await setup(() => ({ fix: [(run: StageRun) => adr(run.worktree)] }),
        (sha) => ghRoutes(sha, { issueBody: "Record it: question #555 on issue #447", replyComments: { 600: { body: "use a", missing } }, prs: { 9: { head: () => head(wt) } } }), (_p, w) => { wt = w; }, files);
      await appendQuestionLog(paths, { issue: 447, at: "2026-10-20T00:00:00Z", event: "answered", asking_stage: "review", question_comment_id: 555, reply_comment_id: 600, answer: "use a" });
      const c = at(claim, { stage: "fix", plan: plan as never, pr: { number: 9, head_sha: sha }, pendingFixInput: "Address the review." });
      await writeClaim(paths, c);
      const r = await step(deps, c);
      if (!missing) expect(r.claim.state.stage).toBe("verify");
      else {
        expect(r.claim.state.stage).toBe("fix");
        expect(r.claim.state.pendingFixInput).toContain("docs/decisions/0001-store.md: outside plan file scope");
      }
    }
  }, 60_000);
});
describe("driver: the chain keeps its work (spec 015)", () => {
  it("undoes its rebase after a postponed run, so three postponed retries write no dropped patch (AC-1, AC-2; issue #35)", async () => {
    const { deps, claim, pair, paths, sha } = await setup(() => ({}), undefined, prBehindMain);
    const adapter = rateLimited({ review: [undefined, undefined, undefined, approve] });
    deps.adapterFor = () => adapter;
    const logs: Record<string, unknown>[] = [];
    deps.log = (r) => { logs.push(r); };
    let c = at(claim, { stage: "review", plan: plan as never, pr: { number: 9, head_sha: sha } });
    await writeClaim(paths, c);
    for (let i = 0; i < 3; i++) {
      const r = await step(deps, c);
      expect(r.claim.state).toMatchObject({ stage: "waiting", resumeStage: "review" });
      // The worktree is back where the preparation found it: the PR's remote head.
      expect(head(claim.worktree)).toBe(sha);
      // The wait is over: the next step starts the review again.
      c = (await step(deps, at(r.claim, { postponedUntil: null }))).claim;
      expect(c.state.stage).toBe("review");
    }
    const r = await step(deps, c);
    expect(adapter.ran).toHaveLength(4);
    expect(r.claim.state.stage).toBe("merge");
    expect(logs.filter((l) => l.kind === "rebase-undone")).toHaveLength(3);
    expect(logs.find((l) => l.kind === "rebase-undone")).toMatchObject({ issue: 7, stage: "review", to: sha });
    expect(logs.filter((l) => l.kind === "worktree-synced" && l.dropped)).toEqual([]);
    expect(patchFiles(paths)).toEqual([]);
    // The review that ran saw the rebased head: main's commit is in it.
    expect(git(claim.worktree, "merge-base", "--is-ancestor", git(pair.repo, "rev-parse", "origin/main").trim(), "HEAD")).toBe("");
  }, 120_000);

  it("keeps a run's own commits: no rebase is undone when the run moved HEAD (AC-1)", async () => {
    const { deps, claim, paths, sha } = await setup(() => ({}), undefined, prBehindMain);
    const adapter = rateLimited({ review: [(run: StageRun) => { commitIn(run.worktree, { "notes.txt": "x\n" }, "run's own commit"); return undefined; }] });
    deps.adapterFor = () => adapter;
    const logs: Record<string, unknown>[] = [];
    deps.log = (r) => { logs.push(r); };
    const c = at(claim, { stage: "review", plan: plan as never, pr: { number: 9, head_sha: sha } });
    await writeClaim(paths, c);
    const r = await step(deps, c);
    expect(r.claim.state.stage).toBe("waiting");
    expect(logs.find((l) => l.kind === "rebase-undone")).toBeUndefined();
    expect(git(claim.worktree, "log", "-1", "--format=%s").trim()).toBe("run's own commit");
  }, 60_000);

  it("drops a rebased head left by a review without saving it as a patch (AC-3)", async () => {
    const { deps, claim, paths, sha } = await setup(() => ({ review: [approve] }), undefined, prBehindMain);
    const logs: Record<string, unknown>[] = [];
    deps.log = (r) => { logs.push(r); };
    const c = at(claim, { stage: "review", plan: plan as never, pr: { number: 9, head_sha: sha } });
    await writeClaim(paths, c);
    const r1 = await step(deps, c);
    const rebased = head(claim.worktree);
    expect(rebased).not.toBe(sha);
    // Verify syncs the worktree to the PR's remote head, which the review did not move.
    await step(deps, at(r1.claim, { stage: "verify" }));
    expect(head(claim.worktree)).toBe(sha);
    expect(logs).toContainEqual({ kind: "worktree-synced", issue: 7, pr: 9, dropped: rebased, patch: null, rebased: true });
    expect(patchFiles(paths)).toEqual([]);
  }, 60_000);

  it("checks a finished run's result again after the step threw, without running the stage again (AC-10)", async () => {
    let pushed = "";
    let failures = 1;
    const routes = (sha: string) => ghRoutes(sha, { prs: { 9: { headRef: "issue-7", head: () => pushed } } }).map((r) =>
      r.method === "GET" && String(r.path) === String(/^\/repos\/o\/r\/pulls\/(\d+)$/) ? { ...r, reply: (m: RegExpExecArray, b: unknown, u: URL) => { if (failures-- > 0) throw dnsFailure(); return r.reply(m, b, u); } } : r);
    const { deps, claim, paths, adapter, gh } = await setup(() => ({
      implement: [(run: StageRun) => { pushed = commitIn(run.worktree, { "a.txt": "done\n" }, "implement"); git(run.worktree, "push", "-q", "-u", "origin", "issue-7"); return impl(pushed); }],
    }), routes);
    // Octokit's retry plugin would retry the failed request; the outage outlasts it.
    deps.gh = new GitHubClient(new Octokit({ auth: "x", throttle: { enabled: false }, request: { fetch: gh.fetch }, retry: { enabled: false } }), "o/r");
    const logs: Record<string, unknown>[] = [];
    deps.log = (r) => { logs.push(r); };
    const c = at(claim, { stage: "implement", plan: plan as never });
    await writeClaim(paths, c);
    await expect(step(deps, c)).rejects.toThrow(/EAI_AGAIN/);
    const kept = (await readClaim(paths, 7))!;
    expect(kept.stageRun).toMatchObject({ stage: "implement", attempt: 1, result: impl(pushed) });
    const r = await step(deps, kept);
    expect(adapter.ran).toEqual(["implement:claude-sonnet-5-5"]);
    expect(logs).toContainEqual(expect.objectContaining({ kind: "stage-result-kept", issue: 7, stage: "implement" }));
    expect(logs.find((l) => l.kind === "stale-branch-dropped" || l.kind === "recovered-commits")).toBeUndefined();
    expect(r.claim.state.pr).toEqual({ number: 9, head_sha: pushed });
    expect(r.claim.stageRun).toBeUndefined();
    expect((await readClaim(paths, 7))!.stageRun).toBeUndefined();
  }, 60_000);

  it("ignores and clears a recorded run of another stage or attempt (AC-10)", async () => {
    const { deps, claim, paths, adapter } = await setup(() => ({ plan: [plan] }));
    const c: Claim = { ...at(claim, { stage: "plan" }), stageRun: { stage: "plan", attempt: 2, run_id: "7-plan-2-x", result: plan, start: "0".repeat(40), security: false, sensitive: false } };
    await writeClaim(paths, c);
    const r = await step(deps, c);
    expect(adapter.ran).toEqual(["plan:claude-fable-5-2"]);
    expect(r.claim.state.stage).toBe("implement");
    expect(r.claim.stageRun).toBeUndefined();
  }, 60_000);

  it("leaves the rebase alone when a postponed run left uncommitted changes (AC-1)", async () => {
    const { deps, claim, paths, sha } = await setup(() => ({}), undefined, prBehindMain);
    const adapter = rateLimited({ review: [(run: StageRun) => { writeFileSync(join(run.worktree, "scratch.txt"), "half done\n"); return undefined; }] });
    deps.adapterFor = () => adapter;
    const logs: Record<string, unknown>[] = [];
    deps.log = (r) => { logs.push(r); };
    const c = at(claim, { stage: "review", plan: plan as never, pr: { number: 9, head_sha: sha } });
    await writeClaim(paths, c);
    const r = await step(deps, c);
    expect(r.claim.state.stage).toBe("waiting");
    expect(logs.find((l) => l.kind === "rebase-undone")).toBeUndefined();
    expect(head(claim.worktree)).not.toBe(sha);
    expect(readFileSync(join(claim.worktree, "scratch.txt"), "utf8")).toBe("half done\n");
  }, 60_000);

  it("undoes the rebase after a failed (not postponed) run too, and the retry drops nothing (AC-1)", async () => {
    const { deps, claim, paths, sha, adapter } = await setup(() => ({ review: [undefined, approve] }), undefined, prBehindMain);
    const logs: Record<string, unknown>[] = [];
    deps.log = (r) => { logs.push(r); };
    const c = at(claim, { stage: "review", plan: plan as never, pr: { number: 9, head_sha: sha } });
    await writeClaim(paths, c);
    const r1 = await step(deps, c);
    expect(r1.claim.state).toMatchObject({ stage: "review", attempt: 2 });
    expect(head(claim.worktree)).toBe(sha);
    expect(logs.filter((l) => l.kind === "rebase-undone")).toHaveLength(1);
    await step(deps, r1.claim);
    expect(adapter.ran).toHaveLength(2);
    expect(logs.filter((l) => l.kind === "worktree-synced" && l.dropped)).toEqual([]);
    expect(patchFiles(paths)).toEqual([]);
  }, 60_000);

  it("re-applies the recorded run's event when an action after the transition threw, without running the stage again (AC-10)", async () => {
    let failures = 1;
    const routes = (sha: string) => ghRoutes(sha).map((r) =>
      r.method === "POST" && String(r.path) === String(/^\/repos\/o\/r\/issues\/\d+\/comments$/)
        ? { ...r, reply: (m: RegExpExecArray, b: unknown, u: URL) => { if (u.pathname.endsWith("/issues/9/comments") && failures-- > 0) throw dnsFailure(); return r.reply(m, b, u); } } : r);
    const { deps, claim, paths, adapter, gh, sha } = await setup(() => ({ review: [{ verdict: "changes_requested", findings_on_pr: [{ criterion: "AC-1", file: "a.txt", line: 1, scenario: "z" }], declined_to_judge: [] }] }), routes);
    deps.gh = new GitHubClient(new Octokit({ auth: "x", throttle: { enabled: false }, request: { fetch: gh.fetch }, retry: { enabled: false } }), "o/r");
    const logs: Record<string, unknown>[] = [];
    deps.log = (r) => { logs.push(r); };
    // The fix loop is spent and so is the rescue: changes requested re-plan, closing PR 9 (its comment fails the first time).
    const c = at(claim, { stage: "review", plan: plan as never, pr: { number: 9, head_sha: sha }, fixes: 2, rescues: 1 });
    await writeClaim(paths, c);
    await expect(step(deps, c)).rejects.toThrow(/EAI_AGAIN/);
    const kept = (await readClaim(paths, 7))!;
    expect(kept.state.stage).toBe("review");
    expect(kept.stageRun?.stage).toBe("review");
    const r = await step(deps, kept);
    expect(adapter.ran).toEqual(["review:claude-opus-5-5"]);
    expect(logs).toContainEqual(expect.objectContaining({ kind: "stage-result-kept", stage: "review" }));
    expect(logs).toContainEqual(expect.objectContaining({ kind: "pr-closed", pr: 9 }));
    expect(r.claim.state).toMatchObject({ stage: "plan", replans: 1, pr: null });
    expect(gh.calls.filter((x) => x.method === "POST" && x.url === "/repos/o/r/issues/9/comments")).toHaveLength(2);
  }, 60_000);
});
describe("driver: a full volume postpones runs (spec 059)", () => {
  it("refuses the launch before the worktree is synced: no run, no claim run_id, ENOSPC with the exact message (AC-3)", async () => {
    const { deps, claim, paths, pair } = await setup(() => ({}));
    const planning = (await step(deps, claim)).claim;
    expect(planning.state.stage).toBe("plan");
    // A marker commit on origin that syncWorktree would fetch and reset to.
    git(pair.repo, "commit", "--allow-empty", "-q", "-m", "marker");
    git(pair.repo, "push", "-q", "origin", "HEAD:main");
    const before = head(claim.worktree);
    const adapter = scriptedAdapter({});
    deps.adapterFor = () => adapter;
    deps.freeSpace = async (path) => ({ bytes: path === paths.root ? 100 * 2 ** 20 : 20 * 2 ** 30, inodes: 5000 });
    await expect(step(deps, planning)).rejects.toMatchObject({
      code: "ENOSPC",
      message: `host space low: ${paths.root} has 100 MiB free and 5000 free inodes (floor 512 MiB, 1000 inodes)`,
    });
    expect(adapter.ran).toEqual([]);
    expect(readdirSync(paths.runs)).toEqual([]);
    expect(head(claim.worktree)).toBe(before);
    expect((await readClaim(paths, 7))?.run_id).toBeNull();
  }, 60_000);

  it("rejects a host-refused run that ended ok: no stageRun, no result applied, the rebase undone (AC-4)", async () => {
    const { deps, claim, paths, sha } = await setup(() => ({}), undefined, prBehindMain);
    const base = rateLimited({ review: [approve] });
    const adapter = { ...base, hostRefusal: () => "ENOSPC" };
    deps.adapterFor = () => adapter;
    const logs: Record<string, unknown>[] = [];
    deps.log = (r) => { logs.push(r); };
    const c = at(claim, { stage: "review", plan: plan as never, pr: { number: 9, head_sha: sha } });
    await writeClaim(paths, c);
    await expect(step(deps, c)).rejects.toMatchObject({ code: "ENOSPC", message: expect.stringMatching(/^host refused every shell command in run 7-review-1-/) });
    expect(logs.find((l) => l.kind === "stage-host-refused")).toMatchObject({ issue: 7, stage: "review", attempt: 1, cause: "ENOSPC" });
    expect(logs.find((l) => l.kind === "rebase-undone")).toMatchObject({ stage: "review", to: sha });
    expect(head(claim.worktree)).toBe(sha);
    const saved = await readClaim(paths, 7);
    expect(saved?.stageRun).toBeUndefined();
    expect(saved?.run_id).toBeNull();
    expect(adapter.ran).toHaveLength(1);
    // The usage record was written: the tokens were spent.
    expect(readdirSync(paths.usage)).toHaveLength(1);
  }, 60_000);

  it("keeps the asking session of a host-refused resumed run, and the next step resumes it (spec 124 AC-1)", async () => {
    const { deps, claim, paths, sha } = await setup(() => ({}), undefined, prBehindMain);
    const base = scriptedAdapter({ review: [approve, approve] });
    const resumes: StageRun["resume"][] = [];
    const record: typeof base = { ...base, buildCommand: (run) => { resumes.push(run.resume); return base.buildCommand(run); } };
    deps.adapterFor = () => ({ ...record, hostRefusal: () => "ENOSPC" });
    const logs: Record<string, unknown>[] = [];
    deps.log = (r) => { logs.push(r); };
    const session = { harness: "fake" as const, model: "m", session_id: "asking-session", worktree: claim.worktree };
    const c = at(claim, { stage: "review", plan: plan as never, pr: { number: 9, head_sha: sha }, answer: "Question #1: done", resumeSession: session });
    await writeClaim(paths, c);
    await writeLedger(paths, 7, ledgerOf(c.state));
    const ledgerBefore = readFileSync(ledgerFile(paths), "utf8");
    await expect(step(deps, c)).rejects.toMatchObject({ code: "ENOSPC" });
    expect(c.state.resumeSession).toEqual(session);
    const saved = (await readClaim(paths, 7))!;
    expect(saved.state.resumeSession).toEqual(session);
    expect(saved.state).toMatchObject({ attempt: c.state.attempt, rescueRun: false });
    expect(saved.state.conversation ?? null).toBeNull();
    expect(saved.stageRun).toBeUndefined();
    expect(saved.run_id).toBeNull();
    expect(readFileSync(ledgerFile(paths), "utf8")).toBe(ledgerBefore);
    expect(logs.filter((l) => l.kind === "stage-host-refused")).toHaveLength(1);
    const refusedRun = (logs.find((l) => l.kind === "stage-host-refused") as { run_id: string }).run_id;

    deps.adapterFor = () => record;
    logs.length = 0;
    await step(deps, saved);
    expect(resumes.map((r) => r?.sessionId)).toEqual(["asking-session", "asking-session"]);
    const runId = (logs.find((l) => l.kind === "stage") as { run_id: string }).run_id;
    expect(runId).not.toBe(refusedRun);
    // Spec 205 AC-2: the PR's branch is left behind the moved main, and the reply prompt says so before the Continue line.
    expect(readFileSync(join(paths.runs, runId, "prompt.md"), "utf8")).toMatch(/^Question #1: done\n\n`origin\/main` moved since this stage asked[^]*because a pull request is bound to this branch\.[^]*\n\nContinue review in work mode\./);
    const usage = readdirSync(paths.usage).map((f) => JSON.parse(readFileSync(join(paths.usage, f), "utf8")));
    expect(usage.find((u) => u.run_id === runId)).toMatchObject({ resumed_session_id: "asking-session" });
    // The resumed preparation: no rebase onto the moved main, so none to undo.
    expect(head(claim.worktree)).toBe(sha);
    expect(logs.filter((l) => l.kind === "rebase-undone" || l.kind === "worktree-synced")).toEqual([]);
  }, 60_000);

  /** Spec 124: a claim with an asking session; `resumes` records what each run was given. */
  async function resumed(adapter: ReturnType<typeof scriptedAdapter>, patch: Partial<ChainState> = {}) {
    const w = await setup(() => ({}), undefined, prBehindMain);
    const resumes: StageRun["resume"][] = [];
    const record: typeof adapter = { ...adapter, buildCommand: (run) => { resumes.push(run.resume); return adapter.buildCommand(run); } };
    w.deps.adapterFor = () => record;
    const logs: Record<string, unknown>[] = [];
    w.deps.log = (r) => { logs.push(r); };
    const session = { harness: "fake" as const, model: "m", session_id: "asking-session", worktree: w.claim.worktree };
    const c = at(w.claim, { stage: "review", plan: plan as never, pr: { number: 9, head_sha: w.sha }, answer: "Question #1: done", resumeSession: session, ...patch });
    await writeClaim(w.paths, c);
    return { ...w, c, session, resumes, logs, record };
  }

  it("keeps the session of a host-refused conversation turn, and the next turn resumes it (spec 124 AC-1)", async () => {
    const w = await resumed(scriptedAdapter({ plan: [settled, settled] }));
    const q: Question = { kind: "product", question: "Which layout?", options: [{ label: "second", cost: "none" }], recommendation: "second" };
    const paused = { ...w.c.state, stage: "paused" as const, question: q, askingStage: "plan" as const };
    const c = { ...w.c, state: transition(paused, { type: "answered", answer: "second", questionId: 1 }).state };
    expect(c.state.conversation).toBeTruthy();
    await writeClaim(w.paths, c);
    w.deps.adapterFor = () => ({ ...w.record, hostRefusal: () => "ENOSPC" });
    await expect(step(w.deps, c)).rejects.toMatchObject({ code: "ENOSPC" });
    expect(c.state.resumeSession).toEqual(w.session);
    const saved = (await readClaim(w.paths, 7))!;
    expect(saved.state.resumeSession).toEqual(w.session);
    expect(saved.state.conversation?.retried).toBeFalsy();
    w.deps.adapterFor = () => w.record;
    const r = await step(w.deps, saved);
    expect(w.resumes.map((x) => x?.sessionId)).toEqual(["asking-session", "asking-session"]);
    expect(r.claim.state.resumeSession).toBeNull();
  }, 60_000);

  /** An implement run (standard tier, with a fallback) whose resume meets a 429, so a fresh quota fallback run follows. */
  const IMPL = { stage: "implement" as const, pr: null };

  it("gives the quota fallback run no resume and keeps the session when it is host-refused (spec 124 AC-3)", async () => {
    const w = await resumed(scriptedAdapter({}), IMPL);
    let before: Claim | undefined;
    const base = rateLimited({ implement: [undefined, () => { before = JSON.parse(readFileSync(join(w.paths.claims, "7.json"), "utf8")) as Claim; return impl(w.sha); }] });
    let runs = 0;
    const resumes: StageRun["resume"][] = [];
    w.deps.adapterFor = () => ({ ...base, buildCommand: (run) => { resumes.push(run.resume); return base.buildCommand(run); }, hostRefusal: () => (++runs === 2 ? "ENOSPC" : null) });
    await expect(step(w.deps, w.c)).rejects.toMatchObject({ code: "ENOSPC" });
    expect(resumes.map((x) => x?.sessionId)).toEqual(["asking-session", undefined]);
    expect(before?.state.resumeSession).toEqual(w.session);
    expect((await readClaim(w.paths, 7))?.state.resumeSession).toEqual(w.session);
  }, 60_000);

  it("ends the session when the quota fallback run is taken (spec 124 AC-3, AC-4)", async () => {
    const w = await resumed(scriptedAdapter({}), IMPL);
    const base = rateLimited({ implement: [undefined, impl(w.sha)] });
    const resumes: StageRun["resume"][] = [];
    w.deps.adapterFor = () => ({ ...base, buildCommand: (run) => { resumes.push(run.resume); return base.buildCommand(run); } });
    const r = await step(w.deps, w.c);
    expect(resumes.map((x) => x?.sessionId)).toEqual(["asking-session", undefined]);
    expect(r.claim.state.resumeSession).toBeNull();
    expect((await readClaim(w.paths, 7))?.state.resumeSession ?? null).toBeNull();
  }, 60_000);

  it("keeps the session when the step rejects after the run and before it is taken (spec 124 AC-4)", async () => {
    const w = await resumed(scriptedAdapter({ review: [approve, approve] }));
    w.deps.log = (r) => { if (r.kind === "stage") throw new Error("log failed"); };
    await expect(step(w.deps, w.c)).rejects.toThrow("log failed");
    const saved = (await readClaim(w.paths, 7))!;
    expect(saved.state.resumeSession).toEqual(w.session);
    expect(saved.stageRun).toBeUndefined();
    w.deps.log = () => {};
    await step(w.deps, saved);
    expect(w.resumes.map((x) => x?.sessionId)).toEqual(["asking-session", "asking-session"]);
  }, 60_000);

  it("ends the session in the write that records stageRun, and the kept result is checked without a run (spec 124 AC-4)", async () => {
    const w = await resumed(scriptedAdapter({}), { stage: "implement", pr: null });
    const adapter = scriptedAdapter({ implement: [impl(w.sha)] });
    w.deps.adapterFor = () => adapter;
    const read = w.deps.gh.pullRequest.bind(w.deps.gh);
    // The step throws after the stageRun write, while the result is checked (the PR binding).
    w.deps.gh.pullRequest = async () => { throw dnsFailure(); };
    await expect(step(w.deps, w.c)).rejects.toThrow("fetch failed");
    const saved = (await readClaim(w.paths, 7))!;
    expect(saved.stageRun?.stage).toBe("implement");
    expect(saved.state.resumeSession).toBeNull();
    w.deps.gh.pullRequest = read;
    await step(w.deps, saved);
    expect(w.logs.some((l) => l.kind === "stage-result-kept")).toBe(true);
    expect(adapter.ran).toHaveLength(1);
  }, 60_000);

  it("a genuine failure of a resumed run ends the session, and the retry is fresh (spec 124 AC-4)", async () => {
    const w = await resumed(scriptedAdapter({ review: [undefined, approve] }));
    const r = await step(w.deps, w.c);
    expect(r.claim.state).toMatchObject({ stage: "review", attempt: 2, resumeSession: null });
    await step(w.deps, r.claim);
    expect(w.resumes.map((x) => x?.sessionId)).toEqual(["asking-session", undefined]);
  }, 60_000);

  it("a failed resumed conversation turn ends the session (spec 124 AC-4)", async () => {
    const w = await resumed(scriptedAdapter({ plan: [undefined] }));
    const q: Question = { kind: "product", question: "Which layout?", options: [{ label: "second", cost: "none" }], recommendation: "second" };
    const paused = { ...w.c.state, stage: "paused" as const, question: q, askingStage: "plan" as const };
    const c = { ...w.c, state: transition(paused, { type: "answered", answer: "second", questionId: 1 }).state };
    await writeClaim(w.paths, c);
    const r = await step(w.deps, c);
    expect(r.claim.state.conversation?.retried).toBe(true);
    expect(r.claim.state.resumeSession).toBeNull();
  }, 60_000);

  it("leaves a claim with no asking session without one through a host-refused run (spec 124 AC-4)", async () => {
    const w = await resumed(scriptedAdapter({ review: [approve] }), { resumeSession: null, answer: null });
    w.deps.adapterFor = () => ({ ...w.record, hostRefusal: () => "ENOSPC" });
    await expect(step(w.deps, w.c)).rejects.toMatchObject({ code: "ENOSPC" });
    expect((await readClaim(w.paths, 7))?.state.resumeSession ?? null).toBeNull();
    expect(w.resumes).toEqual([undefined]);
  }, 60_000);
});
describe("driver: a run that cannot reach the API waits out the outage (spec 092)", () => {
  async function run(adapter: ReturnType<typeof scriptedAdapter>, patch: Partial<ChainState> = { stage: "review" }, prepare = prBehindMain) {
    const w = await setup(() => ({}), undefined, prepare);
    w.deps.adapterFor = () => adapter;
    const logs: Record<string, unknown>[] = [];
    w.deps.log = (r) => { logs.push(r); };
    const c = at(w.claim, { plan: plan as never, pr: { number: 9, head_sha: w.sha }, ...patch });
    await writeClaim(w.paths, c);
    return { ...w, logs, c };
  }

  it("rejects the step with the cause, undoes the rebase, records no result and keeps resumeSession (AC-1)", async () => {
    const adapter = judgedAs({ review: [undefined] }, null, UNREACHABLE);
    const { deps, c, logs, paths, sha, claim } = await run(adapter, { stage: "review" });
    const error = await step(deps, c).catch((e: unknown) => e as Error);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(`run ${(logs.find((l) => l.kind === "stage-transient") as { run_id: string }).run_id} could not reach the model API: ${UNREACHABLE}`);
    expect(transientCause(error)).toBe("EAI_AGAIN");
    expect(logs.find((l) => l.kind === "stage-transient")).toMatchObject({ issue: 7, stage: "review", attempt: 1, cause: "EAI_AGAIN" });
    expect(logs.find((l) => l.kind === "rebase-undone")).toMatchObject({ to: sha });
    expect(head(claim.worktree)).toBe(sha);
    const saved = await readClaim(paths, 7);
    expect(saved?.stageRun).toBeUndefined();
    expect(saved?.run_id).toBeNull();
    expect(saved?.state.history).toEqual([]);
    expect(adapter.ran).toHaveLength(1);
    expect(readdirSync(paths.usage)).toHaveLength(1);
  }, 60_000);

  it("leaves resumeSession on the claim as it was, so the retry resumes the same session (AC-1)", async () => {
    const adapter = judgedAs({ review: [undefined] }, null, UNREACHABLE);
    const resumeSession = { harness: "fake", model: "m", session_id: "s1", worktree: "/tmp/wt" } as never;
    const { deps, c, paths } = await run(adapter, { stage: "review", resumeSession });
    await expect(step(deps, c)).rejects.toThrow(/could not reach the model API/);
    expect((await readClaim(paths, 7))?.state.resumeSession).toEqual(resumeSession);
  }, 60_000);

  it("a 5xx run carries its status; no fallback runs on an independent stage (AC-1)", async () => {
    const adapter = judgedAs({ review: [undefined, approve] }, 503, "overloaded");
    const { deps, c } = await run(adapter);
    const error = await step(deps, c).catch((e: unknown) => e as Error & { status?: number });
    expect((error as { status?: number }).status).toBe(503);
    expect(transientCause(error)).not.toBeNull();
    expect(adapter.ran).toHaveLength(1);
  }, 60_000);

  it("a rescue run rejects too, and a host-refused run still throws ENOSPC first (AC-1, AC-2)", async () => {
    const adapter = judgedAs({ review: [undefined] }, null, UNREACHABLE);
    const { deps, c } = await run(adapter, { stage: "review", rescueRun: true });
    await expect(step(deps, c)).rejects.toMatchObject({ message: expect.stringMatching(/could not reach the model API/) });
    const refused = { ...judgedAs({ review: [approve] }, null, UNREACHABLE), hostRefusal: () => "ENOSPC" };
    const w = await run(refused);
    await expect(step(w.deps, w.c)).rejects.toMatchObject({ code: "ENOSPC" });
  }, 60_000);

  it("a 429 still takes the rate-limit rules; genuine runs still fail the stage (AC-2, AC-4)", async () => {
    const cases: [number | null, string, "failed" | "timeout" | "bounds"][] = [
      [401, "ECONNRESET on login", "failed"], [null, "exit 1", "failed"], [null, UNREACHABLE, "timeout"], [null, UNREACHABLE, "bounds"],
    ];
    for (const [status, reason, outcome] of cases) {
      const adapter = judgedAs({ review: [undefined] }, status, reason, outcome);
      const { deps, c, logs } = await run(adapter);
      const r = await step(deps, c);
      expect(r.claim.state.history.some((h) => /^review attempt 1 failed/.test(h)) || r.claim.state.stage !== "review").toBe(true);
      expect(logs.some((l) => l.kind === "stage-transient")).toBe(false);
    }
    const limited = rateLimited({ review: [undefined] });
    const w = await run(limited);
    const r = await step(w.deps, w.c);
    expect(r.claim.state).toMatchObject({ stage: "waiting", resumeStage: "review" });
    expect(w.logs.some((l) => l.kind === "stage-transient")).toBe(false);
  }, 120_000);

  it("a transient implement run keeps the commits it left as held work, and nothing without commits (AC-3)", async () => {
    const withCommit = judgedAs({ implement: [(run: StageRun) => { commitIn(run.worktree, { "w.txt": "w\n" }); return undefined; }] }, null, UNREACHABLE);
    const a = await run(withCommit, { stage: "implement", pr: null });
    await expect(step(a.deps, a.c)).rejects.toThrow(/could not reach the model API/);
    const kept = (await readClaim(a.paths, 7))!;
    expect(kept.state.heldWork).toEqual([{ branch: "issue-7", head: head(a.claim.worktree), carried: UNREACHABLE }]);
    expect(a.logs.find((l) => l.kind === "held-work")).toMatchObject({ stage: "implement", carried: UNREACHABLE });

    const bare = judgedAs({ implement: [undefined] }, null, UNREACHABLE);
    const b = await run(bare, { stage: "implement", pr: null });
    await expect(step(b.deps, b.c)).rejects.toThrow(/could not reach the model API/);
    expect((await readClaim(b.paths, 7))!.state.heldWork).toEqual([]);
    expect(b.logs.some((l) => l.kind === "held-work")).toBe(false);
  }, 120_000);

  const OWN_WORK = "This is your own work from before your question was asked; you continue from it, you do not start again.";
  const heldLines = (logs: Record<string, unknown>[]) => logs.filter((l) => l.kind === "held-work");
  /** The `held_work` input of the latest run that `logs` records as transient. */
  const heldInput = (paths: { runs: string }, logs: Record<string, unknown>[]): string => {
    const line = logs.filter((l) => l.kind === "stage-transient").at(-1) as { run_id: string };
    return (JSON.parse(readFileSync(join(paths.runs, line.run_id, "input.json"), "utf8")) as { held_work: string }).held_work;
  };

  /** Spec 165: an implement stage with no PR bound that asked a question and held a commit, then got its reply. */
  async function answered(kind: Question["kind"], scripts: Scripted[]) {
    const w = await run(judgedAs({ implement: scripts }, null, UNREACHABLE), { stage: "implement", pr: null });
    const held = [{ branch: "issue-7", head: commitIn(w.claim.worktree, { "q.txt": "q\n" }) }];
    const question: Question = { kind, question: "Which layout?", options: [{ label: "second", cost: "none" }], recommendation: "second" };
    const resumeSession = { harness: "fake" as const, model: "m", session_id: "s", worktree: w.claim.worktree };
    const paused = { ...w.c.state, stage: "paused" as const, question, askingStage: "implement" as const, heldWork: held, resumeSession };
    w.c.state = transition(paused, { type: "answered", answer: "second", questionId: 1 }).state;
    await writeClaim(w.paths, w.c);
    return { ...w, held, resumeSession };
  }

  it("a transient conversation turn keeps the question's hold, and its retry is told of the question (spec 165 AC-2)", async () => {
    const w = await answered("product", [undefined, undefined]);
    expect(w.c.state.conversation).toBeTruthy();
    const patches = patchFiles(w.paths);
    await expect(step(w.deps, w.c)).rejects.toThrow(/could not reach the model API/);
    const saved = (await readClaim(w.paths, 7))!;
    expect(w.logs.filter((l) => l.kind === "stage-transient")).toHaveLength(1);
    expect(heldLines(w.logs)).toEqual([]);
    expect(patchFiles(w.paths)).toEqual(patches);
    expect(saved.state.heldWork).toEqual(w.held);
    expect(saved.state.conversation?.retried).toBeFalsy();

    await expect(step(w.deps, saved)).rejects.toThrow(/could not reach the model API/);
    const text = heldInput(w.paths, w.logs);
    expect(text.endsWith(OWN_WORK)).toBe(true);
    expect(text).not.toContain("earlier attempt");
  }, 120_000);

  it("a transient resumed run that committed nothing keeps the question's hold and its session (spec 165 AC-3)", async () => {
    const w = await answered("capability", [undefined, undefined]);
    expect(w.c.state.conversation ?? null).toBeNull();
    const patches = patchFiles(w.paths);
    await expect(step(w.deps, w.c)).rejects.toThrow(/could not reach the model API/);
    const saved = (await readClaim(w.paths, 7))!;
    expect(heldLines(w.logs)).toEqual([]);
    expect(patchFiles(w.paths)).toEqual(patches);
    expect(saved.state.heldWork).toEqual(w.held);
    expect(saved.state.resumeSession).toEqual(w.resumeSession);

    await expect(step(w.deps, saved)).rejects.toThrow(/could not reach the model API/);
    expect(heldInput(w.paths, w.logs).endsWith(OWN_WORK)).toBe(true);
  }, 120_000);

  it("a transient run that commits on a question's hold carries it, and a retry that commits nothing keeps that entry (spec 165 AC-4)", async () => {
    const w = await answered("capability", [(r: StageRun) => { commitIn(r.worktree, { "w.txt": "w\n" }); return undefined; }, undefined]);
    await expect(step(w.deps, w.c)).rejects.toThrow(/could not reach the model API/);
    const saved = (await readClaim(w.paths, 7))!;
    const carried = [{ branch: "issue-7", head: head(w.claim.worktree), carried: UNREACHABLE }];
    expect(carried[0]!.head).not.toBe(w.held[0]!.head);
    expect(saved.state.heldWork).toEqual(carried);
    expect(heldLines(w.logs)).toHaveLength(1);
    const patches = patchFiles(w.paths);

    await expect(step(w.deps, saved)).rejects.toThrow(/could not reach the model API/);
    expect(w.logs.filter((l) => l.kind === "stage-transient")).toHaveLength(2);
    expect((await readClaim(w.paths, 7))!.state.heldWork).toEqual(carried);
    expect(heldLines(w.logs)).toHaveLength(1);
    expect(patchFiles(w.paths)).toEqual(patches);
  }, 120_000);

  const authFailed = (results: Parameters<typeof judgedAs>[0], status: number | null = null) => {
    const a = judgedAs(results, status, "Failed to authenticate");
    return { ...a, judge: ((e, exit, t) => ({ ...a.judge(e, exit, t), ...(exit === 0 ? {} : { authFailed: true as const }) })) as typeof a.judge };
  };

  it("a stage, rescue or implement run whose login failed rejects with HARNESS_AUTH, spends nothing and is not run again (spec 118 AC-3)", async () => {
    for (const patch of [{ stage: "review" }, { stage: "review", rescueRun: true }] as Partial<ChainState>[]) {
      // A 401 too: the error carries no status, so it stays transient.
      const adapter = authFailed({ review: [undefined, approve] }, 401);
      const { deps, c, logs, paths, sha, claim } = await run(adapter, patch);
      const error = await step(deps, c).catch((e: unknown) => e as Error & { status?: number; code?: string });
      const line = logs.find((l) => l.kind === "stage-transient") as { run_id: string };
      expect(error).toMatchObject({ code: "HARNESS_AUTH", message: `run ${line.run_id} could not authenticate the harness: Failed to authenticate` });
      expect((error as { status?: number }).status).toBeUndefined();
      expect(transientCause(error)).toBe("HARNESS_AUTH");
      expect(logs.filter((l) => l.kind === "stage-transient")).toEqual([expect.objectContaining({ cause: "HARNESS_AUTH" })]);
      expect(head(claim.worktree)).toBe(sha);
      expect((await readClaim(paths, 7))?.state).toMatchObject({ attempt: c.state.attempt, rescues: c.state.rescues, history: [] });
      expect(adapter.ran).toHaveLength(1);
    }
    const withCommit = authFailed({ implement: [(r: StageRun) => { commitIn(r.worktree, { "w.txt": "w\n" }); return undefined; }] });
    const a = await run(withCommit, { stage: "implement", pr: null });
    await expect(step(a.deps, a.c)).rejects.toMatchObject({ code: "HARNESS_AUTH" });
    expect((await readClaim(a.paths, 7))!.state.heldWork).toEqual([expect.objectContaining({ branch: "issue-7" })]);
  }, 120_000);

  describe("a conversation turn (AC-2)", () => {
    const q: Question = { kind: "product", question: "Which layout?", options: [{ label: "second", cost: "none" }], recommendation: "second" };
    async function turn(script: Scripted) {
      const w = await run(judgedAs({ plan: [script] }, null, UNREACHABLE));
      const paused = { ...w.c.state, stage: "paused" as const, question: q, askingStage: "plan" as const, resumeSession: { harness: "fake" as const, model: "m", session_id: "s", worktree: w.claim.worktree } };
      w.c.state = transition(paused, { type: "answered", answer: "second", questionId: 1 }).state;
      return w;
    }

    it("a transient turn that changed the worktree is restored and fails with the worktree reason", async () => {
      const w = await turn((r: StageRun) => { writeFileSync(join(r.worktree, "a.txt"), "forbidden\n"); return undefined; });
      writeFileSync(join(w.claim.worktree, "a.txt"), "kept\n");
      const r = await step(w.deps, w.c);
      expect(readFileSync(join(w.claim.worktree, "a.txt"), "utf8")).toBe("kept\n");
      expect(r.claim.state.conversation?.retried).toBe(true);
      expect(w.logs.some((l) => l.kind === "stage-transient")).toBe(false);
    }, 60_000);

    it("a rate-limited turn that changed the worktree is restored and fails, not postponed (spec 313 AC-1)", async () => {
      const w = await turn(() => undefined);
      w.deps.adapterFor = () => rateLimited({ plan: [(r: StageRun) => { writeFileSync(join(r.worktree, "a.txt"), "forbidden\n"); return undefined; }] });
      writeFileSync(join(w.claim.worktree, "a.txt"), "kept\n");
      const r = await step(w.deps, w.c);
      expect(readFileSync(join(w.claim.worktree, "a.txt"), "utf8")).toBe("kept\n");
      expect(r.claim.state).toMatchObject({ stage: "plan", conversation: { retried: true } });
      expect(r.claim.state.resumeSession).toBeNull();
    }, 60_000);

    it("a turn whose login failed rejects the step and does not spend the retry (spec 118 AC-3)", async () => {
      const w = await turn(() => undefined);
      w.deps.adapterFor = () => authFailed({ plan: [undefined] });
      await expect(step(w.deps, w.c)).rejects.toMatchObject({ code: "HARNESS_AUTH" });
      expect((await readClaim(w.paths, 7))?.state.conversation?.retried).toBeFalsy();
    }, 60_000);

    it("a transient turn that changed nothing rejects the step and does not spend the retry", async () => {
      const w = await turn(() => undefined);
      await expect(step(w.deps, w.c)).rejects.toThrow(/could not reach the model API/);
      expect(w.logs.some((l) => l.kind === "stage-transient")).toBe(true);
      expect((await readClaim(w.paths, 7))?.state.conversation?.retried).toBeFalsy();
    }, 60_000);
  });
});
describe("driver: a check failing outside the PR's scope (spec 060)", () => {
  const failedRun: Record<string, unknown> = { id: 41, name: "test", status: "completed", conclusion: "failure", details_url: "https://github.com/o/r/actions/runs/500/job/600" };
  const logRoute: Route = { method: "GET", path: /^\/repos\/o\/r\/actions\/jobs\/\d+\/logs$/, reply: () => ({ body: "FAIL tools/design-stage/test/render.test.ts\n" }) };
  /** ghRoutes for spec-7 whose check-runs answer per sha: `byRef(sha)` returns the runs or a status to fail with. */
  const routesFor = (sha: string, byRef: (ref: string) => unknown[] | number, rerequest = 201, branch = "spec-7"): Route[] => [
    ...ghRoutes(sha, { headRef: branch, prs: { 9: { headRef: branch } } }).filter((r) => !/check-runs|rerequest/.test(String(r.path))),
    {
      method: "GET", path: /^\/repos\/o\/r\/commits\/([0-9a-f]+)\/check-runs$/,
      reply: (m) => { const r = byRef(m[1]); return typeof r === "number" ? { status: r, body: { message: "boom" } } : { body: { total_count: r.length, check_runs: r } }; },
    },
    { method: "POST", path: /^\/repos\/o\/r\/actions\/runs\/(\d+)\/rerun-failed-jobs$/, reply: () => ({ status: rerequest, body: rerequest === 201 ? {} : { message: "no" } }) },
    logRoute,
  ];
  const verifyingSpec = (claim: Claim, sha: string, over: Partial<ChainState> = {}): Claim => ({ ...claim, state: { ...claim.state, stage: "verify", track: "spec", pr: { number: 9, head_sha: sha }, ...over } });
  const mainSha = (pair: ReturnType<typeof repoPair>) => git(pair.repo, "rev-parse", "origin/main").trim();

  it("reads main's checks with the PR's failure; a failure there too blocks with a record, no claim, the worktree and the label kept (AC-1, AC-2, AC-4)", async () => {
    const { deps, claim, gh, paths, sha, pair } = await setup(() => ({}), (sha) => routesFor(sha, () => [failedRun]), onSpec7);
    const base = mainSha(pair);
    const r = await step(deps, verifyingSpec(claim, git(claim.worktree, "rev-parse", "HEAD").trim()));
    expect(r.status).toBe("ended");
    expect(gh.calls.some((c) => c.url.startsWith(`/repos/o/r/commits/${base}/check-runs`))).toBe(true);
    expect(await listClaims(paths)).toEqual([]);
    const rec = JSON.parse(readFileSync(join(paths.blocked, "7.json"), "utf8"));
    expect(rec).toMatchObject({ issue: 7, worktree: claim.worktree, condition: { kind: "main_green", check: "test", main_sha: base }, state: { stage: "blocked" } });
    expect(validate("blocked", rec)).toEqual({ ok: true });
    expect(existsSync(claim.worktree)).toBe(true);
    expect(gh.calls.filter((c) => c.method === "DELETE" && c.url.endsWith("/labels/in-progress"))).toEqual([]);
    expect(gh.calls.filter((c) => c.method === "POST" && c.url === "/repos/o/r/issues/7/comments")).toHaveLength(1);
    expect(readFileSync(paths.findingsQueue, "utf8").trim().split("\n")).toHaveLength(1);
    expect(sha).toHaveLength(40);
  }, 60_000);

  // Spec 220 AC-5: the `yanked` check is watched on main only; no chain reads it.
  const yankedRun: Record<string, unknown> = { id: 77, name: "yanked", status: "completed", conclusion: "failure", details_url: "https://github.com/o/r/actions/runs/700/job/800" };
  const passingRun: Record<string, unknown> = { ...failedRun, id: 42, conclusion: "success" };
  it("spec 220 AC-5: a failed yanked run beside a passing test run on the PR's head and main's head does not fail verify", async () => {
    const { deps, claim, gh, paths } = await setup(() => ({}), (sha) => routesFor(sha, () => [passingRun, yankedRun]), onSpec7);
    expect(deps.cfg.watched_checks).toEqual(["yanked"]);
    const logs: Record<string, unknown>[] = [];
    deps.log = (rec) => { logs.push(rec); };
    const r = await step(deps, verifyingSpec(claim, git(claim.worktree, "rev-parse", "HEAD").trim())).catch(() => null);
    expect(r?.claim.state.stage).toBe("review");
    expect(existsSync(join(paths.blocked, "7.json"))).toBe(false);
    expect(gh.calls.some((c) => c.url.endsWith("/rerun-failed-jobs"))).toBe(false);
    expect(logs.some((l) => String(l.kind).startsWith("rerun-check"))).toBe(false);
  }, 60_000);

  it("spec 220 AC-5: main's comparison reports no failed check when only yanked fails there", async () => {
    const { deps, claim, gh, paths, pair } = await setup(() => ({}), (sha) => routesFor(sha, (ref) => (ref === mainSha(pair) ? [passingRun, yankedRun] : [failedRun, yankedRun])), onSpec7);
    const base = mainSha(pair);
    await step(deps, verifyingSpec(claim, git(claim.worktree, "rev-parse", "HEAD").trim())).catch(() => null);
    expect(gh.calls.some((c) => c.url.startsWith(`/repos/o/r/commits/${base}/check-runs`))).toBe(true);
    expect(existsSync(join(paths.blocked, "7.json"))).toBe(false);
    // The PR's own failure is `test`'s, re-run once; the yanked run is never re-run.
    expect(gh.calls.filter((c) => c.method === "POST" && c.url.endsWith("/rerun-failed-jobs")).map((c) => c.url)).toEqual(["/repos/o/r/actions/runs/500/rerun-failed-jobs"]);
  }, 60_000);

  it("a main read that fails is logged and blocks nothing; the first failure is re-run once, a refusal is logged (AC-1, AC-3)", async () => {
    const { deps, claim, gh, pair } = await setup(() => ({}), (sha) => routesFor(sha, (ref) => (ref === mainSha(pair) ? 422 : [failedRun]), 422), onSpec7);
    const logs: Record<string, unknown>[] = [];
    deps.log = (rec) => { logs.push(rec); };
    deps.gh = new GitHubClient(new Octokit({ auth: "x", throttle: { enabled: false }, request: { fetch: gh.fetch } }), "o/r", { settleDelaysMs: [0, 0, 0] });
    const head = git(claim.worktree, "rev-parse", "HEAD").trim();
    const r = await step(deps, verifyingSpec(claim, head));
    expect(logs.find((l) => l.kind === "main-checks-unknown")).toMatchObject({ issue: 7, error: expect.any(String) });
    expect(logs.find((l) => l.kind === "rerun-check-refused")).toMatchObject({ issue: 7, id: 41, run_id: 500, reason: "not re-runnable" });
    expect(r.status).toBe("waiting");
    expect(r.claim.state).toMatchObject({ stage: "verify", checkRerun: head, fixes: 0 });
    expect(gh.calls.filter((c) => c.method === "POST" && c.url.endsWith("/rerun-failed-jobs"))).toHaveLength(1);
  }, 60_000);

  const rerunWorld = async (runs: unknown[], status = 201) => {
    const { deps, claim, gh, pair } = await setup(() => ({}), (sha) => routesFor(sha, (ref) => (ref === mainSha(pair) ? 422 : runs), status), onSpec7);
    const logs: Record<string, unknown>[] = [];
    deps.log = (rec) => { logs.push(rec); };
    deps.gh = new GitHubClient(new Octokit({ auth: "x", throttle: { enabled: false }, request: { fetch: gh.fetch } }), "o/r", { settleDelaysMs: [0, 0, 0] });
    const head = git(claim.worktree, "rev-parse", "HEAD").trim();
    const r = await step(deps, verifyingSpec(claim, head));
    return { logs, r, gh, head };
  };

  it("AC-2 (spec 101): the re-run posts rerun-failed-jobs for the run id in details_url and never the check-run rerequest", async () => {
    const { logs, r, gh, head } = await rerunWorld([failedRun]);
    expect(logs.find((l) => l.kind === "rerun-check")).toMatchObject({ issue: 7, sha: head, id: 41, run_id: 500 });
    expect(gh.calls.filter((c) => c.method === "POST" && c.url === "/repos/o/r/actions/runs/500/rerun-failed-jobs")).toHaveLength(1);
    expect(gh.calls.some((c) => c.url.endsWith("/rerequest"))).toBe(false);
    expect(r.status).toBe("waiting");
  }, 60_000);

  it("AC-2 (spec 101): a check run without a workflow run in details_url is refused with its reason and the step still waits", async () => {
    const { logs, r, gh } = await rerunWorld([{ ...failedRun, details_url: null }]);
    expect(logs.find((l) => l.kind === "rerun-check-refused")).toMatchObject({ issue: 7, id: 41, reason: "no workflow run in details_url" });
    expect(gh.calls.some((c) => c.url.endsWith("/rerun-failed-jobs"))).toBe(false);
    expect(r.status).toBe("waiting");
  }, 60_000);

  it("AC-2 (spec 101): any other error is logged rerun-check-error and is not thrown", async () => {
    const { logs, r } = await rerunWorld([failedRun], 500);
    expect(logs.find((l) => l.kind === "rerun-check-error")).toMatchObject({ issue: 7, id: 41, error: expect.any(String) });
    expect(r.status).toBe("waiting");
  }, 60_000);

  it("AC-4 (spec 101): a fix after an unchanged head without a verdict starts with the paragraph", async () => {
    const { deps, claim, paths } = await setup((sha) => ({ fix: [{ head_sha: sha, addressed: [] }] }), (sha) => routesFor(sha, () => [failedRun]), onSpec7);
    const head = git(claim.worktree, "rev-parse", "HEAD").trim();
    const base = verifyingSpec(claim, head);
    const atFix: Claim = { ...base, state: { ...base.state, stage: "fix", pendingFixInput: `A required check failed:\ntest\nFAIL x`, checkRerun: head, unchangedWithoutVerdict: true } };
    await step({ ...deps, gh: deps.gh }, atFix).catch(() => {});
    const fixRun = readdirSync(paths.runs).find((d) => d.startsWith("7-fix-"))!;
    const input = JSON.parse(readFileSync(join(paths.runs, fixRun, "input.json"), "utf8"));
    expect(input.fix_input.startsWith(`${UNCHANGED_WITHOUT_VERDICT_PARAGRAPH}\n\nA required check failed:\ntest\nFAIL x`)).toBe(true);
    expect(input.fix_input.endsWith(OUT_OF_SCOPE_PARAGRAPH)).toBe(true);
    expect(UNCHANGED_WITHOUT_VERDICT_PARAGRAPH.startsWith("The previous fix run returned the head unchanged and no `out_of_scope` verdict.")).toBe(true);
  }, 60_000);

  it("the fix input of a failed check on a spec PR ends with the out-of-scope paragraph (AC-5)", async () => {
    const { deps, claim, paths, pair } = await setup((sha) => ({ fix: [{ head_sha: sha, addressed: [] }] }), (sha) => routesFor(sha, () => [failedRun]), onSpec7);
    const head = git(claim.worktree, "rev-parse", "HEAD").trim();
    const atFix: Claim = { ...verifyingSpec(claim, head), state: { ...verifyingSpec(claim, head).state, stage: "fix", pendingFixInput: `A required check failed:\ntest\nFAIL x`, checkRerun: head } };
    await step({ ...deps, gh: deps.gh }, atFix).catch(() => {});
    const fixRun = readdirSync(paths.runs).find((d) => d.startsWith("7-fix-"))!;
    const input = JSON.parse(readFileSync(join(paths.runs, fixRun, "input.json"), "utf8"));
    expect(input.fix_input.startsWith("A required check failed:\ntest\nFAIL x")).toBe(true);
    expect(input.fix_input).toContain(OUT_OF_SCOPE_PARAGRAPH);
    expect(pair.root).toBeTruthy();
  }, 60_000);

  const FAILED_INPUT = "A required check failed:\ntest\nFAIL x";
  const fixInputFor = async (over: Partial<ChainState>) => {
    const branch = `${over.track ?? "spec"}-7`;
    const onBranch = (_pair: ReturnType<typeof repoPair>, wt: string) => {
      if (git(wt, "branch", "--show-current").trim() !== branch) git(wt, "checkout", "-q", "-b", branch);
      commitIn(wt, { "specs/010-thing/notes.md": "notes\n" }, "work");
      git(wt, "push", "-q", "-u", "origin", branch);
    };
    const { deps, claim, paths } = await setup((sha) => ({ fix: [{ head_sha: sha, addressed: [] }] }), (sha) => routesFor(sha, () => [failedRun], 201, branch), onBranch);
    const head = git(claim.worktree, "rev-parse", "HEAD").trim();
    const base = verifyingSpec(claim, head);
    await step({ ...deps, gh: deps.gh }, { ...base, state: { ...base.state, stage: "fix", pendingFixInput: FAILED_INPUT, checkRerun: head, ...over } }).catch(() => {});
    const fixRun = readdirSync(paths.runs).find((d) => d.startsWith("7-fix-"))!;
    return JSON.parse(readFileSync(join(paths.runs, fixRun, "input.json"), "utf8")).fix_input as string;
  };
  const aged = (agedPaths?: string[] | null) => ({ on: null, since: null, check: "test", main_sha: null, blocks: 1, ...(agedPaths === undefined ? {} : { agedPaths }) });
  const PARAGRAPH = "An earlier fix run on this PR said the cause was outside the PR and named these paths: .github/workflows/ci.yml, docs/. The chain waited 24 hours of running time and main did not change them. If the check still fails for a cause outside this PR, find from the failing lines and main's current files where a repair would land, and name those paths; do not repeat the earlier list unless the evidence still points there.";

  it.each(["spec", "design"] as const)("spec 125 AC-5: after a block that ended by age the %s fix input names the earlier paths, right after spec 060's paragraph", async (track) => {
    const input = await fixInputFor({ track, blocked: aged([".github/workflows/ci.yml", "docs/"]), unchangedWithoutVerdict: true });
    expect(AGED_PATHS_PARAGRAPH([".github/workflows/ci.yml", "docs/"])).toBe(PARAGRAPH);
    expect(input).toContain(`${OUT_OF_SCOPE_PARAGRAPH}\n\n${PARAGRAPH}`);
    expect(input.startsWith(`${UNCHANGED_WITHOUT_VERDICT_PARAGRAPH}\n\n`)).toBe(true);
  }, 60_000);

  it.each([
    ["absent", { blocked: aged() }],
    ["null", { blocked: aged(null) }],
    ["empty", { blocked: aged([]) }],
    ["on the issue track", { track: "issue" as const, blocked: aged(["a"]) }],
    ["for a fix that is not for a failed check", { pendingFixInput: "Diff touches files outside the plan's file scope:\n- x", blocked: aged(["a"]) }],
  ])("spec 125 AC-5: no paragraph when agedPaths is %s", async (_name, over) => {
    expect(await fixInputFor(over)).not.toContain("An earlier fix run on this PR");
  }, 60_000);

  const unblocked = (claim: Claim, head: string): Claim => ({
    ...claim, pendingEvent: { type: "unblocked", main_sha: "0".repeat(40) },
    state: { ...claim.state, stage: "blocked", track: "spec", pr: { number: 9, head_sha: head }, blocked: { on: null, since: null, check: "test", main_sha: null, blocks: 1 } },
  });

  it("rebase_push pushes a rebased head with a lease and binds it; an unchanged head pushes nothing (AC-8)", async () => {
    const { deps, claim, pair } = await setup(() => ({}), (sha) => routesFor(sha, () => [{ id: 41, name: "test", status: "completed", conclusion: "success" }]), onSpec7);
    const head = git(claim.worktree, "rev-parse", "HEAD").trim();
    // Nothing moved: no push, the same head.
    const same = await step(deps, unblocked(claim, head));
    expect(same.claim.state).toMatchObject({ stage: "verify", pr: { head_sha: head } });
    expect(git(pair.origin, "rev-parse", "spec-7").trim()).toBe(head);
    // Main moves with an unrelated file: the PR is rebased and pushed.
    writeFileSync(join(pair.repo, "other.txt"), "other\n");
    git(pair.repo, "add", "-A");
    git(pair.repo, "commit", "-q", "-m", "main moves");
    git(pair.repo, "push", "-q", "origin", "main");
    const moved = await step(deps, unblocked(claim, head));
    const pushed = git(pair.origin, "rev-parse", "spec-7").trim();
    expect(pushed).not.toBe(head);
    expect(moved.claim.state.pr?.head_sha).toBe(pushed);
    expect(git(pair.origin, "merge-base", "--is-ancestor", git(pair.origin, "rev-parse", "main").trim(), "spec-7")).toBe("");
  }, 60_000);

  it("rebase_push binds a head pushed meanwhile in the saved state and drops the old head's approvals (spec 352 AC-5)", async () => {
    const { deps, claim, pair } = await setup(() => ({}), (sha) => routesFor(sha, () => [{ id: 41, name: "test", status: "completed", conclusion: "success" }]), onSpec7);
    const head = git(claim.worktree, "rev-parse", "HEAD").trim();
    git(pair.repo, "fetch", "-q", "origin", "spec-7");
    git(pair.repo, "checkout", "-q", "--detach", "origin/spec-7");
    commitIn(pair.repo, { "external.txt": "external\n" }, "external");
    git(pair.repo, "push", "-q", "origin", "HEAD:spec-7");
    git(pair.repo, "checkout", "-q", "main");
    const pushed = git(pair.origin, "rev-parse", "spec-7").trim();
    expect(pushed).not.toBe(head);
    const c = unblocked(claim, head);
    const r = await step(deps, { ...c, state: { ...c.state, approvals: { pr: 9, head_sha: head, normal: true, security: true } } });
    expect(r.claim.pendingEvent).toBeUndefined();
    expect(r.claim.state).toMatchObject({ stage: "verify", pr: { number: 9, head_sha: pushed }, approvals: null, refusal: null });
    expect((await readClaim(deps.paths, 7))!.state).toEqual(r.claim.state);
    expect(git(pair.origin, "rev-parse", "spec-7").trim()).toBe(pushed);
  }, 60_000);

  it("a conflict on resume goes to the fix as spec 024's rebase_conflict (AC-8)", async () => {
    const { deps, claim, pair } = await setup(() => ({}), (sha) => routesFor(sha, () => [{ id: 41, name: "test", status: "completed", conclusion: "success" }]), onSpec7);
    const head = git(claim.worktree, "rev-parse", "HEAD").trim();
    writeFileSync(join(claim.worktree, "a.txt"), "pr\n");
    git(claim.worktree, "commit", "-q", "-am", "pr change");
    git(claim.worktree, "push", "-q", "origin", "spec-7");
    const prHead = git(claim.worktree, "rev-parse", "HEAD").trim();
    writeFileSync(join(pair.repo, "a.txt"), "main\n");
    git(pair.repo, "commit", "-q", "-am", "main change");
    git(pair.repo, "push", "-q", "origin", "main");
    const r = await step(deps, unblocked(claim, prHead));
    expect(r.claim.pendingEvent).toMatchObject({ type: "rebase_conflict" });
    expect(r.claim.state.pr?.head_sha).toBe(prHead);
    const next = await step(deps, r.claim);
    expect(next.claim.state).toMatchObject({ stage: "fix", conflictPending: true });
    expect(head).toHaveLength(40);
  }, 60_000);
});
describe("driver: verify does not wait on a PR that conflicts with main (spec 097)", () => {
  /** spec-7 with the given check runs on every sha; PR #9's `mergeable` as GitHub reports it (null: still computing). */
  const routesFor = (sha: string, mergeable: boolean | null, checks: unknown[] = []): Route[] => [
    {
      method: "GET", path: /^\/repos\/o\/r\/pulls\/9$/,
      reply: () => ({ body: { number: 9, user: { login: "panelator-pipeline[bot]" }, base: { ref: "main" }, head: { ref: "spec-7", sha }, html_url: "u", body: "", mergeable, mergeable_state: mergeable === false ? "dirty" : "unknown", merged: false, state: "open" } }),
    },
    ...ghRoutes(sha, { headRef: "spec-7", checks, prs: { 9: { headRef: "spec-7" } } }),
  ];
  const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
  const verifying = (claim: Claim, sha: string, pendingSince: string | null = hoursAgo(1)): Claim => ({
    ...claim, state: { ...claim.state, stage: "verify", track: "spec", pr: { number: 9, head_sha: sha }, pendingSince },
  });
  const prReads = (gh: ReturnType<typeof mockGitHub>) => gh.calls.filter((c) => c.method === "GET" && c.url === "/repos/o/r/pulls/9").length;
  const mainMoves = (pair: ReturnType<typeof repoPair>, file: string, text: string) => {
    writeFileSync(join(pair.repo, file), text);
    git(pair.repo, "add", "-A");
    git(pair.repo, "commit", "-q", "-m", "main moves");
    git(pair.repo, "push", "-q", "origin", "main");
  };

  it("a conflicting PR with no check run is rebased and pushed at once; verify goes on with the new head and a new window (AC-1, AC-2)", async () => {
    const { deps, claim, gh, pair } = await setup(() => ({}), (sha) => routesFor(sha, false), onSpec7);
    const logs: Record<string, unknown>[] = [];
    deps.log = (rec) => { logs.push(rec); };
    const before = head(claim.worktree);
    mainMoves(pair, "other.txt", "other\n");
    const r = await step(deps, verifying(claim, before));
    const pushed = git(pair.origin, "rev-parse", "spec-7").trim();
    expect(pushed).not.toBe(before);
    expect(git(pair.origin, "merge-base", "--is-ancestor", git(pair.origin, "rev-parse", "main").trim(), "spec-7")).toBe("");
    expect(r.status).toBe("waiting");
    expect(r.claim.state).toMatchObject({ stage: "verify", pr: { number: 9, head_sha: pushed }, pendingSince: null, fixes: 0, checksRerun: false });
    expect(r.claim.pendingEvent).toBeUndefined();
    expect(prReads(gh)).toBe(1);
    expect(logs.find((l) => l.kind === "verify-not-mergeable")).toMatchObject({ issue: 7, pr: 9, sha: before });
  }, 60_000);

  it("a conflicting PR whose rebase conflicts goes to the fix told the conflict and its paths, before the bound (AC-1)", async () => {
    const { deps, claim, pair } = await setup(() => ({}), (sha) => routesFor(sha, false), onSpec7);
    writeFileSync(join(claim.worktree, "a.txt"), "pr\n");
    git(claim.worktree, "commit", "-q", "-am", "pr change");
    git(claim.worktree, "push", "-q", "origin", "spec-7");
    const prHead = head(claim.worktree);
    mainMoves(pair, "a.txt", "main\n");
    const r = await step(deps, verifying(claim, prHead));
    expect(r.status).toBe("waiting");
    expect(r.claim.pendingEvent).toMatchObject({ type: "rebase_conflict", detail: expect.stringContaining("a.txt") });
    expect(r.claim.state).toMatchObject({ stage: "verify", pr: { head_sha: prHead } });
    expect(git(pair.origin, "rev-parse", "spec-7").trim()).toBe(prHead);
    const next = await step(deps, r.claim);
    expect(next.claim.state).toMatchObject({ stage: "fix", conflictPending: true, checksRerun: false, pendingSince: null });
    expect(next.claim.state.pendingFixInput).toMatch(/^origin\/main conflicts with this branch:\n[\s\S]*CONFLICT[\s\S]*a\.txt/);
    expect(next.claim.state.history.at(-1)).toMatch(/^origin\/main conflicted before verify/);
  }, 60_000);

  it("mergeable null (GitHub still computing) keeps waiting, with nothing rebased (AC-1)", async () => {
    const { deps, claim, gh, pair } = await setup(() => ({}), (sha) => routesFor(sha, null), onSpec7);
    const before = head(claim.worktree);
    const since = hoursAgo(1);
    mainMoves(pair, "other.txt", "other\n");
    const r = await step(deps, verifying(claim, before, since));
    expect(r.status).toBe("waiting");
    expect(r.claim.state).toMatchObject({ stage: "verify", pr: { head_sha: before }, pendingSince: since });
    expect(r.claim.pendingEvent).toBeUndefined();
    expect(git(pair.origin, "rev-parse", "spec-7").trim()).toBe(before);
    expect(prReads(gh)).toBe(1);
  }, 60_000);

  it("a mergeable PR whose checks never report still takes the six-hour path (AC-3)", async () => {
    const { deps, claim, pair } = await setup(() => ({}), (sha) => routesFor(sha, true), onSpec7);
    const before = head(claim.worktree);
    mainMoves(pair, "other.txt", "other\n");
    const r = await step(deps, verifying(claim, before, hoursAgo(6.1)));
    expect(r.claim.state).toMatchObject({ stage: "fix", checksRerun: true, pendingSince: null, conflictPending: false, pr: { head_sha: before } });
    expect(r.claim.state.pendingFixInput).toMatch(/^Required checks test have been pending for 6 hours/);
    expect(git(pair.origin, "rev-parse", "spec-7").trim()).toBe(before);
  }, 60_000);

  it("a required check that has a run reads no PR (AC-4)", async () => {
    const running = [{ id: 1, name: "test", status: "in_progress", conclusion: null }];
    const { deps, claim, gh } = await setup(() => ({}), (sha) => routesFor(sha, false, running), onSpec7);
    const r = await step(deps, verifying(claim, head(claim.worktree)));
    expect(r.claim.state).toMatchObject({ stage: "verify" });
    expect(r.claim.pendingEvent).toBeUndefined();
    expect(prReads(gh)).toBe(0);
  }, 60_000);
});
describe("driver: spec and ADR numbers are reserved by the scheduler (spec 065)", () => {
  const otherClaim = (issue: number, reserved: { spec: number | null; adr: number | null }, wt: string): Claim =>
    ({ issue, state: { ...initialChainState(issue), reserved }, worktree: wt, started_at: new Date().toISOString(), last_activity_at: new Date().toISOString(), run_id: null });
  const specAt = (n: string, extra: Record<string, string> = {}) => (run: StageRun) =>
    ({ verdict: "revised", spec_path: `specs/${n}-thing/spec.md`, pr_number: 12, head_sha: commitIn(run.worktree, { [`specs/${n}-thing/spec.md`]: spec, ...extra }) });

  const configuredAuthors = { app: "reservation-app[bot]", maintainer: "reservation-maintainer" };
  const outsideAuthors = ["stranger", "adam26davidson", "panelator-pipeline[bot]", "Reservation-app[bot]", "Reservation-maintainer", "reservation-app[bot]-extra", "reservation-maintainer-extra", ""];

  async function env(results: Record<string, Scripted[]>, over: RouteOver = {}, authors?: typeof configuredAuthors) {
    let wt = "";
    const adrs = Object.fromEntries([1, 2, 3, 4].map((n) => [`docs/decisions/000${n}-old.md`, "x\n"]));
    const files = withTopDesign({ "a.txt": "a\n", "specs/010-thing/spec.md": spec, ...adrs, "docs/decisions/0005-x.md": "x\n" }, "specs/010-thing/spec.md");
    const prs = { 9: { headRef: "issue-7", head: () => head(wt) }, 12: { headRef: "spec-7", head: () => head(wt), body: "Refs #7" } };
    const t = await setup(() => results, (sha) => ghRoutes(sha, { issueBody: "Do the thing.", prs, ...over }), (_p, w) => { wt = w; }, files);
    if (authors) t.deps.cfg = { ...t.deps.cfg, app: { ...t.deps.cfg.app, bot_login: authors.app }, maintainer: authors.maintainer };
    const logs: Record<string, unknown>[] = [];
    t.deps.log = (rec) => { logs.push(rec); };
    const reserved = (rec: Record<string, unknown>) => logs.filter((l) => l.kind === "number-reserved" && Object.keys(rec).every((k) => l[k] === rec[k]));
    const specClaim = at(t.claim, { stage: "spec", track: "spec", specMode: "write" });
    await writeClaim(t.paths, specClaim);
    return { ...t, logs, reserved, specClaim };
  }
  const issuePatched = (gh: { calls: { method: string; url: string }[] }) => gh.calls.some((x) => x.method === "PATCH" && x.url === "/repos/o/r/issues/7");

  it("reserves the next spec and ADR number past main and the other claims, logs it, and gives it again on the retry (AC-1, AC-2)", async () => {
    const t = await env({ spec: [undefined, undefined] });
    await writeClaim(t.paths, otherClaim(8, { spec: 11, adr: 6 }, "/w8"));
    const r = await step(t.deps, t.specClaim);
    expect(inputOf(t.paths, "7-spec-1-")).toMatchObject({ spec_number: "012", adr_number: "0007" });
    expect(validate("stage-input", inputOf(t.paths, "7-spec-1-")).ok).toBe(true);
    expect(t.reserved({ issue: 7, spec: "012", adr: "0007" })).toHaveLength(1);
    // The failed run frees the ADR number and keeps the spec number.
    expect(r.claim.state.reserved).toEqual({ spec: 12, adr: null });
    expect((await readClaim(t.paths, 7))!.state.reserved.spec).toBe(12);
    await step(t.deps, r.claim);
    expect(inputOf(t.paths, "7-spec-2-")).toMatchObject({ spec_number: "012" });
    expect(t.reserved({ spec: "012" })).toHaveLength(1);
  }, 60_000);

  it("counts the specs an open pull request adds, and fills the ADR gap below its 0008 (AC-1; spec 133 AC-4)", async () => {
    const t = await env({ spec: [undefined] }, { openPrs: [{ number: 30, added: ["specs/011-hand/spec.md", "docs/decisions/0008-hand.md"] }] });
    await step(t.deps, t.specClaim);
    expect(inputOf(t.paths, "7-spec-1-")).toMatchObject({ spec_number: "012", adr_number: "0006" });
  }, 60_000);

  it("gives a freed ADR number to the next run while another claim holds a larger one (spec 133 AC-3)", async () => {
    const specLine = "Spec: specs/010-thing/spec.md";
    const noAdr = (run: StageRun) => impl(commitIn(run.worktree, { "a.txt": "changed\n" }));
    const t = await env({ implement: [noAdr, undefined] }, { issueBody: specLine });
    t.gh.routes.unshift({ method: "GET", path: /^\/repos\/o\/r\/issues\/9$/, reply: () => ({ body: { number: 9, title: "Next", body: specLine, labels: [{ name: "validated" }, { name: "in-progress" }, { name: "class:product" }], updated_at: "2026-10-12T00:00:00Z" } }) });
    await writeClaim(t.paths, otherClaim(8, { spec: null, adr: 6 }, "/w8"));

    const seven = await step(t.deps, at(t.claim, { stage: "implement", plan: implPlan as never }));
    expect(inputOf(t.paths, "7-implement-1-").adr_number).toBe("0007");
    expect(seven.claim.state).toMatchObject({ stage: "verify", reserved: { adr: null } });

    const wt = await ensureWorktree(t.pair.repo, t.pair.worktrees, 9);
    const nine: Claim = { ...otherClaim(9, { spec: null, adr: null }, wt.path), state: { ...initialChainState(9), stage: "implement", plan: implPlan as never } };
    await writeClaim(t.paths, nine);
    await step(t.deps, nine);
    expect((await readClaim(t.paths, 8))!.state.reserved.adr).toBe(6);
    expect(inputOf(t.paths, "9-implement-1-").adr_number).toBe("0007");
    expect(t.logs).toContainEqual({ kind: "number-reserved", issue: 9, adr: "0007" });
  }, 60_000);

  it("reuses a freed ADR number below one another claim holds (spec 133 section 1)", async () => {
    const t = await env({ spec: [undefined] });
    await writeClaim(t.paths, otherClaim(8, { spec: null, adr: 7 }, "/w8"));
    await step(t.deps, t.specClaim);
    expect(inputOf(t.paths, "7-spec-1-").adr_number).toBe("0006");
  }, 60_000);

  it("reserves no spec number when the issue has a Spec: line, and the spec_number is (none) (AC-1)", async () => {
    const t = await env({ spec: [undefined] }, { issueBody: "Spec: specs/010-thing/spec.md" });
    const r = await step(t.deps, t.specClaim);
    expect(inputOf(t.paths, "7-spec-1-").spec_number).toBeUndefined();
    expect(inputOf(t.paths, "7-spec-1-").adr_number).toBe("0006");
    expect(r.claim.state.reserved.spec).toBeNull();
  }, 60_000);

  it("postpones the run, reserving nothing, when the open pull requests cannot be read (AC-1)", async () => {
    const t = await env({ spec: [specAt("011")] });
    t.gh.routes.unshift({ method: "GET", path: /^\/repos\/o\/r\/pulls$/, reply: () => ({ status: 500, body: { message: "down" } }) });
    const r = await step(t.deps, t.specClaim);
    expect(t.adapter.ran).toEqual([]);
    expect(t.reserved({})).toEqual([]);
    expect(r.claim.state.reserved).toEqual({ spec: null, adr: null });
    expect(r.claim.state.history.join()).not.toMatch(/spec attempt 1 failed/);
  }, 60_000);

  it("appends the Spec: line for the reserved number and clears the reservation (AC-3)", async () => {
    const t = await env({ spec: [specAt("011", { "docs/decisions/0006-mine.md": "adr\n" })] });
    const r = await step(t.deps, t.specClaim);
    expect(t.gh.calls.find((x) => x.method === "PATCH" && x.url === "/repos/o/r/issues/7")?.body).toEqual({ body: "Do the thing.\n\nSpec: specs/011-thing/spec.md" });
    expect(r.claim.state.reserved).toEqual({ spec: null, adr: null });
  }, 60_000);

  const firmware = spec.replace("Domain: backend.", "Domain: firmware.");
  const withUi = (text: string) => `${text.slice(0, text.lastIndexOf("\n## "))}\n## 5. UI design\n\nNot applicable\n${text.slice(text.lastIndexOf("\n## "))}`;
  const refusal = (path: string) => `result: ${path} is missing: UI design section present for a non-UI domain`;
  const specText = (text: string, path = "specs/011-thing/spec.md") => (run: StageRun) =>
    ({ verdict: "revised", spec_path: path, pr_number: 12, head_sha: commitIn(run.worktree, { [path]: text }) });

  it("fails a revised spec the parser refuses, writes no Spec: line and keeps the number (spec 575 AC-1, AC-3)", async () => {
    const t = await env({ spec: [specText(withUi(firmware)), specText(firmware)] });
    const r = await step(t.deps, t.specClaim);
    expect(r.claim.state.history).toContain(`spec attempt 1 failed: ${refusal("specs/011-thing/spec.md")}`);
    expect(issuePatched(t.gh)).toBe(false);
    expect(r.claim.state.reserved.spec).toBe(11);
    const r2 = await step(t.deps, r.claim);
    expect(inputOf(t.paths, "7-spec-2-").spec_number).toBe("011");
    expect(r2.claim.state.history.some((h) => h.startsWith("spec attempt 2 failed: result: ") && h.includes("is missing"))).toBe(false);
    expect(issuePatched(t.gh)).toBe(true);
  }, 60_000);

  it("passes a revised spec the parser accepts, and does not judge a README-only split (spec 575 AC-1)", async () => {
    const ok = await env({ spec: [specText(firmware)] });
    const r = await step(ok.deps, ok.specClaim);
    expect(r.claim.state.history.some((h) => h.includes("is missing"))).toBe(false);
    expect(issuePatched(ok.gh)).toBe(true);
    const split = await env({ spec: [(run: StageRun) => ({
      verdict: "revised", spec_path: "specs/011-thing/spec.md", pr_number: 12,
      head_sha: commitIn(run.worktree, { "specs/011-thing/README.md": "# Split\n" }),
    })] });
    const r2 = await step(split.deps, split.specClaim);
    expect(r2.claim.state.history.some((h) => h.startsWith("spec attempt 1 failed:"))).toBe(false);
    expect(r2.claim.state.stage).toBe("fix");
    expect(r2.claim.state.scopeFixOwed).toContain("specs/011-thing/README.md: a split whose diff has no design under docs/designs/ that gains two children");
  }, 60_000);

  it("lists several missing items in the parser's order (spec 575 AC-1)", async () => {
    const t = await env({ spec: [specText(withUi(firmware).replace(/\n## 4\.[^\n]*/, "\n## 4. Gone"))] });
    const r = await step(t.deps, t.specClaim);
    const h = r.claim.state.history.find((x) => x.startsWith("spec attempt 1 failed: result: specs/011-thing/spec.md is missing: "))!;
    expect(h).toContain("; ");
    expect(h.endsWith("UI design section present for a non-UI domain")).toBe(true);
  }, 60_000);

  async function fixRun(track: "spec" | "issue", text: string) {
    let wt = "";
    const t = await setup(() => ({ fix: [(run: StageRun) => ({ head_sha: commitIn(run.worktree, { "specs/010-thing/spec.md": text }, "fix"), addressed: [] })] }),
      (sha) => ghRoutes(sha, { prs: { 12: { headRef: track === "spec" ? "spec-7" : "issue-7", head: () => head(wt), body: "Refs #7" } } }), (_p, w) => {
        wt = w;
        if (track === "spec") git(w, "checkout", "-q", "-b", "spec-7");
        commitIn(w, { "specs/010-thing/notes.md": "n\n" }, "base");
        git(w, "push", "-q", "-u", "origin", track === "spec" ? "spec-7" : "issue-7");
      });
    const c = at(t.claim, { stage: "fix", track, pr: { number: 12, head_sha: t.sha }, pendingFixInput: "Fix it." });
    await writeClaim(t.paths, c);
    return step(t.deps, c);
  }
  it("fails a fix on a spec PR whose spec the parser refuses; a fix on the issue track is not judged by it (spec 575 AC-2)", async () => {
    const r = await fixRun("spec", withUi(firmware));
    expect(r.claim.state.history).toContain(`fix attempt 1 failed: ${refusal("specs/010-thing/spec.md")}`);
    const issue = await fixRun("issue", withUi(firmware));
    expect(issue.claim.state.history.some((h) => h.includes("is missing"))).toBe(false);
  }, 60_000);

  it("fails a spec result with another number before the Spec: line is written, and the retry is given the reserved one (AC-3)", async () => {
    const t = await env({ spec: [specAt("012"), undefined] });
    const r = await step(t.deps, t.specClaim);
    expect(r.claim.state.history).toContain("spec attempt 1 failed: result: spec number 012 is not the reserved 011");
    expect(issuePatched(t.gh)).toBe(false);
    await step(t.deps, r.claim);
    expect(inputOf(t.paths, "7-spec-2-").spec_number).toBe("011");
  }, 60_000);

  it("an outside PR holds no number: a spec 999 and an ADR it adds change no reservation (spec 297 AC-3)", async () => {
    const t = await env({ spec: [undefined] }, { openPrs: [{ number: 30, author: "stranger", added: ["specs/999-x/spec.md", "docs/decisions/0006-x.md"] }] });
    await step(t.deps, t.specClaim);
    expect(inputOf(t.paths, "7-spec-1-")).toMatchObject({ spec_number: "011", adr_number: "0006" });
    expect(t.gh.calls.map((x) => x.url).filter((u) => u.includes("/pulls/30/files"))).toEqual([]);
  }, 60_000);

  it("an outside PR taking the reserved numbers replaces nothing, and the result passes (spec 297 AC-3)", async () => {
    const t = await env({ spec: [specAt("011", { "docs/decisions/0006-mine.md": "adr\n" })] }, { openPrs: [{ number: 30, author: "stranger", added: ["specs/011-x/spec.md", "docs/decisions/0006-x.md"] }] });
    const c: Claim = { ...t.specClaim, state: { ...t.specClaim.state, reserved: { spec: 11, adr: 6 } } };
    await writeClaim(t.paths, c);
    const r = await step(t.deps, c);
    expect(inputOf(t.paths, "7-spec-1-")).toMatchObject({ spec_number: "011", adr_number: "0006" });
    expect(t.reserved({})).toEqual([]);
    expect(r.claim.state.history.join()).not.toMatch(/failed/);
    expect(issuePatched(t.gh)).toBe(true);
  }, 60_000);

  it("a PR the maintainer or the App opened holds its number (spec 297 AC-3)", async () => {
    for (const author of ["adam26davidson", "panelator-pipeline[bot]"]) {
      const t = await env({ spec: [specAt("011")] }, { openPrs: [{ number: 30, author, added: ["specs/011-hand/spec.md"] }] });
      const c: Claim = { ...t.specClaim, state: { ...t.specClaim.state, reserved: { spec: null, adr: null } } };
      await writeClaim(t.paths, c);
      await step(t.deps, c);
      expect(inputOf(t.paths, "7-spec-1-").spec_number, author).toBe("012");
    }
  }, 120_000);

  it.each([
    [configuredAuthors.app, false], [configuredAuthors.app, true],
    [configuredAuthors.maintainer, false], [configuredAuthors.maintainer, true],
  ] as const)("counts both kinds for configured author %s (fork: %s), without reading outside PR files (spec 297 AC-1, AC-3)", async (author, fork) => {
    const otherAuthor = author === configuredAuthors.app ? configuredAuthors.maintainer : configuredAuthors.app;
    const openPrs = [
      { number: 30, author, fork, added: ["specs/014-hand/spec.md", "docs/decisions/0006-hand.md"] },
      { number: 31, author: otherAuthor, added: ["specs/011-hand/spec.md", "docs/decisions/0008-hand.md"] },
      ...outsideAuthors.map((author, i) => ({ number: 40 + i, author, added: ["specs/999-outside/spec.md", "docs/decisions/0007-outside.md"] })),
    ];
    const t = await env({ spec: [undefined] }, { openPrs }, configuredAuthors);
    await step(t.deps, t.specClaim);
    expect(inputOf(t.paths, "7-spec-1-")).toMatchObject({ spec_number: "015", adr_number: "0007" });
    const filesRead = t.gh.calls.filter((c) => c.method === "GET").map((c) => c.url.split("?")[0]).filter((url) => /\/pulls\/\d+\/files$/.test(url));
    expect([...new Set(filesRead)].sort()).toEqual(["/repos/o/r/pulls/30/files", "/repos/o/r/pulls/31/files"]);
  }, 60_000);

  it.each([configuredAuthors.app, configuredAuthors.maintainer])("replaces both reservations with the correct configured PR holders, including %s from a fork (spec 297 AC-3)", async (author) => {
    const otherAuthor = author === configuredAuthors.app ? configuredAuthors.maintainer : configuredAuthors.app;
    const t = await env({ spec: [specAt("012", { "docs/decisions/0007-mine.md": "adr\n" })] }, { openPrs: [
      { number: 30, author, fork: true, added: ["specs/011-hand/spec.md"] },
      { number: 31, author: otherAuthor, fork: true, added: ["docs/decisions/0006-hand.md"] },
    ] }, configuredAuthors);
    const c = at(t.specClaim, { reserved: { spec: 11, adr: 6 } });
    await writeClaim(t.paths, c);
    const r = await step(t.deps, c);
    expect(inputOf(t.paths, "7-spec-1-")).toMatchObject({ spec_number: "012", adr_number: "0007" });
    expect(t.reserved({})).toEqual([{
      kind: "number-reserved", issue: 7, spec: "012", adr: "0007",
      replaced_spec: "011", spec_held_by: "PR #30", replaced_adr: "0006", adr_held_by: "PR #31",
    }]);
    expect(r.claim.state.history.join("\n")).not.toContain("failed");
    expect(r.claim.state.reserved).toEqual({ spec: null, adr: null });
    expect(issuePatched(t.gh)).toBe(true);
  }, 60_000);

  it("keeps both reservations and accepts both result numbers when only unconfigured or near-match authors overlap (spec 297 AC-3)", async () => {
    const t = await env({ spec: [specAt("011", { "docs/decisions/0006-mine.md": "adr\n" })] }, { openPrs:
      outsideAuthors.map((author, i) => ({ number: 40 + i, author, added: ["specs/011-outside/spec.md", "docs/decisions/0006-outside.md"] })),
    }, configuredAuthors);
    const c = at(t.specClaim, { reserved: { spec: 11, adr: 6 } });
    await writeClaim(t.paths, c);
    const r = await step(t.deps, c);
    expect(inputOf(t.paths, "7-spec-1-")).toMatchObject({ spec_number: "011", adr_number: "0006" });
    expect(t.reserved({})).toEqual([]);
    expect(t.logs.filter((l) => l.kind === "number-replaced")).toEqual([]);
    expect(t.gh.calls.filter((c) => /\/pulls\/\d+\/files(?:\?|$)/.test(c.url))).toEqual([]);
    expect(r.claim.state.history.join("\n")).not.toContain("failed");
    expect(r.claim.state.reserved).toEqual({ spec: null, adr: null });
    expect(t.gh.calls.find((c) => c.method === "PATCH" && c.url === "/repos/o/r/issues/7")?.body).toEqual({ body: "Do the thing.\n\nSpec: specs/011-thing/spec.md" });
  }, 60_000);

  it.each([
    ["spec", configuredAuthors.app], ["spec", configuredAuthors.maintainer],
    ["adr", configuredAuthors.app], ["adr", configuredAuthors.maintainer],
  ] as const)("names the trusted fork PR holding the result's %s for %s after allocation (spec 297 AC-3)", async (kind, author) => {
    // The competing PR opens during the stage, after 011 and 0006 were allocated.
    const openPrs: NonNullable<RouteOver["openPrs"]> = [];
    const t = await env({ spec: [(run: StageRun) => {
      openPrs.push({ number: 30, author, fork: true, added: [kind === "spec" ? "specs/011-hand/spec.md" : "docs/decisions/0006-hand.md"] });
      return specAt("011", { "docs/decisions/0006-mine.md": "adr\n" })(run);
    }] }, { openPrs }, configuredAuthors);
    const r = await step(t.deps, t.specClaim);
    expect(inputOf(t.paths, "7-spec-1-")).toMatchObject({ spec_number: "011", adr_number: "0006" });
    const diagnostic = kind === "spec" ? "spec number 011" : "ADR 0006";
    expect(r.claim.state.history).toContain(`spec attempt 1 failed: result: ${diagnostic} is held by PR #30`);
    expect(r.claim.state.history.join("\n")).not.toContain("is not the reserved");
    expect(issuePatched(t.gh)).toBe(false);
    expect(t.gh.calls.some((c) => c.url.split("?")[0] === "/repos/o/r/pulls/30/files")).toBe(true);
  }, 60_000);

  it("names the holder of a spec or ADR number the branch adds: another PR, main or another claim's reservation (AC-3)", async () => {
    const cases: [string, Record<string, string>, string, { number: number; added: string[] }[]][] = [
      ["PR", { "docs/decisions/0006-mine.md": "a\n" }, "result: ADR 0006 is held by PR #30", [{ number: 30, added: ["docs/decisions/0006-other.md"] }]],
      ["main", { "docs/decisions/0005-mine.md": "a\n" }, "result: ADR 0005 is held by docs/decisions/0005-x.md", []],
      ["claim", { "docs/decisions/0009-mine.md": "a\n" }, "result: ADR 0009 is held by issue #8's reservation", []],
    ];
    for (const [name, extra, reason, openPrs] of cases) {
      const t = await env({ spec: [specAt("011", extra)] }, { openPrs });
      await writeClaim(t.paths, otherClaim(8, { spec: null, adr: 9 }, "/w8"));
      const r = await step(t.deps, t.specClaim);
      expect(r.claim.state.history, name).toContain(`spec attempt 1 failed: ${reason}`);
      expect(issuePatched(t.gh), name).toBe(false);
    }
  }, 120_000);

  it("fails a spec directory another open PR holds, naming the PR (AC-3)", async () => {
    // The hand-made PR is not visible when the number is reserved: it opens while the stage runs.
    let open: { number: number; added: string[] }[] = [];
    const t = await env({ spec: [(run: StageRun) => { open.push({ number: 31, added: ["specs/011-hand/spec.md"] }); return specAt("011")(run); }] });
    t.gh.routes.unshift({ method: "GET", path: /^\/repos\/o\/r\/pulls$/, reply: () => ({ body: open.map((p) => ({ number: p.number, user: { login: "adam26davidson" }, head: { ref: "hand", repo: { id: 1 } }, base: { repo: { id: 1 } } })) }) },
      { method: "GET", path: /^\/repos\/o\/r\/pulls\/31\/files$/, reply: () => ({ body: [{ filename: "specs/011-hand/spec.md", status: "added" }] }) });
    const r = await step(t.deps, t.specClaim);
    expect(r.claim.state.history).toContain("spec attempt 1 failed: result: spec number 011 is held by PR #31");
    expect(issuePatched(t.gh)).toBe(false);
  }, 60_000);

  describe("a reservation another holder has taken is replaced (spec 251 AC-2, AC-3)", () => {
    const withReserved = (t: { specClaim: Claim }, reserved: { spec: number | null; adr: number | null }): Claim => ({ ...t.specClaim, state: { ...t.specClaim.state, reserved } });

    it("replaces a held spec reservation, logs it, gives the new number, and checks the result against it", async () => {
      const t = await env({ spec: [specAt("011"), specAt("012")] }, { openPrs: [{ number: 30, added: ["specs/011-hand/spec.md"] }] });
      const c = withReserved(t, { spec: 11, adr: null });
      await writeClaim(t.paths, c);
      const r = await step(t.deps, c);
      expect(inputOf(t.paths, "7-spec-1-").spec_number).toBe("012");
      expect(t.reserved({ issue: 7, spec: "012", replaced_spec: "011", spec_held_by: "PR #30" })).toHaveLength(1);
      expect(r.claim.state.history).toContain("spec attempt 1 failed: result: spec number 011 is not the reserved 012");
      expect((await readClaim(t.paths, 7))!.state.reserved.spec).toBe(12);
      await step(t.deps, r.claim);
      expect(inputOf(t.paths, "7-spec-2-").spec_number).toBe("012");
      expect(t.reserved({ replaced_spec: "011" })).toHaveLength(1);
      expect(t.gh.calls.find((x) => x.method === "PATCH" && x.url === "/repos/o/r/issues/7")?.body).toEqual({ body: "Do the thing.\n\nSpec: specs/012-thing/spec.md" });
    }, 60_000);

    it("replaces a spec reservation that another claim holds", async () => {
      const t = await env({ spec: [undefined] });
      await writeClaim(t.paths, otherClaim(8, { spec: 11, adr: null }, "/w8"));
      const c = withReserved(t, { spec: 11, adr: null });
      await writeClaim(t.paths, c);
      await step(t.deps, c);
      expect(inputOf(t.paths, "7-spec-1-").spec_number).toBe("012");
      expect(t.reserved({ replaced_spec: "011", spec_held_by: "issue #8's reservation" })).toHaveLength(1);
    }, 60_000);

    it("replaces a held ADR reservation with the next free ADR number", async () => {
      const t = await env({ spec: [undefined] }, { issueBody: "Spec: specs/010-thing/spec.md" });
      const c = withReserved(t, { spec: null, adr: 5 });
      await writeClaim(t.paths, c);
      await step(t.deps, c);
      expect(inputOf(t.paths, "7-spec-1-").adr_number).toBe("0006");
      expect(t.reserved({ issue: 7, adr: "0006", replaced_adr: "0005", adr_held_by: "docs/decisions/0005-x.md" })).toHaveLength(1);
    }, 60_000);

    it("gives a reservation again and logs nothing while no other holder holds it", async () => {
      const t = await env({ spec: [undefined] });
      const c = withReserved(t, { spec: 11, adr: 6 });
      await writeClaim(t.paths, c);
      await step(t.deps, c);
      expect(inputOf(t.paths, "7-spec-1-")).toMatchObject({ spec_number: "011", adr_number: "0006" });
      expect(t.reserved({})).toEqual([]);
    }, 60_000);

    it("postpones the run and replaces nothing when a read fails", async () => {
      const t = await env({ spec: [specAt("012")] }, { openPrs: [{ number: 30, added: ["specs/011-hand/spec.md"] }] });
      const c = withReserved(t, { spec: 11, adr: null });
      await writeClaim(t.paths, c);
      t.gh.routes.unshift({ method: "GET", path: /^\/repos\/o\/r\/pulls$/, reply: () => ({ status: 500, body: { message: "down" } }) });
      const r = await step(t.deps, c);
      expect(t.adapter.ran).toEqual([]);
      expect(t.reserved({})).toEqual([]);
      expect(r.claim.state.reserved.spec).toBe(11);
    }, 60_000);
  });

  const implPlan = { ...plan, tasks: [{ id: "T1", description: "d", files: ["a.txt"] }] };
  it("passes an implement result adding its reserved ADR and frees the number; fails one adding a held ADR (AC-2, AC-4)", async () => {
    const adr = (name: string) => (run: StageRun) => { commitIn(run.worktree, { [`docs/decisions/${name}`]: "adr\n" }); return impl(head(run.worktree)); };
    const ok = await env({ implement: [adr("0006-mine.md")] }, { issueBody: "Spec: specs/010-thing/spec.md" });
    const okClaim = at(ok.claim, { stage: "implement", plan: implPlan as never });
    const done = await step(ok.deps, okClaim);
    expect(inputOf(ok.paths, "7-implement-1-").adr_number).toBe("0006");
    expect(done.claim.state).toMatchObject({ stage: "verify", reserved: { spec: null, adr: null } });

    const held = await env({ implement: [adr("0006-mine.md")] }, { issueBody: "Spec: specs/010-thing/spec.md" });
    held.gh.routes.unshift({ method: "GET", path: /^\/repos\/o\/r\/pulls$/, reply: (_m, _b, url) => ({ body: url.searchParams.has("head") ? [] : [{ number: 30, user: { login: "adam26davidson" }, head: { ref: "hand", repo: { id: 1 } }, base: { repo: { id: 1 } } }] }) },
      { method: "GET", path: /^\/repos\/o\/r\/pulls\/30\/files$/, reply: () => ({ body: [{ filename: "docs/decisions/0006-other.md", status: "added" }] }) });
    // Reserved 0007 past the other PR, so the 0006 the run takes is held.
    const failed = await step(held.deps, at(held.claim, { stage: "implement", plan: implPlan as never }));
    expect(inputOf(held.paths, "7-implement-1-").adr_number).toBe("0007");
    expect(failed.claim.state.history.join("\n")).toContain("result: ADR 0006 is held by PR #30");
    expect(failed.claim.state.reserved.adr).toBeNull();
  }, 120_000);

  it("counts the chain's own PR's added ADR when reserving for the fix stage (AC-2)", async () => {
    const t = await env({ fix: [(run: StageRun) => ({ head_sha: head(run.worktree), addressed: [] })] }, { issueBody: "Spec: specs/010-thing/spec.md" });
    t.gh.routes.unshift({ method: "GET", path: /^\/repos\/o\/r\/pulls$/, reply: (_m, _b, url) => ({ body: url.searchParams.has("head") ? [] : [{ number: 9, user: { login: "panelator-pipeline[bot]" }, head: { ref: "issue-7", repo: { id: 1 } }, base: { repo: { id: 1 } } }] }) },
      { method: "GET", path: /^\/repos\/o\/r\/pulls\/9\/files$/, reply: () => ({ body: [{ filename: "docs/decisions/0006-mine.md", status: "added" }] }) });
    await step(t.deps, at(t.claim, { stage: "fix", plan: implPlan as never, pr: { number: 9, head_sha: t.sha }, pendingFixInput: "fix it" }));
    expect(inputOf(t.paths, "7-fix-1-").adr_number).toBe("0007");
  }, 60_000);

  it("fails a fix result adding a held ADR (AC-4)", async () => {
    const t = await env({ fix: [(run: StageRun) => { commitIn(run.worktree, { "docs/decisions/0005-again.md": "adr\n" }); return { head_sha: head(run.worktree), addressed: [] }; }] }, { issueBody: "Spec: specs/010-thing/spec.md" });
    const c = at(t.claim, { stage: "fix", plan: implPlan as never, pr: { number: 9, head_sha: t.sha }, pendingFixInput: "fix it" });
    const r = await step(t.deps, c);
    expect(r.claim.state.history.join("\n")).toContain("result: ADR 0005 is held by docs/decisions/0005-x.md");
  }, 60_000);
});
describe("driver: a spec PR moves its spec (spec 071)", () => {
  const body = (line: string) => `Do the thing.\n\nSpec: ${line}\n\nTrailer`;
  const topWith = (...specs: string[]) => `# Top design\n\n## Children\n\n- \`specs/010-thing/spec.md\`\n${specs.map((s) => `- \`${s}\`\n`).join("")}`;
  const bodyPatch = (gh: { calls: { method: string; url: string; body?: unknown }[] }) => gh.calls.find((x) => x.method === "PATCH" && x.url === "/repos/o/r/issues/7")?.body as { body: string } | undefined;

  /** The spec PR holds `line`; main holds `mainHas` (a spec directory) when given. */
  async function env(results: (sha: string) => Record<string, Scripted[]>, line: string, opts: { mainHas?: string; openPrs?: { number: number; added: string[] }[]; others?: Claim[]; track?: "spec" | "issue" } = {}) {
    let wt = "";
    const files = withTopDesign({ "a.txt": "a\n", "specs/010-thing/spec.md": spec, ...(opts.mainHas ? { [`${opts.mainHas}/spec.md`]: spec } : {}) }, "specs/010-thing/spec.md");
    const prs = { 12: { headRef: "spec-7", head: () => head(wt), body: "Refs #7" } };
    const t = await setup(results, (sha) => ghRoutes(sha, { issueBody: body(line), prs, openPrs: opts.openPrs }), (_p, w) => {
      wt = w;
      git(w, "checkout", "-q", "-b", "spec-7");
      commitIn(w, { [line]: spec, "docs/top.md": topWith(line) }, "spec work");
      git(w, "push", "-q", "-u", "origin", "spec-7");
    }, files);
    const logs: Record<string, unknown>[] = [];
    t.deps.log = (rec) => { logs.push(rec); };
    for (const o of opts.others ?? []) await writeClaim(t.paths, o);
    const c = at(t.claim, { stage: "fix", track: "spec", pr: { number: 12, head_sha: t.sha }, pendingFixInput: "Fix it." });
    await writeClaim(t.paths, c);
    return { ...t, logs, c, of: (k: string) => logs.filter((l) => l.kind === k) };
  }
  /** The fix: `git mv` the old directory to the new one (or copy it), fix the parent's bullet, and report `spec_path`. */
  const moveFix = (from: string, to: string, o: { copy?: boolean; report?: string | null } = {}) => (run: StageRun) => {
    const wt = run.worktree;
    if (o.copy) execFileSync("cp", ["-r", join(wt, from), join(wt, to)]);
    else git(wt, "mv", from, to);
    const sha = commitIn(wt, { "docs/top.md": topWith(`${to}/spec.md`) }, "move");
    const report = o.report === undefined ? `${to}/spec.md` : o.report;
    return { head_sha: sha, addressed: [], ...(report === null ? {} : { spec_path: report }) };
  };
  const other = (issue: number, spec_: number | null): Claim =>
    ({ issue, state: { ...initialChainState(issue), reserved: { spec: spec_, adr: null } }, worktree: `/w${issue}`, started_at: new Date().toISOString(), last_activity_at: new Date().toISOString(), run_id: null });

  it("replays issue #41: the rename without spec_path fails with the three violations; with it the scope is ok, the line is rewritten and the reservation spent (AC-1, AC-5, AC-7)", async () => {
    const bad = await env(() => ({ fix: [moveFix("specs/030-x", "specs/031-x", { report: null })] }), "specs/030-x/spec.md", { mainHas: "specs/030-other" });
    const r0 = await step(bad.deps, bad.c);
    expect(inputOf(bad.paths, "7-fix-1-").spec_number).toBe("031");
    expect(r0.claim.state.pendingFixInput).toContain("specs/030-x/spec.md: no Parent line");
    expect(r0.claim.state.pendingFixInput).toContain("docs/top.md: outside spec PR scope");
    expect(r0.claim.state.pendingFixInput).toContain("specs/031-x/spec.md: another spec; specs/030-x/spec.md does not link to it");
    expect(bodyPatch(bad.gh)).toBeUndefined();

    const t = await env(() => ({ fix: [moveFix("specs/030-x", "specs/031-x")] }), "specs/030-x/spec.md", { mainHas: "specs/030-other" });
    const r = await step(t.deps, t.c);
    expect(inputOf(t.paths, "7-fix-1-").spec_number).toBe("031");
    expect(t.of("number-reserved").map((l) => l.spec)).toEqual(["031"]);
    expect(r.claim.state.history.join()).not.toMatch(/failed/);
    expect(r.claim.state.pendingFixInput ?? "").not.toContain("outside spec PR scope");
    expect(bodyPatch(t.gh)).toEqual({ body: body("specs/031-x/spec.md") });
    expect(t.of("spec-moved")).toEqual([{ kind: "spec-moved", issue: 7, from: "specs/030-x/spec.md", to: "specs/031-x/spec.md" }]);
    expect(r.claim.state.reserved.spec).toBeNull();
  }, 60_000);

  it("moves to a new slug on a free number with no reservation (AC-1, AC-5)", async () => {
    const t = await env(() => ({ fix: [moveFix("specs/072-a", "specs/072-b")] }), "specs/072-a/spec.md");
    const r = await step(t.deps, t.c);
    expect(inputOf(t.paths, "7-fix-1-").spec_number).toBeUndefined();
    expect(t.of("number-reserved").filter((l) => l.spec !== undefined)).toEqual([]);
    expect(bodyPatch(t.gh)).toEqual({ body: body("specs/072-b/spec.md") });
    expect(r.claim.state.history.join()).not.toMatch(/failed/);
  }, 60_000);

  it("reserves a number held by an open PR or another claim, gives a set reservation again, and does not count the chain's own PR (AC-1)", async () => {
    const pr = await env(() => ({ fix: [undefined] }), "specs/030-x/spec.md", { openPrs: [{ number: 30, added: ["specs/030-hand/spec.md"] }] });
    await step(pr.deps, pr.c);
    expect(inputOf(pr.paths, "7-fix-1-").spec_number).toBe("031");
    const cl = await env(() => ({ fix: [undefined] }), "specs/030-x/spec.md", { others: [other(8, 30)] });
    await step(cl.deps, cl.c);
    expect(inputOf(cl.paths, "7-fix-1-").spec_number).toBe("031");
    const set = await env(() => ({ fix: [undefined] }), "specs/030-x/spec.md");
    await writeClaim(set.paths, at(set.c, {}, {}));
    const c2 = at(set.c, { reserved: { spec: 44, adr: null } });
    await writeClaim(set.paths, c2);
    await step(set.deps, c2);
    expect(inputOf(set.paths, "7-fix-1-").spec_number).toBe("044");
    const own = await env(() => ({ fix: [undefined] }), "specs/030-x/spec.md", { openPrs: [{ number: 12, added: ["specs/030-x/spec.md"] }] });
    await step(own.deps, own.c);
    expect(inputOf(own.paths, "7-fix-1-").spec_number).toBeUndefined();
  }, 120_000);

  it("reserves nothing for a spec on main (AC-1)", async () => {
    const t = await env(() => ({ fix: [undefined] }), "specs/010-thing/spec.md", { openPrs: [{ number: 30, added: ["specs/010-hand/spec.md"] }] });
    await step(t.deps, t.c);
    expect(inputOf(t.paths, "7-fix-1-").spec_number).toBeUndefined();
  }, 60_000);

  const failures: [string, string, string, Parameters<typeof moveFix>[2], string][] = [
    ["a rename to a number that is not the reservation (item 5)", "specs/033-x", "specs/030-x", {}, "result: spec number 033 is not the issue's 030 or the reserved 031"],
    ["a copy (item 3)", "specs/031-x", "specs/030-x", { copy: true }, "result: spec moved to specs/031-x/spec.md but specs/030-x/ still holds files"],
  ];
  for (const [name, to, from, o, reason] of failures) {
    it(`fails ${name} and leaves the issue body alone (AC-2)`, async () => {
      const t = await env(() => ({ fix: [moveFix(from, to, o)] }), "specs/030-x/spec.md", { mainHas: "specs/030-other" });
      const r = await step(t.deps, t.c);
      expect(r.claim.state.history).toContain(`fix attempt 1 failed: ${reason}`);
      expect(bodyPatch(t.gh)).toBeUndefined();
    }, 60_000);
  }

  it("fails a move onto a spec directory on main, even with the line path's number (AC-2 item 6)", async () => {
    const t = await env(() => ({ fix: [(run: StageRun) => { git(run.worktree, "rm", "-q", "-r", "specs/030-x"); return { head_sha: commitIn(run.worktree, { "specs/030-other/spec.md": "changed\n" }), addressed: [], spec_path: "specs/030-other/spec.md" }; }] }), "specs/030-x/spec.md", { mainHas: "specs/030-other" });
    const r = await step(t.deps, t.c);
    expect(r.claim.state.history.join()).toContain("result: spec number 030 is held by origin/main");
    expect(bodyPatch(t.gh)).toBeUndefined();
  }, 60_000);

  it("fails a move with no spec at the new path, an issue-track move, and a move of a spec on main (AC-2 items 4, 1, 2)", async () => {
    const none = await env(() => ({ fix: [(run: StageRun) => { git(run.worktree, "rm", "-q", "-r", "specs/072-a"); return { head_sha: commitIn(run.worktree, { "b.txt": "b\n" }), addressed: [], spec_path: "specs/031-x/spec.md" }; }] }), "specs/072-a/spec.md");
    const r1 = await step(none.deps, none.c);
    expect(r1.claim.state.history.join()).toContain("result: no spec at specs/031-x/spec.md");
    const issueTrack = await specMoveReason({} as DriverDeps, { state: { track: "issue" } } as Claim, "specs/072-a/spec.md", "specs/072-b/spec.md");
    expect(issueTrack).toBe("result: spec_path differs from the issue's Spec: line");
    const onMain = await env(() => ({ fix: [(run: StageRun) => ({ head_sha: head(run.worktree), addressed: [], spec_path: "specs/011-y/spec.md" })] }), "specs/010-thing/spec.md");
    const r3 = await step(onMain.deps, onMain.c);
    expect(r3.claim.state.history.join()).toContain("result: the spec at specs/010-thing/spec.md is on main and cannot move");
    for (const t of [none, onMain]) expect(bodyPatch(t.gh)).toBeUndefined();
  }, 120_000);

  describe("the spec stage (AC-3)", () => {
    const specClaim = async (t: Awaited<ReturnType<typeof env>>) => {
      const c = at(t.c, { stage: "spec", track: "spec", specMode: "write" });
      await writeClaim(t.paths, c);
      return c;
    };
    const revised = (from: string, to: string) => (run: StageRun) => {
      git(run.worktree, "mv", from, to);
      return { verdict: "revised", spec_path: `${to}/spec.md`, pr_number: 12, head_sha: commitIn(run.worktree, { "docs/top.md": topWith(`${to}/spec.md`) }, "move") };
    };
    it("rewrites the line for a revised result that moves the spec, and refuses one that moves a spec on main", async () => {
      const t = await env(() => ({ spec: [revised("specs/072-a", "specs/072-b")] }), "specs/072-a/spec.md");
      const r = await step(t.deps, await specClaim(t));
      expect(r.claim.state.history.join()).not.toMatch(/failed/);
      expect(bodyPatch(t.gh)).toEqual({ body: body("specs/072-b/spec.md") });
      expect(t.of("spec-moved")).toHaveLength(1);
      const m = await env(() => ({ spec: [(run: StageRun) => ({ verdict: "revised", spec_path: "specs/011-y/spec.md", pr_number: 12, head_sha: head(run.worktree) })] }), "specs/010-thing/spec.md");
      const r2 = await step(m.deps, await specClaim(m));
      expect(r2.claim.state.history.join()).toContain("result: the spec at specs/010-thing/spec.md is on main and cannot move");
      expect(bodyPatch(m.gh)).toBeUndefined();
    }, 120_000);
  });
});

describe("driver: a PR a mismatched implement result names on another branch (spec 171)", () => {
  const OTHER = "b".repeat(40);
  const stray = (headSha: string) => ({ pr_number: 20, head_sha: headSha, tasks_done: ["T1"] });
  const CLOSE = ["POST /repos/o/r/issues/20/comments", "PATCH /repos/o/r/pulls/20", "DELETE /repos/o/r/git/refs/heads/spec-7"];
  const strayLogs = (logs: Record<string, unknown>[]) => logs.filter((l) => String(l.kind).startsWith("stray-pr"));

  async function strayRun(opts: {
    result?: (sha: string) => unknown;
    pr?: PrOver;
    push?: boolean;
    routes?: Route[];
    arrange?: (paths: Awaited<ReturnType<typeof setup>>["paths"], claim: Claim) => Promise<Claim | void>;
  } = {}) {
    let pair!: ReturnType<typeof repoPair>;
    const env = await setup(
      (sha) => ({ implement: [(opts.result ?? stray)(sha)] }),
      (sha) => [...(opts.routes ?? []), ...deletingRoutes(() => pair, sha, { prs: { 20: { headRef: "spec-7", ...opts.pr } } })],
      (p) => { pair = p; if (opts.push !== false) strayBranch(p, "spec-7", 20); },
    );
    const logs: Record<string, unknown>[] = [];
    env.deps.log = (r) => { logs.push(r); };
    let c = at(env.claim, { stage: "implement", plan: plan as never });
    await writeClaim(env.paths, c);
    c = (await opts.arrange?.(env.paths, c)) || c;
    const r = await step(env.deps, c);
    return { ...env, pair, logs, r };
  }
  const originHas = (pair: ReturnType<typeof repoPair>, branch: string) => git(pair.origin, "branch", "--list", branch).trim() !== "";
  const failedAsToday = (claim: Claim) => {
    expect(claim.state.history).toContain("implement attempt 1 failed: result: pr mismatch");
    expect(claim.state).toMatchObject({ stage: "implement", attempt: 2, pr: null, chainErrors: 0 });
  };

  it.each([["the worktree head", (sha: string) => sha], ["another head (AC-2)", () => OTHER]])(
    "saves, closes with a comment and deletes the stray PR when the result names %s (AC-1)", async (_name, headSha) => {
      const { r, gh, paths, pair, logs, claim } = await strayRun({ result: (sha) => stray(headSha(sha)) });
      failedAsToday(r.claim);
      const saved = readdirSync(paths.patches).filter((f) => f.includes("stray-pr"));
      expect(saved).toHaveLength(1);
      expect(readFileSync(join(paths.patches, saved[0]), "utf8")).toContain("stray attempt");
      expect(writes(gh)).toEqual(CLOSE);
      expect(gh.calls.find((x) => x.url === "/repos/o/r/issues/20/comments")?.body).toEqual({ body: strayComment("spec-7", "issue-7") });
      expect(gh.calls.find((x) => x.method === "PATCH" && x.url === "/repos/o/r/pulls/20")?.body).toEqual({ state: "closed" });
      expect(originHas(pair, "spec-7")).toBe(false);
      expect(strayLogs(logs)).toEqual([{ kind: "stray-pr-closed", issue: 7, pr: 20, branch: "spec-7", patch: join(paths.patches, saved[0]) }]);
      expect(git(claim.worktree, "for-each-ref", "refs/remotes/origin/stray-pr-20")).toBe("");
    }, 60_000);

  it("logs a null patch when the PR held no commit outside origin/main (AC-1)", async () => {
    const { logs, paths } = await strayRun({ push: false, arrange: async (_p, c) => { git(c.worktree, "push", "-q", "origin", "origin/main:refs/pull/20/head"); } });
    expect(strayLogs(logs)).toEqual([{ kind: "stray-pr-closed", issue: 7, pr: 20, branch: "spec-7", patch: null }]);
    expect(patchFiles(paths)).toEqual([]);
  }, 60_000);

  type Paths = Awaited<ReturnType<typeof setup>>["paths"];
  const chain = (issue: number, patch: Partial<ChainState> = {}): ChainState => ({ ...initialChainState(issue), ...patch });
  const claimOf = (claim: Claim, issue: number, patch: Partial<ChainState> = {}) => (paths: Paths) => writeClaim(paths, { ...claim, issue, state: chain(issue, patch) });
  const otherClaim = (issue: number, patch: Partial<ChainState> = {}) => async (paths: Paths, c: Claim) => { await claimOf(c, issue, patch)(paths); };
  const paused = (patch: Partial<ChainState>) => async (paths: Paths) => {
    await writePaused(paths, { issue: 8, phase: "paused", nonce: "n", state: chain(8, patch), question: Q, asking_stage: "plan", question_comment_id: 1, asked_at: "2026-12-01T00:00:00Z", reminded: false, answer: null, reply_comment_id: null });
  };
  const blocked = (patch: Partial<ChainState>, pr: number) => async (paths: Paths, c: Claim) => {
    await writeBlocked(paths, { issue: 8, state: chain(8, patch), worktree: c.worktree, since: "2026-12-01T00:00:00Z", condition: { kind: "board", main_sha: OTHER }, pr: { number: pr, head_sha: OTHER } });
  };
  const held = (branch: string) => [{ branch, head: OTHER }];
  const pr20 = { number: 20, head_sha: OTHER };

  it.each<[string, string, PrOver, ((paths: Paths, c: Claim) => Promise<Claim | void>)?]>([
    ["another account's PR", "not the bot's", { author: "maintainer" }],
    ["this chain's own branch", "own branch", { headRef: "issue-7" }],
    ["another claim's branch", "claimed branch", { headRef: "issue-8" }, otherClaim(8)],
    ["a parked PR's issue branch", "claimed branch", { headRef: "issue-8" }, otherClaim(8, { track: "spec", parkedPr: { number: 31, head_sha: OTHER } })],
    ["a claim's held branch", "held branch", {}, otherClaim(8, { heldWork: held("spec-7") })],
    ["this claim's held branch, not yet in its file", "held branch", {}, async (_p, c) => at(c, { heldWork: held("spec-7") })],
    ["a claim's bound PR", "bound pr", {}, otherClaim(8, { pr: pr20 })],
    ["a claim's parked PR", "bound pr", {}, otherClaim(8, { parkedPr: pr20 })],
    ["a paused record's branch", "paused branch", {}, paused({ heldWork: held("spec-7") })],
    ["a paused record's PR", "paused pr", {}, paused({ pr: pr20 })],
    ["a blocked record's branch", "blocked branch", { headRef: "issue-8" }, blocked({}, 31)],
    ["a blocked record's PR", "blocked pr", {}, blocked({}, 20)],
  ])("keeps %s: %s (AC-3)", async (_name, reason, pr, arrange) => {
    // A PR from the chain's own branch fails only on its head.
    const result = reason === "own branch" ? () => stray(OTHER) : undefined;
    const { r, gh, logs, paths, pair } = await strayRun({ pr, arrange, result });
    expect(r.claim.state.history).toContain("implement attempt 1 failed: result: pr mismatch");
    expect(writes(gh)).toEqual([]);
    expect(strayLogs(logs)).toEqual([{ kind: "stray-pr-kept", issue: 7, pr: 20, branch: pr.headRef ?? "spec-7", reason }]);
    expect(patchFiles(paths)).toEqual([]);
    expect(originHas(pair, "spec-7")).toBe(true);
  }, 60_000);

  it.each<[string, PrOver]>([["closed", { state: "closed" }], ["merged", { merged: true }]])("leaves a %s PR alone, with no record (AC-3)", async (_name, pr) => {
    const { gh, logs } = await strayRun({ pr });
    expect(writes(gh)).toEqual([]);
    expect(strayLogs(logs)).toEqual([]);
  }, 60_000);

  const boom = { status: 403, body: { message: "boom" } };
  const failing = (method: string, path: RegExp): Route[] => [{ method, path, reply: () => boom }];
  const dirs = { paused: "", blocked: "" };

  it.each<[string, Parameters<typeof strayRun>[0], number]>([
    ["reading the PR", { routes: failing("GET", /^\/repos\/o\/r\/pulls\/20$/) }, 0],
    // Corrupted while the stage runs: a record corrupt before it makes the reservation read fail first (spec 251 AC-1).
    ["listing the paused records", { arrange: async (paths: Paths) => { dirs.paused = paths.paused; }, result: () => () => { writeFileSync(join(dirs.paused, "8.json"), "{"); return stray(OTHER); } }, 0],
    ["listing the blocked records", { arrange: async (paths: Paths) => { dirs.blocked = paths.blocked; }, result: () => () => { writeFileSync(join(dirs.blocked, "8.json"), "{"); return stray(OTHER); } }, 0],
    ["fetching its head", { push: false }, 0],
    ["commenting", { routes: failing("POST", /^\/repos\/o\/r\/issues\/20\/comments$/) }, 1],
    ["closing", { routes: failing("PATCH", /^\/repos\/o\/r\/pulls\/20$/) }, 2],
    ["deleting the branch", { routes: failing("DELETE", /^\/repos\/o\/r\/git\/refs\/heads\/.+$/) }, 3],
  ])("keeps the failure as it is when %s throws, and takes no later step (AC-4)", async (_name, opts, taken) => {
    // A head that is not the worktree's: prBound does not read the PR, so only the cleanup meets the failing read.
    const { r, gh, logs, paths } = await strayRun({ result: () => stray(OTHER), ...opts });
    failedAsToday(r.claim);
    expect(writes(gh)).toEqual(CLOSE.slice(0, taken));
    expect(strayLogs(logs)).toEqual([{ kind: "stray-pr-cleanup-failed", issue: 7, pr: 20, msg: expect.any(String) }]);
    expect(await readClaim(paths, 7)).not.toBeNull();
  }, 60_000);

  it("keeps the failure as it is when listing claims throws (AC-4)", async () => {
    // Written while the stage runs, so nothing before the cleanup reads it.
    let claims = "";
    const { r, gh, logs } = await strayRun({
      arrange: async (paths) => { claims = paths.claims; },
      result: () => () => { writeFileSync(join(claims, "8.json"), "{"); return stray(OTHER); },
    });
    failedAsToday(r.claim);
    expect(writes(gh)).toEqual([]);
    expect(strayLogs(logs)).toEqual([{ kind: "stray-pr-cleanup-failed", issue: 7, pr: 20, msg: expect.any(String) }]);
  }, 60_000);

  it("does not run the cleanup for a fix result that fails with pr mismatch (AC-5)", async () => {
    const env = await setup(() => ({ fix: [{ head_sha: OTHER, addressed: [0] }] }));
    const logs: Record<string, unknown>[] = [];
    env.deps.log = (r) => { logs.push(r); };
    const c = at(env.claim, { stage: "fix", plan: plan as never, pr: { number: 9, head_sha: env.sha }, pendingFixInput: "x" });
    await writeClaim(env.paths, c);
    const r = await step(env.deps, c);
    expect(r.claim.state.history).toContain("fix attempt 1 failed: result: pr mismatch");
    expect(writes(env.gh)).toEqual([]);
    expect(strayLogs(logs)).toEqual([]);
  }, 60_000);
});

describe("driver: a chain that ends done leaves its issue closed (spec 341)", () => {
  const merging = async (over: RouteOver = {}) => {
    const t = await setup(() => ({}), (sha) => ghRoutes(sha, over));
    const claim: Claim = { ...t.claim, state: { ...t.claim.state, stage: "merge", pr: { number: 9, head_sha: t.sha } } };
    await writeClaim(t.paths, claim);
    const sleeps: number[] = [];
    const logs: Record<string, unknown>[] = [];
    t.deps.sleep = async (ms) => { sleeps.push(ms); };
    t.deps.log = (r) => { logs.push(r); };
    return { ...t, claim, sleeps, logs, merges: watchMerges(t.deps, t.paths) };
  };
  const issueWrites = (gh: { calls: { method: string; url: string }[] }) => writes(gh).filter((w) => !w.startsWith("PUT "));
  const patches = (gh: { calls: { method: string; url: string }[] }) => gh.calls.filter((c) => c.method === "PATCH" && c.url === "/repos/o/r/issues/7");
  const findings = (paths: { findingsQueue: string }) => {
    try { return readFileSync(paths.findingsQueue, "utf8").trim().split("\n").map((l) => JSON.parse(l)); } catch { return []; }
  };
  const released = (paths: Parameters<typeof watchMerges>[1]) => {
    const db = openIndex(paths, { readOnly: true });
    try { return (db.prepare("SELECT payload FROM events WHERE kind = 'issue.released'").all() as { payload: string }[]).map((r) => JSON.parse(r.payload)); } finally { db.close(); }
  };
  const UNLABEL = "DELETE /repos/o/r/issues/7/labels/in-progress";
  const CLOSE = "PATCH /repos/o/r/issues/7";
  const COMMENT = "POST /repos/o/r/issues/7/comments";

  // `lagging` is how many reads of the state still say open, as GitHub closes an issue a moment after the merge.
  it.each<[string, number, number[]]>([
    ["closed at the first read", 0, []],
    ["closed at the second read", 1, [10_000]],
  ])("leaves an issue %s alone (AC-2)", async (_name, lagging, waits) => {
    const t = await merging();
    const read = t.deps.gh.isIssueOpen.bind(t.deps.gh);
    let reads = 0;
    vi.spyOn(t.deps.gh, "isIssueOpen").mockImplementation(async (n) => (reads++ < lagging ? true : read(n)));
    const r = await step(t.deps, t.claim);
    expect(r.status).toBe("ended");
    expect(t.sleeps).toEqual(waits);
    expect(issueWrites(t.gh)).toEqual([UNLABEL]);
    expect(findings(t.paths)).toEqual([]);
    expect(t.logs.filter((l) => l.kind === "issue-left-open")).toEqual([]);
  }, 60_000);

  it("closes an issue the merge left open and records it (AC-3)", async () => {
    const t = await merging({ issueLeftOpen: true });
    const r = await step(t.deps, t.claim);
    expect(r.status).toBe("ended");
    expect(t.sleeps).toEqual([10_000]);
    expect(issueWrites(t.gh)).toEqual([CLOSE, COMMENT, UNLABEL]);
    expect(patches(t.gh)[0]).toMatchObject({ body: { state: "closed" } });
    expect(t.logs).toContainEqual({ kind: "issue-left-open", issue: 7, pr: 9 });
    expect(findings(t.paths)).toEqual([expect.objectContaining({ issue: 7, stage: "merge", run_id: "merge-9", finding: expect.objectContaining({ what: expect.stringMatching(/#9 merged without closing issue #7/) }) })]);
    const body = (t.gh.calls.find((c) => c.method === "POST" && c.url === "/repos/o/r/issues/7/comments")!.body as { body: string }).body;
    expect(body).toMatch(/#9 merged without closing this issue/);
    expect(body).not.toMatch(CLOSING_KEYWORD);
    expect(released(t.paths)).toEqual([expect.objectContaining({ reason: "done" })]);
    expect(await readClaim(t.paths, 7)).toBeNull();
  }, 60_000);

  it("finishes a failed close from the claim on disk, recording the merge once (AC-4)", async () => {
    const t = await merging({ issueLeftOpen: true });
    const close = t.deps.gh.closeIssue.bind(t.deps.gh);
    vi.spyOn(t.deps.gh, "closeIssue").mockRejectedValueOnce(new Error("close boom")).mockImplementation(close);
    await expect(step(t.deps, t.claim)).rejects.toThrow("close boom");
    const onDisk = (await readClaim(t.paths, 7))!;
    expect(onDisk.state.stage).toBe("done");
    expect(onDisk.pendingActions).toEqual([{ type: "ensure_closed" }, { type: "label", add: [], remove: ["in-progress"] }, { type: "done" }]);
    const r = await step(t.deps, onDisk);
    expect(r.status).toBe("ended");
    expect(patches(t.gh)).toHaveLength(1);
    expect(await readClaim(t.paths, 7)).toBeNull();
    expect(t.merges.stored()).toHaveLength(1);
    expect(t.merges.emitted).toHaveLength(1);
    expect(t.merges.jsonl()).toBe(1);
    expect(t.gh.calls.filter((c) => c.method === "PUT")).toHaveLength(1);
  }, 60_000);

  it("does not repeat the close after a failed label removal (AC-4)", async () => {
    const t = await merging({ issueLeftOpen: true });
    const remove = t.deps.gh.removeLabel.bind(t.deps.gh);
    vi.spyOn(t.deps.gh, "removeLabel").mockRejectedValueOnce(new Error("label boom")).mockImplementation(remove);
    await expect(step(t.deps, t.claim)).rejects.toThrow("label boom");
    const onDisk = (await readClaim(t.paths, 7))!;
    expect(onDisk.pendingActions).toEqual([{ type: "label", add: [], remove: ["in-progress"] }, { type: "done" }]);
    const r = await step(t.deps, onDisk);
    expect(r.status).toBe("ended");
    expect(issueWrites(t.gh)).toEqual([CLOSE, COMMENT, UNLABEL]);
    expect(findings(t.paths)).toHaveLength(1);
    expect(t.merges.stored()).toHaveLength(1);
    expect(t.merges.jsonl()).toBe(1);
    expect(t.gh.calls.filter((c) => c.method === "PUT")).toHaveLength(1);
    expect(released(t.paths)).toEqual([expect.objectContaining({ reason: "done" })]);
  }, 60_000);
});

describe("driver: a chain that ends done clears its ledger's failure count (spec 514 AC-2)", () => {
  const ending = async (withLedger: boolean) => {
    const t = await setup(() => ({}), (sha) => ghRoutes(sha, { issueLeftOpen: true }));
    const chainFailures = { count: 4, last: "boom" };
    const claim: Claim = {
      ...t.claim, state: { ...t.claim.state, stage: "done", pr: { number: 9, head_sha: t.sha }, prMerged: true, chainFailures, rescues: 1 },
      pendingActions: [{ type: "ensure_closed" }, { type: "done" }],
    };
    await writeClaim(t.paths, claim);
    if (withLedger) await writeLedger(t.paths, 7, ledgerOf(claim.state));
    t.deps.sleep = async () => {};
    return { ...t, claim };
  };

  it("writes the ledger again with no count, every other field unchanged", async () => {
    const t = await ending(true);
    const r = await step(t.deps, t.claim);
    expect(r.status).toBe("ended");
    expect(await readClaim(t.paths, 7)).toBeNull();
    const l = JSON.parse(readFileSync(ledgerFile(t.paths), "utf8"));
    expect(l.chainFailures).toBeNull();
    expect(l.rescues).toBe(1);
  }, 60_000);

  it("creates no ledger file for an issue with none", async () => {
    const t = await ending(false);
    const r = await step(t.deps, t.claim);
    expect(r.status).toBe("ended");
    expect(await readClaim(t.paths, 7)).toBeNull();
    expect(existsSync(ledgerFile(t.paths))).toBe(false);
  }, 60_000);
});

describe("driver: a run that never started rejects the step (spec 344 AC-6)", () => {
  async function unstarted(path: string) {
    const t = await setup(() => ({}), undefined, prBehindMain);
    const logs: Record<string, unknown>[] = [];
    t.deps.log = (r) => { logs.push(r); };
    const adapter = { ...t.adapter, buildCommand: (run: StageRun) => ({ ...t.adapter.buildCommand(run), argv: [path] }) };
    t.deps.adapterFor = () => adapter;
    return { ...t, logs };
  }

  it.each([
    ["/nonexistent/pi", "HARNESS_START"],
    ["/nonexistent/ENOSPC", "ENOSPC"],
  ])("rejects a spawn error of %s as %s, counting nothing and undoing its rebase", async (path, cause) => {
    const t = await unstarted(path);
    const before = head(t.claim.worktree);
    const c = at(t.claim, { stage: "review", pr: { number: 9, head_sha: t.sha }, attempt: 2, rescueRun: true, rescues: 1 });
    await writeClaim(t.deps.paths, c);
    const error = await step(t.deps, c).then(() => null, (e: unknown) => e as Error & { neverStarted?: boolean; code?: string });
    expect(error).toMatchObject({ neverStarted: true });
    expect(transientCause(error)).toBe(cause);
    if (cause === "HARNESS_START") {
      const line = t.logs.find((l) => l.kind === "stage-not-started")!;
      expect(line).toMatchObject({ issue: 7, stage: "review", attempt: 2, reason: expect.stringContaining("spawn") });
      expect(error!.message).toBe(`run ${line.run_id} did not start: ${line.reason}`);
      expect(t.logs.some((l) => l.kind === "stage")).toBe(true);
    }
    expect(head(t.claim.worktree)).toBe(before);
    expect((await readClaim(t.deps.paths, 7))!.state).toMatchObject({ stage: "review", attempt: 2, rescueRun: true, rescues: 1, history: [] });
  }, 60_000);
});

describe("driver: a stage that builds starts only when its volume has room (spec 362)", () => {
  const floor = BUILD_FLOOR_BYTES;
  const space = (deps: DriverDeps, free: number) => {
    deps.freeSpace = async (path) => ({ bytes: path === deps.paths.worktrees ? free : 50 * 2 ** 30, inodes: 100_000 });
    deps.buildSpace = createBuildSpace({ paths: deps.paths, freeSpace: deps.freeSpace, walk: async () => ({ bytes: 0, cut: false }), now: deps.now, log: deps.log });
    return deps.buildSpace;
  };
  const implementing = (claim: Claim, extra: Partial<Claim> = {}): Claim => at(claim, { stage: "implement", plan: plan as never }, extra);

  it("defers an implement step that does not fit: the exact event, no run, nothing lost (AC-1, AC-4)", async () => {
    const { deps, claim, paths, pair } = await setup((sha) => ({ implement: [impl(sha)] }));
    git(pair.repo, "commit", "--allow-empty", "-q", "-m", "marker");
    git(pair.repo, "push", "-q", "origin", "HEAD:main");
    const before = head(claim.worktree);
    const adapter = scriptedAdapter({});
    deps.adapterFor = () => adapter;
    const logs: Record<string, unknown>[] = [];
    deps.log = (r) => { logs.push(r); };
    deps.now = () => new Date("2026-12-21T12:00:00Z");
    const bs = space(deps, floor + BUILD_RESERVE_BYTES - 1);
    const outage = { since: "2026-12-21T10:00:00Z", count: 2, last: "2026-12-21T10:05:00Z", retry_at: "2026-12-21T10:10:00Z", alarmed: false };
    const c = implementing(claim, { outage });
    c.state.chainFailures = { count: 2, last: "x" };
    await writeClaim(paths, c);
    const r = await step(deps, c);
    const ev = lastEvent();
    const until = new Date(deps.now().getTime() + 300_000).toISOString();
    expect(ev).toEqual({
      type: "stage_failed", stage: "implement", postpone: true, until,
      reason: `space: implement needs 8192 MiB, ${Math.floor((floor + BUILD_RESERVE_BYTES - 1) / 2 ** 20)} MiB free, 0 MiB reserved for 0 running builds, floor 2048 MiB`,
      space: { free_bytes: floor + BUILD_RESERVE_BYTES - 1, need_bytes: BUILD_RESERVE_BYTES, reserved_bytes: 0, floor_bytes: floor, running: [], reserve: "build" },
    });
    expect(logs.find((l) => l.kind === "build-space-defer")).toEqual({
      kind: "build-space-defer", issue: 7, stage: "implement", free_bytes: floor + BUILD_RESERVE_BYTES - 1, need_bytes: BUILD_RESERVE_BYTES, reserved_bytes: 0, floor_bytes: floor, running: [],
    });
    expect(adapter.ran).toEqual([]);
    expect(readdirSync(paths.runs)).toEqual([]);
    expect(head(claim.worktree)).toBe(before);
    expect(r.claim.run_id).toBeNull();
    expect(r.claim.state).toMatchObject({ attempt: c.state.attempt, fixes: c.state.fixes, chainFailures: c.state.chainFailures });
    expect(r.claim.outage).toEqual(outage);
    expect(bs.takeSweepRequest()).toBe(true);
  }, 60_000);

  it("admits an implement step whose plan names only tools/ files with the light need (spec 517 AC-3)", async () => {
    const { deps, claim, paths } = await setup((sha) => ({ implement: [impl(sha)] }));
    const logs: Record<string, unknown>[] = [];
    deps.log = (r) => { logs.push(r); };
    space(deps, floor + LIGHT_RESERVE_BYTES);
    const light = { ...plan, tasks: [{ id: "T1", description: "x", files: ["tools/scheduler/src/a.ts"] }] };
    const c = at(claim, { stage: "implement", plan: light as never });
    await writeClaim(paths, c);
    await step(deps, c);
    expect(logs.find((l) => l.kind === "build-space-admit")).toMatchObject({ need_bytes: LIGHT_RESERVE_BYTES });
    expect(logs.find((l) => l.kind === "build-space-defer")).toBeUndefined();
  }, 60_000);

  it("records the cause of a transition into waiting, and none for another stage (spec 517 AC-1)", async () => {
    const { deps, claim } = await setup((sha) => ({ implement: [impl(sha)] }));
    const read = () => readdirSync(deps.paths.events).flatMap((f) => readFileSync(join(deps.paths.events, f), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as { kind: string; payload: Record<string, any> })).filter((e) => e.kind === "chain.transition");
    const from = { ...claim.state, stage: "implement" as const };
    const wait = { ...from, stage: "waiting" as const };
    const figures = { free_bytes: 5, need_bytes: 4, reserved_bytes: 3, floor_bytes: 2, running: [1, 2], reserve: "build" as const };
    await recordTransition(deps, 7, from, wait, "stage_failed", { type: "stage_failed", stage: "implement", reason: "space: " + "x".repeat(600), postpone: true, space: figures });
    await recordTransition(deps, 7, from, wait, "stage_failed", { type: "stage_failed", stage: "implement", reason: "limit", postpone: true, quota: true });
    await recordTransition(deps, 7, from, wait, "stage_failed", { type: "stage_failed", stage: "implement", reason: "gh read failed", postpone: true });
    await recordTransition(deps, 7, from, { ...from, stage: "verify" as const }, "stage_ok");
    const [sp, qu, ot, nx] = read().map((e) => e.payload);
    expect(sp).toMatchObject({ cause: "space", space: figures });
    expect(sp.reason).toHaveLength(500);
    expect(qu).toMatchObject({ cause: "quota", reason: "limit", quota: true });
    expect(qu.space).toBeUndefined();
    expect(ot).toMatchObject({ cause: "other", reason: "gh read failed" });
    expect(ot.space).toBeUndefined();
    for (const k of ["cause", "reason", "space"]) expect(k in nx).toBe(false);
    await expect(recordEvent(deps.paths, { kind: "chain.transition", at: deps.now().toISOString(), issue: 7, payload: { ...sp, cause: "bogus" } } as never)).rejects.toThrow();
  }, 60_000);

  it("launches with room, logs build-space-admit, and counts nothing as building after the step, also when the run throws (AC-1, AC-3)", async () => {
    const { deps, claim, paths } = await setup((sha) => ({ implement: [impl(sha)] }));
    const logs: Record<string, unknown>[] = [];
    deps.log = (r) => { logs.push(r); };
    const bs = space(deps, floor + BUILD_RESERVE_BYTES);
    const c = implementing(claim);
    await writeClaim(paths, c);
    await step(deps, c);
    expect(logs.find((l) => l.kind === "build-space-admit")).toEqual({ kind: "build-space-admit", issue: 7, stage: "implement", free_bytes: floor + BUILD_RESERVE_BYTES, need_bytes: BUILD_RESERVE_BYTES, reserved_bytes: 0 });
    const other = await bs.admit(8, "implement", "/wt/8");
    expect(other).toMatchObject({ admitted: true, running: [] });
    bs.release(8);
    // A run that throws releases too.
    deps.adapterFor = () => { throw new Error("adapter exploded"); };
    await expect(step(deps, implementing(claim))).rejects.toThrow("adapter exploded");
    expect(await bs.admit(8, "implement", "/wt/8")).toMatchObject({ running: [] });
  }, 60_000);

  it("does not ask for a review step or a conversation turn of a building stage (AC-1)", async () => {
    const { deps, claim, paths, sha } = await setup(() => ({ review: [approve] }), undefined, prBehindMain);
    const bs = space(deps, 1);
    const admit = vi.spyOn(bs, "admit");
    deps.freeSpace = async (path) => ({ bytes: path === deps.paths.worktrees ? 1 : 50 * 2 ** 30, inodes: 100_000 });
    const c = at(claim, { stage: "review", plan: plan as never, pr: { number: 9, head_sha: sha } });
    await writeClaim(paths, c);
    await step(deps, c);
    expect(admit).not.toHaveBeenCalled();
    const base = implementing(claim).state;
    const turn = { ...claim, state: { ...base, answer: "Question #1: second", conversation: { asking: "implement" as const, retried: false, next: base, actions: [] } } };
    expect(turn.state.conversation).toBeTruthy();
    deps.adapterFor = () => scriptedAdapter({ implement: [settled] });
    await writeClaim(paths, turn);
    await step(deps, turn).catch(() => undefined);
    expect(admit).not.toHaveBeenCalled();
  }, 60_000);
});

describe("driveChain: a next invocation held on priority inside a drive (spec 370 AC-2, AC-6)", () => {
  it("runs the plan, yields before the implement run with budgets unchanged, and finishes the chain once released; the ordinary control runs straight through", async () => {
    const control = await setup((sha) => ({ plan: [plan], implement: [impl(sha)], review: [approve] }));
    // the matched no-hold fixture, stopped at the same pre-invocation boundary after the plan's transition
    const stoppedControl = await driveChain(control.deps, control.claim, () => control.adapter.ran.length >= 1);
    expect(stoppedControl.state.stage).toBe("implement");
    const controlBoundaryLedger = await readLedger(control.paths, 7);
    // every counter and flag of the chain state (not its shas or ids): attempt, fixes, failure/retry/rescue/replan/revision budgets
    const budget = (st: object) => Object.fromEntries(Object.entries(st).filter(([, v]) => typeof v === "number" || typeof v === "boolean" || v === null).sort(([a], [b]) => a.localeCompare(b)));
    const controlFinal = await driveChain(control.deps, (await readClaim(control.paths, 7))!, () => false);
    expect(controlFinal.state.stage).toBe("done");

    const t = await setup((sha) => ({ plan: [plan], implement: [impl(sha)], review: [approve] }));
    let holding = true;
    t.deps.priority = {
      mustHold: () => (t.adapter.ran.length >= 1 && holding ? "launch-order" : null), beginLaunch: () => ({ started() {}, notStarted() {} }), childExited() {}, stoppersFor: () => [],
      markReady() {}, markNotReady() {}, settleNotStarted() {},
    };
    const yielded = await driveChain(t.deps, t.claim, () => false);
    expect(t.adapter.ran).toEqual(["plan:claude-fable-5-2"]);
    expect(yielded.state.stage).toBe("implement");
    expect(yielded.priority_hold).toMatchObject({ reason: "launch-order" });
    expect(budget(yielded.state)).toEqual(budget(stoppedControl.state));
    expect(yielded.state.chainFailures ?? null).toBeNull();
    // the saved claim and the saved ledger equal the matched no-hold boundary's: the hold wrote no retry/rescue/revision budget
    expect(budget((await readClaim(t.paths, 7))!.state)).toEqual(budget(stoppedControl.state));
    expect(await readLedger(t.paths, 7)).toEqual(controlBoundaryLedger);
    // only the plan run exists: the held implement run has no directory and no usage record
    expect(readdirSync(t.paths.runs).filter((d) => d.startsWith("7-implement-"))).toEqual([]);
    expect(readdirSync(t.paths.usage).filter((d) => d.includes("implement"))).toEqual([]);

    holding = false;
    const final = await driveChain(t.deps, (await readClaim(t.paths, 7))!, () => false);
    expect(final.state.stage).toBe("done");
    expect(t.adapter.ran).toEqual(["plan:claude-fable-5-2", "implement:claude-sonnet-5-5", "review:claude-opus-5-5"]);
    expect(budget(final.state)).toEqual(budget(controlFinal.state));
    expect(final.priority_hold).toBeUndefined();
    expect(await readLedger(t.paths, 7)).toEqual(await readLedger(control.paths, 7));
  }, 60_000);
});
