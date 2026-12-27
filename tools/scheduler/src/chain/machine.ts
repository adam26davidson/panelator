import { fixBound, fixLoopGate, MAX_CONFLICT_ROUNDS, readyGate, type ScopeResult } from "../gates/index.ts";
import { noChangeComment } from "./no-change.ts";
import { isStacked, stackKeptCounts } from "./own-patch.ts";
import type { BoardRun, NoChangeClaim, Finding, AgentStageName, AskingStage, ImplementResult, PendingAnswer, PlanResult, Question, ReviewFinding, SpecMode } from "../types.ts";
import { checkRequest } from "./question.ts";
import { boardCheckName } from "./board-runs.ts";
import { boardAllSuccess, boardEnded, describeWait, type Action, type BlockCondition, type ChainEvent, type ChainStage, type ChainState, type ClosedWork, type DroppedWork, type Refusal } from "./types.ts";

export const CLAIM_LABEL = "in-progress";
export const ABANDONED_LABEL = "abandoned";
export const NEEDS_DECISION_LABEL = "needs-decision";
export const PENDING_WAIT_S = 60;
/** Spec 398 AC-8: main's result for a check older than this is re-tested; a run in progress on main is waited for at most `MAIN_WAIT_MAX_S`. */
export const MAIN_CHECK_STALE_S = 86400;
export const MAIN_WAIT_MAX_S = 7200;
export const POSTPONE_WAIT_S = 1800;

/** Escalation bounds (AC-6): fixed in code, counted per issue. `MAX_RESCUES` applies on the issue and design tracks. */
export const MAX_RESCUES = 1;
/** Spec 006 AC-5 as amended 2026-11-22: the spec track has two rescues, each with the rescue's fix bound. */
export const MAX_SPEC_RESCUES = 2;
export const MAX_REPLANS = 1;
/** Spec 169 AC-4: uncounted reruns after a stage timeout, per stage run (not per issue). */
export const MAX_TIMEOUT_RETRIES = 1;
export const MAX_SPEC_REVISIONS = 1;
export const MAX_SPEC_ANSWERS = 1;
export const MAX_DECIDE_RETURNS = 1;
/** Spec 067 AC-2: incomplete requests sent back for completion per claim; the next is a failed run of the asking stage. */
export const MAX_INCOMPLETE_REQUESTS = 1;
/** Spec 060 AC-6: blocks on main per issue; past it a failed check on a spec or design PR runs the fix loop as before. */
export const MAX_BLOCKS = 3;
/** Spec 390 AC-2: waits on other issues per issue; the next is a bound hit of the asking stage. */
export const MAX_WAITS = 3;
/** Spec 029 AC-4: the configured bound (`bounds.design_revisions`) is passed to `transition`; this is its default. */
export interface Bounds { designRevisions: number; /** Spec 070 AC-5; 2 when absent. */ boardBricks?: number }
export const DEFAULT_BOUNDS: Bounds = { designRevisions: 2 };
/** C7: releases for repeated chain errors; the next one abandons the issue. */
export const MAX_CHAIN_ERRORS = 1;
export const VERIFY_PENDING_MAX_H = 6;
/** Spec 352 AC-4: recoveries from a refused merge that do not move the head, before the chain escalates. */
export const MAX_UNMOVED_REFUSALS = 2;
/** History (AC-7): each entry capped in length, the last entries kept. */
export const HISTORY_ENTRY_MAX = 4000;
export const HISTORY_MAX_ENTRIES = 20;
/** The history quoted in the abandonment comment stays well under GitHub's 65536-character comment limit. */
const ABANDON_COMMENT_HISTORY_MAX = 50_000;
/** AC-14: a spec question of kind `other` is answered by the scheduler as if the check had said decide_yourself. */
const KIND_OTHER_REASONING = "kind other is not a question for the maintainer";
/** Stages a chain does not leave by itself; `liveness_expired` is invalid in them. */
export const ENDED: ChainStage[] = ["done", "released", "abandoned", "paused", "blocked"];

export type LedgerCounts = Pick<
  ChainState, "rescues" | "specRescues" | "replans" | "specRevisions" | "specAnswers" | "decideReturns" | "history" | "pendingAnswer" | "chainFailures" | "chainErrors"
> & {
  /** Spec 029: written only once non-zero, so a ledger of a chain that never needed a design revision keeps its earlier shape. */
  designRevisions?: number;
  /** Spec 060: written only once non-zero, like `designRevisions`. */
  blocks?: number;
  /** Spec 390: written only once non-zero, like `blocks`. */
  waits?: number;
  /** Spec 493: written only once true, like `designRevisions`. */
  prMerged?: boolean;
  /** Spec 070: written only once non-zero. */
  board_bricks?: number;
  /** Spec 067: written only once non-zero, like `designRevisions`. */
  incompleteRequests?: number;
  /** 2026-11-22: the branch a rescue is in effect on, written only while one is, so a re-claim keeps the rescue. */
  rescueOn?: string | null;
  /** Spec 113: the PRs an abandonment closed, written only while there are any, so a retried chain starts from their work. */
  closedWork?: ClosedWork[];
  /** Spec 284: the work the stale-branch cleanup dropped, written only while there is any. */
  droppedWork?: DroppedWork[];
};
type LedgerSource = Omit<LedgerCounts, "pendingAnswer" | "chainFailures" | "chainErrors"> & Partial<LedgerCounts> & { blocked?: ChainState["blocked"] };

/** Spec 284 AC-1: at most this many dropped entries are kept per branch. */
export const MAX_DROPPED_WORK = 3;

/** Spec 284 AC-1: adds a drop to the list, replacing an entry of the same branch and head, and keeps the newest three per branch. */
export function addDroppedWork(list: DroppedWork[], entry: DroppedWork): DroppedWork[] {
  const next = [...list.filter((d) => !(d.branch === entry.branch && d.head === entry.head)), entry];
  const onBranch = next.filter((d) => d.branch === entry.branch);
  const excess = onBranch.length - MAX_DROPPED_WORK;
  if (excess <= 0) return next;
  const drop = new Set(onBranch.slice(0, excess));
  return next.filter((d) => !drop.has(d));
}

/** The ledger's fields of a state; a ledger written before T4 and C7 lacks the last three, which default. */
export function ledgerOf(state: LedgerSource): LedgerCounts {
  const blocks = state.blocked?.blocks ?? state.blocks ?? 0;
  return {
    rescues: state.rescues, specRescues: state.specRescues, replans: state.replans, specRevisions: state.specRevisions,
    specAnswers: state.specAnswers, decideReturns: state.decideReturns, history: [...state.history],
    pendingAnswer: state.pendingAnswer ?? null, chainFailures: state.chainFailures ?? null, chainErrors: state.chainErrors ?? 0,
    ...(state.designRevisions ? { designRevisions: state.designRevisions } : {}),
    ...(blocks ? { blocks } : {}),
    ...(state.waits ? { waits: state.waits } : {}),
    ...(state.prMerged ? { prMerged: true } : {}),
    ...(state.board_bricks ? { board_bricks: state.board_bricks } : {}),
    ...(state.incompleteRequests ? { incompleteRequests: state.incompleteRequests } : {}),
    ...(state.rescueOn ? { rescueOn: state.rescueOn } : {}),
    ...(state.closedWork?.length ? { closedWork: state.closedWork.map((c) => ({ ...c })) } : {}),
    ...(state.droppedWork?.length ? { droppedWork: state.droppedWork.map((c) => ({ ...c, prs: [...c.prs] })) } : {}),
  };
}

const clip = (text: string): string => text.slice(0, HISTORY_ENTRY_MAX);

/**
 * A new chain; `ledger` seeds the escalation counts and history of an issue claimed before (AC-7), trimmed like any
 * history, and an answer a release left unrecorded (T4).
 */
export function initialChainState(issue: number, specProblem: string | null = null, ledger: LedgerSource | null = null, designProblem: string | null = null): ChainState {
  return {
    issue, stage: "claimed", attempt: 1, fixes: 0, scopeViolations: 0, planFailures: 0, implementFailures: 0,
    sensitive: false, pr: null, plan: null, pendingFixInput: null, pendingFixHead: null, pendingFixCheck: null, fixRerun: null, postponedUntil: null, resumeStage: null, conflictPending: false, conflictRounds: 0, conflictRound: false, timeoutRetries: 0,
    track: "issue", rescues: 0, specRescues: 0, replans: 0, specRevisions: 0, designRevisions: 0, specAnswers: 0, decideReturns: 0, incompleteRequests: 0, waits: 0, prMerged: false, history: [],
    rescueRun: false, rescueOn: null, rescueFirstRun: false, specMode: null, specProblem, designProblem, question: null, askingStage: null, askingAttempt: null, answer: null, answerQuestionId: null, answerQuestionIds: [], answerKind: null,
    pendingAnswer: null, recordIds: [], recordKind: null, recordAnswer: false, decideInput: null, decidedQuestion: null, parkedPr: null, pendingSince: null, checksRerun: false, securityPass: false, specChange: null,
    chainFailures: null, chainErrors: 0, heldWork: [], checkRerun: null, mainRetest: null, unchangedWithoutVerdict: false, blocked: null, reserved: { spec: null, adr: null },
    closedWork: [], droppedWork: [], correctionRefused: false, approvals: null, refusal: null,
    ...(ledger ? seedFromLedger(ledger, issue, specProblem, designProblem) : {}),
  };
}

function seedFromLedger(ledger: LedgerSource, issue: number, specProblem: string | null, designProblem: string | null): Partial<ChainState> {
  const { blocks, closedWork: closed, droppedWork: dropped, ...counts } = ledgerOf(ledger);
  const closedWork = closed ?? [];
  // Spec 113 AC-2: the closed PR's work on the first stage's branch is a hold, from the start the claim will take.
  const startBranch = specProblem ? `spec-${issue}` : designProblem && !ledger.pendingAnswer ? `design-${issue}` : null;
  const onStart = startBranch ? closedWork.find((c) => c.branch === startBranch) : undefined;
  return {
    ...counts, chainFailures: null, closedWork, droppedWork: dropped ?? [], heldWork: onStart ? [{ branch: onStart.branch, head: onStart.head, pr: onStart.pr }] : [],
    history: ledger.history.slice(-HISTORY_MAX_ENTRIES).map(clip),
    ...(blocks ? { blocked: { on: null, since: null, check: null, main_sha: null, blocks } } : {}),
  };
}

/** A claim state as read from disk, possibly written before spec 006: missing fields get their defaults, `securityFinding` is dropped (AC-7). */
export function normalizeChainState(raw: unknown): ChainState {
  if (typeof raw !== "object" || raw === null || typeof (raw as { issue?: unknown }).issue !== "number") {
    throw new Error("invalid chain state: not an object with a numeric issue");
  }
  const { securityFinding: _dropped, ...rest } = raw as Record<string, unknown>;
  const state = { ...initialChainState(rest.issue as number), ...rest } as ChainState;
  state.heldWork = normalizeHeld(rest.heldWork);
  if (!Array.isArray(rest.closedWork)) state.closedWork = [];
  if (!Array.isArray(rest.droppedWork)) state.droppedWork = [];
  const conv = state.conversation;
  if (conv && typeof conv === "object" && conv.next && typeof conv.next === "object") {
    state.conversation = { ...conv, next: { ...conv.next, specChange: conv.next.specChange ?? null, heldWork: normalizeHeld((conv.next as { heldWork?: unknown }).heldWork), closedWork: Array.isArray((conv.next as { closedWork?: unknown }).closedWork) ? conv.next.closedWork : [], droppedWork: Array.isArray((conv.next as { droppedWork?: unknown }).droppedWork) ? conv.next.droppedWork : [] } };
  }
  return state;
}

/** Spec 040 AC-7: absent and `null` are no holds, spec 011's single entry is a one-entry list. */
function normalizeHeld(raw: unknown): ChainState["heldWork"] {
  if (Array.isArray(raw)) return raw as ChainState["heldWork"];
  if (typeof raw === "object" && raw !== null) return [raw as ChainState["heldWork"][number]];
  return [];
}

/** Spec 040: the hold on a branch, or null. */
export function heldOn(state: Pick<ChainState, "heldWork">, branch: string): ChainState["heldWork"][number] | null {
  return state.heldWork.find((h) => h.branch === branch) ?? null;
}

function withoutHeld(state: ChainState): ChainState["heldWork"] {
  const branch = branchOf(state);
  return state.heldWork.filter((h) => h.branch !== branch);
}

/** The branch of the PR the chain works on; the spec stage always runs on the spec track, the design stage on the design track. */
export function branchOf(state: Pick<ChainState, "issue" | "track">): string {
  return state.track === "spec" ? `spec-${state.issue}` : state.track === "design" ? `design-${state.issue}` : `issue-${state.issue}`;
}

type Step = { state: ChainState; actions: Action[] };
/** A stage whose bound can be hit: the question check maps to the asking stage and verify to fix. */
type Stuck = Exclude<AgentStageName, "question-check" | "no-change-check">;
type StageOk = Extract<ChainEvent, { type: "stage_ok" }>;

const POSTPONABLE: ChainStage[] = ["plan", "implement", "review", "fix", "spec", "design", "question-check", "no-change-check"];

function invalid(state: ChainState, event: ChainEvent): never {
  throw new Error(`invalid event ${event.type} in stage ${state.stage} (issue ${state.issue})`);
}

