import { describe, expect, it } from "vitest";
import { initialChainState, transition } from "../src/chain/machine.ts";
import { noChangeCheck, noChangeComment, NO_CHANGE_COMMENT_MAX } from "../src/chain/no-change.ts";
import type { Action, ChainEvent, ChainState } from "../src/chain/types.ts";
import { validate } from "../src/schema/validate.ts";
import type { NoChangeClaim } from "../src/types.ts";

/** Spec 393 (ADR 0047): the result shape, the scheduler's checks, the comment and the machine's rows. */

const claim: NoChangeClaim = {
  ground: "closing_condition", reason: "Spec 217's issue chose another peer.", issue_quote: "should be closed instead if #440 chose another peer",
  evidence: [{ path: "docs/designs/example.md", shows: "the peer is another one" }], merged_prs: [978],
};
const onMain: NoChangeClaim = { ground: "on_main", reason: "The text is there.", evidence: [{ path: "a.md", shows: "it is there" }] };
const result = (c: unknown = claim) => ({ verdict: "no_change", no_change: c, findings: [] });
const bad = (c: Record<string, unknown>) => ({ ...claim, ...c });
const at = (stage: ChainState["stage"], over: Partial<ChainState> = {}): ChainState => ({ ...initialChainState(9), stage, ...over });
const types = (actions: Action[]) => actions.map((a) => a.type);
const ok = (stage: "spec" | "plan", r: unknown): ChainEvent => ({ type: "stage_ok", stage, result: r as never, head: "a".repeat(40) });

describe("the no_change result (AC-1)", () => {
  for (const name of ["spec-result", "plan-result"]) {
    it(`${name} accepts the claim of both grounds and refuses each broken form`, () => {
      expect(validate(name, result()).ok).toBe(true);
      expect(validate(name, result(onMain)).ok).toBe(true);
      expect(validate(name, { verdict: "no_change", no_change: onMain }).ok).toBe(true);
      const invalid: unknown[] = [
        { ...result(), spec_path: "specs/001-x/spec.md" }, { ...result(), pr_number: 3 }, { ...result(), head_sha: "a".repeat(40) },
        { ...result(), domain: "backend" }, { ...result(), tasks: [] }, { ...result(), questions: [] }, { ...result(), escalation: {} }, { ...result(), reason: "x" },
        { verdict: "no_change", findings: [] },
        result(bad({ extra: 1 })), result(bad({ reason: "" })), result({ ...claim, reason: undefined }), result(bad({ issue_quote: "too short" })),
        result({ ...claim, issue_quote: undefined }), result({ ...onMain, issue_quote: "a quote that is long enough" }),
        result(bad({ evidence: [] })), result(bad({ evidence: [{ path: "", shows: "x" }] })), result(bad({ evidence: [{ path: "a", shows: "" }] })),
        result(bad({ evidence: [{ path: "a", shows: "x", more: 1 }] })), result(bad({ merged_prs: [0] })), result(bad({ merged_prs: [-1] })),
        result(bad({ merged_prs: [1.5] })), result(bad({ merged_prs: [3, 3] })), result(bad({ ground: "hard" })),
      ];
      for (const r of invalid) expect(validate(name, r).ok, JSON.stringify(r)).toBe(false);
    });
  }
  it("the other stages' results refuse the verdict", () => {
    for (const name of ["design-result", "implement-result", "fix-result", "review-result"]) expect(validate(name, result()).ok, name).toBe(false);
  });
  it("the check's result has three verdicts, a non-empty reasoning and no other field (AC-4)", () => {
    expect(validate("no-change-check-result", { verdict: "confirm", reasoning: "r", findings: [] }).ok).toBe(true);
    expect(validate("no-change-check-result", { verdict: "refuse", reasoning: "r" }).ok).toBe(true);
    expect(validate("no-change-check-result", { verdict: "withdraw", reasoning: "r" }).ok).toBe(true);
    expect(validate("no-change-check-result", { verdict: "withdraw", reasoning: "" }).ok).toBe(false);
    for (const r of [{ verdict: "send", reasoning: "r" }, { verdict: "confirm", reasoning: "" }, { verdict: "confirm" }, { verdict: "confirm", reasoning: "r", x: 1 }]) {
      expect(validate("no-change-check-result", r).ok).toBe(false);
    }
  });
  it("the withdrawn result has its own strict shape (spec 541 AC-3)", () => {
    const w = { verdict: "withdrawn", pr_number: 5, head_sha: "a".repeat(40), findings: [] };
    expect(validate("spec-result", w).ok).toBe(true);
    for (const r of [{ ...w, spec_path: "specs/001-x/spec.md" }, { ...w, pr_number: 0 }, { ...w, head_sha: "abc" }, { verdict: "withdrawn", head_sha: w.head_sha }, { verdict: "withdrawn", pr_number: 5 }, { ...w, extra: 1 }]) {
      expect(validate("spec-result", r).ok, JSON.stringify(r)).toBe(false);
    }
    expect(validate("plan-result", w).ok).toBe(false);
  });
  it("the claim state validates in a claim record, with the withdrawal state (spec 541)", () => {
    const withdrawal = { reasoning: "a bullet", pr: null };
    for (const w of [undefined, withdrawal, { ...withdrawal, pr: 7 }]) {
      const state = { ...at("spec"), specMode: "withdraw", noChange: { claim, by: "spec", attempt: 1, mode: "withdraw", ...(w ? { withdrawal: w } : {}) } };
      expect(validate("claim", { issue: 9, worktree: "/w", started_at: "2026-12-23T00:00:00Z", last_activity_at: "2026-12-23T00:00:00Z", run_id: null, state }).ok).toBe(true);
    }
  });
  it("the claim state validates in a claim record", () => {
    const state = { ...at("no-change-check"), noChange: { claim, by: "spec", attempt: 1, mode: "write" }, noChangeRefused: false };
    expect(validate("claim", { issue: 9, worktree: "/w", started_at: "2026-12-23T00:00:00Z", last_activity_at: "2026-12-23T00:00:00Z", run_id: null, state }).ok).toBe(true);
  });
});

