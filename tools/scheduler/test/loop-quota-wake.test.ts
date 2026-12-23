import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { driveChain } from "../src/chain/driver.ts";
import { ensureWorktree } from "../src/runner/worktree.ts";
import { initialChainState } from "../src/chain/machine.ts";
import { observeRun } from "../src/quota/book.ts";
import { listClaims, readClaim, writeClaim, type Claim } from "../src/state/claims.ts";
import type { UsageRecord } from "../src/state/runs.ts";
import { ghRoutes, plan, scriptedAdapter } from "./helpers/driver-harness.ts";
import { git } from "./helpers/repo-pair.ts";
import { dns, issue, routes, serviceRecords, setup, settled, waitFor, type Harness } from "./helpers/loop-harness.ts";

// Spec 386: a claim waiting on a limit follows the quota book on every tick.
const T0 = new Date("2026-10-12T12:00:00Z");
const WEEKLY = "You've hit your weekly limit · resets Oct 15, 9am (UTC)";
const WEEKLY_RESET = "2026-10-15T09:00:00.000Z";
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
let n = 0;
const usage = (over: Partial<UsageRecord>): UsageRecord => ({
  run_id: `w${n++}`, issue: 99, stage: "plan", attempt: 1, outcome: "ok", harness: "claude", model: "claude-fable-5-2", cost_usd: 1, input_tokens: 0, output_tokens: 0,
  cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, tool_calls: 0, wall_seconds: 1, started_at: T0.toISOString(), ended_at: T0.toISOString(), events_path: "", ...over,
});
const OK = { outcome: "ok" as const, reason: null, apiErrorStatus: null, finalText: null };
const cut = (reason: string) => ({ outcome: "failed" as const, reason, apiErrorStatus: 429, finalText: null });
const claudeWeekly = (h: Harness, now = T0) => observeRun(h.paths, usage({ outcome: "failed" }), cut(WEEKLY), now);
const openaiBackoff = (h: Harness, now = T0) => observeRun(h.paths, usage({ outcome: "failed", harness: "pi", model: "openai/gpt-6.3-astra" }), cut("rate limited (429)"), now);
const openaiWeekly = async (h: Harness, now = T0) => {
  for (const model of ["openai/gpt-6.3-astra", "openai/gpt-6.1-sol"]) await observeRun(h.paths, usage({ outcome: "failed", harness: "pi", model }), cut(WEEKLY), now);
};
/** Both subscriptions limited to the same reset: no model serves a stage that may use either. */
const bothLimited = async (h: Harness, now = T0) => { await claudeWeekly(h, now); await openaiWeekly(h, now); };
const claudeOk = (h: Harness, now = T0) => observeRun(h.paths, usage({}), OK, now);
const wakes = (h: Harness) => serviceRecords(h.paths).filter((r) => r.kind === "quota-wake");

async function limitWait(h: Harness, issueNo: number, until: string, over: Record<string, unknown> = {}, mark = true): Promise<Claim> {
  const claim: Claim = {
    issue: issueNo, state: { ...initialChainState(issueNo), stage: "waiting", resumeStage: "plan", postponedUntil: until, ...over },
    worktree: join(h.pair.worktrees, `issue-${issueNo}`), started_at: T0.toISOString(), last_activity_at: T0.toISOString(), run_id: null, ...(mark ? { limit_wait: true } : {}),
  };
  await writeClaim(h.paths, claim);
  return claim;
}

