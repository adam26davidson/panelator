// Spec 370 AC-2, AC-8: the real loop and driver over a scripted harness. The observation is the in-memory ordered record
// of the successful-child-spawn acknowledgement the runner forwards to the launch grant (issue and stage); no `buildCommand`
// order or drive-call order is asserted.
import { describe, expect, it } from "vitest";
import { driveChain } from "../src/chain/driver.ts";
import { initialChainState } from "../src/chain/machine.ts";
import { ensureWorktree } from "../src/runner/worktree.ts";
import { listClaims, writeClaim } from "../src/state/claims.ts";
import { plan, scriptedAdapter } from "./helpers/driver-harness.ts";
import { issue, routes, setup, settled, waitFor, type Drive } from "./helpers/loop-harness.ts";

const STOP = "stops-pipeline";
/** One step of the real driver per claim: the plan run and its transition. */
const acks: string[] = [];
const oneStep: Drive = async (d, claim, isStopping) => {
  let n = 0;
  // Record each successful-spawn acknowledgement in memory, in order, on its way to the coordinator.
  const base = d.priority;
  const priority = base && {
    mustHold: (i: number | null) => base.mustHold(i), childExited: (i: number) => base.childExited(i), stoppersFor: (i: number | null) => base.stoppersFor(i),
    markReady: (i: number) => base.markReady(i), markNotReady: (i: number) => base.markNotReady(i), settleNotStarted: (i: number) => base.settleNotStarted(i),
    beginLaunch: (i: number | null) => {
      const g = base.beginLaunch(i);
      return { started: () => { acks.push(`${claim.issue}:${claim.state.stage}`); g.started(); }, notStarted: () => g.notStarted() };
    },
  };
  return driveChain({ ...d, ...(priority ? { priority: priority as never } : {}) }, claim, (c) => (n++ === 0 ? isStopping(c) : true));
};

async function world(labels: Record<number, string[]>, preparationDelayMs: Record<number, number>) {
  const list = [8, 7].map((n) => issue(n, labels[n]));
  const h = await setup(routes(list, { 7: labels[7], 8: labels[8] }), 2, oneStep);
  acks.length = 0;
  h.deps.adapterFor = () => scriptedAdapter({ plan: [plan, plan] });
  // The preparation of a claim's launch (the host-space read) is asynchronous and slower for some issues.
  h.deps.freeSpace = async (path: string) => {
    const n = Number(/issue-(\d+)/.exec(path)?.[1]);
    if (preparationDelayMs[n]) await new Promise((r) => setTimeout(r, preparationDelayMs[n]));
    return { bytes: 20 * 2 ** 30, inodes: 1e6 };
  };
  for (const n of [7, 8]) {
    const wt = await ensureWorktree(h.pair.repo, h.pair.worktrees, n);
    await writeClaim(h.paths, { issue: n, state: { ...initialChainState(n), stage: "plan" }, worktree: wt.path, started_at: `2026-10-12T1${n === 8 ? 1 : 0}:00:00Z`, last_activity_at: h.deps.now().toISOString(), run_id: null });
  }
  const spawned = () => [...acks];
  return { ...h, spawned, list };
}

describe("a pipeline-stopping chain's launch is served before a competing one (spec 370 AC-2)", () => {
  it("does not spawn the ordinary child before the stopper's, even when the stopper's preparation is slow and the ordinary one fast", async () => {
    const w = await world({ 7: ["validated", "in-progress", "class:product"], 8: ["validated", "in-progress", "class:product", STOP] }, { 8: 400 });
    await w.s.tick();
    // The ordinary claim is not launched while the stopper's launch is unserved.
    expect(w.spawned()).toEqual([]);
    await waitFor({ "the stopper's child spawned": () => w.spawned().length === 1 });
    expect(w.spawned()).toEqual(["8:plan"]);
    await settled(w.s);
    // The stopper's fix is on its way; its label goes (or it merges): the episode ends at the next label read.
    (w.list[0] as { labels: unknown[] }).labels = w.list[0].labels.filter((l: { name: string }) => l.name !== STOP);
    await w.s.tick();
    await waitFor({ "the ordinary child spawned": () => w.spawned().length === 2 });
    expect(w.spawned()).toEqual(["8:plan", "7:plan"]);
    await settled(w.s);
    // No new initial claim and no hold-induced release: both claims are the ones that were there.
    expect((await listClaims(w.paths)).map((c) => c.issue).sort()).toEqual([7, 8]);
  }, 60_000);

  it("launches both claims in the same tick when no issue carries the label (ordinary control)", async () => {
    const w = await world({ 7: ["validated", "in-progress", "class:product"], 8: ["validated", "in-progress", "class:product"] }, { 8: 400 });
    await w.s.tick();
    await waitFor({ "both children spawned": () => w.spawned().length === 2 });
    expect(w.spawned().sort()).toEqual(["7:plan", "8:plan"]);
    await settled(w.s);
  }, 60_000);

  it("a held ordinary launch keeps its stage, attempt and claim, and is not marked waiting or failed", async () => {
    const w = await world({ 7: ["validated", "in-progress", "class:product"], 8: ["validated", "in-progress", "class:product", STOP] }, { 8: 300 });
    await w.s.tick();
    const ordinary = (await listClaims(w.paths)).find((c) => c.issue === 7)!;
    expect(ordinary.state.stage).toBe("plan");
    expect(ordinary.state.attempt).toBe(initialChainState(7).attempt);
    expect(ordinary.state.chainFailures ?? null).toBeNull();
    await settled(w.s);
  }, 60_000);

  it("a stopper whose child fails to spawn sends no acknowledgement and returns the grant, so the ordinary claim goes next tick", async () => {
    const w = await world({ 7: ["validated", "in-progress", "class:product"], 8: ["validated", "in-progress", "class:product", STOP] }, {});
    const adapter = scriptedAdapter({ plan: [plan, plan] });
    const build = adapter.buildCommand.bind(adapter);
    adapter.buildCommand = (run) => (run.issue === 8 ? { ...build(run), argv: ["/nonexistent/panelator-binary"] } : build(run));
    w.deps.adapterFor = () => adapter;
    w.allowErrors(/.*/);
    await w.s.tick();
    await settled(w.s);
    expect(w.spawned()).not.toContain("8:plan");
    await w.s.tick();
    await waitFor({ "the ordinary child spawned": () => w.spawned().includes("7:plan") });
    await settled(w.s);
  }, 60_000);
});
