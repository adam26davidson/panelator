import { accumulateCompletion, addModelSpend, exceedsCapacity, reconstructEvidence, recordSessionHit, selectCapacity, type CapacityObservation, type EvidenceWindow, type WindowDrift } from "./capacity.ts";
import { ServiceLog } from "../service/log.ts";
import { collectOpenAICosts, learnOpenAI, OPENAI_WINDOWS, openAIRate, openAIUsable, type OpenAIUsageState } from './openai-usage.ts';
import { readOpenAIUsage, validateReading, type OpenAIReader, type OpenAIReading, type OpenAIReadResult } from './openai-reader.ts';
import { readdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Judgement } from "../adapters/types.ts";
import type { ParameterStore } from "../parameters/store.ts";
import { withStateLock } from "../parameters/store.ts";
import { parseDuration } from "../standing/registry.ts";
import { listAgentStates } from "../standing/state.ts";
import { record } from "../events/store.ts";
import { listClaims, type Claim } from "../state/claims.ts";
import type { StatePaths } from "../state/paths.ts";
import { remainingInvocations, reservationFor, type Reservation, type Route } from "./pipeline-reservation.ts";
import type { Notifier } from "../notify/types.ts";
import { readUsageRecord, type UsageRecord } from "../state/runs.ts";
import { ASTRA, STRONG_OPENAI_FALLBACK, type AgentStageName, type Harness, type StageDefinition, type Tier } from "../types.ts";
import { chatgptLimit, JUST_RESET_WAIT_MS, keyCovers, parseLimit, type LimitScope } from "./parse.ts";
import { WINDOWS, applyCompletion, applyReport, emptyUsage, measureAt, normalizeUsage, project, settle, usableReport, type ClaudeUsage, type Completion, type WindowName } from "./utilisation.ts";

/** Spec 013: the quota book, `quota.json` in the state directory. */
export interface Limit {
  key: string;
  scope: LimitScope;
  resets_at: string;
  source: "stated" | "backoff";
  reason: string;
  hit_at: string;
  run_id: string;
  openai_report?: { read_at: string; windows: { duration: number; resetsAt: number }[] };
  /** Spec 490 AC-4: the launch that tries a lapsed backoff first. */
  trial?: { what: string; stage: string; at: string };
}
/** Spec 490: a trial mark blocks the other launches for this long. */
export const TRIAL_SETTLE_MS = 120_000;
export type QuotaWindow = EvidenceWindow;
/** Spec 260 AC-1: a Claude run in flight, keyed `<what>|<stage>`. `confirmed` is set by the runner's write. */
export interface InFlight {
  model: string;
  started_at: string;
  confirmed?: true;
}
export interface Book {
  openai_usage?: OpenAIUsageState;
  limits: Record<string, Limit>;
  /** Consecutive backoff hits per key (AC-3). */
  backoff: Record<string, number>;
  /** The Claude session window (AC-8). */
  window: QuotaWindow | null;
  /** Spec 363: dated hits and safe closes, five windows of each kind. */
  capacity: CapacityObservation[];
  /** Anonymous pre-rule-3 samples retained only for diagnosis. */
  legacy_capacity?: number[];
  /** Cost of the last ten ok runs per `stage|model`. */
  costs: Record<string, number[]>;
  seeded: boolean;
  /** Spec 260 AC-1: Claude runs in flight. */
  in_flight: Record<string, InFlight>;
  /** Spec 363 AC-4: 3 after typed evidence is reconstructed once. */
  capacity_rule?: number;
  /** Spec 380 AC-1: the latest Claude report and the evidence of the utilisation measure. Absent until a locked update creates it. */
  claude_usage?: ClaudeUsage;
  /** Spec 383 AC-2: the last quality probe's start; absent until one starts. */
  claude_probe?: { started_at: string; run_id: string };
}

export const BACKOFF_BASE_MS = 15 * 60_000;
export const BACKOFF_MAX_MS = 4 * 3_600_000;
/** AC-1: no quota wait is longer than this, whatever a message says. */
export const MAX_WAIT_MS = 7 * 86_400_000;
const COST_SAMPLES = 10;
const CAPACITY_RULE = 3;
/** Spec 373 AC-4: the book is "over" when its spend share exceeds the reported utilisation by more than this. */
const DRIFT_MARGIN = 0.25;
/** Spec 373 AC-4: consecutive over reports before the window's spend is corrected. */
const DRIFT_REPORTS = 2;
const round6 = (x: number): number => Math.round(x * 1e6) / 1e6;
/** Spec 260 AC-1: an in-flight entry no runner write has confirmed is dropped after this long. */
const UNCONFIRMED_MAX_MS = 10 * 60_000;

export interface QuotaParams {
  modelFallback: boolean;
  modelFallbackModel: string;
  planWindows: boolean;
  sessionWindowMs: number;
  /** Spec 383 AC-1: the age of the latest report (and of the last probe) before a probe starts. */
  probeIntervalMs: number;
  openaiUsageIntervalMs?: number;
}
export const DEFAULT_QUOTA_PARAMS: QuotaParams = { modelFallback: true, modelFallbackModel: "claude-opus-5-5", planWindows: true, sessionWindowMs: 5 * 3_600_000, probeIntervalMs: 30 * 60_000, openaiUsageIntervalMs: 5 * 60_000 };

/** The quota parameters from the store; a store without them (older state, tests) gives the defaults. */
export async function quotaParams(store?: ParameterStore): Promise<QuotaParams> {
  const read = async <T>(name: string, fallback: T): Promise<T> => {
    if (!store || !Object.hasOwn(store.definitions, name)) return fallback;
    try {
      return (await store.read(name)).value as T;
    } catch {
      return fallback;
    }
  };
  return {
    modelFallback: await read("quota.model_limit_fallback", DEFAULT_QUOTA_PARAMS.modelFallback),
    modelFallbackModel: await read("quota.model_limit_fallback_model", DEFAULT_QUOTA_PARAMS.modelFallbackModel),
    planWindows: await read("quota.plan_windows", DEFAULT_QUOTA_PARAMS.planWindows),
    sessionWindowMs: parseDuration(await read("quota.session_window", "5h")),
    probeIntervalMs: parseDuration(await read("quota.probe_interval", "30m")),
    openaiUsageIntervalMs: parseDuration(await read("quota.openai_usage_interval", "5m")),
  };
}

const empty = (): Book => ({ limits: {}, backoff: {}, window: null, capacity: [], costs: {}, seeded: false, in_flight: {}, capacity_rule: CAPACITY_RULE });

export async function readBook(paths: StatePaths): Promise<Book> {
  try {
    const { waiting: _dropped, ...rest } = JSON.parse(await readFile(paths.quota, "utf8"));
    const book: Book = { ...empty(), ...rest };
    // An unversioned persisted book must still migrate on its first locked update.
    if (rest.capacity_rule === undefined) delete book.capacity_rule;
    return book;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return empty();
    throw e;
  }
}

async function writeBook(paths: StatePaths, book: Book): Promise<void> {
  await writeFile(paths.quota + ".tmp", JSON.stringify(book, null, 2));
  await rename(paths.quota + ".tmp", paths.quota);
}

type Log = (rec: Record<string, unknown>) => void;

/** Spec 260 AC-1: entries of an earlier window, and unconfirmed ones ten minutes old, are dropped. */
function prune(book: Book, now: Date): void {
  const start = book.window ? Date.parse(book.window.start) : null;
  for (const [key, e] of Object.entries(book.in_flight)) {
    const at = Date.parse(e.started_at);
    if ((start !== null && at < start) || (!e.confirmed && now.getTime() - at > UNCONFIRMED_MAX_MS)) delete book.in_flight[key];
  }
}

