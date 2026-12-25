import { describe, expect, it } from "vitest";
import { initialChainState, MAX_BLOCKS, PENDING_WAIT_S, transition } from "../src/chain/machine.ts";
import type { ChainEvent, ChainState } from "../src/chain/types.ts";

const AT = "2026-12-25T00:00:00Z";
const main_sha = "9".repeat(40);
const run_sha = "8".repeat(40);
const head = "f".repeat(40);
const upd = (over: object = {}) => ({ pr: 8, approved_head: "e".repeat(40), head, base: "d".repeat(40), main_sha, patch_unchanged: true, security: false, ...over });
const verifying = (over: Partial<ChainState> = {}): ChainState => ({ ...initialChainState(1), stage: "verify", track: "issue", pr: { number: 8, head_sha: head }, mainUpdate: upd(), ...over });
const types = (a: { type: string }[]) => a.map((x) => x.type);
const hilFail = (tests: string[], main?: { tests: string[] }, run = 77): ChainEvent => ({
  type: "checks", status: "failed", log: `hil\n${tests.join("\n")}`, sensitive: false, at: AT, failed: ["hil"], hilRun: run, hilTests: tests,
  ...(main ? { mainHil: { run_id: 5, sha: run_sha, mainSha: main_sha, passed: false, tests: main.tests } } : {}),
});
const testFail: ChainEvent = { type: "checks", status: "failed", log: "test\nFAIL x", sensitive: false, at: AT, failedId: 41, failed: ["test"] };
const green: ChainEvent = { type: "checks", status: "green", sensitive: false, at: AT };
const pending: ChainEvent = { type: "checks", status: "pending", sensitive: false, at: AT };
const wait = { type: "wait", seconds: PENDING_WAIT_S };
const finding = (tests: string, run: number, entryOf: ChainState) => ({
  type: "finding", stage: "fix",
  finding: {
    what: `HIL check hil failed ${tests} on a head whose patch passed it before the update from main`,
    where: `PR #8 head ${head}, HIL check run ${run}`,
    evidence: [...entryOf.history].reverse().find((h) => h.startsWith("A required check failed:\n")),
    noticed_how: `verify of PR #8 on the issue track, after the scheduler's merge of origin/main ${main_sha}`,
  },
});
const first = (tests = ["a", "b"], over: Partial<ChainState> = {}) => transition(verifying(over), hilFail(tests));

describe("spec 440 AC-1: the first failure on an update head", () => {
  it("records the tests and files a finding before the wait", () => {
    const r = first();
    expect(r.state.hilUnconfirmed).toEqual({ head, runs: [["a", "b"]] });
    expect(r.actions).toEqual([finding("a, b", 77, r.state), wait]);
    expect(r.state).toMatchObject({ fixes: 0, hilJudged: 77, checkReruns: { head, checks: ["hil"] } });
    expect(r.state.history.at(-1)).toBe("check hil failed; re-run requested once");
  });
  it("an empty test list records [[]] and files nothing", () => {
    const r = first([]);
    expect(r.state.hilUnconfirmed).toEqual({ head, runs: [[]] });
    expect(r.actions).toEqual([wait]);
  });
  it("a head that is not an update head: record null, no finding", () => {
    for (const over of [{ mainUpdate: undefined }, { mainUpdate: null }, { mainUpdate: upd({ patch_unchanged: false }) }, { mainUpdate: upd({ head: "1".repeat(40) }) }, { mainUpdate: upd({ pr: 9 }) }]) {
      const r = first(["a"], over as Partial<ChainState>);
      expect(r.actions).toEqual([wait]);
      expect(r.state.hilUnconfirmed).toBeNull();
    }
  });
  it("a first test failure leaves an existing record as it is", () => {
    const rec = { head, runs: [["a"]] };
    const r = transition(verifying({ hilUnconfirmed: rec }), testFail);
    expect(r.state.hilUnconfirmed).toEqual(rec);
    expect(r.actions).toEqual([{ type: "rerun_check", id: 41 }, wait]);
  });
  it("the spec track takes today's path", () => {
    const r = first(["a"], { track: "spec" });
    expect(r.actions.some((a) => a.type === "finding")).toBe(false);
  });
});

