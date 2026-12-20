// Spec 353: a review escalation whose fix changes the issue's own spec keeps the implementation PR.
import { describe, expect, it } from "vitest";
import {
  initialChainState, MAX_REPLANS, MAX_RESCUES, MAX_SPEC_ANSWERS, MAX_SPEC_RESCUES, MAX_SPEC_REVISIONS, normalizeChainState, owesFixWork, prFixBound, specChangeFixText, transition,
} from "../src/chain/machine.ts";
import type { ChainEvent, ChainState } from "../src/chain/types.ts";
import type { PlanResult, Question, ReviewResult, SpecResult } from "../src/types.ts";
import { validate } from "../src/schema/validate.ts";

const HEAD = "b".repeat(40);
const NEW_HEAD = "c".repeat(40);
const P = { number: 3, head_sha: HEAD };
const S = { number: 8, head_sha: "f".repeat(40) };
const D = { number: 9, head_sha: "d".repeat(40) };
const oldPlan: PlanResult = { verdict: "ready", domain: "backend", tasks: [{ id: "T1", description: "old", files: ["a.ts"] }] };
const newPlan: PlanResult = { verdict: "ready", domain: "backend", tasks: [{ id: "T1", description: "new", files: ["a.ts", "b.ts"] }] };
const gap: PlanResult = { verdict: "spec_gap", domain: "backend", tasks: [], questions: ["Q"] };
const other: Question = { kind: "other", question: "AC-1 states a margin the board disproved", options: [{ label: "revise", cost: "a spec PR" }], recommendation: "revise" };
const product: Question = { ...other, kind: "product", question: "Ship it slower?" };
const technical: Question = { ...other, kind: "technical", question: "Which cache?" };
const capability: Question = { ...other, kind: "capability", question: "No GPU" };
const escalate: ReviewResult = { verdict: "escalate", findings_on_pr: [], declined_to_judge: [], escalation: other };
const withUnits: ReviewResult = { ...escalate, spec_change: ["AC-1", "section 5"] };
const revised: SpecResult = { verdict: "revised", spec_path: "specs/010-x/spec.md", pr_number: S.number, head_sha: S.head_sha };

const owed = (planned: boolean): NonNullable<ChainState["specChange"]> => ({ pr: 3, head_sha: HEAD, units: ["AC-1"], objection: "the objection", planned });
const at = (stage: ChainState["stage"], over: Partial<ChainState> = {}): ChainState => ({ ...initialChainState(1), stage, ...over });
const review = (result: ReviewResult, over: Partial<Extract<ChainEvent, { type: "stage_ok"; stage: "review" }>> = {}): ChainEvent =>
  ({ type: "stage_ok", stage: "review", result, security: false, ownSpec: true, ...over });
const planOk = (result: PlanResult = newPlan): ChainEvent => ({ type: "stage_ok", stage: "plan", result });
const fixOk = (sha: string, ok = true): ChainEvent => ({ type: "stage_ok", stage: "fix", result: { head_sha: sha, addressed: [] }, scope: ok ? { ok: true } : { ok: false, violations: ["x.ts"] } });
const merged = (specGate: Extract<ChainEvent, { type: "merge_result" }>["specGate"] = { ok: true }): ChainEvent => ({ type: "merge_result", status: "merged", specGate });
const conflict: ChainEvent = { type: "rebase_conflict", detail: "CONFLICT a.ts" };
const run = (s: ChainState, ...events: ChainEvent[]) => events.reduce((state, e) => transition(state, e).state, s);
const reviewing = (over: Partial<ChainState> = {}) => at("review", { pr: P, plan: oldPlan, ...over });
/** The spec PR of the route at its merge. */
const specAtMerge = (over: Partial<ChainState> = {}) => at("merge", { track: "spec", pr: S, parkedPr: P, plan: oldPlan, specChange: owed(false), specRevisions: 1, ...over });
const planning = (over: Partial<ChainState> = {}) => at("plan", { pr: P, plan: oldPlan, specChange: owed(false), specRevisions: 1, ...over });
const fixing = (over: Partial<ChainState> = {}) => at("fix", { pr: P, plan: newPlan, specChange: owed(true), specRevisions: 1, pendingFixInput: specChangeFixText(owed(true)), ...over });

