import { existsSync, mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { TRIAL_SETTLE_MS, BACKOFF_MAX_MS, DEFAULT_QUOTA_PARAMS, admitPinnedRun, blocking, headroomHeldNow, noteRunStarted, observeRun, peekDecision, planLaunch, quotaSummary, readBook, releaseInFlight, reportQuotaDrift, waitAfterLimit } from "../src/quota/book.ts";
import { addModelSpend, compatibleMix, exceedsCapacity, recordObservation, retainObservations, selectCapacity, type CapacityObservation } from "../src/quota/capacity.ts";
import { keyCovers, parseLimit, parseReset } from "../src/quota/parse.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";
import { writeClaim } from "../src/state/claims.ts";
import { initialChainState } from "../src/chain/machine.ts";
import { writeUsageRecord, type UsageRecord } from "../src/state/runs.ts";

const SESSION = "You've hit your session limit · resets 8:10am (Europe/Berlin)";
const FABLE = "You've reached your Fable limit. Switch to another model, or manage usage credits at https://claude.ai/settings/usage?from=cc_cli_limit_message, to continue.";
const at = (s: string) => new Date(s);

describe("parseLimit (spec 013 AC-1 to AC-3)", () => {
  it("reads a session limit's reset in its zone, today or tomorrow", () => {
    expect(parseLimit(SESSION, "claude", "claude-fable-5-2", at("2026-10-29T02:58:53Z"))).toEqual({ key: "claude", scope: "session", resetsAt: at("2026-10-29T07:10:00Z") });
    // 8:10 Berlin already passed: tomorrow.
    expect(parseLimit(SESSION, "claude", "claude-fable-5-2", at("2026-10-29T08:00:00Z")).resetsAt).toEqual(at("2026-10-30T07:10:00Z"));
    // Before the DST change Berlin is UTC+2.
    expect(parseLimit(SESSION, "claude", "x", at("2026-10-20T03:00:00Z")).resetsAt).toEqual(at("2026-10-20T06:10:00Z"));
  });
  it("reads hours without minutes, 24-hour times, a date and weekly limits", () => {
    const now = at("2026-10-29T12:00:00Z");
    expect(parseReset("3am", "Europe/Berlin", now)).toEqual(at("2026-10-30T02:00:00Z"));
    expect(parseReset("15:10", "UTC", now)).toEqual(at("2026-10-29T15:10:00Z"));
    expect(parseReset("12pm", "UTC", at("2026-10-29T11:00:00Z"))).toEqual(at("2026-10-29T12:00:00Z"));
    expect(parseReset("12am", "UTC", now)).toEqual(at("2026-10-30T00:00:00Z"));
    expect(parseReset("Nov 3, 9am", "Europe/Berlin", now)).toEqual(at("2026-11-03T08:00:00Z"));
    expect(parseLimit("You've hit your weekly limit · resets Nov 3, 9am (Europe/Berlin)", "claude", "m", now)).toEqual({ key: "claude", scope: "weekly", resetsAt: at("2026-11-03T08:00:00Z") });
  });
  it("reads model limits, with or without a reset", () => {
    expect(parseLimit(FABLE, "claude", "claude-fable-5-2", at("2026-10-29T07:15:00Z"))).toEqual({ key: "claude:fable", scope: "model", resetsAt: null });
    expect(parseLimit("You've hit your Opus limit · resets 9pm (UTC)", "claude", "claude-opus-5-5", at("2026-10-29T07:15:00Z"))).toEqual({ key: "claude:opus", scope: "model", resetsAt: at("2026-10-29T21:00:00Z") });
  });
  it("keys an unrecognised message, zone or time by harness and model with no reset", () => {
    expect(parseLimit("rate limited (429)", "pi", "openai/gpt-6.1-sol", at("2026-10-29T07:15:00Z"))).toEqual({ key: "pi:openai/gpt-6.1-sol", scope: "unknown", resetsAt: null });
    expect(parseLimit("You've hit your session limit · resets 8:10am (Mars/Olympus)", "claude", "m", at("2026-10-29T07:15:00Z")).resetsAt).toBeNull();
    expect(parseLimit("You've hit your session limit · resets soon (UTC)", "claude", "m", at("2026-10-29T07:15:00Z")).resetsAt).toBeNull();
    expect(parseLimit(null, "claude", "m", at("2026-10-29T07:15:00Z")).key).toBe("claude:m");
  });
  it("treats a reset that has just passed as just reset, never tomorrow or next year (AC-1)", () => {
    // The 429 arrives seconds after the stated reset (the run took 3 s): wait a minute.
    expect(parseReset("8:10am", "Europe/Berlin", at("2026-10-29T07:10:03Z"))).toEqual(at("2026-10-29T07:11:03Z"));
    expect(parseLimit(SESSION, "claude", "m", at("2026-10-29T07:39:00Z")).resetsAt).toEqual(at("2026-10-29T07:40:00Z"));
    expect(parseReset("Oct 29, 8am", "Europe/Berlin", at("2026-10-29T07:10:00Z"))).toEqual(at("2026-10-29T07:11:00Z"));
    expect(parseReset("Oct 20, 8am", "Europe/Berlin", at("2026-10-29T07:10:00Z"))).toEqual(at("2026-10-29T07:11:00Z"));
    // Across the year boundary a January date is next year's.
    expect(parseReset("Jan 2, 9am", "UTC", at("2026-12-30T12:00:00Z"))).toEqual(at("2027-01-02T09:00:00Z"));
  });
  it("lands a reset inside a spring-forward gap just after the gap", () => {
    // 2027-03-28 Berlin skips 02:00-03:00; 2:30am does not exist and is read as 03:30 CEST.
    expect(parseReset("2:30am", "Europe/Berlin", at("2027-03-28T00:10:00Z"))).toEqual(at("2027-03-28T01:30:00Z"));
    expect(parseReset("3:10am", "Europe/Berlin", at("2027-03-28T00:10:00Z"))).toEqual(at("2027-03-28T01:10:00Z"));
  });
  it("keys a limit naming no known model family by harness and model (AC-2)", () => {
    const now = at("2026-10-29T07:15:00Z");
    expect(parseLimit("You've hit your Claude Fable limit · resets 9pm (UTC)", "claude", "claude-fable-5-2", now)).toMatchObject({ key: "claude:fable", scope: "model" });
    expect(parseLimit("You've reached your extra usage limit", "claude", "claude-fable-5-2", now)).toEqual({ key: "claude:claude-fable-5-2", scope: "unknown", resetsAt: null });
  });
  it("matches keys against models", () => {
    expect(keyCovers("claude", "claude", "claude-opus-5-5")).toBe(true);
    expect(keyCovers("claude", "pi", "openai/gpt-6.1-sol")).toBe(false);
    expect(keyCovers("claude:fable", "claude", "claude-fable-5-2")).toBe(true);
    expect(keyCovers("claude:fable", "claude", "claude-opus-5-5")).toBe(false);
    expect(keyCovers("pi:openai/gpt-6.1-sol", "pi", "openai/gpt-6.1-sol")).toBe(true);
  });
});

function setup() {
  const paths = statePaths(mkdtempSync(join(tmpdir(), "quota-")));
  return paths;
}
let n = 0;
function usage(over: Partial<UsageRecord>): UsageRecord {
  return {
    run_id: `r${n++}`, issue: 1, stage: "review", attempt: 1, outcome: "ok", harness: "claude", model: "claude-fable-5-2", cost_usd: 4, input_tokens: 0, output_tokens: 0,
    cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, tool_calls: 0, wall_seconds: 3, started_at: "2026-10-29T02:10:00Z", ended_at: "2026-10-29T02:15:00Z", events_path: "", ...over,
  };
}
const ok = { outcome: "ok" as const, reason: null, apiErrorStatus: null, finalText: null };
const limited = (reason: string) => ({ outcome: "failed" as const, reason, apiErrorStatus: 429, finalText: null });
const strong = { what: "issue:1", stage: "review", tier: "strong" as const, harness: "claude" as const, model: "claude-fable-5-2" };

describe("ChatGPT's subscription limit (spec 344 AC-2, AC-3)", () => {
  const MSG = "The ChatGPT user has reached their Subscription Sharing usage limit. Ask the user to try again after their usage limit resets or use an API key instead.";
  const astra = { harness: "pi" as const, model: "openai/gpt-6.3-astra", outcome: "failed" as const, cost_usd: 0 };

  it("is keyed by the provider, with no stated reset, only for pi and only for this message", () => {
    const now = at("2026-12-19T17:00:00Z");
    expect(parseLimit(MSG, "pi", astra.model, now)).toEqual({ key: "pi:openai", scope: "unknown", resetsAt: null });
    expect(parseLimit("subscription_sharing_usage_limit", "pi", astra.model, now).key).toBe("pi:openai");
    expect(parseLimit("429 slow down", "pi", astra.model, now).key).toBe(`pi:${astra.model}`);
  });

  it('381 AC-8: forced full figures give the failing run a stated reset without backoff, then lift by provenance', async()=>{
    const paths=setup();await ensureStateDirs(paths);const now=at('2026-12-23T00:00:00Z');let calls=0;
    const figures={at:now.toISOString(),five_hour:{usedPercent:100,windowDurationMins:300 as const,resetsAt:now.getTime()/1000+30},seven_day:{usedPercent:20,windowDurationMins:10080 as const,resetsAt:now.getTime()/1000+86400}};
    const reader=async()=>{calls++;return {ok:true as const,reading:figures};};
    const u=usage({...astra,ended_at:now.toISOString()});await writeUsageRecord(paths,u);
    const l=await observeRun(paths,u,limited(MSG),now,undefined,{reader});
    expect(calls).toBe(1);expect(l).toMatchObject({source:'stated',resets_at:new Date(now.getTime()+30000).toISOString(),run_id:u.run_id});expect((await readBook(paths)).backoff).toEqual({});
  });
  it('381 AC-8: below-full disagreement and unavailable reads retain ordinary backoff', async()=>{
    const paths=setup();await ensureStateDirs(paths);const now=at('2026-12-23T00:00:00Z'),logs:any[]=[];
    const reader=async()=>({ok:true as const,reading:{at:now.toISOString(),five_hour:{usedPercent:10,windowDurationMins:300 as const,resetsAt:now.getTime()/1000+3600},seven_day:{usedPercent:20,windowDurationMins:10080 as const,resetsAt:now.getTime()/1000+86400}}});
    for(let i=0;i<2;i++)expect((await observeRun(paths,usage(astra),limited(MSG),now,undefined,{reader,log:r=>logs.push(r)}))?.source).toBe('backoff');
    expect(logs.filter(l=>l.kind==='quota-openai-disagreement')).toHaveLength(1);
    expect((await readBook(paths)).backoff['pi:openai']).toBe(1);
    await observeRun(paths,usage({...astra,outcome:'ok'}),ok,now,undefined,{reader});expect((await readBook(paths)).openai_usage?.disagreement).toBe(false);
  });
  it("covers each openai/ model on pi and nothing else", () => {
    expect(keyCovers("pi:openai", "pi", "openai/gpt-6.3-astra")).toBe(true);
    expect(keyCovers("pi:openai", "pi", "openai/gpt-6.1-sol")).toBe(true);
    expect(keyCovers("pi:openai", "pi", "openaix/m")).toBe(false);
    expect(keyCovers("pi:openai", "pi", "other/openai")).toBe(false);
    expect(keyCovers("pi:openai", "claude", "openai/gpt-6.1-sol")).toBe(false);
    expect(keyCovers("pi:openai/gpt-6.1-sol", "pi", "openai/gpt-6.3-astra")).toBe(false);
  });

  it("backs off from 15 minutes to 4 hours across models, and an ok run of either clears it", async () => {
    const paths = setup();
    await ensureStateDirs(paths);
    let now = at("2026-12-19T17:00:00Z");
    const minutes: number[] = [];
    for (let i = 0; i < 6; i++) {
      const model = i % 2 ? "openai/gpt-6.1-sol" : astra.model;
      const l = (await observeRun(paths, usage({ ...astra, model, started_at: now.toISOString() }), limited(MSG), now))!;
      expect(l).toMatchObject({ key: "pi:openai", scope: "unknown", source: "backoff" });
      minutes.push((Date.parse(l.resets_at) - now.getTime()) / 60_000);
      expect(blocking(await readBook(paths), "pi", "openai/gpt-6.1-sol", now)?.key).toBe("pi:openai");
      now = at(l.resets_at);
    }
    expect(minutes).toEqual([15, 30, 60, 120, 240, 240]);
    await observeRun(paths, usage({ harness: "pi", model: "openai/gpt-6.1-sol" }), ok, now);
    const book = await readBook(paths);
    expect([book.limits["pi:openai"], book.backoff["pi:openai"]]).toEqual([undefined, undefined]);
  });
});

describe("the quota book", () => {
  it("records a stated limit and blocks every Claude model until it (AC-4, AC-6)", async () => {
    const paths = setup(); await ensureStateDirs(paths);
    const now = at("2026-10-29T02:58:53Z");
    const l = await observeRun(paths, usage({ outcome: "failed", started_at: now.toISOString() }), limited(SESSION), now);
    expect(l).toMatchObject({ key: "claude", scope: "session", resets_at: "2026-10-29T07:10:00.000Z", source: "stated" });
    const book = await readBook(paths);
    expect(blocking(book, "claude", "claude-opus-5-5", now)?.key).toBe("claude");
    expect(blocking(book, "pi", "openai/gpt-6.1-sol", now)).toBeNull();
    expect(blocking(book, "claude", "claude-opus-5-5", at("2026-10-29T07:10:00Z"))).toBeNull();
    const d = await planLaunch(paths, strong, DEFAULT_QUOTA_PARAMS, now);
    expect(d).toMatchObject({ kind: "wait", until: "2026-10-29T07:10:00.000Z", key: "claude" });
    // AC-9: a session limit is never routed to another Claude model.
    expect(await planLaunch(paths, { ...strong, what: "x" }, DEFAULT_QUOTA_PARAMS, now)).toMatchObject({ kind: "wait" });
    // A standard stage goes straight to its own fallback.
    expect(await planLaunch(paths, { what: "issue:2", stage: "implement", tier: "standard", harness: "claude", model: "claude-sonnet-5-5", fallback: "openai/gpt-6.1-sol" }, DEFAULT_QUOTA_PARAMS, now))
      .toMatchObject({ kind: "run", model: "openai/gpt-6.1-sol", harness: "pi" });
    expect(await quotaSummary(paths, now)).toEqual({ limits: [{ key: "claude", scope: "session", resets_at: "2026-10-29T07:10:00.000Z", source: "stated" }], waiting: [] });
    expect(await quotaSummary(paths, at("2026-10-29T07:10:00Z"))).toBeNull();
  });

  it("uses the strong OpenAI peer until Claude resets, waiting if both are limited", async () => {
    const paths = setup(); await ensureStateDirs(paths);
    const now = at("2026-10-29T02:58:53Z");
    const req = { ...strong, fallback: "openai/gpt-6.1-sol" };
    const failed = usage({ outcome: "failed", started_at: now.toISOString() });
    await observeRun(paths, failed, limited(SESSION), now);
    expect(await planLaunch(paths, req, DEFAULT_QUOTA_PARAMS, now)).toMatchObject({ kind: "run", harness: "pi", model: req.fallback });
    await observeRun(paths, usage({ ...failed, run_id: "pi-run", harness: "pi", model: req.fallback }), limited("429"), now);
    expect(await planLaunch(paths, req, DEFAULT_QUOTA_PARAMS, now)).toMatchObject({ kind: "wait" });
    expect(await planLaunch(paths, req, DEFAULT_QUOTA_PARAMS, at("2026-10-29T07:10:00Z"))).toMatchObject({ kind: "run", harness: "claude" });
  });

  it("backs off exponentially on a limit with no reset, up to 4 hours, and a success clears it (AC-3)", async () => {
    const paths = setup(); await ensureStateDirs(paths);
    let now = at("2026-10-29T07:15:00Z");
    const waits: number[] = [];
    for (let i = 0; i < 6; i++) {
      const l = (await observeRun(paths, usage({ outcome: "failed", cost_usd: 0, started_at: now.toISOString() }), limited(FABLE), now))!;
      waits.push((Date.parse(l.resets_at) - now.getTime()) / 60_000);
      now = new Date(l.resets_at);
    }
    expect(waits).toEqual([15, 30, 60, 120, 240, BACKOFF_MAX_MS / 60_000]);
    await observeRun(paths, usage({ started_at: now.toISOString() }), ok, now);
    const book = await readBook(paths);
    expect(book.backoff).toEqual({});
    expect(book.limits).toEqual({});
  });

  it("moves a strong stage to the fallback model on a model limit only, as the parameter allows (AC-9)", async () => {
    const paths = setup(); await ensureStateDirs(paths);
    const now = at("2026-10-29T07:15:00Z");
    await observeRun(paths, usage({ outcome: "failed", cost_usd: 0, started_at: now.toISOString() }), limited(FABLE), now);
    expect(await planLaunch(paths, strong, DEFAULT_QUOTA_PARAMS, now)).toEqual({ kind: "run", model: "claude-opus-5-5", harness: "claude", note: { kind: "quota-fallback", from: "claude-fable-5-2", key: "claude:fable" } });
    expect(await planLaunch(paths, strong, { ...DEFAULT_QUOTA_PARAMS, modelFallback: false }, now)).toMatchObject({ kind: "wait", key: "claude:fable", until: "2026-10-29T07:30:00.000Z" });
    // An Opus stage is not covered by the Fable limit.
    expect(await planLaunch(paths, { ...strong, model: "claude-opus-5-5" }, DEFAULT_QUOTA_PARAMS, now)).toEqual({ kind: "run", model: "claude-opus-5-5", harness: "claude" });
    // Fallback model limited too: wait.
    await observeRun(paths, usage({ outcome: "failed", cost_usd: 0, model: "claude-opus-5-5" }), limited("You've hit your Opus limit · resets 9pm (UTC)"), now);
    expect(await planLaunch(paths, strong, DEFAULT_QUOTA_PARAMS, now)).toMatchObject({ kind: "wait", key: "claude:fable" });
  });

  it("samples window capacity and defers a strong stage likely to be cut off (AC-8)", async () => {
    const paths = setup(); await ensureStateDirs(paths);
    // Two windows that each held $40 before the session limit.
    for (const [start, hit, reset] of [["2026-10-28T21:10:00Z", "2026-10-28T22:31:00Z", "3:10am"], ["2026-10-29T02:10:00Z", "2026-10-29T02:58:00Z", "8:10am"]]) {
      for (let i = 0; i < 9; i++) await observeRun(paths, usage({ started_at: new Date(Date.parse(start) + i * 60_000).toISOString(), cost_usd: 4 }), ok, at(start));
      await observeRun(paths, usage({ outcome: "failed", cost_usd: 4, started_at: hit }), limited(`You've hit your session limit · resets ${reset} (Europe/Berlin)`), at(hit));
      // A second hit in the same window does not sample again.
      await observeRun(paths, usage({ outcome: "failed", cost_usd: 0, started_at: hit }), limited(`You've hit your session limit · resets ${reset} (Europe/Berlin)`), at(hit));
    }
    let book = await readBook(paths);
    expect(book.capacity.map((o) => [o.kind, o.spent_usd])).toEqual([["hit", 40], ["hit", 40]]);
    expect(book.window).toMatchObject({ start: "2026-10-29T02:10:00.000Z", end: "2026-10-29T07:10:00.000Z" });
    // A new window after the reset: $34 spent, review estimate $4, capacity $40: runs; at $37 spent: defers.
    const w = "2026-10-29T07:10:30Z";
    for (let i = 0; i < 17; i++) await observeRun(paths, usage({ stage: "implement", model: "claude-sonnet-5-5", cost_usd: 2, started_at: w }), ok, at(w));
    book = await readBook(paths);
    expect(book.window).toMatchObject({ start: "2026-10-29T07:10:30.000Z", end: "2026-10-29T12:10:30.000Z", spent_usd: 34 });
    const later = at("2026-10-29T09:00:00Z");
    expect(await planLaunch(paths, strong, DEFAULT_QUOTA_PARAMS, later)).toEqual({ kind: "run", model: "claude-fable-5-2", harness: "claude" });
    await observeRun(paths, usage({ stage: "implement", model: "claude-sonnet-5-5", cost_usd: 3, started_at: "2026-10-29T09:00:00Z" }), ok, later);
    expect(await planLaunch(paths, strong, DEFAULT_QUOTA_PARAMS, later)).toMatchObject({ kind: "wait", until: "2026-10-29T12:10:30.000Z", defer: { estimate: 4, spent: 37, capacity: 40 } });
    // Standard tier is not deferred; planning off is not deferred.
    expect(await planLaunch(paths, { ...strong, tier: "standard", stage: "implement", model: "claude-sonnet-5-5" }, DEFAULT_QUOTA_PARAMS, later)).toMatchObject({ kind: "run" });
    expect(await planLaunch(paths, strong, { ...DEFAULT_QUOTA_PARAMS, planWindows: false }, later)).toMatchObject({ kind: "run" });
  });

  it("seeds stage estimates from the usage records on disk", async () => {
    const paths = setup(); await ensureStateDirs(paths);
    mkdirSync(paths.usage, { recursive: true });
    writeFileSync(join(paths.usage, "a.json"), JSON.stringify(usage({ run_id: "a", cost_usd: 3 })));
    writeFileSync(join(paths.usage, "b.json"), JSON.stringify(usage({ run_id: "b", cost_usd: 0, outcome: "failed" })));
    await planLaunch(paths, strong, DEFAULT_QUOTA_PARAMS, at("2026-10-29T09:00:00Z"));
    expect((await readBook(paths)).costs).toEqual({ "review|claude-fable-5-2": [3] });
  });

  it("waitAfterLimit uses the blocking limit, else a short backoff", async () => {
    const paths = setup(); await ensureStateDirs(paths);
    const now = at("2026-10-29T02:58:53Z");
    expect(await waitAfterLimit(paths, "claude", "claude-fable-5-2", now)).toBe("2026-10-29T03:13:53.000Z");
    await observeRun(paths, usage({ outcome: "failed", started_at: now.toISOString() }), limited(SESSION), now);
    expect(await waitAfterLimit(paths, "claude", "claude-fable-5-2", now)).toBe("2026-10-29T07:10:00.000Z");
  });

  it("escalates repeated just-reset hits through the backoff (AC-1, AC-3)", async () => {
    const paths = setup(); await ensureStateDirs(paths);
    let now = at("2026-10-29T07:10:03Z");
    const waits: number[] = [];
    for (let i = 0; i < 4; i++) {
      const l = (await observeRun(paths, usage({ outcome: "failed", cost_usd: 0, started_at: now.toISOString() }), limited(SESSION), now))!;
      waits.push((Date.parse(l.resets_at) - now.getTime()) / 60_000);
      now = new Date(l.resets_at);
    }
    // One minute, then the backoff; still within 30 minutes of the stated 8:10 for the first three.
    expect(waits).toEqual([1, 15, 30, 300]);
  });

  it("uses the session window passed in for the window and the session cap (AC-8)", async () => {
    const paths = setup(); await ensureStateDirs(paths);
    const now = at("2026-10-29T08:10:00Z");
    const l = (await observeRun(paths, usage({ outcome: "failed", started_at: now.toISOString() }), limited(SESSION), now, 2 * 3_600_000))!;
    expect(l.resets_at).toBe("2026-10-29T10:10:00.000Z");
    expect((await readBook(paths)).window).toMatchObject({ start: "2026-10-29T08:10:00.000Z" });
    await observeRun(paths, usage({ started_at: "2026-10-29T10:11:00Z" }), ok, at("2026-10-29T10:11:00Z"), 2 * 3_600_000);
    expect((await readBook(paths)).window).toMatchObject({ start: "2026-10-29T10:11:00.000Z", end: "2026-10-29T12:11:00.000Z" });
  });

  it("caps a session wait at one window and any wait at 7 days (AC-1)", async () => {
    const paths = setup(); await ensureStateDirs(paths);
    // 8:10 Berlin read an hour after it passed would be tomorrow; a session limit lifts within one window.
    const now = at("2026-10-29T08:10:00Z");
    expect((await observeRun(paths, usage({ outcome: "failed" }), limited(SESSION), now))!.resets_at).toBe("2026-10-29T13:10:00.000Z");
    const weekly = (await observeRun(paths, usage({ outcome: "failed" }), limited("You've hit your weekly limit · resets Dec 20, 9am (UTC)"), now))!;
    expect(weekly.resets_at).toBe("2026-11-05T08:10:00.000Z");
  });

  it("records higher safe spend separately from tiny hit guards, which remain ineligible (spec 363 AC-1/2)", async () => {
    const paths = setup(); await ensureStateDirs(paths);
    // Two windows hit the limit after $3 each (the maintainer's own use took the rest).
    for (const [start, reset] of [["2026-10-28T12:00:00Z", "6pm"], ["2026-10-28T18:00:00Z", "12am"]]) {
      await observeRun(paths, usage({ stage: "fix", model: "claude-sonnet-5-5", cost_usd: 3, started_at: start }), ok, at(start));
      await observeRun(paths, usage({ outcome: "failed", cost_usd: 0, started_at: start }), limited(`You've hit your session limit · resets ${reset} (UTC)`), at(start));
    }
    expect((await readBook(paths)).capacity.map((o) => [o.kind, o.spent_usd])).toEqual([["hit", 3], ["hit", 3]]);
    // Samples below two review estimates ($4) are ignored: the review runs.
    await observeRun(paths, usage({ cost_usd: 4, started_at: "2026-10-29T00:01:00Z" }), ok, at("2026-10-29T00:01:00Z"));
    expect(await planLaunch(paths, strong, DEFAULT_QUOTA_PARAMS, at("2026-10-29T00:02:00Z"))).toMatchObject({ kind: "run" });
    // That window spends $52 without a limit; the next window records its separate safe close.
    for (let i = 0; i < 12; i++) await observeRun(paths, usage({ cost_usd: 4, started_at: "2026-10-29T01:00:00Z" }), ok, at("2026-10-29T01:00:00Z"));
    await observeRun(paths, usage({ cost_usd: 1, started_at: "2026-10-29T05:01:00Z" }), ok, at("2026-10-29T05:01:00Z"));
    // Spec 363: a close is independent safe evidence, never a replacement hit.
    expect((await readBook(paths)).capacity.map((o) => [o.kind, o.spent_usd])).toEqual([["hit", 3], ["hit", 3], ["closed", 52]]);
  });

  it("defers a stage at most once per window (AC-8)", async () => {
    const paths = setup(); await ensureStateDirs(paths);
    for (const [start, reset] of [["2026-10-28T12:00:00Z", "6pm"], ["2026-10-28T18:00:00Z", "12am"]]) {
      for (let i = 0; i < 5; i++) await observeRun(paths, usage({ cost_usd: 4, started_at: start }), ok, at(start));
      await observeRun(paths, usage({ outcome: "failed", cost_usd: 0, started_at: start }), limited(`You've hit your session limit · resets ${reset} (UTC)`), at(start));
    }
    for (let i = 0; i < 5; i++) await observeRun(paths, usage({ cost_usd: 4, started_at: "2026-10-29T00:01:00Z" }), ok, at("2026-10-29T00:01:00Z"));
    const t = at("2026-10-29T03:00:00Z");
    expect(await planLaunch(paths, strong, DEFAULT_QUOTA_PARAMS, t)).toMatchObject({ kind: "wait", until: "2026-10-29T05:01:00.000Z" });
    expect(await planLaunch(paths, strong, DEFAULT_QUOTA_PARAMS, t)).toMatchObject({ kind: "run" });
    expect(await planLaunch(paths, { ...strong, what: "issue:2" }, DEFAULT_QUOTA_PARAMS, t)).toMatchObject({ kind: "wait" });
  });
  // Spec 260.
  const SESS = (reset: string) => limited(`You've hit your session limit · resets ${reset} (UTC)`);
  const events = (paths: ReturnType<typeof setup>) =>
    readdirSync(paths.events).flatMap((f) => readFileSync(join(paths.events, f), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { kind: string; issue?: number; agent?: string; payload: Record<string, unknown> }));
  async function plannedBook() {
    // Two windows that held $45 before the limit, then a third at $40.88 with review estimate $2.90.
    const paths = setup(); await ensureStateDirs(paths);
    for (const [start, reset] of [["2026-10-28T06:00:00Z", "11am"], ["2026-10-28T12:00:00Z", "5pm"]]) {
      // Spec 289: the spend-building runs are another stage, so the review history stays the three $2.90 runs.
      await observeRun(paths, usage({ stage: "fix", model: "claude-sonnet-5-5", cost_usd: 45, started_at: start }), ok, at(start));
      await observeRun(paths, usage({ outcome: "failed", cost_usd: 0, started_at: start }), SESS(reset), at(start));
    }
    for (let i = 0; i < 3; i++) await observeRun(paths, usage({ cost_usd: 2.9, started_at: "2026-10-29T06:00:00Z" }), ok, at("2026-10-29T06:00:00Z"));
    await observeRun(paths, usage({ stage: "implement", model: "claude-sonnet-5-5", cost_usd: 32.18, started_at: "2026-10-29T06:00:00Z" }), ok, at("2026-10-29T06:00:00Z"));
    return paths;
  }

  it("counts runs in flight in the comparison and records the entry (spec 260 AC-1, AC-2)", async () => {
    const paths = await plannedBook();
    const t = at("2026-10-29T06:14:39Z");
    expect((await readBook(paths)).window?.spent_usd).toBeCloseTo(40.88);
    const review = { ...strong, what: "issue:430" };
    expect(await planLaunch(paths, review, DEFAULT_QUOTA_PARAMS, t)).toMatchObject({ kind: "run" });
    expect((await readBook(paths)).in_flight).toEqual({ "issue:430|review": { model: "claude-fable-5-2", started_at: t.toISOString() } });
    // 40.88 + 2.90 in flight + 2.90 estimate = 46.68 > 45: the next review is deferred; without the entry it would run (43.78).
    const d = await planLaunch(paths, { ...strong, what: "issue:429" }, DEFAULT_QUOTA_PARAMS, t);
    expect(d).toMatchObject({ kind: "wait", scope: "session", defer: { estimate: 2.9, in_flight: 2.9, capacity: 45 } });
    expect((d as { reason: string }).reason).toContain("in flight 2.90");
    await releaseInFlight(paths, { what: "issue:430", stage: "review" });
    expect(await planLaunch(paths, { ...strong, what: "issue:428" }, DEFAULT_QUOTA_PARAMS, t)).toMatchObject({ kind: "run" });
  });

  it("counts a standard-tier Claude entry in flight (spec 260 AC-2)", async () => {
    const paths = await plannedBook();
    const t = at("2026-10-29T06:14:39Z");
    await noteRunStarted(paths, { what: "issue:432", stage: "implement", model: "claude-sonnet-5-5", started_at: t.toISOString() });
    // implement|sonnet highest is 32.18 in flight: far over.
    expect(await planLaunch(paths, strong, DEFAULT_QUOTA_PARAMS, t)).toMatchObject({ kind: "wait", defer: { in_flight: 32.18 } });
  });

  it("confirms, releases and prunes in-flight entries (spec 260 AC-1)", async () => {
    const paths = await plannedBook();
    const t = at("2026-10-29T06:14:39Z");
    await planLaunch(paths, { ...strong, what: "issue:430" }, DEFAULT_QUOTA_PARAMS, t);
    await noteRunStarted(paths, { what: "issue:430", stage: "review", model: "claude-opus-5-5", started_at: "2026-10-29T06:14:45.000Z" });
    expect((await readBook(paths)).in_flight["issue:430|review"]).toEqual({ model: "claude-opus-5-5", started_at: "2026-10-29T06:14:45.000Z", confirmed: true });
    // The caller's exit keeps a confirmed entry.
    await releaseInFlight(paths, { what: "issue:430", stage: "review" });
    expect((await readBook(paths)).in_flight["issue:430|review"]).toBeDefined();
    // An unconfirmed entry is released.
    await planLaunch(paths, { ...strong, what: "issue:5", stage: "plan" }, DEFAULT_QUOTA_PARAMS, t);
    expect((await readBook(paths)).in_flight["issue:5|plan"]).toBeDefined();
    await releaseInFlight(paths, { what: "issue:5", stage: "plan" });
    expect((await readBook(paths)).in_flight["issue:5|plan"]).toBeUndefined();
    // Ten minutes later an unconfirmed entry is pruned and a confirmed one stays.
    await planLaunch(paths, { ...strong, what: "issue:6", stage: "plan" }, DEFAULT_QUOTA_PARAMS, t);
    await planLaunch(paths, { ...strong, what: "issue:7", stage: "plan" }, DEFAULT_QUOTA_PARAMS, at("2026-10-29T06:30:00Z"));
    const f = (await readBook(paths)).in_flight;
    expect(Object.keys(f).sort()).toEqual(["issue:430|review", "issue:7|plan"]);
    // observeRun removes the entry of its run.
    await observeRun(paths, usage({ issue: 430, started_at: "2026-10-29T06:14:45Z" }), ok, at("2026-10-29T06:40:00Z"));
    expect(Object.keys((await readBook(paths)).in_flight)).toEqual(["issue:7|plan"]);
    // A new window drops entries of the old one.
    await observeRun(paths, usage({ issue: 8, started_at: "2026-10-29T12:00:00Z" }), ok, at("2026-10-29T12:05:00Z"));
    expect((await readBook(paths)).in_flight).toEqual({});
  });

  it("updates one dated hit by window identity, keeping its latest run and exact model snapshot (spec 363 AC-1)", async () => {
    const paths = setup(); await ensureStateDirs(paths);
    const start = "2026-10-29T00:00:00Z";
    await observeRun(paths, usage({ cost_usd: 40, started_at: start }), ok, at(start));
    await observeRun(paths, usage({ run_id: "first", outcome: "failed", cost_usd: 0, started_at: start }), SESS("5am"), at(start));
    const first = (await readBook(paths)).capacity[0];
    await observeRun(paths, usage({ run_id: "later", model: "claude-opus-5-5", outcome: "failed", cost_usd: 4, started_at: start }), SESS("5am"), at("2026-10-29T01:00:00Z"));
    expect((await readBook(paths)).capacity).toEqual([{
      kind: "hit", window_start: "2026-10-29T00:00:00.000Z", window_end: "2026-10-29T05:00:00.000Z",
      observed_at: "2026-10-29T01:00:00.000Z", spent_usd: 44, run_id: "later",
      model_spend_usd: { "claude-fable-5-2": 40, "claude-opus-5-5": 4 },
    }]);
    expect(first.spent_usd).toBe(40);
    expect(first.model_spend_usd).toEqual({ "claude-fable-5-2": 40 });
    await observeRun(paths, usage({ started_at: "2026-10-29T06:00:00Z", cost_usd: 44 }), ok, at("2026-10-29T06:00:00Z"));
    await observeRun(paths, usage({ started_at: "2026-10-29T12:00:00Z", cost_usd: 0 }), ok, at("2026-10-29T12:00:00Z"));
    const evidence = (await readBook(paths)).capacity;
    expect(evidence.map((o) => [o.kind, o.spent_usd])).toEqual([["hit", 44], ["closed", 44]]);
    expect(evidence[1]).toMatchObject({ observed_at: "2026-10-29T11:00:00.000Z", model_spend_usd: { "claude-fable-5-2": 44 } });
  });

  it("keeps six-decimal totals, exact model dollars and completion-order attribution, including failed and late work (spec 363 AC-1)", async () => {
    const paths = setup(); await ensureStateDirs(paths);
    await observeRun(paths, usage({ started_at: "2026-10-29T00:00:00Z", cost_usd: 0.1234564 }), ok, at("2026-10-29T00:30:00Z"));
    await observeRun(paths, usage({ started_at: "2026-10-29T06:00:00Z", model: "claude-opus-5-5", cost_usd: 1 }), ok, at("2026-10-29T06:30:00Z"));
    // Finishing after the rollover, work begun in the previous window belongs to the live one as before.
    await observeRun(paths, usage({ started_at: "2026-10-29T04:00:00Z", outcome: "failed", cost_usd: 2 }), { ...ok, outcome: "failed" }, at("2026-10-29T07:00:00Z"));
    await observeRun(paths, usage({ run_id: "late-hit", started_at: "2026-10-29T03:00:00Z", outcome: "failed", cost_usd: 0 }), SESS("8am"), at("2026-10-29T07:30:00Z"));
    const b = await readBook(paths);
    expect(b.capacity).toMatchObject([
      { kind: "closed", spent_usd: 0.123456, window_start: "2026-10-29T00:00:00.000Z", observed_at: "2026-10-29T05:00:00.000Z", model_spend_usd: { "claude-fable-5-2": 0.1234564 } },
      { kind: "hit", spent_usd: 3, window_start: "2026-10-29T06:00:00.000Z", window_end: "2026-10-29T08:00:00.000Z", observed_at: "2026-10-29T07:30:00.000Z", model_spend_usd: { "claude-opus-5-5": 1, "claude-fable-5-2": 2 }, run_id: "late-hit" },
    ]);
    expect(b.costs["review|claude-fable-5-2"]).toEqual([0.1234564]);
    for (const hour of [9, 15]) await observeRun(paths, usage({ started_at: `2026-10-29T${String(hour).padStart(2, "0")}:00:00Z`, cost_usd: 0 }), ok, at(`2026-10-29T${String(hour).padStart(2, "0")}:30:00Z`));
    expect((await readBook(paths)).capacity).toHaveLength(2); // neither the hit window nor the empty window closes as safe
  });

  it("never samples non-session/non-Claude limits or empty windows (spec 363 AC-1)", async () => {
    for (const [harness, reason] of [["claude", FABLE], ["claude", "You've hit your weekly limit"], ["claude", "429"], ["pi", "You've hit your session limit"]] as const) {
      const paths = setup(); await ensureStateDirs(paths);
      await observeRun(paths, usage({ harness, outcome: "failed", cost_usd: 5 }), limited(reason), at("2026-10-29T03:00:00Z"));
      expect((await readBook(paths)).capacity).toEqual([]);
    }
    const paths = setup(); await ensureStateDirs(paths);
    await observeRun(paths, usage({ cost_usd: 0 }), ok, at("2026-10-29T03:00:00Z"));
    await observeRun(paths, usage({ cost_usd: 0, started_at: "2026-10-29T08:00:00Z" }), ok, at("2026-10-29T08:00:00Z"));
    expect((await readBook(paths)).capacity).toEqual([]);
  });

  it("migrates anonymous capacity only once without guessing evidence (spec 363 AC-4)", async () => {
    const paths = setup(); await ensureStateDirs(paths);
    writeFileSync(paths.quota, JSON.stringify({ capacity: [91.86, 91.86, 91.86, 91.86, 91.86], limits: {}, costs: {} }));
    const lines: Record<string, unknown>[] = [];
    await planLaunch(paths, strong, DEFAULT_QUOTA_PARAMS, at("2026-10-29T06:00:00Z"), (r) => lines.push(r));
    expect(lines).toEqual([{ kind: "quota-capacity-migrated", source_rule: 0, legacy_count: 5, rebuilt_hits: 0, rebuilt_closed: 0, skipped_records: 0 }]);
    expect(await readBook(paths)).toMatchObject({ capacity: [], legacy_capacity: [91.86, 91.86, 91.86, 91.86, 91.86], capacity_rule: 3 });
    await observeRun(paths, usage({ cost_usd: 30, started_at: "2026-10-29T06:00:00Z" }), ok, at("2026-10-29T06:00:00Z"));
    await observeRun(paths, usage({ outcome: "failed", cost_usd: 0, started_at: "2026-10-29T06:00:00Z" }), SESS("11am"), at("2026-10-29T06:00:00Z"), undefined, { log: (r) => lines.push(r) });
    expect((await readBook(paths)).capacity.map((o) => [o.kind, o.spent_usd])).toEqual([["hit", 30]]);
    expect(lines).toHaveLength(1);
  });

  it("writes the migration diagnostic to the service log when the caller has no log (spec 363 AC-4)", async () => {
    const paths = setup(); await ensureStateDirs(paths);
    writeFileSync(paths.quota, JSON.stringify({ capacity: [91.86, 91.86], limits: {}, costs: {} }));
    await noteRunStarted(paths, { what: "issue:1", stage: "review", model: "claude-fable-5-2", started_at: "2026-10-29T06:00:00Z" });
    const lines = readFileSync(paths.serviceLog, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ kind: "quota-capacity-migrated", source_rule: 0, legacy_count: 2, rebuilt_hits: 0, rebuilt_closed: 0, skipped_records: 0 });
  });

  it("records one quota.deferred event per wait decision, for a window deferral and for a limit (spec 260 AC-9)", async () => {
    const paths = await plannedBook();
    const t = at("2026-10-29T06:14:39Z");
    await noteRunStarted(paths, { what: "issue:430", stage: "review", model: "claude-fable-5-2", started_at: t.toISOString() });
    await planLaunch(paths, { ...strong, what: "issue:429" }, DEFAULT_QUOTA_PARAMS, t);
    await planLaunch(paths, { ...strong, what: "issue:428" }, DEFAULT_QUOTA_PARAMS, t);
    await observeRun(paths, usage({ outcome: "failed", cost_usd: 0, started_at: "2026-10-29T06:15:00Z" }), SESS("11am"), at("2026-10-29T06:15:00Z"));
    await planLaunch(paths, { ...strong, what: "agent:filer", stage: "filer" }, DEFAULT_QUOTA_PARAMS, at("2026-10-29T06:16:00Z"));
    const q = events(paths).filter((e) => e.kind === "quota.deferred");
    expect(q).toHaveLength(3);
    expect(q[0]).toMatchObject({ issue: 429, payload: { key: "claude", scope: "session", stage: "review", cause: "window", estimate: 2.9, in_flight: 2.9, capacity: 45 } });
    expect(q[2]).toMatchObject({ agent: "filer", payload: { key: "claude", scope: "session", cause: "limit", stage: "filer", resets_at: "2026-10-29T11:00:00.000Z" } });
  });
});

