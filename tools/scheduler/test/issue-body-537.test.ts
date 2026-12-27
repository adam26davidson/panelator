import { describe, expect, it } from "vitest";
import type { StageRun } from "../src/adapters/types.ts";
import { initialChainState, issueDescriptionFixText, transition } from "../src/chain/machine.ts";
import { prBodyFailures } from "../src/chain/driver.ts";
import type { ChainEvent, ChainState } from "../src/chain/types.ts";
import { at, commitIn, ghRoutes, impl, plan, setup } from "./helpers/driver-harness.ts";
import { writeClaim } from "../src/state/claims.ts";
import { git } from "./helpers/repo-pair.ts";
import { step } from "../src/chain/driver.ts";

const fn = prBodyFailures as (t: string, i: number, b: string, r?: string) => { reason: string; sentence: string }[];
const REASON = "result: implementation PR body closes another issue";
const sentence = (m: string) => `it holds a closing keyword before another issue's reference: \`${m}\``;

describe("spec 537: prBodyFailures on the issue track (AC-1)", () => {
  it.each(["Closes #7", "", "Closes #7\n\nSee #3", "Fixes o/r#7", "Closes O/R#7", "Resolves https://github.com/o/r/issues/7"])("passes %j", (body) => {
    expect(fn("issue", 7, body, "o/r")).toEqual([]);
  });
  it.each([
    ["Closes #7\n\nThis also fixes #3", "fixes #3"],
    ["Closes #70", "Closes #70"],
    ["Closes x/y#7", "Closes x/y#7"],
    ["Closes #7\nResolves\nhttps://github.com/x/y/issues/7", "Resolves https://github.com/x/y/issues/7"],
  ])("fails %j with %j", (body, match) => {
    expect(fn("issue", 7, body, "o/r")).toEqual([{ reason: REASON, sentence: sentence(match) }]);
  });
  it("reports only the first other-issue match, after allowed ones", () => {
    expect(fn("issue", 7, "Closes #7\nFixes #3\nFixes #4", "o/r")).toHaveLength(1);
    expect(fn("issue", 7, "Closes #7\nFixes #3\nFixes #4", "o/r")[0]!.sentence).toBe(sentence("Fixes #3"));
  });
  it("without repo only #<issue> names the own issue", () => {
    expect(fn("issue", 7, "Closes #7")).toEqual([]);
    expect(fn("issue", 7, "Closes o/r#7")).toHaveLength(1);
  });
  it("leaves the spec track as it was", () => {
    expect(fn("spec", 7, "Closes #7", "o/r")[0]!.reason).toBe("result: spec PR body closes an issue");
  });
});

const pr8 = { number: 8, head_sha: "f".repeat(40) };
const R = "it holds a closing keyword before another issue's reference: `fixes #3`";
const base = (over: Partial<ChainState> = {}): ChainState => ({ ...initialChainState(7), stage: "implement", track: "issue", fixes: 0, ...over });
const ev = (stage: "implement" | "fix", extra: Record<string, unknown> = {}): ChainEvent => ({
  type: "stage_ok", stage, scope: { ok: true },
  result: stage === "implement" ? { pr_number: 8, head_sha: "a".repeat(40), tasks_done: [] } : { head_sha: "a".repeat(40), addressed: [] }, ...extra,
} as ChainEvent);

describe("spec 537: the fix input and the machine (AC-3 to AC-5)", () => {
  it("the text of AC-4", () => {
    expect(issueDescriptionFixText(8, 7, "R")).toBe("The description of pull request #8 fails the scheduler's check: R. Edit the description to correct this, also when this run makes no commit, and change no file for this item. The description of an implementation pull request may hold a closing keyword (`close`, `fix`, `resolve` and their other forms) directly before a reference to its own issue, #7, and before no other issue reference, because GitHub would close that issue when this pull request merges; reword such a sentence so that the keyword no longer stands before the reference.");
  });
  it("an implement result with a failing description goes to fix, spending none", () => {
    const r = transition(base(), ev("implement", { body: { ok: false, reason: R } }));
    expect(r.state).toMatchObject({ stage: "fix", fixes: 0, pr: { number: 8 } });
    expect(r.state.pendingFixInput).toBe(issueDescriptionFixText(8, 7, R));
    expect(r.state.history).toContain(`implement: the description of PR #8 fails its check: ${R}`);
  });
  it("a failing scope: scope text, a blank line, the description text", () => {
    const scope = { ok: false, violations: [{ path: "x.ts", reason: "not in scope" }] };
    const r = transition(base(), ev("implement", { scope, body: { ok: false, reason: R } }));
    expect(r.state.scopeViolations).toBe(1);
    expect(r.state.pendingFixInput).toMatch(/^Diff touches files outside the plan's file scope:\n[\s\S]*\n\n/);
    expect(r.state.pendingFixInput!.endsWith(`\n\n${issueDescriptionFixText(8, 7, R)}`)).toBe(true);
  });
  it("a passing verdict changes nothing", () => {
    const s = base();
    const e = ev("implement");
    expect(transition(s, { ...e, body: { ok: true } } as ChainEvent)).toEqual(transition(s, e));
    const f = base({ stage: "fix", pr: pr8 });
    const fe = ev("fix");
    expect(transition(f, { ...fe, body: { ok: true } } as ChainEvent)).toEqual(transition(f, fe));
  });
});

describe("spec 537: through the driver (AC-2)", () => {
  it("sends an implement result whose body closes another issue to the fix stage", async () => {
    let pushed = "";
    const env = await setup(() => ({ implement: [(run: StageRun) => { pushed = commitIn(run.worktree, { "a.txt": "done\n" }, "implement"); git(run.worktree, "push", "-q", "-u", "origin", "issue-7"); return impl(pushed); }] }),
      (sha) => ghRoutes(sha, { prs: { 9: { headRef: "issue-7", head: () => pushed, body: "Closes #7\n\nThis also fixes #3" } } }));
    const c = at(env.claim, { stage: "implement", plan: plan as never });
    await writeClaim(env.paths, c);
    const s = (await step(env.deps, c)).claim.state;
    expect(s).toMatchObject({ stage: "fix", fixes: 0, pr: { number: 9, head_sha: pushed } });
    expect(s.pendingFixInput).toBe(issueDescriptionFixText(9, 7, R));
    expect(s.history).toContain(`implement: the description of PR #9 fails its check: ${R}`);
    expect(s.history.some((h) => h.includes("failed:"))).toBe(false);
  }, 60_000);
  it("sends an issue-track fix whose body is `Fixes #3` back to the fix stage", async () => {
    const env = await setup((sha) => ({ fix: [{ head_sha: sha, addressed: [] }] }), (sha) => ghRoutes(sha, { prs: { 12: { headRef: "issue-7", head: sha, body: "Fixes #3" } } }));
    const c = at(env.claim, { stage: "fix", track: "issue", plan: plan as never, pr: { number: 12, head_sha: "0".repeat(40) }, fixes: 0, pendingFixInput: "Review requested changes" });
    await writeClaim(env.paths, c);
    const s = (await step(env.deps, c)).claim.state;
    expect(s).toMatchObject({ stage: "fix", fixes: 1 });
    expect(s.pendingFixInput).toBe(issueDescriptionFixText(12, 7, R.replace("fixes", "Fixes")));
    expect(s.history).toContain(`fix: the description of PR #12 fails its check: ${R.replace("fixes", "Fixes")}`);
  }, 60_000);
});
