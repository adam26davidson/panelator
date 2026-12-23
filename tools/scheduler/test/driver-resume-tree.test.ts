import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { StageRun } from "../src/adapters/types.ts";
import { transition } from "../src/chain/machine.ts";
import type { ChainState } from "../src/chain/types.ts";
import { step } from "../src/chain/driver.ts";
import { readClaim, writeClaim } from "../src/state/claims.ts";
import type { Question } from "../src/types.ts";
import { git, type repoPair } from "./helpers/repo-pair.ts";
import { approve, at, branchIn, commitIn, head, inputOf, patchFiles, plan, prBehindMain, scriptedAdapter, settled, setup, type Scripted } from "./helpers/driver-harness.ts";

// The event a step hands the machine, kept by a spy (as driver-2.test.ts does).
vi.mock("../src/chain/machine.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/chain/machine.ts")>();
  return { ...actual, transition: vi.fn(actual.transition) };
});
const lastEvent = () => vi.mocked(transition).mock.lastCall![1];

type Pair = ReturnType<typeof repoPair>;

/** Commits `files` on main from a clone of its own, so the scheduler's repo sees them only after a fetch. */
function moveMain(pair: Pair, files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "mover-"));
  git(dir, "clone", "-q", pair.origin, "c");
  const c = join(dir, "c");
  for (const [p, body] of Object.entries(files)) {
    mkdirSync(join(c, p, ".."), { recursive: true });
    writeFileSync(join(c, p), body);
  }
  git(c, "add", "-A");
  git(c, "commit", "-q", "-m", "main moved");
  git(c, "push", "-q", "origin", "HEAD:main");
  return git(c, "rev-parse", "HEAD").trim();
}

const short = (sha: string) => sha.slice(0, 7);
const SESSION = (worktree: string) => ({ harness: "fake" as const, model: "m", session_id: "asking-session", worktree });
const CAP: Question = { kind: "capability", question: "Are the prerequisites merged?", options: [{ label: "done", cost: "a merge" }], recommendation: "done" };

/**
 * A plan that asked with no commits of its own (its hold's head is `origin/main` of the question's preparation), its
 * answer in, resuming the asking session. `patch` changes the state; `prepare` shapes the worktree before the hold is read.
 */
async function resumedPlan(results: Record<string, Scripted[]>, opts: { patch?: Partial<ChainState>; prepare?: (pair: Pair, wt: string) => void; conversation?: boolean } = {}) {
  const w = await setup(() => ({}), undefined, opts.prepare);
  const resumes: StageRun["resume"][] = [];
  const adapter = scriptedAdapter(results);
  w.deps.adapterFor = () => ({ ...adapter, buildCommand: (run) => { resumes.push(run.resume); return adapter.buildCommand(run); } });
  const logs: Record<string, unknown>[] = [];
  w.deps.log = (r) => { logs.push(r); };
  let fetches = 0;
  const fetch = w.deps.fetchOrigin;
  w.deps.fetchOrigin = async () => { fetches++; await fetch(); };
  const heldWork = [{ branch: "issue-7", head: w.sha }];
  let state: ChainState;
  if (opts.conversation) {
    const paused = { ...w.claim.state, stage: "paused" as const, question: { ...CAP, kind: "product" as const }, askingStage: "plan" as const, heldWork, resumeSession: SESSION(w.claim.worktree), ...opts.patch };
    state = transition(paused, { type: "answered", answer: "done", questionId: 1 }).state;
    // A product answer is recorded by the spec stage first, so the asking plan gets a conversation turn (spec 124).
    expect(state.conversation).toBeTruthy();
  } else {
    state = { ...w.claim.state, stage: "plan", answer: "Question #1: done", heldWork, resumeSession: SESSION(w.claim.worktree), ...opts.patch };
  }
  const c = { ...w.claim, state };
  await writeClaim(w.paths, c);
  return { ...w, c, adapter, resumes, logs, fetches: () => fetches };
}

const promptOf = (paths: { runs: string }, prefix: string) =>
  readFileSync(join(paths.runs, readdirSync(paths.runs).filter((d) => d.startsWith(prefix)).sort().at(-1)!, "prompt.md"), "utf8");
const remoteBranch = (pair: Pair) => git(pair.origin, "for-each-ref", "refs/heads/issue-7");
const status = (wt: string) => git(wt, "status", "--porcelain", "--untracked-files=all");

