// Spec 345 AC-10: the batched self-update against the real loop, and the real driver wherever a chain goes through stages.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { driveChain } from "../src/chain/driver.ts";
import { initialChainState } from "../src/chain/machine.ts";
import type { ChainState } from "../src/chain/types.ts";
import { ensureWorktree } from "../src/runner/worktree.ts";
import { Scheduler } from "../src/service/loop.ts";
import { listClaims, writeClaim, type Claim } from "../src/state/claims.ts";
import { writePaused } from "../src/state/paused.ts";
import { approve, ghRoutes, plan, scriptedAdapter, type Scripted } from "./helpers/driver-harness.ts";
import {
  answeredRoutes, grantLog, issue, noUpdate, readyClaim, record, routes, serviceRecords, settled, setup, updateMain, waitFor, withStanding, type Drive, type Harness,
} from "./helpers/loop-harness.ts";
import { git } from "./helpers/repo-pair.ts";

const HOUR = 3600_000;
const START = Date.parse("2026-10-12T12:00:00Z");
const at = (h: Harness, ms: number) => h.setNow(new Date(START + ms));
const changes = { verdict: "changes_requested", findings_on_pr: [{ criterion: "AC-1", file: "a.txt", line: 1, scenario: "z" }], declined_to_judge: [] };
const handoffs = (h: Harness) => serviceRecords(h.paths).filter((r) => r.kind === "restart-handoff");
const phases = (h: Harness) => serviceRecords(h.paths).filter((r) => r.kind === "restart-batch" && r.event !== "extended").map((r) => `${r.event}:${r.phase}:${r.reason}`);
const stateOf = async (h: Harness, issue: number) => (await listClaims(h.paths)).find((c) => c.issue === issue)?.state;
const claimAt = (h: Harness, issue: number, over: Partial<ChainState>, rest: Partial<Claim> = {}) =>
  writeClaim(h.paths, { issue, state: { ...initialChainState(issue), ...over }, worktree: join(h.pair.worktrees, `issue-${issue}`), started_at: h.deps.now().toISOString(), last_activity_at: h.deps.now().toISOString(), run_id: null, ...rest });

/** A drive stub that asks for each claim's first step and holds it until released. */
function gated() {
  const held = new Map<number, () => void>();
  const ran: string[] = [];
  const drive: Drive = async (_d, claim, isStopping) => {
    if (isStopping(claim)) return claim;
    ran.push(`${claim.issue}:${claim.state.stage}`);
    await new Promise<void>((r) => held.set(claim.issue, r));
    return claim;
  };
  return { drive, ran, release: (issue: number) => held.get(issue)!() };
}