/** A line that says what failed: the first one of these starts the part of a check's excerpt the history keeps. */
export const FAILURE_MARKER = /^\s*(FAIL\b|[×✗✖]|⎯{3,}|##\[error\]|ELIFECYCLE|ERR_|npm ERR!|Error:|\w+Error:)|\berror TS\d+:/;

/** The history entry of a failed check from the event's `log` (`<name>\n<excerpt>`): from the first failure marker on, cut to HISTORY_ENTRY_MAX from the end that holds the cause. */
export function checkFailureEntry(log: string, lead?: string): string {
  const nl = log.indexOf("\n");
  const name = nl < 0 ? log : log.slice(0, nl);
  const excerpt = nl < 0 ? "" : log.slice(nl + 1);
  const head = `A required check failed:\n${name}`;
  if (!excerpt) return head.slice(0, HISTORY_ENTRY_MAX);
  // Spec 453 AC-3: an excerpt that begins with the lead keeps the lead first, with no search for a marker.
  if (lead && (excerpt === lead || excerpt.startsWith(`${lead}\n`))) {
    if (`${head}\n${excerpt}`.length <= HISTORY_ENTRY_MAX) return `${head}\n${excerpt}`;
    const omit = (n: number) => `[… ${n} characters of the excerpt omitted]`;
    const om = omit(excerpt.length);
    if (head.length + 1 + lead.length + 1 + om.length <= HISTORY_ENTRY_MAX) {
      const console_ = excerpt.slice(lead.length + 1);
      const room = HISTORY_ENTRY_MAX - head.length - lead.length - om.length - 3;
      const kept = room > 0 ? console_.slice(-room) : "";
      return `${head}\n${lead}\n${omit(excerpt.length - lead.length - kept.length)}${kept ? `\n${kept}` : ""}`;
    }
    const keptLead = lead.slice(0, Math.max(0, HISTORY_ENTRY_MAX - head.length - 2 - om.length));
    return `${head}\n${keptLead}\n${omit(excerpt.length - keptLead.length)}`;
  }
  const exLines = excerpt.split("\n");
  const at = exLines.findIndex((l) => FAILURE_MARKER.test(l));
  const body = at < 0 ? excerpt : exLines.slice(at).join("\n");
  const whole = `${head}\n${body}`;
  if (whole.length <= HISTORY_ENTRY_MAX) return whole;
  const reserve = (n: number) => `[… ${n} characters of the excerpt omitted]`;
  const room = HISTORY_ENTRY_MAX - head.length - 2 - reserve(excerpt.length).length;
  const keep = Math.max(0, room);
  if (at >= 0) {
    const kept = body.slice(0, keep);
    return `${head}\n${kept}\n${reserve(excerpt.length - kept.length)}`;
  }
  const kept = keep ? excerpt.slice(-keep) : "";
  return `${head}\n${reserve(excerpt.length - kept.length)}\n${kept}`;
}

function note(state: ChainState, entry: string): ChainState {
  return { ...state, history: [...state.history, clip(entry)].slice(-HISTORY_MAX_ENTRIES) };
}

/** Spec 547 AC-1, AC-2: a block ends the merge-refusal episode; approvals stay. No refusal, no change. */
function endRefusalEpisode(state: ChainState): ChainState {
  const r = state.refusal;
  if (!r) return state;
  return { ...note(state, `block: the merge-refusal episode of PR #${r.pr} on head ${r.head_sha} ends; a refusal after the block starts a new one`), refusal: null };
}

function run(state: ChainState, stage: AgentStageName, extra: Partial<Extract<Action, { type: "run_stage" }>> = {}, patch: Partial<ChainState> = {}): Step {
  const attempt = patch.attempt ?? 1;
  // Spec 169 AC-3: only the timeout rerun's patch carries the count; every other start of a run begins at 0.
  const next: ChainState = { ...state, ...patch, stage, attempt, resumeStage: null, timeoutRetries: patch.timeoutRetries ?? 0 };
  // Spec 352 AC-4, AC-5: a fix ends the refusal episode and its approvals, whatever head it returns.
  if (stage === "fix") Object.assign(next, { approvals: null, refusal: null });
  // Maintainer direction 2026-11-22: while a rescue is in effect on this branch, every fix round is a rescue run (the rescue model).
  if (stage === "fix" && rescueActive(next)) next.rescueRun = true;
  return { state: next, actions: [{ type: "run_stage", stage, attempt, ...extra }] };
}

/** The answer fields an unrecorded answer (T4) restores when no other answer is in hand, so its spec PR must carry its mark. */
function restorePending(s: ChainState): Partial<ChainState> {
  const p = s.pendingAnswer;
  if (!p || s.recordIds.length) return {};
  return { answer: p.text, answerQuestionIds: [...p.ids], answerQuestionId: p.ids[p.ids.length - 1], answerKind: p.kind, recordIds: [...p.ids], recordKind: p.kind };
}

/**
 * Every entry into the spec stage goes through here and sets the spec track; an unrecorded answer comes along (T4).
 * Spec 353 AC-7: leaving the issue track with a spec change owed parks the bound PR, and its plan is to be updated again.
 */
function toSpec(state: ChainState, mode: SpecMode, patch: Partial<ChainState> = {}): Step {
  const merged = { ...state, ...patch };
  const owed: Partial<ChainState> = state.track === "issue" && merged.specChange
    ? { specChange: { ...merged.specChange, planned: false }, ...(merged.pr ? { parkedPr: merged.pr, pr: null } : {}) }
    : {};
  return run({ ...state, track: "spec", specMode: mode }, "spec", {}, { ...patch, ...owed, ...restorePending(merged) });
}

/** Every entry into the design stage goes through here and sets the design track (spec 029 AC-1). */
function toDesign(state: ChainState, patch: Partial<ChainState> = {}): Step {
  return run({ ...state, track: "design" }, "design", {}, patch);
}

/** A fresh plan, unless an answer is still unrecorded (T4): then the spec stage records it first, and plan runs after that merge. */
function toPlan(state: ChainState, patch: Partial<ChainState> = {}): Step {
  if ({ ...state, ...patch }.pendingAnswer) return toSpec(state, "record", patch);
  return run(state, "plan", {}, patch);
}

/** C5: the review pass the state is in; the security pass runs under the security profile. */
function reviewProfile(state: ChainState): { profile?: "security" } {
  return state.securityPass ? { profile: "security" } : {};
}

/** A rescue is in effect for the PR the chain works on now (maintainer direction 2026-11-22). */
export function rescueActive(s: Pick<ChainState, "rescueOn" | "issue" | "track">): boolean {
  return s.rescueOn !== null && s.rescueOn === branchOf(s);
}

/** The fix rounds the PR the chain works on may spend now (`fixBound` of the fix-loop gate, with the rescue read for this branch). */
export function prFixBound(s: ChainState): number {
  return fixBound({ ...s, rescueActive: rescueActive(s) });
}

const CHECK_FAILURE_PREFIX = "A required check failed:";

/** Spec 516: the owed check-failure fix was read on a head the pull request no longer has. */
function owedFixStale(s: ChainState): boolean {
  return !!s.pendingFixInput?.startsWith(CHECK_FAILURE_PREFIX) && typeof s.pendingFixHead === "string" && s.pr !== null
    && s.pr.head_sha !== s.pendingFixHead && !s.conflictPending && !s.conflictRound && s.boardEvidenceRun !== true;
}

/**
 * Spec 566 AC-2: the re-run an unchanged fix for a failed check asks for, or null. `s` is the state before the fix result;
 * the owed check is `pendingFixCheck` under a check-failure input read on this head, with no conflict or evidence round.
 */
function unchangedFixRerun(s: ChainState, headUnchanged: boolean, head: string): { check: { check: string; id: number }; record: NonNullable<ChainState["fixRerun"]> } | null {
  const c = s.pendingFixCheck;
  if (!headUnchanged || !c || !s.pendingFixInput?.startsWith(CHECK_FAILURE_PREFIX) || s.pendingFixHead !== head
    || s.conflictPending || s.conflictRound || s.boardEvidenceRun === true) return null;
  const rec = s.fixRerun ?? null;
  if (rec?.awaiting) return null;
  const prior = rec && rec.head === head ? rec.checks : [];
  if (prior.includes(c.check)) return null;
  return { check: c, record: { head, checks: [...prior, c.check], awaiting: c } };
}

/**
 * Spec 566 AC-3: judge the re-run a record awaits against a read of the head: the state with the record settled and the
 * `check_rerun_outcome` action, or the state as it was while the result is not in.
 */
function judgeFixRerun(s: ChainState, read: { status: "green" | "pending" | "failed"; failed?: string[]; passed?: string[]; failedId?: number }): { state: ChainState; actions: Action[] } {
  const rec = s.fixRerun;
  const a = rec?.awaiting;
  if (!rec || !a) return { state: s, actions: [] };
  const settle = (outcome: "passed" | "failed" | "not_run" | "superseded", entry: string | null, refund: boolean) => {
    const settled: ChainState = { ...s, fixRerun: { ...rec, awaiting: null }, ...(refund ? { fixes: Math.max(0, s.fixes - 1) } : {}) };
    return { state: entry ? note(settled, entry) : settled, actions: [{ type: "check_rerun_outcome" as const, check: a.check, sha: rec.head, outcome }] };
  };
  if (s.pr && s.pr.head_sha !== rec.head) return settle("superseded", null, false);
  const passedEntry = `check ${a.check} passed on its re-run after the unchanged fix; the fix is not counted`;
  if (read.status === "green") return settle("passed", passedEntry, true);
  if ((read.passed ?? []).includes(a.check)) return settle("passed", passedEntry, true);
  if (read.status === "failed" && (read.failed ?? []).includes(a.check)) {
    return read.failedId === a.id
      ? settle("not_run", `check ${a.check} was not re-run after the unchanged fix; the fix stands`, false)
      : settle("failed", `check ${a.check} failed on its re-run after the unchanged fix; the fix stands`, false);
  }
  return { state: s, actions: [] };
}

/** Spec 516 AC-2, AC-3: verify the moved head instead of starting the owed fix. `s` holds the stale owed fix. */
function verifyMovedHead(s: ChainState): Step {
  const entry = `fix not started: the check failure it owes was read on ${s.pendingFixHead!.slice(0, 12)}, the pull request's head is now ${s.pr!.head_sha.slice(0, 12)}; verify reads the new head's checks`;
  const moved = headMoved(s, s.pr!.head_sha);
  return { ...moved, state: note({ ...moved.state, pendingFixInput: null, pendingFixHead: null, rescueRun: false }, entry) };
}

/** A fix round for review findings, a failed check, a scope violation or other work; the bound grows with the ladder (`fixBound`). */
function toFix(state: ChainState, fixInput: string, patch: Partial<ChainState> = {}): Step {
  const merged = { ...state, ...patch };
  const gate = fixLoopGate({ ...merged, rescueActive: rescueActive(merged) });
  if (!gate.ok) return escalate(merged, "fix", gate.reason, fixInput);
  return run(state, "fix", { fixInput }, { conflictRound: false, boardEvidenceRun: false, ...patch, pendingFixInput: fixInput });
}

/** The stuck stage once more, fresh; the driver reads `rescueRun` and the history from the state. */
function rerun(state: ChainState, stuck: AgentStageName, fixInput: string, patch: Partial<ChainState>): Step {
  switch (stuck) {
    case "fix":
      return run(state, "fix", { fixInput }, { ...patch, pendingFixInput: fixInput });
    case "review":
      return run(state, "review", reviewProfile(state), patch);
    case "spec":
      return toSpec(state, state.specMode ?? "write", patch);
    case "design":
      return toDesign(state, patch);
    default:
      return run(state, stuck, {}, patch);
  }
}

/**
 * A rescue (maintainer direction 2026-11-22): the stuck stage runs again on the rescue model, and the rescue stays in effect
 * for the PR on `track`'s branch: its fix rounds start again from 0 under the rescue's bound, each on the rescue model.
 */
function rescue(s: ChainState, track: ChainState["track"]): Partial<ChainState> {
  return { rescueRun: true, rescueFirstRun: true, rescueOn: branchOf({ issue: s.issue, track }), fixes: 0 };
}

/**
 * The escalation rule of spec section 4 (AC-1 to AC-5), applied at once when a bound is hit. `fixInput` is the
 * input of a rescue fix (the work the fix loop could not finish); it defaults to `reason`.
 */
function escalate(state: ChainState, stuck: Stuck, reason: string, fixInput: string = reason): Step {
  const s = note({ ...state, heldWork: [] }, `${stuck}: ${reason}`);
  // Spec 113 AC-5: a rescue is one more attempt of the stuck stage, so a closed-PR hold on its branch stays its input.
  const owedStale = stuck === "fix" && fixInput === state.pendingFixInput && owedFixStale(state);
  const rerunOrVerify = (patch: Partial<ChainState>): Step => {
    const step = rerun(s, stuck, fixInput, patch);
    return owedStale ? verifyMovedHead({ ...step.state, stage: "fix", pr: state.pr, pendingFixInput: state.pendingFixInput, pendingFixHead: state.pendingFixHead }) : step;
  };
  const keepClosed = (branch: string) => state.heldWork.filter((h) => h.branch === branch && h.pr !== undefined);
  if (s.track === "spec" || stuck === "spec") {
    // Spec 085 AC-1: the rescue starts the recording on spec-<n> again, so only that branch's hold goes; other branches' holds are kept.
    if (s.specRescues < MAX_SPEC_RESCUES) {
      return rerunOrVerify({ ...rescue(s, "spec"), specRescues: s.specRescues + 1, track: "spec", heldWork: [...state.heldWork.filter((h) => h.branch !== `spec-${state.issue}`), ...keepClosed(`spec-${state.issue}`)] });
    }
    return abandon(s, stuck);
  }
  // Spec 029 AC-4: the design track gets one rescue, then the spec agent revises the UI design section, then the issue is abandoned.
  if (s.track === "design" || stuck === "design") {
    if (s.rescues < MAX_RESCUES) return rerunOrVerify({ ...rescue(s, "design"), rescues: s.rescues + 1, track: "design",
      // Spec 155 AC-1: the rescue reruns the stuck stage on design-<n>, so only that branch's hold goes (a closed-PR hold stays); other holds are kept.
      heldWork: [...state.heldWork.filter((h) => h.branch !== `design-${state.issue}`), ...keepClosed(`design-${state.issue}`)] });
    const next = designToSpecRevise(s, reason, state.heldWork);
    return next ?? abandon(s, stuck);
  }
  // Spec 053 AC-2: the rescue of an implement run continues from the work the stopped run carried.
  const carried = stuck === "implement" ? state.heldWork.filter((h) => h.branch === `issue-${state.issue}` && h.carried !== undefined) : [];
  if (s.rescues < MAX_RESCUES) return rerunOrVerify({ ...rescue(s, s.track), rescues: s.rescues + 1, heldWork: carried });
  // The PR is closed: its fix input, conflict and rescue flag go with it, and so do a decide-mode input, an ADR requirement on its
  // run and the answer it was applying (T-minor 3); an answer not yet recorded on main stays in `pendingAnswer` (T4).
  const dropPr: Partial<ChainState> = {
    pr: null, pendingFixInput: null, conflictPending: false, conflictRounds: 0, conflictRound: false, rescueRun: false, rescueOn: null, rescueFirstRun: false, decideInput: null, decidedQuestion: null, recordAnswer: false, securityPass: false, checkFixes: null, checkReruns: null,
    answer: null, answerQuestionId: null, answerQuestionIds: [], answerKind: null, recordIds: [], recordKind: null, specChange: null,
    // Spec 284 AC-2: the re-plan and the spec revision discard the issue PR's work by design, so the dropped work on issue-<n> goes.
    droppedWork: s.droppedWork.filter((d) => d.branch !== `issue-${s.issue}`),
  };
  const close = (why: string): Action[] => (s.pr ? [{ type: "close_pr", pr: s.pr.number, branch: branchOf(s), comment: `${why}${clip(reason)}` }] : []);
  if (s.replans < MAX_REPLANS) {
    const next = toPlan(s, { ...dropPr, plan: null, fixes: 0, scopeViolations: 0, scopeFixOwed: null, planFailures: 0, implementFailures: 0, replans: s.replans + 1 });
    return { state: next.state, actions: [...close("Closed by the scheduler to re-plan: "), ...next.actions] };
  }
  if (s.specRevisions < MAX_SPEC_REVISIONS) {
    const next = toSpec(s, "revise", { ...dropPr, specRevisions: s.specRevisions + 1 });
    return { state: next.state, actions: [...close("Closed by the scheduler to revise the spec: "), ...next.actions] };
  }
  return abandon(s, stuck);
}

/** The record goes to the spec agent in `revise` mode with the design attempts as history, on the theory that the UI design section is unbuildable; null once the revisions are spent. */
function designToSpecRevise(s: ChainState, reason: string, holds: ChainState["heldWork"] = s.heldWork): Step | null {
  if (s.specRevisions >= MAX_SPEC_REVISIONS) return null;
  const problem = `the design stage could not satisfy the UI design section: ${reason}\n\nDesign attempts:\n${s.history.filter((h) => h.startsWith("design") || h.startsWith("fix") || h.startsWith("review")).join("\n")}`;
  const closes: Action[] = s.pr ? [{ type: "close_pr", pr: s.pr.number, branch: branchOf(s), comment: `Closed by the scheduler to revise the spec: ${clip(reason)}` }] : [];
  const next = toSpec(s, "revise", {
    pr: null, pendingFixInput: null, conflictPending: false, conflictRounds: 0, conflictRound: false, rescueRun: false, rescueOn: null, rescueFirstRun: false, decideInput: null, decidedQuestion: null, recordAnswer: false, securityPass: false,
    designProblem: null, designRevisions: 0, fixes: 0, scopeViolations: 0, scopeFixOwed: null, specProblem: problem,
    // Spec 155 AC-2: a fresh attempt on spec-<n> keeps only the issue-<n> holds.
    heldWork: holds.filter((h) => h.branch === `issue-${s.issue}`), specRevisions: s.specRevisions + 1,
  });
  return { state: next.state, actions: [...closes, ...next.actions] };
}

function boundsText(s: ChainState): string {
  return `fix ${s.fixes}/${prFixBound(s)}, conflict round ${s.conflictRounds}/${MAX_CONFLICT_ROUNDS}, design revision ${s.designRevisions}, rescue ${s.rescues}/${MAX_RESCUES}, spec-track rescue ${s.specRescues}/${MAX_SPEC_RESCUES}, re-plan ${s.replans}/${MAX_REPLANS}, spec revision ${s.specRevisions}/${MAX_SPEC_REVISIONS}, chain-error release ${s.chainErrors}/${MAX_CHAIN_ERRORS}, block ${s.blocked?.blocks ?? 0}/${MAX_BLOCKS}, wait ${s.waits ?? 0}/${MAX_WAITS}, incomplete request ${s.incompleteRequests}/${MAX_INCOMPLETE_REQUESTS}${s.board_bricks ? `, board bricks ${s.board_bricks}` : ""}`;
}

/** Informational only: no @ anywhere (AC-5, C11), the newest history entries that fit. The driver appends the run-record paths. */
function abandonmentComment(s: ChainState, closedWork: ClosedWork[] = s.closedWork): string {
  const entries = s.history.map((e) => e.replaceAll("@", "(at)"));
  const render = (e: string, n: number) => `${n}. ${e.split("\n").join("\n   ")}`;
  // The rendered size, bounded from above: the widest "N. " prefix, three spaces per continuation line, and the joining newline.
  const widest = String(entries.length).length + 2;
  const renderedSize = (e: string) => widest + e.length + 3 * (e.split("\n").length - 1) + 1;
  const kept: string[] = [];
  let size = 0;
  for (let i = entries.length - 1; i >= 0; i--) {
    const cost = renderedSize(entries[i]);
    if (kept.length > 0 && size + cost > ABANDON_COMMENT_HISTORY_MAX) break;
    kept.unshift(entries[i]);
    size += cost;
  }
  const omitted = entries.length - kept.length;
  return [
    "### Issue abandoned by the scheduler",
    "",
    "The scheduler stopped work on this issue: its escalation path is used up. The issue stays open.",
    "",
    `Bounds hit: ${boundsText(s)}.`,
    ...closedWork.filter((c) => c.branch === `spec-${s.issue}` || c.branch === `design-${s.issue}` || c.branch === `issue-${s.issue}`).map((c) => {
      const tail = c.branch === `issue-${s.issue}`
        ? "its commits are saved as a patch in the scheduler state directory; a retried chain plans again and is pointed to it."
        : "its commits are saved as a patch in the scheduler state directory, and a chain retried after this abandonment starts from it.";
      return `PR #${c.pr} (${c.branch} at ${c.head}) is closed, not lost: ${tail}`;
    }),
    "",
    "History, oldest first:",
    "",
    ...(omitted > 0 ? [`(${omitted} earlier entries omitted)`, ""] : []),
    ...kept.map((e, i) => render(e, i + 1)),
    "",
    "Spec C's re-triage picks this issue up; nothing is needed from the maintainer.",
  ].join("\n");
}

/** AC-5: close the PRs, comment, label, record a finding, notify once, end. The issue is not closed. */
function abandon(s: ChainState, stuck: Stuck): Step {
  const why = "Closed by the scheduler: the issue was abandoned after its escalation path.";
  const closes: Action[] = [];
  if (s.pr) closes.push({ type: "close_pr", pr: s.pr.number, branch: branchOf(s), comment: why });
  if (s.parkedPr) closes.push({ type: "close_pr", pr: s.parkedPr.number, branch: `issue-${s.issue}`, comment: why });
  const closedWork = [...s.closedWork];
  const record = (pr: number, branch: string, head: string) => {
    const entry: ClosedWork = { pr, branch, head, patch: null, at: null };
    const i = closedWork.findIndex((c) => c.branch === branch);
    if (i < 0) closedWork.push(entry);
    else closedWork[i] = entry;
  };
  if (s.pr) record(s.pr.number, branchOf(s), s.pr.head_sha);
  if (s.parkedPr) record(s.parkedPr.number, `issue-${s.issue}`, s.parkedPr.head_sha);
  return {
    state: { ...s, stage: "abandoned", pr: null, parkedPr: null, specChange: null, rescueRun: false, rescueOn: null, rescueFirstRun: false, heldWork: [], closedWork },
    actions: [
      ...closes,
      { type: "comment", text: abandonmentComment(s, closedWork) },
      { type: "label", add: [ABANDONED_LABEL], remove: [CLAIM_LABEL] },
      {
        type: "finding", stage: stuck,
        finding: { what: "issue abandoned after the escalation path", where: `issue #${s.issue}`, evidence: s.history.join("\n"), noticed_how: "scheduler escalation" },
      },
      { type: "notify", gate: "abandoned", label: ABANDONED_LABEL, text: `Issue #${s.issue} abandoned after the escalation path (${boundsText(s)}).` },
      { type: "done" },
    ],
  };
}

function escalationInput(who: string, q: Question | null | undefined): string {
  if (!q) return `${who} escalated without an escalation object.`;
  const options = q.options.map((o, i) => `${i + 1}. ${o.label} — ${o.cost}`);
  return [`${who} escalated (kind ${q.kind}): ${q.question}`, "Options:", ...options, `Recommendation: ${q.recommendation}`].join("\n");
}

/** A bound hit by the stage that asked a question: verify's stuck stage is fix, which gets the question as input (AC-1, AC-14). */
function escalateAsker(s: ChainState, asking: AskingStage, reason: string, question: Question | null): Step {
  if (asking === "verify") return escalate(s, "fix", reason, `${reason}\n\n${escalationInput("Verify", question)}`);
  return escalate(s, asking, reason, asking === "fix" ? s.pendingFixInput ?? reason : reason);
}

/** The asking stage runs again: after an answer (AC-18) or sent back to decide (AC-14). */
function resume(s: ChainState, asking: AskingStage, patch: Partial<ChainState> = {}, mode?: SpecMode): Step {
  switch (asking) {
    case "spec":
      return toSpec(s, mode ?? s.specMode ?? "write", patch);
    case "design":
      return toDesign(s, patch);
    case "verify":
      // A new six-hour window (AC-17).
      return { state: { ...s, ...patch, stage: "verify", attempt: 1, pendingSince: null }, actions: [{ type: "verify" }] };
    case "review":
      return run(s, "review", reviewProfile(s), patch);
    case "fix":
      return run(s, "fix", s.pendingFixInput ? { fixInput: s.pendingFixInput } : {}, patch);
    default:
      return run(s, asking, {}, patch);
  }
}

/** AC-13: one pause action; the driver writes the paused record, posts the question and releases the claim. */
function pause(s: ChainState, question: Question, asking: AskingStage): Step {
  return { state: { ...s, stage: "paused", question, askingStage: asking }, actions: [{ type: "pause", question, asking }] };
}

/** AC-14: the asking stage runs again in decide mode; verify, or a second return on the issue, is a bound hit. */
function decideYourself(state: ChainState, asking: AskingStage, reasoning: string, sentBack: Question | null = state.question): Step {
  const question = state.question;
  const s = { ...state, decideReturns: state.decideReturns + 1, question: null };
  if (asking === "verify" || s.decideReturns > MAX_DECIDE_RETURNS) return escalateAsker(s, asking, `decide_yourself: ${reasoning}`, question);
  return resume(s, asking, { decideInput: reasoning, decidedQuestion: sentBack }, "decide");
}

/**
 * Spec 067 AC-2, AC-3: a request that is missing a field (or that the check could not find) is an invalid result, not a decision.
 * The first on a claim runs the asking stage again with the reason in its history, holding its work and leaving decide mode
 * as it was; the next is a failed run of the asking stage under that stage's own rule. Verify's question carries no request.
 */
function incompleteRequest(state: ChainState, asking: AskingStage, reason: string, held: Partial<ChainState> = {}): Step {
  const n = state.incompleteRequests;
  if (asking === "verify") return escalateAsker({ ...state, question: null }, "verify", `incomplete: ${reason}`, state.question);
  if (n < MAX_INCOMPLETE_REQUESTS) {
    const s = note({ ...state, incompleteRequests: n + 1, question: null, rescueRun: false, ...held }, `${asking} attempt ${state.attempt}: incomplete request: ${reason}`);
    return resume(s, asking);
  }
  const failing: ChainState = { ...state, stage: asking, askingStage: asking, question: null, incompleteRequests: n + 1, ...held };
  return baseTransition(failing, { type: "stage_failed", stage: asking, reason: `result: invalid: ${reason}` }, DEFAULT_BOUNDS);
}

const squash = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();

/** Tm1: the shortest quote of the reply a follow-up may rest on, after whitespace is collapsed. */
export const FOLLOW_UP_QUOTE_MIN = 15;
/** Tm1: a quoted request starts with one of these words (or the quote contains a question mark). */
const REQUEST_WORDS = ["can", "could", "would", "will", "please", "tell", "explain", "clarify", "say", "what", "which", "why", "how", "when", "where", "who", "is", "are", "do", "does", "should"];

/** The maintainer's latest reply as written: the last part of the joined answer, without its "Question #<id>: " prefix. */
function latestReply(answer: string): string {
  const parts = answer.split(/(?:^|\n\n)Question #\d+: /);
  return parts[parts.length - 1];
}

/**
 * C2, Tm1, AC-15: a follow-up answers the maintainer's reply, which asked something back. It says so (`follow_up`) and
 * quotes the part of the latest reply it answers: at least FOLLOW_UP_QUOTE_MIN characters, found in that reply as
 * written, and itself a question or a request (a "?" in it, or a first word from REQUEST_WORDS).
 */
function isFollowUp(state: ChainState, q: Question): boolean {
  if (q.follow_up !== true || state.answer === null || q.reply_quote === undefined) return false;
  const quote = squash(q.reply_quote);
  const asks = quote.includes("?") || REQUEST_WORDS.includes(quote.split(" ")[0].replace(/[^a-z]/g, ""));
  return quote.length >= FOLLOW_UP_QUOTE_MIN && asks && squash(latestReply(state.answer)).includes(quote);
}

/** Spec 121 AC-2: `protected_change` is the question check's word alone, so a stage's own value is dropped. */
function ownQuestion(question: Question): Question {
  const own = { ...question };
  delete own.protected_change;
  return own;
}

/**
 * A stage's result carries a question (AC-12, AC-14, AC-15, AC-17). Decide mode comes first (Tm1): only a question marked
 * `new_blocker` goes on, to the question check, which sees the question sent back (CM2); anything else fails the run.
 * Otherwise a follow-up pauses at once, and any other question goes to the check.
 */
function ask(state: ChainState, stage: Stuck, asked: Question, head?: string): Step {
  const question = ownQuestion(asked);
  if (state.decideInput !== null) {
    if (question.new_blocker !== true) return failedInDecideMode(state, stage);
    const incomplete = checkRequest(question);
    if (incomplete !== null) return incompleteRequest(state, stage, incomplete, heldPatch(state, stage, head));
    return run({ ...state, rescueRun: false }, "question-check", {}, { question, askingStage: stage, askingAttempt: state.attempt, ...heldPatch(state, stage, head) });
  }
  const incomplete = checkRequest(question);
  if (incomplete !== null) return incompleteRequest(state, stage, incomplete, heldPatch(state, stage, head));
  if (isFollowUp(state, question)) return pause({ ...state, rescueRun: false, ...heldPatch(state, stage, head) }, question, stage);
  return run({ ...state, rescueRun: false }, "question-check", {}, { question, askingStage: stage, askingAttempt: state.attempt, ...heldPatch(state, stage, head) });
}

/**
 * AC-1: the work a stage left when its result carried a question; review and verify run with a PR bound and hold nothing,
 * and so does a plan run of an owed spec change (spec 353 AC-7).
 */
function heldPatch(state: ChainState, stage: Stuck, head: string | undefined): Pick<ChainState, "heldWork"> | Record<string, never> {
  if (stage === "review" || (stage === "plan" && state.specChange && state.pr)) return {};
  if (!head) throw new Error(`stage_ok of ${stage} without a head (issue ${state.issue})`);
  const branch = branchOf(state);
  const entry = { branch, head };
  return { heldWork: state.heldWork.some((h) => h.branch === branch) ? state.heldWork.map((h) => (h.branch === branch ? entry : h)) : [...state.heldWork, entry] };
}

/** AC-7: a PR bound on the held branch makes the work the PR's. */
function unholdIfBound(state: ChainState): ChainState {
  return heldOn(state, branchOf(state)) ? { ...state, heldWork: withoutHeld(state) } : state;
}

function failedInDecideMode(state: ChainState, stage: Stuck): Step {
  return transition(state, { type: "stage_failed", stage, reason: "escalated in decide mode" });
}

/**
 * A stage succeeded with a decision (not a question): its rescue, decide-mode input and reply are spent (AC-14, AC-18).
 * On the spec track the answered question's id and kind stay until the spec PR merges: its fixes are scope-checked with them.
 */
function settle(state: ChainState, stage: AgentStageName): ChainState {
  const s: ChainState = { ...state, rescueRun: false, rescueFirstRun: false, decideInput: null, decidedQuestion: null, answer: null };
  if (state.track === "issue") Object.assign(s, { answerQuestionId: null, answerQuestionIds: [], answerKind: null });
  // TI1: a spec or fix run that succeeded with answers to record carried every mark (the driver refuses one without).
  if (stage === "spec" || stage === "fix" || state.track === "issue") Object.assign(s, { recordIds: [], recordKind: null });
  if (stage === "fix") s.recordAnswer = false;
  return s;
}

function scopeOf(state: ChainState, event: { stage: string; scope?: ScopeResult }): ScopeResult {
  if (!event.scope) throw new Error(`stage_ok of ${event.stage} without a scope result (issue ${state.issue})`);
  return event.scope;
}

const violationList = (violations: string[]) => violations.map((v) => `- ${v}`).join("\n");

/** Spec 334 AC-1: every conflict fix merges origin/main, since only a head that builds on the PR's head takes a plain push. */
const CONFLICT_GUIDANCE = "The scheduler's attempt to bring origin/main in stopped on this conflict and pushed nothing. Resolving it means pushing a new head that contains origin/main: merge origin/main into this branch, resolve the conflicts in the merge commit, and push with `git push origin HEAD`, without force. Do not rebase, whether or not the branch already holds a merge of main: a rebased head does not build on the pull request's head, so a plain push of it is rejected, and a force-push is forbidden. Returning the head you started from does not end the conflict: the conflict fix runs again.";

/**
 * Spec 024 AC-3 as amended 2026-11-22: a fix that returns the head it started from did not resolve the conflict. It spends
 * a conflict round, not a fix, and the conflict fix runs again, told so; only at MAX_CONFLICT_ROUNDS does the chain escalate.
 * The text claims no check: the driver makes none for a resumed session or held work, though it does before a fresh run,
 * so a gone conflict never reaches this retry.
 */
function conflictUnresolved(state: ChainState, head: string): Step {
  const retry = `The previous fix run returned head ${head} unchanged, which does not end a pending conflict with origin/main. Resolve it and push a new head; do not return this head again.\n\n${state.pendingFixInput ?? ""}`;
  const reason = `conflict still pending: the fix returned head ${head} unchanged`;
  const s = note({ ...state, conflictRounds: state.conflictRounds + 1 }, `fix attempt ${state.attempt}: ${reason}`);
  return conflictRetry(s, reason, retry);
}

/**
 * A conflict round that did not end the conflict (an unchanged head, a failed run): the conflict fix runs again with
 * `retry`, with no escalation step, until MAX_CONFLICT_ROUNDS; `s` has the round counted.
 */
function conflictRetry(s: ChainState, reason: string, retry: string): Step {
  if (s.conflictRounds >= MAX_CONFLICT_ROUNDS) return escalate(s, "fix", `conflict round limit reached (${s.conflictRounds} conflict rounds): ${reason}`, retry);
  return run(s, "fix", { fixInput: retry }, { pendingFixInput: retry, conflictRound: true });
}

/** Spec 024 as amended 2026-11-22: a conflict fix spends a conflict round, never a fix, so it runs even when the fix bound is spent. */
function toConflictFix(state: ChainState, fixInput: string, patch: Partial<ChainState>): Step {
  if (state.conflictRounds >= MAX_CONFLICT_ROUNDS) {
    return escalate({ ...state, ...patch }, "fix", `conflict round limit reached (${state.conflictRounds} conflict rounds)`, fixInput);
  }
  return run(state, "fix", { fixInput }, { ...patch, pendingFixInput: fixInput, conflictRound: true });
}

/** Spec 024 AC-4: whether a fix still owes work that runs even with no conflict left (spec 355 AC-3 reads it too). */
export function owesFixWork(s: ChainState): boolean {
  // Spec 353 AC-6: a planned spec change is owed work too; an unplanned one still needs its plan.
  const plannedChange = s.track === "issue" && s.specChange?.planned === true;
  // Spec 521 AC-3: a scope violation no fix has repaired is owed work.
  const scopeOwed = typeof s.scopeFixOwed === "string" && s.scopeFixOwed !== "";
  return s.recordAnswer || s.recordIds.length > 0 || s.answer !== null || s.decideInput !== null || plannedChange || scopeOwed;
}

/**
 * Spec 024 AC-4 as amended 2026-11-22: no agent is told about a conflict that is gone. The round is spent as a conflict
 * round (not a fix), which is what bounds a conflict that keeps coming and going, on either path. Work the fix still owes
 * (an answer to record, a decision to apply) runs without it.
 */
function conflictGone(state: ChainState): Step {
  const text = `The rebase conflict is gone: origin/main no longer conflicts with head ${state.pr?.head_sha ?? "(no PR)"}.`;
  const s = note({ ...state, conflictPending: false, conflictRounds: state.conflictRounds + 1 }, `${text} No fix ran for it.`);
  if (owesFixWork(s)) {
    // Spec 521 AC-4: the scope fix the conflict displaced runs with its text.
    const scopeText = typeof s.scopeFixOwed === "string" && s.scopeFixOwed !== "" ? `\n\n${s.scopeFixOwed}` : "";
    const input = `${text} Do the work below; there is no conflict to resolve.${scopeText}`;
    // The round is already counted: this run's success spends no fix (it is part of the conflict round).
    return run(s, "fix", { fixInput: input }, { pendingFixInput: input, conflictRound: true });
  }
  const cleared: ChainState = { ...s, rescueRun: false, rescueFirstRun: false, conflictRound: false, pendingFixInput: null };
  // Spec 353 AC-6: an unplanned spec change needs its plan before the PR is verified.
  if (s.track === "issue" && s.specChange) return run(cleared, "plan");
  return { state: { ...cleared, stage: "verify" }, actions: [{ type: "verify" }] };
}

/**
 * Spec 060 AC-6: a fix verdict that the failure's cause lies outside the PR's scope. Honoured only on a spec or design PR,
 * with the head unchanged and every path outside the scope (the driver's `outOfScope`), while blocks remain; otherwise
 * the note says why and the result is applied as a fix.
 */
function outOfScopeVerdict(
  state: ChainState, event: Extract<StageOk, { stage: "fix" }>, head: string, verdict: { cause: string; paths: string[] },
): Step | { note: string } {
  if (state.track === "issue") return { note: "out_of_scope ignored: the issue track's fix may change any file in the plan's scope" };
  if (head !== state.pr?.head_sha) return { note: "out_of_scope ignored: the fix changed the head" };
  if (event.outOfScope && !event.outOfScope.ok) return { note: `out_of_scope ignored: ${event.outOfScope.reason}` };
  if (!state.pendingFixInput?.startsWith("A required check failed:")) return { note: "out_of_scope ignored: the fix is not for a failed required check" };
  if (event.scope && !event.scope.ok) return { note: "out_of_scope ignored: the unchanged head's diff violates the scope" };
  if ((state.blocked?.blocks ?? 0) >= MAX_BLOCKS) return { note: "block bound reached" };
  // Spec 101 AC-5: what the failure spent is returned; the verdict proves it was never a failure of the work.
  const returnedFixes = state.fixes;
  // Only the rescue's own first run hands the rescue back; a later round of a rescue in effect hands back its fixes only.
  const returnRescue = state.rescueRun && state.rescueFirstRun && (state.track === "spec" ? state.specRescues : state.rescues) > 0;
  let noted = note({ ...state, rescueRun: false }, `fix: cause outside the PR's scope: ${verdict.cause} (paths: ${verdict.paths.join(", ")})`);
  noted = {
    ...noted, fixes: 0, unchangedWithoutVerdict: false,
    ...(returnRescue ? { rescueOn: null, rescueFirstRun: false, ...(state.track === "spec" ? { specRescues: state.specRescues - 1 } : { rescues: state.rescues - 1 }) } : {}),
  };
  noted = note(noted, returnRescue ? `block: returned ${returnedFixes} fixes and the rescue spent on main's failure` : `block: returned ${returnedFixes} fixes`);
  return block(noted, { kind: "paths", paths: verdict.paths, main_sha: event.mainSha ?? "", source: "fix" }, verdict.cause);
}

/** Spec 389 AC-4: what a fix is told when the scheduler's check of a spec or design PR's description failed. */
export function descriptionFixText(pr: number, reason: string): string {
  return `The description of pull request #${pr} fails the scheduler's check: ${reason}. Edit the description to correct this, also when this run makes no commit, and change no file for this item. The description of a spec or design pull request holds no closing keyword (\`close\`, \`fix\`, \`resolve\` and their other forms) directly before an issue reference, because GitHub would close that issue when this pull request merges; reword such a sentence so that the keyword no longer stands before the reference.`;
}

/** Spec 537 AC-4: what a fix is told when the scheduler's check of an implementation PR's description failed. */
export function issueDescriptionFixText(pr: number, issue: number, reason: string): string {
  return `The description of pull request #${pr} fails the scheduler's check: ${reason}. Edit the description to correct this, also when this run makes no commit, and change no file for this item. The description of an implementation pull request may hold a closing keyword (\`close\`, \`fix\`, \`resolve\` and their other forms) directly before a reference to its own issue, #${issue}, and before no other issue reference, because GitHub would close that issue when this pull request merges; reword such a sentence so that the keyword no longer stands before the reference.`;
}

/** Spec 353 AC-6: what a fix that applies an owed spec change is told; the driver adds it to the other fix inputs. */
export function specChangeFixText(owed: NonNullable<ChainState["specChange"]>): string {
  return `The spec of this issue was revised to answer the objection below; the revision is merged and the plan updated for it. Bring pull request #${owed.pr} to both the revised spec and the plan. Undo a change to a file the plan no longer lists. When the head already meets both, change nothing and return it.\n\n${owed.objection}`;
}

/**
 * Spec 353 AC-2: a review escalation that only a change of the issue's own spec can settle keeps the implementation PR and
 * sends the objection to the spec agent; null when a condition does not hold, and the ordinary rule applies (AC-3).
 */
function toSpecChange(state: ChainState, event: Extract<StageOk, { stage: "review" }>): Step | null {
  const { spec_change: units, escalation, findings_on_pr } = event.result;
  const pr = state.pr;
  if (!units?.length || escalation?.kind !== "other" || !event.ownSpec || state.track !== "issue" || !pr || state.specRevisions >= MAX_SPEC_REVISIONS) return null;
  const s = settle(state, "review");
  const objection = [
    escalationInput("Review", escalation),
    `Units of the spec that must change: ${units.join(", ")}`,
    ...(findings_on_pr.length ? [`Findings on the pull request:\n${findingList(findings_on_pr)}`] : []),
  ].join("\n");
  const problem = `The review of implementation pull request #${pr.number} (branch issue-${s.issue}, head ${pr.head_sha}) found that this issue's spec must change. The pull request stays open and the chain returns to it after the revised spec merges.\n\n${objection}`;
  const noted = note(s, `review escalated: the spec must change (${units.join(", ")}): ${escalation.question}`);
  return toSpec(noted, "revise", {
    specChange: { pr: pr.number, head_sha: pr.head_sha, units: [...units], objection, planned: false },
    // Spec 352 AC-5: a review that asks for a change leaves no approvals to reuse.
    specProblem: problem, securityPass: false, approvals: null, refusal: null, specRevisions: s.specRevisions + 1,
  });
}

const findingList = (findings: ReviewFinding[]) => findings.map((f, i) => `${i}. [${f.criterion}] ${f.file}:${f.line} ${f.scenario}`).join("\n");

/** Spec 393 AC-3: the claim is kept with the stage, its attempt and its mode, and the check runs; nothing is written on the issue. */
function claimNoChange(state: ChainState, by: "spec" | "plan", claim: NoChangeClaim, head: string | undefined): Step {
  // The claiming run's head is held work for its branch, as for a question, so that a refusal's rerun keeps it (AC-4).
  return run(state, "no-change-check", {}, { ...heldPatch(state, by, head), noChange: { claim, by, attempt: state.attempt, mode: by === "spec" ? state.specMode : null } });
}

/** Spec 393 AC-6: the claim is refused; the claiming stage runs again with the same input, its attempt as before the claim, and no count touched. */
function refuseNoChange(state: ChainState, reasoning: string): Step {
  const kept = state.noChange!;
  const s = note({ ...state, noChange: null, noChangeRefused: true }, `no-change check refused: ${reasoning}`);
  const log: Action = { type: "no_change_log", by: kept.by, ground: kept.claim.ground, outcome: "refused" };
  const next = kept.by === "spec" ? toSpec(s, kept.mode ?? "write", { attempt: kept.attempt }) : run(s, "plan", {}, { attempt: kept.attempt });
  return { state: next.state, actions: [log, ...next.actions] };
}

/** Spec 541 AC-2: the first check found only a bullet on main left; the claim is kept and the spec stage withdraws it, with no count touched. */
function withdrawNoChange(state: ChainState, reasoning: string): Step {
  const kept = state.noChange!;
  const s = note(state, `no-change check: the claim holds, but main still plans the work: ${reasoning}`);
  const log: Action = { type: "no_change_log", by: kept.by, ground: kept.claim.ground, outcome: "withdraw" };
  const next = toSpec(s, "withdraw", { attempt: kept.by === "spec" ? kept.attempt : 1, specProblem: reasoning, noChange: { ...kept, withdrawal: { reasoning, pr: null } } });
  return { state: next.state, actions: [log, ...next.actions] };
}

/** Spec 541 AC-6: the check after the withdrawal refused (or asked for another withdrawal, or failed twice): the spec stage writes, whichever stage claimed. */
function refuseAfterWithdrawal(state: ChainState, reasoning: string): Step {
  const kept = state.noChange!;
  const k = kept.withdrawal!.pr;
  const s = note({ ...state, noChange: null, noChangeRefused: true }, `no-change check refused after withdrawal #${k}: ${reasoning}`);
  const log: Action = { type: "no_change_log", by: kept.by, ground: kept.claim.ground, outcome: "refused" };
  const next = toSpec(s, "write", { attempt: 1, specProblem: `the withdrawal #${k} merged and the no-change check then refused the claim: ${reasoning}` });
  return { state: next.state, actions: [log, ...next.actions] };
}

function stageOk(state: ChainState, event: StageOk): Step {
  switch (event.stage) {
    case "plan": {
      // Spec 393 AC-3: a claim keeps the stage's state as it is: nothing is settled or spent, since a refusal runs the stage again.
      if ("verdict" in event.result && event.result.verdict === "no_change") return claimNoChange(state, "plan", event.result.no_change, event.head);
      if ("escalation" in event.result && event.result.escalation) return ask(state, "plan", event.result.escalation, event.head);
      const s = settle(state, "plan");
      const result = event.result as PlanResult;
      if (result.verdict === "waiting") {
        if (!event.wait) throw new Error("waiting plan requires a checked wait");
        const { issues, dropped, main_sha } = event.wait;
        const reason = result.reason + (dropped.length ? ` Not waited for: ${dropped.map((d) => describeWait(d.issue, d.class)).join("; ")}.` : "");
        return blockOnIssues(s, "plan", { issues, main_sha, reason });
      }
      // Spec 200 AC-6: the driver passes `spec_first` only on the correction track; the spec stage writes a new spec, once.
      if (result.verdict === "spec_first") {
        const problem = `the plan stage moved this issue to the spec-first track: ${result.reason ?? ""}`;
        return toSpec(note(s, problem), "write", { specProblem: problem, correctionRefused: true, plan: null });
      }
      const gate = readyGate(result);
      if (gate.ok) {
        // Spec 353 AC-6: the PR exists, so a fix applies the revised spec and the updated plan to it.
        if (s.specChange) {
          const specChange = { ...s.specChange, planned: true };
          return toFix({ ...s, plan: result, specChange }, specChangeFixText(specChange));
        }
        return run({ ...s, plan: result }, "implement");
      }
      // AC-19: the first gap is answered by the spec stage; a gap after it is a bound hit.
      if (s.specAnswers < MAX_SPEC_ANSWERS) return toSpec(s, "answer", { specProblem: gate.reason, specAnswers: s.specAnswers + 1 });
      return escalate(s, "plan", `spec gap after an answered gap: ${gate.reason}`);
    }
    case "implement":
    case "fix": {
      if (event.result.escalation) return ask(state, event.stage, event.result.escalation, event.head);
      const result = event.result as ImplementResult | { head_sha: string; out_of_scope?: { cause: string; paths: string[] } };
      if (event.stage === "fix" && state.conflictPending && result.head_sha === state.pr?.head_sha) return conflictUnresolved(state, result.head_sha);
      const badBody = event.body && !event.body.ok ? event.body.reason : null;
      if (badBody !== null && "out_of_scope" in result && result.out_of_scope !== undefined) {
        // Spec 389 AC-3: the verdict is not honoured while the description fails; honouring it would block with no fix result left to check.
        state = note(state, "out_of_scope ignored: the pull request's description fails its check");
      } else if (event.stage === "fix" && "out_of_scope" in result && result.out_of_scope !== undefined) {
        const verdict = outOfScopeVerdict(state, event, result.head_sha, result.out_of_scope);
        if ("actions" in verdict) return verdict;
        state = note(state, verdict.note);
      }
      const scope = scopeOf(state, event);
      const pr = event.stage === "implement"
        ? { number: (result as ImplementResult).pr_number, head_sha: result.head_sha }
        : state.pr ? { ...state.pr, head_sha: result.head_sha } : null;
      // Spec 024 as amended 2026-11-22: a conflict fix spends a conflict round, not a fix.
      // The owed work run after a conflict was found gone (`conflictRound` without `conflictPending`) had its round counted then.
      const conflictFix = event.stage === "fix" && (state.conflictPending || state.conflictRound);
      // Spec 406 AC-7: an evidence run after runs that all concluded `success` repairs nothing and spends no fix.
      const freeEvidence = event.stage === "fix" && state.boardEvidenceRun === true && !!state.boardWait && boardAllSuccess(state.boardWait);
      const fixes = event.stage === "fix" && !conflictFix && !freeEvidence ? state.fixes + 1 : state.fixes;
      // Spec 406 AC-1, AC-4, AC-8: the result's request is held on its head; an open wait is dropped, an ended one kept for AC-9; the count belongs to the PR.
      const boardRuns = (result as { board_runs?: BoardRun[] }).board_runs;
      const keptWait = state.boardWait && boardEnded(state.boardWait) ? state.boardWait : null;
      if (state.boardWait && !keptWait) state = note(state, `board wait on ${state.boardWait.head.slice(0, 12)} dropped: the stage returned another head`);
      const conflictRounds = event.stage === "fix" && state.conflictPending ? state.conflictRounds + 1 : state.conflictRounds;
      // Spec 101 AC-3: one re-run per head; only a new head clears it.
      const headUnchanged = event.stage === "fix" && result.head_sha === state.pr?.head_sha;
      const unverdicted = headUnchanged && state.track !== "issue" && (state.pendingFixInput?.startsWith("A required check failed:") ?? false)
        && !("out_of_scope" in result && result.out_of_scope !== undefined);
      if (unverdicted) state = note(state, "fix returned the head unchanged without a verdict");
      // Spec 353 AC-6: the fix that applies the planned spec change settles it; another fix on the issue PR leaves the plan owed.
      const owed = event.stage === "fix" && state.track === "issue" ? state.specChange : null;
      // A fix that returns the same head without the field (a description or scope repair) keeps the request the earlier result made.
      const carriedRequest = !boardRuns && pr && state.pr?.number === pr.number && state.boardRequest?.head === pr.head_sha ? state.boardRequest : null;
      const done = {
        ...unholdIfBound(settle(state, event.stage)), pr, fixes, conflictRounds, conflictPending: false, conflictRound: false,
        checkRerun: headUnchanged ? state.checkRerun : null, checkFixes: event.stage === "fix" ? state.checkFixes ?? null : null, mainRetest: headUnchanged ? state.mainRetest : null, unchangedWithoutVerdict: unverdicted,
        boardRequest: boardRuns && pr ? { head: pr.head_sha, runs: boardRuns } : carriedRequest, boardWait: keptWait, boardEvidenceRun: false,
        boardWaits: event.stage === "implement" && state.pr?.number !== pr?.number ? 0 : state.boardWaits ?? 0,
        ...(owed?.planned ? { specChange: null } : {}),
        // Spec 521 AC-2: a result the gate passes settles the owed scope fix.
        ...(scope.ok ? { scopeFixOwed: null } : {}),
      };
      const bodyText = badBody !== null && pr ? (state.track === "issue" ? issueDescriptionFixText(pr.number, state.issue, badBody) : descriptionFixText(pr.number, badBody)) : null;
      const described = badBody !== null && pr ? note(done, `${event.stage}: the description of PR #${pr.number} fails its check: ${badBody}`) : done;
      if (!scope.ok) {
        const text = `Diff touches files outside the plan's file scope:\n${violationList(scope.violations)}`;
        const noted = note(described, text);
        const input = bodyText === null ? text : `${text}\n\n${bodyText}`;
        // Spec 521 AC-1: the scope fix stays owed, with its input, until a judged head passes the gate.
        const owing = { ...noted, scopeFixOwed: input };
        if (state.scopeViolations >= 1) return escalate(owing, event.stage, "scope violated a second time", input);
        return toFix(owing, input, { scopeViolations: 1 });
      }
      if (bodyText !== null) return toFix(described, bodyText);
      if (owed && !owed.planned) return run({ ...done, pendingFixInput: null }, "plan");
      const asked = unchangedFixRerun(state, headUnchanged, result.head_sha);
      if (asked) {
        const entry = `fix returned the head unchanged; check ${asked.check.check} re-run requested on ${result.head_sha.slice(0, 12)} before the fix is judged`;
        return {
          state: note({ ...done, stage: "verify", pendingFixInput: null, fixRerun: asked.record }, entry),
          actions: [{ type: "rerun_check", id: asked.check.id }, { type: "wait", seconds: PENDING_WAIT_S }],
        };
      }
      return { state: { ...done, stage: "verify", pendingFixInput: null }, actions: [{ type: "verify" }] };
    }
    case "review": {
      const r = event.result;
      // Spec 352 AC-5: a result with findings leaves no reusable evidence, whether or not it routes to a fix.
      const clean = r.verdict === "approve" && r.findings_on_pr.length === 0;
      if (!clean) state = { ...state, approvals: null };
      if (r.verdict === "escalate") {
        // Section 4: the follow-up row comes first (T-minor 2); then kind other is a bound hit with a rescue fix (AC-8).
        if (r.escalation && isFollowUp(state, r.escalation)) return ask(state, "review", r.escalation);
        const revise = toSpecChange(state, event);
        if (revise) return revise;
        if (!r.escalation || r.escalation.kind === "other") {
          return escalate(settle(state, "review"), "fix", `review escalated: ${r.escalation?.question ?? "no escalation object"}`, escalationInput("Review", r.escalation));
        }
        return ask(state, "review", r.escalation);
      }
      const s = settle(state, "review");
      const sensitive = s.sensitive || event.sensitive === true;
      const text = `Review requested changes:\n${findingList(r.findings_on_pr)}`;
      // AC-9: findings from either review on a sensitive diff go through the fix loop; the next round runs both reviews again.
      if (sensitive && r.findings_on_pr.length > 0) return toFix(note({ ...s, securityPass: false }, text), text);
      if (r.verdict !== "approve") return toFix(note({ ...s, securityPass: false }, text), text);
      // Spec 352 AC-1: the evidence is of the review that ran; `securityPass` only routes and proves no security review.
      const approved = clean ? withApproval(s, event.security ? "security" : "normal") : s;
      // C5: on a sensitive diff the normal review's approval is followed by the security review; both must approve.
      if (sensitive && !s.securityPass && !event.security) return run({ ...approved, securityPass: true }, "review", { profile: "security" });
      return { state: { ...approved, stage: "merge", securityPass: false }, actions: [{ type: "merge" }] };
    }
    case "spec": {
      const r = event.result;
      if (r.verdict === "no_change") {
        if (!r.no_change) throw new Error(`spec no_change without a claim (issue ${state.issue})`);
        return claimNoChange(state, "spec", r.no_change, event.head);
      }
      if (r.verdict === "question") {
        if (!r.question) throw new Error(`spec question without a question object (issue ${state.issue})`);
        if (r.question.kind !== "other") return ask(state, "spec", r.question, event.head);
        // AC-14: kind other is not sent to the check; in decide mode it is a failed run like any question.
        if (state.decideInput !== null) return failedInDecideMode(state, "spec");
        return decideYourself({ ...state, rescueRun: false, ...heldPatch(state, "spec", event.head) }, "spec", KIND_OTHER_REASONING, ownQuestion(r.question));
      }
      // Spec 200 AC-3: the driver checked the verdict and put the issue on the correction track; plan runs as after a merged spec PR.
      if (r.verdict === "correction") {
        const s = note(settle(state, "spec"), `correction track: ${r.spec_path ?? ""}`);
        return proceedToPlan({ ...s, heldWork: s.heldWork.filter((h) => h.branch !== `spec-${s.issue}`) }, { ...FRESH, reserved: { spec: null, adr: null } }, (next) => next);
      }
      if (r.pr_number === undefined || r.head_sha === undefined) throw new Error(`spec revised without a PR (issue ${state.issue})`);
      const scope = scopeOf(state, event);
      const done: ChainState = {
        ...unholdIfBound(settle(state, "spec")), pr: { number: r.pr_number, head_sha: r.head_sha }, fixes: 0, conflictRounds: 0, scopeViolations: 0, scopeFixOwed: null, specMode: null,
        pendingFixInput: null, conflictPending: false, checkRerun: null, mainRetest: null, unchangedWithoutVerdict: false,
      };
      if (scope.ok) return { state: { ...done, stage: "verify" }, actions: [{ type: "verify" }] };
      // AC-22: handled like implement's first violation; the fix's second violation follows the spec-track rule.
      const text = `Diff touches files outside the spec PR's scope:\n${violationList(scope.violations)}`;
      return toFix(note(done, text), text, { scopeViolations: 1, scopeFixOwed: text });
    }
    case "design": {
      const r = event.result;
      if (r.verdict === "question") {
        if (!r.question) throw new Error(`design question without a question object (issue ${state.issue})`);
        if (r.question.kind !== "other") return ask(state, "design", r.question, event.head);
        if (state.decideInput !== null) return failedInDecideMode(state, "design");
        return decideYourself({ ...state, rescueRun: false, ...heldPatch(state, "design", event.head) }, "design", KIND_OTHER_REASONING, ownQuestion(r.question));
      }
      if (r.pr_number === undefined || r.head_sha === undefined) throw new Error(`design designed without a PR (issue ${state.issue})`);
      const scope = scopeOf(state, event);
      const done: ChainState = {
        ...unholdIfBound(settle(state, "design")), pr: { number: r.pr_number, head_sha: r.head_sha }, fixes: 0, conflictRounds: 0, scopeViolations: 0, scopeFixOwed: null,
        pendingFixInput: null, conflictPending: false, checkRerun: null, mainRetest: null, unchangedWithoutVerdict: false,
      };
      if (scope.ok) return { state: { ...done, stage: "verify" }, actions: [{ type: "verify" }] };
      const text = `Diff touches files outside the design PR's scope:\n${violationList(scope.violations)}`;
      return toFix(note(done, text), text, { scopeViolations: 1, scopeFixOwed: text });
    }
    case "no-change-check": {
      const kept = state.noChange;
      if (!kept) throw new Error(`no-change check without a claim (issue ${state.issue})`);
      const after = kept.withdrawal && kept.withdrawal.pr !== null;
      if (after && event.result.verdict !== "confirm") return refuseAfterWithdrawal(state, event.result.reasoning);
      if (event.result.verdict === "withdraw") return withdrawNoChange(state, event.result.reasoning);
      if (event.result.verdict === "refuse") return refuseNoChange(state, event.result.reasoning);
      // AC-5: the chain's own branch on origin, the comment and the close, the label, the end; held work is dropped and the numbers released.
      // Spec 541 AC-6: after a withdrawal the claimant's branch is the spec stage's or the plan's, whatever track the chain is on.
      const branch = after ? (kept.by === "plan" ? `issue-${state.issue}` : `spec-${state.issue}`) : branchOf(state);
      return {
        state: { ...state, stage: "done", noChange: null, pr: null, parkedPr: null, specChange: null, heldWork: [], reserved: { spec: null, adr: null } },
        actions: [
          { type: "delete_remote_branch", branch },
          { type: "close_issue", comment: noChangeComment(kept.claim, kept.by, event.result.reasoning, event.model, after ? kept.withdrawal!.pr! : undefined) },
          { type: "label", add: [], remove: [CLAIM_LABEL] },
          { type: "no_change_log", by: kept.by, ground: kept.claim.ground, outcome: "confirmed" },
          { type: "done" },
        ],
      };
    }
    case "question-check": {
      const { question, askingStage } = state;
      if (!question || !askingStage) throw new Error(`question check without a question (issue ${state.issue})`);
      if (event.result.verdict === "incomplete") return incompleteRequest({ ...state, attempt: state.askingAttempt ?? 1 }, askingStage, event.result.reasoning);
      if (event.result.verdict === "send") {
        // C10, spec 138: the check words only question, options and recommendation; the asking stage's kind, request and other fields are kept.
        const worded = event.result.question;
        const sent = worded ? { ...ownQuestion(question), question: worded.question, options: worded.options, recommendation: worded.recommendation } : ownQuestion(question);
        // Spec 121 AC-2: the check's own field, never one inside its wording.
        const marked = event.result.protected_change === true;
        // Spec 303 AC-2: the scheduler's own question, asked from verify, is not a stage's request to change a recorded
        // decision, so its mark is not taken.
        if (marked && askingStage === "verify") {
          return pause(note(state, "the question check marked the scheduler's own question as a protected change; the mark is not taken, since the question asks for an action and its answer only starts verify's window again"), sent, askingStage);
        }
        // Spec 330: the pause, and the conversation an answer opens, carry the asking stage's attempt, not the check's.
        const own = askingStage === "verify" ? state : { ...state, attempt: state.askingAttempt ?? state.attempt };
        return pause(own, marked ? { ...sent, protected_change: true } : sent, askingStage);
      }
      return decideYourself({ ...state, attempt: state.askingAttempt ?? 1 }, askingStage, event.result.reasoning);
    }
  }
}

/**
 * Maintainer direction 2026-11-22, spec 352: a PR GitHub will not merge is mostly one that main moved under after its
 * approval. The next step rebases it (`refusal_rebased` or `rebase_conflict`), and that outcome decides the route: nothing
 * is counted against the conflict budget, and no approval is dropped, before it is known.
 */
function notMergeable(state: ChainState, event: Extract<ChainEvent, { type: "merge_result" }>): Step {
  const detail = event.detail ?? "";
  const pr = state.pr;
  const prior = state.refusal && state.refusal.pr === pr?.number && state.refusal.head_sha === pr?.head_sha ? state.refusal : null;
  const s = note(state, `merge: PR not mergeable:\n${detail}`);
  return {
    state: {
      ...s, stage: "verify", attempt: 1, pendingSince: null, checkRerun: null, mainRetest: null, unchangedWithoutVerdict: false, securityPass: false,
      refusal: {
        phase: "recovering", pr: pr?.number ?? 0, head_sha: pr?.head_sha ?? "", main_sha: event.main_sha ?? null,
        mergeable_state: event.mergeable_state ?? detail, detail, count: prior?.count ?? 0, since: prior?.since ?? null, next_poll_at: null,
      },
    },
    actions: [{ type: "verify" }],
  };
}

/** Spec 352 AC-4: the refusals that rebasing cannot clear go to the stuck-fix ladder. */
function refusalStuck(state: ChainState, why: string): Step {
  const r = state.refusal!;
  const input = `GitHub refuses to merge PR #${r.pr} at head ${r.head_sha}, and rebasing onto origin/main (${r.main_sha ?? "unknown"}) does not move it.\nmergeable_state: ${r.mergeable_state}\nRefusal: ${r.detail}\nFind what keeps the PR from merging and fix it if the cause is in this repository; otherwise change nothing and say so.`;
  return escalate({ ...state, approvals: null, refusal: null }, "fix", `merge refused: ${why}: ${r.detail}`, input);
}

/** Spec 352 AC-2: the rebase outcome, not the refusal, decides the route. */
function refusalRebased(state: ChainState, event: Extract<ChainEvent, { type: "refusal_rebased" }>): Step {
  const r = state.refusal!;
  if (event.after !== r.head_sha) {
    // A new head: verify and fresh reviews. The scheduler's own rebase spends a conflict round, as before.
    const rounds = state.conflictRounds + (event.before !== event.after ? 1 : 0);
    const s: ChainState = { ...state, conflictRounds: rounds, pr: { ...state.pr!, head_sha: event.after }, approvals: null, refusal: null, resumeSession: null };
    if (rounds >= MAX_CONFLICT_ROUNDS) return escalate(s, "fix", `conflict round limit reached (${rounds} conflict rounds): PR not mergeable`, `PR not mergeable:\n${r.detail}`);
    return { state: s, actions: [{ type: "verify" }] };
  }
  const refusal = {
    ...r, phase: "waiting" as const, main_sha: event.main_sha, count: r.count + 1, since: r.since ?? event.at,
    next_poll_at: new Date(Date.parse(event.at) + PENDING_WAIT_S * 1000).toISOString(),
  };
  if (refusal.count >= MAX_UNMOVED_REFUSALS) return refusalStuck({ ...state, refusal }, `${refusal.count} times with the head unchanged`);
  return { state: { ...state, refusal }, actions: [{ type: "wait", seconds: PENDING_WAIT_S }] };
}

/** Spec 352 AC-4: the episode's running time, from its first unmoved recovery, has reached the ceiling. */
function pastRefusalCeiling(r: Refusal, at: string, downtime_ms = 0): boolean {
  return r.since !== null && Date.parse(at) - Date.parse(r.since) - downtime_ms >= VERIFY_PENDING_MAX_H * 3_600_000;
}

/** Spec 352 AC-3, AC-4: the wait ends on a changed head, at the time bound, or on a changed main or mergeable_state. */
function refusalPoll(state: ChainState, event: Extract<ChainEvent, { type: "refusal_poll" }>): Step {
  const r = state.refusal!;
  if (event.merged) return { state: { ...state, stage: "merge" }, actions: [{ type: "merge" }] };
  if (event.head_sha !== r.head_sha) return headMoved(state, event.head_sha);
  if (pastRefusalCeiling(r, event.at, event.downtime_ms)) return refusalStuck(state, `still not merged after ${VERIFY_PENDING_MAX_H} hours`);
  if (event.main_sha !== r.main_sha) return { state: { ...state, refusal: { ...r, phase: "recovering", main_sha: event.main_sha, next_poll_at: null } }, actions: [{ type: "verify" }] };
  if (event.mergeable_state !== r.mergeable_state) return { state: { ...state, refusal: { ...r, phase: "retry", mergeable_state: event.mergeable_state, next_poll_at: null } }, actions: [{ type: "verify" }] };
  const next_poll_at = new Date(Date.parse(event.at) + PENDING_WAIT_S * 1000).toISOString();
  return { state: { ...state, refusal: { ...r, next_poll_at } }, actions: [{ type: "wait", seconds: PENDING_WAIT_S }] };
}

/** Spec 352 AC-5: nothing judged on the old head carries over: no approval, and no waiting session that a review of the new head would resume. */
function headMoved(state: ChainState, head_sha: string): Step {
  state = boardDroppedFor(state, head_sha);
  return { state: { ...state, stage: "verify", checkRerun: null, mainRetest: null, unchangedWithoutVerdict: false, pendingSince: null, securityPass: false, approvals: null, refusal: null, resumeSession: null, pr: { ...state.pr!, head_sha } }, actions: [{ type: "verify" }] };
}

/** Spec 406 AC-6: a request or an open wait on another head is dropped, with a note; the runs already dispatched are left to end. */
function boardDroppedFor(state: ChainState, head_sha: string): ChainState {
  const openWait = state.boardWait && !boardEnded(state.boardWait) ? state.boardWait : null;
  // A queued evidence fix has not recorded its completed wait yet. If the branch advances, abandon that fix too:
  // its input promises to start on C, and must not survive into verification or a later fix on the new head.
  // The ended wait itself stays: it is the chain's last board wait, and AC-9 compares its head with the tree a later stage reads.
  const staleEvidence = state.boardEvidenceRun === true && state.boardWait?.head !== head_sha;
  const stale = (state.boardRequest && state.boardRequest.head !== head_sha) || (openWait && openWait.head !== head_sha) || staleEvidence;
  if (stale) return { ...note(state, `board runs dropped: the head moved to ${head_sha.slice(0, 12)}`), boardRequest: null, boardWait: openWait ? null : state.boardWait, ...(staleEvidence ? { boardEvidenceRun: false, pendingFixInput: null } : {}) };
  return state;
}

/** The name and entry of the latest failed-check history entry (spec 056 AC-2), or nulls. */
function lastCheckFailure(s: ChainState): { name: string | null; entry: string } {
  const entry = [...s.history].reverse().find((h) => h.startsWith("A required check failed:\n")) ?? "";
  return { name: entry ? entry.split("\n")[1] ?? null : null, entry };
}

/**
 * Spec 060 AC-4: a pause without a question. The state is `blocked` (the claim goes, the worktree stays), one finding
 * carries the cause to the filer, the issue is told, and the driver writes the record. The driver fills `since`.
 */
function block(state: ChainState, condition: Exclude<BlockCondition, { kind: "board" | "issues" }>, cause?: string, own?: Finding): Step {
  const { name, entry } = lastCheckFailure(state);
  const check = condition.kind === "main_green" ? condition.check : name;
  const track = state.track;
  const where = condition.kind === "paths" ? condition.paths.join(", ") : `origin/main ${condition.main_sha}`;
  const blocks = (state.blocked?.blocks ?? 0) + 1;
  const them = condition.kind === "paths" && condition.paths.length > 1 ? "any of them" : "it";
  const why = condition.kind === "paths"
    ? `a change to ${condition.paths.join(", ")} on main (${them})`
    : `check ${condition.check} to be green on origin/main`;
  // Spec 404 AC-5: on the issue track the check also fails on main; the text says that.
  const onMain = condition.kind === "main_green" && track === "issue";
  const text = onMain
    ? `The required check \`${check}\` fails on this implementation PR and on origin/main ${condition.main_sha} too, so the chain spends no fix on it. The PR stays open on its branch; the chain waits for check ${check} to be green on origin/main, then rebases the PR and verifies again. The failure on main has been filed as a finding.`
    : `The required check${check ? ` \`${check}\`` : ""} fails on this ${track} PR for a cause outside its scope, so the chain spends no fix on it. The PR stays open on its branch; the chain waits for ${why}, then rebases the PR and verifies again. The cause has been filed as a finding.`;
  // Spec 125 AC-6: paths a fix named are a guess, so the comment says when the block ends at the latest.
  const latest = condition.kind === "paths" && condition.source === "fix"
    ? ` If main has not changed ${them} after 24 hours of scheduler running time, the chain rebases and verifies again anyway (block ${blocks} of ${MAX_BLOCKS}).`
    : "";
  return {
    state: endRefusalEpisode({
      ...state, stage: "blocked", pendingFixInput: null, pendingSince: null,
      blocked: { on: condition, since: null, check, main_sha: condition.main_sha, blocks },
    }),
    actions: [
      {
        type: "finding", stage: "fix",
        finding: own ?? {
          what: onMain ? `required check ${check} fails on origin/main and on an implementation PR` : `required check ${check ?? "(unnamed)"} fails on a ${track} PR for a cause outside its scope`, where,
          evidence: [entry, cause].filter(Boolean).join("\n\n") || state.history.slice(-1).join("\n"),
          noticed_how: `verify of PR #${state.pr?.number ?? "?"} on the ${track} track`,
          stops_pipeline: true,
        },
      },
      // Spec 070 AC-3: no check failed here, so the comment says what is missing.
      { type: "comment", text: (own ? `This PR changes firmware and cannot be tested on the board yet: ${own.where} does not exist on its branch. The PR stays open; the chain waits for main to gain it, then rebases the PR and verifies again. This has been filed as a finding.` : text + latest).replaceAll("@", "(at)") },
      { type: "block", condition, ...(cause ? { cause } : {}) },
    ],
  };
}

