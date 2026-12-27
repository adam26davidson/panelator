import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { observeRun, readBook, quotaParams } from "../src/quota/book.ts";
import { readAgentState, writeAgentState } from "../src/standing/state.ts";
import { standingOutlook } from "../src/standing/run.ts";
import { standingWorld, CHATGPT_LIMITED } from "./helpers/e2e-routes.ts";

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

// Spec 534 AC-4, AC-5: the incident's shape through tick, with the book written by the real launch and observeRun.
describe("the incident's shape ends when the book allows (spec 534 AC-4, AC-5)", () => {
  const NAMES = ["agent-a", "agent-b", "agent-c"];
  async function agents(results: Record<string, unknown[]>, patch: Record<string, unknown> = {}) {
    const w = await standingWorld({ ...results });
    await w.parameters.setParameter("slots", 3, "test");
    const base = await readAgentState(w.paths, "operator");
    for (const name of Object.keys(w.registry)) if (!(name in results)) await writeAgentState(w.paths, name, { ...(await readAgentState(w.paths, name))!, paused: true, paused_by: "maintainer" });
    for (const name of Object.keys(results)) {
      w.registry[name] = { ...w.registry.operator!, name, ...patch } as never;
      await writeAgentState(w.paths, name, { ...base!, paused: false, next_run: T0.toISOString() } as never);
    }
    return w;
  }
  const state = async (w: World, name: string) => (await readAgentState(w.paths, name))!;
  const models = (w: World) => w.adapter.runs.map((r) => `${r.stage}:${r.model}`).sort();

  it("three Claude agents wait to the reset, stay an hour, and all start after an ok Claude run", async () => {
    const w = await agents(Object.fromEntries(NAMES.map((n) => [n, [{ summary: "after" }]])));
    await weekly(w);
    await w.scheduler.tick(); await idle(w);
    expect(w.adapter.ran).toEqual([]);
    for (const n of NAMES) expect(await state(w, n)).toMatchObject({ postponed_until: WEEKLY_RESET, limit_wait: true });
    w.setNow(at(60)); await w.scheduler.tick(); await idle(w);
    expect(w.adapter.ran).toEqual([]); expect(wakes(w)).toEqual([]);
    await claudeOk(w, at(61));
    w.setNow(at(62)); await w.scheduler.tick(); await idle(w);
    expect(wakes(w).map((r) => [r.agent, r.because]).sort()).toEqual(NAMES.map((n) => [n, "run"]));
    expect(w.adapter.ran.sort()).toEqual(NAMES);
  }, 60_000);

  it("an agent whose fallback run a fifteen-minute pi:openai backoff cut waits for that backoff, not the Claude week", async () => {
    const w = await agents({ "agent-a": [CHATGPT_LIMITED, { summary: "on sol" }] }, { fallback: "openai/gpt-6.1-sol" });
    w.deps.adapterFor = (h) => ({ ...w.adapter, quotaHarness: h }) as never;
    await weekly(w);
    await w.scheduler.tick(); await idle(w);
    expect(models(w)).toEqual(["agent-a:openai/gpt-6.1-sol"]);
    const cut = await state(w, "agent-a");
    expect(cut.limit_wait).toBe(true);
    const backoffEnd = at(15).getTime();
    w.setNow(at(14)); await w.scheduler.tick(); await idle(w);
    expect(w.adapter.runs).toHaveLength(1);
    w.setNow(at(16)); await w.scheduler.tick(); await idle(w);
    expect(Date.parse((wakes(w).at(-1) as { until: string }).until)).toBeLessThanOrEqual(at(16).getTime());
    expect(Date.parse((wakes(w)[0] as { was: string }).was)).toBeGreaterThan(backoffEnd);
    expect(models(w)).toEqual(["agent-a:openai/gpt-6.1-sol", "agent-a:openai/gpt-6.1-sol"]);
  }, 60_000);

  it("a plan deferral carries no mark and keeps its time when the Claude limits go", async () => {
    const END = "2026-10-01T05:00:00.000Z";
    const w = await agents({ "agent-a": [{ summary: "x" }] });
    writeFileSync(w.paths.quota, JSON.stringify({ capacity: [{ kind: "hit", window_start: "2026-09-30T00:00:00.000Z", window_end: "2026-09-30T05:00:00.000Z", observed_at: "2026-09-30T04:00:00.000Z", spent_usd: 22, model_spend_usd: { [w.registry["agent-a"]!.model]: 22 }, run_id: "fixture-hit" }], capacity_rule: 3, seeded: true, limits: {}, backoff: {}, costs: { [`agent-a|${w.registry["agent-a"]!.model}`]: [6] }, in_flight: {}, window: { start: "2026-10-01T00:00:00.000Z", end: END, spent_usd: 17.5, sampled: false, model_spend_usd: { [w.registry["agent-a"]!.model]: 17.5 } } }));
    w.setNow(new Date("2026-10-01T02:00:00Z"));
    await w.scheduler.tick(); await idle(w);
    expect(w.adapter.ran).toEqual([]);
    const st = await state(w, "agent-a");
    expect(st.postponed_until).toBe(END); expect(st.limit_wait).toBeUndefined();
    await claudeOk(w, new Date("2026-10-01T02:10:00Z"));
    w.setNow(new Date("2026-10-01T02:20:00Z")); await w.scheduler.tick(); await idle(w);
    expect(wakes(w)).toEqual([]); expect(w.adapter.ran).toEqual([]);
    expect((await state(w, "agent-a")).postponed_until).toBe(END);
  }, 60_000);

  it("a woken agent the launch postpones again is not woken on the next tick with the book unchanged (AC-5)", async () => {
    const w = await agents({ "agent-a": [{ summary: "x" }] });
    await weekly(w);
    await w.scheduler.tick(); await idle(w);
    // The book changes: the reset moves nearer, then a different, longer limit stands in the way of the woken launch.
    await due(w, {});
    const st0 = await state(w, "agent-a");
    await writeAgentState(w.paths, "agent-a", { ...st0, postponed_until: "2026-10-20T00:00:00.000Z", limit_wait: true });
    w.setNow(at(30)); await w.scheduler.tick(); await idle(w);
    const first = wakes(w).length;
    expect(first).toBe(1);
    const after = await state(w, "agent-a");
    expect(after.postponed_until).toBe(WEEKLY_RESET);
    for (let i = 1; i <= 3; i++) { w.setNow(at(30 + i * 30)); await w.scheduler.tick(); await idle(w); }
    expect(wakes(w)).toHaveLength(1);
    expect(w.adapter.ran).toEqual([]);
    expect(await state(w, "agent-a")).toMatchObject({ postponed_until: WEEKLY_RESET, limit_wait: true });
  }, 60_000);
  it("a woken agent the launch defers by the plan is left alone on the ticks after (AC-5)", async () => {
    const END = "2026-10-01T05:00:00.000Z";
    const w = await agents({ "agent-a": [{ summary: "x" }] });
    const m = w.registry["agent-a"]!.model;
    writeFileSync(w.paths.quota, JSON.stringify({ capacity: [{ kind: "hit", window_start: "2026-09-30T00:00:00.000Z", window_end: "2026-09-30T05:00:00.000Z", observed_at: "2026-09-30T04:00:00.000Z", spent_usd: 22, model_spend_usd: { [m]: 22 }, run_id: "fixture-hit" }], capacity_rule: 3, seeded: true, limits: {}, backoff: {}, costs: { [`agent-a|${m}`]: [6] }, in_flight: {}, window: { start: "2026-10-01T00:00:00.000Z", end: END, spent_usd: 17.5, sampled: false, model_spend_usd: { [m]: 17.5 } } }));
    await writeAgentState(w.paths, "agent-a", { ...(await state(w, "agent-a")), postponed_until: "2026-10-03T00:00:00.000Z", limit_wait: true });
    w.setNow(new Date("2026-10-01T02:00:00Z")); await w.scheduler.tick(); await idle(w);
    expect(wakes(w)).toEqual([expect.objectContaining({ agent: "agent-a", because: "plan" })]);
    expect(await state(w, "agent-a")).toMatchObject({ postponed_until: END });
    expect((await state(w, "agent-a")).limit_wait).toBeUndefined();
    for (let i = 1; i <= 3; i++) { w.setNow(new Date(Date.parse("2026-10-01T02:00:00Z") + i * 600_000)); await w.scheduler.tick(); await idle(w); }
    expect(wakes(w)).toHaveLength(1); expect(w.adapter.ran).toEqual([]);
  }, 60_000);
});
