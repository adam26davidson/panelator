import {heldOrUnknown} from '../recovery/hold.ts';
import {TelegramAnswers} from '../telegram/answers.ts';
import {questionMessage,reminderText} from '../telegram/questions.ts';
import { setImmediate } from "node:timers/promises";
import { mergeTrain, stackCheckStage } from "../chain/merge-freshness.ts";
import { isStacked } from "../chain/own-patch.ts";
import { stackBrokenReason, undoStackExclusive, applyActions, applyRequestAnswer, sendPausedQuestion, completePause, driveChain as defaultDriveChain, issueMergeClass, launchOutlook, recordTransition, step, type DriverDeps } from "../chain/driver.ts";
import { CLAIM_LABEL, ENDED, HISTORY_ENTRY_MAX, NEEDS_DECISION_LABEL, initialChainState, ledgerOf, stuckOf as stuckStage, transition } from "../chain/machine.ts";
import {emit} from '../standing/events.ts';
import { headroomHeldNow, quotaParams, quotaSummary, readBook, reportQuotaDrift, refreshOpenAIUsage } from "../quota/book.ts";
import { appendFindings, onFindingsQueued } from "../state/findings.ts";
import { livenessReleases } from "../events/liveness.ts";
import { livenessGate, VALIDATED_LABEL } from "../gates/index.ts";
import { laneTick, refreshLaneIfReady } from "../lanes/private.ts";
import type { LaneCtx } from "../lanes/private.ts";
import { ensureWorktree, writeRecoveryPatch } from "../runner/worktree.ts";
import { buildSelectContext } from "../shortlist/fetch.ts";
import { boardHeld, readBoard } from "../firmware/board.ts";
import { readMainHil } from "../firmware/main-hil.ts";
import { boardTick, firmwareHold, releaseTick } from "../firmware/tick.ts";
import type { FirmwareTick } from "../firmware/promote.ts";
import {backlogWake,backlogWakePossible,eventsWake,initializeAgents,readAgentState,runningUnits,updateAgentState,type AgentState,type OnUnreadable} from '../standing/state.ts';
import { StateFileError } from "../state/json-file.ts";
import {parseDuration} from '../standing/registry.ts';
import {runStandingAgent,standingOutlook,type StandingDeps} from '../standing/run.ts';
import type {MetricDefinition} from '../metrics/definitions.ts';
import {CAPABILITY_CLOSED_MARKER,filerBacklog,hasCapabilityClosedComment,isCapabilityIssue,isPublishCapabilityIssue,readJsonLines as readFilerLines,type TriageEntry} from '../filer/input.ts';
import type {StandingDefinition} from '../types.ts';
import type {ParameterStore} from '../parameters/store.ts';
import {hasSubscriber,watchMainChecks} from '../standing/events.ts';
import {mainWatchedChecks} from '../config.ts';
import {execFileSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {record} from '../events/store.ts';
import {backfillEvents} from '../events/backfill.ts';
import {watchMerges} from '../events/merge-watch.ts';
import {correctResumedCosts} from '../events/cost-corrections.ts';
import { rankIssues, rankLabels, classifyWork, classOf } from "../shortlist/rank.ts";
import type { IssueData } from "../types.ts";
import type { BlockCondition } from "../chain/types.ts";
import { preGate, selectEligible, type SelectContext } from "../shortlist/select.ts";
import { beginHold, endHold, heldMs, listClaims, readClaim, removeClaim, writeClaim, type Claim, type Outage } from "../state/claims.ts";
import { PipelinePriority, type HeldRecord } from "./pipeline-priority.ts";
import { CEILING_MIN_FAILURES, CEILING_MIN_SPAN_MS, DISK_FULL, forgiveTransientChainErrors, HARNESS_AUTH, HARNESS_START, outageBackoffS, OUTAGE_ALARM_MS, OUTAGE_CEILING_MS, PAST_CEILING, failureCause, outageAgeMs, transientCause } from "../chain/transient.ts";
import { readLedger, writeLedger } from "../state/ledger.ts";
import { listBlocked, removeBlocked, writeBlocked, type BlockedRecord } from "../state/blocked.ts";
import { recordChecks } from "../events/ci.ts";
import { claimOpen } from "../events/claimed.ts";
import { listPaused, pausedDecision, removePaused, writePaused, type PausedRecord } from "../state/paused.ts";
import { answeredEntry, appendQuestionLog } from "../state/questions.ts";
import { recentMerges } from "../state/merges.ts";
import { throttleSkipReports } from "../state/jsonl.ts";
import { savePatchOutput } from "../state/patches.ts";
import { pruneUsage } from "../state/runs.ts";
import { checkPlainFiles } from "../credentials/plain-files.ts";
import { hardwareConsoleEvidence, HARDWARE_EVIDENCE_INTERVAL_MS } from "../hardware/console-evidence.ts";
import { advisoryNotice as runAdvisoryNotice } from "../filer/advisory-notice.ts";
import { advisoryFollow as runAdvisoryFollow, type FollowDeps } from "../filer/advisory-end.ts";
import { hardwareReminders, REMINDER_INTERVAL_MS, type ChildStarter } from "../hardware/reminders.ts";
import { expiryEvents } from "../credentials/check.ts";
import type { CredentialEntry } from "../credentials/catalogue.ts";
import type { CredentialStore } from "../credentials/store.ts";
import { statfsFreeSpace, STATE_WRITE_FLOOR_BYTES, STATE_WRITE_FLOOR_INODES, underWriteFloor, type FreeSpace } from "../runner/host-space.ts";
import type { OutsideReader } from "./outside.ts";
import { checkedVolumes, newSweepMemory, SPACE_WATCH_MS, sweepVolumes, underSweepFloor } from "./sweep.ts";
import { HostMonitor } from "./host.ts";
import { TickSteps, type StepTime } from "./tick-steps.ts";
import { readToken } from "../state/token.ts";
import type { SleepInhibitor } from "./inhibit.ts";
import type { ServiceLog } from "./log.ts";
import { readFile, rename, writeFile } from "node:fs/promises";
import type { StatePaths } from "../state/paths.ts";
import type { ConsoleAutoDeploy } from "../console/auto-deploy.ts";
import { readCost as readAwsCost, readLedger as readAwsLedger } from "../aws/book.ts";
import { Episodes, stateFileLabel, stateFileNotification, type StateFileKind } from "./state-file-notice.ts";
import { sep } from "node:path";
import { awsTick, type AwsTickField } from "../aws/cost.ts";
import type { ConsolePusher } from "../console/push.ts";
import type { AwsContext } from "../aws/context.ts";
import { schedulerChanged, type FastForward } from "./git.ts";
import { classifyUpdate, RestartPolicy, writingStep, type RestartSnapshot } from "./restart.ts";
import { fileDesignChildren } from "../children/scan.ts";
import { loadDesignTree } from "../gates/design-tree.ts";
import { neutraliseMarkers } from "../github/markers.ts";

export interface SchedulerDeps extends DriverDeps {
  registry?:Record<string,StandingDefinition>;
  /** Spec 028: the metric definitions, for the reflection input. */
  metrics?:Record<string,MetricDefinition>;
  parameters?:ParameterStore;
  runStanding?:typeof runStandingAgent;
  /** Spec 281: startTelegram found credentials; distinct from the channel being attached. */
  scopeTelegramConfigured?:boolean;
  botLogin: string;
  /** Spec 519 AC-7: reads the consumers outside the state directory, for the state volume's measurement. */
  outside?: OutsideReader;
  serviceLog: ServiceLog;
  /** Spec 072: the store, the two configured plain-file paths and the credentials this process read from the store. */
  plainFiles?: { store: CredentialStore; paths: Partial<Record<"github-app-key" | "telegram-bot", string>>; fromStore: ReadonlySet<string> };
  /** Spec 428 AC-15: the child starter, the path of `node` and the environment of the hardware reminders' reader; absent (or no `hardware_reminders` block) means no step. */
  hardwareReminders?: { start: ChildStarter; node: string; env: Record<string, string> };
  /** Spec 549 AC-5: the daily advisory notice's hour (UTC); absent means no step. */
  advisoryNotice?: { hourUtc: number };
  /** Spec 555 AC-9: the advisory follow step; absent means no step. */
  advisoryFollow?: Pick<FollowDeps, "startCommit" | "isAncestor" | "consoleCommit">;
  /** Spec 446 AC-5: the evidence reader's child starter, node and environment; absent (or no `console` block) means no step. */
  hardwareConsoleEvidence?: { start: ChildStarter; node: string; env: Record<string, string> };
  /** Spec 099 AC-3: the index reader of the hourly `credential_expiry` step. */
  credentials?: { store: CredentialStore; catalogue: Record<string, CredentialEntry>; warnDays: number };
  inhibitor: SleepInhibitor;
  fastForward: () => Promise<FastForward>;
  sleep: (ms: number) => Promise<void>;
  monotonic: () => number;
  requestRestart: () => void;
  /** I3: rewrites token.json now; the 50-minute timer does not fire across a laptop sleep. */
  refreshToken?: () => Promise<void>;
  /** Spec 031 AC-3: the children scan; defaults to fileDesignChildren over the designs of the checked-out main. */
  scanChildren?: () => Promise<unknown>;
  /** Spec 022: the delivery-system AWS step of a tick; absent means no step (a context without a config is "AWS off"). */
  aws?: AwsContext;
  /** Spec 550 AC-6 to AC-10: the private lane's context; absent means there is no private lane. */
  privateLane?: LaneCtx;
  /** Spec 051 AC-3: the maintainer console's pusher and the view the tick fills for the snapshot (titles, classes, next picks); absent means the console is off. */
  console?: { pusher: ConsolePusher; view: { issues: Map<number, { title: string; class: string }>; next: number[] } };
  /** Spec 324 AC-3: the console's check, handed to the standing run for the charter reflection's input. */
  consoleCheck?: StandingDeps["consoleCheck"];
  /** Spec 367: the automatic console deploy; absent means no step. */
  consoleAutoDeploy?: ConsoleAutoDeploy;
  /** Spec 100: the host probe the default monitor uses (null when the host can work, else the cause); test seam, bin supplies a monitor with the real probe. */
  probeHost?: () => Promise<string | null>;
  /** Spec 118 AC-4: the harness probe of the default monitor (null when a run can authenticate); test seam, passing when unset. */
  probeHarness?: () => Promise<string | null>;
  /** Spec 383 AC-6: judges the quota probe; a result holds the run, which the tick does not await. Absent means no probe. */
  quotaProbe?: () => Promise<{ done: Promise<unknown> } | null>;
  /** Spec 503 AC-1: runs `fn` every `ms` and returns the function that stops it; defaults to an unref'ed `setInterval`. */
  spaceWatch?: (fn: () => void, ms: number) => () => void;
}

/** Spec 367 AC-5: the self-update restart waits for a console deploy in flight at most this long. */
export const CONSOLE_DEPLOY_HOLD_MS = 3 * 3600_000;

/** Spec 060 AC-7: main's checks are read for a blocked record at most this often while main's head stays the same. */
export const BLOCK_RECHECK_S = 1800;

/** Spec 126 AC-3: the same head is read again this soon while the record's check is pending there or has no run. */
export const BLOCK_PENDING_RECHECK_S = 300;

/** Spec 125 AC-2: a block on paths a fix named ends once it is this old in running time, whatever main did. */
export const BLOCK_PATHS_MAX_S = 86400;

/** Spec 229 AC-2: what ends a block, in words; one function beside the test of the condition (`#blockHolds`). */
export function blockEndsWhen(c: BlockCondition): string {
  switch (c.kind) {
    case "main_green": return c.tests ? `main moves, or main's latest HIL run passes ${c.check} or fails none of ${c.tests.join(", ")}` : `required check ${c.check} is neither failed nor pending on main's head`;
    case "paths": return c.source === "gate"
      ? "main changes a file equal to or under one of the paths"
      : `main changes a file equal to or under one of the paths, or ${BLOCK_PATHS_MAX_S / 3600} hours of scheduler running time pass`;
    case "board": return "the test board's state is ok or unknown";
    case "issues": return "none of the issues it names is open, or one of them is closed as abandoned";
  }
}

/** I3: a token this close to expiry is refreshed at the start of a tick. */
export const TOKEN_REFRESH_MARGIN_MS = 5 * 60_000;

export interface TickInfo {
  eligible: number;
  claimed: number[];
  released: number[];
  /** Claims holding a slot this tick (spec 009): every claim on disk whose issue is not paused. */
  held: number;
  /** Standing agents started this tick (spec 016). */
  standing: string[];
  errors: string[];
  /** The full admission stop (spec 345 AC-9), not a merely queued update. */
  restartPending: boolean;
  /** Spec 345 AC-9: the batch of a pending self-update; absent while there is none. */
  restart?: RestartSnapshot;
  /** Spec 022 AC-10: the AWS step's figures, or why AWS is off. */
  aws?: AwsTickField;
  /** Spec 070 AC-10, AC-11: the board and the release channels; absent while firmware handling is off. */
  board?: { status: string; since: string | null };
  firmware?: FirmwareTick;
}

/**
 * Ruling 7b, C7: a chain whose driveChain rejects this many times in a row gets a `chain_error` event (a release with the
 * error, then abandonment); a claim carrying pending work that fails this often is reported once.
 */
export const MAX_CHAIN_FAILURES = 3;

type DriveFn = (deps: DriverDeps, claim: Claim, isStopping: (current: Claim) => boolean) => Promise<Claim>;

/** A claim whose next step applies a resume's answer or finishes an abandonment: only the driver finishes it, never liveness. */
const carriesPending = (c: Claim): boolean => c.pendingEvent !== undefined || Boolean(c.pendingActions?.length);
/** Spec 346: the stages whose step launches no agent, so it needs no running slot. */
const slotFreeStage = (c: Claim): boolean => c.state.stage === "verify" || c.state.stage === "merge";
/** A transient outage or a repeatedly failing pending step waits without taking a running slot. */
const retryDelayed = (c: Claim, now: Date): boolean => {
  if (c.outage) return new Date(c.outage.retry_at) > now;
  const count = c.state.chainFailures?.count ?? 0;
  if (count < MAX_CHAIN_FAILURES || !carriesPending(c)) return false;
  // After reporting, retry at 1, 2, 4, 8, 16, then 30 minute intervals, even across a restart.
  const minutes = Math.min(30, 2 ** (count - MAX_CHAIN_FAILURES));
  return Date.parse(c.last_activity_at) + minutes * 60_000 > now.getTime();
};
const postponed = (c: Claim, now: Date): boolean => c.state.stage === "waiting" && Boolean(c.state.postponedUntil) && new Date(c.state.postponedUntil!) > now;
/** Spec 341 AC-5: how a report of pending work that keeps failing names it. */
const pendingWork = (c: Claim): { what: string; where: string } => {
  if (c.pendingEvent) return { what: `the ${c.pendingEvent.type} event`, where: `pending ${c.pendingEvent.type} event` };
  return c.state.stage === "done" ? { what: "the end of a merged chain", where: "pending done actions" } : { what: "an abandonment", where: "pending abandonment actions" };
};
/** `liveness_expired` is valid only in a stage the chain is still working in. */
const expirable = (c: Claim): boolean => !carriesPending(c) && !ENDED.includes(c.state.stage);

/** Spec 029 AC-8: the label spec 006 AC-20 applied; no code path applies it any more, and parked issues lose it once. */
const DESIGN_PARK_LABEL = "needs-design-stage";

/** The issues already re-evaluated (spec 029 AC-8), empty when the file is absent. */
async function readRelabelled(p: StatePaths): Promise<number[]> {
  try {
    const parsed: unknown = JSON.parse(await readFile(p.designRelabelled, "utf8"));
    return Array.isArray(parsed) ? parsed.filter((n): n is number => typeof n === "number") : [];
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
}

async function appendRelabelled(p: StatePaths, issue: number): Promise<void> {
  const tmp = `${p.designRelabelled}.tmp`;
  await writeFile(tmp, JSON.stringify([...new Set([...(await readRelabelled(p)), issue])]));
  await rename(tmp, p.designRelabelled);
}

function defaultSpaceWatch(fn: () => void, ms: number): () => void {
  const timer = setInterval(fn, ms);
  timer.unref();
  return () => clearInterval(timer);
}

export class Scheduler {
  #deps: SchedulerDeps;
  #drive: DriveFn;
  #active = new Map<number, Promise<void>>();
  /** Spec 370: the pipeline-priority coordinator; in memory, rebuilt from the claims and the issue labels. */
  #priority = new PipelinePriority();
  #sweepMemory = newSweepMemory();
  /** Spec 503 AC-3: the sweep step that runs, the one pause-started step waiting for it, and the record of starts. */
  #sweepRunning: Promise<void> | null = null;
  #sweepQueued: { promise: Promise<void>; start: () => void } | null = null;
  #sweepSeq = 0;
  #sweepStartedAt: number | null = null;
  /** The sweep sequence number when the tick in progress began, and the failures of steps since. */
  #tickSweepSeq = 0;
  #sweepFailures: { seq: number; message: string }[] = [];
  /** Spec 454 AC-3: `<issue>:<label>` keys of children whose ranking label was removed, for the life of the process. */
  #rankRemoved = new Set<string>();
  #plainFilesCheckedAt: number | null = null;
  #hardwareRemindersAt: number | null = null;
  #hardwareEvidenceAt: number | null = null;
  #expiryCheckedAt: number | null = null;
  /** Spec 178 AC-3: the unreadable agent state files already reported, by path, with the error reported. */
  #unreadable = new Episodes();
  #activeStanding = new Map<string,Promise<void>>();
  #stopping = false;
  /** Spec 199: the last tick left an answered question waiting for a running slot. */
  #answerAwaitsSlot = false;
  #stopReason = "";
  #ticking = false;
  /** Spec 343 AC-7: the slowest steps of the last tick that ran, for `tick-overran`. */
  #slowSteps: StepTime[] = [];
  /** Spec 383 AC-6: a probe of this process has not ended. */
  #probing = false;
  #restart: RestartPolicy;
  /** Spec 345 AC-5: the chains now in a step a serving drain would not have started. */
  #writers = new Set<number>();
  /** The drives and wakes that have ended and are only waiting for the restart mark to be saved. */
  #finishing = new Set<number | string>();
  #restartMark: Promise<void> = Promise.resolve();
  #restartRequested = false;
  #firstTick = true;
  /** Spec 016: the kind of the last running slot granted; a standing agent goes first after a start. */
  #lastGrant: "standing" | "chain" = "chain";
  #questionOperation:Promise<unknown>=Promise.resolve();
  #serializeQuestions<T>(fn:()=>Promise<T>):Promise<T>{const p=this.#questionOperation.then(fn);this.#questionOperation=p.catch(()=>{});return p;}
  #wakeRequested=false;
  #wakeSleep:(()=>void)|null=null;
  /** Spec 164, spec 336: the clock readings the last wake check set; null outside run(). */
  #references: { wall: number; mono: number } | null = null;
  /** Spec 505: the span the loop is in, and the reports of a suspend still saving. */
  #span: "tick" | "sleep" = "tick";
  #reports = new Set<Promise<void>>();
  telegramAnswers:TelegramAnswers;
  wake():void{this.#wakeRequested=true;this.#wakeSleep?.();}
  handleTelegramUpdate(u:import('../telegram/client.ts').TelegramUpdate){return this.#serializeQuestions(()=>this.telegramAnswers.handle(u));}
  confirmTelegramUpdate(u:import('../telegram/client.ts').TelegramUpdate){return this.#serializeQuestions(()=>this.telegramAnswers.confirmed(u));}

  setTelegram(channel: SchedulerDeps["telegram"]): void { this.#deps.telegram = channel; }

  // Spec 195 AC-2: the shortlist reads merges.jsonl every tick, so its skip reports are throttled to one an hour.
  #skipReports: (rec: Record<string, unknown>) => void;

  constructor(deps: SchedulerDeps, opts: { driveChain?: DriveFn } = {}) {
    this.#deps = deps;
    this.#restart = new RestartPolicy({
      now: () => deps.now(),
      write: (rec) => deps.serviceLog.write(rec),
      // Spec 104 AC-1, spec 345 AC-7: from here the next process counts the interval as downtime.
      onRestrict: () => {
        this.#restartMark = deps.host!.markRestartPending().catch((e) => deps.log({ kind: "error", error: `host restart pending: ${(e as Error).message}` }));
      },
    });
    this.#skipReports = throttleSkipReports((rec) => deps.serviceLog.write(rec), () => deps.now());
    this.telegramAnswers=new TelegramAnswers(deps,()=>this.wake());
    if(deps.registry) {
      deps.emitEvent ??= (event,payload,exclude)=>emit(deps.paths,deps.registry!,event,payload,deps.now(),exclude);
      // Spec 020 AC-1: the queue's listener delivers through emit itself, so the excluded agent (the one a failure
      // finding names) is honoured whatever emitEvent the service or a test supplied.
      onFindingsQueued(deps.paths,(count,offset,exclude)=>emit(deps.paths,deps.registry!,'finding_queued',{count,offset},deps.now(),exclude));
    }
    // Spec 100: the monitor the loop, the driver and the standing runner share; without a probe the host always passes.
    deps.host ??= new HostMonitor({ paths: deps.paths, now: () => deps.now(), write: (rec) => deps.serviceLog.write(rec), notifier: deps.notifier, emitEvent: (event, payload, exclude) => deps.emitEvent?.(event, payload, exclude) ?? Promise.resolve(), probe: deps.probeHost ?? (() => Promise.resolve(null)), probeHarness: deps.probeHarness, renewSteps: () => deps.credentials?.catalogue["claude-login"]?.renew_steps });
    // Spec 503 AC-2: a pause for a full disk starts the sweep step, whoever built the monitor.
    deps.host.onPaused?.((cause) => this.#onHostPaused(cause));
    this.#drive = opts.driveChain ?? defaultDriveChain;
    // Spec 070 AC-1: said once, when the service starts.
    if (!deps.cfg.firmware) deps.serviceLog.write({ kind: "firmware", state: "off" });
  }

  /** Spec 370: the production coordinator, read-only for the integration suite (it reaches the standing runner's own recheck with it). */
  get priority(): PipelinePriority {
    return this.#priority;
  }

  get active(): number {
    return this.#active.size + this.#activeStanding.size;
  }

  stop(reason: string): void {
    this.#stopping = true;
    this.#deps.consoleAutoDeploy?.stop();
    this.#stopReason = reason;
    this.wake();
  }

  /** Spec 345 AC-3 to AC-5: lets the pending update move on, given the clock and what runs now. */
  #advanceRestart(): void {
    const chains = [...this.#active.keys()].some((i) => !this.#finishing.has(i));
    const wakes = [...this.#activeStanding.keys()].some((n) => !this.#finishing.has(n));
    this.#restart.advance({ active: chains || wakes, writers: this.#writers.size > 0 || wakes });
  }

  /** Spec 367 AC-5: a console deploy in flight holds the restart for at most CONSOLE_DEPLOY_HOLD_MS. */
  #deployStartedAt: number | null = null;
  #deployWatched: Promise<void> | null = null;
  #deployHolds(): boolean {
    const d = this.#deps;
    const flight = d.consoleAutoDeploy?.inFlight ?? null;
    if (!flight) { this.#deployStartedAt = null; return false; }
    if (this.#deployWatched !== flight) {
      this.#deployWatched = flight;
      this.#deployStartedAt = d.now().getTime();
      void flight.finally(() => { this.#advanceRestart(); this.#requestRestart(); });
    }
    return d.now().getTime() - (this.#deployStartedAt ?? 0) < CONSOLE_DEPLOY_HOLD_MS;
  }

  /** Once per process, in the full drain with nothing running; a stop takes precedence over it. */
  #requestRestart(): void {
    if (this.#deployHolds()) return;
    if (this.#restartRequested || this.#stopping || this.#ticking || !this.#restart.draining || this.active > 0) return;
    this.#restartRequested = true;
    this.#deps.requestRestart();
  }

  /** `slots.sample` (spec 012 AC-2): once per tick and on each change of occupancy within it. */
  async #sample(): Promise<void> {
    const d = this.#deps;
    const slots = d.parameters ? Number((await d.parameters.read("slots")).value) : d.cfg.slots;
    await record(d.paths, "slots.sample", d.now(), { active: this.active, slots, chains: this.#active.size, standing: this.#activeStanding.size });
  }
  #sampling = Promise.resolve();
  #sampleLater(): void {
    this.#sampling = this.#sampling.then(() => this.#sample()).catch((e) => this.#deps.log({ kind: "error", error: `slots.sample: ${(e as Error).message}` }));
  }

  /**
   * Spec 343 AC-3, AC-4: fills the issue's label events, once a tick (`read` holds the issues already read). A failure
   * is reported in the tick's errors and answers false.
   */
  async #readLabelEvents(issue: IssueData, read: Set<number>, errors: string[]): Promise<boolean> {
    if (read.has(issue.number)) return true;
    try {
      issue.labelEvents = await this.#deps.gh.labelEvents(issue.number);
    } catch (e) {
      errors.push(`label events ${issue.number}: ${(e as Error).message}`);
      return false;
    }
    read.add(issue.number);
    return true;
  }

  /** Spec 343 AC-3: the events the authority gate decides on: another author's validated issue that reaches it. */
  async #readForAuthority(issues: IssueData[], ctx: SelectContext, read: Set<number>, errors: string[]): Promise<boolean> {
    for (const issue of issues) {
      if (issue.author === ctx.appBot || !issue.labels.includes(VALIDATED_LABEL) || preGate(issue, ctx) !== "gates") continue;
      if (!(await this.#readLabelEvents(issue, read, errors))) return false;
    }
    return true;
  }

  /**
   * `issue.eligible` once per period of eligibility; the marks live outside `events/` (spec 012 AC-1). Every event's
   * `validated_at` is read before the first is recorded, so a failed read (false) records nothing (spec 343 AC-4).
   */
  async #recordEligible(ranked: IssueData[], eligible: IssueData[], claimed: Set<number>, classify: (i: IssueData) => "system" | "product", read: Set<number>, errors: string[]): Promise<boolean> {
    const d = this.#deps;
    let marks: number[] = [];
    try { marks = JSON.parse(await readFile(d.paths.eligibleMarks, "utf8")); } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
    const live = new Set(eligible.map((i) => i.number));
    const next = marks.filter((n) => live.has(n) && !claimed.has(n));
    const fresh = [...ranked.entries()].filter(([, i]) => !next.includes(i.number) && !claimed.has(i.number));
    for (const [, issue] of fresh) if (!(await this.#readLabelEvents(issue, read, errors))) return false;
    for (const [rank, issue] of fresh) {
      const validated = issue.labelEvents.find((e) => e.label === "validated" && e.action === "labeled");
      const rankedBy = Object.entries(d.cfg.reflection_ranking.agents).filter(([, a]) => issue.labels.includes(a.label)).map(([n]) => n);
      await record(d.paths, "issue.eligible", d.now(), {
        rank, work: classify(issue), cls: classOf(issue, d.cfg.labels), stops_pipeline: issue.labels.includes(d.cfg.labels.stops_pipeline), bottleneck: rankedBy.length > 0, ranked_by: rankedBy, validated_at: validated?.at ?? null, created_at: issue.createdAt,
      }, { issue: issue.number });
      next.push(issue.number);
    }
    await writeFile(d.paths.eligibleMarks + ".tmp", JSON.stringify(next));
    await rename(d.paths.eligibleMarks + ".tmp", d.paths.eligibleMarks);
    return true;
  }

  /** A claim closes the wait: the next period of eligibility records again. */
  async #dropEligibleMark(issue: number): Promise<void> {
    const d = this.#deps;
    let marks: number[];
    try { marks = JSON.parse(await readFile(d.paths.eligibleMarks, "utf8")); } catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return; throw e; }
    if (!marks.includes(issue)) return;
    await writeFile(d.paths.eligibleMarks + ".tmp", JSON.stringify(marks.filter((n) => n !== issue)));
    await rename(d.paths.eligibleMarks + ".tmp", d.paths.eligibleMarks);
  }

  /** Spec 370 AC-6: a claim a priority hold keeps from launching records its hold (no activity), so liveness excludes the time. */
  async #noteHeld(claim: Claim, reason: "launch-order" | "unknown-priority-state", held: HeldRecord[]): Promise<void> {
    held.push({ candidate: `issue:${claim.issue}`, reason });
    const d = this.#deps;
    const c = await readClaim(d.paths, claim.issue).catch(() => null);
    if (!c || this.#active.has(c.issue) || c.priority_hold?.held_since != null) return;
    await writeClaim(d.paths, beginHold(c, reason, d.now())).catch((e) => d.log({ kind: "error", error: `hold note ${claim.issue}: ${(e as Error).message}` }));
  }

  /** Spec 370 AC-3, AC-2: whether a standing agent waits (an event agent during an episode, any agent behind an unserved stopper, unknown labels). */
  #standingWaits(def: StandingDefinition): boolean {
    const infra = def.input === "infra-health-input";
    if (this.#priority.standingHeld(def)) return true;
    return infra ? this.#priority.known() && this.#priority.mustHold(null) !== null : this.#priority.mustHold(null) !== null;
  }

  #start(claim: Claim): void {
    if (this.#active.has(claim.issue)) return;
    this.#advanceRestart();
    // Spec 345 AC-5: the full drain starts nothing; the claim is on disk for the next process.
    if (this.#restart.draining) return;
    const d = this.#deps;
    d.inhibitor.acquire(`issue ${claim.issue}`);
    // Spec 170, spec 345 AC-4: the drive stops at a stage boundary the pending restart fences. The driver also asks
    // before the first step, so only a later refusal is a hand-off (spec 170 AC-3).
    let checks = 0;
    let handoff: string | null = null;
    /** Spec 370 AC-6: the drive's last step yielded on priority: no failure accounting. */
    let yielded = false;
    const isStopping = (current: Claim) => {
      // The step before this boundary is over.
      this.#writers.delete(claim.issue);
      this.#advanceRestart();
      const first = checks++ === 0;
      if (this.#stopping) return true;
      if (!this.#restart.admits(current)) {
        if (!first) handoff = this.#restart.phase;
        return true;
      }
      if (writingStep(current)) this.#writers.add(claim.issue);
      return false;
    };
    // In the active set before the drive asks for its first step.
    this.#active.set(claim.issue, Promise.resolve());
    const run = this.#drive({ ...d, priority: this.#priority }, claim, isStopping)
      .then((returned) => {
        yielded = returned.priority_hold?.held_since != null;
        if (handoff) d.serviceLog.write({ kind: "restart-handoff", issue: claim.issue, stage: returned.state.stage, phase: handoff });
      });
    const p = this.#settle(claim, run, () => yielded)
      .finally(async () => {
        this.#writers.delete(claim.issue);
        this.#finishing.add(claim.issue);
        this.#advanceRestart();
        await this.#restartMark;
        this.#finishing.delete(claim.issue);
        this.#active.delete(claim.issue);
        this.#sampleLater();
        if(d.telegram&&this.#answerAwaitsSlot)this.wake();
        if (this.active === 0) {
          d.inhibitor.release();
          // Mid-tick, the tick's own finally requests the restart once it is done.
          this.#requestRestart();
        }
      });
    this.#active.set(claim.issue, p);
    this.#sampleLater();
  }

  /**
   * The accounting of a drive or of a single step (spec 346 AC-5): a return resets the chain failures and ends an outage;
   * a throw is a transient outage or a counted chain failure. Never rejects.
   */
  #settle(claim: Claim, run: Promise<void>, preserveOnSuccess: () => boolean = () => false): Promise<void> {
    const d = this.#deps;
    return run
      // Spec 370 AC-6: a yield on priority is no progress and no failure; the counters and an outage stay as they were.
      .then(() => (preserveOnSuccess() ? undefined : this.#countFailure(claim.issue, null, claim.outage)))
      .catch(async (e) => {
        const message = String((e as Error)?.message ?? e);
        // Spec 015 AC-5: the network's failure is not the chain's; it postpones the chain and counts toward no bound.
        const cause = transientCause(e);
        // Spec 344 AC-7: the driver marks the rejection of a step whose run never started.
        if (cause !== null) return this.#countTransient(claim.issue, cause, message, (e as { neverStarted?: unknown } | null)?.neverStarted === true);
        d.log({ kind: "error", issue: claim.issue, error: message });
        await this.#countFailure(claim.issue, message);
      })
      .catch((e) => d.log({ kind: "error", issue: claim.issue, error: `failure count: ${(e as Error).message}` }));
  }

  /**
   * Spec 346: verify and merge launch no agent, so each such claim gets one driver step a tick, whatever the running
   * slots, one claim after another. It takes no slot and no turn. Returns the claims that may take a running slot, in
   * listing order (a stepped one only when the step moved it to another stage), and the issues whose claim a step removed.
   */
  async #stepSlotFree(listed: Claim[]): Promise<{ startable: Claim[]; removed: Set<number>; stepped: Set<number> }> {
    const d = this.#deps;
    const startable: Claim[] = [];
    const removed = new Set<number>();
    const steppedIssues = new Set<number>();
    let stepped = false;
    for (const listedClaim of listed) {
      if (!slotFreeStage(listedClaim)) {
        startable.push(listedClaim);
        continue;
      }
      this.#advanceRestart();
      if (this.#stopping || this.#restart.draining || d.host!.paused) break;
      const claim = await readClaim(d.paths, listedClaim.issue);
      if (!claim || this.#active.has(claim.issue) || !slotFreeStage(claim) || retryDelayed(claim, d.now()) || !this.#restart.admits(claim)) continue;
      // The stop may have come during the read.
      if (this.#stopping) break;
      d.inhibitor.acquire(`issue ${claim.issue}`);
      stepped = true;
      steppedIssues.add(claim.issue);
      let status: string | null = null;
      await this.#settle(claim, step(d, claim).then((r) => { status = r.status; }));
      const after = await readClaim(d.paths, claim.issue);
      // Spec 370 AC-2: the result is published before any further await, so a drive reaching its runner gate sees the opportunity.
      if (!after) { removed.add(claim.issue); this.#priority.reconcile(await listClaims(d.paths)); }
      else if (this.#priority.isStopper(after.issue)) {
        if (!ENDED.includes(after.state.stage) && !slotFreeStage(after) && !retryDelayed(after, d.now()) && !postponed(after, d.now())) this.#priority.markReady(after.issue);
        else if (ENDED.includes(after.state.stage)) this.#priority.reconcile(await listClaims(d.paths));
      }
      if (after && status !== null && !slotFreeStage(after) && !retryDelayed(after, d.now()) && !postponed(after, d.now())) {
        // Spec 345 AC-8: a drain that fences the chain's next step hands it off, as at a drive's stage boundary.
        this.#advanceRestart();
        if (status === "continue" && !this.#stopping && !this.#restart.admits(after)) d.serviceLog.write({ kind: "restart-handoff", issue: after.issue, stage: after.state.stage, phase: this.#restart.phase });
        startable.push(after);
      }
    }
    if (stepped && this.active === 0) d.inhibitor.release();
    return { startable, removed, stepped: steppedIssues };
  }

  /**
   * Spec 482 AC-3: a stacked claim that got no driver step in this tick (one that waits for a running slot or for a
   * postponement to pass, or sits in a transient outage) is checked here, and a broken stack is undone. A claim whose drive is
   * in flight is checked by the drive; a claim not stacked costs nothing.
   */
  async #checkStacks(listed: Claim[], stepped: Set<number>): Promise<void> {
    const d = this.#deps;
    for (const l of listed) {
      if (this.#stopping || this.#restart.draining || d.host!.paused) return;
      if (l.pendingActions?.length || !isStacked(l.state) || !stackCheckStage(l.state) || stepped.has(l.issue) || this.#active.has(l.issue)) continue;
      const claim = await readClaim(d.paths, l.issue);
      if (!claim || this.#active.has(claim.issue) || !isStacked(claim.state) || !stackCheckStage(claim.state)) continue;
      if (carriesPending(claim) && ((claim.state.chainFailures?.count ?? 0) >= MAX_CHAIN_FAILURES || claim.outage)) {
        // The driver owns the pending retry and its network/undo work. Continue observing the local stack
        // while it waits, without a failing check moving the retry anchor or repeating a failed remote read.
        try {
          const reason = await stackBrokenReason(d, claim, { localOnly: true });
          d.log({ kind: "stack-check-deferred", issue: claim.issue, reason });
        } catch (e) {
          d.log({ kind: "warn", issue: claim.issue, msg: `local stack check: ${(e as Error).message}` });
        }
        continue;
      }
      // Checking the stack makes no progress on a pending event. Keep its failure count and retry time.
      await this.#settle(claim, (async () => {
        const reason = await stackBrokenReason(d, claim);
        if (reason) await undoStackExclusive(d, claim, reason);
      })(), () => carriesPending(claim));
    }
  }

  /**
   * C7: the consecutive driver errors live in the claim's state and the ledger, so a restart keeps them. `error` null
   * (a drive that returned) resets them. A claim carrying pending work is never expired; it is reported once instead.
   */
  async #countFailure(issue: number, error: string | null, startOutage?: Outage): Promise<void> {
    const d = this.#deps;
    const read = await readClaim(d.paths, issue);
    if (!read) {
      // The chain ended (done, released, paused) in the drive that ended the outage.
      if (startOutage) d.serviceLog.write({ kind: "transient-outage-over", issue, since: startOutage.since, failures: startOutage.count });
      return;
    }
    // AC-6, AC-7: a step that returned, or failed on a genuine error, ends the outage.
    const { outage, ...claim } = read;
    if (outage) d.serviceLog.write({ kind: "transient-outage-over", issue, since: outage.since, failures: outage.count });
    const before = claim.state.chainFailures;
    // Spec 344 AC-4: a drive that returned waiting with its count still set was postponed on a quota limit (a step clears
    // the count on every other transition), so the count is kept.
    if (error === null && (before === null || claim.state.stage === "waiting")) {
      if (outage) await writeClaim(d.paths, claim);
      return;
    }
    const chainFailures = error === null ? null : { count: (before?.count ?? 0) + 1, last: error.slice(0, HISTORY_ENTRY_MAX) };
    const state = { ...claim.state, chainFailures };
    // Persist the failed pending attempt as the retry anchor. Ordinary errors must not refresh liveness.
    const last_activity_at = chainFailures && carriesPending(claim) ? d.now().toISOString() : claim.last_activity_at;
    await writeClaim(d.paths, { ...claim, state, last_activity_at });
    await writeLedger(d.paths, issue, ledgerOf(state));
    if (chainFailures?.count === MAX_CHAIN_FAILURES && carriesPending(claim)) {
      const text = `Issue #${issue}: the scheduler failed ${MAX_CHAIN_FAILURES} times in a row finishing work it must not drop (${pendingWork(claim).what}); it keeps retrying at increasing intervals up to 30 minutes. Last error: ${error}`;
      d.serviceLog.write({ kind: "pending-work-failing", issue, failures: chainFailures.count, error });
      // CM3: a problem the system must be able to resolve: a finding, as well as the notification.
      await appendFindings(d.paths, { issue, stage: stuckStage(claim.state), run_id: "chain-error", timestamp: d.now().toISOString() }, [{
        what: `pending work keeps failing: ${failureCause(chainFailures.last, null)}`, where: `issue #${issue}, ${pendingWork(claim).where}`,
        evidence: chainFailures.last, noticed_how: "scheduler chain error",
      }]);
      await d.notifier.notify({ issue, gate: "chain_error", label: "", text });
    }
  }

  /**
   * Spec 015 AC-5, AC-6, AC-8: a step failed on a transient error. The claim records the outage and the time of the next
   * try, and counts as active for liveness; the chain-failure count is left as it is. The first failure of an outage is
   * logged; one that finds the outage two hours old raises the alarm, once.
   */
  async #countTransient(issue: number, cause: string, error: string, neverStarted: boolean): Promise<void> {
    const d = this.#deps;
    // Spec 100 AC-2: when the host cannot work the scheduler pauses and nothing is recorded: the claim keeps whatever outage it had.
    if (await d.host!.onTransient(cause, error)) return;
    const claim = await readClaim(d.paths, issue);
    if (!claim) return;
    // Spec 505 AC-6: the judgement check's reading, so a suspend before it is in the downtime log first.
    const now = new Date((await d.host!.wakeCheck()) ?? d.now().getTime());
    const prev = claim.outage;
    // Spec 100 AC-8: the outage's age counts running time only.
    const ageMs = outageAgeMs(prev?.since ?? now.toISOString(), now.getTime(), prev ? d.host!.downtimeMs(prev.since, now.getTime()) : 0);
    if (!prev) d.serviceLog.write({ kind: "transient-outage", issue, cause, error });
    const count = (prev?.count ?? 0) + 1;
    const since = prev?.since ?? now.toISOString();
    const alarm = !prev?.alarmed && (cause === DISK_FULL || ageMs >= OUTAGE_ALARM_MS);
    const outage: Outage = {
      since, count, last: error.slice(0, HISTORY_ENTRY_MAX), retry_at: new Date(now.getTime() + outageBackoffS(count) * 1000).toISOString(), alarmed: Boolean(prev?.alarmed) || alarm,
    };
    // Spec 344 AC-7: a run that never started says nothing about the work, so the ceiling does not apply to it.
    if (ageMs >= OUTAGE_CEILING_MS && !neverStarted) {
      // AC-13: past the ceiling the failure counts as genuine, toward MAX_CHAIN_FAILURES and the chain_error release, once
      // enough failures past it show the outage is real and not a laptop that slept through the day.
      const past = { since: prev?.past_ceiling?.since ?? now.toISOString(), failures: (prev?.past_ceiling?.failures ?? 0) + 1 };
      const counts = past.failures >= CEILING_MIN_FAILURES && now.getTime() - Date.parse(past.since) >= CEILING_MIN_SPAN_MS;
      if (!counts) {
        await writeClaim(d.paths, { ...claim, outage: { ...outage, past_ceiling: past }, last_activity_at: now.toISOString() });
        return;
      }
      const first = !prev?.ceiling;
      const last = `${PAST_CEILING}${outage.last}`.slice(0, HISTORY_ENTRY_MAX);
      const chainFailures = { count: (claim.state.chainFailures?.count ?? 0) + 1, last };
      const state = { ...claim.state, chainFailures };
      await writeClaim(d.paths, { ...claim, state, outage: { ...outage, past_ceiling: past, ceiling: true }, last_activity_at: now.toISOString() });
      await writeLedger(d.paths, issue, ledgerOf(state));
      if (!first) return;
      d.serviceLog.write({ kind: "transient-outage-ceiling", issue, since, failures: count, cause });
      await appendFindings(d.paths, { issue, stage: stuckStage(claim.state), run_id: "transient-outage", timestamp: now.toISOString() }, [{
        what: `transient failures outlast the retry ceiling while the host probe passes: ${cause}`, where: `issue #${issue}, stage ${claim.state.stage}`,
        evidence: `${count} transient failures since ${since} (${cause}); counted as genuine from now on; last: ${outage.last}`, noticed_how: "scheduler transient error",
      }]);
      if (carriesPending(claim)) {
        // C7, CM3: a claim carrying work it must not drop is never released; it is reported once, as #countFailure does.
        d.serviceLog.write({ kind: "pending-work-failing", issue, failures: count, error: last });
        await appendFindings(d.paths, { issue, stage: stuckStage(claim.state), run_id: "chain-error", timestamp: now.toISOString() }, [{
          what: `pending work keeps failing: ${failureCause(last, cause)}`, where: `issue #${issue}, ${pendingWork(claim).where}`,
          evidence: last, noticed_how: "scheduler chain error",
        }]);
        await d.notifier.notify({ issue, gate: "chain_error", label: "", text: `Issue #${issue}: a network outage past its 24-hour ceiling keeps the scheduler from finishing work it must not drop (${pendingWork(claim).what}); it keeps retrying. Last error: ${outage.last}` });
      }
      return;
    }
    // What an earlier failure recorded past the ceiling is kept.
    const kept = { ...(prev?.past_ceiling ? { past_ceiling: prev.past_ceiling } : {}), ...(prev?.ceiling ? { ceiling: prev.ceiling } : {}) };
    await writeClaim(d.paths, { ...claim, outage: { ...outage, ...kept }, last_activity_at: now.toISOString() });
    if (!alarm) return;
    const hours = Math.floor(ageMs / 3600_000);
    // Spec 059 AC-4: a full disk does not clear itself, so it alarms on its first failure, under a kind of its own.
    const disk = cause === DISK_FULL;
    // Spec 311 AC-1: a harness that could not authenticate is a login to check, not a network to wait out.
    const auth = cause === HARNESS_AUTH;
    const unstarted = cause === HARNESS_START;
    d.serviceLog.write({ kind: "transient-outage-alarm", issue, since, failures: count, cause });
    await appendFindings(d.paths, { issue, stage: stuckStage(claim.state), run_id: "transient-outage", timestamp: now.toISOString() }, [{
      what: disk ? "disk space blocks the chain" : auth ? "harness login failure blocks the chain" : unstarted ? "a harness that does not start blocks the chain" : "network outage blocks the chain", where: `issue #${issue}, stage ${claim.state.stage}`,
      evidence: `${count} transient failures since ${since} (${cause}); last: ${outage.last}`, noticed_how: "scheduler transient error",
      ...(disk ? { stops_pipeline: true } : {}),
    }]);
    await d.notifier.notify({ issue, gate: "infra", label: "", text: disk
      ? `Issue #${issue}: the host's disk space blocks the chain (${cause}); no run is launched until it is freed, and the scheduler keeps retrying. Last error: ${outage.last}`
      : auth
      ? `Issue #${issue}: the chain has been blocked for ${hours} h; its last run could not authenticate the Claude harness (${cause}). The scheduler's own check did not find that the login has ended, so it is not paused and keeps retrying. To check the login, run \`claude auth status\` on the laptop as the user the scheduler runs as. Last error: ${outage.last}`
      : unstarted
      ? `Issue #${issue}: the chain's runs have not started for ${hours} h (${cause}); the scheduler keeps retrying and counts none of them. Last error: ${outage.last}`
      : `Issue #${issue}: the scheduler has failed on a transient network error for ${hours} h (${cause}); it keeps retrying. Last error: ${outage.last}` });
    await d.emitEvent?.("infra_alarm", { kind: disk ? "disk_full" : auth ? "harness_auth_outage" : unstarted ? "harness_start_outage" : "network_outage", issue, since, failures: count, cause });
  }

  /** C7: the chain's `chain_error` event, written into the claim first so a crash finishes it, then applied by the driver. */
  async #chainError(claim: Claim): Promise<void> {
    const d = this.#deps;
    const error = claim.state.chainFailures?.last ?? "unknown error";
    const pending: Claim = { ...claim, state: { ...claim.state, chainFailures: null }, pendingEvent: { type: "chain_error", error } };
    await writeClaim(d.paths, pending);
    await step(d, pending);
  }

  /** Whether priority still keeps this claim's next launch from starting: its ordering or its headroom reservation. */
  async #stillHeld(claim: Claim, now: Date): Promise<boolean> {
    const d = this.#deps;
    const h = claim.priority_hold;
    if (!h) return false;
    if (h.reason !== "reserved-headroom") return this.#priority.mustHold(claim.issue) !== null;
    const stoppers = this.#priority.stoppersFor(claim.issue);
    if (!this.#priority.known() || !stoppers.length) return false;
    const stage = claim.state.stage === "waiting" && claim.state.resumeStage ? claim.state.resumeStage : claim.state.stage;
    const def = (d.stages as Partial<Record<string, { tier: "strong" | "standard"; harness: "claude" | "pi" | "fake"; model: string }>>)[stage];
    if (!def) return false;
    try {
      const model = claim.state.resumeSession?.model ?? def.model;
      return await headroomHeldNow(d.paths, { what: `issue:${claim.issue}`, stage, tier: def.tier, harness: def.harness, model, priority: { stoppers, stages: d.stages, rescueModel: d.cfg.rescue_model } }, model, await quotaParams(d.parameters), now, claim);
    } catch {
      return true;
    }
  }

  /** Spec 386 AC-1: a limit wait whose outlook is a run (or the window plan's) is due now; an earlier reset moves its time earlier. Never later. */
  async #wakeLimitWaits(d: SchedulerDeps, pausedIssues: Set<number>, errors: string[]): Promise<void> {
    const now = d.now();
    const waits = (await listClaims(d.paths)).filter((c) => c.limit_wait === true && c.state.stage === "waiting" && c.state.postponedUntil !== null
      && Date.parse(c.state.postponedUntil) > now.getTime() && !this.#active.has(c.issue) && !pausedIssues.has(c.issue));
    if (!waits.length) return;
    let book: Awaited<ReturnType<typeof readBook>>;
    try {
      book = await readBook(d.paths);
    } catch (e) {
      errors.push(`quota wake: ${(e as Error).message}`);
      return;
    }
    for (const claim of waits) {
      try {
        const was = claim.state.postponedUntil!;
        const out = await launchOutlook(d, claim, book, now);
        if (!out) continue;
        let until: string, because: "run" | "plan" | "earlier-reset";
        if (out.kind === "run") [until, because] = [now.toISOString(), "run"];
        else if (out.plan) [until, because] = [now.toISOString(), "plan"];
        else if (Date.parse(out.until) < Date.parse(was)) [until, because] = [out.until, "earlier-reset"];
        else continue;
        await writeClaim(d.paths, { ...claim, state: { ...claim.state, postponedUntil: until } });
        d.serviceLog.write({ kind: "quota-wake", issue: claim.issue, stage: claim.state.resumeStage, was, until, because });
      } catch (e) {
        errors.push(`quota wake ${claim.issue}: ${(e as Error).message}`);
      }
    }
  }

  /** Spec 534 AC-1: a standing agent's limit wait follows the book as a claim's does (spec 386). Mutates the states given so the same tick judges them. */
  async #wakeStandingWaits(d: SchedulerDeps, states: { def: StandingDefinition; state: AgentState }[], errors: string[]): Promise<void> {
    const now = d.now();
    const waits = states.filter((s) => s.state.limit_wait === true && s.state.postponed_until !== undefined && Date.parse(s.state.postponed_until) > now.getTime()
      && !s.state.paused && !this.#activeStanding.has(s.def.name));
    if (!waits.length) return;
    let book: Awaited<ReturnType<typeof readBook>>;
    let params: Awaited<ReturnType<typeof quotaParams>>;
    try {
      book = await readBook(d.paths);
      params = await quotaParams(d.parameters!);
    } catch (e) {
      errors.push(`standing quota wake: ${(e as Error).message}`);
      return;
    }
    for (const s of waits) {
      try {
        const was = s.state.postponed_until!;
        const out = standingOutlook(s.def, book, params, now);
        if (!out) continue;
        let until: string, because: "run" | "plan" | "earlier-reset";
        if (out.kind === "run") [until, because] = [now.toISOString(), "run"];
        else if (out.plan) [until, because] = [now.toISOString(), "plan"];
        else if (Date.parse(out.until) < Date.parse(was)) [until, because] = [out.until, "earlier-reset"];
        else continue;
        const stale = new Error("stale");
        let written: AgentState | null = null;
        try {
          await updateAgentState(d.paths, s.def.name, (cur) => {
            if (cur.limit_wait !== true || cur.postponed_until !== was) throw stale;
            written = { ...cur, postponed_until: until };
            return written;
          });
        } catch (e) {
          if (e === stale) continue;
          throw e;
        }
        s.state = written!;
        d.serviceLog.write({ kind: "quota-wake", agent: s.def.name, was, until, because });
      } catch (e) {
        errors.push(`standing quota wake ${s.def.name}: ${(e as Error).message}`);
      }
    }
  }

  async #liveness(claim: Claim, errors: string[]): Promise<boolean> {
    const d = this.#deps;
    const labels = await d.gh.issueLabels(claim.issue).catch((e) => { errors.push(`labels ${claim.issue}: ${(e as Error).message}`); return null; });
    // Spec 345 AC-7: a drain that began during a read drops and expires nothing.
    if (labels === null || this.#restart.restricted) return false;
    if (!labels.includes(CLAIM_LABEL)) {
      d.log({ kind: "stale-claim", issue: claim.issue });
      if (existsSync(claim.worktree)) await savePatchOutput(d.paths, claim.issue, d.now(), undefined, file => writeRecoveryPatch(claim.worktree, "uncommitted", file));
      await removeClaim(d.paths, claim.issue);
      // Spec 096: the drop is a release only when its `issue.claimed` was recorded; a failed lookup counts as open.
      let open = true;
      try { open = claimOpen(d.paths, claim.issue); } catch (e) { errors.push(`stale-claim ${claim.issue}: ${(e as Error).message}`); }
      if (open) await record(d.paths, "issue.released", d.now(), { reason: "stopped" }, { issue: claim.issue });
      return true;
    }
    const ghActivity = await d.gh.issueActivityAt(claim.issue).catch(() => claim.last_activity_at);
    const last = ghActivity > claim.last_activity_at ? ghActivity : claim.last_activity_at;
    // Spec 336: a suspend since the last check is recorded first, and the claim is judged as of that reading.
    const now = new Date(await this.#checkWake("tick", "liveness"));
    // Spec 370 AC-6: time held by the scheduler's own priority policy is no idleness, across a restart too. A hold that
    // protection no longer causes ends now; downtime inside a hold is excluded once (the union of both).
    const lastDate = new Date(last);
    if (claim.priority_hold?.held_since != null && !(await this.#stillHeld(claim, now))) {
      // The interval is kept whole: `heldMs` removes the downtime inside its part after the anchor itself.
      claim = endHold(claim, now);
      await writeClaim(d.paths, claim);
    }
    const downtimeMs = d.host!.downtimeMs(last, now.getTime()) + heldMs(claim, lastDate, now, (from, to) => d.host!.downtimeMs(from.toISOString(), to.getTime()));
    const g = livenessGate(last, claim.run_id !== null, now, d.cfg.liveness_hours, downtimeMs);
    // Spec 023: a waiting claim is not stalled, before or after its reset: each tick starts it or it is queued for a slot, and starting it leaves `waiting`.
    if (g.ok || !expirable(claim) || claim.state.stage === "waiting" || this.#restart.restricted) return false;
    await this.#expire(claim, last, downtimeMs, now);
    return true;
  }

  #laneChecked = false;
  async #refreshToken(): Promise<void> {
    const d = this.#deps;
    await d.refreshToken?.().catch((e) => d.log({ kind: "error", error: `token refresh: ${(e as Error).message}` }));
    if (d.privateLane) await refreshLaneIfReady(d.privateLane).catch((e) => d.log({ kind: "error", error: `lane token refresh: ${(e as Error).message}` }));
  }

  async #expire(claim: Claim, lastActivityAt: string, downtimeMs: number, now: Date): Promise<void> {
    const d = this.#deps;
    // Spec 482 AC-4: a release of a stacked claim leaves its branch on `before`; the undo comes first, the release is applied to the restored claim.
    if (isStacked(claim.state)) claim = await undoStackExclusive(d, claim, "left", { ending: true });
    const { state, actions } = transition(claim.state, { type: "liveness_expired" });
    await recordTransition(d, claim.issue, claim.state, state, "liveness_expired");
    await applyActions(d, { ...claim, state }, actions);
    // Spec 282 AC-3: the release is a log line, not a notification.
    const line = { kind: "liveness-released", issue: claim.issue, stage: claim.state.stage, last_activity_at: lastActivityAt, idle_ms: now.getTime() - Date.parse(lastActivityAt) - downtimeMs, downtime_ms: downtimeMs };
    d.serviceLog.write(line);
    // AC-4: a release that recurs is a finding; a store that cannot be read files nothing.
    try {
      const releases = livenessReleases(d.paths, d.now());
      if (releases.length < 2) return;
      await appendFindings(d.paths, { issue: claim.issue, stage: stuckStage(claim.state), run_id: "liveness", timestamp: d.now().toISOString() }, [{
        what: `claims were released by liveness ${releases.length} times in 7 days`, where: "tools/scheduler/src/service/loop.ts (liveness)",
        evidence: [...releases.map((r) => `${r.at} issue #${r.issue ?? "?"} released from ${r.from}`), JSON.stringify(line)].join("\n"),
        noticed_how: `liveness release of issue #${claim.issue}`,
      }]);
    } catch (e) {
      d.log({ kind: "error", error: `liveness finding: ${(e as Error).message}` });
    }
  }

  /** Step 2 of a tick, for one paused record of an issue not running in this process (AC-13, AC-15, AC-16). True when it resumed the issue into a slot. */
  async #handlePaused(rec: PausedRecord, isOpen: boolean, slotFree: boolean, info: TickInfo): Promise<boolean> {
    return this.#serializeQuestions(()=>this.#handlePausedLocked(rec,isOpen,slotFree,info));
  }
  async #handlePausedLocked(rec:PausedRecord,isOpen:boolean,slotFree:boolean,info:TickInfo):Promise<boolean>{
    const d=this.#deps;
    // A Telegram handler may have answered while this tick was reading GitHub.
    rec=(await listPaused(d.paths)).find(r=>r.issue===rec.issue)??rec;
    if (!isOpen) {
      // Review focus 5: a closed paused issue is dropped, with any claim a crash mid-pause or mid-resume left.
      await removePaused(d.paths, rec.issue);
      await removeClaim(d.paths, rec.issue);
      await record(d.paths, "pause.ended", d.now(), { stage: rec.asking_stage, ...(rec.question_comment_id === null ? {} : { question_comment_id: rec.question_comment_id }), reason: "closed" }, { issue: rec.issue });
      d.serviceLog.write({ kind: "paused-dropped", issue: rec.issue, phase: rec.phase });
      return false;
    }
    if (rec.phase === "pausing") {
      // Review focus 8: a crash mid-pause, completed from the record without a second question comment.
      await completePause(d, rec, d.botLogin);
      return false;
    }
    if (rec.phase === "resuming") {
      if (!slotFree && !this.#capabilityAnswer(rec)) { this.#answerAwaitsSlot = true; return false; }
      if(rec.telegram?.channel==='telegram'&&!rec.telegram.ack_sent){
        const {readFile}=await import('node:fs/promises');
        const offset=JSON.parse(await readFile(d.paths.telegramOffset,'utf8').catch(()=>'{"next_update_id":0}')).next_update_id;
        if(offset<=(rec.telegram.answer_update_id??0))return false;
        await this.telegramAnswers.acknowledge(rec);
      }
      if(this.#capabilityAnswer(rec)){await this.#answerCapability(rec);return false;}
      await this.#resume(rec, info);
      return true;
    }
    if(d.telegram&&rec.telegram&&!rec.telegram.sent&&rec.telegram.send_failures===1)rec=await sendPausedQuestion(d,rec);
    // A crash between the record saying `paused` and the claim's removal.
    await removeClaim(d.paths, rec.issue);
    const decision = pausedDecision(rec, await d.gh.listComments(rec.issue), d.cfg.maintainer, d.now());
    if (decision.kind === "resume") {
      const resuming: PausedRecord = { ...rec, phase: "resuming", answer: decision.answer, reply_comment_id: decision.replyId,telegram:rec.telegram?{...rec.telegram,channel:'issue'}:null };
      await writePaused(d.paths, resuming);
      if(this.#capabilityAnswer(rec)){await this.#answerCapability(resuming);return false;}
      if(!slotFree){this.#answerAwaitsSlot=true;return false;}
      await this.#resume(resuming, info);
      return true;
    }
    if (decision.kind === "remind") {
      // C15: the mark is written first, so a crash costs the reminder rather than sending a second one (AC-16).
      await writePaused(d.paths, { ...rec, reminded: true });
      const text = `@${d.cfg.maintainer} Still waiting on your answer: ${rec.question.question}`;
      if(d.telegram&&rec.telegram?.message_id){
        const id=await d.telegram.sendReply(reminderText(rec),rec.telegram.message_id,questionMessage({number:rec.issue,title:''},rec,'').reply_markup);
        rec={...rec,reminded:true,telegram:{...rec.telegram,reminder_message_id:id,thread_message_ids:[...rec.telegram.thread_message_ids,id]}};await writePaused(d.paths,rec);
      }else await d.gh.comment(rec.issue, neutraliseMarkers(text));
      await d.notifier.notify({ issue: rec.issue, gate: "question-reminder", label: NEEDS_DECISION_LABEL, text });
      await appendQuestionLog(d.paths, { issue: rec.issue, at: d.now().toISOString(), event: "reminded", asking_stage: rec.asking_stage,channel:rec.telegram?.message_id?'telegram':'issue',...(rec.telegram?.reminder_message_id?{telegram_message_id:rec.telegram.reminder_message_id}:{}), ...(rec.question_comment_id === null ? {} : { question_comment_id: rec.question_comment_id }) }, rec.question.question);
    }
    return false;
  }

  /** Open bot issues raised by the findings filer for a missing App permission (spec 014 AC-8), refreshed each tick. */
  #capabilityIssues = new Set<number>();
  /** Spec 555 AC-10: the open capability issues of a refused publication, a subset of `#capabilityIssues`. */
  #publishCapabilityIssues = new Set<number>();
  /**
   * Spec 303 AC-1: the closing path is only for the question a capability issue's first stage asks before the chain has
   * produced anything: an unmarked capability question from the spec stage with no pull request and no answer not yet
   * merged. Any other answer resumes the chain. `state.specProblem` is not read: every capability issue has one from
   * its first claim.
   * Spec 493 AC-2: the chain has produced nothing only while no spec or design pull request of the issue has merged
   * (`state.prMerged`). `state.specMode` is not read either: a spec-present failure after a merge runs in `write`, and a
   * returned question puts any run in `decide`.
   */
  #capabilityAnswer(rec: PausedRecord): boolean {
    const { pr, parkedPr, pendingAnswer } = rec.state;
    return this.#capabilityIssues.has(rec.issue) && rec.question.kind === "capability" && rec.question.protected_change !== true
      && rec.asking_stage === "spec" && !pr && !parkedPr && !pendingAnswer && rec.state.prMerged !== true;
  }

  /**
   * Spec 014 AC-8: the answer to a capability-hold issue's question is the maintainer's action itself, and the issue
   * needs no spec or code. The answer is logged as any answer is, the findings filer is woken to retry the held
   * findings, and the issue is closed instead of resuming the chain.
   */
  async #answerCapability(rec: PausedRecord): Promise<void> {
    const d = this.#deps;
    if (rec.question_comment_id === null || rec.answer === null || rec.reply_comment_id === null) throw new Error("resuming record without its question or reply");
    const questionId = rec.question_comment_id;
    const acted = await applyRequestAnswer(d, rec, rec.answer);
    if (!(await answeredEntry(d.paths, questionId))) {
      await appendQuestionLog(d.paths, {
        issue: rec.issue, at: d.now().toISOString(), event: "answered", asking_stage: rec.asking_stage,
        question_comment_id: questionId, reply_comment_id: rec.reply_comment_id, answer: acted.answer, question: rec.question,channel:rec.telegram?.channel??'issue',
        ...(rec.question.request ? { request: rec.question.request } : {}), ...(acted.outcome ? { outcome: acted.outcome } : {}),
      });
    }
    // The closing comment carries a marker, so a close that failed after commenting does not comment again.
    if (!hasCapabilityClosedComment(await d.gh.listComments(rec.issue), d.botLogin))
      await d.gh.comment(rec.issue, this.#publishCapabilityIssues.has(rec.issue)
        ? `Answered: the scheduler closes this capability issue and publishes the advisories that wait for it at its next follow run. If publishing still fails, a new issue is filed.\n\n${CAPABILITY_CLOSED_MARKER}`
        : `Answered: the scheduler closes this capability issue and retries the held security findings now. If the advisory still fails, they are held again under a new issue.\n\n${CAPABILITY_CLOSED_MARKER}`);
    await d.gh.closeIssue(rec.issue, "");
    await d.gh.removeLabel(rec.issue, NEEDS_DECISION_LABEL);
    // Emitted once the issue is closed, so the filer woken by capability_answered sees it closed and releases the held refs.
    await d.emitEvent?.('maintainer_reply',{issue:rec.issue,question_id:questionId});
    await d.emitEvent?.('capability_answered',{issue:rec.issue,question_id:questionId});
    if (rec.telegram) await this.telegramAnswers.archive(rec);
    await removeClaim(d.paths, rec.issue);
    await removePaused(d.paths, rec.issue);
    await record(d.paths, "pause.ended", d.now(), { stage: rec.asking_stage, question_comment_id: questionId, reason: "answered" }, { issue: rec.issue });
    d.serviceLog.write({ kind: "capability-answered", issue: rec.issue, question_id: questionId });
  }

  /**
   * AC-15 from the record marked `resuming`; each step is guarded, so a resume a crash interrupted is finished here
   * with one claim and one `answered` line. The chain's first step applies the `answered` event.
   */
  async #resume(rec: PausedRecord, info: TickInfo): Promise<void> {
    const d = this.#deps;
    if (rec.question_comment_id === null || rec.answer === null || rec.reply_comment_id === null) throw new Error("resuming record without its question or reply");
    const questionId = rec.question_comment_id;
    // Spec 099 AC-5: the scheduler acts on a request's answer first; the stage receives the transformed text.
    const acted = await applyRequestAnswer(d, rec, rec.answer);
    const answerForStage = acted.answer;
    if (!(await answeredEntry(d.paths, questionId))) {
      // C8: the question text goes with the answer, for the review input of AC-10.
      await appendQuestionLog(d.paths, {
        issue: rec.issue, at: d.now().toISOString(), event: "answered", asking_stage: rec.asking_stage,
        question_comment_id: questionId, reply_comment_id: rec.reply_comment_id, answer: answerForStage, question: rec.question,channel:rec.telegram?.channel??'issue',
        ...(rec.question.request ? { request: rec.question.request } : {}), ...(acted.outcome ? { outcome: acted.outcome } : {}),
      });
    }
    let claim = await readClaim(d.paths, rec.issue);
    if (!claim) {
      const wt = await ensureWorktree(d.repoDir, d.paths.worktrees, rec.issue);
      claim = {
        issue: rec.issue, state:{...rec.state,resumeSession:d.telegram?rec.session??null:null}, worktree: rec.session?.worktree??wt.path,
        telegram_thread:rec.telegram??null,
        started_at: d.now().toISOString(), last_activity_at: d.now().toISOString(), run_id: null,
        pendingEvent: { type: "answered", answer: answerForStage, questionId },
      };
      await d.emitEvent?.('maintainer_reply',{issue:rec.issue,question_id:questionId});
      await writeClaim(d.paths, claim);
    }
    // Spec 370 AC-1: a restored labelled claim activates priority as soon as it is on disk, before any step that can fail.
    this.#priority.claimWritten(claim, this.#priority.isLabelled(rec.issue));
    await d.gh.addLabels(rec.issue, [CLAIM_LABEL]);
    await d.gh.removeLabel(rec.issue, NEEDS_DECISION_LABEL);
    await this.telegramAnswers.archive(rec);
    await removePaused(d.paths, rec.issue);
    await record(d.paths, "pause.ended", d.now(), { stage: rec.asking_stage, question_comment_id: questionId, reason: "answered" }, { issue: rec.issue });
    await record(d.paths, "issue.claimed", d.now(), {}, { issue: rec.issue });
    info.claimed.push(rec.issue);
    this.#start(claim);
  }

  /**
   * Spec 060 AC-7 as amended by spec 229 AC-3, AC-4: every tick tests a record's condition on origin/main, slot or none, and
   * records `block.ended` and writes `ended` when it first holds. A record that has ended becomes a claim again, with an
   * `unblocked` event for the chain's first step, when a slot is free (a blocked chain holds none).
   */
  async #handleBlocked(slots: number, open: Set<number> | null, removed: Set<number>, info: TickInfo, only: "stoppers" | "others" | "all" = "all"): Promise<void> {
    const d = this.#deps;
    for (const rec of await listBlocked(d.paths)) {
      // Spec 370 AC-2: a stopper's unblocked continuation is served before ordinary work, so it is taken in its own pass.
      if (only !== "all" && this.#priority.isLabelled(rec.issue) !== (only === "stoppers")) continue;
      // Spec 346: a chain a step of this tick blocked waits for a later tick.
      if (this.#active.has(rec.issue) || removed.has(rec.issue) || this.#stopping || this.#restart.draining) continue;
      try {
        const existing = await readClaim(d.paths, rec.issue);
        // A crash between the resume's claim write and the record's removal: the resume is complete.
        if (existing?.pendingEvent?.type === "unblocked") {
          await removeBlocked(d.paths, rec.issue);
          continue;
        }
        if (open && !open.has(rec.issue)) {
          await removeBlocked(d.paths, rec.issue);
          if (existing) await removeClaim(d.paths, rec.issue);
          d.serviceLog.write({ kind: "blocked-dropped", issue: rec.issue });
          continue;
        }
        // Spec 229 AC-3: the condition is tested on every tick, slot or none; the end is recorded when it first holds.
        let cur = rec;
        if (!rec.ended) {
          // Spec 390 AC-4: a wait on issues is tested with the tick's listing; a failed listing tests nothing.
          if (rec.condition.kind === "issues" && !open) continue;
          const head = execFileSync("git", ["rev-parse", "origin/main"], { cwd: d.repoDir, encoding: "utf8" }).trim();
          const { holds, rec: next, by, abandoned } = await this.#blockHolds(rec, head, open);
          if (next !== rec) await writeBlocked(d.paths, next);
          if (!holds) continue;
          // The event first: a crash between the two records a second block.ended on the next tick, never none.
          await record(d.paths, "block.ended", d.now(), { kind: rec.condition.kind, main_sha: head, ...(by ? { by } : {}), ...(abandoned ? { abandoned } : {}) }, { issue: rec.issue });
          cur = { ...next, ended: { at: d.now().toISOString(), main_sha: head, ...(by ? { by } : {}), ...(abandoned ? { abandoned } : {}) } };
          await writeBlocked(d.paths, cur);
          d.serviceLog.write({ kind: "block-ended", issue: rec.issue, condition: rec.condition, main_sha: head, ...(by ? { by } : {}), ...(abandoned ? { abandoned } : {}) });
        }
        // Spec 229 AC-4: the claim follows when a slot is free.
        const heldNow = new Set([...(await listClaims(d.paths)).map((c) => c.issue), ...this.#active.keys()]).size + this.#activeStanding.size;
        this.#advanceRestart();
        if (heldNow >= slots || this.#restart.draining || this.#priority.mustHold(rec.issue) !== null) continue;
        const head = execFileSync("git", ["rev-parse", "origin/main"], { cwd: d.repoDir, encoding: "utf8" }).trim();
        const by = cur.ended?.by;
        const abandonedNow = cur.ended?.abandoned;
        const now = d.now().toISOString();
        const claim: Claim = {
          issue: rec.issue, state: rec.state, worktree: rec.worktree, started_at: now, last_activity_at: now, run_id: null,
          pendingEvent: { type: "unblocked", main_sha: head, ...(by ? { by } : {}), ...(abandonedNow ? { abandoned: abandonedNow } : {}) },
        };
        await writeClaim(d.paths, claim);
        this.#priority.claimWritten(claim, this.#priority.isLabelled(rec.issue));
        await removeBlocked(d.paths, rec.issue);
        d.serviceLog.write({ kind: "unblocked", issue: rec.issue, condition: rec.condition, main_sha: head, ended_at: cur.ended?.at ?? null, ...(by ? { by } : {}), ...(abandonedNow ? { abandoned: abandonedNow } : {}) });
        await record(d.paths, "issue.claimed", d.now(), {}, { issue: rec.issue });
        info.claimed.push(rec.issue);
        this.#start(claim);
      } catch (e) {
        info.errors.push(`blocked ${rec.issue}: ${(e as Error).message}`);
      }
    }
  }

  /** Spec 060 AC-7: whether main changed, since the block, a file equal to or under one of the condition's paths. */
  #pathsChanged(issue: number, c: Extract<BlockCondition, { kind: "paths" }>, head: string): boolean {
    const d = this.#deps;
    if (head === c.main_sha) return false;
    if (!c.main_sha) return true;
    let changed: string[];
    try {
      changed = execFileSync("git", ["diff", "--name-only", c.main_sha, head], { cwd: d.repoDir, encoding: "utf8" }).split("\n").filter(Boolean);
    } catch (e) {
      // A base the checkout no longer has: the chain verifies again rather than wait for ever.
      d.serviceLog.write({ kind: "blocked-diff-failed", issue, error: (e as Error).message });
      return true;
    }
    return changed.some((f) => c.paths.some((p) => f === p || (p.endsWith("/") && f.startsWith(p))));
  }

  /** Whether a record's condition holds on main's head; the record comes back changed when a read was made. */
  async #blockHolds(rec: BlockedRecord, head: string, open: Set<number> | null): Promise<{ holds: boolean; rec: BlockedRecord; by?: "age" | "abandoned" | "stops_pipeline"; abandoned?: number[] }> {
    const d = this.#deps;
    const c = rec.condition;
    if (c.kind === "issues") {
      if (!open) return { holds: false, rec };
      const abandoned: number[] = [];
      let anyOpen = false;
      for (const n of [...c.issues].sort((a, b) => a - b)) {
        if (open.has(n)) { anyOpen = true; continue; }
        const st = await d.gh.issue(n);
        if (!st) { d.serviceLog.write({ kind: "blocked-issue-unknown", issue: rec.issue, waits_for: n }); continue; }
        if (st.state === "open") anyOpen = true;
        else if (st.labels.includes("abandoned")) abandoned.push(n);
      }
      if (abandoned.length) return { holds: true, rec, by: "abandoned", abandoned };
      return { holds: !anyOpen, rec };
    }
    // Spec 070 AC-6: a board block resumes once the board is back.
    if (c.kind === "board") return { holds: !boardHeld(await readBoard(d.paths)), rec };
    if (c.kind === "paths") {
      if (this.#pathsChanged(rec.issue, c, head)) return { holds: true, rec };
      // Spec 125 AC-2: the board gate's path is a fact it read; a fix's paths are a guess, so that block also ends by age.
      if (c.source === "gate") return { holds: false, rec };
      // Spec 505 AC-7: the judgement check's reading, with the downtime read right after it.
      const at = (await d.host!.wakeCheck()) ?? d.now().getTime();
      // Running time only (spec 100 AC-7); a `since` that is no time gives NaN, and the chain verifies again.
      const age = at - Date.parse(rec.since) - d.host!.downtimeMs(rec.since, at);
      return Number.isNaN(age) || age >= BLOCK_PATHS_MAX_S * 1000 ? { holds: true, rec, by: "age" } : { holds: false, rec };
    }
    // Spec 404 AC-7: the chain of an issue that carries the stops-pipeline label is the work that clears main, so it is released.
    if (rec.state.track === "issue" && open && this.#priority.isLabelled(rec.issue)) return { holds: true, rec, by: "stops_pipeline" };
    const now = d.now();
    // Spec 424 AC-6: a HIL block ends when main moved since the block, or main's latest applicable HIL result no longer fails a shared test.
    if (c.tests && d.cfg.firmware) {
      if (head !== c.main_sha) return { holds: true, rec };
      if (rec.last_check != null && now.getTime() - Date.parse(rec.last_check) < BLOCK_RECHECK_S * 1000) return { holds: false, rec };
      const next = { ...rec, last_check: now.toISOString(), checked_sha: head };
      try {
        const mh = await readMainHil(d.gh, d.cfg.firmware);
        return { holds: !!mh && (mh.passed || (mh.tests.length > 0 && !mh.tests.some((t) => c.tests!.includes(t)))), rec: next };
      } catch (e) {
        d.serviceLog.write({ kind: "main-hil-unknown", issue: rec.issue, error: (e as Error).message });
        return { holds: false, rec: next };
      }
    }
    // Spec 126 AC-3: a head not yet read is read at once; the same head is paced by what the last read found there.
    const interval = rec.check_pending ? BLOCK_PENDING_RECHECK_S : BLOCK_RECHECK_S;
    const due = rec.last_check == null || head !== rec.checked_sha || now.getTime() - Date.parse(rec.last_check) >= interval * 1000;
    if (!due) return { holds: false, rec };
    const summary = await d.gh.checks(head, d.cfg.required_checks);
    await recordChecks(d.paths, now, { sha: head }, summary);
    const run = summary.runs.find((r) => r.name === c.check);
    const failed = summary.failed.some((f) => f.name === c.check);
    const pending = !run || run.status !== "completed";
    return { holds: !failed && !pending, rec: { ...rec, last_check: now.toISOString(), checked_sha: head, check_pending: pending } };
  }

  /** Spec 064 AC-1, spec 503: the one entry to `sweepVolumes`; starts a step now, which the caller has checked nothing else runs. */
  #startSweepStep(ownTick: boolean): Promise<void> {
    const d = this.#deps;
    const seq = ++this.#sweepSeq;
    this.#sweepStartedAt = d.now().getTime();
    const run = Promise.resolve()
      .then(() => sweepVolumes({ paths: d.paths, repoDir: d.repoDir, agentsDir: d.agentsDir, now: d.now, gh: d.gh, parameters: d.parameters, freeSpace: d.freeSpace, log: (rec) => d.serviceLog.write(rec), notifier: d.notifier, emitEvent: d.emitEvent, memory: this.#sweepMemory, buildSpace: d.buildSpace, outside: d.outside, activeIssues: () => [...this.#active.keys()] }))
      .catch((e) => {
        const message = (e as Error).message;
        this.#sweepFailures.push({ seq, message });
        if (!ownTick) d.serviceLog.write({ kind: "error", error: `sweep: ${message}` });
      })
      .finally(() => {
        this.#sweepRunning = null;
        const next = this.#sweepQueued;
        this.#sweepQueued = null;
        next?.start();
      });
    this.#sweepRunning = run;
    return run;
  }

  /** Spec 503 AC-3: asks for a step that waits for the running one; at most one is queued and later requests join it. */
  #requestSweepStep(): Promise<void> {
    if (!this.#sweepRunning) return this.#startSweepStep(false);
    if (!this.#sweepQueued) {
      let start!: () => void;
      const promise = new Promise<void>((resolve) => { start = () => { void this.#startSweepStep(false).then(resolve); }; });
      this.#sweepQueued = { promise, start };
    }
    return this.#sweepQueued.promise;
  }

  /** Spec 503 AC-4: resolves once no sweep step runs or is queued. */
  async sweepIdle(): Promise<void> {
    while (this.#sweepRunning || this.#sweepQueued) await (this.#sweepQueued?.promise ?? this.#sweepRunning);
  }

  /** Spec 503 AC-2: a pause with cause ENOSPC starts the sweep step at once. */
  #onHostPaused(cause: string): void {
    const d = this.#deps;
    if (cause !== "ENOSPC" || this.#stopping || heldOrUnknown(d.paths)) return;
    d.serviceLog.write({ kind: "disk-sweep-triggered", trigger: "host-paused", cause });
    void this.#requestSweepStep();
  }

  /** Spec 503 AC-1: reads the checked volumes and starts the sweep step when one is under a sweep floor; never throws. */
  async watchSpace(): Promise<void> {
    const d = this.#deps;
    const skip = (): boolean => {
      if (this.#stopping || this.#sweepRunning || this.#sweepQueued || heldOrUnknown(d.paths)) return true;
      const age = this.#sweepStartedAt === null ? null : d.now().getTime() - this.#sweepStartedAt;
      return age !== null && age >= 0 && age < SPACE_WATCH_MS;
    };
    if (skip()) return;
    let low: { path: string; free: FreeSpace } | null = null;
    for (const path of checkedVolumes(d.paths)) {
      try {
        const free = await (d.freeSpace ?? statfsFreeSpace)(path);
        if (underSweepFloor(free)) { low = { path, free }; break; }
      } catch { /* an unreadable volume is logged by the tick's sweep step */ }
    }
    if (!low || skip()) return;
    d.serviceLog.write({ kind: "disk-sweep-triggered", trigger: "watch", path: low.path, free_bytes: low.free.bytes, free_inodes: low.free.inodes });
    await this.#startSweepStep(false);
  }

  /** Spec 064 AC-1, AC-2, spec 503 AC-3: the tick's sweep step; a step started since the tick began serves it; a failure never stops the tick. */
  async #sweep(info: TickInfo): Promise<void> {
    const entry = this.#tickSweepSeq;
    for (;;) {
      if (this.#sweepSeq > entry) { await this.sweepIdle(); break; }
      if (this.#sweepRunning) { await this.#sweepRunning; continue; }
      await this.#startSweepStep(true);
      break;
    }
    for (const f of this.#sweepFailures) if (f.seq > entry) info.errors.push(`sweep: ${f.message}`);
  }

  /** Spec 102 AC-3: once per tick, send the notices the chat could not take; a failure is logged, never the tick's. */
  async #flushNotices(): Promise<void> {
    try {
      await this.#deps.notifier.flush?.();
    } catch (e) {
      this.#deps.serviceLog.write({ kind: "error", error: `notify flush: ${(e as Error).message}` });
    }
  }

  /** Spec 100 AC-3: what a paused tick does: the notice if due, the usage prune and the volume sweep; nothing else. */
  async #pausedTick(info: TickInfo, steps: TickSteps, flushed = false): Promise<TickInfo> {
    const d = this.#deps;
    steps.enter("host-paused");
    await d.host!.noticeIfDue().catch((e) => info.errors.push(`host notice: ${(e as Error).message}`));
    if (!flushed) await this.#flushNotices();
    await pruneUsage(d.paths, d.now()).catch((e) => info.errors.push(`prune: ${(e as Error).message}`));
    await this.#sweep(info);
    return info;
  }

  /** Spec 435 AC-3: sends the notification of a file whose episode has none sent yet, once per tick. */
  async #notifyUnreadable(file: string, kind: StateFileKind, message: string, agent?: string): Promise<void> {
    const d = this.#deps;
    if (!this.#unreadable.due(file)) return;
    try {
      await d.notifier.notify(stateFileNotification(d.paths.root, kind, file, message, agent));
      this.#unreadable.markSent(file);
    } catch (e) {
      if (this.#unreadable.markFailed(file)) d.serviceLog.write({ kind: "error", error: `notify state file: ${(e as Error).message}` });
    }
  }

  /** Spec 435 AC-3: the end of a file's episode clears its label when its notice was sent. */
  async #endUnreadable(file: string): Promise<void> {
    const d = this.#deps;
    const { sent } = this.#unreadable.end(file);
    if (!sent) return;
    try {
      await d.notifier.clear?.({ issue: 0, gate: "infra", label: stateFileLabel(d.paths.root, file) });
    } catch (e) {
      d.serviceLog.write({ kind: "error", error: `clear state file: ${(e as Error).message}` });
    }
  }

  /** Spec 178 AC-3, spec 435 AC-1: one record per episode, and a notification until one is sent. */
  async #reportUnreadable(found: [string, StateFileError][]): Promise<void> {
    const d = this.#deps;
    for (const [agent, { file, message }] of found) {
      if (this.#unreadable.observe(file, message)) d.serviceLog.write({ kind: "state-file-unreadable", file, error: message, agent });
      await this.#notifyUnreadable(file, d.registry?.[agent] ? "registered-agent" : "unregistered-agent", message, agent);
    }
  }

  /** Spec 435 AC-2: reads the AWS ledger and cost record before awsTick and reports an unreadable one. */
  async #readAwsFiles(): Promise<void> {
    const d = this.#deps;
    const files: [string, StateFileKind, () => Promise<unknown>][] = [
      [d.paths.awsLedger, "aws-ledger", () => readAwsLedger(d.paths)],
      [d.paths.awsCost, "aws-cost", () => readAwsCost(d.paths)],
    ];
    for (const [file, kind, read] of files) {
      try {
        await read();
      } catch (e) {
        if (!(e instanceof StateFileError)) throw e;
        if (this.#unreadable.observe(file, e.message)) d.serviceLog.write({ kind: "state-file-unreadable", file, error: e.message });
        await this.#notifyUnreadable(file, kind, e.message);
        continue;
      }
      await this.#endUnreadable(file);
    }
  }

  /** Spec 178 AC-2: creates and prunes the agent states past any unreadable file; a repaired file ends its episode. */
  async #initializeAgents(): Promise<void> {
    const d = this.#deps;
    const found: [string, StateFileError][] = [];
    await initializeAgents(d.paths, d.registry!, d.parameters!, d.now(), (agent, error) => found.push([agent, error]));
    const files = new Set(found.map(([, e]) => e.file));
    const agentsPrefix = d.paths.agents + sep;
    for (const file of this.#unreadable.files()) if (file.startsWith(agentsPrefix) && !files.has(file)) await this.#endUnreadable(file);
    await this.#reportUnreadable(found);
  }

  async tick(): Promise<TickInfo> {
    // Spec 457 AC-9: a recovery hold stops everything, before any read or write.
    if (heldOrUnknown(this.#deps.paths)) return { eligible: 0, claimed: [], released: [], held: 0, standing: [], errors: ["recovery hold"], restartPending: this.#restart.draining };
    if (this.#ticking) return { eligible: 0, claimed: [], released: [], held: 0, standing: [], errors: ["tick already in progress"], restartPending: this.#restart.draining };
    this.#ticking = true;
    this.#tickSweepSeq = this.#sweepSeq;
    this.#sweepFailures = [];
    this.#unreadable.newTick();
    const d = this.#deps;
    const info: TickInfo = { eligible: 0, claimed: [], released: [], held: 0, standing: [], errors: [], restartPending: this.#restart.draining };
    const steps = new TickSteps(d.monotonic);
    try {
      // Spec 114 AC-2: the host state is read first, then the state volume's room, before anything that writes.
      const host = d.host!;
      await host.beginTick();
      // Spec 100 AC-6: the stopped interval is recorded on the first tick, including one that takes the write-floor return (its saves survive a space failure).
      await host.startupGap(d.cfg.poll_interval_s).catch((e) => d.log({ kind: "error", error: `host downtime: ${(e as Error).message}` }));
      let stateFree: FreeSpace | null = null;
      try {
        stateFree = await (d.freeSpace ?? statfsFreeSpace)(d.paths.root);
      } catch (e) {
        d.serviceLog.write({ kind: "host-space-unknown", path: d.paths.root, error: e instanceof Error ? e.message : String(e) });
      }
      if (stateFree && underWriteFloor(stateFree)) {
        if (!host.paused) await host.pauseFor("ENOSPC", `state volume under the write floor: ${d.paths.root} has ${Math.floor(stateFree.bytes / 2 ** 20)} MiB free and ${stateFree.inodes ?? "unknown"} free inodes (floor ${STATE_WRITE_FLOOR_BYTES / 2 ** 20} MiB, ${STATE_WRITE_FLOOR_INODES} inodes)`);
        return await this.#pausedTick(info, steps);
      }
      const slots = d.parameters ? Number((await d.parameters.read('slots')).value) : d.cfg.slots;
      if(!existsSync(d.paths.eventsBackfilled))await backfillEvents(d.paths,rec=>d.serviceLog.write(rec));
      if(!existsSync(d.paths.costCorrections))await correctResumedCosts(d.paths,rec=>d.serviceLog.write(rec)).catch(e=>d.serviceLog.write({kind:'cost-corrections-failed',error:(e as Error).message}));
      await this.#sample();
      if(d.registry && d.parameters)await this.#initializeAgents();
      // Spec 100 AC-3, AC-4: a paused host waits; the tick that finds the probe passing goes on with its ordinary work.
      if (host.paused && !(await host.probeIfDue())) return await this.#pausedTick(info, steps);
      await refreshOpenAIUsage(d.paths, { mode: 'tick', reader: d.openaiReader, now: d.now, log: r => d.serviceLog.write(r), intervalMs: (await quotaParams(d.parameters)).openaiUsageIntervalMs });
      await this.#flushNotices();
      const token = await readToken(d.paths).catch(() => null);
      if (token && new Date(token.expires_at).getTime() - d.now().getTime() < TOKEN_REFRESH_MARGIN_MS) await this.#refreshToken();
      // Spec 550 AC-4: the lane token has the same margin refresh while the lane is ready.
      if (d.privateLane) await refreshLaneIfReady(d.privateLane).catch((e) => d.log({ kind: "error", error: `lane token refresh: ${(e as Error).message}` }));
      steps.enter("fetch");
      let mainMoved = false;
      let fresh = false;
      let update: FastForward | null = null;
      try {
        await d.fetchOrigin();
        const ff = await d.fastForward();
        fresh = true;
        mainMoved = ff.moved;
        if (ff.moved && schedulerChanged(ff.changedPaths)) update = ff;
      } catch (e) {
        info.errors.push(`freshness: ${(e as Error).message}`);
        // Spec 100 AC-2: a transient freshness failure with a failing host probe pauses the scheduler before any claim is read.
        const cause = transientCause(e);
        if (cause !== null && (await host.onTransient(cause, (e as Error).message))) return await this.#pausedTick(info, steps, true);
      }
      // Spec 345 AC-2, AC-6: the update joins the batch at once, and its urgency is then read; a drain needs no reading.
      if (update) {
        this.#restart.observe(update.after ?? null);
        if (!this.#restart.draining) this.#restart.promote(await classifyUpdate(update.commits, { gh: d.gh, label: d.cfg.labels.stops_pipeline }));
      }
      steps.enter("children");
      // Spec 031 AC-3: the first tick after start and every move of main; a failure waits for the next move, never stops the tick.
      if (fresh && (this.#firstTick || mainMoved)) {
        this.#firstTick = false;
        try {
          if (d.scanChildren) await d.scanChildren();
          else
            await fileDesignChildren({
              gh: d.gh,
              paths: d.paths,
              botLogin: d.botLogin,
              now: d.now,
              log: (rec) => d.serviceLog.write(rec),
              designs: loadDesignTree(d.repoDir),
              ranking: Object.entries(d.cfg.reflection_ranking.agents).map(([agent, a]) => ({ agent, label: a.label, maxOpen: a.max_open })),
              rankRemoved: this.#rankRemoved,
            });
        } catch (e) {
          const error = (e as Error).message;
          info.errors.push(`children scan: ${error}`);
          d.serviceLog.write({ kind: "children-scan-failed", error });
        }
      }
      steps.enter("merges");
      // Spec 253 AC-5: merges made outside a chain, on a new head of origin/main; never stops the tick.
      if (fresh) await watchMerges({
        paths: d.paths, gh: d.gh, now: d.now, botLogin: d.botLogin, log: (rec) => d.serviceLog.write(rec),
        head: () => execFileSync("git", ["rev-parse", "origin/main"], { cwd: d.repoDir, encoding: "utf8" }).trim(),
        classify: async (issue) => { const { cls, work } = await issueMergeClass(d, issue); return { cls, work }; },
        emitEvent: (event, payload) => d.emitEvent?.(event, payload),
      });
      if(d.registry && hasSubscriber(d.registry,'ci_failure_main'))try {
        const sha=execFileSync('git',['rev-parse','origin/main'],{cwd:d.repoDir,encoding:'utf8'}).trim();
        await watchMainChecks(d.gh,d.paths,d.registry,sha,mainWatchedChecks(d.cfg),d.now(),(rec)=>d.serviceLog.write(rec));
      }catch(e){info.errors.push(`main checks: ${(e as Error).message}`);}
      steps.enter("sweep");
      await pruneUsage(d.paths, d.now()).catch((e) => info.errors.push(`prune: ${(e as Error).message}`));
      // Spec 064 AC-1, AC-2: the scheduler's own sweep of the temp and state volumes; a failure never stops the tick.
      await this.#sweep(info);

      steps.enter("credentials");
      // Spec 072 AC-3: at most hourly, the first time on the first tick; a failure is logged and never stops the tick.
      if (d.plainFiles && (this.#plainFilesCheckedAt === null || d.now().getTime() - this.#plainFilesCheckedAt >= 3_600_000)) {
        const first = this.#plainFilesCheckedAt === null;
        this.#plainFilesCheckedAt = d.now().getTime();
        await checkPlainFiles({ ...d.plainFiles, first, statePath: d.paths.plainFilesReminder, notifier: d.notifier, now: d.now, log: (rec) => d.serviceLog.write(rec) })
          .catch((e) => d.serviceLog.write({ kind: "plain-files-check-failed", error: (e as Error).message }));
      }

      // Spec 428 AC-10: the hardware reminders, on the first tick and then at most every ten minutes; the step never throws.
      if (d.cfg.hardware_reminders && d.hardwareReminders && (this.#hardwareRemindersAt === null || d.now().getTime() - this.#hardwareRemindersAt >= REMINDER_INTERVAL_MS)) {
        this.#hardwareRemindersAt = d.now().getTime();
        await hardwareReminders({
          start: d.hardwareReminders.start, node: d.hardwareReminders.node, env: d.hardwareReminders.env, repoDir: d.repoDir, block: d.cfg.hardware_reminders,
          statePath: d.paths.hardwareReminders, notifier: d.notifier, now: d.now, log: (rec) => d.serviceLog.write(rec),
        }).catch((e) => d.serviceLog.write({ kind: "hardware-reminders-failed", reason: "step-error", error: (e as Error).message }));
      }

      // Spec 549 AC-5, AC-8: the daily advisory notice, only when the dependency is supplied; the step never throws.
      if (d.advisoryNotice) {
        await runAdvisoryNotice({ paths: d.paths, gh: d.gh, notifier: d.notifier, now: d.now, log: (rec) => d.serviceLog.write(rec), hourUtc: d.advisoryNotice.hourUtc, botLogin: d.botLogin })
          .catch((e) => d.serviceLog.write({ kind: "advisory-notice-failed", error: (e as Error).message }));
      }

      // Spec 555 AC-9: the advisory follow step after the notice, only when supplied; it never throws.
      if (d.advisoryFollow) {
        await runAdvisoryFollow({
          paths: d.paths, gh: d.gh, notifier: d.notifier, now: d.now, log: (rec) => d.serviceLog.write(rec), botLogin: d.botLogin,
          classes: [...d.cfg.labels.feature_classes, ...d.cfg.labels.debt_classes], ...d.advisoryFollow,
        }).catch((e) => d.serviceLog.write({ kind: "advisory-follow-failed", error: (e as Error).message }));
      }

      // Spec 446 AC-5: the hardware evidence of the console, on the first tick and then at most every ten minutes; the step never throws and gates nothing.
      if (d.cfg.console && d.hardwareConsoleEvidence && (this.#hardwareEvidenceAt === null || d.now().getTime() - this.#hardwareEvidenceAt >= HARDWARE_EVIDENCE_INTERVAL_MS)) {
        this.#hardwareEvidenceAt = d.now().getTime();
        await hardwareConsoleEvidence({
          start: d.hardwareConsoleEvidence.start, node: d.hardwareConsoleEvidence.node, env: d.hardwareConsoleEvidence.env, repoDir: d.repoDir,
          rigHost: d.cfg.hardware?.rig_host === true, block: d.cfg.hardware_reminders, historyPath: d.paths.rigObservations,
          statePath: d.paths.hardwareConsoleEvidence, now: d.now, log: (rec) => d.serviceLog.write(rec),
        }).catch(() => d.serviceLog.write({ kind: "hardware-console-evidence-failed", reason: "spawn-failed" }));
      }

      // Spec 099 AC-3: the credential_expiry producer, at most hourly; reads the index only.
      if (d.credentials && (this.#expiryCheckedAt === null || d.now().getTime() - this.#expiryCheckedAt >= 3_600_000)) {
        this.#expiryCheckedAt = d.now().getTime();
        try {
          for (const payload of await expiryEvents({ ...d.credentials, statePath: d.paths.credentialsExpiryState, now: d.now })) await d.emitEvent?.("credential_expiry", payload);
        } catch (e) {
          info.errors.push(`credential expiry: ${(e as Error).message}`);
        }
      }

      steps.enter("claims");
      if(d.telegram)await this.#serializeQuestions(async()=>this.telegramAnswers.auditLateIssueReplies((await listClaims(d.paths)).map(c=>c.issue))).catch(()=>d.log({kind:'telegram-issue-audit-failed'}));
      // Step 2 owns the claims of paused issues (a crash mid-pause or mid-resume); a claim carrying pending work is the driver's.
      const pausedIssues = new Set((await listPaused(d.paths)).map((r) => r.issue));
      // Spec 060 AC-4: a crash between the blocked record and the claim's removal leaves a claim the record supersedes (a claim carrying `unblocked` is the resume's).
      for (const rec of await listBlocked(d.paths)) {
        const claim = await readClaim(d.paths, rec.issue);
        if (claim && !this.#active.has(rec.issue) && claim.pendingEvent?.type !== "unblocked") await removeClaim(d.paths, rec.issue);
      }
      // Spec 104 AC-3, spec 345 AC-7: in either drain a claim may be held back from resuming, so none is judged stalled;
      // the next process counts the interval as downtime (spec 104 AC-2). Batching restricts nothing.
      this.#advanceRestart();
      await this.#restartMark;
      // Spec 386 AC-1: a claim waiting on a limit is judged against the book as it stands now, before the claims are listed.
      if (!this.#stopping && !this.#restart.draining && !d.host!.paused) await this.#wakeLimitWaits(d, pausedIssues, info.errors);
      // Spec 370 AC-1, AC-7: the issue labels are refreshed on every tick that can grant a launch (the serving drain and full
      // held capacity included): one shared listing, before the liveness pass and the grants.
      let issues: Awaited<ReturnType<typeof d.gh.listOpenIssues>> | null = null;
      let listed = false;
      const openIssues = async () => {
        if (listed) return issues;
        listed = true;
        const caller = steps.enter("listing");
        try {
          issues = await d.gh.listOpenIssues();
          if (d.console) d.console.view.issues = new Map(issues.map((i) => [i.number, { title: i.title, class: i.labels.find((l) => l.startsWith("class:"))?.slice(6) ?? "" }]));
        } catch (e) {
          info.errors.push((e as Error).message);
        } finally {
          steps.enter(caller);
        }
        return issues;
      };

      if (!this.#stopping && !this.#restart.draining && !d.host!.paused) {
        const open = await openIssues();
        const live = await listClaims(d.paths);
        this.#priority.observe(open
          ? { ok: true, labelled: new Set(open.filter((i) => i.labels.includes(d.cfg.labels.stops_pipeline)).map((i) => i.number)) }
          : { ok: false, error: info.errors.at(-1) ?? "issue listing failed" }, live);
        // Spec 370 AC-2: the readiness of each stopper's next launch, from its claim; a running drive manages its own.
        for (const c of live) {
          if (!this.#priority.isStopper(c.issue) || this.#active.has(c.issue)) continue;
          const idle = slotFreeStage(c) || postponed(c, d.now()) || retryDelayed(c, d.now()) || !this.#restart.admits(c);
          if (idle) this.#priority.markNotReady(c.issue); else this.#priority.markReady(c.issue);
        }
      }
      for (const claim of await listClaims(d.paths)) {
        if (this.#restart.restricted) break;
        if (this.#active.has(claim.issue) || pausedIssues.has(claim.issue) || carriesPending(claim)) continue;
        try {
          if (await this.#liveness(claim, info.errors)) info.released.push(claim.issue);
        } catch (e) {
          // Retained work must not be dispatched through another path in this tick. Other claims can proceed.
          pausedIssues.add(claim.issue);
          info.errors.push(`liveness ${claim.issue}: ${(e as Error).message}`);
        }
      }
      // The full drain stops resuming and claiming, like a stop, so the restart is not held up by new chains; active
      // chains stop at their next stage boundary (spec 170, spec 345 AC-5).
      this.#advanceRestart();
      if (this.#stopping || this.#restart.draining) return info;
      this.#answerAwaitsSlot = false;

      // Claims a step may run on, in listing order; chain errors are handed out first, whatever the slots.
      const listedClaims: Claim[] = [];
      // A claim carrying an answered event is a resume a crash interrupted after the paused record went (spec 016 AC-1).
      const answeredClaims: Claim[] = [];
      for (const claim of await listClaims(d.paths)) {
        if (this.#active.has(claim.issue) || pausedIssues.has(claim.issue)) continue;
        const failures = claim.state.chainFailures?.count ?? 0;
        if (failures >= MAX_CHAIN_FAILURES && expirable(claim)) {
          d.serviceLog.write({ kind: "chain-error", issue: claim.issue, failures, error: claim.state.chainFailures?.last });
          try {
            await this.#chainError(claim);
          } catch (e) {
            // The claim holds the event now; the driver applies it on a later tick.
            info.errors.push(`chain error ${claim.issue}: ${(e as Error).message}`);
          }
          info.released.push(claim.issue);
          continue;
        }
        // Do not dispatch a delayed retry, including a slot-free step or an answered event.
        if (retryDelayed(claim, d.now())) continue;
        // Spec 345 AC-4: a claim the serving drain holds back takes no running slot from the ones behind it.
        if (!this.#restart.admits(claim)) continue;
        if (!postponed(claim, d.now())) (claim.pendingEvent?.type === "answered" ? answeredClaims : listedClaims).push(claim);
      }

      // Spec 346: the verify and merge claims take their step here, before any running slot is granted.
      const { startable: startable0, removed, stepped: steppedClaims } = await this.#stepSlotFree(listedClaims);
      let startable = startable0;
      await this.#checkStacks((await listClaims(d.paths)).filter((c) => !pausedIssues.has(c.issue)), steppedClaims);
      // An undone claim is in another stage now; the ones still waiting for a slot are read again.
      if (startable.some((c) => isStacked(c.state))) startable = (await Promise.all(startable.map((c) => readClaim(d.paths, c.issue)))).filter((c): c is Claim => !!c && !removed.has(c.issue));
      // A stop or a host pause that came during a step grants nothing more.
      if (this.#stopping || d.host!.paused) return info;

      // Spec 439 AC-6: the chain that holds the next merge is tried first among the claims on disk for a running slot.
      // The stopper launches and answered resumes below stay ahead of it.
      if (startable.length > 1) {
        const all = await listClaims(d.paths).catch(() => [] as Claim[]);
        // Spec 486 AC-10: then the stacked claims of the train, in train order, then the others in today's order.
        const train = mergeTrain(all, d.now(), (from, to) => d.host!.downtimeMs(from, to)).map((c) => c.issue);
        const rank = (c: Claim): number => { const i = train.indexOf(c.issue); return i < 0 ? train.length : i; };
        const ordered = startable.map((c, i) => ({ c, i })).sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i).map((x) => x.c);
        startable.splice(0, startable.length, ...ordered);
      }

      const heldRecs: HeldRecord[] = [];
      // Spec 370 AC-2: a ready stopper launch is served first, in stopper order, before answered resumes, unblocked
      // continuations, standing runs and every other claim; it consumes no turn.
      for (const issue of this.#priority.stoppers()) {
        if (this.active >= slots || this.#stopping) break;
        const at = startable.findIndex((c) => c.issue === issue);
        const answeredAt = answeredClaims.findIndex((c) => c.issue === issue);
        const mine = at >= 0 ? startable.splice(at, 1)[0] : answeredAt >= 0 ? answeredClaims.splice(answeredAt, 1)[0] : null;
        if (!mine || this.#priority.mustHold(issue) !== null) continue;
        this.#advanceRestart();
        if (this.#restart.admits(mine)) this.#start(mine);
      }

      steps.enter("paused");
      // Spec 016 AC-1 to AC-3 (spec 006 AC-15): an answered question takes a free running slot before anything else.
      // Spec 370 AC-2: answered and unblocked stoppers (the priority group) come before ordinary answered work.
      const paused = await listPaused(d.paths);
      const pausedOpen = paused.length ? await openIssues() : null;
      const pausedPass = async (labelled: boolean): Promise<void> => {
        if (!paused.length || !pausedOpen) return;
        const open = new Set(issues!.map((i) => i.number));
        this.#publishCapabilityIssues = new Set(issues!.filter((i) => isPublishCapabilityIssue(i, d.botLogin)).map((i) => i.number));
        this.#capabilityIssues = new Set([...issues!.filter((i) => isCapabilityIssue(i, d.botLogin)).map((i) => i.number), ...this.#publishCapabilityIssues]);
        for (const rec of paused.filter((r) => this.#priority.isLabelled(r.issue) === labelled)) {
          if (this.#active.has(rec.issue) || this.#stopping || this.#restart.draining) continue;
          try {
            await this.#handlePaused(rec, open.has(rec.issue), this.active < slots && this.#priority.mustHold(rec.issue) === null, info);
          } catch (e) {
            info.errors.push(`paused ${rec.issue}: ${(e as Error).message}`);
          }
        }
      };
      await pausedPass(true);

      // Spec 370 AC-2: an unblocked stopper continuation comes before ordinary answered resumes.
      if (fresh && (await listBlocked(d.paths)).length) {
        const open = await openIssues();
        await this.#handleBlocked(slots, open ? new Set(open.map((i) => i.number)) : null, removed, info, "stoppers");
      }
      await pausedPass(false);

      steps.enter("claim");
      // Like an answered paused issue, outside the turns below.
      for (const claim of answeredClaims) {
        const why = this.#priority.mustHold(claim.issue);
        if (this.active < slots && !this.#stopping && why === null) this.#start(claim);
        else { this.#answerAwaitsSlot = true; if (why !== null && why !== "event-agent" && why !== "reserved-headroom") await this.#noteHeld(claim, why, heldRecs); }
      }

      steps.enter("blocked");
      // Spec 060 AC-7: after answered resumes, before standing agents and new claims.
      if (fresh && (await listBlocked(d.paths)).length) {
        const open = await openIssues();
        await this.#handleBlocked(slots, open ? new Set(open.map((i) => i.number)) : null, removed, info, "others");
      }

      steps.enter("claims");
      // Spec 009: every claim on disk of an issue not paused holds a slot against new claims, and so does a chain
      // still running in this process after a pause removed its claim file.
      const stillPaused = new Set((await listPaused(d.paths)).map((r) => r.issue));
      const blockedIssues = (await listBlocked(d.paths)).map((r) => r.issue);
      let held = new Set([...(await listClaims(d.paths)).filter((c) => !stillPaused.has(c.issue) && !blockedIssues.includes(c.issue)).map((c) => c.issue), ...this.#active.keys()]).size;
      info.held = held;

      steps.enter("aws");
      // Spec 022: the identity, the due pull and the forecast, after the resumes and before the standing agents; a failure never stops the tick.
      if (d.aws) info.aws = await (async () => { if (d.aws!.config) await this.#readAwsFiles(); return awsTick({ ...d.aws!, emitEvent: d.emitEvent }); })().catch((e) => { info.errors.push(`aws: ${(e as Error).message}`); return { off: (e as Error).message }; });
      // Spec 367 AC-1: the console's deploy decision, once per tick whose fetch succeeded; a deploy it starts is not awaited.
      if (d.aws && d.consoleAutoDeploy && fresh) {
        this.#advanceRestart();
        await d.consoleAutoDeploy.tick({ stopping: () => this.#stopping, restartPhase: this.#restart.phase }).catch((e) => info.errors.push(`console deploy: ${(e as Error).message}`));
        this.#deployHolds();
      }

      steps.enter("lane");
      // Spec 550: the private lane's check, post-push listing, minutes and token; it never throws and starts no chain.
      if (d.privateLane) {
        d.privateLane.freshHead = fresh;
        // The first tick after the service starts checks the lane, whatever the last check's age.
        // It stays forced until a check observes a state (AC-6: a network error or 5xx retries at the next tick).
        const { pending } = await laneTick(d.privateLane, { force: !this.#laneChecked });
        this.#laneChecked = !pending;
      }

      steps.enter("firmware");
      // Spec 070 AC-8 to AC-10: the releases, the HIL results and promotion; a failure never stops the tick.
      if (d.cfg.firmware) {
        const firmware = await releaseTick({ cfg: d.cfg.firmware, paths: d.paths, gh: d.gh, repoDir: d.repoDir, now: d.now, log: (rec) => d.serviceLog.write(rec), fetchOrigin: d.fetchOrigin, parameters: d.parameters, notifier: d.notifier }, info.errors);
        if (firmware) info.firmware = firmware;
      }

      steps.enter("standing");
      const dueStanding: { def: StandingDefinition; state: NonNullable<Awaited<ReturnType<typeof readAgentState>>> }[] = [];
      if (d.registry && d.parameters) {
        // Spec 178 AC-2: each read has its own catch; a file torn since the tick's start skips its agent too.
        const unreadable: [string, StateFileError][] = [];
        const skip: OnUnreadable = (agent, error) => unreadable.push([agent, error]);
        const states = (await Promise.all(Object.values(d.registry).map(async (def) => {
          try {
            const state = await readAgentState(d.paths, def.name);
            return state ? [{ def, state }] : [];
          } catch (e) {
            if (!(e instanceof StateFileError)) throw e;
            skip(def.name, e);
            return [];
          }
        }))).flat();
        await this.#reportUnreadable(unreadable);
        if (!this.#stopping && !this.#restart.draining && !d.host!.paused) await this.#wakeStandingWaits(d, states, info.errors);
        states.sort((a, b) => (a.state.next_run ?? "").localeCompare(b.state.next_run ?? ""));
        const debounceMs = parseDuration(String((await d.parameters.read("standing.event_debounce")).value));
        const backlogThreshold = Number((await d.parameters.read("filer.backlog_wake")).value);
        for (const s of states) {
          // Spec 025 AC-12: a routine event waits out the debounce; the schedule never does.
          const due = (s.state.next_run && Date.parse(s.state.next_run) <= d.now().getTime()) || eventsWake(s.state, d.now().getTime(), debounceMs, s.def.trigger.min_events ?? 1, s.def.trigger.min_interval ? parseDuration(s.def.trigger.min_interval) : undefined);
          // Spec 013 AC-7: a standing agent postponed on a quota limit is skipped until then, whatever events arrive.
          if (s.state.postponed_until && Date.parse(s.state.postponed_until) > d.now().getTime()) continue;
          if (s.state.paused || this.#activeStanding.has(s.def.name)) continue;
          let wake = due;
          // Spec 385 AC-2 to AC-5, AC-8: a full batch of waiting findings makes the filer due, whatever the debounce.
          if (!wake && s.def.output === "filer-result" && backlogThreshold > 0 && backlogWakePossible(s.state, d.now().getTime(), s.def.trigger.min_interval ? parseDuration(s.def.trigger.min_interval) : undefined)) {
            try {
              const triage = await readFilerLines<TriageEntry>(d.paths.findingsTriage);
              const queue = await readFilerLines<unknown>(d.paths.findingsQueue, { positional: true });
              let cursor = 0;
              try { cursor = JSON.parse(await readFile(d.paths.findingsCursor, "utf8")).line ?? 0; } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
              wake = backlogWake(s.state, filerBacklog(queue, cursor, triage), backlogThreshold, triage, d.now().getTime(), s.def.trigger.min_interval ? parseDuration(s.def.trigger.min_interval) : undefined);
            } catch (e) { d.log({ kind: "filer-backlog-read-failed", error: String(e) }); }
          }
          if (wake) dueStanding.push(s);
        }
      }
      const grantStanding = async (): Promise<boolean> => {
        steps.enter("standing");
        for (let next = dueStanding.shift(); next; next = dueStanding.shift()) {
          const { def, state } = next;
          // Spec 370 AC-3: rechecked at each grant; a held agent's record is not touched.
          if (this.#standingWaits(def)) { heldRecs.push({ candidate: `agent:${def.name}`, reason: this.#priority.standingHeld(def) ? "event-agent" : (this.#priority.known() ? "launch-order" : "unknown-priority-state") }); continue; }
          if (state.running && (await Promise.all(runningUnits(state.running.run_id).map((u) => d.unitActive(u)))).some(Boolean)) continue;
          this.#advanceRestart();
          if (!this.#restart.admitsNew) return false;
          d.inhibitor.acquire(`standing ${def.name}`);
          const p = (d.runStanding ?? runStandingAgent)({ ...d, parameters: d.parameters!, pipelinePriority: this.#priority }, def, state)
            .catch((e) => d.log({ kind: "standing-error", agent: def.name, error: String(e) }))
            .finally(async () => {
              this.#finishing.add(def.name);
              this.#advanceRestart();
              await this.#restartMark;
              this.#finishing.delete(def.name);
              this.#activeStanding.delete(def.name);
              this.#sampleLater();
              if (this.active === 0) { d.inhibitor.release(); this.#requestRestart(); }
            });
          this.#activeStanding.set(def.name, p);
          this.#sampleLater();
          info.standing.push(def.name);
          return true;
        }
        return false;
      };

      // The ranked shortlist, computed once and only when a new claim fits under the held count.
      let ranked: Awaited<ReturnType<typeof d.gh.listOpenIssues>> | null = null;
      let specProblems = new Map<number, string>();
      let designProblems = new Map<number, string>();
      const computeShortlist = async () => {
        if (!(await openIssues())) return (ranked = []);
        // AC-13: the shortlist treats an issue with a paused record as claimed.
        const claimed = new Set([...(await listClaims(d.paths)).map((c) => c.issue), ...(await listPaused(d.paths)).map((r) => r.issue), ...(await listBlocked(d.paths)).map((r) => r.issue)]);
        const ctx = buildSelectContext(d.repoDir, d.cfg, claimed, d.botLogin);
        // Spec 029 AC-8: an issue parked with needs-design-stage goes back to the shortlist, once.
        const done = new Set(await readRelabelled(d.paths));
        for (const issue of issues!) {
          if (!issue.labels.includes(DESIGN_PARK_LABEL) || done.has(issue.number)) continue;
          try {
            await d.gh.removeLabel(issue.number, DESIGN_PARK_LABEL);
            await d.gh.comment(issue.number, "The design stage now exists (spec 029); this issue goes back to the shortlist and its design is produced by the chain.").catch((e) => info.errors.push(`comment ${issue.number}: ${(e as Error).message}`));
            await appendRelabelled(d.paths, issue.number);
            issue.labels = issue.labels.filter((l) => l !== DESIGN_PARK_LABEL);
            d.serviceLog.write({ kind: "design-relabelled", issue: issue.number });
          } catch (e) {
            info.errors.push(`relabel ${issue.number}: ${(e as Error).message}`);
          }
        }
        if (d.cfg.firmware) ctx.firmwareHold = await firmwareHold(d.paths, d.gh, d.cfg.firmware.paths, [d.cfg.app.bot_login, d.cfg.maintainer], { claims: await listClaims(d.paths), repoDir: d.repoDir });
        const read = new Set<number>();
        if (!(await this.#readForAuthority(issues!, ctx, read, info.errors))) return (ranked = []);
        const sel = selectEligible(issues!, ctx);
        specProblems = sel.specProblems;
        designProblems = sel.designProblems;
        info.eligible = sel.eligible.length;
        const share = d.parameters ? Number((await d.parameters.read('system_work_share')).value) : 0.75;
        const order = rankIssues(sel.eligible, rankLabels(d.cfg), await recentMerges(d.paths, d.now(), 14, this.#skipReports), share, (i) => classifyWork(i, ctx.readSpec));
        if (!(await this.#recordEligible(order, sel.eligible, claimed, (i) => classifyWork(i, ctx.readSpec), read, info.errors))) return (ranked = []);
        if (d.console) d.console.view.next = order.slice(0, 3).map((i) => i.number);
        return (ranked = order);
      };
      const shortlist = async () => {
        if (ranked) return ranked;
        const caller = steps.enter("shortlist");
        try {
          return await computeShortlist();
        } finally {
          steps.enter(caller);
        }
      };
      const grantChain = async (): Promise<boolean> => {
        steps.enter("claim");
        // The drain may have begun since the claims were listed.
        for (let claim = startable.shift(); claim; claim = startable.shift()) {
          this.#advanceRestart();
          if (!this.#restart.admits(claim)) continue;
          const why = this.#priority.mustHold(claim.issue);
          if (why !== null) { if (why !== "event-agent" && why !== "reserved-headroom") await this.#noteHeld(claim, why, heldRecs); continue; }
          this.#start(claim);
          return true;
        }
        this.#advanceRestart();
        if (!this.#restart.admitsNew) return false;
        // Spec 370 AC-1: no new claim while a pipeline-stopping chain is active or the labels are unknown.
        if (!this.#priority.mayClaimNew()) return false;
        if (held + this.#activeStanding.size >= slots) return false;
        for (let issue = (await shortlist()).shift(); issue; issue = ranked!.shift()) {
          // Re-checked per issue: a claim that failed after its claim file was written still holds its slot.
          if (this.#stopping || held + this.#activeStanding.size >= slots) return false;
          // Spec 346: an issue whose claim a step of this tick ended, paused or blocked is not claimed in the same tick.
          if (removed.has(issue.number)) continue;
          if (!this.#priority.mayClaimNew()) return false;
          try {
            // Claim file before the label: a failure in between leaves a claim without in-progress, which the
            // next tick's stale-claim check drops (GitHub wins), never an in-progress label with no claim file.
            // Such a drop records no issue.released: no issue.claimed was recorded (spec 096).
            const wt = await ensureWorktree(d.repoDir, d.paths.worktrees, issue.number);
            // AC-19: a spec-present failure starts at the spec stage; AC-7: the counters and history carry over.
            let ledger = await readLedger(d.paths, issue.number);
            // Spec 015 AC-11: a chain-error release a network outage caused (before spec 015) does not count.
            if (ledger) {
              const f = forgiveTransientChainErrors(ledger);
              if (f.forgiven) {
                ledger = f.ledger;
                await writeLedger(d.paths, issue.number, ledger);
                d.serviceLog.write({ kind: "chain-errors-forgiven", issue: issue.number, forgiven: f.forgiven });
              }
            }
            // Spec 345 AC-4: the reads above may have outlasted the batch.
            this.#advanceRestart();
            if (!this.#restart.admitsNew) return false;
            // Spec 370 AC-1: checked again immediately before the claim is committed.
            if (!this.#priority.mayClaimNew()) return false;
            const state = initialChainState(issue.number, specProblems.get(issue.number) ?? null, ledger, designProblems.get(issue.number) ?? null);
            const c: Claim = {
              issue: issue.number, state, worktree: wt.path,
              started_at: d.now().toISOString(), last_activity_at: d.now().toISOString(), run_id: null,
            };
            await writeClaim(d.paths, c);
            this.#priority.claimWritten(c, issue.labels.includes(d.cfg.labels.stops_pipeline));
            held++;
            await d.gh.addLabels(issue.number, [CLAIM_LABEL]);
            await record(d.paths, "issue.claimed", d.now(), {}, { issue: issue.number });
            await this.#dropEligibleMark(issue.number);
            info.claimed.push(issue.number);
            this.#start(c);
            return true;
          } catch (e) {
            info.errors.push(`claim ${issue.number}: ${(e as Error).message}`);
          }
        }
        return false;
      };

      // Spec 016 AC-4 to AC-8: standing agents and chains take turns for the running slots, one grant each; the
      // kind whose turn it is passes the slot on when it has nothing ready.
      while (this.active < slots && !this.#stopping) {
        const order: ("standing" | "chain")[] = this.#lastGrant === "chain" ? ["standing", "chain"] : ["chain", "standing"];
        let granted: "standing" | "chain" | null = null;
        for (const kind of order) {
          if (await (kind === "standing" ? grantStanding() : grantChain())) { granted = kind; break; }
        }
        if (!granted) break;
        this.#lastGrant = granted;
      }
      const summary = this.#priority.summary(heldRecs);
      if (summary) d.serviceLog.write({ ...summary });
      return info;
    } finally {
      steps.enter("end");
      // Spec 345 AC-3: idleness and the clock are judged again once the tick's grants are done.
      this.#advanceRestart();
      await this.#restartMark;
      info.restartPending = this.#restart.draining;
      const batch = this.#restart.snapshot();
      if (batch) info.restart = batch;
      this.#ticking = false;
      try {
        // Spec 013 AC-10: the quota book's limits and what waits on them, when there are any.
        const quota = await quotaSummary(d.paths, d.now()).catch(() => null);
        await d.host!.markSeen().catch((e) => d.log({ kind: "error", error: `host seen: ${(e as Error).message}` }));
        const hostSummary = d.host!.summary();
        // Spec 051 AC-3: the console's snapshot, after the tick's work; a failure is logged by the pusher and never waits on anything.
        if (d.console) {
          void d.console.pusher.tick().catch(() => {});
          // Spec 343 AC-7: a due push queues its snapshot build as a microtask, which holds the process. One turn of the
          // event loop runs it while the step timer is still on; the push's requests are not waited for.
          await setImmediate();
        }
        // Spec 070 AC-7, AC-11: after the tick's reads, so a change they made is told now.
        if (d.cfg.firmware) {
          info.board = await boardTick({ paths: d.paths, repo: d.cfg.repo, now: d.now, notifier: d.notifier, log: (rec) => d.serviceLog.write(rec) })
            .catch((e: Error) => { info.errors.push(`board: ${e.message}`); return undefined; });
        }
        // Spec 373 AC-6: a window whose spend was corrected from the account's report, told once.
        await reportQuotaDrift(d.paths, { notifier: d.notifier, log: (rec) => d.serviceLog.write(rec) })
          .catch((e: Error) => { info.errors.push(`quota drift: ${e.message}`); });
        // Spec 383 AC-6: at most one quota probe at a time; the tick waits for the judgement, not for the run.
        if (d.quotaProbe && !this.#probing) {
          this.#probing = true;
          try {
            const started = await d.quotaProbe();
            if (started) {
              started.done
                .catch((e: unknown) => { try { d.serviceLog.write({ kind: "error", error: `quota probe: ${e instanceof Error ? e.message : String(e)}` }); } catch { /* never throws out */ } })
                .finally(() => { this.#probing = false; });
            } else this.#probing = false;
          } catch (e) {
            this.#probing = false;
            info.errors.push(`quota probe: ${e instanceof Error ? e.message : String(e)}`);
          }
        }
        d.serviceLog.tick({ ...info, active: [...this.#active.keys()], ...(quota ? { quota } : {}), ...(hostSummary ? { host: hostSummary } : {}) });
      } finally {
        steps.end();
        this.#slowSteps = steps.slowest();
      }
      this.#requestRestart();
    }
  }

  /**
   * Spec 164: compares the clocks with the references and reports a suspend; returns the wall reading.
   * At a span's end ("tick", "sleep") the references move, to start the next span. The liveness check
   * (spec 336) moves them only when it reports, so that the check after the tick still measures the whole tick.
   */
  async #checkWake(during: "tick" | "sleep", at: "span-end" | "liveness" = "span-end"): Promise<number> {
    const d = this.#deps;
    const last = this.#references;
    if (!last) return d.now().getTime();
    const wall = d.now().getTime();
    const mono = d.monotonic();
    const sleptMs = wall - last.wall - (mono - last.mono);
    const suspended = sleptMs > d.cfg.poll_interval_s * 1000;
    // The references move before any await.
    if (suspended || at === "span-end") {
      this.#references = { wall, mono };
      // Spec 505 AC-2: a span-end check starts the next span.
      if (at === "span-end") this.#span = during === "tick" ? "sleep" : "tick";
    }
    if (suspended) {
      d.serviceLog.write({ kind: "resumed", slept_ms: sleptMs, during });
      const report = this.#report(sleptMs);
      this.#reports.add(report);
      void report.then(() => this.#reports.delete(report), () => this.#reports.delete(report));
      await report;
    }
    // Spec 505 AC-3: a check resolves only after every report in flight has settled.
    while (this.#reports.size > 0) await Promise.allSettled([...this.#reports]);
    return wall;
  }

  async #report(sleptMs: number): Promise<void> {
    const d = this.#deps;
    await d.host!.recordSleep(sleptMs).catch((e) => d.log({ kind: "error", error: `host sleep: ${(e as Error).message}` }));
    await this.#refreshToken();
  }

  async run(): Promise<void> {
    const d = this.#deps;
    const intervalMs = d.cfg.poll_interval_s * 1000;
    this.#references = { wall: d.now().getTime(), mono: d.monotonic() };
    this.#span = "tick";
    d.host?.useWakeCheck(() => this.#checkWake(this.#span, "liveness"));
    const stopWatch = (d.spaceWatch ?? defaultSpaceWatch)(() => { this.watchSpace().catch((e) => d.serviceLog.write({ kind: "error", error: `space watch: ${(e as Error).message}` })); }, SPACE_WATCH_MS);
    while (!this.#stopping) {
      const startedAt = d.now();
      const monoStart = d.monotonic();
      this.#slowSteps = [];
      await this.tick().catch((e) => d.log({ kind: "error", error: (e as Error).message }));
      const ranMs = d.monotonic() - monoStart;
      if (ranMs > intervalMs) d.serviceLog.write({ kind: "tick-overran", ms: ranMs, started_at: startedAt.toISOString(), ...(this.#slowSteps.length ? { steps: this.#slowSteps } : {}) });
      await this.#checkWake("tick");
      if(!this.#wakeRequested)await Promise.race([d.sleep(intervalMs),new Promise<void>(r=>{this.#wakeSleep=r;})]);
      this.#wakeSleep=null;
      this.#wakeRequested=false;
      await this.#checkWake("sleep");
    }
    this.#references = null;
    d.host?.useWakeCheck(null);
    stopWatch();
    await Promise.allSettled([...this.#active.values(),...this.#activeStanding.values()]);
    await this.sweepIdle();
    d.inhibitor.release();
    // Spec 162 AC-2: a failed save leaves the next start reading `unclean`, which overstates rather than hides an end.
    await d.host!.recordStop(this.#stopReason).catch((e) => d.log({ kind: "error", error: `host last stop: ${(e as Error).message}` }));
    d.serviceLog.stopped(this.#stopReason);
  }
}
