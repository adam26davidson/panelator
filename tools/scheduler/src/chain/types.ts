import type { ScopeResult } from "../gates/scope.ts";
import type { ReviewRecord } from "../state/claims.ts";
import type {
  AgentStageName, AskingStage, Finding, FixOutcome, ImplementOutcome, NoChangeCheckResult, NoChangeClaim, PendingAnswer, NonWaitingPlanResult, PlanOutcome, Question, QuestionCheckResult, ReviewResult, SpecMode,
  SpecResult, DesignResult, BoardRun,
} from "../types.ts";

/** Spec 517 AC-2: the figures of a build-space deferral. */
export interface SpaceFigures {
  free_bytes: number;
  need_bytes: number;
  reserved_bytes: number;
  floor_bytes: number;
  running: number[];
  reserve: "build" | "light";
}

/** Spec 406 AC-5: the result of a board run's check: its conclusion, the workflow run's id and URL (null when none reported). */
export interface BoardFacts { conclusion: string | null; run_id: number | null; url: string | null }
/** Spec 406 AC-4, AC-5: one requested run; `conclusion` is null until it has ended. `dispatched_at` is the last dispatch. */
export interface BoardEntry extends BoardFacts { run: BoardRun; check: string; dispatches: number; dispatched_at: string | null }
/** Spec 406 AC-4: the wait on head `head`; `hil` is the head's own `hil` check. */
export interface BoardWait { head: string; entries: BoardEntry[]; hil: BoardFacts }
/** Spec 406 AC-1: what the last implement or fix result asked for, on the head it returned. */
export interface BoardRequest { head: string; runs: BoardRun[] }

/** Whether every entry of the wait has ended. */
export const boardEnded = (w: BoardWait): boolean => w.entries.every((e) => e.conclusion !== null);
/** Whether every entry of the wait has ended with conclusion `success`. */
export const boardAllSuccess = (w: BoardWait): boolean => w.entries.every((e) => e.conclusion === "success");

export type ChainStage =
  | "claimed" | "plan" | "implement" | "verify" | "review" | "fix" | "merge" | "spec" | "design" | "question-check" | "no-change-check"
  | "done" | "released" | "waiting" | "paused" | "blocked" | "abandoned";

/** Spec 060 AC-4: what a blocked chain waits for on origin/main. */
export type BlockCondition =
  /** Spec 424 AC-3: a record with `tests` is a HIL block: `main_run` is the failing run, `run_sha` the commit it tested; `main_sha` is origin/main when the block began. */
  | { kind: "main_green"; check: string; main_sha: string; tests?: string[]; main_run?: number; run_sha?: string }
  /** Spec 125 AC-1: `source` says who named the paths; a record without it is a fix verdict's. */
  | { kind: "paths"; paths: string[]; main_sha: string; source?: "fix" | "gate" }
  /** Spec 070 AC-5: the test board is bricked or absent. */
  | { kind: "board"; main_sha: string }
  /** Spec 390 AC-1: the chain waits for other issues to be done. */
  | { kind: "issues"; issues: number[]; main_sha: string };

/** Spec 352 AC-1: the reviews that approved one head of one PR. */
export interface Approvals { pr: number; head_sha: string; normal: boolean; security: boolean }

/**
 * Spec 352: one episode of merge refusals on a PR's head. `recovering`: the next step rebases; `waiting`: it polls for a
 * changed observation; `retry`: verify, and a merge attempt, are under way. `count` is the recoveries that did not move
 * the head, and `since` the first of them.
 */
export interface Refusal {
  phase: "recovering" | "waiting" | "retry";
  pr: number;
  head_sha: string;
  /** The observation a changed one is compared with. */
  main_sha: string | null;
  mergeable_state: string;
  detail: string;
  count: number;
  since: string | null;
  next_poll_at: string | null;
}

export interface MainUpdate {
  pr: number;
  approved_head: string;
  head: string;
  base: string;
  main_sha: string;
  patch_unchanged: boolean;
  security: boolean;
}

/** Spec 439: the chain whose update from main holds the next merge. */
export interface MergeHold { pr: number; head: string; since: string }
/** Spec 439: the time of the chain's first merge step for `pr`; it orders the chains that wait. */
export interface MergeQueued { pr: number; at: string }

