import { describe, expect, it } from "vitest";
import { stackKeptCounts, wasStackedOnHead } from "../src/chain/own-patch.ts";
import { stackCheckLocal } from "../src/chain/merge-freshness.ts";
import { validate } from "../src/schema/validate.ts";
import { initialChainState, leavesStack, transition } from "../src/chain/machine.ts";
import type { ChainEvent, ChainState, Stack } from "../src/chain/types.ts";

const H = "h".repeat(40), BEFORE = "b".repeat(40), B = "c".repeat(40);
const stack: Stack = { pr: 9, base_pr: 8, base_issue: 3, before: BEFORE, head: H, base: B, main_sha: "m".repeat(40), since: "2026-12-26T00:00:00.000Z", patch_unchanged: true, judged_paths: null };
const NOW = new Date("2026-12-26T01:00:00.000Z");
const hold = (pr: number, head: string, since = "2026-12-26T00:30:00.000Z") => ({ pr, head, since });
const stacked = (over: Partial<ChainState> = {}): ChainState => ({ ...initialChainState(7), stage: "merge", pr: { number: 9, head_sha: H }, stack, mergeHold: hold(9, H), ...over });
const aheadClaim = (over: Partial<ChainState> = {}) => ({ issue: 3, state: { ...initialChainState(3), stage: "merge", pr: { number: 8, head_sha: B }, mergeHold: hold(8, B), ...over } as ChainState });
const kept = { pr: 9, head: BEFORE, approvals: null, mainUpdate: null, review_record: null, security_review_record: null };
const claimFile = (state: object) => ({ issue: 7, state, worktree: "/w", started_at: "2026-12-26T00:00:00.000Z", last_activity_at: "2026-12-26T00:00:00.000Z", run_id: null });

describe("what is kept beside a stack and the record that a head was stacked (spec 482 AC-1)", () => {
  it("counts stackKept only while stacked, for the stack's pull request and before", () => {
    expect(stackKeptCounts(stacked({ stackKept: kept }))).toBe(true);
    expect(stackKeptCounts(stacked({ stackKept: { ...kept, head: H } }))).toBe(false);
    expect(stackKeptCounts(stacked({ stackKept: { ...kept, pr: 10 } }))).toBe(false);
    expect(stackKeptCounts(stacked({ stackKept: null }))).toBe(false);
    expect(stackKeptCounts(stacked({ stackKept: kept, pr: { number: 9, head_sha: "x" } }))).toBe(false);
  });
  it("answers whether the state was stacked on the head it binds", () => {
    expect(wasStackedOnHead(stacked({ stackedOnce: { pr: 9, head: H } }))).toBe(true);
    expect(wasStackedOnHead(stacked({ stackedOnce: { pr: 10, head: H } }))).toBe(false);
    expect(wasStackedOnHead(stacked({ stackedOnce: { pr: 9, head: BEFORE } }))).toBe(false);
    expect(wasStackedOnHead(stacked())).toBe(false);
  });
  it("the schema accepts absent, null and full records and refuses a missing, extra or mistyped field", () => {
    const ok = (s: object) => validate("claim", claimFile(s)).ok;
    const base = { ...initialChainState(7) } as unknown as Record<string, unknown>;
    expect(ok(base)).toBe(true);
    expect(ok({ ...base, stackKept: null, stackedOnce: null })).toBe(true);
    expect(ok({ ...base, stackKept: kept, stackedOnce: { pr: 9, head: BEFORE } })).toBe(true);
    const { head: _h, ...noHead } = kept;
    expect(ok({ ...base, stackKept: noHead })).toBe(false);
    expect(ok({ ...base, stackKept: { ...kept, extra: 1 } })).toBe(false);
    expect(ok({ ...base, stackKept: { ...kept, pr: "9" } })).toBe(false);
    expect(ok({ ...base, stackedOnce: { pr: 9 } })).toBe(false);
    expect(ok({ ...base, stackedOnce: { pr: 9, head: "", } })).toBe(false);
    expect(ok({ ...base, stackedOnce: { pr: 9, head: H, extra: 1 } })).toBe(false);
  });
});

