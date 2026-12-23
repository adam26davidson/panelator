import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { listClaims, readClaim, writeClaim } from "../src/state/claims.ts";
import { initialChainState } from "../src/chain/machine.ts";
import { listPaused, writePaused } from "../src/state/paused.ts";
import type { Claim } from "../src/state/claims.ts";
import { git } from "./helpers/repo-pair.ts";
import { issue, routes, setup, ME, BOT_LOGIN, comment, pausedState, record, waiting, firstStep, settled, labelCalls, type Harness, FUTURE, PAST, writeWaiting, rmClaim, holdingDrive, grantLog, readyClaim, prClaim, withStanding, answeredRoutes } from "./helpers/loop-harness.ts";

describe("Scheduler.tick: a postponed chain holds its slot (spec 009)", () => {
  it("claims nothing while a waiting claim holds the only slot, and starts the chain once postponedUntil passes (AC-1)", async () => {
    const h = await setup(routes([issue(1)]));
    await writeWaiting(h, 7, FUTURE);
    const t = await h.s.tick();
    expect(t.claimed).toEqual([]);
    expect(t.held).toBe(1);
    expect(labelCalls(h.gh, 1)).toEqual([]);
    expect(h.gh.calls.filter((c) => c.method === "POST" && c.url === "/repos/o/r/issues/1/comments")).toEqual([]);
    expect((await listClaims(h.paths)).map((c) => c.issue)).toEqual([7]);
    expect(existsSync(join(h.pair.worktrees, "issue-1"))).toBe(false);
    // Past the liveness window as well as the reset: the claim was last active at 12:00 (spec 023).
    h.setNow(new Date("2026-10-12T14:30:00Z"));
    const t2 = await h.s.tick();
    await settled(h.s);
    expect(h.started).toEqual([7]);
    expect(t2.claimed).toEqual([]);
    expect(t2.released).toEqual([]);
  }, 30_000);

  it("counts the waiting claim, not the running chain (AC-2)", async () => {
    const { st, drive } = holdingDrive();
    const shortlist: unknown[] = [];
    const h = await setup(routes(shortlist), 2, drive);
    await writeClaim(h.paths, { issue: 3, state: { ...initialChainState(3), stage: "implement" }, worktree: join(h.pair.worktrees, "issue-3"), started_at: h.deps.now().toISOString(), last_activity_at: h.deps.now().toISOString(), run_id: null });
    await h.s.tick();
    await writeWaiting(h, 7, FUTURE);
    shortlist.push(issue(1), issue(2));
    const t = await h.s.tick();
    expect(t.held).toBe(2);
    expect(t.claimed).toEqual([]);
    st.release();
  }, 30_000);

  it("claims exactly one issue with slots: 2 and one waiting claim (AC-2)", async () => {
    const h = await setup(routes([issue(2), issue(1)]), 2);
    await writeWaiting(h, 7, FUTURE);
    const t = await h.s.tick();
    expect(t.held).toBe(1);
    expect(t.claimed).toEqual([1]);
  }, 30_000);

  it("claims past a paused issue, and past the claim a crash left beside its record (AC-3)", async () => {
    const h = await setup(routes([waiting(), issue(1)]));
    await writePaused(h.paths, record());
    const t = await h.s.tick();
    expect(t.held).toBe(0);
    expect(t.claimed).toEqual([1]);
    expect(labelCalls(h.gh, 7)).toEqual([]);

    const h2 = await setup(routes([waiting(), issue(1)]));
    await writePaused(h2.paths, record());
    await writeClaim(h2.paths, { issue: 7, state: pausedState(), worktree: join(h2.pair.worktrees, "issue-7"), started_at: h2.deps.now().toISOString(), last_activity_at: h2.deps.now().toISOString(), run_id: null });
    expect((await h2.s.tick()).claimed).toEqual([1]);
  }, 30_000);

  it("resumes an answered paused issue before a shortlisted issue (AC-4, as amended by spec 016 AC-2)", async () => {
    const rs = routes([waiting(), issue(8, ["validated", "class:product", "priority"])], {}, { 7: [comment(500, BOT_LOGIN, "2026-10-12T08:00:00Z", "q"), comment(501, ME, "2026-10-12T09:00:00Z", "Use the file store.")] });
    const h = await setup(rs, 1, firstStep);
    await writeWaiting(h, 3, FUTURE);
    await writePaused(h.paths, record());
    const t = await h.s.tick();
    await settled(h.s);
    expect(t.claimed).toEqual([7]);
    expect(labelCalls(h.gh, 8)).toEqual([]);
  }, 30_000);

  it("starts one over-held chain per running slot and claims nothing until held is below slots (AC-5)", async () => {
    const { st, drive } = holdingDrive();
    const h = await setup(routes([issue(1)]), 1, drive);
    for (const n of [5, 6, 7]) await writeWaiting(h, n, PAST);
    const order = (await listClaims(h.paths)).map((c) => c.issue);
    const t = await h.s.tick();
    expect(t.held).toBe(3);
    expect(t.claimed).toEqual([]);
    expect(st.started).toEqual([order[0]]);
    expect((await listClaims(h.paths)).map((c) => c.issue)).toEqual(order);
    await rmClaim(h, order[0]);
    st.release();
    await settled(h.s);
    const t2 = await h.s.tick();
    expect(t2.held).toBe(2);
    expect(t2.claimed).toEqual([]);
    expect(st.started).toEqual([order[0], order[1]]);
    expect((await listClaims(h.paths)).map((c) => c.issue)).toEqual(order.slice(1));
    st.release();
  }, 30_000);

  it("claims the next issue on the tick after the waiting claim goes (AC-6)", async () => {
    const h = await setup(routes([issue(1)]));
    await writeWaiting(h, 7, FUTURE);
    expect((await h.s.tick()).claimed).toEqual([]);
    await rmClaim(h, 7);
    expect((await h.s.tick()).claimed).toEqual([1]);
  }, 30_000);
});
describe("Scheduler.tick: a waiting claim is not stalled (spec 023)", () => {
  const waitingClaim = (h: Harness, n: number, postponedUntil: string, last_activity_at: string, state: Partial<Claim["state"]> = {}) =>
    writeClaim(h.paths, {
      issue: n, state: { ...initialChainState(n), stage: "waiting", resumeStage: "plan", postponedUntil, ...state },
      worktree: join(h.pair.worktrees, `issue-${n}`), started_at: "2026-10-09T00:00:00Z", last_activity_at, run_id: null,
    });
  const releaseCalls = (h: Harness, n: number) => h.gh.calls.filter((c) => (c.method === "POST" && c.url === `/repos/o/r/issues/${n}/comments`) || (c.method === "DELETE" && c.url === `/repos/o/r/issues/${n}/labels/in-progress`));
  const prCalls = (h: Harness) => h.gh.calls.filter((c) => c.method !== "GET" && (c.url.includes("/pulls/") || c.url.includes("/git/refs/")));

  it("starts a claim on the first tick after its reset, activity 2h12m old, closing nothing (AC-1, the #15 incident)", async () => {
    const h = await setup(routes([]));
    await waitingClaim(h, 15, "2026-10-12T12:00:00Z", "2026-10-12T09:48:00Z", { track: "spec", resumeStage: "spec", pr: { number: 73, head_sha: "abc" } });
    h.setNow(new Date("2026-10-12T12:00:11Z"));
    const t = await h.s.tick();
    await settled(h.s);
    expect(t.errors).toEqual([]);
    expect(t.released).toEqual([]);
    expect(h.started).toEqual([15]);
    expect(releaseCalls(h, 15)).toEqual([]);
    expect(prCalls(h)).toEqual([]);
    expect((await listClaims(h.paths)).map((c) => c.issue)).toEqual([15]);
  }, 30_000);

  it("starts a claim on the first tick 43 hours after its reset (AC-2, a machine asleep through the reset)", async () => {
    const h = await setup(routes([]));
    await waitingClaim(h, 15, "2026-10-10T17:00:00Z", "2026-10-10T14:57:00Z");
    h.setNow(new Date("2026-10-12T12:00:00Z"));
    const t = await h.s.tick();
    await settled(h.s);
    expect(t.released).toEqual([]);
    expect(h.started).toEqual([15]);
    expect(releaseCalls(h, 15)).toEqual([]);
  }, 30_000);

  it("keeps a claim queued behind a full slot past the window, and starts it when the slot frees (AC-3, the #17 incident)", async () => {
    const { st, drive } = holdingDrive();
    const h = await setup(routes([issue(1)]), 1, drive);
    await writeClaim(h.paths, { issue: 3, state: { ...initialChainState(3), stage: "implement" }, worktree: join(h.pair.worktrees, "issue-3"), started_at: h.deps.now().toISOString(), last_activity_at: h.deps.now().toISOString(), run_id: null });
    await h.s.tick();
    expect(st.started).toEqual([3]);
    await waitingClaim(h, 7, "2026-10-12T12:05:00Z", "2026-10-12T12:00:00Z");
    for (const at of ["2026-10-12T14:30:00Z", "2026-10-12T20:00:00Z"]) {
      h.setNow(new Date(at));
      const t = await h.s.tick();
      expect(t.released).toEqual([]);
      expect(t.claimed).toEqual([]);
      expect(t.held).toBe(2);
      expect(st.started).toEqual([3]);
    }
    expect(releaseCalls(h, 7)).toEqual([]);
    await rmClaim(h, 3);
    st.release();
    await settled(h.s);
    const t = await h.s.tick();
    expect(t.released).toEqual([]);
    expect(t.claimed).toEqual([]);
    expect(st.started).toEqual([3, 7]);
    st.release();
  }, 30_000);

  it.each([["ahead", FUTURE], ["passed", PAST]])("still drops a waiting claim whose in-progress label was removed, reset %s (AC-4)", async (_when, until) => {
    const h = await setup(routes([], { 7: ["validated"] }));
    await waitingClaim(h, 7, until, "2026-10-12T11:59:00Z");
    const t = await h.s.tick();
    await settled(h.s);
    expect(t.released).toEqual([7]);
    expect(h.started).toEqual([]);
    expect(await listClaims(h.paths)).toEqual([]);
  }, 30_000);

  it.each(["implement", "verify"] as const)("still expires a claim in %s with stale activity (AC-5)", async (stage) => {
    const h = await setup(routes([]));
    const wt = join(h.pair.worktrees, "issue-7");
    git(h.pair.repo, "worktree", "add", "-q", "-B", "issue-7", wt, "origin/main");
    await writeClaim(h.paths, { issue: 7, state: { ...initialChainState(7), stage }, worktree: wt, started_at: "2026-10-12T00:00:00Z", last_activity_at: "2026-10-12T09:48:00Z", run_id: null });
    const t = await h.s.tick();
    expect(t.released).toEqual([7]);
    expect(h.started).toEqual([]);
  }, 30_000);

  it("leaves waiting when stepped, with fresh activity, so normal liveness then applies (AC-6)", async () => {
    const h = await setup(routes([]), 1, firstStep);
    const wt = join(h.pair.worktrees, "issue-7");
    git(h.pair.repo, "worktree", "add", "-q", "-B", "issue-7", wt, "origin/main");
    await writeClaim(h.paths, { issue: 7, state: { ...initialChainState(7), stage: "waiting", resumeStage: "plan", postponedUntil: "2026-10-12T12:00:00Z" }, worktree: wt, started_at: "2026-10-12T00:00:00Z", last_activity_at: "2026-10-12T09:48:00Z", run_id: null });
    h.setNow(new Date("2026-10-12T12:00:11Z"));
    expect((await h.s.tick()).released).toEqual([]);
    await settled(h.s);
    const stepped = await readClaim(h.paths, 7);
    expect(stepped?.state.stage).toBe("plan");
    expect(stepped?.last_activity_at).toBe("2026-10-12T12:00:11.000Z");
    h.setNow(new Date("2026-10-12T14:00:12Z"));
    expect((await h.s.tick()).released).toEqual([7]);
  }, 30_000);
});
describe("Scheduler.tick: fair slot scheduling (spec 016)", () => {
  it("resumes an answered question before a claim on disk, then starts the claim once it ends (AC-1)", async () => {
    const log = grantLog();
    const h = await setup(answeredRoutes(), 1, log.drive);
    await readyClaim(h, 3);
    await writePaused(h.paths, record());
    const t = await h.s.tick();
    await settled(h.s, 1);
    expect(t.claimed).toEqual([7]);
    expect(log.grants).toEqual(["chain:7"]);
    expect(h.s.active).toBe(1);
    await rmClaim(h, 7);
    await log.release("chain:7", h.s);
    await h.s.tick();
    await settled(h.s, 1);
    expect(log.grants).toEqual(["chain:7", "chain:3"]);
    await log.release("chain:3", h.s);
  }, 30_000);

  it("resumes an answered question while a postponed claim holds the slot, and claims nothing new (AC-2)", async () => {
    const log = grantLog();
    const h = await setup(answeredRoutes([issue(8, ["validated", "class:product", "priority"])]), 1, log.drive);
    await writeWaiting(h, 3, FUTURE);
    await writePaused(h.paths, record());
    const t = await h.s.tick();
    await settled(h.s, 1);
    expect(t.claimed).toEqual([7]);
    expect(t.held).toBe(2);
    expect(labelCalls(h.gh, 8)).toEqual([]);
    h.setNow(new Date("2026-10-12T14:00:00Z"));
    expect((await h.s.tick()).claimed).toEqual([]);
    await settled(h.s, 1);
    expect(log.grants).toEqual(["chain:7"]);
    await rmClaim(h, 7);
    await log.release("chain:7", h.s);
    await h.s.tick();
    await settled(h.s, 1);
    expect(log.grants).toEqual(["chain:7", "chain:3"]);
    expect(labelCalls(h.gh, 8)).toEqual([]);
    await log.release("chain:3", h.s);
  }, 30_000);

  it("waits for a running slot, then resumes the answer before a claim, a standing agent or the shortlist (AC-3)", async () => {
    const log = grantLog();
    const h = await setup(answeredRoutes([issue(8, ["validated", "class:product", "priority"])]), 1, log.drive);
    await withStanding(h, log, false);
    await readyClaim(h, 3);
    await h.s.tick();
    await settled(h.s, 1);
    expect(log.grants).toEqual(["chain:3"]);
    await writePaused(h.paths, record());
    await withStanding(h, log, true);
    expect((await h.s.tick()).claimed).toEqual([]);
    expect(await listPaused(h.paths)).toEqual([expect.objectContaining({ issue: 7 })]);
    await rmClaim(h, 3);
    await readyClaim(h, 4);
    await log.release("chain:3", h.s);
    const t = await h.s.tick();
    await settled(h.s, 1);
    expect(t.claimed).toEqual([7]);
    expect(t.standing).toEqual([]);
    expect(log.grants).toEqual(["chain:3", "chain:7"]);
    expect(labelCalls(h.gh, 8)).toEqual([]);
    await log.release("chain:7", h.s);
  }, 30_000);

  it("runs a due standing agent although claims on disk fill the held count, then the first claim (AC-4, AC-8)", async () => {
    const log = grantLog();
    const h = await setup(routes([]), 1, log.drive);
    await withStanding(h, log);
    for (const n of [5, 6, 7]) await readyClaim(h, n);
    const t = await h.s.tick();
    await settled(h.s, 1);
    expect(t.held).toBe(3);
    expect(t.standing).toEqual(["action-audit"]);
    expect(log.grants).toEqual(["standing"]);
    expect(h.s.active).toBe(1);
    await log.release("standing", h.s);
    const t2 = await h.s.tick();
    await settled(h.s, 1);
    expect(t2.standing).toEqual([]);
    expect(log.grants).toEqual(["standing", "chain:5"]);
    expect(h.s.active).toBe(1);
    await log.release("chain:5", h.s);
  }, 30_000);

  it("alternates an always-due standing agent with ready chains (AC-5, AC-8)", async () => {
    const log = grantLog();
    const h = await setup(routes([]), 1, log.drive);
    await withStanding(h, log);
    await readyClaim(h, 5);
    await readyClaim(h, 6);
    for (let i = 0; i < 4; i++) {
      await h.s.tick();
      await settled(h.s, 1);
      expect(h.s.active).toBe(1);
      await log.release(log.grants[log.grants.length - 1], h.s);
    }
    expect(log.grants).toEqual(["standing", "chain:5", "standing", "chain:5"]);
  }, 30_000);

  it("gives the slot to the other kind when the one whose turn it is has nothing ready, and grants nothing when neither has (AC-6)", async () => {
    const log = grantLog();
    const h = await setup(routes([]), 1, log.drive);
    await withStanding(h, log);
    await writeWaiting(h, 3, FUTURE);
    await h.s.tick();
    await settled(h.s, 1);
    await log.release("standing", h.s);
    // The turn favours a chain now, but the only claim waits into the future.
    await h.s.tick();
    await settled(h.s, 1);
    expect(log.grants).toEqual(["standing", "standing"]);
    await log.release("standing", h.s);

    const log2 = grantLog();
    const h2 = await setup(routes([]), 1, log2.drive);
    await withStanding(h2, log2, false);
    await readyClaim(h2, 4);
    await h2.s.tick();
    await settled(h2.s, 1);
    expect(log2.grants).toEqual(["chain:4"]);
    await rmClaim(h2, 4);
    await log2.release("chain:4", h2.s);
    const t = await h2.s.tick();
    await settled(h2.s);
    expect(log2.grants).toEqual(["chain:4"]);
    expect(t.standing).toEqual([]);
    expect(h2.s.active).toBe(0);
  }, 30_000);

  it("keeps a postponed claim's slot against new claims while a standing agent runs, and shares slots: 2 (AC-7, AC-8)", async () => {
    const log = grantLog();
    const h = await setup(routes([issue(1)]), 1, log.drive);
    await withStanding(h, log);
    await writeWaiting(h, 3, FUTURE);
    const t = await h.s.tick();
    await settled(h.s, 1);
    expect(t.standing).toEqual(["action-audit"]);
    expect(t.claimed).toEqual([]);
    expect(t.held).toBe(1);
    await log.release("standing", h.s);

    const log2 = grantLog();
    const h2 = await setup(routes([issue(2), issue(1)]), 2, log2.drive);
    await withStanding(h2, log2);
    const t2 = await h2.s.tick();
    await settled(h2.s, 2);
    expect(t2.standing).toEqual(["action-audit"]);
    expect(t2.claimed).toEqual([1]);
    expect(h2.s.active).toBe(2);
    await log2.release("standing", h2.s);
    await log2.release("chain:1", h2.s);
  }, 30_000);

  it("a verify claim's step counts no grant and keeps its held place (spec 346 AC-4)", async () => {
    const log = grantLog();
    const pending = { method: "GET", path: /^\/repos\/o\/r\/commits\/[0-9a-f]+\/check-runs$/, reply: () => ({ body: { total_count: 1, check_runs: [{ id: 1, name: "test", status: "in_progress", conclusion: null }] } }) };
    const h = await setup([pending, ...routes([issue(1)])], 1, log.drive);
    await withStanding(h, log);
    await prClaim(h, 3);
    await readyClaim(h, 5);
    // the pass steps the verify claim before each grant; the turns stay standing, chain, standing, chain
    for (let i = 0; i < 4; i++) {
      const t = await h.s.tick();
      await settled(h.s, 1);
      expect(t.held).toBe(2);
      expect(t.claimed).toEqual([]);
      await log.release(log.grants[log.grants.length - 1]!, h.s);
    }
    expect(log.grants).toEqual(["standing", "chain:5", "standing", "chain:5"]);
    expect((await readClaim(h.paths, 3))?.state.stage).toBe("verify");
    expect(labelCalls(h.gh, 1)).toEqual([]);
  }, 60_000);
});

