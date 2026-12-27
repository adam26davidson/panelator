import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { driveChain } from "../src/chain/driver.ts";
import { ensureWorktree } from "../src/runner/worktree.ts";
import { initialChainState } from "../src/chain/machine.ts";
import { DEFAULT_QUOTA_PARAMS, TRIAL_SETTLE_MS, observeRun, planLaunch, readBook } from "../src/quota/book.ts";
import { listClaims, readClaim, removeClaim, writeClaim, type Claim } from "../src/state/claims.ts";
import type { UsageRecord } from "../src/state/runs.ts";
import type { Adapter } from "../src/adapters/types.ts";
import { events, ghRoutes, plan, script } from "./helpers/driver-harness.ts";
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
const CHATGPT = "The ChatGPT user has reached their Subscription Sharing usage limit. Ask the user to try again after their usage limit resets or use an API key instead.";
const noRead = async () => ({ ok: false as const, reason: "spawn" as const });
/** The provider-wide fifteen-minute `pi:openai` backoff: Sol is blocked with Astra until it lapses. */
const openaiBackoff = async (h: Harness, now = T0) => {
  await observeRun(h.paths, usage({ outcome: "failed", harness: "pi", model: "openai/gpt-6.3-astra" }), cut(CHATGPT), now, undefined, { reader: noRead });
  const limit = (await readBook(h.paths)).limits["pi:openai"];
  expect(limit).toMatchObject({ key: "pi:openai", source: "backoff" });
  expect(new Date(limit!.resets_at).getTime()).toBe(now.getTime() + 15 * 60_000);
};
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