describe("the part of the check that needs no request (spec 482 AC-2)", () => {
  const local = (c: ReturnType<typeof stacked>, ahead: ReturnType<typeof aheadClaim> | null) => stackCheckLocal({ issue: 7, state: c }, ahead, NOW);
  it("a claim ahead that binds B with a hold in force settles it", () => {
    expect(local(stacked(), aheadClaim())).toEqual({ aheadSettled: true, own: null });
  });
  it("a claim ahead in fix, on another head, past the bound, or none leaves the read to GitHub", () => {
    expect(local(stacked(), aheadClaim({ stage: "fix" })).aheadSettled).toBe(false);
    expect(local(stacked(), aheadClaim({ pr: { number: 8, head_sha: "z" } })).aheadSettled).toBe(false);
    expect(local(stacked(), aheadClaim({ mergeHold: hold(8, B, "2026-12-25T20:00:00.000Z") })).aheadSettled).toBe(false);
    expect(local(stacked(), null).aheadSettled).toBe(false);
  });
  it("the claim's own hold past the bound is bound and an absent or foreign one is left", () => {
    expect(local(stacked({ mergeHold: hold(9, H, "2026-12-25T20:00:00.000Z") }), aheadClaim()).own).toBe("bound");
    expect(local(stacked({ mergeHold: null }), aheadClaim()).own).toBe("left");
    expect(local(stacked({ mergeHold: hold(9, BEFORE) }), aheadClaim()).own).toBe("left");
  });
});

const approvals = { pr: 9, head_sha: BEFORE, normal: true, security: false };
const keptFull = { ...kept, approvals, review_record: { pr: 9, head_sha: BEFORE, profile: "normal", run_id: "r", verdict: "approve" as const, findings_on_pr: [], criteria: [] } };
const FORBIDDEN = ["fix", "plan", "implement", "spec", "design", "question-check", "paused", "blocked"];

describe("the machine undoes a stack (spec 482 AC-4, AC-5, AC-8)", () => {
  const undo = (st: ChainState, over: object = {}) => transition(st, { type: "stack_undone", reason: "ahead", firstParent: true, ...over } as never);
  it("returns to merge on before with the kept approvals, queue and the record of a stacked head", () => {
    const queued = { pr: 9, at: "2026-12-26T00:10:00.000Z" };
    const r = undo(stacked({ stackKept: keptFull, mergeQueued: queued, fixes: 2, boardRequest: null }));
    expect(r.state).toMatchObject({ stage: "merge", pr: { number: 9, head_sha: BEFORE }, stack: null, stackKept: null, mergeHold: null, mergeQueued: queued, stackedOnce: { pr: 9, head: BEFORE }, approvals, mainUpdate: null, fixes: 2, resumeStage: null, postponedUntil: null });
    expect(r.state.history.join("\n")).toContain("stack undone (ahead)");
    expect(r.actions.map((a) => a.type)).not.toContain("run_stage");
  });
  it("goes to verify without approvals when they cannot be shown for before", () => {
    const cases: ChainState[] = [
      stacked(),
      stacked({ stackKept: { ...keptFull, head: H } }),
      stacked({ stackKept: { ...keptFull, approvals: { ...approvals, security: false } }, sensitive: true }),
      stacked({ stackKept: { ...keptFull, approvals: { ...approvals, head_sha: H } } }),
    ];
    for (const st of cases) expect(undo(st).state).toMatchObject({ stage: "verify", attempt: 1, approvals: null, mainUpdate: null, stack: null, pr: { head_sha: BEFORE } });
    expect(undo(stacked({ stackKept: keptFull }), { firstParent: false }).state).toMatchObject({ stage: "verify", approvals: null });
  });
  it("is invalid for a state that is not stacked or not on the path", () => {
    expect(() => undo(stacked({ stack: null }))).toThrow(/invalid event/);
    expect(() => undo(stacked({ stage: "fix" }))).toThrow(/invalid event/);
  });
  it("a leaving event undoes the stack, is not applied, and starts no fix", () => {
    const events: [string, ChainEvent][] = [
      ["verify", { type: "checks", status: "failed", log: "test\nFAIL x", sensitive: false, at: "2026-12-26T01:00:00.000Z", failed: ["test"] }],
      ["verify", { type: "verify_scope_failed", scope: { ok: false, violations: ["x: outside plan file scope"] } }],
      ["verify", { type: "head_moved", head_sha: "e".repeat(40) }],
      ["review", { type: "stage_ok", stage: "review", security: false, result: { verdict: "changes_requested", findings_on_pr: [{ what: "bad", where: "a", why: "b", severity: "high" }], declined_to_judge: [] } as never }],
      ["merge", { type: "merge_result", status: "not_mergeable", detail: "refused" }],
    ];
    for (const [stage, ev] of events) {
      const st = stacked({ stage: stage as never, stackKept: keptFull, ...(ev.type === "checks" ? { checkReruns: { head: H, checks: ["test"] } } : {}) });
      expect([ev.type, leavesStack(st, ev)]).toEqual([ev.type, true]);
      const r = transition(st, ev);
      expect(r.state.stack).toBeNull();
      expect(FORBIDDEN).not.toContain(r.state.stage);
      expect(r.state.pendingFixInput ?? null).toBeNull();
      expect(r.state.history.join("\n")).toContain("stack undone (left)");
      expect(r.actions.some((a) => a.type === "run_stage")).toBe(false);
    }
  });
  it("transitions that keep the hold keep the stack", () => {
    const st = stacked({ stage: "review", stackKept: keptFull });
    const ok: ChainEvent = { type: "stage_ok", stage: "review", security: false, result: { verdict: "approve", findings_on_pr: [], declined_to_judge: [] } as never };
    expect(leavesStack(st, ok)).toBe(false);
    expect(leavesStack(st, { type: "stage_failed", stage: "review", reason: "boom" })).toBe(false);
    expect(leavesStack(st, { type: "stage_failed", stage: "review", reason: "429", postpone: true })).toBe(false);
  });
  it("a release is applied to the restored state", () => {
    const r = transition(stacked({ stackKept: keptFull }), { type: "liveness_expired" });
    expect(r.state.stage).toBe("released");
    expect(r.state.pr?.head_sha).toBe(BEFORE);
    expect(r.state.stack).toBeNull();
  });
  it("stackedOnce is kept with the head and removed by another head", () => {
    const st = undo(stacked({ stackKept: keptFull })).state;
    expect(st.stackedOnce).toEqual({ pr: 9, head: BEFORE });
    expect(transition(st, { type: "head_moved", head_sha: "e".repeat(40) }).state.stackedOnce ?? null).toBeNull();
    const up = transition(st, { type: "main_update", before: BEFORE, after: "f".repeat(40), base: "a".repeat(40), main_sha: "a".repeat(40), patch_unchanged: true, at: "2026-12-26T02:00:00.000Z" });
    expect(up.state.stackedOnce ?? null).toBeNull();
  });
});

