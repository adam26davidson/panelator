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
