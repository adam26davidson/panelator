import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { claudeAdapter, claudeApiRetries, claudeHostRefusal } from "../src/adapters/claude.ts";
import { readJsonlFile } from "../src/adapters/jsonl.ts";
import { transientRun } from "../src/chain/transient.ts";
import type { StageRun } from "../src/adapters/types.ts";

const fx = async (n: string) => (await readJsonlFile(join(import.meta.dirname, "fixtures", "streams", n))).records;

const expectReadOnlyTools = (argv: string[]) => {
  expect(argv.filter((a) => a === "--tools")).toHaveLength(1);
  expect(argv[argv.indexOf("--tools") + 1]).toBe("Read,Glob,Grep,Write,Edit");
};

const run: StageRun = {
  runId: "r", stage: "review", attempt: 1, issue: 7, prompt: "Review and write /tmp/r.json", model: "claude-fable-5-2",
  bounds: { timeout_min: 40, max_turns: 150, max_cost_usd: 6 }, worktree: "/w", sessionId: "11111111-1111-4111-8111-111111111111",
  resultPath: "/tmp/r.json", profile: null, effort: "high",
};

describe("claudeAdapter.buildCommand (AC-18)", () => {
  it('resumes the asking session and limits conversation tools',()=>{
    const {argv}=claudeAdapter.buildCommand({...run,stage:'implement',resume:{sessionId:'old-session'},conversation:true});
    expect(argv).not.toContain('--session-id');expect(argv[argv.indexOf('--resume')+1]).toBe('old-session');expect(argv[argv.indexOf('--allowedTools')+1]).toBe('Read,Glob,Grep,Edit(//tmp/r.json)');
    expectReadOnlyTools(argv);
  });
  it("isolates every run from the user's MCP servers, settings, hooks and plugins", () => {
    const backend = { name: "backend", dir: "/a", skillsDir: "/a/skills", instructions: "", tools: ["Read", "Bash"] };
    for (const r of [run, { ...run, stage: "implement" as const, profile: backend }, { ...run, resume: { sessionId: "old-session" }, conversation: true }]) {
      const { argv } = claudeAdapter.buildCommand(r);
      expect(argv).toContain("--strict-mcp-config");
      expect(argv).not.toContain("--mcp-config");
      expect(argv[argv.indexOf("--setting-sources") + 1]).toBe("project");
    }
  });
  it("builds the headless command with bounds, session id and no-prompt permission", () => {
    const { argv, env, stdin } = claudeAdapter.buildCommand(run);
    expect(argv[0]).toBe("claude");
    expect(argv).toContain("-p");
    expect(stdin).toBe(run.prompt);
    expect(argv).not.toContain(run.prompt);
    expect(argv.slice(argv.indexOf("--output-format"), argv.indexOf("--output-format") + 2)).toEqual(["--output-format", "stream-json"]);
    expect(argv).toContain("--verbose");
    expect(argv.slice(argv.indexOf("--model"), argv.indexOf("--model") + 2)).toEqual(["--model", "claude-fable-5-2"]);
    expect(argv.slice(argv.indexOf("--max-turns"), argv.indexOf("--max-turns") + 2)).toEqual(["--max-turns", "150"]);
    expect(argv.slice(argv.indexOf("--max-budget-usd"), argv.indexOf("--max-budget-usd") + 2)).toEqual(["--max-budget-usd", "6"]);
    expect(argv.slice(argv.indexOf("--session-id"), argv.indexOf("--session-id") + 2)).toEqual(["--session-id", run.sessionId]);
    expect(argv.slice(argv.indexOf("--permission-mode"), argv.indexOf("--permission-mode") + 2)).toEqual(["--permission-mode", "dontAsk"]);
    expect(argv).toContain("--effort");
    expect(argv).not.toContain("--bare");
    expect(argv).not.toContain("--fallback-model");
    expect(env.CI).toBe("true");
    expect(env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS).toBe("300000");
    expect(claudeAdapter.buildCommand({ ...run, bounds: { ...run.bounds, timeout_min: 2 } }).env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS).toBe("120000");
    expect(env.BASH_MAX_TIMEOUT_MS).toBe(String(run.bounds.timeout_min * 60000));
    expect(claudeAdapter.buildCommand({ ...run, bounds: { ...run.bounds, timeout_min: 2 } }).env.BASH_MAX_TIMEOUT_MS).toBe("120000");
    expect(claudeAdapter.buildCommand({ ...run, bounds: { ...run.bounds, timeout_min: 90 } }).env.BASH_MAX_TIMEOUT_MS).toBe("5400000");
    expect("BASH_DEFAULT_TIMEOUT_MS" in env).toBe(false);
  });
  it("passes the profile tool allowlist and a fallback model when given (AC-26, AC-25)", () => {
    const { argv } = claudeAdapter.buildCommand({ ...run, stage: "implement", profile: { name: "backend", dir: "/a", skillsDir: "/a/skills", instructions: "", tools: ["Read", "Bash"] }, fallbackModel: "claude-opus-5-5" } as StageRun & { fallbackModel: string });
    expect(argv.slice(argv.indexOf("--allowedTools"), argv.indexOf("--allowedTools") + 2)).toEqual(["--allowedTools", "Read,Bash,Edit(//tmp/r.json)"]);
    expect(argv.slice(argv.indexOf("--add-dir"), argv.indexOf("--add-dir") + 2)).toEqual(["--add-dir", "/tmp"]);
    expect(argv.slice(argv.indexOf("--fallback-model"), argv.indexOf("--fallback-model") + 2)).toEqual(["--fallback-model", "claude-opus-5-5"]);
  });
  it("gives plan and review read-only tools whatever the profile allows (I5)", () => {
    const backend = { name: "backend", dir: "/a", skillsDir: "/a/skills", instructions: "", tools: ["Read", "Edit", "Write", "Bash", "Glob", "Grep"] };
    for (const stage of ["review", "plan"] as const) {
      const { argv } = claudeAdapter.buildCommand({ ...run, stage, profile: backend });
      expect(argv.slice(argv.indexOf("--allowedTools"), argv.indexOf("--allowedTools") + 2)).toEqual(["--allowedTools", "Read,Glob,Grep,Edit(//tmp/r.json)"]);
      expectReadOnlyTools(argv);
      expectReadOnlyTools(claudeAdapter.buildCommand({ ...run, stage, profile: backend, resume: { sessionId: "old-session" } }).argv);
    }
    const impl = claudeAdapter.buildCommand({ ...run, stage: "fix", profile: backend }).argv;
    expect(impl[impl.indexOf("--allowedTools") + 1]).toBe("Read,Edit,Write,Bash,Glob,Grep,Edit(//tmp/r.json)");
  });
  it("gives the question check and the no-change check read-only tools, with a profile or without (spec 006, spec 393 AC-4)", () => {
    const backend = { name: "backend", dir: "/a", skillsDir: "/a/skills", instructions: "", tools: ["Read", "Edit", "Write", "Bash"] };
    for (const [stage, profile] of [["question-check", backend], ["question-check", null], ["no-change-check", backend], ["no-change-check", null]] as const) {
      const { argv } = claudeAdapter.buildCommand({ ...run, stage, profile });
      expect(argv[argv.indexOf("--allowedTools") + 1]).toBe("Read,Glob,Grep,Edit(//tmp/r.json)");
      expectReadOnlyTools(argv);
    }
  });
  it("without a profile still allows reading and writing the result file outside the worktree (plan stage)", () => {
    const { argv } = claudeAdapter.buildCommand({ ...run, profile: null });
    expect(argv.slice(argv.indexOf("--allowedTools"), argv.indexOf("--allowedTools") + 2)).toEqual(["--allowedTools", "Read,Glob,Grep,Edit(//tmp/r.json)"]);
    expect(argv.slice(argv.indexOf("--add-dir"), argv.indexOf("--add-dir") + 2)).toEqual(["--add-dir", "/tmp"]);
    expectReadOnlyTools(argv);
  });
  it("leaves the stages with a shell their tools and no --tools (spec 300 AC-2)", () => {
    const backend = { name: "backend", dir: "/a", skillsDir: "/a/skills", instructions: "", tools: ["Read", "Edit", "Bash"] };
    for (const stage of ["spec", "design", "implement", "fix"] as const) {
      for (const [profile, allowed] of [[backend, "Read,Edit,Bash,Edit(//tmp/r.json)"], [null, "Read,Glob,Grep,Edit(//tmp/r.json)"]] as const) {
        const { argv } = claudeAdapter.buildCommand({ ...run, stage, profile });
        expect(argv).not.toContain("--tools");
        expect(argv[argv.indexOf("--allowedTools") + 1]).toBe(allowed);
      }
    }
  });
});

