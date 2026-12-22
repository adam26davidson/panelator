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
import { ackRecorder, barriers, type PriorityHooks } from "./helpers/pipeline-priority-harness.ts";
import { issue, routes, setup, settled, waitFor, type Drive } from "./helpers/loop-harness.ts";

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
