// Spec 370 AC-8: shared fixture pieces for the priority integration suite. The recorder wraps the production
// coordinator and forwards every call to it; it supplies no admission decision, transition or acknowledgement of its
// own. It only notes, in order, the label of each successful-child-spawn acknowledgement the runner delivers.
import type { PipelinePriority } from "../../src/service/pipeline-priority.ts";

export type PriorityHooks = Pick<PipelinePriority, "mustHold" | "stoppersFor" | "markReady" | "markNotReady" | "settleNotStarted" | "childExited" | "beginLaunch">;

/** Wrap `base` so each successful-spawn acknowledgement is recorded through `record(label())`, then forwarded. */
export function ackRecorder(base: PriorityHooks, label: () => string, record: (entry: string) => void): PriorityHooks {
  return {
    mustHold: (i) => base.mustHold(i),
    stoppersFor: (i) => base.stoppersFor(i),
    markReady: (i) => base.markReady(i),
    markNotReady: (i) => base.markNotReady(i),
    settleNotStarted: (i) => base.settleNotStarted(i),
    childExited: (i) => base.childExited(i),
    beginLaunch: (i) => {
      const grant = base.beginLaunch(i);
      return { ...grant, started: () => { record(label()); grant.started(); }, notStarted: () => grant.notStarted() };
    },
  };
}

/** Explicit reached/release barriers for asynchronous launch preparation (no sleeps): `wait(n)` blocks until `release(n)`. */
export function barriers() {
  const m = new Map<number, { reached: boolean; open: () => void; p: Promise<void> }>();
  const get = (n: number) => {
    let g = m.get(n);
    if (!g) { let open!: () => void; const p = new Promise<void>((r) => { open = r; }); g = { reached: false, open, p }; m.set(n, g); }
    return g;
  };
  return {
    /** Gate issue `n`: its next preparation blocks until released. */
    close: (n: number) => { get(n); },
    /** Called by the preparation of issue `n`; resolves at once for an issue not gated. */
    wait: async (n: number) => { const g = m.get(n); if (!g) return; g.reached = true; await g.p; },
    reached: (n: number) => m.get(n)?.reached ?? false,
    release: (n: number) => { get(n).open(); },
    releaseAll: () => { for (const g of m.values()) g.open(); },
  };
}