describe("a resumed step fetches and fast-forwards a branch with no commits of its own (spec 205 AC-1, AC-3)", () => {
  it("moves the clean chain branch to the new origin/main, logs it, saves no patch, leaves origin's branch alone", async () => {
    const w = await resumedPlan({ plan: [plan] });
    const originBranch = remoteBranch(w.pair);
    const main = moveMain(w.pair, { "b.txt": "b\n" });
    await step(w.deps, w.c);
    expect(w.fetches()).toBe(1);
    expect(head(w.c.worktree)).toBe(main);
    expect(branchIn(w.c.worktree)).toBe("issue-7");
    expect(git(w.c.worktree, "rev-parse", "issue-7").trim()).toBe(main);
    expect(w.logs).toContainEqual({ kind: "resume-tree-advanced", issue: 7, stage: "plan", branch: "issue-7", from: w.sha, to: main });
    expect(patchFiles(w.paths)).toEqual([]);
    expect(remoteBranch(w.pair)).toBe(originBranch);
    expect(w.resumes.map((r) => r?.sessionId)).toEqual(["asking-session"]);
    // AC-3: the session is told its tree moved from B to M and which paths changed.
    const note = inputOf(w.paths, "7-plan-").resume_tree!;
    expect(note).toContain(`from ${short(w.sha)} to ${short(main)}, with 1 commit`);
    expect(note).toContain("`b.txt`");
    expect(note).toContain("read it again before relying on it");
  }, 60_000);

  it("carries no note and logs nothing when origin/main did not move past the asking session's commit", async () => {
    const w = await resumedPlan({ plan: [plan] });
    await step(w.deps, w.c);
    expect(w.fetches()).toBe(1);
    expect(head(w.c.worktree)).toBe(w.sha);
    expect(inputOf(w.paths, "7-plan-").resume_tree).toBeUndefined();
    expect(w.logs.filter((l) => String(l.kind).startsWith("resume-tree"))).toEqual([]);
    expect(promptOf(w.paths, "7-plan-")).toMatch(/^Question #1: done\n\nContinue plan in work mode\./);
  }, 60_000);

  it("a fresh step never carries resume_tree", async () => {
    const w = await setup(() => ({ plan: [plan] }));
    moveMain(w.pair, { "b.txt": "b\n" });
    const logs: Record<string, unknown>[] = [];
    w.deps.log = (r) => { logs.push(r); };
    const c = at(w.claim, { stage: "plan", heldWork: [] });
    await writeClaim(w.paths, c);
    await step(w.deps, c);
    expect(inputOf(w.paths, "7-plan-").resume_tree).toBeUndefined();
    expect(logs.filter((l) => String(l.kind).startsWith("resume-tree"))).toEqual([]);
  }, 60_000);

  it("a fetch that throws fails the step, and the claim on disk keeps the asking session", async () => {
    const w = await resumedPlan({ plan: [plan] });
    w.deps.fetchOrigin = async () => { throw new Error("fetch failed: origin unreachable"); };
    await expect(step(w.deps, w.c)).rejects.toThrow("origin unreachable");
    expect(w.resumes).toEqual([]);
    expect((await readClaim(w.paths, 7))?.state.resumeSession).toEqual(SESSION(w.c.worktree));
    expect(head(w.c.worktree)).toBe(w.sha);
  }, 60_000);

  it("a conversation turn that changed nothing after a fast-forward is stage_ok, not a changed worktree", async () => {
    const w = await resumedPlan({ plan: [settled] }, { conversation: true });
    const main = moveMain(w.pair, { "b.txt": "b\n" });
    await step(w.deps, w.c);
    expect(lastEvent()).toMatchObject({ type: "stage_ok" });
    expect(w.logs.some((l) => l.kind === "resume-tree-advanced")).toBe(true);
    expect(head(w.c.worktree)).toBe(main);
  }, 60_000);
});

describe("a tree the driver leaves where it is is named in the run's input (spec 205 AC-1, AC-2)", () => {
  type Variant = { name: string; reason: string; text: string; patch?: Partial<ChainState>; prepare: (pair: Pair, wt: string) => void; results: Record<string, Scripted[]>; branch: string };
  const variants: Variant[] = [
    {
      name: "a PR bound", reason: "pr", text: "a pull request is bound to this branch", branch: "issue-7",
      prepare: (_pair, wt) => { commitIn(wt, { "feature.txt": "feature\n" }, "feature"); git(wt, "push", "-q", "-u", "origin", "issue-7"); },
      results: { review: [approve] }, patch: { stage: "review", plan: plan as never },
    },
    {
      name: "the worktree on another branch", reason: "branch", text: "the worktree is on another branch than the chain's", branch: "elsewhere",
      prepare: (_pair, wt) => { git(wt, "checkout", "-q", "-b", "elsewhere"); }, results: { plan: [plan] },
    },
    {
      name: "an uncommitted change", reason: "uncommitted", text: "the tree has uncommitted changes", branch: "issue-7",
      prepare: (_pair, wt) => { writeFileSync(join(wt, "scratch.txt"), "draft\n"); }, results: { plan: [plan] },
    },
    {
      name: "a commit of its own", reason: "commits", text: "the branch holds commits of its own", branch: "issue-7",
      prepare: (_pair, wt) => { commitIn(wt, { "own.txt": "own\n" }, "own"); }, results: { plan: [plan] },
    },
  ];
  for (const v of variants) {
    it(`leaves HEAD, branch, tree and patches as they were, and names the tree, with ${v.name}`, async () => {
      const w = await resumedPlan(v.results, { prepare: v.prepare });
      const h = head(w.c.worktree);
      const c = v.reason === "pr" ? at(w.c, { ...v.patch, pr: { number: 9, head_sha: h }, heldWork: [] }) : at(w.c, { heldWork: [{ branch: "issue-7", head: h }] });
      await writeClaim(w.paths, c);
      const tree = status(c.worktree);
      const main = moveMain(w.pair, { "tools/scheduler/src/aws/a.ts": "export {};\n", "b.txt": "b\n" });
      await step(w.deps, c);
      const stage = c.state.stage;
      expect(w.resumes.map((r) => r?.sessionId)).toEqual(["asking-session"]);
      expect(head(c.worktree)).toBe(h);
      expect(branchIn(c.worktree)).toBe(v.branch);
      expect(status(c.worktree)).toBe(tree);
      if (v.reason === "uncommitted") expect(readFileSync(join(c.worktree, "scratch.txt"), "utf8")).toBe("draft\n");
      expect(patchFiles(w.paths)).toEqual([]);
      expect(w.logs.some((l) => l.kind === "resume-tree-advanced")).toBe(false);
      expect(w.logs).toContainEqual({ kind: "resume-tree-behind", issue: 7, stage, branch: v.branch, head: h, main, behind: 1, reason: v.reason });
      const note = inputOf(w.paths, `7-${stage}-`).resume_tree!;
      expect(note).toContain(`is now at ${short(main)}, with 1 commit the worktree does not have`);
      expect(note).toContain(`on \`${v.branch}\` at ${short(h)}`);
      expect(note).toContain(v.text);
      expect(note).toContain("`b.txt`\n`tools/scheduler/src/aws/a.ts`");
      expect(note).toContain("instead of reporting the file missing");
      // Specs 300 AC-7, 401 AC-4: review context and evidence precede this run's diff note, after resume_tree.
      const input = inputOf(w.paths, `7-${stage}-`);
      const evidence = "For findings and newly judged criteria, cite repo-relative paths and lines in the declared review worktree, including when its HEAD differs from the remote PR head.";
      const reviewNotes = stage === "review" ? `${input.review_tree}\n\n${evidence}\n\nThe review worktree's diff against its merge base with the declared comparison origin/main, at the declared review worktree head, is the file ${input.pr_diff_path}.\n\n` : "";
      if (stage === "review") {
        expect(input.review_tree).toContain(`Review worktree HEAD (readable source): ${h}`);
        expect(input.review_tree).toContain(`Comparison origin/main (whole diff and file list): ${main}`);
        expect(input.review_tree).toContain("preserved the already prepared worktree");
        expect(input.review_tree).not.toContain("PR head rebased onto");
      } else expect(input).not.toHaveProperty("review_tree");
      expect(promptOf(w.paths, `7-${stage}-`)).toContain(`Question #1: done\n\n${note}\n\n${reviewNotes}Continue ${stage} in work mode.`);
    }, 60_000);
  }

  it("lists 50 of 60 changed paths, then `and 10 more`", async () => {
    const w = await resumedPlan({ plan: [plan] }, { prepare: (_pair, wt) => { commitIn(wt, { "own.txt": "own\n" }, "own"); } });
    const c = at(w.c, { heldWork: [{ branch: "issue-7", head: head(w.c.worktree) }] });
    await writeClaim(w.paths, c);
    moveMain(w.pair, Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`many/f${String(i).padStart(2, "0")}.txt`, `${i}\n`])));
    await step(w.deps, c);
    const note = inputOf(w.paths, "7-plan-").resume_tree!;
    expect(note.split("\n").filter((l) => /^`many\/f\d\d\.txt`$/.test(l))).toHaveLength(50);
    expect(note).toContain("`many/f49.txt`\nand 10 more");
    expect(note).not.toContain("many/f50.txt");
  }, 60_000);
});