describe("batching with a stub drive", () => {
  it("serves as usual while batching, restarting an empty process at four hours and not before, without moving the times for later merges (AC-2, AC-3)", async () => {
    const h = await setup(routes([]));
    updateMain(h.deps);
    const first = await h.s.tick();
    expect(first.restartPending).toBe(false);
    expect(first.restart).toMatchObject({ phase: "batching", earliest_at: "2026-10-12T16:00:00.000Z", deadline_at: "2026-10-12T18:00:00.000Z", sha: "ordinary-1" });
    for (const ms of [HOUR, 3 * HOUR, 4 * HOUR - 1]) {
      at(h, ms);
      expect((await h.s.tick()).restart).toMatchObject({ phase: "batching", deadline_at: "2026-10-12T18:00:00.000Z" });
    }
    expect(h.started).toEqual([]);
    at(h, 4 * HOUR);
    await readyClaim(h, 7);
    const last = await h.s.tick();
    // Idle wins over the saved claim: nothing is started, and the claim waits for the next process.
    expect(last.restart).toMatchObject({ phase: "draining", reason: "idle" });
    expect(last.restartPending).toBe(true);
    await h.s.tick();
    expect(h.started).toEqual([-1]);
    expect(phases(h)).toEqual(["queued:batching:null", "phase:draining:idle"]);

    noUpdate(h.deps);
    const resumed: number[] = [];
    const next = h.watch(new Scheduler(h.deps, { driveChain: async (_d, c) => { resumed.push(c.issue); return c; } }));
    const tick = await next.tick();
    await settled(next);
    expect(resumed).toEqual([7]);
    expect(tick.restart).toBeUndefined();
  }, 60_000);

  it("requests the restart when the last drive ends between ticks, once, and never while a drive runs before the deadline (AC-3)", async () => {
    const g = gated();
    const h = await setup(routes([]), 1, g.drive);
    await claimAt(h, 7, { stage: "review" });
    updateMain(h.deps);
    await h.s.tick();
    noUpdate(h.deps);
    at(h, 5 * HOUR);
    expect((await h.s.tick()).restart?.phase).toBe("batching");
    g.release(7);
    await waitFor({ "restart requested": () => h.started.length === 1 });
    await h.s.tick();
    expect(h.started).toEqual([-1]);
  }, 60_000);

  it("restarts from a tick in which the last drive ends, and grants nothing after it (AC-3)", async () => {
    const g = gated();
    const h = await setup(routes([]), 2, g.drive);
    await claimAt(h, 7, { stage: "review" });
    updateMain(h.deps);
    await h.s.tick();
    noUpdate(h.deps);
    at(h, 5 * HOUR);
    // The drive ends during the tick's fetch.
    const fetch = h.deps.fetchOrigin;
    h.deps.fetchOrigin = async () => { g.release(7); await settled(h.s); await fetch(); };
    const tick = await h.s.tick();
    expect(tick.restart).toMatchObject({ phase: "draining", reason: "idle" });
    expect(g.ran).toEqual(["7:review"]);
    expect(h.started).toEqual([-1]);
  }, 60_000);

  it("grants no new claim when the deadline passes during the shortlist's reads (AC-2, AC-4)", async () => {
    const h = await setup(routes([issue(1)]));
    updateMain(h.deps);
    const list = h.deps.gh.listOpenIssues.bind(h.deps.gh);
    h.deps.gh.listOpenIssues = async () => { at(h, 6 * HOUR); return list(); };
    const tick = await h.s.tick();
    expect(tick.claimed).toEqual([]);
    expect(await listClaims(h.paths)).toEqual([]);
    expect(tick.restart?.phase).toBe("draining");
    expect(h.started).toEqual([-1]);
  }, 60_000);

  it("holds writing claims back without giving up their slot to them, and drains fully once the admitted writer ends (AC-4, AC-5)", async () => {
    const g = gated();
    const h = await setup(routes([]), 2, g.drive);
    await claimAt(h, 7, { stage: "implement" });
    updateMain(h.deps);
    await h.s.tick();
    noUpdate(h.deps);
    at(h, 30 * HOUR);
    // Ahead of the ready claim in listing order, and fenced: the one free slot goes past it.
    await claimAt(h, 5, { stage: "plan" });
    await claimAt(h, 8, { stage: "review" });
    // Older than the liveness window: a serving drain judges no claim stalled and marks when it began (AC-7).
    await claimAt(h, 6, { stage: "fix" }, { last_activity_at: new Date(START).toISOString() });
    const tick = await h.s.tick();
    expect(tick.released).toEqual([]);
    expect(JSON.parse(readFileSync(h.paths.host, "utf8")).restart_pending_since).toBe(h.deps.now().toISOString());
    expect(tick.restart).toMatchObject({ phase: "serving-drain", reason: "deadline" });
    expect(tick.restartPending).toBe(false);
    expect(g.ran).toEqual(["7:implement", "8:review"]);
    g.release(7);
    await waitFor({ "full drain": () => phases(h).at(-1) === "phase:draining:deadline" });
    expect(h.started).toEqual([]);
    expect((await h.s.tick()).restartPending).toBe(true);
    g.release(8);
    await waitFor({ "restart requested": () => h.started.length === 1 });
    expect(g.ran).toEqual(["7:implement", "8:review"]);
  }, 60_000);

  it("treats a held standing wake as a writer and starts no other wake or claim (AC-4, AC-5)", async () => {
    const log = grantLog();
    const g = gated();
    const h = await setup(routes([]), 3, g.drive);
    await withStanding(h, log);
    updateMain(h.deps);
    await h.s.tick();
    noUpdate(h.deps);
    expect(log.grants).toEqual(["standing"]);
    at(h, 6 * HOUR);
    await claimAt(h, 8, { stage: "review" });
    const tick = await h.s.tick();
    expect(tick.restart?.phase).toBe("serving-drain");
    expect(tick.standing).toEqual([]);
    expect(g.ran).toEqual(["8:review"]);
    g.release(8);
    await settled(h.s, 1);
    expect(h.started).toEqual([]);
    await log.release("standing", h.s);
    await waitFor({ "restart requested": () => h.started.length === 1 });
    expect(phases(h).at(-1)).toBe("phase:draining:deadline");
  }, 60_000);

  it("resumes an answered question during a serving drain (AC-4)", async () => {
    const g = gated();
    const h = await setup(answeredRoutes(), 2, g.drive);
    await claimAt(h, 9, { stage: "implement" });
    updateMain(h.deps);
    await h.s.tick();
    noUpdate(h.deps);
    at(h, 6 * HOUR);
    await writePaused(h.paths, record());
    const tick = await h.s.tick();
    expect(tick.restart?.phase).toBe("serving-drain");
    expect(tick.claimed).toEqual([7]);
    expect(g.ran).toContain("7:paused");
  }, 60_000);

  it.each(["batching", "serving-drain", "draining"] as const)("an urgent merge from %s starts the full drain: nothing new, nothing killed (AC-6)", async (from) => {
    const g = gated();
    const h = await setup(routes([]), 3, g.drive);
    await claimAt(h, 7, { stage: "implement" });
    updateMain(h.deps);
    await h.s.tick();
    if (from === "serving-drain") at(h, 6 * HOUR);
    if (from === "draining") updateMain(h.deps, "urgent");
    if (from !== "batching") expect((await h.s.tick()).restart?.phase).toBe(from);
    updateMain(h.deps, "urgent");
    await claimAt(h, 8, { stage: "review" });
    const tick = await h.s.tick();
    expect(tick.restart).toMatchObject({ phase: "draining", prs: [900], issues: [900] });
    expect(tick.restartPending).toBe(true);
    expect(g.ran.filter((r) => r === "7:implement")).toEqual(["7:implement"]);
    // Only the serving drain that was already on had started the review.
    if (from !== "serving-drain") expect(g.ran).toEqual(["7:implement"]);
    expect(h.started).toEqual([]);
  }, 60_000);

  it("drains at once when an urgent merge's metadata cannot be read, and logs why (AC-6, AC-9)", async () => {
    const h = await setup([{ method: "GET", path: /^\/repos\/o\/r\/commits\/[^/]+\/pulls$/, reply: () => ({ status: 404, body: { message: "gone" } }) }, ...routes([])]);
    updateMain(h.deps);
    const tick = await h.s.tick();
    expect(tick.restart).toMatchObject({ phase: "draining", reason: "unknown" });
    expect(serviceRecords(h.paths).find((r) => r.event === "promoted")).toMatchObject({ sha: "ordinary-1", causes: [expect.stringContaining("gone")] });
    expect(tick.errors).toEqual([]);
  }, 60_000);

  it("reads no PR metadata for an unchanged or irrelevant head (AC-1, AC-6)", async () => {
    const h = await setup(routes([]));
    await h.s.tick();
    updateMain(h.deps, "urgent", ["tools/scheduler/test/a.test.ts", "web/a.ts"]);
    expect((await h.s.tick()).restart).toBeUndefined();
    expect(h.gh.calls.filter((c) => c.url.includes("/commits/") && c.url.includes("/pulls"))).toEqual([]);
  }, 60_000);

  it("a stop during a drain is a plain graceful stop: no hand-off line and no restart (AC-8)", async () => {
    let finish = () => {};
    const h = await setup(routes([]), 1, async (_d, claim, isStopping) => {
      isStopping(claim);
      await new Promise<void>((r) => { finish = r; });
      isStopping(claim);
      return claim;
    });
    await claimAt(h, 7, { stage: "implement" });
    updateMain(h.deps);
    await h.s.tick();
    updateMain(h.deps, "urgent");
    await h.s.tick();
    h.s.stop("SIGTERM");
    finish();
    await settled(h.s);
    expect(handoffs(h)).toEqual([]);
    expect(h.started).toEqual([]);
  }, 60_000);
});