describe("the scheduler's checks (AC-3)", () => {
  const reads = (over: Partial<Parameters<typeof noChangeCheck>[3]> = {}) => ({
    fileOnMain: async () => true, openPrsFrom: async () => [] as number[], mergedIntoMain: async () => true, ...over,
  });
  const state = (over: Partial<ChainState> = {}) => ({ ...at("spec"), ...over });
  const issue = { title: "Fix 968", body: "It says it should be closed\n instead  if #440 chose another peer, which it did." };
  it("passes a claim that meets every check, reading whitespace as one space", async () => {
    expect(await noChangeCheck(state(), claim, issue, reads())).toBeNull();
  });
  it("fails with each reason, in the order given", async () => {
    const all = state({ noChangeRefused: true, pr: { number: 3, head_sha: "a".repeat(40) }, recordIds: [4] });
    const worst = reads({ fileOnMain: async () => false, mergedIntoMain: async () => false });
    const wrongQuote = { ...claim, issue_quote: "this is not in the issue at all" };
    expect(await noChangeCheck(all, wrongQuote, issue, worst)).toBe("result: no_change after the check refused it");
    expect(await noChangeCheck({ ...all, noChangeRefused: false }, wrongQuote, issue, worst)).toBe("result: no_change with an open pull request");
    expect(await noChangeCheck(state({ specChange: { pr: 1, head_sha: "a", units: [], objection: "", planned: false } }), claim, issue, reads())).toBe("result: no_change with an open pull request");
    expect(await noChangeCheck(state({ parkedPr: { number: 1, head_sha: "a" } }), claim, issue, reads())).toBe("result: no_change with an open pull request");
    const asked: string[] = [];
    expect(await noChangeCheck(state(), claim, issue, reads({ openPrsFrom: async (b) => { asked.push(b); return b === "design-9" ? [5] : []; } }))).toBe("result: no_change with an open pull request");
    expect(asked).toEqual(["spec-9", "design-9"]);
    expect(await noChangeCheck(state({ recordIds: [4] }), wrongQuote, issue, worst)).toBe("result: no_change with a maintainer answer not yet recorded");
    expect(await noChangeCheck(state({ pendingAnswer: { ids: [4], kind: "product", text: "t" } }), claim, issue, reads())).toBe("result: no_change with a maintainer answer not yet recorded");
    expect(await noChangeCheck(state(), wrongQuote, issue, worst)).toBe("result: no_change evidence not on main: docs/designs/example.md");
    expect(await noChangeCheck(state(), wrongQuote, issue, reads({ mergedIntoMain: async () => false }))).toBe("result: no_change quote not in the issue");
    expect(await noChangeCheck(state(), claim, issue, reads({ mergedIntoMain: async (n) => n !== 978 }))).toBe("result: no_change names #978, which is not merged into main");
    expect(await noChangeCheck(state(), onMain, { title: "t", body: "b" }, reads())).toBeNull();
  });
});

