import { describe, expect, it } from "vitest";
import { initialChainState, ledgerOf, normalizeChainState } from "../src/chain/machine.ts";
import { cpSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
import { runConsoleEvidence } from "../../hil/src/console-evidence.ts";
import { baseRecord, NOW as HW_NOW } from "../../hardware-check/test/fixtures/records.ts";
import { splitFrontmatter } from "../src/stages/definition.ts";
import { loadSchemas, schemaDir, validate } from "../src/schema/validate.ts";
import { STAGE_PROFILES, implementationProfiles } from "../src/profiles/resolve.ts";
import { agentsDir, repoRoot } from "../src/config.ts";

const finding = {
  what: "duplicate pagination code",
  where: "tools/scheduler/src/github/client.ts:40",
  evidence: "two functions with the same loop",
  noticed_how: "while adding the checks call",
};

describe("finding stops_pipeline (spec 063 AC-1)", () => {
  it("accepts a boolean and rejects other types", () => {
    expect(validate("finding", { ...finding, stops_pipeline: true }).ok).toBe(true);
    expect(validate("finding", { ...finding, stops_pipeline: "yes" }).ok).toBe(false);
  });
});

describe("filer-result stops_pipeline (spec 063 AC-3)", () => {
  const dec = (stops: unknown) => ({ summary: "s", decisions: [{ ref: "1", outcome: "file", reason: "r", issue: { title: "t", body: "b", class: "class:bug", stops_pipeline: stops } }] });
  it("accepts a boolean and rejects other types", () => {
    expect(validate("filer-result", dec(true)).ok).toBe(true);
    expect(validate("filer-result", dec("yes")).ok).toBe(false);
  });
});

describe("filer-result blocked_by and blocked_until (spec 066 AC-1)", () => {
  const issue = { title: "t", body: "b", class: "class:bug" };
  const v = (decision: unknown) => validate("filer-result", { summary: "s", decisions: [decision] }).ok;
  it("accepts either field on a file decision", () => {
    expect(v({ ref: "1", outcome: "file", reason: "r", issue: { ...issue, blocked_by: [132] } })).toBe(true);
    expect(v({ ref: "1", outcome: "file", reason: "r", issue: { ...issue, blocked_until: "an ESP-IDF project exists under firmware/" } })).toBe(true);
  });
  it("rejects both together, and a block on escalate or merge_into", () => {
    expect(v({ ref: "1", outcome: "file", reason: "r", issue: { ...issue, blocked_by: [132], blocked_until: "x" } })).toBe(false);
    const question = { kind: "product", question: "q", options: [{ label: "a", cost: "b" }], recommendation: "a" };
    expect(v({ ref: "1", outcome: "escalate", reason: "r", question, issue })).toBe(true);
    expect(v({ ref: "1", outcome: "escalate", reason: "r", question, issue: { ...issue, blocked_by: [132] } })).toBe(false);
    expect(v({ ref: "1", outcome: "merge_into", reason: "r", issue_number: 4, issue: { ...issue, blocked_until: "x" } })).toBe(false);
  });
  it("rejects an empty, duplicated or non-positive blocked_by", () => {
    for (const blocked_by of [[], [1, 1], [0]]) expect(v({ ref: "1", outcome: "file", reason: "r", issue: { ...issue, blocked_by } })).toBe(false);
  });
});

describe("filer-result top-level blocked_by on a retry (spec 545 AC-1)", () => {
  const v = (decision: unknown) => validate("filer-result", { summary: "s", decisions: [decision] }).ok;
  const retry = { ref: "issue:907", outcome: "retry", reason: "r" };
  it("accepts a retry with blocked_by and rejects the rest", () => {
    expect(v({ ...retry, blocked_by: [1627, 1644] })).toBe(true);
    expect(v({ ...retry, outcome: "defer", blocked_by: [1627] })).toBe(false);
    expect(v({ ref: "1", outcome: "file", reason: "r", issue: { title: "t", body: "b", class: "class:bug" }, blocked_by: [1] })).toBe(false);
    for (const blocked_by of [[], [5, 5], [0]]) expect(v({ ...retry, blocked_by })).toBe(false);
  });
});

describe("plan waiting (spec 391)", () => {
  const waiting = { verdict: "waiting", waits_for: [5], reason: "needs #5" };
  const valid = (value: unknown) => validate("plan-result", value).ok;
  it("accepts positive issue numbers, duplicates and optional findings without domain/tasks", () => {
    expect(valid(waiting)).toBe(true);
    expect(valid({ ...waiting, waits_for: [5, 5], findings: [] })).toBe(true);
  });
  it("rejects missing, empty and malformed prerequisites or reason", () => {
    for (const waits_for of [undefined, [], [0], [-1], [1.5], ["5"], null]) expect(valid({ ...waiting, waits_for })).toBe(false);
    for (const reason of [undefined, "", null, 2]) expect(valid({ ...waiting, reason })).toBe(false);
  });
  it("forbids every other field and waits_for on every other shape", () => {
    for (const [key, value] of Object.entries({ domain: "backend", tasks: [], questions: [], escalation: {}, extra: "" })) {
      expect(valid({ ...waiting, [key]: value })).toBe(false);
    }
    for (const shape of [
      { verdict: "ready", domain: "backend", tasks: [] },
      { verdict: "spec_gap", domain: "backend", tasks: [], questions: ["gap"] },
      { verdict: "spec_first", reason: "new work" },
      { escalation: { kind: "technical", question: "q", options: [{ label: "a", cost: "b" }], recommendation: "a" } },
      { conversation: "settled", decision: "yes" },
    ]) {
      expect(valid(shape)).toBe(true);
      expect(valid({ ...shape, waits_for: [5] })).toBe(false);
    }
  });
  it("accepts only a string open_issues on stage input", () => {
    const input = { issue: { number: 7, title: "t", body: "b" }, spec: "s", result_path: "/r/result.json", profile_instructions: "p" };
    expect(validate("stage-input", input).ok).toBe(true);
    expect(validate("stage-input", { ...input, open_issues: "#5 Type" }).ok).toBe(true);
    expect(validate("stage-input", { ...input, open_issues: [] }).ok).toBe(false);
  });
});

describe("result schemas", () => {
  it('accepts settled conversation turns only with a non-empty decision on every asking stage',()=>{
    for(const name of ['plan-result','implement-result','review-result','fix-result','spec-result','design-result'] as const){
      expect(validate(name,{conversation:'settled',decision:'Use second for simplicity',findings:[finding]}).ok).toBe(true);
      expect(validate(name,{conversation:'settled',decision:''}).ok).toBe(false);
      expect(validate(name,{conversation:'settled',decision:'yes',extra:true}).ok).toBe(false);
    }
  });
  it("accepts a ready plan result", () => {
    const r = validate("plan-result", {
      verdict: "ready",
      domain: "backend",
      tasks: [{ id: "T1", description: "add module", files: ["tools/scheduler/src/a.ts"] }],
    });
    expect(r.ok).toBe(true);
  });

  it("keeps the plan domain enum and the profile directory in step (spec 154 AC-2)", () => {
    const schema = JSON.parse(readFileSync(join(repoRoot, "schemas", "scheduler", "plan-result.json"), "utf8"));
    const ready = schema.oneOf.find((b: any) => b.properties?.verdict?.enum?.includes("ready"));
    const domains: string[] = ready.properties.domain.enum;
    const impl = implementationProfiles(agentsDir);
    expect(STAGE_PROFILES.length).toBeGreaterThan(0);
    expect(impl.length).toBeGreaterThan(0);
    for (const name of STAGE_PROFILES) {
      expect(domains).not.toContain(name);
      const r = validate("plan-result", { verdict: "ready", domain: name, tasks: [{ id: "T1", description: "add module", files: ["tools/scheduler/src/a.ts"] }] });
      expect(r.ok).toBe(false);
    }
    for (const name of impl) expect(domains).toContain(name);
  });

  it("rejects a plan result whose task has no files", () => {
    const r = validate("plan-result", {
      verdict: "ready",
      domain: "backend",
      tasks: [{ id: "T1", description: "add module" }],
    });
    expect(r.ok).toBe(false);
  });

  it("requires questions on a spec_gap verdict", () => {
    expect(validate("plan-result", { verdict: "spec_gap", domain: "backend", tasks: [] }).ok).toBe(false);
    expect(
      validate("plan-result", { verdict: "spec_gap", domain: "backend", tasks: [], questions: ["which port?"] }).ok,
    ).toBe(true);
  });

  it("accepts an implement result", () => {
    expect(
      validate("implement-result", { pr_number: 12, head_sha: "a".repeat(40), tasks_done: ["T1"], findings: [finding] }).ok,
    ).toBe(true);
  });

  it("rejects a review finding without an AC or rule criterion (style nit)", () => {
    const base = { verdict: "changes_requested", declined_to_judge: [] };
    const good = { ...base, findings_on_pr: [{ criterion: "AC-10", file: "x.ts", line: 3, scenario: "diff touches y" }] };
    const rule = { ...base, findings_on_pr: [{ criterion: "rule:AGENTS.md pnpm test", file: "x.ts", line: 3, scenario: "tests not run" }] };
    const nit = { ...base, findings_on_pr: [{ criterion: "style", file: "x.ts", line: 3, scenario: "prefer const" }] };
    expect(validate("review-result", good).ok).toBe(true);
    expect(validate("review-result", rule).ok).toBe(true);
    const r = validate("review-result", nit);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join("\n")).toMatch(/criterion/);
  });

  it("accepts a profile criterion cited as a rule and rejects a bare criterion N (spec 176 AC-4)", () => {
    const result = (criterion: string) => ({ verdict: "changes_requested", declined_to_judge: [], findings_on_pr: [{ criterion, file: "x.md", line: 3, scenario: "an AC is not testable" }] });
    expect(validate("review-result", result("rule:agents/profiles/spec/review-criteria.md criterion 2")).ok).toBe(true);
    const r = validate("review-result", result("criterion 2"));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join("\n")).toMatch(/criterion must match pattern/);
  });

  it("includes the error params in the error string", () => {
    const r = validate("plan-result", {
      verdict: "ready",
      domain: "backend",
      tasks: [{ id: "T1", description: "add module", files: ["a.ts"] }],
      nope: 1,
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join("\n")).toContain('"additionalProperty":"nope"');
  });

  it("rejects a fix result with a short sha", () => {
    expect(validate("fix-result", { head_sha: "abc", addressed: [0] }).ok).toBe(false);
  });

  it("validates a usage record with null cost", () => {
    const ok = validate("usage-record", {
      run_id: "r1", issue: 1, stage: "plan", attempt: 1, outcome: "ok", harness: "pi", model: "openai/gpt-6.1-sol",
      cost_usd: null, input_tokens: 1, output_tokens: 1, cache_read_tokens: 0, cache_write_tokens: 0,
      turns: 1, tool_calls: 0, wall_seconds: 2.5, started_at: "2026-10-12T00:00:00Z", ended_at: "2026-10-12T00:00:02Z",
      events_path: "runs/r1/events.jsonl",
    });
    expect(ok.ok).toBe(true);
  });

  describe("rate_limits (spec 373 AC-2)", () => {
    const base = {
      run_id: "r1", issue: 1, stage: "plan", attempt: 1, outcome: "ok", harness: "claude", model: "claude-fable-5-2",
      cost_usd: 0.1, input_tokens: 1, output_tokens: 1, cache_read_tokens: 0, cache_write_tokens: 0,
      turns: 1, tool_calls: 0, wall_seconds: 2.5, started_at: "2026-10-12T00:00:00Z", ended_at: "2026-10-12T00:00:02Z",
      events_path: "runs/r1/events.jsonl",
    };
    const w = { utilization: 0.31, resets_at: "2026-12-22T18:00:00.000Z" };
    const ok = (rate_limits: unknown) => validate("usage-record", { ...base, rate_limits }).ok;
    it("admits the report, null windows, and no report", () => {
      expect(validate("usage-record", base).ok).toBe(true);
      expect(ok({ at: "2026-12-22T17:01:22.577Z", five_hour: w, seven_day: w })).toBe(true);
      expect(ok({ at: null, five_hour: null, seven_day: null })).toBe(true);
    });
    it("rejects other keys, a negative utilisation and a missing reset", () => {
      expect(ok({ at: null, five_hour: w, seven_day: null, extra: 1 })).toBe(false);
      expect(ok({ at: null, five_hour: { ...w, extra: 1 }, seven_day: null })).toBe(false);
      expect(ok({ at: null, five_hour: { ...w, utilization: -0.1 }, seven_day: null })).toBe(false);
      expect(ok({ at: null, five_hour: { utilization: 0.1 }, seven_day: null })).toBe(false);
      expect(ok({ five_hour: w, seven_day: null })).toBe(false);
    });
  });

  it("accepts chain and standing agent names in usage records (008 AC-3)", () => {
    const rec = (stage: string) => validate("usage-record", {
      run_id: "r1", issue: 1, stage, attempt: 1, outcome: "ok", harness: "claude", model: "claude-fable-5-2",
      cost_usd: 0.1, input_tokens: 1, output_tokens: 1, cache_read_tokens: 0, cache_write_tokens: 0,
      turns: 1, tool_calls: 0, wall_seconds: 2.5, started_at: "2026-10-12T00:00:00Z", ended_at: "2026-10-12T00:00:02Z",
      events_path: "runs/r1/events.jsonl",
    }).ok;
    expect(rec("spec")).toBe(true);
    expect(rec("question-check")).toBe(true);
    expect(rec("action-audit")).toBe(true);
    expect(rec("")).toBe(false);
  });

  it("does not know a claim slot field (spec 034 AC-3)", () => {
    const base = { issue: 7, state: initialChainState(7), worktree: "/tmp/wt", started_at: "2026-10-12T00:00:00Z", last_activity_at: "2026-10-12T00:00:00Z", run_id: null };
    expect(validate("claim", base).ok).toBe(true);
    expect(validate("claim", { ...base, slot: 0 }).ok).toBe(false);
  });

  it("admits hilJudged as a number or null, and not as a string (spec 405 AC-1)", () => {
    const claim = (state: object) => ({ issue: 7, state, worktree: "/tmp/wt", started_at: "2026-10-12T00:00:00Z", last_activity_at: "2026-10-12T00:00:00Z", run_id: null });
    const state = initialChainState(7);
    expect(validate("claim", claim({ ...state, hilJudged: 11 })).ok).toBe(true);
    expect(validate("claim", claim({ ...state, hilJudged: null })).ok).toBe(true);
    expect(validate("claim", claim(state)).ok).toBe(true);
    expect(validate("claim", claim({ ...state, hilJudged: "11" })).ok).toBe(false);
  });

  it("admits hilUnconfirmed as a record, null or absent, and refuses other values (spec 440 AC-5)", () => {
    const claim = (state: object) => ({ issue: 7, state, worktree: "/tmp/wt", started_at: "2026-10-12T00:00:00Z", last_activity_at: "2026-10-12T00:00:00Z", run_id: null });
    const state = initialChainState(7);
    const head = "a".repeat(40);
    expect(validate("claim", claim({ ...state, hilUnconfirmed: { head, runs: [["a"], ["b"]] } })).ok).toBe(true);
    expect(validate("claim", claim({ ...state, hilUnconfirmed: { head, runs: [[]] } })).ok).toBe(true);
    expect(validate("claim", claim({ ...state, hilUnconfirmed: null })).ok).toBe(true);
    expect(validate("claim", claim(state)).ok).toBe(true);
    for (const bad of ["x", { head }, { head, runs: ["a"] }, { head, runs: [[1]] }, { head, runs: [], extra: 1 }, { runs: [] }]) {
      expect(validate("claim", claim({ ...state, hilUnconfirmed: bad })).ok).toBe(false);
    }
  });

  it("types the claim's priority hold and pending invocation, closed to unknown properties (spec 370 AC-6)", () => {
    const base = { issue: 7, state: initialChainState(7), worktree: "/tmp/wt", started_at: "2026-10-12T00:00:00Z", last_activity_at: "2026-10-12T00:00:00Z", run_id: null };
    const hold = { held_since: "2026-10-12T01:00:00Z", reason: "launch-order", accumulated_ms: 0 };
    expect(validate("claim", { ...base, priority_hold: hold }).ok).toBe(true);
    expect(validate("claim", { ...base, priority_hold: { ...hold, held_since: null } }).ok).toBe(true);
    expect(validate("claim", { ...base, priority_hold: { ...hold, held_since: 5 } }).ok).toBe(false);
    expect(validate("claim", { ...base, priority_hold: { ...hold, reason: "other" } }).ok).toBe(false);
    expect(validate("claim", { ...base, priority_hold: { ...hold, accumulated_ms: "0" } }).ok).toBe(false);
    expect(validate("claim", { ...base, priority_hold: { ...hold, extra: 1 } }).ok).toBe(false);
    expect(validate("claim", { ...base, pending_invocation: { stage: "implement" } }).ok).toBe(false);
    expect(validate("claim", { ...base, pending_invocation: 3 }).ok).toBe(false);
    expect(validate("claim", { ...base, completed_run: { run_id: "r", stage: "review" } }).ok).toBe(true);
    expect(validate("claim", { ...base, completed_run: { run_id: 1, stage: "review" } }).ok).toBe(false);
  });

  it("does not know an issue.claimed slot field (spec 095 AC-2)", () => {
    const env = (payload: unknown) => ({ id: "e1", at: "2026-10-12T00:00:00.000Z", kind: "issue.claimed", issue: 7, payload });
    expect(validate("event", env({})).ok).toBe(true);
    expect(validate("event", env({ slot: 0 })).ok).toBe(false);
  });

  it("validates a claim record and its chain state (spec 006 C12)", () => {
    const claim = (state: unknown) => validate("claim", {
      issue: 7, state, worktree: "/tmp/wt", started_at: "2026-10-12T00:00:00Z", last_activity_at: "2026-10-12T00:00:00Z", run_id: null,
    }).ok;
    expect(claim({ ...initialChainState(7), stage: "plan" })).toBe(true);
    expect(claim({ stage: "plan" })).toBe(false);
    // Spec 040 AC-7: held work is a list of branch and head entries.
    const entry = { branch: "issue-7", head: "a".repeat(40) };
    expect(claim({ ...initialChainState(7), heldWork: [] })).toBe(true);
    expect(claim({ ...initialChainState(7), heldWork: [entry, { branch: "spec-7", head: "b".repeat(40) }] })).toBe(true);
    expect(claim({ ...initialChainState(7), heldWork: [{ ...entry, carried: "max budget reached" }] })).toBe(true);
    expect(claim({ ...initialChainState(7), heldWork: [{ ...entry, carried: 1 }] })).toBe(false);
    expect(claim({ ...initialChainState(7), heldWork: null })).toBe(false);
    expect(claim({ ...initialChainState(7), heldWork: entry })).toBe(false);
    expect(claim({ ...initialChainState(7), heldWork: [{ branch: "issue-7" }] })).toBe(false);
    expect(claim({ ...initialChainState(7), heldWork: [{ ...entry, extra: 1 }] })).toBe(false);
    expect(claim({ ...initialChainState(7), stage: "needs-human" })).toBe(false);
    expect(claim({ ...initialChainState(7), history: ["x".repeat(4001)] })).toBe(false);
  });

  it("reports unknown schema names", () => {
    expect(() => validate("nope", {})).toThrow(/unknown schema/);
  });
});