/**
 * Spec 390 AC-1, AC-2: a wait on other issues, started by a stage that settled its own run first. It is not a block on
 * main (`blocks` is kept), asks nobody, and past MAX_WAITS is the asking stage's bound hit.
 */
export function blockOnIssues(state: ChainState, stage: Stuck, wait: { issues: number[]; main_sha: string; reason: string }): Step {
  const issues = [...new Set(wait.issues)].sort((a, b) => a - b);
  if (!issues.length) throw new Error("blockOnIssues: no issue to wait for");
  const names = issues.map((n) => `#${n}`).join(", ");
  if ((state.waits ?? 0) >= MAX_WAITS) {
    return escalate(state, stage, `waited ${MAX_WAITS} times and asks to wait again for ${names}: ${wait.reason}`);
  }
  const waits = (state.waits ?? 0) + 1;
  const condition: BlockCondition = { kind: "issues", issues, main_sha: wait.main_sha };
  const next = note(state, `${stage}: waiting for ${names}: ${wait.reason}`);
  const text = `This issue waits for other issues: ${names}. ${wait.reason} The chain holds no slot while it waits and plans this issue again when they are closed (wait ${waits} of ${MAX_WAITS}).`;
  return {
    state: endRefusalEpisode({ ...next, waits, stage: "blocked", blocked: { on: condition, since: null, check: null, main_sha: wait.main_sha, blocks: state.blocked?.blocks ?? 0 } }),
    actions: [{ type: "comment", text: text.replaceAll("@", "(at)") }, { type: "block", condition }],
  };
}