describe("a limit wait follows the quota book (spec 386 AC-1)", () => {
  it("starts the waiting claim on the tick after another run ends ok and deletes the limit", async () => {
    const h = await setup(routes([]));
    await bothLimited(h);
    await limitWait(h, 7, WEEKLY_RESET);
    h.setNow(at(60));
    await h.s.tick();
    expect(h.started).toEqual([]);
    expect(wakes(h)).toEqual([]);
    await claudeOk(h, at(61));
    h.setNow(at(62));
    await h.s.tick();
    await settled(h.s);
    expect(wakes(h)).toEqual([{ kind: "quota-wake", issue: 7, stage: "plan", was: WEEKLY_RESET, until: at(62).toISOString(), because: "run", at: expect.any(String) }].map((r) => expect.objectContaining(r)));
    expect(h.started).toEqual([7]);
  }, 30_000);

  it("leaves a claim without the mark its time and starts nothing", async () => {
    const h = await setup(routes([]));
    await limitWait(h, 7, WEEKLY_RESET, {}, false);
    h.setNow(at(60));
    await h.s.tick();
    expect(h.started).toEqual([]);
    expect((await readClaim(h.paths, 7))?.state.postponedUntil).toBe(WEEKLY_RESET);
    expect(wakes(h)).toEqual([]);
  }, 30_000);

  it("moves the time earlier to an earlier reset and never later", async () => {
    const h = await setup(routes([]));
    await bothLimited(h);
    // A later reset than the claim's own: unchanged.
    await limitWait(h, 7, "2026-10-14T00:00:00.000Z");
    // An earlier one: moved.
    await limitWait(h, 8, "2026-10-20T00:00:00.000Z");
    h.setNow(at(30));
    await h.s.tick();
    expect((await readClaim(h.paths, 7))?.state.postponedUntil).toBe("2026-10-14T00:00:00.000Z");
    expect((await readClaim(h.paths, 8))?.state.postponedUntil).toBe(WEEKLY_RESET);
    expect(wakes(h)).toMatchObject([{ issue: 8, was: "2026-10-20T00:00:00.000Z", until: WEEKLY_RESET, because: "earlier-reset" }]);
  }, 30_000);

  it("writes nothing when the outlook is unchanged", async () => {
    const h = await setup(routes([]));
    await bothLimited(h);
    await limitWait(h, 7, WEEKLY_RESET);
    const file = join(h.paths.claims, "7.json");
    const before = [readFileSync(file, "utf8"), statSync(file).mtimeMs];
    h.setNow(at(30));
    await h.s.tick();
    await h.s.tick();
    expect([readFileSync(file, "utf8"), statSync(file).mtimeMs]).toEqual(before);
    expect(wakes(h)).toEqual([]);
  }, 30_000);

  it("does nothing while the host is paused", async () => {
    const h = await setup(routes([]));
    h.allowErrors(/freshness/);
    h.setProbe("EAI_AGAIN");
    h.deps.fetchOrigin = async () => { throw dns(); };
    h.setNow(at(30));
    await h.s.tick();
    // The host is paused now; no book stands, so an unpaused tick would wake this claim.
    await limitWait(h, 7, WEEKLY_RESET);
    h.setNow(at(31));
    await h.s.tick();
    expect((await readClaim(h.paths, 7))?.state.postponedUntil).toBe(WEEKLY_RESET);
    expect(wakes(h)).toEqual([]);
  }, 30_000);

  it("adds an error for one claim to the tick's errors and still judges the next claim", async () => {
    const h = await setup(routes([]));
    h.allowErrors(/quota wake 7/);
    // A cut session needs the adapter, which this harness does not provide: the judgement of #7 throws.
    await limitWait(h, 7, WEEKLY_RESET, { resumeSession: { harness: "claude", model: "claude-fable-5-2", session_id: "s", worktree: "w", cut_run_id: "c" } });
    await limitWait(h, 8, WEEKLY_RESET);
    h.setNow(at(30));
    const t = await h.s.tick();
    await settled(h.s);
    expect(t.errors.join("\n")).toMatch(/quota wake 7: /);
    expect(wakes(h)).toMatchObject([{ issue: 8, because: "run" }]);
    expect((await readClaim(h.paths, 7))?.state.postponedUntil).toBe(WEEKLY_RESET);
  }, 30_000);

  it("a woken claim whose launch postpones it again is not woken again on the book that launch left (AC-5)", async () => {
    // The stub drive stands for the launch step: the run is cut by the Claude limit again, which the book records.
    const h = await setup(routes([]), 1, async (d, claim) => {
      h.started.push(claim.issue);
      await claudeWeekly(h, d.now());
      const again: Claim = { ...claim, limit_wait: true, state: { ...claim.state, stage: "waiting", resumeStage: "plan", postponedUntil: WEEKLY_RESET } };
      await writeClaim(h.paths, again);
      return again;
    });
    await bothLimited(h);
    await limitWait(h, 7, WEEKLY_RESET);
    h.setNow(at(30));
    await h.s.tick();
    expect(h.started).toEqual([]);
    await claudeOk(h, at(31));
    h.setNow(at(32));
    await h.s.tick();
    await settled(h.s);
    expect(h.started).toEqual([7]);
    for (const min of [33, 40, 90]) {
      h.setNow(at(min));
      await h.s.tick();
      await settled(h.s);
    }
    expect(h.started).toEqual([7]);
    expect(wakes(h)).toHaveLength(1);
  }, 30_000);

  it("a limit wait holds its place against a shortlisted issue (AC-6)", async () => {
    const h = await setup(routes([issue(1)]), 1);
    await bothLimited(h);
    await limitWait(h, 7, WEEKLY_RESET);
    for (const min of [10, 60, 600]) {
      h.setNow(at(min));
      const t = await h.s.tick();
      expect(t.claimed).toEqual([]);
    }
    expect(h.started).toEqual([]);
    expect((await listClaims(h.paths)).map((c) => c.issue)).toEqual([7]);
  }, 30_000);
});