describe("spec 006 schemas", () => {
  const q = { kind: "technical", question: "WAMR or wasm3?", options: [{ label: "WAMR", cost: "keeps AOT" }, { label: "wasm3", cost: "slower" }], recommendation: "WAMR" };
  const sha = "a".repeat(40);

  it("review escalate requires an escalation object (AC-8, review focus 3)", () => {
    expect(validate("review-result", { verdict: "escalate", findings_on_pr: [], declined_to_judge: [] }).ok).toBe(false);
    expect(validate("review-result", { verdict: "escalate", findings_on_pr: [], declined_to_judge: [], escalation: q }).ok).toBe(true);
    expect(validate("review-result", { verdict: "approve", findings_on_pr: [], declined_to_judge: [] }).ok).toBe(true);
  });

  it("spec-result: revised needs spec_path, pr_number, head_sha; question needs question (AC-21)", () => {
    const revised = { verdict: "revised", spec_path: "specs/006-no-human-stops/spec.md", pr_number: 3, head_sha: sha };
    expect(validate("spec-result", revised).ok).toBe(true);
    expect(validate("spec-result", { ...revised, spec_path: undefined }).ok).toBe(false);
    expect(validate("spec-result", { ...revised, spec_path: "docs/x.md" }).ok).toBe(false);
    expect(validate("spec-result", { verdict: "question", question: q }).ok).toBe(true);
    expect(validate("spec-result", { verdict: "question" }).ok).toBe(false);
  });

  it("question-check-result is send or decide_yourself with reasoning (AC-12)", () => {
    expect(validate("question-check-result", { verdict: "send", reasoning: "needs the maintainer" }).ok).toBe(true);
    expect(validate("question-check-result", { verdict: "decide_yourself", reasoning: "r" }).ok).toBe(true);
    expect(validate("question-check-result", { verdict: "maybe", reasoning: "r" }).ok).toBe(false);
    expect(validate("question-check-result", { verdict: "send" }).ok).toBe(false);
  });

  it("question-check-result and question carry an optional boolean protected_change (spec 121 AC-1, AC-2)", () => {
    const check = (verdict: string, protected_change: unknown) => validate("question-check-result", { verdict, reasoning: "r", protected_change }).ok;
    expect(check("send", true)).toBe(true);
    expect(check("decide_yourself", true)).toBe(true);
    expect(check("incomplete", true)).toBe(true);
    expect(check("send", "yes")).toBe(false);
    expect(validate("question", { ...q, protected_change: true }).ok).toBe(true);
    expect(validate("question", { ...q, protected_change: "yes" }).ok).toBe(false);
    expect(validate("spec-result", { verdict: "question", question: { ...q, protected_change: true } }).ok).toBe(true);
  });

  it("question-check-result accepts incomplete without a question (spec 067 AC-3)", () => {
    expect(validate("question-check-result", { verdict: "incomplete", reasoning: "a credential request must give name, provider, access, setup" }).ok).toBe(true);
  });

  it("question carries an optional request whose completeness is not the schema's (spec 067 AC-1)", () => {
    const withRequest = (request: unknown) => validate("question", { ...q, kind: "capability", request }).ok;
    expect(withRequest({ type: "credential", name: "n", provider: "p", access: ["a"], setup: ["1. do"] })).toBe(true);
    expect(withRequest({ type: "funds", amount_usd: 5, purpose: "p", charter_goal: "g" })).toBe(true);
    expect(withRequest({ type: "first_contact", party: "p", channel: "c", why: "w", message: "m" })).toBe(true);
    expect(withRequest({ type: "credential" })).toBe(true);
    expect(withRequest({ type: "bribe" })).toBe(false);
    expect(withRequest({ type: "funds", extra: 1 })).toBe(false);
    expect(withRequest({ name: "n" })).toBe(false);
    expect(validate("question", q).ok).toBe(true);
  });

  it("claim accepts approvals and a refusal episode, and an old claim without them (spec 352 AC-8)", () => {
    const claim = (state: unknown) => validate("claim", { issue: 7, state, worktree: "/w", started_at: "2026-10-12T00:00:00Z", last_activity_at: "2026-10-12T00:00:00Z", run_id: null }).ok;
    const approvals = { pr: 9, head_sha: sha, normal: true, security: false };
    const refusal = { phase: "waiting", pr: 9, head_sha: sha, main_sha: sha, mergeable_state: "blocked", detail: "d", count: 1, since: "2026-10-12T00:00:00Z", next_poll_at: null };
    expect(claim({ ...initialChainState(7), approvals, refusal })).toBe(true);
    const { approvals: _a, refusal: _r, ...old } = initialChainState(7);
    expect(claim(old)).toBe(true);
    expect(normalizeChainState(old)).toMatchObject({ approvals: null, refusal: null });
    expect(claim({ ...initialChainState(7), refusal: { ...refusal, phase: "other" } })).toBe(false);
    expect(claim({ ...initialChainState(7), approvals: { pr: 9 } })).toBe(false);
  });

  it("claim and ledger accept incompleteRequests (spec 067 AC-2)", () => {
    const claim = (state: unknown) => validate("claim", { issue: 7, state, worktree: "/w", started_at: "2026-10-12T00:00:00Z", last_activity_at: "2026-10-12T00:00:00Z", run_id: null }).ok;
    expect(claim({ ...initialChainState(7), incompleteRequests: 1 })).toBe(true);
    expect(validate("escalation-ledger", { ...ledgerOf(initialChainState(7)), incompleteRequests: 1 }).ok).toBe(true);
    expect(validate("escalation-ledger", { ...ledgerOf(initialChainState(7)), incompleteRequests: -1 }).ok).toBe(false);
  });

  it("claim and ledger accept prMerged, a boolean (spec 493 AC-3)", () => {
    const claim = (state: unknown) => validate("claim", { issue: 7, state, worktree: "/w", started_at: "2026-10-12T00:00:00Z", last_activity_at: "2026-10-12T00:00:00Z", run_id: null }).ok;
    expect(claim({ ...initialChainState(7), prMerged: true })).toBe(true);
    expect(claim({ ...initialChainState(7), prMerged: 1 })).toBe(false);
    expect(validate("escalation-ledger", { ...ledgerOf(initialChainState(7)), prMerged: true }).ok).toBe(true);
    expect(validate("escalation-ledger", { ...ledgerOf(initialChainState(7)), prMerged: 1 }).ok).toBe(false);
  });

  it("question options need label and cost", () => {
    expect(validate("question", q).ok).toBe(true);
    expect(validate("question", { ...q, options: [{ label: "x" }] }).ok).toBe(false);
  });

  it("plan, implement and fix results may carry an escalation instead of their fields, never of kind other (AC-17)", () => {
    expect(validate("implement-result", { escalation: { ...q, kind: "capability" } }).ok).toBe(true);
    expect(validate("implement-result", { escalation: { ...q, kind: "other" } }).ok).toBe(false);
    expect(validate("implement-result", { tasks_done: [] }).ok).toBe(false);
    expect(validate("fix-result", { escalation: q, findings: [finding] }).ok).toBe(true);
    expect(validate("fix-result", { escalation: { ...q, kind: "other" } }).ok).toBe(false);
    expect(validate("fix-result", { addressed: [] }).ok).toBe(false);
    expect(validate("implement-result", { pr_number: 1, head_sha: sha, tasks_done: [] }).ok).toBe(true);
  });

  it("a plan result holding only an escalation validates; spec_gap still needs questions (AC-17, review focus 9)", () => {
    expect(validate("plan-result", { escalation: q }).ok).toBe(true);
    expect(validate("plan-result", { verdict: "spec_gap", domain: "backend", tasks: [] }).ok).toBe(false);
    expect(validate("plan-result", { verdict: "spec_gap", domain: "backend", tasks: [], questions: ["why?"] }).ok).toBe(true);
  });

  const ledger = { rescues: 1, specRescues: 0, replans: 1, specRevisions: 2, specAnswers: 0, decideReturns: 1, history: ["plan attempt 1 failed: x"] };
  const paused = {
    issue: 7, phase: "paused", state: { stage: "waiting" }, question: q, asking_stage: "plan", nonce: "abc123",
    question_comment_id: 99, asked_at: "2026-10-27T10:00:00Z", reminded: false, answer: null, reply_comment_id: null,
  };

  it("paused requires phase, nonce, question_comment_id and asked_at, the last two nullable", () => {
    expect(validate("paused", paused).ok).toBe(true);
    expect(validate("paused", { ...paused, phase: "pausing", question_comment_id: null, asked_at: null }).ok).toBe(true);
    for (const k of ["phase", "nonce", "question_comment_id", "asked_at"]) {
      const { [k]: _omit, ...rest } = paused as Record<string, unknown>;
      expect(validate("paused", rest).ok, k).toBe(false);
    }
    expect(validate("paused", { ...paused, phase: "later" }).ok).toBe(false);
  });

  it("escalation-ledger round-trips a full record and rejects a partial one", () => {
    expect(validate("escalation-ledger", ledger).ok).toBe(true);
    expect(validate("escalation-ledger", JSON.parse(JSON.stringify(ledger))).ok).toBe(true);
    const { history: _h, ...partial } = ledger;
    expect(validate("escalation-ledger", partial).ok).toBe(false);
  });

  it("question-log-entry accepts question_comment_id and reply_comment_id", () => {
    const e = { issue: 7, at: "2026-10-27T10:00:00Z", event: "answered", asking_stage: "plan", question_comment_id: 99, reply_comment_id: 101, question: q, answer: "WAMR" };
    expect(validate("question-log-entry", e).ok).toBe(true);
    expect(validate("question-log-entry", { ...e, event: "guessed" }).ok).toBe(false);
  });
});

