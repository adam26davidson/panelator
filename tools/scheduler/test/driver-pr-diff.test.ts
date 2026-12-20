import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { step } from "../src/chain/driver.ts";
import { transition } from "../src/chain/machine.ts";
import { writeClaim, type Claim } from "../src/state/claims.ts";
import { approve, at, commitIn, ghRoutes, head, inputOf, plan, prBehindMain, setup, settled, spec } from "./helpers/driver-harness.ts";
import { git, withTopDesign } from "./helpers/repo-pair.ts";

// `step` does not return the event, so the postponement's reason is read where the driver hands it to the machine.
const events = vi.hoisted(() => [] as unknown[]);
vi.mock("../src/chain/machine.ts", async (original) => {
  const m = await original<typeof import("../src/chain/machine.ts")>();
  return { ...m, transition: (...a: Parameters<typeof m.transition>) => { events.push(a[1]); return m.transition(...a); } };
});

// Spec 300 AC-4, AC-5, AC-8: a review is handed the pull request's changed files and its diff.
const files = withTopDesign({ "a.txt": "a\n", "gone.txt": "gone\n", "specs/010-thing/spec.md": spec }, "specs/010-thing/spec.md");
const world = (prepare: Parameters<typeof setup>[2] = (_p, wt) => {
  git(wt, "rm", "-q", "gone.txt");
  commitIn(wt, { "a.txt": "changed\n", "new.txt": "new\n" }, "work");
}) => setup(() => ({ review: [approve, approve], plan: [plan] }), undefined, prepare, files);
type World = Awaited<ReturnType<typeof world>>;
const run = async (w: World, c: Claim) => { await writeClaim(w.paths, c); return step(w.deps, c); };
const review = (w: World, state: object = {}) => at(w.claim, { stage: "review", plan: plan as never, pr: { number: 9, head_sha: w.sha }, ...state });
const runDirOf = (w: World, prefix: string) => join(w.paths.runs, readdirSync(w.paths.runs).filter((d) => d.startsWith(prefix)).sort().at(-1)!);
const diffIn = (w: World) => readFileSync(join(runDirOf(w, "7-review-"), "pr.diff"), "utf8");
const worktreeDiff = (w: World) => git(w.claim.worktree, "diff", "origin/main...HEAD");
const STATUS = "M\ta.txt\nD\tgone.txt\nA\tnew.txt\n";

describe("driver: the review is handed the pull request's diff (spec 300)", () => {
  it.each([
    ["the normal review", {}],
    ["the security pass", { sensitive: true, securityPass: true }],
  ])("gives %s the file list and pr.diff (AC-4, AC-5)", async (_name, state) => {
    const w = await world();
    await run(w, review(w, state));
    const input = inputOf(w.paths, "7-review-");
    expect(input.pr_files).toBe(STATUS);
    expect(input.pr_diff_path).toBe(join(runDirOf(w, "7-review-"), "pr.diff"));
    expect(diffIn(w)).toBe(worktreeDiff(w));
    expect(diffIn(w)).toContain("-gone");
    expect(readFileSync(join(runDirOf(w, "7-review-"), "prompt.md"), "utf8")).toContain(`${STATUS}The pull request's whole diff`);
  }, 60_000);

  it("gives a re-review both as well (AC-4)", async () => {
    let reviewed = "";
    const w = await world((_p, wt) => { reviewed = commitIn(wt, { "new.txt": "1\n" }, "first"); commitIn(wt, { "new.txt": "2\n" }, "fix"); });
    const record = { pr: 9, head_sha: reviewed, profile: "backend", run_id: "7-review-earlier", verdict: "approve" as const, findings_on_pr: [], criteria: [{ criterion: "AC-1", judged: "met" as const, evidence: ["a.txt:1"], carried: false }] };
    await run(w, { ...review(w), review_record: record });
    expect(inputOf(w.paths, "7-review-").re_review).toBeDefined();
    expect(inputOf(w.paths, "7-review-").pr_files).toBe("A\tnew.txt\n");
    expect(diffIn(w)).toBe(worktreeDiff(w));
  }, 60_000);

  it("takes them at the rebased HEAD, not at the pushed head (AC-4)", async () => {
    const w = await world(prBehindMain);
    await run(w, review(w));
    expect(head(w.claim.worktree)).not.toBe(w.sha);
    expect(inputOf(w.paths, "7-review-").pr_files).toBe("A\tfeature.txt\n");
    expect(diffIn(w)).toBe(worktreeDiff(w));
    expect(diffIn(w)).not.toContain("main moved");
  }, 60_000);

  it("gives a plan run neither (AC-5)", async () => {
    const w = await world();
    await run(w, at(w.claim, { stage: "plan" }));
    const input = inputOf(w.paths, "7-plan-");
    expect(input.pr_files).toBeUndefined();
    expect(input.pr_diff_path).toBeUndefined();
    expect(existsSync(join(runDirOf(w, "7-plan-"), "pr.diff"))).toBe(false);
  }, 60_000);

  it("gives a conversation turn of a review neither (AC-5, AC-7)", async () => {
    const w = await setup(() => ({ review: [settled] }), (sha) => ghRoutes(sha), (_p, wt) => { commitIn(wt, { "new.txt": "new\n" }, "work"); }, files);
    const session = { harness: "fake" as const, model: "m", session_id: "s", worktree: w.claim.worktree };
    const question = { kind: "product" as const, question: "Are the prerequisites merged?", options: [{ label: "done", cost: "a merge" }], recommendation: "done" };
    const paused = review(w, { stage: "paused", question, askingStage: "review", resumeSession: session }).state;
    const state = transition(paused, { type: "answered", answer: "done", questionId: 1 }).state;
    expect(state.conversation).toBeTruthy();
    const c = { ...w.claim, state };
    await run(w, c);
    expect(w.adapter.ran).toHaveLength(1);
    const input = inputOf(w.paths, "7-review-");
    expect(input.pr_files).toBeUndefined();
    expect(input.pr_diff_path).toBeUndefined();
    expect(existsSync(join(runDirOf(w, "7-review-"), "pr.diff"))).toBe(false);
    expect(readFileSync(join(runDirOf(w, "7-review-"), "prompt.md"), "utf8")).not.toContain("merge base with");
  }, 60_000);

  it("postpones the review when the diff cannot be read (AC-8)", async () => {
    const w = await world();
    const read = w.deps.gh.pullRequest.bind(w.deps.gh);
    // The description is read directly before the two git commands.
    w.deps.gh.pullRequest = async (n) => {
      const pr = await read(n);
      git(w.claim.worktree, "update-ref", "-d", "refs/remotes/origin/main");
      return pr;
    };
    const logs: Record<string, unknown>[] = [];
    w.deps.log = (l) => { logs.push(l); };
    const r = await run(w, review(w));
    expect(r.claim.state).toMatchObject({ stage: "waiting", resumeStage: "review" });
    expect(events.at(-1)).toMatchObject({ type: "stage_failed", postpone: true, reason: expect.stringMatching(/^pr diff: /) });
    expect(logs.at(-1)).toMatchObject({ kind: "transition", event: "stage_failed", status: "waiting" });
    expect(logs.some((l) => l.kind === "review-record")).toBe(false);
    expect(w.adapter.ran).toHaveLength(0);
  }, 60_000);
});