/** `now` null skips the pruning (a caller with no clock of its own). */
function update<T>(paths: StatePaths, now: Date | null, fn: (book: Book) => Promise<T> | T, log?: Log, migration: { sessionWindowMs?: number; excludeRunId?: string } = {}): Promise<T> {
  return withStateLock(paths.quota, async () => {
    const book = await readBook(paths);
    if (book.capacity_rule !== CAPACITY_RULE) {
      const sourceRule = book.capacity_rule ?? 0;
      const legacy = book.capacity as unknown as number[];
      let sessionWindowMs = migration.sessionWindowMs;
      if (sessionWindowMs === undefined) {
        try {
          const stored = JSON.parse(await readFile(paths.parameters, "utf8"));
          sessionWindowMs = parseDuration(stored["quota.session_window"].value);
        } catch { /* Older/missing parameter stores use the existing default. */ }
      }
      if (!sessionWindowMs || !Number.isFinite(sessionWindowMs) || sessionWindowMs < 0) sessionWindowMs = DEFAULT_QUOTA_PARAMS.sessionWindowMs;
      const rebuilt = await reconstructEvidence(paths.events, now ?? new Date(), sessionWindowMs, migration.excludeRunId);
      book.legacy_capacity = [...legacy];
      book.capacity = rebuilt.capacity;
      if (book.window) {
        const w = rebuilt.window;
        book.window.model_spend_usd = w && Date.parse(w.start) === Date.parse(book.window.start) && Date.parse(w.end) === Date.parse(book.window.end) && w.spent_usd === book.window.spent_usd ? w.model_spend_usd ?? null : null;
      }
      book.capacity_rule = CAPACITY_RULE;
      // One diagnostic even on clockless runner/release updates. No historical events are emitted.
      (log ?? ((r) => new ServiceLog(paths.serviceLog).write(r)))({
        kind: "quota-capacity-migrated", source_rule: sourceRule, legacy_count: legacy.length,
        rebuilt_hits: book.capacity.filter((o) => o.kind === "hit").length,
        rebuilt_closed: book.capacity.filter((o) => o.kind === "closed").length, skipped_records: rebuilt.skipped,
      });
    }
    if (now) prune(book, now);
    const out = await fn(book);
    if (now) {
      // Spec 380 AC-1, AC-2, AC-5: apply completions before dropping expired-week
      // dollars needed by their report pairs; every clocked update still expires keys,
      // without seeding evidence.
      try {
        if (book.claude_usage) {
          book.claude_usage = normalizeUsage(book.claude_usage);
          settle(book.claude_usage, now);
        }
      } catch { /* malformed utilisation evidence never fails the existing update */ }
    }
    await writeBook(paths, book);
    return out;
  });
}

export interface OpenAIContext {
  /** One decision may probe its route before evaluating a cost-capped retry. */
  prepared?: boolean;
  reader?: OpenAIReader;
  now?: () => Date;
  log?: Log;
}
export interface OpenAIRefreshOptions extends OpenAIContext {
  mode: 'tick' | 'launch' | 'force';
  intervalMs?: number;
  /** A failed run must not consume an attempt initiated before it ended. */
  after?: string;
  /** A run-owned observation emits its own event and log through the runner. */
  runId?: string;
}
interface OpenAIRefreshOwner {
  runId?: string;
  force: boolean;
  launch: boolean;
  phase: 'checking' | 'reading' | 'skipped';
}
const openAIRefreshes = new Map<string, { started: number; owner: OpenAIRefreshOwner; promise: Promise<OpenAIReadResult> }>();

function sourceState(state: OpenAIUsageState, reason: OpenAIUsageState['reason'], log: Log): void {
  const source = reason ? 'fallback' : 'usable';
  if (state.source !== source || state.reason !== reason) log({ kind: 'quota-openai-source', provider: 'openai', state: source, ...(reason ? { reason } : {}) });
  state.source = source;
  if (reason) state.reason = reason; else delete state.reason;
}

function fullOpenAILimit(reading: OpenAIReading, runId = ''): Limit | null {
  const windows = OPENAI_WINDOWS.map(k => reading[k]).filter(w => w.usedPercent >= 100).map(w => ({ duration: w.windowDurationMins, resetsAt: w.resetsAt }));
  if (!windows.length) return null;
  return { key: 'pi:openai', scope: 'unknown', source: 'stated', resets_at: new Date(Math.max(...windows.map(w => w.resetsAt)) * 1000).toISOString(), reason: 'OpenAI reported subscription usage full', hit_at: reading.at, run_id: runId, openai_report: { read_at: reading.at, windows } };
}

/** Subprocess and usage I/O run outside the existing atomic book transaction. Errors are fail-open. */
export function refreshOpenAIUsage(paths: StatePaths, opts: OpenAIRefreshOptions): Promise<OpenAIReadResult> {
  return refreshOpenAIUsageBefore(paths, opts, Date.now() + 3000);
}

async function refreshOpenAIUsageBefore(paths: StatePaths, opts: OpenAIRefreshOptions, deadlineAt: number): Promise<OpenAIReadResult> {
  const clock = opts.now ?? (() => new Date());
  const log: Log = r => { try { (opts.log ?? (x => new ServiceLog(paths.serviceLog).write(x)))(r); } catch { /* diagnostics cannot prevent a launch */ } };
  try {
    const ongoing = openAIRefreshes.get(paths.quota);
    if (ongoing && (!opts.after || ongoing.started >= Date.parse(opts.after))) {
      // A cached tick result is not an attempt a forced or stale-candidate read
      // can consume. Upgrade admission while it is being checked, or start a
      // fresh attempt after an already-skipped check has left the coordinator.
      if (ongoing.owner.phase === 'skipped' && opts.mode !== 'tick') {
        await ongoing.promise;
        return refreshOpenAIUsageBefore(paths, opts, deadlineAt);
      }
      if (opts.mode === 'force') ongoing.owner.force = true;
      if (opts.mode === 'launch') ongoing.owner.launch = true;
      // A completion joining a tick/launch attempt owns its one limit record.
      if (opts.runId !== undefined) ongoing.owner.runId ??= opts.runId;
      return await ongoing.promise;
    }
    if (ongoing) {
      // Do not reuse a pre-completion report for a failed run. The old attempt is already bounded.
      await ongoing.promise;
      return refreshOpenAIUsageBefore(paths, { ...opts, after: undefined }, deadlineAt);
    }
    const started = clock();
    const owner: OpenAIRefreshOwner = { runId: opts.runId, force: opts.mode === 'force', launch: opts.mode === 'launch', phase: 'checking' };
    // Install the shared promise synchronously, before any book read yields to a second caller.
    const promise = (async (): Promise<OpenAIReadResult> => {
      const previous = await readBook(paths);
      const s = previous.openai_usage;
      const interval = opts.intervalMs ?? DEFAULT_QUOTA_PARAMS.openaiUsageIntervalMs!;
      const age = s?.reading ? started.getTime() - Date.parse(s.reading.at) : Infinity;
      if (!owner.force && !owner.launch && s?.attempted_at && started.getTime() - Date.parse(s.attempted_at) < interval) {
        owner.phase = 'skipped';
        if (s.source === 'usable' && !openAIUsable(s, started)) await update(paths, started, book => {
          const state = book.openai_usage;
          if (state?.source === 'usable' && !openAIUsable(state, started)) sourceState(state, OPENAI_WINDOWS.some(k => state.reading![k].resetsAt * 1000 <= started.getTime()) ? 'reset' : 'stale', log);
        }, log);
        return { ok: false, reason: 'timeout' };
      }
      if ((!owner.force && !owner.launch && age < interval) || (!owner.force && owner.launch && openAIUsable(s, started) && age <= 30_000)) {
        owner.phase = 'skipped';
        return s?.reading ? { ok: true, reading: s.reading } : { ok: false, reason: 'shape' };
      }
      owner.phase = 'reading';
      let timer: ReturnType<typeof setTimeout> | undefined;
      let result: OpenAIReadResult;
      let costs: UsageRecord[] = [];
      let evidenceOK = true;
      const abort = new AbortController();
      try {
        const attempt = Promise.all([
          (opts.reader ?? (signal => readOpenAIUsage({ signal })))(abort.signal),
          collectOpenAICosts(paths.usage).catch(() => { evidenceOK = false; return []; }),
        ]);
        const got = await Promise.race([attempt, new Promise<null>(r => { timer = setTimeout(() => { abort.abort(); r(null); }, Math.max(0, deadlineAt - Date.now() - 70)); })]);
        if (!got) {
          // Give the production reader's forced-kill cleanup its reserved slice.
          await new Promise(r => setTimeout(r, 60));
          result = { ok: false, reason: 'timeout' };
        }
        else {
          costs = got[1]; result = got[0];
          if (result.ok) {
            // Sanitize injected readers too; never persist an object's extra properties.
            const r = validateReading({ rateLimits: { primary: result.reading.five_hour, secondary: result.reading.seven_day } }, new Date(result.reading.at));
            result = r ? { ok: true, reading: r } : { ok: false, reason: 'shape' };
          } else if (!['spawn','rpc','protocol','shape','overflow','exit','timeout'].includes(result.reason)) result = { ok: false, reason: 'protocol' };
        }
      } catch { result = { ok: false, reason: 'protocol' }; }
      finally { if (timer) clearTimeout(timer); abort.abort(); }
      const completed = clock();
      if (result.ok && Date.parse(result.reading.at) > completed.getTime()) result = { ok: false, reason: 'shape' };
      let changed: Limit | null = null;
      await update(paths, completed, book => {
        const state = book.openai_usage ??= { samples: [] };
        if ((state.attempted_at && Date.parse(state.attempted_at) > started.getTime()) ||
            (result.ok && state.reading && (Date.parse(state.reading.at) > Date.parse(result.reading.at) || (state.reading.at === result.reading.at && JSON.stringify(state.reading) !== JSON.stringify(result.reading))))) return;
        state.attempted_at = started.toISOString(); state.completed_at = completed.toISOString();
        if (!result.ok) { sourceState(state, result.reason, log); return; }
        if (evidenceOK) learnOpenAI(state, result.reading, costs);
        else state.reading = result.reading; // Never teach a pair with incomplete disk evidence.
        const unusable = completed.getTime() - Date.parse(result.reading.at) > 60_000 ? 'stale' : OPENAI_WINDOWS.some(k => result.reading[k].resetsAt * 1000 <= completed.getTime()) ? 'reset' : undefined;
        sourceState(state, unusable, log);
        if (unusable) return;
        const reported = fullOpenAILimit(result.reading, owner.runId);
        const old = book.limits['pi:openai'];
        if (reported) {
          const materialChange = !old || old.source !== 'stated' || !old.openai_report || old.resets_at !== reported.resets_at || JSON.stringify(old.openai_report.windows) !== JSON.stringify(reported.openai_report!.windows);
          book.limits['pi:openai'] = reported;
          state.disagreement = false;
          if (materialChange && owner.runId === undefined) changed = reported;
        } else if (old?.openai_report) {
          delete book.limits['pi:openai']; delete book.backoff['pi:openai'];
        }
      }, log);
      if (changed) {
        const limit = changed as Limit;
        const fields = { key: limit.key, scope: limit.scope, source: limit.source, resets_at: limit.resets_at, ...limit.openai_report };
        log({ kind: 'quota-limit', ...fields });
        await record(paths, 'quota.limit', completed, fields, { run_id: '' }).catch(() => {});
      }
      return result;
    })();
    const active = { started: started.getTime(), owner, promise };
    openAIRefreshes.set(paths.quota, active);
    try { return await promise; }
    finally { if (openAIRefreshes.get(paths.quota) === active) openAIRefreshes.delete(paths.quota); }
  } catch { return { ok: false, reason: 'protocol' }; }
}