describe("spec 029 schemas", () => {
  const q = { kind: "product", question: "Ship it?", options: [{ label: "yes", cost: "c" }], recommendation: "yes" };
  const sha = "a".repeat(40);
  const screen = { name: "home", stories: ["home--default"], renders: ["home.png", "home.mobile.png", "home.tablet.png"] };
  const designed = { verdict: "designed", spec_path: "specs/030-console/spec.md", pr_number: 5, head_sha: sha, screens: [screen], findings: [] };

  it("design-result accepts a full designed result and a question", () => {
    expect(validate("design-result", designed).ok).toBe(true);
    expect(validate("design-result", { verdict: "question", question: q, findings: [] }).ok).toBe(true);
  });
  it("design-result rejects a screen with two renders or no stories, a missing field and an unknown property", () => {
    expect(validate("design-result", { ...designed, screens: [{ ...screen, renders: ["a.png", "b.png"] }] }).ok).toBe(false);
    expect(validate("design-result", { ...designed, screens: [{ ...screen, stories: [] }] }).ok).toBe(false);
    expect(validate("design-result", { ...designed, screens: undefined }).ok).toBe(false);
    expect(validate("design-result", { ...designed, extra: 1 }).ok).toBe(false);
    expect(validate("design-result", { verdict: "question" }).ok).toBe(false);
  });
  it("stage-input accepts spec_path, design_problem and viewports", () => {
    const base = { issue: { number: 1, title: "t", body: "b" }, spec: "s", result_path: "/r", profile_instructions: "p" };
    expect(validate("stage-input", { ...base, spec_path: "specs/030-console/spec.md", design_problem: "missing", viewports: "mobile 390x844" }).ok).toBe(true);
    expect(validate("stage-input", { ...base, spec_path: 3 }).ok).toBe(false);
  });
  it("stage-input accepts rig_evidence as a string only (spec 426)", () => {
    const base = { issue: { number: 1, title: "t", body: "b" }, spec: "s", result_path: "/r", profile_instructions: "p" };
    expect(validate("stage-input", { ...base, rig_evidence: "Rig evidence (x" }).ok).toBe(true);
    expect(validate("stage-input", { ...base, rig_evidence: 3 }).ok).toBe(false);
  });
  it("stage-input accepts named_answers as a string only (spec 395)", () => {
    const base = { issue: { number: 1, title: "t", body: "b" }, spec: "s", result_path: "/r", profile_instructions: "p" };
    expect(validate("stage-input", { ...base, named_answers: "#101 (asked on #447): NOT verified (x)" }).ok).toBe(true);
    expect(validate("stage-input", { ...base, named_answers: 3 }).ok).toBe(false);
  });
  it("stage-input accepts spec_number and adr_number as strings only (spec 065)", () => {
    const base = { issue: { number: 1, title: "t", body: "b" }, spec: "s", result_path: "/r", profile_instructions: "p" };
    expect(validate("stage-input", { ...base, spec_number: "065", adr_number: "0011" }).ok).toBe(true);
    expect(validate("stage-input", { ...base, spec_number: 65 }).ok).toBe(false);
    expect(validate("stage-input", { ...base, adr_number: 11 }).ok).toBe(false);
  });
  it("claim accepts the reservation of spec 065 and rejects a string number", () => {
    const claim = (state: unknown) => validate("claim", { issue: 7, state, worktree: "/w", started_at: "2026-10-12T00:00:00Z", last_activity_at: "2026-10-12T00:00:00Z", run_id: null }).ok;
    expect(claim({ ...initialChainState(7), reserved: { spec: 65, adr: 11 } })).toBe(true);
    expect(claim({ ...initialChainState(7), reserved: { spec: null, adr: null } })).toBe(true);
    expect(claim({ ...initialChainState(7), reserved: { spec: "065", adr: null } })).toBe(false);
  });
  it("stage-input accepts review_tree as an optional string only (spec 401 AC-5)", () => {
    const base = { issue: { number: 1, title: "t", body: "b" }, spec: "s", result_path: "/r", profile_instructions: "p" };
    expect(validate("stage-input", base).ok).toBe(true);
    expect(validate("stage-input", { ...base, review_tree: "Review worktree HEAD: abc" }).ok).toBe(true);
    for (const review_tree of [3, {}, [], null]) expect(validate("stage-input", { ...base, review_tree }).ok).toBe(false);
  });
  it("stage-input accepts resume_tree as a string only (spec 205 AC-4)", () => {
    const base = { issue: { number: 1, title: "t", body: "b" }, spec: "s", result_path: "/r", profile_instructions: "p" };
    expect(validate("stage-input", { ...base, resume_tree: "`origin/main` moved" }).ok).toBe(true);
    expect(validate("stage-input", { ...base, resume_tree: 3 }).ok).toBe(false);
  });
  it("stage-input accepts pr_files and pr_diff_path as strings only (spec 300 AC-5)", () => {
    const base = { issue: { number: 1, title: "t", body: "b" }, spec: "s", result_path: "/r", profile_instructions: "p" };
    expect(validate("stage-input", { ...base, pr_files: "A\ta.txt", pr_diff_path: "/r/pr.diff" }).ok).toBe(true);
    expect(validate("stage-input", { ...base, pr_files: ["a.txt"] }).ok).toBe(false);
    expect(validate("stage-input", { ...base, pr_diff_path: 3 }).ok).toBe(false);
  });
  it("stage-input accepts listed_paths and sensitive_globs as strings only (spec 305 AC-4)", () => {
    const base = { issue: { number: 1, title: "t", body: "b" }, spec: "s", result_path: "/r", profile_instructions: "p" };
    expect(validate("stage-input", { ...base, listed_paths: "- `a.txt` (file, 2 bytes)", sensitive_globs: "- `agents/`" }).ok).toBe(true);
    expect(validate("stage-input", { ...base, listed_paths: ["a"] }).ok).toBe(false);
    expect(validate("stage-input", { ...base, sensitive_globs: 3 }).ok).toBe(false);
  });
  it("stage-input accepts cited_paths as an optional string only (spec 307 AC-4)", () => {
    const base = { issue: { number: 1, title: "t", body: "b" }, spec: "s", result_path: "/r", profile_instructions: "p" };
    expect(validate("stage-input", base).ok).toBe(true);
    expect(validate("stage-input", { ...base, cited_paths: "- `a.txt` (file, 2 bytes)" }).ok).toBe(true);
    expect(validate("stage-input", { ...base, cited_paths: ["a"] }).ok).toBe(false);
    expect(validate("stage-input", { ...base, cited_paths: 3 }).ok).toBe(false);
  });
  it("stage-input accepts reported_actions as a string only (spec 062)", () => {
    const base = { issue: { number: 1, title: "t", body: "b" }, spec: "s", result_path: "/r", profile_instructions: "p" };
    expect(validate("stage-input", { ...base, reported_actions: "#1 (capability, answered t): Question: q Answer: a" }).ok).toBe(true);
    expect(validate("stage-input", { ...base, reported_actions: 3 }).ok).toBe(false);
  });
  it("claim, paused, question log and ledger accept the design stage, track and counters", () => {
    const claim = (state: unknown) => validate("claim", { issue: 7, state, worktree: "/w", started_at: "2026-10-12T00:00:00Z", last_activity_at: "2026-10-12T00:00:00Z", run_id: null }).ok;
    expect(claim({ ...initialChainState(7), stage: "design", track: "design", designProblem: "x", designRevisions: 1, askingStage: "design", resumeStage: "design" })).toBe(true);
    expect(claim({ ...initialChainState(7), track: "elsewhere" })).toBe(false);
    const ledger = ledgerOf(initialChainState(7));
    expect(validate("escalation-ledger", { ...ledger, designRevisions: 2 }).ok).toBe(true);
    const { designRevisions: _omitted, ...old } = ledger;
    expect(validate("escalation-ledger", old).ok).toBe(true);
    expect(validate("escalation-ledger", { ...ledger, designRevisions: -1 }).ok).toBe(false);
  });
});

