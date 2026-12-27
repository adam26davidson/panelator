import { readdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { normalizeChainState } from "../chain/machine.ts";
import type { Action, ChainEvent, ChainState } from "../chain/types.ts";
import type { AgentStageName, CriterionEntry, ReviewFinding } from "../types.ts";
import { validate } from "../schema/validate.ts";
import type { StatePaths } from "./paths.ts";

export interface Claim {
  asking_session?: import('./paused.ts').AskingSession|null;
  telegram_thread?: import('./paused.ts').TelegramThread|null;
  issue: number;
  state: ChainState;
  worktree: string;
  started_at: string;
  last_activity_at: string;
  run_id: string | null;
  /**
   * Spec 006: an event routed to the machine but not yet applied (a resume's `answered`, or C7's `chain_error`), and the
   * actions it produced, kept so a crash resumes them.
   */
  pendingEvent?: Extract<ChainEvent, { type: "answered" } | { type: "chain_error" } | { type: "unblocked" } | { type: "rebase_conflict" }>;
  pendingActions?: Action[];
  /**
   * Spec 015 AC-10: a stage run that ended `ok`, recorded before its result is checked, so a step that throws after the
   * run checks the result again instead of running the stage again. Every transition clears it.
   */
  stageRun?: StageRunRecord;
  /** Spec 228 AC-3: the last normal review's record, handed to the next review of the same pull request and profile. */
  review_record?: ReviewRecord;
  /** Spec 403: the security pass owns a separate record. */
  security_review_record?: ReviewRecord;
  /** Spec 015 AC-5: the claim's consecutive transient failures; the chain is not started again before `retry_at`. */
  outage?: Outage;
  /** Spec 386 AC-3: the claim waits on a limit and the tick judges it against the quota book; old claims lack it. */
  limit_wait?: boolean;
  /** Spec 370 AC-6: local timing of a scheduler-imposed priority hold; liveness excludes it. Old claims lack it. */
  priority_hold?: PriorityHold;
  /** Spec 370 AC-6: the owed invocation a priority hold interrupted inside a stage. Old claims lack it. */
  pending_invocation?: PendingInvocation;
  /** Spec 370 AC-5: the run that ended ok, written in the same claim write that clears `run_id`, so its cost is never reserved twice before `stageRun` exists. */
  completed_run?: { run_id: string; stage: string };
}

export type PriorityHoldReason = "launch-order" | "reserved-headroom" | "unknown-priority-state";

export interface PriorityHold {
  /** When the current hold began; null when not currently held. */
  held_since: string | null;
  reason: PriorityHoldReason;
  /** Milliseconds of earlier holds since the claim's last real activity. */
  accumulated_ms: number;
  /** When the latest completed hold ended; accumulated time before the liveness anchor is not counted. */
  closed_at?: string | null;
  /** The completed holds (most recent last), so liveness counts only the part after its anchor. */
  intervals?: { from: string; to: string }[];
}

/** Intervals that ended before the claim's own activity anchor can no longer count toward liveness; nothing else is dropped. */
function pruneIntervals(list: { from: string; to: string }[], claim: Claim): { from: string; to: string }[] {
  const anchor = Date.parse(claim.last_activity_at);
  if (!Number.isFinite(anchor)) return list;
  return list.filter((iv) => Date.parse(iv.to) > anchor);
}

export interface PendingInvocation {
  stage: string;
  attempt: number;
  head: string;
  run_id: string;
  model: string;
  harness: string;
  kind: "fallback" | "rescue-fallback" | "fresh-after-resume";
  reason: string;
  resumed_session_id?: string;
  fresh_prompt?: boolean;
}

/** Begin (or keep) a hold at `now`; the claim's `last_activity_at` is untouched. */
export function beginHold(claim: Claim, reason: PriorityHoldReason, now: Date): Claim {
  const h = claim.priority_hold;
  if (h && h.held_since !== null) return { ...claim, priority_hold: { ...h, reason } };
  return { ...claim, priority_hold: { held_since: now.toISOString(), reason, accumulated_ms: h?.accumulated_ms ?? 0, ...(h?.intervals ? { intervals: h.intervals } : {}) } };
}

/** End the current hold, folding its duration into the accumulated total, less `overlapMs` already excluded as host downtime. */
export function endHold(claim: Claim, now: Date, overlapMs = 0): Claim {
  const h = claim.priority_hold;
  if (!h || h.held_since === null) return claim;
  const add = Math.max(0, now.getTime() - Date.parse(h.held_since) - overlapMs);
  return { ...claim, priority_hold: { ...h, held_since: null, accumulated_ms: h.accumulated_ms + add, closed_at: now.toISOString(),
    intervals: pruneIntervals([...(h.intervals ?? []), { from: h.held_since, to: now.toISOString() }], claim) } };
}

/** Real activity (an invocation that started, or a transition) clears the hold record. */
export function clearHold(claim: Claim): Claim {
  const { priority_hold: _h, ...rest } = claim;
  return rest;
}

/**
 * Milliseconds of hold time after `since` (the liveness anchor) up to `now`, not already excluded as host downtime:
 * completed holds count only when one ended after the anchor, and `downtimeIn` removes the open hold's overlap.
 */
export function heldMs(claim: Claim, since: Date, now: Date, downtimeIn: (from: Date, to: Date) => number = () => 0): number {
  const h = claim.priority_hold;
  if (!h) return 0;
  let ms = 0;
  if (h.intervals) {
    // Each completed hold counts only from the anchor on, less the host downtime inside that part (the union of both).
    for (const iv of h.intervals) {
      const from = new Date(Math.max(Date.parse(iv.from), since.getTime()));
      const to = new Date(Math.min(Date.parse(iv.to), now.getTime()));
      if (to.getTime() > from.getTime()) ms += to.getTime() - from.getTime() - downtimeIn(from, to);
    }
  } else ms = h.closed_at === undefined || (h.closed_at !== null && Date.parse(h.closed_at) > since.getTime()) ? h.accumulated_ms : 0;
  if (h.held_since !== null) {
    const from = new Date(Math.max(Date.parse(h.held_since), since.getTime()));
    ms += Math.max(0, now.getTime() - from.getTime() - downtimeIn(from, now));
  }
  return ms;
}

/** The owed invocation, only when stage, attempt and head all match; otherwise `stale` so the caller clears it. */
export function owedInvocation(claim: Claim, stage: string, attempt: number, head: string): { owed: PendingInvocation | null; stale: boolean } {
  const p = claim.pending_invocation;
  if (!p) return { owed: null, stale: false };
  if (p.stage === stage && p.attempt === attempt && p.head === head) return { owed: p, stale: false };
  return { owed: null, stale: true };
}

export interface ReviewRecord {
  pr: number;
  head_sha: string;
  profile: string;
  run_id: string;
  verdict: "approve" | "changes_requested";
  findings_on_pr: ReviewFinding[];
  criteria: CriterionEntry[];
}

export interface StageRunRecord {
  stage: AgentStageName;
  attempt: number;
  run_id: string;
  result: unknown;
  /** The worktree's HEAD when the run started (TI1). */
  start: string;
  security: boolean;
  sensitive: boolean;
  /** Spec 393 AC-5: the model that ran the stage, so a kept result names it as a fresh run does. */
  model?: string;
  /** Exact handed evidence survives replay even if later result accounting removes a record. */
  review_handoff?: { record: ReviewRecord; review: Extract<import('../chain/review-record.ts').ReReview, { handed: true }> } | null;
  /** Spec 011 AC-1: the held work this run's question already saved (its patch) and logged, so a recheck does neither again. */
  held?: { head: string; patch: string | null };
}

export interface Outage {
  since: string;
  count: number;
  last: string;
  retry_at: string;
  alarmed: boolean;
  /** Spec 015 AC-13: the outage passed its ceiling; its failures count as genuine. */
  ceiling?: boolean;
  /** Spec 015 AC-13: the failures since the outage passed its ceiling, and when the first of them was. */
  past_ceiling?: { since: string; failures: number };
}

/** Pre-006 claims carry `securityFinding` and lack the new fields; fill them on read. Pre-034 claims carry `slot`; drop it. */
function parse(text: string): Claim {
  const { slot: _slot, ...c } = JSON.parse(text) as Claim & { slot?: unknown };
  return { ...c, state: normalizeChainState(c.state) };
}

const file = (p: StatePaths, issue: number) => join(p.claims, `${issue}.json`);

export async function writeClaim(p: StatePaths, claim: Claim): Promise<void> {
  const v = validate("claim", claim);
  if (!v.ok) throw new Error(`invalid claim: ${v.errors.join("; ")}`);
  const tmp = file(p, claim.issue) + ".tmp";
  await writeFile(tmp, JSON.stringify(claim, null, 2));
  await rename(tmp, file(p, claim.issue));
}

export async function readClaim(p: StatePaths, issue: number): Promise<Claim | null> {
  try {
    return parse(await readFile(file(p, issue), "utf8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}

export async function listClaims(p: StatePaths): Promise<Claim[]> {
  const names = (await readdir(p.claims)).filter((n) => /^\d+\.json$/.test(n));
  const out: Claim[] = [];
  for (const n of names) {
    let text: string;
    try {
      text = await readFile(join(p.claims, n), "utf8");
    } catch (e) {
      // A chain that ended removed its claim after the directory read: it is no claim, as in readClaim.
      if ((e as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw e;
    }
    out.push(parse(text));
  }
  return out.sort((a, b) => a.issue - b.issue);
}

export async function removeClaim(p: StatePaths, issue: number): Promise<void> {
  await unlink(file(p, issue)).catch((e: NodeJS.ErrnoException) => {
    if (e.code !== "ENOENT") throw e;
  });
}

export async function touchClaim(p: StatePaths, issue: number, patch: Partial<Claim>): Promise<Claim> {
  const c = await readClaim(p, issue);
  if (!c) throw new Error(`no claim for issue ${issue}`);
  const next = { ...c, ...patch, last_activity_at: new Date().toISOString() };
  await writeClaim(p, next);
  return next;
}