// Spec 289: the window plan against the lowest sample and the highest recent cost.
describe("the window plan (spec 289)", () => {
  const T = at("2026-10-29T06:14:39Z");
  const WIN = { start: "2026-10-29T02:00:00.000Z", end: "2026-10-29T07:00:00.000Z", sampled: false };
  const FM = "claude-fable-5-2";
  const SESS = (reset: string) => limited(`You've hit your session limit · resets ${reset} (UTC)`);
  const events = (paths: ReturnType<typeof setup>) =>
    readdirSync(paths.events).flatMap((f) => readFileSync(join(paths.events, f), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { kind: string; payload: Record<string, unknown> }));
  const hits = (amounts: number[]): CapacityObservation[] => amounts.map((spent_usd, i) => ({
    kind: "hit", window_start: `2026-10-${24 + i}T00:00:00Z`, window_end: `2026-10-${24 + i}T05:00:00Z`,
    observed_at: `2026-10-${24 + i}T04:00:00Z`, spent_usd, model_spend_usd: { [FM]: spent_usd }, run_id: `fixture-hit-${i}`,
  }));
  async function book(o: { capacity: number[]; spent: number; costs?: Record<string, number[]>; in_flight?: Record<string, { model: string }> }) {
    const paths = setup(); await ensureStateDirs(paths);
    writeFileSync(paths.quota, JSON.stringify({
      capacity: hits(o.capacity), capacity_rule: 3, seeded: true, limits: {}, backoff: {},
      costs: o.costs ?? {}, window: { ...WIN, spent_usd: o.spent, model_spend_usd: { [FM]: o.spent } },
      in_flight: Object.fromEntries(Object.entries(o.in_flight ?? {}).map(([k, v]) => [k, { ...v, started_at: T.toISOString(), confirmed: true }])),
    }));
    return paths;
  }
  const plan = (paths: ReturnType<typeof setup>, req: Partial<typeof strong> & { what?: string } = {}, params = DEFAULT_QUOTA_PARAMS) => planLaunch(paths, { ...strong, ...req }, params, T);

  it("uses the decided model and standard-tier flight mix, reversibly, without price conversion (spec 363 AC-2/3)", async () => {
    const opus = "claude-opus-5-5";
    const evidence: CapacityObservation[] = [
      { ...hits([45])[0], model_spend_usd: { [FM]: 45 } }, // raw hit protects even across the model change
      ...[58, 51].map((spent_usd, i): CapacityObservation => ({ kind: "closed", spent_usd,
        window_start: `2026-10-${25 + i}T00:00:00Z`, window_end: `2026-10-${25 + i}T05:00:00Z`,
        observed_at: `2026-10-${25 + i}T05:00:00Z`, model_spend_usd: { [opus]: spent_usd } })),
    ];
    const mk = async (flightModel?: string, unknown = false, limitedFable = false) => {
      const paths = await book({ capacity: [], spent: 40, costs: { [`review|${FM}`]: [12], [`review|${opus}`]: [12], [`implement|${FM}`]: [24], [`implement|${opus}`]: [24], "implement|openai/gpt-6.1-sol": [100] } });
      const b = await readBook(paths);
      b.capacity = evidence;
      b.window!.model_spend_usd = unknown ? null : { [opus]: 40 };
      if (flightModel) b.in_flight["issue:2|implement"] = { model: flightModel, started_at: T.toISOString(), confirmed: true };
      if (limitedFable) b.limits["claude:fable"] = { key: "claude:fable", scope: "model", source: "stated", resets_at: WIN.end, hit_at: T.toISOString(), run_id: "model-hit", reason: "Fable limit" };
      writeFileSync(paths.quota, JSON.stringify(b));
      return paths;
    };
    expect(await plan(await mk(undefined, false, true))).toMatchObject({ kind: "run", model: opus, note: { key: "claude:fable" } });
    // Fable returns: 12/52 > 20% changes the projected mix, not the calendar.
    expect(await plan(await mk())).toMatchObject({ kind: "wait", defer: { capacity: 45, estimate: 12 } });
    expect(await plan(await mk(), { model: opus })).toMatchObject({ kind: "run", model: opus });
    expect(await plan(await mk(undefined, true), { model: opus })).toMatchObject({ kind: "wait", defer: { capacity: 45 } });
    // A standard-tier flight contributes its full reservation to both the scalar and mix.
    expect(await plan(await mk(FM), { model: opus })).toMatchObject({ kind: "wait", defer: { capacity: 45, in_flight: 24 } });
    expect(await plan(await mk(opus), { model: opus })).toMatchObject({ kind: "wait", defer: { capacity: 58, in_flight: 24 } });
    // A non-Claude entry cannot supply dollars to either reservation.
    expect(await plan(await mk("openai/gpt-6.1-sol"), { model: opus })).toMatchObject({ kind: "run", model: opus });
  });

  it("uses the lowest eligible sample, not the median (AC-1)", async () => {
    // estimate 4: the $7 sample is below $8 and ignored; capacity is 40.61, not 44.87.
    const paths = await book({ capacity: [7, 40.61, 49.13], spent: 37, costs: { [`review|${FM}`]: [4] } });
    expect(await plan(paths)).toMatchObject({ kind: "wait", defer: { estimate: 4, capacity: 40.61, spent: 37 } });
  });

  it("plans from one sample and not from none (AC-1)", async () => {
    const costs = { [`review|${FM}`]: [6] };
    expect(await plan(await book({ capacity: [40.61], spent: 35, costs }))).toMatchObject({ kind: "wait", defer: { estimate: 6, capacity: 40.61 } });
    expect(await plan(await book({ capacity: [], spent: 35, costs }))).toMatchObject({ kind: "run" });
    // Every sample below twice the estimate: none eligible.
    expect(await plan(await book({ capacity: [11, 5], spent: 35, costs }))).toMatchObject({ kind: "run" });
  });

  it("keeps a sample of exactly twice the estimate and ignores one just below (AC-1)", async () => {
    const costs = { [`review|${FM}`]: [4] };
    expect(await plan(await book({ capacity: [8], spent: 5, costs }))).toMatchObject({ kind: "wait", defer: { capacity: 8 } });
    expect(await plan(await book({ capacity: [7.99], spent: 5, costs }))).toMatchObject({ kind: "run" });
  });

  it("starts at equality and defers a cent above (AC-1)", async () => {
    const costs = { [`review|${FM}`]: [4] };
    expect(await plan(await book({ capacity: [40], spent: 36, costs }))).toMatchObject({ kind: "run" });
    expect(await plan(await book({ capacity: [40], spent: 36.01, costs }))).toMatchObject({ kind: "wait" });
  });

  it("estimates a candidate at the highest of its last ten, per stage and model, ageing the outlier out (AC-2)", async () => {
    const paths = setup(); await ensureStateDirs(paths);
    const s = "2026-10-29T06:00:00Z";
    for (let i = 0; i < 9; i++) await observeRun(paths, usage({ cost_usd: 1, started_at: s }), ok, at(s));
    await observeRun(paths, usage({ cost_usd: 4, started_at: s }), ok, at(s));
    // A failed run and another model add nothing to this list.
    await observeRun(paths, usage({ outcome: "failed", cost_usd: 90, started_at: s }), { ...ok, outcome: "failed" as const }, at(s));
    await observeRun(paths, usage({ model: "claude-opus-5-5", cost_usd: 70, started_at: s }), ok, at(s));
    const b = await readBook(paths);
    expect(b.costs[`review|${FM}`]).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1, 4]);
    expect(b.costs["review|claude-opus-5-5"]).toEqual([70]);
    await observeRun(paths, usage({ cost_usd: 1, started_at: s }), ok, at(s));
    expect((await readBook(paths)).costs[`review|${FM}`]).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 4, 1]);
    for (let i = 0; i < 9; i++) await observeRun(paths, usage({ cost_usd: 1, started_at: s }), ok, at(s));
    expect((await readBook(paths)).costs[`review|${FM}`]).toEqual(Array(10).fill(1));
    // Highest 4 of the nine-ones-and-a-four history: 36.5 + 4 > 40 defers (the median 1 would run).
    const hi = await book({ capacity: [40], spent: 36.5, costs: { [`review|${FM}`]: [1, 1, 1, 1, 1, 1, 1, 1, 1, 4] } });
    expect(await plan(hi)).toMatchObject({ kind: "wait", defer: { estimate: 4 } });
    const lo = await book({ capacity: [40], spent: 36.5, costs: { [`review|${FM}`]: Array(10).fill(1) } });
    expect(await plan(lo)).toMatchObject({ kind: "run" });
  });

  it("counts an in-flight entry at its highest, none without history, never its own key (AC-2)", async () => {
    const costs = { [`review|${FM}`]: [1, 1, 1, 1, 1, 1, 1, 1, 1, 5], "plan|claude-opus-5-5": [1, 1, 1, 1, 1, 1, 1, 1, 1, 4] };
    const inflight = { "issue:9|plan": { model: "claude-opus-5-5" }, "issue:8|fix": { model: "claude-opus-5-5" }, "issue:1|review": { model: FM } };
    const paths = await book({ capacity: [40.61], spent: 32, costs, in_flight: inflight });
    expect(await plan(paths)).toMatchObject({ kind: "wait", defer: { in_flight: 4, estimate: 5, capacity: 40.61 } });
  });

  it("is untouched by planning off, standard tier, a non-Claude harness and a deferred key (AC-4)", async () => {
    const mk = () => book({ capacity: [40], spent: 39, costs: { [`review|${FM}`]: [4] } });
    expect(await plan(await mk(), {}, { ...DEFAULT_QUOTA_PARAMS, planWindows: false })).toMatchObject({ kind: "run" });
    expect(await plan(await mk(), { tier: "standard" as never })).toMatchObject({ kind: "run" });
    expect(await plan(await mk(), { harness: "pi" as never, model: "openai/gpt-6.1-sol" })).toMatchObject({ kind: "run" });
    const paths = await mk();
    const d = await plan(paths);
    expect(d).toMatchObject({ kind: "wait", until: WIN.end, key: "claude", scope: "session" });
    expect(await plan(paths)).toMatchObject({ kind: "run" });
    const q = events(paths).filter((e) => e.kind === "quota.deferred");
    expect(q).toHaveLength(1);
    expect(Object.keys(q[0].payload).sort()).toEqual(["capacity", "cause", "estimate", "in_flight", "key", "model", "resets_at", "scope", "spent", "stage"]);
  });

  it("keeps a known blocking limit first and a limit wait without the window fields (AC-4)", async () => {
    const paths = await book({ capacity: [40], spent: 39, costs: { [`review|${FM}`]: [4] } });
    await observeRun(paths, usage({ outcome: "failed", cost_usd: 0, started_at: T.toISOString() }), SESS("11am"), T);
    expect(await plan(paths)).toMatchObject({ kind: "wait", until: "2026-10-29T11:00:00.000Z" });
    const q = events(paths).filter((e) => e.kind === "quota.deferred");
    expect(Object.keys(q[0].payload).sort()).toEqual(["cause", "key", "model", "resets_at", "scope", "stage"]);
    expect(q[0].payload.cause).toBe("limit");
  });

  it("records a lone higher close without raising the guard (spec 363 AC-2)", async () => {
    const paths = setup(); await ensureStateDirs(paths);
    writeFileSync(paths.quota, JSON.stringify({ capacity: hits([20]), capacity_rule: 3, window: { start: "2026-10-29T00:00:00Z", end: "2026-10-29T05:00:00Z", spent_usd: 25, sampled: false, model_spend_usd: { [FM]: 25 } } }));
    await observeRun(paths, usage({ started_at: "2026-10-29T06:00:00Z" }), ok, at("2026-10-29T06:00:00Z"));
    const b = await readBook(paths);
    expect(b.capacity.map((o) => [o.kind, o.spent_usd])).toEqual([["hit", 20], ["closed", 25]]);
    expect(selectCapacity(b.capacity, T, 4, { [FM]: 1 })).toBe(20);
  });

  it("keeps a rule-3 book whole and logs no migration (spec 363 AC-4)", async () => {
    const paths = await book({ capacity: [40.61, 49.13], spent: 10, costs: { [`review|${FM}`]: [3] } });
    const lines: Record<string, unknown>[] = [];
    await planLaunch(paths, strong, DEFAULT_QUOTA_PARAMS, T, (r) => lines.push(r));
    await observeRun(paths, usage({ cost_usd: 2, started_at: T.toISOString() }), ok, T, undefined, { log: (r) => lines.push(r) });
    await noteRunStarted(paths, { what: "issue:3", stage: "review", model: FM, started_at: T.toISOString() });
    expect(lines).toEqual([]);
    const b = await readBook(paths);
    expect(b).toMatchObject({ capacity: hits([40.61, 49.13]), capacity_rule: 3 });
    expect(b.costs[`review|${FM}`]).toEqual([3, 2]);
    expect(existsSync(paths.serviceLog) ? readFileSync(paths.serviceLog, "utf8") : "").not.toContain("quota-capacity-migrated");
  });

  it("plans after the first real hit when migration has no historical evidence (spec 363 AC-4)", async () => {
    const paths = setup(); await ensureStateDirs(paths);
    writeFileSync(paths.quota, JSON.stringify({ capacity: [91.86, 91.86], limits: {}, costs: { [`review|${FM}`]: [4] } }));
    const s = "2026-10-29T06:00:00Z";
    await observeRun(paths, usage({ stage: "fix", cost_usd: 30, started_at: s }), ok, at(s));
    expect(await readBook(paths)).toMatchObject({ capacity: [], legacy_capacity: [91.86, 91.86], capacity_rule: 3 });
    expect(await planLaunch(paths, strong, DEFAULT_QUOTA_PARAMS, at("2026-10-29T06:01:00Z"))).toMatchObject({ kind: "run" });
    await observeRun(paths, usage({ outcome: "failed", cost_usd: 0, started_at: s }), SESS("11am"), at(s));
    await observeRun(paths, usage({ cost_usd: 3, started_at: "2026-10-29T11:01:00Z" }), ok, at("2026-10-29T11:01:00Z"));
    await observeRun(paths, usage({ stage: "fix", cost_usd: 25, started_at: "2026-10-29T11:02:00Z" }), ok, at("2026-10-29T11:02:00Z"));
    expect((await readBook(paths)).capacity.map((o) => [o.kind, o.spent_usd])).toEqual([["hit", 30]]);
    expect(await planLaunch(paths, strong, DEFAULT_QUOTA_PARAMS, at("2026-10-29T11:03:00Z"))).toMatchObject({ kind: "wait", defer: { capacity: 30 } });
  });

  // Replay of specs/289-window-plan-keeps-a-margin/replay.md. Capacity samples are the learned values; the split of the
  // in-flight totals across entries is this fixture's (replay.md states totals only).
  const S1 = 40.6076476, S2 = 49.1316393;
  const inflight = (total: number, a: string, b: string) => ({
    costs: { [`${a}|${FM}`]: [total / 2], [`${b}|${FM}`]: [total / 2] },
    in_flight: { [`issue:900|${a}`]: { model: FM }, [`issue:901|${b}`]: { model: FM } },
  });
  it("replays the learned 22:40 window: the #543 review defers with $14.246175 of headroom", async () => {
    const f = inflight(13.350972, "implement", "fix");
    const paths = await book({ capacity: [S1], spent: 26.361472, costs: { ...f.costs, [`review|${FM}`]: [3.714908] }, in_flight: f.in_flight });
    const d = await plan(paths, { what: "issue:543" });
    expect(d).toMatchObject({ kind: "wait", defer: { estimate: 3.714908, capacity: S1 } });
    const x = (d as { defer: { in_flight: number; spent: number; capacity: number } }).defer;
    expect(x.in_flight).toBeCloseTo(13.350972, 6);
    expect(x.capacity - x.spent).toBeCloseTo(14.246175, 5);
  });
  it("replays the learned 03:40 window: the #1141 review defers against the lowest sample, not the median 44.87", async () => {
    const f = inflight(13.458787, "implement", "fix");
    const paths = await book({ capacity: [S1, S2], spent: 33.596706, costs: { ...f.costs, [`review|${FM}`]: [4.317786] }, in_flight: f.in_flight });
    const d = await plan(paths, { what: "issue:1141" });
    expect(d).toMatchObject({ kind: "wait", defer: { estimate: 4.317786, capacity: S1 } });
    const x = (d as { defer: { in_flight: number; spent: number; capacity: number } }).defer;
    expect(x.in_flight).toBeCloseTo(13.458787, 6);
    expect(x.capacity - x.spent).toBeCloseTo(7.010942, 5);
  });
  it("replays the warm 17:40 window with a hypothetical $40.61 sample; the actual empty book plans nothing", async () => {
    const mk = (capacity: number[]) => { const f = inflight(2.2849332, "implement", "fix"); return book({ capacity, spent: 35.9822252, costs: { ...f.costs, [`plan|${FM}`]: [2.8598758] }, in_flight: f.in_flight }); };
    const d = await plan(await mk([S1]), { what: "issue:540", stage: "plan" });
    expect(d).toMatchObject({ kind: "wait", defer: { estimate: 2.8598758, capacity: S1 } });
    const x = (d as { defer: { in_flight: number; spent: number; capacity: number } }).defer;
    expect(x.in_flight).toBeCloseTo(2.2849332, 6);
    expect(x.capacity - x.spent).toBeCloseTo(4.6254224, 5);
    expect(await plan(await mk([]), { what: "issue:540", stage: "plan" })).toMatchObject({ kind: "run" });
  });

  // Spec 306: a deferred launch runs on the model a known session limit would have moved it to.
  describe("a deferred launch with a session route (spec 306)", () => {
    const SOL = "openai/gpt-6.1-sol", ASTRA = "openai/gpt-6.3-astra", OPUS = "claude-opus-5-5";
    type Req = Partial<Parameters<typeof planLaunch>[1]>;
    const limit = (key: string, resets_at: string, scope = "model") => ({ key, scope, resets_at, source: "stated", reason: "r", hit_at: T.toISOString(), run_id: "r" });
    const WEEK = "2026-11-03T00:00:00.000Z";
    const stages = { review: { fallback: SOL }, plan: { stage: "plan", fallback: ASTRA }, independent: { fallback: SOL, independent: true } };
    async function full(limits: Record<string, string> = {}, costs: Record<string, number[]> = {}) {
      const paths = await book({ capacity: [40.61], spent: 35, costs: { [`review|${FM}`]: [6], [`plan|${FM}`]: [6], [`review|${OPUS}`]: [6], [`question-check|${FM}`]: [6], ...costs } });
      const b = JSON.parse(readFileSync(paths.quota, "utf8"));
      b.limits = Object.fromEntries(Object.entries(limits).map(([k, v]) => [k, limit(k, v)]));
      writeFileSync(paths.quota, JSON.stringify(b));
      return paths;
    }
    const go = (paths: ReturnType<typeof setup>, req: Req = {}) => planLaunch(paths, { ...strong, ...req }, DEFAULT_QUOTA_PARAMS, T);
    const DEFER = { estimate: 6, in_flight: 0, spent: 35, capacity: 40.61 };
    const routed = (model: string) => ({ kind: "run", model, harness: "pi", note: { kind: "quota-fallback", from: FM, key: "claude", cause: "window", defer: DEFER } });
    const deferredEvents = (paths: ReturnType<typeof setup>) => (existsSync(paths.events) ? readdirSync(paths.events).length ? events(paths) : [] : []).filter((e) => e.kind === "quota.deferred");

    it.each([
      ["a spec or review request on Sol", stages.review, {}, SOL],
      ["a plan or design request on Astra", stages.plan, {}, ASTRA],
      ["a plan request on Sol when Astra is limited", stages.plan, { [`pi:${ASTRA}`]: WEEK }, SOL],
      ["an independent stage on its own fallback", stages.independent, {}, SOL],
      ["a launch a Fable limit moved to Opus", stages.review, { "claude:fable": WEEK }, SOL],
    ] as [string, Req, Record<string, string>, string][])("runs %s, with no once key, in-flight entry or event (AC-1)", async (_n, req, limits, model) => {
      const paths = await full(limits);
      expect(await go(paths, req)).toEqual(routed(model));
      const b = await readBook(paths);
      expect(b.window?.deferred).toBeUndefined();
      expect(b.in_flight).toEqual({});
      expect(b.window?.spent_usd).toBe(35);
      expect(Object.keys(b.limits)).toEqual(Object.keys(limits));
      expect(deferredEvents(paths)).toEqual([]);
    });

    it.each([
      ["no fallback", {}, {}],
      ["a rescue on its own model", { fallback: undefined, independent: false }, {}],
      ["a rescue a model limit moved to Opus", { fallback: undefined, independent: false }, { "claude:fable": WEEK }],
      ["a peer that is not approved", { fallback: "openai/gpt-5" }, {}],
      ["a request on another harness that a limit moved to Claude", { stage: "question-check", harness: "pi", model: SOL, fallback: FM, independent: true }, { [`pi:${SOL}`]: WEEK }],
    ] as [string, Req, Record<string, string>][])("waits to the window's end with %s (AC-3)", async (_n, req, limits) => {
      const paths = await full(limits);
      expect(await go(paths, req)).toMatchObject({ kind: "wait", until: WIN.end, key: "claude", scope: "session" });
      expect((await readBook(paths)).window?.deferred).toEqual([`issue:1|${req.stage ?? "review"}`]);
      expect(deferredEvents(paths)).toHaveLength(1);
    });

    const EARLY = "2026-10-29T06:30:00.000Z", LATE = "2026-10-29T09:00:00.000Z";
    it.each([
      ["Sol until before the end", stages.review, { [`pi:${SOL}`]: EARLY }, EARLY],
      ["Sol until after the end", stages.review, { [`pi:${SOL}`]: LATE }, WIN.end],
      ["both peers of an Astra stage, the earlier first", stages.plan, { [`pi:${ASTRA}`]: LATE, [`pi:${SOL}`]: EARLY }, EARLY],
      ["both peers of an Astra stage, the earlier on Astra", stages.plan, { [`pi:${ASTRA}`]: EARLY, [`pi:${SOL}`]: LATE }, EARLY],
      ["an independent stage's fallback", stages.independent, { [`pi:${SOL}`]: EARLY }, EARLY],
    ] as [string, Req, Record<string, string>, string][])("waits for %s, no longer than the window (AC-3)", async (_n, req, limits, until) => {
      const paths = await full(limits);
      expect(await go(paths, req)).toMatchObject({ kind: "wait", until, key: "claude", scope: "session", defer: DEFER });
      expect((await readBook(paths)).window?.deferred ?? []).toHaveLength(until === WIN.end ? 1 : 0);
      expect(deferredEvents(paths).map((e) => e.payload.resets_at)).toEqual([until]);
    });

    it("decides a wait for a peer's reset afresh at the next launch (AC-3)", async () => {
      const paths = await full({ [`pi:${SOL}`]: EARLY });
      expect(await go(paths, stages.review)).toMatchObject({ kind: "wait", until: EARLY });
      expect(await planLaunch(paths, { ...strong, ...stages.review }, DEFAULT_QUOTA_PARAMS, at("2026-10-29T06:31:00Z"))).toMatchObject({ kind: "run", model: SOL });
    });

    it("waits to the window's end when the route may not be used (AC-4)", async () => {
      const paths = await full();
      expect(await go(paths, { ...stages.review, noSessionRoute: true })).toMatchObject({ kind: "wait", until: WIN.end });
      expect((await readBook(paths)).window?.deferred).toEqual(["issue:1|review"]);
      expect(deferredEvents(paths)).toHaveLength(1);
    });

    it("gives a deferral the route and the wait of a known session limit (AC-2)", async () => {
      const requests: Req[] = [stages.review, stages.plan, stages.independent, {}, { fallback: "openai/gpt-5" }, { fallback: OPUS, independent: true }];
      const books: Record<string, string>[] = [{}, { [`pi:${ASTRA}`]: WEEK }, { [`pi:${SOL}`]: WEEK }, { [`pi:${ASTRA}`]: WEEK, [`pi:${SOL}`]: WEEK }, { "claude:fable": WEEK }, { "claude:opus": WEEK }];
      for (const req of requests) for (const limits of books) {
        const planned = await go(await full(limits), req);
        const known = await full(limits);
        const b = JSON.parse(readFileSync(known.quota, "utf8"));
        b.limits.claude = limit("claude", WIN.end, "session");
        writeFileSync(known.quota, JSON.stringify(b));
        const real = await go(known, req);
        const label = JSON.stringify([req, limits]);
        expect(planned.kind, label).toBe(real.kind);
        if (planned.kind === "run" && real.kind === "run") expect(planned.model, label).toBe(real.model);
      }
    });

    it("neither defers nor routes where the plan does not apply (AC-6)", async () => {
      const run = { kind: "run", model: FM, harness: "claude" };
      expect(await planLaunch(await full(), { ...strong, ...stages.review }, { ...DEFAULT_QUOTA_PARAMS, planWindows: false }, T)).toEqual(run);
      expect(await go(await full(), { ...stages.review, tier: "standard" as never })).toEqual(run);
      const once = await full();
      await go(once, { ...stages.review, noSessionRoute: true });
      expect(await go(once, stages.review)).toEqual(run);
      expect(await go(await book({ capacity: [], spent: 35, costs: { [`review|${FM}`]: [6] } }), stages.review)).toEqual(run);
      expect(await go(await book({ capacity: [40.61], spent: 35 }), stages.review)).toEqual(run);
    });

    it("leaves the note of a limit-moved launch that the plan does not defer at three fields (AC-1)", async () => {
      const paths = await full({ "claude:fable": WEEK }, { [`review|${OPUS}`]: [1] });
      expect(await go(paths, stages.review)).toEqual({ kind: "run", model: OPUS, harness: "claude", note: { kind: "quota-fallback", from: FM, key: "claude:fable" } });
    });
  });
});