describe("the model a woken stage runs on (spec 386 AC-4, review stage, real driver)", () => {
  const OPUS = "claude-opus-5-5";
  const SOL = "openai/gpt-6.1-sol";
  const CHATGPT_LIMIT = "The ChatGPT user has reached their Subscription Sharing usage limit. Ask the user to try again after their usage limit resets or use an API key instead.";
  const noRead = async () => ({ ok: false as const, reason: "spawn" as const });
  const approve = { verdict: "approve", findings_on_pr: [], declined_to_judge: [] };
  /** Each model answers from its own list: a string is a 429 with that message, any other value a result. The pi harness records its limits under `pi`, the others under `claude`. */
  function reviewAdapter(answers: Record<string, unknown[]>) {
    const ran: string[] = [];
    let last: unknown;
    const base: Adapter & { ran: string[] } = {
      harness: "fake", ran,
      buildCommand: (run) => {
        ran.push(`${run.stage}:${run.model}`);
        last = answers[run.model]?.shift();
        const argv = [process.execPath, script, events, run.resultPath, typeof last === "string" ? "2" : "0", "0"];
        if (typeof last !== "string" && last !== undefined) argv.push(JSON.stringify(last));
        return { argv, env: {} };
      },
      judge: (_e, exit) => exit === 2 ? { outcome: "failed", reason: String(last), apiErrorStatus: 429, finalText: null } : { outcome: "ok", reason: null, apiErrorStatus: null, finalText: "x" },
      usage: () => ({ cost_usd: 0.5, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, tool_calls: 0 }),
    };
    return { base, ran, adapterFor: (harness: string): Adapter => ({ ...base, quotaHarness: harness === "pi" ? "pi" : "claude" }) };
  }
  const solBackoff = (h: Harness, now = T0) => observeRun(h.paths, usage({ outcome: "failed", harness: "pi", model: SOL, stage: "review" }), cut(CHATGPT_LIMIT), now, undefined, { reader: noRead });
  const opusOk = (h: Harness, now: Date) => observeRun(h.paths, usage({ model: OPUS, stage: "review", issue: 98 }), OK, now);

  /** The review stage with its own definition, a runnable review claim of issue 7 and a scripted adapter; nothing writes a waiting claim. */
  async function world(answers: Record<string, unknown[]>) {
    const h = await setup(routes([]), 1, driveChain);
    const wt = await ensureWorktree(h.pair.repo, h.pair.worktrees, 7);
    const sha = git(wt.path, "rev-parse", "HEAD").trim();
    h.gh.routes.unshift(...ghRoutes(sha).filter((r) => !String(r.path).includes("graphql")));
    const a = reviewAdapter(answers);
    h.deps.adapterFor = a.adapterFor;
    h.deps.freeSpace = async () => ({ bytes: 20 * 2 ** 30, inodes: 1e6 });
    expect(h.deps.stages.review).toMatchObject({ model: OPUS, fallback: SOL });
    const start = async () => {
      await writeClaim(h.paths, { issue: 7, state: { ...initialChainState(7), stage: "review", plan: plan as never, pr: { number: 9, head_sha: sha } }, worktree: wt.path, started_at: T0.toISOString(), last_activity_at: T0.toISOString(), run_id: null });
      h.setNow(T0);
      await h.s.tick();
      await settled(h.s);
    };
    return { ...h, adapter: a, start };
  }
  type World = Awaited<ReturnType<typeof world>>;

  /** The cut fallback run: the weekly limit stands, Sol's run meets ChatGPT's limit. */
  async function cutFallback() {
    const w = await world({ [SOL]: [CHATGPT_LIMIT, approve], [OPUS]: [approve] });
    await claudeWeekly(w);
    await w.start();
    expect(w.adapter.ran).toEqual([`review:${SOL}`]);
    return w;
  }
  /** The launch decision that found both models blocked: the weekly limit and Sol's backoff stand. */
  async function blockedLaunch() {
    const w = await world({ [SOL]: [approve], [OPUS]: [approve] });
    await claudeWeekly(w);
    await solBackoff(w);
    await w.start();
    expect(w.adapter.ran).toEqual([]);
    return w;
  }
  const shapes: [string, () => Promise<World>][] = [["a cut fallback run", cutFallback], ["a launch that found both models blocked", blockedLaunch]];

  async function expectLimitWait(w: World) {
    const book = await readBook(w.paths);
    expect(book.limits.claude).toMatchObject({ scope: "weekly", source: "stated", resets_at: WEEKLY_RESET });
    expect(book.limits["pi:openai"]).toMatchObject({ source: "backoff", resets_at: at(15).toISOString() });
    expect(await readClaim(w.paths, 7)).toMatchObject({ limit_wait: true, state: { stage: "waiting", resumeStage: "review", postponedUntil: WEEKLY_RESET } });
    expect(wakes(w)).toEqual([]);
  }

  it.each(shapes)("%s makes a limit wait to the weekly reset that runs on the fallback once the backoff lapsed, and not before", async (_n, make) => {
    const w = await make();
    await expectLimitWait(w);
    const before = [...w.adapter.ran];
    w.setNow(at(14));
    await w.s.tick();
    await settled(w.s);
    expect(w.adapter.ran).toEqual(before);
    expect(wakes(w)).toEqual([]);
    expect((await readClaim(w.paths, 7))?.state.postponedUntil).toBe(WEEKLY_RESET);
    w.setNow(at(16));
    await w.s.tick();
    await waitFor({ "a review run started after the wake": () => w.adapter.ran.length > before.length });
    expect(w.adapter.ran.slice(before.length)[0]).toBe(`review:${SOL}`);
    expect(wakes(w)).toMatchObject([{ issue: 7, stage: "review", was: WEEKLY_RESET, until: at(16).toISOString(), because: "run" }]);
    await settled(w.s);
  }, 60_000);

  it.each(shapes)("%s: an ok run on the stage's own model wakes the claim, which runs on it, with both limits standing before", async (_n, make) => {
    const w = await make();
    await expectLimitWait(w);
    const before = [...w.adapter.ran];
    w.setNow(at(5));
    await w.s.tick();
    await settled(w.s);
    expect(w.adapter.ran).toEqual(before);
    await opusOk(w, at(6));
    w.setNow(at(7));
    await w.s.tick();
    await waitFor({ "a review run started after the wake": () => w.adapter.ran.length > before.length });
    expect(w.adapter.ran.slice(before.length)[0]).toBe(`review:${OPUS}`);
    expect(wakes(w)).toMatchObject([{ issue: 7, stage: "review", because: "run" }]);
    await settled(w.s);
  }, 60_000);
});

