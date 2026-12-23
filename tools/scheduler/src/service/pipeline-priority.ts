import type { Claim } from "../state/claims.ts";
import { ENDED } from "../chain/machine.ts";

/**
 * Spec 370: the pipeline-priority coordinator. In memory only: after a restart it is rebuilt from the live claims and the
 * issue labels. Nothing in it waits on another drive; a launch that may not start yields and is reconsidered later.
 */

export type HoldReason = "launch-order" | "event-agent" | "unknown-priority-state" | "reserved-headroom";
export type Opportunity = "unserved" | "child-running" | "not-ready";

/** What the driver, the runner and the standing code import: the admission of one claim's launches. */
export interface LaunchGrant {
  /** The child's successful spawn: the opportunity is served. */
  started(): void;
  /** The launch did not start (idempotent): returns the reservation on every non-starting exit. */
  notStarted(): void;
}
export interface PriorityAdmission {
  /** Null when the candidate may launch now, otherwise why it is held. */
  mustHold(issue: number | null): HoldReason | null;
  /** Reserve the launch decision of a stopper (a grant for any other candidate is a no-op). */
  beginLaunch(issue: number | null): LaunchGrant;
  /** A child of this claim closed: a stopper whose drive continues is unserved again, synchronously. */
  childExited(issue: number): void;
  /** The ordered stopper issue numbers ahead of (or, for an ordinary candidate, all of) the candidate. */
  stoppersFor(issue: number | null): number[];
  /** A ready next launch of this claim (an agent stage was reached). */
  markReady(issue: number): void;
  /** Not an opportunity now: a quota or outage wait, a slot-free stage, a pending CI check. */
  markNotReady(issue: number): void;
  /** The ordinary launch decision established that nothing started: serves an unserved opportunity as not startable now. */
  settleNotStarted(issue: number): void;
}

export interface HeldRecord { candidate: string; reason: HoldReason }
export interface PrioritySummary { kind: "priority"; known: boolean; stoppers: number[]; held: HeldRecord[] }

export type LabelSnapshot = { ok: true; labelled: ReadonlySet<number> } | { ok: false; error: string };
type LiveClaim = Pick<Claim, "issue" | "started_at"> & { state: Pick<Claim["state"], "stage">; pendingActions?: unknown[]; pendingEvent?: { type: string } | null };

/** A claim restored from a paused or blocked record still has that stage, with the answered or unblocked event to apply: it is live. */
const restored = (c: LiveClaim): boolean => c.pendingEvent?.type === "answered" || c.pendingEvent?.type === "unblocked";
const nonterminal = (c: LiveClaim): boolean => (!ENDED.includes(c.state.stage) || restored(c)) && !c.pendingActions?.length;

export class PipelinePriority implements PriorityAdmission {
  #labelled: ReadonlySet<number> | null = null;
  #order: number[] = [];
  #state = new Map<number, Opportunity>();
  #lastSummary = "";
  lastError: string | null = null;

  /** Label knowledge plus the live claims. A failed refresh keeps the previous labels; it never means "none". */
  observe(snapshot: LabelSnapshot, claims: readonly LiveClaim[]): void {
    if (snapshot.ok) {
      this.#labelled = snapshot.labelled;
      this.lastError = null;
    } else {
      this.lastError = snapshot.error;
    }
    this.#rebuild(claims);
  }

  /** The live claims changed (a step ended or advanced one): the active set follows, with the label knowledge as it was. */
  reconcile(claims: readonly LiveClaim[]): void { this.#rebuild(claims); }

  /** The claims that ended are dropped even when the refresh failed. */
  #rebuild(claims: readonly LiveClaim[]): void {
    const labelled = this.#labelled ?? new Set<number>();
    const live = claims.filter((c) => nonterminal(c) && labelled.has(c.issue));
    live.sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at) || a.issue - b.issue);
    this.#order = live.map((c) => c.issue);
    for (const k of [...this.#state.keys()]) if (!this.#order.includes(k)) this.#state.delete(k);
    for (const i of this.#order) if (!this.#state.has(i)) this.#state.set(i, "unserved");
  }

  /** A labelled issue claimed this tick joins the active set as soon as its claim is written. */
  claimWritten(claim: LiveClaim, labelledNow: boolean): void {
    if (!labelledNow || !nonterminal(claim) || this.#order.includes(claim.issue)) return;
    this.#labelled = new Set([...(this.#labelled ?? []), claim.issue]);
    this.#order.push(claim.issue);
    this.#state.set(claim.issue, "unserved");
  }

  /** Whether the latest successful snapshot labels this issue (also for an issue with no live claim). */
  isLabelled(issue: number): boolean { return this.#labelled?.has(issue) ?? false; }
  known(): boolean { return this.#labelled !== null; }
  stoppers(): number[] { return [...this.#order]; }
  isStopper(issue: number | null): boolean { return issue !== null && this.#order.includes(issue); }
  opportunity(issue: number): Opportunity | undefined { return this.#state.get(issue); }
  mayClaimNew(): boolean { return this.known() && this.#order.length === 0; }

  /** An event-subscribing standing agent (not infra health) is held while a stopper is active or labels are unknown. */
  standingHeld(def: { input?: string; trigger: { schedule?: string; events?: string[] } }): boolean {
    if (!def.trigger.events?.length || def.input === "infra-health-input") return false;
    return !this.known() || this.#order.length > 0;
  }

  stoppersFor(issue: number | null): number[] {
    if (issue === null) return [...this.#order];
    const at = this.#order.indexOf(issue);
    return at < 0 ? [...this.#order] : this.#order.slice(0, at);
  }

  mustHold(issue: number | null): HoldReason | null {
    if (!this.known()) return "unknown-priority-state";
    return this.stoppersFor(issue).some((s) => this.#state.get(s) === "unserved") ? "launch-order" : null;
  }

  markReady(issue: number): void {
    if (this.#state.has(issue) && this.#state.get(issue) === "not-ready") this.#state.set(issue, "unserved");
  }
  /** A quota or outage wait, a slot-free stage or a pending CI check: not an opportunity now. */
  markNotReady(issue: number): void {
    if (this.#state.has(issue)) this.#state.set(issue, "not-ready");
  }

  beginLaunch(issue: number | null): LaunchGrant {
    if (issue === null || !this.#state.has(issue)) return { started() {}, notStarted() {} };
    let done = false;
    const settle = (next: Opportunity) => {
      if (done) return;
      done = true;
      // A grant that never started only serves an opportunity that is still unserved.
      if (this.#state.has(issue) && (next === "child-running" || this.#state.get(issue) === "unserved")) this.#state.set(issue, next);
    };
    return {
      started: () => settle("child-running"),
      // The ordinary launch decision established it cannot start now (wait, defer, failure): not an opportunity until ready again.
      notStarted: () => settle("not-ready"),
    };
  }

  settleNotStarted(issue: number): void {
    if (this.#state.get(issue) === "unserved") this.#state.set(issue, "not-ready");
  }

  childExited(issue: number): void {
    if (this.#state.get(issue) === "child-running") this.#state.set(issue, "unserved");
  }

  /** One bounded summary per changed decision; an unchanged decision writes nothing. */
  summary(held: HeldRecord[]): PrioritySummary | null {
    if (!this.#order.length && !held.length && this.known()) { this.#lastSummary = ""; return null; }
    const s: PrioritySummary = { kind: "priority", known: this.known(), stoppers: this.stoppers(), held };
    const key = JSON.stringify(s);
    if (key === this.#lastSummary) return null;
    this.#lastSummary = key;
    return s;
  }
}
