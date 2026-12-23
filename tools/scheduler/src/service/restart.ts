// Spec 345: when a self-update restarts the scheduler, and what may still start until it does.
import { issueOfPr } from "../events/merge-watch.ts";
import type { CommitPullRequest } from "../github/types.ts";
import type { Claim } from "../state/claims.ts";
import { schedulerChanged } from "./git.ts";

/** AC-2: an ordinary batch waits this long for the process to be idle before anything restarts it. */
export const BATCH_IDLE_AFTER_MS = 4 * 3600_000;
/** AC-2: from this age on, a batch no longer waits for idleness: no new writing stage starts. */
export const BATCH_DEADLINE_MS = 6 * 3600_000;

export type RestartPhase = "clean" | "batching" | "serving-drain" | "draining";
export type RestartReason = "idle" | "deadline" | "stops-pipeline" | "unknown";

export interface Urgency {
  urgency: "ordinary" | "stops-pipeline" | "unknown";
  prs: number[];
  issues: number[];
  /** Why the urgency is unknown. */
  causes: string[];
}

export interface UrgencyDeps {
  gh: { commitPullRequests(sha: string): Promise<CommitPullRequest[]>; issueLabels(issue: number): Promise<string[]> };
  /** The configured stops-pipeline label. */
  label: string;
}

/**
 * AC-6: whether a relevant fast-forward range holds a fix that stops the pipeline. Every new commit is looked up; a match
 * anywhere promotes the range. What cannot be resolved for a relevant commit, and any failed read, is `unknown`. Never throws.
 */
export async function classifyUpdate(commits: { sha: string; changedPaths: string[] }[] | undefined, d: UrgencyDeps): Promise<Urgency> {
  const prs = new Set<number>();
  const issues = new Set<number>();
  const causes = new Set<string>();
  const labels = new Map<number, Promise<string[]>>();
  /** Each merged PR looked at once: why its originating issue cannot be resolved, or null. */
  const resolved = new Map<number, string | null>();
  let urgent = false;
  const resolve = async (pr: CommitPullRequest): Promise<string | null> => {
    if (pr.labels.includes(d.label)) urgent = true;
    const issue = issueOfPr(pr.head_ref, pr.body);
    if (issue === null) return `PR #${pr.number} names no issue`;
    issues.add(issue);
    let read = labels.get(issue);
    if (!read) labels.set(issue, (read = d.gh.issueLabels(issue)));
    try {
      if ((await read).includes(d.label)) urgent = true;
    } catch (e) {
      // A failed read is unknown even for a commit that needs no restart itself.
      causes.add(`issue #${issue}: ${(e as Error).message}`);
    }
    return null;
  };
  if (!commits?.length) causes.add("no commit range for the update");
  for (const commit of commits ?? []) {
    const relevant = schedulerChanged(commit.changedPaths);
    let merged: CommitPullRequest[];
    try {
      merged = (await d.gh.commitPullRequests(commit.sha)).filter((p) => p.merged);
    } catch (e) {
      causes.add(`commit ${commit.sha}: ${(e as Error).message}`);
      continue;
    }
    if (relevant && !merged.length) causes.add(`commit ${commit.sha} has no merged PR`);
    for (const pr of merged) {
      prs.add(pr.number);
      if (!resolved.has(pr.number)) resolved.set(pr.number, await resolve(pr));
      const cause = resolved.get(pr.number);
      if (relevant && cause && !pr.labels.includes(d.label)) causes.add(cause);
    }
  }
  return { urgency: urgent ? "stops-pipeline" : causes.size ? "unknown" : "ordinary", prs: [...prs], issues: [...issues], causes: [...causes] };
}

/** AC-4: the model stages a serving drain still starts. A conversation turn is not a review. */
const servingStage = (claim: Claim, stage: string | null): boolean =>
  stage === "verify" || stage === "merge" || (stage === "review" && !claim.state.conversation);

const WRITER_STAGES = ["spec", "design", "plan", "implement", "fix", "question-check", "no-change-check"];

/** Whether the claim's next step only applies a transition or pending actions, running no stage. */
const carries = (claim: Claim): boolean => Boolean(claim.pendingActions?.length) || claim.pendingEvent !== undefined;

/** AC-4: whether a serving drain may take the claim's next step. */
export function servingStep(claim: Claim): boolean {
  if (carries(claim)) return true;
  const { stage, resumeStage } = claim.state;
  if (stage === "waiting") return servingStage(claim, resumeStage);
  return servingStage(claim, stage) || stage === "done" || stage === "released" || stage === "abandoned" || stage === "paused" || stage === "blocked";
}

