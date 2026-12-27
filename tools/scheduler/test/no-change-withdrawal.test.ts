import { describe, expect, it } from "vitest";
import { initialChainState, transition } from "../src/chain/machine.ts";
import { noChangeCheck, noChangeComment } from "../src/chain/no-change.ts";
import type { ChainEvent, ChainState } from "../src/chain/types.ts";
import type { NoChangeClaim } from "../src/types.ts";

/** Spec 541 (ADR 0055): the machine's rows for a withdrawal and the check after it. */

const claim: NoChangeClaim = { ground: "on_main", reason: "The work is not needed.", evidence: [{ path: "a.md", shows: "it" }] };
const sha = "b".repeat(40);
const at = (stage: ChainState["stage"], over: Partial<ChainState> = {}): ChainState => ({ ...initialChainState(9), stage, ...over });
const specState = (over: Partial<ChainState> = {}) => at("spec", { track: "spec", specMode: "write", attempt: 2, history: ["h"], reserved: { spec: 5, adr: 6 }, specRevisions: 1, ...over });
const planState = (over: Partial<ChainState> = {}) => at("plan", { attempt: 2, planFailures: 1, ...over });
const ok = (stage: "spec" | "plan", r: unknown): ChainEvent => ({ type: "stage_ok", stage, result: r as never, head: "a".repeat(40) });
const noChange = { verdict: "no_change", no_change: claim, findings: [] };
const check = (verdict: "confirm" | "refuse" | "withdraw", reasoning = "r"): ChainEvent => ({ type: "stage_ok", stage: "no-change-check", result: { verdict, reasoning }, model: "m1" });
const COUNTS = ["fixes", "conflictRounds", "scopeViolations", "planFailures", "implementFailures", "specRevisions", "replans", "specRescues", "rescues", "specAnswers", "designRevisions"] as const;

function withdrawing(by: "spec" | "plan") {
  const s0 = by === "spec" ? specState() : planState();
  const claimed = transition(s0, ok(by, noChange)).state;
  return { s0, step: transition(claimed, check("withdraw", "design a.md still plans slug x")) };
}

const afterMerge = (by: "spec" | "plan") => {
  const { step } = withdrawing(by);
  const b = transition(step.state, { type: "stage_ok", stage: "spec", result: { verdict: "withdrawn", pr_number: 8, head_sha: sha }, scope: { ok: true } });
  return transition({ ...b.state, stage: "merge" }, { type: "merge_result", status: "merged", specGate: { ok: true } }).state;
};

describe("a first check that returns withdraw (AC-2)", () => {
  for (const by of ["spec", "plan"] as const) {
    it(`runs the spec stage in withdraw mode for the ${by} stage's claim, with no refusal and no count touched`, () => {
      const { s0, step } = withdrawing(by);
      expect(step.actions).toEqual([
        { type: "no_change_log", by, ground: "on_main", outcome: "withdraw" },
        { type: "run_stage", stage: "spec", attempt: by === "spec" ? 2 : 1 },
      ]);
      expect(step.state).toMatchObject({ stage: "spec", track: "spec", specMode: "withdraw", specProblem: "design a.md still plans slug x" });
      expect(step.state.noChangeRefused ?? false).toBe(false);
      expect(step.state.noChange).toMatchObject({ claim, by, withdrawal: { reasoning: "design a.md still plans slug x", pr: null } });
      expect(step.state.history.at(-1)).toBe("no-change check: the claim holds, but main still plans the work: design a.md still plans slug x");
      for (const k of COUNTS) expect(step.state[k], k).toBe(s0[k]);
      expect(step.actions.map((a) => a.type)).not.toContain("close_issue");
    });
  }
});

describe("the withdrawn result and its merge (AC-3, AC-6)", () => {
  const bound = () => {
    const { step } = withdrawing("spec");
    return transition(step.state, { type: "stage_ok", stage: "spec", result: { verdict: "withdrawn", pr_number: 8, head_sha: sha }, scope: { ok: true } });
  };
  it("binds the PR and goes to verify, keeping the claim", () => {
    const b = bound();
    expect(b.actions).toEqual([{ type: "verify" }]);
    expect(b.state).toMatchObject({ stage: "verify", pr: { number: 8, head_sha: sha }, specMode: null, noChange: { withdrawal: { pr: null } } });
  });
  it("a scope violation goes to the fix stage as a spec-track violation", () => {
    const { step } = withdrawing("spec");
    const b = transition(step.state, { type: "stage_ok", stage: "spec", result: { verdict: "withdrawn", pr_number: 8, head_sha: sha }, scope: { ok: false, violations: ["x.ts: outside the withdrawal scope"] } });
    expect(b.state).toMatchObject({ stage: "fix", scopeViolations: 1, noChange: { withdrawal: { pr: null } } });
  });
  it("its merge runs the check on the kept claim in place of the post-merge gates", () => {
    const m = transition({ ...bound().state, stage: "merge" }, { type: "merge_result", status: "merged", specGate: { ok: true } });
    expect(m.actions).toEqual([{ type: "delete_branch", branch: "spec-9" }, { type: "run_stage", stage: "no-change-check", attempt: 1 }]);
    expect(m.state).toMatchObject({ stage: "no-change-check", pr: null, prMerged: true, noChange: { withdrawal: { pr: 8 } } });
    // Even a failed spec-present gate is not read: the claim is checked.
    const m2 = transition({ ...bound().state, stage: "merge" }, { type: "merge_result", status: "merged", specGate: { ok: false, gate: "spec-present", reason: "no spec", specDirReadme: false, designTouched: false } });
    expect(m2.state.stage).toBe("no-change-check");
  });
  it("a spec PR merged outside withdraw mode with no spec and no split still escalates", () => {
    const m = transition(specState({ stage: "merge", pr: { number: 8, head_sha: sha } }), { type: "merge_result", status: "merged", specGate: { ok: false, gate: "spec-present", reason: "no spec", specDirReadme: false, designTouched: false } });
    expect(m.state).toMatchObject({ stage: "spec", specMode: "write", specProblem: "no spec" });
    expect(m.state.history.join("\n")).toContain("spec-present failed after merge: no spec");
  });
});