describe("spec 440 AC-2: a second failure in other tests gets one more run", () => {
  it("counts nothing, files a finding and waits", () => {
    const one = first();
    const cf = { check: "hil", tests: ["a"], fixes: 1 };
    const r = transition({ ...one.state, checkFixes: cf }, hilFail(["c"], undefined, 78));
    expect(r.actions).toEqual([finding("c", 78, r.state), wait]);
    expect(r.state).toMatchObject({ stage: "verify", fixes: 0, rescues: 0, replans: 0, attempt: one.state.attempt, hilJudged: 78, mainUpdate: upd(), checkFixes: cf, checkReruns: one.state.checkReruns, hilUnconfirmed: { head, runs: [["a", "b"], ["c"]] } });
    expect(r.state.blocked ?? null).toEqual(one.state.blocked ?? null);
    expect(r.state.history.at(-1)).toBe("check hil failed c on this head, which failed a, b before and differs from an approved head only by the update from main; one more run requested");
  });
  it("ignores main's result and the block bound", () => {
    for (const over of [{}, { blocked: { on: null, since: null, check: "hil", main_sha, blocks: MAX_BLOCKS } }]) {
      const one = first(["a"], over as Partial<ChainState>);
      const r = transition(one.state, hilFail(["c"], { tests: ["c"] }));
      expect(types(r.actions)).toEqual(["finding", "wait"]);
      expect(r.state.stage).toBe("verify");
    }
  });
  it("a green result then reaches review; a pending one keeps the record", () => {
    const two = transition(first().state, hilFail(["c"])).state;
    expect(transition(two, pending).state.hilUnconfirmed).toEqual(two.hilUnconfirmed);
    expect(transition(two, green).actions[0]).toMatchObject({ type: "run_stage", stage: "review" });
  });
});

describe("spec 440 AC-4: every other later failure is judged as today", () => {
  const fixes = (r: ReturnType<typeof transition>) => {
    expect(r.actions[0]).toMatchObject({ type: "run_stage", stage: "fix" });
    expect(r.actions.some((a) => a.type === "finding")).toBe(false);
  };
  it("a test in common", () => fixes(transition(first().state, hilFail(["b", "c"]))));
  it("an empty list on either side", () => {
    fixes(transition(first([]).state, hilFail(["c"])));
    fixes(transition(first().state, hilFail([])));
  });
  it("a third failed run", () => {
    const two = transition(first().state, hilFail(["c"])).state;
    fixes(transition(two, hilFail(["d"])));
  });
  it("an absent, null or other-head record", () => {
    const once = first().state;
    for (const hilUnconfirmed of [undefined, null, { head: "1".repeat(40), runs: [["a"]] }]) {
      fixes(transition({ ...once, hilUnconfirmed }, hilFail(["c"])));
    }
  });
  it("a head that is not an update head", () => {
    const once = first(["a"], { mainUpdate: upd({ patch_unchanged: false }) }).state;
    fixes(transition(once, hilFail(["c"])));
  });
  it("a shared test with main blocks as spec 424 has it", () => {
    const r = transition(first().state, hilFail(["b", "c"], { tests: ["b"] }));
    expect(types(r.actions)).toContain("block");
    expect(r.state.hilUnconfirmed).toEqual({ head, runs: [["a", "b"]] });
  });
  it("a fix removes the record", () => {
    expect(transition(first().state, hilFail(["b"])).state.hilUnconfirmed).toBeNull();
  });
});

describe("spec 440 AC-5: the record's life", () => {
  it("is null after a main_update, head_moved and verify_scope_failed", () => {
    const rec = { head, runs: [["a"]] };
    const m = transition({ ...verifying({ stage: "merge", hilUnconfirmed: rec }), approvals: null }, { type: "main_update", before: head, after: "7".repeat(40), base: "d".repeat(40), main_sha, patch_unchanged: true, at: AT } as ChainEvent);
    expect(m.state.hilUnconfirmed).toBeNull();
    expect(transition(verifying({ hilUnconfirmed: rec }), { type: "head_moved", head_sha: "6".repeat(40) } as ChainEvent).state.hilUnconfirmed).toBeNull();
    const sc = transition(verifying({ hilUnconfirmed: rec }), { type: "verify_scope_failed", scope: { violations: [] } } as unknown as ChainEvent);
    expect(sc.state.hilUnconfirmed).toBeNull();
  });
});