describe("the closing comment (AC-5)", () => {
  it("has the template's text for both grounds, with and without merged pull requests", () => {
    const text = noChangeComment(claim, "spec", "I read main.", "openai/gpt-6.1-sol");
    expect(text).toBe([
      "### Closed by the scheduler: this issue needs no change", "",
      "The spec stage found that this issue needs no change, and an independent check confirmed it.", "",
      "**Ground:** the issue names a condition for its own closing, and that condition holds on `main`", "",
      "**The issue's words:**", "> should be closed instead if #440 chose another peer", "",
      "**Reason:** Spec 217's issue chose another peer.", "",
      "**Evidence on `main`:**", "- `docs/designs/example.md`: the peer is another one", "",
      "**Merged pull requests:** #978", "",
      "**The check (openai/gpt-6.1-sol):** I read main.", "",
      "If this is wrong, reopen the issue and say what remains to be done.",
    ].join("\n"));
    const plain = noChangeComment({ ...onMain, merged_prs: [3, 4] }, "plan", "ok", "m");
    expect(plain).toContain("The plan stage found");
    expect(plain).toContain("**Ground:** what the issue asks for already holds on `main`");
    expect(plain).not.toContain("The issue's words");
    expect(plain).toContain("**Merged pull requests:** #3, #4");
    expect(noChangeComment(onMain, "plan", "ok", "m")).not.toContain("Merged pull requests");
  });
  it("names no account and stays under GitHub's limit", () => {
    const huge = "x".repeat(200_000);
    const text = noChangeComment({ ...onMain, reason: "ask @someone", evidence: Array.from({ length: 400 }, (_, i) => ({ path: `f${i}.md`, shows: huge })) }, "plan", `@other ${huge}`, "m");
    expect(text.length).toBeLessThanOrEqual(NO_CHANGE_COMMENT_MAX);
    expect(text).not.toContain("@");
  });
});