/** Spec 289 AC-2: a stage's estimate is the highest of its last ten successful costs. */
const highest = (xs: number[]): number => Math.max(...xs);
const push = (xs: number[], x: number, keep: number): number[] => [...xs, x].slice(-keep);

/** AC-8: the first read of the book takes the stage estimates from the usage records already on disk. */
async function seed(paths: StatePaths, book: Book): Promise<void> {
  if (book.seeded) return;
  book.seeded = true;
  const records: UsageRecord[] = [];
  for (const f of await readdir(paths.usage).catch(() => [] as string[])) {
    if (!f.endsWith(".json")) continue;
    try {
      records.push(JSON.parse(await readFile(join(paths.usage, f), "utf8")));
    } catch {
      /* a partial record is skipped */
    }
  }
  records.sort((a, b) => a.started_at.localeCompare(b.started_at));
  for (const r of records) if (r.outcome === "ok" && typeof r.cost_usd === "number") book.costs[`${r.stage}|${r.model}`] = push(book.costs[`${r.stage}|${r.model}`] ?? [], r.cost_usd, COST_SAMPLES);
}

const inFlightKey = (what: string, stage: string): string => `${what}|${stage}`;

/** Spec 380 AC-9: the usage records of Claude runs, oldest first, the observed run left out. */
async function claudeCompletions(paths: StatePaths, excludeRunId?: string): Promise<Completion[]> {
  const out: Completion[] = [];
  for (const f of await readdir(paths.usage).catch(() => [] as string[])) {
    if (!f.endsWith(".json")) continue;
    try {
      const r = JSON.parse(await readFile(join(paths.usage, f), "utf8")) as UsageRecord;
      if (r && r.harness === "claude" && r.run_id !== excludeRunId && Number.isFinite(Date.parse(r.ended_at))) out.push(r);
    } catch {
      /* a record that does not parse is skipped */
    }
  }
  return out.sort((a, b) => Date.parse(a.ended_at) - Date.parse(b.ended_at));
}

/**
 * Spec 380 AC-9: the book's `claude_usage`, created and seeded from the usage records on its first locked update.
 * Nothing here throws: a failure leaves the book without the measure.
 */
async function prepareUsage(paths: StatePaths, book: Book, now: Date, excludeRunId?: string, log?: Log): Promise<ClaudeUsage | null> {
  try {
    if (book.claude_usage) {
      book.claude_usage = normalizeUsage(book.claude_usage);
    } else {
      const cu = emptyUsage();
      for (const c of await claudeCompletions(paths, excludeRunId)) applyCompletion(cu, c);
      settle(cu, now);
      book.claude_usage = cu;
      checkMeasure(paths, book, now, log);
    }
    return book.claude_usage;
  } catch {
    return null;
  }
}

/** Spec 380 AC-4: the measure at `now`; one service-log line on each change. */
function checkMeasure(paths: StatePaths, book: Book, now: Date, log?: Log): void {
  try {
    const cu = book.claude_usage;
    if (!cu) return;
    const m = measureAt(cu, now);
    if (m.measure === cu.measure) return;
    cu.measure = m.measure;
    (log ?? ((r) => new ServiceLog(paths.serviceLog).write(r)))({
      kind: "quota-measure", measure: m.measure, ...(m.measure === "dollars" ? { reason: m.reason } : {}),
      report_at: m.report_at, five_hour_rate: m.five_hour_rate, seven_day_rate: m.seven_day_rate,
    });
  } catch { /* the line never fails the update */ }
}

/** The usage evidence when its measure at `now` is the utilisation one, else null. A copy: only `decide` writes it back. */
function utilisationOf(book: Book, now: Date): ClaudeUsage | null {
  try {
    if (!book.claude_usage) return null;
    const cu = normalizeUsage(book.claude_usage);
    return measureAt(cu, now).measure === "utilisation" ? cu : null;
  } catch {
    return null;
  }
}

/** Spec 260 AC-1: the runner's write for a Claude run that starts: the entry is confirmed. */
export function noteRunStarted(paths: StatePaths, r: { what: string; stage: string; model: string; started_at: string }): Promise<void> {
  return update(paths, new Date(r.started_at), (book) => {
    book.in_flight[inFlightKey(r.what, r.stage)] = { model: r.model, started_at: r.started_at, confirmed: true };
  });
}

/** Spec 260 AC-1: a caller's exit removes its decision's entry unless a started run confirmed it. */
export function releaseInFlight(paths: StatePaths, r: { what: string; stage: string }): Promise<void> {
  return update(paths, null, (book) => {
    const k = inFlightKey(r.what, r.stage);
    if (book.in_flight[k] && !book.in_flight[k].confirmed) delete book.in_flight[k];
  });
}

/** AC-1: a wait is never longer than MAX_WAIT_MS, and a session limit lifts within one window. */
function capReset(resetsAt: Date, scope: LimitScope, now: Date, sessionWindowMs: number): Date {
  const cap = now.getTime() + (scope === "session" ? sessionWindowMs : MAX_WAIT_MS);
  return resetsAt.getTime() > cap ? new Date(cap) : resetsAt;
}

/** Spec 558 AC-3: the in-flight subject of a chain's stage; a private chain's is `private:<n>`, so it is never taken for a public issue's. */
export const chainWhat = (issue: number, lane?: "public" | "private"): string => (lane === "private" ? `private:${issue}` : `issue:${issue}`);