/** Spec 070 AC-3, AC-5: the blocks of a firmware PR at the board gate. */
function firmwareBlock(state: ChainState, stop: NonNullable<Extract<ChainEvent, { type: "checks" }>["firmware"]>, bounds: Bounds): Step {
  if (stop.block === "workflow") {
    return block(state, { kind: "paths", paths: [stop.path], main_sha: stop.main_sha, source: "gate" }, undefined, {
      what: `firmware PR #${state.pr?.number} cannot be tested on the board: ${stop.path} does not exist`,
      where: stop.path,
      evidence: `Spec 070 section 8 (the HIL job contract) says what the workflow must do. The PR's firmware files:\n${stop.files.join("\n")}`,
      noticed_how: `verify of PR #${state.pr?.number}`,
    });
  }
  let s = state;
  if (stop.bricked) {
    const bricks = (state.board_bricks ?? 0) + 1;
    s = { ...state, board_bricks: bricks };
    if (bricks >= (bounds.boardBricks ?? 2)) return abandon(note(s, `the PR's firmware bricked the test board ${bricks} times`), "fix");
  }
  const condition: BlockCondition = { kind: "board", main_sha: stop.main_sha };
  return {
    state: endRefusalEpisode({ ...s, stage: "blocked", pendingFixInput: null, pendingSince: null, blocked: { on: condition, since: null, check: null, main_sha: stop.main_sha, blocks: s.blocked?.blocks ?? 0 } }),
    actions: [
      { type: "comment", text: `This PR changes firmware and waits for the test board, which is ${stop.status}. The chain keeps the PR on its branch and verifies it again once the board is back.` },
      { type: "block", condition },
    ],
  };
}

