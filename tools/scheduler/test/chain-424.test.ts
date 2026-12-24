import { describe, expect, it } from "vitest";
import { initialChainState, MAX_BLOCKS, PENDING_WAIT_S, transition } from "../src/chain/machine.ts";
import type { ChainEvent, ChainState } from "../src/chain/types.ts";

const AT = "2026-12-24T00:00:00Z";
const main_sha = "9".repeat(40);
const run_sha = "8".repeat(40);
const head = "f".repeat(40);
const verifying = (over: Partial<ChainState> = {}): ChainState => ({ ...initialChainState(1), stage: "verify", track: "issue", pr: { number: 8, head_sha: head }, ...over });
const types = (a: { type: string }[]) => a.map((x) => x.type);
const hilFail = (tests: string[], main?: { passed?: boolean; tests: string[] }): ChainEvent => ({
  type: "checks", status: "failed", log: `hil\n${tests.join("\n")}`, sensitive: false, at: AT, failed: ["hil"], hilRun: 77, hilTests: tests,
  ...(main ? { mainHil: { run_id: 5, sha: run_sha, mainSha: main_sha, passed: main.passed ?? false, tests: main.tests } } : {}),
});
const testFail = (main?: string[]): ChainEvent => ({ type: "checks", status: "failed", log: "test\nFAIL x", sensitive: false, at: AT, failedId: 41, failed: ["test"], ...(main ? { main: { sha: main_sha, failed: main } } : {}) });
const withPassed = (e: ChainEvent, passed: string[]): ChainEvent => ({ ...e, passed } as ChainEvent);
const green: ChainEvent = { type: "checks", status: "green", sensitive: false, at: AT };
const pending: ChainEvent = { type: "checks", status: "pending", sensitive: false, at: AT };

describe("spec 424 AC-4: one re-run per check per head before any fix or block on main", () => {
  it("a failed required check is re-run first, red main or green, and spends no bound", () => {
    for (const main of [undefined, [], ["test"]]) {
      const r = transition(verifying(), testFail(main));
      expect(r.actions).toEqual([{ type: "rerun_check", id: 41 }, { type: "wait", seconds: PENDING_WAIT_S }]);
      expect(r.state).toMatchObject({ stage: "verify", fixes: 0, checkReruns: { head, checks: ["test"] } });
      expect(r.state.history.at(-1)).toBe("check test failed; re-run requested once");
    }
  });
  it("the label-free second failure then follows spec 404: red main blocks, green main fixes", () => {
    const once = transition(verifying(), testFail()).state;
    expect(types(transition(once, testFail(["test"])).actions)).toContain("block");
    expect(types(transition(once, testFail([])).actions)).toEqual(["run_stage"]);
  });
  it("at MAX_BLOCKS the first failure is still re-run, the second fixes", () => {
    const s = verifying({ blocked: { on: null, since: null, check: "test", main_sha, blocks: MAX_BLOCKS } });
    const once = transition(s, testFail(["test"]));
    expect(types(once.actions)).toEqual(["rerun_check", "wait"]);
    const twice = transition(once.state, testFail(["test"]));
    expect(twice.actions[0]).toMatchObject({ type: "run_stage", stage: "fix" });
  });
  it("an unchanged head gets no second re-run; a new head does; a different check on one head gets its own", () => {
    const once = transition(verifying(), testFail()).state;
    expect(transition(once, testFail()).actions[0]).toMatchObject({ type: "run_stage" });
    const moved = { ...once, pr: { number: 8, head_sha: "e".repeat(40) } };
    expect(types(transition(moved, testFail()).actions)).toEqual(["rerun_check", "wait"]);
    const hil = transition(once, hilFail(["a"]));
    expect(hil.actions).toEqual([{ type: "wait", seconds: PENDING_WAIT_S }]);
    expect(hil.state).toMatchObject({ checkReruns: { head, checks: ["test", "hil"] }, hilJudged: 77 });
  });
  it("a HIL failure is re-run through the gate's judged path (no action), and a pass after it reaches review", () => {
    const r = transition(verifying(), hilFail(["a"], { tests: ["a"] }));
    expect(types(r.actions)).toEqual(["wait"]);
    expect(types(transition(r.state, green).actions)).toEqual(["run_stage"]);
  });
  it("the spec and design tracks keep their order and checkRerun", () => {
    const r = transition(verifying({ track: "spec" }), testFail());
    expect(r.state).toMatchObject({ checkRerun: head });
    expect(r.state.checkReruns ?? null).toBeNull();
  });
});

