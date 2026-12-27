import { randomUUID } from "node:crypto";
import { createWriteStream, type WriteStream } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { finished } from "node:stream/promises";
import { JsonlSplitter } from "../adapters/jsonl.ts";
import { normalizeFilerResult } from "../filer/normalize.ts";
import { fillCarried } from "../chain/review-record.ts";
import type { Adapter, Judgement, RunOutcome, StageRun } from "../adapters/types.ts";
import { FRESH_WITH_ANSWER_NOTE, renderCutResumePrompt, renderReplyPrompt, renderPrompt, type StageInput } from "../stages/prompt.ts";
import { appendFindings } from "../state/findings.ts";
import type { StatePaths } from "../state/paths.ts";
import { newRunId, runDir, writeUsageRecord, type TimeoutRecord, type UsageRecord } from "../state/runs.ts";
import type { Harness, Profile, AgentDefinition, AgentStageName } from "../types.ts";
import { renderStandingPrompt } from '../standing/registry.ts';
import { META_PROMPT_MAX_BYTES, prepareMetaOverview } from "../reflection/meta-input.ts";
import { privateLaneBlock } from "../stages/definition.ts";
import { stageEnv } from "./credentials.ts";
import { writeShims } from "../credentials/shims.ts";
import { validate } from "../schema/validate.ts";
import { type CredentialEntry } from "../credentials/catalogue.ts";
import { spawnBounded, type SpawnResult } from "./process.ts";
import { rateLimited } from "./retry.ts";
import type { PiJudgement } from "../adapters/pi.ts";
import { linkProfileSkills } from "./skills.ts";
import { chainWhat, noteRunStarted, observeRun, type Limit } from "../quota/book.ts";
import { record } from "../events/store.ts";
import type { HoldReason, LaunchGrant, PriorityAdmission } from "../service/pipeline-priority.ts";

export const OUTSIDE_CONVERSATION = "conversation turn outside a conversation";

export interface RunnerContext {
  paths: StatePaths;
  adapter: Adapter;
  systemdScope: boolean;
  systemdRunBin?: string;
  now?: () => Date;
  sessionId?: () => string;
  binDir: string;
  /** Spec 099 AC-2: the configuration file `cred-exec.ts` loads. */
  configPath?: string;
  cataloguePath?: string;
  /** Author and committer identity for stage commits (the App's bot user); supplied by plan 3. */
  gitIdentity?: { name: string; email: string };
  /** Spec 013 AC-8: `quota.session_window`; the default when unset. */
  sessionWindowMs?: number;
  openaiReader?: import('../quota/openai-reader.ts').OpenAIReader;
  log?: (rec: Record<string, unknown>) => void;
  /** Spec 370: the pipeline-priority admission; without it a run is never held. */
  priority?: PriorityAdmission;
  /** Spec 550 AC-4: the token file of the lane the stage runs in; the public `token.json` when unset. */
  tokenFile?: string;
  /** Spec 370 AC-5: the extra headroom gate for the runner-owned fresh run after a failed resume; true when it must be held. Records the fresh run in flight on admit. */
  freshHeld?: (req: StageRequest) => Promise<boolean>;
}

export interface StageRequest {
  /** Spec 482 AC-6: the caller ends the run through the process group the runner started; the outcome is `bounds` with the reason `stack undone`. */
  stop?: AbortSignal;
  /** Spec 370 AC-3: an in-run continuation of a run that has already started (a retry, a repair turn): not gated. */
  priorityExempt?: boolean;
  /** `cut`: the session was stopped by a usage limit (spec 260 AC-6): the prompt says to continue, with no answer. */
  resume?:{sessionId:string;harness:Harness;model:string;cut?:boolean};
  conversation?:boolean;
  /** Spec 558 AC-8: a run of a private chain; its prompt opens with the private-lane block naming this advisory. */
  privateLane?:{advisoryId:string};
  replyPrompt?:string;
  resumeFallback?:string;
  resumedSessionId?:string;
  def: AgentDefinition;
  standingInput?: Record<string, unknown>;
  input: StageInput;
  issue: number;
  attempt: number;
  worktree: string;
  profile: Profile | null;
  /** Spec 099 AC-2: the catalogue entries the run's profile or definition lists. */
  credentials?: CredentialEntry[];
  model?: string;
  harness?: Harness;
  /** I2: the driver persists the run id in the claim before the run, so it supplies it here. */
  runId?: string;
  /**
   * Spec 300 AC-4: a review's pull request diff. When set, even to "", it is written to `pr.diff` in the run's directory
   * before the harness starts, and the input and prompts name that file.
   */
  prDiff?: string;
  /** Spec 407 AC-2: a repair turn keeps the refused run's `pr_diff_path` and writes no new `pr.diff`. Ignored when `prDiff` is set. */
  keepPrDiffPath?: string;
  /** Spec 407 AC-5: a resume whose session is lost starts no fresh run; the outcome says `sessionLost`. */
  noFreshAfterLostSession?: boolean;
  /** Spec 407 AC-6: queue none of this run's `findings`. */
  skipFindings?: boolean;
}