describe("Scheduler.tick: a pipeline-stopping chain gets launch priority (spec 370 AC-1, AC-2, AC-6, AC-7)", () => {
  const STOP = "stops-pipeline";
  const stopper = (n: number) => issue(n, ["validated", "class:product", STOP]);
  const claimOf = async (h: Harness, n: number, started_at = "2026-10-12T11:00:00Z") =>
    writeClaim(h.paths, { issue: n, state: { ...initialChainState(n), stage: "implement" }, worktree: join(h.pair.worktrees, `issue-${n}`), started_at, last_activity_at: h.deps.now().toISOString(), run_id: null });

  it("claims the stopper and no second issue in the same two-slot tick; an ordinary pair is still claimed together (AC-1)", async () => {
    const control = await setup(routes([issue(1), issue(2)]), 2);
    expect((await control.s.tick()).claimed).toEqual([1, 2]);
    await settled(control.s);

    const h = await setup(routes([stopper(5), issue(1), issue(2)]), 2);
    const t = await h.s.tick();
    await settled(h.s);
    expect(t.claimed).toEqual([5]);
    expect((await listClaims(h.paths)).map((c) => c.issue)).toEqual([5]);
    expect(existsSync(join(h.pair.worktrees, "issue-1"))).toBe(false);
    expect(labelCalls(h.gh, 1)).toEqual([]);
    // Still protected on the next tick, while the stopper's claim is on disk.
    const t2 = await h.s.tick();
    await settled(h.s);
    expect(t2.claimed).toEqual([]);
  }, 60_000);

  it("starts a ready stopper claim before a lower-numbered ordinary claim, and the ordinary one once the stopper is served (AC-2)", async () => {
    const order: number[] = [];
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    const h = await setup(routes([stopper(3)], { 3: ["validated", "in-progress", STOP] }), 1, async (_d, claim) => { order.push(claim.issue); await gate; return { ...claim, state: { ...claim.state, stage: "verify" } }; });
    await claimOf(h, 2, "2026-10-12T10:00:00Z");
    await claimOf(h, 3, "2026-10-12T11:00:00Z");
    await h.s.tick();
    release();
    await settled(h.s);
    expect(order).toEqual([3]);
  }, 30_000);

  it("is unchanged without a stopper label: the lower-numbered claim goes first (ordinary control)", async () => {
    const order: number[] = [];
    const h = await setup(routes([issue(3)], { 3: ["validated", "in-progress"] }), 1, async (_d, claim) => { order.push(claim.issue); return { ...claim, state: { ...claim.state, stage: "verify" } }; });
    await claimOf(h, 2, "2026-10-12T10:00:00Z");
    await claimOf(h, 3, "2026-10-12T11:00:00Z");
    await h.s.tick();
    await settled(h.s);
    expect(order).toEqual([2]);
  }, 30_000);

  it("starts no chain and claims nothing while the issue listing has never succeeded, then recovers (AC-7)", async () => {
    let failing = true;
    const rs = routes([issue(1)]);
    const list = rs.find((r) => r.method === "GET" && String(r.path) === String(/^\/repos\/o\/r\/issues$/))!;
    rs.unshift({ method: "GET", path: /^\/repos\/o\/r\/issues$/, reply: (...a: Parameters<typeof list.reply>) => (failing ? { status: 500, body: { message: "down" } } : list.reply(...a)) });
    const h = await setup(rs, 1);
    h.allowErrors(/.*/);
    await claimOf(h, 7);
    const t1 = await h.s.tick();
    await settled(h.s);
    expect(t1.errors.length).toBeGreaterThan(0);
    expect(t1.claimed).toEqual([]);
    expect(h.started).toEqual([]);
    failing = false;
    const t2 = await h.s.tick();
    await settled(h.s);
    expect(t2.errors).toEqual([]);
    expect(h.started).toEqual([7]);
  }, 30_000);

  it("a paused stopper restored by its answer fences a second claim in the same two-slot tick; an ordinary paused issue does not (AC-1)", async () => {
    const comments = { 7: [comment(500, BOT_LOGIN, "2026-10-12T08:00:00Z", "q"), comment(501, ME, "2026-10-12T09:00:00Z", "Use the file store.")] };
    const control = await setup(routes([waiting(), issue(1), issue(2)], {}, comments), 2);
    await writePaused(control.paths, record());
    expect((await control.s.tick()).claimed).toEqual([7, 1]);
    await settled(control.s);

    const h = await setup(routes([waiting(["validated", "class:product", "needs-decision", STOP]), issue(1), issue(2)], {}, comments), 2);
    await writePaused(h.paths, record());
    const t = await h.s.tick();
    await settled(h.s);
    expect(t.claimed).toEqual([7]);
    expect(existsSync(join(h.pair.worktrees, "issue-1"))).toBe(false);
    expect(labelCalls(h.gh, 1)).toEqual([]);
  }, 60_000);

  it("resumes admission once the stopper label is removed from the listing (AC-1)", async () => {
    const five = stopper(5);
    const rs = routes([five, issue(1)], { 5: ["validated", "in-progress", STOP] });
    const h = await setup(rs, 2);
    await claimOf(h, 5);
    expect((await h.s.tick()).claimed).toEqual([]);
    await settled(h.s);
    expect(existsSync(join(h.pair.worktrees, "issue-1"))).toBe(false);
    five.labels = five.labels.filter((l) => l.name !== STOP);
    const t = await h.s.tick();
    await settled(h.s);
    expect(t.claimed).toEqual([1]);
  }, 60_000);

  it("serves two stoppers in claim order, the earlier first (AC-2)", async () => {
    const order: number[] = [];
    const h = await setup(routes([stopper(8), stopper(3)], { 8: ["validated", "in-progress", STOP], 3: ["validated", "in-progress", STOP] }), 1, async (_d, claim) => { order.push(claim.issue); return { ...claim, state: { ...claim.state, stage: "verify" } }; });
    await claimOf(h, 3, "2026-10-12T11:00:00Z");
    await claimOf(h, 8, "2026-10-12T10:00:00Z");
    await h.s.tick();
    await settled(h.s);
    expect(order[0]).toBe(8);
  }, 30_000);

  it("keeps protecting after a failed refresh that follows a successful one, and recovers (AC-7)", async () => {
    let failing = false;
    const rs = routes([stopper(5), issue(1)], { 5: ["validated", "in-progress", STOP] });
    const list = rs.find((r) => r.method === "GET" && String(r.path) === String(/^\/repos\/o\/r\/issues$/))!;
    rs.unshift({ method: "GET", path: /^\/repos\/o\/r\/issues$/, reply: (...a: Parameters<typeof list.reply>) => (failing ? { status: 500, body: { message: "down" } } : list.reply(...a)) });
    const h = await setup(rs, 2, async (_d, claim) => { await new Promise(() => {}); return claim; });
    h.allowErrors(/.*/);
    await claimOf(h, 5);
    await h.s.tick();
    failing = true;
    const t = await h.s.tick();
    expect(t.claimed).toEqual([]);
    expect(existsSync(join(h.pair.worktrees, "issue-1"))).toBe(false);
    failing = false;
    expect((await h.s.tick()).errors).toEqual([]);
  }, 30_000);

  it("a drive that yields on priority leaves the chain failure count alone; an ordinary return resets it (AC-6)", async () => {
    const run = async (yields: boolean) => {
      const h = await setup(routes([issue(4)], { 4: ["validated", "in-progress"] }), 1, async (_d, claim) => (yields
        ? { ...claim, priority_hold: { held_since: h0.deps.now().toISOString(), reason: "launch-order" as const, accumulated_ms: 0 } }
        : claim));
      const h0 = h;
      await writeClaim(h.paths, { issue: 4, state: { ...initialChainState(4), stage: "implement", chainFailures: { count: 1, last: "boom" } }, worktree: join(h.pair.worktrees, "issue-4"), started_at: "2026-10-12T11:00:00Z", last_activity_at: h.deps.now().toISOString(), run_id: null });
      await h.s.tick();
      await settled(h.s);
      return (await readClaim(h.paths, 4))?.state.chainFailures?.count;
    };
    expect(await run(true)).toBe(1);
    expect(await run(false)).toBeUndefined();
  }, 60_000);

  it("does not expire a claim for time a priority hold kept it idle, and still expires an unheld one (AC-6)", async () => {
    const h = await setup(routes([stopper(3)], { 3: ["validated", "in-progress", STOP], 2: ["validated", "in-progress"], 4: ["validated", "in-progress"] }), 1, async (_d, claim) => { await new Promise(() => {}); return claim; });
    const old = "2026-10-12T05:00:00Z";
    const mk = (n: number, extra: Partial<Claim> = {}) => writeClaim(h.paths, { issue: n, state: { ...initialChainState(n), stage: "implement" }, worktree: join(h.pair.worktrees, `issue-${n}`), started_at: old, last_activity_at: old, run_id: null, ...extra });
    await mk(3, { started_at: "2026-10-12T04:00:00Z", last_activity_at: h.deps.now().toISOString() });
    await mk(2, { priority_hold: { held_since: old, reason: "launch-order", accumulated_ms: 0 } });
    await mk(4);
    const t = await h.s.tick();
    expect(t.released).toContain(4);
    expect(t.released).not.toContain(2);
    expect(t.released).not.toContain(3);
  }, 30_000);

  it("a label added while every slot is held is seen at the next refresh, and the stopper goes first when the slot frees; unlabelled control keeps listing order (AC-2)", async () => {
    const run = async (label: boolean) => {
      const order: number[] = [];
      const three = issue(3, ["validated", "class:product"]);
      let open: () => void = () => {};
      let first = true;
      const h = await setup(routes([three], { 3: ["validated", "in-progress", ...(label ? [STOP] : [])] }), 1, async (_d, claim) => {
        order.push(claim.issue);
        if (first) { first = false; await new Promise<void>((r) => { open = r; }); }
        return claim;
      });
      await claimOf(h, 2, "2026-10-12T10:00:00Z");
      await claimOf(h, 3, "2026-10-12T11:00:00Z");
      await h.s.tick();
      expect(order).toEqual([2]);
      if (label) three.labels = [...three.labels, { name: STOP }];
      // a full-slot tick refreshes the labels and claims nothing
      expect((await h.s.tick()).claimed).toEqual([]);
      open();
      await settled(h.s);
      await h.s.tick();
      await settled(h.s);
      return order;
    };
    expect((await run(false))[1]).toBe(2);
    expect((await run(true))[1]).toBe(3);
  }, 60_000);

  it("a stopper whose quota wait ended is served first at the reset, ahead of a lower-numbered ordinary claim (AC-2)", async () => {
    const run = async (label: boolean) => {
      const order: number[] = [];
      const h = await setup(routes([issue(3, ["validated", "class:product", ...(label ? [STOP] : [])])], { 3: ["validated", "in-progress", ...(label ? [STOP] : [])] }), 1, async (_d, claim) => { order.push(claim.issue); return { ...claim, state: { ...claim.state, stage: "verify" } }; });
      await writeWaiting(h, 3, FUTURE);
      await h.s.tick();
      await settled(h.s);
      expect(order).toEqual([]);
      await claimOf(h, 2, "2026-10-12T10:00:00Z");
      h.setNow(new Date("2026-10-12T13:30:00Z"));
      await h.s.tick();
      await settled(h.s);
      return order;
    };
    expect((await run(false))[0]).toBe(2);
    expect((await run(true))[0]).toBe(3);
  }, 60_000);

  it("holds a due event-subscribing agent during an episode and runs it after; the schedule-only audit still runs once the stopper is served (AC-3)", async () => {
    const { loadRegistry } = await import("../src/standing/registry.ts");
    const { EVENT_NAMES } = await import("../src/standing/events.ts");
    const { registryActionsCheck } = await import("../src/actions/index.ts");
    const { loadParameterDefinitions } = await import("../src/parameters/definitions.ts");
    const { ParameterStore } = await import("../src/parameters/store.ts");
    const { initializeAgents, readAgentState, writeAgentState } = await import("../src/standing/state.ts");
    const { agentsDir } = await import("../src/config.ts");
    const run = async (label: boolean) => {
      const ran: string[] = [];
      const five = issue(5, ["validated", "class:product", ...(label ? [STOP] : [])]);
      const h = await setup(routes([five], { 5: ["validated", "in-progress", ...(label ? [STOP] : [])] }), 3, async (d, claim) => { d.priority?.beginLaunch(claim.issue).started(); await new Promise(() => {}); return claim; });
      const all = loadRegistry(join(agentsDir, "standing"), EVENT_NAMES, registryActionsCheck(join(agentsDir, "actions.yaml")));
      h.deps.registry = { "action-audit": all["action-audit"]!, "findings-filer": all["findings-filer"]! };
      h.deps.parameters = new ParameterStore(h.paths, loadParameterDefinitions(join(agentsDir, "parameters.yaml"), h.deps.cfg, h.deps.registry));
      await initializeAgents(h.paths, h.deps.registry, h.deps.parameters, h.deps.now());
      for (const name of ["action-audit", "findings-filer"]) await writeAgentState(h.paths, name, { ...(await readAgentState(h.paths, name))!, next_run: h.deps.now().toISOString() });
      h.deps.runStanding = async (_d, def) => { ran.push(def.name); await writeAgentState(h.paths, def.name, { ...(await readAgentState(h.paths, def.name))!, next_run: "2026-12-01T00:00:00Z" }); };
      await claimOf(h, 5);
      const before = JSON.stringify(await readAgentState(h.paths, "findings-filer"));
      await h.s.tick();
      await new Promise((r) => setTimeout(r, 200));
      await h.s.tick();
      await new Promise((r) => setTimeout(r, 200));
      if (label) expect(JSON.stringify(await readAgentState(h.paths, "findings-filer"))).toBe(before);
      return ran;
    };
    expect((await run(false)).sort()).toEqual(["action-audit", "findings-filer"]);
    // under an episode the event agent is held; the schedule-only audit is not an event agent
    expect(await run(true)).toEqual(["action-audit"]);
  }, 60_000);
});