/**
 * Two chains under the real driveChain: issue 8's plan is held open (the writer), issue 7 waits at verify with its PR
 * open. `sensitive` puts a sensitive path on 7's branch, so its review runs a security pass too.
 */
async function twoChains(reviews: Scripted[], sensitive = false, over: Partial<ChainState> = {}) {
  const h = await setup(routes([]), 2, driveChain);
  const wt = await ensureWorktree(h.pair.repo, h.pair.worktrees, 7);
  if (sensitive) {
    const file = join(wt.path, "backend", "api", "auth", "token.rs");
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, "// auth\n");
    git(wt.path, "add", "-A");
    git(wt.path, "commit", "-q", "-m", "auth");
  }
  git(wt.path, "push", "-q", "-u", "origin", "issue-7");
  const sha = git(wt.path, "rev-parse", "HEAD").trim();
  // The driver's GraphQL route would answer the loop's issue count too.
  h.gh.routes.unshift(...ghRoutes(sha).filter((r) => String(r.path) !== String(/^\/graphql$/)));
  const adapter = scriptedAdapter({ plan: [plan], review: reviews });
  const gate = join(h.pair.root, "release-plan");
  const build = adapter.buildCommand.bind(adapter);
  adapter.buildCommand = (run) => {
    const cmd = build(run);
    if (run.stage !== "plan") return cmd;
    return { ...cmd, argv: ["/bin/sh", "-c", 'while [ ! -e "$1" ]; do sleep 0.05; done; shift; exec "$@"', "sh", gate, ...cmd.argv] };
  };
  h.deps.adapterFor = () => adapter;
  h.deps.freeSpace = async () => ({ bytes: 20 * 2 ** 30, inodes: 1e6 });
  const stages = () => adapter.ran.map((r) => r.split(":")[0]);
  await ensureWorktree(h.pair.repo, h.pair.worktrees, 8);
  await claimAt(h, 8, { stage: "plan" });
  updateMain(h.deps);
  await h.s.tick();
  await waitFor({ "the plan run started": () => stages().length === 1 });
  noUpdate(h.deps);
  at(h, 6 * HOUR);
  await claimAt(h, 7, { stage: "verify", pr: { number: 9, head_sha: sha }, ...over }, { worktree: wt.path });
  return { ...h, stages, release: () => writeFileSync(gate, "") };
}

