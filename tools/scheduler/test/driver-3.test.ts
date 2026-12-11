import { chmodSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { StageRun } from "../src/adapters/types.ts";
import { step } from "../src/chain/driver.ts";
import type { ChainState } from "../src/chain/types.ts";
import { readClaim, writeClaim, type Claim } from "../src/state/claims.ts";
import { git, repoPair } from "./helpers/repo-pair.ts";
import { at, commitIn, ghRoutes, head, inputOf, plan, prBehindMain, patchFiles, judgedAs, scriptedAdapter, UNREACHABLE, setup, onSpec7 } from "./helpers/driver-harness.ts";

/** Spec 149: a fix run starts on a pushed rebase. */
describe("driver: a fix run starts on a pushed rebase (spec 149)", () => {
  const FIX = "Review found a problem:\nfix it";
  const remote = (pair: ReturnType<typeof repoPair>, branch = "issue-7") => git(pair.repo, "rev-parse", `origin/${branch}`).trim();
  const fixSetup = async (fix: (sha: string, pair: ReturnType<typeof repoPair>) => unknown[], prepare = prBehindMain, patch: Partial<ChainState> = {}) => {
    let pair!: ReturnType<typeof repoPair>;
    let pushed = "";
    const w = await setup(
      (sha) => ({ fix: fix(sha, pair) as never }),
      (sha) => ghRoutes(sha, { prHead: undefined, prs: { 9: { headRef: "issue-7", head: () => git(pair.origin, "rev-parse", "issue-7").trim() } } }),
      (p, wt) => { pair = p; prepare(p, wt); },
    );
    const logs: Record<string, unknown>[] = [];
    w.deps.log = (r) => { logs.push(r); };
    const c = at(w.claim, { stage: "fix", plan: { ...plan, tasks: [{ ...plan.tasks[0], files: ["feature.txt", "fixed.txt", "main.txt"] }] } as never, pr: { number: 9, head_sha: w.sha }, pendingFixInput: FIX, ...patch });
    await writeClaim(w.paths, c);
    return { ...w, logs, c, pushed };
  };
  const plainFix = (run: StageRun) => {
    const h = commitIn(run.worktree, { "fixed.txt": "fixed\n" }, "fix");
    git(run.worktree, "push", "-q", "origin", "HEAD");
    return { head_sha: h, addressed: [0] };
  };

  it("pushes the moved rebase before the run; a plain push then updates the PR (AC-1)", async () => {
    let seen = { remote: "", input: "", claim: "" as string | undefined };
    const { deps, c, pair, paths, logs, sha } = await fixSetup(() => [(run: StageRun) => {
      seen = { remote: remote(pair), input: inputOf(paths, "7-fix-").pr_head_sha ?? "", claim: undefined };
      return plainFix(run);
    }]);
    const r = await step(deps, c);
    const pushedLog = logs.find((l) => l.kind === "rebase-pushed") as { from: string; to: string; stage: string };
    expect(pushedLog).toMatchObject({ kind: "rebase-pushed", issue: 7, stage: "fix", from: sha });
    const after = pushedLog.to;
    expect(after).not.toBe(sha);
    expect(seen.remote).toBe(after);
    expect(r.claim.state.stage).toBe("verify");
    const fixHead = remote(pair);
    expect(fixHead).not.toBe(after);
    expect(git(pair.repo, "rev-parse", `${fixHead}^`).trim()).toBe(after);
    expect(git(pair.repo, "merge-base", "--is-ancestor", "origin/main", fixHead)).toBe("");
    expect(r.claim.state.pr?.head_sha).toBe(fixHead);
    expect(logs.find((l) => l.kind === "rebase-undone")).toBeUndefined();
  }, 60_000);

  it("writes the claim with the pushed head and gives the input that head before the run (AC-1)", async () => {
    let during: Claim | null = null;
    const { deps, c, paths, logs } = await fixSetup(() => [async (run: StageRun) => {
      during = (await readClaim(paths, 7)) ?? null;
      return plainFix(run);
    }]);
    await step(deps, c);
    const after = (logs.find((l) => l.kind === "rebase-pushed") as { to: string }).to;
    expect((during as Claim | null)?.state.pr?.head_sha).toBe(after);
    const input = inputOf(paths, "7-fix-");
    expect(JSON.stringify(input)).toContain(after);
  }, 60_000);

  it("pushes nothing when the rebase does not move (AC-2)", async () => {
    const { deps, c, sha, logs } = await fixSetup(() => [plainFix], (p, wt) => {
      commitIn(wt, { "feature.txt": "feature\n" }, "feature");
      git(wt, "push", "-q", "-u", "origin", "issue-7");
    });
    const r = await step(deps, c);
    expect(logs.find((l) => l.kind === "rebase-pushed")).toBeUndefined();
    expect(r.claim.state.stage).toBe("verify");
    expect(sha).toBeTruthy();
  }, 60_000);

  it("has no rebase to undo after a failed fix run; the retry finds the remote head (AC-3)", async () => {
    const { deps, c, claim, paths, logs, pair } = await fixSetup(() => []);
    deps.adapterFor = () => judgedAs({ fix: [undefined] }, null, UNREACHABLE);
    await expect(step(deps, c)).rejects.toThrow(/could not reach the model API/);
    expect(logs.filter((l) => l.kind === "rebase-undone")).toEqual([]);
    expect(head(claim.worktree)).toBe(remote(pair));
    const kept = (await readClaim(paths, 7))!;
    deps.adapterFor = () => scriptedAdapter({ fix: [plainFix] });
    const r2 = await step(deps, kept);
    expect(r2.claim.state.stage).toBe("verify");
    expect(logs.filter((l) => l.kind === "rebase-pushed")).toHaveLength(1);
    expect(logs.filter((l) => l.kind === "worktree-synced" && l.dropped)).toEqual([]);
    expect(patchFiles(paths)).toEqual([]);
  }, 60_000);

  it("resets the worktree and runs no stage when the push is refused (AC-4)", async () => {
    const { deps, c, claim, pair, paths, sha, adapter } = await fixSetup(() => [plainFix]);
    const hook = join(pair.origin, "hooks", "pre-receive");
    writeFileSync(hook, "#!/bin/sh\necho refused >&2\nexit 1\n");
    chmodSync(hook, 0o755);
    await expect(step(deps, c)).rejects.toThrow();
    expect(head(claim.worktree)).toBe(sha);
    expect(adapter.ran).toEqual([]);
    expect((await readClaim(paths, 7))?.state.pr?.head_sha).toBe(sha);
    expect(readdirSync(paths.runs).filter((d) => d.startsWith("7-fix-"))).toEqual([]);
  }, 60_000);

  it("binds a fix that returns the head it started from, which is the PR's head (AC-5)", async () => {
    let started = "";
    const { deps, c, logs, pair } = await fixSetup(() => [(run: StageRun) => { started = head(run.worktree); return { head_sha: started, addressed: [] }; }]);
    const r = await step(deps, c);
    const after = (logs.find((l) => l.kind === "rebase-pushed") as { to: string }).to;
    expect(started).toBe(after);
    expect(remote(pair)).toBe(after);
    expect(r.claim.state.history.join("\n")).not.toMatch(/pr mismatch/);
    expect(r.claim.state.pr?.head_sha).toBe(after);
  }, 60_000);

  describe("a spec-track fix for a failed required check, on spec-7 behind a moved main (AC-5)", () => {
    const FAILED = "A required check failed:\ntest\nFAIL x";
    const specBehindMain = (pair: ReturnType<typeof repoPair>, wt: string) => {
      onSpec7(pair, wt);
      // The spec's parent must be a design for the unchanged head's diff to pass the spec PR's scope.
      const spec = readFileSync(join(wt, "specs/010-thing/spec.md"), "utf8").replace(/^Parent: .*$/m, "Parent: docs/designs/thing.md");
      commitIn(wt, { "specs/010-thing/spec.md": spec, "docs/designs/thing.md": "# Thing design\n" }, "spec parent");
      git(wt, "push", "-q", "origin", "spec-7");
      writeFileSync(join(pair.repo, "main.txt"), "main moved\n");
      git(pair.repo, "add", "main.txt");
      git(pair.repo, "commit", "-q", "-m", "main moved");
      git(pair.repo, "push", "-q", "origin", "main");
    };
    const specSetup = async (fix: (run: StageRun) => unknown) => {
      let pair!: ReturnType<typeof repoPair>;
      let started = "";
      const w = await setup(
        () => ({ fix: [(run: StageRun) => { started = head(run.worktree); return fix(run); }] as never }),
        (sha) => ghRoutes(sha, { prHead: undefined, headRef: "spec-7", prs: { 9: { headRef: "spec-7", head: () => git(pair.origin, "rev-parse", "spec-7").trim() } } }),
        (p, wt) => { pair = p; specBehindMain(p, wt); },
      );
      const logs: Record<string, unknown>[] = [];
      w.deps.log = (r) => { logs.push(r); };
      const before = head(w.claim.worktree);
      const c = at(w.claim, { stage: "fix", track: "spec", pr: { number: 9, head_sha: before }, pendingFixInput: FAILED, fixes: 1 });
      await writeClaim(w.paths, c);
      const r = await step(w.deps, c);
      const after = (logs.find((l) => l.kind === "rebase-pushed") as { to: string } | undefined)?.to;
      return { ...w, r, logs, before, after: after!, started, origin: () => remote(pair, "spec-7") };
    };

    it("an out_of_scope verdict on the pushed head binds and is judged by spec 060 AC-6", async () => {
      const w = await specSetup((run) => ({ head_sha: head(run.worktree), addressed: [], out_of_scope: { cause: "chromium is missing on the runner", paths: [".github/workflows/ci.yml"] } }));
      expect(w.after).toBeTruthy();
      expect(w.after).not.toBe(w.before);
      expect(w.started).toBe(w.after);
      expect(w.origin()).toBe(w.after);
      const history = w.r.claim.state.history.join("\n");
      expect(history).not.toMatch(/pr mismatch/);
      expect(history).not.toMatch(/out_of_scope ignored/);
      expect(history).toContain("fix: cause outside the PR's scope: chromium is missing on the runner (paths: .github/workflows/ci.yml)");
      expect(w.r.claim.state.pr?.head_sha).toBe(w.after);
      // The block measures main's changes from the failed head's base, not from the main the rebase moved onto.
      const main = git(w.claim.worktree, "rev-parse", "origin/main").trim();
      const base = git(w.claim.worktree, "merge-base", w.before, main).trim();
      expect(base).not.toBe(main);
      expect(w.r.claim.state.blocked?.on).toMatchObject({ kind: "paths", main_sha: base });
    }, 60_000);

    it("a fix that returns the pushed head without a verdict is spec 101's unchanged head", async () => {
      const w = await specSetup((run) => ({ head_sha: head(run.worktree), addressed: [] }));
      expect(w.started).toBe(w.after);
      expect(w.after).not.toBe(w.before);
      const history = w.r.claim.state.history.join("\n");
      expect(history).not.toMatch(/pr mismatch/);
      expect(history).toContain("fix returned the head unchanged without a verdict");
      expect(w.r.claim.state).toMatchObject({ stage: "verify", fixes: 2, unchangedWithoutVerdict: true, pr: { number: 9, head_sha: w.after } });
    }, 60_000);
  });
});
