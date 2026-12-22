import { describe, expect, it } from "vitest";
import { initialChainState } from "../src/chain/machine.ts";
import type { ChainState } from "../src/chain/types.ts";
import { estimateReservation, remainingInvocations } from "../src/quota/pipeline-reservation.ts";

const F = "claude-fable-5-2";
const S = "claude-sonnet-5-5";
const defs = {
  spec: { model: F, harness: "claude" as const }, design: { model: "claude-opus-5-5", harness: "claude" as const }, plan: { model: F, harness: "claude" as const },
  implement: { model: S, harness: "claude" as const }, review: { model: F, harness: "claude" as const }, fix: { model: S, harness: "claude" as const },
  "question-check": { model: "openai/gpt", harness: "pi" as const },
};
const st = (patch: Partial<ChainState>): ChainState => ({ ...initialChainState(7), ...patch });
const names = (s: ChainState, opts = {}) => remainingInvocations(s, defs, opts).map((i) => (i.pass ? `${i.stage}:${i.pass}` : i.stage));
const ISSUE_PR = ["plan", "implement", "review:normal", "review:security"];

describe("remainingInvocations (spec 370 AC-4)", () => {
  it("a spec-track stopper owes its spec work and reviews, then plan, implement and the issue PR's reviews", () => {
    expect(names(st({ track: "spec", stage: "spec" }))).toEqual(["spec", "review:normal", "review:security", ...ISSUE_PR]);
    // In the security pass of a sensitive spec PR the normal review is done.
    const pr = { number: 3, head_sha: "a".repeat(40) };
    expect(names(st({ track: "spec", stage: "review", pr, sensitive: true, securityPass: true }))).toEqual(["review:security", ...ISSUE_PR]);
    expect(names(st({ track: "spec", stage: "review", pr, sensitive: false }))).toEqual(["review:normal", ...ISSUE_PR]);
    // A pass already approved for this head is not reserved again; another head's approval does not count.
    expect(names(st({ track: "spec", stage: "verify", pr, sensitive: true, approvals: { pr: 3, head_sha: pr.head_sha, normal: true, security: false } }))).toEqual(["review:security", ...ISSUE_PR]);
    expect(names(st({ track: "spec", stage: "verify", pr, sensitive: true, approvals: { pr: 3, head_sha: "b".repeat(40), normal: true, security: true } }))).toEqual(["review:normal", "review:security", ...ISSUE_PR]);
  });
  it("the issue track owes only what is left; the unknown implementation diff keeps its security pass", () => {
    expect(names(st({ stage: "plan" }))).toEqual(ISSUE_PR);
    expect(names(st({ stage: "implement" }))).toEqual(ISSUE_PR.slice(1));
    expect(names(st({ stage: "waiting", resumeStage: "implement" }))).toEqual(ISSUE_PR.slice(1));
    const pr = { number: 4, head_sha: "c".repeat(40) };
    expect(names(st({ stage: "review", pr, sensitive: false }))).toEqual(["review:normal"]);
    expect(names(st({ stage: "review", pr, sensitive: true }))).toEqual(["review:normal", "review:security"]);
    // An owed fix is included; no later fix, rescue or re-review is invented.
    expect(names(st({ stage: "fix", pr, sensitive: true }))).toEqual(["fix", "review:normal", "review:security"]);
    // Verify and merge launch no agent; a paused or ended chain owes nothing.
    expect(names(st({ stage: "merge", pr }))).toEqual([]);
    expect(names(st({ stage: "paused" }))).toEqual([]);
    expect(names(st({ stage: "done" }))).toEqual([]);
  });
  it("a kept successful run awaiting its result owes no second run", () => {
    expect(names(st({ stage: "implement" }), { kept: true })).toEqual(ISSUE_PR.slice(2));
    const pr = { number: 4, head_sha: "c".repeat(40) };
    expect(names(st({ stage: "review", pr, sensitive: true }), { kept: true })).toEqual(["review:security"]);
  });
  it("the current run keeps a resumed session's model and a rescue's model", () => {
    const resumed = remainingInvocations(st({ stage: "implement", resumeSession: { harness: "claude", model: "claude-opus-5-5", session_id: "s", worktree: "/w" } }), defs);
    expect(resumed.map((i) => i.model)).toEqual(["claude-opus-5-5", F, F]);
    expect(remainingInvocations(st({ stage: "fix", rescueRun: true, pr: { number: 1, head_sha: "d".repeat(40) } }), defs, { rescueModel: F })[0]).toMatchObject({ stage: "fix", model: F, harness: "claude" });
  });
});

describe("estimateReservation (spec 370 AC-4, AC-5)", () => {
  const inv = (stage: "review" | "plan" | "implement" | "question-check", model = F, harness = "claude", pass?: "normal" | "security") => ({ stage, model, harness, ...(pass ? { pass } : {}) });
  it("takes the highest kept cost per stage and model, counts both reviews, names unknowns and skips non-Claude runs", () => {
    const costs = { [`review|${F}`]: [3, 5, 4], [`implement|${S}`]: [2] };
    const r = estimateReservation(costs, {}, [{ issue: 7, invocations: [inv("plan"), inv("implement", S), inv("review", F, "claude", "normal"), inv("review", F, "claude", "security"), inv("question-check", "openai/gpt", "pi")] }]);
    expect(r.total).toBe(12);
    expect(r.byModel).toEqual({ [S]: 2, [F]: 10 });
    expect(r.unknown).toEqual([{ issue: 7, stage: "plan", model: F }]);
    expect(r.known.map((k) => [k.stage, k.pass, k.usd])).toEqual([["implement", undefined, 2], ["review", "normal", 5], ["review", "security", 5]]);
  });
  it("removes exactly the stopper's invocation in flight, not a later review with the same key, nor another stopper's", () => {
    const costs = { [`review|${F}`]: [5] };
    const two = [inv("review", F, "claude", "normal"), inv("review", F, "claude", "security")];
    const r = estimateReservation(costs, { "issue:7|review": {} }, [{ issue: 7, invocations: two }, { issue: 8, invocations: two }]);
    expect(r.known.map((k) => [k.issue, k.pass])).toEqual([[7, "security"], [8, "normal"], [8, "security"]]);
    expect(r.total).toBe(15);
  });
});