describe("AC-2: the escalation goes to the spec agent and the PR stays open", () => {
  for (const security of [false, true]) {
    it(`from the ${security ? "security" : "normal"} review`, () => {
      const findings = [{ criterion: "AC-2", file: "a.ts", line: 4, scenario: "drops a frame" }];
      const before = reviewing({ securityPass: security, rescues: 1, replans: 1, specRescues: 1, fixes: 2, rescueRun: false });
      const r = transition(before, review({ ...withUnits, findings_on_pr: findings }, { security }));
      expect(r.actions).toEqual([{ type: "run_stage", stage: "spec", attempt: 1 }]);
      expect(r.state).toMatchObject({
        stage: "spec", track: "spec", specMode: "revise", attempt: 1, rescueRun: false, parkedPr: P, pr: null, plan: oldPlan, securityPass: false,
        specRevisions: 1, rescues: 1, replans: 1, specRescues: 1,
        specChange: { pr: 3, head_sha: HEAD, units: ["AC-1", "section 5"], planned: false },
      });
      const { objection } = r.state.specChange!;
      for (const part of [`Review escalated (kind other): ${other.question}`, "1. revise — a spec PR", "Recommendation: revise", "AC-1, section 5", "[AC-2] a.ts:4 drops a frame"]) {
        expect(objection).toContain(part);
      }
      for (const part of ["#3", "issue-1", HEAD, "stays open", "returns to it", objection]) expect(r.state.specProblem).toContain(part);
      expect(r.state.history).toHaveLength(before.history.length + 1);
      expect(r.state.history.at(-1)).toContain("AC-1, section 5");
      expect(r.state.history.at(-1)).toContain(other.question);
    });
  }
  it("says nothing of findings when the review has none", () => {
    expect(transition(reviewing(), review(withUnits)).state.specChange!.objection).not.toContain("Findings");
  });
});

describe("AC-3: every other escalation is as it was", () => {
  const cases: [string, ChainState, Partial<Extract<ChainEvent, { type: "stage_ok"; stage: "review" }>>][] = [
    ["the spec track", reviewing({ track: "spec", pr: S }), {}],
    ["the design track", reviewing({ track: "design", pr: D }), {}],
    ["the correction track or no Spec: line", reviewing(), { ownSpec: false }],
    ["no judgement of the issue body", reviewing(), { ownSpec: undefined }],
    ["the revision spent", reviewing({ specRevisions: 1 }), {}],
  ];
  for (const [name, state, over] of cases) {
    it(name, () => {
      const r = transition(state, review(withUnits, over));
      expect(r).toEqual(transition(state, review(escalate, over)));
      expect(r.state.specChange).toBeNull();
      expect(r.state.rescues + r.state.specRescues).toBe(1);
    });
  }
  it("judges a follow-up first", () => {
    const s = reviewing({ answer: "Question #5: which margin do you mean?" });
    const q: Question = { ...other, follow_up: true, reply_quote: "which margin do you mean?" };
    const r = transition(s, review({ ...withUnits, escalation: q }));
    expect(r.state.stage).toBe("paused");
    expect(r.state.specChange).toBeNull();
  });
  it("sends the other kinds to the question check", () => {
    for (const q of [product, technical, capability]) {
      const r = transition(reviewing(), review({ ...withUnits, escalation: q }));
      expect(r.state.stage, q.kind).toBe("question-check");
      expect(r.state.specChange).toBeNull();
    }
  });
  it("leaves the bounds' values", () => {
    expect([MAX_RESCUES, MAX_SPEC_RESCUES, MAX_REPLANS, MAX_SPEC_REVISIONS, MAX_SPEC_ANSWERS]).toEqual([1, 2, 1, 1, 1]);
  });
  it("after the route a bound hit takes the rescue, then the re-plan, then abandons", () => {
    const failed: ChainEvent = { type: "stage_failed", stage: "fix", reason: "boom" };
    const rescue = transition(fixing(), failed);
    expect(rescue.state).toMatchObject({ stage: "fix", rescues: 1, pr: P, specChange: owed(true) });
    const replan = transition(rescue.state, failed);
    expect(replan.state).toMatchObject({ stage: "plan", replans: 1, pr: null, plan: null, specChange: null });
    expect(replan.actions.map((a) => a.type)).toEqual(["close_pr", "run_stage"]);
    const implement = transition(replan.state, planOk());
    expect(implement.state.stage).toBe("implement");
    const end = transition(at("fix", { pr: P, specChange: owed(true), rescues: 1, replans: 1, specRevisions: 1 }), failed);
    expect(end.state).toMatchObject({ stage: "abandoned", specChange: null });
  });
});

