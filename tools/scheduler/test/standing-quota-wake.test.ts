import { readFileSync, existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { observeRun, readBook, quotaParams } from "../src/quota/book.ts";
import { readAgentState, writeAgentState } from "../src/standing/state.ts";
import { standingOutlook } from "../src/standing/run.ts";
import { standingWorld } from "./helpers/e2e-routes.ts";

// Spec 534: a standing agent waiting on a limit follows the quota book on every tick.
type World = Awaited<ReturnType<typeof standingWorld>>;
const T0 = new Date("2026-10-01T00:00:00Z");
const WEEKLY = "You've hit your weekly limit · resets Oct 15, 9am (UTC)";
const WEEKLY_RESET = "2026-10-08T00:00:00.000Z";
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
let n = 0;
const usage = (over: Record<string, unknown> = {}) => ({
  run_id: `q${n++}`, issue: 7, stage: "review", attempt: 1, outcome: "failed" as const, harness: "claude" as const, model: "claude-fable-5-2", cost_usd: 0, input_tokens: 0,
  output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, tool_calls: 0, wall_seconds: 1, started_at: T0.toISOString(), ended_at: T0.toISOString(), events_path: "", ...over,
});
const weekly = (w: World, now = T0) => observeRun(w.paths, usage(), { outcome: "failed", reason: WEEKLY, apiErrorStatus: 429, finalText: null }, now);
const claudeOk = (w: World, now: Date) => observeRun(w.paths, usage({ outcome: "ok" }), { outcome: "ok", reason: null, apiErrorStatus: null, finalText: null }, now);
const wakes = (w: World) => (existsSync(w.paths.serviceLog) ? readFileSync(w.paths.serviceLog, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []).filter((r) => r.kind === "quota-wake");
async function idle(w: World) { for (let i = 0; i < 1000 && w.scheduler.active; i++) await new Promise((r) => setTimeout(r, 25)); expect(w.scheduler.active).toBe(0); }
async function due(w: World, over: Record<string, unknown> = {}) {
  const s = (await readAgentState(w.paths, "operator"))!;
  await writeAgentState(w.paths, "operator", { ...s, next_run: T0.toISOString(), ...over });
}

describe("a standing limit wait follows the book (spec 534 AC-1, AC-3, AC-4)", () => {
  it("marks a blocked launch, keeps it an hour, wakes on the tick after an ok run deletes the limit", async () => {
    const w = await standingWorld({ operator: [{ summary: "after" }] });
    await weekly(w);
    await due(w);
    await w.scheduler.tick(); await idle(w);
    expect(w.adapter.ran).toEqual([]);
    expect(await readAgentState(w.paths, "operator")).toMatchObject({ postponed_until: WEEKLY_RESET, limit_wait: true });
    w.setNow(at(60)); await w.scheduler.tick(); await idle(w);
    expect(w.adapter.ran).toEqual([]); expect(wakes(w)).toEqual([]);
    await claudeOk(w, at(61));
    w.setNow(at(62)); await w.scheduler.tick(); await idle(w);
    expect(wakes(w)).toEqual([expect.objectContaining({ agent: "operator", was: WEEKLY_RESET, until: at(62).toISOString(), because: "run" })]);
    expect(w.adapter.ran).toEqual(["operator"]);
    const st = (await readAgentState(w.paths, "operator"))!;
    expect(st.limit_wait).toBeUndefined(); expect(st.postponed_until).toBeUndefined();
  }, 30_000);

  it("leaves an unmarked postponement its time when the limit goes", async () => {
    const w = await standingWorld({ operator: [{ summary: "x" }] });
    await due(w, { postponed_until: WEEKLY_RESET });
    w.setNow(at(60)); await w.scheduler.tick(); await idle(w);
    expect(w.adapter.ran).toEqual([]); expect(wakes(w)).toEqual([]);
    expect((await readAgentState(w.paths, "operator"))?.postponed_until).toBe(WEEKLY_RESET);
  }, 30_000);

  it("does not wake a paused agent", async () => {
    const w = await standingWorld({ operator: [{ summary: "x" }] });
    await due(w, { postponed_until: WEEKLY_RESET, limit_wait: true, paused: true, paused_by: "maintainer" });
    w.setNow(at(60)); await w.scheduler.tick(); await idle(w);
    expect(wakes(w)).toEqual([]);
    expect((await readAgentState(w.paths, "operator"))?.postponed_until).toBe(WEEKLY_RESET);
  }, 30_000);

  it("moves the time to an earlier reset, never to a later one", async () => {
    const w = await standingWorld({ operator: [{ summary: "x" }] });
    await weekly(w);
    await due(w, { postponed_until: "2026-10-12T00:00:00.000Z", limit_wait: true });
    w.setNow(at(60)); await w.scheduler.tick(); await idle(w);
    expect(wakes(w)).toEqual([expect.objectContaining({ was: "2026-10-12T00:00:00.000Z", until: WEEKLY_RESET, because: "earlier-reset" })]);
    expect((await readAgentState(w.paths, "operator"))?.postponed_until).toBe(WEEKLY_RESET);
    await due(w, { postponed_until: "2026-10-05T00:00:00.000Z", limit_wait: true });
    w.setNow(at(120)); await w.scheduler.tick(); await idle(w);
    expect(wakes(w)).toHaveLength(1);
    expect((await readAgentState(w.paths, "operator"))?.postponed_until).toBe("2026-10-05T00:00:00.000Z");
  }, 30_000);

  it("reads no book and writes no log line when no agent is a limit wait", async () => {
    const w = await standingWorld({ operator: [{ summary: "x" }] });
    w.setNow(at(60)); await w.scheduler.tick(); await idle(w);
    expect(wakes(w)).toEqual([]);
  }, 30_000);
});

describe("the outlook is made without effects (spec 534 AC-2)", () => {
  it("leaves the book file and the service log as they were", async () => {
    const w = await standingWorld({});
    await weekly(w);
    const def = w.registry.operator!;
    const before = readFileSync(w.paths.quota, "utf8");
    const book = await readBook(w.paths);
    const params = await quotaParams(w.parameters);
    const out = standingOutlook(def, book, params, at(5));
    expect(out).toEqual({ kind: "wait", until: WEEKLY_RESET, plan: false });
    expect(readFileSync(w.paths.quota, "utf8")).toBe(before);
    await claudeOk(w, at(6));
    expect(standingOutlook(def, await readBook(w.paths), params, at(7))).toEqual({ kind: "run" });
  }, 30_000);
});