export interface StageOutcome {
  sessionId:string;
  runId: string;
  outcome: RunOutcome;
  reason: string | null;
  result: unknown | null;
  resultErrors: string[];
  judgement: Judgement;
  /** Spec 344 AC-6: the process could not be spawned, so there was no child. */
  neverStarted: boolean;
  /** Spec 053: the adapter's judgement was not ok before the result file was read (a bound, a timeout, a harness failure). */
  stopped: boolean;
  usage: UsageRecord;
  findings: { queued: number; rejected: string[] };
  eventsPath: string;
  /** Lines of events.jsonl that did not parse (e.g. a partial tail from a killed process). */
  malformed: string[];
  /** Write errors on events.jsonl or stderr.log; also appended to reason and persisted in outcome.json. */
  ioErrors: string[];
  /** Spec 013 AC-4: the limit a 429 recorded in the quota book. */
  limit?: Limit | null;
  /** Spec 059 AC-2: the label (`ENOSPC`) when the harness refused every shell command of the run, else null. */
  hostRefusal: string | null;
  /** Spec 407: the result file parsed as JSON, valid or not. */
  resultParsed: boolean;
  /** Spec 407 AC-5: a resume found its session lost and `noFreshAfterLostSession` was set. */
  sessionLost?: boolean;
}

const rec = (e: unknown): Record<string, unknown> => (typeof e === "object" && e !== null ? (e as Record<string, unknown>) : {});

/** Spec 370 AC-6: the fresh invocation a failed resume owes, carried back when its launch is held. */
export interface FreshContinuation { runId: string; resumeFallback: string; resumedSessionId: string }

/** Spec 370 AC-2/AC-6: this invocation may not launch now. Thrown before any directory, prompt, usage record or event exists. */
export class PriorityHold extends Error {
  readonly reason: HoldReason;
  readonly continuation: FreshContinuation | undefined;
  constructor(reason: HoldReason, continuation?: FreshContinuation) {
    super(`launch held by pipeline priority: ${reason}`);
    this.name = "PriorityHold";
    this.reason = reason;
    this.continuation = continuation;
  }
}

/** The request that starts a held fresh-after-resume invocation directly, without running or judging the resume again. */
export function freshRequest(req: StageRequest, c: FreshContinuation): StageRequest {
  return { ...req, resume: undefined, replyPrompt: undefined, runId: c.runId, resumeFallback: c.resumeFallback, resumedSessionId: c.resumedSessionId };
}

const NO_GRANT: LaunchGrant = { started() {}, notStarted() {} };

/**
 * Spec 370 AC-2: every invocation passes the coordinator before anything is allocated, and keeps its launch reservation
 * through asynchronous preparation until the child spawns; every non-starting exit returns it.
 */
export async function runStage(ctx: RunnerContext, req: StageRequest): Promise<StageOutcome> {
  const p = ctx.priority;
  if (!p || req.priorityExempt) return runStageBody(ctx, req, NO_GRANT);
  const issue = req.def.kind === "standing" ? null : req.issue;
  const why = p.mustHold(issue);
  if (why) throw new PriorityHold(why);
  const grant = p.beginLaunch(issue);
  try {
    return await runStageBody(ctx, req, grant);
  } finally {
    grant.notStarted();
  }
}