describe("spec 363 historical migration", () => {
  const FM = "claude-fable-5-2";
  const now = at("2026-11-02T06:00:00Z");
  const ended = (id: string, start: string, end: string, cost: number, model = FM) => {
    const r = usage({ run_id: id, started_at: start, ended_at: end, cost_usd: cost, model });
    return { kind: "run.ended", at: end, run_id: id, payload: r };
  };
  const hit = (id: string, time: string, reset: string, extra = {}) => ({ kind: "quota.limit", at: time, run_id: id, payload: { key: "claude", scope: "session", source: "stated", resets_at: reset, ...extra } });
  function history(paths: ReturnType<typeof setup>, records: unknown[], suffix = "") {
    mkdirSync(paths.events, { recursive: true });
    for (const month of ["2026-10", "2026-11"]) writeFileSync(join(paths.events, `${month}.jsonl`), records.filter((r) => (r as { at: string }).at.startsWith(month)).map((r) => JSON.stringify(r)).join("\n") + "\n" + suffix);
  }
  const records = () => [
    ended("hit", "2026-10-31T23:00:00Z", "2026-10-31T23:30:00Z", 40),
    hit("hit", "2026-10-31T23:30:00Z", "2026-11-01T04:00:00Z"),
    ended("safe", "2026-11-01T04:01:00Z", "2026-11-01T05:00:00Z", 55),
    ended("live", "2026-11-02T04:00:00Z", "2026-11-02T05:00:00Z", 37),
  ];
  const legacy = () => ({ capacity_rule: 2, capacity: [45, 50], limits: { "pi:openai": { key: "pi:openai", scope: "unknown", resets_at: "2026-11-02T09:00:00Z", source: "backoff", reason: "429", hit_at: "2026-11-02T05:30:00Z", run_id: "other" } }, backoff: { "pi:openai": 2 }, seeded: true,
    costs: { [`review|${FM}`]: [4] }, in_flight: { "issue:2|fix": { model: FM, started_at: "2026-10-01T00:00:00Z", confirmed: true } },
    window: { start: "2026-11-02T04:00:00.000Z", end: "2026-11-02T09:00:00.000Z", spent_usd: 37, sampled: false, deferred: ["issue:7|review"] } });

  it("joins across months, deduplicates, preserves state and reconciles the live map once under the lock", async () => {
    const paths = setup(); await ensureStateDirs(paths);
    const old = legacy(); writeFileSync(paths.quota, JSON.stringify(old));
    const rs = records(); history(paths, [...rs, ...rs, ended("future", "2026-11-03T00:00:00Z", "2026-11-03T01:00:00Z", 999)], "not json\n");
    // Clockless release reconstructs with wall time, so use an explicit clock for this historical fixture.
    const logs: Record<string, unknown>[] = [];
    await observeRun(paths, usage({ harness: "pi", model: "other/m", cost_usd: 0 }), { ...ok, outcome: "failed" }, now, undefined, { log: (r) => logs.push(r), what: "other" });
    let b = await readBook(paths);
    expect(b).toMatchObject({ capacity_rule: 3, legacy_capacity: [45, 50], limits: old.limits, backoff: old.backoff, seeded: true, costs: old.costs,
      window: { ...old.window, model_spend_usd: { [FM]: 37 } } });
    expect(b.capacity.map((o) => [o.kind, o.spent_usd])).toEqual([["hit", 40], ["closed", 55]]);
    expect(b.capacity[0]).toMatchObject({ run_id: "hit", observed_at: "2026-10-31T23:30:00.000Z", window_end: "2026-11-01T04:00:00Z" });
    expect(logs).toEqual([{ kind: "quota-capacity-migrated", source_rule: 2, legacy_count: 2, rebuilt_hits: 1, rebuilt_closed: 1, skipped_records: 2 }]);
    await Promise.all([releaseInFlight(paths, { what: "absent", stage: "review" }), releaseInFlight(paths, { what: "absent2", stage: "review" })]);
    b = await readBook(paths);
    expect(b.capacity).toHaveLength(2);
    expect(logs).toHaveLength(1);
    expect(existsSync(paths.serviceLog)).toBe(false);
    expect(readdirSync(paths.events).flatMap((f) => readFileSync(join(paths.events, f), "utf8").split("\n")).filter((l) => l.includes("quota.deferred"))).toEqual([]);
  });

  it("plans immediately from reconstructed hits, without waiting for another cut", async () => {
    const paths = setup(); await ensureStateDirs(paths);
    writeFileSync(paths.quota, JSON.stringify(legacy()));
    history(paths, records());
    expect(await planLaunch(paths, strong, DEFAULT_QUOTA_PARAMS, now)).toMatchObject({ kind: "wait", defer: { capacity: 40, estimate: 4, spent: 37 } });
    expect((await readBook(paths)).capacity.map((o) => [o.kind, o.spent_usd])).toEqual([["hit", 40], ["closed", 55]]);
  });

  it("excludes the already-persisted current completion and applies its spend only once", async () => {
    const paths = setup(); await ensureStateDirs(paths);
    writeFileSync(paths.quota, JSON.stringify(legacy()));
    const current = ended("current", "2026-11-02T05:30:00Z", now.toISOString(), 3, "claude-opus-5-5");
    history(paths, [...records(), current]);
    await observeRun(paths, current.payload, ok, now);
    const b = await readBook(paths);
    expect(b.window).toMatchObject({ spent_usd: 40, model_spend_usd: { [FM]: 37, "claude-opus-5-5": 3 } });
    expect(b.costs["review|claude-opus-5-5"]).toEqual([3]);
    expect(b.capacity).toHaveLength(2);
  });

  it("marks an unreconciled live mix unknown and treats missing history as cold start", async () => {
    const paths = setup(); await ensureStateDirs(paths);
    const old = legacy(); writeFileSync(paths.quota, JSON.stringify(old));
    await observeRun(paths, usage({ started_at: "2026-11-02T05:30:00Z", cost_usd: 2 }), ok, now);
    const b = await readBook(paths);
    expect(b).toMatchObject({ capacity_rule: 3, capacity: [], legacy_capacity: [45, 50], window: { spent_usd: 39, model_spend_usd: null } });
  });

  it("uses configured duration and one window of look-behind, ignores non-session scopes and backoff resets", async () => {
    const paths = setup(); await ensureStateDirs(paths);
    writeFileSync(paths.parameters, JSON.stringify({ "quota.session_window": { value: "2h" } }));
    writeFileSync(paths.quota, JSON.stringify({ capacity: [99], seeded: true }));
    history(paths, [
      ended("boundary", "2026-10-26T04:30:00Z", "2026-10-26T04:35:00Z", 10), // before seven days, inside look-behind
      ended("later", "2026-10-26T05:30:00Z", "2026-10-26T06:00:00Z", 30),
      hit("later", "2026-10-26T06:00:00Z", "2026-10-26T06:15:00Z", { source: "backoff" }),
      ended("model", "2026-10-26T07:00:00Z", "2026-10-26T07:30:00Z", 5),
      hit("model", "2026-10-26T07:30:00Z", "2026-10-26T08:00:00Z", { scope: "model", key: "claude:fable" }),
      ended("next", "2026-10-26T09:01:00Z", "2026-10-26T09:30:00Z", 0),
    ]);
    // noteRunStarted has no supplied duration, so reads the stored one.
    await noteRunStarted(paths, { what: "issue:1", stage: "review", model: FM, started_at: now.toISOString() });
    const b = await readBook(paths);
    expect(b.capacity).toMatchObject([
      { kind: "hit", spent_usd: 40, window_start: "2026-10-26T04:30:00.000Z", window_end: "2026-10-26T06:30:00.000Z" },
      { kind: "closed", spent_usd: 5, window_end: "2026-10-26T09:00:00.000Z" },
    ]);
  });

  it("skips malformed/partial records with a diagnostic while keeping real hits and scope exclusions", async () => {
    const paths = setup(); await ensureStateDirs(paths);
    writeFileSync(paths.quota, JSON.stringify(legacy()));
    const badCost = ended("bad-cost", "2026-11-01T10:00:00Z", "2026-11-01T11:00:00Z", 1);
    const badHarness = ended("bad-harness", "2026-11-01T10:00:00Z", "2026-11-01T11:00:00Z", 1);
    const badStart = ended("bad-start", "2026-11-01T12:00:00Z", "2026-11-01T11:00:00Z", 1);
    const negative = ended("negative", "2026-11-01T10:00:00Z", "2026-11-01T11:00:00Z", -1);
    const mismatch = ended("mismatch", "2026-11-01T10:00:00Z", "2026-11-01T11:00:00Z", 1);
    const rs = records();
    history(paths, [
      ...rs, ...rs,
      { ...badCost, payload: { ...badCost.payload, cost_usd: "dollars" } }, badStart, negative,
      { ...badHarness, payload: { ...badHarness.payload, harness: "invented" } },
      { ...ended("bad-time", "2026-11-01T10:00:00Z", "2026-11-01T11:00:00Z", 1), at: "2026-11-01T12:00:00Z" },
      hit("bad-scope", "2026-11-01T11:00:00Z", "2026-11-01T12:00:00Z", { scope: "invented" }),
      { ...mismatch, run_id: "different" },
      { kind: "run.ended", at: "2026-11-01T11:00:00Z", run_id: "no-payload" },
      hit("bad-source", "2026-11-01T11:00:00Z", "2026-11-01T12:00:00Z", { source: "guessed" }),
      hit("orphan", "2026-11-01T11:00:00Z", "2026-11-01T12:00:00Z"),
      hit("safe", "2026-11-01T05:00:00Z", "2026-11-01T08:00:00Z", { scope: "weekly" }),
      hit("live", "2026-11-02T05:00:00Z", "2026-11-02T08:00:00Z", { scope: "model", key: "claude:fable" }),
      ended("future", "2026-11-03T00:00:00Z", "2026-11-03T01:00:00Z", 999),
    ], "broken json\n");
    const before = readdirSync(paths.events).map((f) => readFileSync(join(paths.events, f), "utf8"));
    const logs: Record<string, unknown>[] = [];
    await observeRun(paths, usage({ harness: "pi", cost_usd: 0 }), { ...ok, outcome: "failed" }, now, undefined, { log: (r) => logs.push(r) });
    expect((await readBook(paths)).capacity.map((o) => [o.kind, o.spent_usd])).toEqual([["hit", 40], ["closed", 55]]);
    expect(logs).toEqual([{ kind: "quota-capacity-migrated", source_rule: 2, legacy_count: 2, rebuilt_hits: 1, rebuilt_closed: 1, skipped_records: 12 }]);
    expect(readdirSync(paths.events).map((f) => readFileSync(join(paths.events, f), "utf8"))).toEqual(before);
  });

  it("serializes concurrent first updates and does not rebuild or log again on restart", async () => {
    const paths = setup(); await ensureStateDirs(paths);
    writeFileSync(paths.quota, JSON.stringify(legacy())); history(paths, records());
    const logs: Record<string, unknown>[] = [];
    await Promise.all([1, 3].map((issue) => planLaunch(paths, { ...strong, what: `issue:${issue}` }, DEFAULT_QUOTA_PARAMS, now, (r) => logs.push(r))));
    expect(logs.filter((r) => r.kind === "quota-capacity-migrated")).toHaveLength(1);
    const before = await readBook(paths);
    // Lose the source files after migration: restarts must keep their evidence.
    history(paths, []);
    await releaseInFlight(paths, { what: "absent", stage: "review" });
    expect((await readBook(paths)).capacity).toEqual(before.capacity);
    expect(existsSync(paths.serviceLog)).toBe(false);
  });

  it("uses wall time only for the clockless cutoff, retaining sampled/deferred live state and all flights", async () => {
    const paths = setup(); await ensureStateDirs(paths);
    const old = legacy();
    writeFileSync(paths.quota, JSON.stringify({ ...old, window: { ...old.window, sampled: true, sample_usd: 37 } }));
    history(paths, records());
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(now);
    try { await releaseInFlight(paths, { what: "absent", stage: "review" }); }
    finally { vi.useRealTimers(); }
    const b = await readBook(paths);
    expect(b.in_flight).toEqual(old.in_flight);
    expect(b.window).toMatchObject({ ...old.window, sampled: true, sample_usd: 37, model_spend_usd: { [FM]: 37 } });
    expect(b.capacity.map((o) => [o.kind, o.spent_usd])).toEqual([["hit", 40], ["closed", 55]]);
  });

  it("clockless migration preserves confirmed and stale unconfirmed flights instead of pruning", async () => {
    const paths = setup(); await ensureStateDirs(paths);
    const old = legacy();
    const flights = { ...old.in_flight, "issue:9|fix": { model: FM, started_at: "2026-10-01T00:00:00Z" } };
    writeFileSync(paths.quota, JSON.stringify({ ...old, in_flight: flights }));
    await releaseInFlight(paths, { what: "absent", stage: "review" });
    expect((await readBook(paths)).in_flight).toEqual(flights);
    expect((await readBook(paths)).window).toMatchObject(old.window);
  });
});