/** AC-17: the question the verify bound raises after the re-run and the investigating fix. */
function neverReported(pr: number, names: string): Question {
  return {
    kind: "capability",
    question: `A required check never reported on PR #${pr}: ${names}. The scheduler re-ran it and a fix investigated its workflow; it stayed pending for another ${VERIFY_PENDING_MAX_H} hours.`,
    // C9: only what agents cannot do is the maintainer's; dropping an obsolete check is a change agents make in a reviewed PR.
    options: [
      { label: "fixed, re-check", cost: `you fix the cause outside the repository (runner, app permissions, workflow settings); verify waits up to ${VERIFY_PENDING_MAX_H} more hours` },
    ],
    recommendation: "fixed, re-check, once the cause outside the repository is fixed",
  };
}

/** Spec 387 AC-3: GitHub's draft refusal, ignoring case, whitespace and terminal punctuation; a message that merely contains "draft" does not match. */
export function isDraftRefusal(message: string | null | undefined): boolean {
  return (message ?? "").trim().replace(/\s+/g, " ").replace(/[.!\s]+$/, "").toLowerCase() === "pull request is still a draft";
}

/** Spec 387 AC-5: the capability question a readiness failure raises; its options are actions the maintainer has done. */
function readinessQuestion(e: Extract<ChainEvent, { type: "readiness_failed" }>): Question {
  return {
    kind: "capability",
    question: `PR #${e.pr} in ${e.repository} is a draft and the scheduler could not mark it ready for review. Attempted: ${e.operation}. Failure: ${e.failure}`,
    options: [
      { label: "PR marked ready", cost: `you mark PR #${e.pr} ready for review in ${e.repository}; verify then rechecks it and every gate` },
      { label: "App can mark it ready again", cost: `you restore the App's ability to mark a pull request ready for review in ${e.repository}; verify retries` },
    ],
    recommendation: "PR marked ready, the quickest way to carry on",
  };
}

function readinessFailed(state: ChainState, e: Extract<ChainEvent, { type: "readiness_failed" }>): Step {
  const noted = note({ ...state, refusal: null, approvals: null }, `PR #${e.pr} is a draft and could not be made ready: ${e.operation}: ${e.failure}`);
  return run(noted, "question-check", {}, { question: readinessQuestion(e), askingStage: "verify", askingAttempt: null, pendingSince: null });
}

function draftCleared(state: ChainState): Step {
  const s = note({ ...state, refusal: null, approvals: null, pendingSince: null }, "the PR was a draft and is ready for review; the draft-only refusal episode is cleared and verify runs again");
  return { state: s, actions: [{ type: "verify" }] };
}

/** Spec 424 AC-5: one more fix charged to `check` (for HIL, a failed test in common); another failure starts its own count. */
function attributeFix(prev: ChainState["checkFixes"], check: string, tests: string[] | null, fresh: boolean): NonNullable<ChainState["checkFixes"]> {
  const same = !fresh && prev && prev.check === check && (tests === null || (prev.tests ?? []).some((t) => tests.includes(t)));
  return { check, tests, fixes: same ? prev!.fixes + 1 : 1 };
}

/** Spec 424 AC-5: a block on main returns the fixes charged to the same failure (not below 0), never the rescue. */
function refundFixes(s: ChainState, check: string, tests: string[] | null): ChainState {
  const cf = s.checkFixes;
  if (s.track !== "issue" || !cf || cf.check !== check) return s;
  if (tests !== null && !(cf.tests ?? []).some((t) => tests.includes(t))) return s;
  return note({ ...s, fixes: Math.max(0, s.fixes - cf.fixes), checkFixes: null }, `block: returned ${cf.fixes} fixes`);
}

/** Spec 440 AC-3: the finding for a HIL failure on an update head that is left uncounted. */
function hilUncountedFinding(pr: number, head: string, name: string, tests: string[], run: number | undefined, mainSha: string, evidence: string): Action {
  return {
    type: "finding", stage: "fix",
    finding: {
      what: `HIL check ${name} failed ${tests.join(", ")} on a head whose patch passed it before the update from main`,
      where: `PR #${pr} head ${head}, HIL check run ${run}`, evidence,
      noticed_how: `verify of PR #${pr} on the issue track, after the scheduler's merge of origin/main ${mainSha}`,
    },
  };
}

/** Spec 424 AC-2, AC-3: the block of a counted HIL failure that main's latest run shares; the comment, the retest of main's run and the finding are its own. */
function blockOnHil(failed: ChainState, name: string, mh: NonNullable<Extract<ChainEvent, { type: "checks" }>["mainHil"]>, common: string[]): Step {
  const tests = common.join(", ");
  const line = `check ${name} also fails ${tests} on origin/main's last run ${mh.run_id} (${mh.sha}); blocked until main's run passes them or main moves`;
  const noted = refundFixes(note(failed, line), name, common);
  const finding: Finding = {
    what: `HIL check ${name} fails ${tests} on origin/main's last run and on an implementation PR`, where: `origin/main ${mh.sha}, workflow run ${mh.run_id}`,
    evidence: lastCheckFailure(failed).entry || line, noticed_how: `verify of PR #${failed.pr?.number ?? "?"} on the issue track`, stops_pipeline: true,
  };
  const step = block(noted, { kind: "main_green", check: name, main_sha: mh.mainSha ?? mh.sha, run_sha: mh.sha, tests: common, main_run: mh.run_id }, undefined, finding);
  const comment = `The HIL check ${name} fails ${tests} on this PR and on origin/main's last run (workflow run ${mh.run_id}), so the chain spends no fix on it. The PR stays open on its branch; the chain waits for main's run to pass them or main to move, then rebases the PR and verifies again. The failure has been filed as a finding.`;
  const actions: Action[] = [];
  for (const a of step.actions) {
    if (a.type === "comment") actions.push({ type: "comment", text: comment });
    else if (a.type === "block") actions.push({ type: "retest_main", check: name, sha: mh.sha, run_id: mh.run_id }, a);
    else actions.push(a);
  }
  return { state: step.state, actions };
}