describe("standing definition schema", () => {
  const dir = "agents/standing";
  it("accepts every checked-in standing agent", () => {
    const files = readdirSync(dir).filter(f => f.endsWith(".md"));
    expect(files).toEqual(expect.arrayContaining(["action-audit.md", "findings-filer.md"]));
    for (const f of files) {
      const fm = parse(splitFrontmatter(readFileSync(join(dir, f), "utf8")).frontmatter);
      expect(validate("standing-definition", fm)).toEqual({ ok: true });
    }
  });
  const fm = {
    name: "test", kind: "standing", trigger: { schedule: "1d", events: ["merge"] }, harness: "claude", model: "test",
    tier: "strong", bounds: { timeout_min: 10, max_turns: 10, max_cost_usd: 1 }, permission: "no-prompt",
    worktree: "none", profile: "none", input: "audit-input", output: "standing-result",
  };
  const { name: _name, ...noName } = fm;
  const P = '"^[a-z][a-z0-9-]*$" {"pattern":"^[a-z][a-z0-9-]*$"}';
  it("accepts the fixture", () => expect(validate("standing-definition", fm)).toEqual({ ok: true }));
  it.each<[string, unknown, string]>([
    ["unknown key", { ...fm, unknown: true }, '/ must NOT have additional properties {"additionalProperty":"unknown"}'],
    ["missing name", noName, `/ must have required property 'name' {"missingProperty":"name"}`],
    ["worktree", { ...fm, worktree: "issue" }, "/worktree must be equal to one of the allowed values"],
    ["effort", { ...fm, effort: 3 }, '/effort must be string {"type":"string"}'],
    ["name pattern", { ...fm, name: "Bad Name" }, `/name must match pattern ${P}`],
    ["empty profile", { ...fm, profile: "" }, `/profile must match pattern ${P}`],
    ["kind", { ...fm, kind: "wrong" }, "/kind must be equal to constant"],
    ["empty trigger", { ...fm, trigger: {} }, '/trigger must NOT have fewer than 1 properties {"limit":1}'],
    ["trigger key", { ...fm, trigger: { schedule: "1d", foo: 1 } }, '/trigger must NOT have additional properties {"additionalProperty":"foo"}'],
    ["empty events", { ...fm, trigger: { events: [] } }, '/trigger/events must NOT have fewer than 1 items {"limit":1}'],
    ["schedule syntax", { ...fm, trigger: { schedule: "soon" } }, "/trigger/schedule must match pattern"],
    ["trigger array", { ...fm, trigger: ["merge"] }, '/trigger must be object {"type":"object"}'],
    ["bounds extra", { ...fm, bounds: { ...fm.bounds, extra: 1 } }, "/bounds must NOT have additional properties"],
    ["bounds missing", { ...fm, bounds: { timeout_min: 10, max_cost_usd: 1 } }, "/bounds must have required property 'max_turns'"],
    ["bounds zero", { ...fm, bounds: { ...fm.bounds, max_cost_usd: 0 } }, "/bounds/max_cost_usd must be > 0"],
  ])("rejects %s", (_n, data, msg) => {
    const r = validate("standing-definition", data);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.some(e => e.startsWith(msg))).toBe(true);
  });
});