// Synthetic evidence cases are independent of the historical replay.
describe("spec 363 evidence policy", () => {
  const now = at("2026-12-21T00:00:00Z");
  const obs = <K extends "hit" | "closed">(kind: K, spent_usd: number, day: number, mix: Record<string, number> | null = { opus: 1 }): Extract<CapacityObservation, { kind: K }> => ({ kind, spent_usd, window_start: `2026-12-${day}T00:00:00Z`, window_end: `2026-12-${day}T05:00:00Z`, observed_at: `2026-12-${day}T05:00:00Z`, model_spend_usd: mix, ...(kind === "hit" ? { run_id: `hit-${day}` } : {}) }) as Extract<CapacityObservation, { kind: K }>;
  const capacity = (xs: CapacityObservation[], estimate = 4, mix: Record<string, number> | null = { opus: 1 }) => selectCapacity(xs, now, estimate, mix);

  it("needs a hit and two distinct strictly later higher compatible closes", () => {
    const h = obs("hit", 45, 14), c = obs("closed", 58, 15), d = obs("closed", 51, 16);
    expect(capacity([])).toBeNull();
    expect(capacity([c, d])).toBeNull();
    expect(capacity([h, c])).toBe(45);
    expect(capacity([h, c, { ...c }])).toBe(45);
    expect(capacity([h, c, d])).toBe(58);
    expect(capacity([h, c, d, obs("hit", 48, 17)])).toBe(48);
    expect(capacity([h, { ...c, observed_at: h.observed_at }, d])).toBe(45);
    expect(capacity([h, obs("closed", 45, 15), d])).toBe(45);
    expect(capacity([h, c, d], 25)).toBe(58); // filter AFTER promotion
    expect(capacity([h, c], 25)).toBeNull();
    expect(exceedsCapacity(50, 4, 4, 58)).toBe(false);
    expect(exceedsCapacity(50.001, 4, 4, 58)).toBe(true);
    expect(exceedsCapacity(100, 4, 4, null)).toBe(false);
  });

  it("pins seven days inclusive, future exclusion and raw guards across unknown/different mixes", () => {
    const h = { ...obs("hit", 45, 14), observed_at: "2026-12-14T00:00:00Z" };
    expect(capacity([h])).toBe(45);
    expect(capacity([{ ...h, observed_at: "2026-12-13T23:59:59.999Z" }])).toBeNull();
    expect(capacity([{ ...h, observed_at: "2026-12-21T00:00:00.001Z" }])).toBeNull();
    const incompatible: (Record<string, number> | null)[] = [null, {}, { opus: 0 }, { opus: -1 }, { opus: Infinity }, { opus: NaN }, { fable: 1 }];
    for (const mix of incompatible) {
      expect(capacity([h, obs("closed", 58, 15), obs("closed", 51, 16)], 4, mix)).toBe(45);
      expect(compatibleMix(mix, { opus: 1 })).toBe(false);
    }
    expect(compatibleMix({ opus: 80, fable: 20 }, { opus: 1 })).toBe(true);
    expect(compatibleMix({ opus: 79.999, fable: 20.001 }, { opus: 1 })).toBe(false);
    expect(compatibleMix({ "opus-v1": 1 }, { "opus-v2": 1 })).toBe(false);
    expect(capacity([h, obs("closed", 58, 15, null), obs("closed", 51, 16)])).toBe(45);
  });

  it("orders updated versions by their observation time, then window start, identifying equivalent ISO instants as one window", () => {
    const a = obs("hit", 40, 14), b = obs("hit", 41, 15);
    const updated = { ...a, observed_at: "2026-12-16T05:00:00Z", spent_usd: 42, run_id: "updated" };
    expect(retainObservations([a, b, updated]).map((o) => o.spent_usd)).toEqual([41, 42]);
    const equivalent = { ...a, window_start: "2026-12-14T00:00:00.000Z", observed_at: "2026-12-16T05:00:00Z", spent_usd: 42, run_id: "equivalent" };
    expect(recordObservation([a], equivalent)).toHaveLength(1);
    expect(retainObservations([{ ...b, observed_at: a.observed_at }, a]).map((o) => o.spent_usd)).toEqual([40, 41]);
    const tiedClose = obs("closed", 58, 15);
    const sameWindow = { ...tiedClose, window_start: "2026-12-15T00:00:00.000Z" };
    expect(capacity([a, tiedClose, sameWindow])).toBe(40);
  });

  it("does not use inherited object members as missing model shares and rejects missing attribution", () => {
    expect(compatibleMix(undefined as never, { opus: 1 })).toBe(false);
    expect(compatibleMix({ toString: 1 }, { opus: 1 })).toBe(false);
    expect(compatibleMix({ constructor: 1 }, { constructor: 2 })).toBe(true);
    expect(addModelSpend({}, "constructor", 3)).toEqual({ constructor: 3 });
  });

  it("retains five distinct windows of each kind, equal values independently and immutable maps", () => {
    const h = obs("hit", 45, 14);
    let xs = recordObservation([], h);
    xs = recordObservation(xs, obs("hit", 45, 15));
    xs = recordObservation(xs, { ...h, observed_at: "2026-12-14T06:00:00Z", run_id: "latest", spent_usd: 44 });
    expect(xs.filter((o) => o.kind === "hit").map((o) => o.spent_usd)).toEqual([45, 45]);
    expect(xs[0]).toMatchObject({ run_id: "latest", observed_at: "2026-12-14T06:00:00Z" });
    h.model_spend_usd!.opus = 999;
    expect(xs[0].model_spend_usd).toEqual({ opus: 1 });
    for (let day = 14; day <= 20; day++) xs = recordObservation(xs, obs("closed", day, day));
    expect(xs.filter((o) => o.kind === "hit")).toHaveLength(2);
    expect(xs.filter((o) => o.kind === "closed").map((o) => o.spent_usd)).toEqual([16, 17, 18, 19, 20]);
    expect(retainObservations([...xs].reverse())).toEqual(xs);
    for (let day = 14; day <= 20; day++) xs = recordObservation(xs, obs("hit", day, day));
    expect(xs.filter((o) => o.kind === "hit").map((o) => o.spent_usd)).toEqual([16, 17, 18, 19, 20]);
    expect(xs.filter((o) => o.kind === "closed")).toHaveLength(5);
  });
});