describe("a review preserves its unpushed prepared tree when main moves (spec 401 AC-4)", () => {
  it.each([false, true])("names the preserved HEAD and current comparison main (cut resume: %s)", async (cut) => {
    const w = await setup(() => ({ review: [approve] }), undefined, prBehindMain);
    git(w.claim.worktree, "fetch", "-q", "origin");
    const preparedMain = git(w.claim.worktree, "rev-parse", "origin/main").trim();
    git(w.claim.worktree, "rebase", "origin/main");
    const preserved = head(w.claim.worktree);
    expect(preserved).not.toBe(w.sha);
    const main = moveMain(w.pair, { "main.txt": "main moved again\n", "later.txt": "later\n" });
    const c = at(w.claim, { stage: "review", plan: plan as never, pr: { number: 9, head_sha: w.sha },
      answer: cut ? null : "Question #1: done",
      resumeSession: { ...SESSION(w.claim.worktree), ...(cut ? { cut_run_id: "old-cut" } : {}) },
    });
    await writeClaim(w.paths, c);
    await step(w.deps, c);
    const input = inputOf(w.paths, "7-review-");
    expect(head(c.worktree)).toBe(preserved);
    expect(input.pr).toMatchObject({ head_sha: w.sha });
    expect(input.review_tree).toContain(`Bound PR head (remote PR/CI identity): ${w.sha}`);
    expect(input.review_tree).toContain(`Review worktree HEAD (readable source): ${preserved}`);
    expect(input.review_tree).toContain(`Comparison origin/main (whole diff and file list): ${main}`);
    expect(input.review_tree).toContain("preserved the already prepared worktree");
    expect(input.review_tree).toContain("no new rebase was performed");
    expect(input.review_tree).toContain("not a claim about the base of an earlier rebase");
    expect(input.review_tree).not.toContain("PR head rebased onto");
    expect(git(c.worktree, "merge-base", main, preserved).trim()).toBe(preparedMain);
    expect(readFileSync(join(c.worktree, "main.txt"), "utf8")).toBe("main moved\n");
    expect(existsSync(join(c.worktree, "later.txt"))).toBe(false);
    expect(input.pr_files).toBe("A\tfeature.txt\n");
    expect(readFileSync(input.pr_diff_path!, "utf8")).toBe(git(c.worktree, "diff", `${main}...${preserved}`));
    expect(promptOf(w.paths, "7-review-")).toContain(`${input.resume_tree}\n\n${input.review_tree}\n\nFor findings and newly judged criteria`);
    expect(promptOf(w.paths, "7-review-")).toContain(`at the declared review worktree head, is the file ${input.pr_diff_path}.`);
    expect(git(w.pair.origin, "rev-parse", "refs/heads/issue-7").trim()).toBe(w.sha);
  }, 60_000);
});