/** AC-4, AC-8: every run ends here. Returns the limit a 429 recorded, or null. */
export async function observeRun(paths: StatePaths, usage: UsageRecord, judgement: Judgement, now: Date, sessionWindowMs = DEFAULT_QUOTA_PARAMS.sessionWindowMs, opts: OpenAIContext & { what?: string } = {}): Promise<Limit | null> {
  const subscriptionFailure = usage.harness === 'pi' && usage.model.startsWith('openai/') && judgement.apiErrorStatus === 429 && chatgptLimit(judgement.reason);
  const refreshed = subscriptionFailure ? await refreshOpenAIUsage(paths, { ...opts, now: opts.now ?? (() => now), mode: 'force', after: usage.ended_at, runId: usage.run_id }) : null;
  let drift = null as Record<string, unknown> | null;
  const limit = await update(paths, now, async (book) => {
    await seed(paths, book);
    await prepareUsage(paths, book, now, usage.run_id, opts.log);
    delete book.in_flight[inFlightKey(opts.what ?? `issue:${usage.issue}`, usage.stage)];
    if (usage.harness === "claude") {
      accumulateCompletion(book, usage, sessionWindowMs, { run_id: usage.run_id, ended_at: usage.ended_at });
      drift = checkReport(book, usage, now);
      try {
        if (book.claude_usage) { applyCompletion(book.claude_usage, usage); settle(book.claude_usage, now); }
      } catch { /* the evidence of the measure never fails a run's bookkeeping */ }
      checkMeasure(paths, book, now, opts.log);
    }
    if (judgement.outcome === "ok") {
      if (usage.harness === 'pi' && usage.model.startsWith('openai/') && book.openai_usage) book.openai_usage.disagreement = false;
      if (typeof usage.cost_usd === "number") book.costs[`${usage.stage}|${usage.model}`] = push(book.costs[`${usage.stage}|${usage.model}`] ?? [], usage.cost_usd, COST_SAMPLES);
      // AC-3: a run that worked proves the limits covering its model have lifted.
      for (const key of Object.keys(book.limits)) if (keyCovers(key, usage.harness, usage.model)) delete book.limits[key];
      for (const key of Object.keys(book.backoff)) if (keyCovers(key, usage.harness, usage.model)) delete book.backoff[key];
      return null;
    }
    if (judgement.apiErrorStatus !== 429) return null;
    const parsed = parseLimit(judgement.reason, usage.harness, usage.model, now);
    if (subscriptionFailure && refreshed?.ok && openAIUsable(book.openai_usage, (opts.now ?? (() => now))())) {
      const reported = fullOpenAILimit(book.openai_usage!.reading!, usage.run_id);
      if (reported) {
        book.limits['pi:openai'] = reported;
        return reported;
      }
      if (book.openai_usage && !book.openai_usage.disagreement) {
        book.openai_usage.disagreement = true;
        try { (opts.log ?? (r => new ServiceLog(paths.serviceLog).write(r)))({ kind: 'quota-openai-disagreement', provider: 'openai', read_at: refreshed.reading.at, run_id: usage.run_id }); } catch { /* diagnostic only */ }
      }
    }
    let resetsAt = parsed.resetsAt;
    let source: Limit["source"] = "stated";
    const isBackoffHit = !resetsAt || resetsAt.getTime() - now.getTime() <= JUST_RESET_WAIT_MS;
    const standing = book.limits[parsed.key];
    if (isBackoffHit && standing && Date.parse(usage.started_at) < Date.parse(standing.resets_at)) {
      // Spec 490 AC-1, AC-2: a run that started before the standing reset is the same observation: no further step.
      if (parsed.key === "claude" && parsed.scope === "session" && book.window) recordSessionHit(book, usage.run_id, now, undefined);
      return standing;
    }
    if (resetsAt && resetsAt.getTime() - now.getTime() <= JUST_RESET_WAIT_MS) {
      // AC-1, AC-3: a "just reset" hit waits a minute the first time, then escalates like a backoff.
      const n = book.backoff[parsed.key] ?? 0;
      resetsAt = new Date(now.getTime() + (n === 0 ? JUST_RESET_WAIT_MS : Math.min(BACKOFF_BASE_MS * 2 ** (n - 1), BACKOFF_MAX_MS)));
      book.backoff[parsed.key] = n + 1;
      source = "backoff";
    } else if (!resetsAt) {
      const n = book.backoff[parsed.key] ?? 0;
      resetsAt = new Date(now.getTime() + Math.min(BACKOFF_BASE_MS * 2 ** n, BACKOFF_MAX_MS));
      book.backoff[parsed.key] = n + 1;
      source = "backoff";
    }
    resetsAt = capReset(resetsAt, parsed.scope, now, sessionWindowMs);
    const limit: Limit = {
      key: parsed.key, scope: parsed.scope, resets_at: resetsAt.toISOString(), source, reason: (judgement.reason ?? "429").slice(0, 300), hit_at: now.toISOString(), run_id: usage.run_id,
    };
    book.limits[parsed.key] = limit;
    if (parsed.key === "claude" && parsed.scope === "session" && book.window) {
      recordSessionHit(book, usage.run_id, now, source === "stated" ? limit.resets_at : undefined);
    }
    return limit;
  }, opts.log, { sessionWindowMs, excludeRunId: usage.run_id });
  if (drift) {
    const who = opts.what?.startsWith("agent:") ? { agent: opts.what.slice("agent:".length) } : { issue: usage.issue };
    try { await record(paths, "quota.drift", now, drift, { run_id: usage.run_id, ...who }); } catch { /* the book's update and the limit stand */ }
  }
  return limit;
}

const finite = (t: number): boolean => Number.isFinite(t);

/**
 * Spec 373 AC-3, AC-4: the run's utilisation report ends the window at the account's reset, and is compared with the
 * book's spend. Returns the payload of the `quota.drift` event when this report first corrected the window.
 */
function checkReport(book: Book, usage: UsageRecord, now: Date): Record<string, unknown> | null {
  const rep = usage.rate_limits?.five_hour;
  const w = book.window;
  if (!rep || !w) return null;
  const started = Date.parse(usage.started_at), ended = Date.parse(usage.ended_at), at = usage.rate_limits?.at ? Date.parse(usage.rate_limits.at) : NaN;
  const t = finite(at) && at >= started && at <= ended ? at : started;
  const resets = Date.parse(rep.resets_at);
  if (!finite(t) || !finite(resets) || !(Date.parse(w.start) <= t && t < resets && resets <= Date.parse(w.end))) return null;
  if (resets < Date.parse(w.end)) w.end = new Date(resets).toISOString();
  if (!w.runs) return null;
  const capacity = selectCapacity(book.capacity, now, 0, w.model_spend_usd ?? null);
  if (capacity === null) return null;
  const later = w.runs.filter((r) => Date.parse(r.ended_at) > t);
  const laterUsd = later.reduce((a, r) => a + r.cost_usd, 0);
  const booked = Math.max(0, w.spent_usd - laterUsd);
  const over = booked / capacity - rep.utilization > DRIFT_MARGIN;
  w.over_reports = over ? (w.over_reports ?? 0) + 1 : 0;
  if (!over || (w.over_reports < DRIFT_REPORTS && !w.drift)) return null;
  const before = w.spent_usd;
  const corrected = rep.utilization * capacity;
  w.spent_usd = round6(corrected + laterUsd);
  if (w.model_spend_usd) {
    const scale = before > 0 ? w.spent_usd / before : 0;
    w.model_spend_usd = Object.fromEntries(Object.entries(w.model_spend_usd).map(([m, v]) => [m, v * scale]));
  }
  if (w.drift) return null;
  const d: WindowDrift = {
    detected_at: now.toISOString(), run_id: usage.run_id, report_at: new Date(t).toISOString(), booked_usd: booked, capacity_usd: capacity,
    utilization: rep.utilization, resets_at: rep.resets_at, corrected_usd: corrected, reported: false,
  };
  w.drift = d;
  const { reported: _r, ...fields } = d;
  return { ...fields, window_start: w.start, window_end: w.end, runs: w.runs.filter((r) => Date.parse(r.ended_at) <= t) };
}

/** The limit that blocks `model` on `harness` at `now` (the one that lifts last), or null. */
export function blocking(book: Book, harness: string, model: string, now: Date): Limit | null {
  let found: Limit | null = null;
  for (const l of Object.values(book.limits)) {
    if (Date.parse(l.resets_at) <= now.getTime() || !keyCovers(l.key, harness, model)) continue;
    if (!found || l.resets_at > found.resets_at) found = l;
  }
  return found;
}

export interface LaunchRequest {
  /** `issue:<n>` or `agent:<name>`. */
  what: string;
  stage: string;
  tier: Tier;
  harness: Harness;
  model: string;
  fallback?: string;
  independent?: boolean;
  /** Spec 306 AC-4: a launch the window plan defers may not take its session route: it waits for the window's end. */
  noSessionRoute?: boolean;
  /** Spec 370 AC-5: protect the remaining work of these pipeline-stopping chains (the ones ahead of this candidate). */
  priority?: PriorityContext;
}
export interface PriorityContext {
  /** Issue numbers of the stoppers whose outstanding work is reserved, in priority order. */
  stoppers: number[];
  stages: Partial<Record<AgentStageName, StageDefinition>>;
  rescueModel: string;
}
/** Spec 370 AC-8: what a reserved-headroom hold records. */
export interface HeadroomHold {
  window_end: string; spent: number; in_flight: number; estimate: number; capacity: number; reserved: number;
  known: { key: string; usd: number }[]; unknown: string[]; stoppers: number[];
}
/** Spec 380 AC-7: the hold's detail under the utilisation measure. */
export interface UtilisationHold {
  measure: "utilisation"; window: WindowName; window_end: string; utilization: number; since_usd: number; in_flight: number; estimate: number;
  reserved: number; projection: number; known: { key: string; usd: number }[]; unknown: string[]; stoppers: number[];
}
/** Spec 380 AC-6: what a deferral under the utilisation measure carries. */
export interface UtilisationDefer {
  measure: "utilisation"; window: WindowName; estimate: number; in_flight: number; since_usd: number; utilization: number; ahead: number; projection: number; report_at: string;
}
type Defer = { estimate: number; in_flight: number; spent: number; capacity: number } | UtilisationDefer;
/** `cause` and `defer` only on a launch the window plan moved (spec 306 AC-1). */
export interface OpenAIForecast {
  model: string;
  read_at: string;
  estimate: number;
  windows: { duration: number; usedPercent: number; rate: number; projection: number; resetsAt: number }[];
  selected_reset: string;
}
type FallbackNote = { kind: "quota-fallback"; from: string; key: string; cause?: "window"; defer?: Defer; openai?: OpenAIForecast };
export type LaunchDecision =
  | { kind: "run"; model: string; harness: Harness; note?: FallbackNote }
  | { kind: "wait"; until: string; key: string; scope: LimitScope; reason: string; defer?: Defer; openai?: OpenAIForecast };
