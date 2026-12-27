import { execFile, execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { adapterFor as defaultAdapterFor } from "../adapters/index.ts";
import type { Adapter } from "../adapters/types.ts";
import type { Config } from "../config.ts";
import { ROOT, TOP_DESIGNS } from "../gates/design-tree.ts";
import { splitLinks } from "../children/rank.ts";
import { designScopeGate, isSensitive, scopeGate, specPresentGate, specScopeGate, uiDesignGate, withdrawalScopeGate, type ScopeResult } from "../gates/index.ts";
import type { GitHubClient } from "../github/client.ts";
import { neutraliseMarkers } from "../github/markers.ts";
import { noChangeCheck } from "./no-change.ts";
import type { PullRequestInfo } from "../github/types.ts";
import type { Notifier } from "../notify/types.ts";
import type { CredentialEntry } from "../credentials/catalogue.ts";
import { runCheck, type CheckContext } from "../credentials/check.ts";
import type { BoardRun, Question } from "../types.ts";
import { boardCheckName, boardRunsReason } from "./board-runs.ts";
import { boardEvent, boardEvidenceParagraph, dropBoardRef } from "./board-wait.ts";
import { approveParty } from "../contacts/approve.ts";
import { mentionAccounts } from "../contacts/mentions.ts";
import { actOnAnswer, approvedAnswer, doneAnswer, refusedAnswer } from "./question.ts";
import type { RequestOutcome } from "../state/questions.ts";
import { implementationProfiles, readSensitiveGlobs, resolveProfile } from "../profiles/resolve.ts";
import { afterFallback, harnessForModel, rateLimited, retryDecision } from "../runner/retry.ts";
import type { ParameterStore } from "../parameters/store.ts";
import { BUILD_DEFER_S, isBuildDefer, isBuildStage, reserveFor, type BuildSpace } from "../runner/build-space.ts";
import { admitPinnedRun, blocking, chainWhat, modelLimitFallback, peekDecision, planLaunch, refreshOpenAIForLaunch, quotaParams, readBook, releaseInFlight, waitAfterLimit, type Book, type Limit } from "../quota/book.ts";
import { OUTSIDE_CONVERSATION, PriorityHold, freshRequest, runStage, type FreshContinuation, type StageOutcome, type StageRequest } from "../runner/run.ts";
import type { HoldReason, PriorityAdmission } from "../service/pipeline-priority.ts";
import { checkHostSpace, type FreeSpace } from "../runner/host-space.ts";
import { DISK_FULL } from "./transient.ts";
import {
  checkoutBranch, commitsPatch, mergeNoResolve, deleteLocalBranch, discardUncommitted, keptOn, mergeMain, onlyRebased, rebaseOntoMain, removeWorktree, syncToRemote, uncommittedPatch,
} from "../runner/worktree.ts";
import { buildSelectContext } from "../shortlist/fetch.ts";
import { specPathFromIssueBody, trackFromIssueBody, withSpecPath } from "../spec/link.ts";
import { correctionCheck, enterCorrectionTrack, leaveCorrectionTrack } from "./correction.ts";
import { splitDesign } from "../gates/split-design.ts";
import { PRIVATE_NUMBERS_FIX, privateNumbers } from "../gates/private-text.ts";
import { parseSpec } from "../spec/parse.ts";
import { citedPathsText, listedPathsText, sensitiveGlobsText } from "../stages/plan-input.ts";
import type { StageInput } from "../stages/prompt.ts";
import { RIG_UNAVAILABLE, rigEvidence, rigRelevant } from "../stages/rig-evidence.ts";
import { beginHold, listClaims, owedInvocation, readClaim, removeClaim, writeClaim, type Claim, type PendingInvocation, type StageRunRecord } from "../state/claims.ts";
import { addedTextByFile, hasMark, markIds } from "./answer-marks.ts";
import { ownAddedFiles, ownBaseText, ownChangedFiles, ownDiff, ownDiffUnified0, ownNameStatus, isStacked, stackKeptCounts, stackedBase, trainAhead, wasStackedOnHead } from "./own-patch.ts";
import { collisions, fmtAdr, fmtSpec, holders, nextFree, numberedPaths, reserveSerially, type HolderExcept, type NumberDeps } from "./numbers.ts";
import { appendFindings } from "../state/findings.ts";
import { archiveLedger, readLedger, writeLedger } from "../state/ledger.ts";
import { classifyWork } from '../shortlist/rank.ts';
import { appendMerge, recordMergeEvent } from "../state/merges.ts";
import { record } from "../events/store.ts";
import { openIndex } from "../events/index.ts";
import { recordChecks } from "../events/ci.ts";
import { workflowRunId } from "../standing/events.ts";
import { boardGate, hilRunToRepeat, type HilRerun } from "../firmware/gate.ts";
import { readMainHil } from "../firmware/main-hil.ts";
import { recordRerun } from "../firmware/hil.ts";
import { listBlocked, writeBlocked } from "../state/blocked.ts";
import { blockEndsWhen } from "../service/loop.ts";
import { emptyTelegram, listPaused, writePaused, type PausedRecord } from "../state/paused.ts";
import { patchIsEmpty, savePatch } from "../state/patches.ts";
import type { StatePaths } from "../state/paths.ts";
import { answeredEntries, answeredEntry, answeredForIssue, appendQuestionLog, type QuestionLogEntry } from "../state/questions.ts";
import { readJsonLines } from "../state/jsonl.ts";
import type { TriageEntry } from "../filer/input.ts";
import { appendPrivateChainRow } from "../filer/advisory-ledger.ts";
import { rewriteLineage } from "../filer/lineage.ts";
import { newRunId, runDir } from "../state/runs.ts";
import { REPAIR_MAX_TURNS, reviewRepairPrompt } from "../runner/repair-prompt.ts";
import { classOf } from "../shortlist/rank.ts";
import type {
  AgentStageName, NoChangeClaim, FixOutcome, Harness, ImplementOutcome, ImplementResult, IssueData, PlanOutcome, Profile, SpecResult, DesignResult, StageDefinition,
} from "../types.ts";
import { describeLeave, leavesStack, PENDING_WAIT_S, MAIN_CHECK_STALE_S, CLAIM_LABEL, NEEDS_DECISION_LABEL, POSTPONE_WAIT_S, isDraftRefusal, addDroppedWork, branchOf, heldOn, initialChainState, keyed, ledgerOf, owesFixWork, specChangeFixText, transition, withoutEndedHold } from "./machine.ts";
import { HARNESS_AUTH, HARNESS_START, transientRun } from "./transient.ts";
import { formatQuestion, questionBody, questionMarker, withReply } from "./question.ts";
import { replyStands, replySuffix, replyToRead, type ReplyRead } from "./reply-as-it-stands.ts";
import { namedEntries, namesEntry } from "./named-answers.ts";
import { boardEnded, describeWait, type Action, type ChainEvent, type ChainState, type DroppedWait, type Stack, type StackUndoReason, type Refusal, type WaitClass } from "./types.ts";
import type { ReviewResult } from "../types.ts";
import { stackCheckLocal, stackCheckStage, containsMain, docsOnlyCanSkip, exclusivelyMerge, firstAhead, mergeBase, MERGE_HOLD_MAX_MIN, mergeHolder, ownHoldInForce, patchUnchanged, mayStack, mainWithinBase, predictSquash, stackTest } from "./merge-freshness.ts";
import { NO_COUNTS, buildRecord, checkEarlierFindings, checkReReview, countFindings, prepareReReview, prepareReview, type FindingCounts, type StackTrain } from "./review-record.ts";

const execFileP = promisify(execFile);

/**
 * Spec 099 AC-5: the scheduler's side of an answer to a request, before the asking session resumes. Returns the answer
 * the stage receives and the outcome for the answer record; a question with no request passes through unchanged.
 */
export async function applyRequestAnswer(deps: Pick<DriverDeps, "cfg" | "paths" | "catalogue" | "checkContext" | "now">, rec: { issue: number; question: Question; question_comment_id: number | null }, answer: string): Promise<{ answer: string; outcome?: RequestOutcome }> {
  const request = rec.question.request as ({ type: string } & Record<string, unknown>) | undefined;
  const act = actOnAnswer(request, answer);
  if (!request || act.outcome === null) return { answer };
  if (act.action === "refuse_condition") return { answer: withReply(refusedAnswer(String(request.party)), answer), outcome: "text" };
  if (act.action === "approve_party") {
    const party = String(request.party);
    const channel = String(request.channel);
    await approveParty(deps.paths, { party, channel, approved_at: deps.now().toISOString(), question_comment_id: rec.question_comment_id, issue: rec.issue });
    return { answer: withReply(approvedAnswer(party, channel, deps.cfg.repo), answer), outcome: "approved" };
  }
  if (act.action === "run_check") {
    const name = String(request.name);
    const entry = deps.catalogue?.[name];
    const kept = (r: { answer: string; outcome: RequestOutcome }) => ({ ...r, answer: withReply(r.answer, answer) });
    if (!entry) return kept(doneAnswer({ status: "unknown", name }));
    if (!deps.checkContext) return kept(doneAnswer({ status: "skipped", reason: "no check context" }));
    return kept(doneAnswer(await runCheck(entry, deps.checkContext)));
  }
  return { answer, outcome: act.outcome };
}

export function entriesFor(catalogue: Record<string, CredentialEntry> | undefined, names: string[] | undefined): CredentialEntry[] {
  return (names ?? []).flatMap((n) => (catalogue?.[n] ? [catalogue[n]!] : []));
}
export interface DriverDeps {
  /** Spec 381: tests inject a read-only unavailable source; production uses Codex. */
  openaiReader?: import('../quota/openai-reader.ts').OpenAIReader;
  /** Spec 370: pipeline-priority admission; without it no launch is ever held. */
  priority?: PriorityAdmission;
  /** Spec 013: the quota parameters; defaults when absent. */
  parameters?: ParameterStore;
  telegram?: import('../telegram/channel.ts').TelegramChannel|null;
  emitEvent?: (event:string,payload:unknown,exclude?:string)=>Promise<void>;
  cfg: Config;
  paths: StatePaths;
  gh: GitHubClient;
  notifier: Notifier;
  stages: Record<AgentStageName, StageDefinition>;
  agentsDir: string;
  repoDir: string;
  binDir: string;
  configPath?: string;
  cataloguePath?: string;
  /** Spec 099 AC-12: the installation-scope check the credential check's pre-run calls. */
  scope?: () => Promise<import("../contacts/scope.ts").ScopeResult>;
  /** Spec 099 AC-2: the loaded credential catalogue, to resolve a profile's `credentials` names. */
  catalogue?: Record<string, CredentialEntry>;
  /** Spec 099 AC-5: what `runCheck` needs for a credential "Done". */
  checkContext?: CheckContext;
  adapterFor: (harness: Harness) => Adapter;
  systemdScope: boolean;
  /** Test seam: a stand-in for systemd-run; production leaves it unset. */
  systemdRunBin?: string;
  /** I2: whether a stage scope unit is still active, and a best-effort stop for one. */
  unitActive: (unit: string) => Promise<boolean>;
  stopUnit: (unit: string) => Promise<void>;
  now: () => Date;
  /** Spec 192 AC-6: the wait between reads of a cancelled run; a setTimeout promise when absent. */
  sleep?: (ms: number) => Promise<void>;
  log: (rec: Record<string, unknown>) => void;
  /** Spec 482 AC-6: how often a stacked claim's stack is checked while a run is in flight; default PENDING_WAIT_S seconds. */
  stackCheckMs?: number;
  fetchOrigin: () => Promise<void>;
  /** Spec 059 test seam: reads free space for the pre-flight check; production leaves it unset (statfs). */
  freeSpace?: (path: string) => Promise<FreeSpace>;
  /** Spec 426 AC-9, AC-10: the dated rig paragraph for an issue's run; the real reader (the rig-context command of repoDir) when absent. Never a gate. */
  rigEvidence?: (issue: number) => Promise<string>;
  /** Spec 362: admits a stage that builds only when its volume has room for it; absent means no such check. */
  buildSpace?: BuildSpace;
  /** Spec 100: the host monitor; absent means no downtime is known. */
  host?: import("../service/host.ts").HostMonitor;
  /** Spec 558 AC-3: the lane's token file for every stage run; the public token when absent. */
  tokenFile?: string;
  /** Spec 558 AC-3: set to "private" by laneDriverDeps for the private lane. */
  lane?: "private";
  /** Spec 558 AC-5: for a private chain, the public commit lane.json records as last pushed, and a reader of its checks. */
  publicMainChecks?: { sha: () => Promise<string | null>; gh: Pick<GitHubClient, "checks"> };
  /** Spec 558 AC-10: for a private chain, the public lane's number sources. */
  publicNumbers?: import("./numbers.ts").LaneNumberSource;
  /** Spec 558 AC-10: for a public chain, the private lane's number sources when the lane is configured. */
  privateNumbers?: import("./numbers.ts").LaneNumberSource;
}

export type StepStatus = "continue" | "waiting" | "ended";
const AGENT_STAGES: AgentStageName[] = ["plan", "implement", "review", "fix", "spec", "design", "question-check", "no-change-check"];
const ENDED: ChainState["stage"][] = ["done", "released", "abandoned", "paused", "blocked"];
/** C1: prepended to the fix input when the fix stage has to resolve a conflict itself. Spec 024: names no method; the input says which. */
export const CONFLICT_FIX_LINE = "Bring this branch up to date with origin/main and resolve the conflicts before addressing the items below.";
/** AC-10: prepended to a fix input that names the charter (a security finding or a scope violation). */
export const CHARTER_REVERT_LINE = `Revert every change this PR makes to ${ROOT}: the charter is never changed by a pull request. Restore the file exactly as it is on origin/main.`;
/** The three viewports of spec 029, as the design stage's prompt names them (the renderer's `viewports.ts` holds the pixels). */
export const DESIGN_VIEWPORTS = "mobile 390x844, tablet 820x1180, desktop 1440x900 CSS px at device scale 2";
/** AC-21: a spec PR body must not close any issue, by number, by owner/repo#N or by URL (D8). */
export const CLOSING_KEYWORD = /\b(close[sd]?|fix(e[sd])?|resolve[sd]?)\s*:?\s+(#\d+|[\w.-]+\/[\w.-]+#\d+|https?:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/\d+)/i;

/** Spec 389 AC-1, spec 537 AC-1: the rules a PR's body must pass, in order; each failure has a stage-failure reason and a fix-input sentence. */
export function prBodyFailures(track: "spec" | "design" | "issue", issue: number, body: string, repo?: string): { reason: string; sentence: string }[] {
  const out: { reason: string; sentence: string }[] = [];
  if (track === "issue") {
    const re = new RegExp(CLOSING_KEYWORD.source, CLOSING_KEYWORD.flags.includes("g") ? CLOSING_KEYWORD.flags : `${CLOSING_KEYWORD.flags}g`);
    const own = (ref: string): boolean => {
      const short = /^#(\d+)$/.exec(ref);
      if (short) return Number(short[1]) === issue;
      if (repo === undefined) return false;
      const qualified = /^([\w.-]+\/[\w.-]+)#(\d+)$/.exec(ref) ?? /^https?:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/(\d+)$/.exec(ref);
      return qualified !== null && qualified[1]!.toLowerCase() === repo.toLowerCase() && Number(qualified[2]) === issue;
    };
    for (const m of body.matchAll(re)) {
      if (own(m[3]!)) continue;
      out.push({ reason: "result: implementation PR body closes another issue", sentence: `it holds a closing keyword before another issue's reference: \`${m[0].replace(/\s+/g, " ")}\`` });
      break;
    }
    return out;
  }
  if (track === "design" && !body.startsWith(`Refs #${issue}`)) {
    out.push({ reason: `result: invalid: design PR body does not start with Refs #${issue}`, sentence: `it does not start with \`Refs #${issue}\`` });
  }
  const match = CLOSING_KEYWORD.exec(body);
  if (match) out.push({ reason: `result: ${track} PR body closes an issue`, sentence: `it holds a closing keyword before an issue reference: \`${match[0].replace(/\s+/g, " ")}\`` });
  return out;
}
const DECISIONS = "docs/decisions/";
const CITED = /question #(\d+)/g;
/** Run-record paths listed in an abandonment comment, newest last. */
const ABANDON_RUNS_MAX = 200;
const stageUnit = (runId: string) => `panelator-stage-${runId}`;

/** Spec 060 AC-5: added to the fix input of a failed required check on a spec or design PR. */
export const OUT_OF_SCOPE_PARAGRAPH = "If the failing test or job fails for a cause that no file inside this PR's scope can change, do not widen the diff: return your head unchanged with `out_of_scope: { cause, paths }` in your result. `cause` is one paragraph naming the failing test or step and why it is main's; `paths` are the repository files, outside this PR's scope, whose change would clear it (at least one). The chain then waits for main to change one of them instead of counting this as a fix.";
/** Spec 125 AC-5: follows OUT_OF_SCOPE_PARAGRAPH after a block that ended by age, so the earlier guess is not just repeated. */
export const AGED_PATHS_PARAGRAPH = (paths: string[]): string => `An earlier fix run on this PR said the cause was outside the PR and named these paths: ${paths.join(", ")}. The chain waited 24 hours of running time and main did not change them. If the check still fails for a cause outside this PR, find from the failing lines and main's current files where a repair would land, and name those paths; do not repeat the earlier list unless the evidence still points there.`;

export { defaultAdapterFor };

function gitShow(repoDir: string, ref: string): string | null {
  try {
    return execFileSync("git", ["show", ref], { cwd: repoDir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
}

/** Spec 454 AC-5: the sub-designs a file bullet of any design on `origin/main` records with `issue`, sorted. */
function splitIntoOnMain(repoDir: string, issue: number): string[] {
  const designs = new Map<string, string>();
  let listed = "";
  try {
    listed = execFileSync("git", ["ls-tree", "-r", "--name-only", "origin/main", "--", "docs/designs/"], { cwd: repoDir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    // no origin/main: no design records the issue
  }
  const paths = [...TOP_DESIGNS, ...listed.split("\n").filter((p) => /^docs\/designs\/[^/]+\.md$/.test(p))];
  for (const path of paths) {
    const text = gitShow(repoDir, `origin/main:${path}`);
    if (text !== null) designs.set(path, text);
  }
  return [...(splitLinks(designs).get(issue) ?? [])].sort();
}

function specOnMain(repoDir: string, path: string | null): string {
  return path ? gitShow(repoDir, `origin/main:${path}`) ?? "" : "";
}

/** Spec 071: a spec is on main when `origin/main` holds any file under its directory. */
function specDirOnMain(repoDir: string, specPath: string): boolean {
  try {
    return execFileSync("git", ["ls-tree", "-r", "--name-only", "origin/main", "--", `${specDir(specPath)}/`], { cwd: repoDir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() !== "";
  } catch {
    return false;
  }
}

const specDir = (specPath: string): string => specPath.slice(0, specPath.lastIndexOf("/"));
const specNumber = (specPath: string): number => Number(/^specs\/(\d{3})-/.exec(specPath)?.[1]);

async function gitOut(cwd: string, ...args: string[]): Promise<string> {
  return (await execFileP("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })).stdout;
}

async function gitBytes(cwd: string, ...args: string[]): Promise<Buffer> {
  return (await execFileP("git", args, { cwd, encoding: "buffer", maxBuffer: 64 * 1024 * 1024 })).stdout;
}

async function worktreeHead(worktree: string): Promise<string> {
  return (await gitOut(worktree, "rev-parse", "HEAD")).trim();
}

async function refExists(worktree: string, ref: string): Promise<boolean> {
  try {
    await gitOut(worktree, "rev-parse", "--verify", "--quiet", `${ref}^{commit}`);
    return true;
  } catch {
    return false;
  }
}

async function isAncestor(worktree: string, a: string, b: string): Promise<boolean> {
  try {
    await gitOut(worktree, "merge-base", "--is-ancestor", a, b);
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether every change `branch` makes since it left main is already on origin/main: true after a squash merge, which
 * leaves the branch's commits off main's history while its content is there.
 */
async function changesOnMain(worktree: string, branch: string): Promise<boolean> {
  const files = (await gitOut(worktree, "diff", "--name-only", "-z", `origin/main...${branch}`)).split("\0").filter(Boolean);
  if (!files.length) return true;
  try {
    await gitOut(worktree, "diff", "--quiet", "origin/main", branch, "--", ...files);
    return true;
  } catch {
    return false;
  }
}

/** Saves the worktree's uncommitted changes and its commits not on origin/main, each skipped when empty. */
async function saveWorktreeWork(deps: DriverDeps, claim: Claim, kind: string): Promise<void> {
  const leftovers = await uncommittedPatch(claim.worktree).catch(() => "");
  const commits = await commitsPatch(claim.worktree, "origin/main").catch(() => "");
  const u = await savePatch(deps.paths, claim.issue, leftovers, deps.now(), `${kind}-uncommitted`);
  const c = await savePatch(deps.paths, claim.issue, commits, deps.now(), `${kind}-commits`);
  if (u || c) deps.log({ kind: "worktree-saved", issue: claim.issue, uncommitted: u, commits: c });
}

/** The lines the PR adds (`origin/main...HEAD`), or those of another range (a run's own: `<start>..HEAD`), per file. */
async function addedLinesByFile(worktree: string, st?: ChainState, range?: string): Promise<Map<string, string[]>> {
  // Spec 473 AC-6: the lines the pull request adds are those of its own patch; a run's own range is as before.
  const out = await ownDiffUnified0(worktree, st, range === undefined ? undefined : [range]);
  const files = new Map<string, string[]>();
  let current: string[] | null = null;
  for (const line of out.split("\n")) {
    if (line.startsWith("+++ ")) {
      const path = line.slice(4);
      current = path === "/dev/null" ? null : [];
      if (current) files.set(path.replace(/^b\//, ""), current);
    } else if (line.startsWith("+") && current) current.push(line.slice(1));
  }
  return files;
}

/** Spec 529: the text each file's diff adds, read for marks across a line break between neighbouring added lines. */
async function addedTextOfFiles(worktree: string, st?: ChainState, range?: string): Promise<Map<string, string>> {
  return addedTextByFile(await ownDiffUnified0(worktree, st, range === undefined ? undefined : [range]));
}

async function addedLines(worktree: string, st?: ChainState): Promise<string[]> {
  return [...(await addedLinesByFile(worktree, st)).values()].flat();
}

const ids = (lines: string[], re: RegExp): number[] => [...new Set(lines.flatMap((l) => [...l.matchAll(re)].map((m) => Number(m[1]))))].sort((a, b) => a - b);
const oneLine = (text: string) => text.replace(/\s*\n\s*/g, " ").trim();

type Lineage = ReturnType<typeof rewriteLineage>;

/** Spec 145 AC-6, spec 331 AC-1: the rewrite path that carries `entry` to the lineage's issue, or null when it is not inherited. */
function inheritedVia(lineage: Lineage, entry: QuestionLogEntry): number[] | null {
  const p = lineage.get(entry.issue);
  if (!p) return null;
  const answeredAt = Date.parse(entry.at);
  const replaced = Date.parse(p.replacedAt);
  return Number.isFinite(answeredAt) && Number.isFinite(replaced) && answeredAt <= replaced ? p.via : null;
}

const provenance = (from: number, via: number[]) => ` (asked on #${from}; rewritten as ${via.map((n) => `#${n}`).join(", then as ")})`;

type ReplyCache = Map<number, Promise<ReplyRead>>;

/** Spec 395 AC-3: a reply comment is read at most once per cache (one stage input or one result). A failed read is a value, never a throw. */
function readReply(deps: DriverDeps, cache: ReplyCache, id: number): Promise<ReplyRead> {
  let p = cache.get(id);
  if (!p) {
    p = deps.gh.commentAsItStands(id).then(
      (ok): ReplyRead => ({ ok }),
      (e): ReplyRead => ({ error: e instanceof Error ? e.message : String(e) }),
    );
    cache.set(id, p);
  }
  return p;
}

/** Spec 145 rewrite rows -> lineage; an unreadable triage file establishes no lineage. */
async function lineageOf(deps: DriverDeps, issue: number): Promise<Lineage> {
  let rows: TriageEntry[] = [];
  try {
    rows = await readJsonLines<TriageEntry>(deps.paths.findingsTriage);
  } catch {
    // an unreadable triage file establishes no lineage
  }
  return rewriteLineage(rows, issue);
}

type NamedOutcome = { entry: QuestionLogEntry; read: ReplyRead | null } & ({ stands: true } | { stands: false; reason: string });

/**
 * Spec 395 section 3, rule 3: the answered entries that rules 1 and 2 do not verify for `issue` and that `body` names (only `only`, when given), each
 * decided by whether the maintainer's reply still stands. At most ten are read; a later one is unverified. Reads the log, the
 * triage file and the reply comments (through `cache`); writes nothing.
 */
async function namedOutcomes(deps: DriverDeps, cache: ReplyCache, issue: number, body: string, only?: number): Promise<NamedOutcome[]> {
  const entries = await answeredEntries(deps.paths);
  if (!entries.some((e) => namesEntry(body, e))) return [];
  const lin = await lineageOf(deps, issue);
  const named = namedEntries(body, entries, (e) => e.issue === issue || inheritedVia(lin, e) !== null);
  const out: NamedOutcome[] = [];
  for (const n of named) {
    if (only !== undefined && n.entry.question_comment_id !== only) continue;
    if (!n.read) {
      out.push({ entry: n.entry, read: null, stands: false, reason: "more than ten answers are named" });
      continue;
    }
    // Spec 542: a Telegram entry's record is the scheduler's comment, so every channel reads the logged reply comment.
    const id = n.entry.reply_comment_id ?? null;
    const read = id === null ? null : await readReply(deps, cache, id);
    out.push({ entry: n.entry, read, ...replyStands(n.entry, deps.cfg.maintainer, deps.cfg.app.bot_login, read) });
  }
  return out;
}

type Cited =
  | { kind: "verified"; entry: QuestionLogEntry; via?: { from: number; issues: number[] }; named?: { read: ReplyRead | null } }
  | { kind: "named-unverified"; entry: QuestionLogEntry; reason: string };

/**
 * Spec 145 AC-6, spec 395 section 3: the one rule for a cited answer. It is verified for `issue` when the questions log has an
 * `answered` entry for it (1) on `issue`, (2) on an issue the filer's rewrite rows show was replaced (directly or through
 * rewrites) by `issue`, answered no later than that rewrite, or (3) that `body` names while the maintainer's own reply still
 * stands. Rules 1 and 2 read nothing from GitHub. Reads the log and `findings/triage.jsonl`; writes nothing.
 */
async function citedAnswer(deps: DriverDeps, cache: ReplyCache, issue: number, body: string, id: number): Promise<Cited | null> {
  const entry = await answeredEntry(deps.paths, id);
  if (entry === null) return null;
  if (entry.issue === issue) return { kind: "verified", entry };
  const via = inheritedVia(await lineageOf(deps, issue), entry);
  if (via) return { kind: "verified", entry, via: { from: entry.issue, issues: via } };
  const n = (await namedOutcomes(deps, cache, issue, body, id))[0];
  if (!n) return null;
  return n.stands ? { kind: "verified", entry: n.entry, named: { read: n.read } } : { kind: "named-unverified", entry: n.entry, reason: n.reason };
}

const namedProvenance = (from: number) => ` (asked on #${from}; named in this issue's body)`;

/** AC-10, C7, spec 395: every id the diff cites, verified only by an `answered` entry in the questions log for this issue, an issue it replaced by rewrite (spec 145) or one its body names with the maintainer's reply standing. */
async function answeredQuestions(deps: DriverDeps, issue: number, worktree: string, body: string, cache: ReplyCache, st?: ChainState): Promise<string> {
  const cited = ids(await addedLines(worktree, st), CITED);
  if (!cited.length) return "(none)";
  const lines: string[] = [];
  for (const id of cited) {
    const c = await citedAnswer(deps, cache, issue, body, id);
    if (!c) {
      lines.push(`#${id}: NOT verified; treat as no citation`);
      continue;
    }
    if (c.kind === "named-unverified") {
      lines.push(`#${id}: NOT verified; treat as no citation (asked on #${c.entry.issue} and named in this issue's body, but ${c.reason})`);
      continue;
    }
    const how = c.named ? namedProvenance(c.entry.issue) : c.via ? provenance(c.via.from, c.via.issues) : "";
    let suffix = "";
    if (c.named) {
      if (c.named.read !== null) suffix = replySuffix(c.entry, deps.cfg.maintainer, c.named.read);
    } else {
      const reply = replyToRead(c.entry);
      if (reply !== null) suffix = replySuffix(c.entry, deps.cfg.maintainer, await readReply(deps, cache, reply));
    }
    lines.push(`#${id}: verified${how ? how : "."}${how ? "." : ""} Question: ${(c.entry.question?.question ?? "(not logged)").split("\n")[0]}. Answer: ${oneLine(c.entry.answer ?? "")}${suffix}`);
  }
  return lines.join("\n");
}

/** Task 6 ruling: an ADR an earlier fix recorded stays in scope on the issue PR when its added lines carry a mark verified for this issue (citedAnswer). */
async function verifiedDecisionFiles(deps: DriverDeps, issue: number, worktree: string, body: string, st?: ChainState): Promise<string[]> {
  const cache: ReplyCache = new Map();
  const out: string[] = [];
  for (const [file, text] of await addedTextOfFiles(worktree, st)) {
    if (!file.startsWith(DECISIONS)) continue;
    for (const id of markIds(text)) {
      if ((await citedAnswer(deps, cache, issue, body, id))?.kind === "verified") {
        out.push(file);
        break;
      }
    }
  }
  return out;
}

/** A capability answer is not a decision and is not recorded (AC-18): only answers still to record need their marks (TI1). */
const answerToRecord = (s: ChainState): boolean => s.recordIds.length > 0;

const marksAll = (texts: Iterable<string>, questionIds: number[]): boolean => {
  const all = [...texts];
  return questionIds.every((id) => all.some((t) => hasMark(t, id)));
};

/** TI1: every answer still to record carries its mark in the lines this run added (`<start>..HEAD`), not in earlier commits. */
async function carriesMarks(worktree: string, questionIds: number[], start: string): Promise<boolean> {
  return marksAll((await addedTextOfFiles(worktree, undefined, `${start}..HEAD`)).values(), questionIds);
}

/** Every file the branch adds (`origin/main...HEAD`). */
async function addedFiles(worktree: string, st?: ChainState): Promise<string[]> {
  return ownAddedFiles(worktree, st);
}

/** Files under docs/decisions/ the PR adds (`origin/main...HEAD`). */
async function addedDecisionFiles(worktree: string, st?: ChainState): Promise<string[]> {
  return (await addedFiles(worktree, st)).filter((f) => f.startsWith(DECISIONS));
}

/**
 * Spec 558 AC-10: the number coordinator reads both lanes. A public chain's own sources are its deps, the private lane's
 * `privateNumbers`; a private chain's own are its deps, and the public lane's `publicNumbers` (read with the public lane's client).
 */
const numberDeps = (deps: DriverDeps): NumberDeps => {
  const base = { authors: [deps.cfg.app.bot_login, deps.cfg.maintainer], listClaims, listPaused, listBlocked };
  if (deps.lane === "private") {
    if (!deps.publicNumbers) throw new Error("a private chain's reservation needs the public lane's number sources");
    return { ...base, ...deps.publicNumbers, privateLane: { repoDir: deps.repoDir, paths: deps.paths, gh: deps.gh } };
  }
  return { ...base, repoDir: deps.repoDir, paths: deps.paths, gh: deps.gh, ...(deps.privateNumbers ? { privateLane: deps.privateNumbers } : {}) };
};
/** Spec 558 AC-10: the claim a reservation is for, by lane and issue. */
const holderKey = (deps: DriverDeps, issue: number): HolderExcept => (deps.lane === "private" ? { issue, lane: "private" } : issue);
/** The pull requests that are this chain's own, whose added numbers the chain does not collide with. */
const ownPrs = (claim: Claim, ...more: (number | undefined)[]): number[] => [claim.state.pr?.number, claim.state.parkedPr?.number, ...more].filter((n): n is number => n !== undefined);

/** Spec 065 AC-3, AC-4: the first number the branch's added paths take that main, another open PR or another claim holds, as a failure reason. */
async function heldNumberReason(deps: DriverDeps, claim: Claim, kinds: ("spec" | "adr")[], ...more: (number | undefined)[]): Promise<string | null> {
  const added = (await addedFiles(claim.worktree, claim.state)).filter((f) => numberedPaths([f]).some((p) => kinds.includes(p.kind)));
  if (!added.length) return null;
  const hit = collisions(added, await holders(numberDeps(deps), holderKey(deps, claim.issue), ownPrs(claim, ...more)))[0];
  if (!hit) return null;
  return hit.kind === "spec" ? `result: spec number ${fmtSpec(hit.number)} is held by ${hit.holder}` : `result: ADR ${fmtAdr(hit.number)} is held by ${hit.holder}`;
}

/** Spec 071 AC-2: the first reason a spec result's or fix result's `spec_path` is not a valid move from the issue's line path, or null. */
export async function specMoveReason(deps: DriverDeps, claim: Claim, linePath: string, specPath: string, ...more: (number | undefined)[]): Promise<string | null> {
  const state = claim.state;
  if (state.track !== "spec") return "result: spec_path differs from the issue's Spec: line";
  if (specDirOnMain(deps.repoDir, linePath)) return `result: the spec at ${linePath} is on main and cannot move`;
  const oldDir = specDir(linePath);
  const newDir = specDir(specPath);
  if ((await gitOut(claim.worktree, "ls-tree", "-r", "--name-only", "HEAD", "--", `${oldDir}/`)).trim() !== "") return `result: spec moved to ${specPath} but ${oldDir}/ still holds files`;
  if ((await gitOut(claim.worktree, "ls-tree", "--name-only", "HEAD", "--", `${newDir}/spec.md`, `${newDir}/README.md`)).trim() === "") return `result: no spec at ${specPath}`;
  const number = specNumber(specPath);
  if (number !== specNumber(linePath) && number !== state.reserved.spec) {
    return `result: spec number ${fmtSpec(number)} is not the issue's ${fmtSpec(specNumber(linePath))} or the reserved ${state.reserved.spec === null ? "(none)" : fmtSpec(state.reserved.spec)}`;
  }
  // The target directory itself: a landed spec's directory is never a move target, though the branch only modifies its files.
  if (specDirOnMain(deps.repoDir, specPath)) return `result: spec number ${fmtSpec(number)} is held by origin/main`;
  return heldNumberReason(deps, claim, ["spec", "adr"], ...more);
}

/** Spec 071 AC-4: the scheduler rewrites the issue's Spec: line to the moved spec, and the reservation, if any, is spent. */
async function moveSpecLine(deps: DriverDeps, claim: Claim, issueBody: string, from: string, to: string): Promise<void> {
  await deps.gh.setIssueBody(claim.issue, withSpecPath(issueBody, to));
  deps.log({ kind: "spec-moved", issue: claim.issue, from, to });
  claim.state.reserved = { ...claim.state.reserved, spec: null };
}

/**
 * AC-18, TI1: a fix recording a technical answer adds a file under docs/decisions/, and the lines this run wrote to such
 * files carry the mark of every answer still to record.
 */
async function recordsAnswer(worktree: string, questionIds: number[], start: string, st?: ChainState): Promise<boolean> {
  const adrs = new Set(await addedDecisionFiles(worktree, st));
  const texts = [...(await addedTextOfFiles(worktree, undefined, `${start}..HEAD`)).entries()].filter(([f]) => adrs.has(f)).map(([, t]) => t);
  return adrs.size > 0 && marksAll(texts, questionIds);
}

/**
 * C8, spec 062 AC-1: the answered questions for the question check, split by the logged question's kind: decisions
 * (product, technical, or not logged) may settle the new question; capability answers are reported actions, which settle
 * one only if the action was carried out. Spec 121 AC-5: a question the check marked as a protected change is a decision
 * whatever its kind. Spec 331: the issue's own entries and those its rewrite predecessors held when rewritten, in log
 * order. Reads the log and `findings/triage.jsonl`; writes nothing.
 */
async function issueAnswers(deps: DriverDeps, issue: number, body: string, cache: ReplyCache): Promise<{ answered: string; reported: string }> {
  const all = await answeredEntries(deps.paths);
  const lineage = await lineageOf(deps, issue);
  // Spec 395 AC-5: the named entries, by question id (the first answered entry of an id is the one named).
  const named = new Map((await namedOutcomes(deps, cache, issue, body)).map((o) => [o.entry.question_comment_id, o] as const));
  const entries = all.flatMap((e) => {
    if (e.issue === issue) return [{ ...e, from: "", suffix: "" }];
    const via = inheritedVia(lineage, e);
    if (via) return [{ ...e, from: provenance(e.issue, via), suffix: "" }];
    const n = e.question_comment_id === undefined ? undefined : named.get(e.question_comment_id);
    if (n?.stands && n.entry.issue === e.issue) return [{ ...e, from: namedProvenance(e.issue), suffix: n.read === null ? "" : replySuffix(e, deps.cfg.maintainer, n.read) }];
    return [];
  });
  const text = (e: (typeof entries)[number]) => `${e.from}: Question: ${oneLine(e.question?.question ?? "(not logged)")} Answer: ${oneLine(e.answer ?? "")}${e.suffix}`;
  const isReported = (e: (typeof entries)[number]) => e.question?.kind === "capability" && e.question.protected_change !== true;
  const reported = entries.filter(isReported);
  const decisions = entries.filter((e) => !isReported(e));
  const kindOf = (e: (typeof entries)[number]) => {
    if (e.question?.protected_change === true) return `${e.question.kind}, protected change`;
    return e.question?.kind === "product" || e.question?.kind === "technical" ? e.question.kind : "unknown";
  };
  return {
    answered: decisions.length ? decisions.map((e) => `#${e.question_comment_id} (${kindOf(e)})${text(e)}`).join("\n") : "(none)",
    reported: reported.length ? reported.map((e) => `#${e.question_comment_id} (capability, answered ${e.at})${text(e)}`).join("\n") : "(none)",
  };
}

/** Spec 284 AC-4: the longest answer given whole, and how many entries `earlier_answers` shows. */
const EARLIER_ANSWER_MAX = 4000;
const EARLIER_ANSWERS_SHOWN = 10;

/** Spec 284 AC-4: an answer cut at `EARLIER_ANSWER_MAX`, with a note where the rest is. */
function cutAnswer(e: QuestionLogEntry): string {
  const raw = e.answer ?? "";
  return raw.length > EARLIER_ANSWER_MAX
    ? `${raw.slice(0, EARLIER_ANSWER_MAX)}${e.reply_comment_id !== undefined ? ` [cut; the rest is in reply comment #${e.reply_comment_id} on the issue]` : " [cut]"}`
    : raw;
}

/**
 * Spec 395 AC-7: the answers the maintainer gave on another issue that `body` names, for a spec, design, plan or implement
 * stage, one line each in log order; undefined when the body names none. An entry that does not stand is listed as NOT verified.
 */
async function namedAnswersText(deps: DriverDeps, state: ChainState, issue: number, body: string, cache: ReplyCache): Promise<string | undefined> {
  if (!["spec", "design", "plan", "implement"].includes(state.stage)) return undefined;
  const named = await namedOutcomes(deps, cache, issue, body);
  if (!named.length) return undefined;
  return named.map((n) => {
    const e = n.entry;
    if (!n.stands) return `#${e.question_comment_id} (asked on #${e.issue}): NOT verified (${n.reason})`;
    const kind = e.question ? `${e.question.kind}${e.question.protected_change === true ? ", protected change" : ""}` : "unknown";
    const suffix = n.read === null ? "" : replySuffix(e, deps.cfg.maintainer, n.read);
    return `#${e.question_comment_id} (${kind}, answered ${e.at}, asked on #${e.issue}): Question: ${oneLine(e.question?.question ?? "(not logged)")} Answer: ${oneLine(cutAnswer(e))}${suffix}`;
  }).join("\n");
}

/**
 * Spec 284 AC-4: the answered questions of this issue that the chain does not hold as its answer, oldest first, the newest
 * ten, for a spec, design, plan or implement stage; undefined when there are none. An unreadable log throws.
 */
async function earlierAnswersText(deps: DriverDeps, state: ChainState, issue: number): Promise<string | undefined> {
  if (!["spec", "design", "plan", "implement"].includes(state.stage)) return undefined;
  const entries = (await answeredForIssue(deps.paths, issue)).filter((e) => e.question_comment_id === undefined || !state.answerQuestionIds.includes(e.question_comment_id));
  if (!entries.length) return undefined;
  const shown = entries.slice(-EARLIER_ANSWERS_SHOWN);
  const lines = shown.map((e) => {
    const kind = e.question ? `${e.question.kind}${e.question.protected_change === true ? ", protected change" : ""}` : "unknown";
    return `#${e.question_comment_id} (${kind}, answered ${e.at}): Question: ${oneLine(e.question?.question ?? "(not logged)")} Answer: ${cutAnswer(e)}`;
  });
  const older = entries.length - shown.length;
  return [...(older > 0 ? [`(${older} older answers are not shown; the issue's comments hold them.)`] : []), lines.join("\n\n")].join("\n");
}

/**
 * Spec 463 AC-1, AC-2: the design a split spec PR is read from (a README.md beside the missing spec.md), the design whose
 * `## Children` gained two entries in the PR, with the worktree's texts on the head and the merge base's on the base; null otherwise.
 */
export async function splitDesignOf(worktree: string, specPath: string, diff: string[], st?: ChainState): Promise<string | null> {
  const readme = await readFile(join(worktree, specPath.replace(/[^/]*$/, "README.md")), "utf8").catch(() => null);
  if (readme === null) return null;
  // Spec 473 AC-12: a stacked head's base is the head it was stacked on.
  const base = stackedBase(st) ?? (await gitOut(worktree, "merge-base", "origin/main", "HEAD").catch(() => "")).trim();
  if (!base) return null;
  const read = (f: string): string | null => {
    try { return readFileSync(join(worktree, f), "utf8"); } catch { return null; }
  };
  return splitDesign(diff, read, (f) => gitShow(worktree, `${base}:${f}`), readme);
}

/** Spec 052 AC-4: the top design a parent under docs/designs/ descends from, found by following Parent: lines in the worktree; null when the walk ends elsewhere, at a missing file or a loop. */
export async function designTop(worktree: string, parent: string): Promise<string | null> {
  const seen = new Set<string>();
  let cur: string | null = parent;
  while (cur !== null && cur.startsWith("docs/designs/") && !seen.has(cur)) {
    seen.add(cur);
    const text: string | null = await readFile(join(worktree, cur), "utf8").catch(() => null);
    if (text === null) return null;
    cur = parseSpec(text).parent;
    if (cur !== null && TOP_DESIGNS.includes(cur)) return cur;
  }
  return null;
}

/** Spec 541 AC-3, AC-5: what the run is told about a withdrawal: the claim, the first check's reasoning and the withdrawal scope. */
function withdrawalText(k: NonNullable<ChainState["noChange"]>): string {
  return [
    "THIS IS A WITHDRAWAL pull request (spec 541): it has no spec. It only removes planned work from a design's `## Children`; the issue is closed by a second check of the claim after it merges.",
    `The no_change claim, made by the ${k.by} stage:\n${JSON.stringify(k.claim, null, 2)}`,
    `The first check's reasoning, which names the bullets to withdraw:\n${k.withdrawal!.reasoning}`,
    "The withdrawal scope: files of `docs/designs/`; the `## Children` section of `docs/product-spec.md` or `docs/delivery-system-design.md`; and files deleted from the spec directory of a file bullet recording `(issue #<n>)` that the same diff removes. Never a `Spec:` line, a new spec, bullet or ADR.",
  ].join("\n\n");
}

/** Spec 541 AC-3, AC-4: the chain's kept claim is waiting on a withdrawal pull request (the spec stage in mode `withdraw`, and its PR until it merges). */
export function withdrawalPending(state: Pick<ChainState, "track" | "noChange">): boolean {
  return state.track === "spec" && !!state.noChange?.withdrawal && state.noChange.withdrawal.pr === null;
}

/** Spec 541 AC-4: the withdrawal scope, judged on the whole own patch (names and statuses), reporting only on `diff`. */
async function withdrawalScope(deps: DriverDeps, claim: Claim, diff: string[]): Promise<ScopeResult> {
  const state = claim.state;
  const out = await ownNameStatus(claim.worktree, state, "HEAD", "origin/main");
  const changes: { status: string; path: string }[] = [];
  for (const line of out.split("\n").filter(Boolean)) {
    const [st, a, b] = line.split("\t");
    if (st!.startsWith("R") || st!.startsWith("C")) changes.push({ status: "D", path: a! }, { status: "A", path: b! });
    else changes.push({ status: st![0]!, path: a! });
  }
  // A path the patch has not committed yet (the worktree's own edits) is judged as modified.
  for (const p of diff) if (!changes.some((c) => c.path === p)) changes.push({ status: "M", path: p });
  const base = (p: string): string | null => ownBaseText(deps.repoDir, state, p, gitShow) ?? gitShow(deps.repoDir, `origin/main:${p}`);
  const now = (p: string): string | null => {
    try {
      return readFileSync(join(claim.worktree, p), "utf8");
    } catch {
      return null;
    }
  };
  return withdrawalScopeGate(claim.issue, changes, base, now, diff);
}

/** AC-21, AC-22: the spec PR's scope, judged with the spec's Parent: from the worktree and the parent before (origin/main) and after; the spec's text goes to the gate for the links of spec 039 AC-4. */
async function specTrackScope(deps: DriverDeps, claim: Claim, diff: string[], specPath: string | null): Promise<ScopeResult> {
  if (withdrawalPending(claim.state)) return withdrawalScope(deps, claim, diff);
  if (!specPath) return { ok: false, violations: ["the issue body has no Spec: line naming the spec this PR changes"] };
  const text = await readFile(join(claim.worktree, specPath), "utf8").catch(() => "");
  // Spec 031 AC-9, spec 463: a split has a README.md pointer and no spec.md; the parent is then the parent of the design that gained the children.
  const readmeThere = !text && existsSync(join(claim.worktree, specPath.replace(/[^/]*$/, "README.md")));
  const design = readmeThere ? await splitDesignOf(claim.worktree, specPath, diff, claim.state) : null;
  const designText = design ? await readFile(join(claim.worktree, design), "utf8").catch(() => "") : "";
  const parent = text ? parseSpec(text).parent : design ? parseSpec(designText).parent : null;
  // Spec 473 AC-4: for a stacked claim the earlier text is the text at B.
  const earlier = (path: string): string => ownBaseText(deps.repoDir, claim.state, path, gitShow) ?? gitShow(deps.repoDir, `origin/main:${path}`) ?? "";
  const before = parent ? earlier(parent) : "";
  const after = parent ? await readFile(join(claim.worktree, parent), "utf8").catch(() => "") : "";
  let top: { path: string; before: string; after: string } | null = null;
  const topPath = parent?.startsWith("docs/designs/") ? await designTop(claim.worktree, parent) : null;
  if (topPath) {
    top = {
      path: topPath,
      before: earlier(topPath),
      after: await readFile(join(claim.worktree, topPath), "utf8").catch(() => ""),
    };
  }
  // The top designs are open while the chain records a product answer, which a protected-change answer is (spec 121 AC-4).
  const result = specScopeGate(diff, specPath, parent, before, after, claim.state.answerKind === "product", text, top);
  if (readmeThere && design === null && !result.ok) {
    const none = `${specPath}: no Parent line`;
    const line = `${specPath.replace(/\/spec\.md$/, "")}/README.md: a split whose diff has no design under docs/designs/ that gains two children`;
    return { ...result, violations: result.violations.map((v) => (v === none ? line : v)) };
  }
  return result;
}

/** Spec 040: the chain's holds with the entry for a branch set to a head, or removed. */
function setHeld(state: ChainState, branch: string, head: string): ChainState {
  return { ...state, heldWork: state.heldWork.map((h) => (h.branch === branch ? { branch, head, ...(h.pr !== undefined ? { pr: h.pr } : {}) } : h)) };
}
function dropHeld(state: ChainState, branch: string): ChainState {
  return { ...state, heldWork: state.heldWork.filter((h) => h.branch !== branch) };
}

/** Spec 011 AC-4: what the resumed stage is told about the work it left before its question. */
async function heldWorkText(deps: DriverDeps, claim: Claim): Promise<string | undefined> {
  const held = heldOn(claim.state, branchOf(claim.state));
  // Never claim work the worktree does not hold: the preparation kept it, advanced it, or dropped it.
  if (!held || (await worktreeHead(claim.worktree)) !== held.head) return unheldWorkText(claim);
  const pushed = await pushedBranch(claim.worktree, held.branch);
  const prs = await openPrsFrom(deps, claim.issue, held.branch);
  // A failed lookup is "unknown", never "not on origin" or "(none)": the stage must not open a second PR on a guess.
  const where = pushed === null ? "whether it is on origin: unknown (lookup failed)" : pushed ? "it is on origin" : "it is not on origin";
  const open = prs === null ? "unknown (lookup failed)" : prs.length ? prs.map((n) => `#${n}`).join(", ") : "(none)";
  // Spec 053 AC-4: a carried entry is the work of an earlier attempt that stopped, not of a stage that asked a question.
  const closedAt = held.pr !== undefined ? claim.state.closedWork.find((c) => c.pr === held.pr) : undefined;
  const closing = held.pr !== undefined
    ? `This is the work of this issue's earlier chain, PR #${held.pr}, closed (not merged) when the issue was abandoned${closedAt?.at ? ` on ${closedAt.at}` : ""}; it builds on an older \`origin/main\`; the issue's comments hold the abandonment record and the retry's reason; check the work against the issue, its parent design and \`main\` as it is now, and continue from it instead of writing it again.`
    : held.carried !== undefined
    ? `This is the work of your earlier attempt at this stage, which stopped before it finished (${held.carried}). Check it against the plan and finish the remaining tasks; do not start again.`
    : "This is your own work from before your question was asked; you continue from it, you do not start again.";
  return [
    `Branch ${held.branch} is at ${held.head}; ${where}.`,
    `Open pull requests from it: ${open}.`,
    closing,
  ].join("\n");
}

/** Spec 554: said wherever a saved commits patch is named; `git am` without `--keep-cr` drops the CR of CRLF lines. */
export const KEEP_CR_APPLY = "Apply the patch with `git am --keep-cr`: plain `git am` drops the carriage return of every CRLF line.";

/** Spec 284 AC-3: with no PR bound and no hold kept, the closed PR's pointer (spec 113), then the work the stale-branch cleanup dropped on this branch, newest first. */
function unheldWorkText(claim: Claim): string | undefined {
  const s = claim.state;
  const pointer = closedWorkPointer(claim);
  if (s.pr !== null || !["spec", "design", "plan", "implement"].includes(s.stage)) return pointer;
  const dropped = s.droppedWork.filter((d) => d.branch === branchOf(s)).reverse();
  if (!dropped.length) return pointer;
  const lines = dropped.map((d) => {
    const closed = d.prs.length ? ` It closed PR ${d.prs.map((n) => `#${n}`).join(", ")} from it; the commits stay on origin at ${d.prs.map((n) => `refs/pull/${n}/head`).join(", ")}.` : "";
    const patch = d.patch ? ` Its commits are saved as a patch at ${d.patch} on this machine. ${KEEP_CR_APPLY}` : " No patch of it was saved.";
    return `An earlier run left ${d.branch} at ${d.head} on origin, and the scheduler's cleanup dropped it on ${d.at}.${closed}${patch}`;
  });
  const closing = branchOf(s) === `issue-${s.issue}`
    ? "This is work of this issue from an attempt that failed or a chain that was abandoned. Read it as reference where your plan or task covers the same ground; the history says what failed."
    : "This is work of this issue that no run was told to continue: a failed attempt's, or a chain that was abandoned. The history and the issue's comments say what failed. Read it, check it against the issue, its parent design and main as it is now, and reuse what holds instead of writing it again.";
  return [...(pointer ? [pointer] : []), lines.join("\n"), closing].join("\n\n");
}

/** Spec 113 AC-4: with no PR bound and no hold kept, the earlier chain's closed PR on this branch is still pointed to. */
function closedWorkPointer(claim: Claim): string | undefined {
  const s = claim.state;
  if (s.pr !== null || !["spec", "design", "plan", "implement"].includes(s.stage)) return undefined;
  const c = s.closedWork.find((w) => w.branch === branchOf(s));
  if (!c) return undefined;
  const when = c.at ? `, closed when the issue was abandoned on ${c.at}` : ", closed when the issue was abandoned";
  const patch = c.patch ? `Its commits are saved as a patch at ${c.patch} on this machine` : "No patch of it was saved";
  const tail = c.branch === `issue-${s.issue}`
    ? "This chain's plan is new; read the earlier work as reference where the plan covers the same ground."
    : "Read the work and continue from it instead of writing it again.";
  const apply = c.patch ? ` ${KEEP_CR_APPLY}` : "";
  return `The earlier chain's PR #${c.pr} (${c.branch} at ${c.head}${when}) is not restored on this branch. ${patch} and stay on origin at refs/pull/${c.pr}/head.${apply} ${tail}`;
}

/** Spec 101 AC-4: put before the next fix's input when the previous fix for a failed check returned the head unchanged without a verdict. */
export const UNCHANGED_WITHOUT_VERDICT_PARAGRAPH = "The previous fix run returned the head unchanged and no `out_of_scope` verdict. On this PR that is a counted fix and the fix loop ends in the issue's abandonment. Either change a file inside this PR's scope that clears the failure, or return your head unchanged with `out_of_scope: { cause, paths }` as described below; a finding is not a verdict.";

async function buildInput(
  deps: DriverDeps, claim: Claim, issueTitle: string, issueBody: string, specText: string, ci: string | undefined, answered: string | undefined, reported: string | undefined, cache: ReplyCache,
): Promise<StageInput> {
  const s = claim.state;
  const pr = s.pr ? { number: s.pr.number, head_sha: s.pr.head_sha, url: `https://github.com/${deps.cfg.repo}/pull/${s.pr.number}` } : undefined;
  let fixInput = s.pendingFixInput === null ? undefined : s.conflictPending ? `${CONFLICT_FIX_LINE}\n${s.pendingFixInput}` : s.pendingFixInput;
  // Spec 353 AC-6: while a planned spec change is owed, every fix of the issue PR is told of it, after the input of the moment.
  if (s.stage === "fix" && s.track === "issue" && s.specChange?.planned) {
    const owed = specChangeFixText(s.specChange);
    if (!fixInput?.includes(owed)) fixInput = fixInput === undefined ? owed : `${fixInput}\n\n${owed}`;
  }
  // Spec 006 AC-10: judged on the whole input, since the owed text carries the review's findings.
  if (fixInput?.includes(ROOT)) fixInput = `${CHARTER_REVERT_LINE}\n${fixInput}`;
  if (fixInput !== undefined && s.stage === "fix" && (s.track === "spec" || s.track === "design") && fixInput.includes("A required check failed:")) {
    fixInput = `${fixInput}\n\n${OUT_OF_SCOPE_PARAGRAPH}`;
    if (s.blocked?.agedPaths?.length) fixInput = `${fixInput}\n\n${AGED_PATHS_PARAGRAPH(s.blocked.agedPaths)}`;
    if (s.unchangedWithoutVerdict) fixInput = `${UNCHANGED_WITHOUT_VERDICT_PARAGRAPH}\n\n${fixInput}`;
  }
  // The question a resumed stage answers: on the state while it is asked, from the log's answered entry once it is answered (AC-15).
  let question = s.question;
  if (!question && s.answer !== null && s.answerQuestionId !== null) question = (await answeredEntry(deps.paths, s.answerQuestionId))?.question ?? null;
  return {
    issue: { number: claim.issue, title: issueTitle, body: issueBody },
    spec: specText, plan: s.plan ?? undefined, pr, ci,
    fix_input: fixInput,
    history: s.history.length ? s.history.join("\n\n") : undefined,
    question: question ? questionBody(question, deps.cfg.maintainer) : undefined,
    // Each reply already carries its "Question #<id>: " prefix (T3).
    answer: s.answer ?? undefined,
    mode: s.specMode ?? undefined,
    // CM2: the question check of a decide-mode new blocker sees the question sent back and why.
    decide_input: s.decideInput === null ? undefined
      : claim.state.stage === "question-check" && s.decidedQuestion
        ? `Sent back earlier for the asking stage to decide: ${s.decidedQuestion.question}\nThe reasoning given: ${s.decideInput}`
        : s.decideInput,
    spec_problem: s.specProblem ?? undefined,
    spec_path: specPathFromIssueBody(issueBody) ?? undefined,
    spec_number: ["spec", "implement", "fix"].includes(s.stage) && s.reserved.spec !== null ? fmtSpec(s.reserved.spec) : undefined,
    adr_number: ["spec", "implement", "fix"].includes(s.stage) && s.reserved.adr !== null ? fmtAdr(s.reserved.adr) : undefined,
    design_problem: s.designProblem ?? undefined,
    viewports: DESIGN_VIEWPORTS,
    answered_questions: answered,
    reported_actions: reported,
    held_work: claim.state.stage === "question-check" || claim.state.stage === "no-change-check" ? undefined : await heldWorkText(deps, claim),
    earlier_answers: await earlierAnswersText(deps, s, claim.issue),
    named_answers: await namedAnswersText(deps, s, claim.issue, issueBody, cache),
    mention_accounts: await mentionAccounts(deps.paths, deps.cfg),
    result_path: "", profile_instructions: "",
  };
}

function pickProfile(deps: DriverDeps, def: StageDefinition, state: ChainState, security: boolean): Profile | null {
  if (def.name === "question-check" || def.name === "no-change-check") return null;
  // AC-4, AC-21: the security profile wins over spec on a spec PR.
  if (def.name === "review" && security) return resolveProfile(deps.agentsDir, "security");
  // D9: everything on the spec PR (its review, fix and implement) works under the spec profile.
  if (state.track === "spec" && (def.name === "review" || def.name === "fix" || def.name === "implement")) return resolveProfile(deps.agentsDir, "spec");
  // Spec 029 AC-3: the design PR's review and fix work under the design profile.
  if (state.track === "design" && (def.name === "review" || def.name === "fix" || def.name === "implement")) return resolveProfile(deps.agentsDir, "design");
  if (def.profile === "none") return null;
  // I4: an unknown profile throws; the plan stage already refused a domain with no profile.
  return resolveProfile(deps.agentsDir, def.profile === "from-issue" ? state.plan?.domain ?? "backend" : def.profile);
}

/**
 * AC-10/AC-11: the result must name the commit the worktree is on, and the PR must be open, from `bound.branch` into
 * main, at that same commit (I1). Returns the PR when it is bound, else null.
 */
async function prBound(deps: DriverDeps, claim: Claim, bound: { prNumber: number; branch: string }, headSha: string): Promise<PullRequestInfo | null> {
  if (headSha !== (await worktreeHead(claim.worktree))) return null;
  const pr = await deps.gh.pullRequest(bound.prNumber);
  // An open PR only: after a crash between a re-plan's close_pr and the claim write, a fix must not bind to the closed PR.
  return pr.state === "open" && pr.head_sha === headSha && pr.base_ref === "main" && pr.head_ref === bound.branch ? pr : null;
}

/** The bot identity every commit the scheduler makes or rewrites carries (stage commits and rebases alike). */
function botIdentity(deps: DriverDeps): { name: string; email: string } {
  return { name: deps.cfg.app.bot_login, email: `${deps.cfg.app.bot_login}@users.noreply.github.com` };
}

/**
 * T2: with no PR bound, the chain's branch must not exist on origin: a failed attempt (an implement or spec run that
 * pushed but failed before reporting its PR, a retry, a re-plan, a re-claim after a release) may have left it there,
 * with an open PR, and the next push or `gh pr create` would collide with it. Its commits are saved as a patch, any
 * open PR from it is closed with a comment, and the branch is deleted on GitHub.
 *
 * Spec 268: with `held` (the kept head of a hold the preparation keeps on this branch) a branch on origin at `held` or at
 * an ancestor of it is left alone, because the stage's push fast-forwards it; any other head is dropped as above, with
 * its own comment and a `held` field on the record. The hold, worktree and local branch are not touched.
 *
 * Spec 474: an abandonment's `done` also calls it, for each of the issue's branches, with `abandoned` (and no hold): the
 * comment says the issue was abandoned and the log record carries `abandoned: true`.
 */
async function dropStaleRemoteBranch(deps: DriverDeps, claim: Claim, branch: string, held?: string, opts: { abandoned?: boolean } = {}): Promise<void> {
  const ref = `refs/heads/${branch}`;
  const listed = (await gitOut(claim.worktree, "ls-remote", "--heads", "origin", ref)).trim();
  if (!listed) return;
  const tracking = `refs/remotes/origin/${branch}`;
  await gitOut(claim.worktree, "fetch", "-q", "origin", `+${ref}:${tracking}`);
  if (held !== undefined) {
    const remote = (await gitOut(claim.worktree, "rev-parse", tracking)).trim();
    if (remote === held || (await isAncestor(claim.worktree, remote, held))) return;
  }
  const commits = await commitsPatch(claim.worktree, "origin/main", tracking).catch(() => "");
  const saved = await savePatch(deps.paths, claim.issue, commits, deps.now(), "stale-branch");
  const prs = await deps.gh.openPullRequestsFrom(branch).catch((e) => {
    // Deleting the head branch closes its PRs on GitHub anyway; only the comment is lost.
    deps.log({ kind: "warn", issue: claim.issue, msg: `open PRs from ${branch}: ${(e as Error).message}` });
    return [] as number[];
  });
  // Spec 284 AC-1: what the cleanup drops is recorded in the state and the ledger before a PR is closed or the branch deleted.
  if (saved !== null || prs.length) {
    const head = (await gitOut(claim.worktree, "rev-parse", tracking)).trim();
    claim.state.droppedWork = addDroppedWork(claim.state.droppedWork, { branch, head, prs: [...prs], patch: saved, at: deps.now().toISOString() });
    await writeClaim(deps.paths, claim);
    await writeLedger(deps.paths, claim.issue, ledgerOf(claim.state));
  }
  for (const pr of prs) {
    await deps.gh.comment(pr, opts.abandoned
      ? `Closed by the scheduler: this PR is from a failed attempt at issue #${claim.issue}, and the issue was abandoned after its escalation path. Its commits are saved as a patch, and a retried chain is pointed to it.`
      : held === undefined
      ? `Closed by the scheduler: this PR is from a failed attempt at issue #${claim.issue}, which starts again from origin/main. Its commits are saved as a patch.`
      : `Closed by the scheduler: this PR is from a failed attempt at issue #${claim.issue}, which continues from its held work at ${held}, not from this branch. Its commits are saved as a patch.`);
    await deps.gh.closePullRequest(pr);
  }
  await deps.gh.deleteBranch(branch);
  await gitOut(claim.worktree, "update-ref", "-d", tracking).catch(() => "");
  deps.log({ kind: "stale-branch-dropped", issue: claim.issue, branch, prs, patch: saved, ...(held === undefined ? {} : { held }), ...(opts.abandoned ? { abandoned: true } : {}) });
}

/** Spec 171: the branches and PR numbers a chain with work to come back to names. */
function namedBy(state: ChainState, recordPr?: number): { branches: string[]; prs: number[] } {
  return {
    branches: [branchOf(state), ...state.heldWork.map((h) => h.branch), ...(state.parkedPr ? [`issue-${state.issue}`] : [])],
    prs: [state.pr?.number, state.parkedPr?.number, recordPr].filter((n) => n !== undefined),
  };
}

/** Spec 171 AC-3: why the open PR `pr` is not this cleanup's to close, the first reason that applies; null when nothing owns it. */
async function strayPrOwner(deps: DriverDeps, claim: Claim, pr: PullRequestInfo): Promise<string | null> {
  if (pr.author !== deps.cfg.app.bot_login) return "not the bot's";
  if (pr.head_ref === branchOf(claim.state)) return "own branch";
  // A chain moves between a claim and a record by writing the new file before removing the old: claims are read on both
  // sides of the records, so one that moves during the reads is still seen.
  const before = await listClaims(deps.paths);
  const paused = await listPaused(deps.paths);
  const blocked = await listBlocked(deps.paths);
  const after = await listClaims(deps.paths);
  const claimed = [claim, ...[...before, ...after].filter((c) => c.issue !== claim.issue)].map((c) => c.state);
  const branch = pr.head_ref;
  if (claimed.some((s) => branchOf(s) === branch || (s.parkedPr !== null && `issue-${s.issue}` === branch))) return "claimed branch";
  if (claimed.some((s) => s.heldWork.some((h) => h.branch === branch))) return "held branch";
  if (claimed.some((s) => namedBy(s).prs.includes(pr.number))) return "bound pr";
  const records = [
    ["paused", paused.map((r) => namedBy(r.state))],
    ["blocked", blocked.map((r) => namedBy(r.state, r.pr?.number))],
  ] as const;
  for (const [kind, named] of records) {
    if (named.some((o) => o.branches.includes(branch))) return `${kind} branch`;
    if (named.some((o) => o.prs.includes(pr.number))) return `${kind} pr`;
  }
  return null;
}

/**
 * Spec 171: a result that failed with `pr mismatch` may name a PR the attempt opened on a branch no chain works on, which
 * T2 never visits. Such a PR is treated as T2 treats the chain's branch: its commits are saved as a patch, it is closed
 * with a comment and its branch is deleted. A failure here is logged and changes nothing about the stage's failure.
 */
async function dropStrayPr(deps: DriverDeps, claim: Claim, prNumber: number): Promise<void> {
  try {
    const pr = await deps.gh.pullRequest(prNumber);
    if (pr.state !== "open") return;
    const branch = pr.head_ref;
    const reason = await strayPrOwner(deps, claim, pr);
    if (reason) {
      deps.log({ kind: "stray-pr-kept", issue: claim.issue, pr: prNumber, branch, reason });
      return;
    }
    if (branch === "main") return;
    const tracking = `refs/remotes/origin/stray-pr-${prNumber}`;
    await gitOut(claim.worktree, "fetch", "-q", "origin", `+refs/pull/${prNumber}/head:${tracking}`);
    const commits = await commitsPatch(claim.worktree, "origin/main", tracking);
    const saved = await savePatch(deps.paths, claim.issue, commits, deps.now(), "stray-pr");
    await deps.gh.comment(prNumber, neutraliseMarkers(`Closed by the scheduler: this PR is from branch ${branch}, not branch ${branchOf(claim.state)} that the stage result for issue #${claim.issue} had to use, so the result failed (result: pr mismatch). Its commits are saved as a patch.`));
    await deps.gh.closePullRequest(prNumber);
    await deps.gh.deleteBranch(branch);
    await gitOut(claim.worktree, "update-ref", "-d", tracking).catch(() => "");
    deps.log({ kind: "stray-pr-closed", issue: claim.issue, pr: prNumber, branch, patch: saved });
  } catch (e) {
    deps.log({ kind: "stray-pr-cleanup-failed", issue: claim.issue, pr: prNumber, msg: (e as Error).message });
  }
}

/** Whether `branch` exists on origin (a live lookup, not the tracking ref); null when the lookup failed. */
async function pushedBranch(worktree: string, branch: string): Promise<boolean | null> {
  try {
    return (await gitOut(worktree, "ls-remote", "--heads", "origin", `refs/heads/${branch}`)).trim() !== "";
  } catch {
    return null;
  }
}

/** The open PRs from `branch`; null when the lookup failed (logged). */
async function openPrsFrom(deps: DriverDeps, issue: number, branch: string): Promise<number[] | null> {
  return deps.gh.openPullRequestsFrom(branch).catch((e) => {
    deps.log({ kind: "warn", issue, msg: `open PRs from ${branch}: ${(e as Error).message}` });
    return null;
  });
}

/**
 * Spec 011 AC-1: a stage's result carries a question, so the work it left is kept. The commits not on origin/main are
 * saved as a `held` patch first (a lost worktree costs nothing), then logged; the returned head goes on the event.
 */
async function holdWork(deps: DriverDeps, claim: Claim, stage: Exclude<AgentStageName, "question-check" | "no-change-check" | "review">, carried?: string): Promise<string> {
  const head = await worktreeHead(claim.worktree);
  // Spec 015 AC-10: a recorded run checked again after a throw already saved and logged this head's held work.
  if (claim.stageRun?.held?.head === head) return head;
  const branch = branchOf(claim.state);
  const commits = await commitsPatch(claim.worktree, "origin/main");
  const patch = !patchIsEmpty(commits) ? await savePatch(deps.paths, claim.issue, commits, deps.now(), "held") : null;
  const pushed = await pushedBranch(claim.worktree, branch);
  const prs = await openPrsFrom(deps, claim.issue, branch);
  deps.log({ kind: "held-work", issue: claim.issue, stage, branch, head, pushed, prs, patch, ...(carried === undefined ? {} : { carried }) });
  if (claim.stageRun) {
    claim.stageRun = { ...claim.stageRun, held: { head, patch } };
    await writeClaim(deps.paths, { ...claim, last_activity_at: deps.now().toISOString() });
  }
  return head;
}

/**
 * Spec 011 AC-2, AC-5: with no PR bound and held work on the chain's branch, the work is kept where it is: the branch
 * is put at the held head when the worktree lost it, and nothing is patched, dropped or reset. Returns false when
 * there is nothing to keep (the held head is on main, or the work is lost), and the failed-attempt path applies.
 * Spec 268: `syncWorktree` then drops a branch on origin that the kept head does not build on.
 */
async function keepHeldWork(deps: DriverDeps, claim: Claim, branch: string): Promise<boolean> {
  const held = heldOn(claim.state, branch)!;
  const wt = claim.worktree;
  if (await refExists(wt, held.head) && await isAncestor(wt, held.head, "origin/main")) return false;
  let head = held.head;
  if (await refExists(wt, held.head)) {
    const current = (await gitOut(wt, "rev-parse", "--abbrev-ref", "HEAD")).trim();
    const local = `refs/heads/${branch}`;
    const tip = (await refExists(wt, local)) ? (await gitOut(wt, "rev-parse", local)).trim() : null;
    if (tip !== null && tip !== held.head && (await isAncestor(wt, held.head, tip))) {
      // The resumed stage committed on top of its held work (then failed, was postponed or crashed): that is held work too.
      if (current !== branch) await checkoutBranch(wt, branch, tip);
      head = tip;
      claim.state = setHeld(claim.state, branch, head);
      deps.log({ kind: "held-work-advanced", issue: claim.issue, branch, from: held.head, to: head });
    } else if (current !== branch || tip !== held.head) {
      // The branch went elsewhere: its own commits are saved before it is put back at the held head (spec 005).
      // Only the branch's own commits: not the held head's, and not main's (a branch reset onto a moved main carries them).
      const own = tip !== null && tip !== held.head ? await gitBytes(wt, "format-patch", "--stdout", tip, `^${held.head}`, "^origin/main") : Buffer.alloc(0);
      const patch = !patchIsEmpty(own) ? await savePatch(deps.paths, claim.issue, own, deps.now(), "held-diverged") : null;
      await checkoutBranch(wt, branch, held.head);
      deps.log({ kind: "held-work-restored", issue: claim.issue, branch, head: held.head, source: "local", patch });
    }
  } else {
    const tracking = `refs/remotes/origin/${branch}`;
    // Only "the branch is not on origin" means the work may be lost; any other failure (DNS, connection) fails the step
    // and leaves the held work on disk for the retry.
    await gitOut(wt, "fetch", "-q", "origin", `+refs/heads/${branch}:${tracking}`).catch((e: unknown) => {
      const err = e as { message?: string; stderr?: string };
      if (!/couldn't find remote ref/i.test(`${err.stderr ?? ""}\n${err.message ?? ""}`)) throw e;
      // A tracking ref left from an earlier fetch is not the branch on origin.
      return gitOut(wt, "update-ref", "-d", tracking).catch(() => "");
    });
    if (!(await refExists(wt, tracking)) && held.pr !== undefined) {
      // Spec 113 AC-3: GitHub keeps the head of a closed PR at refs/pull/<pr>/head; only "no such ref" means it is gone.
      const pull = `refs/panelator/pull/${held.pr}`;
      const found = await gitOut(wt, "fetch", "-q", "origin", `+refs/pull/${held.pr}/head:${pull}`).then(() => true, (e: unknown) => {
        const err = e as { message?: string; stderr?: string };
        if (!/couldn't find remote ref/i.test(`${err.stderr ?? ""}\n${err.message ?? ""}`)) throw e;
        return false;
      });
      if (found && (await gitOut(wt, "rev-parse", pull)).trim() === held.head) {
        await checkoutBranch(wt, branch, held.head);
        deps.log({ kind: "held-work-restored", issue: claim.issue, branch, head: held.head, source: "pull" });
        deps.log({ kind: "held-work-kept", issue: claim.issue, branch, head: held.head });
        return true;
      }
    }
    if (!(await refExists(wt, tracking))) {
      deps.log({ kind: "held-work-lost", issue: claim.issue, branch, head: held.head });
      claim.state = dropHeld(claim.state, branch);
      return false;
    }
    head = (await gitOut(wt, "rev-parse", tracking)).trim();
    await checkoutBranch(wt, branch, head);
    claim.state = setHeld(claim.state, branch, head);
    deps.log({ kind: "held-work-restored", issue: claim.issue, branch, head, source: "origin" });
  }
  deps.log({ kind: "held-work-kept", issue: claim.issue, branch, head });
  return true;
}

/**
 * Fetch, keep any leftovers as a patch, then put the worktree where the next step must see it: with no PR, the
 * chain's branch (`issue-<n>` or `spec-<n>`) at its held head when held work names it (spec 011 AC-2, AC-5),
 * otherwise fresh from origin/main (C1, AC-21); with a PR, that PR's branch at its
 * remote head (R1), so the diffs the gates judge (sensitivity, scope) are of the commit GitHub holds. Commits the
 * reset or sync discards are saved as a patch first (spec 005), like the uncommitted leftovers.
 */
async function syncWorktree(deps: DriverDeps, claim: Claim): Promise<void> {
  await deps.fetchOrigin();
  // A dirty tree makes the rebase or reset throw or lose work: keep the leftovers as a patch, then start from HEAD.
  const patch = await uncommittedPatch(claim.worktree);
  if (!patchIsEmpty(patch)) {
    const saved = await savePatch(deps.paths, claim.issue, patch, deps.now(), "uncommitted");
    await discardUncommitted(claim.worktree);
    deps.log({ kind: "recovered-uncommitted", issue: claim.issue, patch: saved });
  }
  const branch = branchOf(claim.state);
  if (claim.state.pr === null) {
    const held = heldOn(claim.state, branch);
    // Spec 011: work a stage left when it asked a question is the resumed stage's input, not a failed attempt's leftovers.
    if (held && (await keepHeldWork(deps, claim, branch))) {
      // Spec 268: a branch on origin that the kept head does not build on would reject the stage's push.
      await dropStaleRemoteBranch(deps, claim, branch, heldOn(claim.state, branch)!.head);
      return;
    }
    const commits = await commitsPatch(claim.worktree, "origin/main");
    // AC-6: the held work of another branch (the issue's, while the spec track records an answer) is already saved and kept.
    const wtHead = claim.state.heldWork.some((h) => h.branch !== branch) ? await worktreeHead(claim.worktree) : null;
    const heldElsewhere = claim.state.heldWork.some((h) => h.branch !== branch && h.head === wtHead);
    if (!patchIsEmpty(commits) && !heldElsewhere) {
      const saved = await savePatch(deps.paths, claim.issue, commits, deps.now(), "commits");
      deps.log({ kind: "recovered-commits", issue: claim.issue, patch: saved, base: "origin/main" });
    }
    await dropStaleRemoteBranch(deps, claim, branch);
    await checkoutBranch(claim.worktree, branch, "origin/main");
    return;
  }
  const remoteBranch = `origin/${branch}`;
  const current = (await gitOut(claim.worktree, "rev-parse", "--abbrev-ref", "HEAD")).trim();
  if (current !== branch) {
    if (!(await refExists(claim.worktree, remoteBranch))) throw new Error(`PR #${claim.state.pr.number}: ${remoteBranch} not found after fetch`);
    // Spec 353 AC-5: with a spec change owed, the fix's held commits are only on the local branch, which the spec stage
    // left; a checkout from origin would discard them before the plan run could push them.
    const held = claim.state.specChange ? heldOn(claim.state, branch) : null;
    const local = `refs/heads/${branch}`;
    const keep = held !== null && (await refExists(claim.worktree, held.head)) && (await refExists(claim.worktree, local)) && (await isAncestor(claim.worktree, held.head, local));
    await checkoutBranch(claim.worktree, branch, keep ? local : remoteBranch);
    deps.log({ kind: "worktree-branch", issue: claim.issue, from: current, to: branch });
  }
  // A held head that builds on the remote head is ahead of it, so the sync keeps it (R1); one the remote diverged from is dropped.
  const sync = await syncToRemote(claim.worktree, remoteBranch);
  if (sync.moved) {
    if (sync.dropped === null) {
      deps.log({ kind: "worktree-synced", issue: claim.issue, pr: claim.state.pr.number, dropped: null, patch: null });
    } else {
      await recordDropped(deps, claim, sync.dropped, remoteBranch);
    }
  }
  await settleHeldOnPr(deps, claim, branch);
}

/** Spec 352 AC-5: after a sync, the PR branch's remote head when it is not the bound one; otherwise null. */
async function movedHead(claim: Claim): Promise<string | null> {
  const pr = claim.state.pr;
  const remote = `origin/${branchOf(claim.state)}`;
  if (!pr || !(await refExists(claim.worktree, remote))) return null;
  const head = (await gitOut(claim.worktree, "rev-parse", remote)).trim();
  return head === pr.head_sha ? null : head;
}

/**
 * Spec 352 AC-5: after a sync, binds verify, review and the recovery rebase to the PR's head. Returns a moved remote head,
 * which the caller reports first. The sync keeps a local branch that is ahead of the remote (held work, or the commits an
 * external rewind removed), and that tree is not the PR's: its commits are saved as a patch and the tree is reset.
 */
async function toBoundHead(deps: DriverDeps, claim: Claim): Promise<string | null> {
  const moved = await movedHead(claim);
  const remote = `origin/${branchOf(claim.state)}`;
  if (moved || !claim.state.pr || !(await refExists(claim.worktree, remote))) return moved;
  const local = await worktreeHead(claim.worktree);
  if (local === claim.state.pr.head_sha) return null;
  await gitOut(claim.worktree, "reset", "-q", "--hard", remote);
  await recordDropped(deps, claim, local, remote);
  return null;
}

/** Saves the work of a head the worktree was just reset off (the commits `remoteBranch` does not hold) and logs it. */
async function recordDropped(deps: DriverDeps, claim: Claim, dropped: string, remoteBranch: string): Promise<void> {
  // Spec 015 AC-3: the remote head rebased (the driver's own rebase, never pushed) carries no work of its own.
  const rebased = await onlyRebased(claim.worktree, dropped, remoteBranch, "origin/main");
  // The dropped head is still in the object store after the reset; a head already on main carries no work of its own.
  const own = !rebased && !(await isAncestor(claim.worktree, dropped, "origin/main"));
  const saved = own ? await savePatch(deps.paths, claim.issue, await commitsPatch(claim.worktree, remoteBranch, dropped), deps.now(), "dropped") : null;
  deps.log({ kind: "worktree-synced", issue: claim.issue, pr: claim.state.pr!.number, dropped, patch: saved, rebased });
}

/**
 * Spec 353 AC-5: a fix's held work that a plan run of an owed spec change finds: the plan cannot push, so it is pushed
 * here with a plain push (no force, no lease), and the PR's recorded head follows. A refused push throws and keeps the hold.
 */
async function pushHeldForPlan(deps: DriverDeps, claim: Claim): Promise<void> {
  const branch = branchOf(claim.state);
  const pr = claim.state.pr;
  if (!pr || !claim.state.specChange || !heldOn(claim.state, branch)) return;
  const head = await worktreeHead(claim.worktree);
  if (!(await isAncestor(claim.worktree, head, `origin/${branch}`))) await gitOut(claim.worktree, "push", "-q", "origin", `HEAD:refs/heads/${branch}`);
  claim.state = dropHeld({ ...claim.state, pr: { ...pr, head_sha: head } }, branch);
  deps.log({ kind: "held-work-pushed", issue: claim.issue, branch, head });
  await writeClaim(deps.paths, { ...claim, last_activity_at: deps.now().toISOString() });
}

/** Spec 353 AC-5: what the plan run of an owed spec change is told; `files` is the PR's `git diff --name-status`. */
function specChangePlanText(state: ChainState, files: string): string {
  const { specChange, pr, plan } = state;
  return [
    `Pull request #${pr!.number} (head ${pr!.head_sha}) is kept: the issue's spec was revised and merged to answer the objection below, and the plan is updated for the same pull request.`,
    `The objection:\n${specChange!.objection}`,
    `The earlier plan:\n${JSON.stringify(plan, null, 2)}`,
    `The files the pull request changes (\`git diff --name-status origin/main...HEAD\`):\n${files.trim() || "(none)"}`,
  ].join("\n\n");
}

/** Spec 205: a path list from `from` to `to`: one backticked path per line, at most 50, then `and <k> more`. */
async function pathList(worktree: string, from: string, to: string): Promise<string> {
  const paths = (await gitOut(worktree, "-c", "core.quotePath=false", "diff", "--name-only", from, to)).split("\n").filter(Boolean);
  if (!paths.length) return "(none)";
  const shown = paths.slice(0, 50).map((p) => `\`${p}\``);
  if (paths.length > 50) shown.push(`and ${paths.length - 50} more`);
  return shown.join("\n");
}

const shortId = (sha: string): string => sha.slice(0, 7);

/**
 * Spec 205 AC-1 to AC-3: the preparation of a resumed step (a resumed session or a conversation turn). It fetches, then
 * fast-forwards the chain's branch to `origin/main` only when that discards nothing (no PR, on the chain's branch, a
 * clean tree, a head that is a strict ancestor of `origin/main`); anything else is left exactly as it is. Returns the
 * note that tells the stage how its tree stands against the `origin/main` that moved while it waited, or undefined.
 */
async function prepareResumedTree(deps: DriverDeps, claim: Claim, stage: AgentStageName): Promise<string | undefined> {
  const wt = claim.worktree;
  const branch = branchOf(claim.state);
  const held = heldOn(claim.state, branch);
  // B: the commit the asking session last saw.
  const before = await worktreeHead(wt);
  const seen = held && (await refExists(wt, held.head)) ? (await gitOut(wt, "rev-parse", `${held.head}^{commit}`)).trim() : before;
  await deps.fetchOrigin();
  const main = (await gitOut(wt, "rev-parse", "origin/main")).trim();
  const current = (await gitOut(wt, "rev-parse", "--abbrev-ref", "HEAD")).trim();
  const dirty = (await gitOut(wt, "status", "--porcelain")).trim() !== "";
  const reason: { key: "pr" | "branch" | "uncommitted" | "commits"; text: string } | null =
    claim.state.pr !== null ? { key: "pr", text: "a pull request is bound to this branch" }
    : current !== branch ? { key: "branch", text: "the worktree is on another branch than the chain's" }
    : dirty ? { key: "uncommitted", text: "the tree has uncommitted changes" }
    : null;
  if (reason === null && before !== main && (await isAncestor(wt, before, main))) {
    // A fast-forward: nothing is discarded, so no patch is saved; the hold is unchanged (spec 011 AC-5 settles it later).
    await gitOut(wt, "reset", "-q", "--hard", main);
    deps.log({ kind: "resume-tree-advanced", issue: claim.issue, stage, branch, from: before, to: main });
  }
  const head = await worktreeHead(wt);
  if (!(await isAncestor(wt, main, head))) {
    const why = reason ?? { key: "commits" as const, text: "the branch holds commits of its own" };
    const behind = Number((await gitOut(wt, "rev-list", "--count", `${head}..${main}`)).trim());
    const base = (await gitOut(wt, "merge-base", head, main)).trim();
    const where = current === "HEAD" ? "a detached HEAD" : `\`${current}\``;
    deps.log({ kind: "resume-tree-behind", issue: claim.issue, stage, branch: current, head, main, behind, reason: why.key });
    return [
      `\`origin/main\` moved since this stage asked and is now at ${shortId(main)}, with ${behind} commit${behind === 1 ? "" : "s"} the worktree does not have.`,
      `The worktree is on ${where} at ${shortId(head)}; the scheduler left it as it is because ${why.text}.`,
      `The paths that differ between the tree's base (${shortId(base)}) and \`origin/main\`:\n${await pathList(wt, base, main)}`,
      "A file read in the worktree shows the tree's version: a path missing from the tree, or older there, may exist or be newer on `origin/main`. A result that depends on `origin/main`'s version of a file says so instead of reporting the file missing.",
    ].join("\n\n");
  }
  if (head === main && seen !== head && (await isAncestor(wt, seen, head))) {
    const moved = Number((await gitOut(wt, "rev-list", "--count", `${seen}..${main}`)).trim());
    return [
      `\`origin/main\` moved since this stage asked, and the scheduler fast-forwarded the worktree's branch \`${branch}\` from ${shortId(seen)} to ${shortId(main)}, with ${moved} commit${moved === 1 ? "" : "s"}.`,
      `The paths that changed:\n${await pathList(wt, seen, main)}`,
      "A file you read before asking may have changed: read it again before relying on it.",
    ].join("\n\n");
  }
  return undefined;
}

/**
 * Spec 011 AC-2, AC-5 with a PR bound: held work on the PR's branch is kept when the worktree's head is it or builds on
 * it (the held head then follows the worktree's head); otherwise the sync above dropped it (its patch saved), and the
 * held work is cleared with `held-work-lost`.
 */
async function settleHeldOnPr(deps: DriverDeps, claim: Claim, branch: string): Promise<void> {
  const held = heldOn(claim.state, branch);
  if (!held) return;
  const head = await worktreeHead(claim.worktree);
  if (head === held.head) {
    deps.log({ kind: "held-work-kept", issue: claim.issue, branch, head });
    return;
  }
  if ((await refExists(claim.worktree, held.head)) && (await isAncestor(claim.worktree, held.head, head))) {
    claim.state = setHeld(claim.state, branch, head);
    deps.log({ kind: "held-work-advanced", issue: claim.issue, branch, from: held.head, to: head });
    return;
  }
  claim.state = dropHeld(claim.state, branch);
  deps.log({ kind: "held-work-lost", issue: claim.issue, branch, head: held.head });
}

/** One line per check run on the PR head for the review prompt; a lookup failure leaves the summary at "(none)". */
async function ciSummary(deps: DriverDeps, sha: string, pr?: number): Promise<string | undefined> {
  try {
    const s = await deps.gh.checks(sha, deps.cfg.required_checks);
    await recordChecks(deps.paths, deps.now(), { sha, pr }, s);
    const lines = s.runs.map((r) => `${r.name}: ${r.status === "completed" ? r.conclusion ?? "unknown" : r.status}`);
    const head = s.status === "green" ? `All required checks passed for ${sha}.` : s.status === "failed" ? `Required checks failed for ${sha}.` : `Checks still pending for ${sha}.`;
    return [head, ...lines].join("\n");
  } catch {
    return undefined;
  }
}

async function fetchIssue(deps: DriverDeps, issue: number): Promise<{ title: string; body: string }> {
  const { data } = await deps.gh.octokit.request("GET /repos/{owner}/{repo}/issues/{issue_number}", { owner: deps.gh.owner, repo: deps.gh.repo, issue_number: issue });
  return { title: String(data.title ?? ""), body: String(data.body ?? "") };
}

/** Spec 482 AC-6: a run of a stacked claim that the scheduler ended because its stack was found broken; the undo follows. */
class StackBrokenInRun extends Error {
  reason: StackUndoReason;
  constructor(reason: StackUndoReason) { super(`stack broken (${reason}) while a run was in flight`); this.reason = reason; }
}
/** The step's result when a run in flight was ended and the stack undone: the claim has been replaced in place. */
const STACK_UNDONE = Symbol("stack-undone");

/** Spec 065 AC-2: a handled result frees its ADR number, unless the branch holds an ADR of its own that a PR does not carry yet. */
async function runAgentStage(deps: DriverDeps, claim: Claim, stage: AgentStageName): Promise<ChainEvent | null | typeof STACK_UNDONE> {
  let event: ChainEvent | null;
  try {
    event = await runAgentStageOnce(deps, claim, stage);
  } catch (e) {
    if (!(e instanceof StackBrokenInRun)) throw e;
    const undone = await undoStack(deps, claim, e.reason, { locked: false });
    for (const k of Object.keys(claim) as (keyof Claim)[]) if (!(k in undone)) delete claim[k];
    Object.assign(claim, undone);
    return STACK_UNDONE;
  }
  const state = claim.state;
  if (event === null || state.conversation || state.reserved.adr === null || !["spec", "implement", "fix"].includes(stage)) return event;
  if (event.type !== "stage_ok" && !(event.type === "stage_failed" && !event.postpone)) return event;
  const heldBranch = "head" in event && event.head !== undefined && state.pr === null && (await addedDecisionFiles(claim.worktree, claim.state)).length > 0;
  if (!heldBranch) state.reserved = { ...state.reserved, adr: null };
  return event;
}

/** Spec 065 AC-1, AC-2: reserves the numbers this run may take, once, under the process-wide reservation lock. */
async function reserveNumbers(deps: DriverDeps, claim: Claim, stage: AgentStageName, issueBody: string): Promise<void> {
  const state = claim.state;
  const linePath = specPathFromIssueBody(issueBody);
  let wantSpec = stage === "spec" && linePath === null && state.reserved.spec === null;
  // Spec 071 AC-1: a spec or spec-track fix run whose spec is not on main reserves a number when another holder has the line path's.
  const checkLine = linePath !== null && state.reserved.spec === null && (stage === "spec" || (stage === "fix" && state.track === "spec")) && !specDirOnMain(deps.repoDir, linePath);
  const wantAdr = state.reserved.adr === null && ["spec", "implement", "fix"].includes(stage);
  // Spec 251 AC-2: a reservation already set is checked again; a stage that is given its reservation may have it replaced.
  const recheck = ["spec", "implement", "fix"].includes(stage) && (state.reserved.spec !== null || state.reserved.adr !== null);
  if (!wantSpec && !wantAdr && !checkLine && !recheck) return;
  await reserveSerially(async () => {
    if (checkLine && collisions([linePath], await holders(numberDeps(deps), holderKey(deps, claim.issue), ownPrs(claim))).length > 0) wantSpec = true;
    let replacedSpec: { old: number; by: string } | null = null;
    let replacedAdr: { old: number; by: string } | null = null;
    if (recheck) {
      const others = await holders(numberDeps(deps), holderKey(deps, claim.issue), ownPrs(claim));
      const hit = (kind: "spec" | "adr", n: number | null) => (n === null ? undefined : others.find((h) => h.kind === kind && h.number === n));
      const s = hit("spec", state.reserved.spec);
      const a = hit("adr", state.reserved.adr);
      if (s) replacedSpec = { old: state.reserved.spec!, by: s.holder };
      if (a) replacedAdr = { old: state.reserved.adr!, by: a.holder };
    }
    // The chain's own PRs count: their added numbers are taken (spec 065 section 3 excludes only other claims' own).
    const held = await holders(numberDeps(deps), holderKey(deps, claim.issue));
    const spec = wantSpec || replacedSpec ? nextFree(held, "spec") : null;
    const adr = wantAdr || replacedAdr ? nextFree(held, "adr") : null;
    if (spec === null && adr === null) return;
    state.reserved = { spec: spec ?? state.reserved.spec, adr: adr ?? state.reserved.adr };
    await writeClaim(deps.paths, { ...claim, last_activity_at: deps.now().toISOString() });
    deps.log({
      kind: "number-reserved", issue: claim.issue,
      ...(spec !== null ? { spec: fmtSpec(spec) } : {}), ...(adr !== null ? { adr: fmtAdr(adr) } : {}),
      ...(replacedSpec ? { replaced_spec: fmtSpec(replacedSpec.old), spec_held_by: replacedSpec.by } : {}),
      ...(replacedAdr ? { replaced_adr: fmtAdr(replacedAdr.old), adr_held_by: replacedAdr.by } : {}),
    });
  });
}

/**
 * Spec 260 AC-1: every exit after a `run` decision, a return or a throw, releases the decision's in-flight entry. The book
 * keeps it when a started run confirmed it (the run's own end removes it).
 */
async function runAgentStageOnce(deps: DriverDeps, claim: Claim, stage: AgentStageName): Promise<ChainEvent | null> {
  const decided: { what: string | null; childStarted?: boolean; held?: boolean } = { what: null };
  try {
    deps.priority?.markReady(claim.issue);
    return await runAgentStageBody(deps, claim, stage, decided);
  } finally {
    // Spec 370: a stage that launched no child and was not held established that it cannot start now.
    if (!decided.childStarted && !decided.held) deps.priority?.settleNotStarted(claim.issue);
    deps.buildSpace?.release(claim.issue, claim.state.privateLane ? "private" : undefined);
    if (decided.what !== null) {
      await releaseInFlight(deps.paths, { what: decided.what, stage }).catch((e: Error) => deps.log({ kind: "quota-release-failed", issue: claim.issue, stage, error: e.message }));
    }
  }
}

/**
 * Spec 024 AC-4, spec 355: a pending conflict is gone on the worktree's head `head`. A head that is ahead of the PR's
 * (`remote`, what origin holds) or of the claim's recorded head is unjudged: what origin lacks is pushed, plainly, and
 * with no owed work the head is judged as the result of the fix run that made it. Returns the step's event, or the reason
 * the head failed a check that only a run can repair.
 */
async function checkConflictGone(
  deps: DriverDeps, claim: Claim, head: string, remote: string | null, sensitiveGlobs: string[],
): Promise<{ event: ChainEvent } | { reason: string }> {
  const gone = (): { event: ChainEvent } => {
    deps.log({ kind: "conflict-gone", issue: claim.issue, head });
    return { event: { type: "conflict_gone" } };
  };
  const pr = claim.state.pr!;
  if (remote === null && (pr.head_sha === head || !(await isAncestor(claim.worktree, pr.head_sha, head)))) return gone();
  if (remote !== null) {
    const branch = branchOf(claim.state);
    await gitOut(claim.worktree, "push", "origin", `HEAD:refs/heads/${branch}`);
    deps.log({ kind: "kept-commits-pushed", issue: claim.issue, stage: "fix", branch, from: remote, to: head });
  }
  if (owesFixWork(claim.state)) {
    claim.state.pr = { ...pr, head_sha: head };
    return gone();
  }
  const issue = await fetchIssue(deps, claim.issue);
  const specText = specOnMain(deps.repoDir, specPathFromIssueBody(issue.body));
  // The claim keeps the old head: the machine reads a result equal to it as a conflict left unresolved.
  const event = await codeEvent(deps, claim, "fix", { head_sha: head, addressed: [] } as unknown as FixOutcome, issue.body, specText, sensitiveGlobs, pr.head_sha);
  if (event.type === "stage_failed" && event.reason !== "result: pr mismatch") return { reason: event.reason };
  return { event };
}

/** The stage's definition; spec 029 AC-3: a fix on the design PR runs on the design stage's model. */
function stageDefinition(deps: DriverDeps, state: ChainState, stage: AgentStageName): StageDefinition {
  const design = deps.stages.design;
  return state.track === "design" && stage === "fix"
    ? { ...deps.stages.fix, model: design.model, harness: design.harness, tier: design.tier, fallback: design.fallback, independent: design.independent }
    : deps.stages[stage];
}

/** Spec 535: a resume session the run the launch step would start does not resume (its harness is not that run's) is unresumable. */
function sessionUnresumable(deps: DriverDeps, state: ChainState, stage: AgentStageName): boolean {
  const rs = state.resumeSession;
  if (!rs) return false;
  const h: Harness = state.rescueRun ? harnessForModel(deps.cfg.rescue_model) : stageDefinition(deps, state, stage).harness;
  return !(rs.harness === h || rs.harness === deps.adapterFor(h).harness);
}

/** The model, harness, tier and launch request of a stage's first run, as the launch step and the outlook (spec 386 AC-2) both take them. */
function launchBasis(deps: DriverDeps, state: ChainState, stage: AgentStageName, what: string) {
  const def = stageDefinition(deps, state, stage);
  const unresumable = sessionUnresumable(deps, state, stage);
  /** A session the launch step resumes: it keeps its model and takes no launch decision (spec 013 section 4). */
  const pinned = !!state.resumeSession && !unresumable;
  const sameHarness = (h: Harness): boolean => pinned && (state.resumeSession!.harness === h || state.resumeSession!.harness === deps.adapterFor(h).harness);
  const resumedModel = !state.rescueRun && state.resumeSession && sameHarness(def.harness) ? state.resumeSession.model : null;
  const primaryModel = state.rescueRun ? deps.cfg.rescue_model : resumedModel ?? def.model;
  const primaryHarness = state.rescueRun ? harnessForModel(primaryModel) : def.harness;
  const tier = state.rescueRun ? "strong" as const : def.tier;
  const request = {
    what, stage, tier, harness: primaryHarness, model: primaryModel,
    fallback: state.rescueRun ? undefined : def.fallback, independent: state.rescueRun ? false : def.independent,
    // Spec 306 AC-4: after a wrong-kind fallback (issue #467) a deferral waits for the window's end.
    noSessionRoute: state.fallbackWrongKind,
  };
  return { def, sameHarness, pinned, unresumable, resumedModel, primaryModel, primaryHarness, tier, request };
}

/** Spec 386 AC-2: what the launch step of a waiting claim's resume stage would decide now, with no effect. `null`: no opinion. */
export type Outlook = { kind: "run" } | { kind: "wait"; until: string; plan: boolean };
export async function launchOutlook(deps: DriverDeps, claim: Claim, book: Book, now: Date): Promise<Outlook | null> {
  const stage = claim.state.resumeStage;
  if (!stage) return null;
  return outlookForStage(deps, claim, claim.state, stage, book, now);
}

/** Spec 544: what a cut session does at the launch step of `stage`. Side-effect free; `stage` is explicit because the launch step's `resumeStage` is already cleared. */
type CutVerdict = { kind: "none" } | { kind: "wait"; blk: Limit } | { kind: "fresh" } | { kind: "other"; blk: Limit };
async function cutSessionVerdict(deps: DriverDeps, claim: Claim, state: ChainState, stage: AgentStageName, book: Book, now: Date): Promise<CutVerdict> {
  if (!(state.resumeSession?.cut_run_id && !state.conversation && !sessionUnresumable(deps, state, stage))) return { kind: "none" };
  const cut = state.resumeSession;
  const blk = blocking(book, deps.adapterFor(cut.harness).quotaHarness ?? cut.harness, cut.model, now);
  if (!blk) return { kind: "none" };
  if (blk.key !== "claude") return { kind: "other", blk };
  const fresh = await outlookForStage(deps, claim, { ...state, resumeSession: null, resumeStage: stage }, stage, book, now);
  return fresh?.kind === "run" ? { kind: "fresh" } : { kind: "wait", blk };
}

async function outlookForStage(deps: DriverDeps, claim: Claim, startState: ChainState, stage: AgentStageName, book: Book, now: Date): Promise<Outlook | null> {
  let state = startState;
  const what = chainWhat(claim.issue, deps.lane);
  const waitOn = (blk: Limit | null): Outlook => (blk ? { kind: "wait", until: blk.resets_at, plan: false } : { kind: "run" });
  const verdict = await cutSessionVerdict(deps, claim, state, stage, book, now);
  if (verdict.kind === "wait") return { kind: "wait", until: verdict.blk.resets_at, plan: false };
  if (verdict.kind === "fresh") return { kind: "run" };
  if (verdict.kind === "other") state = { ...state, resumeSession: null };
  const basis = launchBasis(deps, state, stage, what);
  const { primaryModel, primaryHarness, tier, pinned } = basis;
  const owed = owedInvocation(claim, stage, state.attempt, claim.state.pr?.head_sha ?? "").owed;
  if (owed && (owed.kind === "fallback" || owed.kind === "rescue-fallback")) {
    if (owed.harness === "pi" && owed.model.startsWith("openai/")) {
      const d = peekDecision(book, { what, stage, tier, harness: "pi", model: owed.model }, await quotaParams(deps.parameters), now);
      return d.kind === "wait" ? { kind: "wait", until: d.until, plan: !!(d.defer || d.openai) } : { kind: "run" };
    }
    return waitOn(blocking(book, owed.harness, owed.model, now));
  }
  if (state.conversation || pinned) return waitOn(blocking(book, primaryHarness, primaryModel, now));
  const d = peekDecision(book, basis.request, await quotaParams(deps.parameters), now);
  if (d.kind === "wait") return { kind: "wait", until: d.until, plan: !!(d.defer || d.openai) };
  if (d.kind !== "run") return null;
  if (d.model !== primaryModel && state.fallbackWrongKind) {
    const blk = blocking(book, primaryHarness, primaryModel, now);
    return blk ? { kind: "wait", until: blk.resets_at, plan: false } : null;
  }
  return { kind: "run" };
}

async function runAgentStageBody(deps: DriverDeps, claim: Claim, stage: AgentStageName, decided: { what: string | null; childStarted?: boolean; held?: boolean }): Promise<ChainEvent | null> {
  let state = claim.state;
  // I2: never start a second run while the last one's scope is still alive.
  if (claim.run_id && deps.systemdScope && (await deps.unitActive(stageUnit(claim.run_id)))) {
    deps.log({ kind: "stage-still-running", issue: claim.issue, run_id: claim.run_id });
    return null;
  }
  // Spec 029 AC-3: a fix on the design PR runs on the design stage's model, in the same worktree.
  const def = stageDefinition(deps, state, stage);
  if(state.conversation&&state.decideInput!==null)throw new Error('conversation turn in decide mode');
  if(sessionUnresumable(deps,state,stage))deps.log({kind:'resume-fresh',issue:claim.issue,reason:'harness changed'});
  const sensitiveGlobs = readSensitiveGlobs(deps.agentsDir);

  // Spec 015 AC-10: a run that finished before the step threw is checked again, not run again.
  const kept = claim.stageRun;
  if (kept) {
    if (kept.stage === stage && kept.attempt === state.attempt && !state.conversation) {
      deps.log({ kind: "stage-result-kept", issue: claim.issue, stage, run_id: kept.run_id });
      const issue = await fetchIssue(deps, claim.issue);
      const specText = specOnMain(deps.repoDir, specPathFromIssueBody(issue.body));
      return stageEvent(deps, claim, stage, kept.result, { runId: kept.run_id, issueBody: issue.body, specText, sensitiveGlobs, start: kept.start, security: kept.security, sensitive: kept.sensitive, ...(kept.model === undefined ? {} : { model: kept.model }) });
    }
    // Another stage's or attempt's: the next claim write drops it.
    delete claim.stageRun;
  }

  // Spec 013 AC-6, AC-8, AC-9: the quota book decides, before the worktree is touched, whether the stage starts now
  // and on which model. A resumed session or conversation keeps its model and meets a limit as a 429.
  const quota = await quotaParams(deps.parameters);
  const what = chainWhat(claim.issue, deps.lane);
  const openai = { reader: deps.openaiReader, now: deps.now, log: deps.log };
  // Spec 370 AC-2, AC-6: a launch the coordinator holds yields the drive before anything is reserved or touched.
  const prio = deps.priority;
  const undoRef = { fn: async (): Promise<void> => {} };
  const headOf = (): string => claim.state.pr?.head_sha ?? "";
  const holdNow = async (reason: HoldReason, pending?: PendingInvocation | null): Promise<null> => {
    await undoRef.fn();
    decided.held = true;
    const hr = reason === "launch-order" || reason === "reserved-headroom" || reason === "unknown-priority-state" ? reason : "launch-order";
    const held = beginHold(claim, hr, deps.now());
    if (claim.priority_hold?.held_since == null || claim.priority_hold.reason !== hr) deps.log({ kind: "priority-hold", issue: claim.issue, stage, reason: hr, stoppers: prio?.stoppersFor(claim.issue) ?? [] });
    claim.priority_hold = held.priority_hold;
    if (pending) claim.pending_invocation = pending;
    claim.run_id = null;
    // Not `touchClaim` and no new `last_activity_at`: a scheduler-imposed hold is no activity.
    await writeClaim(deps.paths, claim);
    return null;
  };
  const pendingFor = (kind: PendingInvocation["kind"], model: string, harness: Harness, reason: string, cont?: FreshContinuation): PendingInvocation => ({
    stage, attempt: claim.state.attempt, head: headOf(), run_id: cont?.runId ?? `${newRunId(claim.issue, stage, claim.state.attempt, deps.now())}-${kind}`, model, harness, kind, reason,
    ...(cont ? { resumed_session_id: cont.resumedSessionId, fresh_prompt: true } : {}),
  });
  const owedNow = owedInvocation(claim, stage, state.attempt, headOf());
  if (owedNow.stale) delete claim.pending_invocation;
  const owed = owedNow.owed;
  if (prio) {
    const early = prio.mustHold(claim.issue);
    if (early) return holdNow(early);
  }
  // Spec 260 AC-6: a session a usage limit cut is resumed after the reset, unless the book still blocks its model.
  {
    const cut = state.resumeSession;
    const verdict = await cutSessionVerdict(deps, claim, state, stage, await readBook(deps.paths), deps.now());
    if (verdict.kind === "wait" && cut) {
      const blk = verdict.blk;
      deps.log({ kind: "quota-wait", issue: claim.issue, stage, model: cut.model, key: blk.key, until: blk.resets_at, reason: `cut session waits for ${blk.key} (${blk.scope}) until ${blk.resets_at}` });
      await record(deps.paths, "quota.deferred", deps.now(), { key: blk.key, scope: blk.scope, resets_at: blk.resets_at, stage, model: cut.model, cause: "limit" }, { issue: claim.issue });
      return { type: "stage_failed", stage, reason: `quota: cut session waits for ${blk.key} until ${blk.resets_at}`, postpone: true, until: blk.resets_at, quota: true };
    }
    if (verdict.kind === "fresh") {
      state.resumeSession = null;
      deps.log({ kind: "resume-fresh", issue: claim.issue, reason: "fallback free" });
    } else if (verdict.kind === "other") {
      state.resumeSession = null;
      deps.log({ kind: "resume-fresh", issue: claim.issue, reason: "model limited" });
    }
  }
  // Spec 013 section 4, issue #1033: the session's model is the one the asking session ran on (a quota fallback's, when
  // the question was asked there), not the stage's. Resumed on the stage's model, a session asked on the fallback met
  // the stage model's limit on every tick, and no launch decision ever moved it.
  const { sameHarness, pinned, resumedModel, primaryModel, primaryHarness, tier, request: launchReq } = launchBasis(deps, state, stage, what);
  let firstRun: { model: string; harness: Harness } | null = null;
  /** Spec 306: the window plan moved the first run to its session route. */
  let planMoved = false;
  /** Spec 370 AC-5: the stoppers ahead of this chain whose remaining work the window plan protects. */
  const currentPriorityCtx = (): { stoppers: number[]; stages: typeof deps.stages; rescueModel: string } | undefined => {
    const stoppers = prio ? prio.stoppersFor(claim.issue) : [];
    return stoppers.length ? { stoppers, stages: deps.stages, rescueModel: deps.cfg.rescue_model } : undefined;
  };
  const priorityCtx = currentPriorityCtx();
  const logHeadroom = (d: Extract<Awaited<ReturnType<typeof admitPinnedRun>>, { kind: "hold" }>): void => deps.log({ kind: "priority-reserved-headroom", issue: claim.issue, stage, ...d.detail });
  /** Spec 370 AC-5: a fallback decided on strong Claude passes the extra headroom gate like an initial launch; routing is unchanged. */
  const fallbackHeld = async (model: string, harness: string): Promise<boolean> => {
    // The protection in force now, not the stage-start snapshot: a stopper may have been claimed while this stage ran.
    const ctx = currentPriorityCtx();
    if (!ctx || harness !== "claude" || tier !== "strong") return false;
    const gate = await admitPinnedRun(deps.paths, { what, stage, tier, harness: "claude", model, priority: ctx }, model, quota, deps.now(), deps.log);
    if (gate.kind === "hold") { logHeadroom(gate); return true; }
    decided.what = what;
    return false;
  };
  if (owed && (owed.kind === "fallback" || owed.kind === "rescue-fallback")) {
    // Spec 370 AC-6: the fallback a hold interrupted starts once, without rerunning or rejudging the primary.
    if (owed.harness === 'pi' && owed.model.startsWith('openai/')) {
      const launch = await planLaunch(deps.paths, { what, stage, tier, harness: 'pi', model: owed.model }, quota, deps.now(), deps.log, openai);
      if (launch.kind === 'wait') {
        deps.log({ kind: launch.defer || launch.openai ? 'quota-defer' : 'quota-wait', issue: claim.issue, stage, model: owed.model, key: launch.key, until: launch.until, reason: launch.reason, ...launch.defer, ...launch.openai });
        return { type: 'stage_failed', stage, reason: `quota: ${launch.reason}`, postpone: true, until: launch.until, quota: true, ...(launch.defer || launch.openai ? { plan: true as const } : {}) };
      }
    }
    if (await fallbackHeld(owed.model, owed.harness)) return holdNow("reserved-headroom");
    firstRun = { model: owed.model, harness: owed.harness as Harness };
  } else if ((state.conversation || pinned) && priorityCtx) {
    const model = state.resumeSession?.model ?? def.model;
    const gate = await admitPinnedRun(deps.paths, { what, stage, tier, harness: state.resumeSession?.harness ?? def.harness, model, priority: priorityCtx }, model, quota, deps.now(), deps.log);
    if (gate.kind === "hold") { logHeadroom(gate); return holdNow("reserved-headroom"); }
    decided.what = what;
  } else if (!state.conversation && !pinned) {
    // A rescue is "one more attempt on the strongest available model" (design section 4; ADR 0003 amendment
    // 2026-11-17): it takes the model-limit fallback, never the stage's own fallback.
    const launch = priorityCtx ? await planLaunch(deps.paths, { ...launchReq, priority: priorityCtx }, quota, deps.now(), deps.log, openai) : await planLaunch(deps.paths, launchReq, quota, deps.now(), deps.log, openai);
    if (launch.kind === "hold") { logHeadroom(launch); return holdNow("reserved-headroom"); }
    if (launch.kind === "run") decided.what = what;
    if (launch.kind === "wait") {
      deps.log({ kind: launch.defer || launch.openai ? "quota-defer" : "quota-wait", issue: claim.issue, stage, model: primaryModel, key: launch.key, until: launch.until, reason: launch.reason, ...launch.defer, ...launch.openai });
      return { type: "stage_failed", stage, reason: `quota: ${launch.reason}`, postpone: true, until: launch.until, quota: true, ...(launch.defer || launch.openai ? { plan: true as const } : {}) };
    }
    if (launch.model !== primaryModel && state.fallbackWrongKind) {
      // Issue #467: a fallback already returned a conversation turn for this stage; it waits for the primary's reset instead.
      // Spec 492: that wait is one quota.deferred event, read from the one blocking limit that gives `until`.
      const blk = blocking(await readBook(deps.paths), primaryHarness, primaryModel, deps.now());
      const until = blk ? blk.resets_at : await waitAfterLimit(deps.paths, primaryHarness, primaryModel, deps.now());
      deps.log({ kind: "quota-wait", issue: claim.issue, stage, model: primaryModel, key: launch.note?.key, until, reason: "fallback returned a conversation turn before; waiting for the primary" });
      await record(deps.paths, "quota.deferred", deps.now(), { key: blk ? blk.key : (launch.note?.key ?? primaryModel), scope: blk ? blk.scope : "unknown", resets_at: until, stage, model: primaryModel, cause: "limit" }, { issue: claim.issue });
      return { type: "stage_failed", stage, reason: "quota: fallback returned a conversation turn before", postpone: true, until, quota: true };
    }
    if (launch.model !== primaryModel) {
      planMoved = launch.note?.cause === "window";
      deps.log({ kind: "quota-fallback", issue: claim.issue, stage, from: primaryModel, to: launch.model, key: launch.note?.key, ...(planMoved ? { cause: "window", ...launch.note?.defer, ...launch.note?.openai } : {}) });
      firstRun = { model: launch.model, harness: launch.harness };
    }
  }
  const postponed = async (reason: string, at?: string, quota = true, plan = false): Promise<ChainEvent> => {
    // Spec 015 AC-1: a postponed run leaves no unpushed rebase behind.
    await undoRef.fn();
    const until = at ?? await waitAfterLimit(deps.paths, primaryHarness, primaryModel, deps.now());
    return { type: "stage_failed", stage, reason, postpone: true, until, ...(quota ? { quota: true as const } : {}), ...(plan ? { plan: true as const } : {}) };
  };

  // Spec 059 AC-3: no run is launched into a full volume; the error is transient, so the loop postpones the claim.
  await checkHostSpace(deps.paths, claim.worktree, { freeSpace: deps.freeSpace, log: deps.log });
  // Spec 362 AC-1, AC-4: a stage that builds starts only when the volume has room for what it may still write.
  if (deps.buildSpace && isBuildStage(stage) && !state.conversation) {
    const reserve = reserveFor(claim.state);
    const r = await deps.buildSpace.admit(claim.issue, stage, claim.worktree, reserve, claim.state.privateLane ? "private" : undefined);
    if (!r.admitted) {
      const until = new Date(deps.now().getTime() + BUILD_DEFER_S * 1000).toISOString();
      const m = (b: number): number => Math.floor(b / 2 ** 20);
      deps.log({ kind: "build-space-defer", issue: claim.issue, stage, free_bytes: r.free, need_bytes: r.need, reserved_bytes: r.reserved, floor_bytes: r.floor, running: r.running });
      return { type: "stage_failed", stage, reason: `space: ${stage} needs ${m(r.need)} MiB, ${m(r.free ?? 0)} MiB free, ${m(r.reserved)} MiB reserved for ${r.running.length} running builds, floor ${m(r.floor)} MiB`, postpone: true, until, space: { free_bytes: r.free ?? 0, need_bytes: r.need, reserved_bytes: r.reserved, floor_bytes: r.floor, running: r.running, reserve } };
    }
    if (r.free !== null) deps.log({ kind: "build-space-admit", issue: claim.issue, stage, free_bytes: r.free, need_bytes: r.need, reserved_bytes: r.reserved });
  }
  // Spec 205 AC-1: a resumed step fetches and fast-forwards a branch with no work of its own, and notes how its tree stands.
  const resumeTree = state.conversation || state.resumeSession ? await prepareResumedTree(deps, claim, stage) : undefined;
  // Spec 393 AC-4: the check reads a tree of its own, and the claiming stage's worktree is left as it is until the verdict.
  if (stage === "no-change-check") await deps.fetchOrigin();
  else if(!state.conversation&&!state.resumeSession)await syncWorktree(deps, claim);
  if (stage === "plan" && !state.conversation && !state.resumeSession) await pushHeldForPlan(deps, claim);
  // The preparation may have replaced the state object (a hold kept, advanced, dropped or pushed; issue #1384).
  state = claim.state;
  // Spec 352 AC-5, spec 406 AC-7: a moved head is verified before a review or an evidence fix.
  // Skipping the evidence fix's rebase is not enough: sync may have advanced the branch since C was measured.
  // A resumed run keeps the tree it was prepared with, but still checks the remote head.
  const boundStage = stage === "review" || (stage === "fix" && state.boardEvidenceRun === true);
  const moved = boundStage && !state.conversation ? await (state.resumeSession ? movedHead(claim) : toBoundHead(deps, claim)) : null;
  if (moved) return { type: "head_moved", head_sha: moved };
  // Spec 401: pin the comparison commit once, before a fresh review's rebase. Both artifacts below use this
  // immutable main/worktree pair, even if a fetch elsewhere moves the remote-tracking ref during preparation.
  const reviewCommit = async (ref: string): Promise<string> => {
    const sha = (await gitOut(claim.worktree, "rev-parse", "--verify", `${ref}^{commit}`)).trim();
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`invalid review commit for ${ref}`);
    return sha;
  };
  let reviewMain: string | undefined;
  if (stage === "review" && state.pr && !state.conversation) {
    try { reviewMain = await reviewCommit("origin/main"); }
    catch (e) { return postponed(`pr diff: ${(e as Error).message}`, undefined, false); }
  }
  // Spec 015 AC-1: the head before the driver's own rebase, to go back to when the run ends without a result.
  let beforeRebase: string | null = null;
  // The head the failed check ran on, when this fix's rebase moved it (spec 149 AC-1); the out-of-scope block's base comes from it.
  let checkedHead: string | null = null;
  // Spec 355 AC-2: why the kept commits failed their check; the fix run that has to repair them is told first.
  let keptReason: string | null = null;
  // The spec stage and the question check work from origin/main and are never rebased (spec section 4).
  // Spec 011: held work on the PR's branch is not rebased: the rewritten commits would be unpushed and diverged, and
  // the next preparation would drop them. The resumed stage pushes it; a later stage rebases.
  const heldOnPr = heldOn(claim.state, branchOf(claim.state)) !== null;
  if (!state.conversation&&!state.resumeSession&&stage !== "spec" && stage !== "design" && stage !== "question-check" && stage !== "no-change-check" && state.pr !== null && !heldOnPr && (!state.conflictPending || stage === "fix")
    // Spec 406 AC-7: the evidence run starts on the head the runs measured; its plain push fast-forwards.
    && !(stage === "fix" && state.boardEvidenceRun === true)
    // Spec 473 AC-9: a stacked head's review makes no rebase onto main and no merge of main in the worktree.
    && !(stage === "review" && isStacked(state))) {
    const before = await worktreeHead(claim.worktree);
    // Spec 355: the PR's head on origin when the worktree holds commits on top of it, read before the rebase moves HEAD.
    const remote = stage === "fix" ? await keptOn(claim.worktree, `origin/${branchOf(claim.state)}`) : null;
    const rebase = await rebaseOntoMain(claim.worktree, reviewMain ?? "origin/main", botIdentity(deps));
    // Spec 201 AC-4: Children appends the rebase resolved are recorded; the rebase is otherwise any clean one that moved.
    if (rebase.ok && rebase.resolved) deps.log({ kind: "rebase-children-resolved", issue: claim.issue, stage, paths: rebase.resolved });
    if (state.conflictPending) {
      // C1: a conflict still real is the fix stage's to resolve (its input says so). Spec 024 AC-4: one that is gone
      // (a pushed merge of main, a main that moved) runs no agent, and this check leaves no unpushed rebase behind.
      if (rebase.ok) {
        if (rebase.moved) await gitOut(claim.worktree, "reset", "-q", "--hard", before);
        const checked = await checkConflictGone(deps, claim, before, remote, sensitiveGlobs);
        if ("event" in checked) return checked.event;
        keptReason = checked.reason;
      }
    } else {
      if (!rebase.ok) return { type: "rebase_conflict", detail: rebase.conflict };
      if (rebase.moved) {
        if (stage === "fix") {
          // Spec 149 AC-1: a fix starts on a pushed rebase, so its own plain push fast-forwards and no rebase is left to undo.
          // Spec 355 AC-6: the lease, and the head the failed check ran on, are the head origin holds.
          checkedHead = remote ?? before;
          try { await pushRebased(deps, claim, checkedHead, stage); } catch (e) {
            await gitOut(claim.worktree, "reset", "-q", "--hard", before);
            throw e;
          }
          await writeClaim(deps.paths, { ...claim, last_activity_at: deps.now().toISOString() });
        } else beforeRebase = before;
      }
    }
  }

  // TI1: where this run starts; a recording run's marks must be in what it adds after this commit.
  const start = await worktreeHead(claim.worktree);
  // Spec 060 AC-6: the main a fix's out-of-scope block measures changes from. That is the base of the head the failed check
  // ran on: when this run's rebase already brought in main's fix, main's head is past it, and a paths block on it would wait
  // for a second change that never comes (issue #447 on 2026-12-10 waited on a Cargo.lock main had already fixed).
  const mainSha = stage === "fix" ? await blockBase(deps, claim.worktree, checkedHead) : undefined;
  /**
   * Spec 015 AC-1: a run that ends without a result and left the rebased head as it was (no commit, a clean tree) gets the
   * rebase undone: it was never pushed, and the next preparation's sync would otherwise drop it as diverged work.
   */
  const undoRebase = async (): Promise<void> => {
    if (beforeRebase === null) return;
    if ((await worktreeHead(claim.worktree)) !== start || patchIsEmpty(await uncommittedPatch(claim.worktree)) === false) return;
    await gitOut(claim.worktree, "reset", "-q", "--hard", beforeRebase);
    deps.log({ kind: "rebase-undone", issue: claim.issue, stage, from: start, to: beforeRebase });
  };
  undoRef.fn = undoRebase;
  const issue = await fetchIssue(deps, claim.issue);
  const specPath = specPathFromIssueBody(issue.body);
  const specText = specOnMain(deps.repoDir, specPath);
  if (!state.conversation) {
    // A read that fails reserves nothing: a number guessed without the open pull requests is the fault spec 065 removes.
    try {
      await reserveNumbers(deps, claim, stage, issue.body);
    } catch (e) {
      return postponed(`number reservation: ${(e as Error).message}`, undefined, false);
    }
  }
  const diffBefore = await ownChangedFiles(claim.worktree, state);
  // C5: a sensitive diff gets the normal review first, then the security review (the state's security pass).
  const sensitive = stage === "review" && (state.sensitive || state.privateLane === true || isSensitive(diffBefore, sensitiveGlobs).length > 0);
  const security = sensitive && state.securityPass;
  const profile = pickProfile(deps, def, state, security);
  const ci = stage === "review" && state.pr ? await ciSummary(deps, state.pr.head_sha, state.pr.number) : undefined;
  // Spec 080: the review reads the pull request's description; without it the review does not start.
  let prBody: string | undefined;
  if (stage === "review" && state.pr) {
    try {
      prBody = (await deps.gh.pullRequest(state.pr.number)).body;
    } catch (e) {
      return postponed(`pr description: ${(e as Error).message}`, undefined, false);
    }
  }
  // Spec 300 AC-4, AC-5: a review has no shell, so it is handed the diff. HEAD, not the claim's pushed head: the rebase
  // above may have moved the worktree without pushing.
  let prFiles: string | undefined;
  let prDiff: string | undefined;
  let reviewTree: string | undefined;
  if (stage === "review" && state.pr && !state.conversation) {
    try {
      const head = await reviewCommit("HEAD");
      if (!reviewMain) throw new Error("missing review comparison main");
      const stackBase = stackedBase(state);
      // Spec 473 AC-9: the own patch is read on the bound head; any other HEAD postpones the run.
      if (stackBase !== null && head !== state.stack!.head) throw new Error(`worktree HEAD ${head} is not the stacked head ${state.stack!.head}`);
      prFiles = await ownNameStatus(claim.worktree, state, head, reviewMain);
      prDiff = await ownDiff(claim.worktree, state, head, reviewMain);
      // Preparation can resolve Children conflicts by merging main into a branch that already holds a merge.
      // beforeRebase records either kind of moved head for rollback, so distinguish the actual operation by its parents.
      const mergedMain = beforeRebase !== null && !state.resumeSession
        && (await gitOut(claim.worktree, "show", "-s", "--format=%P", head)).trim() === `${beforeRebase} ${reviewMain}`;
      const preparation = state.resumeSession
        ? "Preparation preserved the already prepared worktree for this resumed session; no new rebase was performed. The named origin/main is this run's current comparison reference, not a claim about the base of an earlier rebase."
        : mergedMain
          ? `Preparation made an unpushed merge: origin/main ${reviewMain} was merged into the PR head, preserving its existing history. This merge was not pushed; the worktree was not rebased.`
          : beforeRebase !== null
            ? `Preparation made an unpushed rebase: the worktree is the PR head rebased onto origin/main ${reviewMain}. This rebase was not pushed.`
            : "Preparation left HEAD unchanged; it did not move HEAD by rebasing.";
      const stackedTree = stackBase !== null;
      reviewTree = [
        "Review tree context:",
        `Bound PR head (remote PR/CI identity): ${state.pr.head_sha}`,
        `Review worktree HEAD (readable source): ${head}`,
        stackedTree
          ? `Comparison ${stackBase} (the head of pull request #${state.stack!.base_pr}, which this head was stacked on; the file list and the diff are the own patch against it)`
          : `Comparison origin/main (whole diff and file list): ${reviewMain}`,
        stackedTree
          ? (state.resumeSession ? "Preparation preserved the already prepared worktree for this resumed session; no new rebase was performed." : "Preparation left HEAD unchanged; it did not move HEAD by rebasing.")
          : preparation,
        ...(stackedTree ? [`The changes of the pull requests ahead (#${state.stack!.base_pr} and those before it) are in the worktree and not in the diff.`] : []),
        "The review worktree and the whole supplied diff/file list are the review source. The PR head remains the remote PR/CI identity. A difference explained by this preparation is expected, not itself a PR defect; genuine inconsistencies between this context and the supplied artifacts are still findings. Do not fetch, check out, push, rebase or reconcile commits.",
      ].join("\n");
    } catch (e) {
      return postponed(`pr diff: ${(e as Error).message}`, undefined, false);
    }
  }
  // AC-10: review gets the diff's cited answers; C8: the question check gets the issue's answered questions.
  const replyCache: ReplyCache = new Map();
  const checkAnswers = stage === "question-check" ? await issueAnswers(deps, claim.issue, issue.body, replyCache) : undefined;
  const answered = stage === "review" ? await answeredQuestions(deps, claim.issue, claim.worktree, issue.body, replyCache, state) : checkAnswers?.answered;
  const input = await buildInput(deps, claim, issue.title, issue.body, specText, ci, answered, checkAnswers?.reported, replyCache);
  if (keptReason !== null) input.fix_input = `The head of the worktree failed its check: ${keptReason}\n\n${input.fix_input ?? ""}`;
  // Spec 305 AC-1, AC-4: the plan alone gets the listed paths, from the spec text the scope gate is given.
  if (stage === "plan") {
    input.listed_paths = listedPathsText(specText, claim.worktree);
    input.open_issues = "(none)";
    try {
      const issues = (await deps.gh.listOpenIssues()).filter((i) => i.number !== claim.issue).sort((a, b) => a.number - b.number);
      input.open_issues = issues.map((i) => {
        const path = specPathFromIssueBody(i.body);
        return `#${i.number} ${i.title}${path ? ` (Spec: ${path})` : ""}`;
      }).join("\n") || "(none)";
    } catch (e) {
      deps.log({ kind: "plan-open-issues-failed", issue: claim.issue, error: (e as Error).message });
    }
  }
  // Spec 393 AC-4: the check gets the claim, the stage that made it and the pull requests it names.
  if (stage === "no-change-check" && state.noChange) {
    const k = state.noChange;
    input.claim_stage = k.by;
    input.no_change_claim = `Made by the ${k.by} stage:\n${JSON.stringify(k.claim, null, 2)}`;
    try {
      const lines: string[] = [];
      for (const n of k.claim.merged_prs ?? []) {
        const pr = await deps.gh.pullRequestSummary(n);
        lines.push(`#${pr.number} ${pr.title}\n${pr.files.map((f) => `  ${f}`).join("\n") || "  (no changed paths)"}`);
      }
      if (lines.length) input.merged_prs = lines.join("\n\n");
      // Spec 541 AC-6: the check after a withdrawal also gets the first check's reasoning and the withdrawal pull request.
      if (k.withdrawal && k.withdrawal.pr !== null) {
        const w = await deps.gh.pullRequestSummary(k.withdrawal.pr);
        input.no_change_claim += `\n\nThis is the check after a withdrawal: return confirm or refuse only.\nThe first check's reasoning (main still planned the work):\n${k.withdrawal.reasoning}\n\nThe withdrawal pull request, merged:\n#${w.number} ${w.title}\n${w.files.map((f) => `  ${f}`).join("\n") || "  (no changed paths)"}`;
      }
    } catch (e) {
      return postponed(`merged pull requests: ${(e as Error).message}`, undefined, false);
    }
  }
  // Spec 541 AC-3, AC-5: the withdrawal run, its review and its fixes are told what the pull request is and what it may change.
  if (state.noChange?.withdrawal && state.noChange.withdrawal.pr === null && (stage === "spec" || stage === "review" || stage === "fix")) {
    input.history = `${withdrawalText(state.noChange)}${input.history ? `\n\n${input.history}` : ""}`;
  }
  // Spec 307 AC-1, AC-4: the spec run alone gets what its issue cites.
  if (stage === "spec") input.cited_paths = citedPathsText(issue.title, issue.body, claim.worktree);
  // Spec 305 AC-2, spec 307 AC-2: the plan and the spec run get the globs the scope gate is given.
  if (stage === "plan" || stage === "spec") input.sensitive_globs = sensitiveGlobsText(sensitiveGlobs);
  if (input.pr && prBody !== undefined) input.pr.body = prBody;
  input.pr_files = prFiles;
  if (stage === "review" && !state.conversation && stackedBase(state) !== null) input.patch_base = stackedBase(state)!;
  if (reviewTree !== undefined) input.review_tree = reviewTree;
  // Spec 406 AC-9: a review, and a fix that is not the evidence run, learn whether the measured inputs changed since the runs' head.
  if ((stage === "review" || stage === "fix") && !state.conversation && !(stage === "fix" && state.boardEvidenceRun)) {
    const para = await boardEvidenceParagraph(deps, claim);
    if (para !== null) {
      if (stage === "fix") input.fix_input = `${input.fix_input ?? ""}${input.fix_input ? "\n\n" : ""}${para}`;
      else input.review_tree = input.review_tree ? `${input.review_tree}\n\n${para}` : para;
    }
  }
  // Spec 353 AC-5: the plan of an owed spec change reads what the kept PR holds, on the tree the rebase above left.
  if (stage === "plan" && state.specChange && state.pr) {
    try {
      input.spec_change = specChangePlanText(state, await gitOut(claim.worktree, "diff", "--name-status", "origin/main...HEAD"));
    } catch (e) {
      return postponed(`pr diff: ${(e as Error).message}`, undefined, false);
    }
  }
  let reviewHandoff: StageRunRecord["review_handoff"] = null;
  if (stage === "review" && !state.conversation && state.pr) {
    const record = security ? claim.security_review_record : claim.review_record;
    const stack = stackedBase(state) !== null ? state.stack! : null;
    const train = stack ? await stackTrain(deps, stack, true) : undefined;
    const prepared = await prepareReview((...a) => gitOut(claim.worktree, ...a), {
      record, pr: state.pr.number, head: state.pr.head_sha, profile: profile?.name ?? "",
      rescue: state.rescueRun, security, mainUpdate: state.mainUpdate, specPath, ownBase: stackedBase(state), stack, train,
    });
    input.main_update = prepared.main_update;
    if (prepared.stacked && stack) deps.log({ kind: "stacked-update-review", issue: claim.issue, pr: state.pr.number, security,
      mode: prepared.mode, reason: prepared.reason ?? null, approved_head: stack.before, head: stack.head, base: stack.base,
      base_pr: stack.base_pr, main_sha: stack.main_sha });
    else if (prepared.mode) deps.log({ kind: "main-update-review", issue: claim.issue, pr: state.pr.number, security,
      mode: prepared.mode, reason: prepared.reason, approved_head: state.mainUpdate!.approved_head,
      head: state.pr.head_sha, main_sha: state.mainUpdate!.main_sha });
    const rr = prepared.re_review;
    if (rr?.handed && record) {
      input.re_review = rr.text;
      reviewHandoff = { record, review: rr };
      deps.log({ kind: "review-record", issue: claim.issue, security, handed: true, from_run_id: rr.from_run_id, reviewed_head: rr.reviewed_head, head: rr.head, paths: rr.paths, diff_chars: rr.diff_chars, criteria: rr.criteria, may_carry: rr.may_carry });
    } else if (rr && !rr.handed) deps.log({ kind: "review-record", issue: claim.issue, security, handed: false, reason: rr.reason });
  }
  // Spec 205 AC-2 to AC-4: every run of a resumed step carries the note (a resumed run, a turn, a fresh fallback run).
  if (resumeTree !== undefined) input.resume_tree = resumeTree;

  input.decision=state.decision??undefined;
  const beforePatch=state.conversation?await uncommittedPatch(claim.worktree):Buffer.alloc(0);
  const beforeIndex=state.conversation?await gitBytes(claim.worktree,'diff','--cached','--binary'):Buffer.alloc(0);
  const attempt = state.attempt;
  const resumeBefore = state.resumeSession;
  /** The runner's view of the coordinator: a launch's successful spawn is noted so the stage's own exit does not settle it as not started. */
  const runnerPriority: PriorityAdmission | undefined = prio ? {
    mustHold: (i) => prio.mustHold(i),
    beginLaunch: (i) => { const g = prio.beginLaunch(i); return { started: () => { decided.childStarted = true; g.started(); }, notStarted: () => g.notStarted() }; },
    childExited: (i) => prio.childExited(i),
    stoppersFor: (i) => prio.stoppersFor(i),
    markReady: (i) => prio.markReady(i), markNotReady: (i) => prio.markNotReady(i), settleNotStarted: (i) => prio.settleNotStarted(i),
  } : undefined;
  // Spec 426 AC-10, AC-12: the rig paragraph is read once for this step's prompt, after everything that decides whether and how the
  // stage runs; a quota fallback or a fresh run after a lost session reuses it. Nothing but the prompt reads the field.
  let rigRead: Promise<void> | undefined;
  const supplyRigEvidence = (): Promise<void> => {
    rigRead ??= (async () => {
      try {
        const changedFiles = stage === "review" && prFiles ? prFiles.split("\n").flatMap((l) => l.split("\t").slice(1)).filter(Boolean) : [];
        const relevant = rigRelevant({
          profile: profile?.name ?? null,
          texts: [issue.title, issue.body, specText, input.question, input.answer, input.decide_input, input.fix_input, input.findings],
          changedFiles, firmwarePaths: deps.cfg.firmware?.paths ?? [],
        });
        if (!relevant) return;
        const reader = deps.rigEvidence ?? ((n: number) => rigEvidence({
          start: (cmd, args, opts) => spawn(cmd, args, { cwd: opts.cwd, env: opts.env, stdio: ["ignore", "pipe", "ignore"] }),
          node: process.execPath, repoDir: deps.repoDir, historyPath: deps.paths.rigObservations,
          declared: deps.cfg.hardware?.rig_host === true, issue: n, log: deps.log,
        }));
        input.rig_evidence = await reader(claim.issue);
      } catch {
        input.rig_evidence = RIG_UNAVAILABLE;
      }
    })();
    return rigRead;
  };
  /** `fresh`: a run that never resumes the asking session, although the claim still carries it (spec 124 AC-3). */
  const exec = async (model?: string, harness?: Harness, tag?: string, fresh = false, cont?: FreshContinuation): Promise<StageOutcome> => {
    // Spec 370 AC-2: every invocation of the stage passes the coordinator before a run id or a directory exists.
    const gate = prio?.mustHold(claim.issue) ?? null;
    if (gate) throw new PriorityHold(gate);
    // Spec 370 AC-6: the hold record and the owed invocation are consumed, and activity recorded, only once a child has
    // actually spawned. An invocation the runner's gate still yields keeps both, and manufactures no activity.
    let started = !prio;
    let startedWrite: Promise<void> = Promise.resolve();
    const prevCompleted = claim.completed_run;
    delete claim.completed_run;
    const execPriority: PriorityAdmission | undefined = runnerPriority ? {
      ...runnerPriority,
      beginLaunch: (i) => {
        const g = runnerPriority.beginLaunch(i);
        return { started: () => {
          started = true; g.started();
          // The owed invocation is consumed the moment its child spawns: persisted now, so a crash before the run's end
          // cannot make a restart run the same run id (and directory) again.
          if (claim.pending_invocation) { delete claim.pending_invocation; startedWrite = startedWrite.then(() => writeClaim(deps.paths, { ...claim })).catch(() => {}); }
        }, notStarted: () => g.notStarted() };
      },
    } : undefined;
    const h = harness ?? def.harness;
    // Spec 393 AC-4: the no-change check reads `origin/main` in a tree of its own; the claiming stage's worktree is not touched.
    const checkTree = stage === "no-change-check" ? join(deps.paths.worktrees, `no-change-check-${claim.issue}`) : null;
    if (checkTree) {
      await removeWorktree(deps.repoDir, checkTree).catch(() => {});
      await gitOut(claim.worktree, "worktree", "add", "--detach", "--force", checkTree, "origin/main");
    }
    // I2: the real run id, persisted before the run, so a restart can find the run's scope unit. A rescue or a
    // fallback, or a run in the same second as an earlier one, gets its own id so no run record is overwritten.
    const base = newRunId(claim.issue, stage, attempt, deps.now()) + (tag ? `-${tag}` : "");
    let runId = cont ? cont.runId : base;
    if (!cont) for (let n = 2; existsSync(runDir(deps.paths, runId)); n++) runId = `${base}-${n}`;
    claim.run_id = runId;
    await writeClaim(deps.paths, claim);
    try {
      await supplyRigEvidence();
      const request: StageRequest = { def, input, prDiff, issue: claim.issue, attempt, worktree: checkTree ?? claim.worktree, profile, model, harness, runId, credentials: entriesFor(deps.catalogue, profile?.credentials),
          conversation:!!state.conversation,
          ...(state.privateLane&&state.advisoryId?{privateLane:{advisoryId:state.advisoryId}}:{}),
          resume:!fresh&&state.resumeSession&&sameHarness(h)?{sessionId:state.resumeSession.session_id,harness:h,model:state.resumeSession.model,...(state.resumeSession.cut_run_id?{cut:true}:{})}:undefined };
      // Spec 482 AC-6: while a review of a stacked claim runs, its stack is checked at least every PENDING_WAIT_S seconds.
      const watch = stage === "review" && !state.conversation && isStacked(claim.state) && stackCheckStage(claim.state) ? new AbortController() : null;
      let brokenBy: StackUndoReason | null = null;
      let watching = false;
      const timer = watch ? setInterval(() => {
        if (watching || watch.signal.aborted) return;
        watching = true;
        stackBrokenReason(deps, claim).then((r) => { if (r && !watch.signal.aborted) { brokenBy = r; watch.abort(); } }, (err) => deps.log({ kind: "warn", issue: claim.issue, msg: `stack check: ${(err as Error).message}` })).finally(() => { watching = false; });
      }, deps.stackCheckMs ?? PENDING_WAIT_S * 1000) : null;
      timer?.unref();
      if (watch) request.stop = watch.signal;
      let out: StageOutcome;
      try {
       out = await runStage(
        {
          paths: deps.paths, adapter: deps.adapterFor(h), systemdScope: deps.systemdScope, systemdRunBin: deps.systemdRunBin, binDir: deps.binDir, configPath: deps.configPath, cataloguePath: deps.cataloguePath, now: deps.now,
          gitIdentity: botIdentity(deps), sessionWindowMs: quota.sessionWindowMs, openaiReader: deps.openaiReader, log: deps.log, ...(deps.tokenFile ? { tokenFile: deps.tokenFile } : {}), ...(execPriority ? { priority: execPriority } : {}), freshHeld: async (r) => fallbackHeld(r.model ?? def.model, h),
        },
        cont ? freshRequest(request, cont) : request,
       );
      } finally {
        clearInterval(timer ?? undefined);
      }
      // I2: a killed run can leave processes behind in its scope; stop the unit (best-effort).
      if ((out.outcome === "timeout" || out.outcome === "bounds") && deps.systemdScope) await deps.stopUnit(stageUnit(runId)).catch(() => {});
      // Spec 482 AC-6: the run was ended because the stack broke: its result is not read and no attempt, failure or outage is counted.
      if (brokenBy !== null && watch?.signal.aborted && out.outcome === "bounds") throw new StackBrokenInRun(brokenBy);
      if(stage!=='question-check'&&out.outcome==='ok'){
        const r=out.result as {escalation?:unknown;question?:unknown};
        if(r.escalation||r.question)claim.asking_session={harness:out.usage.harness,model:out.usage.model,session_id:out.sessionId,worktree:claim.worktree};
      }
      if (out.outcome === "ok") claim.completed_run = { run_id: runId, stage };
      return out;
    } finally {
      if (checkTree) await removeWorktree(deps.repoDir, checkTree).catch((e) => deps.log({ kind: "warn", issue: claim.issue, msg: `no-change check tree: ${(e as Error).message}` }));
      // Persisted, not only in memory: a throw here or later in the step must not leave a run "in flight" on disk (AC-15).
      // Spec 370 AC-5: an ok run is marked completed in this same write, so no decision reserves it again.
      claim.run_id = null;
      await startedWrite;
      if (started) {
        delete claim.priority_hold;
        delete claim.pending_invocation;
        await writeClaim(deps.paths, { ...claim, run_id: null, last_activity_at: deps.now().toISOString() });
      } else {
        if (prevCompleted && !claim.completed_run) claim.completed_run = prevCompleted;
        await writeClaim(deps.paths, claim);
      }
    }
  };

  // AC-1: a rescue runs on the rescue model; the state is the only source of that.
  // Spec 013 AC-9: a launch the quota book moved to another model runs there, as a fallback run.
  /** Spec 059 AC-4: a run whose every shell command the host refused is no result of the work: undo, log, reject. */
  const rejectHostRefused = async (r: StageOutcome): Promise<void> => {
    if (r.hostRefusal === null) return;
    await undoRebase();
    deps.log({ kind: "stage-host-refused", issue: claim.issue, stage, attempt, run_id: r.runId, cause: r.hostRefusal });
    throw Object.assign(new Error(`host refused every shell command in run ${r.runId}`), { code: DISK_FULL });
  };
  /**
   * Spec 092 AC-3, spec 344 AC-5: an implement run with no PR bound keeps the commits of a step that moved HEAD. Reads
   * and writes `claim.state`: the worktree's preparation may have replaced the state object (issue #1384).
   */
  const keepCommits = async (reason: string): Promise<void> => {
    if (stage !== "implement" || claim.state.pr !== null || (await worktreeHead(claim.worktree)) === start || patchIsEmpty(await commitsPatch(claim.worktree, "origin/main"))) return;
    const head = await holdWork(deps, claim, stage, reason);
    const branch = `issue-${claim.issue}`;
    claim.state.heldWork = [...claim.state.heldWork.filter((h) => h.branch !== branch), { branch, head, carried: reason }];
  };
  /**
   * Spec 092 AC-1 to AC-3 (and spec 118 AC-3 for a login that failed): a run whose harness could not reach the model API is no result of the work: undo, keep an implement
   * run's commits, log, and reject the step as a transient error (spec 015 AC-5's path).
   * Spec 165 AC-1: the run holds only when it moved HEAD from where it started; otherwise `heldWork` already says how
   * the worktree's commits got there (a conversation turn keeps the question's hold).
   */
  const rejectTransient = async (r: StageOutcome): Promise<void> => {
    const cause = transientRun(r.judgement);
    if (cause === null) return;
    await undoRebase();
    const reason = r.reason ?? r.outcome;
    await keepCommits(reason);
    deps.log({ kind: "stage-transient", issue: claim.issue, stage, attempt, run_id: r.runId, cause });
    await writeClaim(deps.paths, { ...claim, last_activity_at: deps.now().toISOString() });
    // Spec 118 AC-3: no `status`, since a 4xx on the error would make `transientCause` call it genuine.
    // Spec 344 AC-6: the loop reads `neverStarted` from the rejection, whatever its cause.
    const mark = r.neverStarted ? { neverStarted: true as const } : {};
    if (cause === HARNESS_AUTH) throw Object.assign(new Error(`run ${r.runId} could not authenticate the harness: ${reason}`), { code: HARNESS_AUTH, ...mark });
    const status = r.judgement.apiErrorStatus;
    throw Object.assign(new Error(`run ${r.runId} could not reach the model API: ${reason}`), status !== null && status >= 500 && status <= 599 ? { status } : {}, mark);
  };
  /** Spec 344 AC-6: a run with no child process says nothing about the work: undo, log, reject. */
  const rejectUnstarted = async (r: StageOutcome): Promise<void> => {
    if (!r.neverStarted) return;
    await undoRebase();
    const reason = r.reason ?? r.outcome;
    await keepCommits(reason);
    deps.log({ kind: "stage-not-started", issue: claim.issue, stage, attempt, run_id: r.runId, reason });
    await writeClaim(deps.paths, { ...claim, last_activity_at: deps.now().toISOString() });
    throw Object.assign(new Error(`run ${r.runId} did not start: ${reason}`), { code: HARNESS_START, neverStarted: true as const });
  };
  /**
   * Spec 260 AC-5: a chain run on Claude cut by a session limit keeps its session for the run after the reset; a run that
   * itself resumed a session keeps that one (its id is the run's session id).
   */
  const keepCut = (r: StageOutcome): void => {
    if (state.conversation || r.limit?.scope !== "session" || r.limit.key !== "claude") return;
    // A fresh run (a fallback, a harness change) beside an asking session leaves that session as it is (spec 124 AC-3).
    if (resumeBefore && !r.usage.resumed_session_id) return;
    state.resumeSession = { harness: r.usage.harness, model: r.usage.model, session_id: r.sessionId, worktree: claim.worktree, cut_run_id: r.runId };
    deps.log({ kind: "quota-cut-kept", issue: claim.issue, stage, run_id: r.runId, session_id: r.sessionId });
  };
  const owedFresh: FreshContinuation | undefined = owed?.kind === "fresh-after-resume" && owed.resumed_session_id ? { runId: owed.run_id, resumeFallback: owed.reason, resumedSessionId: owed.resumed_session_id } : undefined;
  let out: StageOutcome;
  try {
    out = firstRun ? await exec(firstRun.model, firstRun.harness, state.rescueRun ? "rescue-fallback" : "fallback", !!owed)
      : state.rescueRun ? await exec(deps.cfg.rescue_model, harnessForModel(deps.cfg.rescue_model), "rescue") : await exec(resumedModel ?? undefined, undefined, undefined, false, owedFresh);
  } catch (e) {
    // Spec 370 AC-6: held before its directory; a failed resume's fresh run is carried back, an owed invocation is kept.
    if (e instanceof PriorityHold) return holdNow(e.reason, e.continuation ? pendingFor("fresh-after-resume", resumedModel ?? def.model, def.harness, e.continuation.resumeFallback, e.continuation) : owed);
    throw e;
  }
  deps.log({ kind: "stage", issue: claim.issue, stage, attempt, outcome: out.outcome, reason: out.reason, run_id: out.runId, rescue: state.rescueRun || undefined, ...(firstRun ? { fallback: firstRun.model } : {}) });
  await rejectHostRefused(out);
  if (!state.conversation) {
    await rejectTransient(out);
    await rejectUnstarted(out);
  }
  if (out.limit) deps.log({ kind: "quota-limit", issue: claim.issue, stage, run_id: out.runId, key: out.limit.key, scope: out.limit.scope, resets_at: out.limit.resets_at, source: out.limit.source, ...out.limit.openai_report });
  if(state.conversation){
    if((await worktreeHead(claim.worktree))!==start||!(await uncommittedPatch(claim.worktree)).equals(beforePatch)||!(await gitBytes(claim.worktree,'diff','--cached','--binary')).equals(beforeIndex)){
      await discardUncommitted(claim.worktree);await gitOut(claim.worktree,'reset','--hard',start);
      if(beforePatch.length){const path=join(deps.paths.patches,`conversation-${randomUUID()}.patch`);await writeFile(path,beforePatch);await gitOut(claim.worktree,'apply',path);}
      if(beforeIndex.length){const path=join(deps.paths.patches,`conversation-index-${randomUUID()}.patch`);await writeFile(path,beforeIndex);await gitOut(claim.worktree,'apply','--cached',path);}
      // Spec 124 AC-4: the turn is taken here and below; only a taken run ends the asking session.
      state.resumeSession=null;
      return {type:'stage_failed',stage,reason:'conversation: worktree changed'};
    }
    await rejectTransient(out);
    await rejectUnstarted(out);
    // Spec 313 AC-1: a limit is no failed turn; the asking session stays for the turn after the reset.
    if(rateLimited(out.judgement))return postponed(out.reason??out.outcome);
    state.resumeSession=null;
    return out.outcome==='ok'?{type:'stage_ok',stage,result:out.result} as ChainEvent:{type:'stage_failed',stage,reason:out.reason??out.outcome};
  }
  // Issue #467: whether the run judged below ran on a quota fallback (the book's launch decision or the 429 retry).
  let onFallback = firstRun !== null;
  // Issue #467: a run on the primary that met no limit ends the wait-instead-of-fallback of an earlier wrong-kind fallback.
  if (!onFallback && !rateLimited(out.judgement)) delete state.fallbackWrongKind;
  if (out.outcome !== "ok") {
    // A rescue is a strong-tier stage: on a rate limit it takes spec 013 AC-9's model-limit fallback (ADR 0003
    // amendment 2026-11-17) or is postponed (AC-27), never the stage's own fallback.
    const retryDef: StageDefinition = state.rescueRun ? { ...def, tier: "strong", independent: false, fallback: undefined } : def;
    // One retry per tick. If a fallback also hits quota, let the next tick
    // launch the next available model instead of waiting for Fable to reset.
    /** Spec 344 AC-4, AC-5: the postponement of a run that met a limit. */
    const limited = async (at?: string, plan = false): Promise<ChainEvent> => {
      const reason = out.reason ?? out.outcome;
      await keepCommits(reason);
      return postponed(reason, at, true, plan);
    };
    const deferFallback = async (): Promise<ChainEvent> => {
      // Spec 306 AC-5: no limit on the request's own model need stand behind a run the plan moved, so the next tick's
      // launch decision reads the book with the new limit and decides.
      if (planMoved && out.limit) return limited(deps.now().toISOString());
      if (out.limit && retryDef.fallback && !state.conversation && !resumeBefore) {
        await refreshOpenAIForLaunch(deps.paths, { ...retryDef, what, stage }, quota, deps.now(), openai);
        const next = modelLimitFallback(await readBook(deps.paths), retryDef, quota, deps.now());
        if (next && next !== out.usage.model) return limited(deps.now().toISOString());
      }
      keepCut(out);
      return limited();
    };
    if (firstRun) {
      // Already on the fallback: only afterFallback judges it (AC-26).
      if (afterFallback(retryDef, out.judgement).kind === "postpone") return deferFallback();
    } else {
      const retryReq = { ...retryDef, what, stage, harness: primaryHarness, model: primaryModel };
      const retryProbe = (retryDef.independent || retryDef.tier !== 'strong') && retryDef.fallback ? { what, stage, tier, harness: harnessForModel(retryDef.fallback), model: retryDef.fallback } : retryReq;
      const prepared = rateLimited(out.judgement) && await refreshOpenAIForLaunch(deps.paths, retryProbe, quota, deps.now(), openai);
      const toModel = modelLimitFallback(await readBook(deps.paths), { ...retryDef, harness: primaryHarness, model: primaryModel }, quota, deps.now());
      const retry = retryDecision(retryDef, out.judgement, out.usage.cost_usd ?? 0, deps.cfg.retry_cost_limit_usd, toModel);
      if (retry.kind === "postpone") { keepCut(out); return limited(); }
      if (retry.kind === "relaunch") {
        if (state.fallbackWrongKind) {
          deps.log({ kind: "quota-wait", issue: claim.issue, stage, model: primaryModel, key: out.limit?.key, reason: "fallback returned a conversation turn before; waiting for the primary" });
          return limited();
        }
        // Spec 190 AC-1, spec 344 AC-4: over the cost cap there is no in-run retry; the next tick's launch decision moves the
        // stage. A limit the book does not hold (it could not be written) gives the tick nothing to read, so it waits.
        const covered = blocking(await readBook(deps.paths), primaryHarness, primaryModel, deps.now());
        const until = covered ? deps.now().toISOString() : await waitAfterLimit(deps.paths, primaryHarness, primaryModel, deps.now());
        deps.log({ kind: "quota-wait", issue: claim.issue, stage, model: primaryModel, key: out.limit?.key, until, reason: `run cost ${out.usage.cost_usd ?? 0} is over retry_cost_limit_usd ${deps.cfg.retry_cost_limit_usd}; ${covered ? `relaunching on ${retry.model} at the next tick` : "waiting, since the quota book holds no limit"}` });
        return limited(until);
      }
      if (retry.kind === "fallback" && state.fallbackWrongKind) {
        // Issue #467: a fallback already returned a conversation turn for this stage; it is not run again before the reset.
        deps.log({ kind: "quota-wait", issue: claim.issue, stage, model: primaryModel, key: out.limit?.key, reason: "fallback returned a conversation turn before; waiting for the primary" });
        return limited();
      }
      if (retry.kind === "fallback") {
        const candidateReq = retryDef.tier === 'strong' && !retryDef.independent && primaryHarness === 'claude' ? retryReq : { what, stage, tier, harness: retry.harness, model: retry.model };
        // Only a pi openai/ candidate is gated; a Claude fallback runs at once as it did before (no fallback-order change).
        const launch = retry.harness === 'pi' && retry.model.startsWith('openai/') ? await planLaunch(deps.paths, candidateReq, quota, deps.now(), deps.log, { ...openai, prepared }) : null;
        if (launch?.kind === 'wait') {
          deps.log({ kind: launch.defer || launch.openai ? 'quota-defer' : 'quota-wait', issue: claim.issue, stage, model: retry.model, key: launch.key, until: launch.until, reason: launch.reason, ...launch.defer, ...launch.openai });
          return limited(launch.until, !!(launch.defer || launch.openai));
        }
        if (launch) { retry.model = launch.model; retry.harness = launch.harness; }
        if (retry.model === toModel || launch?.note?.openai) deps.log({ kind: "quota-fallback", issue: claim.issue, stage, from: primaryModel, to: retry.model, key: launch?.note?.key ?? out.limit?.key, ...(launch?.note?.cause === 'window' ? { cause: 'window', ...launch.note.defer, ...launch.note.openai } : {}) });
        if (await fallbackHeld(retry.model, retry.harness)) return holdNow("reserved-headroom", pendingFor(state.rescueRun ? "rescue-fallback" : "fallback", retry.model, retry.harness, out.reason ?? out.outcome));
        try {
          out = await exec(retry.model, retry.harness, state.rescueRun ? "rescue-fallback" : "fallback", true);
        } catch (e) {
          if (e instanceof PriorityHold) return holdNow(e.reason, pendingFor(state.rescueRun ? "rescue-fallback" : "fallback", retry.model, retry.harness, out.reason ?? out.outcome));
          throw e;
        }
        onFallback = true;
        deps.log({ kind: "stage", issue: claim.issue, stage, attempt, outcome: out.outcome, reason: out.reason, run_id: out.runId, rescue: state.rescueRun || undefined, fallback: retry.model });
        await rejectHostRefused(out);
        await rejectTransient(out);
        await rejectUnstarted(out);
        if (out.limit) deps.log({ kind: "quota-limit", issue: claim.issue, stage, run_id: out.runId, key: out.limit.key, scope: out.limit.scope, resets_at: out.limit.resets_at, source: out.limit.source, ...out.limit.openai_report });
        // Only afterFallback judges the fallback run (AC-26).
        if (out.outcome !== "ok" && afterFallback(retryDef, out.judgement).kind === "postpone") return deferFallback();
      }
    }
  }
  // Spec 407 AC-2: a review result refused for its shape is sent back to the session that wrote it, once, before the
  // refused run's trees change. A single `if`, never reached from the repair turn's own outcome (AC-5).
  if (stage === "review" && out.outcome === "failed" && out.reason === "result: invalid") {
    const refused = out;
    const repairId = `${refused.runId}-repair`;
    deps.log({ kind: "review-repair", issue: claim.issue, run_id: refused.runId, errors: refused.resultErrors.length });
    claim.run_id = repairId;
    await writeClaim(deps.paths, claim);
    const prevCompleted = claim.completed_run;
    delete claim.completed_run;
    let rep: StageOutcome;
    try {
      rep = await runStage(
        { paths: deps.paths, adapter: deps.adapterFor(refused.usage.harness), systemdScope: deps.systemdScope, systemdRunBin: deps.systemdRunBin, binDir: deps.binDir, configPath: deps.configPath, cataloguePath: deps.cataloguePath, now: deps.now,
          gitIdentity: botIdentity(deps), sessionWindowMs: quota.sessionWindowMs, openaiReader: deps.openaiReader, log: deps.log, ...(deps.tokenFile ? { tokenFile: deps.tokenFile } : {}) },
        { def: { ...def, bounds: { ...def.bounds, max_turns: Math.min(def.bounds.max_turns, REPAIR_MAX_TURNS) } }, input, issue: claim.issue, attempt, worktree: claim.worktree, profile,
          model: refused.usage.model, harness: refused.usage.harness, runId: repairId, credentials: entriesFor(deps.catalogue, profile?.credentials),
          resume: { sessionId: refused.sessionId, harness: refused.usage.harness, model: refused.usage.model },
          replyPrompt: reviewRepairPrompt(refused.resultErrors, join(runDir(deps.paths, repairId), "result.json")),
          ...(prDiff === undefined ? {} : { keepPrDiffPath: join(runDir(deps.paths, refused.runId), "pr.diff") }),
          ...(claim.state.privateLane&&claim.state.advisoryId?{privateLane:{advisoryId:claim.state.advisoryId}}:{}),
          priorityExempt: true, noFreshAfterLostSession: true, skipFindings: refused.resultParsed && refused.findings.queued + refused.findings.rejected.length > 0 },
      );
      if ((rep.outcome === "timeout" || rep.outcome === "bounds") && deps.systemdScope) await deps.stopUnit(stageUnit(repairId)).catch(() => {});
      if (rep.outcome === "ok") {
        const r = rep.result as { escalation?: unknown; question?: unknown };
        if (r.escalation || r.question) claim.asking_session = { harness: rep.usage.harness, model: rep.usage.model, session_id: rep.sessionId, worktree: claim.worktree };
        claim.completed_run = { run_id: repairId, stage };
      } else if (prevCompleted) claim.completed_run = prevCompleted;
    } finally {
      claim.run_id = null;
      await writeClaim(deps.paths, { ...claim, run_id: null, last_activity_at: deps.now().toISOString() });
    }
    deps.log({ kind: "stage", issue: claim.issue, stage, attempt, outcome: rep.outcome, reason: rep.reason, run_id: rep.runId, rescue: state.rescueRun || undefined });
    await rejectHostRefused(rep);
    await rejectTransient(rep);
    await rejectUnstarted(rep);
    if (rep.limit) deps.log({ kind: "quota-limit", issue: claim.issue, stage, run_id: rep.runId, key: rep.limit.key, scope: rep.limit.scope, resets_at: rep.limit.resets_at, source: rep.limit.source, ...rep.limit.openai_report });
    if (rep.sessionLost) {
      // No fresh run: a fresh session cannot review a pull request in a repair turn's turns.
      deps.log({ kind: "review-repair-lost", issue: claim.issue, run_id: refused.runId });
      out = { ...rep, outcome: "failed", reason: "result: invalid", resultErrors: refused.resultErrors };
    } else if (rep.outcome !== "ok" && rateLimited(rep.judgement)) {
      // No failure is counted and no other model resumes this session: the next launch starts the review again.
      return postponed(rep.reason ?? rep.outcome, undefined, true);
    } else out = rep;
  }
  if (out.outcome !== "ok" && onFallback && (resumeBefore || state.answer) && out.reason === `result: invalid: ${OUTSIDE_CONVERSATION}`) {
    // Issue #467: a quota fallback of an answered run (the asking session's resume, or the fresh run after it) that
    // returned the conversation shape did not do the work, and nothing about the issue failed: the primary's limit did.
    // A limit pauses (spec 013): the stage waits for the primary's reset, no attempt is spent, and the asking session is
    // kept so the run after the reset resumes it with the answer.
    // Once per wait: until a run on the primary meets no limit, the stage waits for the reset instead of running a fallback.
    state.fallbackWrongKind = true;
    deps.log({ kind: "fallback-wrong-kind", issue: claim.issue, stage, attempt, run_id: out.runId, resume_session: resumeBefore?.session_id ?? null });
    return postponed(out.reason ?? out.outcome);
  }
  if (out.outcome !== "ok") {
    await undoRebase();
    const reason = out.reason ?? out.outcome;
    // Spec 169 AC-5: only a kill at the wall-clock budget is marked; `bounds`, `failed` and an invalid result are not.
    const timedOut = out.outcome === "timeout" ? { timeout: true as const } : {};
    // Spec 053 AC-1: a run the harness stopped before its result keeps the commits it left for the retry or the rescue.
    if (stage === "implement" && out.stopped && state.pr === null && !patchIsEmpty(await commitsPatch(claim.worktree, "origin/main"))) {
      const held = await holdWork(deps, claim, stage, reason);
      // Spec 124 AC-4: the failure is taken only once nothing before the return can throw.
      state.resumeSession = null;
      return { type: "stage_failed", stage, reason, head: held, ...timedOut };
    }
    state.resumeSession = null;
    return { type: "stage_failed", stage, reason, ...timedOut };
  }

  // Spec 015 AC-10: on disk before the result is checked, so a throw from here on checks it again rather than running again.
  // Spec 124 AC-4: the same write takes the run and ends the asking session; a write that fails leaves it on disk.
  const stageRun = { stage, attempt, run_id: out.runId, result: out.result, start, security, sensitive, model: out.usage.model, ...(stage === "review" ? { review_handoff: reviewHandoff } : {}) };
  await writeClaim(deps.paths, { ...claim, state: { ...state, resumeSession: null }, stageRun, last_activity_at: deps.now().toISOString() });
  state.resumeSession = null;
  claim.stageRun = stageRun;
  if (stage === "review") {
    const r = out.result as ReviewResult;
    // Spec 234 AC-5, AC-6: against the claim's record, before keepReviewRecord replaces it.
    const rr = await reReviewHanded(deps, claim, r, security);
    const earlierRecord = security ? claim.security_review_record : claim.review_record;
    const counts: FindingCounts = rr && earlierRecord ? await countFindings((...a) => gitOut(claim.worktree, ...a), r, earlierRecord, rr) : NO_COUNTS;
    await record(deps.paths, "review.result", deps.now(), {
      pr: claim.state.pr?.number ?? null, head_sha: claim.state.pr?.head_sha ?? null, verdict: r.verdict, findings: r.findings_on_pr?.length ?? 0,
      criteria_failed: [...new Set((r.findings_on_pr ?? []).map((f) => f.criterion))], independent: def.independent ?? false,
      reviewer_model: out.usage.model, security, re_review: rr !== null, ...counts,
    }, { issue: claim.issue, run_id: out.runId });
  }
  return stageEvent(deps, claim, stage, out.result, { runId: out.runId, issueBody: issue.body, specText, sensitiveGlobs, start, security, sensitive, mainSha, model: out.usage.model });
}

/** Spec 479 AC-3: the train ahead of a stacked claim; a title that cannot be read is null and the run goes on. */
async function stackTrain(deps: DriverDeps, stack: NonNullable<ChainState["stack"]>, titles: boolean): Promise<StackTrain> {
  const walk = await trainAhead(stack, (n) => readClaim(deps.paths, n).catch((e: NodeJS.ErrnoException) => { if (e.code === "ENOENT") return null; throw e; }));
  const prs: StackTrain["prs"] = [];
  for (const number of walk.prs) {
    let title: string | null = null;
    if (titles) {
      try {
        const t = (await deps.gh.pullRequestTitle(number)).replace(/\s+/g, " ").trim();
        title = t.length > 200 ? t.slice(0, 200) : t;
      } catch { title = null; }
    }
    prs.push({ number, title });
  }
  return { prs, unread: walk.unread };
}

/** Resolve a handed record once, or use the exact persisted handoff on a kept run. */
async function reviewHandoffFor(deps: DriverDeps, claim: Claim, security: boolean): Promise<StageRunRecord["review_handoff"]> {
  const state = claim.state;
  if (!state.pr || state.conversation) return null;
  const saved = claim.stageRun;
  if (saved?.stage === "review" && saved.review_handoff !== undefined) {
    const h = saved.review_handoff;
    if (h && (saved.security !== security || h.record.pr !== state.pr.number || h.review.head !== state.pr.head_sha)) {
      throw new Error("review handoff does not match the bound PR head and pass");
    }
    return h;
  }
  const record = security ? claim.security_review_record : claim.review_record;
  const profile = pickProfile(deps, deps.stages.review, state, security)?.name ?? "";
  const stack = stackedBase(state) !== null ? state.stack! : null;
  const issue = state.mainUpdate || stack ? await fetchIssue(deps, claim.issue) : null;
  // The mode does not depend on titles, so this recomputation reads none.
  const train = stack ? await stackTrain(deps, stack, false) : undefined;
  const prepared = await prepareReview((...a) => gitOut(claim.worktree, ...a), {
    record, pr: state.pr.number, head: state.pr.head_sha, profile, rescue: state.rescueRun,
    security, mainUpdate: state.mainUpdate, specPath: issue ? specPathFromIssueBody(issue.body) : null, ownBase: stackedBase(state), stack, train,
  });
  return prepared.re_review?.handed && record ? { record, review: prepared.re_review } : null;
}

async function reReviewHanded(deps: DriverDeps, claim: Claim, result: ReviewResult, security: boolean): Promise<Extract<Awaited<ReturnType<typeof prepareReReview>>, { handed: true }> | null> {
  if (!("verdict" in result)) return null;
  return (await reviewHandoffFor(deps, claim, security))?.review ?? null;
}

/**
 * Spec 228 / 403: refuse a handed re-review that narrows the judgement, else
 * keep (or drop) this pass's record independently. Returns the refusal's reason, or null.
 */
async function keepReviewRecord(deps: DriverDeps, claim: Claim, result: ReviewResult, runId: string, security: boolean): Promise<string | null> {
  const state = claim.state;
  if (!state.pr || !("verdict" in result)) return null;
  const profile = pickProfile(deps, deps.stages.review, state, security)?.name ?? "";
  const handoff = await reviewHandoffFor(deps, claim, security);
  const previous = handoff ? { record: handoff.record, decisions: handoff.review.decisions } : undefined;
  const refused = previous ? (checkReReview(result, previous.record, previous.decisions) ?? checkEarlierFindings(result, previous.record)) : null;
  const next = refused === null ? buildRecord(result, { pr: state.pr.number, head_sha: state.pr.head_sha, profile, run_id: runId }, previous) : null;
  const field = security ? "security_review_record" : "review_record";
  if (next) claim[field] = next;
  else delete claim[field];
  return refused;
}

interface StageContext { model?: string; runId: string; mainSha?: string; issueBody: string; specText: string; sensitiveGlobs: string[]; start: string; security: boolean; sensitive: boolean }

/** The event of a stage run that ended `ok`, after the checks on its result (the PR binding, the scope gates). */
async function stageEvent(deps: DriverDeps, claim: Claim, stage: AgentStageName, result: unknown, ctx: StageContext): Promise<ChainEvent> {
  if (claim.state.privateLane && (stage === "spec" || stage === "design" || stage === "implement" || stage === "fix")) {
    const refused = await privateLaneRefusal(deps, claim, stage, result, ctx.issueBody);
    if (refused !== null) return { type: "stage_failed", stage, reason: refused };
  }
  return stageEventChecked(deps, claim, stage, result, ctx);
}

/** Spec 558 AC-9: the added lines and commit messages of the branch against the private `main`, as `privateNumbers` reads them. */
export async function privateBranchText(worktree: string): Promise<{ added: { file: string; line: number; text: string }[]; messages: { sha: string; text: string }[] }> {
  const added: { file: string; line: number; text: string }[] = [];
  let file = "", line = 0;
  for (const l of (await gitOut(worktree, "-c", "core.quotePath=false", "diff", "-U0", "--no-color", "--no-ext-diff", "origin/main...HEAD")).split("\n")) {
    const f = /^\+\+\+ b\/(.*)$/.exec(l);
    if (f) { file = f[1]; continue; }
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
    if (h) { line = Number(h[1]); continue; }
    if (l.startsWith("+") && !l.startsWith("+++")) { added.push({ file, line, text: l.slice(1) }); line++; }
  }
  const messages = (await gitOut(worktree, "log", "--format=%H%x1f%B%x1e", "origin/main..HEAD")).split("\x1e").map((r) => r.trim()).filter(Boolean)
    .map((r) => { const [sha, ...rest] = r.split("\x1f"); return { sha: sha.slice(0, 12), text: rest.join("\x1f").trim() }; });
  return { added, messages };
}

/** Spec 558 AC-8, AC-9: the reason a private chain's spec, design, implement or fix result is refused, or null. */
async function privateLaneRefusal(deps: DriverDeps, claim: Claim, stage: "spec" | "design" | "implement" | "fix", result: unknown, issueBody: string): Promise<string | null> {
  const state = claim.state, r = (result ?? {}) as { spec_path?: string; pr_number?: number };
  if (stage === "spec" || stage === "design") {
    const specPath = r.spec_path ?? specPathFromIssueBody(issueBody);
    if (specPath) {
      const dir = specDir(specPath);
      if (existsSync(join(claim.worktree, dir, "README.md")) && !existsSync(join(claim.worktree, dir, "spec.md"))) return "a private fix is one spec: write one spec";
    }
  }
  const numbers = [...new Set([claim.issue, state.pr?.number, state.parkedPr?.number, r.pr_number, ...(state.mergedPrs ?? []), ...state.heldWork.map((h) => h.pr)].filter((n): n is number => typeof n === "number"))];
  const text = await privateBranchText(claim.worktree);
  const found = privateNumbers({ ...text, numbers });
  if (found.length === 0) return null;
  return `${found.map((f) => `${f.where}: ${f.text}`).join("\n")}\n${PRIVATE_NUMBERS_FIX(state.advisoryId ?? "<id>")}`;
}

async function stageEventChecked(deps: DriverDeps, claim: Claim, stage: AgentStageName, result: unknown, ctx: StageContext): Promise<ChainEvent> {
  const { issueBody, specText, sensitiveGlobs, start, security, sensitive } = ctx;
  switch (stage) {
    case "plan": {
      const plan = result as PlanOutcome;
      // Spec 393 AC-3: before the waiting and domain checks.
      if ("verdict" in plan && plan.verdict === "no_change") return noChangeEvent(deps, claim, "plan", plan.no_change);
      // Spec 391 AC-3: classify fresh and kept waiting results alike, before the domain check.
      if ("verdict" in plan && plan.verdict === "waiting") {
        const classes: { issue: number; class: WaitClass }[] = [];
        for (const n of [...new Set(plan.waits_for)].sort((a, b) => a - b)) {
          let kind: WaitClass;
          if (n === claim.issue) kind = "self";
          else {
            const issue = await deps.gh.issue(n);
            if (issue === null) kind = "unknown";
            else if (issue.state === "closed") kind = issue.labels.includes("abandoned") ? "abandoned" : "done";
            else {
              // Only absence means no reciprocal wait: permission, I/O and JSON errors are driver errors.
              let record: { condition: import("./types.ts").BlockCondition } | null = null;
              try {
                record = JSON.parse(await readFile(join(deps.paths.blocked, `${n}.json`), "utf8"));
              } catch (e) {
                if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
              }
              kind = record?.condition.kind === "issues" && record.condition.issues.includes(claim.issue) ? "mutual" : "open";
            }
          }
          classes.push({ issue: n, class: kind });
        }
        const issues = classes.filter((c) => c.class === "open").map((c) => c.issue);
        if (!issues.length || classes.some((c) => c.class === "abandoned" || c.class === "mutual")) {
          return { type: "stage_failed", stage: "plan", reason: `waiting: ${classes.map((c) => describeWait(c.issue, c.class)).join("; ")}. Plan on main as it is; wait only for an open issue that carries the missing work, and return spec_gap when none does.` };
        }
        const dropped = classes.filter((c): c is DroppedWait => c.class === "self" || c.class === "unknown" || c.class === "done");
        await deps.fetchOrigin();
        return { type: "stage_ok", stage: "plan", result: plan, wait: { issues, dropped, main_sha: await originMain(deps) } };
      }
      // Spec 200 AC-6: `spec_first` refuses the correction track; it has no domain to check.
      if ("verdict" in plan && plan.verdict === "spec_first") {
        if (trackFromIssueBody(issueBody) !== "correction") return { type: "stage_failed", stage: "plan", reason: "result: spec_first on an issue not on the correction track" };
        await leaveCorrectionTrack({ setIssueBody: (n, b) => deps.gh.setIssueBody(n, b), log: deps.log }, claim.issue, issueBody, plan.reason ?? "");
        return { type: "stage_ok", stage: "plan", result: plan };
      }
      // AC-17, review focus 9: a plan that escalates skips the domain-profile check.
      if (!("escalation" in plan && plan.escalation)) {
        // I4: a domain with no profile fails the plan rather than running under another profile.
        const domain = (plan as { domain: string }).domain;
        const impl = implementationProfiles(deps.agentsDir);
        if (!impl.includes(domain)) return { type: "stage_failed", stage: "plan", reason: `profile not available: ${domain} (implementation profiles: ${impl.join(", ")})` };
      }
      if ("escalation" in plan && plan.escalation) {
        // Spec 353 AC-7: with a spec change owed and the PR bound, the PR is the work, as for a review.
        if (claim.state.specChange && claim.state.pr) return { type: "stage_ok", stage: "plan", result: plan };
        return { type: "stage_ok", stage: "plan", result: plan, head: await holdWork(deps, claim, "plan") };
      }
      return { type: "stage_ok", stage: "plan", result: plan };
    }
    case "review": {
      const refused = await keepReviewRecord(deps, claim, result as ReviewResult, ctx.runId, security);
      if (refused !== null) return { type: "stage_failed", stage: "review", reason: refused };
      // Spec 353 AC-2: the machine cannot read the body; a spec of another issue (a correction) is not the route's to change.
      const own = (result as ReviewResult).spec_change ? { ownSpec: specPathFromIssueBody(issueBody) !== null && trackFromIssueBody(issueBody) !== "correction" } : {};
      return { type: "stage_ok", stage: "review", result: result as never, security, sensitive, ...own };
    }
    case "question-check":
      return { type: "stage_ok", stage: "question-check", result: result as never };
    case "no-change-check":
      return { type: "stage_ok", stage: "no-change-check", result: result as never, model: ctx.model };
    case "spec":
      return specEvent(deps, claim, issueBody, result as SpecResult, start);
    case "design":
      return designEvent(deps, claim, issueBody, specText, result as DesignResult);
    case "implement":
    case "fix":
      return codeEvent(deps, claim, stage, result as ImplementOutcome | FixOutcome, issueBody, specText, sensitiveGlobs, start, ctx.mainSha);
  }
}

async function codeEvent(
  deps: DriverDeps, claim: Claim, stage: "implement" | "fix", result: ImplementOutcome | FixOutcome, issueBody: string, specText: string, sensitiveGlobs: string[],
  start: string, mainSha?: string,
): Promise<ChainEvent> {
  const state = claim.state;
  // AC-17: a result that escalates has no PR or scope to check.
  if ("escalation" in result && result.escalation) {
    const head = await holdWork(deps, claim, stage);
    return stage === "implement" ? { type: "stage_ok", stage, result: result as ImplementOutcome, head } : { type: "stage_ok", stage, result: result as FixOutcome, head };
  }
  const r = result as ImplementResult | { head_sha: string; spec_path?: string };
  // Spec 406 AC-1: `board_runs` is for the issue track only, and its entries must name distinct runs other than the PR's own `hil`.
  const boardRuns = (result as { board_runs?: BoardRun[] }).board_runs;
  if (boardRuns !== undefined) {
    if (state.track === "spec" || state.track === "design") return { type: "stage_failed", stage, reason: "result: invalid board_runs: not allowed on the spec and design tracks" };
    const bad = boardRunsReason(boardRuns);
    if (bad) return { type: "stage_failed", stage, reason: bad };
  }
  const prNumber = stage === "implement" ? (r as ImplementResult).pr_number : state.pr?.number;
  const bound = prNumber === undefined ? null : await prBound(deps, claim, { prNumber, branch: branchOf(state) }, r.head_sha);
  if (prNumber === undefined || !bound) {
    // Spec 171: the fix's PR is the claim's bound one, never a stray.
    if (stage === "implement" && prNumber !== undefined) await dropStrayPr(deps, claim, prNumber);
    return { type: "stage_failed", stage, reason: "result: pr mismatch" };
  }
  // Spec 071 AC-5: a fix result may move the spec.
  const linePath = specPathFromIssueBody(issueBody);
  const movedTo = stage === "fix" && !withdrawalPending(state) && linePath !== null && "spec_path" in r && r.spec_path !== undefined && r.spec_path !== linePath ? r.spec_path : null;
  if (movedTo !== null) {
    const bad = await specMoveReason(deps, claim, linePath!, movedTo, prNumber);
    if (bad) return { type: "stage_failed", stage, reason: bad };
  }
  const heldAdr = await heldNumberReason(deps, claim, ["adr"], prNumber);
  if (heldAdr) return { type: "stage_failed", stage, reason: heldAdr };
  if (stage === "fix" && state.recordAnswer && !(await recordsAnswer(claim.worktree, state.recordIds, start, state))) {
    return { type: "stage_failed", stage, reason: "result: answer not recorded under docs/decisions/" };
  }
  // AC-18: a fix on a spec PR records a product or technical answer in that PR, carrying the mark.
  if (stage === "fix" && state.track === "spec" && answerToRecord(state) && !(await carriesMarks(claim.worktree, state.recordIds, start))) {
    return { type: "stage_failed", stage, reason: "result: answer not marked" };
  }
  const diff = await ownChangedFiles(claim.worktree, state);
  let scope: ScopeResult = { ok: true };
  if (state.track === "spec") scope = await specTrackScope(deps, claim, diff, movedTo ?? linePath);
  else if (state.track === "design") scope = designScopeGate(diff, specPathFromIssueBody(issueBody) ?? "");
  else if (state.plan) {
    // C6: an ADR the PR adds is in scope (design section 3 item 2: an agent records its own large decision); an edit to an
    // existing ADR is in scope only for a recording fix or with a verified mark.
    const newAdrs = (await addedDecisionFiles(claim.worktree, claim.state)).filter((f) => f.endsWith(".md"));
    const extra = [...(stage === "fix" && state.recordAnswer ? [DECISIONS] : []), ...newAdrs, ...(await verifiedDecisionFiles(deps, claim.issue, claim.worktree, issueBody, claim.state))];
    scope = scopeGate(diff, state.plan, parseSpec(specText), sensitiveGlobs, extra);
  }
  // Spec 537 AC-2: an implementation PR's description closes no issue but its own, judged on the body `prBound` already read.
  let issueBody537: { ok: true } | { ok: false; reason: string } | undefined;
  if (state.track === "issue") {
    const failures = prBodyFailures("issue", claim.issue, bound.body, deps.cfg.repo);
    issueBody537 = failures.length === 0 ? { ok: true } : { ok: false, reason: failures.map((f) => f.sentence).join("; ") };
  }
  if (stage === "implement") return { type: "stage_ok", stage, result: result as ImplementOutcome, scope, ...(issueBody537 ? { body: issueBody537 } : {}) };
  const fix = result as FixOutcome;
  if (movedTo !== null) {
    await moveSpecLine(deps, claim, issueBody, linePath!, movedTo);
    issueBody = withSpecPath(issueBody, movedTo);
  }
  // Spec 389 AC-2: a spec or design PR's description is checked after every fix, on the body `prBound` already read.
  let body: { ok: true } | { ok: false; reason: string } | undefined = issueBody537;
  if (state.track === "spec" || state.track === "design") {
    const failures = prBodyFailures(state.track, claim.issue, bound.body);
    body = failures.length === 0 ? { ok: true } : { ok: false, reason: failures.map((f) => f.sentence).join("; ") };
  }
  const verdict = "out_of_scope" in fix ? fix.out_of_scope : undefined;
  if (!verdict) return { type: "stage_ok", stage, result: fix, scope, ...(body ? { body } : {}) };
  return { type: "stage_ok", stage, result: fix, scope, ...(body ? { body } : {}), mainSha: mainSha ?? (await originMain(deps)), outOfScope: await judgeOutOfScope(deps, claim, issueBody, r.head_sha, verdict.paths) };
}

/** Main's head, or the merge base of `checked` and it when the fix's rebase moved the head off `checked`; main's head when that base cannot be read. */
async function blockBase(deps: DriverDeps, worktree: string, checked: string | null): Promise<string> {
  const main = await originMain(deps);
  if (!checked) return main;
  try {
    return (await gitOut(worktree, "merge-base", checked, main)).trim() || main;
  } catch {
    return main;
  }
}

/** `git rev-parse origin/main` in the scheduler's checkout. */
async function originMain(deps: DriverDeps): Promise<string> {
  return (await gitOut(deps.repoDir, "rev-parse", "origin/main")).trim();
}

/** Spec 060 AC-6: an out-of-scope verdict holds only with the head unchanged and every path, judged alone, outside the PR's scope. */
async function judgeOutOfScope(deps: DriverDeps, claim: Claim, issueBody: string, head: string, paths: string[]): Promise<{ ok: true } | { ok: false; reason: string }> {
  const state = claim.state;
  if (state.track === "issue") return { ok: false, reason: "the issue track's fix may change any file in the plan's scope" };
  if (head !== state.pr?.head_sha) return { ok: false, reason: "the fix changed the head" };
  const specPath = specPathFromIssueBody(issueBody);
  for (const path of paths) {
    const alone = state.track === "spec" ? await specTrackScope(deps, claim, [path], specPath) : designScopeGate([path], specPath ?? "");
    if (alone.ok) return { ok: false, reason: `${path} is inside the PR's scope` };
  }
  return { ok: true };
}

/** AC-18, AC-21, AC-22: the checks on a spec stage result, in order, then the spec PR's scope. */
async function specEvent(deps: DriverDeps, claim: Claim, issueBody: string, r: SpecResult, start: string): Promise<ChainEvent> {
  const state = claim.state;
  const failed = (reason: string): ChainEvent => ({ type: "stage_failed", stage: "spec", reason });
  // Spec 541 AC-3: the mode and the verdict agree before any other check.
  // A question sent back to decide mode replaces specMode, so a pending withdrawal counts as the mode too.
  const withdrawing = state.specMode === "withdraw" || withdrawalPending(state);
  if (r.verdict === "withdrawn" && !withdrawing) return failed("result: withdrawn outside withdraw mode");
  if (withdrawing && r.verdict !== "withdrawn" && r.verdict !== "question") return failed(`result: ${r.verdict} in withdraw mode`);
  if (r.verdict === "no_change") return noChangeEvent(deps, claim, "spec", r.no_change!, r);
  if (r.verdict === "withdrawn") {
    const pr = r.pr_number === undefined || r.head_sha === undefined ? null : await prBound(deps, claim, { prNumber: r.pr_number, branch: `spec-${claim.issue}` }, r.head_sha);
    if (!pr) {
      if (r.pr_number !== undefined) await dropStrayPr(deps, claim, r.pr_number);
      return failed("result: pr mismatch");
    }
    const bodyFailure = prBodyFailures("spec", claim.issue, pr.body)[0];
    if (bodyFailure) return failed(bodyFailure.reason);
    const scope = await withdrawalScope(deps, claim, await ownChangedFiles(claim.worktree, claim.state));
    return { type: "stage_ok", stage: "spec", result: r, scope };
  }
  if (r.verdict === "question") return { type: "stage_ok", stage: "spec", result: r, head: await holdWork(deps, claim, "spec") };
  // Spec 200 AC-3: a correction names a landed spec and opens no PR.
  if (r.verdict === "correction") {
    const readMain = buildSelectContext(deps.repoDir, deps.cfg, new Set(), deps.cfg.app.bot_login).readSpec;
    const bad = await correctionCheck(state, issueBody, r.spec_path ?? "", readMain, () => deps.gh.openPullRequestsFrom(`spec-${claim.issue}`));
    if (bad) return failed(bad);
    await enterCorrectionTrack({ setIssueBody: (n, b) => deps.gh.setIssueBody(n, b), log: deps.log }, state, issueBody, r.spec_path!);
    await dropStaleRemoteBranch(deps, claim, `spec-${claim.issue}`);
    return { type: "stage_ok", stage: "spec", result: r };
  }
  // D5: the spec-result schema already refused a spec_path outside specs/ (the run failed as "result: invalid").
  const specPath = r.spec_path!;
  const issueSpec = specPathFromIssueBody(issueBody);
  const moved = issueSpec !== null && issueSpec !== specPath;
  const pr = r.pr_number === undefined || r.head_sha === undefined ? null : await prBound(deps, claim, { prNumber: r.pr_number, branch: `spec-${claim.issue}` }, r.head_sha);
  if (!pr) {
    if (r.pr_number !== undefined) await dropStrayPr(deps, claim, r.pr_number);
    return failed("result: pr mismatch");
  }
  const bodyFailure = prBodyFailures("spec", claim.issue, pr.body)[0];
  if (bodyFailure) return failed(bodyFailure.reason);
  if (issueSpec === null) {
    const number = Number(/^specs\/(\d{3})-/.exec(specPath)?.[1]);
    if (number !== state.reserved.spec) return failed(`result: spec number ${fmtSpec(number)} is not the reserved ${state.reserved.spec === null ? "(none)" : fmtSpec(state.reserved.spec)}`);
  }
  // Spec 071 AC-3: a revised result may move the spec; the line is rewritten after the other checks.
  const held = moved ? await specMoveReason(deps, claim, issueSpec, specPath, r.pr_number) : await heldNumberReason(deps, claim, issueSpec === null ? ["spec", "adr"] : ["adr"], r.pr_number);
  if (held) return failed(held);
  if (answerToRecord(state) && !(await carriesMarks(claim.worktree, state.recordIds, start))) return failed("result: answer not marked");
  const scope = await specTrackScope(deps, claim, await ownChangedFiles(claim.worktree, claim.state), specPath);
  if (moved) await moveSpecLine(deps, claim, issueBody, issueSpec, specPath);
  if (issueSpec === null) {
    await deps.gh.setIssueBody(claim.issue, `${issueBody}\n\nSpec: ${specPath}`);
    // The issue body and the open PR hold the number now.
    state.reserved = { ...state.reserved, spec: null };
  }
  return { type: "stage_ok", stage: "spec", result: r, scope };
}

/** Spec 393 AC-3: the six checks on a claim, in order, after one fetch of origin; a failure is a failed run of the claiming stage with its reason. */
async function noChangeEvent(deps: DriverDeps, claim: Claim, by: "spec" | "plan", noChange: NoChangeClaim, whole?: SpecResult): Promise<ChainEvent> {
  const issue = await fetchIssue(deps, claim.issue);
  await deps.fetchOrigin();
  const bad = await noChangeCheck(claim.state, noChange, issue, {
    fileOnMain: async (path) => (await gitOut(claim.worktree, "cat-file", "-t", `origin/main:${path}`).catch(() => "")).trim() === "blob",
    openPrsFrom: (branch) => deps.gh.openPullRequestsFrom(branch),
    mergedIntoMain: async (n) => {
      const pr = await deps.gh.pullRequest(n).catch(() => null);
      return pr !== null && pr.merged && pr.base_ref === "main";
    },
  });
  if (bad) return { type: "stage_failed", stage: by, reason: bad };
  const head = await holdWork(deps, claim, by);
  return { type: "stage_ok", stage: by, result: (whole ?? { verdict: "no_change", no_change: noChange }) as never, head };
}

/** Spec 029 AC-2: the checks on a design stage result, in order, then the design PR's scope. */
async function designEvent(deps: DriverDeps, claim: Claim, issueBody: string, specText: string, r: DesignResult): Promise<ChainEvent> {
  const failed = (reason: string): ChainEvent => ({ type: "stage_failed", stage: "design", reason });
  if (r.verdict === "question") return { type: "stage_ok", stage: "design", result: r, head: await holdWork(deps, claim, "design") };
  const specPath = specPathFromIssueBody(issueBody);
  if (specPath === null || r.spec_path !== specPath) return failed("result: invalid: spec_path differs from the issue's Spec: line");
  const screens = r.screens ?? [];
  for (const name of parseSpec(specText).uiScreens) {
    const screen = screens.find((s) => s.name === name);
    if (!screen || screen.stories.length === 0) return failed(`result: invalid: screen ${name} has no story`);
  }
  for (const s of screens) {
    if (s.stories.length === 0) return failed(`result: invalid: screen ${s.name} has no story`);
    if (s.renders.length < 3) return failed(`result: invalid: screen ${s.name} has ${s.renders.length} renders, needs three`);
  }
  const pr = r.pr_number === undefined || r.head_sha === undefined ? null : await prBound(deps, claim, { prNumber: r.pr_number, branch: `design-${claim.issue}` }, r.head_sha);
  if (!pr) {
    if (r.pr_number !== undefined) await dropStrayPr(deps, claim, r.pr_number);
    return failed("result: pr mismatch");
  }
  const bodyFailure = prBodyFailures("design", claim.issue, pr.body)[0];
  if (bodyFailure) return failed(bodyFailure.reason);
  const scope = designScopeGate(await ownChangedFiles(claim.worktree, claim.state), specPath);
  return { type: "stage_ok", stage: "design", result: r, scope };
}

/** Spec 060 AC-1: the required checks failed on origin/main's head; a read that fails is logged and blocks nothing. */
async function mainChecks(deps: DriverDeps, issue: number): Promise<{ sha: string; failed: string[]; pending: string[]; stale: string[] }> {
  // Spec 558 AC-5: the private main's own runs are cancelled; the private lane reads the checks of the public commit it was last set to.
  // Never the private main's: with no recorded public commit the result is unknown, and blocks nothing.
  const pub = deps.lane === "private" ? deps.publicMainChecks : undefined;
  let recorded: string | null = null;
  if (deps.lane === "private") {
    recorded = pub ? await pub.sha().catch((e: Error) => { deps.log({ kind: "main-checks-unknown", issue, error: e.message }); return null; }) : null;
    if (!recorded) {
      deps.log({ kind: "main-checks-unknown", issue, error: pub ? "lane.json records no public commit pushed to the private main" : "the private lane has no reader of the public head's checks" });
      return { sha: "", failed: [], pending: [], stale: [] };
    }
  }
  const sha = recorded ?? await originMain(deps);
  try {
    const summary = await (pub ? pub.gh : deps.gh).checks(sha, deps.cfg.required_checks);
    await recordChecks(deps.paths, deps.now(), { sha }, summary);
    const failed = summary.failed.map((f) => f.name);
    // Spec 398 AC-1: which required checks have a run in progress on main's head, and which have a result there older than a day.
    const names = deps.cfg.required_checks.length ? deps.cfg.required_checks : [...new Set(summary.runs.map((r) => r.name))];
    const pending: string[] = [];
    const stale: string[] = [];
    const nowMs = deps.now().getTime();
    for (const n of names) {
      const runs = summary.runs.filter((r) => r.name === n);
      if (runs.length === 0) continue;
      if (runs.some((r) => r.status !== "completed")) { pending.push(n); continue; }
      if (failed.includes(n)) continue;
      const times = runs.map((r) => Date.parse(r.completed_at ?? "")).filter((t) => !Number.isNaN(t));
      if (times.length > 0 && nowMs - Math.max(...times) > MAIN_CHECK_STALE_S * 1000) stale.push(n);
    }
    return { sha, failed, pending, stale };
  } catch (e) {
    deps.log({ kind: "main-checks-unknown", issue, error: (e as Error).message });
    return { sha, failed: [], pending: [], stale: [] };
  }
}

/** Spec 404 AC-1, spec 424 AC-1: whether main's result may be compared with this issue's failure (false: the label, or labels that cannot be read; both are logged). */
async function mainComparable(deps: DriverDeps, claim: Claim): Promise<boolean> {
  let labels: string[];
  try {
    labels = await deps.gh.issueLabels(claim.issue);
  } catch (e) {
    deps.log({ kind: "issue-labels-unknown", issue: claim.issue, error: (e as Error).message });
    return false;
  }
  if (labels.includes(deps.cfg.labels.stops_pipeline)) {
    deps.log({ kind: "main-comparison-skipped", issue: claim.issue, reason: "stops-pipeline" });
    return false;
  }
  return true;
}

async function verifyEvent(deps: DriverDeps, claim: Claim): Promise<ChainEvent> {
  const pr = claim.state.pr;
  if (!pr) throw new Error(`verify without a PR (issue ${claim.issue})`);
  const fw = deps.cfg.firmware;
  // R1: judge sensitivity on the pushed head (after head_moved the local copy is stale). Spec 352 AC-5: a head the sync
  // finds moved is bound before any check is read.
  await syncWorktree(deps, claim);
  const moved = await toBoundHead(deps, claim);
  if (moved) return { type: "head_moved", head_sha: moved };
  // Spec 070 AC-2: the HIL check is the board gate's to judge, never one of the generic checks.
  const summary = await deps.gh.checks(pr.head_sha, deps.cfg.required_checks, fw?.hil_check);
  await recordChecks(deps.paths, deps.now(), { sha: pr.head_sha, pr: pr.number }, summary);
  const files = await ownChangedFiles(claim.worktree, claim.state);
  // Spec 473 AC-4: a stacked claim whose own paths were never judged has its scope judged here, before any check is counted.
  const stackedUnjudged = isStacked(claim.state) && claim.state.stack!.judged_paths === null;
  if (claim.state.mainUpdateScope === pr.head_sha || stackedUnjudged) {
    const issue = await fetchIssue(deps, claim.issue);
    const specPath = specPathFromIssueBody(issue.body);
    let scope: ScopeResult = { ok: true };
    if (claim.state.track === "spec") scope = await specTrackScope(deps, claim, files, specPath);
    else if (claim.state.track === "design") scope = designScopeGate(files, specPath ?? "");
    else if (claim.state.plan) {
      const newAdrs = (await addedDecisionFiles(claim.worktree, claim.state)).filter((f) => f.endsWith(".md"));
      const extra = [...newAdrs, ...(await verifiedDecisionFiles(deps, claim.issue, claim.worktree, issue.body, claim.state))];
      scope = scopeGate(files, claim.state.plan, parseSpec(specOnMain(deps.repoDir, specPath)), readSensitiveGlobs(deps.agentsDir), extra);
    }
    if (!scope.ok) return { type: "verify_scope_failed", scope };
    claim.state.mainUpdateScope = null;
    if (stackedUnjudged) claim.state.stack = { ...claim.state.stack!, judged_paths: [...new Set(files)].sort() };
  }
  const sensitive = isSensitive(files, readSensitiveGlobs(deps.agentsDir)).length > 0;
  const gate = fw ? await boardGate({ patchStart: stackedBase(claim.state), cfg: fw, paths: deps.paths, gh: deps.gh, now: deps.now, worktree: claim.worktree, issue: claim.issue, pr, files, mainSha: () => originMain(deps), rigReruns: deps.cfg.bounds.rig_reruns, judged: claim.state.hilJudged ?? null, track: claim.state.track }) : null;
  if (gate && "behind" in gate) {
    deps.log({ kind: "hil-workflow-behind", issue: claim.issue, pr: pr.number, path: gate.path, main_sha: gate.main_sha });
    return { type: "checks", status: "pending", sensitive, at: deps.now().toISOString(), firmwareBehind: { path: gate.path, main_sha: gate.main_sha } };
  }
  if (gate && "block" in gate) return { type: "checks", status: "pending", sensitive, at: deps.now().toISOString(), firmware: gate };
  // Spec 276 AC-8, spec 361: a result that says nothing of the diff is re-run by the chain itself; verify then waits for it,
  // and no fix stage starts.
  let refused = "";
  if (gate && "hil" in gate && gate.hil === "pending" && gate.rerunError !== undefined) {
    deps.log({ kind: "hil-rerun-error", issue: claim.issue, pr: pr.number, error: gate.rerunError });
    refused = ` (${gate.rerunError})`;
  }
  if (gate && "hil" in gate && gate.hil === "pending" && gate.rerun !== undefined) {
    const { run_id } = gate.rerun;
    const error = await askRerun(deps, claim, pr.head_sha, gate.rerun, gate.cause);
    // Spec 361 AC-3: the six-hour bound prints the pending list, so it names the refusal.
    if (error !== null) refused = ` (its last result needs a re-run of workflow run ${run_id}, which was refused: ${error.split("\n")[0]})`;
  }
  // Spec 424 AC-5: the checks that completed and passed, so a still-running check is never taken for a passed one.
  const passed = summary.runs.filter((r) => r.status === "completed" && r.conclusion === "success").map((r) => r.name);
  if (summary.status !== "failed" && gate?.hil === "failed") {
    const hilFailed = { type: "checks" as const, status: "failed" as const, log: `${fw!.hil_check}\n${gate.log}`, ...(gate.lead ? { lead: gate.lead } : {}), sensitive, at: deps.now().toISOString(), failed: [fw!.hil_check], step: gate.tests, hilRun: gate.id, passed };
    if (claim.state.track !== "issue") return hilFailed;
    // Spec 424 AC-1: the PR's failed tests, and main's latest applicable HIL result unless the label or an unreadable label exempts the issue.
    const withTests = { ...hilFailed, hilTests: gate.testNames ?? [] };
    if (!(await mainComparable(deps, claim))) return withTests;
    try {
      const mh = await readMainHil(deps.gh, fw!);
      return mh ? { ...withTests, mainHil: { ...mh, mainSha: await originMain(deps) } } : withTests;
    } catch (e) {
      deps.log({ kind: "main-hil-unknown", issue: claim.issue, error: (e as Error).message });
      return withTests;
    }
  }
  if (summary.status === "failed") {
    const first = summary.failed[0];
    // Spec 244 AC-13: a gate job's own log only names the jobs that failed, so the log and the failed step are read from
    // the first failed job of the same workflow run (no new request: the runs are in the summary). `failed` and `failedId`
    // stay the required check's, so the one re-run re-runs the failed jobs of that workflow run.
    const runId = workflowRunId(summary.runs.find((r) => r.id === first.id)?.details_url ?? null);
    const required = deps.cfg.required_checks;
    const culprit = runId === null ? undefined : summary.runs.find((r) =>
      r.id !== first.id && !required.includes(r.name) && r.name !== fw?.hil_check &&
      workflowRunId(r.details_url) === runId && ["failure", "cancelled", "timed_out"].includes(r.conclusion ?? ""));
    const readId = culprit?.id ?? first.id;
    const log = await deps.gh.jobLogExcerpt(readId).catch(() => `(no log for ${culprit?.name ?? first.name})`);
    // Spec 229 AC-1: a failed read of the job never fails verify.
    const step = await deps.gh.failedStep(readId).catch((e: Error) => { deps.log({ kind: "failed-step-unknown", issue: claim.issue, id: readId, error: e.message }); return null; });
    const failed = { type: "checks" as const, status: "failed" as const, log: culprit ? `${first.name}\njob ${culprit.name} failed\n${log}` : `${first.name}\n${log}`, sensitive, at: deps.now().toISOString(), failedId: first.id, failed: summary.failed.map((f) => f.name), step, passed };
    // Spec 404 AC-1: the chain of an issue labelled stops-pipeline is never compared with main; unknown labels never block.
    if (claim.state.track === "issue" && !(await mainComparable(deps, claim))) return failed;
    return { ...failed, main: await mainChecks(deps, claim.issue) };
  }
  if (summary.status === "pending" || gate?.hil === "pending") {
    const required = deps.cfg.required_checks;
    const pending = required.length
      ? required.filter((n) => summary.runs.find((r) => r.name === n)?.status !== "completed")
      : summary.runs.filter((r) => r.status !== "completed" && r.name !== fw?.hil_check).map((r) => r.name);
    if (gate?.hil === "pending") pending.push(`${fw!.hil_check}${refused}`);
    // Spec 097 AC-1: a required check with no run may be a PR GitHub runs no workflow on, one that conflicts with main.
    // Only then is the PR read; `mergeable: null` (still computing) is not a conflict.
    const noRun = required.length ? required.some((n) => !summary.runs.some((r) => r.name === n)) : summary.runs.length === 0;
    const prRead = noRun ? await deps.gh.pullRequest(pr.number) : null;
    const conflicts = prRead?.mergeable === false;
    // Spec 387 AC-2: the one read also tells whether the PR is a draft; a draft is made ready before the wait or the rebase.
    if (prRead) {
      const notReady = await repairDraft(deps, claim, prRead);
      if (notReady) return notReady;
    }
    if (conflicts) deps.log({ kind: "verify-not-mergeable", issue: claim.issue, pr: pr.number, sha: pr.head_sha });
    // Spec 100 AC-7: the downtime inside the pending window, so the six-hour bound counts running time only.
    // Spec 505 AC-4: the judgement check's reading, so a suspend before it is in the downtime log first.
    const checked = await deps.host?.wakeCheck();
    const at = checked == null ? deps.now() : new Date(checked);
    const since = claim.state.pendingSince;
    const downtime_ms = since ? deps.host?.downtimeMs(since, at.getTime()) ?? 0 : 0;
    const began = claim.state.refusal?.since;
    const refusal_downtime_ms = began ? deps.host?.downtimeMs(began, at.getTime()) ?? 0 : undefined;
    return { type: "checks", status: "pending", sensitive, at: at.toISOString(), pending, downtime_ms, refusal_downtime_ms, ...(conflicts ? { conflicts } : {}) };
  }
  // Spec 387 AC-2: a draft PR is made ready here, before a review or a merge is chosen.
  const notReady = await repairDraft(deps, claim, await deps.gh.pullRequest(pr.number));
  if (notReady) return notReady;
  const green = { type: "checks" as const, status: "green" as const, sensitive, at: deps.now().toISOString() };
  // Spec 406: a board request or an open board wait is handled before the review.
  return (await boardEvent(deps, claim, green)) ?? green;
}

const READY_OP = "markPullRequestReadyForReview";

/**
 * Spec 387 AC-2, AC-3: marks the claim's own PR ready for review when `info` (just read) says it is an open draft with
 * the expected base and head branch. Null when it is ready (or needs nothing); the readiness failure event otherwise.
 * Never looks at another PR.
 */
async function repairDraft(deps: DriverDeps, claim: Claim, info: PullRequestInfo): Promise<ChainEvent | null> {
  const bound = claim.state.pr;
  if (!bound || info.number !== bound.number || info.merged || info.state !== "open" || !info.draft) return null;
  if (info.base_ref !== "main" || info.head_ref !== branchOf(claim.state)) return null;
  const result = await deps.gh.markPullRequestReady(info.node_id);
  deps.log({ kind: "pr-ready-for-review", issue: claim.issue, pr: info.number, operation: READY_OP, outcome: result.ready ? "ready" : "failed", ...(result.ready ? {} : { failure: result.failure }) });
  return result.ready ? null : readinessFailed(deps, info.number, READY_OP, result.failure);
}

function readinessFailed(deps: DriverDeps, pr: number, operation: string, failure: string): ChainEvent {
  return { type: "readiness_failed", repository: deps.cfg.repo, pr, operation, failure };
}

/** Spec 387 AC-6: whether the event store already holds a draft-message `merge.refused` event for this PR. Reads recorded evidence only. */
function draftRefusalRecorded(deps: DriverDeps, issue: number, pr: number): boolean {
  const db = openIndex(deps.paths, { readOnly: true });
  try {
    const rows = db.prepare("SELECT payload FROM events WHERE kind = 'merge.refused' AND issue = ?").all(issue) as { payload: string }[];
    return rows.some((r) => {
      const p = JSON.parse(r.payload) as { pr?: number; message?: string | null };
      return p.pr === pr && isDraftRefusal(p.message);
    });
  } finally {
    db.close();
  }
}

/** AC-4: after a spec PR merges, spec-present (with the parent checks) and the UI-design gate run again on origin/main. */
async function specGateOnMain(deps: DriverDeps, claim: Claim, split: string | null = null): Promise<NonNullable<Extract<ChainEvent, { type: "merge_result" }>["specGate"]>> {
  await deps.fetchOrigin();
  const { title, body } = await fetchIssue(deps, claim.issue);
  const issue: IssueData = { number: claim.issue, title, author: "", body, labels: [], labelEvents: [], createdAt: "" };
  const ctx = buildSelectContext(deps.repoDir, deps.cfg, new Set(), deps.cfg.app.bot_login);
  const path = specPathFromIssueBody(body);
  const text = path ? ctx.readSpec(path) : null;
  const present = specPresentGate(issue, text, ctx.readSpec);
  if (!present.ok) {
    // Spec 031 AC-9: tell the machine whether the stage split the work (a README.md pointer and a design with at least two children).
    const dir = path ? path.replace(/\/[^/]*$/, "") : "";
    const specDirReadme = !!path && ctx.readSpec(`${dir}/README.md`) !== null;
    const design = split;
    return { ok: false, gate: "spec-present", reason: present.reason, specDirReadme, designTouched: design !== null, ...(design ? { design } : {}) };
  }
  const ui = uiDesignGate(parseSpec(text ?? ""), ctx.listDesign(path ?? ""));
  if (!ui.ok) return { ok: false, gate: "ui-design", reason: ui.reason };
  return { ok: true };
}

/** The issue's class and work class for its merge record, from its labels and body (spec 006 AC-9; spec 253 AC-4 for spec and design merges). */
export async function issueMergeClass(deps: Pick<DriverDeps, "gh" | "cfg" | "repoDir">, issue: number) {
  const labels = await deps.gh.issueLabels(issue);
  const cls = classOf({ number: issue, title: "", author: "", body: "", labels, labelEvents: [], createdAt: "" }, deps.cfg.labels);
  const body = (await fetchIssue(deps as DriverDeps, issue)).body;
  const ctx = buildSelectContext(deps.repoDir,deps.cfg,new Set(),deps.cfg.app.bot_login);
  const work = classifyWork({number:issue,title:'',author:'',body,labels,labelEvents:[],createdAt:''},ctx.readSpec);
  return { cls, work, body };
}
const mergeClass = (deps: DriverDeps, claim: Claim) => issueMergeClass(deps, claim.issue);

async function recordRefusal(deps: DriverDeps, claim: Claim, info: PullRequestInfo, message: string | null): Promise<string> {
  const pr = claim.state.pr!;
  await deps.fetchOrigin();
  const main_sha = await originMain(deps);
  await record(deps.paths, "merge.refused", deps.now(), {
    pr: pr.number, head_sha: pr.head_sha, main_sha, mergeable: info.mergeable, mergeable_state: info.mergeable_state,
    message, source: message === null ? "precheck" : "merge_api",
  }, { issue: claim.issue });
  return main_sha;
}

/** Spec 352 AC-6: records a refused merge, with a fresh origin/main, before the recovery runs. `message` is null without a PUT. */
async function refused(deps: DriverDeps, claim: Claim, info: PullRequestInfo, message: string | null): Promise<ChainEvent> {
  const main_sha = await recordRefusal(deps, claim, info, message);
  return { type: "merge_result", status: "not_mergeable", detail: message ?? info.mergeable_state, main_sha, mergeable_state: info.mergeable_state };
}

/**
 * Spec 352 AC-2, AC-3: the step of a refused merge, taken before any ordinary verify: the rebase, or one poll of the wait.
 * Null when the next poll is not yet due.
 */
async function refusalEvent(deps: DriverDeps, claim: Claim, refusal: Refusal): Promise<ChainEvent | null> {
  if (refusal.phase === "recovering") {
    const r = await rebasePush(deps, claim);
    if ("moved_head" in r) return { type: "head_moved", head_sha: r.moved_head };
    return "conflict" in r ? { type: "rebase_conflict", detail: r.conflict } : { type: "refusal_rebased", ...r, at: deps.now().toISOString() };
  }
  // Spec 505 AC-5: the judgement check's reading; the due poll's downtime is read before any further await.
  const checked = await deps.host?.wakeCheck();
  const at = checked == null ? deps.now() : new Date(checked);
  if (refusal.next_poll_at && new Date(refusal.next_poll_at) > at) return null;
  const downtime_ms = refusal.since ? deps.host?.downtimeMs(refusal.since, at.getTime()) ?? 0 : 0;
  const info = await deps.gh.pullRequest(refusal.pr);
  await deps.fetchOrigin();
  return {
    type: "refusal_poll", head_sha: info.head_sha, main_sha: await originMain(deps), mergeable_state: info.mergeable_state, merged: info.merged,
    at: at.toISOString(), downtime_ms,
  };
}

/**
 * Spec 387 AC-4: the step of a claim resumed inside a spec-352 refusal episode whose reason is the draft message. Null when
 * the PR is merged (the episode's own handling then applies); otherwise a moved head, the readiness failure, or the
 * cleared episode. No rebase, no poll, no use of `next_poll_at` or the ceiling.
 */
async function draftEpisodeEvent(deps: DriverDeps, claim: Claim, refusal: Refusal): Promise<ChainEvent | null> {
  const info = await deps.gh.pullRequest(refusal.pr);
  if (info.merged) return null;
  if (info.head_sha !== refusal.head_sha) return { type: "head_moved", head_sha: info.head_sha };
  const notReady = await repairDraft(deps, claim, info);
  return notReady ?? { type: "draft_cleared" };
}

/** Spec 439 AC-2: the other claims on disk. A file that disappears between the listing and the read is skipped. */
async function otherClaims(deps: DriverDeps, issue: number): Promise<Claim[]> {
  const names = (await readdir(deps.paths.claims)).filter((n) => /^\d+\.json$/.test(n));
  const out: Claim[] = [];
  for (const n of names) {
    const i = Number.parseInt(n, 10);
    if (i === issue) continue;
    const c = await readClaim(deps.paths, i).catch((e: NodeJS.ErrnoException) => { if (e.code === "ENOENT") return null; throw e; });
    if (c) out.push(c);
  }
  return out;
}
const downtimeOf = (deps: DriverDeps) => (from: string, to: number) => deps.host?.downtimeMs(from, to) ?? 0;

/** Spec 439 AC-2, AC-3: each wait is logged once for each holder head a process sees the chain wait behind. */
const orderWaitLogged = new Set<string>();
function logOrderWait(deps: DriverDeps, claim: Claim, result: "hold-wait" | "queue-wait", behind: Claim): void {
  const behindHead = behind.state.pr?.head_sha ?? "";
  const key = `${deps.paths.claims}|${claim.issue}|${behindHead}`;
  if (orderWaitLogged.has(key)) return;
  orderWaitLogged.add(key);
  deps.log({ kind: "merge-order", issue: claim.issue, pr: claim.state.pr!.number, head: claim.state.pr!.head_sha, result, behind: behind.issue, behind_pr: behind.state.pr?.number ?? null, behind_head: behindHead });
}
const ORDER_WAIT = Symbol("order-wait");

/** Spec 486 AC-2: an attempt that failed is not made again in this process for the same `before`, B and M. */
const stackAttempted = new Set<string>();

/**
 * Spec 486 AC-1 to AC-3: stacks `claim` on the last member of the train when every condition holds; the event, with the
 * worktree on H, or null (the claim waits, the worktree on `before`). Inside the merge exclusion.
 */
async function tryStack(deps: DriverDeps, claim: Claim, others: Claim[]): Promise<ChainEvent | null> {
  const last = mayStack([...others, claim], claim, deps.now(), wasStackedOnHead(claim.state), downtimeOf(deps));
  if (!last) return null;
  const pr = claim.state.pr!;
  const basePr = last.state.pr!;
  const wt = claim.worktree;
  const branch = branchOf(claim.state);
  const aheadBranch = branchOf(last.state);
  await deps.fetchOrigin();
  // Production fetchOrigin fetches main only: the two branches are refreshed here.
  // A branch that origin does not have (deleted, never pushed) is a head that is not B: the claim waits.
  try { await gitOut(wt, "fetch", "origin", `+refs/heads/${branch}:refs/remotes/origin/${branch}`, `+refs/heads/${aheadBranch}:refs/remotes/origin/${aheadBranch}`); } catch { return null; }
  const M = await originMain(deps);
  const B = basePr.head_sha;
  if (!(await refExists(wt, `origin/${aheadBranch}`)) || (await gitOut(wt, "rev-parse", `origin/${aheadBranch}`)).trim() !== B) return null;
  if (!(await mainWithinBase(wt, M, B))) return null;
  const key = `${deps.paths.claims}|${claim.issue}|${pr.head_sha}|${B}|${M}`;
  if (stackAttempted.has(key)) return null;
  await syncWorktree(deps, claim);
  const moved = await toBoundHead(deps, claim);
  if (moved) return { type: "head_moved", head_sha: moved };
  const notStacked = async (reason: "conflict" | "prediction"): Promise<null> => {
    await gitOut(wt, "reset", "-q", "--hard", pr.head_sha);
    stackAttempted.add(key);
    deps.log({ kind: "merge-stack", issue: claim.issue, pr: pr.number, head: pr.head_sha, base: B, base_pr: basePr.number, result: "not-stacked", reason });
    return null;
  };
  const merged = await mergeNoResolve(wt, B, botIdentity(deps));
  if (!merged.ok) return notStacked("conflict");
  const H = await worktreeHead(wt);
  if (!(await predictSquash(wt, B, M, H))) return notStacked("prediction");
  const A = await mergeBase(wt, pr.head_sha, B);
  const patch_unchanged = await patchUnchanged(wt, A, pr.head_sha, B, H, false);
  return { type: "stacked", before: pr.head_sha, after: H, base: B, base_pr: basePr.number, base_issue: last.issue, main_sha: M, patch_unchanged,
    at: deps.now().toISOString(), review_record: claim.review_record ?? null, security_review_record: claim.security_review_record ?? null };
}

/**
 * Spec 486 AC-6, AC-7: the test before a stacked claim's merge request. Null: it holds and the request may be sent. Otherwise
 * the stack is undone with reason `test` and the undone claim is returned.
 */
async function stackedMergeTest(deps: DriverDeps, claim: Claim): Promise<Claim | null> {
  const pr = claim.state.pr!;
  await deps.fetchOrigin();
  const main_sha = await originMain(deps);
  const failed = await stackTest(claim.worktree, main_sha, claim.state.stack!);
  if (!failed) {
    deps.log({ kind: "merge-freshness", issue: claim.issue, pr: pr.number, head: pr.head_sha, main_sha, result: "stacked" });
    return null;
  }
  deps.log({ kind: "merge-freshness", issue: claim.issue, pr: pr.number, head: pr.head_sha, main_sha, result: "stack-broken", failed });
  return undoStack(deps, claim, "test", { locked: true });
}

/** Spec 486 AC-8: the tree GitHub's merge commit holds is compared with the tree of H; nothing here stops the merge's record. */
async function landedStack(deps: DriverDeps, claim: Claim, info: PullRequestInfo): Promise<void> {
  const s = claim.state.stack!;
  const pr = claim.state.pr!;
  let landed: "same" | "differs" | "unread" = "unread";
  // `info` may be the read made before the merge request, when GitHub's `merge_commit_sha` is the test merge commit of an open
  // pull request: the pull request is read again, and only a read that reports it merged gives the landed commit.
  let commit: string | null = null;
  let trees: [string, string] | null = null;
  try {
    const after = await deps.gh.pullRequest(pr.number);
    commit = after.merged ? (after.merge_commit_sha ?? null) : null;
    if (commit) {
      await deps.fetchOrigin();
      if (!(await refExists(claim.worktree, commit))) await gitOut(claim.worktree, "fetch", "origin", commit);
      const landedTree = (await gitOut(claim.worktree, "rev-parse", `${commit}^{tree}`)).trim();
      const ownTree = (await gitOut(claim.worktree, "rev-parse", `${s.head}^{tree}`)).trim();
      trees = [landedTree, ownTree];
      landed = landedTree === ownTree ? "same" : "differs";
    }
  } catch { landed = "unread"; }
  try {
    deps.log({ kind: "merge-stack", issue: claim.issue, pr: pr.number, head: s.head, before: s.before, base: s.base, base_pr: s.base_pr, since: s.since, result: "merged", landed });
    if (landed === "differs" && trees && commit) {
      await appendFindings(deps.paths, { issue: claim.issue, stage: "merge", run_id: `merge-${pr.number}`, timestamp: deps.now().toISOString(), ...(claim.state.privateLane ? { lane: "private" as const } : {}) }, [{
        what: `PR #${pr.number} merged a tree other than the stacked head that was checked and reviewed`,
        where: `PR #${pr.number}, head ${s.head}, merge commit ${commit}`,
        evidence: `the tree of merge commit ${commit} is ${trees[0]}; the tree of the stacked head ${s.head} is ${trees[1]}`,
        noticed_how: "scheduler comparison of the landed tree after a stacked merge (spec 486 AC-8)",
      }]);
    }
    await recordStackEnd(deps, claim.issue, s, "merged");
  } catch { /* the merge is recorded in every case */ }
}

/** Spec 486 AC-11: one `merge.stack` event at every end of a stack. */
async function recordStackEnd(deps: DriverDeps, issue: number, s: Stack, ended_by: "merged" | StackUndoReason): Promise<void> {
  await record(deps.paths, "merge.stack", deps.now(), { pr: s.pr, before: s.before, head: s.head, base: s.base, base_pr: s.base_pr, since: s.since, ended_by }, { issue });
}

/**
 * Spec 486 AC-1 to AC-5: at a request site while another claim holds. Null: the claim waits. A stacked claim never stacks again.
 * `STACKED_WAIT` is not used: the caller reads the result.
 */
async function waitOrStack(deps: DriverDeps, claim: Claim, others: Claim[], holder: Claim): Promise<ChainEvent | null> {
  if (isStacked(claim.state)) { logOrderWait(deps, claim, "hold-wait", holder); return null; }
  const ev = await tryStack(deps, claim, others);
  if (!ev) logOrderWait(deps, claim, "hold-wait", holder);
  return ev;
}

/** Called immediately before each PUT, while holding the process-wide merge exclusion. */
async function ensureMergeFreshness(deps: DriverDeps, claim: Claim, others: Claim[]): Promise<ChainEvent | typeof ORDER_WAIT | { undone: Claim } | null> {
  const pr = claim.state.pr!;
  // Spec 486 AC-5, AC-6: a stacked claim makes the tree test; it makes no containment comparison, skip or update from main.
  if (isStacked(claim.state)) {
    const undone = await stackedMergeTest(deps, claim);
    return undone ? { undone } : null;
  }
  await deps.fetchOrigin();
  const main_sha = await originMain(deps);
  const log = (result: "fresh" | "docs_only" | "updated" | "conflict") => deps.log({ kind: "merge-freshness", issue: claim.issue, pr: pr.number, head: pr.head_sha, main_sha, result });
  if (await containsMain(claim.worktree, pr.head_sha, main_sha)) { log("fresh"); return null; }
  const base = await mergeBase(claim.worktree, pr.head_sha, main_sha);
  if (await docsOnlyCanSkip(claim.worktree, base, pr.head_sha, main_sha, stackedBase(claim.state))) { log("docs_only"); return null; }
  // Spec 439 AC-3: the update runs only if this chain holds the next merge or no claim is ahead of it.
  const now = deps.now();
  const holds = ownHoldInForce(claim, now, downtimeOf(deps));
  if (!holds) {
    const ahead = firstAhead(others, claim, now);
    if (ahead) { logOrderWait(deps, claim, "queue-wait", ahead); return ORDER_WAIT; }
  }
  // Production fetchOrigin fetches main only. Explicitly refresh the PR ref before synchronization.
  const branch = branchOf(claim.state);
  await gitOut(claim.worktree, "fetch", "origin", `+refs/heads/${branch}:refs/remotes/origin/${branch}`);
  await syncWorktree(deps, claim);
  const moved = await toBoundHead(deps, claim);
  if (moved) return { type: "head_moved", head_sha: moved };
  const merged = await mergeMain(claim.worktree, main_sha, botIdentity(deps));
  if (!merged.ok) { log("conflict"); return { type: "rebase_conflict", detail: merged.conflict }; }
  const after = await worktreeHead(claim.worktree);
  const patch_unchanged = await patchUnchanged(claim.worktree, base, pr.head_sha, main_sha, after, !!merged.resolved?.length);
  // No force or lease. A rejected push leaves the bound claim alone; the next read detects movement.
  await gitOut(claim.worktree, "push", "origin", `HEAD:refs/heads/${branch}`);
  const payload = { pr: pr.number, before: pr.head_sha, after, base, main_sha, patch_unchanged };
  const pushedAt = deps.now();
  await record(deps.paths, "merge.main_update", pushedAt, payload, { issue: claim.issue });
  log("updated");
  return { type: "main_update", before: pr.head_sha, after, base, main_sha, patch_unchanged, at: pushedAt.toISOString(), ...(holds ? { holdSince: claim.state.mergeHold!.since } : {}) };
}

/** Null: the chain waits at `merge` (spec 439 AC-2, AC-3); no request was sent and the machine gets no event. */
async function mergeEventExclusive(deps: DriverDeps, claim: Claim): Promise<ChainEvent | null | { undone: Claim }> {
  const pr = claim.state.pr;
  if (!pr) throw new Error(`merge without a PR (issue ${claim.issue})`);
  // Spec 558 AC-14: the private chain's implementation pull request is approved and left for the landing; nothing is merged.
  if (claim.state.privateLane && claim.state.track === "issue") {
    if (claim.state.awaiting_landing?.head_sha !== pr.head_sha) {
      const info = await deps.gh.pullRequest(pr.number);
      if (info.head_sha !== pr.head_sha) return { type: "head_moved", head_sha: info.head_sha };
      const tree = (await gitOut(claim.worktree, "rev-parse", `${pr.head_sha}^{tree}`).catch(() => "")).trim();
      claim.state = { ...claim.state, awaiting_landing: { pr: pr.number, head_sha: pr.head_sha, tree } };
      deps.log({ kind: "private-fix-approved", advisory: claim.state.advisoryId ?? null, head_sha: pr.head_sha });
    }
    return null;
  }
  let info = await deps.gh.pullRequest(pr.number);
  // Already merged (a crash between the merge PUT and writeClaim): record it and finish without merging again.
  if (!info.merged) {
    // C2: merge only the commit that verify and review ran on; a moved head goes back to verify.
    if (info.head_sha !== pr.head_sha) return { type: "head_moved", head_sha: info.head_sha };
    // Spec 387 AC-3: at most one readiness repair, and one merge request after it, in this invocation.
    const repaired = { done: false };
    // After a repair the PR is read afresh: merged, moved or still draft are told apart before any request (AC-4).
    const afterRepair = async (): Promise<ChainEvent | null> => {
      repaired.done = true;
      info = await deps.gh.pullRequest(pr.number);
      if (info.merged) return null;
      if (info.head_sha !== pr.head_sha) return { type: "head_moved", head_sha: info.head_sha };
      if (info.draft) return readinessFailed(deps, pr.number, READY_OP, "the pull request is still a draft after it was marked ready");
      return null;
    };
    if (info.draft) {
      const notReady = await repairDraft(deps, claim, info);
      if (notReady) return notReady;
      const stop = await afterRepair();
      if (stop) return stop;
    }
    if (!info.merged) {
      if (info.mergeable === false) return refused(deps, claim, info, null);
      // Spec 439 AC-2, AC-3: the order is read inside the exclusion, before any fetch.
      const others = await otherClaims(deps, claim.issue);
      const now = deps.now();
      if (claim.state.mergeQueued?.pr !== pr.number) claim.state = { ...claim.state, mergeQueued: { pr: pr.number, at: now.toISOString() } };
      const holder = mergeHolder([...others, claim], now, downtimeOf(deps));
      if (holder && holder.issue !== claim.issue) return waitOrStack(deps, claim, others, holder);
      const freshness = await ensureMergeFreshness(deps, claim, others);
      if (freshness === ORDER_WAIT) return null;
      if (freshness) return freshness;
      let r = await deps.gh.mergePullRequest(pr.number, pr.head_sha);
      if (!r.merged && isDraftRefusal(r.message)) {
        // Spec 387 AC-6: the first draft refusal of this PR is recorded; later ones are not, even after a restart.
        if (!draftRefusalRecorded(deps, claim.issue, pr.number)) await recordRefusal(deps, claim, info, r.message);
        if (repaired.done) return readinessFailed(deps, pr.number, `merge retried after ${READY_OP}`, r.message);
        // The refusal says draft whatever the read said: mark the bound PR ready and try once more.
        const notReady = await repairDraft(deps, claim, { ...info, draft: true });
        if (notReady) return notReady;
        const stop = await afterRepair();
        if (stop) return stop;
        const fresh: PullRequestInfo = info;
        if (!fresh.merged) {
          if (fresh.mergeable === false) return refused(deps, claim, fresh, null);
          const others = await otherClaims(deps, claim.issue);
          const holder = mergeHolder([...others, claim], deps.now(), downtimeOf(deps));
          if (holder && holder.issue !== claim.issue) return waitOrStack(deps, claim, others, holder);
          const freshness = await ensureMergeFreshness(deps, claim, others);
          if (freshness === ORDER_WAIT) return null;
          if (freshness) return freshness;
          r = await deps.gh.mergePullRequest(pr.number, pr.head_sha);
          if (!r.merged && isDraftRefusal(r.message)) return readinessFailed(deps, pr.number, `merge retried after ${READY_OP}`, r.message);
          if (!r.merged) return refused(deps, claim, fresh, r.message);
        }
      } else if (!r.merged) return refused(deps, claim, info, r.message);
    }
  }
  // Spec 486 AC-8: the landed tree of a stacked head is compared; the merge is recorded in every case.
  if (isStacked(claim.state)) await landedStack(deps, claim, info);
  await deps.emitEvent?.('merge',{issue:claim.issue,pr:pr.number,sha:pr.head_sha});
  // AC-4: a spec PR is not a feature or debt merge; the chain goes on after the gates on main.
  if (claim.state.track === "spec" || claim.state.track === "design") {
    // The worktree still holds the spec branch here; its diff says whether a design was merged (spec 031 AC-9).
    // Spec 463 AC-4: the design that gained the children, read at the same point from the worktree that holds the spec branch.
    // It is taken before specGateOnMain fetches origin, so the merge base is the one the PR's diff was judged against.
    // Spec 541 AC-6: a withdrawal's merge is recorded as any spec merge; the post-merge gates give way to the check on the kept claim.
    if (withdrawalPending(claim.state)) {
      await deps.fetchOrigin();
      const { cls, work } = await mergeClass(deps, claim);
      await recordMergeEvent(deps.paths, { issue: claim.issue, pr: pr.number, cls, work, pr_type: "spec", at: deps.now().toISOString() });
      return { type: "merge_result", status: "merged", specGate: { ok: true } };
    }
    const split = claim.state.track !== "spec" ? null : await (async () => {
      try {
        const specPath = specPathFromIssueBody((await fetchIssue(deps, claim.issue)).body);
        return specPath ? await splitDesignOf(claim.worktree, specPath, await ownChangedFiles(claim.worktree, claim.state), claim.state) : null;
      } catch {
        return null;
      }
    })();
    const specGate = await specGateOnMain(deps, claim, split);
    if (!specGate.ok && specGate.gate === "spec-present" && specGate.specDirReadme && specGate.designTouched) {
      await appendMerge(deps.paths, { issue: claim.issue, pr: pr.number, cls: "debt", work: "system", split_into: splitIntoOnMain(deps.repoDir, claim.issue), at: deps.now().toISOString() });
    } else {
      // Spec 253 AC-4: every other spec or design merge is one `merge` event in the store, marked by its track, and no merges.jsonl line.
      const { cls, work } = await mergeClass(deps, claim);
      await recordMergeEvent(deps.paths, { issue: claim.issue, pr: pr.number, cls, work, pr_type: claim.state.track, at: deps.now().toISOString() });
    }
    return { type: "merge_result", status: "merged", specGate };
  }
  // The issue's labels give the merge record its class; no label refuses the merge (spec 006 AC-9).
  const { cls, work, body } = await mergeClass(deps, claim);
  const mergeRecord = { issue: claim.issue, pr: pr.number, cls, work, ...(trackFromIssueBody(body) === "correction" ? { track: "correction" as const } : {}), at: deps.now().toISOString() };
  await appendMerge(deps.paths, mergeRecord);
  return { type: "merge_result", status: "merged" };
}

/** AC-5: the run records an abandonment comment links, as paths in the scheduler state directory. */
async function runRecordList(deps: DriverDeps, issue: number): Promise<string> {
  const names = (await readdir(deps.paths.runs).catch(() => [] as string[])).filter((n) => n.startsWith(`${issue}-`)).sort();
  const kept = names.slice(-ABANDON_RUNS_MAX);
  const lines = kept.map((n) => `- \`runs/${n}\``);
  if (!lines.length) return "Run records: none.";
  const omitted = names.length - kept.length;
  return ["Run records, in the scheduler state directory:", ...(omitted ? [`(${omitted} earlier run records omitted)`] : []), ...lines].join("\n");
}

/** AC-13: the pause, in the spec's order; D6: `sent` is logged before the record says `paused`. */
async function pauseIssue(deps: DriverDeps, claim: Claim, a: Extract<Action, { type: "pause" }>): Promise<void> {
  const rec: PausedRecord = {
    issue: claim.issue, phase: "pausing", nonce: randomUUID(), state: claim.state, question: a.question, asking_stage: a.asking,
    question_comment_id: null, asked_at: null, reminded: false, answer: null, reply_comment_id: null,
    session:a.asking==='verify'?null:claim.asking_session??null,
    telegram:deps.telegram?{...emptyTelegram(),...claim.telegram_thread,sent:false,message_id:null,sent_at:null,reminder_message_id:null,channel:null,answer_update_id:null,ack_sent:false,send_failures:0}:null,
  };
  await writePaused(deps.paths, rec);
  await record(deps.paths, "pause.started", deps.now(), { stage: a.asking, reason: a.question.kind }, { issue: claim.issue });
  await completePause(deps, rec);
}

/**
 * AC-13 from the question comment on, for a record in phase `pausing`: the driver's pause, and the service loop's
 * completion of one a crash interrupted. With `adoptBy`, a comment by that login carrying the record's nonce is adopted
 * instead of posting a second question; a question comment with another nonce never is.
 */
export async function completePause(deps: DriverDeps, rec: PausedRecord, adoptBy?: string): Promise<void> {
  let asked = rec;
  let questionId = rec.question_comment_id;
  if (questionId === null) {
    const marker = questionMarker(rec.nonce);
    const ours = adoptBy === undefined ? undefined : (await deps.gh.listComments(rec.issue)).find((c) => c.author === adoptBy && c.body.includes(marker));
    const posted = ours ? { id: ours.id, created_at: ours.at } : await deps.gh.comment(rec.issue, formatQuestion(rec.question, deps.cfg.maintainer, rec.nonce,deps.telegram?'telegram':'issue'));
    questionId = posted.id;
    asked = { ...rec, question_comment_id: posted.id, asked_at: posted.created_at };
    await writePaused(deps.paths, asked);
  }
  asked=await sendPausedQuestion(deps,asked);
  await deps.gh.addLabels(rec.issue, [NEEDS_DECISION_LABEL]);
  await deps.gh.removeLabel(rec.issue, CLAIM_LABEL);
  await deps.notifier.notify({ issue: rec.issue, gate: "question", label: NEEDS_DECISION_LABEL, text: `Issue #${rec.issue} has a question for the maintainer (${rec.question.kind}): ${rec.question.question}` });
  await appendQuestionLog(deps.paths, { issue: rec.issue, at: deps.now().toISOString(), event: "sent", asking_stage: rec.asking_stage, question_comment_id: questionId,channel:asked.telegram?.sent?'telegram':'issue',...(asked.telegram?.message_id?{telegram_message_id:asked.telegram.message_id}:{}),...(rec.question.request?{request:rec.question.request}:{}) }, rec.question.question);
  await writePaused(deps.paths, { ...asked, phase: "paused" });
  await removeClaim(deps.paths, rec.issue);
  await record(deps.paths, "issue.released", deps.now(), { reason: "paused" }, { issue: rec.issue });
}

export async function sendPausedQuestion(deps:DriverDeps,rec:PausedRecord):Promise<PausedRecord>{
 if(!deps.telegram||rec.telegram?.message_id||rec.telegram?.sent||(rec.telegram?.send_failures??0)>=2)return rec;
 const tg=rec.telegram??emptyTelegram();
 try{
  const issue=await fetchIssue(deps,rec.issue);
  rec={...rec,issue_title:issue.title};
  const id=await deps.telegram.sendQuestion(rec,issue.title,`https://github.com/${deps.cfg.repo}/issues/${rec.issue}#issuecomment-${rec.question_comment_id}`);
  rec={...rec,telegram:{...tg,message_id:id,sent:true,sent_at:deps.now().toISOString(),thread_last_message_id:tg.thread_last_message_id??id,thread_message_ids:[...tg.thread_message_ids,id]}};
 }catch{deps.log({kind:'telegram-send-failed',issue:rec.issue});rec={...rec,telegram:{...tg,send_failures:tg.send_failures+1}};}
 await writePaused(deps.paths,rec);
 if(rec.phase==='paused'&&rec.telegram?.sent&&rec.telegram.message_id&&rec.question_comment_id)await appendQuestionLog(deps.paths,{issue:rec.issue,at:deps.now().toISOString(),event:'delivered',asking_stage:rec.asking_stage,question_comment_id:rec.question_comment_id,channel:'telegram',telegram_message_id:rec.telegram.message_id},rec.question.question);
 return rec;
}

/**
 * Spec 060 AC-3, spec 101 AC-2: re-run the failed jobs of the workflow run that produced one failed check run (actions: write).
 * A refusal or an error is logged, never thrown.
 */
async function rerunCheck(deps: DriverDeps, claim: Claim, id: number): Promise<void> {
  const sha = claim.state.pr?.head_sha;
  try {
    const summary = await deps.gh.checks(sha ?? "", deps.cfg.required_checks);
    const url = summary.runs.find((r) => r.id === id)?.details_url ?? null;
    const m = url === null ? null : /\/actions\/runs\/(\d+)\//.exec(url);
    if (!m) { deps.log({ kind: "rerun-check-refused", issue: claim.issue, sha, id, reason: "no workflow run in details_url" }); return; }
    const runId = Number(m[1]);
    const ok = await deps.gh.rerunFailedJobs(runId);
    if (ok) deps.log({ kind: "rerun-check", issue: claim.issue, sha, id, run_id: runId });
    else deps.log({ kind: "rerun-check-refused", issue: claim.issue, sha, id, run_id: runId, reason: "not re-runnable" });
  } catch (e) {
    deps.log({ kind: "rerun-check-error", issue: claim.issue, sha, id, error: (e as Error).message });
  }
}

/** Spec 398 AC-6: re-runs main's workflow run once for a check whose result there is old. Never throws, never re-runs failed jobs. */
async function retestMain(deps: DriverDeps, claim: Claim, check: string, sha: string, hilRun?: number): Promise<void> {
  const issue = claim.issue;
  // Spec 558 AC-5: no re-run of a check is asked for on the private main.
  if (deps.lane === "private") {
    deps.log({ kind: "main-retest-skipped", issue, sha, check, reason: "private lane" });
    return;
  }
  if (hilRun !== undefined) {
    // Spec 424 AC-3: the failed HIL run on main is re-run whole; a refusal is logged and is no error of the step.
    try {
      await deps.gh.rerunWorkflowRun(hilRun);
      deps.log({ kind: "main-retest", issue, sha, check, run_id: hilRun });
    } catch (e) {
      const status = (e as { status?: number }).status;
      if (status === 403 || status === 404 || status === 409 || status === 422) deps.log({ kind: "main-retest-refused", issue, sha, check, run_id: hilRun, reason: "not re-runnable" });
      else deps.log({ kind: "main-retest-error", issue, sha, check, error: (e as Error).message });
    }
    return;
  }
  const refuse = (reason: string, extra: Record<string, unknown> = {}) => deps.log({ kind: "main-retest-refused", issue, sha, check, ...extra, reason });
  try {
    if ((await originMain(deps)) !== sha) { refuse("main moved"); return; }
    const summary = await deps.gh.checks(sha, deps.cfg.required_checks);
    const runs = summary.runs.filter((r) => r.name === check);
    if (runs.some((r) => r.status !== "completed")) { refuse("already running"); return; }
    let best: { runId: number; at: number } | null = null;
    for (const r of runs) {
      const runId = workflowRunId(r.details_url);
      if (runId === null) continue;
      const parsed = Date.parse(r.completed_at ?? "");
      const at = Number.isNaN(parsed) ? -Infinity : parsed;
      if (best === null || at > best.at) best = { runId, at };
    }
    if (best === null) { refuse("no workflow run in details_url"); return; }
    try {
      await deps.gh.rerunWorkflowRun(best.runId);
      deps.log({ kind: "main-retest", issue, sha, check, run_id: best.runId });
    } catch (e) {
      const status = (e as { status?: number }).status;
      if (status === 403 || status === 404 || status === 409 || status === 422) refuse("not re-runnable", { run_id: best.runId });
      else deps.log({ kind: "main-retest-error", issue, sha, check, error: (e as Error).message });
    }
  } catch (e) {
    deps.log({ kind: "main-retest-error", issue, sha, check, error: (e as Error).message });
  }
}

/** Spec 229 AC-2: why the chain blocked, on which check, and what ends the block. */
function blockStartedPayload(state: ChainState, a: Extract<Action, { type: "block" }>): Record<string, unknown> {
  const c = a.condition;
  const base = { kind: c.kind, main_sha: c.main_sha, ends_when: blockEndsWhen(c) };
  switch (c.kind) {
    case "main_green": return { ...base, reason: "main_red", check: c.check };
    case "board": return { ...base, reason: "board", check: null };
    case "issues": return { ...base, reason: "issues", check: null, issues: c.issues };
    case "paths":
      return c.source === "gate"
        ? { ...base, reason: "paths", check: state.blocked?.check ?? null, paths: c.paths, source: "gate" }
        : { ...base, reason: "paths", check: state.blocked?.check ?? null, paths: c.paths, source: "fix", ...(a.cause ? { cause: a.cause.slice(0, 1000) } : {}) };
  }
}

/** Spec 060 AC-4: the record, then the claim goes; the worktree and the in-progress label stay. A crash between the two is completed by the loop. */
async function blockIssue(deps: DriverDeps, claim: Claim, a: Extract<Action, { type: "block" }>): Promise<void> {
  const pr = claim.state.pr;
  if (!pr && a.condition.kind !== "issues") throw new Error(`block without a PR (issue ${claim.issue})`);
  const since = deps.now().toISOString();
  const state = { ...claim.state, blocked: claim.state.blocked && { ...claim.state.blocked, since } };
  await writeBlocked(deps.paths, { issue: claim.issue, state, worktree: claim.worktree, since, condition: a.condition, ...(pr ? { pr: { number: pr.number, head_sha: pr.head_sha } } : {}), last_check: null });
  await record(deps.paths, "block.started", deps.now(), blockStartedPayload(claim.state, a), { issue: claim.issue });
  await removeClaim(deps.paths, claim.issue);
  await record(deps.paths, "issue.released", deps.now(), { reason: "blocked" }, { issue: claim.issue });
}

/**
 * Spec 060 AC-8: after a block, the worktree is put at the PR's remote head (spec 355 AC-7: commits kept ahead of it are
 * saved as a patch and dropped) and rebased onto origin/main; a moved head is pushed with a lease and becomes the PR's head. A conflict goes to the machine as spec 024's `rebase_conflict`.
 * Spec 097 AC-2: verify applies it too, to a PR that conflicts with main; a pushed head starts a new pending window.
 * Spec 504: a branch holding a merge of main that the rebase leaves unmoved has main merged in and pushed (not a stacked head).
 */
async function rebasePush(deps: DriverDeps, claim: Claim): Promise<{ conflict: string } | { moved_head: string } | { before: string; after: string; main_sha: string }> {
  const pr = claim.state.pr;
  if (!pr) throw new Error(`rebase_push without a PR (issue ${claim.issue})`);
  await syncWorktree(deps, claim);
  // Spec 355 AC-7: commits no gate has seen are saved and left out (held work stays, spec 011); the head under judgement
  // is the PR's. Spec 352 AC-5: a moved remote head is reported first.
  const moved = heldOn(claim.state, branchOf(claim.state)) ? await movedHead(claim) : await toBoundHead(deps, claim);
  if (moved) return { moved_head: moved };
  const before = await worktreeHead(claim.worktree);
  const main_sha = await originMain(deps);
  const rebase = await rebaseOntoMain(claim.worktree, "origin/main", botIdentity(deps));
  if (!rebase.ok) {
    deps.log({ kind: "rebase-conflict-on-resume", issue: claim.issue, detail: rebase.conflict });
    return { conflict: rebase.conflict };
  }
  if (rebase.resolved) deps.log({ kind: "rebase-children-resolved", issue: claim.issue, stage: claim.state.stage, paths: rebase.resolved });
  if (!rebase.moved) {
    // Spec 504 AC-1, AC-3: a branch holding a merge that merges cleanly is not moved by the rebase (spec 024 AC-2), but a resume
    // wants main's newer commits in the head it verifies next: merge main in and push it. A stacked head is left as it is.
    if (isStacked(claim.state) || await containsMain(claim.worktree, before, main_sha)) return { before, after: before, main_sha };
    const merged = await mergeMain(claim.worktree, main_sha, botIdentity(deps));
    if (!merged.ok) {
      deps.log({ kind: "rebase-conflict-on-resume", issue: claim.issue, detail: merged.conflict });
      return { conflict: merged.conflict };
    }
    deps.log({ kind: "resume-merged-main", issue: claim.issue, from: before, to: await worktreeHead(claim.worktree), main_sha });
  }
  const after = await pushRebased(deps, claim, before);
  claim.state.pendingSince = null;
  return { before, after, main_sha };
}

/** Pushes the worktree's rebased head to the PR's branch with a lease on `lease`, the head origin holds, and records it as the PR's head (spec 060 AC-8, spec 149 AC-1). */
async function pushRebased(deps: DriverDeps, claim: Claim, lease: string, stage?: AgentStageName): Promise<string> {
  const pr = claim.state.pr;
  if (!pr) throw new Error(`rebase push without a PR (issue ${claim.issue})`);
  const after = await worktreeHead(claim.worktree);
  const branch = branchOf(claim.state);
  await gitOut(claim.worktree, "push", `--force-with-lease=${branch}:${lease}`, "origin", `HEAD:refs/heads/${branch}`);
  claim.state.pr = { ...pr, head_sha: after };
  // Spec 352 AC-5: a session that waits to be resumed judged the old head.
  if (after !== pr.head_sha) claim.state.resumeSession = null;
  // Spec 406 AC-6: a request or an open wait on the old head is dropped with a note; runs already dispatched are left to end.
  if (after !== pr.head_sha) {
    const st = claim.state;
    const open = st.boardWait && !boardEnded(st.boardWait) ? st.boardWait : null;
    if (st.boardRequest || open) {
      const text = `board runs dropped: the head moved to ${after.slice(0, 12)} (the scheduler's own rebase)`;
      claim.state = { ...st, boardRequest: null, boardWait: open ? null : st.boardWait, history: [...st.history, text].slice(-20) };
    }
  }
  deps.log({ kind: "rebase-pushed", issue: claim.issue, ...(stage ? { stage } : {}), from: lease, to: after });
  return after;
}

/**
 * Spec 361 AC-1: asks GitHub for the re-run and records its acceptance; returns the refusal's message, or null. The write is
 * outside the catch: a failed state write is not a refusal.
 */
async function askRerun(deps: DriverDeps, claim: Claim, head: string, rerun: HilRerun, cause?: "rig" | "stale" | "judged"): Promise<string | null> {
  try {
    await deps.gh.rerunWorkflowRun(rerun.run_id);
  } catch (e) {
    const error = (e as Error).message;
    deps.log({ kind: "hil-rerun-error", issue: claim.issue, sha: head, error });
    return error;
  }
  deps.log({ kind: "hil-rerun", issue: claim.issue, run_id: rerun.run_id, ...(cause ? { cause } : {}) });
  await recordRerun(deps.paths, rerun.check_run_id, deps.now());
  return null;
}

/** Spec 070 AC-6: the chain's own step, not the `rerun_workflow` action kind. A refusal is logged; verify asks again (spec 361). */
async function rerunHil(deps: DriverDeps, claim: Claim, head: string): Promise<void> {
  const fw = deps.cfg.firmware;
  if (!fw || claim.pendingEvent || claim.state.pr?.head_sha !== head) return;
  let rerun: HilRerun | null;
  try {
    rerun = await hilRunToRepeat({ paths: deps.paths, gh: deps.gh, now: deps.now, issue: claim.issue, pr: claim.state.pr }, fw.hil_check);
  } catch (e) {
    deps.log({ kind: "hil-rerun-error", issue: claim.issue, sha: head, error: (e as Error).message });
    return;
  }
  if (rerun) await askRerun(deps, claim, head, rerun);
}

/** Spec 192 AC-17: cancel each pending check's workflow run, wait (bounded) for it to complete, re-run it once; refusals and errors are logged, never thrown. */
async function rerunChecks(deps: DriverDeps, claim: Claim, sha: string): Promise<void> {
  const summary = await deps.gh.checks(sha, deps.cfg.required_checks);
  const required = deps.cfg.required_checks.length ? deps.cfg.required_checks : [...new Set(summary.runs.map((r) => r.name))];
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((res) => setTimeout(res, ms)));
  const byRun = new Map<number, { check: string; id: number }[]>();
  for (const name of required) {
    if (!summary.runs.some((r) => r.name === name)) deps.log({ kind: "rerun-check-missing", issue: claim.issue, sha, check: name });
    for (const run of summary.runs.filter((r) => r.name === name && r.status !== "completed")) {
      const m = run.details_url ? /\/actions\/runs\/(\d+)(?:\/|$)/.exec(run.details_url) : null;
      if (!m) {
        deps.log({ kind: "rerun-check-refused", issue: claim.issue, sha, check: name, id: run.id, reason: "no workflow run in details_url" });
        continue;
      }
      const list = byRun.get(Number(m[1])) ?? [];
      list.push({ check: name, id: run.id });
      byRun.set(Number(m[1]), list);
    }
  }
  const statusOf = (e: unknown) => (e as { status?: number }).status;
  for (const [runId, checks] of byRun) {
    const each = (f: Record<string, unknown>) => { for (const c of checks) deps.log({ issue: claim.issue, sha, check: c.check, id: c.id, run_id: runId, ...f } as never); };
    let reading = false;
    try {
      try {
        await deps.gh.cancelWorkflowRun(runId);
      } catch (e) {
        if (statusOf(e) !== 409) throw e;
      }
      reading = true;
      let done = false;
      for (let i = 0; i < 24 && !done; i++) {
        await sleep(5000);
        done = (await deps.gh.workflowRun(runId)).status === "completed";
      }
      if (!done) { each({ kind: "rerun-check-refused", reason: "cancel did not complete within 120 s" }); continue; }
      reading = false;
      await deps.gh.rerunWorkflowRun(runId);
      each({ kind: "rerun-check" });
    } catch (e) {
      const st = statusOf(e);
      if (!reading && (st === 404 || st === 409 || st === 422)) each({ kind: "rerun-check-refused", reason: "not re-runnable" });
      else each({ kind: "rerun-check-error", error: (e as Error).message });
    }
  }
}

/**
 * Spec 341 AC-2, AC-3: the closing keyword in a PR description, which any later run may rewrite, is not relied on.
 * The log record is written before the close, so a crash after the close cannot lose it.
 */
async function ensureClosed(deps: DriverDeps, claim: Claim): Promise<void> {
  const issue = claim.issue;
  const pr = claim.state.pr?.number;
  if (!pr) {
    deps.log({ kind: "warn", issue, msg: "ensure_closed without a PR" });
    return;
  }
  if (!(await deps.gh.isIssueOpen(issue))) return;
  // GitHub closes an issue a moment after the merge.
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((res) => setTimeout(res, ms)));
  await sleep(10_000);
  if (!(await deps.gh.isIssueOpen(issue))) return;
  deps.log({ kind: "issue-left-open", issue, pr });
  await deps.gh.closeIssue(issue, "");
  await appendFindings(deps.paths, { issue, stage: "merge", run_id: `merge-${pr}`, timestamp: deps.now().toISOString() }, [{
    what: `PR #${pr} merged without closing issue #${issue}; the scheduler closed it`,
    where: `issue #${issue}, PR #${pr}`,
    evidence: `issue #${issue} was still open 10 seconds after the first read that followed the merge of PR #${pr}`,
    noticed_how: "scheduler end of a merged chain",
  }]);
  await deps.gh.comment(issue, `PR #${pr} merged without closing this issue, so the scheduler closed it.`);
}

export async function applyActions(deps: DriverDeps, claim: Claim, actions: Action[]): Promise<StepStatus> {
  let status: StepStatus = "continue";
  if(claim.state.stage==='abandoned')await deps.emitEvent?.('issue_abandoned',{issue:claim.issue});
  for (const a of actions) {
    switch (a.type) {
      case "label": {
        let target = claim.issue;
        if (a.target === "pr") {
          if (!claim.state.pr) {
            deps.log({ kind: "warn", issue: claim.issue, msg: "pr label action without a PR" });
            break;
          }
          target = claim.state.pr.number;
        }
        await deps.gh.addLabels(target, a.add);
        for (const l of a.remove) await deps.gh.removeLabel(target, l);
        break;
      }
      case 'thread_reply':
        if(deps.telegram&&claim.telegram_thread?.thread_last_message_id){
          try{const id=await deps.telegram.sendReply(a.text.replace(/Done: recorded in PR #(\d+)/,`Done: recorded in https://github.com/${deps.cfg.repo}/pull/$1`),claim.telegram_thread.thread_last_message_id);claim.telegram_thread.thread_message_ids.push(id);}
          catch{deps.log({kind:'telegram-thread-reply-failed',issue:claim.issue});}
        }
        break;
      case "comment":
        await deps.gh.comment(claim.issue, neutraliseMarkers(claim.state.stage === "abandoned" ? `${a.text}\n\n${await runRecordList(deps, claim.issue)}` : a.text));
        break;
      case "notify":
        await deps.notifier.notify({ issue: claim.issue, gate: a.gate, label: a.label, text: a.text });
        break;
      case "release":
        await dropBoardRef(deps.repoDir, claim.issue);
        if (a.savePatch) await savePatch(deps.paths, claim.issue, await uncommittedPatch(claim.worktree).catch(() => ""), deps.now(), "release");
        await removeClaim(deps.paths, claim.issue);
        await record(deps.paths, "issue.released", deps.now(), { reason: /chain error|ui design/.test(a.reason) ? "error" : "stopped" }, { issue: claim.issue });
        status = "ended";
        break;
      case "done":
        await dropBoardRef(deps.repoDir, claim.issue);
        if (claim.state.stage === "abandoned") {
          // Spec 005: nothing the worktree removal discards goes unsaved (the last run's leftovers, commits never in a PR).
          await saveWorktreeWork(deps, claim, "abandoned");
          // Spec 474: nothing of the chain stays open on GitHub. The cleanup of a preparation runs for each of the issue's
          // branches; a failure is logged and does not hold up the abandonment.
          const own = branchOf(claim.state);
          for (const branch of [own, ...[`spec-${claim.issue}`, `design-${claim.issue}`, `issue-${claim.issue}`].filter((b) => b !== own)]) {
            try {
              await dropStaleRemoteBranch(deps, claim, branch, undefined, { abandoned: true });
            } catch (e) {
              deps.log({ kind: "abandon-cleanup-failed", issue: claim.issue, branch, msg: (e as Error).message });
            }
          }
          // AC-7: an abandoned issue's ledger is archived, after its finding; a later claim starts with fresh counts,
          // but an answer not yet recorded on main is carried into the fresh ledger (Tm4).
          await archiveLedger(deps.paths, claim.issue, deps.now());
          // Spec 558 AC-14: a given-up private fix frees the lane; its row goes back to `waiting` with the chain's reason,
          // and waits for the maintainer to remove the abandoned label (the intake's retry).
          if (claim.state.privateLane && claim.state.advisoryId) {
            const why = claim.state.history.at(-1) ?? "the chain's bounds were reached";
            await appendPrivateChainRow(deps.paths, claim.state.advisoryId, { state: "waiting", private_issue: claim.issue, reason: why }, ["private"], deps.now(), deps.log);
          }
          // Spec 113 AC-1: the closed PRs' pointers are carried too, so the retried chain starts from their work.
          // Spec 284 AC-2: so is the work the stale-branch cleanup dropped.
          // Spec 493 AC-3: so is prMerged, as the merged spec is still on main and still unbuilt when the issue is retried.
          if (claim.state.pendingAnswer || claim.state.closedWork.length || claim.state.droppedWork.length || claim.state.prMerged) {
            await writeLedger(deps.paths, claim.issue, ledgerOf({ ...initialChainState(claim.issue), pendingAnswer: claim.state.pendingAnswer, prMerged: claim.state.prMerged, closedWork: claim.state.closedWork, droppedWork: claim.state.droppedWork }));
          }
        }
        await removeWorktree(deps.repoDir, claim.worktree).catch((e) => deps.log({ kind: "error", issue: claim.issue, error: `worktree remove: ${(e as Error).message}` }));
        if (claim.state.stage === "abandoned") {
          await removeClaim(deps.paths, claim.issue);
          await record(deps.paths, "issue.released", deps.now(), { reason: "abandoned" }, { issue: claim.issue });
        } else {
          // Spec 514 AC-2: the count of a merged chain's failed retries goes from the ledger before the claim does.
          const kept = await readLedger(deps.paths, claim.issue);
          if (kept && kept.chainFailures !== null) await writeLedger(deps.paths, claim.issue, { ...kept, chainFailures: null });
          // Spec 341 AC-4: the event first, so a failed write keeps the claim and the next step records it.
          await record(deps.paths, "issue.released", deps.now(), { reason: "done" }, { issue: claim.issue });
          await removeClaim(deps.paths, claim.issue);
        }
        status = "ended";
        break;
      case "pr_comment":
        if (a.claimFirst) await writeClaim(deps.paths, claim);
        if (claim.state.pr) await deps.gh.comment(claim.state.pr.number, neutraliseMarkers(a.text));
        break;
      case "board_dispatch": {
        // Spec 406 AC-4: the dispatch is on disk before the request is made, so a restart never repeats it.
        const fw = deps.cfg.firmware;
        const pr = claim.state.pr;
        if (!fw || !pr) break;
        await writeClaim(deps.paths, claim);
        try {
          await deps.gh.dispatchWorkflow(fw.hil_workflow, branchOf(claim.state), { soak: "false", mode: a.run.mode, scene: a.run.scene, budget_us: a.run.budget_us ?? "" });
          deps.log({ kind: "board-dispatch", issue: claim.issue, pr: pr.number, head: pr.head_sha, check: boardCheckName(a.run) });
        } catch (e) {
          // The entry's period runs on: the second dispatch after 30 minutes repeats it.
          deps.log({ kind: "board-dispatch-failed", issue: claim.issue, pr: pr.number, check: boardCheckName(a.run), error: (e as Error).message });
        }
        break;
      }
      case "wait":
        claim.state.postponedUntil = a.until ?? (a.seconds >= POSTPONE_WAIT_S ? new Date(deps.now().getTime() + a.seconds * 1000).toISOString() : null);
        status = "waiting";
        if (claim.state.postponedUntil) await record(deps.paths, "issue.released", deps.now(), { reason: "postponed" }, { issue: claim.issue });
        break;
      case "close_pr": {
        // AC-2, AC-5, C10: the closed PR's own branch is saved, from the action's fields (the state no longer has the PR).
        const commits = await commitsPatch(claim.worktree, "origin/main", `origin/${a.branch}`).catch((e) => {
          deps.log({ kind: "warn", issue: claim.issue, msg: `no patch for closed PR #${a.pr}: ${(e as Error).message}` });
          return "";
        });
        const saved = await savePatch(deps.paths, claim.issue, commits, deps.now(), "closed-pr");
        // Spec 113 AC-1: the record of the closed PR gets its patch and time, on disk before the PR is closed.
        if (claim.state.closedWork.some((w) => w.pr === a.pr)) {
          claim.state = { ...claim.state, closedWork: claim.state.closedWork.map((w) => (w.pr === a.pr ? { ...w, patch: saved, at: deps.now().toISOString() } : w)) };
          await writeClaim(deps.paths, { ...claim, last_activity_at: deps.now().toISOString() });
        }
        await deps.gh.comment(a.pr, neutraliseMarkers(a.comment));
        await deps.gh.closePullRequest(a.pr);
        await deps.gh.deleteBranch(a.branch);
        deps.log({ kind: "pr-closed", issue: claim.issue, pr: a.pr, branch: a.branch, patch: saved });
        break;
      }
      case "delete_branch": {
        // AC-4, AC-21: back on issue-<n> from origin/main, then the spec branch goes locally and on GitHub.
        // Spec 005: unpushed or unmerged work on the branch is saved first; a branch whose changes are on main is not.
        const leftovers = await uncommittedPatch(claim.worktree).catch(() => "");
        if (!patchIsEmpty(leftovers)) {
          await savePatch(deps.paths, claim.issue, leftovers, deps.now(), "uncommitted");
          await discardUncommitted(claim.worktree);
        }
        const local = `refs/heads/${a.branch}`;
        if ((await refExists(claim.worktree, local)) && !(await changesOnMain(claim.worktree, local))) {
          const saved = await savePatch(deps.paths, claim.issue, await commitsPatch(claim.worktree, "origin/main", local), deps.now(), "deleted-branch");
          deps.log({ kind: "branch-saved", issue: claim.issue, branch: a.branch, patch: saved });
        }
        // Spec 011 AC-6: work held on the issue branch is where the resumed chain continues; no reset.
        const held = heldOn(claim.state, `issue-${claim.issue}`);
        const keep = held && (await refExists(claim.worktree, held.head));
        if (keep) deps.log({ kind: "held-work-kept", issue: claim.issue, branch: held.branch, head: held.head });
        await checkoutBranch(claim.worktree, `issue-${claim.issue}`, keep ? held.head : "origin/main");
        await deleteLocalBranch(claim.worktree, a.branch);
        await deps.gh.deleteBranch(a.branch);
        break;
      }
      case "delete_remote_branch": {
        // Spec 393 AC-5: on origin only, and only where it exists; the worktree is not touched.
        if ((await gitOut(claim.worktree, "ls-remote", "--heads", "origin", `refs/heads/${a.branch}`)).trim()) await deps.gh.deleteBranch(a.branch);
        break;
      }
      case "no_change_log":
        deps.log({ kind: "no_change", issue: claim.issue, by: a.by, ground: a.ground, outcome: a.outcome });
        // Spec 558 AC-14: a confirmed no-change of a private fix frees the lane; its row becomes `merged`.
        if (claim.state.privateLane && claim.state.advisoryId && a.outcome === "confirmed") {
          await appendPrivateChainRow(deps.paths, claim.state.advisoryId, { state: "merged", private_issue: claim.issue, reason: String(a.ground ?? "") }, ["private"], deps.now(), deps.log);
        }
        break;
      case "close_issue":
        await deps.gh.closeIssue(claim.issue, neutraliseMarkers(a.comment));
        break;
      case "ensure_closed":
        await ensureClosed(deps, claim);
        break;
      case "rerun_checks":
        await rerunChecks(deps, claim, a.sha);
        break;
      case "rerun_check":
        await rerunCheck(deps, claim, a.id);
        break;
      case "retest_main":
        await retestMain(deps, claim, a.check, a.sha, a.run_id);
        break;
      case "rebase_push": {
        const r = await rebasePush(deps, claim);
        if ("conflict" in r) claim.pendingEvent = { type: "rebase_conflict", detail: r.conflict };
        // Spec 352 AC-5: every sender leaves the chain in verify, so the moved head is bound in the state here, saved with it.
        else if ("moved_head" in r) {
          const prior = claim.state;
          claim.state = transition(claim.state, { type: "head_moved", head_sha: r.moved_head }).state;
          await recordHoldEnd(deps, claim.issue, prior, claim.state);
        }
        // Spec 352 AC-4, AC-5: a pushed rebase is a new head; the old one's approvals and refusal clock end before the next step is chosen.
        else {
          const prior = claim.state;
          claim.state = withoutEndedHold(keyed(claim.state));
          await recordHoldEnd(deps, claim.issue, prior, claim.state);
        }
        break;
      }
      case "rerun_hil":
        await rerunHil(deps, claim, a.head);
        break;
      case "block":
        await blockIssue(deps, claim, a);
        status = "ended";
        break;
      case "finding":
        await appendFindings(deps.paths, { issue: claim.issue, stage: a.stage, run_id: "escalation", timestamp: deps.now().toISOString(), ...(claim.state.privateLane ? { lane: "private" as const } : {}) }, [a.finding]);
        break;
      case "pause":
        // The worktree is kept for the resumed stage.
        await pauseIssue(deps, claim, a);
        status = "ended";
        break;
      case "run_stage":
      case "verify":
      case "merge":
        // The next step reads the stage from the state.
        break;
    }
  }
  return status;
}

/**
 * Rule 1 of step(): the claim's pending actions, in order, each removed from the claim once applied, so a crash
 * repeats at most the one in flight (AC-5). D11: after an ending action the claim is gone and is not rewritten.
 */
async function applyPending(deps: DriverDeps, claim: Claim): Promise<{ claim: Claim; status: StepStatus }> {
  let c = claim;
  let status: StepStatus = "continue";
  while (c.pendingActions?.length) {
    const [a, ...rest] = c.pendingActions;
    const s = await applyActions(deps, c, [a]);
    if (s !== "continue") status = s;
    const { pendingActions: _done, ...base } = c;
    c = rest.length ? { ...base, pendingActions: rest } : base;
    if (s === "ended") return { claim: c, status };
    await writeClaim(deps.paths, { ...c, last_activity_at: deps.now().toISOString() });
  }
  return { claim: c, status };
}

/** AC-18: `asked` on entering the question check, or on a follow-up's pause without it (T-minor 5); `checked` with its verdict. */
async function logQuestion(deps: DriverDeps, before: ChainState, after: ChainState, event: ChainEvent): Promise<void> {
  const at = deps.now().toISOString();
  if (event.type === "stage_ok" && event.stage === "question-check" && before.askingStage) {
    await appendQuestionLog(deps.paths, { issue: before.issue, at, event: "checked", asking_stage: before.askingStage, verdict: event.result.verdict, reasoning: event.result.reasoning });
  }
  const entering = after.stage === "question-check" && before.stage !== "question-check" && before.stage !== "waiting";
  const followUp = after.stage === "paused" && event.type === "stage_ok" && event.stage !== "question-check";
  if ((entering || followUp) && after.question && after.askingStage) {
    await appendQuestionLog(deps.paths, { issue: after.issue, at, event: "asked", asking_stage: after.askingStage, question: after.question });
  }
}

/** Spec 517 AC-1: a postponement into `waiting` names its cause, its reason and, for a build-space deferral, its figures. */
function postponeCause(after: ChainState, cause?: ChainEvent): Record<string, unknown> {
  if (after.stage !== "waiting" || cause?.type !== "stage_failed" || cause.postpone !== true) return {};
  const space = isBuildDefer(cause);
  return { cause: cause.quota === true ? "quota" : space ? "space" : "other", reason: cause.reason.slice(0, 500), ...(space && cause.space ? { space: cause.space } : {}) };
}

/** `chain.transition` on every change of stage, and `pr.opened` when the PR appears or changes (spec 012 AC-2). */
export async function recordTransition(deps: DriverDeps, issue: number, before: ChainState, after: ChainState, event: string, cause?: ChainEvent): Promise<void> {
  if (before.stage !== after.stage) {
    // Spec 229 AC-1: a failed checks event names the failed checks and the failed step.
    const failed = cause?.type === "checks" && cause.status === "failed" ? { failed_checks: cause.failed ?? [], failed_step: cause.step ?? null } : {};
    await record(deps.paths, "chain.transition", deps.now(), { from: before.stage, to: after.stage, event, attempt: after.attempt, fixes: after.fixes, track: after.track, rescue: after.rescueRun, ...failed, ...(after.stage === "waiting" && cause?.type === "stage_failed" && cause.quota ? { quota: true } : {}), ...postponeCause(after, cause) }, { issue });
  }
  if (after.pr && after.pr.number !== before.pr?.number) await record(deps.paths, "pr.opened", deps.now(), { pr: after.pr.number, track: after.track }, { issue });
  await recordHoldEnd(deps, issue, before, after, cause);
}

/** Spec 439 AC-8: a hold that was removed, or replaced by one of another `since`, is recorded once. */
export async function recordHoldEnd(deps: DriverDeps, issue: number, before: ChainState, after: ChainState, cause?: ChainEvent): Promise<void> {
  const old = before.mergeHold;
  if (!old || (after.mergeHold && after.mergeHold.since === old.since)) return;
  const now = deps.now();
  const running = now.getTime() - new Date(old.since).getTime() - (deps.host?.downtimeMs(old.since, now.getTime()) ?? 0);
  const ended_by = running >= MERGE_HOLD_MAX_MIN * 60_000 ? "bound" : cause?.type === "merge_result" && cause.status === "merged" ? "merged" : "left";
  await record(deps.paths, "merge.hold", now, { pr: old.pr, head: old.head, since: old.since, ended_by }, { issue });
}

const STEP_BOUNDS = (deps: DriverDeps) => ({ designRevisions: deps.cfg.bounds.design_revisions, boardBricks: deps.cfg.bounds.board_bricks });

/**
 * Spec 482 AC-2: why the claim's stack is broken, or null. The claim ahead and the claim's own hold are read from disk; the
 * pull request ahead is read from GitHub only when no claim ahead settles it, and a failed read throws (nothing is undone).
 */
export async function stackBrokenReason(deps: DriverDeps, claim: Claim): Promise<StackUndoReason | null> {
  const st = claim.state;
  if (!isStacked(st) || !stackCheckStage(st)) return null;
  const s = st.stack!;
  const ahead = await readClaim(deps.paths, s.base_issue).catch((e: NodeJS.ErrnoException) => { if (e.code === "ENOENT") return null; throw e; });
  const local = stackCheckLocal(claim, ahead, deps.now(), downtimeOf(deps));
  if (!local.aheadSettled) {
    const info = await deps.gh.pullRequest(s.base_pr);
    if (!info.merged || info.head_sha !== s.base) return "ahead";
  }
  return local.own;
}

/** Spec 482 AC-3, AC-7: the check made at the start of a step; the undone claim, or null when the stack holds. */
async function stackStepCheck(deps: DriverDeps, claim: Claim, locked: boolean): Promise<Claim | null> {
  if (!isStacked(claim.state) || !stackCheckStage(claim.state)) return null;
  const reason = await stackBrokenReason(deps, claim);
  // AC-7: the branch is already on `before` (a stop between the push and the write, or a hand): no push, no moved head.
  let already = false;
  if (!reason) {
    await deps.fetchOrigin();
    const remote = `origin/${branchOf(claim.state)}`;
    already = (await refExists(claim.worktree, remote)) && (await gitOut(claim.worktree, "rev-parse", remote)).trim() === claim.state.stack!.before;
  }
  if (!reason && !already) return null;
  // AC-3: a pull request that GitHub reports merged is recorded first (the merge step does it); the branch is not rewritten under it.
  if ((await deps.gh.pullRequest(claim.state.pr!.number)).merged) return null;
  return undoStack(deps, claim, reason ?? "left", { pushed: already, locked });
}

/** Spec 482 AC-5: the same undo, taking the merge exclusion (for a caller that is not a merge step inside it). */
export async function undoStackExclusive(deps: DriverDeps, claim: Claim, reason: StackUndoReason, opts: { ending?: boolean } = {}): Promise<Claim> {
  return undoStack(deps, claim, reason, { ...opts, locked: false });
}

/**
 * Spec 482 AC-5, AC-7, AC-9: pushes `before` to the pull request's branch with a lease on the stacked head, binds it again with
 * what the claim kept, records the hold's end and the log line, and brings the worktree to `before`. `ending`: the caller goes on
 * to apply an event that ends the claim, so a push that fails does not stop it. `pushed`: the branch is already on `before`.
 * `locked`: the caller is a merge step inside the exclusion.
 */
async function undoStack(deps: DriverDeps, claim: Claim, reason: StackUndoReason, opts: { cause?: string; ending?: boolean; pushed?: boolean; locked?: boolean } = {}): Promise<Claim> {
  if (!opts.locked) return exclusivelyMerge(() => undoStack(deps, claim, reason, { ...opts, locked: true }));
  const state = claim.state;
  const s = state.stack!;
  const pr = state.pr!;
  const branch = branchOf(state);
  const logLine = (result: "undone" | "unapproved" | "not-restored") => deps.log({ kind: "merge-stack", issue: claim.issue, pr: pr.number, head: s.head, before: s.before, base: s.base, base_pr: s.base_pr, since: s.since, result, reason });
  const without = (note: string): ChainState => ({ ...state, stack: null, stackKept: null, history: [...state.history, note].slice(-20) });
  const adopt = async (next: ChainState, result: "undone" | "unapproved" | "not-restored"): Promise<Claim> => {
    const { stageRun: _a, pending_invocation: _b, completed_run: _c, ...rest } = claim;
    const k = result === "undone" && stackKeptCounts(state) ? state.stackKept! : null;
    const { review_record: _r, security_review_record: _s, ...bare } = rest;
    const out: Claim = { ...bare, state: next, last_activity_at: deps.now().toISOString(), ...(k?.review_record ? { review_record: k.review_record } : {}), ...(k?.security_review_record ? { security_review_record: k.security_review_record } : {}) };
    if (result === "not-restored") Object.assign(out, { review_record: claim.review_record, security_review_record: claim.security_review_record });
    for (const key of ["review_record", "security_review_record"] as const) if (out[key] === undefined) delete out[key];
    await recordTransition(deps, claim.issue, state, next, "stack_undone");
    await writeClaim(deps.paths, out);
    logLine(result);
    await recordStackEnd(deps, claim.issue, s, reason);
    return out;
  };
  if (!opts.pushed) {
    try {
      await gitOut(claim.worktree, "push", `--force-with-lease=${branch}:${s.head}`, "origin", `${s.before}:refs/heads/${branch}`);
    } catch (e) {
      const remote = (await deps.gh.pullRequest(pr.number)).head_sha;
      if (remote !== s.before) {
        // Ending: applied all the same. Otherwise a head still H is a failed git command, another commit is a moved head.
        if (opts.ending) return adopt(without(`stack not undone (${reason}): the push of ${s.before.slice(0, 12)} failed: ${(e as Error).message.split("\n")[0]}`), "not-restored");
        if (remote === s.head) throw e;
        const moved = transition(without(`stack not undone (${reason}): the branch is on ${remote.slice(0, 12)}`), { type: "head_moved", head_sha: remote }).state;
        return adopt(moved, "not-restored");
      }
    }
  }
  let firstParent = false;
  try { firstParent = (await gitOut(claim.worktree, "rev-parse", `${s.head}^1`)).trim() === s.before; } catch { /* not a commit here: no approvals return */ }
  const next = transition(state, { type: "stack_undone", reason, firstParent, ...(opts.cause ? { cause: opts.cause } : {}) }).state;
  const out = await adopt(next, next.stage === "merge" ? "undone" : "unapproved");
  await syncWorktree(deps, out);
  return out;
}

/** Errors propagate to the caller; the service loop catches and logs them per chain. */
export async function step(deps: DriverDeps, claim: Claim): Promise<{ claim: Claim; status: StepStatus }> {
  // Spec 439 AC-4: a merge step holds the process-wide exclusion until the claim carrying its result is written.
  if (!claim.pendingActions?.length && !claim.pendingEvent && claim.state.stage === "merge") return exclusivelyMerge(() => stepBody(deps, claim));
  return stepBody(deps, claim);
}

async function stepBody(deps: DriverDeps, claim: Claim): Promise<{ claim: Claim; status: StepStatus }> {
  // An abandonment or the end of a merged chain not yet finished: finish it, no transition (AC-5; spec 341 AC-4).
  if (claim.pendingActions?.length) return applyPending(deps, claim);
  // Spec 482 AC-3: a stacked claim's stack is checked before anything else is done for it.
  const inMergeExclusion = !claim.pendingEvent && claim.state.stage === "merge";
  const undone = await stackStepCheck(deps, claim, inMergeExclusion);
  if (undone) return { claim: undone, status: "continue" };
  let event: ChainEvent;
  if (claim.pendingEvent) {
    // AC-15: a resume's `answered` event goes through the transition like any other.
    const { pendingEvent, ...rest } = claim;
    event = pendingEvent;
    claim = rest;
  } else {
    const stage = claim.state.stage;
    // Spec 370: a step that launches no agent is no priority opportunity. A claimed chain, or a waiting one whose reset has
    // passed, is about to launch its next agent: the opportunity stays reserved while the start transition prepares it, and
    // is cleared below when the transition leads to no agent stage.
    const until = stage === "waiting" ? claim.state.postponedUntil : null;
    const launchesNext = stage === "claimed" || (stage === "waiting" && !(until && new Date(until) > deps.now()));
    if (launchesNext) deps.priority?.markReady(claim.issue);
    else if (!AGENT_STAGES.includes(stage as AgentStageName)) deps.priority?.markNotReady(claim.issue);
    if (ENDED.includes(stage)) return { claim, status: "ended" };
    const draftEvent = stage === "verify" && claim.state.refusal && isDraftRefusal(claim.state.refusal.detail) ? await draftEpisodeEvent(deps, claim, claim.state.refusal) : null;
    if (stage === "claimed") event = { type: "start" };
    else if (stage === "waiting") {
      const until = claim.state.postponedUntil;
      if (until && new Date(until) > deps.now()) return { claim, status: "waiting" };
      event = { type: "start" };
    } else if (AGENT_STAGES.includes(stage as AgentStageName)) {
      const ev = await runAgentStage(deps, claim, stage as AgentStageName);
      if (ev === STACK_UNDONE) return { claim, status: "continue" };
      if (ev === null) return { claim, status: "waiting" };
      event = ev;
    } else if (draftEvent) {
      // Spec 387 AC-4: a persisted draft-only refusal episode is cleared before any rebase, poll or ceiling is read.
      event = draftEvent;
    } else if (stage === "verify" && claim.state.refusal && claim.state.refusal.phase !== "retry") {
      const ev = await refusalEvent(deps, claim, claim.state.refusal);
      if (ev === null) return { claim, status: "waiting" };
      event = ev;
    } else if (stage === "verify") event = await verifyEvent(deps, claim);
    else if (stage === "merge") {
      const ev = await mergeEventExclusive(deps, claim);
      if (ev && "undone" in ev) return { claim: ev.undone, status: "continue" };
      if (ev === null) {
        // Spec 439 AC-2: a waiting step changes nothing in the state but the recording of `mergeQueued`. AC-7: the wait is
        // activity of the scheduler's own order, not idleness, so each waiting step marks the claim active (as spec 023's wait does by not expiring).
        const waited = { ...claim, last_activity_at: deps.now().toISOString() };
        await writeClaim(deps.paths, waited);
        return { claim: waited, status: "waiting" };
      }
      event = ev;
    }
    else throw new Error(`unhandled stage ${stage}`);
  }

  // Spec 482 AC-4: an event that would take a stacked claim off the path undoes the stack instead and is not applied;
  // one that ends the claim is applied to the restored state.
  if (leavesStack(claim.state, event, STEP_BOUNDS(deps))) {
    const ending = event.type === "liveness_expired" || event.type === "chain_error";
    claim = await undoStack(deps, claim, "left", { cause: describeLeave(event), ending, locked: inMergeExclusion });
    if (!ending) return { claim, status: "continue" };
  }
  const before = claim.state;
  const next = transition(before, event, { designRevisions: deps.cfg.bounds.design_revisions, boardBricks: deps.cfg.bounds.board_bricks });
  // Spec 370: the ordinary decision established that no agent launch follows: the opportunity is served.
  if (!AGENT_STAGES.includes(next.state.stage as AgentStageName)) deps.priority?.markNotReady(claim.issue);
  // Tm3: a transition that went through is progress: the count of consecutive chain errors starts again.
  // Spec 344 AC-4: a quota postponement is no progress either way; the count stays as it was.
  const quotaWait = (event.type === "stage_failed" && event.postpone === true && event.quota === true) || isBuildDefer(event);
  const state = quotaWait || next.state.chainFailures === null ? next.state : { ...next.state, chainFailures: null };
  const actions = next.actions;
  // Spec 015 AC-10: the recorded run is the event's now.
  const { stageRun: _applied, priority_hold: _hold, pending_invocation: _owed, completed_run: _done, limit_wait: _limitWait, ...rest } = claim;
  // Spec 386 AC-3: the claim of a limit's wait carries the mark; a plan-caused wait and any other transition do not.
  const limitWait = event.type === "stage_failed" && event.postpone === true && event.quota === true && event.plan !== true && state.stage === "waiting";
  // Spec 381: an owed fallback that quota stopped before spawn is still owed
  // after its wait and the waiting -> stage start transition. Only spawn consumes it.
  const keepOwed = _owed && _owed.attempt === state.attempt &&
    ((quotaWait && state.stage === 'waiting' && state.resumeStage === _owed.stage) ||
     (before.stage === 'waiting' && event.type === 'start' && state.stage === _owed.stage));
  claim = { ...rest, state, last_activity_at: deps.now().toISOString(), ...(keepOwed ? { pending_invocation: _owed } : {}), ...(limitWait ? { limit_wait: true } : {}) };
  // AC-7: the ledger is written whenever a counter or the history changes, before any action.
  if (JSON.stringify(ledgerOf(before)) !== JSON.stringify(ledgerOf(state))) await writeLedger(deps.paths, claim.issue, ledgerOf(state));
  await logQuestion(deps, before, state, event);
  await recordTransition(deps, claim.issue, before, state, event.type, event);
  if (event.type === "main_update" && state.mergeHold) deps.log({ kind: "merge-order", issue: claim.issue, pr: state.mergeHold.pr, head: state.mergeHold.head, result: "hold-taken", since: state.mergeHold.since });
  if (state.stage === "abandoned" || state.stage === "done") {
    // AC-5, spec 341 AC-4: the whole action list is on disk before the first action, so a crash finishes it from where it stopped.
    claim = { ...claim, pendingActions: actions };
    await writeClaim(deps.paths, claim);
    deps.log({ kind: "transition", issue: claim.issue, event: event.type, stage: state.stage, status: state.stage === "done" ? "ending" : "abandoning" });
    return applyPending(deps, claim);
  }
  if (event.type === "stacked") {
    // Spec 486 AC-3: the claim is written first, then H is pushed without force; a failed push undoes the stack in this step.
    await writeClaim(deps.paths, claim);
    const s = state.stack!;
    try {
      await gitOut(claim.worktree, "push", "origin", `HEAD:refs/heads/${branchOf(state)}`);
    } catch {
      const remote = (await deps.gh.pullRequest(state.pr!.number)).head_sha;
      return { claim: await undoStack(deps, claim, "left", { pushed: remote === s.before, locked: inMergeExclusion }), status: "continue" };
    }
    deps.log({ kind: "merge-stack", issue: claim.issue, pr: s.pr, head: s.head, before: s.before, base: s.base, base_pr: s.base_pr, since: s.since, result: "stacked" });
  }
  const status = await applyActions(deps, claim, actions);
  deps.log({ kind: "transition", issue: claim.issue, event: event.type, stage: state.stage, status });
  if (status !== "ended") await writeClaim(deps.paths, claim);
  return { claim, status };
}

/** `isStopping` is asked before each step, with the claim that step would take, already saved (spec 345 AC-4). */
export async function driveChain(deps: DriverDeps, claim: Claim, isStopping: (current: Claim) => boolean): Promise<Claim> {
  let current = claim;
  while (!isStopping(current)) {
    const r = await step(deps, current);
    current = r.claim;
    if (r.status !== "continue") break;
  }
  return current;
}
