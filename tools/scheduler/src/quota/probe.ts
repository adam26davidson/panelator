import { spawn as nodeSpawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Adapter } from "../adapters/types.ts";
import { record } from "../events/store.ts";
import type { ParameterStore } from "../parameters/store.ts";
import { HARNESS_PROBE_MODEL, runProbeCommand } from "../service/harness-probe.ts";
import type { StatePaths } from "../state/paths.ts";
import { applyQuotaProbe, judgeQuotaProbe, quotaParams } from "./book.ts";
import { usableReport } from "./utilisation.ts";

/**
 * Spec 383: while a Claude limit is recorded and no run reports, one minimal run refreshes the book's report and the limit's
 * reset. It is no stage run: it reaches neither `runStage` nor `observeRun`, writes no run directory and no usage record,
 * and records no limit.
 */

export interface QuotaProbeDeps {
  paths: StatePaths;
  adapter: Pick<Adapter, "probeCommand" | "judge" | "usage">;
  parameters?: ParameterStore;
  log: (rec: Record<string, unknown>) => void;
  now: () => Date;
  /** Test seam; node's `spawn` when unset. */
  spawn?: typeof nodeSpawn;
}

/**
 * Judges the probe under the book's lock and returns `null` when none starts. Otherwise the run is `done`, which the caller
 * does not await for the tick: it is wrapped in an object so awaiting this function never waits for the run.
 */
export async function startQuotaProbe(deps: QuotaProbeDeps): Promise<{ done: Promise<void> } | null> {
  const params = await quotaParams(deps.parameters);
  const judged = await judgeQuotaProbe(deps.paths, deps.now(), params.probeIntervalMs, deps.log);
  if (!judged) return null;
  return { done: runProbe(deps, judged, params.sessionWindowMs) };
}

async function runProbe(deps: QuotaProbeDeps, judged: { run_id: string; started_at: string }, sessionWindowMs: number): Promise<void> {
  const { run_id, started_at } = judged;
  const model = HARNESS_PROBE_MODEL;
  const t0 = Date.now();
  let cwd: string | undefined;
  let events: unknown[] = [];
  let exitCode: number | null = null;
  let timedOut = false;
  let spawnFailed = false;
  try {
    cwd = await mkdtemp(join(tmpdir(), "panelator-quota-probe-"));
    const r = await runProbeCommand(deps.adapter.probeCommand!(model), cwd, deps.spawn ?? nodeSpawn);
    ({ events, exitCode, timedOut, spawnFailed } = r);
  } catch {
    spawnFailed = true;
  } finally {
    if (cwd) await rm(cwd, { recursive: true, force: true }).catch(() => {});
  }
  const judgement = deps.adapter.judge(events, exitCode, timedOut);
  const usage = deps.adapter.usage(events);
  const outcome: "lifted" | "limited" | "failed" = timedOut || spawnFailed ? "failed"
    : judgement.outcome === "ok" ? "lifted"
    : judgement.outcome === "failed" && judgement.apiErrorStatus === 429 ? "limited" : "failed";
  const reason = outcome === "lifted" ? null
    : (outcome === "failed" && timedOut ? "timeout" : outcome === "failed" && spawnFailed ? "not started" : judgement.reason ?? null)?.slice(0, 300) ?? null;
  const end = deps.now();
  const ended_at = end.toISOString();
  const result = { run_id, model, started_at, ended_at, rate_limits: usage.rate_limits };
  const usable = usableReport({ ...result, rate_limits: usage.rate_limits ?? null }) !== null;
  let applied: { report_applied: boolean; report_at: string | null; dropped: string[]; moved: unknown[] } = { report_applied: false, report_at: null, dropped: [], moved: [] };
  if (outcome === "lifted" || (outcome === "limited" && usable)) {
    applied = await applyQuotaProbe(deps.paths, { ...result, outcome }, end, sessionWindowMs, deps.log);
  }
  try {
    await record(deps.paths, "quota.probe", end, {
      run_id, model, outcome, reason, cost_usd: usage.cost_usd ?? null,
      input_tokens: usage.input_tokens ?? null, output_tokens: usage.output_tokens ?? null,
      cache_read_tokens: usage.cache_read_tokens ?? null, cache_write_tokens: usage.cache_write_tokens ?? null,
      started_at, ended_at, wall_seconds: Math.max(0, (end.getTime() - Date.parse(started_at)) / 1000),
      ...(usage.rate_limits ? { rate_limits: usage.rate_limits } : {}),
      report_applied: applied.report_applied, dropped: applied.dropped, moved: applied.moved,
    }, { run_id });
  } catch { /* the book's update stands */ }
  try {
    deps.log({ kind: "quota-probe", run_id, model, outcome, reason, cost_usd: usage.cost_usd ?? null, report_at: applied.report_at, dropped: applied.dropped, moved: applied.moved, ms: Date.now() - t0 });
  } catch { /* a log line never fails the probe */ }
}