describe("the machine (AC-3 to AC-7)", () => {
  const specState = (over: Partial<ChainState> = {}) => at("spec", { track: "spec", specMode: "revise", specProblem: "p", attempt: 1, history: ["h"], reserved: { spec: 5, adr: 6 }, ...over });
  const planState = (over: Partial<ChainState> = {}) => at("plan", { attempt: 2, planFailures: 1, ...over });
  const confirm = (extra: Record<string, unknown> = {}): ChainEvent => ({ type: "stage_ok", stage: "no-change-check", result: { verdict: "confirm", reasoning: "all five hold" }, model: "m1", ...extra });
  const refuse = (reasoning = "part of it is left"): ChainEvent => ({ type: "stage_ok", stage: "no-change-check", result: { verdict: "refuse", reasoning } });
  const COUNTS = ["rescues", "specRescues", "replans", "specRevisions", "specAnswers", "decideReturns", "planFailures", "implementFailures", "fixes", "chainErrors", "incompleteRequests", "waits", "designRevisions"] as const;

  it("a claim runs the check at attempt 1 and writes nothing", () => {
    for (const [s, by] of [[specState(), "spec"], [planState(), "plan"]] as const) {
      const step = transition(s, ok(by, result()));
      expect(step.actions).toEqual([{ type: "run_stage", stage: "no-change-check", attempt: 1 }]);
      expect(step.state.stage).toBe("no-change-check");
      expect(step.state.noChange).toMatchObject({ claim, by, attempt: s.attempt, mode: by === "spec" ? "revise" : null });
      expect(step.state.history).toEqual(s.history);
      for (const k of COUNTS) expect(step.state[k], k).toBe(s[k]);
    }
  });
  it("a claim keeps the maintainer's answer for the rerun", () => {
    const s = specState({ answer: "Question #4: yes", answerQuestionId: 4, answerQuestionIds: [4] });
    const step = transition(s, ok("spec", result()));
    expect(step.state.answer).toBe("Question #4: yes");
    expect(step.actions.map((a) => a.type)).toEqual(["run_stage"]);
  });
  it("a claim holds the claiming run's head for its branch, which a refusal keeps and a confirm drops (AC-4)", () => {
    const claimed = transition(specState(), ok("spec", result())).state;
    expect(claimed.heldWork).toEqual([{ branch: "spec-9", head: "a".repeat(40) }]);
    expect(transition(claimed, refuse()).state.heldWork).toEqual([{ branch: "spec-9", head: "a".repeat(40) }]);
    expect(transition(claimed, confirm()).state.heldWork).toEqual([]);
  });
  it("confirm gives the branch deletion, the comment and close, the label and the end, in order", () => {
    const claimed = transition(specState(), ok("spec", result())).state;
    const step = transition(claimed, confirm());
    expect(types(step.actions)).toEqual(["delete_remote_branch", "close_issue", "label", "no_change_log", "done"]);
    expect(step.actions[0]).toEqual({ type: "delete_remote_branch", branch: "spec-9" });
    expect(step.actions[1]).toEqual({ type: "close_issue", comment: noChangeComment(claim, "spec", "all five hold", "m1") });
    expect(step.actions[2]).toMatchObject({ type: "label", add: [], remove: [expect.any(String)] });
    expect(step.actions[3]).toEqual({ type: "no_change_log", by: "spec", ground: "closing_condition", outcome: "confirmed" });
    expect(step.state).toMatchObject({ stage: "done", pr: null, parkedPr: null, heldWork: [], noChange: null, reserved: { spec: null, adr: null } });
    const plan = transition(transition(planState(), ok("plan", result(onMain))).state, confirm());
    expect(plan.actions[0]).toEqual({ type: "delete_remote_branch", branch: "issue-9" });
  });
  it("refuse returns to the stage in its mode with the history line and the attempt as it was", () => {
    const s = specState({ attempt: 2, answer: "Question #4: yes", specProblem: "prob", decideInput: "d" });
    const refused = transition(transition(s, ok("spec", result())).state, refuse());
    expect(refused.actions).toEqual([{ type: "no_change_log", by: "spec", ground: "closing_condition", outcome: "refused" }, { type: "run_stage", stage: "spec", attempt: 2 }]);
    expect(refused.state).toMatchObject({ stage: "spec", track: "spec", specMode: "revise", attempt: 2, noChange: null, noChangeRefused: true, specProblem: "prob", decideInput: "d", answer: "Question #4: yes" });
    expect(refused.state.history.at(-1)).toBe("no-change check refused: part of it is left");
    for (const k of COUNTS) expect(refused.state[k], k).toBe(s[k]);
    const p = planState();
    const again = transition(transition(p, ok("plan", result(onMain))).state, refuse("x"));
    expect(again.actions).toEqual([{ type: "no_change_log", by: "plan", ground: "on_main", outcome: "refused" }, { type: "run_stage", stage: "plan", attempt: 2 }]);
    expect(again.state.planFailures).toBe(1);
  });
  it("a failed check run is run once more, and a second failure is a refusal; a timeout is one of the two", () => {
    const claimed = transition(specState(), ok("spec", result())).state;
    const first = transition(claimed, { type: "stage_failed", stage: "no-change-check", reason: "boom", timeout: true });
    expect(first.actions).toEqual([{ type: "run_stage", stage: "no-change-check", attempt: 2 }]);
    const second = transition(first.state, { type: "stage_failed", stage: "no-change-check", reason: "no valid result" });
    expect(second.actions.at(-1)).toEqual({ type: "run_stage", stage: "spec", attempt: 1 });
    expect(second.state.history.at(-1)).toBe("no-change check refused: the no-change check did not complete: no valid result");
    expect(second.state.noChangeRefused).toBe(true);
    expect(second.actions[0]).toMatchObject({ type: "no_change_log", outcome: "refused" });
  });
  it("a run postponed for quota waits and is no failure", () => {
    const claimed = transition(specState(), ok("spec", result())).state;
    const waiting = transition(claimed, { type: "stage_failed", stage: "no-change-check", reason: "quota", postpone: true, until: "2026-12-24T00:00:00Z" });
    expect(waiting.state).toMatchObject({ stage: "waiting", resumeStage: "no-change-check" });
    expect(waiting.state.attempt).toBe(1);
  });
  it("the refused flag lasts the chain's life, across a merged spec PR", () => {
    const claimed = transition(specState(), ok("spec", result())).state;
    const refused = transition(claimed, refuse()).state;
    expect(refused.noChangeRefused).toBe(true);
    const merged = transition({ ...refused, stage: "merge", pr: { number: 8, head_sha: "f".repeat(40) } }, { type: "merge_result", status: "merged", specGate: { ok: true } }).state;
    expect(merged.noChangeRefused).toBe(true);
  });
  it("a claim, a refusal and a confirmation change no bound; the same chain ends abandoned either way (AC-7)", () => {
    const drain = (s0: ChainState) => {
      let s = s0;
      let abandoned = false;
      const seen: string[] = [];
      for (let i = 0; i < 300 && !abandoned; i++) {
        if (s.stage === "abandoned") break;
        const step = transition(s, { type: "stage_failed", stage: s.stage as never, reason: "r" });
        seen.push(...step.actions.filter((a) => a.type === "comment").map((a) => (a as { text: string }).text.split("\n")[0]));
        abandoned = step.state.stage === "abandoned";
        s = step.state;
      }
      return { s, abandoned, seen, n: seen.length };
    };
    const plain = drain(specState());
    const claimed = transition(specState(), ok("spec", result())).state;
    const withClaim = drain(transition(claimed, refuse()).state);
    expect(plain.abandoned).toBe(true);
    expect(withClaim.abandoned).toBe(true);
    expect(withClaim.seen).toEqual(plain.seen);
    for (const k of COUNTS) expect(withClaim.s[k], k).toBe(plain.s[k]);
    expect(types(transition({ ...withClaim.s, stage: "spec" }, { type: "stage_failed", stage: "spec", reason: "r" }).actions)).not.toContain("close_issue");
  });
});