describe("the runner ends a run at the caller's request (spec 482 AC-6)", () => {
  it("signals the process group it started and reports the stop", async () => {
    const { spawnBounded, isProcessGroupAlive } = await import("../src/runner/process.ts");
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), 200);
    const r = await spawnBounded({ argv: [process.execPath, "-e", "setInterval(()=>{},1000)"], env: {}, cwd: process.cwd(), timeoutMs: 60_000, graceMs: 500, onStdoutChunk: () => {}, stop: ac.signal });
    clearTimeout(t);
    expect(r).toMatchObject({ stoppedByCaller: true, killedByEvent: false, timedOut: false });
    expect(isProcessGroupAlive(r.pgid)).toBe(false);
  });
});

describe("a stacked head never leaves the path except through the undo (spec 482 AC-4)", () => {
  const AT = "2026-12-26T01:00:00.000Z";
  const approveR = { verdict: "approve", findings_on_pr: [], declined_to_judge: [] } as never;
  const changesR = { verdict: "changes_requested", findings_on_pr: [{ what: "bad", where: "a", why: "b", severity: "high" }], declined_to_judge: [] } as never;
  const q = { kind: "technical", question: "Q?", options: [{ label: "a", cost: "c" }], recommendation: "a" } as never;
  const events: ChainEvent[] = [
    { type: "start" },
    { type: "stage_ok", stage: "review", security: false, result: approveR },
    { type: "stage_ok", stage: "review", security: true, result: approveR },
    { type: "stage_ok", stage: "review", security: false, result: changesR },
    { type: "stage_ok", stage: "review", security: true, result: changesR },
    { type: "stage_ok", stage: "review", security: false, result: { ...(approveR as object), verdict: "escalate", escalation: q } as never },
    { type: "stage_failed", stage: "review", reason: "boom" },
    { type: "stage_failed", stage: "review", reason: "429", postpone: true },
    { type: "stage_failed", stage: "review", reason: "stage timeout", timeout: true },
    { type: "checks", status: "green", sensitive: false, at: AT },
    { type: "checks", status: "failed", log: "FAIL", sensitive: false, at: AT, failed: ["test"] },
    { type: "checks", status: "pending", sensitive: false, at: AT, pending: ["ci/test"] },
    { type: "checks", status: "pending", sensitive: false, at: AT, pending: ["ci/test"], conflicts: true },
    { type: "main_update", before: H, after: "c".repeat(40), base: "a".repeat(40), main_sha: "d".repeat(40), patch_unchanged: true, at: AT },
    { type: "verify_scope_failed", scope: { ok: false, violations: ["outside.ts"] } },
    { type: "merge_result", status: "merged" },
    { type: "merge_result", status: "not_mergeable", detail: "conflict" },
    { type: "head_moved", head_sha: "e".repeat(40) },
    { type: "refusal_rebased", before: H, after: H, main_sha: "m", at: AT },
    { type: "refusal_poll", head_sha: H, main_sha: "m", mergeable_state: "dirty", merged: false, at: AT },
    { type: "readiness_failed", repository: "o/r", pr: 9, operation: "markPullRequestReadyForReview", failure: "denied" },
    { type: "draft_cleared" },
    { type: "rebase_conflict", detail: "CONFLICT a.ts" },
    { type: "unblocked", main_sha: "9".repeat(40) },
    { type: "liveness_expired" },
    { type: "chain_error", error: "boom" },
  ];
  const states: ChainState[] = [
    ...(["verify", "review", "merge"] as const).flatMap((stage) => [stacked({ stage }), stacked({ stage, sensitive: true, stackKept: keptFull }), stacked({ stage, chainErrors: 99, fixes: 4, attempt: 3 })]),
    stacked({ stage: "waiting", resumeStage: "review", postponedUntil: "2026-12-26T05:00:00.000Z" }),
  ];
  it("no event gives a state that binds H in a stage that is not on the path, or an action that fixes, rebases or asks", () => {
    let n = 0;
    for (const st of states) for (const ev of events) {
      let r;
      try { r = transition(st, ev); } catch { continue; }
      n++;
      const label = `${st.stage} ${ev.type}`;
      if (r.state.pr?.head_sha === H) expect([label, FORBIDDEN.includes(r.state.stage)]).toEqual([label, false]);
      if (r.state.stack && r.state.stage !== "done") expect([label, r.state.mergeHold?.head === H]).toEqual([label, true]);
      expect([label, r.actions.some((a) => a.type === "rebase_push" || a.type === "pause" || a.type === "block" || (a.type === "run_stage" && a.stage !== "review"))]).toEqual([label, false]);
    }
    expect(n).toBeGreaterThan(50);
  });
  it("the leaving cases give the undone state and a history line, the kept transitions keep the stack", () => {
    const st = (stage: ChainState["stage"], over: Partial<ChainState> = {}) => stacked({ stage, stackKept: keptFull, ...over });
    const leaving: [ChainState["stage"], ChainEvent][] = [
      ["review", { type: "stage_ok", stage: "review", security: true, result: changesR }],
      ["review", { type: "stage_ok", stage: "review", security: false, result: { ...(approveR as object), verdict: "escalate", escalation: q } as never }],
      ["verify", { type: "rebase_conflict", detail: "CONFLICT" }],
      ["verify", { type: "unblocked", main_sha: "9".repeat(40) }],
      ["merge", { type: "merge_result", status: "not_mergeable", detail: "mergeable: false" }],
    ];
    for (const [stage, ev] of leaving) {
      const s = st(stage);
      if (!leavesStack(s, ev)) continue;
      const r = transition(s, ev);
      expect(r.state.stack).toBeNull();
      expect(FORBIDDEN).not.toContain(r.state.stage);
      expect(r.state.history.join("\n")).toContain("stack undone");
    }
    expect(leavesStack(st("review", { sensitive: true }), { type: "stage_ok", stage: "review", security: true, result: changesR })).toBe(true);
    expect(leavesStack(st("merge"), { type: "merge_result", status: "not_mergeable", detail: "mergeable: false" })).toBe(true);
    expect(leavesStack(st("verify"), { type: "rebase_conflict", detail: "CONFLICT" })).toBe(true);
    // pending verify, a board wait's pending checks, the security pass after an approval
    expect(leavesStack(st("verify"), { type: "checks", status: "pending", sensitive: false, at: AT, pending: ["ci/test"] })).toBe(false);
    expect(leavesStack(st("verify"), { type: "board", action: "wait", wait: { entries: [] } as never, sensitive: false, at: AT })).toBe(false);
    const sec = st("review", { sensitive: true });
    const ok = transition(sec, { type: "stage_ok", stage: "review", security: false, result: approveR });
    expect(ok.state.stack).toBeTruthy();
    expect(ok.actions.find((a) => a.type === "run_stage")).toMatchObject({ profile: "security" });
  });
  it("a refused merge on the undone head keeps the record that it was stacked", () => {
    const undone = transition(stacked({ stackKept: keptFull }), { type: "stack_undone", reason: "ahead", firstParent: true }).state;
    const r = transition(undone, { type: "merge_result", status: "not_mergeable", detail: "refused" }).state;
    expect(r.pr?.head_sha).toBe(BEFORE);
    expect(wasStackedOnHead(r)).toBe(true);
  });
});
