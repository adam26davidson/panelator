import { describe, expect, it } from "vitest";
import { stackKeptCounts, wasStackedOnHead } from "../src/chain/own-patch.ts";
import { stackCheckLocal } from "../src/chain/merge-freshness.ts";
import { validate } from "../src/schema/validate.ts";
import { initialChainState } from "../src/chain/machine.ts";
import type { ChainState, Stack } from "../src/chain/types.ts";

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