/** Whether the claim's next step runs a model stage a serving drain would not start, and so must wait for (AC-5). */
export function writingStep(claim: Claim): boolean {
  if (carries(claim)) return false;
  const { stage } = claim.state;
  return WRITER_STAGES.includes(stage) || (stage === "review" && Boolean(claim.state.conversation));
}

export interface Work {
  /** A chain drive or standing wake is executing in this process. */
  active: boolean;
  /** A writing stage or standing wake is executing. */
  writers: boolean;
}

export interface RestartSnapshot {
  phase: RestartPhase;
  reason: RestartReason | null;
  first_observed_at: string;
  earliest_at: string;
  deadline_at: string;
  sha: string | null;
  prs: number[];
  issues: number[];
}

export interface RestartPolicyDeps {
  now: () => Date;
  write: (rec: Record<string, unknown>) => void;
  /** AC-7: called once, when admissions are first restricted. */
  onRestrict: () => void;
}

/**
 * The batch of a pending self-update, in memory only: the next process loads the updated checkout, so nothing of it
 * survives a restart. Phases only move forward.
 */
export class RestartPolicy {
  #d: RestartPolicyDeps;
  #phase: RestartPhase = "clean";
  #reason: RestartReason | null = null;
  #first = 0;
  #sha: string | null = null;
  #prs = new Set<number>();
  #issues = new Set<number>();

  constructor(deps: RestartPolicyDeps) {
    this.#d = deps;
  }

  get phase(): RestartPhase { return this.#phase; }
  /** The full admission stop. */
  get draining(): boolean { return this.#phase === "draining"; }
  get restricted(): boolean { return this.#phase === "serving-drain" || this.#phase === "draining"; }
  /** New claims and standing wakes. */
  get admitsNew(): boolean { return !this.restricted; }

  /** AC-4: whether the claim's next step may start. */
  admits(claim: Claim): boolean {
    return this.#phase === "draining" ? false : this.#phase !== "serving-drain" || servingStep(claim);
  }

  /** AC-2: a relevant update. The first fixes the batch's times; later ones join it. */
  observe(sha: string | null): void {
    const first = this.#phase === "clean";
    this.#sha = sha;
    if (first) {
      this.#first = this.#d.now().getTime();
      this.#phase = "batching";
    }
    this.#log(first ? "queued" : "extended");
  }

  /** AC-6: a pipeline-stopping or unresolved update begins the full drain from any phase. */
  promote(u: Urgency): void {
    if (this.#phase === "clean") return;
    for (const n of u.prs) this.#prs.add(n);
    for (const n of u.issues) this.#issues.add(n);
    if (u.urgency === "ordinary") return;
    const causes = u.causes.length ? { causes: u.causes } : {};
    if (this.#phase === "draining") return this.#log("extended", { urgency: u.urgency, ...causes });
    this.#enter("draining", u.urgency, "promoted", causes);
  }

  /** AC-3 to AC-5: applies what the clock and the work in flight now ask for. */
  advance(work: Work): void {
    if (this.#phase === "batching") {
      const age = this.#d.now().getTime() - this.#first;
      if (age >= BATCH_IDLE_AFTER_MS && !work.active) this.#enter("draining", "idle");
      else if (age >= BATCH_DEADLINE_MS) this.#enter("serving-drain", "deadline");
    }
    if (this.#phase === "serving-drain" && !work.writers) this.#enter("draining", this.#reason!);
  }

  snapshot(): RestartSnapshot | undefined {
    if (this.#phase === "clean") return undefined;
    const at = (ms: number) => new Date(ms).toISOString();
    return {
      phase: this.#phase, reason: this.#reason,
      first_observed_at: at(this.#first), earliest_at: at(this.#first + BATCH_IDLE_AFTER_MS), deadline_at: at(this.#first + BATCH_DEADLINE_MS),
      sha: this.#sha, prs: [...this.#prs], issues: [...this.#issues],
    };
  }

  #enter(phase: RestartPhase, reason: RestartReason, event = "phase", extra: Record<string, unknown> = {}): void {
    const wasRestricted = this.restricted;
    this.#phase = phase;
    this.#reason = reason;
    this.#log(event, extra);
    if (!wasRestricted) this.#d.onRestrict();
  }

  #log(event: string, extra: Record<string, unknown> = {}): void {
    this.#d.write({ kind: "restart-batch", event, ...this.snapshot(), ...extra });
  }
}
