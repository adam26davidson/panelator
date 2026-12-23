import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { StageRun } from "../src/adapters/types.ts";
import { chainWorld, type ChainWorld } from "./helpers/e2e-routes.ts";
import { git } from "./helpers/repo-pair.ts";
import { APPROVE, PLAN, agents, expectSettled, repoFiles, runsOf } from "./helpers/e2e-chain.ts";

// Spec 393 AC-3 to AC-7: recorded chains of the no-change claim, with the fake harness and a real bare origin.

const BODY = "Fix the peer line.\n\nThis issue should be closed instead if #440 chose another peer.";
const QUOTE = "should be closed instead if #440 chose another peer";
const claim = (over: Record<string, unknown> = {}) => ({
  verdict: "no_change", findings: [],
  no_change: { ground: "closing_condition", reason: "#440 chose another peer.", issue_quote: QUOTE, evidence: [{ path: "a.txt", shows: "the line is gone" }], ...over },
});
const originBranches = (w: ChainWorld) => git(w.pair.origin, "for-each-ref", "--format=%(refname:short)", "refs/heads").trim().split("\n");

describe("end to end: an issue that needs no change (spec 393)", () => {
  it("1: a spec-stage claim passes the scheduler's checks, the check reads origin/main without the claiming branch, and a confirm closes the issue", async () => {
    let w!: ChainWorld;
    const seen: { branchFile?: boolean; mainFile?: boolean } = {};
    w = await chainWorld({
      files: repoFiles(), issueBody: BODY,
      results: {
        spec: [(run: StageRun) => {
          // A commit that only this branch holds, and a file main gains after the chain began.
          w.push(run, { "only-on-branch.txt": "x\n" }, "branch only");
          w.moveMain({ "added-after.txt": "y\n" });
          git(run.worktree, "fetch", "-q", "origin");
          return claim({ evidence: [{ path: "added-after.txt", shows: "the peer line moved" }] });
        }],
        "no-change-check": [(run: StageRun) => {
          seen.branchFile = existsSync(join(run.worktree, "only-on-branch.txt"));
          seen.mainFile = existsSync(join(run.worktree, "added-after.txt"));
          return { verdict: "confirm", reasoning: "I read main: the peer is another one.", findings: [] };
        }],
      },
    });
    await w.tick();
    await expectSettled(w);
    expect(w.adapter.ran).toEqual(["spec", "no-change-check"]);
    expect(seen.branchFile).toBe(false);
    expect(seen.mainFile).toBe(true);
    const input = runsOf(w, "no-change-check")[0].input as unknown as Record<string, unknown>;
    expect(input).toMatchObject({ issue: { number: 7, body: BODY }, claim_stage: "spec" });
    expect(String(input.no_change_claim)).toContain(QUOTE);
    expect(w.issueOpen).toBe(false);
    expect(originBranches(w)).not.toContain("spec-7");
    expect(w.labels.has("in-progress")).toBe(false);
    const closing = w.comments.filter((c) => c.body.startsWith("### Closed by the scheduler: this issue needs no change"));
    expect(closing).toHaveLength(1);
    expect(closing[0].body).toContain("**The issue's words:**");
    expect(closing[0].body).toContain("- `added-after.txt`: the peer line moved");
    expect(closing[0].body).toContain("I read main: the peer is another one.");
    expect(w.logs.filter((l) => l.kind === "no_change")).toEqual([{ kind: "no_change", issue: 7, by: "spec", ground: "closing_condition", outcome: "confirmed" }]);
    expect(w.mergeRequests).toEqual([]);
  }, 120_000);

  it("2: a claim that fails a check is a failed run, and the check never runs", async () => {
    let w!: ChainWorld;
    w = await chainWorld({
      files: repoFiles(), issueBody: BODY,
      results: { spec: [claim({ evidence: [{ path: "missing.txt", shows: "x" }] }), claim({ issue_quote: "words that the issue does not hold" })], "no-change-check": [] },
    });
    await w.tick();
    expect(w.adapter.ran.slice(0, 2)).toEqual(["spec", "spec"]);
    expect(w.adapter.ran).not.toContain("no-change-check");
    const second = runsOf(w, "spec")[1];
    expect(second.input.history).toContain("spec attempt 1 failed: result: no_change evidence not on main: missing.txt");
    expect(w.issueOpen).toBe(true);
    expect(w.comments.filter((c) => c.body.includes("needs no change"))).toEqual([]);
  }, 120_000);

  it("3: a plan-stage claim the check refuses runs the plan again with the refusal in its history, the attempt as before; the chain then implements, reviews and merges", async () => {
    let w!: ChainWorld;
    const a = agents(() => w);
    w = await chainWorld({
      files: repoFiles(), issueBody: `${BODY}\n\nSpec: specs/010-thing/spec.md`,
      results: {
        plan: [claim(), PLAN],
        "no-change-check": [{ verdict: "refuse", reasoning: "a part of the issue is still to do", findings: [] }],
        implement: [a.implement(9)], review: [APPROVE],
      },
    });
    await w.tick();
    await expectSettled(w);
    expect(w.adapter.ran).toEqual(["plan", "no-change-check", "plan", "implement", "review"]);
    const [first, second] = runsOf(w, "plan");
    // The refused claim is no failed run: no attempt was spent, so the history holds no failure.
    expect(second.input.history).not.toContain("failed");
    expect(first.input.history ?? "").not.toContain("no-change check refused");
    expect(second.input.history).toContain("no-change check refused: a part of the issue is still to do");
    expect(w.comments.filter((c) => c.body.includes("needs no change"))).toEqual([]);
    expect(w.logs.filter((l) => l.kind === "no_change")).toEqual([{ kind: "no_change", issue: 7, by: "plan", ground: "closing_condition", outcome: "refused" }]);
    expect(w.mergeRequests).toEqual([9]);
  }, 120_000);

  it("4: the claiming stage's commit is still on its branch while the check judges, and a refusal loses none of it", async () => {
    let w!: ChainWorld;
    let sha = "";
    const seen: { onBranch?: string; head?: string; rerunBranch?: string; rerunHead?: string } = {};
    w = await chainWorld({
      files: repoFiles(), issueBody: BODY,
      results: {
        spec: [
          (run: StageRun) => { sha = w.push(run, { "only-on-branch.txt": "x\n" }, "branch only"); return claim(); },
          (run: StageRun) => {
            seen.rerunBranch = git(run.worktree, "rev-parse", "spec-7").trim();
            seen.rerunHead = git(run.worktree, "rev-parse", "HEAD").trim();
            return claim();
          },
          claim(),
        ],
        "no-change-check": [(_run: StageRun) => {
          const claimTree = join(w.paths.worktrees, "issue-7");
          seen.onBranch = git(claimTree, "rev-parse", "spec-7").trim();
          seen.head = git(claimTree, "rev-parse", "HEAD").trim();
          return { verdict: "refuse", reasoning: "not enough", findings: [] };
        }],
      },
    });
    await w.tick();
    expect(seen).toEqual({ onBranch: sha, head: sha, rerunBranch: sha, rerunHead: sha });
    expect(w.adapter.ran.slice(0, 3)).toEqual(["spec", "no-change-check", "spec"]);
    // The rerun saw the commit on spec-7 and at HEAD: the claim kept it as held work, so the ordinary preparation did not reset the branch.
  }, 120_000);

  it("5: the check's input carries each merged pull request's number, title and changed paths, and the chain's history", async () => {
    let w!: ChainWorld;
    w = await chainWorld({
      files: repoFiles(), issueBody: BODY,
      results: {
        spec: [claim({ evidence: [{ path: "missing.txt", shows: "x" }] }), claim({ merged_prs: [978] }), claim()],
        "no-change-check": [{ verdict: "refuse", reasoning: "look again", findings: [] }],
      },
    });
    w.prs.set(978, { number: 978, head: "spec-440", sha: "a".repeat(40), body: "", state: "closed", merged: true, title: "Spec 217: choose another peer" });
    w.addedByPr.set(978, ["specs/217-x/spec.md", "docs/designs/peer.md"]);
    await w.tick();
    const input = runsOf(w, "no-change-check")[0].input as unknown as Record<string, unknown>;
    expect(String(input.merged_prs)).toContain("#978 Spec 217: choose another peer");
    expect(String(input.merged_prs)).toContain("  specs/217-x/spec.md");
    expect(String(input.merged_prs)).toContain("  docs/designs/peer.md");
    expect(String(input.no_change_claim)).toContain("978");
    expect(String(input.history)).toContain("spec attempt 1 failed: result: no_change evidence not on main: missing.txt");
    expect(w.adapter.ran.slice(0, 4)).toEqual(["spec", "spec", "no-change-check", "spec"]);
  }, 120_000);
});