describe("AC-5: after the merge the plan is updated for the same PR", () => {
  for (const rescueOn of [null, "issue-1"]) {
    it(`from a merged spec PR, rescue on ${rescueOn}`, () => {
      const r = transition(specAtMerge({ rescueOn, fixes: 2, conflictRounds: 1 }), merged());
      expect(r.actions).toEqual([{ type: "delete_branch", branch: "spec-1" }, { type: "run_stage", stage: "plan", attempt: 1 }]);
      expect(r.state).toMatchObject({ stage: "plan", track: "issue", pr: P, parkedPr: null, plan: oldPlan, rescueOn, fixes: 0, conflictRounds: 0, specChange: owed(false) });
    });
    it(`from a merged design PR, rescue on ${rescueOn}`, () => {
      const design = transition(specAtMerge({ rescueOn }), merged({ ok: false, gate: "ui-design", reason: "no design" }));
      expect(design.state).toMatchObject({ stage: "design", parkedPr: P, pr: null, specChange: owed(false), rescueOn });
      const r = transition({ ...design.state, stage: "merge", pr: D }, merged());
      expect(r.actions).toEqual([{ type: "delete_branch", branch: "design-1" }, { type: "run_stage", stage: "plan", attempt: 1 }]);
      expect(r.state).toMatchObject({ track: "issue", pr: P, parkedPr: null, plan: oldPlan, rescueOn, specChange: owed(false) });
    });
  }
  it("drops the spec branch's own rescue", () => {
    expect(transition(specAtMerge({ rescueOn: "spec-1" }), merged()).state.rescueOn).toBeNull();
  });
});

