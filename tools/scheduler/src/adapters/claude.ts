import { dirname } from "node:path";
import { DISK_FULL } from "../chain/transient.ts";
import { CLAUDE_PRICES } from "./prices.ts";
import type { Adapter, ApiRetries, Command, Judgement, RateLimits, RateLimitWindow, StageRun, TimeoutDiagnosis, Usage } from "./types.ts";

type Rec = Record<string, unknown>;
const rec = (e: unknown): Rec => (typeof e === "object" && e !== null ? (e as Rec) : {});

export interface ClaudeStageRun extends StageRun {
  fallbackModel?: string;
}

export function claudeInit(events: unknown[]): Rec | null {
  return events.map(rec).find((e) => e.type === "system" && e.subtype === "init") ?? null;
}

export function claudeResult(events: unknown[]): Rec | null {
  const results = events.map(rec).filter((e) => e.type === "result");
  return results.length ? results[results.length - 1] : null;
}

/** Spec 245 AC-6: how long `claude -p` waits for a background task after its last turn. */
export const BG_WAIT_CEILING_MS = 5 * 60_000;

/** Spec 300 AC-1: the tools a read-only run has: no shell; Write and Edit are for the result file alone. */
const READ_ONLY_TOOL_SET = "Read,Glob,Grep,Write,Edit";

function buildCommand(run: ClaudeStageRun): Command {
  const argv = [
    "claude", "-p",
    "--output-format", "stream-json", "--verbose",
    "--model", run.model,
    "--max-turns", String(run.bounds.max_turns),
    "--max-budget-usd", String(run.bounds.max_cost_usd),
    ...(run.resume?['--resume',run.resume.sessionId]:['--session-id',run.sessionId]),
    "--permission-mode", "dontAsk",
    // A run must not inherit the maintainer's desktop: no user MCP servers or claude.ai connectors, and no user settings,
    // which is where the hooks and enabled plugins come from. Login is not a setting, so subscription auth still works;
    // "project" keeps the profile skills linked at .claude/skills, and AGENTS.md loads regardless.
    "--strict-mcp-config",
    "--setting-sources", "project",
  ];
  if (run.effort) argv.push("--effort", run.effort);
  if (run.fallbackModel) argv.push("--fallback-model", run.fallbackModel);
  // I5: plan, review, the question check and every conversation turn only read, whatever the profile allows; the result
  // file is their one write. `--allowedTools` is the approval rule, not a limit on which tools exist: the boundary is
  // `--tools` (spec 300), without which the session keeps Bash and the harness runs what it classifies as read-only.
  const readOnly = run.conversation || run.stage === "plan" || run.stage === "review" || run.stage === "question-check" || run.stage === "no-change-check";
  const tools = !readOnly && run.profile && run.profile.tools.length ? run.profile.tools : ["Read", "Glob", "Grep"];
  // Absolute-path permission rule: the // prefix replaces the leading slash (Edit(//tmp/x) means /tmp/x). Claude Code
  // matches file-path rules for Edit and Read only; an Edit rule also covers the Write tool, while a Write(path) rule
  // is accepted but never consulted (confirmed at the AC-29 hand-run: the plan stage's result write was denied).
  const writeResult = `Edit(/${run.resultPath})`;
  argv.push("--add-dir", dirname(run.resultPath));
  argv.push("--allowedTools", [...tools, writeResult].join(","));
  if (readOnly) argv.push("--tools", READ_ONLY_TOOL_SET);
  // The prompt goes on stdin: a standing agent's input can pass the 128 KiB a single argument may hold (spawn E2BIG).
  return { argv, stdin: run.prompt, env: { CI: "true", CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS: String(Math.min(BG_WAIT_CEILING_MS, run.bounds.timeout_min * 60_000)), BASH_MAX_TIMEOUT_MS: String(run.bounds.timeout_min * 60_000) } };
}

const isRetry = (e: Rec): boolean => e.type === "system" && e.subtype === "api_retry";
const isObject = (v: unknown): v is Rec => typeof v === "object" && v !== null;
const num = (v: unknown): number | null => (typeof v === "number" ? v : null);

/** Spec 061 AC-2: the count of `api_retry` records, how many had `no_response`, and what the last one said; undefined with none. */
export function claudeApiRetries(events: unknown[]): ApiRetries | undefined {
  const retries = events.map(rec).filter(isRetry);
  if (!retries.length) return undefined;
  const last = retries[retries.length - 1];
  const nr = isObject(last.no_response) ? last.no_response : null;
  return {
    count: retries.length,
    noResponses: retries.filter((r) => isObject(r.no_response)).length,
    last: {
      status: num(last.error_status),
      error: typeof last.error === "string" ? last.error : null,
      noResponse: nr ? { waitedMs: num(nr.waited_ms), retryWaitMs: num(nr.retry_wait_ms) } : null,
    },
  };
}