/** Spec 370 AC-6: not a quota failure; no run, no in-flight entry, no deferral key, no event. */
export type HoldDecision = { kind: "hold"; reason: "reserved-headroom"; detail: HeadroomHold | UtilisationHold };

const harnessOf = (model: string): Harness => (model.includes("/") ? "pi" : "claude");

/** Shared by launch and cost-capped retry. Astra-enabled stages prefer it to Opus and retain Sol as a last resort. */
export function modelLimitFallback(book: Book, req: Pick<LaunchRequest, "tier" | "harness" | "model" | "fallback" | "independent">, params: QuotaParams, now: Date): string | null {
  const blk = blocking(book, req.harness, req.model, now);
  if (!blk || req.tier !== "strong" || req.harness !== "claude") return null;
  if (blk.scope === "model" && !params.modelFallback) return null;
  const preferAstra = !req.independent && req.fallback === ASTRA;
  if (preferAstra && !blocking(book, "pi", ASTRA, now)) return ASTRA;
  if (blk.scope === "model") {
    const to = params.modelFallbackModel;
    if (to && to !== req.model && harnessOf(to) === "claude" && !blocking(book, "claude", to, now)) return to;
  }
  const peer = preferAstra ? STRONG_OPENAI_FALLBACK : req.fallback;
  return !req.independent && peer === STRONG_OPENAI_FALLBACK && !blocking(book, "pi", peer, now) ? peer : null;
}

/** Where a launch whose model a limit blocks goes, or null when it waits. */
function limitRoute(book: Book, req: LaunchRequest, params: QuotaParams, now: Date): string | null {
  const own = req.fallback && (req.tier !== "strong" || req.independent) && !blocking(book, harnessOf(req.fallback), req.fallback, now) ? req.fallback : null;
  return modelLimitFallback(book, req, params, now) ?? own;
}

/**
 * Spec 306: a deferral is a forecast session limit, so its route is `limitRoute` with that limit added to a copy of the
 * book (the book itself is persisted). Without a route, `resets` are the resets of the non-Claude models it could have
 * named: `limitRoute` is asked again with each earlier answer limited.
 */
function sessionRoute(book: Book, req: LaunchRequest, params: QuotaParams, now: Date, end: string, scope: LimitScope = "session"): { to: string | null; resets: string[] } {
  const limit = (key: string): Limit => ({ key, scope, resets_at: end, source: "stated", reason: "forecast", hit_at: now.toISOString(), run_id: "" });
  const session = { ...book, limits: { ...book.limits, claude: limit("claude") } };
  const to = limitRoute(session, req, params, now);
  if (to) return { to, resets: [] };
  const probe = { ...session, limits: Object.fromEntries(Object.entries(session.limits).filter(([k]) => k.startsWith("claude"))) };
  const resets: string[] = [];
  for (let c = limitRoute(probe, req, params, now); c; c = limitRoute(probe, req, params, now)) {
    const blk = blocking(book, harnessOf(c), c, now);
    if (blk) resets.push(blk.resets_at);
    probe.limits[`${harnessOf(c)}:${c}`] = limit(`${harnessOf(c)}:${c}`);
  }
  return { to: null, resets };
}

const percent = (x: number): number => Math.round(x * 100);

/** Spec 380 AC-5, AC-6: the launch judged on the projected utilisation of the week, then of the five-hour window. Null: it runs as decided. */
function decideUtilisation(book: Book, cu: ClaudeUsage, req: LaunchRequest, params: QuotaParams, now: Date, model: string, harness: Harness): LaunchDecision | null {
  const estimates = book.costs[`${req.stage}|${model}`];
  if (!params.planWindows || req.tier !== "strong" || harness !== "claude" || !estimates?.length) return null;
  const estimate = highest(estimates);
  const own = inFlightKey(req.what, req.stage);
  let inFlight = 0;
  const extra: Record<string, number> = { [model]: estimate };
  for (const [k, e] of Object.entries(book.in_flight)) {
    if (k === own || harnessOf(e.model) !== "claude") continue;
    const c = book.costs[`${k.slice(k.indexOf("|") + 1)}|${e.model}`];
    if (c?.length) {
      const reserved = highest(c);
      inFlight += reserved;
      extra[e.model] = (extra[e.model] ?? 0) + reserved;
    }
  }
  const once = `${req.what}|${req.stage}`;
  for (const k of ["seven_day", "five_hour"] as const) {
    const until0 = cu.deferred[k][once];
    if (until0 !== undefined && Date.parse(until0) > now.getTime()) continue;
    const p = project(cu, k, now, extra, params.sessionWindowMs);
    if (!p || !p.over) continue;
    const defer: UtilisationDefer = { measure: "utilisation", window: k, estimate, in_flight: inFlight, since_usd: p.since_usd, utilization: p.utilization, ahead: p.ahead, projection: p.projection, report_at: cu.report!.at };
    const scope: LimitScope = k === "five_hour" ? "session" : "weekly";
    const route = req.noSessionRoute ? { to: null, resets: [] } : sessionRoute(book, req, params, now, p.end, scope);
    if (route.to) return { kind: "run", model: route.to, harness: harnessOf(route.to), note: { kind: "quota-fallback", from: req.model, key: "claude", cause: "window", defer } };
    const until = route.resets.reduce((a, b) => (Date.parse(b) < Date.parse(a) ? b : a), p.end);
    if (until === p.end) {
      cu.deferred[k][once] = until;
      book.claude_usage = cu;
    }
    return {
      kind: "wait", until, key: "claude", scope,
      reason: `deferred to the ${k === "five_hour" ? "five-hour window's" : "week's"} reset: reported ${percent(p.utilization)}% + ahead ${percent(p.ahead)}% (since the report ${p.since_usd.toFixed(2)} + in flight ${inFlight.toFixed(2)} + estimate ${estimate.toFixed(2)} USD) > 100%`,
      defer,
    };
  }
  return null;
}

function decideBase(book: Book, req: LaunchRequest, params: QuotaParams, now: Date): LaunchDecision {
  let model = req.model;
  let harness = req.harness;
  let note: FallbackNote | undefined;
  const blk = blocking(book, harness, model, now);
  if (blk) {
    const to = limitRoute(book, req, params, now);
    if (!to) return { kind: "wait", until: blk.resets_at, key: blk.key, scope: blk.scope, reason: `${model} limited (${blk.key}, ${blk.source}) until ${blk.resets_at}` };
    note = { kind: "quota-fallback", from: model, key: blk.key };
    model = to;
    harness = harnessOf(to);
  }
  // Spec 380: with a current report and a rate for each window, the plan measures utilisation, not dollars.
  const cu = utilisationOf(book, now);
  if (cu) {
    const out = decideUtilisation(book, cu, req, params, now, model, harness);
    if (out) return out;
    return note ? { kind: "run", model, harness, note } : { kind: "run", model, harness };
  }
  // AC-8: a strong-tier Claude stage that would likely be cut off near the end of the window waits for its end,
  // at most once per stage per window. Spec 306: unless it has a session route, which it then runs on.
  const w = book.window;
  const estimates = book.costs[`${req.stage}|${model}`];
  const once = `${req.what}|${req.stage}`;
  if (params.planWindows && req.tier === "strong" && harness === "claude" && w && Date.parse(w.end) > now.getTime() && estimates?.length && !w.deferred?.includes(once)) {
    const estimate = highest(estimates);
    // Spec 289 AC-2 reservations are unchanged; spec 363 also groups them by decided model.
    const own = inFlightKey(req.what, req.stage);
    let inFlight = 0;
    let projectedMix = addModelSpend(w.model_spend_usd ?? null, model, estimate);
    for (const [k, e] of Object.entries(book.in_flight)) {
      if (k === own || harnessOf(e.model) !== "claude") continue;
      const c = book.costs[`${k.slice(k.indexOf("|") + 1)}|${e.model}`];
      if (c?.length) {
        const reserved = highest(c);
        inFlight += reserved;
        projectedMix = addModelSpend(projectedMix, e.model, reserved);
      }
    }
    const capacity = selectCapacity(book.capacity, now, estimate, projectedMix);
    if (capacity !== null) {
      if (exceedsCapacity(w.spent_usd, inFlight, estimate, capacity)) {
        const defer = { estimate, in_flight: inFlight, spent: w.spent_usd, capacity };
        const route = req.noSessionRoute ? { to: null, resets: [] } : sessionRoute(book, req, params, now, w.end);
        if (route.to) return { kind: "run", model: route.to, harness: harnessOf(route.to), note: { kind: "quota-fallback", from: req.model, key: "claude", cause: "window", defer } };
        // A limited peer may free up before the window ends; only a wait to the end uses the once-per-window deferral.
        const until = route.resets.reduce((a, b) => (Date.parse(b) < Date.parse(a) ? b : a), w.end);
        if (until === w.end) w.deferred = [...(w.deferred ?? []), once];
        return {
          kind: "wait", until, key: "claude", scope: "session",
          reason: `deferred to the window's end: spent ${w.spent_usd.toFixed(2)} + in flight ${inFlight.toFixed(2)} + estimate ${estimate.toFixed(2)} > capacity ${capacity.toFixed(2)}`,
          defer,
        };
      }
    }
  }
  return note ? { kind: "run", model, harness, note } : { kind: "run", model, harness };
}