describe("AC-6: the fix applies the spec and the plan to the same PR", () => {
  it("runs fix, not implement, on the replaced plan", () => {
    const r = transition(planning(), planOk());
    const text = specChangeFixText(owed(true));
    expect(r.actions).toEqual([{ type: "run_stage", stage: "fix", attempt: 1, fixInput: text }]);
    expect(r.state).toMatchObject({ plan: newPlan, pr: P, specChange: owed(true), pendingFixInput: text });
    for (const part of ["the objection", "revised", "merged", "plan", "no longer lists", "change nothing and return it"]) expect(text).toContain(part);
    expect(prFixBound(r.state)).toBe(4);
  });
  for (const [name, head] of [["an unchanged head", HEAD], ["a new head", NEW_HEAD]] as const) {
    it(`${name} goes to verify and spends a fix`, () => {
      const r = transition(fixing(), fixOk(head));
      expect(r.state).toMatchObject({ stage: "verify", specChange: null, fixes: 1, pr: { number: 3, head_sha: head } });
    });
  }
  it("a scope violation of the planned fix clears the owed change and runs the ordinary fix", () => {
    const r = transition(fixing(), fixOk(NEW_HEAD, false));
    expect(r.state).toMatchObject({ stage: "fix", specChange: null });
    expect(run(r.state, fixOk("e".repeat(40))).stage).toBe("verify");
  });

  describe("conflicts before the plan", () => {
    const inFix = () => run(planning(), conflict);
    it("a conflict fix in scope leads to plan", () => {
      const r = transition(inFix(), fixOk(NEW_HEAD));
      expect(r.actions).toEqual([{ type: "run_stage", stage: "plan", attempt: 1 }]);
      expect(r.state).toMatchObject({ stage: "plan", pr: { number: 3, head_sha: NEW_HEAD }, specChange: owed(false), pendingFixInput: null, conflictPending: false, conflictRounds: 1, fixes: 0 });
    });
    it("a scope violation is fixed first and then leads to plan", () => {
      const violated = run(inFix(), fixOk(NEW_HEAD, false));
      expect(violated).toMatchObject({ stage: "fix", specChange: owed(false) });
      expect(run(violated, fixOk("e".repeat(40))).stage).toBe("plan");
    });
    it("a gone conflict leads to plan", () => {
      const r = transition(inFix(), { type: "conflict_gone" });
      expect(r.actions).toEqual([{ type: "run_stage", stage: "plan", attempt: 1 }]);
      expect(r.state).toMatchObject({ stage: "plan", pendingFixInput: null, conflictRound: false, rescueRun: false, specChange: owed(false) });
    });
    it("a gone conflict with other owed work runs it, then plan", () => {
      const r = transition({ ...inFix(), recordIds: [5] }, { type: "conflict_gone" });
      expect(r.state).toMatchObject({ stage: "fix", conflictRound: true });
      expect(run(r.state, fixOk(HEAD)).stage).toBe("plan");
    });
  });

  describe("conflicts after the plan", () => {
    const inFix = () => run(fixing(), conflict);
    it("a conflict fix settles the owed change", () => {
      expect(transition(inFix(), fixOk(NEW_HEAD)).state).toMatchObject({ stage: "verify", specChange: null });
    });
    it("an unchanged head with a pending conflict runs the conflict fix again", () => {
      expect(transition(inFix(), fixOk(HEAD)).state).toMatchObject({ stage: "fix", specChange: owed(true), conflictRounds: 1 });
    });
    it("a gone conflict runs the fix for the owed change", () => {
      expect(transition(inFix(), { type: "conflict_gone" }).state).toMatchObject({ stage: "fix", conflictRound: true, specChange: owed(true) });
    });
    it("a scope violation then its fix ends at verify", () => {
      const violated = run(inFix(), fixOk(NEW_HEAD, false));
      expect(violated.specChange).toBeNull();
      expect(run(violated, fixOk("e".repeat(40))).stage).toBe("verify");
    });
  });

  it("only a planned change of the issue track is owed fix work (spec 355 reads it too)", () => {
    expect(owesFixWork(fixing())).toBe(true);
    expect(owesFixWork(fixing({ specChange: owed(false) }))).toBe(false);
    expect(owesFixWork(fixing({ track: "spec", pr: S, parkedPr: P }))).toBe(false);
  });

  it("a fix of the spec PR leaves the owed change alone", () => {
    const s = fixing({ track: "spec", pr: S, parkedPr: P, specChange: owed(false) });
    expect(transition(s, fixOk(NEW_HEAD)).state).toMatchObject({ stage: "verify", specChange: owed(false) });
    expect(run(s, conflict, { type: "conflict_gone" })).toMatchObject({ stage: "verify", specChange: owed(false) });
  });
});

describe("AC-7: a gap or a question on the way parks the PR again", () => {
  /** The spec stage's PR, merged: the plan runs on P again. */
  const throughMerge = (s: ChainState) => run({ ...s }, { type: "stage_ok", stage: "spec", result: revised, scope: { ok: true } }, { type: "checks", status: "green", sensitive: false, at: "2026-12-20T00:00:00Z" },
    review({ verdict: "approve", findings_on_pr: [], declined_to_judge: [] }), merged());
  const parked = (s: ChainState) => expect(s).toMatchObject({ stage: "spec", track: "spec", parkedPr: P, pr: null, specChange: { planned: false } });
  const answer = (s: ChainState) => run(s, { type: "stage_ok", stage: "question-check", result: { verdict: "send", reasoning: "r" } }, { type: "answered", answer: "yes", questionId: 5 });

  it("the plan's first spec gap", () => {
    const s = run(planning(), planOk(gap));
    parked(s);
    expect(s).toMatchObject({ specAnswers: 1, specMode: "answer" });
    expect(throughMerge(s)).toMatchObject({ stage: "plan", pr: P, parkedPr: null });
  });
  for (const q of [product, technical]) {
    it(`the answer to a ${q.kind} question of the plan, which holds no work`, () => {
      const asked = run(planning(), { type: "stage_ok", stage: "plan", result: { escalation: q } });
      expect(asked).toMatchObject({ stage: "question-check", pr: P, heldWork: [] });
      const s = answer(asked);
      parked(s);
      expect(throughMerge(s)).toMatchObject({ stage: "plan", pr: P, parkedPr: null });
    });
  }
  it("a capability answer resumes the plan with the PR bound", () => {
    const asked = run(planning(), { type: "stage_ok", stage: "plan", result: { escalation: capability } });
    expect(answer(asked)).toMatchObject({ stage: "plan", pr: P, parkedPr: null });
  });
  it("the answer to a product question of the fix, whose hold is carried", () => {
    const held = [{ branch: "issue-1", head: NEW_HEAD }];
    const s = answer(run(fixing(), { type: "stage_ok", stage: "fix", result: { escalation: product }, head: NEW_HEAD }));
    parked(s);
    expect(s.heldWork).toEqual(held);
    expect(throughMerge(s)).toMatchObject({ stage: "plan", pr: P, heldWork: held });
  });
});