describe("claudeAdapter.judge (AC-21)", () => {
  it("ok on a clean result and exit 0", async () => {
    expect(claudeAdapter.judge(await fx("claude-success.jsonl"), 0, false)).toMatchObject({ outcome: "ok", reason: null, finalText: "pong" });
  });
  it("failed on is_error with the result text and api status", async () => {
    expect(claudeAdapter.judge(await fx("claude-is-error.jsonl"), 1, false)).toMatchObject({ outcome: "failed", reason: expect.stringContaining("Invalid API key"), apiErrorStatus: 401 });
  });
  it("failed on non-zero exit even with a clean result", async () => {
    expect(claudeAdapter.judge(await fx("claude-success.jsonl"), 2, false)).toMatchObject({ outcome: "failed", reason: expect.stringMatching(/exit 2/) });
  });
  it("failed on plugin errors in the init event", async () => {
    expect(claudeAdapter.judge(await fx("claude-plugin-errors.jsonl"), 0, false)).toMatchObject({ outcome: "failed", reason: expect.stringMatching(/plugin errors.*hooks\.json/) });
  });
  it("bounds on error_max_turns (review focus 1)", async () => {
    expect(claudeAdapter.judge(await fx("claude-max-turns.jsonl"), 1, false)).toMatchObject({ outcome: "bounds", reason: expect.stringMatching(/max turns/i) });
  });
  it("maps error_max_budget_usd to the cost bound (spec 325 AC-4)", () => {
    const event = { type: "result", subtype: "error_max_budget_usd", is_error: true, terminal_reason: "budget_exhausted", total_cost_usd: 14.42 };
    expect(claudeAdapter.judge([event], 1, false)).toMatchObject({ outcome: "bounds", reason: "max budget reached" });
  });
  it("reports a null status, not 0, for an unreachable API (spec 045 AC-1)", async () => {
    const j = claudeAdapter.judge(await fx("claude-unreachable.jsonl"), 1, false);
    expect(j).toMatchObject({ outcome: "failed", reason: "API Error: Can't reach the API server — check your internet or DNS (EAI_AGAIN)", apiErrorStatus: null });
    expect(transientRun(j)).toBe("EAI_AGAIN");
  });
  it("reports 429 from the result and from api_retry events", async () => {
    expect(claudeAdapter.judge(await fx("claude-429.jsonl"), 1, false)).toMatchObject({ outcome: "failed", apiErrorStatus: 429 });
  });
  it("timeout wins over everything", async () => {
    expect(claudeAdapter.judge(await fx("claude-success.jsonl"), null, true).outcome).toBe("timeout");
  });
  it("failed with 'no result event' on a partial stream", async () => {
    expect(claudeAdapter.judge(await fx("claude-partial-tail.jsonl"), 0, false)).toMatchObject({ outcome: "failed", reason: "no result event" });
  });
});

