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
import { ackRecorder, barriers, schedulerDepsOver, type PriorityHooks } from "./helpers/pipeline-priority-harness.ts";
import { issue, routes, setup, settled, waitFor, claimedPayloads, ME, BOT_LOGIN, comment, pausedState, record, type Drive } from "./helpers/loop-harness.ts";
import { pageLink, type Route } from "./helpers/mock-github.ts";
import { Scheduler } from "../src/service/loop.ts";
import { openIndex } from "../src/events/index.ts";

const STOP = "stops-pipeline";
/** One step of the real driver per claim: the plan run and its transition. */
const acks: string[] = [];
let steps = 1;
const oneStep: Drive = async (d, claim, isStopping) => {
  let n = 0;
  // Record each successful-spawn acknowledgement in memory, in order, on its way to the coordinator.
  const priority = d.priority && ackRecorder(d.priority, () => `${claim.issue}:${claim.state.stage}`, (e) => acks.push(e));
  return driveChain({ ...d, ...(priority ? { priority: priority as never } : {}) }, claim, (c) => (n++ < steps ? isStopping(c) : true));
};

async function world(labels: Record<number, string[]>, gated: number[]) {
  const gate = barriers();
  for (const n of gated) gate.close(n);
  const list = [8, 7].map((n) => issue(n, labels[n]));
  const h = await setup(routes(list, { 7: labels[7], 8: labels[8] }), 2, oneStep);
  acks.length = 0;
  steps = 1;
  h.deps.adapterFor = () => scriptedAdapter({ plan: [plan, plan] });
  // The preparation of a claim's launch (the host-space read) is asynchronous and blocks on a barrier for a gated issue.
  h.deps.freeSpace = async (path: string) => {
    await gate.wait(Number(/issue-(\d+)/.exec(path)?.[1]));
    return { bytes: 20 * 2 ** 30, inodes: 1e6 };
  };
  for (const n of [7, 8]) {
    const wt = await ensureWorktree(h.pair.repo, h.pair.worktrees, n);
    await writeClaim(h.paths, { issue: n, state: { ...initialChainState(n), stage: "plan" }, worktree: wt.path, started_at: `2026-10-12T1${n === 8 ? 1 : 0}:00:00Z`, last_activity_at: h.deps.now().toISOString(), run_id: null });
  }
  const spawned = () => [...acks];
  const holdOf = async (n: number) => (await listClaims(h.paths)).find((c) => c.issue === n)?.priority_hold;
  return { ...h, spawned, list, gate, holdOf };
}

