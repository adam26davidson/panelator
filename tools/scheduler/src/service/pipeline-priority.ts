// Spec 370: a pipeline-stopping chain's priority. The set of active stoppers is the intersection of the live claims and
// the latest successful issue-label snapshot; an unknown snapshot is never read as an empty one (AC-7).
import type { Claim } from "../state/claims.ts";
import type { StandingDefinition } from "../types.ts";

export interface PriorityState {
  /** False when no label snapshot has ever been read: competing agent work must wait (AC-7). */
  known: boolean;
  /** Active stopper issue numbers, ordered by claim start, then issue number (AC-1). */
  stoppers: number[];
}

export class PipelinePriority {
  #labels: Map<number, string[]> | null = null;
  #lastSummary = "";
  readonly label: string;
  constructor(label: string) { this.label = label; }

  /** A successful complete listing replaces the snapshot; a failed one (null) keeps the previous. */
  observe(issues: { number: number; labels: string[] }[] | null): void {
    if (issues) this.#labels = new Map(issues.map((i) => [i.number, i.labels]));
  }

  get known(): boolean { return this.#labels !== null; }

  /** `claims` are the nonterminal ones: terminal cleanup keeps no episode alive (AC-1). */
  state(claims: Pick<Claim, "issue" | "started_at">[]): PriorityState {
    if (!this.#labels) return { known: false, stoppers: [] };
    const labels = this.#labels;
    const stoppers = claims
      .filter((c) => labels.get(c.issue)?.includes(this.label))
      .sort((a, b) => a.started_at.localeCompare(b.started_at) || a.issue - b.issue)
      .map((c) => c.issue);
    return { known: true, stoppers };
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
  summary(st: PriorityState, held: { what: string; reason: string }[]): Record<string, unknown> | null {
    if (!st.stoppers.length && !held.length && st.known) { this.#lastSummary = ""; return null; }
    const rec = { kind: "pipeline-priority", known: st.known, stoppers: st.stoppers, held };
    const s = JSON.stringify(rec);
    if (s === this.#lastSummary) return null;
    this.#lastSummary = s;
    return rec;
  }
}
