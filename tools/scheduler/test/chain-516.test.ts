import { describe, expect, it } from "vitest";
import { initialChainState, prFixBound, transition } from "../src/chain/machine.ts";
import type { ChainEvent, ChainState } from "../src/chain/types.ts";

// Spec 516: an owed check-failure fix goes back to verify when the head has moved since the failure.
const H = "a".repeat(40);
const H2 = "b".repeat(40);
const AT = "2026-12-26T00:00:00Z";
const INPUT = "A required check failed:\nhil\nportal-screen: no reset";
const failed = (log = "test\nFAIL x"): ChainEvent => ({ type: "checks", status: "failed", log, sensitive: false, at: AT, failedId: 41, failed: ["test"] });
/** The per-head check re-run comes first: the same failure is read twice on one head before the fix (spec 056 AC-3). */
const failTwice = (state: ChainState, log?: string) => { const first = transition(state, failed(log)); return transition(first.state, failed(log)); };
const green: ChainEvent = { type: "checks", status: "green", sensitive: false, at: AT };
const verifying = (over: Partial<ChainState> = {}): ChainState => ({ ...initialChainState(1), stage: "verify", pr: { number: 8, head_sha: H }, ...over });
const owed = (over: Partial<ChainState> = {}): ChainState => ({ ...initialChainState(1), stage: "fix", pr: { number: 8, head_sha: H2 }, pendingFixInput: INPUT, pendingFixHead: H, ...over });
const waiting = (over: Partial<ChainState> = {}): ChainState => owed({ stage: "waiting", resumeStage: "fix", ...over });
const start: ChainEvent = { type: "start" } as ChainEvent;
const entry = `fix not started: the check failure it owes was read on ${H.slice(0, 12)}, the pull request's head is now ${H2.slice(0, 12)}; verify reads the new head's checks`;
const fixRun = (r: { actions: { type: string; stage?: string }[] }) => r.actions.some((a) => a.type === "run_stage" && a.stage === "fix");

describe("spec 516 AC-1: the failure keeps the head it was read on", () => {
  it("a failed check sets pendingFixHead to the head", () => {
    const r = failTwice(verifying());
    expect(fixRun(r)).toBe(true);
    expect(r.state.pendingFixHead).toBe(H);
  });
  it("a rescue fix at the bound keeps it too", () => {
    const r = failTwice(verifying({ fixes: prFixBound(verifying()) }));
    expect(fixRun(r)).toBe(true);
    expect(r.state).toMatchObject({ rescueRun: true, pendingFixHead: H });
  });
  it("a postponement keeps it, and stage_ok clears it", () => {
    const run = failTwice(verifying()).state;
    const post = transition(run, { type: "stage_failed", stage: "fix", reason: "limit", postpone: true, quota: true } as ChainEvent);
    expect(post.state.pendingFixHead).toBe(H);
    const ok = transition(run, { type: "stage_ok", stage: "fix", result: { head_sha: H2, addressed: [0] }, scope: { ok: true } } as unknown as ChainEvent);
    expect(ok.state.pendingFixHead ?? null).toBeNull();
  });
  it("a claim with no pendingFixHead runs the fix on start", () => {
    const s = waiting();
    delete (s as { pendingFixHead?: unknown }).pendingFixHead;
    const r = transition(s, start);
    expect(r.actions).toMatchObject([{ type: "run_stage", stage: "fix", fixInput: INPUT }]);
  });
});

describe("spec 516 AC-2: the end of a quota wait verifies a moved head first", () => {
  it("the #905 sequence", () => {
    const run = failTwice(verifying({ fixes: prFixBound(verifying()) }), "hil\nportal-screen").state;
    const post = transition(run, { type: "stage_failed", stage: "fix", reason: "limit", postpone: true, quota: true } as ChainEvent).state;
    expect(post.stage).toBe("waiting");
    const moved = { ...post, pr: { ...post.pr!, head_sha: H2 } };
    const r = transition(moved, start);
    expect(r.actions).toEqual([{ type: "verify" }]);
    expect(r.state).toMatchObject({ stage: "verify", pendingFixInput: null, pendingFixHead: null, rescueRun: false, rescueOn: post.rescueOn, rescueFirstRun: post.rescueFirstRun, fixes: post.fixes, rescues: post.rescues, resumeSession: null });
    expect(r.state.history.at(-1)).toBe(entry);
  });
  it("runs the fix when the head is unchanged, work is held, a conflict is pending or the input is not a check failure", () => {
    const cases: Partial<ChainState>[] = [
      { pr: { number: 8, head_sha: H } },
      { heldWork: [{ branch: "issue-1", head: H2 } as unknown as ChainState["heldWork"][number]] },
      { conflictPending: true },
      { pendingFixInput: "Review findings:\nx" },
    ];
    for (const c of cases) {
      const r = transition(waiting(c), start);
      expect(fixRun(r)).toBe(true);
      expect(r.state.pendingFixInput).toBe(c.pendingFixInput ?? INPUT);
    }
  });
});

describe("spec 516 AC-3: a rescue verifies a moved head first", () => {
  for (const track of ["issue", "spec"] as const) {
    it(`a failed fix on the ${track} track spends the rescue and goes to verify`, () => {
      const r = transition(owed({ track }), { type: "stage_failed", stage: "fix", reason: "boom" } as ChainEvent);
      expect(r.actions).toEqual([{ type: "verify" }]);
      expect(r.state).toMatchObject({ stage: "verify", fixes: 0, rescueOn: `${track}-1`.replace("issue-1", "issue-1"), rescueFirstRun: true, rescueRun: false, pendingFixInput: null, pendingFixHead: null });
      expect(track === "issue" ? r.state.rescues : r.state.specRescues).toBe(1);
      expect(r.state.history.slice(-2)).toEqual(["fix: failed: boom", entry]);
    });
    it(`with the head unchanged the ${track} rescue runs the fix`, () => {
      const r = transition(owed({ track, pr: { number: 8, head_sha: H } }), { type: "stage_failed", stage: "fix", reason: "boom" } as ChainEvent);
      expect(r.actions).toMatchObject([{ type: "run_stage", stage: "fix", fixInput: INPUT }]);
    });
  }
});

describe("spec 516 AC-4: the new head's checks decide", () => {
  const redirected = () => transition(waiting({ rescueOn: "issue-1", rescueRun: true }), start).state;
  it("green goes on to review without a fix", () => {
    const r = transition(redirected(), green);
    expect(fixRun(r)).toBe(false);
    expect(r.state.stage).toBe("review");
    expect(r.actions).toMatchObject([{ type: "run_stage", stage: "review" }]);
  });
  it("a failure runs the rescue fix with the new text and head", () => {
    const r = failTwice(redirected(), "new failure");
    expect(r.actions).toMatchObject([{ type: "run_stage", stage: "fix" }]);
    expect(r.state).toMatchObject({ pendingFixHead: H2, rescueRun: true });
    expect(r.state.pendingFixInput).toContain("new failure");
  });
});