describe("AC-8: where the route ends without finishing", () => {
  it("abandonment closes P bound or parked", () => {
    for (const [name, s] of [
      ["bound", fixing({ rescues: 1, replans: 1 })],
      ["parked", at("spec", { track: "spec", pr: null, parkedPr: P, specChange: owed(false), specRevisions: 1, specRescues: 2, attempt: 2 })],
    ] as const) {
      const r = transition(s, { type: "stage_failed", stage: s.stage as "fix" | "spec", reason: "boom" });
      expect(r.state, name).toMatchObject({ stage: "abandoned", specChange: null, parkedPr: null, pr: null });
      expect(r.actions.filter((a) => a.type === "close_pr"), name).toMatchObject([{ pr: 3, branch: "issue-1" }]);
    }
  });
  const split = { ok: false as const, gate: "spec-present" as const, reason: "a split", specDirReadme: true, designTouched: true, design: "docs/designs/x.md" };
  it("a split closes the parked PR before the issue", () => {
    const r = transition(specAtMerge(), merged(split));
    expect(r.actions.map((a) => a.type)).toEqual(["delete_branch", "close_pr", "close_issue", "label", "done"]);
    expect(r.actions[1]).toMatchObject({ pr: 3, branch: "issue-1", comment: expect.stringContaining("docs/designs/x.md") });
    expect(r.state).toMatchObject({ stage: "done", parkedPr: null, specChange: null });
  });
  it("a split with no parked PR is as before", () => {
    const r = transition(at("merge", { track: "spec", pr: S }), merged(split));
    expect(r.actions.map((a) => a.type)).toEqual(["delete_branch", "close_issue", "label", "done"]);
  });
});

describe("AC-9: the state survives a restart and a pause", () => {
  const reload = (s: ChainState) => normalizeChainState(JSON.parse(JSON.stringify(s)));
  it("at each stage of the route", () => {
    let s = reviewing();
    const events: ChainEvent[] = [
      review(withUnits), { type: "stage_ok", stage: "spec", result: revised, scope: { ok: true } }, { type: "checks", status: "green", sensitive: false, at: "2026-12-20T00:00:00Z" },
      review({ verdict: "approve", findings_on_pr: [], declined_to_judge: [] }), merged(), planOk(), fixOk(NEW_HEAD),
    ];
    for (const event of events) {
      const next = transition(reload(s), event);
      expect(next).toEqual(transition(s, event));
      s = next.state;
      expect(reload(s)).toEqual(s);
      expect(validate("claim", { issue: 1, state: s, worktree: "/w", started_at: "2026-12-20T00:00:00Z", last_activity_at: "2026-12-20T00:00:00Z", run_id: null }).ok, s.stage).toBe(true);
    }
    expect(s).toMatchObject({ stage: "verify", specChange: null });
  });
  it("a state written before this spec loads with no spec change, in a conversation's next state too", () => {
    const { specChange: _s, ...old } = planning();
    expect(reload(old as ChainState).specChange).toBeNull();
    const talking = { ...old, conversation: { asking: "plan", retried: false, next: old, actions: [] } };
    expect(reload(talking as unknown as ChainState).conversation!.next.specChange).toBeNull();
  });
  it("a PR parked for a product answer still returns to fix", () => {
    const s = specAtMerge({ specChange: null, answerQuestionIds: [5] });
    const r = transition(reload(s), merged());
    expect(r.state).toMatchObject({ stage: "fix", pr: P, parkedPr: null });
    expect(r.state.pendingFixInput).toContain("question #5");
  });
});
