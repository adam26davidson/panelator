import { describe, expect, it } from "vitest";
import { initialChainState } from "../src/chain/machine.ts";
import { effectiveState, remainingInvocations, reservationFor, type Route } from "../src/quota/pipeline-reservation.ts";

const def = (name: string, model = "claude-opus-5-5", extra = {}) => ({ name, kind: "agent", harness: "claude", model, tier: "strong", ...extra }) as never;
const stages = Object.fromEntries(["spec", "design", "plan", "implement", "review", "fix", "question-check", "no-change-check"].map((n) => [n, def(n)])) as never;
const same: Route = (r) => ({ model: r.model, harness: r.harness });
const st = (patch: Record<string, unknown> = {}, specProblem: string | null = null, designProblem: string | null = null) => ({ ...initialChainState(884, specProblem, null, designProblem), ...patch }) as never;
const list = (state: never, running = false, route: Route = same) =>
  remainingInvocations({ state, running, stages, rescueModel: "claude-fable-5-2", route }).map((i) => (i.pass ? `${i.stage}:${i.pass}` : i.stage));

describe("remainingInvocations (spec 370 AC-4)", () => {
  it("counts a claimed chain with a missing spec from the spec stage (the #884 case)", () => {
    expect(list(st({ stage: "claimed" }, "missing"))).toEqual(["spec", "review:normal", "review:security", "plan", "implement", "review:normal", "review:security"]);
  });
  it("starts a claimed design problem at design, or at spec in record mode with a pending answer", () => {
    expect(list(st({ stage: "claimed" }, null, "ui"))).toEqual(["design", "review:normal", "review:security", "plan", "implement", "review:normal", "review:security"]);
    expect(list(st({ stage: "claimed", pendingAnswer: {} }, null, "ui"))).toEqual(["spec", "review:normal", "review:security", "design", "review:normal", "review:security", "plan", "implement", "review:normal", "review:security"]);
  });
  it("routes a claimed chain with only a pending answer through spec record, otherwise plan", () => {
    expect(list(st({ stage: "claimed", pendingAnswer: {} }))[0]).toBe("spec");
    expect(list(st({ stage: "claimed" }))).toEqual(["plan", "implement", "review:normal", "review:security"]);
  });
  it("counts later stages from the current one", () => {
    expect(list(st({ stage: "plan" }))).toEqual(["plan", "implement", "review:normal", "review:security"]);
    expect(list(st({ stage: "implement" }))).toEqual(["implement", "review:normal", "review:security"]);
  });
  it("owes only the security pass in a security round, and drops a pass already approved for this head", () => {
    const pr = { number: 5, head_sha: "h" };
    expect(list(st({ stage: "review", track: "issue", pr, sensitive: true, securityPass: true }))).toEqual(["review:security"]);
    expect(list(st({ stage: "review", track: "issue", pr, sensitive: true, approvals: { pr: 5, head_sha: "h", normal: true, security: false } }))).toEqual(["review:security"]);
    expect(list(st({ stage: "review", track: "issue", pr, sensitive: false }))).toEqual(["review:normal"]);
    expect(list(st({ stage: "review", track: "issue", pr, sensitive: true, approvals: { pr: 5, head_sha: "old", normal: true, security: true } }))).toEqual(["review:normal", "review:security"]);
  });
  it("keeps the later tracks after a spec-PR review, and nothing after the issue PR's merge", () => {
    const pr = { number: 5, head_sha: "h" };
    expect(list(st({ stage: "review", track: "spec", pr, sensitive: false }))).toEqual(["review:normal", "plan", "implement", "review:normal", "review:security"]);
    expect(list(st({ stage: "merge", track: "issue", pr }))).toEqual([]);
    // verify has not yet assessed this head's sensitivity: the stored false is not a determination, so security stays reserved.
    expect(list(st({ stage: "verify", track: "issue", pr, sensitive: false }))).toEqual(["review:normal", "review:security"]);
  });
  it("includes a fix or rescue only when already owed, on the rescue model", () => {
    const inv = remainingInvocations({ state: st({ stage: "fix", track: "issue", rescueRun: true, pr: { number: 5, head_sha: "h" }, sensitive: false }), running: false, stages, rescueModel: "claude-fable-5-2", route: same });
    expect(inv.map((i) => [i.stage, i.model])).toEqual([["fix", "claude-fable-5-2"], ["review", "claude-opus-5-5"], ["review", "claude-opus-5-5"]]);
    expect(list(st({ stage: "implement" }))).not.toContain("fix");
  });
  it("uses the resumable session's model for an owed resumed run, and a waiting chain's resume stage", () => {
    const inv = remainingInvocations({ state: st({ stage: "waiting", resumeStage: "implement", resumeSession: { harness: "claude", model: "claude-sonnet-5-5", session_id: "s", worktree: "/w" } }), running: false, stages, rescueModel: "r", route: same });
    expect(inv[0]).toMatchObject({ stage: "implement", model: "claude-sonnet-5-5" });
  });
  it("applies the routing of a limited model, so a non-Claude route contributes no Claude dollars", () => {
    const route: Route = (r) => (r.stage === "review" ? { model: "openai/gpt", harness: "pi" } : { model: r.model, harness: r.harness });
    const inv = remainingInvocations({ state: st({ stage: "plan" }), running: false, stages, rescueModel: "r", route });
    const r = reservationFor(inv, { "plan|claude-opus-5-5": [1, 2], "implement|claude-opus-5-5": [3], "review|claude-opus-5-5": [9] });
    expect(r.total).toBe(5);
  });
});