describe("the check after the withdrawal (AC-6)", () => {
  it("confirm closes the issue in spec 393's order, with the withdrawal line in the comment", () => {
    for (const by of ["spec", "plan"] as const) {
      const c = transition(afterMerge(by), check("confirm", "gone from main"));
      expect(c.actions.map((a) => a.type)).toEqual(["delete_remote_branch", "close_issue", "label", "no_change_log", "done"]);
      expect(c.actions[0]).toEqual({ type: "delete_remote_branch", branch: by === "plan" ? "issue-9" : "spec-9" });
      const comment = (c.actions[1] as { comment: string }).comment;
      expect(comment).toContain("**Planned work withdrawn by:** #8");
      expect(c.actions[3]).toMatchObject({ outcome: "confirmed" });
      expect(c.state).toMatchObject({ stage: "done", noChange: null, reserved: { spec: null, adr: null } });
    }
  });
  it("the comment line follows the merged-pull-requests line and exists without one", () => {
    const withPrs = noChangeComment({ ...claim, merged_prs: [3] }, "spec", "ok", "m", 8).split("\n");
    const i = withPrs.findIndex((l) => l.startsWith("**Merged pull requests:**"));
    expect(withPrs[i + 2]).toBe("**Planned work withdrawn by:** #8");
    expect(noChangeComment(claim, "spec", "ok", "m", 8)).toContain("**Planned work withdrawn by:** #8");
    expect(noChangeComment(claim, "spec", "ok", "m")).not.toContain("withdrawn by");
  });
  for (const verdict of ["refuse", "withdraw"] as const) {
    it(`${verdict} drops the claim, records the refusal and runs the spec stage in write mode`, () => {
      for (const by of ["spec", "plan"] as const) {
        const r = transition(afterMerge(by), check(verdict, "still planned"));
        expect(r.actions).toEqual([{ type: "no_change_log", by, ground: "on_main", outcome: "refused" }, { type: "run_stage", stage: "spec", attempt: 1 }]);
        expect(r.state).toMatchObject({ stage: "spec", track: "spec", specMode: "write", noChange: null, noChangeRefused: true });
        expect(r.state.history.at(-1)).toBe("no-change check refused after withdrawal #8: still planned");
      }
    });
  }
  it("a second failed run is a refusal after the withdrawal", () => {
    const first = transition(afterMerge("spec"), { type: "stage_failed", stage: "no-change-check", reason: "boom" });
    expect(first.actions).toEqual([{ type: "run_stage", stage: "no-change-check", attempt: 2 }]);
    const second = transition(first.state, { type: "stage_failed", stage: "no-change-check", reason: "again" });
    expect(second.state).toMatchObject({ stage: "spec", specMode: "write", noChangeRefused: true });
    expect(second.state.history.at(-1)).toBe("no-change check refused after withdrawal #8: the no-change check did not complete: again");
  });
});

describe("bounds (AC-7)", () => {
  it("a withdrawal that exhausts the spec track's bounds ends abandoned with the issue open", () => {
    const { step } = withdrawing("spec");
    let s = step.state;
    let abandoned = false;
    for (let i = 0; i < 300 && !abandoned; i++) {
      const next = transition(s, { type: "stage_failed", stage: s.stage as never, reason: "r" });
      expect(next.actions.map((a) => a.type)).not.toContain("close_issue");
      abandoned = next.state.stage === "abandoned";
      s = next.state;
    }
    expect(abandoned).toBe(true);
  });
  it("a claim after the refusal fails by spec 393 AC-3 check 1", async () => {
    for (const verdict of ["refuse", "withdraw"] as const) {
      const r = transition(afterMerge("spec"), check(verdict, "still planned"));
      const reads = { openPrsFrom: async () => [], fileOnMain: async () => true, mergedIntoMain: async () => true };
      expect(await noChangeCheck(r.state, claim, { title: "t", body: "b" }, reads)).toBe("result: no_change after the check refused it");
    }
  });
  it("a question sent back to decide mode keeps the withdrawal: the answer resumes in withdraw mode", () => {
    const { step } = withdrawing("spec");
    const asked = { ...step.state, stage: "question-check" as const, question: { kind: "technical" as const, question: "Which?", options: [{ label: "a", cost: "c" }, { label: "b", cost: "d" }], recommendation: "a" }, askingStage: "spec" as const };
    const decided = transition(asked, { type: "stage_ok", stage: "question-check", result: { verdict: "decide_yourself", reasoning: "r" } });
    expect(decided.state).toMatchObject({ specMode: "decide", noChange: { withdrawal: { pr: null } } });
  });
  it("an answer after decide mode on a pending withdrawal resumes the spec stage in withdraw mode", () => {
    const { step } = withdrawing("spec");
    const question = { kind: "technical" as const, question: "Which?", options: [{ label: "a", cost: "c" }, { label: "b", cost: "d" }], recommendation: "a" };
    const paused = { ...step.state, stage: "paused" as const, specMode: "decide" as const, question, askingStage: "spec" as const };
    const resumed = transition(paused, { type: "answered", answer: "a", questionId: 5 });
    expect(resumed.state).toMatchObject({ stage: "spec", specMode: "withdraw", noChange: { withdrawal: { pr: null } } });
  });
});
