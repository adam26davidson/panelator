import { describe, expect, it } from "vitest";
import { descriptionFixText, initialChainState, prFixBound, transition } from "../src/chain/machine.ts";
import { prBodyFailures } from "../src/chain/driver.ts";
import type { ChainEvent, ChainState } from "../src/chain/types.ts";

const pr8 = { number: 8, head_sha: "f".repeat(40) };
const sha = "9".repeat(40);
const REASON = "it holds a closing keyword before an issue reference: `Resolves #490`";
const FAILED = "A required check failed:\ntest\nFAIL x";
const at = (over: Partial<ChainState> = {}): ChainState => ({ ...initialChainState(1), stage: "fix", track: "spec", pr: pr8, fixes: 1, rescueRun: false, pendingFixInput: FAILED, ...over });
const bodyBad = { ok: false as const, reason: REASON };
const event = (extra: Record<string, unknown> = {}, head = "a".repeat(40)): ChainEvent => ({ type: "stage_ok", stage: "fix", scope: { ok: true }, result: { head_sha: head, addressed: [] }, ...extra } as ChainEvent);
const verdictEvent = (extra: Record<string, unknown> = {}): ChainEvent => event({
  mainSha: sha, outOfScope: { ok: true },
  result: { head_sha: pr8.head_sha, addressed: [], out_of_scope: { cause: "c", paths: [".github/workflows/ci.yml"] } }, ...extra,
}, pr8.head_sha);
const NOTE = "fix: the description of PR #8 fails its check: " + REASON;

describe("spec 389: prBodyFailures (AC-1)", () => {
  it("spec track: only a closing keyword fails, with the match in one-space form", () => {
    expect(prBodyFailures("spec", 7, "Refs #7")).toEqual([]);
    expect(prBodyFailures("spec", 7, "The spec")).toEqual([]);
    const f = prBodyFailures("spec", 7, "Refs #7\n\nResolves #490's review finding");
    expect(f).toHaveLength(1);
    expect(f[0]!.sentence).toBe("it holds a closing keyword before an issue reference: `Resolves #490`");
    expect(f[0]!.reason).toBe("result: spec PR body closes an issue");
  });
  it("design track: the Refs first line comes first, then the closing keyword", () => {
    expect(prBodyFailures("design", 7, "Refs #7")).toEqual([]);
    const one = prBodyFailures("design", 7, "The design");
    expect(one.map((x) => x.sentence)).toEqual(["it does not start with `Refs #7`"]);
    expect(one[0]!.reason).toBe("result: invalid: design PR body does not start with Refs #7");
    const both = prBodyFailures("design", 7, "The design\nFixes\no/r#7");
    expect(both.map((x) => x.sentence)).toEqual(["it does not start with `Refs #7`", "it holds a closing keyword before an issue reference: `Fixes o/r#7`"]);
    expect(both[1]!.reason).toBe("result: design PR body closes an issue");
  });
});

describe("spec 389: the fix case with a failing description (AC-3, AC-4, AC-6)", () => {
  it("an out_of_scope verdict that blocks without it is ignored and the result is applied as a fix", () => {
    expect(transition(at({ rescueRun: true, rescueFirstRun: true }), verdictEvent()).state.stage).toBe("blocked");
    const r = transition(at({ rescueRun: true, rescueFirstRun: true }), verdictEvent({ body: bodyBad }));
    expect(r.state).toMatchObject({ stage: "fix", fixes: 2 });
    expect(r.state.history).toContain("out_of_scope ignored: the pull request's description fails its check");
    expect(r.state.history).toContain(NOTE);
  });
  it("a failing scope: the fix input is the scope text, a blank line and the description text", () => {
    const scope = { ok: false, violations: [{ path: "x.ts", reason: "not in scope" }] };
    const r = transition(at({ scopeViolations: 0 }), event({ scope, body: bodyBad }));
    const text = descriptionFixText(8, REASON);
    expect(r.state.scopeViolations).toBe(1);
    expect(r.state.pendingFixInput).toMatch(/^Diff touches files outside the plan's file scope:\n[\s\S]*\n\n/);
    expect(r.state.pendingFixInput!.endsWith(`\n\n${text}`)).toBe(true);
    expect(r.actions[0]).toMatchObject({ type: "run_stage", stage: "fix", fixInput: r.state.pendingFixInput });
  });
  it("at the fix bound the escalation of today runs, with the description text as its input", () => {
    const s = at({ fixes: prFixBound(at()) - 1 });
    const r = transition(s, event({ body: bodyBad }));
    expect(r.state).toMatchObject({ stage: "fix", rescueRun: true, specRescues: 1 });
    expect(r.actions[0]).toMatchObject({ type: "run_stage", stage: "fix", fixInput: descriptionFixText(8, REASON) });
  });
  it("a passing description changes nothing", () => {
    for (const ev of [event(), verdictEvent()]) {
      const s = at({ rescueRun: true, rescueFirstRun: true });
      const { body: _b, ...plain } = { ...ev, body: undefined } as Record<string, unknown>;
      expect(transition(s, { ...ev, body: { ok: true } } as ChainEvent)).toEqual(transition(s, plain as ChainEvent));
    }
  });
  it("the text of AC-4", () => {
    expect(descriptionFixText(8, "R")).toBe("The description of pull request #8 fails the scheduler's check: R. Edit the description to correct this, also when this run makes no commit, and change no file for this item. The description of a spec or design pull request holds no closing keyword (`close`, `fix`, `resolve` and their other forms) directly before an issue reference, because GitHub would close that issue when this pull request merges; reword such a sentence so that the keyword no longer stands before the reference.");
  });
});