describe("spec 060 schemas", () => {
  const fix = { head_sha: "a".repeat(40), addressed: [] };
  it("fix-result accepts an optional spec_path beside head_sha only, in the spec result's pattern (spec 071 AC-5)", () => {
    const fix = { head_sha: "a".repeat(40), addressed: [0] };
    expect(validate("fix-result", fix).ok).toBe(true);
    expect(validate("fix-result", { ...fix, spec_path: "specs/031-x/spec.md" }).ok).toBe(true);
    expect(validate("fix-result", { ...fix, spec_path: "specs/31-x/spec.md" }).ok).toBe(false);
    expect(validate("fix-result", { ...fix, spec_path: "docs/x.md" }).ok).toBe(false);
    const q = { kind: "product", question: "q", options: [{ label: "a", cost: "c" }], recommendation: "a" };
    expect(validate("fix-result", { escalation: q, spec_path: "specs/031-x/spec.md" }).ok).toBe(false);
  });
  it("fix-result accepts out_of_scope with a cause and at least one path, and rejects an empty list or a missing cause", () => {
    const ok = { ...fix, out_of_scope: { cause: "chromium is missing", paths: [".github/workflows/ci.yml"] } };
    expect(validate("fix-result", ok)).toEqual({ ok: true });
    expect(validate("fix-result", { ...fix, out_of_scope: { cause: "x", paths: [] } }).ok).toBe(false);
    expect(validate("fix-result", { ...fix, out_of_scope: { cause: "", paths: ["a"] } }).ok).toBe(false);
    expect(validate("fix-result", { ...fix, out_of_scope: { paths: ["a"] } }).ok).toBe(false);
  });
  it("blocked accepts both conditions and rejects an unknown kind", () => {
    const base = { issue: 7, state: {}, worktree: "/w", since: "2026-11-14T00:00:00Z", pr: { number: 8, head_sha: "f".repeat(40) } };
    expect(validate("blocked", { ...base, condition: { kind: "main_green", check: "test", main_sha: "a" } })).toEqual({ ok: true });
    expect(validate("blocked", { ...base, condition: { kind: "paths", paths: ["a"], main_sha: "a" }, last_check: null })).toEqual({ ok: true });
    const green = { ...base, condition: { kind: "main_green", check: "test", main_sha: "a" } };
    expect(validate("blocked", { ...green, check_pending: true })).toEqual({ ok: true });
    expect(validate("blocked", { ...green, check_pending: false })).toEqual({ ok: true });
    expect(validate("blocked", { ...green, check_pending: "yes" }).ok).toBe(false);
    expect(validate("blocked", { ...base, condition: { kind: "other" } }).ok).toBe(false);
    expect(validate("blocked", { ...base, condition: { kind: "paths", paths: [], main_sha: "a" } }).ok).toBe(false);
  });
});

describe("scheduler records use their schemas (spec 086)", () => {
  const at = "2026-11-19T00:00:00.000Z";
  const msgs = (r: ReturnType<typeof validate>) => (r.ok ? "" : r.errors.join("; "));
  it("accepts every definition of agents/parameters.yaml (AC-3)", () => {
    const defs = parse(readFileSync("agents/parameters.yaml", "utf8")) as unknown[];
    for (const d of defs) expect(validate("parameter-definition", d)).toEqual({ ok: true });
  });
  it("accepts a full agent state (AC-6)", () => {
    const state = {
      last_run: { at, run_id: "r", outcome: "done" }, next_run: at, pending_events: [{ event: "e", payload: { a: 1 }, at }, { event: "f", at }],
      paused: true, paused_by: "maintainer", failures: 1, summary: "s", removed_at: at, running: { run_id: "r", started_at: at }, postponed_until: at, limit_wait: true,
      outage: { since: at, count: 2, last: at, alarmed: false, past_ceiling: { since: at, failures: 1 }, ceiling: true },
    };
    expect(validate("agent-state", state)).toEqual({ ok: true });
  });
  it("checks proposed actions through standing-result (AC-7)", () => {
    const r = (a: unknown) => ({ summary: "s", actions: [a] });
    const act = { kind: "run_agent", args: { name: "x" }, why: "a reason of twenty chars or more" };
    expect(validate("standing-result", r(act))).toEqual({ ok: true });
    expect(msgs(validate("standing-result", r({ ...act, why: "short" })))).toBe('/actions/0/why must NOT have fewer than 20 characters {"limit":20}');
    expect(msgs(validate("standing-result", r({ ...act, args: [] })))).toBe('/actions/0/args must be object {"type":"object"}');
  });
  it("accepts representative parameters and action-log-entry records", () => {
    expect(validate("parameters", { x: { value: 1, mode: "auto", set_by: "default", at } })).toEqual({ ok: true });
    const row = { id: "i", at, agent: "a", run_id: "r", kind: "k", args: {}, why: "x", status: "applied", undo: { kind: "k", args: {} }, undoes: "j" };
    expect(validate("action-log-entry", row)).toEqual({ ok: true });
    expect(validate("action-log-entry", { ...row, undo: null })).toEqual({ ok: true });
  });
  it("describes every triage-entry field (AC-10)", () => {
    const min = { ref: "1", outcome: "file", reason: "r", run_id: "x", at };
    const full = { ...min, issue: 1, advisory: "a", failed: false, finding: { what: "w" }, attempt: 1, failure: "error", held: false, capability_issue: 2, rests_on_pr: 3, stops_pipeline: true, blocked_by: [1], blocked_until: at, rests_on_pr_state: "merged", reoffered: true };
    expect(validate("triage-entry", min)).toEqual({ ok: true });
    expect(validate("triage-entry", full)).toEqual({ ok: true });
    expect(msgs(validate("triage-entry", { ...min, foo: 1 }))).toBe('/ must NOT have additional properties {"additionalProperty":"foo"}');
    expect(msgs(validate("triage-entry", { ...min, failure: "other" }))).toMatch(/^\/failure must be equal to one of the allowed values/);
    expect(msgs(validate("triage-entry", { ...min, blocked_by: [0] }))).toBe('/blocked_by/0 must be >= 1 {"comparison":">=","limit":1}');
  });
});

