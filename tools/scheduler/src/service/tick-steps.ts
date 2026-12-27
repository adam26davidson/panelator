/** Spec 343 AC-7: where a tick's time went. The names and their meaning are the spec's table. */
export type TickStep =
  | "start" | "host-paused" | "fetch" | "children" | "merges" | "sweep" | "credentials" | "lane" | "claims" | "listing"
  | "paused" | "blocked" | "aws" | "firmware" | "standing" | "shortlist" | "claim" | "end";

export interface StepTime {
  step: TickStep;
  ms: number;
}

const REPORTED = 5;
const MIN_MS = 1000;

/** Charges every moment since construction to exactly one step, on the monotonic clock it is given. */
export class TickSteps {
  #monotonic: () => number;
  /** In the order each step was first entered, which breaks ties. */
  #times = new Map<TickStep, number>();
  #current: TickStep;
  #since: number;
  #ended = false;

  constructor(monotonic: () => number, first: TickStep = "start") {
    this.#monotonic = monotonic;
    this.#current = first;
    this.#since = monotonic();
    this.#times.set(first, 0);
  }

  #charge(): void {
    if (this.#ended) return;
    const now = this.#monotonic();
    this.#times.set(this.#current, this.#times.get(this.#current)! + now - this.#since);
    this.#since = now;
  }

  /** Returns the step left, so a step entered from inside another can go back to it. */
  enter(step: TickStep): TickStep {
    this.#charge();
    const left = this.#current;
    this.#current = step;
    if (!this.#times.has(step)) this.#times.set(step, 0);
    return left;
  }

  end(): void {
    this.#charge();
    this.#ended = true;
  }

  slowest(): StepTime[] {
    return [...this.#times].map(([step, ms]) => ({ step, ms })).filter((s) => s.ms >= MIN_MS).sort((a, b) => b.ms - a.ms).slice(0, REPORTED);
  }
}