describe("a pipeline-stopping chain's launch is served before a competing one (spec 370 AC-2)", () => {
  it("does not spawn the ordinary child before the stopper's, even when the stopper's preparation is slow and the ordinary one fast", async () => {
    const w = await world({ 7: ["validated", "in-progress", "class:product"], 8: ["validated", "in-progress", "class:product", STOP] }, [8]);
    await w.s.tick();
    // The stopper's preparation is blocked on its barrier and the ordinary claim has reached its launch boundary: held.
    await waitFor({ "the stopper is preparing": () => w.gate.reached(8), "the ordinary launch is held": async () => (await w.holdOf(7))?.reason === "launch-order" });
    expect(w.spawned()).toEqual([]);
    w.gate.release(8);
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
    const w = await world({ 7: ["validated", "in-progress", "class:product"], 8: ["validated", "in-progress", "class:product"] }, [8]);
    await w.s.tick();
    // control: the ordinary child spawns while the other claim is still preparing, so the barrier is what held it above
    await waitFor({ "the ordinary child spawned past the barrier": () => w.spawned().includes("7:plan") && w.gate.reached(8) });
    w.gate.release(8);
    await waitFor({ "both children spawned": () => w.spawned().length === 2 });
    expect(w.spawned().sort()).toEqual(["7:plan", "8:plan"]);
    await settled(w.s);
  }, 60_000);

  it("a held ordinary launch keeps its stage, attempt and claim, and is not marked waiting or failed", async () => {
    const w = await world({ 7: ["validated", "in-progress", "class:product"], 8: ["validated", "in-progress", "class:product", STOP] }, [8]);
    await w.s.tick();
    await waitFor({ "the stopper is preparing": () => w.gate.reached(8), "the ordinary launch is held": async () => (await w.holdOf(7))?.reason === "launch-order" });
    const ordinary = (await listClaims(w.paths)).find((c) => c.issue === 7)!;
    expect(ordinary.state.stage).toBe("plan");
    expect(ordinary.state.attempt).toBe(initialChainState(7).attempt);
    expect(ordinary.state.chainFailures ?? null).toBeNull();
    w.gate.release(8);
    await settled(w.s);
  }, 60_000);

  it("a stopper whose child fails to spawn sends no acknowledgement and returns the grant, so the ordinary claim goes next tick", async () => {
    const w = await world({ 7: ["validated", "in-progress", "class:product"], 8: ["validated", "in-progress", "class:product", STOP] }, []);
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
    const tap = (base: PriorityHooks, last: { v: string }) => ackRecorder(base, () => last.v, (e) => rec.push(e));
    a.deps.priority = tap(p, lastA) as never;
    b.deps.priority = tap(asOrdinary(p), lastB) as never;
    // the normal review's child has ended once the next review's preparation begins: start the ordinary step inside that window
    const baseFree = a.deps.freeSpace!;
    a.deps.freeSpace = async (path: string) => {
      // the ordinary drive reaches its next invocation boundary now, while the stopper's launch is preparing (awaited, no sleep)
      if (securityPrep && !ordinaryStep) { ordinaryStep = step(b.deps, b.claim).then((r) => { rec.push(`ordinary-step:${r.status}`); return r; }); await ordinaryStep; }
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

// Spec 370 AC-8 I-1 (driver level): one labelled stopper that starts from a MISSING spec runs the spec track (spec write,
// spec PR, normal and security review of a spec PR whose diff changes the parent design's Children section, merge) and
// then the issue track (plan, implement, normal and security review of a sensitive diff, merge) through the real driver
// and runner. An ordinary drive reaches its next invocation boundary in each security-review preparation window.
describe("one stopper's two-track journey from a missing spec (spec 370 AC-8 I-1, driver level)", () => {
  const FILE = "backend/x/auth/y.txt";
  const PARENT = "docs/delivery-system-design.md"; // a top design, so a Children-only change is in the spec PR's scope and is sensitive
  const SPEC = "specs/010-thing/spec.md";
  const parentBefore = "# Delivery system design\n\n## Children\n\n- `docs/designs/other.md`\n";
  const parentAfter = `${parentBefore}- \`${SPEC}\`\n`;
  const asOrdinary = (p: PipelinePriority) => ({
    mustHold: (i: number | null) => p.mustHold(i === 7 ? 8 : i), stoppersFor: (i: number | null) => p.stoppersFor(i === 7 ? 8 : i),
    markReady: (i: number) => p.markReady(i === 7 ? 8 : i), markNotReady: (i: number) => p.markNotReady(i === 7 ? 8 : i), settleNotStarted: (i: number) => p.settleNotStarted(i === 7 ? 8 : i),
    childExited: (i: number) => p.childExited(i === 7 ? 8 : i), beginLaunch: (i: number | null) => p.beginLaunch(i === 7 ? 8 : i),
  });

  const world = async (stopperLabelled: boolean) => {
    const rec: string[] = [];
    const merges: { pr: number; head: string; before: string[] }[] = [];
    const heldWindows: { status: string; hold: unknown; ran: number }[] = [];
    const p = new PipelinePriority();
    let origin = "";
    let merged12 = false;
    let merged9 = false;
    let window = false;
    let ordinary: Awaited<ReturnType<typeof step>> | null = null;
    const specText = spec.replace("Parent: docs/top.md", `Parent: ${PARENT}`).replace("- `schemas/thing.json`", `- \`${FILE}\``);
    const a = await driverSetup(
      () => ({
        spec: [(r: StageRun) => {
          commitIn(r.worktree, { [SPEC]: specText, [PARENT]: parentAfter }, "spec");
          git(r.worktree, "push", "-q", "-u", "origin", "spec-7");
          return { verdict: "revised", spec_path: SPEC, pr_number: 12, head_sha: git(r.worktree, "rev-parse", "HEAD").trim() };
        }],
        plan: [{ verdict: "ready", domain: "backend", tasks: [{ id: "T1", description: "d", files: [FILE] }] }],
        implement: [(r: StageRun) => {
          commitIn(r.worktree, { [FILE]: "work\n" }, "work");
          git(r.worktree, "push", "-q", "-u", "origin", "issue-7");
          return impl(git(r.worktree, "rev-parse", "HEAD").trim());
        }],
        review: [approve, approve, approve, approve],
      }),
      (sha) => {
        const pr = (n: number, ref: string, isMerged: () => boolean) => ({
          method: "GET" as const, path: new RegExp(`^/repos/o/r/pulls/${n}$`),
          reply: () => ({ body: { number: n, user: { login: "panelator-pipeline[bot]" }, base: { ref: "main" }, head: { ref, sha: git(origin, "rev-parse", ref).trim() }, html_url: "u", body: "", mergeable: true, mergeable_state: "blocked", merged: isMerged(), state: isMerged() ? "closed" : "open" } }),
        });
        return [
          pr(12, "spec-7", () => merged12), pr(9, "issue-7", () => merged9),
          { method: "PUT" as const, path: /^\/repos\/o\/r\/pulls\/12\/merge$/, reply: () => { merges.push({ pr: 12, head: git(origin, "rev-parse", "spec-7").trim(), before: [...rec] }); git(origin, "update-ref", "refs/heads/main", git(origin, "rev-parse", "spec-7").trim()); merged12 = true; return { body: { merged: true, message: "ok" } }; } },
          { method: "PUT" as const, path: /^\/repos\/o\/r\/pulls\/9\/merge$/, reply: () => { merges.push({ pr: 9, head: git(origin, "rev-parse", "issue-7").trim(), before: [...rec] }); merged9 = true; return { body: { merged: true, message: "ok" } }; } },
          // the issue's Spec: line exists from the start but the spec file is not on main
          ...ghRoutes(sha),
        ];
      },
      (pair) => { origin = pair.origin; },
      { "a.txt": "a\n", [PARENT]: parentBefore },
    );
    const b = await driverSetup(() => ({ plan: [plan] }));
    b.claim.state = { ...b.claim.state, stage: "plan" };
    a.claim.state = initialChainState(7, `${SPEC} not found on main`);
    const claims = [{ issue: 7, started_at: "2026-10-01T00:00:00Z", state: { stage: "spec" } }, { issue: 8, started_at: "2026-10-01T01:00:00Z", state: { stage: "plan" } }] as never[];
    p.observe({ ok: true, labelled: new Set(stopperLabelled ? [7] : []) }, claims);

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
    // Each normal review's child has ended once the security review's preparation begins: the ordinary drive reaches its
    // next invocation boundary inside that window, and the stopper's preparation stays slow until it has been answered.
    const baseFree = a.deps.freeSpace!;
    a.deps.freeSpace = async (path: string) => {
      if (window) {
        window = false;
        const ranBefore = b.adapter.ran.length;
        ordinary = await step(b.deps, (ordinary?.claim ?? b.claim) as never);
        heldWindows.push({ status: ordinary.status, hold: ordinary.claim.priority_hold, ran: b.adapter.ran.length - ranBefore });
        rec.push(`ordinary-step:${ordinary.status}`);
      }
      return baseFree(path);
    };
    const judge = a.adapter.judge.bind(a.adapter);
    a.adapter.judge = (...args: Parameters<typeof judge>) => { if (lastA.v === "stopper:review") window = true; return judge(...args); };
    return { a, b, p, rec, merges, heldWindows, ordinary: () => ordinary, origin: () => origin };
  };

  it("serves the stopper's four reviews and both merges before any ordinary launch, holding the ordinary drive in each security window", async () => {
    const w = await world(true);
    const final = await driveChain(w.a.deps, w.a.claim, () => false);
    expect(final.state.stage).toBe("done");
    // four distinct acknowledged review invocations, in order, around the spec and issue tracks
    expect(w.rec.filter((r) => r.startsWith("stopper:"))).toEqual([
      "stopper:spec", "stopper:review", "stopper:review:security", "stopper:plan", "stopper:implement", "stopper:review", "stopper:review:security",
    ]);
    // each pair approved before its own merge: the merge of the spec PR follows exactly its pair, the issue PR's follows the second pair
    expect(w.merges.map((m) => m.pr)).toEqual([12, 9]);
    const stopperOnly = (r: string[]) => r.filter((x) => x.startsWith("stopper:"));
    expect(stopperOnly(w.merges[0].before)).toEqual(["stopper:spec", "stopper:review", "stopper:review:security"]);
    expect(stopperOnly(w.merges[1].before).slice(3)).toEqual(["stopper:plan", "stopper:implement", "stopper:review", "stopper:review:security"]);
    expect(w.merges[0].head).toBe(git(w.origin(), "rev-parse", "spec-7").trim());
    // the ordinary drive was held in both windows: no run, a launch-order hold, nothing spawned
    expect(w.heldWindows).toHaveLength(2);
    for (const h of w.heldWindows) expect(h).toMatchObject({ status: "waiting", hold: expect.objectContaining({ reason: "launch-order" }), ran: 0 });
    expect(w.b.adapter.ran).toEqual([]);
    expect(w.rec.filter((r) => r.startsWith("ordinary:"))).toEqual([]);
    // the episode over, the held ordinary stage launches once
    w.p.observe({ ok: true, labelled: new Set() }, []);
    const next = await step(w.b.deps, w.ordinary()!.claim as never);
    expect(w.b.adapter.ran).toHaveLength(1);
    expect(next.claim.priority_hold).toBeUndefined();
    expect(w.rec.at(-1)).toBe("ordinary:plan");
  }, 180_000);

  it("ordinary control: with no label the ordinary drive launches in the first security window", async () => {
    const w = await world(false);
    const final = await driveChain(w.a.deps, w.a.claim, () => false);
    expect(final.state.stage).toBe("done");
    expect(w.heldWindows[0]).toMatchObject({ ran: 1 });
    expect(w.rec.indexOf("ordinary:plan")).toBeGreaterThan(w.rec.indexOf("stopper:review"));
    expect(w.rec.indexOf("ordinary:plan")).toBeLessThan(w.rec.indexOf("stopper:review:security"));
  }, 180_000);
});

// Spec 370 AC-2, AC-8: the production Scheduler ticks over a stopper whose launch is still preparing and an ordinary paused
// issue whose answer has arrived. The observation is the successful-spawn acknowledgement the runner forwards.
describe("an answered ordinary continuation does not spawn before a preparing stopper (spec 370 AC-2, AC-8; Scheduler-wired)", () => {
  const run = async (stopper: boolean) => {
    const gate = barriers();
    gate.close(8);
    const { writePaused: wp } = await import("../src/state/paused.ts");
    const { ME, BOT_LOGIN, comment, pausedState, record } = await import("./helpers/loop-harness.ts");
    const labels8 = ["validated", "in-progress", "class:product", ...(stopper ? [STOP] : [])];
    const comments = { 7: [comment(500, BOT_LOGIN, "2026-10-12T08:00:00Z", "q"), comment(501, ME, "2026-10-12T09:00:00Z", "Use the file store.")] };
    const list = [issue(7, ["validated", "in-progress", "class:product", "needs-decision"]), issue(8, labels8)];
    const h = await setup(routes(list, { 7: ["validated", "in-progress", "class:product", "needs-decision"], 8: labels8 }, comments), 2, oneStep);
    acks.length = 0;
    steps = 2; // the first step applies the answered event; the second launches the plan run
    h.deps.adapterFor = () => scriptedAdapter({ plan: [plan, plan, plan] });
    h.deps.freeSpace = async (path: string) => {
      if (/issue-8/.test(path)) await gate.wait(8);
      return { bytes: 20 * 2 ** 30, inodes: 1e6 };
    };
    const wt = await ensureWorktree(h.pair.repo, h.pair.worktrees, 8);
    await writeClaim(h.paths, { issue: 8, state: { ...initialChainState(8), stage: "plan" }, worktree: wt.path, started_at: "2026-10-12T10:00:00Z", last_activity_at: h.deps.now().toISOString(), run_id: null });
    await wp(h.paths, record({ issue: 7, state: { ...pausedState(), ...initialChainState(7), stage: "paused", askingStage: "plan", question: { ...record().question, kind: "capability" } } as never, question: { ...record().question, kind: "capability" }, nonce: "nonce-7" }));
    h.allowErrors(/.*/);
    await h.s.tick();
    if (stopper) {
      // the stopper is preparing (barrier) and the answered ordinary claim has reached its launch boundary: nothing spawned yet
      await waitFor({ "the stopper is preparing": () => gate.reached(8) });
      await new Promise((r) => setImmediate(r));
      expect(acks).toEqual([]);
    }
    gate.release(8);
    await waitFor({ "the first child spawned": () => acks.length >= 1 });
    await settled(h.s);
    // the episode ends (the label goes) and a later tick serves whatever was held
    (list[1] as { labels: unknown[] }).labels = list[1].labels.filter((l: { name: string }) => l.name !== STOP);
    await h.s.tick();
    await waitFor({ "the answered resume spawned": () => acks.some((a) => a.startsWith("7:")) });
    const order = [...acks];
    await settled(h.s);
    return order;
  };

  it("serves the labelled stopper's child first; unlabelled, both spawn (control)", async () => {
    const held = await run(true);
    // the answered claim's drive acknowledges under its pre-event stage ("paused")
    expect(held.map((a) => a.split(":")[0])).toEqual(["8", "7"]);
    // control: with no label both children spawn (the resume is not left unlaunched)
    expect((await run(false)).map((a) => a.split(":")[0]).sort()).toEqual(["7", "8"]);
  }, 60_000);
});

// Spec 370 AC-8 I-5: a claim held behind a stopper keeps its place past liveness_hours and across a scheduler restart. The
// production Scheduler and coordinator write the hold; the second Scheduler is built over the same state and claims.
describe("a persisted hold survives liveness and a restart (spec 370 AC-8 I-5; Scheduler-wired)", () => {
  const BASE = ["validated", "in-progress", "class:product"];
  const HOUR = 3_600_000;
  it("keeps the held claim past liveness_hours across a restart, then launches it when protection ends", async () => {
    const { Scheduler } = await import("../src/service/loop.ts");
    const labels8 = [...BASE, STOP];
    const list = [issue(7, BASE), issue(8, labels8)];
    const h = await setup(routes(list, { 7: BASE, 8: labels8 }), 2, oneStep);
    acks.length = 0;
    steps = 1;
    const gate = barriers();
    gate.close(8);
    h.deps.adapterFor = () => scriptedAdapter({ plan: [plan, plan, plan] });
    h.deps.freeSpace = async (path: string) => { await gate.wait(Number(/issue-(\d+)/.exec(path)?.[1])); return { bytes: 20 * 2 ** 30, inodes: 1e6 }; };
    const t0 = h.deps.now();
    for (const n of [7, 8]) {
      const wt = await ensureWorktree(h.pair.repo, h.pair.worktrees, n);
      await writeClaim(h.paths, { issue: n, state: { ...initialChainState(n), stage: "plan" }, worktree: wt.path, started_at: `2026-10-12T1${n === 8 ? 1 : 0}:00:00Z`, last_activity_at: t0.toISOString(), run_id: null });
    }
    const claim7 = async () => (await listClaims(h.paths)).find((c) => c.issue === 7);
    // first scheduler: the stopper is preparing; the real loop and driver hold the ordinary claim and record the hold
    await h.s.tick();
    await waitFor({ "the stopper is preparing": () => gate.reached(8), "the ordinary claim's hold is recorded": async () => (await claim7())?.priority_hold?.held_since != null });
    const before = (await claim7())!;
    expect(before.priority_hold).toMatchObject({ reason: "launch-order" });
    // quiesce: the stopper's launch completes, the first scheduler has no run left
    gate.release(8);
    await waitFor({ "the stopper's child spawned": () => acks.includes("8:plan") });
    await settled(h.s);
    expect(acks.filter((a) => a.startsWith("7:"))).toEqual([]);
    // well past liveness_hours: the stopper (the live protected chain) is touched, the held claim is not
    h.setNow(new Date(t0.getTime() + 5 * HOUR));
    const stopper = (await listClaims(h.paths)).find((c) => c.issue === 8)!;
    await writeClaim(h.paths, { ...stopper, last_activity_at: h.deps.now().toISOString() });
    // restart: a new Scheduler over the same state; the stopper's drive stays preparing (never spawns), the ordinary one is real
    let releaseStopper!: () => void;
    const hung = new Promise<void>((r) => { releaseStopper = r; });
    const s2 = h.watch(new Scheduler(h.deps, { driveChain: async (d, claim, stop) => (claim.issue === 8 ? (await hung, claim) : oneStep(d, claim, stop)) }));
    await s2.tick();
    const after = (await claim7())!;
    expect(after).toBeDefined(); // not expired by liveness
    expect(after.last_activity_at).toBe(before.last_activity_at); // no fake activity
    expect(after.priority_hold?.held_since).toBe(before.priority_hold?.held_since);
    expect(acks.filter((a) => a.startsWith("7:"))).toEqual([]);
    // protection ends: the label goes, and the held invocation starts at the next tick
    (list[1] as { labels: unknown[] }).labels = list[1].labels.filter((l: { name: string }) => l.name !== STOP);
    releaseStopper();
    await settled(s2);
    await s2.tick();
    await waitFor({ "the held ordinary child spawned": () => acks.includes("7:plan") });
    await settled(s2);
    expect((await claim7())?.priority_hold?.held_since ?? null).toBeNull();
  }, 60_000);

  it("ordinary control: without a stopper the same idle claim is released by liveness", async () => {
    const h = await setup(routes([issue(7, BASE)], { 7: BASE }), 2, oneStep);
    const t0 = h.deps.now();
    const wt = await ensureWorktree(h.pair.repo, h.pair.worktrees, 7);
    await writeClaim(h.paths, { issue: 7, state: { ...initialChainState(7), stage: "plan" }, worktree: wt.path, started_at: t0.toISOString(), last_activity_at: t0.toISOString(), run_id: null });
    h.setNow(new Date(t0.getTime() + 5 * HOUR));
    h.allowErrors(/.*/);
    h.deps.adapterFor = () => scriptedAdapter({ plan: [plan] });
    await h.s.tick();
    await settled(h.s);
    expect((await listClaims(h.paths)).find((c) => c.issue === 7)).toBeUndefined();
  }, 60_000);
});

// Spec 370 AC-8 I-1 (Scheduler-wired): the production Scheduler ticks over one labelled stopper that starts from a MISSING spec
// and runs its spec track (spec PR, normal and security review of a diff that changes the parent's Children, merge) and its
// issue track (plan, implement, normal and security review of a sensitive diff, merge) through the real driver, runner and
// spawn acknowledgement. It competes with a pre-existing ordinary chain, an answered paused ordinary issue and a due
// event-subscribing standing agent, while an eligible unclaimed issue sits in the listing with spare capacity. Each
// security-review preparation is a barrier inside which a Scheduler tick offers every competitor its launch.
// A claim file can be renamed or removed between a directory read and a file read while a drive finishes: read again.
const claimsNow = async (paths: Parameters<typeof listClaims>[0]) => { for (let i = 0; ; i++) { try { return await listClaims(paths); } catch (e) { if (i > 20) throw e; } } };
describe("one stopper's two-track journey from a missing spec (spec 370 AC-8 I-1; Scheduler-wired)", () => {
  const FILE = "backend/x/auth/y.txt";
  const PARENT = "docs/delivery-system-design.md";
  const SPEC = "specs/010-thing/spec.md";
  const parentBefore = "# Delivery system design\n\n## Children\n\n- `docs/designs/other.md`\n";
  const parentAfter = `${parentBefore}- \`${SPEC}\`\n`;
  const BASE = ["validated", "in-progress", "class:product"];
  type Ack = { issue: number; stage: string; pass: string | null; run: string; branch: string; head: string };

  const run = async (stopperLabelled: boolean) => {
    const specText = spec.replace("Parent: docs/top.md", `Parent: ${PARENT}`).replace("- `schemas/thing.json`", `- \`${FILE}\``);
    const lastBuilt = new Map<number, Ack>();
    const acks: Ack[] = [];
    const merges: { pr: number; head: string }[] = [];
    let origin = "";
    let merged12 = false;
    let merged9 = false;
    const labels7 = stopperLabelled ? [...BASE, STOP] : BASE;
    const list = [issue(7, labels7), issue(8, BASE), issue(30, [...BASE, "needs-decision"]), issue(20, ["validated", "class:product"])];
    const loopRoutes = routes(list, { 7: labels7, 8: BASE, 30: [...BASE, "needs-decision"], 20: ["validated", "class:product"] }, { 30: [comment(500, BOT_LOGIN, "2026-10-12T08:00:00Z", "q"), comment(501, ME, "2026-10-12T09:00:00Z", "Use the file store.")] });
    const generic = loopRoutes.filter((r) => String(r.path) === String(/^\/repos\/o\/r\/issues\/(\d+)$/));
    const rest = loopRoutes.filter((r) => !generic.includes(r) && r.method === "GET" || String(r.path) === String(/^\/graphql$/));
    const a = await driverSetup(
      () => ({
        spec: [(r: StageRun) => {
          commitIn(r.worktree, { [SPEC]: specText, [PARENT]: parentAfter }, "spec");
          git(r.worktree, "push", "-q", "-u", "origin", "spec-7");
          return { verdict: "revised", spec_path: SPEC, pr_number: 12, head_sha: git(r.worktree, "rev-parse", "HEAD").trim() };
        }],
        plan: [{ verdict: "ready", domain: "backend", tasks: [{ id: "T1", description: "d", files: [FILE] }] }, plan, plan],
        implement: [(r: StageRun) => {
          commitIn(r.worktree, { [FILE]: "work\n" }, "work");
          git(r.worktree, "push", "-q", "-u", "origin", "issue-7");
          return impl(git(r.worktree, "rev-parse", "HEAD").trim());
        }],
        review: [approve, approve, approve, approve],
      }),
      (sha) => {
        const pr = (n: number, ref: string, isMerged: () => boolean): Route => ({
          method: "GET", path: new RegExp(`^/repos/o/r/pulls/${n}$`),
          reply: () => ({ body: { number: n, user: { login: "panelator-pipeline[bot]" }, base: { ref: "main" }, head: { ref, sha: git(origin, "rev-parse", ref).trim() }, html_url: "u", body: "", mergeable: true, mergeable_state: "blocked", merged: isMerged(), state: isMerged() ? "closed" : "open" } }),
        });
        return [
          pr(12, "spec-7", () => merged12), pr(9, "issue-7", () => merged9),
          { method: "PUT", path: /^\/repos\/o\/r\/pulls\/12\/merge$/, reply: () => { merges.push({ pr: 12, head: git(origin, "rev-parse", "spec-7").trim() }); git(origin, "update-ref", "refs/heads/main", git(origin, "rev-parse", "spec-7").trim()); merged12 = true; return { body: { merged: true, message: "ok" } }; } },
          { method: "PUT", path: /^\/repos\/o\/r\/pulls\/9\/merge$/, reply: () => { merges.push({ pr: 9, head: git(origin, "rev-parse", "issue-7").trim() }); merged9 = true; return { body: { merged: true, message: "ok" } }; } },
          ...rest,
          ...ghRoutes(sha, { issueLabels: stopperLabelled ? [STOP] : [] }),
          ...generic,
        ];
      },
      (pair) => { origin = pair.origin; },
      { "a.txt": "a\n", [PARENT]: parentBefore },
    );
    // the same pairs, bound for the Scheduler: the real adapter script, the real gate on host space, a label of each run
    const build = a.adapter.buildCommand.bind(a.adapter);
    a.adapter.buildCommand = (r: StageRun) => {
      lastBuilt.set(r.issue, { issue: r.issue, stage: r.stage, pass: r.profile?.name ?? null, run: r.runId, branch: git(r.worktree, "rev-parse", "--abbrev-ref", "HEAD").trim(), head: git(r.worktree, "rev-parse", "HEAD").trim() });
      return build(r);
    };
    const deps = schedulerDepsOver(a.deps, a.pair, a.paths, 3);
    let built0 = 0;
    const build2 = a.adapter.buildCommand.bind(a.adapter);
    a.adapter.buildCommand = (r: StageRun) => { if (r.issue === 0) built0++; return build2(r); };
    // standing: an event-subscribing agent with a pending event, due now
    const { loadRegistry } = await import("../src/standing/registry.ts");
    const { EVENT_NAMES } = await import("../src/standing/events.ts");
    const { registryActionsCheck } = await import("../src/actions/index.ts");
    const { loadParameterDefinitions } = await import("../src/parameters/definitions.ts");
    const { ParameterStore } = await import("../src/parameters/store.ts");
    const { initializeAgents, readAgentState, writeAgentState } = await import("../src/standing/state.ts");
    const { agentsDir } = await import("../src/config.ts");
    const { join } = await import("node:path");
    const all = loadRegistry(join(agentsDir, "standing"), EVENT_NAMES, registryActionsCheck(join(agentsDir, "actions.yaml")));
    deps.registry = { "findings-filer": all["findings-filer"] };
    deps.parameters = new ParameterStore(a.paths, loadParameterDefinitions(join(agentsDir, "parameters.yaml"), deps.cfg, deps.registry));
    await initializeAgents(a.paths, deps.registry, deps.parameters, new Date());
    const filer0 = (await readAgentState(a.paths, "findings-filer"))!;
    await writeAgentState(a.paths, "findings-filer", { ...filer0, next_run: new Date(Date.now() + 86_400_000).toISOString(), pending_events: [{ event: "capability_answered", payload: {}, at: new Date().toISOString() }] });
    const standingRuns: string[] = [];
    // The REAL standing runner: the Scheduler's own grant reaches runStandingAgent, whose recheck, hold path and record handling run.
    const { runStandingAgent } = await import("../src/standing/run.ts");
    // The standing invocation's own successful-child-spawn acknowledgement: the production coordinator the Scheduler passes is
    // wrapped so each `started()` the runner forwards from the child's `spawn` event is noted, then forwarded unchanged.
    const standingAcks: string[] = [];
    deps.runStanding = async (d, def, st) => {
      standingRuns.push(def.name);
      const pp = (d as { pipelinePriority?: PipelinePriority }).pipelinePriority;
      const tapped = pp && new Proxy(pp, { get: (t, k) => {
        if (k === "beginLaunch") return (i: number | null) => { const g = t.beginLaunch(i); return { ...g, started: () => { standingAcks.push(def.name); g.started(); }, notStarted: () => g.notStarted() }; };
        const v = Reflect.get(t, k, t);
        return typeof v === "function" ? v.bind(t) : v;
      } });
      try { await runStandingAgent({ ...d, ...(tapped ? { pipelinePriority: tapped } : {}) } as never, def, st); } catch { /* a scripted adapter has no filer result; the runner's own failure path is under test elsewhere */ }
    };
    // the ordinary pre-existing chain and the answered paused issue
    const wt8 = await ensureWorktree(a.pair.repo, a.pair.worktrees, 8);
    await writeClaim(a.paths, { issue: 8, state: { ...initialChainState(8), stage: "plan" }, worktree: wt8.path, started_at: "2026-10-01T01:00:00Z", last_activity_at: new Date().toISOString(), run_id: null });
    const { writePaused } = await import("../src/state/paused.ts");
    const q = { ...record().question, kind: "capability" as const };
    await writePaused(a.paths, record({ issue: 30, state: { ...pausedState(), ...initialChainState(30), stage: "paused", askingStage: "plan", question: q } as never, question: q, nonce: "nonce-30" }));
    // the stopper starts from a missing spec
    await writeClaim(a.paths, { ...a.claim, state: initialChainState(7, `${SPEC} not found on main`), started_at: "2026-10-01T00:00:00Z" });

    const windows: { claims: number[]; held8: unknown; acksAt: number; standing: number; standingAcks: number; filerEvents: number; claimed20: number; ordinaryDriveAcks?: number; ordinaryBuilt?: boolean; recheck?: { before: unknown; after: unknown } }[] = [];
    let schedD: Parameters<NonNullable<Drive>>[0] | undefined;
    let s!: Scheduler;
    let inWindow = false;
    let armed = false;
    const baseFree = deps.freeSpace!;
    deps.freeSpace = async (path: string) => {
      if (armed && /issue-7/.test(path)) {
        armed = false;
        // a Scheduler tick while the stopper's security review is preparing: every competitor is offered its launch
        inWindow = true;
        await s.tick();
        if (stopperLabelled) await waitFor({ "the ordinary claim's hold is recorded": async () => (await claimsNow(a.paths)).find((c) => c.issue === 8)?.priority_hold?.held_since != null });
        // control: with no label the same tick launches the competitors inside the barrier
        else await waitFor({ "the competitors launched": () => acks.some((x) => x.issue === 8) && standingAcks.length > 0 });
        await new Promise((r) => setImmediate(r));
        let ordinaryDriveAcks: number | undefined, ordinaryBuilt: boolean | undefined, recheck: { before: unknown; after: unknown } | undefined;
        if (stopperLabelled && schedD) {
          // An ordinary drive, the real driver with the production coordinator, reaches its next invocation boundary inside the window.
          const c8 = (await claimsNow(a.paths)).find((c) => c.issue === 8)!;
          const ackBefore = acks.filter((x) => x.issue === 8).length;
          let n = 0;
          await driveChain(withAcks(schedD, 8), c8, () => n++ >= 1);
          ordinaryDriveAcks = acks.filter((x) => x.issue === 8).length - ackBefore;
          ordinaryBuilt = lastBuilt.has(8);
          // The standing runner's own recheck, with the Scheduler's coordinator: a stopper claimed after the tick-level grant holds the run before anything is written.
          const def = deps.registry!["findings-filer"];
          const before = (await readAgentState(a.paths, "findings-filer"))!;
          await runStandingAgent({ ...deps, parameters: deps.parameters!, pipelinePriority: s.priority } as never, def, before);
          recheck = { before, after: (await readAgentState(a.paths, "findings-filer"))! };
        }
        windows.push({ ordinaryDriveAcks, ordinaryBuilt, recheck,
          claims: (await claimsNow(a.paths)).map((c) => c.issue).sort(), held8: (await claimsNow(a.paths)).find((c) => c.issue === 8)?.priority_hold,
          acksAt: acks.filter((x) => x.issue !== 7).length, standing: standingRuns.length, standingAcks: standingAcks.length,
          filerEvents: (await readAgentState(a.paths, "findings-filer"))!.pending_events.length, claimed20: claimedPayloads(a.paths, 20).length,
        });
        inWindow = false;
      }
      return baseFree(path);
    };
    const judge = a.adapter.judge.bind(a.adapter);
    a.adapter.judge = (...args: Parameters<typeof judge>) => { const l = lastBuilt.get(7); if (l?.stage === "review" && l.pass !== "security") armed = true; return judge(...args); };
    const stoppedAfterOne = (d: Parameters<NonNullable<Drive>>[0], claim: Parameters<NonNullable<Drive>>[1]) => { let n = 0; return driveChain(withAcks(d, claim.issue), claim, (c) => (n++ < 1 ? false : true) || c === undefined); };
    function withAcks(d: Parameters<NonNullable<Drive>>[0], issueNo: number) {
      const priority = d.priority && ackRecorder(d.priority, () => "", () => { const l = lastBuilt.get(issueNo); if (l) acks.push({ ...l }); });
      return { ...d, ...(priority ? { priority: priority as never } : {}) };
    }
    s = new Scheduler(deps, { driveChain: async (d, claim, stop) => { schedD = d; return claim.issue === 7 ? driveChain(withAcks(d, 7), claim, stop) : stoppedAfterOne(d, claim); } });
    return { a, s, deps, acks, merges, windows, standingRuns, standingAcks, built0: () => built0, list, origin: () => origin, readState: () => readAgentState(a.paths, "findings-filer"), inWindow: () => inWindow };
  };

  it("serves the stopper's two review pairs and both merges before any competitor, then lets the held work and a new claim go", async () => {
    const w = await run(true);
    await w.s.tick();
    // the stopper's drive runs the whole journey; the ordinary competitors were offered launches at each barrier
    await waitFor({ "the stopper's chain is done": async () => !(await claimsNow(w.a.paths)).some((c) => c.issue === 7) }, 90_000);
    await settled(w.s);
    expect(w.merges.map((m) => m.pr)).toEqual([12, 9]);
    const mine = w.acks.filter((x) => x.issue === 7);
    expect(mine.map((x) => `${x.stage}${x.pass === "security" ? ":security" : ""}`)).toEqual(["spec", "review", "review:security", "plan", "implement", "review", "review:security"]);
    expect(new Set(mine.map((x) => x.run)).size).toBe(mine.length); // distinct invocations
    // each pair ran on, and approved, the head of the PR that merged right after it
    const reviews = mine.filter((x) => x.stage === "review");
    expect(reviews.slice(0, 2).map((x) => [x.branch, x.head])).toEqual([["spec-7", w.merges[0].head], ["spec-7", w.merges[0].head]]);
    expect(reviews.slice(2).map((x) => [x.branch, x.head])).toEqual([["issue-7", w.merges[1].head], ["issue-7", w.merges[1].head]]);
    // the barrier windows: both security-review preparations; competitors held, nothing spawned for them, a standing wake kept, no claim for 20
    expect(w.windows).toHaveLength(2);
    for (const win of w.windows) {
      expect(win.held8).toMatchObject({ reason: "launch-order" });
      expect(win.acksAt).toBe(0);
      expect(win.standing).toBe(0);
      expect(win.standingAcks).toBe(0); // no standing child spawned during the episode
      expect(win.filerEvents).toBe(1);
      expect(win.claimed20).toBe(0);
      // the ordinary drive reached its launch boundary and was held by the coordinator: no child, no acknowledgement
      expect(win.ordinaryDriveAcks).toBe(0);
      expect(win.ordinaryBuilt).toBe(false);
      // the real standing runner's recheck returned before writing: its record is exactly as it was (events, schedule, counters, no running mark)
      expect(win.recheck!.after).toEqual(win.recheck!.before);
      expect((win.recheck!.after as { running?: unknown }).running).toBeUndefined();
      expect(win.claims).not.toContain(20);
    }
    expect((await claimsNow(w.a.paths)).map((c) => c.issue)).not.toContain(20);
    // after the episode: the held work goes and the unclaimed issue becomes claimable
    for (let i = 0; i < 6 && (w.standingAcks.length === 0 || claimedPayloads(w.a.paths, 20).length === 0 || !w.acks.some((x) => x.issue === 8) ); i++) {
      await w.s.tick();
      await settled(w.s);
    }
    expect(w.standingRuns).toContain("findings-filer");
    // the real runner went on to launch it: it consumed the retained work and built a command for the agent (issue 0)
    expect(w.built0()).toBeGreaterThan(0);
    // the retained wake's child actually spawned once protection permitted: the runner's acknowledgement from the child's `spawn` event
    expect(w.standingAcks).toContain("findings-filer");
    expect(w.acks.some((x) => x.issue === 8)).toBe(true);
    expect(claimedPayloads(w.a.paths, 20).length).toBeGreaterThan(0);
  }, 240_000);

  it("ordinary control: with no label the competitors launch in the same tick", async () => {
    const w = await run(false);
    await w.s.tick();
    await waitFor({ "the stopper's chain is done": async () => !(await claimsNow(w.a.paths)).some((c) => c.issue === 7) }, 90_000);
    await settled(w.s);
    // the competitors launched inside the first security window, before the stopper's own security review
    expect(w.windows[0].standing).toBeGreaterThan(0);
    expect(w.windows[0].standingAcks).toBeGreaterThan(0); // the standing child spawned inside the window
    expect(w.windows[0].acksAt).toBeGreaterThan(0);
    expect(w.windows[0].held8).toBeUndefined();
  }, 240_000);
});

// Spec 370 AC-8 I-3 (Scheduler-wired): a real resumed invocation of an ordinary chain fails in the way that selects the
// runner's fresh fallback while a stopper's next launch is unserved. The fresh invocation is held before its directory exists
// and persisted; the first scheduler's process is abandoned (its stopper drive never returns); a second Scheduler over the same
// claims, usage and labels lets the stopper's child spawn, and the fresh child is acknowledged exactly once.
describe("a held runner-owned fresh fallback survives a Scheduler restart (spec 370 AC-8 I-3; Scheduler-wired)", () => {
  const BASE = ["validated", "in-progress", "class:product"];
  const ANSWER = "Use the file store.";
  const scenario = async (labelled: boolean) => {
    const { readdirSync, writeFileSync, readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const labels8 = labelled ? [...BASE, STOP] : BASE;
    const list = [issue(7, BASE), issue(8, labels8)];
    const h = await setup(routes(list, { 7: BASE, 8: labels8 }), 2, oneStep);
    h.allowErrors(/.*/);
    acks.length = 0;
    steps = 2; // two steps: the stopper's first launch and its next
    const dir = h.paths.root;
    const empty = join(dir, "empty.jsonl");
    writeFileSync(empty, "");
    const rel = (n: number) => join(dir, `release-${n}`);
    const built: { issue: number; runId: string; resume: string | undefined }[] = [];
    const lastRun = new Map<number, string>();
    const adapter = scriptedAdapter({ plan: [plan, plan, plan, plan], implement: [plan, plan] });
    const build = adapter.buildCommand.bind(adapter);
    adapter.buildCommand = (run) => {
      const cmd = build(run);
      built.push({ issue: run.issue, runId: run.runId, resume: run.resume?.sessionId });
      lastRun.set(run.issue, run.runId);
      if (run.resume) { cmd.argv[2] = empty; cmd.argv[4] = "1"; }
      // the child of the stopper's first launch, and the ordinary resume, run until the test releases them
      const waits = run.issue === 8 && run.stage === "plan" ? rel(8) : run.resume ? rel(7) : null;
      return waits ? { ...cmd, argv: ["bash", "-c", 'while [ ! -f "$0" ]; do sleep 0.02; done; exec "$@"', waits, ...cmd.argv] } : cmd;
    };
    h.deps.adapterFor = () => adapter;
    // the stopper's second launch preparation hangs for the first process (it dies there); a later process's waits for the barrier
    const gate = barriers();
    gate.close(8);
    let calls8 = 0; // reads of host space for issue 8 after its first child ended: the preparation of its next launch
    let ended8 = false;
    let restarted = false;
    let abortOld!: (e: Error) => void;
    const parked = new Promise<never>((_, rej) => { abortOld = rej; });
    parked.catch(() => {});
    const judged: string[] = [];
    const judge = adapter.judge.bind(adapter);
    adapter.judge = (...args: Parameters<typeof judge>) => { judged.push("j"); return judge(...args); };
    h.deps.freeSpace = async (path: string) => {
      if (ended8 && !restarted && !/issue-7/.test(path)) { calls8++; await parked; } // the first process's stopper preparation waits here until it is quiesced
      if (restarted && /issue-8/.test(path)) { calls8++; await gate.wait(8); }
      return { bytes: 20 * 2 ** 30, inodes: 1e6 };
    };
    for (const n of [7, 8]) {
      const wt = await ensureWorktree(h.pair.repo, h.pair.worktrees, n);
      await writeClaim(h.paths, { issue: n, state: { ...initialChainState(n), stage: "plan", ...(n === 7 ? { answer: ANSWER, resumeSession: { harness: "fake", model: "claude-fable-5-2", session_id: "cut-session", worktree: wt.path, cut_run_id: "7-plan-1-20261029T025853" } } : {}) } as never, worktree: wt.path, started_at: `2026-10-12T1${n === 8 ? 0 : 1}:00:00Z`, last_activity_at: h.deps.now().toISOString(), run_id: null });
    }
    const ackOf = (n: number) => acks.filter((a) => a.startsWith(`${n}:`));
    const planRuns = () => readdirSync(h.paths.runs).filter((d) => d.startsWith("7-plan-")).sort();
    // tick 1: the stopper goes first; its first child is running (served). tick 2: the ordinary resume starts beside it.
    await h.s.tick();
    await waitFor({ "the stopper's first child spawned": () => ackOf(8).length === 1 });
    await h.s.tick();
    await waitFor({ "the ordinary resume spawned": () => ackOf(7).length === 1 && built.some((b) => b.issue === 7 && b.resume === "cut-session") });
    // the stopper's child ends and its next launch begins preparing (unserved); then the resume fails and the fresh run is held
    ended8 = true;
    writeFileSync(rel(8), "");
    await waitFor({ "the stopper's next launch is preparing": () => calls8 >= 1 });
    writeFileSync(rel(7), "");
    if (!labelled) {
      // Ordinary control at the same boundary: with no stopper the failed resume's fresh fallback spawns at once, in the same
      // drive, while the other chain's next launch is still preparing; nothing is held and no continuation is persisted.
      await waitFor({ "the fresh child spawned": () => ackOf(7).length === 2 });
      const c7 = (await claimsNow(h.paths)).find((c) => c.issue === 7);
      expect(c7?.priority_hold).toBeUndefined();
      expect(built.filter((b) => b.issue === 7 && b.resume === "cut-session")).toHaveLength(1);
      expect(built.filter((b) => b.issue === 7 && b.runId.endsWith("-fresh"))).toHaveLength(1);
      const freshDir = planRuns().find((d) => d.endsWith("-fresh"))!;
      expect(planRuns().filter((d) => !d.endsWith("-fresh"))).toHaveLength(1);
      abortOld(new Error("old process gone"));
      await settled(h.s);
      expect((await claimsNow(h.paths)).find((c) => c.issue === 7)?.pending_invocation).toBeUndefined();
      expect(JSON.parse(readFileSync(join(h.paths.runs, freshDir, "usage.json"), "utf8"))).toMatchObject({ resumed_session_id: "cut-session" });
      expect(JSON.parse(readFileSync(join(h.paths.runs, freshDir, "input.json"), "utf8")).answer).toBe(ANSWER);
      // a second Scheduler over the same state has no continuation to consume: the failed resume is not resumed again
      steps = 1;
      restarted = true;
      gate.release(8);
      const s2c = h.watch(new Scheduler(h.deps, { driveChain: oneStep }));
      await s2c.tick();
      await settled(s2c);
      expect(built.filter((b) => b.issue === 7 && b.resume === "cut-session")).toHaveLength(1);
      expect(built.filter((b) => b.issue === 7 && b.runId.endsWith("-fresh"))).toHaveLength(1);
      return;
    }
    await waitFor({ "the fresh invocation is persisted": async () => (await claimsNow(h.paths)).find((c) => c.issue === 7)?.pending_invocation != null });
    const held = (await claimsNow(h.paths)).find((c) => c.issue === 7)!;
    expect(held.pending_invocation).toMatchObject({ kind: "fresh-after-resume", stage: "plan", resumed_session_id: "cut-session", fresh_prompt: true, run_id: `${lastRun.get(7)}-fresh` });
    expect(held.pending_invocation!.reason).toBeTruthy();
    expect(planRuns().some((d) => d.endsWith("-fresh"))).toBe(false); // held before its directory
    const failedResume = planRuns();
    expect(failedResume).toHaveLength(1);
    // the failed resume's single usage record and outcome, as written, and its single judgement so far
    const recordOf = (id: string) => ({ usage: readFileSync(join(h.paths.runs, id, "usage.json"), "utf8"), outcome: readFileSync(join(h.paths.runs, id, "outcome.json"), "utf8") });
    const resumeRecords = recordOf(failedResume[0]);
    const judgedBefore = judged.length;
    const endedEvents = (id: string) => { const db = openIndex(h.paths, { readOnly: true }); try { return (db.prepare("SELECT count(*) AS n FROM events WHERE kind = 'run.ended' AND run_id = ?").get(id) as { n: number }).n; } finally { db.close(); } };
    expect(endedEvents(failedResume[0])).toBe(1);
    expect(ackOf(7)).toHaveLength(1);
    // Quiesce the first Scheduler: its parked stopper preparation fails (the process is gone), its drives end, nothing is left running.
    // The persisted claims at the instant the process is gone: the stopper's claim is as the crash left it (its next launch unserved).
    const atCrash8 = (await claimsNow(h.paths)).find((c) => c.issue === 8)!;
    abortOld(new Error("old process gone"));
    await settled(h.s);
    // The dying process's own error handling moved the stopper's claim on; a crash would not have, so the claim file is the one at the crash.
    await writeClaim(h.paths, atCrash8);
    expect(ackOf(7)).toHaveLength(1); // quiescing started nothing
    expect(planRuns().some((d) => d.endsWith("-fresh"))).toBe(false);
    expect((await claimsNow(h.paths)).find((c) => c.issue === 7)?.pending_invocation).toMatchObject({ kind: "fresh-after-resume" }); // still persisted
    // A second Scheduler over the same claims, usage and labels, with none of the first one's in-memory readiness or grants:
    steps = 1;
    restarted = true;
    calls8 = 0;
    const s2 = h.watch(new Scheduler(h.deps, { driveChain: oneStep }));
    await s2.tick();
    await waitFor({ "the stopper is preparing in the new process": () => calls8 >= 1 });
    expect(ackOf(7)).toHaveLength(1); // still held: its launch is unserved after the restart
    expect(built.filter((b) => b.issue === 7 && b.resume === "cut-session")).toHaveLength(1);
    gate.release(8);
    // the stopper's launch decision is made (its next stage cannot start now and waits on the existing deferral): served
    await waitFor({ "the stopper's launch decision is made": async () => (await claimsNow(h.paths)).find((c) => c.issue === 8)?.state.stage === "waiting" });
    await s2.tick();
    await waitFor({ "the fresh child spawned": () => ackOf(7).length === 2 });
    // exactly once: one failed resume (never resumed again), one fresh run with the original session's prompt choice
    expect(built.filter((b) => b.issue === 7 && b.resume === "cut-session")).toHaveLength(1);
    expect(built.filter((b) => b.issue === 7 && b.runId.endsWith("-fresh"))).toHaveLength(1);
    expect(planRuns().filter((d) => d.endsWith("-fresh"))).toHaveLength(1);
    expect(planRuns().filter((d) => !d.endsWith("-fresh"))).toEqual(failedResume);
    await settled(s2);
    // the failed resume's usage record and outcome are exactly as before and it was judged once; it was neither resumed nor judged again
    expect(recordOf(failedResume[0])).toEqual(resumeRecords);
    expect(endedEvents(failedResume[0])).toBe(1);
    expect(judgedBefore).toBe(2); // the stopper's first child and the failed resume, each once before the restart
    // every child launched was judged exactly once
    expect(judged.length).toBe(built.length);
    // the invocation actually launched keeps the answer, the original session id, the fallback reason and the fresh prompt choice
    const freshId = `${lastRun.get(7)}`;
    const fresh = planRuns().find((d) => d.endsWith("-fresh"))!;
    const freshUsage = JSON.parse(readFileSync(join(h.paths.runs, fresh, "usage.json"), "utf8"));
    expect(freshUsage).toMatchObject({ resumed_session_id: "cut-session", resume_fallback: held.pending_invocation!.reason });
    expect(freshId).toBe(fresh);
    expect(JSON.parse(readFileSync(join(h.paths.runs, fresh, "input.json"), "utf8")).answer).toBe(ANSWER);
    expect(readFileSync(join(h.paths.runs, fresh, "prompt.md"), "utf8")).not.toBe(readFileSync(join(h.paths.runs, failedResume[0], "prompt.md"), "utf8")); // the fresh prompt, not the resume's reply prompt
    expect(built.filter((b) => b.runId === fresh)[0].resume).toBeUndefined();
    expect((await claimsNow(h.paths)).find((c) => c.issue === 7)?.pending_invocation).toBeUndefined();
  };
  it("persists the fresh invocation, never resumes or judges the predecessor again, and starts the fresh child once", () => scenario(true), 90_000);
  it("ordinary control: with no label the failed resume's fresh fallback spawns at once and nothing is persisted", () => scenario(false), 90_000);
});

// Spec 370 AC-8 I-4 (Scheduler-wired): a strong-Claude candidate is held only by the stopper's outstanding inventory; a
// completed stopper stage, at a real cost, releases estimated headroom, and the candidate spawns on the next normal tick,
// before the window's reset, with no quota event and no wake. The real quota book (seeded evidence) decides.
describe("reserved headroom is released by a completed stopper stage before the reset (spec 370 AC-8 I-4; Scheduler-wired)", () => {
  const BASE = ["validated", "in-progress", "class:product"];
  const FM = "claude-fable-5-2";
  const scenario = async (labelled: boolean) => {
    const { writeFileSync, readFileSync, cpSync, mkdtempSync } = await import("node:fs");
    const { statePaths } = await import("../src/state/paths.ts");
    const { admitPinnedRun, quotaParams } = await import("../src/quota/book.ts");
    const { join } = await import("node:path");
    const { ParameterStore } = await import("../src/parameters/store.ts");
    const { loadParameterDefinitions } = await import("../src/parameters/definitions.ts");
    const { agentsDir } = await import("../src/config.ts");
    const { openIndex } = await import("../src/events/index.ts");
    const labels8 = labelled ? [...BASE, STOP] : BASE;
    const list = [issue(7, BASE), issue(8, labels8)];
    const h = await setup(routes(list, { 7: BASE, 8: labels8 }), 2, oneStep);
    h.allowErrors(/.*/);
    acks.length = 0;
    steps = 1;
    h.setNow(new Date("2026-10-29T06:14:39Z"));
    h.deps.parameters = new ParameterStore(h.paths, loadParameterDefinitions(join(agentsDir, "parameters.yaml"), h.deps.cfg, {}));
    const hit = { kind: "hit", window_start: "2026-10-24T00:00:00Z", window_end: "2026-10-24T05:00:00Z", observed_at: "2026-10-24T04:00:00Z", spent_usd: 40, model_spend_usd: { [FM]: 40 }, run_id: "h0" };
    // capacity 40; spent 10; the stopper's plan in flight (8, its own), the candidate 8, the stopper's later work 12 + 2 + 2 = 16
    writeFileSync(h.paths.quota, JSON.stringify({
      capacity: [hit], capacity_rule: 3, seeded: true, limits: {}, backoff: {}, in_flight: {},
      costs: { [`plan|${FM}`]: [8], [`implement|claude-sonnet-5-5`]: [12], [`review|claude-opus-5-5`]: [2] },
      window: { start: "2026-10-29T02:00:00.000Z", end: "2026-10-29T07:00:00.000Z", sampled: false, spent_usd: 10, model_spend_usd: { [FM]: 10 } },
    }));
    const rel = join(h.paths.root, "release-8");
    const adapter = scriptedAdapter({ plan: [plan, plan], implement: [plan] });
    const build = adapter.buildCommand.bind(adapter);
    adapter.buildCommand = (run) => {
      const cmd = build(run);
      return run.issue === 8 && run.stage === "plan" ? { ...cmd, argv: ["bash", "-c", 'while [ ! -f "$0" ]; do sleep 0.02; done; exec "$@"', rel, ...cmd.argv] } : cmd;
    };
    adapter.quotaHarness = "claude"; // the book accumulates a completed run's cost on the Claude harness, as in production
    adapter.usage = () => ({ cost_usd: 1, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, tool_calls: 0 });
    h.deps.adapterFor = () => adapter;
    for (const n of [7, 8]) {
      const wt = await ensureWorktree(h.pair.repo, h.pair.worktrees, n);
      await writeClaim(h.paths, { issue: n, state: { ...initialChainState(n), stage: "plan" }, worktree: wt.path, started_at: `2026-10-12T1${n === 8 ? 0 : 1}:00:00Z`, last_activity_at: h.deps.now().toISOString(), run_id: null });
    }
    const quotaKinds = () => { const db = openIndex(h.paths, { readOnly: true }); try { return (db.prepare("SELECT kind FROM events WHERE kind IN ('quota.deferred','quota.limit')").all() as { kind: string }[]).map((r) => r.kind); } finally { db.close(); } };
    const claim7 = async () => (await claimsNow(h.paths)).find((c) => c.issue === 7);
    const logged: Record<string, unknown>[] = [];
    h.deps.log = (e: Record<string, unknown>) => { logged.push(e); };
    const wakes: number[] = [];
    h.s.wake = () => { wakes.push(1); };
    const book = () => JSON.parse(readFileSync(h.paths.quota, "utf8"));
    // The interval between spend observation and claim-result application: every time the driver reads the clock while the
    // book already holds the completed plan's cost (11 spent) and the stopper's persisted claim is still at `plan`, the book and
    // the claims are copied, synchronously, as they are on disk at that instant. The real reservation decision is then made
    // against each copy below.
    const interval: { root: string; claim8: Record<string, unknown> }[] = [];
    const baseNow = h.deps.now;
    h.deps.now = () => {
      try {
        const c8 = JSON.parse(readFileSync(join(h.paths.claims, "8.json"), "utf8"));
        if (book().window.spent_usd === 11 && c8.state.stage === "plan") {
          const key = JSON.stringify({ ...c8, last_activity_at: null });
          if (!interval.some((s) => JSON.stringify({ ...s.claim8, last_activity_at: null }) === key)) {
            const root = mkdtempSync(join(h.paths.root, "interval-"));
            cpSync(h.paths.quota, statePaths(root).quota);
            cpSync(h.paths.claims, statePaths(root).claims, { recursive: true });
            cpSync(h.paths.usage, statePaths(root).usage, { recursive: true });
            interval.push({ root, claim8: c8 });
          }
        }
      } catch { /* a file mid-replace: not a state a reader could see either */ }
      return baseNow();
    };
    if (!labelled) {
      // Ordinary control at the same admission boundary: the same book, costs and in-flight plan, and no stopper. The
      // candidate's strong-Claude plan is admitted beside the other chain's plan (10 + 8 + 8 <= 40): no hold, no quota event.
      await h.s.tick();
      await waitFor({ "the other chain's plan child spawned": () => acks.includes("8:plan") });
      await h.s.tick();
      await waitFor({ "the candidate spawned beside it": () => acks.includes("7:plan") });
      expect((await claim7())?.priority_hold).toBeUndefined();
      expect(logged.filter((r) => r.kind === "priority-reserved-headroom")).toEqual([]);
      writeFileSync(rel, "");
      await settled(h.s);
      expect(quotaKinds()).toEqual([]);
      expect(book().window.spent_usd).toBe(10 + acks.length);
      expect(wakes).toEqual([]);
      return;
    }
    // the stopper's plan child runs (served); the candidate is held on reserved headroom: 10 + 8 (in flight) + 8 + 16 > 40
    await h.s.tick();
    await waitFor({ "the stopper's plan child spawned": () => acks.includes("8:plan") });
    await h.s.tick();
    await waitFor({ "the candidate is held on reserved headroom": async () => (await claim7())?.priority_hold?.reason === "reserved-headroom" });
    expect(acks.filter((a) => a.startsWith("7:"))).toEqual([]);
    expect(quotaKinds()).toEqual([]);
    expect((await claim7())?.state.stage).toBe("plan"); // not waiting, no deferral
    // the hold decision's numbers: spent 10 + the stopper's plan in flight 8 + the candidate 8 + the stopper's later work (12 + 2 + 2) = 42 > capacity 40
    const held = logged.filter((r) => r.kind === "priority-reserved-headroom" && r.issue === 7);
    expect(held.length).toBeGreaterThan(0);
    expect(held[0]).toMatchObject({ spent: 10, in_flight: 8, estimate: 8, capacity: 40, reserved: 16 });
    expect(book().window.spent_usd).toBe(10);
    // the stopper's plan completes at a cost of 1; the stopper's next stage launches on the following tick
    writeFileSync(rel, "");
    await settled(h.s);
    // the completed plan run is in `spent` exactly once (10 + its cost 1), and it is no longer in flight
    expect(book().window.spent_usd).toBe(11);
    expect(book().window.model_spend_usd[FM]).toBe(11);
    expect(Object.keys(book().in_flight)).toEqual([]);
    // Inside the interval (spend booked, the claim's result not yet applied): the completed plan counts in `spent` only. The
    // candidate's decision there is 11 + 0 in flight + 8 + the stopper's later work 16 = 35 <= 40, so it is admitted; were the
    // completed plan reserved again (8 more, 43 > 40) the same decision would hold.
    expect(interval.length).toBeGreaterThan(0);
    expect(interval.some((s) => (s.claim8.completed_run as { stage?: string } | undefined)?.stage === "plan")).toBe(true);
    for (const snap of interval) {
      const sp = statePaths(snap.root);
      expect(JSON.parse(readFileSync(sp.quota, "utf8")).window.spent_usd).toBe(11);
      const decision = await admitPinnedRun(sp, { what: "issue:7", stage: "plan", tier: "strong", harness: "claude", model: FM, priority: { stoppers: [8], stages: h.deps.stages, rescueModel: h.deps.cfg.rescue_model } } as never, FM, await quotaParams(h.deps.parameters), baseNow());
      expect({ claim8: { run_id: snap.claim8.run_id, completed_run: snap.claim8.completed_run, stageRun: !!snap.claim8.stageRun }, decision }).toMatchObject({ decision: { kind: "run" } });
    }
    // the stopper's plan is complete and its chain is at implement; the next normal tick serves its launch first
    await waitFor({ "the stopper is at implement": async () => (await claimsNow(h.paths)).find((c) => c.issue === 8)?.state.stage === "implement" });
    await h.s.tick();
    await waitFor({ "the stopper's implement launch is served": async () => acks.includes("8:implement") || (await claimsNow(h.paths)).find((c) => c.issue === 8)?.state.stage === "waiting" });
    await settled(h.s);
    // the next normal tick reconsiders the held candidate before the window's reset: about 11 spent + 8 + the stopper's later work
    await h.s.tick();
    await waitFor({ "the candidate spawned before the reset": () => acks.includes("7:plan") });
    await settled(h.s);
    expect(quotaKinds()).toEqual([]);
    // the book's arithmetic: the completed plan run is spent once (10 + 1 per completed run), not doubled
    const q = JSON.parse((await import("node:fs")).readFileSync(h.paths.quota, "utf8"));
    // every launched run (each acknowledged once, each costing 1) is in `spent` once, and nothing else
    expect(q.window.spent_usd).toBe(10 + acks.length);
    expect(wakes).toEqual([]); // no priority-progress wake
  };
  it("holds on the stopper's inventory, then spawns after the stopper's stage completes, with no quota event", () => scenario(true), 90_000);
  it("ordinary control: with no label the same candidate is admitted beside the other chain's plan, with no hold and no quota event", () => scenario(false), 90_000);
});

// Spec 370 AC-8 I-2 (Scheduler-wired): an ordinary chain's implement primary ends owing its driver-owned fallback while the
// stopper's next REVIEW launch is ready and still preparing. The stopper has run plan, implement and the normal review of a
// sensitive diff on its own PR head; its security review's preparation is gated at the review-only read of the pull request's
// description (driver.ts, after the host-space read, the bound-head check and the security-pass selection), so the gate is
// closed inside review-specific preparation, not before it. The fallback reaches its real invocation gate and yields: no child,
// no run directory, and its running slot, quota flight and build-space reservation are released. Once the stopper's launch is
// decided the fallback starts exactly once, without the primary being run again. The coordinator, runner, driver and spawn
// acknowledgement are the production ones; the recorder only notes the acknowledgements on their way.
describe("a held driver-owned fallback releases its resources and starts once (spec 370 AC-8 I-2; Scheduler-wired)", () => {
  const BASE = ["validated", "in-progress", "class:product"];
  const FILE = "backend/x/auth/y.txt";
  const SESSION = "You've hit your session limit · resets 8:10am (Europe/Berlin)";
  const scenario = async (labelled: boolean) => {
    const { readdirSync, writeFileSync, readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { createBuildSpace } = await import("../src/runner/build-space.ts");
    const now = new Date("2026-10-29T02:58:53Z");
    const labels7 = labelled ? [...BASE, STOP] : BASE;
    const loopRoutes = routes([issue(7, labels7), issue(8, BASE)], { 7: labels7, 8: BASE });
    const generic = loopRoutes.filter((r) => String(r.path) === String(/^\/repos\/o\/r\/issues\/(\d+)$/));
    const rest = loopRoutes.filter((r) => !generic.includes(r) && r.method === "GET" || String(r.path) === String(/^\/graphql$/));
    let origin = "";
    let merged = false;
    const a = await driverSetup(
      () => ({
        plan: [{ verdict: "ready", domain: "backend", tasks: [{ id: "T1", description: "d", files: [FILE] }] }],
        // the stopper's implement pushes a sensitive diff; the ordinary chain's two implement invocations (primary, fallback) change nothing
        implement: Array.from({ length: 4 }, () => (r: StageRun) => {
          if (r.issue !== 7) return plan;
          commitIn(r.worktree, { [FILE]: "work\n" }, "work");
          git(r.worktree, "push", "-q", "-u", "origin", "issue-7");
          return impl(git(r.worktree, "rev-parse", "HEAD").trim());
        }),
        review: [approve, approve],
      }),
      (sha) => [
        { method: "GET", path: /^\/repos\/o\/r\/pulls\/9$/, reply: () => ({ body: { number: 9, user: { login: "panelator-pipeline[bot]" }, base: { ref: "main" }, head: { ref: "issue-7", sha: git(origin, "rev-parse", "issue-7").trim() }, html_url: "u", body: "", mergeable: true, mergeable_state: "blocked", merged, state: merged ? "closed" : "open" } }) },
        { method: "PUT", path: /^\/repos\/o\/r\/pulls\/9\/merge$/, reply: () => { merged = true; return { body: { merged: true, message: "ok" } }; } },
        ...rest,
        ...ghRoutes(sha, { issueLabels: labelled ? [STOP] : [] }),
        ...generic,
      ],
      (pair) => { origin = pair.origin; },
      withTopDesign({ "a.txt": "a\n", "specs/010-thing/spec.md": spec.replace("- `schemas/thing.json`", `- \`${FILE}\``) }, "specs/010-thing/spec.md"),
    );
    a.deps.now = () => now;
    const rel = (n: number) => join(a.paths.root, `release-${n}`);
    const lastBuilt = new Map<number, string>();
    const acks: string[] = [];
    const built: { issue: number; stage: string; pass: string | null; model: string; runId: string }[] = [];
    const build = a.adapter.buildCommand.bind(a.adapter);
    a.adapter.buildCommand = (run: StageRun) => {
      const cmd = build(run);
      built.push({ issue: run.issue, stage: run.stage, pass: run.profile?.name ?? null, model: run.model, runId: run.runId });
      lastBuilt.set(run.issue, `${run.issue}:${run.stage}${run.profile?.name === "security" ? ":security" : ""}`);
      // the ordinary primary is cut by the session limit
      if (run.issue === 8 && built.filter((b) => b.issue === 8).length === 1) cmd.argv[4] = "1";
      // the stopper's first child and the ordinary primary wait for the test's release; a later child finds the file present
      return { ...cmd, argv: ["bash", "-c", 'while [ ! -f "$0" ]; do sleep 0.02; done; exec "$@"', rel(run.issue), ...cmd.argv] };
    };
    const judge = a.adapter.judge.bind(a.adapter);
    let armed = false;
    a.adapter.judge = (e, exit, timedOut) => {
      if (lastBuilt.get(7) === "7:review") armed = true; // the stopper's normal review has ended: its security review is next
      return exit !== 0 && !timedOut ? { outcome: "failed", reason: SESSION, apiErrorStatus: 429, finalText: null } : judge(e, exit, timedOut);
    };
    (a.adapter as { quotaHarness?: string }).quotaHarness = "claude";
    const deps = schedulerDepsOver(a.deps, a.pair, a.paths, 2);
    // The gate: the stopper's security review has passed the host-space read (its step has begun), and blocks at the next read
    // of the pull request, which the driver makes only for a review, after binding the head and selecting the security pass.
    const gate = barriers();
    gate.close(7);
    let prep = false;
    let gatedAt = "";
    deps.freeSpace = async (path: string) => {
      if (armed && /issue-7/.test(path)) prep = true;
      return { bytes: 20 * 2 ** 30, inodes: 1e6 };
    };
    const pull = deps.gh.pullRequest.bind(deps.gh);
    deps.gh.pullRequest = (async (n: number) => {
      if (prep && !gate.reached(7)) { gatedAt = new Error().stack ?? ""; await gate.wait(7); }
      return pull(n);
    }) as typeof deps.gh.pullRequest;
    const buildSpace = createBuildSpace({ paths: a.paths, freeSpace: async () => ({ bytes: 200 * 2 ** 30, inodes: 1e6 }), walk: async () => ({ bytes: 0, cut: false }), now: deps.now, log: () => {} });
    deps.buildSpace = buildSpace;
    // the stopper (the older claim) starts at plan; the ordinary chain is at implement with its plan
    await writeClaim(a.paths, { ...a.claim, started_at: "2026-10-12T10:00:00Z", last_activity_at: now.toISOString() });
    const wt8 = await ensureWorktree(a.pair.repo, a.pair.worktrees, 8);
    await writeClaim(a.paths, { issue: 8, state: { ...initialChainState(8), stage: "implement", plan } as never, worktree: wt8.path, started_at: "2026-10-12T11:00:00Z", last_activity_at: now.toISOString(), run_id: null });
    const withAcks = (d: Parameters<NonNullable<Drive>>[0], n: number) => {
      const priority = d.priority && ackRecorder(d.priority, () => lastBuilt.get(n) ?? `${n}:?`, (e) => acks.push(e));
      return { ...d, ...(priority ? { priority: priority as never } : {}) };
    };
    const s = new Scheduler(deps, { driveChain: async (d, claim, stop) => {
      if (claim.issue === 7) return driveChain(withAcks(d, 7), claim, stop);
      let n = 0;
      return driveChain(withAcks(d, 8), claim, (c) => (n++ < 1 ? stop(c) : true));
    } });
    const ackOf = (n: number) => acks.filter((x) => x.startsWith(`${n}:`));
    const runs8 = () => readdirSync(a.paths.runs).filter((d) => d.startsWith("8-"));
    const flight = () => Object.keys(JSON.parse(readFileSync(a.paths.quota, "utf8")).in_flight ?? {});
    const probe = async () => { const r = await buildSpace.admit(99, "implement", a.paths.root); buildSpace.release(99); return r.running; };
    const built8 = () => built.filter((b) => b.issue === 8);
    // tick 1: the stopper's first child is served; tick 2: the ordinary primary starts beside it and holds a build-space reservation
    await s.tick();
    await waitFor({ "the stopper's first child spawned": () => ackOf(7).length === 1 });
    await s.tick();
    await waitFor({ "the ordinary primary spawned": () => ackOf(8).length === 1 });
    // the running implement primary holds an acquired build-space reservation (the probe lists the issues holding one)
    expect(await probe()).toContain(8);
    // the stopper runs plan, implement and its normal review, then its security review's preparation reaches the gate (unserved)
    writeFileSync(rel(7), "");
    await waitFor({ "the stopper's security review is preparing": () => gate.reached(7) }, 60_000);
    expect(ackOf(7)).toEqual(["7:plan", "7:implement", "7:review"]);
    // the gate is inside the review-only preparation: the driver's own read of the pull request's description for a review
    expect(gatedAt).toMatch(/driver\.ts/);
    expect(gatedAt).not.toMatch(/toBoundHead|movedHead|checkHostSpace|verify/i);
    const c7 = (await claimsNow(a.paths)).find((c) => c.issue === 7)!;
    expect(c7.state.stage).toBe("review");
    expect(c7.state.pr).toMatchObject({ number: 9, head_sha: git(origin, "rev-parse", "issue-7").trim() });
    expect(c7.state.securityPass).toBe(true); // the sensitive diff's security pass is the launch being prepared
    // then the primary is cut and owes its fallback, while that gate is closed
    writeFileSync(rel(8), "");
    if (!labelled) {
      // Ordinary control at the same boundary: with no stopper the owed fallback spawns at once, in the same drive, while the
      // other chain's review launch is still preparing; nothing is persisted and the build-space reservation stays with the run.
      await waitFor({ "the fallback spawned": () => ackOf(8).length === 2 });
      expect(built.some((b) => b.issue === 7 && b.pass === "security")).toBe(false); // the other chain's review is still preparing
      expect((await claimsNow(a.paths)).find((c) => c.issue === 8)?.pending_invocation).toBeUndefined();
      expect((await claimsNow(a.paths)).find((c) => c.issue === 8)?.priority_hold).toBeUndefined();
      expect(built8()).toHaveLength(2);
      expect(built8()[1].model).not.toBe(built8()[0].model);
      expect(runs8().filter((d) => d.includes("fallback"))).toHaveLength(1);
      gate.release(7);
      await settled(s);
      return;
    }
    await waitFor({ "the fallback is held and persisted": async () => (await claimsNow(a.paths)).find((c) => c.issue === 8)?.pending_invocation?.kind === "fallback" });
    await waitFor({ "the ordinary drive has ended": () => s.active === 1 });
    expect(built.some((b) => b.issue === 7 && b.pass === "security")).toBe(false); // the stopper's review is still preparing
    expect(ackOf(8)).toHaveLength(1); // no child for the fallback
    expect(built8()).toHaveLength(1);
    expect(runs8().filter((d) => d.includes("fallback"))).toEqual([]); // held before its directory exists
    expect(flight().some((k) => k.includes("issue:8"))).toBe(false); // the quota flight is released
    // the reservation the primary held (asserted above while it ran) is released by the yield
    expect(await probe()).not.toContain(8);
    const c8 = (await claimsNow(a.paths)).find((c) => c.issue === 8)!;
    expect(c8.state.stage).toBe("implement"); // not waiting, not failed
    expect(c8.priority_hold).toMatchObject({ reason: "launch-order" });
    // the stopper's review launch is decided: the fallback is next
    gate.release(7);
    for (let i = 0; i < 6 && ackOf(8).length < 2; i++) {
      await waitFor({ "the stopper's review launch is decided": async () => ackOf(7).includes("7:review:security") || (await claimsNow(a.paths)).find((c) => c.issue === 7)?.state.stage !== "review" });
      await s.tick();
      await new Promise((r) => setTimeout(r, 50));
    }
    await waitFor({ "the fallback spawned": () => ackOf(8).length === 2 });
    expect(built8()[1].model).not.toBe(built8()[0].model); // the fallback's model, not the primary's
    expect(built8()).toHaveLength(2); // the primary ran once, the fallback once
    expect(runs8().filter((d) => d.includes("fallback"))).toHaveLength(1);
    await settled(s);
  };
  it("yields at the fallback's gate while the stopper's security review prepares, with the slot, quota flight and build space released, then starts it once", () => scenario(true), 120_000);
  it("ordinary control: with no label the owed fallback spawns at once in the same drive, beside the other chain's preparing review", () => scenario(false), 120_000);
});

// Spec 380 AC-7: under the utilisation measure a stopper's protected dollars are one more term of each window's projection.
describe("reserved headroom under the utilisation measure (spec 380 AC-7)", () => {
  const FM = "claude-fable-5-2";
  const T = new Date("2026-12-23T12:00:00Z");
  const stage = (name: string) => ({ name, kind: "agent", harness: "claude", model: FM, tier: "strong" }) as never;
  const stages = Object.fromEntries(["spec", "design", "plan", "implement", "review", "fix"].map((n) => [n, stage(n)])) as never;
  const ctx = { stoppers: [884], stages, rescueModel: FM };
  const sample = (i: number, points: number, usd: number) => ({ resets_at: "2026-12-23T16:00:00Z", points, usd, model_usd: { mixed: usd }, closed_at: `2026-12-1${i}T00:00:00Z`, bucket: "mixed" });
  // Rate 1/32 for each window; utilisation 0.5 in both; the stopper's remaining work is 4 + 2 + 2 = 8 USD, the candidate's plan is `plan`.
  async function world(planCost: number, protectedWork = true) {
    const { mkdtempSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { ensureStateDirs, statePaths } = await import("../src/state/paths.ts");
    const paths = statePaths(mkdtempSync(join(tmpdir(), "util-hold-")));
    await ensureStateDirs(paths);
    writeFileSync(paths.quota, JSON.stringify({
      capacity: [], capacity_rule: 3, seeded: true, limits: {}, backoff: {}, window: null, in_flight: {},
      costs: { [`plan|${FM}`]: [planCost], ...(protectedWork ? { [`implement|${FM}`]: [4], [`review|${FM}`]: [2], [`fix|${FM}`]: [2] } : {}) },
      claude_usage: {
        report: { at: "2026-12-23T11:30:00.000Z", run_id: "r", five_hour: { utilization: 0.5, resets_at: "2026-12-23T16:00:00Z" }, seven_day: { utilization: 0.5, resets_at: "2026-12-26T10:00:00Z" } },
        unreported_at: null, since: [], open: { five_hour: null, seven_day: null },
        samples: { five_hour: [0, 1, 2, 3].map((i) => sample(i, 0.3125, 10)), seven_day: [0, 1, 2, 3].map((i) => sample(i, 1.25, 40)) },
        deferred: { five_hour: {}, seven_day: {} }, measure: "utilisation",
      },
    }));
    await writeClaim(paths, { issue: 884, state: { ...initialChainState(884), stage: "implement", track: "issue", sensitive: true } as never, worktree: "/w", started_at: "2026-12-23T01:00:00Z", last_activity_at: "2026-12-23T01:00:00Z", run_id: null });
    return paths;
  }
  const req = { what: "issue:3", stage: "plan", tier: "strong" as const, harness: "claude" as const, model: FM, priority: ctx };

  it("admits at a projection of exactly 1 and holds above it, through planLaunch, admitPinnedRun and headroomHeldNow", async () => {
    const { planLaunch, admitPinnedRun, headroomHeldNow, DEFAULT_QUOTA_PARAMS } = await import("../src/quota/book.ts");
    const admitted = await world(8);
    expect(await headroomHeldNow(admitted, req as never, FM, DEFAULT_QUOTA_PARAMS, T)).toBe(false);
    expect(await admitPinnedRun(admitted, req as never, FM, DEFAULT_QUOTA_PARAMS, T)).toEqual({ kind: "run" });
    expect(await planLaunch(await world(8), req as never, DEFAULT_QUOTA_PARAMS, T)).toMatchObject({ kind: "run", harness: "claude" });
    const held = await world(9);
    expect(await headroomHeldNow(held, req as never, FM, DEFAULT_QUOTA_PARAMS, T)).toBe(true);
    const pinned = await admitPinnedRun(held, req as never, FM, DEFAULT_QUOTA_PARAMS, T);
    expect(pinned).toMatchObject({ kind: "hold", reason: "reserved-headroom", detail: { measure: "utilisation", window: "seven_day", utilization: 0.5, estimate: 9, reserved: 8, stoppers: [884], in_flight: 0, since_usd: 0 } });
    const d = await planLaunch(await world(9), req as never, DEFAULT_QUOTA_PARAMS, T);
    expect(d).toMatchObject({ kind: "hold", detail: { measure: "utilisation", window: "seven_day", window_end: "2026-12-26T10:00:00Z", projection: 0.5 + 17 / 32 } });
    if (d.kind !== "hold") throw new Error("expected a hold");
    expect(d.detail).not.toHaveProperty("spent");
    expect(d.detail).not.toHaveProperty("capacity");
  });

  it("has no hold without protected dollars, and reads no deferral key", async () => {
    const { planLaunch, DEFAULT_QUOTA_PARAMS, readBook } = await import("../src/quota/book.ts");
    const paths = await world(9, false);
    expect(await planLaunch(paths, req as never, DEFAULT_QUOTA_PARAMS, T)).toMatchObject({ kind: "run" });
    const b = await readBook(paths);
    expect(b.claude_usage!.deferred).toEqual({ five_hour: {}, seven_day: {} });
  });
});