describe("contacts-log-entry (spec 083 AC-3)", () => {
  const at = "2026-11-19T00:00:00.000Z";
  const refused = { at, event: "refused", actor: "implement", run_id: null, party: "github:other", command: ["issue", "create"] };
  const entry = { party: "github:other", channel: "github", approved_at: at, question_comment_id: 5, issue: 3 };
  const removed = { at, event: "removed", actor: "maintainer", party: "github:other", entry };
  it("accepts both shapes and rejects a mix or extra fields", () => {
    expect(validate("contacts-log-entry", refused)).toEqual({ ok: true });
    expect(validate("contacts-log-entry", removed)).toEqual({ ok: true });
    expect(validate("contacts-log-entry", { ...refused, entry }).ok).toBe(false);
    expect(validate("contacts-log-entry", { ...removed, actor: "x" }).ok).toBe(false);
    expect(validate("contacts-log-entry", { ...refused, at: "yesterday" }).ok).toBe(false);
  });
});

describe("host schema (spec 100)", () => {
  const good = { paused: { since: "2026-11-01T00:00:00Z", cause: "ENOSPC", probes: 1, next_probe_at: "2026-11-01T00:01:00Z", notified: false }, last_seen_at: null, downtime: [{ from: "2026-11-01T00:00:00Z", to: "2026-11-01T01:00:00Z", reason: "host" }] };
  it("accepts a full state", () => expect(validate("host", good).ok).toBe(true));
  it("rejects an unknown field and a bad reason", () => {
    expect(validate("host", { ...good, extra: 1 }).ok).toBe(false);
    expect(validate("host", { ...good, downtime: [{ ...good.downtime[0], reason: "nap" }] }).ok).toBe(false);
  });
});

describe("hardware console evidence schemas (spec 446 AC-4, AC-6)", () => {
  const doc = () => {
    const out: string[] = [];
    runConsoleEvidence(["--history", "h"], {
      env: {}, now: () => HW_NOW, port: { env: {}, prefixes: [], list: () => [], exists: () => false },
      record: () => ({ ok: true, value: baseRecord() }), openHistory: () => ({ read: () => null, write: () => {} }), out: (s) => out.push(s), err: () => {},
    });
    return JSON.parse(out.join(""));
  };
  const snap = { generated_at: "t", repo: "a/b", tick_s: 45, questions: [], current: [], next_tick_at: null, up_next: [], tiles: { merged_per_week: null, issue_to_merge_days: null, rework_per_merge: null, aws: { actual_usd: null, forecast_usd: null, cap_usd: null } }, metrics: null, actions: [], agents: [], parameters: [], changes: [] };
  it("accepts a document and refuses an extra key, an unlisted string, a seventeenth observation and version 4", () => {
    const d = doc();
    expect(validate("hardware-console-evidence", d)).toEqual({ ok: true });
    const bad = (f: (x: any) => void) => { const x = structuredClone(d); f(x); return validate("hardware-console-evidence", x).ok; };
    expect(bad((x) => { x.extra = 1; })).toBe(false);
    expect(bad((x) => { x.summary.prototype.stage = "CANARY"; })).toBe(false);
    expect(bad((x) => { x.observations = Array.from({ length: 17 }, () => ({ observed_at: "2026-12-24T12:00:00.000Z", serial: "absent" })); })).toBe(false);
    expect(bad((x) => { x.summary.version = 4; })).toBe(false);
  });
  it("the snapshot's hardware key is optional and strict", () => {
    const d = doc();
    const read = { state: "ok", at: "2026-12-24T12:00:00.000Z" };
    expect(validate("console-state", snap).ok).toBe(true);
    expect(validate("console-state", { ...snap, hardware: { read, evidence: d } }).ok).toBe(true);
    expect(validate("console-state", { ...snap, hardware: { read: { state: "failed", at: read.at, reason: "timeout" }, evidence: null } }).ok).toBe(true);
    expect(validate("console-state", { ...snap, hardware: { read: { state: "failed", at: read.at, reason: "other" }, evidence: null } }).ok).toBe(false);
    expect(validate("console-state", { ...snap, hardware: { read, evidence: d, extra: 1 } }).ok).toBe(false);
    expect(validate("console-state", { ...snap, hardware: { read } }).ok).toBe(false);
  });
});

describe("console schemas (spec 051)", () => {
  it("accepts a change and an empty snapshot, rejects a stray field", () => {
    expect(validate("console-change", { id: 1, at: "2026-11-22T00:00:00Z", by: "me", kind: "pause_agent", args: { name: "x" } }).ok).toBe(true);
    expect(validate("console-change", { id: 1, at: "t", by: "me", kind: "k", args: {}, extra: 1 }).ok).toBe(false);
    const snap = { generated_at: "t", repo: "a/b", tick_s: 45, questions: [], current: [], next_tick_at: null, up_next: [], tiles: { merged_per_week: null, issue_to_merge_days: null, rework_per_merge: null, aws: { actual_usd: null, forecast_usd: null, cap_usd: null } }, metrics: null, actions: [], agents: [], parameters: [], changes: [] };
    expect(validate("console-state", snap).ok).toBe(true);
    // Spec 282 AC-2: `blocked` is optional and strict.
    const entry = { issue: 1, title: "", track: "spec", pr: 2, since: "t", kind: "paths", waits_on: "a", blocks: 0 };
    expect(validate("console-state", { ...snap, blocked: [] }).ok).toBe(true);
    expect(validate("console-state", { ...snap, blocked: [{ ...entry, ended_at: "t" }] }).ok).toBe(true);
    expect(validate("console-state", { ...snap, blocked: [{ ...entry, extra: 1 }] }).ok).toBe(false);
    expect(validate("console-state", { ...snap, blocked: [{ ...entry, kind: "other" }] }).ok).toBe(false);
    // Spec 538 AC-1: `waiting` is optional and strict.
    const w = { issue: 1, title: "", track: "issue", since: "t", waits_for: [{ issue: 2, title: "" }] };
    expect(validate("console-state", { ...snap, waiting: [] }).ok).toBe(true);
    expect(validate("console-state", { ...snap, waiting: [{ ...w, pr: 3, ended_at: "t", abandoned: [2] }] }).ok).toBe(true);
    expect(validate("console-state", { ...snap, waiting: [{ ...w, extra: 1 }] }).ok).toBe(false);
    expect(validate("console-state", { ...snap, waiting: [{ ...w, waits_for: [] }] }).ok).toBe(false);
    expect(validate("console-state", { ...snap, waiting: [{ ...w, waits_for: [{ issue: 2, title: "", x: 1 }] }] }).ok).toBe(false);
    expect(validate("console-state", { ...snap, waiting: [{ ...w, abandoned: [] }] }).ok).toBe(false);
    const { waits_for: _w, ...noWaits } = w;
    expect(validate("console-state", { ...snap, waiting: [noWaits] }).ok).toBe(false);
  });
  it("accepts a snapshot with trimmed, rejects an unknown key inside it (spec 219 AC-2)", () => {
    const snap = { generated_at: "t", repo: "a/b", tick_s: 45, questions: [], current: [], next_tick_at: null, up_next: [], tiles: { merged_per_week: null, issue_to_merge_days: null, rework_per_merge: null, aws: { actual_usd: null, forecast_usd: null, cap_usd: null } }, metrics: null, actions: [], agents: [], parameters: [], changes: [] };
    const trimmed = { questions: 3, actions: 0, changes: 0, metrics: false };
    expect(validate("console-state", { ...snap, trimmed }).ok).toBe(true);
    expect(validate("console-state", { ...snap, trimmed: { ...trimmed, bytes: 1 } }).ok).toBe(false);
    expect(validate("console-state", { ...snap, trimmed: { ...trimmed, actions: -1 } }).ok).toBe(false);
  });
});

describe("spec 113 closedWork (AC-6)", () => {
  const entry = { pr: 5, branch: "spec-7", head: "a".repeat(40), patch: "/state/patches/7.patch", at: "2026-11-23T00:00:00.000Z" };
  const claim = (state: unknown) => ({ issue: 7, state, worktree: "/tmp/wt", started_at: "2026-10-12T00:00:00Z", last_activity_at: "2026-10-12T00:00:00Z", run_id: null });
  it("the ledger accepts closedWork and rejects an entry missing pr, branch or head", () => {
    const base = ledgerOf(initialChainState(7));
    expect(validate("escalation-ledger", base).ok).toBe(true);
    expect(validate("escalation-ledger", { ...base, closedWork: [entry, { ...entry, patch: null, at: null }] }).ok).toBe(true);
    for (const k of ["pr", "branch", "head"] as const) {
      const { [k]: _gone, ...rest } = entry;
      expect(validate("escalation-ledger", { ...base, closedWork: [rest] }).ok, k).toBe(false);
    }
  });
  it("the claim accepts closedWork and pr on a heldWork entry, and still accepts a state without closedWork", () => {
    const s = initialChainState(7);
    const { closedWork: _c, ...old } = s;
    expect(validate("claim", claim(old)).ok).toBe(true);
    expect(validate("claim", claim({ ...s, closedWork: [entry], heldWork: [{ branch: "spec-7", head: "a".repeat(40), pr: 5 }] })).ok).toBe(true);
    expect(validate("claim", claim({ ...s, closedWork: [{ branch: "spec-7", head: "a" }] })).ok).toBe(false);
  });
});

