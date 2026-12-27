// Spec 521: a conflict that is gone runs the scope fix it displaced.
import { describe, expect, it } from "vitest";
import { initialChainState, normalizeChainState, owesFixWork, transition } from "../src/chain/machine.ts";
import type { ChainEvent, ChainState } from "../src/chain/types.ts";
import type { ImplementResult, PlanResult } from "../src/types.ts";
import { validate } from "../src/schema/validate.ts";

const H = "b".repeat(40);
const H2 = "c".repeat(40);
const plan: PlanResult = { verdict: "ready", domain: "backend", tasks: [{ id: "T1", description: "d", files: ["a.ts"] }] };
const impl: ImplementResult = { pr_number: 3, head_sha: H, tasks_done: ["T1"] };
const bad = { ok: false as const, violations: ["web/x.ts: outside plan file scope"] };
const S = "Diff touches files outside the plan's file scope:\n- web/x.ts: outside plan file scope";
const GONE = `The rebase conflict is gone: origin/main no longer conflicts with head ${H}. Do the work below; there is no conflict to resolve.`;
const at = (stage: ChainState["stage"], over: Partial<ChainState> = {}): ChainState => ({ ...initialChainState(1), stage, ...over });
const implOk = (scope: { ok: true } | typeof bad): ChainEvent => ({ type: "stage_ok", stage: "implement", result: impl, scope });
const fixOk = (sha: string, scope: { ok: true } | typeof bad): ChainEvent => ({ type: "stage_ok", stage: "fix", result: { head_sha: sha, addressed: [0] }, scope });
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
  it("clears on a passing scope result and on a counter reset", () => {
    expect(transition(owed(), fixOk(H2, { ok: true })).state.scopeFixOwed ?? null).toBeNull();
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
