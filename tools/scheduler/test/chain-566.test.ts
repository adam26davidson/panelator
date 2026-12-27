import { describe, expect, it } from "vitest";
import { initialChainState, PENDING_WAIT_S, transition } from "../src/chain/machine.ts";
import type { Action, ChainEvent, ChainState } from "../src/chain/types.ts";

// Spec 566: a fix that returns a failed check's head unchanged gets the check re-run once on that head before verify judges it.
const H = "a".repeat(40);
const H2 = "b".repeat(40);
const AT = "2026-12-27T00:00:00Z";
const INPUT = "A required check failed:\ntest\nFAIL x";
type Track = ChainState["track"];
const verifying = (track: Track, over: Partial<ChainState> = {}): ChainState => ({
  ...initialChainState(1), stage: "verify", track, pr: { number: 8, head_sha: H }, ...over,
});
const failed = (over: Partial<Extract<ChainEvent, { type: "checks" }>> = {}): ChainEvent => ({
  type: "checks", status: "failed", log: "test\nFAIL x", sensitive: false, at: AT, failedId: 41, failed: ["test"], ...over,
});
const green: ChainEvent = { type: "checks", status: "green", sensitive: false, at: AT };
const pending = (over: object = {}): ChainEvent => ({ type: "checks", status: "pending", sensitive: false, at: AT, ...over } as ChainEvent);
const fixOk = (sha: string): ChainEvent => ({ type: "stage_ok", stage: "fix", result: { head_sha: sha, addressed: [0] }, scope: { ok: true } } as unknown as ChainEvent);
const types = (a: Action[]) => a.map((x) => x.type);
/** The fix state a failed `test` at H starts, with the per-head re-run before the fix already spent. */
function toFixState(track: Track, over: Partial<ChainState> = {}, ev: ChainEvent = failed()): ChainState {
  let s = verifying(track, over);
  s = transition(s, ev).state;
  const second = transition(s, ev);
  return second.state.stage === "fix" ? second.state : s;
}
const literal = (check: string) => `fix returned the head unchanged; check ${check} re-run requested on ${H.slice(0, 12)} before the fix is judged`;
const passedEntry = "check test passed on its re-run after the unchanged fix; the fix is not counted";
const TRACKS: Track[] = ["issue", "spec", "design"];
const awaiting = (s: ChainState) => transition(s, fixOk(H)).state;

describe("spec 566 AC-1: the failed check is kept with the fix it starts", () => {
  it("sets pendingFixCheck beside pendingFixHead", () => {
    for (const t of TRACKS) expect(toFixState(t)).toMatchObject({ stage: "fix", pendingFixHead: H, pendingFixCheck: { check: "test", id: 41 } });
  });
  it("is null without a failed run id", () => {
    const s = toFixState("issue", {}, failed({ failedId: undefined }));
    expect(s).toMatchObject({ stage: "fix", pendingFixCheck: null });
  });
  it("is null for a HIL failure that reaches the fix", () => {
    const hil = failed({ log: "hil\nx", failed: ["hil"], hilRun: 77, hilTests: ["x"] });
    const s = toFixState("issue", {}, hil);
    expect(s).toMatchObject({ stage: "fix", pendingFixCheck: null });
  });
  it("the initial state has null for both", () => {
    expect(initialChainState(1)).toMatchObject({ pendingFixCheck: null, fixRerun: null });
  });
});