describe("spec 125: the blocked record and claim schemas", () => {
  const paths = (over: Record<string, unknown> = {}) => ({ kind: "paths" as const, paths: ["a"], main_sha: "a".repeat(40), ...over });
  const rec = (condition: unknown) => validate("blocked", { issue: 7, state: {}, worktree: "/w", since: "2026-10-12T00:00:00Z", condition, pr: { number: 8, head_sha: "a".repeat(40) } }).ok;
  const claim = (blocked: Record<string, unknown>, pendingEvent?: unknown) => validate("claim", {
    issue: 7, state: { ...initialChainState(7), blocked: { on: null, since: null, check: null, main_sha: null, blocks: 1, ...blocked } },
    worktree: "/w", started_at: "2026-10-12T00:00:00Z", last_activity_at: "2026-10-12T00:00:00Z", run_id: null, ...(pendingEvent ? { pendingEvent } : {}),
  }).ok;

  it("accepts source fix or gate or none, and no other value (AC-1)", () => {
    for (const over of [{}, { source: "fix" }, { source: "gate" }]) {
      expect(rec(paths(over))).toBe(true);
      expect(claim({ on: paths(over) })).toBe(true);
    }
    expect(rec(paths({ source: "board" }))).toBe(false);
    expect(claim({ on: paths({ source: "board" }) })).toBe(false);
  });

  it("accepts agedPaths and by: age, and no other by (AC-3, AC-4)", () => {
    expect(claim({ agedPaths: ["a"] })).toBe(true);
    expect(claim({ agedPaths: null })).toBe(true);
    expect(claim({ agedPaths: [1] })).toBe(false);
    const ev = { type: "unblocked", main_sha: "a".repeat(40) };
    expect(claim({}, { ...ev, by: "age" })).toBe(true);
    expect(claim({}, { ...ev, by: "path" })).toBe(false);
    expect(claim({}, { ...ev, by: "stops_pipeline" })).toBe(true); // spec 404 AC-7
  });
});

describe("spec 148 AC-4: a slug starting with '-' is refused by every result schema", () => {
  const sha = "a".repeat(40);
  const screen = { name: "home", stories: ["home--default"], renders: ["home.png", "home.mobile.png", "home.tablet.png"] };
  const cases: [Parameters<typeof validate>[0], (p: string) => unknown][] = [
    ["spec-result", (p) => ({ verdict: "revised", spec_path: p, pr_number: 3, head_sha: sha })],
    ["design-result", (p) => ({ verdict: "designed", spec_path: p, pr_number: 5, head_sha: sha, screens: [screen], findings: [] })],
    ["fix-result", (p) => ({ head_sha: sha, addressed: [], spec_path: p })],
  ];
  for (const [name, make] of cases) {
    it(name, () => {
      expect(validate(name, make("specs/031-x/spec.md")).ok).toBe(true);
      const bad = validate(name, make("specs/031--x/spec.md"));
      expect(bad.ok).toBe(false);
      expect(!bad.ok && bad.errors.join("\n")).toMatch(/\/spec_path.*pattern/);
    });
  }
});

describe("one schema registry from the directory (spec 187)", () => {
  const files = readdirSync(schemaDir).filter((f) => f.endsWith(".json"));

  it("AC-2: every file validates by its name and its $id equals its file name", () => {
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      expect(() => validate(f.slice(0, -5), {})).not.toThrow();
      const id = JSON.parse(readFileSync(join(schemaDir, f), "utf8")).$id;
      if (id !== undefined) expect(id).toBe(f);
    }
  });

  it("AC-3: only validate.ts builds an Ajv2020 instance, and catalogue.ts has no second registry", () => {
    const root = join(schemaDir, "..", "..", "tools", "scheduler");
    const walk = (d: string): string[] => readdirSync(d).flatMap((e) => {
      const p = join(d, e);
      return statSync(p).isDirectory() ? walk(p) : p.endsWith(".ts") ? [p] : [];
    });
    const sources = [...walk(join(root, "src")), ...walk(join(root, "bin"))];
    const offenders = sources.filter((p) => {
      const t = readFileSync(p, "utf8");
      return t.includes("new Ajv2020(") || t.includes("ajv/dist/2020.js");
    });
    expect(offenders.map((p) => p.slice(root.length + 1))).toEqual(["src/schema/validate.ts"]);
    const cat = readFileSync(join(root, "src", "credentials", "catalogue.ts"), "utf8");
    expect(cat).not.toMatch(/SPEC_099_SCHEMAS|Spec099Schema|validateSchema|extraAjv|ajv-formats/);
  });

  it("AC-6: a file added to the directory is registered with no source edit", () => {
    const tmp = mkdtempSync(join(tmpdir(), "schemas-"));
    cpSync(schemaDir, tmp, { recursive: true });
    writeFileSync(join(tmp, "zz-probe.json"), JSON.stringify({ $id: "zz-probe.json", type: "string" }));
    const ajv = loadSchemas(tmp);
    const fn = ajv.getSchema("zz-probe.json")!;
    expect(fn("x")).toBe(true);
    expect(fn(1)).toBe(false);
  });
});

describe("spec 284 droppedWork (AC-5)", () => {
  const entry = { branch: "spec-7", head: "a".repeat(40), prs: [5], patch: "/state/patches/7.patch", at: "2026-12-17T00:00:00.000Z" };
  const claim = (state: unknown) => ({ issue: 7, state, worktree: "/tmp/wt", started_at: "2026-10-12T00:00:00Z", last_activity_at: "2026-10-12T00:00:00Z", run_id: null });
  it("the ledger accepts droppedWork and rejects an entry missing branch or head", () => {
    const base = ledgerOf(initialChainState(7));
    expect(validate("escalation-ledger", { ...base, droppedWork: [entry, { ...entry, patch: null, prs: [] }] }).ok).toBe(true);
    for (const k of ["branch", "head"] as const) {
      const { [k]: _gone, ...rest } = entry;
      expect(validate("escalation-ledger", { ...base, droppedWork: [rest] }).ok, k).toBe(false);
    }
  });
  it("the claim accepts droppedWork, rejects a bad entry and still accepts a state without it", () => {
    const s = initialChainState(7);
    const { droppedWork: _d, ...old } = s;
    expect(validate("claim", claim(old)).ok).toBe(true);
    expect(validate("claim", claim({ ...s, droppedWork: [entry] })).ok).toBe(true);
    expect(validate("claim", claim({ ...s, droppedWork: [{ branch: "spec-7" }] })).ok).toBe(false);
  });
});

describe("spec 353 schemas", () => {
  const question = (kind: string) => ({ kind, question: "AC-13 is disproved?", options: [{ label: "revise", cost: "a spec PR" }], recommendation: "revise" });
  const review = (extra: Record<string, unknown>) => validate("review-result", { verdict: "escalate", findings_on_pr: [], declined_to_judge: [], escalation: question("other"), ...extra }).ok;

  it("AC-1: review-result takes spec_change only on an escalation of kind other", () => {
    expect(review({})).toBe(true);
    expect(review({ spec_change: ["AC-13", "AC-14", "section 5", "section 4.2"] })).toBe(true);
    for (const bad of [[], ["AC-1", "AC-1"], ["criterion 2"], ["AC-"], ["section"], ["section 4.2.1"], [3], "AC-1"]) {
      expect(review({ spec_change: bad }), JSON.stringify(bad)).toBe(false);
    }
    for (const verdict of ["approve", "changes_requested"]) expect(review({ verdict, spec_change: ["AC-1"] }), verdict).toBe(false);
    for (const kind of ["product", "technical", "capability"]) expect(review({ escalation: question(kind), spec_change: ["AC-1"] }), kind).toBe(false);
    expect(validate("review-result", { verdict: "escalate", findings_on_pr: [], declined_to_judge: [], spec_change: ["AC-1"] }).ok).toBe(false);
    expect(validate("review-result", { verdict: "approve", findings_on_pr: [], declined_to_judge: [], spec_change: ["AC-1"] }).ok).toBe(false);
  });

  it("AC-9: the claim takes specChange as null or the exact object, and a state without it", () => {
    const claim = (state: unknown) => validate("claim", { issue: 7, state, worktree: "/w", started_at: "2026-12-20T00:00:00Z", last_activity_at: "2026-12-20T00:00:00Z", run_id: null }).ok;
    const owed = { pr: 9, head_sha: "a".repeat(40), units: ["AC-1"], objection: "o", planned: false };
    const s = initialChainState(7);
    const { specChange: _s, ...old } = s;
    expect(s.specChange).toBeNull();
    expect(claim(old)).toBe(true);
    expect(claim(s)).toBe(true);
    expect(claim({ ...s, specChange: owed })).toBe(true);
    for (const key of Object.keys(owed)) {
      const { [key as keyof typeof owed]: _gone, ...rest } = owed;
      expect(claim({ ...s, specChange: rest }), key).toBe(false);
    }
    expect(claim({ ...s, specChange: { ...owed, extra: 1 } })).toBe(false);
  });

  it("AC-5: stage-input takes spec_change as a string only", () => {
    const base = { issue: { number: 1, title: "t", body: "b" }, spec: "s", result_path: "/r", profile_instructions: "p" };
    expect(validate("stage-input", { ...base, spec_change: "PR #9" }).ok).toBe(true);
    expect(validate("stage-input", { ...base, spec_change: {} }).ok).toBe(false);
  });
});