function verifyChecks(state: ChainState, event: Extract<ChainEvent, { type: "checks" }>, bounds: Bounds): Step {
  if (event.firmwareBehind || event.firmware || !state.fixRerun?.awaiting) return verifyChecksRead(state, event, bounds);
  const judged = judgeFixRerun(state, { status: event.status, failed: event.failed, passed: event.passed, failedId: event.failedId });
  const step = verifyChecksRead(judged.state, event, bounds);
  return { state: step.state, actions: [...judged.actions, ...step.actions] };
}

function verifyChecksRead(state: ChainState, event: Extract<ChainEvent, { type: "checks" }>, bounds: Bounds): Step {
  const checked = { ...state, sensitive: event.sensitive };
  if (event.firmwareBehind) {
    // Spec 293 AC-3: nothing is counted or blocked; the head is about to change.
    const { path, main_sha } = event.firmwareBehind;
    const s = note({ ...checked, stage: "verify", checkRerun: null, mainRetest: null, unchangedWithoutVerdict: false }, `firmware gate: ${path} is on origin/main ${main_sha} and not on this branch, which was cut before main gained it; rebasing onto origin/main`);
    return { state: s, actions: [{ type: "rebase_push" }, { type: "verify" }] };
  }
  if (event.firmware) return firmwareBlock(checked, event.firmware, bounds);
  if (event.status === "pending") {
    // Spec 352 AC-4: an authorized retry stays inside its refusal episode's ceiling; no new pending window replaces it.
    if (checked.refusal && pastRefusalCeiling(checked.refusal, event.at, event.refusal_downtime_ms)) {
      return refusalStuck({ ...checked, pendingSince: null }, `still not merged after ${VERIFY_PENDING_MAX_H} hours`);
    }
    const since = checked.pendingSince ?? event.at;
    // Spec 097 AC-1: GitHub runs no workflow on a PR that conflicts with main, so its checks are not waited on. The branch is
    // rebased and pushed (spec 060's rebase_push); a conflict comes back as spec 024's rebase_conflict, else verify polls again.
    if (event.conflicts) return { state: { ...checked, pendingSince: since }, actions: [{ type: "rebase_push" }, { type: "wait", seconds: PENDING_WAIT_S }] };
    // Spec 100 AC-7: only time the scheduler was running and not paused counts.
    if (Date.parse(event.at) - Date.parse(since) - (event.downtime_ms ?? 0) < VERIFY_PENDING_MAX_H * 3_600_000) {
      return { state: { ...checked, pendingSince: since }, actions: [{ type: "wait", seconds: PENDING_WAIT_S }] };
    }
    if (!checked.pr) throw new Error(`verify without a PR (issue ${state.issue})`);
    const sha = checked.pr.head_sha;
    const names = event.pending?.length ? event.pending.join(", ") : "(not named)";
    if (!checked.checksRerun) {
      const input = `Required checks ${names} have been pending for ${VERIFY_PENDING_MAX_H} hours on ${sha}; the scheduler has re-run those it could. Investigate why they never report: the workflow files and triggers that should produce them, and whether each check has a run. Fix the cause if it is in this repository; otherwise change nothing and say so. If a check is obsolete (nothing produces it any more and nothing it guards remains), record a finding that names its \`required_checks\` entry in agents/scheduler.yaml for removal, a change agents make in their own reviewed PR; do not edit that file here.`;
      const next = toFix(checked, input, { checksRerun: true, pendingSince: null });
      return { state: next.state, actions: [{ type: "rerun_checks", sha }, ...next.actions] };
    }
    return run(checked, "question-check", {}, { question: neverReported(checked.pr.number, names), askingStage: "verify", askingAttempt: null, pendingSince: null });
  }
  // Verify moves on: the window closes, and a reply that resumed verify is no longer an input (AC-18).
  const moved: ChainState = { ...checked, pendingSince: null, checksRerun: false, answer: null, securityPass: false };
  // Spec 406 AC-3: a failed check drops the request; the fix that follows is told why the runs were not dispatched.
  // The request stays in the state until the fix that follows starts, so a check that is re-run or waited for first does not lose it.
  const request = event.status === "failed" ? state.boardRequest ?? null : null;
  const requestText = request ? `\n\nThe board runs the last result asked for (${request.runs.map(boardCheckName).join(", ")}) were not dispatched because that check failed on ${request.head}.` : "";
  if (state.track === "issue") Object.assign(moved, { answerQuestionId: null, answerQuestionIds: [], answerKind: null, recordIds: [], recordKind: null });
  if (event.status === "failed") {
    if (event.hilRun !== undefined) moved.hilJudged = event.hilRun;
    const log = event.log ?? "(no log excerpt)";
    const name = log.split("\n")[0];
    let failed = note(moved, checkFailureEntry(log, event.lead));
    // Spec 404 AC-2: on every track. Spec 060 AC-2: failed on main too, so the PR cannot clear it. Spec 126 AC-1: at MAX_BLOCKS the chain does not block
    // again; the re-run and the fix below run, so every path still ends.
    const main = event.main?.failed.includes(name) ? event.main : null;
    const atBound = (state.blocked?.blocks ?? 0) >= MAX_BLOCKS;
    const hilFailed = event.hilRun !== undefined;
    if (state.track === "issue") {
      // Spec 424 AC-5: a completed result that shows the attributed check passed, or (HIL) fails only other tests, ends the attribution.
      const cf = state.checkFixes;
      if (cf) {
        // A passed check clears either kind: a HIL attribution too, when the HIL check passed on a head whose required check failed.
        const cleared = (event.passed ?? []).includes(cf.check)
          || (cf.tests !== null && hilFailed && name === cf.check && (event.hilTests ?? []).length > 0 && !(event.hilTests ?? []).some((t) => cf.tests!.includes(t)));
        if (cleared) failed = { ...failed, checkFixes: null };
      }
      // Spec 424 AC-4: one re-run per failed check per head before any fix or block on main, whatever main shows.
      const rerunHead = state.pr?.head_sha ?? null;
      const rerunDone = rerunHead !== null && state.checkReruns?.head === rerunHead ? state.checkReruns.checks : [];
      // Spec 440: an update head is one the scheduler built from an approved head by merging main, the patch unchanged.
      const upd = state.mainUpdate;
      const updateHead = !!state.pr && !!upd && upd.pr === state.pr.number && upd.head === state.pr.head_sha && upd.patch_unchanged === true;
      const tests = event.hilTests ?? [];
      const uncounted = (): Action[] => tests.length > 0 && state.pr && upd ? [hilUncountedFinding(state.pr.number, state.pr.head_sha, name, tests, event.hilRun, upd.main_sha, lastCheckFailure(failed).entry)] : [];
      if (rerunHead !== null && !rerunDone.includes(name)) {
        const asked: Action[] = !hilFailed && event.failedId !== undefined ? [{ type: "rerun_check", id: event.failedId }] : [];
        // AC-1: the first failure on an update head is recorded and filed; a head that is not one has no record.
        const record = !hilFailed ? {} : { hilUnconfirmed: updateHead ? { head: rerunHead, runs: [tests] } : null };
        return {
          state: note({ ...failed, ...record, checkReruns: { head: rerunHead, checks: [...rerunDone, name] } }, `check ${name} failed; re-run requested once`),
          actions: [...(hilFailed && updateHead ? uncounted() : []), ...asked, { type: "wait", seconds: PENDING_WAIT_S }],
        };
      }
      // AC-2: a second failure in other tests than the first gets one more run, with no fix and no comparison with main.
      const rec = state.hilUnconfirmed;
      if (hilFailed && updateHead && rerunHead !== null && rec && rec.head === rerunHead && rec.runs.length === 1
        && rec.runs[0].length > 0 && tests.length > 0 && !tests.some((t) => rec.runs[0].includes(t))) {
        const kept = { ...failed, checkFixes: state.checkFixes };
        if (state.checkFixes === undefined) delete kept.checkFixes;
        return {
          state: note({ ...kept, hilUnconfirmed: { head: rerunHead, runs: [...rec.runs, tests] } },
            `check ${name} failed ${tests.join(", ")} on this head, which failed ${rec.runs[0].join(", ")} before and differs from an approved head only by the update from main; one more run requested`),
          actions: [...uncounted(), { type: "wait", seconds: PENDING_WAIT_S }],
        };
      }
      // AC-2: the HIL check blocks only when main's latest result fails a test the PR fails too.
      const mh = event.mainHil;
      const common = hilFailed && mh && !mh.passed ? (event.hilTests ?? []).filter((t) => mh.tests.includes(t)) : [];
      if (mh && common.length > 0) {
        if (!atBound) return blockOnHil(failed, name, mh, common);
        failed = note(failed, `check ${name} also fails on origin/main ${mh.sha}; block bound reached (${MAX_BLOCKS} blocks), so the fix runs`);
      }
    }
    if (main && !atBound) {
      return block(refundFixes(note(failed, `check ${name} also fails on origin/main ${main.sha}; blocked until main is green on it`), name, null), { kind: "main_green", check: name, main_sha: main.sha });
    }
    // Spec 398 AC-3, AC-4: main's result for this check is old or on its way; main is re-tested or waited for before the PR's re-run.
    const mm = event.main;
    if (mm && !atBound && !mm.failed.includes(name)) {
      const since = state.mainRetest?.since ?? event.at;
      if ((mm.stale ?? []).includes(name) && state.mainRetest?.asked !== mm.sha) {
        return {
          state: note({ ...moved, mainRetest: { asked: mm.sha, since } }, `check ${name} failed; its last result on origin/main ${mm.sha} is more than 24 hours old, re-run of main's run requested once`),
          actions: [{ type: "retest_main", check: name, sha: mm.sha }, { type: "wait", seconds: PENDING_WAIT_S }],
        };
      }
      if ((mm.pending ?? []).includes(name) && Date.parse(event.at) - Date.parse(since) < MAIN_WAIT_MAX_S * 1000) {
        const waiting = state.mainRetest ? moved : note({ ...moved, mainRetest: { asked: null, since } }, `check ${name} failed; waiting for its run on origin/main ${mm.sha}`);
        return { state: waiting, actions: [{ type: "wait", seconds: PENDING_WAIT_S }] };
      }
    }
    // AC-3: one re-run per head before the fix; spec 404 AC-4: the issue track has none.
    const head = state.pr?.head_sha ?? null;
    if ((state.track === "spec" || state.track === "design") && head !== null && state.checkRerun !== head && event.failedId !== undefined) {
      return {
        state: note({ ...moved, checkRerun: head }, `check ${name} failed; re-run requested once`),
        actions: [{ type: "rerun_check", id: event.failedId }, { type: "wait", seconds: PENDING_WAIT_S }],
      };
    }
    const bounded = main ? note(failed, `check ${name} also fails on origin/main ${main.sha}; block bound reached (${MAX_BLOCKS} blocks), so the fix runs`) : failed;
    const fixed = toFix({ ...(request ? { ...bounded, boardRequest: null } : bounded), pendingFixHead: bounded.pr?.head_sha ?? null, pendingFixCheck: !hilFailed && event.failedId !== undefined ? { check: name, id: event.failedId } : null }, `A required check failed:\n${log}${requestText}`);
    if (state.track !== "issue" || !fixed.actions.some((a) => a.type === "run_stage" && a.stage === "fix")) return fixed;
    // Spec 424 AC-5: this fix is charged to the failed check (a rescue that began now starts the count again in its own budget).
    const tests = hilFailed ? event.hilTests ?? [] : null;
    const fresh = fixed.state.rescueFirstRun && !state.rescueFirstRun;
    return { state: { ...fixed.state, checkFixes: attributeFix(failed.checkFixes, name, tests, fresh) }, actions: fixed.actions };
  }
  // Spec 352 AC-1: after a refused merge, approvals of this head that cover it are not asked for again.
  if (moved.refusal && approvalsCover(moved)) return { state: { ...moved, checkFixes: null, stage: "merge" }, actions: [{ type: "merge" }] };
  return run({ ...moved, checkFixes: null }, "review", reviewProfile(moved));
}

/** Spec 406 AC-2 to AC-8: the step the driver took on a board request or wait, in the state's terms. */
function boardStep(state: ChainState, event: Extract<ChainEvent, { type: "board" }>, bounds: Bounds): Step {
  // Spec 566 AC-3: the driver sends a board event only on green checks; refused and dropped reach verifyChecks as green, which judges there.
  if ((event.action === "wait" || event.action === "evidence") && state.fixRerun?.awaiting) {
    const judged = judgeFixRerun(state, { status: "green" });
    const step = boardStep0(judged.state, event, bounds);
    return { state: step.state, actions: [...judged.actions, ...step.actions] };
  }
  return boardStep0(state, event, bounds);
}

function boardStep0(state: ChainState, event: Extract<ChainEvent, { type: "board" }>, bounds: Bounds): Step {
  const noted = event.note ? note(state, event.note) : state;
  const base: ChainState = {
    ...noted, boardRequest: null, boardWait: event.wait ?? noted.boardWait ?? null, boardWaits: (noted.boardWaits ?? 0) + (event.counted ? 1 : 0),
    sensitive: event.sensitive, pendingSince: null, checksRerun: false,
  };
  const comment: Action[] = event.comment ? [{ type: "pr_comment", text: event.comment, claimFirst: true }] : [];
  if (event.action === "refused" || event.action === "dropped") {
    const step = verifyChecks(base, { type: "checks", status: "green", sensitive: event.sensitive, at: event.at }, bounds);
    return { state: step.state, actions: [...comment, ...step.actions] };
  }
  if (event.action === "wait") {
    const dispatch: Action[] = [];
    if (event.dispatch !== undefined && event.wait) dispatch.push({ type: "board_dispatch", run: event.wait.entries[event.dispatch]!.run });
    return { state: { ...base, stage: "verify" }, actions: [...dispatch, ...comment, { type: "wait", seconds: PENDING_WAIT_S }] };
  }
  const input = event.input ?? "";
  const evidence = { boardEvidenceRun: true };
  const step = base.boardWait && boardAllSuccess(base.boardWait) ? run(base, "fix", { fixInput: input }, { conflictRound: false, ...evidence, pendingFixInput: input }) : toFix(base, input, evidence);
  return { state: step.state, actions: [...comment, ...step.actions] };
}

/** Spec 352 AC-1: adds a completed, successful review of the active head to its evidence. */
function withApproval(state: ChainState, which: "normal" | "security"): ChainState {
  const pr = state.pr;
  if (!pr) return state;
  const prior = state.approvals?.pr === pr.number && state.approvals.head_sha === pr.head_sha ? state.approvals : null;
  return { ...state, approvals: { pr: pr.number, head_sha: pr.head_sha, normal: prior?.normal ?? false, security: prior?.security ?? false, [which]: true } };
}

function approvalsCover(s: ChainState): boolean {
  const a = s.approvals;
  return !!a && a.pr === s.pr?.number && a.head_sha === s.pr.head_sha && a.normal && (!s.sensitive || a.security);
}

type PostMergeGate = NonNullable<Extract<ChainEvent, { type: "merge_result" }>["specGate"]>;

/** The counters a merged spec or design PR starts the next stage with. */
const FRESH: Partial<ChainState> = {
  fixes: 0, conflictRounds: 0, conflictRound: false, scopeViolations: 0, scopeFixOwed: null, planFailures: 0, implementFailures: 0, conflictPending: false, pendingFixInput: null, pendingFixCheck: null, fixRerun: null, pendingSince: null, checksRerun: false, checkRerun: null, mainRetest: null, unchangedWithoutVerdict: false,
  rescueRun: false, rescueOn: null, rescueFirstRun: false, specProblem: null, specMode: null, decideInput: null, decidedQuestion: null, answer: null, answerQuestionId: null, answerQuestionIds: [], answerKind: null,
  recordIds: [], recordKind: null,
  recordAnswer: false, securityPass: false,
};

