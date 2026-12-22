// Spec 370: a pipeline-stopping chain's priority. The set of active stoppers is the intersection of the live claims and
// the latest successful issue-label snapshot; an unknown snapshot is never read as an empty one (AC-7).
import type { Claim } from "../state/claims.ts";
import type { StandingDefinition } from "../types.ts";
import type { ReservationHold } from "../quota/book.ts";

export interface PriorityState {
  /** False when no label snapshot has ever been read: competing agent work must wait (AC-7). */
  known: boolean;
  /** Active stopper issue numbers, ordered by claim start, then issue number (AC-1). */
  stoppers: number[];
}

/** AC-8: a held launch and why: launch order, event-agent holding, unknown priority state, or reserved headroom (with its budget). */
export interface HeldLaunch { what: string; reason: string; budget?: ReservationHold }

export class PipelinePriority {
  #labels: Map<number, string[]> | null = null;
  #lastSummary = "";
  /** Stoppers in order, as last computed by `state`. */
  #order: number[] = [];
  /** Stopper drives whose launch decision is in progress: started, but neither spawned nor ended (AC-2). */
  #deciding = new Map<number, { done: Promise<void>; settle: () => void }>();
  /** Stoppers with a ready launch that no running slot could take this tick (AC-2). */
  #ready = new Set<number>();
  /** Issues whose drive is running: a stopper among them is deciding its next launch whenever none of its runs is live (AC-2). */
  #driving = new Set<number>();
  #held: HeldLaunch[] = [];
  readonly label: string;
  constructor(label: string) { this.label = label; }

  /** A successful complete listing replaces the snapshot; a failed one (null) keeps the previous. */
  observe(issues: { number: number; labels: string[] }[] | null): void {
    // The ready stoppers are kept: a stopper stays ready until it is served or the tick's end finds it no longer ready (AC-2).
    if (issues) this.#labels = new Map(issues.map((i) => [i.number, i.labels]));
  }

