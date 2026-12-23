import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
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
    expect(input.review_tree).toContain(`Bound PR head (remote PR/CI identity): ${w.sha}`);
    expect(input.review_tree).toContain(`Review worktree HEAD (readable source): ${head(w.claim.worktree)}`);
    expect(input.review_tree).toContain(`Comparison origin/main (whole diff and file list): ${git(w.claim.worktree, "rev-parse", "origin/main").trim()}`);
    expect(input.review_tree).toContain("Preparation left HEAD unchanged");
    expect(input.review_tree).not.toContain("was not pushed");
    expect(input.pr).toMatchObject({ head_sha: w.sha });
    expect(input.pr_files).toBe(STATUS);
    expect(input.pr_diff_path).toBe(join(runDirOf(w, "7-review-"), "pr.diff"));
    expect(diffIn(w)).toBe(worktreeDiff(w));
    expect(diffIn(w)).toContain("-gone");
    expect(readFileSync(join(runDirOf(w, "7-review-"), "prompt.md"), "utf8")).toContain(`${STATUS}The pull request's whole diff`);
  }, 60_000);

  it.each([false, true])("gives a re-review its PR-head record and readable tree (main moved: %s)", async (behind) => {
    let reviewed = "";
    const w = await world((p, wt) => {
      reviewed = commitIn(wt, { "new.txt": "1\n" }, "first");
      commitIn(wt, { "new.txt": "2\n" }, "fix");
      if (behind) prBehindMain(p, wt);
    });
    const record = { pr: 9, head_sha: reviewed, profile: "backend", run_id: "7-review-earlier", verdict: "approve" as const, findings_on_pr: [], criteria: [{ criterion: "AC-1", judged: "met" as const, evidence: ["a.txt:1"], carried: false }] };
    await run(w, { ...review(w), review_record: record });
    const input = inputOf(w.paths, "7-review-");
    expect(input.re_review).toContain(`Reviewed head: ${reviewed}`);
    expect(input.re_review).toContain(`Current head: ${w.sha}`);
    expect(input.review_tree).toContain(`Bound PR head (remote PR/CI identity): ${w.sha}`);
    expect(input.review_tree).toContain(`Review worktree HEAD (readable source): ${head(w.claim.worktree)}`);
    expect(input.pr_files).toBe(behind ? "A\tfeature.txt\nA\tnew.txt\n" : "A\tnew.txt\n");
    if (behind) expect(input.review_tree).toContain("was not pushed");
    expect(diffIn(w)).toBe(worktreeDiff(w));
  }, 60_000);

  it("takes them at the rebased HEAD, not at the pushed head (AC-4)", async () => {
    const w = await world(prBehindMain);
    await run(w, review(w));
    expect(head(w.claim.worktree)).not.toBe(w.sha);
    const input = inputOf(w.paths, "7-review-");
    const main = git(w.claim.worktree, "rev-parse", "origin/main").trim();
    expect(input.review_tree).toContain(`Bound PR head (remote PR/CI identity): ${w.sha}`);
    expect(input.review_tree).toContain(`Review worktree HEAD (readable source): ${head(w.claim.worktree)}`);
    expect(input.review_tree).toContain(`Comparison origin/main (whole diff and file list): ${main}`);
    expect(input.review_tree).toContain(`PR head rebased onto origin/main ${main}`);
    expect(input.review_tree).toContain("was not pushed");
    expect(input.pr).toMatchObject({ head_sha: w.sha });
    expect(git(w.pair.origin, "rev-parse", "refs/heads/issue-7").trim()).toBe(w.sha);
    expect(readFileSync(join(w.claim.worktree, "main.txt"), "utf8")).toBe("main moved\n");
    expect(input.pr_files).toBe("A\tfeature.txt\n");
    expect(input.ci).toContain("test: success");
    const checkCalls = w.gh.calls.filter((c) => c.url.includes("/check-runs"));
    expect(checkCalls.length).toBeGreaterThan(0);
    expect(checkCalls.every((c) => c.url.includes(`/commits/${w.sha}/check-runs`))).toBe(true);
    const prompt = readFileSync(join(runDirOf(w, "7-review-"), "prompt.md"), "utf8");
    expect(prompt).toContain(input.review_tree!);
    expect(prompt).toContain("not itself a PR defect");
    expect(prompt).toContain("genuine inconsistencies");
    expect(prompt.replace(/\s+/g, " ")).toContain("For findings and newly judged criteria, cite repo-relative paths and lines in the declared review worktree");
    expect(prompt).not.toContain("{{review_tree}}");
    expect(diffIn(w)).toBe(worktreeDiff(w));
    expect(diffIn(w)).not.toContain("main moved");
  }, 60_000);

  it("names an unpushed merge when preparation resolves Children appends on a branch holding a merge", async () => {
    const designPath = "docs/delivery-system-design.md";
    const original = "# Delivery\n\n## Children\n\n- [spec 100](specs/100/spec.md)\n";
    const mainBullet = "- [spec 101](specs/101/spec.md)\n";
    const prBullet = "- [spec 102](specs/102/spec.md)\n";
    const w = await setup(() => ({ review: [approve] }), undefined, (p, wt) => {
      commitIn(wt, { "a.txt": "branch\n" }, "branch work");
      commitIn(p.repo, { "main.txt": "main moved\n" }, "main work");
      git(p.repo, "push", "-q", "origin", "main");
      git(wt, "fetch", "-q", "origin");
      git(wt, "merge", "-q", "--no-ff", "--no-edit", "origin/main");
      commitIn(wt, { [designPath]: original + prBullet }, "PR Children append");
      git(wt, "push", "-q", "-u", "origin", "issue-7");
      commitIn(p.repo, { [designPath]: original + mainBullet }, "main Children append");
      git(p.repo, "push", "-q", "origin", "main");
    }, { ...files, [designPath]: original });
    await run(w, review(w));
    const input = inputOf(w.paths, "7-review-");
    const main = git(w.claim.worktree, "rev-parse", "origin/main").trim();
    const prepared = head(w.claim.worktree);
    expect(prepared).not.toBe(w.sha);
    expect(git(w.claim.worktree, "show", "-s", "--format=%P", prepared).trim()).toBe(`${w.sha} ${main}`);
    expect(input.review_tree).toContain(`Bound PR head (remote PR/CI identity): ${w.sha}`);
    expect(input.review_tree).toContain(`Review worktree HEAD (readable source): ${prepared}`);
    expect(input.review_tree).toContain(`Comparison origin/main (whole diff and file list): ${main}`);
    expect(input.review_tree).toContain(`Preparation made an unpushed merge: origin/main ${main} was merged into the PR head`);
    expect(input.review_tree).toContain("This merge was not pushed; the worktree was not rebased.");
    expect(input.review_tree).not.toContain("PR head rebased onto");
    expect(input.pr).toMatchObject({ head_sha: w.sha });
    expect(git(w.pair.origin, "rev-parse", "refs/heads/issue-7").trim()).toBe(w.sha);
    expect(readFileSync(join(w.claim.worktree, designPath), "utf8")).toBe(original + mainBullet + prBullet);
    expect(input.pr_files).toBe(`M\ta.txt\nM\t${designPath}\n`);
    expect(diffIn(w)).toBe(git(w.claim.worktree, "diff", `${main}...${prepared}`));
    expect(diffIn(w)).toContain(`+${prBullet.trim()}`);
    expect(diffIn(w)).not.toContain(`+${mainBullet.trim()}`);
    expect(readFileSync(join(runDirOf(w, "7-review-"), "prompt.md"), "utf8")).toContain(input.review_tree!);
  }, 60_000);

  it("gives a plan run neither (AC-5)", async () => {
    const w = await world();
    await run(w, at(w.claim, { stage: "plan" }));
    const input = inputOf(w.paths, "7-plan-");
    expect(input.pr_files).toBeUndefined();
    expect(input.pr_diff_path).toBeUndefined();
    expect(input).not.toHaveProperty("review_tree");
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
    expect(input).not.toHaveProperty("review_tree");
    expect(existsSync(join(runDirOf(w, "7-review-"), "pr.diff"))).toBe(false);
    expect(readFileSync(join(runDirOf(w, "7-review-"), "prompt.md"), "utf8")).not.toContain("merge base with");
  }, 60_000);

  it("pins the rebase main, context and artifacts even if the comparison ref moves during preparation", async () => {
    const w = await world(prBehindMain);
    const main = git(w.claim.worktree, "rev-parse", "origin/main").trim();
    const oldMain = git(w.claim.worktree, "merge-base", main, w.sha).trim();
    const read = w.deps.gh.pullRequest.bind(w.deps.gh);
    w.deps.gh.pullRequest = async (n) => {
      const pr = await read(n);
      // Description acquisition is after rebase but before the artifact/context reads.
      git(w.claim.worktree, "update-ref", "refs/remotes/origin/main", oldMain);
      return pr;
    };
    await run(w, review(w));
    const input = inputOf(w.paths, "7-review-");
    expect(input.review_tree).toContain(`Comparison origin/main (whole diff and file list): ${main}`);
    expect(input.review_tree).toContain(`PR head rebased onto origin/main ${main}`);
    expect(input.review_tree).toContain(`Review worktree HEAD (readable source): ${head(w.claim.worktree)}`);
    expect(input.pr_files).toBe("A\tfeature.txt\n");
    expect(diffIn(w)).toBe(git(w.claim.worktree, "diff", `${main}...${head(w.claim.worktree)}`));
    expect(diffIn(w)).not.toContain("main.txt");
    expect(git(w.claim.worktree, "merge-base", main, "HEAD").trim()).toBe(main);
    expect(git(w.pair.origin, "rev-parse", "refs/heads/issue-7").trim()).toBe(w.sha);
  }, 60_000);

  it.each(["origin/main", "HEAD"])("postpones without launching when the review context cannot resolve %s", async (ref) => {
    const w = await world(prBehindMain);
    const bin = mkdtempSync(join(tmpdir(), "git-shim-"));
    const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    writeFileSync(join(bin, "git"), `#!/bin/sh\nif [ "$1" = "rev-parse" ] && [ "$2" = "--verify" ] && [ "$3" = "${ref}^{commit}" ]; then echo context-unreadable >&2; exit 128; fi\nexec ${real} "$@"\n`);
    chmodSync(join(bin, "git"), 0o755);
    const path = process.env.PATH;
    process.env.PATH = `${bin}${delimiter}${path}`;
    try {
      const r = await run(w, review(w));
      expect(r.claim.state).toMatchObject({ stage: "waiting", resumeStage: "review" });
    } finally { process.env.PATH = path; }
    expect(events.at(-1)).toMatchObject({ type: "stage_failed", postpone: true, reason: expect.stringMatching(/^pr diff: .*context-unreadable/s) });
    expect(events.at(-1)).not.toHaveProperty("quota");
    expect(w.adapter.ran).toHaveLength(0);
    expect(head(w.claim.worktree)).toBe(w.sha);
    expect(git(w.pair.origin, "rev-parse", "refs/heads/issue-7").trim()).toBe(w.sha);
  }, 60_000);

  it("postpones the review when the diff cannot be read (AC-8)", async () => {
    const w = await world(prBehindMain);
    const bin = mkdtempSync(join(tmpdir(), "git-shim-"));
    const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    writeFileSync(join(bin, "git"), `#!/bin/sh\nfor a in "$@"; do [ "$a" = "--name-status" ] && { echo diff-unreadable >&2; exit 128; }; done\nexec ${real} "$@"\n`);
    chmodSync(join(bin, "git"), 0o755);
    const logs: Record<string, unknown>[] = [];
    w.deps.log = (l) => { logs.push(l); };
    const path = process.env.PATH;
    let r: Awaited<ReturnType<typeof run>>;
    process.env.PATH = `${bin}${delimiter}${path}`;
    try { r = await run(w, review(w)); } finally { process.env.PATH = path; }
    expect(head(w.claim.worktree)).toBe(w.sha);
    expect(r.claim.state).toMatchObject({ stage: "waiting", resumeStage: "review" });
    expect(events.at(-1)).toMatchObject({ type: "stage_failed", postpone: true, reason: expect.stringMatching(/^pr diff: /) });
    expect(logs.at(-1)).toMatchObject({ kind: "transition", event: "stage_failed", status: "waiting" });
    expect(logs.some((l) => l.kind === "review-record")).toBe(false);
    expect(w.adapter.ran).toHaveLength(0);
  }, 60_000);
});
