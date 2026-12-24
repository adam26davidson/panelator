import { describe, expect, it } from "vitest";
import { initialChainState, MAIN_CHECK_STALE_S, MAIN_WAIT_MAX_S, MAX_BLOCKS, normalizeChainState, PENDING_WAIT_S, transition } from "../src/chain/machine.ts";
import type { ChainEvent, ChainState } from "../src/chain/types.ts";

const AT = "2026-12-23T00:00:00Z";
const sha = "9".repeat(40);
const pr8 = { number: 8, head_sha: "f".repeat(40) };
const log = "test\nFAIL x";
const verifying = (track: "issue" | "spec" | "design", over: Partial<ChainState> = {}): ChainState => ({ ...initialChainState(1), stage: "verify", track, pr: pr8, ...over });
const failed = (main: { failed?: string[]; pending?: string[]; stale?: string[] } | undefined, at = AT): ChainEvent => ({
  type: "checks", status: "failed", log, sensitive: false, at, failedId: 41, ...(main ? { main: { sha, failed: [], ...main } } : {}),
});
const types = (a: { type: string }[]) => a.map((x) => x.type);
const later = (s: number) => new Date(Date.parse(AT) + s * 1000).toISOString();

describe("spec 398: a stale result on main is re-tested first", () => {
  it("AC-8: the two constants", () => {
    expect(MAIN_CHECK_STALE_S).toBe(86400);
    expect(MAIN_WAIT_MAX_S).toBe(7200);
  });

  it.each(["spec", "design"] as const)("AC-3: a stale result on the %s track asks for one re-run of main's run and waits", (track) => {
    const r = transition(verifying(track), failed({ stale: ["test"] }));
    expect(r.actions).toEqual([{ type: "retest_main", check: "test", sha }, { type: "wait", seconds: PENDING_WAIT_S }]);
    expect(r.state).toMatchObject({ stage: "verify", checkRerun: null, mainRetest: { asked: sha, since: AT }, fixes: 0 });
    expect(r.state.history.at(-1)).toBe(`check test failed; its last result on origin/main ${sha} is more than 24 hours old, re-run of main's run requested once`);
  });

  it("AC-3: an earlier since is kept", () => {
    const r = transition(verifying("spec", { mainRetest: { asked: "1".repeat(40), since: "2026-12-22T23:00:00Z" } }), failed({ stale: ["test"] }));
    expect(r.state.mainRetest).toEqual({ asked: sha, since: "2026-12-22T23:00:00Z" });
    expect(types(r.actions)).toEqual(["retest_main", "wait"]);
  });

  it("AC-4: a run in progress on main is waited for; the first wait records it, a later one keeps it and adds no history", () => {
    const first = transition(verifying("spec"), failed({ pending: ["test"] }));
    expect(first.actions).toEqual([{ type: "wait", seconds: PENDING_WAIT_S }]);
    expect(first.state).toMatchObject({ stage: "verify", checkRerun: null, mainRetest: { asked: null, since: AT } });
    expect(first.state.history.at(-1)).toBe(`check test failed; waiting for its run on origin/main ${sha}`);
    const second = transition(first.state, failed({ pending: ["test"] }, later(600)));
    expect(second.actions).toEqual([{ type: "wait", seconds: PENDING_WAIT_S }]);
    expect(second.state.mainRetest).toEqual({ asked: null, since: AT });
    expect(second.state.history).toEqual(first.state.history);
  });

  it("AC-4: after the re-run was asked, a pending run is waited for with since and asked kept", () => {
    const asked = transition(verifying("spec"), failed({ stale: ["test"] })).state;
    const r = transition(asked, failed({ pending: ["test"] }, later(60)));
    expect(types(r.actions)).toEqual(["wait"]);
    expect(r.state.mainRetest).toEqual({ asked: sha, since: AT });
    expect(r.state.history).toEqual(asked.history);
  });

  it("AC-4: at MAIN_WAIT_MAX_S the chain no longer waits: the re-run and the fix follow, and mainRetest is kept", () => {
    const waiting = verifying("spec", { mainRetest: { asked: null, since: AT } });
    const justBefore = transition(waiting, failed({ pending: ["test"] }, later(MAIN_WAIT_MAX_S - 1)));
    expect(types(justBefore.actions)).toEqual(["wait"]);
    const r = transition(waiting, failed({ pending: ["test"] }, later(MAIN_WAIT_MAX_S)));
    expect(r.actions).toEqual([{ type: "rerun_check", id: 41 }, { type: "wait", seconds: PENDING_WAIT_S }]);
    expect(r.state.mainRetest).toEqual({ asked: null, since: AT });
    const fix = transition(r.state, failed({ pending: ["test"] }, later(MAIN_WAIT_MAX_S + 60)));
    expect(fix.state.stage).toBe("fix");
  });

  it("AC-5: main then failed blocks on main_green with checkRerun unset and no fix", () => {
    const asked = transition(verifying("spec"), failed({ stale: ["test"] })).state;
    const r = transition(asked, failed({ failed: ["test"] }, later(120)));
    expect(r.state).toMatchObject({ stage: "blocked", checkRerun: null, fixes: 0 });
    expect(r.actions.at(-1)).toEqual({ type: "block", condition: { kind: "main_green", check: "test", main_sha: sha } });
  });

  it("AC-5: main then green gives one re-run for this head, then the fix", () => {
    const asked = transition(verifying("spec"), failed({ stale: ["test"] })).state;
    const r = transition(asked, failed({}, later(120)));
    expect(r.actions).toEqual([{ type: "rerun_check", id: 41 }, { type: "wait", seconds: PENDING_WAIT_S }]);
    expect(r.state.checkRerun).toBe(pr8.head_sha);
    const f = transition(r.state, failed({}, later(240)));
    expect(f.state.stage).toBe("fix");
    expect(f.actions[0]).toMatchObject({ type: "run_stage", stage: "fix" });
  });

  it("AC-5: stale again with asked equal to main's sha emits no second retest_main and goes on to the re-run", () => {
    const r = transition(verifying("spec", { mainRetest: { asked: sha, since: AT } }), failed({ stale: ["test"] }, later(60)));
    expect(types(r.actions)).toEqual(["rerun_check", "wait"]);
  });

  it("AC-5: at MAX_BLOCKS neither applies", () => {
    const blocked = { on: null, since: null, check: null, main_sha: null, blocks: MAX_BLOCKS };
    for (const main of [{ stale: ["test"] }, { pending: ["test"] }]) {
      const r = transition(verifying("spec", { blocked }), failed(main));
      expect(types(r.actions)).toEqual(["rerun_check", "wait"]);
      expect(r.state.mainRetest).toBeNull();
    }
  });

  it("AC-5: no main, the issue track, or the check in neither list is processed as before", () => {
    expect(types(transition(verifying("spec"), failed(undefined)).actions)).toEqual(["rerun_check", "wait"]);
    expect(types(transition(verifying("spec"), failed({ stale: ["lint"], pending: ["lint"] })).actions)).toEqual(["rerun_check", "wait"]);
    // Spec 404 AC-6, spec 424 AC-4: the issue track's one re-run of the head comes first; after it the stale result is retested.
    expect(types(transition(verifying("issue"), failed({ stale: ["test"], pending: ["test"] })).actions)).toEqual(["rerun_check", "wait"]);
    const issue = transition(verifying("issue", { checkReruns: { head: pr8.head_sha, checks: ["test"] } }), failed({ stale: ["test"], pending: ["test"] }));
    expect(types(issue.actions)).toEqual(["retest_main", "wait"]);
  });

  it("AC-5: a new head clears mainRetest, as it clears checkRerun; normalizeChainState reads a state without it as null", () => {
    const s = verifying("spec", { stage: "fix", pendingFixInput: "x", mainRetest: { asked: sha, since: AT }, checkRerun: pr8.head_sha });
    const r = transition(s, { type: "stage_ok", stage: "fix", result: { verdict: "fixed", head_sha: "a".repeat(40), summary: "s" }, scope: { ok: true }, mainSha: sha } as unknown as ChainEvent);
    expect(r.state.mainRetest).toBeNull();
    const { mainRetest: _m, ...old } = initialChainState(7);
    expect(normalizeChainState(old).mainRetest).toBeNull();
  });
});
