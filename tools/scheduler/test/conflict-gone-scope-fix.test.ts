// Spec 521: a conflict that is gone runs the scope fix it displaced.
import { describe, expect, it } from "vitest";
import { initialChainState, MAX_RESCUES, normalizeChainState, owesFixWork, transition } from "../src/chain/machine.ts";
import type { ChainEvent, ChainState } from "../src/chain/types.ts";
import type { DesignResult, ImplementResult, PlanResult, Question, SpecResult } from "../src/types.ts";
import { validate } from "../src/schema/validate.ts";

const H = "b".repeat(40);
const H2 = "c".repeat(40);
const plan: PlanResult = { verdict: "ready", domain: "backend", tasks: [{ id: "T1", description: "d", files: ["a.ts"] }] };
const impl: ImplementResult = { pr_number: 3, head_sha: H, tasks_done: ["T1"] };
const bad = { ok: false as const, violations: ["web/x.ts: outside plan file scope"] };
const S = "Diff touches files outside the plan's file scope:\n- web/x.ts: outside plan file scope";
const GONE = `The rebase conflict is gone: origin/main no longer conflicts with head ${H}. Do the work below; there is no conflict to resolve.`;
const D = "d".repeat(40);
const specS = "Diff touches files outside the spec PR's scope:\n- web/x.ts: outside plan file scope";
const designS = "Diff touches files outside the design PR's scope:\n- web/x.ts: outside plan file scope";
const specRevised: SpecResult = { verdict: "revised", spec_path: "specs/010-x/spec.md", pr_number: 8, head_sha: D };
const designed: DesignResult = { verdict: "designed", spec_path: "specs/010-x/spec.md", pr_number: 9, head_sha: D, screens: [{ name: "home", stories: ["home--default"], renders: ["a.png", "a.mobile.png", "a.tablet.png"] }] };
const q: Question = { kind: "technical", question: "Which cache?", options: [{ label: "lru", cost: "memory" }, { label: "none", cost: "latency" }], recommendation: "lru" };
const at = (stage: ChainState["stage"], over: Partial<ChainState> = {}): ChainState => ({ ...initialChainState(1), stage, ...over });
const implOk = (scope: { ok: true } | typeof bad): ChainEvent => ({ type: "stage_ok", stage: "implement", result: impl, scope });
const fixOk = (sha: string, scope: { ok: true } | typeof bad): ChainEvent => ({ type: "stage_ok", stage: "fix", result: { head_sha: sha, addressed: [0] }, scope });
const pr = () => ({ number: 3, head_sha: H });
const owed = (over: Partial<ChainState> = {}) => at("fix", { plan, pr: { number: 3, head_sha: H }, scopeViolations: 1, scopeFixOwed: S, pendingFixInput: S, ...over });
const conflicted = () => transition(owed(), { type: "rebase_conflict", detail: "CONFLICT a.ts" }).state;

describe("spec 521: the owed scope fix is recorded (AC-1)", () => {
  it("records it on a first violation and on a second one", () => {
    const r = transition(at("implement", { plan }), implOk(bad));
    expect(r.state).toMatchObject({ stage: "fix", scopeViolations: 1, scopeFixOwed: S, pr: { head_sha: H } });
    const r2 = transition(r.state, fixOk(H2, { ok: false, violations: ["web/y.ts: outside plan file scope"] }));
    expect(r2.state.scopeFixOwed).toBe("Diff touches files outside the plan's file scope:\n- web/y.ts: outside plan file scope");
  });
  it("records the description text after the scope text", () => {
    const r = transition(owed({ scopeViolations: 0, scopeFixOwed: null }), { ...fixOk(H2, bad), body: { ok: false, reason: "no Closes line" } } as ChainEvent);
    expect(r.state.scopeFixOwed).toMatch(new RegExp(`^${S.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\n\\n`));
  });
  it("records it on a spec stage's and a design stage's violation", () => {
    const s = transition(at("spec", { track: "spec", specMode: "write" }), { type: "stage_ok", stage: "spec", result: specRevised, scope: bad } as ChainEvent);
    expect(s.state).toMatchObject({ stage: "fix", scopeViolations: 1, scopeFixOwed: specS });
    const d = transition(at("design", { track: "design" }), { type: "stage_ok", stage: "design", result: designed, scope: bad, head: D } as ChainEvent);
    expect(d.state).toMatchObject({ stage: "fix", scopeViolations: 1, scopeFixOwed: designS });
  });
  it("records it on a verify_scope_failed", () => {
    const r = transition(at("verify", { plan, pr: { number: 3, head_sha: H } }), { type: "verify_scope_failed", scope: bad } as ChainEvent);
    expect(r.state).toMatchObject({ stage: "fix", scopeFixOwed: S });
  });
});