  get known(): boolean { return this.#labels !== null; }

  /** `claims` are the nonterminal ones: terminal cleanup keeps no episode alive (AC-1). */
  state(claims: Pick<Claim, "issue" | "started_at">[]): PriorityState {
    const st = this.peek(claims);
    if (st.known) this.#order = st.stoppers;
    return st;
  }

  /** `state` as a pure query: the coordinator's order is left as it is. Only a call with every nonterminal claim may set the order. */
  peek(claims: Pick<Claim, "issue" | "started_at">[]): PriorityState {
    if (!this.#labels) return { known: false, stoppers: [] };
    const labels = this.#labels;
    const stoppers = claims
      .filter((c) => labels.get(c.issue)?.includes(this.label))
      .sort((a, b) => a.started_at.localeCompare(b.started_at) || a.issue - b.issue)
      .map((c) => c.issue);
    return { known: true, stoppers };
  }

  /** AC-5: the stoppers whose owed work a launch of `issue` leaves headroom for: all for ordinary work, the earlier ones for a stopper. */
  reservedFor(issue: number, stoppers: number[]): number[] {
    const own = stoppers.indexOf(issue);
    return own < 0 ? stoppers : stoppers.slice(0, own);
  }

  /** AC-8: a reserved-headroom hold, for the tick's summary. */
  noteBudgetHold(issue: number, stage: string, budget: ReservationHold): void {
    this.#held.push({ what: `issue ${issue} ${stage}`, reason: "reserved-headroom", budget });
  }

  /** Whether the latest snapshot gives the issue the stops-pipeline label. */
  labelled(issue: number): boolean { return this.#labels?.get(issue)?.includes(this.label) ?? false; }

  /** AC-2: a stopper's drive has been started; its launch decision is in progress until `served`. */
  reserve(issue: number): void {
    this.#ready.delete(issue);
    if (this.#deciding.has(issue)) return;
    let settle = () => {};
    const done = new Promise<void>((r) => { settle = r; });
    this.#deciding.set(issue, { done, settle });
  }

  /** AC-2: a drive of `issue` began. A stopper's launch decision is reserved from here, and again after each of its runs ends, until `driveEnded`. */
  driveStarted(issue: number): void {
    this.#driving.add(issue);
    if (this.labelled(issue)) this.reserve(issue);
  }

  /** AC-2: the drive is over: nothing of it starts now. */
  driveEnded(issue: number): void {
    this.#driving.delete(issue);
    this.served(issue);
  }

  /** AC-2: the stopper's child spawned, or its drive established that nothing starts now. Idempotent. */
  served(issue: number): void {
    const d = this.#deciding.get(issue);
    if (!d) return;
    this.#deciding.delete(issue);
    d.settle();
  }

  /** The launch decisions an invocation of `issue` waits for: every stopper's for ordinary work, the earlier stoppers' for a stopper (AC-2, AC-5). */
  #ahead(issue: number): number[] {
    const own = this.#order.indexOf(issue);
    return [...this.#deciding.keys()].filter((n) => n !== issue && (own < 0 || (this.#order.indexOf(n) >= 0 && this.#order.indexOf(n) < own)));
  }

  /**
   * AC-2: the runner's gate before a run directory is made. An invocation waits while a stopper ahead of it is still
   * deciding its launch; its own grant keeps the stopper's reservation until the child spawns or the invocation exits.
   */
  async admit(inv: { issue: number; stage: string; runId: string; standing: boolean }): Promise<{ started(): void; release(): void }> {
    let waited = false;
    for (let ahead = this.#ahead(inv.issue); ahead.length; ahead = this.#ahead(inv.issue)) {
      if (!waited) this.#held.push({ what: inv.standing ? inv.stage : `issue ${inv.issue} ${inv.stage}`, reason: "launch-order" });
      waited = true;
      await Promise.all(ahead.map((n) => this.#deciding.get(n)?.done));
    }
    // The spawn serves the launch. A stopper's run that ends, or never starts, inside a drive leaves that drive deciding
    // its next launch (the security review after the normal one, the fresh run after a failed resume), so the
    // reservation is taken again until the next spawn or the drive's end.
    return {
      started: () => this.served(inv.issue),
      release: () => {
        if (!inv.standing && this.#driving.has(inv.issue) && this.labelled(inv.issue)) this.reserve(inv.issue);
        else this.served(inv.issue);
      },
    };
  }

  /** The ready stoppers no slot could take; an ordinary drive yields for them at its next stage boundary (AC-2). */
  setReady(issues: number[]): void { this.#ready = new Set(issues); }

  /** AC-2: whether the drive of `issue` yields before its next stage, for a ready stopper ahead of it that has no slot. */
  mustYield(issue: number): boolean {
    const held = this.holds(issue);
    if (held) this.#held.push({ what: `issue ${issue}`, reason: "launch-order" });
    return held;
  }

  /**
   * AC-2, AC-6: whether a launch of `issue` is held by launch order now: a stopper ahead of it is ready without a slot,
   * or is deciding its launch. A drive asked before it reserves quota or build space yields instead of waiting.
   */
  holds(issue: number): boolean {
    const own = this.#order.indexOf(issue);
    const before = (n: number) => n !== issue && this.#order.includes(n) && (own < 0 || this.#order.indexOf(n) < own);
    return [...this.#ready].some(before) || this.#ahead(issue).length > 0;
  }

  /** The launch-order holds recorded since the last call, for the tick's summary (AC-8). */
  takeHeld(): HeldLaunch[] {
    const seen = new Set<string>();
    return this.#held.splice(0).filter((h) => !seen.has(h.what) && seen.add(h.what));
  }

  /** The number of the claims' stoppers first; the order of the others is kept (AC-2). */
  prefer<T extends { issue: number }>(items: T[], stoppers: number[]): T[] {
    if (!stoppers.length) return items;
    const rank = (i: T) => { const k = stoppers.indexOf(i.issue); return k < 0 ? stoppers.length : k; };
    return items.map((v, i) => ({ v, i })).sort((a, b) => rank(a.v) - rank(b.v) || a.i - b.i).map((x) => x.v);
  }

  /** AC-3 and AC-7: an event-subscribing standing agent (not infra health) waits for the episode; with the labels unknown, every non-infra agent does. */
  holdsStanding(def: Pick<StandingDefinition, "input" | "trigger">, st: PriorityState): "event-agent" | "unknown-priority" | null {
    if (def.input === "infra-health-input") return null;
    if (!st.known) return "unknown-priority";
    return st.stoppers.length && (def.trigger.events?.length ?? 0) > 0 ? "event-agent" : null;
  }

  /** AC-8: one bounded summary per changed decision; null when it repeats the last. */
  summary(st: PriorityState, held: HeldLaunch[]): Record<string, unknown> | null {
    if (!st.stoppers.length && !held.length && st.known) { this.#lastSummary = ""; return null; }
    const rec = { kind: "pipeline-priority", known: st.known, stoppers: st.stoppers, held };
    const s = JSON.stringify(rec);
    if (s === this.#lastSummary) return null;
    this.#lastSummary = s;
    return rec;
  }
}