function forecastOpenAI(book: Book, req: LaunchRequest, model: string, params: QuotaParams, now: Date): OpenAIForecast | null {
  const state = book.openai_usage;
  if (!params.planWindows || !openAIUsable(state, now) || !state?.reading || !model.startsWith('openai/')) return null;
  const costs = book.costs[`${req.stage}|${model}`];
  if (!costs?.length) return null;
  const estimate = highest(costs);
  if (!(estimate > 0) || !Number.isFinite(estimate)) return null;
  const windows: OpenAIForecast['windows'] = [];
  if (OPENAI_WINDOWS.some(k => state.reading![k].usedPercent >= 100)) return null;
  for (const key of OPENAI_WINDOWS) {
    const w = state.reading[key], rate = openAIRate(state, w.windowDurationMins, model, now);
    if (rate === null) continue;
    const projection = w.usedPercent + rate * estimate;
    if (projection > 100) windows.push({ duration: w.windowDurationMins, usedPercent: w.usedPercent, rate, projection, resetsAt: w.resetsAt });
  }
  return windows.length ? { model, read_at: state.reading.at, estimate, windows, selected_reset: new Date(Math.max(...windows.map(w => w.resetsAt)) * 1000).toISOString() } : null;
}

/** Try routes in copies: speculative Claude deferrals and OpenAI forecast limits never reach the book. */
function routingView(book: Book): Book {
  return { ...book, limits: { ...book.limits }, window: book.window ? { ...book.window, deferred: book.window.deferred ? [...book.window.deferred] : undefined } : null, ...(book.claude_usage ? { claude_usage: structuredClone(book.claude_usage) } : {}) };
}
/** Spec 490 AC-5: another request's unsettled trial mark limits its key, in the view only, until the mark settles. */
function overlayTrials(view: Book, req: LaunchRequest, now: Date): void {
  for (const [k, l] of Object.entries(view.limits)) {
    const t = l.trial;
    if (!t || (t.what === req.what && t.stage === req.stage)) continue;
    const settles = Date.parse(t.at) + TRIAL_SETTLE_MS;
    if (now.getTime() < settles) view.limits[k] = { ...l, resets_at: new Date(settles).toISOString() };
  }
}
function decide(book: Book, req: LaunchRequest, params: QuotaParams, now: Date): LaunchDecision {
  const trialReason = (out: LaunchDecision): LaunchDecision => {
    if (out.kind !== 'wait' || out.defer || out.openai) return out;
    const l = book.limits[out.key];
    if (!l?.trial || (l.trial.what === req.what && l.trial.stage === req.stage)) return out;
    const settles = new Date(Date.parse(l.trial.at) + TRIAL_SETTLE_MS).toISOString();
    if (out.until !== settles || now.getTime() >= Date.parse(settles)) return out;
    return { ...out, reason: `${req.model} waits for the trial of ${l.key} by ${l.trial.what} ${l.trial.stage} until ${settles}` };
  };
  let view = routingView(book);
  overlayTrials(view, req, now);
  let out = decideBase(view, req, params, now);
  const forecast = out.kind === 'run' && out.harness === 'pi' ? forecastOpenAI(book, req, out.model, params, now) : null;
  if (forecast) {
    view = routingView(book);
    overlayTrials(view, req, now);
    view.limits['pi:openai'] = { key: 'pi:openai', scope: 'unknown', source: 'stated', reason: 'forecast', resets_at: forecast.selected_reset, hit_at: now.toISOString(), run_id: '' };
    const from = req.model;
    out = decideBase(view, req, params, now);
    if (out.kind === 'wait') out = { ...out, key: 'pi:openai', openai: { ...forecast, selected_reset: out.until }, reason: `OpenAI usage forecast exceeds 100% until ${out.until}` };
    else out = { ...out, note: { kind: 'quota-fallback', from, key: 'pi:openai', cause: 'window', openai: forecast } };
  }
  if (book.window && view.window) book.window.deferred = view.window.deferred;
  if (view.claude_usage) book.claude_usage = view.claude_usage;
  return trialReason(out);
}

/** Spec 386 AC-2: what `decide` would answer for this request, on a copy of the book; nothing is written, recorded or reserved. */
export function peekDecision(book: Book, req: LaunchRequest, params: QuotaParams, now: Date): LaunchDecision {
  return decide(structuredClone(book), req, params, now);
}

/** Side-effect-free reachability probe, deliberately ignoring stale OpenAI limits and projections. */
async function openAICandidateReachable(paths: StatePaths, req: LaunchRequest, params: QuotaParams, now: Date): Promise<boolean> {
  if (req.harness === 'pi' && req.model.startsWith('openai/')) return true;
  if (!req.fallback?.startsWith('openai/')) return false;
  const view = routingView(await readBook(paths));
  await seed(paths, view);
  delete view.openai_usage;
  for (const key of Object.keys(view.limits)) if (key === 'pi' || key.startsWith('pi:openai')) delete view.limits[key];
  const candidate = decideBase(view, req, params, now);
  return candidate.kind === 'run' && candidate.harness === 'pi' && candidate.model.startsWith('openai/');
}

/** The ordinary limit route (a standard-tier stage's own fallback included), without the window plan. */
function ordinaryRoute(book: Book, issue: number, params: QuotaParams, now: Date): Route {
  return (r) => {
    // Only a model a limit blocks is routed; an unlimited one launches as defined.
    const to = blocking(book, r.harness, r.model, now) ? limitRoute(book, { what: `issue:${issue}`, ...r }, params, now) : null;
    return to ? { model: to, harness: harnessOf(to) } : { model: r.model, harness: r.harness };
  };
}

/** Spec 380 AC-7: the stoppers' protected dollars are one more term of each window's projection; the week is judged first. */
function utilisationHold(book: Book, cu: ClaudeUsage, req: LaunchRequest, model: string, params: QuotaParams, now: Date, estimate: number, total: Reservation): UtilisationHold | null {
  const own = inFlightKey(req.what, req.stage);
  const extra: Record<string, number> = { [model]: estimate };
  let inFlight = 0;
  for (const [k, e] of Object.entries(book.in_flight)) {
    if (k === own || harnessOf(e.model) !== "claude") continue;
    const c = book.costs[`${k.slice(k.indexOf("|") + 1)}|${e.model}`];
    if (c?.length) {
      inFlight += highest(c);
      extra[e.model] = (extra[e.model] ?? 0) + highest(c);
    }
  }
  for (const [m, usd] of Object.entries(total.byModel)) extra[m] = (extra[m] ?? 0) + usd;
  for (const k of WINDOWS.slice().reverse()) {
    const p = project(cu, k, now, extra, params.sessionWindowMs);
    if (!p || !p.over) continue;
    return {
      measure: "utilisation", window: k, window_end: p.end, utilization: p.utilization, since_usd: p.since_usd, in_flight: inFlight, estimate, reserved: total.total,
      projection: p.projection, known: total.known, unknown: total.unknown, stoppers: req.priority!.stoppers,
    };
  }
  return null;
}

/**
 * Spec 370 AC-4 to AC-5: with the book, the claims and the candidate's own in-flight write under one lock acquisition,
 * a strong-Claude run with an estimate is held when `spent + other_in_flight + estimate + stopper_remaining > capacity`.
 */