describe("pipeline-stopper headroom reservation (spec 370 AC-5, AC-6)", () => {
  const T = at("2026-10-29T06:14:39Z");
  const FM = "claude-fable-5-2";
  const stage = (name: string, model = FM, extra = {}) => ({ name, kind: "agent", harness: "claude", model, tier: "strong", ...extra }) as never;
  const stages = Object.fromEntries(["spec", "design", "plan", "implement", "review", "fix"].map((n) => [n, stage(n)])) as never;
  const ctx = (stoppers: number[]) => ({ stoppers, stages, rescueModel: "claude-fable-5-2" });
  const hit = { kind: "hit", window_start: "2026-10-24T00:00:00Z", window_end: "2026-10-24T05:00:00Z", observed_at: "2026-10-24T04:00:00Z", spent_usd: 40, model_spend_usd: { [FM]: 40 }, run_id: "h0" };
  async function world(o: { spent?: number; costs: Record<string, number[]>; flights?: Record<string, string>; capacity?: boolean; stopperStage?: string; stopperPatch?: Record<string, unknown>; stoppers?: number[] }) {
    const paths = setup(); await ensureStateDirs(paths);
    writeFileSync(paths.quota, JSON.stringify({
      capacity: o.capacity === false ? [] : [hit], capacity_rule: 3, seeded: true, limits: {}, backoff: {}, costs: o.costs,
      window: { start: "2026-10-29T02:00:00.000Z", end: "2026-10-29T07:00:00.000Z", sampled: false, spent_usd: o.spent ?? 10, model_spend_usd: { [FM]: o.spent ?? 10 } },
      in_flight: Object.fromEntries(Object.entries(o.flights ?? {}).map(([k, model]) => [k, { model, started_at: T.toISOString(), confirmed: true }])),
    }));
    for (const issue of o.stoppers ?? [884]) {
      const state = { ...initialChainState(issue), stage: o.stopperStage ?? "implement", track: "issue", sensitive: true, ...(o.stopperPatch ?? {}) } as never;
      await writeClaim(paths, { issue, state, worktree: "/w", started_at: "2026-10-29T01:00:00Z", last_activity_at: "2026-10-29T01:00:00Z", run_id: null });
    }
    return paths;
  }
  const costs = (candidate: number) => ({ [`implement|${FM}`]: [12], [`review|${FM}`]: [4], [`plan|${FM}`]: [candidate], [`fix|${FM}`]: [4] });
  const cand = (paths: ReturnType<typeof setup>, over: Record<string, unknown> = {}, stoppers = [884], what = "issue:3") =>
    planLaunch(paths, { what, stage: "plan", tier: "strong", harness: "claude", model: FM, ...over, priority: ctx(stoppers) } as never, DEFAULT_QUOTA_PARAMS, T);

  it("holds an $8 candidate at $42 and admits a $6 candidate at exactly $40 (equality admits)", async () => {
    const flights = { "issue:2|fix": FM };
    const held = await cand(await world({ costs: costs(8), flights }));
    expect(held).toMatchObject({ kind: "hold", reason: "reserved-headroom", detail: { spent: 10, in_flight: 4, estimate: 8, capacity: 40, reserved: 20, unknown: [], stoppers: [884] } });
    const exact = await cand(await world({ costs: costs(6), flights }));
    expect(exact).toMatchObject({ kind: "run", harness: "claude" });
  });

  it("holds without a run entry, a deferral key or a quota event, and is an ordinary run without a priority context", async () => {
    const paths = await world({ costs: costs(8), flights: { "issue:2|fix": FM } });
    expect(await cand(paths)).toMatchObject({ kind: "hold" });
    const b = await readBook(paths);
    expect(Object.keys(b.in_flight)).toEqual(["issue:2|fix"]);
    expect(b.window!.deferred ?? []).toEqual([]);
    expect(existsSync(paths.events) ? readdirSync(paths.events) : []).toEqual([]);
    expect(await planLaunch(paths, { what: "issue:3", stage: "plan", tier: "strong", harness: "claude", model: FM }, DEFAULT_QUOTA_PARAMS, T)).toMatchObject({ kind: "run" });
  });

  it("removes only the stopper's current invocation when its flight is in the book, and still reserves its later reviews", async () => {
    // Stopper in review (sensitive): normal + security owed. Its normal review flight is counted once, in flight.
    const patch = { stopperStage: "review", stopperPatch: { pr: { number: 5, head_sha: "h" } } };
    const c = { ...costs(8), [`review|${FM}`]: [5] };
    const withFlight = await cand(await world({ costs: c, spent: 10, flights: { "issue:884|review": FM }, ...patch }));
    expect(withFlight).toMatchObject({ kind: "run" }); // 10 + 5 + 8 + 5 = 28 <= 40
    const both = await cand(await world({ costs: { ...c, [`plan|${FM}`]: [20] }, spent: 14, flights: { "issue:884|review": FM }, ...patch }));
    expect(both).toMatchObject({ kind: "hold", detail: { in_flight: 5, reserved: 5 } }); // 14 + 5 + 20 + 5 = 44 > 40: the security review is still reserved
  });

  it("does not reserve a stopper's finished invocation again between the run's end and the driver's stageRun write (AC-5)", async () => {
    const patch = { stopperStage: "review", stopperPatch: { pr: { number: 5, head_sha: "h" } } };
    const c = { ...costs(8), [`review|${FM}`]: [5], [`plan|${FM}`]: [20] };
    // The normal review has ended: its cost is in spent, its flight is gone, the claim keeps run_id and no stageRun.
    const paths = await world({ costs: c, spent: 14, ...patch });
    await writeClaim(paths, { issue: 884, state: { ...initialChainState(884), stage: "review", track: "issue", sensitive: true, pr: { number: 5, head_sha: "h" } } as never, worktree: "/w", started_at: "2026-10-29T01:00:00Z", last_activity_at: "2026-10-29T01:00:00Z", run_id: "884-ended" });
    await writeUsageRecord(paths, usage({ run_id: "884-ended", issue: 884, stage: "review" }));
    expect(await cand(paths)).toMatchObject({ kind: "run" }); // 14 + 20 + 5 (security review only) = 39 <= 40
    const control = await world({ costs: c, spent: 14, ...patch });
    expect(await cand(control)).toMatchObject({ kind: "hold", detail: { reserved: 10 } }); // no usage record: both passes owed, 44 > 40
  });

  it("does not reserve a finished invocation after run_id is cleared and before stageRun, via completed_run (AC-5)", async () => {
    const patch = { stopperStage: "review", stopperPatch: { pr: { number: 5, head_sha: "h" } } };
    const c = { ...costs(8), [`review|${FM}`]: [5], [`plan|${FM}`]: [20] };
    const paths = await world({ costs: c, spent: 14, ...patch });
    await writeClaim(paths, { issue: 884, state: { ...initialChainState(884), stage: "review", track: "issue", sensitive: true, pr: { number: 5, head_sha: "h" } } as never, worktree: "/w", started_at: "2026-10-29T01:00:00Z", last_activity_at: "2026-10-29T01:00:00Z", run_id: null, completed_run: { run_id: "884-ended", stage: "review" } });
    expect(await cand(paths)).toMatchObject({ kind: "run" }); // 14 + 20 + 5 (security review only) = 39 <= 40
    await writeClaim(paths, { issue: 884, state: { ...initialChainState(884), stage: "review", track: "issue", sensitive: true, pr: { number: 5, head_sha: "h" } } as never, worktree: "/w", started_at: "2026-10-29T01:00:00Z", last_activity_at: "2026-10-29T01:00:00Z", run_id: null });
    expect(await cand(paths)).toMatchObject({ kind: "hold", detail: { reserved: 10 } }); // control: no marker, both passes owed
  });

  it("counts a standard-tier flight and reports unknown components without inventing a cost", async () => {
    const partial = { [`implement|${FM}`]: [12], [`plan|${FM}`]: [8] };
    const r = await cand(await world({ costs: partial, spent: 25 }));
    expect(r).toMatchObject({ kind: "hold", detail: { reserved: 12, unknown: [`review|${FM}`] } });
  });

  it("reserves only earlier stoppers for a stopper candidate", async () => {
    const paths = await world({ costs: costs(18), spent: 5, stoppers: [884, 900] });
    expect(await cand(paths, {}, [884], "issue:900")).toMatchObject({ kind: "hold", detail: { stoppers: [884] } });
    expect(await cand(paths, {}, [], "issue:884")).toMatchObject({ kind: "run" });
  });

  it("is not held with planning off, without capacity, for standard tier, or on a non-Claude decision", async () => {
    const flights = { "issue:2|fix": FM };
    expect(await planLaunch(await world({ costs: costs(8), flights }), { what: "issue:3", stage: "plan", tier: "strong", harness: "claude", model: FM, priority: ctx([884]) } as never, { ...DEFAULT_QUOTA_PARAMS, planWindows: false }, T)).toMatchObject({ kind: "run" });
    expect(await cand(await world({ costs: costs(8), flights, capacity: false }))).toMatchObject({ kind: "run" });
    expect(await cand(await world({ costs: costs(8), flights }), { tier: "standard" })).toMatchObject({ kind: "run" });
    expect(await cand(await world({ costs: costs(8), flights }), { harness: "pi", model: "openai/gpt-6.1-sol" })).toMatchObject({ kind: "run", harness: "pi" });
  });

  it("serializes: two concurrent decisions cannot both take the last headroom", async () => {
    const paths = await world({ costs: costs(6), spent: 10 });
    const [a, b] = await Promise.all([cand(paths, {}, [884], "issue:3"), cand(paths, {}, [884], "issue:4")]);
    // each alone: 10 + 6 + 20 = 36 fits; together 10 + 6 + 6 + 20 = 42 does not
    expect([a.kind, b.kind].sort()).toEqual(["hold", "run"]);
  });

  it("applies the gate to a resumed run on the session's own model and writes the unconfirmed flight on admit", async () => {
    const paths = await world({ costs: costs(8), flights: { "issue:2|fix": FM } });
    const req = { what: "issue:3", stage: "plan", tier: "strong" as const, harness: "claude" as const, model: FM, priority: ctx([884]) };
    expect(await admitPinnedRun(paths, req, FM, DEFAULT_QUOTA_PARAMS, T)).toMatchObject({ kind: "hold" });
    expect(Object.keys((await readBook(paths)).in_flight)).toEqual(["issue:2|fix"]);
    const ok2 = await world({ costs: costs(6), flights: { "issue:2|fix": FM } });
    expect(await admitPinnedRun(ok2, req, FM, DEFAULT_QUOTA_PARAMS, T)).toEqual({ kind: "run" });
    expect((await readBook(ok2)).in_flight["issue:3|plan"]).toMatchObject({ model: FM });
  });

  it("reads the reservation without writing: headroomHeldNow says held, then free once a flight is gone, and the book is unchanged (AC-6)", async () => {
    const flights = { "issue:2|fix": FM };
    const req = { what: "issue:3", stage: "plan", tier: "strong" as const, harness: "claude" as const, model: FM, priority: ctx([884]) };
    const held = await world({ costs: costs(8), flights });
    const before = JSON.stringify(await readBook(held));
    expect(await headroomHeldNow(held, req, FM, DEFAULT_QUOTA_PARAMS, T)).toBe(true);
    expect(JSON.stringify(await readBook(held))).toBe(before);
    expect(await headroomHeldNow(await world({ costs: costs(6), flights }), req, FM, DEFAULT_QUOTA_PARAMS, T)).toBe(false);
  });
});