describe("one launch tries a lapsed backoff first (spec 490 AC-7)", () => {
  const ASTRA = "openai/gpt-6.3-astra";
  const settle = (from: Date) => new Date(from.getTime() + TRIAL_SETTLE_MS);
  /** The launch step of a stage that runs on an OpenAI model and has no other route; its run stays open until the test ends it. */
  async function world() {
    const logs: Record<string, unknown>[] = [];
    const h = await setup(routes([]), 3, async (d, claim) => {
      const launch = await planLaunch(d.paths, { what: `issue:${claim.issue}`, stage: "plan", tier: "standard", harness: "pi", model: ASTRA }, DEFAULT_QUOTA_PARAMS, d.now(), (r) => logs.push(r as Record<string, unknown>));
      if (launch.kind === "run") { if (!h.started.includes(claim.issue)) h.started.push(claim.issue); await removeClaim(d.paths, claim.issue); return { ...claim, state: { ...claim.state, stage: "verify" } }; }
      const again: Claim = { ...claim, limit_wait: true, state: { ...claim.state, stage: "waiting", resumeStage: "plan", postponedUntil: launch.kind === "wait" ? launch.until : null } };
      await writeClaim(d.paths, again);
      return again;
    });
    await observeRun(h.paths, usage({ outcome: "failed", harness: "pi", model: ASTRA }), cut(CHATGPT), T0, undefined, { reader: noRead });
    for (const i of [7, 8, 9]) await limitWait(h, i, at(1).toISOString());
    const trials = () => logs.filter((l) => l.kind === "quota-trial");
    const tickAt = async (t: Date) => { h.setNow(t); await h.s.tick(); await settled(h.s); };
    return { h, logs, trials, tickAt };
  }
  const waiting = async (h: Awaited<ReturnType<typeof world>>["h"]) => (await listClaims(h.paths)).filter((c) => c.state.stage === "waiting");

  it("starts one run, logs one trial and sends the others back to the settling time", async () => {
    const { h, trials, tickAt } = await world();
    await tickAt(at(20));
    expect(h.started).toHaveLength(1);
    expect(trials()).toHaveLength(1);
    const rest = await waiting(h);
    expect(rest).toHaveLength(2);
    for (const c of rest) expect([c.limit_wait, c.state.postponedUntil]).toEqual([true, settle(at(20)).toISOString()]);
  }, 30_000);

  it("starts both others once the trial run ends ok, with no second trial", async () => {
    const { h, trials, tickAt } = await world();
    await tickAt(at(20));
    await observeRun(h.paths, usage({ harness: "pi", model: ASTRA }), OK, at(21));
    await tickAt(at(22));
    expect(h.started).toHaveLength(3);
    expect(trials()).toHaveLength(1);
  }, 30_000);

  it("takes one step when the trial run meets the limit and starts no run before its reset", async () => {
    const { h, trials, tickAt } = await world();
    await tickAt(at(20));
    const l = (await observeRun(h.paths, usage({ outcome: "failed", harness: "pi", model: ASTRA, started_at: at(20).toISOString() }), cut(CHATGPT), at(20.5), undefined, { reader: noRead }))!;
    expect((await readBook(h.paths)).backoff["pi:openai"]).toBe(2);
    await tickAt(settle(at(20)));
    expect(h.started).toHaveLength(1);
    expect(trials()).toHaveLength(1);
    for (const c of await waiting(h)) expect(c.state.postponedUntil).toBe(l.resets_at);
  }, 30_000);

  it("starts both others when the trial run is still going at the settling time", async () => {
    const { h, trials, tickAt } = await world();
    await tickAt(at(20));
    await tickAt(settle(at(20)));
    expect(h.started).toHaveLength(3);
    expect(trials()).toHaveLength(1);
  }, 30_000);
});