describe("claudeAdapter api retries (spec 061)", () => {
  const stall = { count: 11, noResponses: 1, last: { status: null, error: "unknown", noResponse: null } };
  const noResp = { count: 1, noResponses: 1, last: { status: null, error: "unknown", noResponse: { waitedMs: 181000, retryWaitMs: 599000 } } };
  it("summarises a no-response retry before a successful run (AC-1, AC-2, AC-4)", async () => {
    const j = claudeAdapter.judge(await fx("claude-no-response-then-ok.jsonl"), 0, false);
    expect(j).toMatchObject({ outcome: "ok", apiErrorStatus: null });
    expect(j.apiRetries).toEqual(noResp);
  });
  it("summarises eleven retries before an unreachable failure (AC-4)", async () => {
    const j = claudeAdapter.judge(await fx("claude-unreachable-after-stall.jsonl"), 1, false);
    expect(j).toMatchObject({ outcome: "failed", reason: "API Error: Can't reach the API server — check your internet or DNS (EAI_AGAIN)", apiErrorStatus: null });
    expect(j.apiRetries).toEqual(stall);
    expect(transientRun(j)).toBe("EAI_AGAIN");
  });
  it("reads 429 from the result and from the retries (AC-1, AC-4)", async () => {
    const events = await fx("claude-429.jsonl");
    const j = claudeAdapter.judge(events, 1, false);
    expect(j.apiErrorStatus).toBe(429);
    expect(j.apiRetries).toEqual({ count: 2, noResponses: 0, last: { status: 429, error: "rate_limit", noResponse: null } });
    const noResult = events.map((r) => ((r as { type?: string }).type === "result" ? { ...(r as object), api_error_status: null } : r));
    expect(claudeAdapter.judge(noResult, 1, false).apiErrorStatus).toBe(429);
  });
  it("has no apiRetries without an api_retry record (AC-2)", async () => {
    for (const f of ["claude-success.jsonl", "claude-partial-tail.jsonl"]) {
      const events = await fx(f);
      expect(claudeAdapter.judge(events, 0, false)).not.toHaveProperty("apiRetries");
      expect(claudeApiRetries(events)).toBeUndefined();
    }
  });
  it("carries apiRetries on every outcome (AC-2)", async () => {
    const events = await fx("claude-no-response-then-ok.jsonl");
    expect(claudeAdapter.judge(events, null, true)).toMatchObject({ outcome: "timeout", apiRetries: noResp });
    expect(claudeAdapter.judge(events, 2, false)).toMatchObject({ outcome: "failed", apiRetries: noResp });
    const cut = (await fx("claude-unreachable-after-stall.jsonl")).filter((r) => (r as { type?: string }).type !== "result");
    expect(claudeAdapter.judge(cut, 1, false)).toMatchObject({ outcome: "failed", reason: "no result event", apiRetries: stall });
  });
});