/** Releases the held writer and shows that the drain ends it at its boundary, and that the next process goes on there. */
async function finishDrain(h: Awaited<ReturnType<typeof twoChains>>, expected: string[]) {
  const before = h.stages();
  h.release();
  await waitFor({ "restart requested": () => h.started.length === 1 });
  expect(h.stages()).toEqual(before);
  expect(handoffs(h).filter((r) => r.issue === 8)).toEqual([expect.objectContaining({ stage: "implement", phase: "draining" })]);
  const resumed: string[] = [];
  const next = h.watch(new Scheduler(h.deps, { driveChain: async (_d, c) => { resumed.push(`${c.issue}:${c.state.stage}`); return c; } }));
  await next.tick();
  await settled(next);
  expect(resumed.sort()).toEqual(expected);
  expect(h.started).toEqual([-1]);
}

describe("a serving drain under the real driveChain", () => {
  it.each([false, true])("takes another chain through verify, both reviews and merge while a writer is held (rescue: %s) (AC-4, AC-5, AC-8)", async (rescueRun) => {
    const h = await twoChains([approve, approve], true, { rescueRun });
    const tick = await h.s.tick();
    expect(tick.restart?.phase).toBe("serving-drain");
    await waitFor({ "chain 7 merged": async () => (await stateOf(h, 7)) === undefined && h.s.active === 1 });
    expect(h.stages()).toEqual(["plan", "review", "review"]);
    expect(h.gh.calls.some((c) => c.method === "PUT" && c.url === "/repos/o/r/pulls/9/merge")).toBe(true);
    expect(h.started).toEqual([]);
    expect(handoffs(h)).toEqual([]);
    await finishDrain(h, ["8:implement"]);
  }, 90_000);

  it("leaves the fix a review asks for fenced, with no attempt spent (AC-4, AC-8)", async () => {
    const h = await twoChains([changes]);
    await h.s.tick();
    await waitFor({ "chain 7 handed off": () => handoffs(h).length === 1 });
    expect(handoffs(h)[0]).toMatchObject({ issue: 7, stage: "fix", phase: "serving-drain" });
    expect(await stateOf(h, 7)).toMatchObject({ stage: "fix", attempt: 1 });
    // A later tick starts neither the held claim nor anything else.
    await h.s.tick();
    expect(h.stages()).toEqual(["plan", "review"]);
    await finishDrain(h, ["7:fix", "8:implement"]);
  }, 90_000);

  it.each([
    ["waiting on a fix", { stage: "waiting", resumeStage: "fix" }, {}, false],
    ["unblocked, on to verify and review", { stage: "blocked" }, { pendingEvent: { type: "unblocked", main_sha: "a".repeat(40) } }, true],
    ["waiting on a review", { stage: "waiting", resumeStage: "review" }, {}, true],
  ] as const)("does not let a transition smuggle a writer in: %s (AC-4)", async (_name, over, rest, reviewed) => {
    const h = await twoChains([changes]);
    const c = (await listClaims(h.paths)).find((x) => x.issue === 7)!;
    await writeClaim(h.paths, { ...c, ...rest, state: { ...c.state, ...over } as ChainState });
    await h.s.tick();
    await settled(h.s, 1);
    expect(h.stages()).toEqual(reviewed ? ["plan", "review"] : ["plan"]);
    h.release();
    await waitFor({ "restart requested": () => h.started.length === 1 });
    expect(h.stages().filter((s) => s === "fix" || s === "implement")).toEqual([]);
  }, 90_000);
});