describe("spec 521: it stays owed until a judged head passes (AC-2)", () => {
  it("survives a conflict, a failed run and a rescue-free retry", () => {
    const c = conflicted();
    expect(c.scopeFixOwed).toBe(S);
    expect(c.pendingFixInput).not.toBe(S);
    const failed = transition(c, { type: "stage_failed", stage: "fix", reason: "boom" } as ChainEvent);
    expect(failed.state.scopeFixOwed).toBe(S);
  });
  it("clears on a passing scope result", () => {
    expect(transition(owed(), fixOk(H2, { ok: true })).state.scopeFixOwed ?? null).toBeNull();
    const spec = transition(at("spec", { track: "spec", specMode: "revise", scopeFixOwed: S }), { type: "stage_ok", stage: "spec", result: specRevised, scope: { ok: true } } as ChainEvent);
    expect(spec.state.scopeFixOwed ?? null).toBeNull();
    const design = transition(at("design", { track: "design", scopeFixOwed: S }), { type: "stage_ok", stage: "design", result: designed, scope: { ok: true }, head: D } as ChainEvent);
    expect(design.state.scopeFixOwed ?? null).toBeNull();
  });
  it("clears on a replan", () => {
    const r = transition(owed({ rescues: MAX_RESCUES, rescueRun: true, replans: 0 }), { type: "stage_failed", stage: "fix", reason: "boom" } as ChainEvent);
    expect(r.state).toMatchObject({ stage: "plan", replans: 1, scopeViolations: 0 });
    expect(r.state.scopeFixOwed ?? null).toBeNull();
  });
  it("clears when a new spec or design PR is opened", () => {
    const spec = transition(at("spec", { track: "spec", specMode: "revise", scopeViolations: 1, scopeFixOwed: S }), { type: "stage_ok", stage: "spec", result: specRevised, scope: { ok: true } } as ChainEvent);
    expect(spec.state).toMatchObject({ stage: "verify", scopeViolations: 0, pr: { number: 8, head_sha: D } });
    expect(spec.state.scopeFixOwed ?? null).toBeNull();
    const design = transition(at("design", { track: "design", scopeViolations: 1, scopeFixOwed: S }), { type: "stage_ok", stage: "design", result: designed, scope: { ok: true }, head: D } as ChainEvent);
    expect(design.state).toMatchObject({ stage: "verify", scopeViolations: 0, pr: { number: 9, head_sha: D } });
    expect(design.state.scopeFixOwed ?? null).toBeNull();
  });
  it("clears when the spec stage puts the issue on the correction track (FRESH)", () => {
    const r = transition(at("spec", { track: "spec", specMode: "write", scopeViolations: 1, scopeFixOwed: S }), { type: "stage_ok", stage: "spec", result: { verdict: "correction", spec_path: "specs/010-x/spec.md" } } as ChainEvent);
    expect(r.state).toMatchObject({ stage: "plan", scopeViolations: 0 });
    expect(r.state.scopeFixOwed ?? null).toBeNull();
  });
  it("clears on a design-to-spec revision", () => {
    const r = transition(at("design", { track: "design", attempt: 2, rescues: MAX_RESCUES, scopeViolations: 1, scopeFixOwed: S }), { type: "stage_failed", stage: "design", reason: "boom" } as ChainEvent);
    expect(r.state.stage).toBe("spec");
    expect(r.state.scopeFixOwed ?? null).toBeNull();
    expect(r.state.scopeViolations).toBe(0);
  });
  it("clears when a spec or design PR merges (FRESH)", () => {
    for (const track of ["spec", "design"] as const) {
      const r = transition(at("merge", { track, pr: pr(), scopeViolations: 1, scopeFixOwed: S }), { type: "merge_result", status: "merged", specGate: { ok: true } } as ChainEvent);
      expect(r.state.scopeViolations).toBe(0);
      expect(r.state.scopeFixOwed ?? null).toBeNull();
    }
  });
  it("is kept through a postponement and the run after it", () => {
    const w = transition(owed(), { type: "stage_failed", stage: "fix", reason: "429", postpone: true } as ChainEvent);
    expect(w.state).toMatchObject({ stage: "waiting", scopeFixOwed: S });
    const back = transition(w.state, { type: "start" });
    expect(back.state).toMatchObject({ stage: "fix", scopeFixOwed: S });
  });
  it("is kept through a rescue and an escalation", () => {
    const rescued = transition(owed({ rescueRun: false }), { type: "stage_failed", stage: "fix", reason: "boom" } as ChainEvent);
    expect(rescued.state).toMatchObject({ stage: "fix", rescueRun: true, scopeFixOwed: S });
    const bound = transition(owed({ fixes: 99 }), { type: "stage_failed", stage: "fix", reason: "boom" } as ChainEvent);
    expect(bound.state).toMatchObject({ stage: "fix", rescues: 1, rescueRun: true, scopeViolations: 1, scopeFixOwed: S });
  });
  it("is kept through a question", () => {
    const r = transition(owed(), { type: "stage_ok", stage: "fix", result: { escalation: q }, head: D } as ChainEvent);
    expect(r.state).toMatchObject({ stage: "question-check", scopeFixOwed: S });
  });
});