const AUTH_FAILED = "authentication_failed";

function judge(events: unknown[], exitCode: number | null, timedOut: boolean): Judgement {
  const j = judgeOutcome(events, exitCode, timedOut);
  const apiRetries = claudeApiRetries(events);
  // Spec 118 AC-1: the three shapes in which the harness says it could not authenticate.
  const authFailed = j.outcome === "failed" && (j.apiErrorStatus === 401 || apiRetries?.last.error === AUTH_FAILED
    || events.map(rec).some((e) => e.type === "assistant" && e.error === AUTH_FAILED));
  return { ...j, ...(apiRetries ? { apiRetries } : {}), ...(authFailed ? { authFailed: true as const } : {}) };
}

/** Spec 118 AC-4: the harness probe's prompt, written to the child's stdin. */
export const HARNESS_PROBE_PROMPT = "Reply with the word ok.";

/** Spec 118 AC-4: one turn, no tool, nothing of the maintainer's desktop. */
function probeCommand(model: string): Command {
  const argv = [
    "claude", "-p", "--output-format", "stream-json", "--verbose", "--model", model, "--max-turns", "1",
    "--permission-mode", "dontAsk", "--strict-mcp-config", "--setting-sources", "project", "--tools", "",
  ];
  return { argv, stdin: HARNESS_PROBE_PROMPT, env: { CI: "true" } };
}

function judgeOutcome(events: unknown[], exitCode: number | null, timedOut: boolean): Judgement {
  const result = claudeResult(events);
  const retries = events.map(rec).filter(isRetry);
  const lastRetryStatus = retries.length ? retries[retries.length - 1].error_status : null;
  const retryStatus = typeof lastRetryStatus === "number" ? lastRetryStatus : null;
  const apiErrorStatus = (result && typeof result.api_error_status === "number" ? result.api_error_status : null) ?? retryStatus;
  const finalText = result && typeof result.result === "string" ? result.result : null;
  if (timedOut) return { outcome: "timeout", reason: "stage timeout", apiErrorStatus, finalText };
  if (!result) return { outcome: "failed", reason: "no result event", apiErrorStatus, finalText };
  const subtype = String(result.subtype ?? "");
  if (subtype === "error_max_turns" || subtype === "error_max_budget_usd") {
    return { outcome: "bounds", reason: subtype === "error_max_turns" ? "max turns reached" : "max budget reached", apiErrorStatus, finalText };
  }
  if (result.is_error === true) return { outcome: "failed", reason: finalText ?? subtype, apiErrorStatus, finalText };
  const init = claudeInit(events);
  const pluginErrors = (init?.plugin_errors as unknown[] | undefined) ?? [];
  const mcpErrors = (init?.mcp_server_errors as unknown[] | undefined) ?? [];
  if (pluginErrors.length || mcpErrors.length) {
    return { outcome: "failed", reason: `plugin errors: ${JSON.stringify([...pluginErrors, ...mcpErrors])}`, apiErrorStatus, finalText };
  }
  if (exitCode !== 0) return { outcome: "failed", reason: `exit ${exitCode}`, apiErrorStatus, finalText };
  return { outcome: "ok", reason: null, apiErrorStatus, finalText };
}

/**
 * Issue #1033: what this run spent. A resumed session's `total_cost_usd` (and `modelUsage`) carries the cost of the
 * session's earlier runs; `model_usage_since_last_result` holds only what this process spent before each result, so the
 * run's cost is their sum over the run's results. Without that field the total is taken as before, except that a run
 * whose result reports no token used spent nothing, whatever the session had spent before.
 */
export function runCost(events: unknown[], result: Rec, tokens: number): number | null {
  const results = events.map(rec).filter((e) => e.type === "result");
  if (results.every((r) => isObject(r.model_usage_since_last_result))) {
    let sum = 0;
    for (const r of results) for (const m of Object.values(r.model_usage_since_last_result as Rec)) sum += Number(rec(m).costUSD ?? 0);
    return sum;
  }
  if (isObject(result.usage) && tokens === 0) return 0;
  return typeof result.total_cost_usd === "number" ? result.total_cost_usd : null;
}

interface MessageUsage { model: string; input: number; output: number; cache_read: number; cache_write: number }