// Spec 373: the book checks its window against the utilisation each Claude run reports.
describe("the reported utilisation (spec 373 AC-3 to AC-5)", () => {
  const FM = "claude-fable-5-2";
  const day = "2026-12-22";
  const T = (hhmm: string) => `${day}T${hhmm}:00.000Z`;
  const events = (paths: ReturnType<typeof setup>) =>
    readdirSync(paths.events).flatMap((f) => readFileSync(join(paths.events, f), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { kind: string; run_id?: string; issue?: number; agent?: string; payload: Record<string, unknown> }));
  const hit = (spent_usd: number): CapacityObservation => ({
    kind: "hit", window_start: "2026-12-20T00:00:00Z", window_end: "2026-12-20T05:00:00Z", observed_at: "2026-12-20T04:00:00Z", spent_usd, model_spend_usd: { [FM]: spent_usd }, run_id: "fixture-hit",
  });
  type Entry = { run_id: string; cost_usd: number; ended_at: string };
  async function book(o: { spent: number; runs?: Entry[] | null; capacity?: number | null; mix?: Record<string, number> | null; extra?: Record<string, unknown>; end?: string } ) {
    const paths = setup(); await ensureStateDirs(paths);
    writeFileSync(paths.quota, JSON.stringify({
      capacity: o.capacity === null ? [] : [hit(o.capacity ?? 50)], capacity_rule: 3, seeded: true, limits: {}, backoff: {}, costs: {}, in_flight: {},
      window: { start: T("15:48"), end: o.end ?? T("20:48"), spent_usd: o.spent, sampled: false, model_spend_usd: o.mix === undefined ? { [FM]: o.spent } : o.mix, ...(o.runs === null ? {} : { runs: o.runs ?? [{ run_id: "a", cost_usd: 20, ended_at: T("16:10") }, { run_id: "b", cost_usd: o.spent - 20, ended_at: T("16:30") }] }), ...o.extra },
    }));
    return paths;
  }
  const rl = (utilization: number, resets: string, atTime: string | null, seven = false) => ({
    at: atTime, five_hour: { utilization, resets_at: resets }, seven_day: seven ? { utilization: 0.1, resets_at: T("23:59") } : null,
  });
  const run = (id: string, cost: number, started: string, ended: string, rate_limits?: ReturnType<typeof rl>, over: Partial<UsageRecord> = {}) =>
    usage({ run_id: id, cost_usd: cost, started_at: T(started), ended_at: T(ended), ...(rate_limits ? { rate_limits } : {}), ...over });
  const obs = (paths: ReturnType<typeof setup>, u: UsageRecord, j: typeof ok | ReturnType<typeof limited> = ok, opts = {}) => observeRun(paths, u, j, new Date(u.ended_at), undefined, opts);

  describe("AC-3 the reported reset ends the window", () => {
    it("moves the end to the earlier reset, and the next run after it opens a new window", async () => {
      const paths = await book({ spent: 40 });
      await obs(paths, run("c", 3, "16:50", "17:05", rl(0.22, T("18:00"), T("17:01"))));
      expect((await readBook(paths)).window).toMatchObject({ end: T("18:00") });
      await obs(paths, run("d", 1, "18:00", "18:10"));
      expect((await readBook(paths)).window).toMatchObject({ start: T("18:00"), spent_usd: 1 });
    });
    it("changes nothing for a reset later than the window's end, or a report after it started", async () => {
      const paths = await book({ spent: 40 });
      await obs(paths, run("c", 3, "17:50", "18:20", rl(0.22, T("23:00"), T("18:10"))));
      const w = (await readBook(paths)).window!;
      expect(w.end).toBe(T("20:48"));
      expect(w.over_reports).toBeUndefined();
    });
    it("takes the run's start as the time of a report written outside the run", async () => {
      const paths = await book({ spent: 40 });
      await obs(paths, run("c", 3, "16:50", "17:05", rl(0.22, T("18:00"), T("12:00"))));
      expect((await readBook(paths)).window).toMatchObject({ end: T("18:00"), over_reports: 1 });
      const p2 = await book({ spent: 40 });
      await obs(p2, run("c", 3, "16:50", "17:05", rl(0.22, T("18:00"), null)));
      expect((await readBook(p2)).window).toMatchObject({ end: T("18:00") });
    });
    it("ignores a reset at or before the report, and a report on a pi run", async () => {
      const paths = await book({ spent: 40 });
      await obs(paths, run("c", 3, "16:50", "17:05", rl(0.22, T("17:01"), T("17:01"))));
      await obs(paths, run("d", 3, "16:50", "17:05", rl(0.22, T("18:00"), T("17:01")), { harness: "pi", model: "openai/gpt-6.1-sol" }));
      expect((await readBook(paths)).window).toMatchObject({ end: T("20:48"), spent_usd: 43 });
    });
    it("applies a stated reset of a session limit in the same run after the report", async () => {
      const paths = await book({ spent: 40 });
      const u = run("c", 3, "16:50", "17:05", rl(0.22, T("18:00"), T("17:01")), { outcome: "failed" });
      await obs(paths, u, limited("You've hit your session limit · resets 6:30pm (UTC)"));
      const b = await readBook(paths);
      expect(b.window).toMatchObject({ end: "2026-12-22T18:30:00.000Z", sampled: true });
    });
  });

  describe("AC-4 a book far above the account is corrected", () => {
    it("counts the first over report and corrects the second, with the event", async () => {
      const paths = await book({ spent: 40 });
      await obs(paths, run("c", 3, "16:50", "17:05", rl(0.22, T("18:00"), T("17:01"))), ok, { what: "issue:7" });
      expect((await readBook(paths)).window).toMatchObject({ spent_usd: 43, over_reports: 1 });
      expect((await readBook(paths)).window!.drift).toBeUndefined();
      expect(existsSync(paths.events) ? events(paths) : []).toEqual([]);
      await obs(paths, run("d", 2, "17:10", "17:20", rl(0.24, T("18:00"), T("17:15"))), ok, { what: "issue:7" });
      const w = (await readBook(paths)).window!;
      expect(w.spent_usd).toBe(14);
      expect(w.model_spend_usd).toEqual({ [FM]: 14 });
      expect(w.runs!.map((r) => r.cost_usd)).toEqual([20, 20, 3, 2]);
      expect(w.drift).toEqual({ detected_at: T("17:20"), run_id: "d", report_at: T("17:15"), booked_usd: 43, capacity_usd: 50, utilization: 0.24, resets_at: T("18:00"), corrected_usd: 12, reported: false });
      const ev = events(paths).filter((e) => e.kind === "quota.drift");
      expect(ev).toHaveLength(1);
      expect(ev[0]).toMatchObject({ run_id: "d", issue: 1, payload: { booked_usd: 43, capacity_usd: 50, window_start: T("15:48"), window_end: T("18:00") } });
      expect(ev[0].payload).not.toHaveProperty("reported");
      expect((ev[0].payload.runs as Entry[]).reduce((a, r) => a + r.cost_usd, 0)).toBe(43);
    });
    it("names the agent in the envelope of a standing run", async () => {
      const paths = await book({ spent: 40, extra: { over_reports: 1 } });
      await obs(paths, run("c", 3, "16:50", "17:05", rl(0.22, T("18:00"), T("17:01"))), ok, { what: "agent:filer" });
      expect(events(paths).find((e) => e.kind === "quota.drift")).toMatchObject({ run_id: "c", agent: "filer" });
    });
    it("resets the count on a report inside the margin", async () => {
      const paths = await book({ spent: 40 });
      await obs(paths, run("c", 3, "16:50", "17:05", rl(0.22, T("18:00"), T("17:01"))));
      await obs(paths, run("d", 2, "17:10", "17:20", rl(0.70, T("18:00"), T("17:15"))));
      const w = (await readBook(paths)).window!;
      expect(w).toMatchObject({ spent_usd: 45, over_reports: 0 });
      expect(w.drift).toBeUndefined();
    });
    it("holds a difference of exactly 0.25 as not over", async () => {
      const paths = await book({ spent: 25, runs: [{ run_id: "a", cost_usd: 25, ended_at: T("16:10") }] });
      await obs(paths, run("c", 1, "16:50", "17:05", rl(0.25, T("18:00"), T("17:01"))));
      expect((await readBook(paths)).window).toMatchObject({ over_reports: 0 });
    });
    it("does nothing more without a capacity, leaving the count", async () => {
      const paths = await book({ spent: 40, capacity: null, extra: { over_reports: 1 } });
      await obs(paths, run("c", 3, "16:50", "17:05", rl(0.22, T("18:00"), T("17:01"))));
      expect((await readBook(paths)).window).toMatchObject({ end: T("18:00"), spent_usd: 43, over_reports: 1 });
    });
    it("leaves a completion after the report out of the spend, and adds it back after the correction", async () => {
      const paths = await book({ spent: 45, extra: { over_reports: 1 }, runs: [{ run_id: "a", cost_usd: 20, ended_at: T("16:10") }, { run_id: "b", cost_usd: 20, ended_at: T("16:30") }, { run_id: "x", cost_usd: 5, ended_at: T("17:30") }] });
      await obs(paths, run("c", 3, "16:50", "17:40", rl(0.22, T("18:00"), T("17:01"))));
      const w = (await readBook(paths)).window!;
      // at 17:01 the book held 40 (a, b); x (17:30) and c (17:40) ended later.
      expect(w.drift).toMatchObject({ booked_usd: 40, corrected_usd: 11 });
      expect(w.spent_usd).toBe(11 + 5 + 3);
    });
    it("scales the mix and keeps a null mix, and a second correction records no second event", async () => {
      const paths = await book({ spent: 40, extra: { over_reports: 1 }, mix: { [FM]: 30, "claude-opus-5-5": 10 } });
      await obs(paths, run("c", 3, "16:50", "17:05", rl(0.22, T("18:00"), T("17:01"))));
      const w = (await readBook(paths)).window!;
      expect(w.spent_usd).toBe(11 + 3);
      expect(w.model_spend_usd![FM] + w.model_spend_usd!["claude-opus-5-5"]).toBeCloseTo(w.spent_usd + 0, 5);
      await obs(paths, run("d", 1, "17:10", "17:20", rl(0, T("18:00"), T("17:15"))));
      expect((await readBook(paths)).window!.spent_usd).toBe(1);
      expect(events(paths).filter((e) => e.kind === "quota.drift")).toHaveLength(1);
      const p2 = await book({ spent: 40, extra: { over_reports: 1 }, mix: null });
      await obs(p2, run("c", 3, "16:50", "17:05", rl(0.22, T("18:00"), T("17:01"))));
      expect((await readBook(p2)).window).toMatchObject({ model_spend_usd: null });
    });
    it("applies AC-3 but does not compare a window without runs", async () => {
      const paths = await book({ spent: 40, runs: null });
      await obs(paths, run("c", 3, "16:50", "17:05", rl(0.22, T("18:00"), T("17:01"))));
      const w = (await readBook(paths)).window!;
      expect(w).toMatchObject({ end: T("18:00"), spent_usd: 43 });
      expect(w.runs).toBeUndefined();
      expect(w.over_reports).toBeUndefined();
    });
    it("still returns the limit and keeps the update when the event store fails", async () => {
      const paths = await book({ spent: 40, extra: { over_reports: 1 } });
      rmSync(paths.events, { recursive: true }); writeFileSync(paths.events, "not a directory");
      const l = await obs(paths, run("c", 3, "16:50", "17:05", rl(0.22, T("18:00"), T("17:01")), { outcome: "failed" }), limited("You've hit your session limit · resets 6:30pm (UTC)"));
      expect(l).toMatchObject({ key: "claude", scope: "session" });
      expect((await readBook(paths)).window!.drift).toBeDefined();
    });
  });

  describe("AC-5 a corrected window teaches the capacity nothing", () => {
    const drift = { detected_at: T("17:20"), run_id: "d", report_at: T("17:15"), booked_usd: 43, capacity_usd: 50, utilization: 0.24, resets_at: T("18:00"), corrected_usd: 12, reported: false };
    it("records no closed observation for a corrected window, and one for an uncorrected window", async () => {
      const bad = await book({ spent: 14, extra: { drift } });
      await obs(bad, run("n", 1, "21:00", "21:10"));
      expect((await readBook(bad)).capacity.map((o) => o.kind)).toEqual(["hit"]);
      const good = await book({ spent: 14 });
      await obs(good, run("n", 1, "21:00", "21:10"));
      expect((await readBook(good)).capacity.map((o) => o.kind)).toEqual(["hit", "closed"]);
    });
    it("records no hit for a corrected window but still returns the limit and takes the reset", async () => {
      const MSG = limited("You've hit your session limit · resets 6:30pm (UTC)");
      const bad = await book({ spent: 14, extra: { drift } });
      const l = await obs(bad, run("n", 1, "17:00", "17:10"), MSG);
      expect(l).toMatchObject({ key: "claude", scope: "session", resets_at: "2026-12-22T18:30:00.000Z" });
      const b = await readBook(bad);
      expect(b.capacity.map((o) => o.kind)).toEqual(["hit"]);
      expect((b.capacity[0] as { run_id: string }).run_id).toBe("fixture-hit");
      expect(b.window).toMatchObject({ sampled: true, end: "2026-12-22T18:30:00.000Z" });
      const good = await book({ spent: 14 });
      await obs(good, run("n", 1, "17:00", "17:10"), MSG);
      expect((await readBook(good)).capacity.map((o) => o.kind).sort()).toEqual(["hit", "hit"]);
    });
  });
});

