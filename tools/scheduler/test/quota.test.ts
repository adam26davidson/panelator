import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BACKOFF_MAX_MS, DEFAULT_QUOTA_PARAMS, blocking, noteRunStarted, observeRun, planLaunch, quotaSummary, readBook, releaseInFlight, waitAfterLimit } from "../src/quota/book.ts";
import { keyCovers, parseLimit, parseReset } from "../src/quota/parse.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";
import type { UsageRecord } from "../src/state/runs.ts";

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
    expect(book.capacity).toEqual([40, 40]);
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

  it("recovers from a too-small capacity: a window that closes above it raises it, and tiny samples are ignored (AC-8)", async () => {
    const paths = setup(); await ensureStateDirs(paths);
    // Two windows hit the limit after $3 each (the maintainer's own use took the rest).
    for (const [start, reset] of [["2026-10-28T12:00:00Z", "6pm"], ["2026-10-28T18:00:00Z", "12am"]]) {
      await observeRun(paths, usage({ stage: "fix", model: "claude-sonnet-5-5", cost_usd: 3, started_at: start }), ok, at(start));
      await observeRun(paths, usage({ outcome: "failed", cost_usd: 0, started_at: start }), limited(`You've hit your session limit · resets ${reset} (UTC)`), at(start));
    }
    expect((await readBook(paths)).capacity).toEqual([3, 3]);
    // Samples below two review estimates ($4) are ignored: the review runs.
    await observeRun(paths, usage({ cost_usd: 4, started_at: "2026-10-29T00:01:00Z" }), ok, at("2026-10-29T00:01:00Z"));
    expect(await planLaunch(paths, strong, DEFAULT_QUOTA_PARAMS, at("2026-10-29T00:02:00Z"))).toMatchObject({ kind: "run" });
    // That window spends $52 with no limit and closes; the next window's first run raises the samples to $52.
    for (let i = 0; i < 12; i++) await observeRun(paths, usage({ cost_usd: 4, started_at: "2026-10-29T01:00:00Z" }), ok, at("2026-10-29T01:00:00Z"));
    await observeRun(paths, usage({ cost_usd: 1, started_at: "2026-10-29T05:01:00Z" }), ok, at("2026-10-29T05:01:00Z"));
    // Spec 260 AC-3: the window replaces only the lowest sample.
    expect((await readBook(paths)).capacity).toEqual([52, 3]);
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
      await observeRun(paths, usage({ cost_usd: 45, started_at: start }), ok, at(start));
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
    // implement|sonnet median is 32.18 in flight: far over.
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

  it("raises a window's sample on a later session limit and lets a window closed without one replace only the lowest (spec 260 AC-3)", async () => {
    const paths = setup(); await ensureStateDirs(paths);
    const start = "2026-10-29T00:00:00Z";
    await observeRun(paths, usage({ cost_usd: 40, started_at: start }), ok, at(start));
    await observeRun(paths, usage({ outcome: "failed", cost_usd: 0, started_at: start }), SESS("5am"), at(start));
    expect((await readBook(paths)).capacity).toEqual([40]);
    await observeRun(paths, usage({ outcome: "failed", cost_usd: 4, started_at: start }), SESS("5am"), at(start));
    expect((await readBook(paths)).capacity).toEqual([44]);
    // Five samples and a window closed at 91.86 without a limit.
    const p2 = setup(); await ensureStateDirs(p2);
    const { writeFileSync: w } = await import("node:fs");
    w(p2.quota, JSON.stringify({ capacity: [45, 40, 42, 44, 41], capacity_rule: 2, window: { start, end: "2026-10-29T05:00:00Z", spent_usd: 91.86, sampled: false } }));
    await observeRun(p2, usage({ started_at: "2026-10-29T06:00:00Z" }), ok, at("2026-10-29T06:00:00Z"));
    expect((await readBook(p2)).capacity).toEqual([45, 91.86, 42, 44, 41]);
  });

  it("keeps the samples chronological so the next sample drops the oldest (spec 260 AC-3)", async () => {
    const paths = setup(); await ensureStateDirs(paths);
    const start = "2026-10-29T00:00:00Z";
    writeFileSync(paths.quota, JSON.stringify({ capacity: [45, 40, 41, 42, 44], capacity_rule: 2, window: { start, end: "2026-10-29T05:00:00Z", spent_usd: 46, sampled: false } }));
    await observeRun(paths, usage({ started_at: "2026-10-29T06:00:00Z" }), ok, at("2026-10-29T06:00:00Z"));
    expect((await readBook(paths)).capacity).toEqual([45, 46, 41, 42, 44]);
    await observeRun(paths, usage({ outcome: "failed", cost_usd: 0, started_at: "2026-10-29T06:01:00Z" }), SESS("11am"), at("2026-10-29T06:01:00Z"));
    expect((await readBook(paths)).capacity.slice(0, 4)).toEqual([46, 41, 42, 44]);
  });

  it("drops capacity samples of the old rule once (spec 260 AC-4)", async () => {
    const paths = setup(); await ensureStateDirs(paths);
    writeFileSync(paths.quota, JSON.stringify({ capacity: [91.86, 91.86, 91.86, 91.86, 91.86], limits: {}, costs: {} }));
    const lines: Record<string, unknown>[] = [];
    await planLaunch(paths, strong, DEFAULT_QUOTA_PARAMS, at("2026-10-29T06:00:00Z"), (r) => lines.push(r));
    expect(lines).toEqual([{ kind: "quota-capacity-reset", dropped: [91.86, 91.86, 91.86, 91.86, 91.86] }]);
    expect(await readBook(paths)).toMatchObject({ capacity: [], capacity_rule: 2 });
    await observeRun(paths, usage({ cost_usd: 30, started_at: "2026-10-29T06:00:00Z" }), ok, at("2026-10-29T06:00:00Z"));
    await observeRun(paths, usage({ outcome: "failed", cost_usd: 0, started_at: "2026-10-29T06:00:00Z" }), SESS("11am"), at("2026-10-29T06:00:00Z"), undefined, { log: (r) => lines.push(r) });
    expect((await readBook(paths)).capacity).toEqual([30]);
    expect(lines).toHaveLength(1);
  });

  it("writes the capacity reset to the service log when the caller has no log (spec 260 AC-4)", async () => {
    const paths = setup(); await ensureStateDirs(paths);
    writeFileSync(paths.quota, JSON.stringify({ capacity: [91.86, 91.86], limits: {}, costs: {} }));
    await noteRunStarted(paths, { what: "issue:1", stage: "review", model: "claude-fable-5-2", started_at: "2026-10-29T06:00:00Z" });
    const lines = readFileSync(paths.serviceLog, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ kind: "quota-capacity-reset", dropped: [91.86, 91.86] });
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