describe("spec 521: it is owed work (AC-3, AC-8)", () => {
  it.each([[undefined, false], [null, false], ["", false], [S, true]])("scopeFixOwed %j -> %s", (v, want) => {
    expect(owesFixWork(at("fix", { scopeFixOwed: v as never }))).toBe(want);
  });
  it("validates in a claim, and a claim without it loads unchanged", () => {
    const wrap = (state: unknown) => ({ issue: 1, state, worktree: "/w", started_at: "2026-12-20T00:00:00Z", last_activity_at: "2026-12-20T00:00:00Z", run_id: null });
    expect(validate("claim", wrap(at("fix", { scopeFixOwed: S }))).ok).toBe(true);
    expect(validate("claim", wrap(at("fix", { scopeFixOwed: null }))).ok).toBe(true);
    expect(validate("claim", wrap(at("fix"))).ok).toBe(true);
    expect(validate("claim", wrap(at("fix", { scopeFixOwed: 3 as never }))).ok).toBe(false);
    expect(owesFixWork(normalizeChainState(at("fix") as never))).toBe(false);
  });
});

describe("spec 521: a conflict that is gone runs the scope fix (AC-4 to AC-6)", () => {
  it("runs the fix with the gone text, a blank line and the scope text", () => {
    const s = { ...conflicted(), pendingFixInput: "conflict text" };
    const r = transition(s, { type: "conflict_gone" });
    expect(r.state).toMatchObject({ stage: "fix", conflictPending: false, conflictRounds: s.conflictRounds + 1, fixes: s.fixes, scopeViolations: 1, conflictRound: true, pendingFixInput: `${GONE}\n\n${S}` });
    expect(r.actions).toEqual([{ type: "run_stage", stage: "fix", attempt: s.attempt, fixInput: `${GONE}\n\n${S}` }]);
  });
  it("keeps today's text for other owed work and appends the scope text to both", () => {
    const other = { ...conflicted(), scopeFixOwed: null, answer: "Question #3: yes" };
    const r = transition(other, { type: "conflict_gone" });
    expect(r.actions).toEqual([{ type: "run_stage", stage: "fix", attempt: other.attempt, fixInput: GONE }]);
    const both = transition({ ...other, scopeFixOwed: S }, { type: "conflict_gone" });
    expect(both.state.pendingFixInput).toBe(`${GONE}\n\n${S}`);
  });
  it("judges the fix result as any fix's: ok goes to verify clearing the debt, a violation escalates", () => {
    const run = transition(conflicted(), { type: "conflict_gone" }).state;
    const ok = transition(run, fixOk(H2, { ok: true }));
    expect(ok.state.stage).toBe("verify");
    expect(ok.state.scopeFixOwed ?? null).toBeNull();
    expect(ok.state.fixes).toBe(run.fixes);
    const again = transition(run, fixOk(H2, bad));
    expect(again.state).toMatchObject({ stage: "fix", rescues: 1, rescueRun: true });
    expect(again.state.scopeFixOwed).toContain("web/x.ts");
  });
  it("a failed fix after a recorded rebase keeps it owed (AC-6)", () => {
    const failed = transition({ ...owed(), pr: { number: 3, head_sha: H2 } }, { type: "stage_failed", stage: "fix", reason: "boom" } as ChainEvent).state;
    const c = transition(failed, { type: "rebase_conflict", detail: "CONFLICT a.ts" }).state;
    const r = transition(c, { type: "conflict_gone" });
    expect(r.state.stage).toBe("fix");
    expect(r.state.pendingFixInput?.endsWith(S)).toBe(true);
  });
});