describe("claudeAdapter.usage (AC-24)", () => {
  it("reads totals from the result event and counts tool calls", async () => {
    expect(claudeAdapter.usage(await fx("claude-success.jsonl"))).toEqual({
      cost_usd: 0.0246593, input_tokens: 20, output_tokens: 12, cache_read_tokens: 500, cache_write_tokens: 100, turns: 2, tool_calls: 1,
    });
  });
  describe("the last utilisation report (spec 373 AC-1)", () => {
    const ev = (windows: unknown, written_at?: unknown) => ({ type: "rate_limit_event", rate_limit_info: { status: "allowed", unifiedWindows: windows }, ...(written_at === undefined ? {} : { written_at }) });
    const win = (utilization: unknown, resetsAt: unknown) => ({ utilization, resetsAt, status: "allowed" });
    const on = async (extra: unknown[]) => claudeAdapter.usage([...(await fx("claude-success.jsonl")), ...extra]);
    it("reads the worked event, the last of several", async () => {
      expect(claudeAdapter.usage(await fx("claude-rate-limits.jsonl")).rate_limits).toEqual({
        at: "2026-12-22T17:01:22.577Z",
        five_hour: { utilization: 0.31, resets_at: "2026-12-22T18:00:00.000Z" },
        seven_day: { utilization: 0.09, resets_at: "2026-12-24T10:00:00.000Z" },
      });
    });
    it("makes a missing or malformed window null", async () => {
      const u = await on([ev({ five_hour: win(0.5, 1797962400), seven_day: win(-1, 1798106400) }, "2026-12-22T17:00:00Z")]);
      expect(u.rate_limits).toEqual({ at: "2026-12-22T17:00:00.000Z", five_hour: { utilization: 0.5, resets_at: "2026-12-22T18:00:00.000Z" }, seven_day: null });
      expect((await on([ev({ seven_day: win(0.1, 0) , five_hour: win("x", 5) })])).rate_limits).toBeUndefined();
      expect((await on([ev({ five_hour: win(0.1, 1e300) })])).rate_limits).toBeUndefined();
    });
    it("has no key without unifiedWindows or with both windows null", async () => {
      expect(await on([])).not.toHaveProperty("rate_limits");
      expect(await on([ev(undefined)])).not.toHaveProperty("rate_limits");
      expect(await on([ev({})])).not.toHaveProperty("rate_limits");
    });
    it("skips a later event without unifiedWindows", async () => {
      const u = await on([ev({ five_hour: win(0.2, 1797962400) }), { type: "rate_limit_event", rate_limit_info: { status: "allowed" } }]);
      expect(u.rate_limits?.five_hour?.utilization).toBe(0.2);
    });
    it("makes at null for a missing or unparsable written_at", async () => {
      expect((await on([ev({ five_hour: win(0.2, 1797962400) })])).rate_limits?.at).toBeNull();
      expect((await on([ev({ five_hour: win(0.2, 1797962400) }, "soon")])).rate_limits?.at).toBeNull();
      expect((await on([ev({ five_hour: win(0.2, 1797962400) }, 5)])).rate_limits?.at).toBeNull();
    });
  });
  describe("a resumed session's cost is this run's, not the session's (issue #1033)", () => {
    const init = { type: "system", subtype: "init", session_id: "27cf9d20", model: "claude-fable-5-2" };
    const zero = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
    // The result line of run 970-spec-1-20261212T165534 (trimmed): a 429 before any turn of a session that had spent 1.01819 on Opus.
    const limited = {
      type: "result", subtype: "success", is_error: true, num_turns: 1, api_error_status: 429, session_id: "27cf9d20", total_cost_usd: 1.01819, usage: zero,
      modelUsage: { "claude-opus-5-5": { inputTokens: 36, outputTokens: 16686, cacheReadInputTokens: 1002830, cacheCreationInputTokens: 60470, costUSD: 1.01819 } },
      model_usage_since_last_result: {},
      result: "You've hit your Fable limit · resets Dec 17, 11am (Europe/Berlin).",
    };
    it("a resumed run refused before any turn costs nothing (the #970 run)", () => {
      expect(claudeAdapter.usage([init, limited]).cost_usd).toBe(0);
    });
    it("without model_usage_since_last_result, a run that used no token still costs nothing", () => {
      const { model_usage_since_last_result: _, ...older } = limited;
      expect(claudeAdapter.usage([init, older]).cost_usd).toBe(0);
    });
    it("a resumed run that worked costs what it spent since its start (run 463-implement-1-20261206T142532's numbers)", () => {
      const worked = {
        type: "result", subtype: "success", is_error: false, num_turns: 30, total_cost_usd: 3.3470869,
        usage: { input_tokens: 40, output_tokens: 5983, cache_read_input_tokens: 900000, cache_creation_input_tokens: 40000 },
        modelUsage: { "claude-sonnet-5-5": { costUSD: 3.3470869 } }, model_usage_since_last_result: { "claude-sonnet-5-5": { costUSD: 0.9464855 } },
      };
      expect(claudeAdapter.usage([init, worked])).toMatchObject({ cost_usd: 0.9464855, output_tokens: 5983 });
    });
    it("a resumed run's results of 0.2 and 0.1 cost 0.3 whatever total_cost_usd says (spec 253 AC-1)", () => {
      const a = { type: "result", subtype: "success", total_cost_usd: 9, usage: { output_tokens: 10 }, model_usage_since_last_result: { m: { costUSD: 0.2 } } };
      const b = { type: "result", subtype: "success", total_cost_usd: 9.1, usage: { output_tokens: 10 }, model_usage_since_last_result: { m: { costUSD: 0.1 } } };
      expect(claudeAdapter.usage([init, a, b]).cost_usd).toBeCloseTo(0.3, 10);
    });
    it("sums every result of the run, across models", () => {
      const a = { type: "result", subtype: "success", total_cost_usd: 2.5, usage: { output_tokens: 10 }, model_usage_since_last_result: { "claude-fable-5-2": { costUSD: 0.25 } } };
      const b = { type: "result", subtype: "success", total_cost_usd: 3, usage: { output_tokens: 10 }, model_usage_since_last_result: { "claude-fable-5-2": { costUSD: 0.2 }, "claude-haiku-5-5": { costUSD: 0.05 } } };
      expect(claudeAdapter.usage([init, a, b]).cost_usd).toBeCloseTo(0.5, 10);
    });
  });
  it("sums assistant messages and estimates the cost when there is no result (spec 245 AC-4)", async () => {
    expect(claudeAdapter.usage(await fx("claude-partial-tail.jsonl"))).toEqual({
      cost_usd: expect.closeTo(0.00006, 9), cost_estimated: true, input_tokens: 5, output_tokens: 5, cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, tool_calls: 0,
    });
  });
});