/** Spec 245 AC-4: the usage of the last `assistant` event of each `message.id`, in order, from event index `from`. */
function messageUsages(events: unknown[], from = 0): Map<string, MessageUsage> {
  const out = new Map<string, MessageUsage>();
  events.slice(from).map(rec).forEach((e, i) => {
    if (e.type !== "assistant") return;
    const m = rec(e.message);
    const id = typeof m.id === "string" ? m.id : `#${from + i}`;
    const u = rec(m.usage);
    out.delete(id);
    out.set(id, {
      model: typeof m.model === "string" ? m.model : "",
      input: Number(u.input_tokens ?? 0), output: Number(u.output_tokens ?? 0),
      cache_read: Number(u.cache_read_input_tokens ?? 0), cache_write: Number(u.cache_creation_input_tokens ?? 0),
    });
  });
  return out;
}

function estimate(msgs: Iterable<MessageUsage>): { cost: number | null; tokens: Omit<Usage, "cost_usd" | "turns" | "tool_calls">; turns: number } {
  const tokens = { input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0 };
  let cost: number | null = null;
  let turns = 0;
  for (const m of msgs) {
    turns++;
    tokens.input_tokens += m.input; tokens.output_tokens += m.output;
    tokens.cache_read_tokens += m.cache_read; tokens.cache_write_tokens += m.cache_write;
    const p = Object.hasOwn(CLAUDE_PRICES, m.model) ? CLAUDE_PRICES[m.model] : null;
    if (p) cost = (cost ?? 0) + (m.input * p.input + m.output * p.output + m.cache_read * p.cache_read + m.cache_write * p.cache_write) / 1e6;
  }
  return { cost, tokens, turns };
}

function rateWindow(v: unknown): RateLimitWindow | null {
  const w = rec(v);
  const u = w.utilization, r = w.resetsAt;
  if (typeof u !== "number" || !Number.isFinite(u) || u < 0) return null;
  if (typeof r !== "number" || !Number.isFinite(r) || r <= 0) return null;
  const d = new Date(r * 1000);
  if (Number.isNaN(d.getTime())) return null;
  return { utilization: u, resets_at: d.toISOString() };
}

/** Spec 373 AC-1: the last `rate_limit_event` that carries `unifiedWindows`. */
function claudeRateLimits(events: unknown[]): { rate_limits?: RateLimits } {
  let last: Record<string, unknown> | null = null;
  for (const e of events.map(rec)) {
    if (e.type !== "rate_limit_event") continue;
    const w = rec(e.rate_limit_info).unifiedWindows;
    if (w !== null && typeof w === "object" && !Array.isArray(w)) last = e;
  }
  if (!last) return {};
  const w = rec(rec(last.rate_limit_info).unifiedWindows);
  const five_hour = rateWindow(w.five_hour), seven_day = rateWindow(w.seven_day);
  if (!five_hour && !seven_day) return {};
  let at: string | null = null;
  if (typeof last.written_at === "string") {
    const d = new Date(last.written_at);
    if (!Number.isNaN(d.getTime())) at = d.toISOString();
  }
  return { rate_limits: { at, five_hour, seven_day } };
}

function usage(events: unknown[]): Usage {
  return { ...usageBase(events), ...claudeRateLimits(events) };
}

function usageBase(events: unknown[]): Usage {
  const assistants = events.map(rec).filter((e) => e.type === "assistant");
  const tool_calls = assistants.reduce((n, e) => {
    const content = (rec(e.message).content as unknown[] | undefined) ?? [];
    return n + content.filter((c) => rec(c).type === "tool_use").length;
  }, 0);
  const result = claudeResult(events);
  if (result) {
    const u = rec(result.usage);
    const tokens = {
      input_tokens: Number(u.input_tokens ?? 0),
      output_tokens: Number(u.output_tokens ?? 0),
      cache_read_tokens: Number(u.cache_read_input_tokens ?? 0),
      cache_write_tokens: Number(u.cache_creation_input_tokens ?? 0),
    };
    const base = runCost(events, result, Object.values(tokens).reduce((a, b) => a + b, 0));
    const lastResult = events.map(rec).map((e) => e.type).lastIndexOf("result");
    const after = messageUsages(events, lastResult + 1);
    if (after.size === 0) return { cost_usd: base, ...tokens, turns: Number(result.num_turns ?? 0), tool_calls };
    const est = estimate(after.values());
    return {
      cost_usd: est.cost === null ? base : (base ?? 0) + est.cost,
      input_tokens: tokens.input_tokens + est.tokens.input_tokens,
      output_tokens: tokens.output_tokens + est.tokens.output_tokens,
      cache_read_tokens: tokens.cache_read_tokens + est.tokens.cache_read_tokens,
      cache_write_tokens: tokens.cache_write_tokens + est.tokens.cache_write_tokens,
      turns: Number(result.num_turns ?? 0) + est.turns, tool_calls,
      ...(est.cost === null ? {} : { cost_estimated: true as const }),
    };
  }
  const est = estimate(messageUsages(events).values());
  return { cost_usd: est.cost, ...est.tokens, turns: est.turns, tool_calls, ...(est.cost === null ? {} : { cost_estimated: true as const }) };
}