describe("remainingInvocations: machine paths and routing (spec 370 AC-4)", () => {
  const pr = { number: 5, head_sha: "h" };
  it("keeps a known design track through the spec PR's verify, review and merge", () => {
    for (const stage of ["verify", "review", "merge"] as const) {
      const l = list(st({ stage, track: "spec", pr, sensitive: false, designProblem: "ui" } as never));
      expect(l).toContain("design");
    }
  });
  it("derives a parked issue PR's continuation from parkedPr and specChange", () => {
    expect(list(st({ stage: "merge", track: "spec", pr, parkedPr: { number: 9, head_sha: "p" } } as never))).toEqual(["fix", "review:normal", "review:security"]);
    expect(list(st({ stage: "merge", track: "spec", pr, parkedPr: { number: 9, head_sha: "p" }, specChange: { pr: 9 } } as never))).toEqual(["plan", "fix", "review:normal", "review:security"]);
  });
  it("inventories a conversation turn, then its persisted next state", () => {
    const next = st({ stage: "spec" } as never);
    expect(list(st({ stage: "implement", conversation: { asking: "implement", retried: false, next, actions: [] } } as never))[0]).toBe("implement");
    expect(list(st({ stage: "implement", conversation: { asking: "implement", retried: false, next, actions: [] } } as never)).slice(1, 3)).toEqual(["spec", "review:normal"]);
  });
  it("prices a design-track fix on the design model and a rescued implement on the rescue model", () => {
    const withDesign = { ...(stages as Record<string, object>), design: { ...(stages as Record<string, object>).fix, model: "claude-design" } } as never;
    const fix = remainingInvocations({ state: st({ stage: "fix", track: "design", pr, sensitive: false } as never), running: false, stages: withDesign, rescueModel: "claude-fable-5-2", route: same });
    expect(fix[0]).toMatchObject({ stage: "fix", model: "claude-design" });
    const resc = remainingInvocations({ state: st({ stage: "implement", rescueRun: true } as never), running: false, stages, rescueModel: "claude-fable-5-2", route: same });
    expect(resc[0]).toMatchObject({ stage: "implement", model: "claude-fable-5-2" });
  });
  it("uses a persisted owed invocation's model and keeps it out of routing", () => {
    const route: Route = () => ({ model: "routed", harness: "claude" });
    const inv = remainingInvocations({ state: st({ stage: "implement", attempt: 1 } as never), running: false, stages, rescueModel: "r", route, pending: { stage: "implement", attempt: 1, model: "openai/x", harness: "pi" } });
    expect(inv[0]).toMatchObject({ model: "openai/x", harness: "pi" });
  });
});