describe("spec 390: waits and the issues condition", () => {
  const cond = { kind: "issues", issues: [5, 9], main_sha: "a" };
  const rec = { issue: 7, state: {}, worktree: "/w", since: "2026-11-14T00:00:00Z", condition: cond };
  const pr = { number: 8, head_sha: "f".repeat(40) };
  it("a claim state with waits and an issues condition validates", () => {
    const st = { ...initialChainState(7), waits: 1, blocked: { on: cond, since: null, check: null, main_sha: "a", blocks: 0 } };
    const base = { issue: 7, state: st, worktree: "/tmp/wt", started_at: "2026-10-12T00:00:00Z", last_activity_at: "2026-10-12T00:00:00Z", run_id: null };
    expect(validate("claim", base)).toEqual({ ok: true });
    expect(validate("claim", { ...base, pendingEvent: { type: "unblocked", main_sha: "a", by: "abandoned", abandoned: [5] } })).toEqual({ ok: true });
    expect(validate("claim", { ...base, pendingEvent: { type: "unblocked", main_sha: "a", by: "path" } }).ok).toBe(false);
  });
  it("a blocked record with the issues condition needs no pr; other conditions do", () => {
    expect(validate("blocked", rec)).toEqual({ ok: true });
    expect(validate("blocked", { ...rec, pr })).toEqual({ ok: true });
    expect(validate("blocked", { ...rec, condition: { ...cond, issues: [] } }).ok).toBe(false);
    expect(validate("blocked", { ...rec, condition: { kind: "main_green", check: "test", main_sha: "a" } }).ok).toBe(false);
    expect(validate("blocked", { ...rec, ended: { at: "t", main_sha: "a", by: "abandoned", abandoned: [5] } })).toEqual({ ok: true });
    expect(validate("blocked", { ...rec, ended: { at: "t", main_sha: "a", by: "path" } }).ok).toBe(false);
    expect(validate("blocked", { ...rec, ended: { at: "t", main_sha: "a", by: "stops_pipeline" } })).toEqual({ ok: true }); // spec 404 AC-7
  });
  it("a ledger with waits validates", () => {
    expect(validate("escalation-ledger", { ...ledgerOf(initialChainState(7)), waits: 2 }).ok).toBe(true);
    expect(validate("escalation-ledger", { ...ledgerOf(initialChainState(7)), waits: -1 }).ok).toBe(false);
  });
});

describe("claim chain state mainRetest (spec 398 AC-5)", () => {
  const claim = (state: unknown) => ({ issue: 7, state, worktree: "/w", started_at: "2026-12-23T00:00:00Z", last_activity_at: "2026-12-23T00:00:00Z", run_id: null });
  it("accepts a state with mainRetest, asked or not, and one without it", () => {
    const { mainRetest: _m, ...without } = initialChainState(7);
    expect(validate("claim", claim(without))).toEqual({ ok: true });
    expect(validate("claim", claim({ ...initialChainState(7), mainRetest: { asked: "a".repeat(40), since: "2026-12-23T00:00:00Z" } }))).toEqual({ ok: true });
    expect(validate("claim", claim({ ...initialChainState(7), mainRetest: { asked: null, since: "2026-12-23T00:00:00Z" } }))).toEqual({ ok: true });
    expect(validate("claim", claim({ ...initialChainState(7), mainRetest: { asked: null } })).ok).toBe(false);
  });
});

describe("recovery console schemas (spec 476 AC-4, AC-6)", () => {
  const T = "2026-11-22T10:00:00Z";
  const un = { available: false, reason: "no-input" };
  const base = () => ({ schema: "panelator-recovery-console", version: 1, generated_at: T, fresh_until: "2026-11-22T12:00:00Z", health: un, coverage: un, drills: un, capacity: un, cost: un });
  const cap = (g: number | null) => ({
    available: true, observed_at: T, decision: "proceed", next_check_at: null, reasons: [], source_bytes: 1, peak_bytes: 1,
    growth_bytes_per_hour: g, incomplete: 0, free_bytes: null, after_bytes: null,
  });
  const ok = (d: unknown) => validate("recovery-console", d).ok;
  it("validates the unavailable form and signed growth", () => {
    expect(ok(base())).toBe(true);
    for (const g of [-5, 0, null, 9007199254740991, -9007199254740991]) expect(ok({ ...base(), capacity: cap(g) })).toBe(true);
  });
  it("refuses an extra key, version 2, bounds, fractions and a ninth counted entry", () => {
    expect(ok({ ...base(), extra: 1 })).toBe(false);
    expect(ok({ ...base(), version: 2 })).toBe(false);
    for (const g of [9007199254740992, -9007199254740992, 1.5]) expect(ok({ ...base(), capacity: cap(g) })).toBe(false);
    expect(ok({ ...base(), capacity: { ...cap(1), source_bytes: -1 } })).toBe(false);
    expect(ok({ ...base(), capacity: { ...cap(1), reasons: [{ code: "nonsense", count: 1 }] } })).toBe(false);
    const nine = Array.from({ length: 9 }, () => ({ code: "other", count: 1 }));
    expect(ok({ ...base(), capacity: { ...cap(1), reasons: nine } })).toBe(false);
  });
  it("the snapshot's recovery key has two forms", () => {
    const snap = { generated_at: T, repo: "a/b", tick_s: 60, questions: [], current: [], next_tick_at: null, up_next: [], blocked: [], tiles: { merged_per_week: null, issue_to_merge_days: null, rework_per_merge: null, aws: { actual_usd: null, forecast_usd: null, cap_usd: 0 } }, metrics: null, actions: [], agents: [], parameters: [], changes: [] };
    const v = (recovery: unknown) => validate("console-state", { ...snap, recovery }).ok;
    expect(validate("console-state", snap).ok).toBe(true);
    expect(v({ read: "ok", document: base() })).toBe(true);
    expect(v({ read: "refused", document: null })).toBe(true);
    expect(v({ read: "ok", document: null })).toBe(false);
    expect(v({ read: "refused", document: base() })).toBe(false);
    expect(v({ read: "ok", document: { ...base(), extra: 1 } })).toBe(false);
    expect(v({ read: "ok", document: base(), extra: 1 })).toBe(false);
  });
});

describe("spec 516 AC-5: claim state pendingFixHead", () => {
  it("admits a 40-character sha, null or nothing, and not a number", () => {
    const claim = (state: object) => ({ issue: 7, state, worktree: "/tmp/wt", started_at: "2026-10-12T00:00:00Z", last_activity_at: "2026-10-12T00:00:00Z", run_id: null });
    const state = initialChainState(7);
    expect(validate("claim", claim({ ...state, pendingFixHead: "a".repeat(40) })).ok).toBe(true);
    expect(validate("claim", claim({ ...state, pendingFixHead: null })).ok).toBe(true);
    const { pendingFixHead: _omitted, ...legacy } = state;
    expect("pendingFixHead" in legacy).toBe(false);
    expect(validate("claim", claim(legacy)).ok).toBe(true);
    expect(validate("claim", claim({ ...state, pendingFixHead: 5 })).ok).toBe(false);
  });
});

describe("spec 566 AC-7: claim state pendingFixCheck and fixRerun", () => {
  const claim = (state: object) => ({ issue: 7, state, worktree: "/tmp/wt", started_at: "2026-10-12T00:00:00Z", last_activity_at: "2026-10-12T00:00:00Z", run_id: null });
  const state = initialChainState(7);
  const ok = (over: object) => validate("claim", claim({ ...state, ...over })).ok;
  it("admits each as an object, null or nothing", () => {
    expect(ok({ pendingFixCheck: { check: "test", id: 41 } })).toBe(true);
    expect(ok({ pendingFixCheck: null, fixRerun: null })).toBe(true);
    expect(ok({ fixRerun: { head: "a".repeat(40), checks: ["test"], awaiting: { check: "test", id: 41 } } })).toBe(true);
    expect(ok({ fixRerun: { head: "a".repeat(40), checks: [], awaiting: null } })).toBe(true);
    const { pendingFixCheck: _a, fixRerun: _b, ...legacy } = state;
    expect(validate("claim", claim(legacy)).ok).toBe(true);
  });
  it("rejects a check with no id and a string record", () => {
    expect(ok({ pendingFixCheck: { check: "test" } })).toBe(false);
    expect(ok({ fixRerun: "x" })).toBe(false);
    expect(ok({ fixRerun: { head: "a", checks: ["test"], awaiting: { check: "test" } } })).toBe(false);
  });
});