/** Spec 245 AC-3: the run's state at the kill, from the events received before it. */
export function claudeTimeoutDiagnosis(events: unknown[]): TimeoutDiagnosis {
  const evs = events.map(rec);
  let lastTool: { id: string; name: string; at: string | null } | null = null;
  const answered = new Set<string>();
  const bgBash = new Set<string>();
  const started = new Map<string, { toolUseId: string | null; backgrounded: boolean }>();
  const ended = new Set<string>();
  const messages = new Map<string, { text: boolean; tool: boolean; at: string | null }>();
  let anon = 0;
  for (const e of evs) {
    const ts = typeof e.timestamp === "string" ? e.timestamp : null;
    if (e.type === "system" && e.subtype === "task_started" && typeof e.task_id === "string") {
      started.set(e.task_id, { toolUseId: typeof e.tool_use_id === "string" ? e.tool_use_id : null, backgrounded: e.is_backgrounded === true });
    } else if (e.type === "system" && e.subtype === "task_notification" && typeof e.task_id === "string") ended.add(e.task_id);
    const m = rec(e.message);
    const content = Array.isArray(m.content) ? m.content.map(rec) : [];
    if (e.type === "assistant") {
      const id = typeof m.id === "string" ? m.id : `anon${anon++}`;
      const g = messages.get(id) ?? { text: false, tool: false, at: null };
      for (const b of content) {
        if (b.type === "text") g.text = true;
        if (b.type === "tool_use") {
          g.tool = true;
          if (typeof b.id === "string") {
            lastTool = { id: b.id, name: String(b.name ?? ""), at: ts };
            if (b.name === "Bash" && rec(b.input).run_in_background === true) bgBash.add(b.id);
          }
        }
      }
      g.at = ts;
      messages.delete(id);
      messages.set(id, g);
    } else if (e.type === "user") {
      for (const b of content) if (b.type === "tool_result" && typeof b.tool_use_id === "string") answered.add(b.tool_use_id);
    }
  }
  const background = [...started].some(([id, t]) => !ended.has(id) && (t.backgrounded || (t.toolUseId !== null && bgBash.has(t.toolUseId))));
  const finals = [...messages.values()].filter((g) => g.text && !g.tool);
  return {
    last_tool: lastTool?.name ?? null,
    last_tool_at: lastTool?.at ?? null,
    last_tool_answered: lastTool ? answered.has(lastTool.id) : false,
    background_running: background,
    final_answer_at: finals.length ? finals[finals.length - 1].at : null,
  };
}

const REFUSAL_PREFIX = "The command was not started:";

function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((c) => (typeof c === "string" ? c : String(rec(c).text ?? ""))).join("");
}

/**
 * Spec 059 AC-2: `ENOSPC` when the run has a Bash call and every one was answered with the harness's "not started"
 * refusal for a full disk; null otherwise (no Bash call, a Bash call that ran, or one with no result).
 */
export function claudeHostRefusal(events: unknown[]): string | null {
  const calls: string[] = [];
  const results = new Map<string, string>();
  for (const e of events.map(rec)) {
    const content = rec(e.message).content;
    if (!Array.isArray(content)) continue;
    for (const b of content.map(rec)) {
      if (e.type === "assistant" && b.type === "tool_use" && b.name === "Bash" && typeof b.id === "string") calls.push(b.id);
      else if (e.type === "user" && b.type === "tool_result" && typeof b.tool_use_id === "string") results.set(b.tool_use_id, resultText(b.content));
    }
  }
  if (!calls.length) return null;
  for (const id of calls) {
    const text = results.get(id);
    if (text === undefined || !text.startsWith(REFUSAL_PREFIX) || !text.includes("ENOSPC")) return null;
  }
  return DISK_FULL;
}

export const claudeAdapter: Adapter = { harness: "claude", buildCommand, judge, usage, timeoutDiagnosis: claudeTimeoutDiagnosis, hostRefusal: claudeHostRefusal, probeCommand };