/** Stacked merge updates (design section 2): the pull request's head is its approved head merged with the head of the pull request ahead. */
export interface Stack {
  pr: number;
  base_pr: number;
  base_issue: number;
  before: string;
  head: string;
  base: string;
  main_sha: string;
  since: string;
  patch_unchanged: boolean;
  judged_paths: string[] | null;
}

/** Spec 482 AC-1: what the claim held for `before` when it was stacked; it counts only while `pr` and `head` are the stack's `pr` and `before`. */
export interface StackKept {
  pr: number;
  head: string;
  approvals: Approvals | null;
  mainUpdate: MainUpdate | null;
  review_record: ReviewRecord | null;
  security_review_record: ReviewRecord | null;
}

export interface ChainState {
  /** Counts only for the bound pull request and head (own-patch.ts); a claim without it is not stacked. */
  stack?: Stack | null;
  /** Spec 482 AC-1: written by the `stacked` event (spec 486 AC-3), removed by the undo or by the merge of the pull request. */
  stackKept?: StackKept | null;
  /** Spec 482 AC-1, AC-8: the head the claim was stacked on once; removed with the head. */
  stackedOnce?: { pr: number; head: string } | null;
  /** Spec 439 AC-1, AC-5: removed by the transition that ends it. */
  mergeHold?: MergeHold | null;
  /** Spec 439 AC-3: kept through updates, fixes and reviews of the same pull request. */
  mergeQueued?: MergeQueued | null;
  /** Spec 403: provenance for fresh, head-bound reviews after our merge of main. */
  mainUpdate?: MainUpdate | null;
  /** Scope must be judged again after a main update, even without earlier approvals. */
  mainUpdateScope?: string | null;
  /** Spec 352: absent in a claim written before it. */
  approvals?: Approvals | null;
  refusal?: Refusal | null;
  resumeSession?:import('../state/paused.ts').AskingSession|null;
  conversation?: {asking:Exclude<AskingStage,'verify'>;retried:boolean;next:ChainState;actions:Action[]}|null;
  decision?:string|null;
  /** Issue #467: a quota fallback of an answered run returned a conversation turn; until a run on the primary meets no limit, no fallback runs. */
  fallbackWrongKind?: boolean;
  issue: number;
  stage: ChainStage;
  attempt: number;
  fixes: number;
  scopeViolations: number;
  /** Spec 521: the input of the scope fix still owed (a head failed the scope gate and no judged head has passed); absent in older claims. */
  scopeFixOwed?: string | null;
  planFailures: number;
  implementFailures: number;
  sensitive: boolean;
  pr: { number: number; head_sha: string } | null;
  plan: NonWaitingPlanResult | null;
  pendingFixInput: string | null;
  /** Spec 516: the pull request's head a check failure in `pendingFixInput` was read on; null or absent for any other input. */
  pendingFixHead?: string | null;
  /** Spec 566 AC-1: the failed required check (name and run id) the check-failure input in `pendingFixInput` was read from; null for a HIL failure or no run id. */
  pendingFixCheck?: { check: string; id: number } | null;
  /** Spec 566 AC-2: the re-run asked after a fix returned `head` unchanged; `checks` are those spent on `head`, `awaiting` the one whose result is unread. */
  fixRerun?: { head: string; checks: string[]; awaiting: { check: string; id: number } | null } | null;
  postponedUntil: string | null;
  resumeStage: AgentStageName | null;
  /**
   * C1: set by a rebase conflict, cleared by the next successful fix (spec 024: one that returns a new head) or by
   * `conflict_gone`; while it is set the driver only checks that the conflict is still real before the fix runs.
   */
  conflictPending: boolean;
  /**
   * Conflict rounds on the current PR (spec 024 as amended 2026-11-22): a conflict fix, a conflict found gone and a
   * conflict fix that returned its head unchanged each count here, never in `fixes`; at MAX_CONFLICT_ROUNDS the chain escalates.
   */
  conflictRounds: number;
  /** Which PR the chain works on: the issue PR (`issue-<issue>`), a spec PR (`spec-<issue>`) or a design PR (`design-<issue>`). Every entry into the spec or design stage sets its track. */
  track: "issue" | "spec" | "design";
  /** The escalation ledger (AC-7): kept per issue across releases. */
  rescues: number;
  specRescues: number;
  replans: number;
  specRevisions: number;
  /** Spec 029 AC-4: design PRs merged whose UI-design gate still failed; at the configured bound the spec agent revises. */
  designRevisions: number;
  specAnswers: number;
  decideReturns: number;
  /** Spec 067 AC-2: incomplete credential, funds or first-contact requests sent back for completion; never reset within a claim. */
  incompleteRequests: number;
  /** Spec 390 AC-2: waits on other issues this issue has started; kept in the ledger. */
  waits: number;
  /** Spec 493 AC-1: a spec or design pull request of this issue has merged; set at that merge, never cleared, part of the escalation ledger. */
  prMerged?: boolean;
  history: string[];
  /** The current run is a rescue (AC-1): a failure escalates at once; any stage_ok clears it. */
  rescueRun: boolean;
  /**
   * The branch a rescue is in effect on (maintainer direction 2026-11-22), or null. While the chain works on that branch,
   * its PR gets the rescue's fix bound and every fix round runs as a rescue run, on the rescue model, until the PR merges or
   * the chain escalates further. A PR on another branch (a spec PR after a spec gap, a record PR) is not rescued by it, and a
   * parked PR keeps it. Kept in the ledger, so a release and re-claim keeps it too.
   */
  rescueOn: string | null;
  /** The current run is the rescue's own first run (the rerun of the stuck stage); spec 101 AC-5 hands back only that run's rescue. */
  rescueFirstRun: boolean;
  /**
   * The current fix run belongs to a conflict round (spec 024 as amended 2026-11-22): a conflict fix, its retry, or the
   * owed work run after a conflict was found gone. Its success spends no fix and its failure only a conflict round.
   */
  conflictRound: boolean;
  /** Spec 169: the uncounted reruns after a stage timeout the current run has had; every other start of a run sets 0. */
  timeoutRetries: number;
  specMode: SpecMode | null;
  specProblem: string | null;
  /** Spec 029 AC-1: why the design stage runs (the gate's reason); null when it does not. */
  designProblem: string | null;
  question: Question | null;
  askingStage: AskingStage | null;
  /** Spec 139 AC-1: the asking stage's attempt while the question check runs; null for verify's question or an older claim. */
  askingAttempt: number | null;
  /** The maintainer's replies not yet spent, each prefixed "Question #<id>: " (T3: a follow-up chain accumulates them). */
  answer: string | null;
  /** The newest answered question; `answerQuestionIds` holds every id of the chain, and `answerKind` the strongest kind that routed (spec 121 AC-3: a protected-change answer's is product). */
  answerQuestionId: number | null;
  answerQuestionIds: number[];
  answerKind: Question["kind"] | null;
  /** T4: a product or technical answer (spec 121 AC-3: or a protected-change one, as product) not yet recorded on main; part of the ledger, so a release keeps it. */
  pendingAnswer: PendingAnswer | null;
  /** C3, CM2: the question the check sent back to decide, while decide mode lasts; a new blocker is checked against it. */
  decidedQuestion: Question | null;
  /**
   * TI1: the answered product, technical or protected-change questions not yet recorded by a successful run, and their strongest kind.
   * `answerQuestionIds` is the history of the chain's answers; these are the ones a recording run must still mark.
   */
  recordIds: number[];
  recordKind: "product" | "technical" | null;
  /** C5: on a sensitive diff, review runs twice: the normal review, then (with this set) the security review. */
  securityPass: boolean;
  /** C7: the chain's consecutive driver errors, kept in the ledger so a restart does not reset them. */
  chainFailures: { count: number; last: string } | null;
  /** C7: releases for repeated chain errors on this issue (bounded like the escalation path). */
  chainErrors: number;
  recordAnswer: boolean;
  decideInput: string | null;
  /** An issue PR parked while a spec PR records an answer (AC-18). */
  parkedPr: { number: number; head_sha: string } | null;
  /**
   * Spec 353 AC-2: the spec change a review escalation owes the implementation PR `pr` (at `head_sha`), from the route's
   * start until the fix that applies it succeeds. `planned`: the plan was updated for the merged revision.
   */
  specChange: { pr: number; head_sha: string; units: string[]; objection: string; planned: boolean } | null;
  pendingSince: string | null;
  checksRerun: boolean;
  /** Spec 060 AC-3: the PR head whose failed check was re-run once; a new head clears it. */
  checkRerun: string | null;
  /** Spec 424 AC-4: the issue track's one re-run per failed check per head; absent in a claim written before the spec (none recorded). */
  checkReruns?: { head: string; checks: string[] } | null;
  /** Spec 424 AC-5: the fixes charged to the current budget for one failed check; a block on main for that check returns them. */
  checkFixes?: { check: string; tests: string[] | null; fixes: number } | null;
  /** Spec 405 AC-1: the id of the HIL check run the chain last counted as failed; absent in a claim written before the spec (no judged result). */
  hilJudged?: number | null;
  /** Spec 440 AC-5: the tests each failed HIL run of an update head failed, for the bound head; absent in a claim written before the spec. */
  hilUnconfirmed?: { head: string; runs: string[][] } | null;
  /** Spec 398 AC-3: main's head whose run was re-run for a stale result (null: none asked, or only waiting), and when the wait began. */
  mainRetest: { asked: string | null; since: string } | null;
  /** Spec 101 AC-4: the last fix for a failed required check returned the head unchanged without an `out_of_scope` verdict; the next fix's input says so. */
  unchangedWithoutVerdict: boolean;
  /** Spec 200 AC-6: the plan stage refused this chain's correction track; a later `correction` verdict fails. */
  correctionRefused?: boolean;
  /** Spec 393 AC-6: the no-change check refused a claim on this chain; kept for the chain's life. */
  noChangeRefused?: boolean;
  /** Spec 393 AC-3: the claim the check judges, who made it, that stage's attempt before it and, for spec, its mode. */
  noChange?: { claim: NoChangeClaim; by: "spec" | "plan"; attempt: number; mode: SpecMode | null;
    /** Spec 541 AC-2, AC-6: set when the first check returned `withdraw`: its reasoning, and the withdrawal PR once it has merged (null before). */
    withdrawal?: { reasoning: string; pr: number | null } } | null;
  /** Spec 060 AC-4: the block's condition while blocked; `blocks` counts this issue's blocks and is kept in the ledger. */
  blocked: { on: BlockCondition | null; since: string | null; check: string | null; main_sha: string | null; blocks: number; /** Spec 125 AC-4: the paths of a block that ended by age; the next fix input names them. */ agedPaths?: string[] | null } | null;
  /** Spec 065 AC-1, AC-2: the spec and ADR numbers the scheduler reserved for this chain's next runs; null when none. */
  reserved: { spec: number | null; adr: number | null };
  /** Spec 011 AC-1, spec 040: the branch and head a stage left when its result carried a question, one entry per branch; an entry is kept until a PR is bound on its branch or the attempt is discarded.
   * Spec 053: `carried` is the failure reason of an implement run that stopped before it finished; the entry is that run's work, not a question's hold. */
  heldWork: { branch: string; head: string; carried?: string; /** Spec 113: the closed PR whose work this hold carries. */ pr?: number }[];
  /** Spec 113: the PRs an abandonment closed, kept in the ledger for a retried chain. */
  closedWork: ClosedWork[];
  /** Spec 284: the branches the stale-branch cleanup dropped, oldest first; kept in the ledger, never a hold. */
  droppedWork: DroppedWork[];
  /** Spec 070 AC-5: how often this issue's own head bricked the test board; absent until it has; kept in the ledger. */
  board_bricks?: number;
  /** Spec 406 AC-1: the board runs the last implement or fix result asked for; null once handled. */
  boardRequest?: BoardRequest | null;
  /** Spec 406 AC-4: the open or last ended board wait of this PR. */
  boardWait?: BoardWait | null;
  /** Spec 406 AC-8: the board waits the PR has had (`MAX_BOARD_WAITS`). */
  boardWaits?: number;
  /** Spec 406 AC-7: the current fix run is the evidence run. */
  boardEvidenceRun?: boolean;
}