describe("claudeHostRefusal (spec 059 AC-2)", () => {
  const refused = async () => (await readJsonlFile(join(import.meta.dirname, "fixtures", "enospc-events.jsonl"))).records;
  it("labels a run whose every Bash call was refused for a full disk", async () => {
    const events = await refused();
    expect(events.filter((e) => JSON.stringify(e).includes('"name":"Bash"'))).toHaveLength(3);
    expect(claudeHostRefusal(events)).toBe("ENOSPC");
    expect(claudeAdapter.hostRefusal?.(events)).toBe("ENOSPC");
  });
  it("is null when one Bash call ran, has no result, or there is no Bash call", async () => {
    const events = (await refused()) as { type: string; message: { content: { content?: string }[] } }[];
    const ran = events.map((e) => (e === events[3] ? { ...e, message: { content: [{ ...e.message.content[0], content: "file.txt\n" }] } } : e));
    expect(claudeHostRefusal(ran)).toBeNull();
    expect(claudeHostRefusal(events.slice(0, 5))).toBeNull();
    expect(claudeHostRefusal(await fx("claude-success.jsonl"))).toBeNull();
    expect(claudeHostRefusal([])).toBeNull();
  });
});

describe("a login that failed (spec 118 AC-1)", () => {
  const retry = (status: number, error: string) => ({ type: "system", subtype: "api_retry", attempt: 1, error_status: status, error });
  const failedResult = (status: number | null) => ({ type: "result", subtype: "success", is_error: true, api_error_status: status, result: "API Error" });

  it("judges the recorded stream as failed with the harness's message, a null status and authFailed", async () => {
    const j = claudeAdapter.judge(await fx("claude-auth-failed.jsonl"), 1, false);
    expect(j).toMatchObject({ outcome: "failed", apiErrorStatus: null, authFailed: true, reason: expect.stringMatching(/^Failed to authenticate: this login reached its time limit/) });
    expect(j.reason).toBe(j.finalText);
  });
  it("reads a 401 on the result or the last retry, and the last retry's error", () => {
    expect(claudeAdapter.judge([retry(401, "authentication_failed")], 1, false)).toMatchObject({ outcome: "failed", reason: "no result event", authFailed: true });
    expect(claudeAdapter.judge([failedResult(401)], 1, false).authFailed).toBe(true);
    expect(claudeAdapter.judge([retry(500, "authentication_failed")], 1, false).authFailed).toBe(true);
    expect(claudeAdapter.judge([retry(401, "authentication_failed"), retry(529, "overloaded")], 1, false).authFailed).toBeUndefined();
  });
  it("is absent on any other failure, an ok run, a timeout and a bounds outcome", () => {
    const ok = { type: "result", subtype: "success", is_error: false, result: "done" };
    const bounds = { type: "result", subtype: "error_max_turns", is_error: true };
    const auth = { type: "assistant", error: "authentication_failed", message: { content: [] } };
    for (const j of [
      claudeAdapter.judge([failedResult(400)], 1, false),
      claudeAdapter.judge([retry(401, "authentication_failed"), ok], 0, false),
      claudeAdapter.judge([auth], 0, true),
      claudeAdapter.judge([auth, bounds], 1, false),
    ]) expect(j).not.toHaveProperty("authFailed");
  });
  it("builds the probe command: one turn, no tool, the prompt on stdin", () => {
    expect(claudeAdapter.probeCommand!("claude-haiku-5-5")).toEqual({
      argv: ["claude", "-p", "--output-format", "stream-json", "--verbose", "--model", "claude-haiku-5-5", "--max-turns", "1", "--permission-mode", "dontAsk", "--strict-mcp-config", "--setting-sources", "project", "--tools", ""],
      stdin: "Reply with the word ok.",
      env: { CI: "true" },
    });
  });
});