describe("reportQuotaDrift (spec 373 AC-6)", () => {
  const FM = "claude-fable-5-2";
  const drift = { detected_at: "2026-12-22T17:20:00.000Z", run_id: "d", report_at: "2026-12-22T17:15:00.000Z", booked_usd: 43, capacity_usd: 50, utilization: 0.24, resets_at: "2026-12-22T18:00:00.000Z", corrected_usd: 12, reported: false };
  const entries = [1, 2, 3, 4, 5, 6, 7].map((i) => ({ run_id: `r${i}`, cost_usd: i === 7 ? 1 : i * 3, ended_at: `2026-12-22T16:${10 + i}:00.000Z` }));
  async function drifted(extra: Record<string, unknown> = { drift }) {
    const paths = setup(); await ensureStateDirs(paths);
    writeFileSync(paths.quota, JSON.stringify({
      capacity: [], capacity_rule: 3, seeded: true, limits: {}, backoff: {}, costs: {}, in_flight: {},
      window: { start: "2026-12-22T15:48:00.000Z", end: "2026-12-22T18:00:00.000Z", spent_usd: 14, sampled: false, model_spend_usd: { [FM]: 14 }, runs: [...entries, { run_id: "late", cost_usd: 9, ended_at: "2026-12-22T17:30:00.000Z" }], ...extra },
    }));
    return paths;
  }
  const sinks = (answer: () => Promise<{ channel: string } | void> = async () => ({ channel: "telegram" })) => {
    const sent: unknown[] = [], logged: Record<string, unknown>[] = [];
    return { sent, logged, d: { notifier: { notify: async (n: unknown) => { sent.push(n); return answer() as never; } }, log: (r: Record<string, unknown>) => { logged.push(r); } } };
  };

  it("logs and sends once, naming the numbers and the five dearest runs, then nothing", async () => {
    const paths = await drifted(); const k = sinks();
    await reportQuotaDrift(paths, k.d);
    expect(k.logged).toEqual([{ kind: "quota-drift", window_start: "2026-12-22T15:48:00.000Z", window_end: "2026-12-22T18:00:00.000Z", booked_usd: 43, capacity_usd: 50, utilization: 0.24, corrected_usd: 12, run_id: "d", runs: entries.map(({ run_id, cost_usd }) => ({ run_id, cost_usd })) }]);
    expect(k.sent).toHaveLength(1);
    const n = k.sent[0] as { issue: number; gate: string; label: string; text: string };
    expect(n).toMatchObject({ issue: 0, gate: "infra", label: "quota-drift" });
    for (const s of ["2026-12-22T18:00:00.000Z", "43.00", "50.00", "86%", "24%", "12.00", "7 runs", "r6 18.00", "r5 15.00", "r4 12.00", "r3 9.00", "r2 6.00"]) expect(n.text).toContain(s);
    expect(n.text).not.toContain("r1 3.00");
    expect(n.text).not.toContain("late");
    expect(n.text).not.toContain("@");
    expect((await readBook(paths)).window!.drift!.reported).toBe(true);
    await reportQuotaDrift(paths, k.d);
    expect(k.sent).toHaveLength(1); expect(k.logged).toHaveLength(1);
  });
  it("sets reported when the rate limiter suppresses the notice", async () => {
    const paths = await drifted(); const k = sinks(async () => ({ channel: "suppressed" }));
    await reportQuotaDrift(paths, k.d);
    expect((await readBook(paths)).window!.drift!.reported).toBe(true);
  });
  it("leaves reported false when the notifier throws, and tries again", async () => {
    const paths = await drifted(); let fail = true;
    const k = sinks(async () => { if (fail) { fail = false; throw new Error("chat down"); } return { channel: "telegram" }; });
    await expect(reportQuotaDrift(paths, k.d)).rejects.toThrow("chat down");
    expect((await readBook(paths)).window!.drift!.reported).toBe(false);
    await reportQuotaDrift(paths, k.d);
    expect((await readBook(paths)).window!.drift!.reported).toBe(true);
    expect(k.sent).toHaveLength(2);
  });
  it("does nothing without a drift or with one reported", async () => {
    for (const extra of [{}, { drift: { ...drift, reported: true } }]) {
      const k = sinks();
      await reportQuotaDrift(await drifted(extra), k.d);
      expect(k.sent).toEqual([]); expect(k.logged).toEqual([]);
    }
    const k = sinks();
    await reportQuotaDrift(setup(), k.d);
    expect(k.sent).toEqual([]);
  });
});