describe("the observed case: plan resumed after its prerequisites merged (spec 205 AC-5)", () => {
  for (const conversation of [false, true]) {
    it(conversation ? "a conversation turn of that plan reads the merged file and passes its read-only check" : "the resumed plan run reads the merged file", async () => {
      let seen: boolean | undefined;
      let heldAtRun: unknown;
      const result = conversation ? settled : plan;
      const claimFile = { path: "" };
      const w = await resumedPlan({ plan: [(run: StageRun) => {
        seen = existsSync(join(run.worktree, "tools/scheduler/src/aws/a.ts"));
        heldAtRun = JSON.parse(readFileSync(claimFile.path, "utf8")).state.heldWork;
        return result;
      }] }, { conversation });
      claimFile.path = join(w.paths.claims, "7.json");
      const heldBefore = structuredClone(w.c.state.heldWork);
      const main = moveMain(w.pair, { "tools/scheduler/src/aws/a.ts": "export const a = 1;\n" });
      await step(w.deps, w.c);
      expect(w.resumes.map((r) => r?.sessionId)).toEqual(["asking-session"]);
      expect(seen).toBe(true);
      expect(w.logs).toContainEqual({ kind: "resume-tree-advanced", issue: 7, stage: "plan", branch: "issue-7", from: w.sha, to: main });
      const prompt = promptOf(w.paths, "7-plan-");
      expect(prompt).toContain(`fast-forwarded the worktree's branch \`issue-7\` from ${short(w.sha)} to ${short(main)}`);
      expect(prompt).toContain("`tools/scheduler/src/aws/a.ts`");
      // The preparation changed no hold: the claim written before the run carries the hold as it was.
      expect(heldAtRun).toEqual(heldBefore);
      if (conversation) expect(lastEvent()).toMatchObject({ type: "stage_ok" });
    }, 60_000);
  }
});