/** Spec 284: a branch the cleanup dropped; `prs` are the open PRs it closed, `patch` the saved `stale-branch` patch's path. */
export type DroppedWork = { branch: string; head: string; prs: number[]; patch: string | null; at: string };
/** Spec 113: a PR closed at abandonment; `patch` is the saved `closed-pr` patch's path and `at` the time the driver closed it. */
export type ClosedWork = { pr: number; branch: string; head: string; patch: string | null; at: string | null };

export type WaitClass = "self" | "unknown" | "done" | "abandoned" | "mutual" | "open";
export interface DroppedWait { issue: number; class: "self" | "unknown" | "done" }
export interface CheckedWait { issues: number[]; dropped: DroppedWait[]; main_sha: string }

/** Shared diagnostics for rejected requests and accepted exclusions (spec 391 AC-4/5). */
export function describeWait(issue: number, kind: WaitClass): string {
  const descriptions: Record<WaitClass, string> = {
    self: "is this issue", unknown: "is not an issue", done: "is already done",
    abandoned: "was closed as abandoned and will not be done", mutual: "itself waits for this issue", open: "is open",
  };
  return `#${issue} ${descriptions[kind]}`;
}

export type StackUndoReason = "ahead" | "bound" | "left" | "test";

export type ChainEvent =
  | { type: "start" }
  /** C14: a result with an `escalation` need not carry the stage's other fields, and its event carries no `scope` (AC-17). */
  | { type: "stage_ok"; stage: "plan"; result: PlanOutcome; head?: string; wait?: CheckedWait }
  | { type: "stage_ok"; stage: "implement"; result: ImplementOutcome; scope?: ScopeResult; head?: string;
      /** Spec 537: the driver's check of an implementation PR's description; absent for an escalation. */
      body?: { ok: true } | { ok: false; reason: string } }
  /** Spec 060: `mainSha` is origin/main before the run; `outOfScope` the driver's judgement of a result's `out_of_scope` verdict. */
  | { type: "stage_ok"; stage: "fix"; result: FixOutcome; scope?: ScopeResult; head?: string; mainSha?: string; outOfScope?: { ok: true } | { ok: false; reason: string };
      /** Spec 389: the driver's check of a spec or design PR's description after a fix (spec 537: the issue track's too); absent for an escalation. */
      body?: { ok: true } | { ok: false; reason: string } }
  /**
   * `security`: this run was the security review; `sensitive`: the reviewed diff touches a sensitive path (C5).
   * `ownSpec` (spec 353 AC-2), set when the result has `spec_change`: the issue has a `Spec:` line and is not on the correction track.
   */
  | { type: "stage_ok"; stage: "review"; result: ReviewResult; security: boolean; sensitive?: boolean; ownSpec?: boolean }
  /** `scope`: the spec PR's scope check (AC-22), required for `revised`, absent for `question`. */
  | { type: "stage_ok"; stage: "spec"; result: SpecResult; scope?: ScopeResult; head?: string }
  /** `scope`: the design PR's scope check (spec 029 AC-2), required for `designed`, absent for `question`. */
  | { type: "stage_ok"; stage: "design"; result: DesignResult; scope?: ScopeResult; head?: string }
  | { type: "stage_ok"; stage: "question-check"; result: QuestionCheckResult }
  /** Spec 393 AC-4: `model` is the model that ran the check, named in the closing comment. */
  | { type: "stage_ok"; stage: "no-change-check"; result: NoChangeCheckResult; model?: string }
  | { type: "stage_failed"; stage: AgentStageName; reason: string; postpone?: boolean; /** Spec 053: implement only: the commits the stopped run left on its branch. */ head?: string; /** Spec 013 AC-5: when the quota that postponed it resets. */ until?: string; /** Spec 169 AC-5: the run was killed at its wall-clock budget. */ timeout?: true; /** Spec 260 AC-10: the stage waits for a usage limit or the window's end. */ quota?: true; /** Spec 386 AC-3: the postponement is a launch decision's wait that carries window-plan figures; the machine does not read it. */ plan?: true; /** Spec 517 AC-2: a build-space deferral's figures; the machine does not read it. */ space?: SpaceFigures }
  /** `at`: when the checks were read; `pending`: the required checks still pending or missing. */
  | { type: "checks"; status: "green" | "failed" | "pending"; log?: string; /** Specs 453 AC-2, 584 AC-1: the leading lines of the log's excerpt that say what failed; HIL failures or gate-job attribution. */ lead?: string; sensitive: boolean; at: string; pending?: string[];
      /** Spec 060 AC-1: on a spec or design PR, main's head and the required checks failed on it; `failedId` is the failed check run's id. */
      main?: { sha: string; failed: string[]; pending?: string[]; stale?: string[] }; failedId?: number;
      /** Spec 229 AC-1: the names of the failed required checks, and the first failed step of the first one's job. */
      failed?: string[]; step?: string | null;
      /** Spec 405 AC-1: the id of the HIL check run behind a HIL failure; the machine keeps it as `hilJudged`. */
      hilRun?: number;
      /** Spec 424 AC-5: on a failed result, the checks that completed and passed on this head (a pending check is not among them). */
      passed?: string[];
      /** Spec 424 AC-1: on the issue track, a counted HIL failure's failed test names, and main's latest applicable HIL result; `mainSha` is origin/main when it was read. */
      hilTests?: string[];
      mainHil?: { run_id: number; sha: string; passed: boolean; tests: string[]; mainSha?: string };
      /** Spec 097 AC-1: on a pending result with no run for a required check, GitHub reports the PR not mergeable (`mergeable: false`). */
      conflicts?: boolean;
      /** Spec 070 AC-3, AC-5: the board gate stops the chain; the rest of the event is not read. */
      firmware?: import("../firmware/gate.ts").FirmwareBlock;
      /** Spec 293 AC-3: the branch was cut before main gained the HIL workflow; verify rebases it and goes again. */
      firmwareBehind?: { path: string; main_sha: string };
      /** Spec 100 AC-7: on a pending result, the downtime (scheduler not running or paused) between `pendingSince` and `at`, which the six-hour bound does not count. */
      downtime_ms?: number;
      /** Spec 352 AC-4: the same since the refusal episode's `since`. */
      refusal_downtime_ms?: number }
  /** `specGate`: on the spec and design tracks, spec-present and the UI-design gate run again on origin/main after the merge (AC-4). */
  | { type: "merge_result"; status: "merged" | "not_mergeable"; detail?: string; /** Spec 352: the observation a refusal was made on. */ main_sha?: string; mergeable_state?: string; specGate?: { ok: true } | { ok: false; gate: "spec-present" | "ui-design"; reason: string; /** Spec 031 AC-9: the spec directory holds a README.md on main. */ specDirReadme?: boolean; /** Spec 031 AC-9: the merged diff changed a design under docs/designs/ listing at least two children; its path is in `design`. */ designTouched?: boolean; design?: string } }
  | { type: "verify_scope_failed"; scope: Extract<ScopeResult, { ok: false }> }
  /** Spec 486 AC-3: the merge step stacked the pull request on the head ahead (`base`); `before` is the bound head. */
  | { type: "stacked"; before: string; after: string; base: string; base_pr: number; base_issue: number; main_sha: string; patch_unchanged: boolean; at: string; review_record: ReviewRecord | null; security_review_record: ReviewRecord | null }
  | { type: "main_update"; before: string; after: string; base: string; main_sha: string; patch_unchanged: boolean; at: string; holdSince?: string | null }
  | { type: "rebase_conflict"; detail: string }
  /** Spec 352 AC-2: what the rebase after a refused merge did: the worktree's head before and after, and the origin/main used. */
  | { type: "refusal_rebased"; before: string; after: string; main_sha: string; at: string }
  /** Spec 352 AC-3: one poll of a chain waiting on a refused merge; `downtime_ms` as for `checks`, since the episode began. */
  | { type: "refusal_poll"; head_sha: string; main_sha: string; mergeable_state: string; merged: boolean; at: string; downtime_ms?: number }
  /** Spec 024: before a conflict-pending fix runs, the driver found origin/main no longer conflicts with the head. Valid only in that fix. */
  | { type: "conflict_gone" }
  /** Spec 387 AC-5: the PR could not be made ready for review; valid in stages verify and merge. `operation` names what was attempted, `failure` is the exact failure. */
  | { type: "readiness_failed"; repository: string; pr: number; operation: string; failure: string }
  /**
   * Spec 406 AC-2 to AC-7: what the board wait did in this step. `refused` and `dropped` go on to the review as a green
   * check would (`comment` says why); `wait` keeps verify polling (`dispatch`: the entry to dispatch now); `evidence` starts
   * the evidence run with `input`. `wait` is the new state of the wait, `counted` that this step began it.
   */
  | { type: "board"; action: "refused" | "dropped" | "wait" | "evidence"; sensitive: boolean; at: string; wait?: BoardWait; counted?: boolean; comment?: string; dispatch?: number; note?: string; input?: string }
  /** Spec 387 AC-4: a persisted draft-only refusal episode is cleared (the PR is ready); valid in stage verify. */
  | { type: "draft_cleared" }
  /** The PR head moved; valid in stages verify, review and merge (spec 352 AC-5), which go (back) to verify. */
  | { type: "head_moved"; head_sha: string }
  /** Spec 060 AC-8: the loop found the block's condition true on origin/main. */
  | { type: "unblocked"; main_sha: string; by?: "age" | "abandoned" | "stops_pipeline"; /** Spec 390 AC-4: the issues closed as abandoned, with `by: "abandoned"`. */ abandoned?: number[] }
  | { type: "answered"; answer: string; questionId: number }
  | { type: "liveness_expired" }
  /**
   * Spec 482 AC-5: the stack is undone; `before` is bound again. `reason` as AC-2 gives it (`test` is given by the sibling's
   * merge step). `firstParent`: the driver read that `stack.before` is the first parent of `stack.head`.
   */
  | { type: "stack_undone"; reason: StackUndoReason; firstParent: boolean; /** What the event that left the path reported; one more history line. */ cause?: string }
  /** C7: the driver failed MAX_CHAIN_FAILURES times in a row on this chain; `error` is the last error. */
  | { type: "chain_error"; error: string };