describe("peekDecision (spec 386 AC-2)", () => {
  const snapshot = (paths: ReturnType<typeof setup>) => (existsSync(paths.quota) ? readFileSync(paths.quota, "utf8") : "");
  it("returns what planLaunch decides and leaves the book file and the object alone", async () => {
    const now = at("2026-10-29T02:58:53Z");
    const req = { ...strong, model: "claude-opus-5-5", fallback: "openai/gpt-6.1-sol" };
    // blocked: a claude limit and a pi:openai limit.
    const a = setup(); await ensureStateDirs(a);
    const b = setup(); await ensureStateDirs(b);
    for (const p of [a, b]) {
      await observeRun(p, usage({ outcome: "failed", started_at: now.toISOString() }), limited(SESSION), now);
      await observeRun(p, usage({ run_id: "pi-run", harness: "pi", model: req.fallback, outcome: "failed", started_at: now.toISOString() }), limited("429"), now);
    }
    const before = snapshot(a);
    const book = await readBook(a);
    const copy = structuredClone(book);
    const blocked = peekDecision(book, req, DEFAULT_QUOTA_PARAMS, now);
    expect(blocked).toMatchObject({ kind: "wait", key: "claude" });
    expect(blocked).toEqual(await planLaunch(b, req, DEFAULT_QUOTA_PARAMS, now));
    expect(book).toEqual(copy);
    expect(snapshot(a)).toBe(before);
    // routed: only the primary is limited.
    const c = setup(); await ensureStateDirs(c);
    const d = setup(); await ensureStateDirs(d);
    for (const p of [c, d]) await observeRun(p, usage({ outcome: "failed", started_at: now.toISOString() }), limited(SESSION), now);
    const routedBook = await readBook(c);
    const routedCopy = structuredClone(routedBook);
    const routedBefore = snapshot(c);
    const routed = peekDecision(routedBook, req, DEFAULT_QUOTA_PARAMS, now);
    expect(routed).toMatchObject({ kind: "run", harness: "pi", model: req.fallback });
    expect(routed).toEqual(await planLaunch(d, req, DEFAULT_QUOTA_PARAMS, now));
    expect(routedBook).toEqual(routedCopy);
    expect(snapshot(c)).toBe(routedBefore);
    expect(Object.keys(routedBook.in_flight)).toEqual([]);
  });
  it("leaves the once-per-window deferral key of a plan deferral out of the caller's book", async () => {
    const now = at("2026-10-29T02:58:53Z");
    const p = setup(); await ensureStateDirs(p);
    await observeRun(p, usage({ outcome: "ok", started_at: now.toISOString() }), ok, now);
    const book = await readBook(p);
    book.window = { start: "2026-10-29T00:00:00.000Z", end: "2026-10-29T05:00:00.000Z", spent_usd: 100 } as typeof book.window;
    book.costs["review|claude-fable-5-2"] = [5];
    book.capacity = [{ at: "2026-10-28T00:00:00.000Z", usd: 10 } as never];
    const copy = structuredClone(book);
    const d = peekDecision(book, strong, { ...DEFAULT_QUOTA_PARAMS, planWindows: true }, now);
    expect(["run", "wait"]).toContain(d.kind);
    expect(book).toEqual(copy);
  });
});

describe("one backoff step per observation, and one trial launch (spec 490)", () => {
  const MSG = "The ChatGPT user has reached their Subscription Sharing usage limit. Ask the user to try again after their usage limit resets or use an API key instead.";
  const astra = { harness: "pi" as const, model: "openai/gpt-6.3-astra", outcome: "failed" as const, cost_usd: 0 };
  const noRead = async () => ({ ok: false as const, reason: "spawn" as const });
  const obs = (paths: ReturnType<typeof setup>, startedAt: string, now: Date, extra: Partial<UsageRecord> = {}, msg = MSG) =>
    observeRun(paths, usage({ ...astra, started_at: startedAt, ...extra }), limited(msg), now, undefined, { reader: noRead });
  const evs = (paths: ReturnType<typeof setup>) =>
    readdirSync(paths.events).flatMap((f) => readFileSync(join(paths.events, f), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { kind: string; payload: Record<string, unknown> }));
  const params = DEFAULT_QUOTA_PARAMS;
  const oreq = (what: string, stage = "question-check") => ({ what, stage, tier: "standard" as const, harness: "pi" as const, model: "openai/gpt-6.1-sol" });

  it("AC-1, AC-2: three runs ending together are one step", async () => {
    const paths = setup(); await ensureStateDirs(paths);
    const a = (await obs(paths, "2026-12-20T07:30:00Z", at("2026-12-20T07:34:12.852Z")))!;
    expect(a).toMatchObject({ key: "pi:openai", source: "backoff", resets_at: "2026-12-20T07:49:12.852Z", hit_at: "2026-12-20T07:34:12.852Z" });
    const first = await readBook(paths);
    expect(first.backoff["pi:openai"]).toBe(1);
    const b = await obs(paths, "2026-12-20T07:30:01Z", at("2026-12-20T07:34:12.945Z"));
    const c = await obs(paths, "2026-12-20T07:30:02Z", at("2026-12-20T07:34:14.075Z"));
    expect(b).toEqual(a); expect(c).toEqual(a);
    const after = await readBook(paths);
    expect(after.limits["pi:openai"]).toEqual(first.limits["pi:openai"]);
    expect(after.limits["pi:openai"]!.run_id).toBe(a.run_id);
    expect(after.backoff["pi:openai"]).toBe(1);
  });
  it("AC-1: also holds for a stated standing limit, a lapsed one and one with a trial mark", async () => {
    const paths = setup(); await ensureStateDirs(paths);
    const a = (await obs(paths, "2026-12-20T07:30:00Z", at("2026-12-20T07:34:00Z")))!;
    const book = await readBook(paths);
    book.limits["pi:openai"] = { ...a, source: "stated", trial: { what: "issue:1", stage: "x", at: "2026-12-20T07:40:00Z" } };
    writeFileSync(paths.quota, JSON.stringify(book));
    const stored = (await readBook(paths)).limits["pi:openai"];
    // the run ends after the standing reset but started before it
    const r = await obs(paths, "2026-12-20T07:31:00Z", at("2026-12-20T08:00:00Z"));
    expect(r).toEqual(stored);
    const after = await readBook(paths);
    expect(after.limits["pi:openai"]).toEqual(stored);
    expect(after.limits["pi:openai"]!.trial).toBeDefined();
    expect(after.backoff["pi:openai"]).toBe(1);
  });
  it("AC-2: a same-observation claude session hit leaves the evidence as a hit with no stated reset", async () => {
    const paths = setup(); await ensureStateDirs(paths);
    const now = at("2026-10-29T02:58:53Z");
    const noReset = "You've hit your session limit";
    await observeRun(paths, usage({ outcome: "failed", started_at: now.toISOString() }), limited(noReset), now);
    const one = await readBook(paths);
    const l2 = await observeRun(paths, usage({ outcome: "failed", started_at: now.toISOString() }), limited(noReset), at("2026-10-29T02:58:54Z"));
    const two = await readBook(paths);
    expect(l2).toEqual(one.limits["claude"]);
    expect(two.limits["claude"]).toEqual(one.limits["claude"]);
    expect(two.backoff["claude"]).toBe(one.backoff["claude"]);
  });
  it("AC-3: a run started at the standing reset takes the next step and carries no mark", async () => {
    const paths = setup(); await ensureStateDirs(paths);
    const t0 = at("2026-12-20T07:00:00Z");
    const a = (await obs(paths, t0.toISOString(), t0))!;
    const book = await readBook(paths);
    book.limits["pi:openai"]!.trial = { what: "issue:1", stage: "x", at: a.resets_at };
    writeFileSync(paths.quota, JSON.stringify(book));
    const t1 = at(a.resets_at);
    const b = (await obs(paths, t1.toISOString(), t1))!;
    expect((Date.parse(b.resets_at) - t1.getTime()) / 60_000).toBe(30);
    expect(b.trial).toBeUndefined();
    expect((await readBook(paths)).backoff["pi:openai"]).toBe(2);
  });

  async function lapsed() {
    const paths = setup(); await ensureStateDirs(paths);
    const t0 = at("2026-12-20T07:00:00Z");
    const a = (await obs(paths, t0.toISOString(), t0))!;
    return { paths, a, now: new Date(Date.parse(a.resets_at) + 1000) };
  }
  it("AC-4: the first run decision takes the trial; a peek, a wait and a second decision write nothing more", async () => {
    const { paths, now } = await lapsed();
    const logs: Record<string, unknown>[] = [];
    const before = readFileSync(paths.quota, "utf8");
    expect(peekDecision(await readBook(paths), oreq("issue:1"), params, now).kind).toBe("run");
    expect(readFileSync(paths.quota, "utf8")).toBe(before);
    const d = await planLaunch(paths, oreq("issue:1"), params, now, (r) => logs.push(r as Record<string, unknown>));
    expect(d).toMatchObject({ kind: "run", model: "openai/gpt-6.1-sol" });
    expect((await readBook(paths)).limits["pi:openai"]!.trial).toEqual({ what: "issue:1", stage: "question-check", at: now.toISOString() });
    expect(logs.filter((l) => l.kind === "quota-trial")).toEqual([{ kind: "quota-trial", key: "pi:openai", issue: 1, stage: "question-check", model: "openai/gpt-6.1-sol", settles_at: new Date(now.getTime() + TRIAL_SETTLE_MS).toISOString() }]);
    // the holder is not blocked and takes no second trial
    expect((await planLaunch(paths, oreq("issue:1"), params, new Date(now.getTime() + 1000), (r) => logs.push(r as Record<string, unknown>))).kind).toBe("run");
    expect(logs.filter((l) => l.kind === "quota-trial")).toHaveLength(1);
  });
  it("AC-5: another request waits until the mark settles, with a quota.deferred event", async () => {
    const { paths, a, now } = await lapsed();
    await planLaunch(paths, oreq("issue:1"), params, now);
    const t = new Date(now.getTime() + 5000);
    const settles = new Date(now.getTime() + TRIAL_SETTLE_MS).toISOString();
    const book = await readBook(paths);
    for (const r of [oreq("issue:2"), oreq("issue:1", "other-stage")]) {
      const peek = peekDecision(book, r, params, t);
      expect(peek).toMatchObject({ kind: "wait", until: settles, key: "pi:openai", scope: a.scope });
      expect((peek as { reason: string }).reason).toContain("trial");
    }
    const d = await planLaunch(paths, oreq("issue:2"), params, t);
    expect(d).toMatchObject({ kind: "wait", until: settles });
    const q = evs(paths).filter((e) => e.kind === "quota.deferred");
    expect(q).toHaveLength(1);
    expect(q[0]!.payload).toMatchObject({ cause: "limit", resets_at: settles, key: "pi:openai" });
    // a wait writes no mark of its own and the summary and wait-after-limit are as before
    expect(await quotaSummary(paths, t)).toBeNull();
    expect(await waitAfterLimit(paths, "pi", "openai/gpt-6.1-sol", t)).toBe(new Date(t.getTime() + 15 * 60_000).toISOString());
  });
  it("AC-6: a settled mark blocks nothing and is not taken twice; an ok run clears the entry", async () => {
    const { paths, now } = await lapsed();
    const logs: Record<string, unknown>[] = [];
    await planLaunch(paths, oreq("issue:1"), params, now, (r) => logs.push(r as Record<string, unknown>));
    const later = new Date(now.getTime() + TRIAL_SETTLE_MS);
    expect((await planLaunch(paths, oreq("issue:2"), params, later, (r) => logs.push(r as Record<string, unknown>))).kind).toBe("run");
    expect((await readBook(paths)).limits["pi:openai"]!.trial).toMatchObject({ what: "issue:1" });
    expect(logs.filter((l) => l.kind === "quota-trial")).toHaveLength(1);
    await observeRun(paths, usage({ harness: "pi", model: "openai/gpt-6.1-sol" }), ok, later);
    const book = await readBook(paths);
    expect([book.limits["pi:openai"], book.backoff["pi:openai"]]).toEqual([undefined, undefined]);
  });
  it("AC-6: a trial run that meets the limit again takes the next step and the others wait to its reset", async () => {
    const { paths, now } = await lapsed();
    await planLaunch(paths, oreq("issue:1"), params, now);
    const end = new Date(now.getTime() + 3000);
    const b = (await obs(paths, now.toISOString(), end))!;
    expect(b.trial).toBeUndefined();
    expect((await readBook(paths)).backoff["pi:openai"]).toBe(2);
    expect(await planLaunch(paths, oreq("issue:2"), params, end)).toMatchObject({ kind: "wait", until: b.resets_at });
  });
  it("AC-4: a wait decision writes no mark", async () => {
    const { paths, now } = await lapsed();
    const book = await readBook(paths);
    book.limits["claude"] = { key: "claude", scope: "weekly", source: "stated", reason: "x", hit_at: now.toISOString(), run_id: "", resets_at: new Date(now.getTime() + 3_600_000).toISOString() };
    writeFileSync(paths.quota, JSON.stringify(book));
    const d = await planLaunch(paths, { what: "issue:3", stage: "plan", tier: "strong", harness: "claude", model: "claude-fable-5-2" }, params, now);
    expect(d.kind).toBe("wait");
    expect((await readBook(paths)).limits["pi:openai"]!.trial).toBeUndefined();
  });
});

import { modelLimitFallback, type Book, type Limit } from "../src/quota/book.ts";

describe("modelLimitFallback (spec 491 AC-1)", () => {
  const now = at("2026-12-26T10:00:00Z");
  const FABLE_ID = "claude-fable-5-2";
  const OPUS = "claude-opus-5-5";
  const ASTRA = "openai/gpt-6.3-astra";
  const SOL = "openai/gpt-6.1-sol";
  type Lim = "model" | "session" | "weekly";
  type Also = "nothing" | "astra" | "astra+opus" | "openai" | "openai+opus" | "opus";
  const mk = (key: string, scope: Limit["scope"]): Limit => ({ key, scope, resets_at: "2026-12-26T15:00:00Z", source: "stated", reason: "test", hit_at: now.toISOString(), run_id: "t" });
  const build = (own: string, lim: Lim, also: Also): Book => {
    const limits: Record<string, Limit> = {};
    const ownKey = lim === "model" ? (own === OPUS ? "claude:opus" : "claude:fable") : "claude";
    limits[ownKey] = mk(ownKey, lim);
    if (also.includes("opus")) limits["claude:opus"] = mk("claude:opus", "model");
    if (also.startsWith("astra")) limits["pi:openai/gpt-6.3-astra"] = mk("pi:openai/gpt-6.3-astra", "unknown");
    if (also.startsWith("openai")) limits["pi:openai"] = mk("pi:openai", "unknown");
    return { limits, backoff: {}, window: null, capacity: [], costs: {}, seeded: true, in_flight: {} };
  };
  type Row = [string, string, string | undefined, boolean, Lim, Also, string | null];
  const rows: Row[] = [
    ["1", FABLE_ID, ASTRA, false, "model", "nothing", ASTRA],
    ["2", FABLE_ID, ASTRA, false, "model", "astra", OPUS],
    ["3", FABLE_ID, ASTRA, false, "model", "astra+opus", SOL],
    ["4", FABLE_ID, ASTRA, false, "model", "openai+opus", null],
    ["5", FABLE_ID, ASTRA, false, "session", "nothing", ASTRA],
    ["6", FABLE_ID, ASTRA, false, "session", "astra", SOL],
    ["7", FABLE_ID, ASTRA, false, "weekly", "openai", null],
    ["8", FABLE_ID, SOL, false, "model", "nothing", OPUS],
    ["9", FABLE_ID, SOL, false, "model", "opus", SOL],
    ["10", FABLE_ID, SOL, false, "session", "nothing", SOL],
    ["11", FABLE_ID, SOL, false, "weekly", "nothing", SOL],
    ["12", FABLE_ID, SOL, false, "session", "openai", null],
    ["13", OPUS, SOL, false, "model", "nothing", SOL],
    ["14", FABLE_ID, undefined, false, "model", "nothing", OPUS],
    ["15", FABLE_ID, undefined, false, "session", "nothing", null],
    ["16", FABLE_ID, SOL, true, "model", "nothing", OPUS],
    ["17", FABLE_ID, SOL, true, "session", "nothing", null],
  ];
  for (const [n, model, fallback, independent, lim, also, want] of rows) {
    it(`row ${n}: ${model}, fallback ${fallback ?? "none"}, independent ${independent}, ${lim} limit, also blocked ${also} -> ${want}`, () => {
      const req = { tier: "strong" as const, harness: "claude" as const, model, fallback, independent };
      expect(modelLimitFallback(build(model, lim, also), req, DEFAULT_QUOTA_PARAMS, now)).toBe(want);
    });
  }
  it("with quota.model_limit_fallback false, a model limit gives null", () => {
    const req = { tier: "strong" as const, harness: "claude" as const, model: FABLE_ID, fallback: ASTRA };
    expect(modelLimitFallback(build(FABLE_ID, "model", "nothing"), req, { ...DEFAULT_QUOTA_PARAMS, modelFallback: false }, now)).toBeNull();
  });
  it("with quota.model_limit_fallback false, a session limit still gives Astra", () => {
    const req = { tier: "strong" as const, harness: "claude" as const, model: FABLE_ID, fallback: ASTRA };
    expect(modelLimitFallback(build(FABLE_ID, "session", "nothing"), req, { ...DEFAULT_QUOTA_PARAMS, modelFallback: false }, now)).toBe(ASTRA);
  });
  it("gives null for a request whose model is not blocked", () => {
    const book = build(FABLE_ID, "model", "nothing");
    book.limits = {};
    expect(modelLimitFallback(book, { tier: "strong", harness: "claude", model: FABLE_ID, fallback: ASTRA }, DEFAULT_QUOTA_PARAMS, now)).toBeNull();
  });
  it("gives null for a standard-tier request", () => {
    expect(modelLimitFallback(build(FABLE_ID, "session", "nothing"), { tier: "standard", harness: "claude", model: FABLE_ID, fallback: SOL }, DEFAULT_QUOTA_PARAMS, now)).toBeNull();
  });
  it("gives null for a request on the pi harness", () => {
    const book = build(FABLE_ID, "session", "openai");
    expect(modelLimitFallback(book, { tier: "strong", harness: "pi", model: SOL }, DEFAULT_QUOTA_PARAMS, now)).toBeNull();
  });
});