async function runStageBody(ctx: RunnerContext, req: StageRequest, grant: LaunchGrant): Promise<StageOutcome> {
  // The adapter decides what runs, so it is the single source of the harness (skills link, AC-24 record).
  const harness: Harness = ctx.adapter.harness;
  if (req.harness !== undefined && req.harness !== harness && harness !== "fake") {
    throw new Error(`harness mismatch: request asks for ${req.harness} but the adapter is ${harness}`);
  }
  // Spec 186 AC-1: a credentialed run that cannot be shimmed must not start without its credential.
  const wrapped = (req.credentials ?? []).filter((e) => e.wrapper !== "none");
  if (wrapped.length) {
    const missing = [...(ctx.configPath ? [] : ["configPath"]), ...(ctx.cataloguePath ? [] : ["cataloguePath"])];
    if (missing.length) throw new Error(`credentials ${wrapped.map((e) => e.name).join(", ")} need shims but the runner context has no ${missing.join(" and ")}`);
  }
  const now = ctx.now ?? (() => new Date());
  const startedAt = now();
  const runId = req.runId ?? newRunId(req.issue, req.def.name, req.attempt, startedAt);
  const dir = runDir(ctx.paths, runId);
  await mkdir(dir, { recursive: true });
  const resultPath = join(dir, "result.json");
  const shimDir = wrapped.length ? await writeShims(dir, wrapped, { configPath: ctx.configPath!, binDir: ctx.binDir, cataloguePath: ctx.cataloguePath }) : null;
  const eventsPath = join(dir, "events.jsonl");
  const model = req.model ?? req.def.model;

  const profileInstructions = req.profile
    ? [req.profile.instructions, req.profile.reviewCriteria].filter(Boolean).join("\n\n")
    : req.input.profile_instructions ?? "";
  const input: StageInput = { ...req.input, result_path: resultPath, profile_instructions: profileInstructions };
  // Spec 300 AC-5: the runner alone names the diff file, as it does the result file.
  const prDiffPath = req.prDiff === undefined ? undefined : join(dir, "pr.diff");
  if (prDiffPath === undefined) {
    if (req.keepPrDiffPath !== undefined) input.pr_diff_path = req.keepPrDiffPath;
    else delete input.pr_diff_path;
  }
  else {
    input.pr_diff_path = prDiffPath;
    await writeFile(prDiffPath, req.prDiff!);
  }
  const iv = req.def.kind === 'standing' ? {ok:true as const} : validate("stage-input", input);
  if (!iv.ok) throw new Error(`stage input invalid: ${iv.errors.join("; ")}`);
  // Spec 325 AC-1: a meta-reflection's first turn carries an overview of its input; the input is written as evidence
  // files in this run's own directory, so a fallback or a fresh run names files it can read. A reply turn repeats none.
  const meta = req.def.kind === 'standing' && req.def.name === 'meta-reflection' && req.def.input === 'reflection-input'
    && !req.replyPrompt && !req.resume && !req.conversation;
  const standingValues = meta
    ? {
      agent: req.standingInput?.agent, since: req.standingInput?.since,
      events: await prepareMetaOverview(rec(req.standingInput?.events).input, resolve(dir), resolve(dir, "input.json")),
    }
    : req.standingInput;
  const basePrompt = req.replyPrompt ?? (req.resume?.cut
    ? renderCutResumePrompt({ stage: req.def.name, mode: input.mode ?? 'work', result_path: resultPath, resume_tree: input.resume_tree, pr_diff_path: prDiffPath, patch_base: input.patch_base, review_tree: input.review_tree, spec_number: input.spec_number, adr_number: input.adr_number, rig_evidence: input.rig_evidence })
    : req.resume || req.conversation
    ? renderReplyPrompt({
      answer: req.resume ? input.answer ?? '' : `${input.question ?? ''}\n\n${input.answer ?? ''}`,
      mode: input.mode ?? 'work', result_path: resultPath, conversation: req.conversation, stage: req.def.name, resume_tree: input.resume_tree, pr_diff_path: prDiffPath, patch_base: input.patch_base, review_tree: input.review_tree, spec_number: input.spec_number, adr_number: input.adr_number, rig_evidence: input.rig_evidence,
    })
    : req.def.kind === 'standing'
      ? renderStandingPrompt(req.def.prompt, {...standingValues,result_path:resultPath,profile_instructions:profileInstructions}) + '\nIf no write tool is available, return the result JSON as your final response. Never post to GitHub or modify repository content.'
      : renderPrompt(req.def.prompt, input) + (input.answer && req.def.name !== 'question-check' ? `\n\n${FRESH_WITH_ANSWER_NOTE}\n${input.resume_tree ? `\n${input.resume_tree}\n` : ''}` : ''));
  const prompt = req.privateLane && req.def.kind !== 'standing' ? `${privateLaneBlock(req.privateLane.advisoryId)}\n\n${basePrompt}` : basePrompt;
  // Spec 325 AC-2: an oversized prompt starts no harness.
  if (meta && Buffer.byteLength(prompt) > META_PROMPT_MAX_BYTES) throw new Error(`meta-reflection prompt is ${Buffer.byteLength(prompt)} bytes, over ${META_PROMPT_MAX_BYTES}`);
  await writeFile(join(dir, "prompt.md"), prompt);
  await writeFile(join(dir, "input.json"), JSON.stringify(req.standingInput ?? input, null, 2));

  if (req.profile && harness !== "fake" && !(req.def.kind==='standing' && req.def.worktree==='none')) await linkProfileSkills(req.worktree, harness, req.profile);

  const stageRun: StageRun = {
    runId, stage: req.def.name as AgentStageName, attempt: req.attempt, issue: req.issue, prompt, model, bounds: req.def.bounds,
    worktree: req.worktree, sessionId: req.resume?.sessionId??(ctx.sessionId ?? randomUUID)(), resultPath, profile: req.profile, effort: req.def.effort,
    resume:req.resume,conversation:req.conversation,
  };
  const cmd = ctx.adapter.buildCommand(stageRun);
  if(req.def.kind === 'standing' && harness === 'claude') {
    // allowedTools is an approval policy, not a tool boundary: override the tool set
    // as well, so permissive local settings cannot grant a standing agent a shell.
    cmd.argv.push('--tools','Read,Glob,Grep');
  }
  if(req.def.kind === 'standing' && harness === 'pi') {
    // A profile-less pi invocation otherwise gets its default write and shell tools.
    const i=cmd.argv.indexOf('--tools');
    if(i>=0)cmd.argv[i+1]='read,grep,find';
    else cmd.argv.splice(1,0,'--tools','read,grep,find');
  }
  const deadline = new Date(now().getTime() + req.def.bounds.timeout_min * 60_000).toISOString().replace(/\.\d{3}Z$/, "Z");
  cmd.env = { ...cmd.env, PANELATOR_STAGE_DEADLINE: deadline };
  await writeFile(join(dir, "command.txt"), JSON.stringify({ argv: cmd.argv, ...(cmd.stdin === undefined ? {} : { stdin_bytes: Buffer.byteLength(cmd.stdin) }), env: Object.keys(cmd.env), cwd: req.worktree }, null, 2));

  // Spec 260 AC-1: a Claude run in flight is in the quota book from its start; a book error never fails the run.
  const what = req.def.kind === 'standing' ? `agent:${req.def.name}` : chainWhat(req.issue, req.privateLane ? 'private' : undefined);
  const quotaHarness = ctx.adapter.quotaHarness ?? harness;
  if (quotaHarness === 'claude') await noteRunStarted(ctx.paths, { what, stage: req.def.name, model, started_at: startedAt.toISOString() }).catch(() => {});

  const splitter = new JsonlSplitter();
  const events: unknown[] = [];
  let turnEnds = 0;
  const arrivals: Date[] = [];
  let killedAt: Date | null = null;
  let eventsAtKill = 0;
  let endsWithLf = true; // nothing written yet
  // Write errors are captured, never thrown from the handler (an unhandled stream error would crash the service).
  const ioErrors: Error[] = [];
  const eventsOut = createWriteStream(eventsPath).on("error", (e) => ioErrors.push(e));
  const stderrOut = createWriteStream(join(dir, "stderr.log")).on("error", (e) => ioErrors.push(e));
  const spawnStart = Date.now();
  let spawned: SpawnResult | null = null;
  let spawnError: string | null = null;
  let childStarted = false;
  let malformed: string[] = [];
  try {
    try {
      spawned = await spawnBounded({
        argv: cmd.argv,
        stdin: cmd.stdin,
        env: { ...cmd.env, ...stageEnv(ctx.binDir, ctx.paths.root, ctx.gitIdentity, { actor: req.def.name, runId }, shimDir, ctx.tokenFile), PANELATOR_WORKTREE: req.worktree },
        cwd: req.worktree,
        timeoutMs: req.def.bounds.timeout_min * 60_000,
        scope: { enabled: ctx.systemdScope, unitName: `panelator-stage-${runId}`, systemdRunBin: ctx.systemdRunBin, runtimeMaxSec: req.def.bounds.timeout_min * 60 + 600 },
        onStdoutChunk: (c) => {
          eventsOut.write(c);
          if (c.length) endsWithLf = c[c.length - 1] === 0x0a;
          for (const e of splitter.push(c)) {
            events.push(e);
            arrivals.push(now());
            if (ctx.adapter.isTurnEnd?.(e) === true) turnEnds++;
          }
        },
        onStderrChunk: (c) => stderrOut.write(c),
        killOnEvent: () => turnEnds > req.def.bounds.max_turns,
        ...(req.stop ? { stop: req.stop } : {}),
        onKill: () => { killedAt = now(); eventsAtKill = events.length; },
        onSpawn: () => { childStarted = true; grant.started(); },
      });
    } catch (e) {
      spawnError = (e as Error).message;
    }
    if (childStarted && req.def.kind !== "standing" && !req.priorityExempt) ctx.priority?.childExited(req.issue);
    const tail = splitter.end();
    events.push(...tail.records);
    malformed = tail.malformed;
    if (spawned?.killedByEvent || spawned?.stoppedByCaller) {
      const b = { type: "scheduler_bounds", reason: spawned.stoppedByCaller && !spawned.killedByEvent ? "stack undone" : "max_turns" };
      events.push(b);
      // A killed process often leaves a partial last line; keep the marker on its own line.
      eventsOut.write((endsWithLf ? "" : "\n") + JSON.stringify(b) + "\n");
    }
  } finally {
    await Promise.all([closeStream(eventsOut), closeStream(stderrOut)]);
  }

  let judgement: Judgement;
  if (spawned === null) {
    judgement = { outcome: "failed", reason: `spawn: ${spawnError}`, apiErrorStatus: null, finalText: null };
  } else {
    judgement = ctx.adapter.judge(events, spawned.exitCode, spawned.timedOut);
    if (spawned.killedByEvent && !spawned.timedOut) judgement = { outcome: "bounds", reason: "max_turns", apiErrorStatus: null, finalText: null };
    else if (spawned.stoppedByCaller && !spawned.timedOut) judgement = { outcome: "bounds", reason: "stack undone", apiErrorStatus: null, finalText: null };
  }

  const stopped = judgement.outcome !== "ok";
  const hostRefusal = spawned === null ? null : ctx.adapter.hostRefusal?.(events) ?? null;

  // A process that never started, timed out, or was stopped for a bound cannot be trusted to have
  // finished its result, so the file is not read (review focus 2).
  let result: unknown | null = null;
  let parsed: unknown = null;
  let resultErrors: string[] = [];
  let normalised: string[] = [];
  let resultParsed = false;
  if (spawned !== null && judgement.outcome !== "timeout" && judgement.outcome !== "bounds") {
    let raw = await readFile(resultPath, "utf8").catch(() => null);
    // T1: a read-only stage on a harness that gives it no write tool returns its result in the final text.
    if (raw === null && judgement.finalText && (req.conversation || req.def.kind === 'standing' || ctx.adapter.resultInText?.(req.def.name))) {
      raw = lastJsonObject(judgement.finalText);
      if (raw !== null) await writeFile(resultPath, raw);
    }
    if (raw === null) resultErrors = ["result file missing"];
    else {
      try {
        parsed = JSON.parse(raw);
        resultParsed = true;
        // Spec 025 AC-2: the recorded shapes are put right first; result.json keeps what the model returned.
        if (req.def.output === "filer-result") ({ result: parsed, notes: normalised } = normalizeFilerResult(parsed));
        // Spec 407 AC-1: a review handed no record carried nothing; result.json keeps what the model wrote.
        if (req.def.output === "review-result" && req.input.re_review === undefined) {
          const f = fillCarried(parsed);
          parsed = f.result;
          if (f.filled > 0) {
            normalised = [...normalised, `criteria: carried set to false on ${f.filled} entries (no record was handed)`];
            ctx.log?.({ kind: "review-carried-filled", issue: req.issue, run_id: runId, entries: f.filled });
          }
        }
        const v = validate(req.def.output, parsed);
        // Spec 044 AC-1: the conversation shape is a result only for a conversation turn.
        if (v.ok && req.def.kind !== 'standing' && req.conversation !== true && typeof parsed === 'object' && parsed !== null && Object.hasOwn(parsed, 'conversation')) resultErrors = [OUTSIDE_CONVERSATION];
        else if (v.ok) result = parsed;
        else resultErrors = v.errors;
      } catch (e) {
        resultErrors = [`result file is not JSON: ${(e as Error).message}`];
      }
    }
    if (judgement.outcome === "ok" && resultErrors.length) judgement = { ...judgement, outcome: "failed", reason: resultErrors[0] === OUTSIDE_CONVERSATION ? `result: invalid: ${OUTSIDE_CONVERSATION}` : "result: invalid" };
  }

  // Findings are a side channel: queued from any result that parsed, valid or not (AC-28).
  const findingsIn = req.def.kind !== 'standing' && Array.isArray(rec(parsed).findings) ? (rec(parsed).findings as unknown[]) : [];
  const findings = await appendFindings(ctx.paths, { issue: req.issue, stage: req.def.name, run_id: runId, timestamp: now().toISOString(), ...(req.privateLane ? { lane: "private" as const } : {}) }, req.skipFindings ? [] : findingsIn);

  const endedAt = now();
  const u = ctx.adapter.usage(events);
  const wallMs = spawned?.wallMs ?? Date.now() - spawnStart;
  let timeout: TimeoutRecord | undefined;
  if (judgement.outcome === "timeout") {
    const kill: Date = killedAt ?? endedAt;
    const last: Date | null = arrivals[(killedAt ? eventsAtKill : events.length) - 1] ?? null;
    let diag: Partial<TimeoutRecord> = {};
    try { diag = ctx.adapter.timeoutDiagnosis?.(events.slice(0, killedAt ? eventsAtKill : events.length)) ?? {}; } catch { /* null fields */ }
    timeout = {
      killed_at: kill.toISOString(),
      last_event_at: last ? last.toISOString() : null,
      minutes_from_last_event: last ? Math.round(((kill.getTime() - last.getTime()) / 60_000) * 10) / 10 : null,
      last_tool: diag.last_tool ?? null, last_tool_at: diag.last_tool_at ?? null, last_tool_answered: diag.last_tool_answered ?? null,
      background_running: diag.background_running ?? null, final_answer_at: diag.final_answer_at ?? null,
    };
  }
  const usage: UsageRecord = {
    run_id: runId, issue: req.issue, stage: req.def.name, attempt: req.attempt, outcome: judgement.outcome, harness, model,
    ...u, wall_seconds: Math.max(0.001, wallMs / 1000), started_at: startedAt.toISOString(), ended_at: endedAt.toISOString(),
    events_path: relative(ctx.paths.root, eventsPath),
    ...((req.resume?.sessionId??req.resumedSessionId)?{resumed_session_id:req.resume?.sessionId??req.resumedSessionId}:{}),
    ...(req.resumeFallback?{resume_fallback:req.resumeFallback}:{}),
    ...(timeout ? { timeout } : {}),
  };
  await writeUsageRecord(ctx.paths, usage);
  // Spec 013 AC-4, AC-8: the quota book sees every run; a book error never fails the run.
  // Spec 344 AC-3: a provider-wide limit is keyed from its message, which a truncated stream's reason is not.
  const limitReason = (judgement as PiJudgement).limitMessage ?? judgement.reason;
  const limit = await observeRun(ctx.paths, { ...usage, harness: quotaHarness }, { ...judgement, reason: limitReason }, endedAt, ctx.sessionWindowMs, { what, reader: ctx.openaiReader, now: ctx.now, log: ctx.log }).catch(() => null);
  // Spec 260 AC-8: every limit a run hits is an event.
  if (limit) {
    await record(ctx.paths, "quota.limit", endedAt, { key: limit.key, scope: limit.scope, resets_at: limit.resets_at, source: limit.source, stage: req.def.name, model, ...limit.openai_report },
      { run_id: runId, ...(req.def.kind === 'standing' ? { agent: req.def.name } : { issue: req.issue }) }).catch(() => {});
  }

  const ioMessages = ioErrors.map((e) => e.message);
  let reason = judgement.reason;
  if (ioMessages.length) reason = reason === null ? `io: ${ioMessages.join("; ")}` : `${reason}; io: ${ioMessages.join("; ")}`;
  // AC-21/AC-22: the reason and errors behind the outcome are kept with the run, not only returned.
  const persisted = {
    outcome: judgement.outcome, reason, apiErrorStatus: judgement.apiErrorStatus, apiRetries: judgement.apiRetries ?? null, resultErrors, malformed, findings, spawnError, ioErrors: ioMessages, hostRefusal, authFailed: judgement.authFailed === true,
    ...(normalised.length ? { normalised } : {}),
  };
  await writeFile(join(dir, "outcome.json"), JSON.stringify(persisted, null, 2));

  // Spec 344 AC-4, AC-6: a chain's resume that met a limit or never started is not a lost session: the driver judges it.
  const unjudged = req.def.kind !== 'standing' && (spawned === null || rateLimited(judgement));
  if(req.resume&&!unjudged&&(judgement.outcome==='failed'||judgement.outcome==='ok')){
    const turn=events.some(e=>['assistant','message_start','message_end'].includes(String(rec(e).type)));
    const init=events.some(e=>rec(e).type==='system'&&rec(e).subtype==='init'||['agent_start','message_start'].includes(String(rec(e).type)));
    const stderr=await readFile(join(dir,'stderr.log'),'utf8').catch(()=>'');
    const namesSession=[stderr,judgement.finalText??''].some(t=>t.includes(req.resume!.sessionId));
    if(!turn&&(!init||(namesSession&&judgement.outcome==='failed'))){
      const fallback=!init?'resume: no init event':'resume: session unavailable';
      await writeFile(join(dir,'outcome.json'),JSON.stringify({...persisted,resume_fallback:fallback},null,2));
      if (req.noFreshAfterLostSession) return { sessionId:stageRun.sessionId,runId, outcome: judgement.outcome, reason, result, resultErrors, judgement, neverStarted: spawned === null, stopped, usage, findings, eventsPath, malformed, ioErrors: ioMessages, limit, hostRefusal, resultParsed, sessionLost: true };
      const cont: FreshContinuation = { runId: runId + '-fresh', resumeFallback: fallback, resumedSessionId: req.resume.sessionId };
      try {
        if (ctx.freshHeld && !req.priorityExempt && await ctx.freshHeld(req)) throw new PriorityHold("reserved-headroom", cont);
        return await runStage(ctx, freshRequest(req, cont));
      } catch (e) {
        if (e instanceof PriorityHold && !e.continuation) throw new PriorityHold(e.reason, cont);
        throw e;
      }
    }
  }
  return { sessionId:stageRun.sessionId,runId, outcome: judgement.outcome, reason, result, resultErrors, judgement, neverStarted: spawned === null, stopped, usage, findings, eventsPath, malformed, ioErrors: ioMessages, limit, hostRefusal, resultParsed };
}

/**
 * The last JSON object in `text` (T1): the longest parseable span from a `{` to the last `}`, so prose before it and
 * a closing code fence after it are ignored. Null when there is none.
 */
export function lastJsonObject(text: string): string | null {
  const end = text.lastIndexOf("}");
  if (end < 0) return null;
  for (let i = text.indexOf("{"); i >= 0 && i < end; i = text.indexOf("{", i + 1)) {
    const span = text.slice(i, end + 1);
    try {
      const v: unknown = JSON.parse(span);
      if (typeof v === "object" && v !== null && !Array.isArray(v)) return span;
    } catch {
      // not a JSON object from here; try the next brace
    }
  }
  return null;
}

/** Ends a write stream and waits for it to settle, whether it finishes or errors. */
async function closeStream(s: WriteStream): Promise<void> {
  if (!s.writableEnded) s.end();
  await finished(s).catch(() => {});
}