describe("spec 245: timeoutDiagnosis and the estimated cost", () => {
  const asst = (id: string, ts: string, content: unknown[], extra: Record<string, unknown> = {}) => ({ type: "assistant", timestamp: ts, message: { id, model: "claude-sonnet-5-5", content, ...extra } });
  const stream = (notifyBeforeM2: boolean) => [
    asst("m1", "2026-12-09T14:59:56Z", [{ type: "text", text: "a background watcher will wake me" }]),
    asst("m0", "2026-12-09T14:59:57Z", [{ type: "tool_use", id: "bg", name: "Bash", input: { run_in_background: true } }]),
    { type: "system", subtype: "task_started", task_id: "t1", tool_use_id: "bg" },
    ...(notifyBeforeM2 ? [{ type: "system", subtype: "task_notification", task_id: "t1", status: "completed" }] : []),
    asst("m2", "2026-12-09T15:55:03Z", [{ type: "tool_use", id: "x", name: "Bash", input: {} }]),
  ];
  it("reads the last tool, the background task and the final answer", () => {
    expect(claudeAdapter.timeoutDiagnosis!(stream(true))).toEqual({ last_tool: "Bash", last_tool_at: "2026-12-09T15:55:03Z", last_tool_answered: false, background_running: false, final_answer_at: "2026-12-09T14:59:56Z" });
    expect(claudeAdapter.timeoutDiagnosis!(stream(false)).background_running).toBe(true);
    const answered = [...stream(true), { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "x" }] } }];
    expect(claudeAdapter.timeoutDiagnosis!(answered).last_tool_answered).toBe(true);
  });
  it("gives null and false for a stream with no tool_use", () => {
    expect(claudeAdapter.timeoutDiagnosis!([asst("m", "t", [{ type: "text", text: "x" }])])).toMatchObject({ last_tool: null, last_tool_answered: false, background_running: false });
  });
  const u = { input_tokens: 2, output_tokens: 10, cache_read_input_tokens: 100000, cache_creation_input_tokens: 5000 };
  const two = (model: string) => ["a", "b"].flatMap((id) => [asst(id, "t", [{ type: "text", text: "x" }], { usage: u, model }), asst(id, "t", [{ type: "tool_use", id: "i" + id, name: "Read", input: {} }], { usage: u, model })]);
  it("estimates the cost once per message when there is no result", () => {
    const r = claudeAdapter.usage(two("claude-sonnet-5-5"));
    expect(r).toMatchObject({ input_tokens: 4, output_tokens: 20, cache_read_tokens: 200000, cache_write_tokens: 10000, turns: 2, cost_estimated: true });
    expect(r.cost_usd).toBeCloseTo(0.060208, 9);
    const unknown = claudeAdapter.usage(two("claude-unknown-1"));
    expect(unknown.cost_usd).toBeNull();
    expect(unknown).not.toHaveProperty("cost_estimated");
  });
  it("adds the estimate of messages after the last result", () => {
    const result = { type: "result", subtype: "success", is_error: false, num_turns: 1, total_cost_usd: 0.5, usage: { input_tokens: 1, output_tokens: 1 } };
    const after = asst("z", "t", [{ type: "text", text: "x" }], { usage: u });
    const plain = claudeAdapter.usage([result]);
    expect(plain).not.toHaveProperty("cost_estimated");
    const r = claudeAdapter.usage([result, after]);
    expect(r.cost_usd).toBeCloseTo(0.5 + 0.030104, 9);
    expect(r).toMatchObject({ cost_estimated: true, input_tokens: 3 });
  });
});
