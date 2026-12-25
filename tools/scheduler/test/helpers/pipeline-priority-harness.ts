// Spec 370 AC-8: shared fixture pieces for the priority integration suite. The recorder wraps the production
// coordinator and forwards every call to it; it supplies no admission decision, transition or acknowledgement of its
// own. It only notes, in order, the label of each successful-child-spawn acknowledgement the runner delivers.
import { fakeRigReader } from "./rig.ts";
import { join } from "node:path";
import type { DriverDeps } from "../../src/chain/driver.ts";
import { agentsDir } from "../../src/config.ts";
import { SleepInhibitor } from "../../src/service/inhibit.ts";
import { ServiceLog } from "../../src/service/log.ts";
import type { SchedulerDeps } from "../../src/service/loop.ts";
import type { PipelinePriority } from "../../src/service/pipeline-priority.ts";
import type { StatePaths } from "../../src/state/paths.ts";
import { git } from "./repo-pair.ts";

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

/** The production Scheduler's dependencies over a driver-harness world: the same adapter, mocked GitHub, repository and state. */
export function schedulerDepsOver(dd: DriverDeps, pair: { repo: string; root: string }, paths: StatePaths, slots: number): SchedulerDeps {
  return {
    ...dd, cfg: { ...dd.cfg, firmware: undefined, slots, poll_interval_s: 5 }, paths, agentsDir, repoDir: pair.repo, binDir: join(pair.root, "bin"),
    botLogin: "panelator-pipeline[bot]", serviceLog: new ServiceLog(paths.serviceLog), inhibitor: new SleepInhibitor({ enabled: false }),
    scanChildren: async () => {}, probeHost: async () => null, probeHarness: async () => null,
    fastForward: async () => ({ moved: false, changedPaths: [] }), sleep: async () => {}, monotonic: () => 0, requestRestart: () => {},
    rigEvidence: fakeRigReader(),
    fetchOrigin: async () => { git(pair.repo, "fetch", "-q", "origin"); },
  } as SchedulerDeps;
}