describe("spec 566 AC-2: an unchanged fix asks for the re-run", () => {
  it("on every track: counted fix, record, history, rerun_check then wait", () => {
    for (const t of TRACKS) {
      const fixing = toFixState(t);
      const r = transition(fixing, fixOk(H));
      expect(r.actions).toEqual([{ type: "rerun_check", id: 41 }, { type: "wait", seconds: PENDING_WAIT_S }]);
      expect(r.state).toMatchObject({ stage: "verify", fixes: fixing.fixes + 1, fixRerun: { head: H, checks: ["test"], awaiting: { check: "test", id: 41 } } });
      expect(r.state.history.at(-1)).toBe(literal("test"));
    }
  });
  const verifyStep = (r: { actions: Action[] }) => expect(r.actions).toEqual([{ type: "verify" }]);
  it("a moved head, another pendingFixHead, no owed check or no property take today's step", () => {
    const f = toFixState("issue");
    verifyStep(transition(f, fixOk(H2)));
    verifyStep(transition({ ...f, pendingFixHead: H2 }, fixOk(H)));
    verifyStep(transition({ ...f, pendingFixCheck: null }, fixOk(H)));
    const legacy = { ...f }; delete legacy.pendingFixCheck; delete legacy.fixRerun;
    verifyStep(transition(legacy, fixOk(H)));
  });
  it("a review-findings input, a conflict round or board evidence takes today's step", () => {
    const f = toFixState("issue");
    verifyStep(transition({ ...f, pendingFixInput: "Review requested changes:\nx" }, fixOk(H)));
    verifyStep(transition({ ...f, conflictRound: true }, fixOk(H)));
    verifyStep(transition({ ...f, boardEvidenceRun: true }, fixOk(H)));
  });
  it("a record that already holds the check for this head takes today's step", () => {
    const f = toFixState("issue");
    verifyStep(transition({ ...f, fixRerun: { head: H, checks: ["test"], awaiting: null } }, fixOk(H)));
  });
  it("a record for another head does not hold the check", () => {
    const f = toFixState("issue");
    const r = transition({ ...f, fixRerun: { head: H2, checks: ["test"], awaiting: null } }, fixOk(H));
    expect(r.state.fixRerun).toEqual({ head: H, checks: ["test"], awaiting: { check: "test", id: 41 } });
  });
  it("a fix for another check while a result is unread leaves the record", () => {
    const f = toFixState("issue");
    const rec = { head: H, checks: ["test"], awaiting: { check: "test", id: 41 } };
    const r = transition({ ...f, pendingFixCheck: { check: "docs", id: 50 }, fixRerun: rec }, fixOk(H));
    verifyStep(r);
    expect(r.state.fixRerun).toEqual(rec);
  });
  it("another check's re-run joins the spent list when the first is settled", () => {
    const f = toFixState("issue");
    const r = transition({ ...f, pendingFixCheck: { check: "docs", id: 50 }, fixRerun: { head: H, checks: ["test"], awaiting: null } }, fixOk(H));
    expect(r.state.fixRerun).toEqual({ head: H, checks: ["test", "docs"], awaiting: { check: "docs", id: 50 } });
  });
});

