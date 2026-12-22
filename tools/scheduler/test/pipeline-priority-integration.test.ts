// Spec 370 AC-2, AC-8: the real loop and driver over a scripted harness. The observation is the child's own start marker
// (a file the spawned process writes), the in-memory ordered evidence of a successful spawn; no `buildCommand` order or
// drive-call order is asserted.
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { driveChain } from "../src/chain/driver.ts";
import { initialChainState } from "../src/chain/machine.ts";
import { ensureWorktree } from "../src/runner/worktree.ts";
import { listClaims, writeClaim } from "../src/state/claims.ts";
import { plan, scriptedAdapter } from "./helpers/driver-harness.ts";
import { issue, routes, setup, settled, waitFor, type Drive } from "./helpers/loop-harness.ts";

const STOP = "stops-pipeline";
/** One step of the real driver per claim: the plan run and its transition. */
const oneStep: Drive = async (d, claim, isStopping) => {
  let n = 0;
  return driveChain(d, claim, (c) => (n++ === 0 ? isStopping(c) : true));
};

async function world(labels: Record<number, string[]>, preparationDelayMs: Record<number, number>) {
  const list = [8, 7].map((n) => issue(n, labels[n]));
  const h = await setup(routes(list, { 7: labels[7], 8: labels[8] }), 2, oneStep);
  const log = join(h.pair.root, "spawned.log");
  writeFileSync(log, "");
  const adapter = scriptedAdapter({ plan: [plan, plan] });
  const build = adapter.buildCommand.bind(adapter);
  adapter.buildCommand = (run) => {
    const cmd = build(run);
    return { ...cmd, argv: ["/bin/sh", "-c", 'printf "%s\\n" "$1" >> "$2"; shift 2; exec "$@"', "sh", `${run.issue}:${run.stage}`, log, ...cmd.argv] };
  };
  h.deps.adapterFor = () => adapter;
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
  const spawned = () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : []);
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
});