describe("reservationFor (spec 370 AC-4, AC-5)", () => {
  const inv = (state: never, running = false) => remainingInvocations({ state, running, stages, rescueModel: "r", route: same });
  const costs = { "review|claude-opus-5-5": [2, 4, 3], "implement|claude-opus-5-5": [6] };
  it("prices the highest of the kept costs, counts both review passes, groups by model, and names unknown components", () => {
    const r = reservationFor(inv(st({ stage: "implement" })), costs);
    expect(r.total).toBe(6 + 4 + 4);
    expect(r.byModel).toEqual({ "claude-opus-5-5": 14 });
    expect(r.unknown).toEqual([]);
    const partial = reservationFor(inv(st({ stage: "plan" })), costs);
    expect(partial.unknown).toEqual(["plan|claude-opus-5-5"]);
    expect(partial.total).toBe(14);
  });
  it("removes exactly the current invocation when its flight is in the book, not a later review sharing the key", () => {
    const pr = { number: 5, head_sha: "h" };
    const i = inv(st({ stage: "review", track: "issue", pr, sensitive: true }), true);
    expect(reservationFor(i, costs, { inFlightStage: "review" }).total).toBe(4);
    expect(reservationFor(i, costs).total).toBe(8);
  });
  it("does not reserve a second run for a kept successful stage run awaiting application", () => {
    const i = inv(st({ stage: "implement" }));
    expect(reservationFor(i, costs, { recordedStage: { stage: "implement" } }).total).toBe(8);
  });

  it("sends a plan with a spec change to the fix on the existing PR, and an unplanned one through plan and a second fix", () => {
    const pr = { number: 5, head_sha: "h" };
    const owed = { pr: 5, head_sha: "h", units: [], objection: "", planned: false };
    expect(list(st({ stage: "plan", specChange: owed }))).toEqual(["plan", "fix", "review:normal", "review:security"]);
    expect(list(st({ stage: "fix", track: "issue", pr, specChange: owed, sensitive: false }))).toEqual(["fix", "plan", "fix", "review:normal", "review:security"]);
    expect(list(st({ stage: "fix", track: "issue", pr, specChange: { ...owed, planned: true }, sensitive: false }))).toEqual(["fix", "review:normal", "review:security"]);
  });
  it("prices a later parked-PR fix on the rescue model when a rescue is active on the issue branch", () => {
    const route: Route = (r) => ({ model: r.model, harness: r.harness });
    const s = st({ stage: "review", track: "spec", pr: { number: 5, head_sha: "h" }, sensitive: false, parkedPr: { number: 9, head_sha: "x" }, rescueOn: "issue-884" });
    const fix = remainingInvocations({ state: s, running: false, stages, rescueModel: "claude-fable-5-2", route }).find((i) => i.stage === "fix");
    expect(fix?.model).toBe("claude-fable-5-2");
  });
  it("lets a matching persisted continuation decide a rescued stage's model", () => {
    const s = st({ stage: "implement", attempt: 1, rescueRun: true });
    const first = remainingInvocations({ state: s, running: false, stages, rescueModel: "claude-fable-5-2", route: same, pending: { stage: "implement", attempt: 1, model: "claude-opus-5-5", harness: "claude" } })[0];
    expect(first?.model).toBe("claude-opus-5-5");
  });
  it("inventories a current question check, and applies a persisted answered or unblocked event", () => {
    expect(list(st({ stage: "question-check" }))).toEqual(["question-check"]);
    expect(list(st({ stage: "no-change-check" }))).toEqual(["no-change-check"]);
    const q = { stage: "paused", askingStage: "plan", question: {} };
    const inv = (state: never, ev: { type: string } | null) => remainingInvocations({ state, running: false, stages, rescueModel: "m", route: same, pendingEvent: ev }).map((i) => i.stage);
    expect(inv(st(q), null)).toEqual([]);
    expect(inv(st(q), { type: "answered" })).toEqual(["plan", "implement", "review", "review"]);
    const pr = { number: 5, head_sha: "h" };
    expect(inv(st({ stage: "blocked", track: "issue", pr, sensitive: false }), { type: "unblocked" })).toEqual(["review", "review"]);
  });
  it("keeps a review's established sensitivity while it waits on quota", () => {
    const pr = { number: 5, head_sha: "h" };
    expect(list(st({ stage: "waiting", resumeStage: "review", track: "issue", pr, sensitive: false }))).toEqual(["review:normal"]);
  });
  it("routes a pending recordable answer through the machine's transition (spec record and its reviews first)", () => {
    const q = { stage: "paused", askingStage: "plan", question: { question: "which?", kind: "product" } };
    const inv = remainingInvocations({ state: st(q), running: false, stages, rescueModel: "m", route: same, pendingEvent: { type: "answered", answer: "A", questionId: 5 } as never }).map((i) => i.stage);
    expect(inv[0]).toBe("spec");
    expect(inv).toContain("review");
  });
});

describe("effectiveState of a wait on issues (spec 390 AC-5)", () => {
  it("is plan for an issues block holding unblocked", () => {
    const state = st({ stage: "blocked", blocked: { on: { kind: "issues", issues: [5], main_sha: "a" }, since: null, check: null, main_sha: "a", blocks: 0 } });
    expect(effectiveState(state, { type: "unblocked", main_sha: "a" } as never).stage).toBe("plan");
  });
});