export type Action =
  | {type:'thread_reply';text:string}
  | { type: "run_stage"; stage: AgentStageName; attempt: number; fixInput?: string; profile?: "security";conversation?:boolean }
  | { type: "verify" }
  | { type: "merge" }
  | { type: "label"; add: string[]; remove: string[]; target?: "pr" }
  | { type: "comment"; text: string }
  | { type: "notify"; gate: string; label: string; text: string }
  | { type: "release"; reason: string; savePatch: boolean }
  | { type: "wait"; seconds: number; /** Spec 013 AC-5: an absolute end of the wait, in place of `seconds`. */ until?: string }
  | { type: "done" }
  /** Carries the PR and its branch: the new state has already dropped the PR when the driver applies it (review focus 6). */
  | { type: "close_pr"; pr: number; branch: string; comment: string }
  | { type: "delete_branch"; branch: string }
  /** Spec 031 AC-9: comments on the issue, then closes it. */
  | { type: "close_issue"; comment: string }
  /** Spec 393 AC-5: the chain's own branch for the issue is deleted on origin where it exists; local work is not touched. */
  | { type: "delete_remote_branch"; branch: string }
  /** Spec 393 AC-5: the job log record of a verdict on a claim. */
  | { type: "no_change_log"; by: "spec" | "plan"; ground: NoChangeClaim["ground"]; outcome: "confirmed" | "refused" | "withdraw" }
  /** Spec 341: after an implementation merge, close the issue if the merge did not. */
  | { type: "ensure_closed" }
  | { type: "finding"; stage: AgentStageName; finding: Finding }
  | { type: "pause"; question: Question; asking: AskingStage }
  | { type: "rerun_checks"; sha: string }
  /** Spec 060: re-request one failed check run, and the block and resume of a chain waiting on main. */
  | { type: "rerun_check"; id: number }
  /** Spec 566 AC-5: the outcome of a re-run asked after an unchanged fix, recorded as a `check.rerun` event. */
  | { type: "check_rerun_outcome"; check: string; sha: string; outcome: "passed" | "failed" | "not_run" | "superseded" }
  | { type: "retest_main"; check: string; sha: string; run_id?: number }
  | { type: "block"; condition: BlockCondition; /** Spec 229 AC-2: the fix verdict's cause, recorded on block.started. */ cause?: string }
  | { type: "rebase_push" }
  /** Spec 406 AC-4: dispatch the entry's run of the hil workflow on the PR's branch; the claim is written first. */
  | { type: "board_dispatch"; run: BoardRun }
  /** Spec 406: a comment on the pull request. */
  | { type: "pr_comment"; text: string; /** Spec 406 AC-4: write the claim before posting, so a restart does not post the comment twice. */ claimFirst?: true }
  /** Spec 070 AC-6: after a board block's rebase, re-run the head's HIL run if the head is still `head`. */
  | { type: "rerun_hil"; head: string };
