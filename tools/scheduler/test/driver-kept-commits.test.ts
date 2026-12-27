import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { describe, expect, it } from "vitest";
import type { StageRun } from "../src/adapters/types.ts";
import { applyActions, step } from "../src/chain/driver.ts";
import type { ChainState } from "../src/chain/types.ts";
import { readClaim, writeClaim, type Claim } from "../src/state/claims.ts";
import { git, repoPair } from "./helpers/repo-pair.ts";
import { at, commitIn, conflicting, ghRoutes, head, inputOf, mergeMainResolved, patchFiles, plan, prBehindMain, onSpec7, setup, type PrOver, type RouteOver } from "./helpers/driver-harness.ts";

/** Spec 355: commits kept ahead of the pull request's head are pushed before a conflict is called gone. */
type Pair = ReturnType<typeof repoPair>;
const FIX = "Review found a problem:\nfix it";
const origin = (pair: Pair, branch = "issue-7") => git(pair.origin, "rev-parse", branch).trim();
const pushBranch = (wt: string) => git(wt, "push", "-q", "-u", "origin", "issue-7");
const moveMain = (pair: Pair, file = "main.txt") => {
  writeFileSync(join(pair.repo, file), "main moved\n");
  git(pair.repo, "add", file);
  git(pair.repo, "commit", "-q", "-m", "main moved");
  git(pair.repo, "push", "-q", "origin", "main");
};
const refusePushes = (pair: Pair) => {
  const hook = join(pair.origin, "hooks", "pre-receive");
  writeFileSync(hook, "#!/bin/sh\necho refused >&2\nexit 1\n");
  chmodSync(hook, 0o755);
};

/** R on origin (the branch's conflicting commit), then K: origin/main merged and resolved, never pushed. */
const unpushedMerge = (pair: Pair, wt: string) => {
  conflicting(pair, wt);
  pushBranch(wt);
  mergeMainResolved(wt);
};
/** As `unpushedMerge`, with a file the plan does not name committed on top. */
const unpushedOutOfScope = (pair: Pair, wt: string) => {
  unpushedMerge(pair, wt);
  commitIn(wt, { "other.txt": "other\n" }, "out of scope");
};

interface Opts {
  prepare?: (pair: Pair, wt: string) => void;
  /** The head the claim records; by default what origin holds (or the worktree's head with no branch there). */
  recorded?: string;
  patch?: Partial<ChainState>;
  fix?: unknown[];
  over?: RouteOver;
  pr?: PrOver;
}

async function scene(opts: Opts = {}) {
  let pair!: Pair;
  /** While true, a PR read reports the head in `stale.head`, not the branch's. */
  const stale: { head: string | null } = { head: null };
  const prHead = () => stale.head ?? origin(pair);
  const w = await setup(
    () => ({ fix: (opts.fix ?? []) as never }),
    (sha) => ghRoutes(sha, { prHead: undefined, ...opts.over, prs: { 9: { headRef: "issue-7", head: prHead, ...opts.pr } } }),
    (p, wt) => { pair = p; (opts.prepare ?? unpushedMerge)(p, wt); },
  );
  const logs: Record<string, unknown>[] = [];
  w.deps.log = (r) => { logs.push(r); };
  const K = head(w.claim.worktree);
  const R = git(pair.origin, "for-each-ref", "--format=%(objectname)", "refs/heads/issue-7").trim() || K;
  const P = opts.recorded ?? R;
  const scoped = { ...plan, tasks: [{ ...plan.tasks[0], files: ["a.txt", "feature.txt", "main.txt"] }] };
  const c = at(w.claim, { stage: "fix", plan: scoped as never, pr: { number: 9, head_sha: P }, pendingFixInput: FIX, conflictPending: true, ...opts.patch });
  await writeClaim(w.paths, c);
  const kinds = () => logs.map((l) => l.kind);
  return { ...w, c, K, R, P, logs, kinds, stale, origin: () => origin(pair) };
}

