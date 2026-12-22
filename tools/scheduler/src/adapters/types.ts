import type { RunOutcome } from "../state/runs.ts";
import type { AgentStageName, Bounds, Harness, Profile } from "../types.ts";

export interface StageRun {
  resume?:{sessionId:string};
  conversation?:boolean;
  runId: string;
  stage: AgentStageName;
  attempt: number;
  issue: number;
  prompt: string;
  model: string;
  bounds: Bounds;
  worktree: string;
  sessionId: string;
  resultPath: string;
  profile: Profile | null;
  effort?: string;
}

/** Spec 373 AC-1: one window of the account's reported utilisation (0.22 is 22%). */
export interface RateLimitWindow { utilization: number; resets_at: string }
/** Spec 373 AC-1: the last `rate_limit_event` of a Claude run. */
export interface RateLimits { at: string | null; five_hour: RateLimitWindow | null; seven_day: RateLimitWindow | null }

export interface Usage {
  /** Spec 373 AC-1: the last utilisation report of the run. */
  rate_limits?: RateLimits;
  cost_usd: number | null;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  turns: number;
  tool_calls: number;
  /** Spec 245 AC-4: the cost is estimated (wholly or in part) from assistant token usage at the model's prices. */
  cost_estimated?: true;
}

/** Spec 245 AC-3: what the stream shows of the run's state when it was killed. */
export interface TimeoutDiagnosis {
  last_tool: string | null;
  last_tool_at: string | null;
  last_tool_answered: boolean | null;
  background_running: boolean | null;
  final_answer_at: string | null;
}

/** Spec 061 AC-2: the stream's `api_retry` records, summarised; the full records stay in events.jsonl. */
export interface ApiRetries {
  count: number;
  /** How many of the retries carried a `no_response` object. */
  noResponses: number;
  last: {
    status: number | null;
    error: string | null;
    noResponse: { waitedMs: number | null; retryWaitMs: number | null } | null;
  };
}

export interface Judgement {
  outcome: RunOutcome;
  reason: string | null;
  apiErrorStatus: number | null;
  finalText: string | null;
  /** Spec 061 AC-2: present only when the stream holds an `api_retry` record. */
  apiRetries?: ApiRetries;
  /** Spec 118 AC-1: present only on a `failed` run whose harness could not authenticate. */
  authFailed?: true;
}

export interface Command {
  argv: string[];
  env: Record<string, string>;
  /** Written to the child's stdin; a prompt in argv fails with E2BIG past Linux's 128 KiB per-argument limit. */
  stdin?: string;
}

export interface Adapter {
  harness: Harness;
  /** Spec 013: the vendor whose quota a run counts against, when `harness` is not one (a test's fake harness). */
  quotaHarness?: Harness;
  buildCommand(run: StageRun): Command;
  judge(events: unknown[], exitCode: number | null, timedOut: boolean): Judgement;
  usage(events: unknown[]): Usage;
  /** Spec 245 AC-3: the run's state at the kill, read from the events received before it. */
  timeoutDiagnosis?(events: unknown[]): TimeoutDiagnosis;
  /** True for a record that ends one agent turn; the runner counts these against bounds.max_turns. */
  isTurnEnd?(event: unknown): boolean;
  /**
   * Spec 059 AC-2: a label (`ENOSPC`) when the harness refused every shell command of the run for a host resource, else
   * null. Not defined for a harness whose refusal message is not known.
   */
  hostRefusal?(events: unknown[]): string | null;
  /**
   * True for a stage whose run has no tool that writes files on this harness: when its result file is missing, the
   * runner takes the result from the last JSON object in the final assistant text instead (final review T1).
   */
  resultInText?(stage: AgentStageName): boolean;
  /** Spec 118 AC-4: the command of the smallest run that shows whether the harness can authenticate; only Claude has one. */
  probeCommand?(model: string): Command;
}

export type { RunOutcome };
