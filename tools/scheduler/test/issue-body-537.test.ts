import { describe, expect, it } from "vitest";
import { issueDescriptionFixText, initialChainState, transition } from "../src/chain/machine.ts";
import { prBodyFailures } from "../src/chain/driver.ts";
import type { ChainEvent, ChainState } from "../src/chain/types.ts";

const REASON = "result: implementation PR body closes another issue";
const pass = ["Closes #7", "", "Closes #7\n\nSee #3", "Fixes o/r#7", "Closes O/R#7", "Resolves https://github.com/o/r/issues/7"];
const fail: [string, string][] = [
  ["Closes #7\n\nThis also fixes #3", "fixes #3"],
  ["Closes #70", "Closes #70"],
  ["Closes x/y#7", "Closes x/y#7"],
  ["Closes #7\nResolves\nhttps://github.com/x/y/issues/7", "Resolves https://github.com/x/y/issues/7"],
];

describe("spec 537: prBodyFailures on the issue track (AC-1)", () => {
  it("passes the bodies that name only the PR's own issue", () => {
    for (const b of pass) expect(prBodyFailures("issue", 7, b, "o/r"), b).toEqual([]);
  });
  it("fails with the first foreign match, in one-space form", () => {
    for (const [b, m] of fail) {
      expect(prBodyFailures("issue", 7, b, "o/r"), b).toEqual([{ reason: REASON, sentence: `it holds a closing keyword before another issue's reference: \`${m}\`` }]);
    }
  });
  it("names the first foreign match when an own one precedes and a later one follows", () => {
    expect(prBodyFailures("issue", 7, "Closes #7\nFixes #3\nFixes #4", "o/r")[0]!.sentence).toContain("`Fixes #3`");
  });
  it("with repo absent only the #<issue> form is own", () => {
    expect(prBodyFailures("issue", 7, "Closes #7")).toEqual([]);
    expect(prBodyFailures("issue", 7, "Closes o/r#7")).toHaveLength(1);
  });
  it("the spec track is unchanged", () => {
    expect(prBodyFailures("spec", 7, "Closes #7", "o/r")[0]!.reason).toBe("result: spec PR body closes an issue");
  });
});

const pr8 = { number: 8, head_sha: "f".repeat(40) };
const at = (over: Partial<ChainState> = {}): ChainState => ({ ...initialChainState(7), stage: "implement", track: "issue", fixes: 0, ...over });
const bad = { ok: false as const, reason: "R" };
const impl = (extra: Record<string, unknown> = {}): ChainEvent => ({ type: "stage_ok", stage: "implement", scope: { ok: true }, result: { pr_number: 8, head_sha: "a".repeat(40), tasks_done: ["T1"] }, ...extra } as ChainEvent);
const TEXT = "The description of pull request #8 fails the scheduler's check: R. Edit the description to correct this, also when this run makes no commit, and change no file for this item. The description of an implementation pull request may hold a closing keyword (`close`, `fix`, `resolve` and their other forms) directly before a reference to its own issue, #7, and before no other issue reference, because GitHub would close that issue when this pull request merges; reword such a sentence so that the keyword no longer stands before the reference.";

describe("spec 537: the machine (AC-3 to AC-5)", () => {
  it("the text of AC-4", () => {
    expect(issueDescriptionFixText(8, 7, "R")).toBe(TEXT);
  });
  it("a failing description on an implement result goes to fix with no fix counted", () => {
    const r = transition(at(), impl({ body: bad }));
    expect(r.state).toMatchObject({ stage: "fix", fixes: 0, pendingFixInput: TEXT, pr: { number: 8 } });
    expect(r.state.history).toContain("implement: the description of PR #8 fails its check: R");
  });
  it("with a failing scope the input is the scope text, a blank line and the text", () => {
    const scope = { ok: false, violations: [{ path: "x.ts", reason: "not in scope" }] };
    const r = transition(at({ scopeViolations: 0 }), impl({ scope, body: bad }));
    expect(r.state.scopeViolations).toBe(1);
    expect(r.state.pendingFixInput).toMatch(/^Diff touches files outside the plan's file scope:\n[\s\S]*\n\n/);
    expect(r.state.pendingFixInput!.endsWith(`\n\n${TEXT}`)).toBe(true);
  });
  it("a passing description changes nothing", () => {
    expect(transition(at(), impl({ body: { ok: true } }))).toEqual(transition(at(), impl()));
  });
  it("a fix on a spec claim keeps the spec text", () => {
    const s = at({ stage: "fix", track: "spec", pr: pr8, pendingFixInput: "x" });
    const r = transition(s, { type: "stage_ok", stage: "fix", scope: { ok: true }, result: { head_sha: "a".repeat(40), addressed: [] }, body: bad } as ChainEvent);
    expect(r.state.pendingFixInput).toContain("spec or design pull request");
  });
});