const originContainsMain = (w: { pair: Pair }, sha: string) => git(w.pair.origin, "merge-base", "--is-ancestor", "main", sha);

describe("driver: kept commits reach the pull request (spec 355)", () => {
  it("pushes an unpushed resolution, runs no agent and goes to verify (AC-1, AC-2)", async () => {
    const w = await scene();
    expect(w.K).not.toBe(w.R);
    const r = await step(w.deps, w.c);
    expect(w.adapter.ran).toEqual([]);
    expect(w.logs).toContainEqual({ kind: "kept-commits-pushed", issue: 7, stage: "fix", branch: "issue-7", from: w.R, to: w.K });
    expect(w.kinds()).not.toContain("conflict-gone");
    expect(r.claim.state).toMatchObject({ stage: "verify", conflictPending: false, conflictRounds: 1, fixes: 0, pr: { number: 9, head_sha: w.K } });
    expect(w.origin()).toBe(w.K);
    expect(head(w.claim.worktree)).toBe(w.K);
  }, 60_000);

  it("resets a rebase the check made before it pushes (AC-1)", async () => {
    const w = await scene({ prepare: (p, wt) => { prBehindMain(p, wt); commitIn(wt, { "a.txt": "kept\n" }, "kept"); } });
    const r = await step(w.deps, w.c);
    expect(w.origin()).toBe(w.K);
    expect(head(w.claim.worktree)).toBe(w.K);
    expect(r.claim.state).toMatchObject({ stage: "verify", pr: { head_sha: w.K } });
    expect(w.adapter.ran).toEqual([]);
  }, 60_000);

  it("judges the pushed head by the scope gate (AC-2)", async () => {
    const w = await scene({ prepare: unpushedOutOfScope });
    const r = await step(w.deps, w.c);
    expect(w.origin()).toBe(w.K);
    expect(r.claim.state).toMatchObject({ stage: "fix", scopeViolations: 1 });
    expect(r.claim.state.pendingFixInput).toContain("other.txt");
    expect(w.adapter.ran).toEqual([]);
  }, 60_000);

  it("keeps the recorded head and counts a conflict round when the result does not bind (AC-2)", async () => {
    const w = await scene({ pr: { state: "closed" } });
    const r = await step(w.deps, w.c);
    expect(r.claim.state).toMatchObject({ stage: "fix", conflictPending: true, conflictRounds: 1, pr: { head_sha: w.R } });
    expect(r.claim.state.history.join("\n")).toContain("result: pr mismatch");
    expect(w.adapter.ran).toEqual([]);
  }, 60_000);

  it("starts the fix run on the head when only a run can repair it, with the reason first (AC-2)", async () => {
    let started = "";
    const repair = (run: StageRun) => {
      started = head(run.worktree);
      git(run.worktree, "rm", "-q", "docs/decisions/0006-mine.md");
      git(run.worktree, "commit", "-q", "-m", "drop the held number");
      git(run.worktree, "push", "-q", "origin", "HEAD");
      return { head_sha: head(run.worktree), addressed: [0] };
    };
    const w = await scene({
      prepare: (p, wt) => { unpushedMerge(p, wt); commitIn(wt, { "docs/decisions/0006-mine.md": "# mine\n" }, "adr"); },
      over: { openPrs: [{ number: 31, added: ["docs/decisions/0006-theirs.md"] }] },
      fix: [repair],
    });
    const r = await step(w.deps, w.c);
    expect(started).toBe(w.K);
    const input = inputOf(w.paths, "7-fix-").fix_input!;
    expect(input.split("\n")[0]).toContain("result: ADR 0006 is held by PR #31");
    expect(input).toContain(FIX);
    expect(r.claim.state).toMatchObject({ stage: "verify", pr: { head_sha: head(w.claim.worktree) } });
    expect(w.origin()).toBe(head(w.claim.worktree));
  }, 60_000);

  const owed: [string, Partial<ChainState>][] = [
    ["an answer to record", { recordAnswer: true, recordIds: [3] }],
    ["record ids", { recordIds: [3] }],
    ["an answer", { answer: "Question #3: yes" }],
    ["a decide input", { decideInput: "decide it" }],
  ];
  it.each(owed)("pushes, then leaves %s to the owed fix (AC-3)", async (_name, patch) => {
    const w = await scene({ patch });
    const r = await step(w.deps, w.c);
    expect(w.kinds()).toContain("kept-commits-pushed");
    expect(w.logs).toContainEqual({ kind: "conflict-gone", issue: 7, head: w.K });
    expect(r.claim.state).toMatchObject({ stage: "fix", conflictPending: false, conflictRounds: 1, pr: { head_sha: w.K } });
    expect(w.origin()).toBe(w.K);
    expect(w.adapter.ran).toEqual([]);
  }, 60_000);

  it("runs the owed fix on the pushed head, and its result binds (AC-3)", async () => {
    const work = (run: StageRun) => {
      commitIn(run.worktree, { "a.txt": "answered\n" }, "apply the answer");
      git(run.worktree, "push", "-q", "origin", "HEAD");
      return { head_sha: head(run.worktree), addressed: [0] };
    };
    const w = await scene({ patch: { answer: "Question #3: yes" }, fix: [work] });
    const first = await step(w.deps, w.c);
    const r = await step(w.deps, first.claim);
    expect(w.adapter.ran).toHaveLength(1);
    expect(r.claim.state).toMatchObject({ stage: "verify", pr: { head_sha: head(w.claim.worktree) } });
  }, 60_000);

  it.each([["no owed work", {}], ["owed work", { answer: "Question #3: yes" }]] as [string, Partial<ChainState>][])("makes a refused push the step's error, with %s (AC-4)", async (_name, patch) => {
    const w = await scene({ patch });
    refusePushes(w.pair);
    await expect(step(w.deps, w.c)).rejects.toThrow(/refused|push/);
    expect(w.adapter.ran).toEqual([]);
    expect(w.kinds()).not.toContain("conflict-gone");
    expect(w.kinds()).not.toContain("kept-commits-pushed");
    expect(head(w.claim.worktree)).toBe(w.K);
    expect((await readClaim(w.paths, 7))?.state).toMatchObject({ conflictPending: true, pr: { head_sha: w.R } });
  }, 60_000);

  it("pushes nothing for a conflict that is still real, and the fix starts on the kept head (AC-5)", async () => {
    let seen = { started: "", remote: "" };
    let pair!: Pair;
    const w = await scene({
      prepare: (p, wt) => { pair = p; conflicting(p, wt); pushBranch(wt); commitIn(wt, { "feature.txt": "kept\n" }, "kept"); },
      fix: [(run: StageRun) => { seen = { started: head(run.worktree), remote: origin(pair) }; return { head_sha: head(run.worktree), addressed: [] }; }],
    });
    await step(w.deps, w.c);
    expect(seen).toEqual({ started: w.K, remote: w.R });
    expect(w.kinds()).not.toContain("kept-commits-pushed");
  }, 60_000);

  const level = (p: Pair, wt: string) => prBehindMain(p, wt);
  const noBranch = (p: Pair, wt: string) => { commitIn(wt, { "feature.txt": "feature\n" }, "feature"); moveMain(p); };
  it.each([["a level worktree", level, undefined], ["no branch on origin and a head that does not descend from the recorded one", noBranch, "1".repeat(40)]] as const)(
    "raises conflict_gone as before for %s (AC-5)", async (_name, prepare, recorded) => {
      const w = await scene({ prepare, recorded });
      const before = git(w.pair.origin, "for-each-ref", "refs/heads/issue-7");
      const r = await step(w.deps, w.c);
      expect(w.logs).toContainEqual({ kind: "conflict-gone", issue: 7, head: w.K });
      expect(w.kinds()).not.toContain("kept-commits-pushed");
      expect(git(w.pair.origin, "for-each-ref", "refs/heads/issue-7")).toBe(before);
      expect(head(w.claim.worktree)).toBe(w.K);
      expect(r.claim.state).toMatchObject({ stage: "verify", conflictRounds: 1, pr: { head_sha: w.P } });
    }, 60_000);

  const behindWithKept = (p: Pair, wt: string) => { prBehindMain(p, wt); commitIn(wt, { "a.txt": "kept\n" }, "kept"); };

  it("leases the rebase before a fix on the head origin holds (AC-6)", async () => {
    let seen = { started: "", remote: "" };
    let pair!: Pair;
    const w = await scene({
      prepare: (p, wt) => { pair = p; behindWithKept(p, wt); },
      patch: { conflictPending: false },
      fix: [(run: StageRun) => { seen = { started: head(run.worktree), remote: origin(pair) }; return { head_sha: head(run.worktree), addressed: [] }; }],
    });
    const r = await step(w.deps, w.c);
    const pushed = w.logs.find((l) => l.kind === "rebase-pushed") as { from: string; to: string };
    expect(pushed.from).toBe(w.R);
    expect(pushed.to).not.toBe(w.K);
    expect(seen).toEqual({ started: pushed.to, remote: pushed.to });
    expect(r.claim.state.pr?.head_sha).toBe(pushed.to);
    expect(originContainsMain(w, pushed.to)).toBe("");
  }, 60_000);

  it("resets to the kept head when that push is refused (AC-6)", async () => {
    const w = await scene({ prepare: behindWithKept, patch: { conflictPending: false } });
    refusePushes(w.pair);
    await expect(step(w.deps, w.c)).rejects.toThrow();
    expect(head(w.claim.worktree)).toBe(w.K);
    expect(w.origin()).toBe(w.R);
    expect(w.adapter.ran).toEqual([]);
  }, 60_000);

  it("takes the out-of-scope block's base from the PR's head (AC-6)", async () => {
    let pair!: Pair;
    const w = await setup(
      () => ({ fix: [(run: StageRun) => ({ head_sha: head(run.worktree), addressed: [], out_of_scope: { cause: "chromium is missing", paths: [".github/workflows/ci.yml"] } })] }),
      (sha) => ghRoutes(sha, { prHead: undefined, headRef: "spec-7", prs: { 9: { headRef: "spec-7", head: () => origin(pair, "spec-7") } } }),
      (p, wt) => {
        pair = p;
        onSpec7(p, wt);
        const text = readFileSync(join(wt, "specs/010-thing/spec.md"), "utf8").replace(/^Parent: .*$/m, "Parent: docs/designs/thing.md");
        commitIn(wt, { "specs/010-thing/spec.md": text, "docs/designs/thing.md": "# Thing design\n" }, "spec parent");
        git(wt, "push", "-q", "origin", "spec-7");
        commitIn(wt, { "specs/010-thing/more.md": "kept\n" }, "kept");
        moveMain(p);
      },
    );
    const R = origin(pair, "spec-7");
    const c = at(w.claim, { stage: "fix", track: "spec", pr: { number: 9, head_sha: R }, pendingFixInput: "A required check failed:\ntest\nFAIL x", fixes: 1 });
    await writeClaim(w.paths, c);
    const r = await step(w.deps, c);
    const main = git(w.claim.worktree, "rev-parse", "origin/main").trim();
    const base = git(w.claim.worktree, "merge-base", R, main).trim();
    expect(base).not.toBe(main);
    expect(r.claim.state.blocked?.on).toMatchObject({ kind: "paths", main_sha: base });
  }, 60_000);

  describe("rebase_push (AC-7)", () => {
    const rebasePush = async (w: { deps: Parameters<typeof applyActions>[0]; c: Claim }) => {
      await applyActions(w.deps, w.c, [{ type: "rebase_push" }]);
    };
    const patchText = (w: Awaited<ReturnType<typeof scene>>, saved: string) => readFileSync(isAbsolute(saved) ? saved : join(w.paths.patches, saved), "utf8");

    it("saves and drops the kept commits, then pushes the PR's own head rebased", async () => {
      const w = await scene({ prepare: behindWithKept, patch: { stage: "verify", conflictPending: false } });
      await rebasePush(w);
      const synced = w.logs.find((l) => l.kind === "worktree-synced" && l.dropped) as { dropped: string; patch: string; pr: number };
      expect(synced).toMatchObject({ dropped: w.K, pr: 9 });
      expect(patchFiles(w.paths)).toHaveLength(1);
      expect(patchText(w, synced.patch)).toContain("+kept");
      const after = w.origin();
      expect(after).not.toBe(w.R);
      expect(w.c.state.pr?.head_sha).toBe(after);
      expect(originContainsMain(w, after)).toBe("");
      expect(existsSync(join(w.claim.worktree, "a.txt"))).toBe(true);
      expect(readFileSync(join(w.claim.worktree, "a.txt"), "utf8")).toBe("a\n");
      expect(w.logs).toContainEqual(expect.objectContaining({ kind: "rebase-pushed", from: w.R, to: after }));
    }, 60_000);

    it("pushes nothing when the PR's head conflicts with main, and reports the conflict", async () => {
      const w = await scene({ patch: { stage: "verify", conflictPending: false } });
      await rebasePush(w);
      expect(w.origin()).toBe(w.R);
      expect(head(w.claim.worktree)).toBe(w.R);
      expect(w.c.pendingEvent).toMatchObject({ type: "rebase_conflict" });
      expect(w.logs).toContainEqual(expect.objectContaining({ kind: "worktree-synced", dropped: w.K }));
      expect(w.kinds()).not.toContain("rebase-pushed");
    }, 60_000);
  });

  it("ends the loop of #420: one fix run, then the driver's push (AC-8)", async () => {
    const noPush = (run: StageRun) => { mergeMainResolved(run.worktree); return { head_sha: head(run.worktree), addressed: [] }; };
    const w = await scene({ prepare: (p, wt) => { conflicting(p, wt); pushBranch(wt); }, patch: { conflictRounds: 0 }, fix: [noPush] });
    const first = await step(w.deps, w.c);
    expect(first.claim.state.history.join("\n")).toContain("result: pr mismatch");
    expect(w.origin()).toBe(w.R);
    const merge = head(w.claim.worktree);
    const r = await step(w.deps, first.claim);
    expect(w.adapter.ran).toHaveLength(1);
    expect(r.claim.state).toMatchObject({ stage: "verify", conflictRounds: 2, pr: { head_sha: merge } });
    expect(w.origin()).toBe(merge);
    expect(originContainsMain(w, merge)).toBe("");
  }, 60_000);

  describe("a head already pushed but not judged (AC-9)", () => {
    /** Origin and the worktree both at K, the claim's head one behind. */
    const pushedMerge = (p: Pair, wt: string) => { unpushedMerge(p, wt); git(wt, "push", "-q", "origin", "issue-7"); };
    const behind = async (patch: Partial<ChainState>) => {
      let recorded = "";
      const opts: Opts = { prepare: (p, wt) => { pushedMerge(p, wt); recorded = git(wt, "rev-parse", "HEAD^1").trim(); }, patch };
      // `recorded` is read only once `prepare` has run.
      Object.defineProperty(opts, "recorded", { get: () => recorded });
      return scene(opts);
    };

    it("judges it without a push when no work is owed", async () => {
      const w = await behind({});
      expect(w.P).not.toBe(w.K);
      const r = await step(w.deps, w.c);
      expect(w.kinds()).not.toContain("kept-commits-pushed");
      expect(w.kinds()).not.toContain("conflict-gone");
      expect(r.claim.state).toMatchObject({ stage: "verify", conflictRounds: 1, pr: { head_sha: w.K } });
    }, 60_000);

    it("records it and runs the owed work", async () => {
      const w = await behind({ answer: "Question #3: yes" });
      const r = await step(w.deps, w.c);
      expect(w.kinds()).not.toContain("kept-commits-pushed");
      expect(w.logs).toContainEqual({ kind: "conflict-gone", issue: 7, head: w.K });
      expect(r.claim.state).toMatchObject({ stage: "fix", pr: { head_sha: w.K } });
    }, 60_000);

    it("judges the scope after a PR read that lagged the driver's push", async () => {
      const w = await scene({ prepare: unpushedOutOfScope });
      w.stale.head = w.R;
      const first = await step(w.deps, w.c);
      expect(first.claim.state.history.join("\n")).toContain("result: pr mismatch");
      expect(first.claim.state).toMatchObject({ stage: "fix", pr: { head_sha: w.R } });
      expect(w.origin()).toBe(w.K);
      w.stale.head = null;
      const r = await step(w.deps, first.claim);
      expect(r.claim.state).toMatchObject({ stage: "fix", scopeViolations: 1 });
      expect(r.claim.state.pendingFixInput).toContain("other.txt");
      expect(w.adapter.ran).toEqual([]);
      expect(w.logs.filter((l) => l.kind === "kept-commits-pushed")).toHaveLength(1);
    }, 60_000);
  });

  // Spec 521 AC-7: an owed scope fix that a conflict displaced runs when the conflict is gone.
  describe("a conflict that is gone runs the owed scope fix (spec 521 AC-7)", () => {
    const SCOPE = "Diff touches files outside the plan's file scope:\n- other.txt: outside plan file scope";
    const repair = (box: { started: string }) => (run: StageRun) => {
      box.started = head(run.worktree);
      commitIn(run.worktree, { "a.txt": "repaired\n" }, "repair the scope");
      git(run.worktree, "push", "-q", "origin", "HEAD");
      return { head_sha: head(run.worktree), addressed: [0] };
    };
    const patch = { scopeFixOwed: SCOPE, scopeViolations: 1 } as Partial<ChainState>;

    it("logs the gone conflict on the recorded head and starts one fix run on it", async () => {
      const box = { started: "" };
      const w = await scene({ prepare: (_p, wt) => { commitIn(wt, { "feature.txt": "feature\n" }, "feature"); pushBranch(wt); }, patch, fix: [repair(box)] });
      const first = await step(w.deps, w.c);
      expect(w.logs).toContainEqual({ kind: "conflict-gone", issue: 7, head: w.P });
      expect(first.claim.state).toMatchObject({ stage: "fix", conflictPending: false, conflictRounds: 1 });
      expect(w.adapter.ran).toEqual([]);
      await step(w.deps, first.claim);
      expect(w.adapter.ran).toHaveLength(1);
      expect(box.started).toBe(w.P);
      expect(inputOf(w.paths, "7-fix-").fix_input!.endsWith(SCOPE)).toBe(true);
    }, 60_000);

    it("pushes kept commits first and starts the fix run on them", async () => {
      const box = { started: "" };
      const w = await scene({ patch, fix: [repair(box)] });
      const first = await step(w.deps, w.c);
      expect(w.kinds()).toContain("kept-commits-pushed");
      expect(w.logs).toContainEqual({ kind: "conflict-gone", issue: 7, head: w.K });
      expect(first.claim.state).toMatchObject({ stage: "fix", pr: { head_sha: w.K } });
      expect(w.adapter.ran).toEqual([]);
      await step(w.deps, first.claim);
      expect(box.started).toBe(w.K);
      expect(inputOf(w.paths, "7-fix-").fix_input!.endsWith(SCOPE)).toBe(true);
    }, 60_000);
  });
});