describe("spec 424 AC-2, AC-3: a HIL failure shared with main blocks after the re-run", () => {
  const second = (e: ChainEvent, over: Partial<ChainState> = {}) => transition(transition(verifying(over), hilFail(["a", "b"])).state, e);
  it("blocks with the condition, finding, comment, retest and block, no fix", () => {
    const r = second(hilFail(["a", "b"], { tests: ["b", "c"] }));
    expect(types(r.actions)).toEqual(["finding", "comment", "retest_main", "block"]);
    expect(r.actions[3]).toMatchObject({ condition: { kind: "main_green", check: "hil", main_sha, run_sha, tests: ["b"], main_run: 5 } });
    expect(r.actions[2]).toEqual({ type: "retest_main", check: "hil", sha: run_sha, run_id: 5 });
    expect(r.actions[0]).toMatchObject({ finding: { what: "HIL check hil fails b on origin/main's last run and on an implementation PR", where: `origin/main ${run_sha}, workflow run 5`, stops_pipeline: true } });
    expect(r.state.history.at(-1)).toBe(`check hil also fails b on origin/main's last run 5 (${run_sha}); blocked until main's run passes them or main moves`);
    expect(r.state).toMatchObject({ stage: "blocked", blocked: { blocks: 1, main_sha } });
  });
  it("does not block when main passed, fails other tests, names none or is absent: the fix runs", () => {
    for (const main of [{ passed: true, tests: [] }, { tests: ["z"] }, { tests: [] }, undefined]) {
      expect(second(hilFail(["a", "b"], main)).actions[0]).toMatchObject({ type: "run_stage", stage: "fix" });
    }
  });
  it("at MAX_BLOCKS the fix runs with the bound line", () => {
    const r = second(hilFail(["a"], { tests: ["a"] }), { blocked: { on: null, since: null, check: "hil", main_sha, blocks: MAX_BLOCKS } });
    expect(r.actions[0]).toMatchObject({ type: "run_stage", stage: "fix" });
    expect(r.state.history).toContain(`check hil also fails on origin/main ${run_sha}; block bound reached (${MAX_BLOCKS} blocks), so the fix runs`);
  });
});