/** The gates passed on origin/main: the issue's plan runs (or, for a parked issue PR, the fix that applies the decision). */
function proceedToPlan(state: ChainState, fresh: Partial<ChainState>, after: (next: Step) => Step): Step {
  // 2026-11-22: a rescue on the issue branch (a parked issue PR's, or a rescued plan's that went to the spec stage) comes back
  // with it; the rescue of the spec or design branch ends with that branch's merged PR.
  const rescueOn = state.rescueOn === `issue-${state.issue}` ? state.rescueOn : null;
  const base: ChainState = { ...state, ...fresh, designProblem: null, track: "issue", rescueOn };
  if (state.parkedPr) {
    // Spec 353 AC-5: an owed spec change updates the plan for the same PR before any fix.
    if (state.specChange) return after(toPlan({ ...base, pr: state.parkedPr, parkedPr: null }));
    return after(toFix({ ...base, pr: state.parkedPr, parkedPr: null },
      `Apply the maintainer's decision to ${state.answerQuestionIds.map((id) => `question #${id}`).join(", ")}, now recorded on main. Read it in the spec and the top designs, then change this PR to follow it.`));
  }
  return after(toPlan({ ...base, pr: null, plan: null }));
}

/** Spec 353 AC-5: with a spec change owed, a rescue on the issue branch outlasts the design run that comes before the plan. */
function keptRescue(state: ChainState): Partial<ChainState> {
  return state.specChange && state.rescueOn === `issue-${state.issue}` ? { rescueOn: state.rescueOn } : {};
}

/** Spec 541 AC-6: the withdrawal merged; in place of the post-merge gates the check runs again on the kept claim, on a fresh two-attempt count. */
function withdrawalMerged(state: ChainState): Step {
  const kept = state.noChange!;
  const k = state.pr!.number;
  const deleteBranch: Action = { type: "delete_branch", branch: branchOf(state) };
  const next = run(note(state, `withdrawal #${k} merged; the no-change check runs again on the kept claim`), "no-change-check", {}, {
    pr: null, specMode: null, specProblem: null, noChange: { ...kept, withdrawal: { reasoning: kept.withdrawal!.reasoning, pr: k } },
  });
  return { state: next.state, actions: [deleteBranch, ...next.actions] };
}

/** AC-4: after a spec PR merges, spec-present and the UI-design gate ran again on origin/main. The chain is not done, except for a split (spec 031 AC-9, spec 075), which closes the issue and ends done. */
function specMerged(state: ChainState, gate: PostMergeGate): Step {
  const deleteBranch: Action = { type: "delete_branch", branch: branchOf(state) };
  // T4: a merged spec PR on this chain carried the unrecorded answer (the driver refused one without its mark).
  const fresh: Partial<ChainState> = { ...FRESH, pendingAnswer: null };
  const after = (next: Step): Step => ({ state: next.state, actions: [deleteBranch, ...next.actions] });
  if (gate.ok) return proceedToPlan(state, fresh, after);
  if (gate.gate === "spec-present") {
    // Spec 031 AC-9: a split. The stage wrote a sub-design with its children and a README.md pointer instead of a spec; its work now lives in the children's issues.
    if (gate.specDirReadme && gate.designTouched) {
      // Spec 353 AC-8: the parked PR's work now belongs to the children; its commits are saved as it closes.
      const closeParked: Action[] = state.parkedPr ? [{ type: "close_pr", pr: state.parkedPr.number, branch: `issue-${state.issue}`, comment: `Closed by the scheduler: the spec stage split this work into the design \`${gate.design ?? "docs/designs/"}\`, now merged.` }] : [];
      const comment = `The spec stage split this work into the design \`${gate.design ?? "docs/designs/"}\`, now merged. Its children are filed as issues by the scheduler from the design's \`## Children\` section, so this issue is closed.`;
      return {
        state: { ...state, ...fresh, stage: "done", pr: null, parkedPr: null, specChange: null, heldWork: [] },
        actions: [deleteBranch, ...closeParked, { type: "close_issue", comment }, { type: "label", add: [], remove: [CLAIM_LABEL] }, { type: "done" }],
      };
    }
    return after(escalate({ ...state, pr: null, specProblem: gate.reason, specMode: "write" }, "spec", `spec-present failed after merge: ${gate.reason}`));
  }
  // Spec 029 AC-1: the UI design is missing on main, so the design stage runs with the gate's reason, on a fresh revision count.
  return after(toDesign(note({ ...state, ...fresh, ...keptRescue(state), pr: null }, `spec merged, UI-design gate failed: ${gate.reason}`), { designProblem: gate.reason, designRevisions: 0 }));
}

/** Spec 029 AC-4: after a design PR merges the gates ran again on origin/main; a failing UI-design gate is another design run until the bound, then the spec agent revises. */
function designMerged(state: ChainState, gate: PostMergeGate, bounds: Bounds): Step {
  const deleteBranch: Action = { type: "delete_branch", branch: branchOf(state) };
  const after = (next: Step): Step => ({ state: next.state, actions: [deleteBranch, ...next.actions] });
  if (gate.ok) return proceedToPlan(state, FRESH, after);
  const merged: ChainState = { ...state, ...FRESH, ...keptRescue(state), pr: null };
  if (gate.gate === "spec-present") {
    return after(escalate({ ...merged, specProblem: gate.reason, specMode: "write" }, "spec", `spec-present failed after the design merge: ${gate.reason}`));
  }
  const noted = note(merged, `design PR merged but the UI-design gate still fails: ${gate.reason}`);
  const failed = state.designRevisions + 1;
  if (failed < bounds.designRevisions) return after(toDesign(noted, { designProblem: gate.reason, designRevisions: failed }));
  const revise = designToSpecRevise({ ...noted, designRevisions: failed }, gate.reason);
  return after(revise ?? abandon(noted, "design"));
}

const KIND_STRENGTH: Question["kind"][] = ["other", "capability", "technical", "product"];
const strongest = (a: Question["kind"] | null, b: Question["kind"]): Question["kind"] => (a !== null && KIND_STRENGTH.indexOf(a) > KIND_STRENGTH.indexOf(b) ? a : b);

/**
 * AC-18: the routes of the five `paused` rows of spec section 4. T3: a reply to a question asked while an earlier answer
 * was still unspent adds to it: every id is kept, the texts are joined, and the strongest kind routes and is recorded.
 */
function answered(state: ChainState, event: Extract<ChainEvent, { type: "answered" }>): Step {
  const { question, askingStage: asking } = state;
  if (!question || !asking) throw new Error(`paused without a question (issue ${state.issue})`);
  const id = event.questionId;
  const reply = `Question #${id}: ${event.answer}`;
  const ids = [...state.answerQuestionIds, id];
  const answer = state.answer === null ? reply : `${state.answer}\n\n${reply}`;
  // Spec 121 AC-3: the answer to a question the check marked as asking to change a recorded maintainer decision is a
  // decision whatever its kind, and routes as a product answer does. Spec 303 AC-3: never for a question asked from
  // verify, whose answer only starts verify's window again.
  const marked = asking !== "verify" && question.protected_change === true;
  const routed = marked ? "product" : question.kind;
  // TI1: a product or technical answer must be recorded, and so must a follow-up's answer while the decision it
  // completes is unrecorded. The kind that routes is the strongest of the answers still to record, not of answers
  // already recorded: a later capability answer on a spec PR is not a decision to record.
  const decisionKind = routed === "product" || routed === "technical" ? routed : null;
  const recordable = decisionKind !== null || (question.follow_up === true && state.recordIds.length > 0);
  const recordKind = recordable ? (strongest(state.recordKind, decisionKind ?? state.recordKind!) as "product" | "technical") : state.recordKind;
  const recordIds = recordable ? [...new Set([...state.recordIds, id])] : state.recordIds;
  const before = state.answer ?? state.pendingAnswer?.text ?? null;
  const pendingAnswer: PendingAnswer | null = recordable
    ? {
      ids: [...new Set([...(state.pendingAnswer?.ids ?? []), ...recordIds])],
      kind: strongest(state.pendingAnswer?.kind ?? null, recordKind!) as "product" | "technical",
      text: before === null ? reply : `${before}\n\n${reply}`,
    }
    : state.pendingAnswer;
  // Tm2: an answer ends decide mode; the stage runs again with the answer, not the earlier reasoning.
  const next: ChainState = {
    ...state, answer, answerQuestionId: id, answerQuestionIds: ids, answerKind: strongest(state.answerKind, routed), recordIds, recordKind,
    pendingAnswer, question: null, decideInput: null, decidedQuestion: null,
  };
  const s = marked
    ? note(next, `question #${id} asked to change a protected statement: its answer is recorded in the document that holds the statement, and the spec PR that records it may edit a top design in full`)
    : next;
  if (asking === "spec") return resume(s, "spec", {}, s.specMode === "decide" ? (s.track === "spec" && s.noChange?.withdrawal && s.noChange.withdrawal.pr === null ? "withdraw" : "write") : undefined);
  // A capability answer is not a decision unless it changes a protected statement (spec 121 AC-3): the asking stage
  // runs again with it, and nothing is recorded.
  if (!recordable) return resume(s, asking);
  const decision = `${question.question}\nAnswer: ${event.answer}`;
  const marks = recordIds.map((r) => `(maintainer answer, question #${r})`).join(", ");
  if (asking === "review" || asking === "fix") {
    // On a spec PR the decision is recorded in that PR; there is no issue PR to park.
    if (s.track === "design") {
      // The design PR's scope is design/ only: the decision is recorded by the spec agent first, and the design is redone after its merge.
      const next = toSpec(s, "record", { pr: null });
      const close: Action[] = s.pr ? [{ type: "close_pr", pr: s.pr.number, branch: branchOf(s), comment: "Closed by the scheduler: a maintainer decision is recorded in the spec first, and the design is redone after." }] : [];
      return { state: next.state, actions: [...close, ...next.actions] };
    }
    if (s.track === "spec") {
      // Spec 397 AC-4: a product answer also gets its design-tree entry in this spec PR.
      const entry = recordKind === "product" ? `, and add its entry under "## Later decisions" in docs/design-tree.md (the question, the options offered, the decision with the same mark, and why)` : "";
      return toFix(s, `Record the maintainer's decision in this spec PR, marked ${marks}${entry}, then apply it:\n${decision}`);
    }
    if (recordKind === "product") return toSpec({ ...s, parkedPr: s.pr, pr: null }, "record");
    return toFix(s, `Record the maintainer's decision as an ADR under docs/decisions/, marked ${marks}, then apply it:\n${decision}`, { recordAnswer: true });
  }
  return toSpec(s, "record");
}

/**
 * A release (liveness, C7 chain errors). AC-21: a released spec track frees `spec-<issue>` for the next spec PR, and a
 * parked issue PR is closed so the next claim can open `issue-<issue>`. An unrecorded answer stays in the ledger (T4).
 */
function releaseClaim(state: ChainState, why: string, text: string, gate: string | null, reason: string, extra: Action[] = []): Step {
  const closeComment = `Closed by the scheduler: the claim was released ${why}.`;
  const closes: Action[] = [];
  if (state.track !== "issue") {
    closes.push(state.pr ? { type: "close_pr", pr: state.pr.number, branch: branchOf(state), comment: closeComment } : { type: "delete_branch", branch: branchOf(state) });
  }
  if (state.parkedPr) closes.push({ type: "close_pr", pr: state.parkedPr.number, branch: `issue-${state.issue}`, comment: closeComment });
  return {
    state: { ...state, stage: "released", ...(state.track !== "issue" ? { pr: null } : {}), parkedPr: null, heldWork: [] },
    actions: [
      ...closes,
      { type: "comment", text },
      { type: "label", add: [], remove: [CLAIM_LABEL] },
      ...extra,
      ...(gate ? [{ type: "notify" as const, gate, label: "", text }] : []),
      { type: "release", reason, savePatch: true },
    ],
  };
}

/** The stage a chain error is charged to (C7): the agent stage it was in or waiting to resume, else fix (verify, merge) or plan. */
export function stuckOf(s: ChainState): Stuck {
  const stage = s.stage === "waiting" ? s.resumeStage : s.stage;
  if (stage === "question-check") return s.askingStage && s.askingStage !== "verify" ? s.askingStage : "fix";
  if (stage === "no-change-check") return s.noChange?.by ?? "plan";
  if (stage === "plan" || stage === "implement" || stage === "review" || stage === "fix" || stage === "spec" || stage === "design") return stage;
  return s.stage === "claimed" ? "plan" : "fix";
}

/** C7: the driver failed on this chain again and again. The first time the claim is released with the error; after that the issue is abandoned. */
function chainError(state: ChainState, error: string): Step {
  // Spec 015 AC-11: "(counted)" marks a release recorded since spec 015 (genuine, or past the outage ceiling), never forgiven.
  const s = note({ ...state, chainFailures: null }, `chain error in ${state.stage} (counted): ${error}`);
  if (s.chainErrors >= MAX_CHAIN_ERRORS) return abandon(s, stuckOf(s));
  const shown = clip(error).replaceAll("@", "(at)");
  const text = [
    "Claim released: the scheduler failed on this issue repeatedly. The last error:",
    "",
    "```", shown, "```",
    "",
    "Uncommitted work was saved as a patch in the scheduler state directory. The issue is claimed again on a later poll; another release like this abandons it.",
  ].join("\n");
  const finding: Action = {
    type: "finding", stage: stuckOf(s),
    finding: { what: "chain released after repeated scheduler errors", where: `issue #${s.issue}, stage ${state.stage}`, evidence: error, noticed_how: "scheduler chain error" },
  };
  return releaseClaim({ ...s, chainErrors: s.chainErrors + 1 }, "after repeated scheduler errors", text, "chain_error", "chain error", [finding]);
}

/** Spec 352 AC-5: approvals and a refusal episode never outlive the PR and head they were made on. */
export function keyed(state: ChainState): ChainState {
  const off = (e: { pr: number; head_sha: string } | null | undefined) => !!e && (e.pr !== state.pr?.number || e.head_sha !== state.pr.head_sha);
  const staleUpdate = !!state.mainUpdate && (state.mainUpdate.pr !== state.pr?.number || state.mainUpdate.head !== state.pr.head_sha);
  // Spec 482 AC-8: the record that the head was stacked once goes with the head, as approvals of another head do.
  const onceOff = !!state.stackedOnce && (state.stackedOnce.pr !== state.pr?.number || state.stackedOnce.head !== state.pr.head_sha);
  if (onceOff) state = { ...state, stackedOnce: null };
  return off(state.approvals) || off(state.refusal) || staleUpdate
    ? { ...state, approvals: off(state.approvals) ? null : state.approvals, refusal: off(state.refusal) ? null : state.refusal, mainUpdate: staleUpdate ? null : state.mainUpdate, ...(staleUpdate ? { hilUnconfirmed: null } : {}) }
    : state;
}

/**
 * Spec 482 AC-4, AC-5: a stacked state leaves the path only through the undo. `stack_undone` is valid for a stacked state in
 * verify, review, merge, or a wait that resumes review. Any other event whose ordinary result is no longer stacked with its
 * hold on the path (or starts a fix, a rebase, a pause or a block, or refuses a merge) is not applied: the stack is undone
 * with reason `left`, and an event that ends the claim is then applied to the restored state.
 */
export function transition(state:ChainState,event:ChainEvent,bounds:Bounds=DEFAULT_BOUNDS):Step {
 if(event.type==='stack_undone'){
  if(!isStacked(state)||!stackStage(state))invalid(state,event);
  return undoneStep(state,event);
 }
 const step=plainTransition(state,event,bounds);
 // Spec 486 AC-1, AC-8: the merge of P is no undo in any track; the stack ends with the merge.
 if(isStacked(state)&&event.type==='merge_result'&&event.status==='merged')return {...step,state:{...step.state,stack:null,stackKept:null}};
 if(!isStacked(state)||staysStacked(step))return step;
 const undone=undoneStep(state,{type:'stack_undone',reason:'left',firstParent:false,cause:describeLeave(event)});
 if(event.type==='liveness_expired'||event.type==='chain_error')return plainTransition(undone.state,event,bounds);
 return undone;
}

/** Spec 482 AC-4: whether the ordinary result of `event` leaves the stack's path; a speculative call, the machine has no side effects. */
export function leavesStack(state:ChainState,event:ChainEvent,bounds:Bounds=DEFAULT_BOUNDS):boolean{
 if(!isStacked(state)||event.type==='stack_undone')return false;
 if(event.type==='merge_result'&&event.status==='merged')return false;
 try{return !staysStacked(plainTransition(state,event,bounds));}catch{return false;}
}

const stackStage=(s:ChainState):boolean=>["verify","review","merge"].includes(s.stage)||(s.stage==="waiting"&&s.resumeStage==="review");

function staysStacked(step:Step):boolean{
 const s=step.state;
 if(s.stage==="done")return true;
 if(!isStacked(s)||!holdOnPath(s)||s.refusal)return false;
 return !step.actions.some(a=>a.type==="rebase_push"||a.type==="pause"||a.type==="block"||(a.type==="run_stage"&&a.stage!=="review"));
}

/** Spec 482 AC-4: one line that names the event and what it reported. */
export function describeLeave(event:ChainEvent):string{
 switch(event.type){
  case "checks": return event.status==="failed"?`checks failed: ${(event.failed&&event.failed.length?event.failed.join(", "):event.log?.split("\n")[0])||"a required check"}`:`checks ${event.status}${event.conflicts?" (the pull request conflicts with main)":""}${event.firmware?" (board gate)":""}`;
  case "stage_ok": {
   const r=event.result as unknown as {verdict?:string;findings_on_pr?:{what?:string}[];escalation?:{question?:string}};
   if(r.escalation)return `${event.stage} asked a question: ${String(r.escalation.question??"").split("\n")[0]}`;
   return `${event.stage}${event.stage==="review"?(event.security?" (security)":""):""}: ${r.verdict??"result"}${r.findings_on_pr?.length?`; finding: ${r.findings_on_pr[0]?.what??""}`:""}`;
  }
  case "stage_failed": return `${event.stage} failed: ${event.reason}`;
  case "merge_result": return `merge ${event.status}${event.detail?`: ${event.detail}`:""}`;
  case "verify_scope_failed": return `scope failed: ${event.scope.violations.join(", ")}`;
  case "head_moved": return `the head moved to ${event.head_sha.slice(0,12)}`;
  case "chain_error": return `chain error: ${event.error}`;
  default: return event.type;
 }
}

/** Spec 482 AC-5 step 2: the state the undo leaves; `event.firstParent` and the kept approvals decide whether approvals return. */
function undoneStep(state:ChainState,event:Extract<ChainEvent,{type:'stack_undone'}>):Step{
 const s=state.stack!,pr=state.pr!,k=stackKeptCounts(state)?state.stackKept!:null,a=k?.approvals??null;
 const restore=!!k&&event.firstParent&&!!a&&a.pr===pr.number&&a.head_sha===s.before&&a.normal&&(!state.sensitive||a.security);
 const lines=[`stack undone (${event.reason}): the branch returns from ${s.head.slice(0,12)} to ${s.before.slice(0,12)}`,...(event.cause?[`the stack was undone by: ${event.cause}`]:[])];
 const dropped=boardDroppedFor(state,s.before);
 const reset:Partial<ChainState>={pr:{...pr,head_sha:s.before},stack:null,stackKept:null,mergeHold:null,stackedOnce:{pr:pr.number,head:s.before},
  securityPass:false,pendingSince:null,checksRerun:false,checkRerun:null,hilJudged:null,hilUnconfirmed:null,mainRetest:null,unchangedWithoutVerdict:false,refusal:null,resumeSession:null,
  mainUpdateScope:null,resumeStage:null,postponedUntil:null};
 const base=lines.reduce((st,l)=>note(st,l),dropped);
 if(restore){
  const mu=k!.mainUpdate&&k!.mainUpdate.pr===pr.number&&k!.mainUpdate.head===s.before?k!.mainUpdate:null;
  return {state:keyed({...base,...reset,stage:"merge",approvals:a,mainUpdate:mu}),actions:[{type:"merge"}]};
 }
 return {state:keyed({...base,...reset,stage:"verify",attempt:1,approvals:null,mainUpdate:null}),actions:[{type:"verify"}]};
}

/** Spec 516 AC-1: `pendingFixHead` lives only as long as a check-failure `pendingFixInput`; any other input clears it. */
function plainTransition(state:ChainState,event:ChainEvent,bounds:Bounds):Step {
 const step=plainTransition0(state,event,bounds);
 const input=step.state.pendingFixInput;
 if(input&&input.startsWith(CHECK_FAILURE_PREFIX)){
  return step.state.pendingFixHead===undefined?{...step,state:{...step.state,pendingFixHead:null}}:step;
 }
 return step.state.pendingFixHead===null?step:{...step,state:{...step.state,pendingFixHead:null}};
}

function plainTransition0(state:ChainState,event:ChainEvent,bounds:Bounds):Step {
 const step=routed(state,event,bounds);
 // Provenance is narrower than approval evidence: any fix, non-approval,
 // external movement, restoration, or change of track ends the scoped handoff.
 const invalidated = event.type !== "main_update" && (
   event.type === "head_moved" || event.type === "refusal_rebased" || event.type === "unblocked" ||
   event.type === "rebase_conflict" || step.state.stage === "fix" ||
   step.state.track !== state.track || ["done", "released", "abandoned"].includes(step.state.stage) ||
   (event.type === "stage_ok" && event.stage === "review" &&
     (event.result.verdict !== "approve" || event.result.findings_on_pr.length > 0))
 );
 return {...step,state:withoutEndedHold(keyed(invalidated ? { ...step.state, mainUpdate: null, hilUnconfirmed: null } : step.state))};
}

/** Spec 439 AC-5 (a), (b): a hold lives only on its pull request and head, in verify, review, merge, or a wait that resumes review. */
export function holdOnPath(state: ChainState): boolean {
  const h = state.mergeHold;
  if (!h) return false;
  if (!state.pr || h.pr !== state.pr.number || h.head !== state.pr.head_sha) return false;
  return ["verify", "review", "merge"].includes(state.stage) || (state.stage === "waiting" && state.resumeStage === "review");
}
export function withoutEndedHold(state: ChainState): ChainState {
  return state.mergeHold && !holdOnPath(state) ? { ...state, mergeHold: null } : state;
}

function routed(state:ChainState,event:ChainEvent,bounds:Bounds):Step {
 // Spec 313 AC-2: a postponed turn is no failed turn; the ordinary rule waits, and the state keeps the conversation.
 if(state.conversation&&(event.type==='stage_ok'||(event.type==='stage_failed'&&!event.postpone))){
  const c=state.conversation;
  const result=event.type==='stage_ok'?event.result as unknown as {conversation?:string;decision?:string;escalation?:Question}:null;
  if(result?.escalation&&isFollowUp(state,result.escalation))return pause({...state,conversation:null},ownQuestion(result.escalation),c.asking);
  if(result?.conversation==='settled'||c.retried){
   const decision=result?.conversation==='settled'?result.decision??null:null;
   return {state:{...c.next,decision,conversation:null,resumeSession:null},actions:[{type:'thread_reply',text:decision?`Settled: ${decision.split('\n')[0]}; recording it next`:'Settled: continuing with your answer'},...c.actions]};
  }
  return {state:{...state,conversation:{...c,retried:true}},actions:[{type:'thread_reply',text:`The ${c.asking} run failed; the chain retries`},{type:'run_stage',stage:c.asking,attempt:state.attempt,conversation:true}]};
 }
 const next=baseTransition(state,event,bounds);
 if(event.type==='answered'&&state.resumeSession&&state.askingStage!=='verify'){
  const asking=state.askingStage!;
  const action=next.actions.find(a=>a.type==='run_stage');
  if(!action||(action.type==='run_stage'&&action.stage!==asking)){
   return {state:{...next.state,stage:asking,track:state.track,pr:state.pr,specMode:state.specMode,attempt:state.attempt,askingStage:asking,conversation:{asking,retried:false,next:{...next.state,resumeSession:null},actions:next.actions},resumeSession:state.resumeSession,timeoutRetries:0},actions:[{type:'run_stage',stage:asking,attempt:state.attempt,conversation:true}]};
  }
 }
 // Issue #663: a postponed run failed nothing and spent nothing; the answer stays in the state for the run after the wait.
 if(state.answer&&(event.type==='stage_ok'||event.type==='stage_failed')&&!(event.type==='stage_failed'&&event.postpone)&&!(event.type==='stage_ok'&&'escalation' in event.result&&event.result.escalation)&&!next.actions.some(a=>a.type==='pause')&&next.state.stage!=='question-check'&&event.stage!=='no-change-check'&&!(event.type==='stage_ok'&&(event.result as {verdict?:string}).verdict==='no_change')){
  const result=event.type==='stage_ok'?event.result as unknown as {pr_number?:number}:null;
  const text=event.type==='stage_failed'?`The ${event.stage} run failed; the chain retries`:event.stage==='spec'&&result?.pr_number?`Done: recorded in PR #${result.pr_number}`:'Done: continuing with your answer';
  next.actions.unshift({type:'thread_reply',text});
 }
 return next;
}

function baseTransition(state: ChainState, event: ChainEvent, bounds: Bounds): Step {
  if (event.type === "liveness_expired" || event.type === "chain_error") {
    if (ENDED.includes(state.stage)) invalid(state, event);
    if (event.type === "chain_error") return chainError(state, event.error);
    const text = "Claim released: no run in flight and no activity for the liveness window. Uncommitted work was saved as a patch in the scheduler state directory.";
    return releaseClaim(state, "by liveness", text, null, "liveness expired");
  }
  // Spec 352 AC-5, spec 406 AC-7: neither a review nor an evidence fix starts on a different head.
  if (event.type === "head_moved" && (state.stage === "review" || (state.stage === "fix" && state.boardEvidenceRun === true))) return headMoved(state, event.head_sha);
  if (event.type === "rebase_conflict") {
    if (!["plan", "implement", "review", "fix", "verify", "merge"].includes(state.stage)) invalid(state, event);
    // Spec 352 AC-2: a refused merge whose rebase conflicts spends the refusal's conflict round too, as it always has.
    if (state.refusal?.phase === "recovering") state = { ...state, conflictRounds: state.conflictRounds + 1, approvals: null, refusal: null };
    // Spec 024 AC-5: the entry the escalation record explains itself with; the fix input alone is overwritten by the next.
    const noted = note(state, `origin/main conflicted before ${state.stage}, on head ${state.pr?.head_sha ?? "(no PR)"}:\n${event.detail}`);
    // Spec 097 AC-2: raised from verify, the pending window ends; the fix's head gets a new one.
    return toConflictFix(noted, `origin/main conflicts with this branch:\n${event.detail}\n\n${CONFLICT_GUIDANCE}`, { conflictPending: true, pendingSince: null });
  }
  if (event.type === "conflict_gone") {
    if (state.stage !== "fix" || !state.conflictPending) invalid(state, event);
    return conflictGone(state);
  }
  if (event.type === "stage_failed") {
    if (event.stage !== state.stage) invalid(state, event);
    if (event.head !== undefined && event.stage !== "implement") invalid(state, event);
    // AC-27: before every other failure rule; a postponed rescue stays a rescue and nothing is spent or noted.
    if (event.postpone) {
      if (!POSTPONABLE.includes(state.stage)) invalid(state, event);
      return { state: { ...state, stage: "waiting", resumeStage: event.stage, postponedUntil: null }, actions: [event.until ? { type: "wait", seconds: POSTPONE_WAIT_S, until: event.until } : { type: "wait", seconds: POSTPONE_WAIT_S }] };
    }
    // AC-7: the asking stage failing is a failed attempt; the question check's own failures keep the work.
    let failed = event.stage === state.askingStage ? { ...state, heldWork: withoutHeld(state) } : state;
    if (event.stage === "implement") {
      // Spec 053 AC-2, AC-3: the stopped run's commits replace the branch's entry; a failure without them drops a carried one.
      const issueBranch = `issue-${state.issue}`;
      const rest = failed.heldWork.filter((h) => !(h.branch === issueBranch && (event.head !== undefined || h.carried !== undefined)));
      failed = { ...failed, heldWork: event.head === undefined ? rest : [...rest, { branch: issueBranch, head: event.head, carried: event.reason }] };
    }
    const s = note(failed, `${event.stage} attempt ${state.attempt} failed: ${event.reason}`);
    // Spec 169 AC-1: a first wall-clock timeout runs the same stage again, before any rule that counts the failure.
    // Spec 393 AC-4: a timeout of the no-change check is one of its two failed runs, not an uncounted rerun.
    if (event.timeout && event.stage !== "no-change-check" && s.timeoutRetries < MAX_TIMEOUT_RETRIES) {
      const again = note(s, `${event.stage} attempt ${state.attempt}: stage timeout, run again without counting it`);
      return rerun(again, event.stage, s.pendingFixInput ?? event.reason, { attempt: s.attempt, timeoutRetries: s.timeoutRetries + 1 });
    }
    // Spec 024 as amended 2026-11-22: a failed conflict fix spends a conflict round, never an escalation step below the cap.
    if (event.stage === "fix" && (s.conflictPending || s.conflictRound)) {
      return conflictRetry({ ...s, conflictRounds: s.conflictRounds + 1 }, `conflict fix failed: ${event.reason}`, s.pendingFixInput ?? event.reason);
    }
    if (s.rescueRun && event.stage !== "question-check" && event.stage !== "no-change-check") return escalate(s, event.stage, `rescue run failed: ${event.reason}`, s.pendingFixInput ?? event.reason);
    switch (s.stage) {
      case "plan":
        if (s.planFailures === 0) return run(s, "plan", {}, { planFailures: 1, attempt: 2 });
        return escalate(s, "plan", `failed twice: ${event.reason}`);
      case "implement":
        if (s.implementFailures === 0) return run(s, "implement", {}, { implementFailures: 1, attempt: 2 });
        return escalate(s, "implement", `failed twice: ${event.reason}`);
      case "review":
        if (s.attempt === 1) return run(s, "review", reviewProfile(s), { attempt: 2 });
        return escalate(s, "review", `failed twice: ${event.reason}`);
      case "fix":
        return escalate(s, "fix", `failed: ${event.reason}`, s.pendingFixInput ?? event.reason);
      case "spec":
        if (s.attempt === 1) return toSpec(s, s.specMode ?? "write", { attempt: 2 });
        return escalate(s, "spec", `failed twice: ${event.reason}`);
      case "design":
        if (s.attempt === 1) return toDesign(s, { attempt: 2 });
        return escalate(s, "design", `failed twice: ${event.reason}`);
      case "no-change-check": {
        // Spec 393 AC-4: a failed run is run once more; a second failure is a refusal.
        if (s.attempt === 1) return run(s, "no-change-check", {}, { attempt: 2 });
        if (s.noChange?.withdrawal && s.noChange.withdrawal.pr !== null) return refuseAfterWithdrawal(s, `the no-change check did not complete: ${event.reason}`);
        return refuseNoChange(s, `the no-change check did not complete: ${event.reason}`);
      }
      case "question-check": {
        if (!s.askingStage) throw new Error(`question check without an asking stage (issue ${state.issue})`);
        if (s.attempt === 1) return run(s, "question-check", {}, { attempt: 2 });
        // AC-12: a bound hit for the stage that asked.
        return escalateAsker({ ...s, attempt: s.askingAttempt ?? 1 }, s.askingStage, `question check failed twice: ${event.reason}`, s.question);
      }
      default:
        invalid(state, event);
    }
  }
  if (event.type === "stage_ok") {
    if (event.stage !== state.stage) invalid(state, event);
    return stageOk(state, event);
  }

  switch (state.stage) {
    case "claimed":
      // AC-19: a missing or incomplete spec starts at the spec stage.
      if (event.type === "start") {
        if (state.specProblem) return toSpec(state, "write");
        // Spec 029 AC-1: a missing design starts the design stage; an unrecorded answer is recorded by the spec stage first, and its merge then finds the design missing.
        if (state.designProblem) return state.pendingAnswer ? toSpec(state, "record") : toDesign(state);
        return toPlan(state);
      }
      break;
    case "waiting":
      if (event.type === "start" && state.resumeStage) {
        // Spec 313 AC-3: a postponed turn runs again as the first try did; the work-mode entries below would change the
        // state it is judged in (a rescue fix, the spec stage's answer and mode).
        if (state.conversation) return { state: { ...state, stage: state.resumeStage, resumeStage: null }, actions: [{ type: "run_stage", stage: state.resumeStage, attempt: state.attempt, conversation: true }] };
        if (state.resumeStage === "spec") return toSpec(state, state.specMode ?? "write", { attempt: state.attempt });
        if (state.resumeStage === "design") return toDesign(state, { attempt: state.attempt });
        if (state.resumeStage === "fix" && owedFixStale(state) && !heldOn(state, branchOf(state))) return verifyMovedHead({ ...state, stage: "fix" });
        const extra = state.resumeStage === "fix" && state.pendingFixInput ? { fixInput: state.pendingFixInput }
          : state.resumeStage === "review" ? reviewProfile(state) : {};
        return run(state, state.resumeStage, extra, { attempt: state.attempt });
      }
      break;
    case "verify":
      if (event.type === "verify_scope_failed") {
        const text = `Diff touches files outside the plan's file scope:\n${violationList(event.scope.violations)}`;
        const noted = note({ ...state, mainUpdate: null, hilUnconfirmed: null, mainUpdateScope: null }, text);
        const owing = { ...noted, scopeFixOwed: text };
        if (state.scopeViolations >= 1) return escalate(owing, "fix", "scope violated a second time", text);
        return toFix(owing, text, { scopeViolations: 1 });
      }
      if (event.type === "checks") return verifyChecks(state, event, bounds);
      if (event.type === "board") return boardStep(state, event, bounds);
      if (event.type === "readiness_failed") return readinessFailed(state, event);
      if (event.type === "draft_cleared") return draftCleared(state);
      // Spec 352 AC-5: synchronization saw another head; it is bound, and verified, before anything else.
      if (event.type === "head_moved") return headMoved(state, event.head_sha);
      if (event.type === "refusal_rebased" && state.refusal?.phase === "recovering") return refusalRebased(state, event);
      if (event.type === "refusal_poll" && state.refusal?.phase === "waiting") return refusalPoll(state, event);
      break;
    case "merge":
      if (event.type === "main_update") {
        if (!state.pr || state.pr.head_sha !== event.before) invalid(state, event);
        const mainUpdate = approvalsCover(state) ? {
          pr: state.pr.number, approved_head: event.before, head: event.after,
          base: event.base, main_sha: event.main_sha, patch_unchanged: event.patch_unchanged,
          security: state.approvals!.security,
        } : null;
        return { state: { ...state, stage: "verify", attempt: 1,
          pr: { ...state.pr, head_sha: event.after }, mainUpdate, mainUpdateScope: event.after,
          approvals: null, refusal: null, resumeSession: null, securityPass: false,
          pendingSince: null, checksRerun: false, checkRerun: null, hilJudged: null, hilUnconfirmed: null,
          mainRetest: null, unchangedWithoutVerdict: false,
          // Spec 439 AC-1: the update takes the hold; the holder's own earlier `since` is kept.
          mergeHold: { pr: state.pr.number, head: event.after, since: event.holdSince ?? event.at },
        }, actions: [{ type: "verify" }] };
      }
      if (event.type === "stacked") {
        if (!state.pr || state.pr.head_sha !== event.before || isStacked(state)) invalid(state, event);
        const pr = state.pr;
        return { state: { ...state, stage: "verify", attempt: 1,
          pr: { ...pr, head_sha: event.after }, approvals: null, refusal: null, resumeSession: null, securityPass: false,
          pendingSince: null, checksRerun: false, checkRerun: null, hilJudged: null, hilUnconfirmed: null,
          mainRetest: null, unchangedWithoutVerdict: false, mainUpdate: null, mainUpdateScope: null,
          stack: { pr: pr.number, before: event.before, head: event.after, base: event.base, base_pr: event.base_pr, base_issue: event.base_issue,
            main_sha: event.main_sha, since: event.at, patch_unchanged: event.patch_unchanged, judged_paths: null },
          stackKept: { pr: pr.number, head: event.before, approvals: state.approvals ?? null, mainUpdate: state.mainUpdate ?? null,
            review_record: event.review_record, security_review_record: event.security_review_record },
          mergeHold: { pr: pr.number, head: event.after, since: event.at },
        }, actions: [{ type: "verify" }] };
      }
      if (event.type === "merge_result") {
        if (event.status === "merged") {
          const gate = event.specGate ?? { ok: false as const, gate: "spec-present" as const, reason: "the post-merge spec gates did not run" };
          // Spec 113 AC-2: what merged supersedes the closed PRs' work on its branch.
          const merged: ChainState = { ...state, closedWork: state.closedWork.filter((c) => c.branch !== branchOf(state)), droppedWork: state.droppedWork.filter((d) => d.branch !== branchOf(state)) };
          // Spec 493 AC-1: the one place prMerged becomes true, so every branch of specMerged and designMerged carries it.
          if (state.track === "spec" && state.noChange?.withdrawal && state.noChange.withdrawal.pr === null && state.pr) return withdrawalMerged({ ...merged, prMerged: true });
          if (state.track === "spec") return specMerged({ ...merged, prMerged: true }, gate);
          if (state.track === "design") return designMerged({ ...merged, prMerged: true }, gate, bounds);
          return { state: { ...merged, stage: "done", pendingAnswer: null, heldWork: [] }, actions: [{ type: "ensure_closed" }, { type: "label", add: [], remove: [CLAIM_LABEL] }, { type: "done" }] };
        }
        return notMergeable(state, event);
      }
      if (event.type === "head_moved") return headMoved(state, event.head_sha);
      if (event.type === "readiness_failed") return readinessFailed(state, event);
      break;
    case "paused":
      if (event.type === "answered") return answered(state, event);
      break;
    case "blocked":
      // Spec 060 AC-8: the loop found the condition true; the PR is rebased and pushed, then verified again. Nothing is counted.
      if (event.type === "unblocked") {
        // Spec 547 AC-2: a claim saved before the block cleared its refusal resumes without the episode.
        state = endRefusalEpisode(state);
        // Spec 125 AC-4: a resume by age is noted, and the paths are kept for the next fix run's input.
        const on = state.blocked?.on;
        if (on?.kind === "issues") {
          // Spec 390 AC-5: a wait on issues ends in a fresh plan; nothing is rebased or verified and every counter is kept.
          const names = on.issues.map((n) => `#${n}`).join(", ");
          const gone = (event.abandoned ?? []).map((n) => `#${n}`).join(", ");
          const abandoned = event.by === "abandoned";
          const entry = abandoned
            ? `wait ended: ${gone} closed as abandoned and will not be done; wait only for an open issue that carries the work, and return spec_gap when none does`
            : `wait ended: ${names} are done; planning again on origin/main ${event.main_sha}`;
          const text = abandoned
            ? `The wait ended: ${gone} closed as abandoned. The chain plans this issue again.`
            : `The wait ended: ${names} are done. The chain plans this issue again.`;
          const step = toPlan(note(state, entry), { plan: null, blocked: state.blocked && { ...state.blocked, on: null, since: null } });
          return { state: step.state, actions: [{ type: "comment", text }, ...step.actions] };
        }
        const byLabel = event.by === "stops_pipeline";
        const aged = event.by === "age" && on?.kind === "paths" ? on.paths : null;
        const s = byLabel
          ? note(state, `block ended: this issue carries the stops-pipeline label, so its own fix is to clear the check; verifying again on origin/main ${event.main_sha}`)
          : aged ? note(state, `block ended by age: main did not change ${aged.join(", ")} in 24 h of running time; verifying again on origin/main ${event.main_sha}`) : state;
        return {
          state: { ...s, stage: "verify", attempt: 1, blocked: s.blocked && { ...s.blocked, on: null, since: null, ...(aged ? { agedPaths: aged } : {}) }, checkRerun: null, mainRetest: null, unchangedWithoutVerdict: false, pendingSince: null },
          actions: [{ type: "rebase_push" }, ...(state.blocked?.on?.kind === "board" && state.pr ? [{ type: "rerun_hil" as const, head: state.pr.head_sha }] : []), { type: "verify" }],
        };
      }
      break;
    default:
      break;
  }
  invalid(state, event);
}
