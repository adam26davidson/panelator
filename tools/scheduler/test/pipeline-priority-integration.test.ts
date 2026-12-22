// Spec 370 AC-2, AC-8: the real loop and driver over a scripted harness. The observation is the in-memory ordered record
// of the successful-child-spawn acknowledgement the runner forwards to the launch grant (issue and stage); no `buildCommand`
// order or drive-call order is asserted.
import { describe, expect, it } from "vitest";
import { driveChain, step } from "../src/chain/driver.ts";
import type { StageRun } from "../src/adapters/types.ts";
import { PipelinePriority } from "../src/service/pipeline-priority.ts";
import { approve, commitIn, ghRoutes, impl, setup as driverSetup, spec } from "./helpers/driver-harness.ts";
import { git, withTopDesign } from "./helpers/repo-pair.ts";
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

// A sensitive stopper through its issue-PR review pair, while an ordinary drive reaches its own launch boundary in the
// window where the stopper prepares its security review. Both worlds use the real driver and runner over a scripted
// harness and share one coordinator. The observation is the ordered successful-spawn acknowledgement.
describe("a sensitive stopper's review pair is served before an ordinary drive's next launch (spec 370 AC-2, AC-8)", () => {
  const FILE = "backend/x/auth/y.txt";
  // The ordinary world's issue is 7 inside its own driver; the shared coordinator knows it as 8.
  const asOrdinary = (p: PipelinePriority) => ({
    mustHold: (i: number | null) => p.mustHold(i === 7 ? 8 : i), stoppersFor: (i: number | null) => p.stoppersFor(i === 7 ? 8 : i),
    markReady: (i: number) => p.markReady(i === 7 ? 8 : i), markNotReady: (i: number) => p.markNotReady(i === 7 ? 8 : i), settleNotStarted: (i: number) => p.settleNotStarted(i === 7 ? 8 : i),
    childExited: (i: number) => p.childExited(i === 7 ? 8 : i), beginLaunch: (i: number | null) => p.beginLaunch(i === 7 ? 8 : i),
  });

  const world = async (stopperLabelled: boolean) => {
    const rec: string[] = [];
    const p = new PipelinePriority();
    let origin = "";
    let merged = false;
    let securityPrep = false;
    let ordinaryStep: Promise<unknown> | null = null;
    const a = await driverSetup(
      () => ({ plan: [{ verdict: "ready", domain: "backend", tasks: [{ id: "T1", description: "d", files: [FILE] }] }], implement: [(r: StageRun) => {
        commitIn(r.worktree, { [FILE]: "work\n" }, "work");
        git(r.worktree, "push", "-q", "-u", "origin", "issue-7");
        return impl(git(r.worktree, "rev-parse", "HEAD").trim());
      }], review: [approve, approve] }),
      (sha) => [
        { method: "GET", path: /^\/repos\/o\/r\/pulls\/9$/, reply: () => ({ body: { number: 9, user: { login: "panelator-pipeline[bot]" }, base: { ref: "main" }, head: { ref: "issue-7", sha: git(origin, "rev-parse", "issue-7").trim() }, html_url: "u", body: "", mergeable: true, mergeable_state: "blocked", merged, state: merged ? "closed" : "open" } }) },
        { method: "PUT", path: /^\/repos\/o\/r\/pulls\/9\/merge$/, reply: () => { merged = true; return { body: { merged: true, message: "ok" } }; } },
        ...ghRoutes(sha),
      ],
      (pair) => { origin = pair.origin; },
      withTopDesign({ "a.txt": "a\n", "specs/010-thing/spec.md": spec.replace("- `schemas/thing.json`", `- \`${FILE}\``) }, "specs/010-thing/spec.md"),
    );
    const b = await driverSetup(() => ({ plan: [plan] }));
    b.claim.state = { ...b.claim.state, stage: "plan" };
    // the labels are known; the stopper (issue 7 in world a) and the ordinary claim (issue 8, as the coordinator names it) are live
    const claims = [{ issue: 7, started_at: "2026-10-01T00:00:00Z", state: { stage: "plan" } }, { issue: 8, started_at: "2026-10-01T01:00:00Z", state: { stage: "plan" } }] as never[];
    p.observe({ ok: true, labelled: new Set(stopperLabelled ? [7] : []) }, claims);

    // Acknowledgements of both worlds, in order, labelled with the stage and review profile being launched.
    const label = (who: string, adapter: { buildCommand: (r: StageRun) => unknown }, last: { v: string }) => {
      const build = adapter.buildCommand.bind(adapter);
      adapter.buildCommand = (r: StageRun) => { last.v = `${who}:${r.stage}${r.profile?.name === "security" ? ":security" : ""}`; return build(r); };
    };
    const lastA = { v: "" };
    const lastB = { v: "" };
    label("stopper", a.adapter, lastA);
    label("ordinary", b.adapter, lastB);
    const tap = (base: ReturnType<typeof asOrdinary> | PipelinePriority, last: { v: string }) => ({
      mustHold: (i: number | null) => base.mustHold(i), stoppersFor: (i: number | null) => base.stoppersFor(i), markReady: (i: number) => base.markReady(i),
      markNotReady: (i: number) => base.markNotReady(i), settleNotStarted: (i: number) => base.settleNotStarted(i), childExited: (i: number) => base.childExited(i),
      beginLaunch: (i: number | null) => { const g = base.beginLaunch(i); return { started: () => { rec.push(last.v); g.started(); }, notStarted: () => g.notStarted() }; },
    });
    a.deps.priority = tap(p, lastA) as never;
    b.deps.priority = tap(asOrdinary(p), lastB) as never;
    // the normal review's child has ended once the next review's preparation begins: start the ordinary step inside that window
    const baseFree = a.deps.freeSpace!;
    a.deps.freeSpace = async (path: string) => {
      if (securityPrep && !ordinaryStep) ordinaryStep = step(b.deps, b.claim).then((r) => { rec.push(`ordinary-step:${r.status}`); return r; });
      if (securityPrep) await new Promise((r) => setTimeout(r, 150));
      return baseFree(path);
    };
    const judge = a.adapter.judge.bind(a.adapter);
    a.adapter.judge = (...args: Parameters<typeof judge>) => { if (lastA.v === "stopper:review") securityPrep = true; return judge(...args); };
    return { a, b, p, rec, ordinaryStep: () => ordinaryStep };
  };

  it("holds the ordinary drive while the stopper's security review prepares, then runs it once the stopper is done", async () => {
    const w = await world(true);
    const final = await driveChain(w.a.deps, w.a.claim, () => false);
    expect(final.state.stage).toBe("done");
    const held = (await w.ordinaryStep()) as { status: string; claim: { priority_hold?: { reason: string } } };
    // the ordinary drive's attempt to launch inside the window was held: no run, a priority hold, nothing waiting
    expect(held.status).toBe("waiting");
    expect(held.claim.priority_hold).toMatchObject({ reason: "launch-order" });
    expect(w.b.adapter.ran).toEqual([]);
    // both review passes ran for the sensitive diff, and every stopper launch was acknowledged before the ordinary one
    expect(w.rec.filter((r) => r.startsWith("stopper:"))).toEqual(["stopper:plan", "stopper:implement", "stopper:review", "stopper:review:security"]);
    expect(w.rec.filter((r) => r.startsWith("ordinary:"))).toEqual([]);
    // the episode over, the held ordinary stage launches once
    w.p.observe({ ok: true, labelled: new Set() }, []);
    const next = await step(w.b.deps, held.claim as never);
    expect(w.b.adapter.ran).toHaveLength(1);
    expect(next.claim.priority_hold).toBeUndefined();
    expect(w.rec.at(-1)).toBe("ordinary:plan");
  }, 120_000);

  it("ordinary control: with no label the ordinary drive launches inside the same window", async () => {
    const w = await world(false);
    const final = await driveChain(w.a.deps, w.a.claim, () => false);
    expect(final.state.stage).toBe("done");
    await w.ordinaryStep();
    expect(w.b.adapter.ran).toHaveLength(1);
    expect(w.rec).toContain("ordinary:plan");
    expect(w.rec.indexOf("ordinary:plan")).toBeLessThan(w.rec.indexOf("stopper:review:security"));
  }, 120_000);
});