describe("spec 424 AC-5: the block returns the fixes the failure spent and keeps the rescue", () => {
  it("counts fixes, survives pending verifies and the re-run wait, and is returned", () => {
    let s = transition(verifying(), hilFail(["a"], { tests: [] })).state;
    s = transition(s, hilFail(["a"], { tests: [] })).state; // fix 1 starts
    expect(s.checkFixes).toEqual({ check: "hil", tests: ["a"], fixes: 1 });
    s = { ...s, fixes: 1, stage: "verify" };
    s = transition(s, pending).state;
    expect(s.checkFixes).toEqual({ check: "hil", tests: ["a"], fixes: 1 });
    const second = transition({ ...s, stage: "verify", pr: { number: 8, head_sha: "e".repeat(40) } }, hilFail(["a"])).state; // new head: re-run wait
    expect(second.checkFixes).toEqual({ check: "hil", tests: ["a"], fixes: 1 });
    const blocked = transition(second, hilFail(["a"], { tests: ["a"] }));
    expect(blocked.state).toMatchObject({ stage: "blocked", fixes: 0, checkFixes: null });
    expect(blocked.state.history).toContain("block: returned 1 fixes");
  });
  // A fix round that ended: the fix's stage_ok counts one fix and pushes a new head; verify then reads that head.
  const fixDone = (st: ChainState, h: string): ChainState => ({ ...st, stage: "verify", fixes: st.fixes + 1, pr: { number: 8, head_sha: h } });
  const rounds = (start: ChainState) => {
    let s = transition(start, hilFail(["relay-traffic"], { passed: true, tests: [] })).state; // re-run wait on head f
    s = transition(s, hilFail(["relay-traffic"], { passed: true, tests: [] })).state; // fix 1
    expect(s.stage).toBe("fix");
    s = fixDone(s, "e".repeat(40));
    s = transition(s, pending).state;
    s = transition(s, hilFail(["relay-traffic"], { passed: true, tests: [] })).state; // re-run wait on head e
    s = transition(s, hilFail(["relay-traffic"], { passed: true, tests: [] })).state; // fix 2
    expect(s.stage).toBe("fix");
    s = fixDone(s, "d".repeat(40));
    s = transition(s, pending).state;
    s = transition(s, hilFail(["relay-traffic"])).state; // re-run wait on head d
    expect(s.checkFixes).toEqual({ check: "hil", tests: ["relay-traffic"], fixes: 2 });
    return transition(s, hilFail(["relay-traffic"], { tests: ["relay-traffic", "relay-reconnect"] }));
  };
  it("AC-8 (e): two charged fixes survive pending checks and the re-run wait, and the shared block returns both", () => {
    const blocked = rounds(verifying());
    expect(blocked.state).toMatchObject({ stage: "blocked", fixes: 0, checkFixes: null });
    expect(blocked.state.history).toContain("block: returned 2 fixes");
  });
  it("AC-8 (e): a rescue in effect before the failure keeps rescues and its branch through the block and the resume; two rounds of its budget return to 0", () => {
    const blocked = rounds(verifying({ fixes: 0, rescues: 1, rescueOn: "issue-1", rescueRun: true, rescueFirstRun: false }));
    expect(blocked.state).toMatchObject({ stage: "blocked", fixes: 0, rescues: 1, rescueOn: "issue-1", checkFixes: null });
    expect(blocked.state.history.some((h) => h.includes("rescue spent"))).toBe(false);
    const resumed = transition(blocked.state, { type: "unblocked", main_sha: "7".repeat(40) } as ChainEvent);
    expect(resumed.state).toMatchObject({ stage: "verify", rescues: 1, rescueOn: "issue-1", fixes: 0 });
    expect(types(resumed.actions)).toEqual(["rebase_push", "verify"]);
    // The unchanged head's allowance stays consumed: the next failure shared with main blocks again without a second re-run.
    expect(resumed.state.checkReruns).toEqual({ head: "d".repeat(40), checks: ["hil"] });
  });
  it("spec/design tracks: the rescue's first run's out-of-scope verdict returns the rescue; a later round's returns fixes only", () => {
    const fixing = (first: boolean): ChainState => ({ ...verifying({ track: "spec", fixes: 2, specRescues: 1, rescueOn: "spec-1", rescueRun: true, rescueFirstRun: first, pendingFixInput: "A required check failed:\ntest" }), stage: "fix" });
    const verdict = { type: "stage_ok", stage: "fix", scope: { ok: true }, mainSha: main_sha, outOfScope: { ok: true }, result: { head_sha: head, addressed: [], out_of_scope: { cause: "c", paths: ["x.ts"] } } } as ChainEvent;
    const first = transition(fixing(true), verdict).state;
    expect(first).toMatchObject({ stage: "blocked", fixes: 0, specRescues: 0, rescueOn: null });
    expect(first.history).toContain("block: returned 2 fixes and the rescue spent on main's failure");
    const later = transition(fixing(false), verdict).state;
    expect(later).toMatchObject({ stage: "blocked", fixes: 0, specRescues: 1, rescueOn: "spec-1" });
    expect(later.history).toContain("block: returned 2 fixes");
  });
  it("keeps an established rescue: rescues, rescueOn unchanged", () => {
    const base = verifying({ fixes: 2, rescues: 1, rescueOn: "issue-1", rescueRun: false, rescueFirstRun: false, checkFixes: { check: "hil", tests: ["a"], fixes: 2 }, checkReruns: { head, checks: ["hil"] } });
    const r = transition(base, hilFail(["a"], { tests: ["a"] }));
    expect(r.state).toMatchObject({ stage: "blocked", fixes: 0, rescues: 1, rescueOn: "issue-1" });
  });
  it("a rescue begun on this failure whose first run finished stays in effect: two charged fixes of its budget return to 0, rescues unchanged", () => {
    const base = verifying({ fixes: 2, rescues: 1, rescueOn: "issue-1", rescueRun: true, rescueFirstRun: false, checkFixes: { check: "hil", tests: ["a"], fixes: 2 }, checkReruns: { head, checks: ["hil"] } });
    const r = transition(base, hilFail(["a"], { tests: ["a"] }));
    expect(r.state).toMatchObject({ stage: "blocked", fixes: 0, rescues: 1, rescueOn: "issue-1", checkFixes: null });
    expect(r.state.history).toContain("block: returned 2 fixes");
    expect(r.state.history.some((h) => h.includes("rescue spent"))).toBe(false);
  });
  it("nothing is returned without a matching attribution, and a green verify clears it", () => {
    const base = verifying({ fixes: 2, checkFixes: { check: "hil", tests: ["a"], fixes: 2 }, checkReruns: { head, checks: ["hil"] } });
    expect(transition(base, hilFail(["b"], { tests: ["b"] })).state).toMatchObject({ stage: "blocked", fixes: 2 });
    expect(transition(base, green).state.checkFixes).toBeNull();
  });
  it("a completed result that fails only other tests clears the attribution before the re-run wait, so the later block returns nothing", () => {
    const base = verifying({ fixes: 2, checkFixes: { check: "hil", tests: ["a"], fixes: 2 } });
    const waited = transition(base, hilFail(["z"]));
    expect(waited.state.checkFixes).toBeNull();
    const blocked = transition(waited.state, hilFail(["a"], { tests: ["a"] }));
    expect(blocked.state).toMatchObject({ stage: "blocked", fixes: 2 });
  });
  it("a head where the attributed required check passed (another check fails) clears it", () => {
    const base = verifying({ fixes: 1, checkFixes: { check: "test", tests: null, fixes: 1 } });
    const other: ChainEvent = { type: "checks", status: "failed", log: "lint\nx", sensitive: false, at: AT, failedId: 9, failed: ["lint"], passed: ["test"] };
    expect(transition(base, other).state.checkFixes).toBeNull();
    expect(transition(base, testFail()).state.checkFixes).toEqual({ check: "test", tests: null, fixes: 1 });
  });
  it("a head where the attributed HIL check passed while a required check fails clears it, so a later HIL block returns nothing", () => {
    const base = verifying({ fixes: 2, checkFixes: { check: "hil", tests: ["relay-traffic"], fixes: 2 } });
    // HIL still running (not in passed): the attribution is kept.
    expect(transition(base, withPassed(testFail(), [])).state.checkFixes).toEqual({ check: "hil", tests: ["relay-traffic"], fixes: 2 });
    // HIL completed and passed on this head, `test` failed: cleared.
    const waited = transition(base, withPassed(testFail(), ["hil"])).state;
    expect(waited.checkFixes).toBeNull();
    // `test` fails again and main's `test` is red: the block on `test` returns nothing of the HIL fixes.
    const onTest = transition(waited, withPassed(testFail(["test"]), ["hil"])).state;
    expect(onTest).toMatchObject({ stage: "blocked", fixes: 2, checkFixes: null });
    // A later HIL failure shared with main, its re-run spent: the block returns no fixes.
    const later = verifying({ fixes: 2, checkFixes: waited.checkFixes, checkReruns: { head, checks: ["hil"] } });
    const blocked = transition(later, hilFail(["relay-traffic"], { tests: ["relay-traffic"] })).state;
    expect(blocked).toMatchObject({ stage: "blocked", fixes: 2, checkFixes: null });
    expect(blocked.history.some((h) => h.includes("block: returned"))).toBe(false);
  });
  it("a check still running while another fails (lint, or HIL) keeps the attribution, and the later shared block returns it", () => {
    const base = verifying({ fixes: 2, checkFixes: { check: "test", tests: null, fixes: 2 } });
    const lint: ChainEvent = { type: "checks", status: "failed", log: "lint\nx", sensitive: false, at: AT, failedId: 9, failed: ["lint"], passed: [] };
    const afterLint = transition(base, lint).state;
    expect(afterLint.checkFixes).toEqual({ check: "test", tests: null, fixes: 2 });
    const afterHil = transition(base, hilFail(["a"])).state;
    expect(afterHil.checkFixes).toEqual({ check: "test", tests: null, fixes: 2 });
    const waited = transition(afterLint, testFail()).state;
    expect(waited.checkFixes).toEqual({ check: "test", tests: null, fixes: 2 });
    expect(transition(waited, testFail(["test"])).state).toMatchObject({ stage: "blocked", fixes: 0, checkFixes: null });
  });
  it("a required-check block returns the check's fixes", () => {
    const base = verifying({ fixes: 1, checkFixes: { check: "test", tests: null, fixes: 1 }, checkReruns: { head, checks: ["test"] } });
    expect(transition(base, testFail(["test"])).state).toMatchObject({ stage: "blocked", fixes: 0 });
  });
  it("a spec-track out-of-scope block is unchanged by this (first-run refund covered in 060/101 tests)", () => {
    expect(transition(verifying({ track: "spec" }), testFail(["test"])).state.checkFixes ?? null).toBeNull();
  });
});