async function reservationHold(paths: StatePaths, book: Book, req: LaunchRequest, model: string, params: QuotaParams, now: Date): Promise<HeadroomHold | UtilisationHold | null> {
  const ctx = req.priority;
  const w = book.window;
  // Spec 380 AC-7: under the utilisation measure no live dollar window is required.
  const cu = utilisationOf(book, now);
  if (!ctx || !ctx.stoppers.length || !params.planWindows || req.tier !== "strong" || (!cu && (!w || Date.parse(w.end) <= now.getTime()))) return null;
  const costs = book.costs[`${req.stage}|${model}`];
  if (!costs?.length) return null;
  const estimate = highest(costs);
  const own = inFlightKey(req.what, req.stage);
  let inFlight = 0;
  for (const [k, e] of Object.entries(book.in_flight)) {
    if (k === own || harnessOf(e.model) !== "claude") continue;
    const c = book.costs[`${k.slice(k.indexOf("|") + 1)}|${e.model}`];
    if (c?.length) inFlight += highest(c);
  }
  const claims = new Map((await listClaims(paths)).map((c) => [c.issue, c]));
  const total: Reservation = { total: 0, byModel: {}, known: [], unknown: [] };
  for (const issue of ctx.stoppers) {
    const c = claims.get(issue);
    if (!c) continue;
    const inv = remainingInvocations({
      state: c.state, running: c.run_id !== null, stages: ctx.stages, rescueModel: ctx.rescueModel,
      pending: c.pending_invocation ?? null, pendingEvent: c.pendingEvent ?? null,
      // The complete ordinary limit route (a standard-tier stage's own fallback included), without the window plan.
      route: ordinaryRoute(book, issue, params, now),
    });
    const flightKey = Object.keys(book.in_flight).find((k) => k.startsWith(`issue:${issue}|`));
    // The run's cost is in `spent` once its usage record exists, but the claim keeps no `stageRun` until the driver has
    // judged it: that finished invocation is not reserved a second time (spec 370 AC-5).
    const ended = !flightKey && !c.stageRun && c.run_id !== null ? await readUsageRecord(paths, c.run_id).catch(() => null) : null;
    const endedAs = ended?.stage ?? (!flightKey && !c.stageRun && c.completed_run ? c.completed_run.stage : null);
    const endedStage = endedAs && inv.length && inv[0]!.stage === endedAs ? { stage: inv[0]!.stage } : null;
    const r = reservationFor(inv, book.costs, {
      inFlightStage: flightKey ? flightKey.slice(flightKey.indexOf("|") + 1) : null,
      recordedStage: c.stageRun ? { stage: c.stageRun.stage, ...(c.stageRun.stage === "review" ? { pass: c.stageRun.security ? "security" as const : "normal" as const } : {}) } : endedStage,
    });
    total.total += r.total;
    for (const [m, usd] of Object.entries(r.byModel)) total.byModel[m] = (total.byModel[m] ?? 0) + usd;
    total.known.push(...r.known);
    total.unknown.push(...r.unknown);
  }
  if (total.total <= 0) return null;
  if (cu) return utilisationHold(book, cu, req, model, params, now, estimate, total);
  if (!w) return null;
  let mix = addModelSpend(w.model_spend_usd ?? null, model, estimate);
  for (const [k, e] of Object.entries(book.in_flight)) {
    const c = book.costs[`${k.slice(k.indexOf("|") + 1)}|${e.model}`];
    if (k !== own && harnessOf(e.model) === "claude" && c?.length) mix = addModelSpend(mix, e.model, highest(c));
  }
  for (const [m, usd] of Object.entries(total.byModel)) mix = addModelSpend(mix, m, usd);
  const capacity = selectCapacity(book.capacity, now, estimate, mix);
  if (capacity === null || !exceedsCapacity(w.spent_usd, inFlight + total.total, estimate, capacity)) return null;
  return { window_end: w.end, spent: w.spent_usd, in_flight: inFlight, estimate, capacity, reserved: total.total, known: total.known, unknown: total.unknown, stoppers: ctx.stoppers };
}

/**
 * Spec 370 AC-6: whether the reservation would hold this launch now; reads the book and changes nothing. With the claim, the
 * launch is the one the driver would make: the claim's own next invocation under its rescue, pending-invocation, resumed
 * session and design-fix overrides and today's limit routing, not the base stage definition.
 */
export async function headroomHeldNow(paths: StatePaths, req: LaunchRequest & { priority: PriorityContext }, model: string, params: QuotaParams, now: Date, claim?: Claim): Promise<boolean> {
  const book = await readBook(paths);
  if (claim) {
    const issue = Number(req.what.slice(req.what.indexOf(":") + 1));
    const first = remainingInvocations({
      state: claim.state, running: false, stages: req.priority.stages, rescueModel: req.priority.rescueModel,
      pending: claim.pending_invocation ?? null, pendingEvent: claim.pendingEvent ?? null, route: ordinaryRoute(book, issue, params, now),
    })[0];
    if (!first) return false;
    if (first.harness !== "claude") return false;
    return (await reservationHold(paths, book, { ...req, stage: first.stage, tier: first.tier }, first.model, params, now)) !== null;
  }
  if (harnessOf(model) !== "claude") return false;
  return (await reservationHold(paths, book, req, model, params, now)) !== null;
}

/**
 * Spec 370 AC-5: the extra gate alone, for a run that skips `planLaunch` (a resumed session, a conversation turn). On
 * admit it writes the same unconfirmed in-flight entry the caller's exit path releases; the session's model is unchanged.
 */
export async function admitPinnedRun(paths: StatePaths, req: LaunchRequest & { priority: PriorityContext }, model: string, params: QuotaParams, now: Date, log?: Log): Promise<{ kind: "run" } | { kind: "hold"; reason: "reserved-headroom"; detail: HeadroomHold | UtilisationHold }> {
  return update(paths, now, async (book) => {
    if (harnessOf(model) === "claude") {
      const detail = await reservationHold(paths, book, req, model, params, now);
      if (detail) return { kind: "hold" as const, reason: "reserved-headroom" as const, detail };
      book.in_flight[inFlightKey(req.what, req.stage)] = { model, started_at: now.toISOString() };
    }
    return { kind: "run" as const };
  }, log, { sessionWindowMs: params.sessionWindowMs });
}

export async function refreshOpenAIForLaunch(paths: StatePaths, req: LaunchRequest, params: QuotaParams, now: Date, context: OpenAIContext = {}): Promise<boolean> {
  try {
    if (await openAICandidateReachable(paths, req, params, now)) {
      await refreshOpenAIUsage(paths, { ...context, now: context.now ?? (() => now), mode: 'launch' });
      return true;
    }
  } catch { /* Missing source/evidence preserves ordinary routing. */ }
  return false;
}

/** AC-6 to AC-9: the launch decision for one stage or agent run. */
export async function planLaunch(paths: StatePaths, req: LaunchRequest & { priority: PriorityContext }, params: QuotaParams, now: Date, log?: Log, openai?: OpenAIContext): Promise<LaunchDecision | HoldDecision>;
export async function planLaunch(paths: StatePaths, req: LaunchRequest, params: QuotaParams, now: Date, log?: Log, openai?: OpenAIContext): Promise<LaunchDecision>;
export async function planLaunch(paths: StatePaths, req: LaunchRequest, params: QuotaParams, now: Date, log?: Log, openai: OpenAIContext = {}): Promise<LaunchDecision | HoldDecision> {
  if (!openai.prepared) await refreshOpenAIForLaunch(paths, req, params, now, { ...openai, log: openai.log ?? log });
  now = openai.now?.() ?? now;
  const trials: { key: string; model: string }[] = [];
  const d: LaunchDecision | HoldDecision = await update(paths, now, async (book) => {
    trials.length = 0;
    await seed(paths, book);
    await prepareUsage(paths, book, now, undefined, log);
    if (book.claude_usage) { try { settle(book.claude_usage, now); } catch { /* nothing new throws out of the plan */ } }
    checkMeasure(paths, book, now, log);
    const out: LaunchDecision = decide(book, req, params, now);
    if (out.kind === "run" && out.harness === "claude" && req.priority) {
      const detail = await reservationHold(paths, book, req, out.model, params, now);
      if (detail) return { kind: "hold" as const, reason: "reserved-headroom" as const, detail };
    }
    // Spec 260 AC-1: a run decision on Claude holds its estimate in flight until the runner or the caller's exit settles it.
    if (out.kind === "run" && out.harness === "claude") book.in_flight[inFlightKey(req.what, req.stage)] = { model: out.model, started_at: now.toISOString() };
    // Spec 490 AC-4: the first launch decision that runs on a model a lapsed backoff covers takes the trial.
    if (out.kind === "run") {
      for (const l of Object.values(book.limits)) {
        if (l.source !== "backoff" || l.trial || Date.parse(l.resets_at) > now.getTime() || !keyCovers(l.key, out.harness, out.model)) continue;
        l.trial = { what: req.what, stage: req.stage, at: now.toISOString() };
        trials.push({ key: l.key, model: out.model });
      }
    }
    return out;
  }, log, { sessionWindowMs: params.sessionWindowMs });
  for (const t of trials) {
    const [kind, name] = [req.what.slice(0, req.what.indexOf(":")), req.what.slice(req.what.indexOf(":") + 1)];
    const line = { kind: "quota-trial", key: t.key, ...(kind === "issue" ? { issue: Number(name) } : { agent: name }), stage: req.stage, model: t.model, settles_at: new Date(now.getTime() + TRIAL_SETTLE_MS).toISOString() };
    try { (log ?? ((r) => new ServiceLog(paths.serviceLog).write(r)))(line); } catch { /* diagnostic only */ }
  }
  if (d.kind === "hold") return d;
  if (d.kind === "wait") {
    // Spec 260 AC-9: every launch wait is an event.
    const [kind, name] = [req.what.slice(0, req.what.indexOf(":")), req.what.slice(req.what.indexOf(":") + 1)];
    await record(paths, "quota.deferred", now, {
      key: d.key, scope: d.scope, resets_at: d.until, stage: req.stage, model: req.model, cause: d.defer || d.openai ? "window" : "limit", ...(d.defer ?? {}), ...(d.openai ?? {}),
    }, kind === "issue" ? { issue: Number(name) } : { agent: name });
  }
  return d;
}