describe("a rescue's limit wait (spec 386 AC-4)", () => {
  it("is woken by the deletion of the Claude limits, not by a lapsed pi:openai limit", async () => {
    const h = await setup(routes([]));
    await claudeWeekly(h);
    await openaiBackoff(h);
    await limitWait(h, 7, WEEKLY_RESET, { rescueRun: true, rescues: 1 });
    h.setNow(at(20)); // the pi:openai backoff lapsed at 15 minutes
    await h.s.tick();
    expect(h.started).toEqual([]);
    expect(wakes(h)).toEqual([]);
    await claudeOk(h, at(21));
    h.setNow(at(22));
    await h.s.tick();
    await settled(h.s);
    expect(wakes(h)).toMatchObject([{ issue: 7, because: "run" }]);
    expect(h.started).toEqual([7]);
  }, 30_000);
});

describe("the model a woken stage runs on (spec 386 AC-4, real driver)", () => {
  async function world() {
    const h = await setup(routes([]), 1, driveChain);
    const wt = await ensureWorktree(h.pair.repo, h.pair.worktrees, 7);
    const sha = git(wt.path, "rev-parse", "HEAD").trim();
    h.gh.routes.unshift(...ghRoutes(sha, { checks: [{ id: 1, name: "test", status: "in_progress", conclusion: null }] }).filter((r) => !String(r.path).includes("graphql")));
    const adapter = scriptedAdapter({ plan: [plan] });
    h.deps.adapterFor = () => adapter;
    h.deps.freeSpace = async () => ({ bytes: 20 * 2 ** 30, inodes: 1e6 });
    const wait = async (until: string) => {
      await writeClaim(h.paths, { issue: 7, state: { ...initialChainState(7), stage: "waiting", resumeStage: "plan", postponedUntil: until }, worktree: wt.path, started_at: T0.toISOString(), last_activity_at: T0.toISOString(), run_id: null, limit_wait: true });
    };
    return { ...h, adapter, wait };
  }

  it("runs on the fallback once its backoff lapsed, and not before (cut fallback under a weekly limit)", async () => {
    const w = await world();
    await claudeWeekly(w);
    await openaiBackoff(w);
    await w.wait(WEEKLY_RESET);
    w.setNow(at(14));
    await w.s.tick();
    expect(w.adapter.ran).toEqual([]);
    w.setNow(at(16));
    await w.s.tick();
    await waitFor({ "the plan run started": () => w.adapter.ran.length >= 1 });
    expect(w.adapter.ran[0]).toBe("plan:openai/gpt-6.3-astra");
    expect(wakes(w)).toMatchObject([{ issue: 7, because: "run" }]);
  }, 60_000);

  it("runs on the stage's own model after an ok run on it, with both limits standing before", async () => {
    const w = await world();
    await claudeWeekly(w);
    await openaiBackoff(w, at(100));
    await w.wait(WEEKLY_RESET);
    w.setNow(at(5));
    await w.s.tick();
    expect(w.adapter.ran).toEqual([]);
    await claudeOk(w, at(6));
    w.setNow(at(7));
    await w.s.tick();
    await waitFor({ "the plan run started": () => w.adapter.ran.length >= 1 });
    expect(w.adapter.ran[0]).toBe("plan:claude-fable-5-2");
  }, 60_000);
});