describe("spec 566 AC-3: the re-run's result decides", () => {
  it("pending waits and keeps awaiting; green gives the fix back and goes to review", () => {
    const w = awaiting(toFixState("issue"));
    const p = transition(w, pending());
    expect(p.actions).toEqual([{ type: "wait", seconds: PENDING_WAIT_S }]);
    expect(p.state.fixRerun?.awaiting).toEqual({ check: "test", id: 41 });
    const r = transition(w, green);
    expect(r.state).toMatchObject({ fixes: w.fixes - 1, fixRerun: { awaiting: null } });
    expect(r.state.history).toContain(passedEntry);
    expect(r.actions[0]).toEqual({ type: "check_rerun_outcome", check: "test", sha: H, outcome: "passed" });
    expect(r.actions[1]).toMatchObject({ type: "run_stage", stage: "review" });
  });
  it("the refund is floored at zero", () => {
    const w = awaiting(toFixState("issue"));
    expect(transition({ ...w, fixes: 0 }, green).state.fixes).toBe(0);
  });
  it("a failed event is failed, or not_run for the same run id; the fix stands and is counted", () => {
    const w = awaiting(toFixState("issue"));
    const f = transition(w, failed({ failedId: 42 }));
    expect(f.actions[0]).toEqual({ type: "check_rerun_outcome", check: "test", sha: H, outcome: "failed" });
    expect(f.actions[1]).toMatchObject({ type: "run_stage", stage: "fix" });
    expect(f.state).toMatchObject({ fixes: w.fixes, fixRerun: { head: H, checks: ["test"], awaiting: null } });
    expect(f.state.history).toContain("check test failed on its re-run after the unchanged fix; the fix stands");
    const n = transition(w, failed({ failedId: 41 }));
    expect(n.actions[0]).toMatchObject({ outcome: "not_run" });
    expect(n.state.history).toContain("check test was not re-run after the unchanged fix; the fix stands");
    // a further unchanged fix asks for no second re-run
    expect(transition(f.state, fixOk(H)).actions).toEqual([{ type: "verify" }]);
  });
  it("a head that moved settles superseded and reads the event on the new head", () => {
    const w = awaiting(toFixState("issue"));
    const r = transition({ ...w, pr: { number: 8, head_sha: H2 } }, pending());
    expect(r.actions).toEqual([{ type: "check_rerun_outcome", check: "test", sha: H, outcome: "superseded" }, { type: "wait", seconds: PENDING_WAIT_S }]);
    expect(r.state).toMatchObject({ fixes: w.fixes, fixRerun: { awaiting: null } });
  });
  it("a board wait event counts as the pass, before the dispatch and wait; a later new head records nothing", () => {
    const w = { ...awaiting(toFixState("issue")), boardRequest: { head: H, runs: [] } } as ChainState;
    const ev = { type: "board", action: "wait", sensitive: false, at: AT } as unknown as ChainEvent;
    const r = transition(w, ev);
    expect(r.state).toMatchObject({ fixes: w.fixes - 1, fixRerun: { awaiting: null } });
    expect(r.actions[0]).toEqual({ type: "check_rerun_outcome", check: "test", sha: H, outcome: "passed" });
    expect(r.actions.at(-1)).toEqual({ type: "wait", seconds: PENDING_WAIT_S });
    const later = transition({ ...r.state, pr: { number: 8, head_sha: H2 } }, pending());
    expect(types(later.actions)).toEqual(["wait"]);
  });
  it("another check failing: passed lists the awaited check as passed; neither list keeps awaiting; failed lists it as failed", () => {
    const w = awaiting(toFixState("issue"));
    const p = transition(w, failed({ failed: ["docs"], failedId: 50, log: "docs\nx", passed: ["test"] }));
    expect(p.actions[0]).toEqual({ type: "check_rerun_outcome", check: "test", sha: H, outcome: "passed" });
    expect(p.state.fixes).toBe(w.fixes - 1);
    const n = transition(w, failed({ failed: ["docs"], failedId: 50, log: "docs\nx" }));
    expect(n.actions.some((a) => a.type === "check_rerun_outcome")).toBe(false);
    expect(n.state.fixRerun?.awaiting).toEqual({ check: "test", id: 41 });
    const f = transition(w, failed({ failed: ["test"], failedId: 42 }));
    expect(f.actions[0]).toMatchObject({ outcome: "failed" });
  });
});

describe("spec 566 AC-4: one re-run per check per head, bounded", () => {
  it("an issue chain whose every fix returns its head unchanged and every check fails reaches its bounds", () => {
    let s: ChainState = verifying("issue");
    let actions: Action[] = [];
    let n = 0;
    const perHead = new Map<string, number>();
    const next = (ev: ChainEvent) => {
      const r = transition(s, ev);
      s = r.state;
      actions = r.actions;
      if (ev.type === "stage_ok" && ev.stage === "fix") {
        const head = s.pr!.head_sha;
        perHead.set(head, (perHead.get(head) ?? 0) + (r.actions.filter((a) => a.type === "rerun_check").length));
      }
    };
    next(failed());
    while (!(s.stage === "abandoned" || s.stage === "spec") && n++ < 200) {
      const run = actions.find((a) => a.type === "run_stage") as Extract<Action, { type: "run_stage" }> | undefined;
      if (s.stage === "verify") next(failed({ failedId: 41 + n }));
      else if (run?.stage === "plan") next({ type: "stage_ok", stage: "plan", result: { verdict: "ready", domain: "backend", tasks: [], questions: [], findings: [] } } as unknown as ChainEvent);
      else if (run?.stage === "implement") next({ type: "stage_ok", stage: "implement", result: { pr_number: 8, head_sha: `${n}`.padStart(40, "c"), tasks_done: [], findings: [] }, scope: { ok: true } } as unknown as ChainEvent);
      else if (run?.stage === "fix") next(fixOk(s.pr!.head_sha));
      else break;
    }
    // The ladder ends by the fix loop's bound, a rescue and a replan, and then leaves the issue track's loop (to a spec revision or abandonment).
    expect(["abandoned", "spec"]).toContain(s.stage);
    expect(s.rescues + s.replans).toBeGreaterThan(0);
    expect(perHead.size).toBeGreaterThan(1);
    for (const c of perHead.values()) expect(c).toBeLessThanOrEqual(1);
  });
});