/** AC-5, AC-7: when a run of `model` that hit 429 may start again: the blocking limit's reset, else a short backoff. */
export async function waitAfterLimit(paths: StatePaths, harness: string, model: string, now: Date): Promise<string> {
  const blk = blocking(await readBook(paths), harness, model, now);
  return blk ? blk.resets_at : new Date(now.getTime() + BACKOFF_BASE_MS).toISOString();
}

export interface QuotaSummary {
  limits: { key: string; scope: string; resets_at: string; source: string }[];
  waiting: { what: string; until: string }[];
}

/** AC-10: what waits, from the claims (`postponedUntil`) and agent states (`postponed_until`) themselves. */
export async function quotaWaiting(paths: StatePaths, now: Date): Promise<{ what: string; until: string }[]> {
  const out: { what: string; until: string }[] = [];
  for (const c of await listClaims(paths).catch(() => [])) {
    if (c.state.stage === "waiting" && c.state.postponedUntil && Date.parse(c.state.postponedUntil) > now.getTime()) out.push({ what: `issue:${c.issue}`, until: c.state.postponedUntil });
  }
  for (const [name, s] of Object.entries(await listAgentStates(paths).catch(() => ({})))) {
    if (s.postponed_until && Date.parse(s.postponed_until) > now.getTime()) out.push({ what: `agent:${name}`, until: s.postponed_until });
  }
  return out;
}

/** AC-10: the tick's summary, or null when nothing is limited and nothing waits. */
export async function quotaSummary(paths: StatePaths, now: Date): Promise<QuotaSummary | null> {
  const book = await readBook(paths);
  const limits = Object.values(book.limits).filter((l) => Date.parse(l.resets_at) > now.getTime()).map(({ key, scope, resets_at, source }) => ({ key, scope, resets_at, source }));
  const waiting = await quotaWaiting(paths, now);
  return limits.length || waiting.length ? { limits, waiting } : null;
}

const pct = (x: number): string => `${Math.round(x * 100)}%`;

/**
 * Spec 373 AC-6: log and tell the maintainer, once, of a window whose spend a drift corrected. `reported` is set after
 * the notifier answers, whatever its channel; an error of the notifier or the book propagates with it left false.
 */
export async function reportQuotaDrift(paths: StatePaths, d: { notifier: Notifier; log: Log }): Promise<void> {
  const w = (await readBook(paths)).window;
  const drift = w?.drift;
  if (!w || !drift || drift.reported) return;
  const behind = (w.runs ?? []).filter((r) => Date.parse(r.ended_at) <= Date.parse(drift.report_at)).map((r) => ({ run_id: r.run_id, cost_usd: r.cost_usd }));
  d.log({
    kind: "quota-drift", window_start: w.start, window_end: w.end, booked_usd: drift.booked_usd, capacity_usd: drift.capacity_usd,
    utilization: drift.utilization, corrected_usd: drift.corrected_usd, run_id: drift.run_id, runs: behind,
  });
  const top = [...behind].sort((a, b) => b.cost_usd - a.cost_usd).slice(0, 5).map((r) => `${r.run_id} ${r.cost_usd.toFixed(2)} USD`).join(", ");
  const text = [
    `The quota book's window ending ${w.end} held ${drift.booked_usd.toFixed(2)} USD of spend against a capacity of ${drift.capacity_usd.toFixed(2)} USD (${pct(drift.booked_usd / drift.capacity_usd)}), but the account reported ${pct(drift.utilization)} used.`,
    `The window's spend was corrected to ${drift.corrected_usd.toFixed(2)} USD from the report, and the window teaches the capacity nothing.`,
    `${behind.length} runs make up the booked spend; the five highest: ${top || "none"}.`,
  ].join(" ");
  await d.notifier.notify({ issue: 0, gate: "infra", label: "quota-drift", text });
  await update(paths, null, (book) => {
    const cur = book.window;
    if (cur?.drift && cur.start === w.start && cur.drift.detected_at === drift.detected_at) cur.drift.reported = true;
  });
}

const isClaudeKey = (key: string): boolean => key === "claude" || key.startsWith("claude:");
const probeStamp = (now: Date): string => now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "");

/**
 * Spec 383 AC-2: whether a probe starts at `now`, judged in one locked update. When it does, `claude_probe` records its start
 * and the probe's run id is returned; otherwise nothing in the book changes.
 */
export function judgeQuotaProbe(paths: StatePaths, now: Date, intervalMs: number, log?: Log): Promise<{ run_id: string; started_at: string } | null> {
  return update(paths, now, (book) => {
    const n = now.getTime();
    const limited = Object.values(book.limits).some((l) => isClaudeKey(l.key) && Date.parse(l.resets_at) > n);
    if (!limited || Object.keys(book.in_flight).length > 0 || !book.claude_usage) return null;
    const rep = book.claude_usage.report;
    if (rep && !(Date.parse(rep.at) <= n - intervalMs)) return null;
    if (book.claude_probe && !(Date.parse(book.claude_probe.started_at) <= n - intervalMs)) return null;
    const probe = { started_at: now.toISOString(), run_id: `quota-probe-${probeStamp(now)}` };
    book.claude_probe = { ...probe };
    return probe;
  }, log);
}

export interface QuotaProbeResult {
  run_id: string; model: string; outcome: "lifted" | "limited"; started_at: string; ended_at: string; rate_limits?: Completion["rate_limits"];
}
export interface ProbeMove { key: string; scope: LimitScope; from: string; to: string }

/** Spec 383 AC-4: what an ended probe does to the book, in one locked update at `now`. */
export function applyQuotaProbe(paths: StatePaths, probe: QuotaProbeResult, now: Date, sessionWindowMs: number, log?: Log): Promise<{ report_applied: boolean; report_at: string | null; dropped: string[]; moved: ProbeMove[] }> {
  return update(paths, now, (book) => {
    let report_applied = false, report_at: string | null = null;
    const c: Completion = { run_id: probe.run_id, model: probe.model, started_at: probe.started_at, ended_at: probe.ended_at, rate_limits: probe.rate_limits ?? null };
    if (book.claude_usage) {
      try {
        const cu = normalizeUsage(book.claude_usage);
        const r = applyReport(cu, c);
        book.claude_usage = cu;
        report_applied = r.applied;
        report_at = r.at;
      } catch { /* evidence never fails the update */ }
    }
    const dropped: string[] = [];
    const moved: ProbeMove[] = [];
    if (probe.outcome === "lifted") {
      for (const key of Object.keys(book.limits)) if (keyCovers(key, "claude", probe.model)) { delete book.limits[key]; dropped.push(key); }
      for (const key of Object.keys(book.backoff)) if (keyCovers(key, "claude", probe.model)) delete book.backoff[key];
    } else {
      const l = book.limits.claude;
      const rep = usableReport(c);
      if (l && rep && Date.parse(l.resets_at) > now.getTime() && (l.scope === "session" || l.scope === "weekly")) {
        const target = l.scope === "session" ? rep.five_hour.resets_at : rep.seven_day.resets_at;
        const to = capReset(new Date(target), l.scope, now, sessionWindowMs).toISOString();
        moved.push({ key: "claude", scope: l.scope, from: l.resets_at, to });
        l.resets_at = to;
        l.source = "stated";
      }
    }
    return { report_applied, report_at, dropped, moved };
  }, log, { sessionWindowMs });
}
