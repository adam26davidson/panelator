import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ActionLog } from "../src/actions/log.ts";
import { loadConfig } from "../src/config.ts";
import { ANSWERED_QUESTIONS_KEPT, buildConsoleState, fitSnapshot, SNAPSHOT_MAX_BYTES } from "../src/console/state.ts";
import { ParameterStore } from "../src/parameters/store.ts";
import { validate } from "../src/schema/validate.ts";
import { awsTick } from "../src/aws/cost.ts";
import { reserveSpend } from "../src/aws/ledger.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";
import { writeBlocked as writeBlockedRecord } from "../src/state/blocked.ts";
import { initialChainState as blockedChainState } from "../src/chain/machine.ts";
import { DatabaseSync } from "node:sqlite";
import { runConsoleEvidence } from "../../hil/src/console-evidence.ts";
import { baseRecord, NOW as HW_NOW } from "../../hardware-check/test/fixtures/records.ts";

// Wraps the real opener so a test can count the index opens of one snapshot build.
vi.mock("../src/events/index.ts", async (orig) => {
  const real = await orig<typeof import("../src/events/index.ts")>();
  return { ...real, openIndex: vi.fn(real.openIndex) };
});

export async function consoleCtx() {
  const dir = mkdtempSync(join(tmpdir(), "console-"));
  const cfgPath = join(dir, "s.yaml");
  writeFileSync(cfgPath, `repo: a/b\nmaintainer: me\napp: {bot_login: bot}\nstate_dir: ${dir}/state\n`);
  const cfg = loadConfig(cfgPath);
  const paths = statePaths(cfg.state_dir);
  await ensureStateDirs(paths);
  const parameters = new ParameterStore(paths, {
    aws_cap_usd: { name: "aws_cap_usd", type: "number", default: 0, min: 0, max: 100, mode: "locked", description: "The monthly AWS cap" },
    batch: { name: "batch", type: "number", default: 3, min: 1, max: 9, mode: "auto", description: "Batch size for tests" },
  });
  await parameters.initialize();
  const log = new ActionLog(paths.actionsLog, paths);
  const base = { cfg, paths, parameters, log, registry: {}, metrics: {}, now: () => new Date("2026-11-22T10:00:00Z") };
  return { dir, cfg, paths, parameters, log, base };
}

describe("buildConsoleState (spec 051 AC-2)", () => {
  it("is valid with every optional source missing", async () => {
    const { base } = await consoleCtx();
    const s = await buildConsoleState(base);
    expect(validate("console-state", s)).toEqual({ ok: true });
    expect(s).toMatchObject({ questions: [], current: [], up_next: [], metrics: null, actions: [], changes: [], tick_s: 45 });
    expect(s.tiles.aws).toEqual({ actual_usd: null, forecast_usd: null, cap_usd: 0 });
    expect(s.next_tick_at).toBe("2026-11-22T10:00:45.000Z");
    expect(s.parameters.map((p) => p.name).sort()).toEqual(["aws_cap_usd", "batch"]);
  });
  it("folds the questions log to one entry per comment, newest event deciding", async () => {
    const { base, paths } = await consoleCtx();
    const q = { kind: "product", question: "Which?", options: [{ label: "A", cost: "c" }], recommendation: "A" };
    const lines = [
      { issue: 5, at: "2026-11-20T00:00:00Z", event: "asked", asking_stage: "plan", question_comment_id: 11, question: q },
      { issue: 5, at: "2026-11-21T00:00:00Z", event: "reminded", asking_stage: "plan", question_comment_id: 11 },
      { issue: 6, at: "2026-11-20T01:00:00Z", event: "asked", asking_stage: "plan", question_comment_id: 12, question: q },
      { issue: 6, at: "2026-11-21T01:00:00Z", event: "answered", asking_stage: "plan", question_comment_id: 12, reply_comment_id: 99, answer: "A" },
    ];
    writeFileSync(paths.questionsLog, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
    const s = await buildConsoleState({ ...base, telegramUsername: () => "panel_bot" });
    expect(validate("console-state", s)).toEqual({ ok: true });
    expect(s.questions.map((x) => [x.question_comment_id, x.status])).toEqual([[11, "reminded"], [12, "answered"]]);
    expect(s.questions[1]).toMatchObject({ decision_url: "https://github.com/a/b/issues/6#issuecomment-99", question_url: "https://github.com/a/b/issues/6#issuecomment-12", telegram_url: "https://t.me/panel_bot", text: "Which?", options: [{ label: "A", cost: "c", recommended: true }] });
    expect(s.questions[0]).toMatchObject({ reminded_at: "2026-11-21T00:00:00Z" });
  });
  it("carries the last 50 changes and the cost record", async () => {
    const { base, paths } = await consoleCtx();
    mkdirSync(join(paths.root, "aws"), { recursive: true });
    const rows = Array.from({ length: 60 }, (_, i) => ({ id: i + 1, at: "2026-11-22T00:00:00Z", by: "me", kind: "pause_agent", args: { name: "x" }, status: "applied" }));
    writeFileSync(paths.consoleChanges, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
    const s = await buildConsoleState(base);
    expect(s.changes).toHaveLength(50);
    expect(s.changes[0].id).toBe(11);
    expect(validate("console-state", s)).toEqual({ ok: true });
  });
});

const qline = (id: number, event: string, at: string, text = "Which?") => ({ issue: id, at, event, asking_stage: "plan", question_comment_id: id, ...(event === "asked" ? { question: { kind: "product", question: text, options: [{ label: "A", cost: "c" }], recommendation: "A" } } : {}), ...(event === "answered" ? { reply_comment_id: id + 1000, answer: "A" } : {}) });
const day = (n: number) => new Date(Date.UTC(2026, 0, 1) + n * 3_600_000).toISOString();
const sizeOf = (v: unknown) => Buffer.byteLength(JSON.stringify(v), "utf8");

describe("answered questions bounded by count (spec 219 AC-1)", () => {
  it("keeps every unanswered question and the 50 answered last, in log order", async () => {
    const { base, paths } = await consoleCtx();
    const lines: unknown[] = [];
    // 60 answered, asked in id order but answered in reverse id order, so the 10 answered earliest are ids 51..60.
    for (let i = 1; i <= 60; i++) lines.push(qline(i, "asked", day(i)));
    for (let i = 1; i <= 3; i++) lines.push(qline(100 + i, "asked", day(100 + i)));
    for (let i = 60; i >= 1; i--) lines.push(qline(i, "answered", day(300 - i)));
    writeFileSync(paths.questionsLog, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
    const s = await buildConsoleState(base);
    expect(ANSWERED_QUESTIONS_KEPT).toBe(50);
    expect(s.questions).toHaveLength(53);
    expect(s.questions.map((q) => q.question_comment_id)).toEqual([...Array.from({ length: 50 }, (_, i) => i + 1), 101, 102, 103]);
    expect(s.questions.filter((q) => q.status === "open")).toHaveLength(3);
    expect(s.trimmed).toBeUndefined();
    expect(validate("console-state", s)).toEqual({ ok: true });
  });
  it("with 50 answered questions or fewer, carries them all", async () => {
    const { base, paths } = await consoleCtx();
    const lines: unknown[] = [];
    for (let i = 1; i <= 50; i++) lines.push(qline(i, "asked", day(i)), qline(i, "answered", day(200 + i)));
    lines.push(qline(77, "asked", day(77)));
    writeFileSync(paths.questionsLog, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
    const s = await buildConsoleState(base);
    expect(s.questions.map((q) => q.question_comment_id)).toEqual([...Array.from({ length: 50 }, (_, i) => i + 1), 77]);
  });
});

describe("fitSnapshot (spec 219 AC-2)", () => {
  const q = (id: number, status: "open" | "answered", answered_at?: string, pad = 0) => ({ question_comment_id: id, status, text: "x".repeat(pad), ...(answered_at ? { answered_at } : {}) });
  const snap = (o: Partial<{ questions: ReturnType<typeof q>[]; actions: Record<string, unknown>[]; changes: Record<string, unknown>[]; metrics: Record<string, unknown> | null }> = {}) => ({
    generated_at: "t", agents: [{ name: "a" }], parameters: [{ name: "p" }], current: [{ issue: 1 }], up_next: [], tiles: { x: 1 },
    questions: [], actions: [], changes: [], metrics: { m: "y".repeat(100) }, ...o,
  });
  it("returns a snapshot within the bound unchanged, with no trimmed", () => {
    const s = snap({ questions: [q(1, "answered", day(1), 50)], actions: [{ id: 1 }] });
    const r = fitSnapshot(s, sizeOf(s));
    expect(r).toEqual(s);
    expect("trimmed" in r).toBe(false);
    expect(fitSnapshot(s)).toEqual(s);
  });
  it("removes the answered questions answered earliest when they alone make up the excess", () => {
    const questions = [q(1, "answered", day(5), 100), q(2, "open", undefined, 100), q(3, "answered", day(1), 100), q(4, "answered", day(9), 100), q(5, "answered", day(3), 100)];
    const s = snap({ questions, actions: [{ id: 1 }], changes: [{ id: 2 }] });
    const max = sizeOf(s) - 150; // more than one question's worth, less than two
    const r = fitSnapshot(s, max);
    expect(sizeOf(r)).toBeLessThanOrEqual(max);
    expect(r.questions.map((x) => x.question_comment_id)).toEqual([1, 2, 4]);
    expect(r.trimmed).toEqual({ questions: 2, actions: 0, changes: 0, metrics: false });
    expect(r.actions).toEqual(s.actions); expect(r.changes).toEqual(s.changes); expect(r.metrics).toEqual(s.metrics);
    expect(r.agents).toEqual(s.agents); expect(r.current).toEqual(s.current); expect(r.parameters).toEqual(s.parameters);
  });
  it("removes the fewest entries: one byte over drops one answered question", () => {
    const s = snap({ questions: [q(1, "answered", day(2), 100), q(2, "answered", day(1), 100)] });
    const max = sizeOf({ ...s, questions: [s.questions[0]], trimmed: { questions: 1, actions: 0, changes: 0, metrics: false } });
    expect(max).toBeLessThan(sizeOf(s));
    const r = fitSnapshot(s, max);
    expect(r.trimmed?.questions).toBe(1);
    expect(r.questions.map((x) => x.question_comment_id)).toEqual([1]);
  });
  it("then removes actions from the front, keeping the newest", () => {
    const actions = Array.from({ length: 40 }, (_, i) => ({ id: i, why: "w".repeat(50) }));
    const s = snap({ questions: [q(1, "answered", day(1), 100), q(2, "open", undefined, 10)], actions, changes: [{ id: 9 }] });
    const max = sizeOf(s) - 1000;
    const r = fitSnapshot(s, max);
    expect(sizeOf(r)).toBeLessThanOrEqual(max);
    expect(r.questions.map((x) => x.question_comment_id)).toEqual([2]);
    expect(r.trimmed?.questions).toBe(1);
    const n = r.trimmed?.actions ?? 0;
    expect(n).toBeGreaterThan(0);
    expect(r.actions).toEqual(actions.slice(n));
    expect(r.actions.at(-1)).toEqual(actions.at(-1));
    expect(r.trimmed).toMatchObject({ changes: 0, metrics: false });
    expect(r.changes).toEqual(s.changes);
    // the fewest: one action fewer removed would not fit
    expect(sizeOf({ ...r, actions: actions.slice(n - 1), trimmed: { ...r.trimmed, actions: n - 1 } })).toBeGreaterThan(max);
  });
  it("then changes from the front, then drops metrics", () => {
    const changes = Array.from({ length: 10 }, (_, i) => ({ id: i, args: "a".repeat(30) }));
    const s = snap({ actions: [{ id: 1 }], changes });
    const max = sizeOf({ ...s, actions: [], changes: changes.slice(5), trimmed: { questions: 0, actions: 1, changes: 5, metrics: false } });
    const r = fitSnapshot(s, max);
    expect(r.trimmed).toEqual({ questions: 0, actions: 1, changes: 5, metrics: false });
    expect(r.changes).toEqual(changes.slice(5));
    expect(r.metrics).toEqual(s.metrics);
    const r2 = fitSnapshot(s, sizeOf({ ...s, actions: [], changes: [], metrics: null, trimmed: { questions: 0, actions: 1, changes: 10, metrics: true } }));
    expect(r2.trimmed).toEqual({ questions: 0, actions: 1, changes: 10, metrics: true });
    expect(r2.metrics).toBeNull();
  });
  it("when unanswered questions alone exceed the bound, cuts all it may and keeps them all", () => {
    const open = Array.from({ length: 5 }, (_, i) => q(i + 1, "open", undefined, 200));
    const s = snap({ questions: [...open, q(9, "answered", day(1), 10)], actions: [{ id: 1 }], changes: [{ id: 2 }] });
    const r = fitSnapshot(s, 500);
    expect(r.questions).toEqual(open);
    expect(r.actions).toEqual([]); expect(r.changes).toEqual([]); expect(r.metrics).toBeNull();
    expect(r.trimmed).toEqual({ questions: 1, actions: 1, changes: 1, metrics: true });
    expect(sizeOf(r)).toBeGreaterThan(500);
  });
  it("buildConsoleState cuts a state directory whose logs exceed 300000 bytes, and the result is valid", async () => {
    const { base, paths } = await consoleCtx();
    const lines: unknown[] = [];
    for (let i = 1; i <= 50; i++) lines.push(qline(i, "asked", day(i), "q".repeat(5000)), qline(i, "answered", day(100 + i)));
    lines.push(qline(500, "asked", day(500), "open one"));
    writeFileSync(paths.questionsLog, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
    const acts = Array.from({ length: 200 }, (_, i) => ({ id: `a${i}`, at: day(i), agent: "x", run_id: "r", kind: "pause_agent", args: { name: "x" }, why: "w".repeat(1000), status: "applied", undo: null }));
    writeFileSync(paths.actionsLog, acts.map((l) => JSON.stringify(l)).join("\n") + "\n");
    expect(SNAPSHOT_MAX_BYTES).toBe(300000);
    const s = await buildConsoleState(base);
    expect(sizeOf(s)).toBeLessThanOrEqual(300000);
    expect(s.trimmed).toBeDefined();
    expect(s.trimmed?.questions).toBeGreaterThan(0);
    expect(s.questions.some((x) => x.question_comment_id === 500)).toBe(true);
    expect(validate("console-state", s)).toEqual({ ok: true });
  });
});

import { readFileSync } from "node:fs";
import { KINDS, type ActionContext } from "../src/actions/index.ts";
import { loadParameterDefinitions } from "../src/parameters/definitions.ts";
import { applyChange, cursor } from "../src/console/apply.ts";
import { readAgentState, writeAgentState } from "../src/standing/state.ts";

async function applyCtx() {
  const c = await consoleCtx();
  const parameters = new ParameterStore(c.paths, loadParameterDefinitions("agents/parameters.yaml", { slots: 1 }, {}));
  await parameters.initialize();
  const ctx: ActionContext = {
    paths: c.paths, parameters, log: c.log, levels: Object.fromEntries(Object.keys(KINDS).map((k) => [k, 1])), now: () => new Date("2026-11-22T10:00:00Z"),
    gh: { rerunWorkflowRun: async () => {}, cancelWorkflowRun: async () => {} },
  };
  await writeAgentState(c.paths, "audit", { last_run: null, next_run: null, pending_events: [], paused: false, paused_by: null, failures: 0 });
  const change = (id: number, kind: string, args: Record<string, unknown>) => ({ id, at: "2026-11-22T09:59:00Z", by: "me", kind, args });
  return { ...c, ctx, parameters, change };
}

describe("applyChange (spec 051 AC-4)", () => {
  it("applies set_parameter as the maintainer with run_id console:<id>, and the same id once", async () => {
    const { ctx, change, log, paths } = await applyCtx();
    const r = await applyChange(ctx, change(1, "set_parameter", { name: "system_work_share", value: 0.5 }));
    expect(r.change.status).toBe("applied");
    expect((await ctx.parameters.read("system_work_share")).value).toBe(0.5);
    const rows = await log.list();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ agent: "maintainer", run_id: "console:1", kind: "set_parameter" });
    expect(r.change.action_id).toBe(rows[0].id);
    const again = await applyChange(ctx, change(1, "set_parameter", { name: "system_work_share", value: 0.9 }));
    expect(again.fresh).toBe(false);
    expect(again.change).toEqual(r.change);
    expect(await log.list()).toHaveLength(1);
    expect((await ctx.parameters.read("system_work_share")).value).toBe(0.5);
    expect(await cursor(ctx)).toBe(1);
    expect(readFileSync(paths.consoleChanges, "utf8").trim().split("\n")).toHaveLength(1);
  });
  it("applies a locked parameter change, since the maintainer may", async () => {
    const { ctx, change } = await applyCtx();
    expect((await applyChange(ctx, change(2, "set_parameter", { name: "aws_cap_usd", value: 5 }))).change.status).toBe("applied");
  });
  it("pauses, resumes and undoes", async () => {
    const { ctx, change, paths, log } = await applyCtx();
    const p = await applyChange(ctx, change(3, "pause_agent", { name: "audit" }));
    expect(p.change.status).toBe("applied");
    expect((await readAgentState(paths, "audit"))?.paused).toBe(true);
    const u = await applyChange(ctx, change(4, "undo", { action_id: p.change.action_id }));
    expect(u.change.status).toBe("applied");
    expect((await readAgentState(paths, "audit"))?.paused).toBe(false);
    expect((await log.list()).find((r) => r.id === u.change.action_id)?.run_id).toBe("console:4");
    expect((await applyChange(ctx, change(5, "pause_agent", { name: "audit" }))).change.status).toBe("applied");
    expect((await applyChange(ctx, change(6, "resume_agent", { name: "audit" }))).change.status).toBe("applied");
    expect((await readAgentState(paths, "audit"))?.paused).toBe(false);
  });
  it("records a mode change in the parameter history and not in the action log", async () => {
    const { ctx, change, paths, log } = await applyCtx();
    const r = await applyChange(ctx, change(7, "set_parameter_mode", { name: "system_work_share", mode: "locked" }));
    expect(r.change.status).toBe("applied");
    expect(readFileSync(paths.parametersHistory, "utf8")).toContain('"field":"mode"');
    expect(await log.list()).toHaveLength(0);
  });
  it("refuses unknown kinds, malformed args, unknown names and bad values, applying nothing", async () => {
    const { ctx, change, log } = await applyCtx();
    for (const [i, c] of [["run_agent", { name: "audit" }], ["set_parameter", { name: "system_work_share" }], ["set_parameter", { name: "nope", value: 1 }], ["set_parameter", { name: "system_work_share", value: 99 }], ["undo", { action_id: "missing" }], ["set_parameter_mode", { name: "nope", mode: "locked" }], ["set_parameter_mode", { name: "system_work_share", mode: "x" }]].entries()) {
      const r = await applyChange(ctx, change(20 + i, c[0] as string, c[1] as Record<string, unknown>));
      expect(r.change.status, String(c[0])).toBe("refused");
      expect(r.change.reason).toBeTruthy();
    }
    expect((await ctx.parameters.read("system_work_share")).value).toBe(0.75);
    expect((await log.list()).every((r) => r.status !== "applied")).toBe(true);
  });
});

import { ConsolePusher } from "../src/console/push.ts";
import { ConsolePoller } from "../src/console/poll.ts";
import { handle } from "../../../console/api/handlers.ts";
import { MemoryTable } from "../../../console/api/table.ts";

const ccfg = { url: "https://c.example", credentials_path: "/none", github_client_id: "id", push_min_s: 30, long_poll_s: 25 };
const SECRET = "sekrit-key-123";

function fakeNet() {
  const calls: { url: string; method: string; body?: string; auth?: string }[] = [];
  let failPut = false;
  let answer: { status: number; body: string } | null = null;
  const queue: unknown[][] = [];
  const fetch = async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    calls.push({ url, method, body: init?.body as string | undefined, auth: (init?.headers as Record<string, string> | undefined)?.authorization });
    if (method === "PUT" && answer) return new Response(answer.body, { status: answer.status });
    if (method === "PUT" && failPut) return new Response("no", { status: 500 });
    if (url.includes("/changes?")) return new Response(JSON.stringify({ changes: queue.shift() ?? [] }));
    return new Response("{}");
  };
  return { calls, fetch, queue, fail: (v: boolean) => { failPut = v; }, answer: (a: { status: number; body: string } | null) => { answer = a; } };
}

describe("push (spec 051 AC-3)", () => {
  it("pushes on the first tick, not again inside push_min_s without change, again on change or after push_min_s", async () => {
    const net = fakeNet();
    let t = 1_000_000, n = 0;
    const logs: Record<string, unknown>[] = [];
    const p = new ConsolePusher({ cfg: ccfg, fetch: net.fetch, readKey: async () => SECRET, now: () => new Date(t), log: (r) => logs.push(r), build: async () => ({ generated_at: String(t), v: 1 + (n > 0 ? 1 : 0) }) });
    const puts = () => net.calls.filter((c) => c.method === "PUT").length;
    await p.tick(); expect(puts()).toBe(1);
    t += 10_000; await p.tick(); expect(puts()).toBe(1);
    n = 1; t += 1000; await p.tick(); expect(puts()).toBe(2);
    t += 31_000; await p.tick(); expect(puts()).toBe(3);
    expect(net.calls[0].auth).toBe(`Bearer ${SECRET}`);
    expect(JSON.stringify(logs)).not.toContain(SECRET);
  });
  it("logs a failed push once per change of outcome and retries at the next tick", async () => {
    const net = fakeNet();
    let t = 0;
    const logs: Record<string, unknown>[] = [];
    const p = new ConsolePusher({ cfg: ccfg, fetch: net.fetch, readKey: async () => SECRET, now: () => new Date(t), log: (r) => logs.push(r), build: async () => ({ generated_at: "x" }) });
    net.fail(true);
    await p.tick(); t += 1000; await p.tick(); await p.tick();
    expect(logs.filter((l) => l.status === "push-failed")).toHaveLength(1);
    expect(net.calls.filter((c) => c.method === "PUT")).toHaveLength(3);
    net.fail(false); t += 1000; await p.tick();
    expect(logs.at(-1)).toMatchObject({ status: "push-recovered" });
  });
  it("debounces event pushes to one per push_min_s", async () => {
    const net = fakeNet();
    let t = 100_000;
    const timers: (() => void)[] = [];
    const p = new ConsolePusher({ cfg: ccfg, fetch: net.fetch, readKey: async () => SECRET, now: () => new Date(t), log: () => {}, build: async () => ({ generated_at: "x" }), setTimer: (f) => { timers.push(f); return 1; } });
    await p.tick();
    p.notify(); p.notify(); p.notify();
    expect(timers).toHaveLength(1);
    expect(net.calls.filter((c) => c.method === "PUT")).toHaveLength(1);
    t += 30_000; timers[0](); await new Promise((r) => setTimeout(r, 5));
    expect(net.calls.filter((c) => c.method === "PUT")).toHaveLength(2);
  });
});

describe("push of a cut or oversized snapshot (spec 219 AC-3, AC-4)", () => {
  const T = (questions: number) => ({ questions, actions: 0, changes: 0, metrics: false });
  it("logs snapshot-trimmed once over several cut pushes, and snapshot-fits once after", async () => {
    const net = fakeNet();
    let t = 0;
    let next: Record<string, unknown> = { generated_at: "x", v: 0 };
    const logs: Record<string, unknown>[] = [];
    const p = new ConsolePusher({ cfg: ccfg, fetch: net.fetch, readKey: async () => SECRET, now: () => new Date(t), log: (r) => logs.push(r), build: async () => next as { generated_at: string } });
    await p.tick();
    expect(logs).toEqual([]);
    for (const [i, n] of [3, 3, 7].entries()) { next = { generated_at: "x", v: i + 1, trimmed: T(n) }; t += 60_000; await p.tick(); }
    expect(net.calls.filter((c) => c.method === "PUT")).toHaveLength(4);
    expect(logs).toEqual([{ kind: "console", status: "snapshot-trimmed", trimmed: T(3), limit_bytes: 300000 }]);
    next = { generated_at: "x", v: 9 }; t += 60_000; await p.tick();
    next = { generated_at: "x", v: 10 }; t += 60_000; await p.tick();
    expect(logs.filter((l) => l.status === "snapshot-fits")).toHaveLength(1);
    expect(logs.at(-1)).toEqual({ kind: "console", status: "snapshot-fits" });
    expect(net.calls.filter((c) => c.method === "PUT")).toHaveLength(6);
  });
  it("sends nothing over the bound, logs one push-failed with the size, and recovers when it fits", async () => {
    const net = fakeNet();
    let t = 0;
    let pad = 300_001;
    const logs: Record<string, unknown>[] = [];
    let keyReads = 0;
    const p = new ConsolePusher({ cfg: ccfg, fetch: net.fetch, readKey: async () => { keyReads++; return SECRET; }, now: () => new Date(t), log: (r) => logs.push(r), build: async () => ({ generated_at: "x", trimmed: T(1), pad: "p".repeat(pad) }) });
    await p.tick();
    const size = Buffer.byteLength(JSON.stringify({ generated_at: "x", trimmed: T(1), pad: "p".repeat(300_001) }));
    pad += 500; t += 1000; await p.tick();
    pad += 9000; t += 1000; await p.tick();
    expect(net.calls.filter((c) => c.method === "PUT")).toHaveLength(0);
    expect(keyReads).toBe(0);
    const failed = logs.filter((l) => l.status === "push-failed");
    expect(failed).toEqual([{ kind: "console", status: "push-failed", reason: "snapshot over 300000 bytes after trimming", bytes: size }]);
    pad = 10; t += 1000; await p.tick();
    expect(net.calls.filter((c) => c.method === "PUT")).toHaveLength(1);
    expect(logs.at(-1)).toMatchObject({ status: "push-recovered" });
  });
});

describe("a refused push names its cause (spec 219 AC-5)", () => {
  const attempt = async (status: number, body: string | null) => {
    const net = fakeNet();
    const logs: Record<string, unknown>[] = [];
    const p = new ConsolePusher({ cfg: ccfg, fetch: body === null ? async () => ({ ok: false, status, text: async () => { throw new Error("unreadable"); } }) as unknown as Response : net.fetch, readKey: async () => SECRET, now: () => new Date(0), log: (r) => logs.push(r), build: async () => ({ generated_at: "x" }) });
    net.answer({ status, body: body ?? "" });
    await p.tick();
    return { logs, reason: logs.find((l) => l.status === "push-failed")?.reason as string };
  };
  it("carries the answer's text, flattened and cut to 200 characters", async () => {
    expect((await attempt(413, "snapshot too large: over 390000 bytes")).reason).toBe("PUT /state answered 413: snapshot too large: over 390000 bytes");
    expect((await attempt(502, "bad\r\ngateway\n")).reason).toBe("PUT /state answered 502: bad  gateway ");
    expect((await attempt(500, "z".repeat(500))).reason).toBe(`PUT /state answered 500: ${"z".repeat(200)}`);
  });
  it("is the bare status for an empty body or one that cannot be read", async () => {
    expect((await attempt(500, "")).reason).toBe("PUT /state answered 500");
    expect((await attempt(503, null)).reason).toBe("PUT /state answered 503");
  });
  it("never logs the API key a body quotes", async () => {
    const r = await attempt(403, `refused header authorization: Bearer ${SECRET}\nagain ${SECRET}`);
    expect(r.reason).toBe("PUT /state answered 403: refused header authorization: Bearer [redacted] again [redacted]");
    expect(JSON.stringify(r.logs)).not.toContain(SECRET);
  });
  it("logs no part of a key that straddles the 200th character", async () => {
    const body = "x".repeat(195) + SECRET + "tail";
    const r = await attempt(400, body);
    expect(r.reason).toBe(`PUT /state answered 400: ${"x".repeat(195)}[reda`);
    const logged = JSON.stringify(r.logs);
    for (let i = 3; i <= SECRET.length; i++) expect(logged).not.toContain(SECRET.slice(0, i));
  });
});

describe("event push debounce and hung console (spec 051 AC-3)", () => {
  it("a burst of events after a quiet minute shares one timer and one push; a failing API is not hit per event", async () => {
    const net = fakeNet();
    const t = 1_000_000;
    const timers: (() => void)[] = [];
    const p = new ConsolePusher({ cfg: ccfg, fetch: net.fetch, readKey: async () => SECRET, now: () => new Date(t), log: () => {}, build: async () => ({ generated_at: "x" }), setTimer: (f) => { timers.push(f); return 1; } });
    p.notify(); p.notify(); p.notify();
    expect(timers).toHaveLength(1);
    net.fail(true);
    timers[0](); await p.idle();
    expect(net.calls.filter((c) => c.method === "PUT")).toHaveLength(1);
    p.notify(); p.notify();
    expect(timers).toHaveLength(2); // counted from the failed attempt: it waits push_min_s, not zero
  });
  it("a PUT that never answers is aborted by its timeout", async () => {
    const p = new ConsolePusher({ cfg: ccfg, fetch: (_u, init) => new Promise((_r, rej) => init?.signal?.addEventListener("abort", () => rej(new Error("aborted")))), readKey: async () => SECRET, now: () => new Date(0), log: () => {}, build: async () => ({ generated_at: "x" }), timeout_ms: 20 });
    await p.now();
  });
});

describe("event pushes (spec 051 AC-3)", () => {
  it("a question, claim, action or parameter write is seen on its state file and notifies the pusher", async () => {
    const { watchConsoleSources } = await import("../src/console/watch.ts");
    const { appendQuestionLog } = await import("../src/state/questions.ts");
    const { writeFile } = await import("node:fs/promises");
    const { ctx, paths } = await applyCtx();
    let n = 0;
    const w = watchConsoleSources(paths, () => { n += 1; });
    const seen = async (what: string, act: () => Promise<unknown>) => {
      const before = n;
      await act();
      for (let i = 0; i < 200 && n === before; i += 1) await new Promise((r) => setTimeout(r, 10));
      expect(n, what).toBeGreaterThan(before);
    };
    try {
      await seen("parameter", () => ctx.parameters.setParameter("system_work_share", 0.4, "maintainer"));
      await seen("action", () => ctx.log.writePending({ kind: "pause_agent", args: { name: "x" }, agent: "maintainer", run_id: "r", why: "a reason of enough length", undo: null }));
      await seen("claim", () => writeFile(join(paths.claims, "999.json"), "{}"));
      await seen("question", () => appendQuestionLog(paths, { issue: 1, at: "2026-11-22T10:00:00Z", event: "asked", asking_stage: "plan" as never, question: { question: "q?", options: [] } as never }).catch(() => writeFile(paths.questionsLog, "\n", { flag: "a" })));
      const quiet = n;
      await writeFile(join(paths.claims, "999.json.tmp"), "{}");
      await new Promise((r) => setTimeout(r, 100));
      expect(n).toBe(quiet);
    } finally { w.close(); }
    const closed = n;
    await writeFile(join(paths.claims, "1000.json"), "{}");
    await new Promise((r) => setTimeout(r, 100));
    expect(n).toBe(closed);
  });
});

describe("poll result POST failure (spec 051 AC-4)", () => {
  it("retries the outcome of a recorded change instead of losing it with the cursor", async () => {
    const { ctx, change } = await applyCtx();
    const net = fakeNet();
    let failPost = true;
    const f = async (url: string, init?: RequestInit) => {
      if ((init?.method ?? "GET") === "POST" && failPost) { net.calls.push({ url, method: "POST", body: init?.body as string }); return new Response("no", { status: 503 }); }
      return net.fetch(url, init);
    };
    const pusher = new ConsolePusher({ cfg: ccfg, fetch: net.fetch, readKey: async () => SECRET, now: () => new Date(), log: () => {}, build: async () => ({ generated_at: "x" }) });
    const poller = new ConsolePoller({ cfg: ccfg, fetch: f, readKey: async () => SECRET, action: () => ctx, pusher, log: () => {} });
    net.queue.push([change(1, "set_parameter", { name: "system_work_share", value: 0.5 })]);
    expect(await poller.once()).toBe(1);
    await pusher.idle();
    expect(net.calls.filter((c) => c.method === "PUT")).toHaveLength(1); // the push after the change still happened
    failPost = false;
    await poller.once();
    const posts = net.calls.filter((c) => c.method === "POST" && c.url.endsWith("/changes/1/result"));
    expect(posts).toHaveLength(2);
    expect(JSON.parse(posts[1].body!)).toMatchObject({ status: "applied" });
    expect((await ctx.parameters.read("system_work_share")).value).toBe(0.5);
  });
});

describe("poll result POST outcomes (spec 051 AC-4)", () => {
  const mk = async (post: (url: string) => Response | Promise<Response>) => {
    const { ctx, change } = await applyCtx();
    const net = fakeNet();
    const f = async (url: string, init?: RequestInit) => {
      if ((init?.method ?? "GET") === "POST") { net.calls.push({ url, method: "POST", body: init?.body as string }); return post(url); }
      return net.fetch(url, init);
    };
    const logs: Record<string, unknown>[] = [];
    const pusher = new ConsolePusher({ cfg: ccfg, fetch: net.fetch, readKey: async () => SECRET, now: () => new Date(), log: () => {}, build: async () => ({ generated_at: "x" }) });
    const poller = new ConsolePoller({ cfg: ccfg, fetch: f, readKey: async () => SECRET, action: () => ctx, pusher, log: (r) => logs.push(r) });
    return { net, poller, logs, change };
  };
  it("a failing result retry does not stop the poll from asking for changes", async () => {
    const t = await mk(() => new Response("no", { status: 503 }));
    t.net.queue.push([t.change(1, "pause_agent", { name: "audit" })]);
    await t.poller.once();
    t.net.calls.length = 0;
    await t.poller.once();
    expect(t.net.calls.some((c) => c.method === "GET" && c.url.includes("after=1"))).toBe(true);
    expect(t.logs.filter((l) => l.status === "result-failed")).toHaveLength(1);
  });
  it("a 404 on a result POST is permanent: logged once, dropped, never retried", async () => {
    const t = await mk(() => new Response("no such change", { status: 404 }));
    t.net.queue.push([t.change(1, "pause_agent", { name: "audit" })]);
    await t.poller.once();
    await t.poller.once();
    await t.poller.once();
    expect(t.net.calls.filter((c) => c.method === "POST")).toHaveLength(1);
    expect(t.logs.filter((l) => l.status === "result-dropped")).toHaveLength(1);
  });
  it("a 429 is retried", async () => {
    let n = 0;
    const t = await mk(() => (n++ === 0 ? new Response("slow", { status: 429 }) : new Response("{}")));
    t.net.queue.push([t.change(1, "pause_agent", { name: "audit" })]);
    await t.poller.once();
    await t.poller.once();
    expect(t.net.calls.filter((c) => c.method === "POST")).toHaveLength(2);
  });
  it("an old cursor from an earlier table is below every id of a fresh one: its first change is applied", async () => {
    const { ctx, change } = await applyCtx();
    await applyChange(ctx, change(7, "pause_agent", { name: "audit" })); // the laptop's old cursor is 7
    const table = new MemoryTable();
    const hash = createHash("sha256").update(SECRET).digest("hex");
    const d = { table, keyHash: hash, maintainer: "me", clientId: "c", clientSecret: async () => "s", fetch: async () => new Response("{}"), now: () => 1_800_000_000_000, sleep: async () => {} };
    await table.addChange({ at: "2026-11-22T09:59:00Z", by: "me", kind: "resume_agent", args: { name: "audit" } }, d.now());
    const f = async (url: string, init?: RequestInit) => {
      const u = new URL(url);
      const r = await handle(d, { method: init?.method ?? "GET", path: u.pathname, query: Object.fromEntries(u.searchParams), headers: init?.headers as Record<string, string>, body: (init?.body as string) ?? "" });
      return new Response(r.body, { status: r.status });
    };
    const pusher = new ConsolePusher({ cfg: ccfg, fetch: f, readKey: async () => SECRET, now: () => new Date(), log: () => {}, build: async () => ({ generated_at: "x" }) });
    const poller = new ConsolePoller({ cfg: ccfg, fetch: f, readKey: async () => SECRET, action: () => ctx, pusher, log: () => {} });
    expect(await poller.once()).toBe(1);
    expect((await readAgentState(ctx.paths, "audit"))?.paused).toBe(false);
  });
});

describe("poll (spec 051 AC-4)", () => {
  it("applies a pulled set_parameter, posts its outcome and pushes after it", async () => {
    const { ctx, change } = await applyCtx();
    const net = fakeNet();
    const pusher = new ConsolePusher({ cfg: ccfg, fetch: net.fetch, readKey: async () => SECRET, now: () => new Date(), log: () => {}, build: async () => ({ generated_at: "x" }) });
    const logs: Record<string, unknown>[] = [];
    const poller = new ConsolePoller({ cfg: ccfg, fetch: net.fetch, readKey: async () => SECRET, action: () => ctx, pusher, log: (r) => logs.push(r) });
    net.queue.push([change(1, "set_parameter", { name: "system_work_share", value: 0.5 }), change(2, "bogus", {})]);
    expect(await poller.once()).toBe(2);
    expect(net.calls[0].url).toBe("https://c.example/changes?after=0&wait=25");
    const posts = net.calls.filter((c) => c.method === "POST");
    expect(posts.map((c) => c.url)).toEqual(["https://c.example/changes/1/result", "https://c.example/changes/2/result"]);
    expect(JSON.parse(posts[0].body!)).toMatchObject({ status: "applied" });
    expect(JSON.parse(posts[1].body!)).toMatchObject({ status: "refused" });
    await pusher.idle();
    expect(net.calls.filter((c) => c.method === "PUT")).toHaveLength(2);
    expect((await ctx.parameters.read("system_work_share")).value).toBe(0.5);
    net.queue.push([]);
    await poller.once();
    expect(net.calls.at(-1)!.url).toContain("after=2");
    expect(JSON.stringify(logs)).not.toContain(SECRET);
  });
});

import { existsSync, rmSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { parse as parseYaml } from "yaml";
import { CONSOLE_FUNCTION_NAME, CONSOLE_MONTHLY_USD, CONSOLE_PARTS, CONSOLE_TABLE_NAME, EARLIER_CONSOLE_WHAT, deployConsole, destroyConsole, partScale } from "../src/console/deploy.ts";
import { awsCli } from "../src/aws/cli.ts";
import { awsWorld, fakeAwsCommand } from "./helpers/aws.ts";
import { scaleProblem } from "../src/aws/scale.ts";
import { checkConsole } from "../src/console/check.ts";
import { consoleSource, readDeployRecord } from "../src/console/source.ts";
import { git } from "./helpers/repo-pair.ts";

// The real ledger, except where a spec 322 case asks a call to throw.
const ledgerFault = vi.hoisted(() => ({ reserve: null as string | null, release: null as ((id: string) => boolean) | null, released: [] as string[], replace: null as "refuse" | "throw" | null, replaced: 0 }));
vi.mock("../src/aws/ledger.ts", async (original) => {
  const real = await original<typeof import("../src/aws/ledger.ts")>();
  return {
    ...real,
    reserveSpend: async (...[ctx, req]: Parameters<typeof real.reserveSpend>) => {
      if (req.what === ledgerFault.reserve) throw new Error("the ledger cannot be written");
      return real.reserveSpend(ctx, req);
    },
    replaceSpend: async (...[ctx, id, reqs]: Parameters<typeof real.replaceSpend>) => {
      ledgerFault.replaced++;
      if (ledgerFault.replace === "throw") throw new Error("the ledger cannot be replaced");
      if (ledgerFault.replace === "refuse") return { ok: false as const, reason: "no way" };
      return real.replaceSpend(ctx, id, reqs);
    },
    releaseSpend: async (...[ctx, id]: Parameters<typeof real.releaseSpend>) => {
      ledgerFault.released.push(id);
      if (ledgerFault.release?.(id)) throw new Error("the ledger is locked");
      return real.releaseSpend(ctx, id);
    },
  };
});

const SOURCE = { commit: "a".repeat(40), console_tree: "b".repeat(40) };
const stackJson = { Stacks: [{ Outputs: [{ OutputKey: "BucketName", OutputValue: "bkt" }, { OutputKey: "DistributionId", OutputValue: "DIST1" }, { OutputKey: "FunctionName", OutputValue: "fn" }, { OutputKey: "ConsoleUrl", OutputValue: "https://d.example" }] }] };

describe("console deploy (spec 051 AC-7)", () => {
  const opts = (w: Awaited<ReturnType<typeof awsWorld>>, printed: string[] = []) => ({
    ctx: w.ctx, maintainer: "me", clientId: "cid", credentialsPath: join(w.dir, "cred", "console.json"), templatePath: "console/infra/stack.yaml",
    build: async () => ({ appDir: "/tmp/app", lambdaZip: "/tmp/lambda.zip" }), print: (l: string) => printed.push(l),
    source: async (): Promise<{ commit: string; console_tree: string } | null> => SOURCE,
  });
  const stack = (w: Awaited<ReturnType<typeof awsWorld>>) => writeFileSync(join(w.dir, "fixtures", "stack.json"), JSON.stringify(stackJson));
  const ledger = (w: Awaited<ReturnType<typeof awsWorld>>) => JSON.parse(readFileSync(w.ctx.paths.awsLedger, "utf8")).reservations as { id: string; what: string; expected_monthly_usd: number; released_at: string | null; scale?: { kind: string; id: string; state: string; up: { expected_monthly_usd: number }; down: { expected_monthly_usd: number } } }[];

  it("is refused at cap 0 and with AWS off, deploying and calling nothing but the identity check", async () => {
    const w = await awsWorld({ cap: 0 });
    await expect(deployConsole(opts(w))).rejects.toThrow(/cap is 0|aws_cap_usd is 0/);
    // Spec 129 AC-3: the read-only secret check comes before the reservation is asked for.
    expect(w.calls().filter((c) => c[1] !== "describe-parameters").every((c) => c[0] === "sts")).toBe(true);
    const off = await awsWorld({ config: null });
    await expect(deployConsole(opts(off))).rejects.toThrow(/aws is off/);
    expect(off.calls()).toEqual([]);
  });

  it("reserves, deploys with the hash and never the key, writes the key 0600, and a second deploy keeps both", async () => {
    const w = await awsWorld({ cap: 100 });
    stack(w);
    const printed: string[] = [];
    const o = opts(w, printed);
    const r = await deployConsole(o);
    expect(r.url).toBe("https://d.example");
    expect(printed).toEqual(["https://d.example"]);
    const key = (JSON.parse(readFileSync(o.credentialsPath, "utf8")) as { api_key: string }).api_key;
    expect(statSync(o.credentialsPath).mode & 0o777).toBe(0o600);
    const hash = createHash("sha256").update(key).digest("hex");
    const calls = w.calls();
    const dep = calls.find((c) => c[0] === "cloudformation" && c[1] === "deploy")!;
    expect(dep).toContain(`ApiKeyHash=${hash}`);
    expect(dep).toContain("MaintainerLogin=me");
    expect(JSON.stringify(calls)).not.toContain(key);
    expect(JSON.stringify(w.logs)).not.toContain(key);
    expect(calls.map((c) => c.slice(0, 2).join(" "))).toEqual(expect.arrayContaining(["lambda update-function-code", "s3 sync", "cloudfront create-invalidation"]));
    const rs = ledger(w);
    expect(rs.map((r) => [r.what, r.expected_monthly_usd, r.scale?.kind, r.scale?.state, r.scale?.id])).toEqual([
      [CONSOLE_PARTS[0].what, 0.7, "lambda-concurrency", "up", CONSOLE_FUNCTION_NAME],
      [CONSOLE_PARTS[1].what, 1.0, "dynamodb-throughput", "up", CONSOLE_TABLE_NAME],
      [CONSOLE_PARTS[2].what, 0.3, "cloudfront-distribution", "up", "DIST1"],
    ]);
    await deployConsole(o);
    expect(ledger(w)).toHaveLength(3);
    expect((JSON.parse(readFileSync(o.credentialsPath, "utf8")) as { api_key: string }).api_key).toBe(key);
  });

  const record = (w: Awaited<ReturnType<typeof awsWorld>>) => (existsSync(w.ctx.paths.consoleDeploy) ? JSON.parse(readFileSync(w.ctx.paths.consoleDeploy, "utf8")) : null);

  it("records the source it deployed, read before the launch (spec 324 AC-1)", async () => {
    const w = await awsWorld({ cap: 100 });
    stack(w);
    let launchedWhenRead: boolean | null = null;
    await deployConsole({ ...opts(w), source: async () => { launchedWhenRead = w.calls().some((c) => c[1] === "deploy"); return SOURCE; } });
    expect(launchedWhenRead).toBe(false);
    expect(record(w)).toEqual({ ...SOURCE, deployed_at: w.ctx.now().toISOString() });
  });

  it("refuses a deploy whose source is unknown, before anything else (spec 510 AC-1)", async () => {
    const w = await awsWorld({ cap: 100 });
    stack(w);
    await deployConsole(opts(w));
    const before = record(w);
    const ledgerBefore = JSON.stringify(ledger(w));
    const callsBefore = w.calls().length;
    const creds = readFileSync(opts(w).credentialsPath, "utf8");
    rmSync(opts(w).credentialsPath);
    const printed: string[] = [];
    await expect(deployConsole({ ...opts(w, printed), source: async () => null })).rejects.toThrow(/refused.*uncommitted changes under console\/.*no git commit.*deploy again/);
    expect(w.calls()).toHaveLength(callsBefore);
    expect(JSON.stringify(ledger(w))).toBe(ledgerBefore);
    expect(record(w)).toEqual(before);
    expect(existsSync(opts(w).credentialsPath)).toBe(false);
    expect(printed).toEqual([]);
    writeFileSync(opts(w).credentialsPath, creds);
  });

  it("leaves no record when a step after cloudformation deploy fails (spec 324 AC-1)", async () => {
    const w = await awsWorld({ cap: 100 });
    stack(w);
    await deployConsole(opts(w));
    await expect(deployConsole({ ...opts(w), build: async () => { throw new Error("build failed"); } })).rejects.toThrow("build failed");
    expect(record(w)).toBeNull();
  });

  it("keeps the earlier record when a deploy stops before or at cloudformation deploy (spec 324 AC-1)", async () => {
    const w = await awsWorld({ cap: 100 });
    stack(w);
    await deployConsole(opts(w));
    const before = record(w);
    const other = async () => ({ commit: "c".repeat(40), console_tree: "d".repeat(40) });
    const wrapper = join(w.dir, "aws-fails-deploy");
    writeFileSync(wrapper, `#!/bin/sh\nif [ "$1" = cloudformation ] && [ "$2" = deploy ]; then echo "the deploy failed" >&2; exit 255; fi\nexec "${fakeAwsCommand}" "$@"\n`, { mode: 0o755 });
    const cli = awsCli(w.ctx.config!, { command: wrapper, env: { ...process.env, FAKE_AWS_DIR: join(w.dir, "fixtures") } });
    await expect(deployConsole({ ...opts(w), source: other, ctx: { ...w.ctx, cli } })).rejects.toThrow();
    expect(record(w)).toEqual(before);
    writeFileSync(join(w.dir, "fixtures", "fail-cf"), "");
    await expect(deployConsole({ ...opts(w), source: other })).rejects.toThrow();
    expect(record(w)).toEqual(before);
  });

  it("destroy removes the record, the stack present or already absent (spec 324 AC-1)", async () => {
    const w = await awsWorld({ cap: 100 });
    stack(w);
    await deployConsole(opts(w));
    await destroyConsole(w.ctx);
    expect(record(w)).toBeNull();
    await deployConsole(opts(w));
    rmSync(join(w.dir, "fixtures", "stack.json"));
    await destroyConsole(w.ctx);
    expect(record(w)).toBeNull();
  });

  it("destroy deletes the stack and releases the reservation", async () => {
    const w = await awsWorld({ cap: 100 });
    stack(w);
    await deployConsole(opts(w));
    await destroyConsole(w.ctx);
    expect(w.calls().map((c) => c.slice(0, 2).join(" "))).toEqual(expect.arrayContaining(["cloudformation delete-stack", "cloudformation wait"]));
    expect(ledger(w).every((r) => r.released_at !== null)).toBe(true);
  });

  const earlier = (w: Awaited<ReturnType<typeof awsWorld>>, usd = 2) => {
    const base = { why: "the console is the maintainer's interface", by: "console deploy", at: "2026-11-01T00:00:00Z", released_at: null };
    return writeFile(w.ctx.paths.awsLedger, JSON.stringify({ reservations: [{ id: "EARLY", what: EARLIER_CONSOLE_WHAT, expected_monthly_usd: usd, ...base }] }));
  };
  const open = (w: Awaited<ReturnType<typeof awsWorld>>) => ledger(w).filter((r) => r.released_at === null).map((r) => r.what);

  it("has parts whose figures sum to the total, whose descriptors pass scaleProblem and whose names are the stack's", () => {
    expect(CONSOLE_PARTS.reduce((n, p) => n + p.up.expected_monthly_usd, 0)).toBeCloseTo(CONSOLE_MONTHLY_USD, 10);
    for (const p of CONSOLE_PARTS) {
      const d = partScale(p, p.id ?? "DIST");
      expect(scaleProblem(d, d.up.expected_monthly_usd), p.what).toBeNull();
    }
    const t = parseYaml(readFileSync("console/infra/stack.yaml", "utf8"), { customTags: ["!Ref", "!Sub", "!GetAtt", "!If", "!Not", "!Equals", "!Join", "!Select", "!Split", "!And"].map((tag) => ({ tag, resolve: (v: unknown) => v })) as never }) as { Resources: Record<string, { Type: string; Properties: Record<string, unknown> }> };
    expect(t.Resources.ApiFunction.Properties.FunctionName).toBe(CONSOLE_FUNCTION_NAME);
    expect(Object.values(t.Resources).find((r) => r.Type === "AWS::DynamoDB::Table")!.Properties.TableName).toBe(CONSOLE_TABLE_NAME);
  });

  it("is refused while a part is down, reserving nothing and changing nothing", async () => {
    const w = await awsWorld({ cap: 100 });
    stack(w);
    await deployConsole(opts(w));
    const l = JSON.parse(readFileSync(w.ctx.paths.awsLedger, "utf8"));
    l.reservations[0].scale.state = "down";
    writeFileSync(w.ctx.paths.awsLedger, JSON.stringify(l));
    const n = w.calls().length;
    await expect(deployConsole(opts(w))).rejects.toThrow(/scaled down.*API function.*aws_scale.*console destroy/s);
    expect(w.calls().slice(n).some((c) => c[0] === "cloudformation")).toBe(false);
    expect(ledger(w)).toHaveLength(3);
  });

  it("releases the parts it reserved when a later one is refused, deploying nothing", async () => {
    const w = await awsWorld({ cap: 1.2 });
    stack(w);
    await expect(deployConsole(opts(w))).rejects.toThrow(/reservation refused/);
    expect(open(w)).toEqual([]);
    expect(ledger(w)).toHaveLength(2);
    expect(w.calls().some((c) => c[0] === "cloudformation")).toBe(false);
  });

  it("replaces the earlier reservation by the parts, and keeps it when a part is refused", async () => {
    const w = await awsWorld({ cap: 100 });
    stack(w);
    await earlier(w);
    await deployConsole(opts(w));
    expect(open(w)).toEqual(CONSOLE_PARTS.map((p) => p.what));
    const tight = await awsWorld({ cap: 2 });
    stack(tight);
    await earlier(tight, 1.9);
    await expect(deployConsole(opts(tight))).rejects.toThrow(/beside the earlier.*console destroy then console deploy/s);
    expect(open(tight)).toEqual([EARLIER_CONSOLE_WHAT]);
  });

  it("replaces an earlier reservation of 2 by the parts while the forecast is over the cap (spec 509 AC-6)", async () => {
    const w = await awsWorld({ cap: 5 });
    stack(w);
    await earlier(w);
    w.setCost(4.22);
    await awsTick(w.ctx);
    expect(await reserveSpend(w.ctx, { what: "one more small thing for the console", expected_monthly_usd: 0.5, why: "a test of the gate", by: "test" })).toMatchObject({ ok: false });
    await deployConsole(opts(w));
    expect(open(w)).toEqual(CONSOLE_PARTS.map((p) => p.what));
    const rows = ledger(w);
    expect(rows.find((r) => r.what === EARLIER_CONSOLE_WHAT)?.released_at).not.toBeNull();
    expect(rows.filter((r) => r.released_at === null).map((r) => r.scale?.kind)).toEqual(["lambda-concurrency", "dynamodb-throughput", "cloudfront-distribution"]);
    expect(rows.find((r) => r.what === CONSOLE_PARTS[1].what)?.scale?.id).toBe(CONSOLE_TABLE_NAME);
  });

  it.each(["refuse", "throw"] as const)("launches nothing and keeps the earlier reservation open when replaceSpend %ss (spec 509 AC-6)", async (mode) => {
    const w = await awsWorld({ cap: 100 });
    stack(w);
    await earlier(w);
    ledgerFault.replace = mode;
    try {
      await expect(deployConsole(opts(w))).rejects.toThrow(/reservation refused: (no way|the ledger cannot be replaced)/);
    } finally {
      ledgerFault.replace = null;
    }
    expect(open(w)).toEqual([EARLIER_CONSOLE_WHAT]);
    expect(w.calls().some((c) => c[0] === "cloudformation" && c[1] === "deploy")).toBe(false);
  });

  it("reserves nothing and keeps the earlier reservation when a step before the release fails (spec 509 AC-6)", async () => {
    const w = await awsWorld({ cap: 100 });
    stack(w);
    await earlier(w);
    ledgerFault.replaced = 0;
    await expect(deployConsole({ ...opts(w), source: async () => { throw new Error("no source"); } })).rejects.toThrow(/no source/);
    expect(open(w)).toEqual([EARLIER_CONSOLE_WHAT]);
    expect(ledger(w)).toHaveLength(1);
    expect(ledgerFault.replaced).toBe(0);
  });

  it("keeps the parts open and the earlier reservation released when cloudformation deploy fails", async () => {
    const w = await awsWorld({ cap: 100 });
    stack(w);
    await earlier(w);
    // a command that fails `cloudformation deploy` and otherwise is the fake aws CLI
    const wrapper = join(w.dir, "aws-fails-deploy");
    writeFileSync(wrapper, `#!/bin/sh\nif [ "$1" = cloudformation ] && [ "$2" = deploy ]; then echo "An error occurred (ValidationError): the deploy failed" >&2; exit 255; fi\nexec "${fakeAwsCommand}" "$@"\n`, { mode: 0o755 });
    const cli = awsCli(w.ctx.config!, { command: wrapper, env: { ...process.env, FAKE_AWS_DIR: join(w.dir, "fixtures") } });
    await expect(deployConsole({ ...opts(w), ctx: { ...w.ctx, cli } })).rejects.toThrow();
    expect(open(w)).toEqual(CONSOLE_PARTS.map((p) => p.what));
  });

  it("destroy releases the parts and an earlier reservation, one part being down, and none when deletion fails", async () => {
    const w = await awsWorld({ cap: 100 });
    stack(w);
    await deployConsole(opts(w));
    const l = JSON.parse(readFileSync(w.ctx.paths.awsLedger, "utf8"));
    l.reservations[1].scale.state = "down";
    l.reservations.push({ id: "EARLY", what: EARLIER_CONSOLE_WHAT, expected_monthly_usd: 2, why: "the console is the maintainer's interface", by: "x", at: "2026-11-01T00:00:00Z", released_at: null });
    writeFileSync(w.ctx.paths.awsLedger, JSON.stringify(l));
    writeFileSync(join(w.dir, "fixtures", "fail-cf"), "");
    await expect(destroyConsole(w.ctx)).rejects.toThrow();
    expect(open(w)).toHaveLength(4);
    rmSync(join(w.dir, "fixtures", "fail-cf"));
    await destroyConsole(w.ctx);
    expect(open(w)).toEqual([]);
  });
});

describe("console destroy (spec 051 AC-7) and the refused domain", () => {
  const w0 = async () => {
    const w = await awsWorld({ cap: 100 });
    writeFileSync(join(w.dir, "fixtures", "stack.json"), JSON.stringify(stackJson));
    await deployConsole({ ctx: w.ctx, maintainer: "me", clientId: "c", credentialsPath: join(w.dir, "cred", "console.json"), templatePath: "t.yaml", build: async () => ({ appDir: "/tmp/app", lambdaZip: "/tmp/l.zip" }), print: () => {}, source: async () => SOURCE });
    expect(existsSync(w.ctx.paths.consoleDeploy)).toBe(true);
    return w;
  };
  const open = (w: Awaited<ReturnType<typeof awsWorld>>) => (JSON.parse(readFileSync(w.ctx.paths.awsLedger, "utf8")).reservations as { released_at: string | null }[]).filter((r) => r.released_at === null).length;
  it("fails with the reservation kept when describe-stacks fails for any reason but a missing stack", async () => {
    const w = await w0();
    writeFileSync(join(w.dir, "fixtures", "fail-cf"), "");
    await expect(destroyConsole(w.ctx)).rejects.toThrow(/describe-stacks failed/);
    expect(w.calls().some((c) => c[1] === "delete-stack")).toBe(false);
    expect(open(w)).toBe(3);
  });
  it("releases the reservation when the stack is already absent, deleting nothing", async () => {
    const w = await w0();
    rmSync(join(w.dir, "fixtures", "stack.json"));
    await destroyConsole(w.ctx);
    expect(w.calls().some((c) => c[1] === "delete-stack")).toBe(false);
    expect(open(w)).toBe(0);
  });
  it.each([["--domain", "x.example"], ["--hosted-zone", "Z123"]])("refuses `console deploy %s` before any aws call or reservation (spec 129 AC-2)", (name, value) => {
    const root = mkdtempSync(join(tmpdir(), "console-bin-"));
    const state = join(root, "state");
    const marker = join(root, "aws-called");
    writeFileSync(join(root, "aws"), `#!/bin/sh\necho "$@" >> '${marker}'\n`, { mode: 0o755 });
    const config = join(root, "config.json");
    writeFileSync(config, JSON.stringify({ repo: "o/r", maintainer: "m", state_dir: state, app: { id: 1, installation_id: 1, private_key_path: join(root, "key.pem"), bot_login: "bot[bot]" }, credentials: { dir: join(root, "credentials") }, aws: { profile: "p", account_id: "123456789012", region: "us-east-2" } }));
    const r = spawnSync(process.execPath, ["tools/scheduler/bin/scheduler.ts", "console", "deploy", name, value, "--config", config], { encoding: "utf8", timeout: 25_000, env: { ...process.env, HOME: root, PATH: `${root}:${process.env.PATH}` } });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("a custom domain is not supported (spec 129");
    expect(existsSync(marker)).toBe(false);
    expect(existsSync(join(state, "aws", "ledger.json"))).toBe(false);
  }, 30_000);
});

describe("console deploy --client-id precedence (spec 320)", () => {
  // Runs the real CLI branch up to `cloudformation deploy`, which the fake `aws` records and fails, so nothing is built or uploaded.
  const deploy = async (block: { github_client_id?: string } | null, flags: string[]) => {
    const w = await awsWorld();
    const bin = join(w.dir, "bin");
    mkdirSync(bin);
    symlinkSync(fakeAwsCommand, join(bin, "aws"));
    writeFileSync(join(w.dir, "fixtures", "fail-deploy"), "");
    writeFileSync(w.ctx.paths.parameters, JSON.stringify({ aws_cap_usd: { value: 100, mode: "locked", set_by: "maintainer", at: "2026-11-10T12:00:00Z" } }));
    const config = join(w.dir, "config.json");
    writeFileSync(config, JSON.stringify({ repo: "o/r", maintainer: "m", state_dir: join(w.dir, "state"), app: { id: 1, installation_id: 1, private_key_path: join(w.dir, "key.pem"), bot_login: "bot[bot]" }, credentials: { dir: join(w.dir, "credentials") }, aws: { profile: "p", account_id: "123456789012", region: "us-east-2" }, ...(block ? { console: { url: "https://console.example", credentials_path: join(w.dir, "console.json"), ...block } } : {}) }));
    const before = readFileSync(config, "utf8");
    const r = spawnSync(process.execPath, ["tools/scheduler/bin/scheduler.ts", "console", "deploy", ...flags, "--config", config], { encoding: "utf8", timeout: 25_000, env: { ...process.env, HOME: w.dir, PATH: `${bin}:${process.env.PATH}`, FAKE_AWS_DIR: join(w.dir, "fixtures") } });
    return { w, r, config, before };
  };

  it.each<[string, { github_client_id?: string } | null, string[], string]>([
    ["both sources: the flag wins", { github_client_id: "old-id" }, ["--client-id", "new-id"], "new-id"],
    ["configuration only", { github_client_id: "old-id" }, [], "old-id"],
    ["flag only, without a console block", null, ["--client-id", "new-id"], "new-id"],
    ["flag only, with a console block without an id", {}, ["--client-id", "new-id"], "new-id"],
    ["neither source", null, [], ""],
  ])("%s", async (_name, block, flags, expected) => {
    const { w, r, config, before } = await deploy(block, flags);
    expect(r.stderr).toContain("cloudformation deploy failed");
    expect(r.status).toBe(1);
    const deploys = w.calls().filter((c) => c[0] === "cloudformation" && c[1] === "deploy");
    expect(deploys).toHaveLength(1);
    expect(deploys[0]!.filter((a) => a.startsWith("GithubClientId="))).toEqual([`GithubClientId=${expected}`]);
    expect(w.calls().filter((c) => ["lambda", "s3", "cloudfront"].includes(c[0]!))).toEqual([]);
    expect(readFileSync(config, "utf8")).toBe(before);
    w.cleanup();
  }, 30_000);
});

describe("console/infra/stack.yaml routing", () => {
  it("has no distribution-wide error response, and the API paths have behaviours of their own", () => {
    const yaml = readFileSync("console/infra/stack.yaml", "utf8");
    expect(yaml).not.toContain("CustomErrorResponses");
    for (const p of ["/auth/*", "/state", "/changes*"]) expect(yaml).toContain(`PathPattern: ${p}`);
    expect(yaml).toContain("sign-in-refused");
  });
  it("uses the real ids of CloudFront's managed policies (CachingDisabled, CachingOptimized, AllViewerExceptHostHeader)", () => {
    const yaml = readFileSync("console/infra/stack.yaml", "utf8");
    const ids = new Set([...yaml.matchAll(/(?:Cache|OriginRequest)PolicyId:\s*([0-9a-f-]{36})/g)].map((m) => m[1]));
    expect([...ids].sort()).toEqual(["4135ea2d-6df8-44a3-9df3-4b5a84be39ad", "658327ea-f89d-4fab-a63d-7e88639e58f6", "b689b0a8-53d0-40ab-baf2-68738e2966ac"]);
  });
  it("needs no managed policy and keeps its log permissions inline", () => {
    const yaml = readFileSync("console/infra/stack.yaml", "utf8");
    expect(yaml).not.toContain("ManagedPolicyArns"); // would need iam:AttachRolePolicy
    expect(yaml).toContain("logs:PutLogEvents");
  });
});

describe("console/infra/stack.yaml", () => {
  it("parses and declares the resources and the NoEcho key hash", () => {
    const yaml = readFileSync("console/infra/stack.yaml", "utf8");
    const t = parseYaml(yaml, { customTags: ["!Ref", "!Sub", "!GetAtt", "!If", "!Not", "!Equals"].map((tag) => ({ tag, resolve: (v: unknown) => v })) as never }) as { Parameters: Record<string, Record<string, unknown>>; Resources: Record<string, { Type: string }> };
    const types = Object.values(t.Resources).map((r) => r.Type);
    for (const need of ["AWS::S3::Bucket", "AWS::CloudFront::Distribution", "AWS::ApiGatewayV2::Api", "AWS::Lambda::Function", "AWS::DynamoDB::Table", "AWS::IAM::Role"]) expect(types).toContain(need);
    // Spec 129 AC-2: no domain in the stack.
    expect(types.filter((x) => /^AWS::(Route53|CertificateManager)::/.test(x))).toEqual([]);
    for (const gone of ["HostedZone", "Certificate", "DnsRecord"]) expect(t.Resources).not.toHaveProperty(gone);
    expect(Object.keys(t.Parameters)).toEqual(["MaintainerLogin", "GithubClientId", "ApiKeyHash"]);
    expect(yaml).toContain("CloudFrontDefaultCertificate: true");
    expect(t.Parameters.ApiKeyHash.NoEcho).toBe(true);
    expect(existsSync("console/infra/stack.yaml")).toBe(true);
  });
});

import { initialChainState } from "../src/chain/machine.ts";
import { writeClaim, listClaims } from "../src/state/claims.ts";
import { writeUsageRecord } from "../src/state/runs.ts";

describe("current claims and agent cost (spec 051 AC-2)", () => {
  const usage = (run_id: string, issue: number, stage: string, started_at: string, cost: number) => ({
    run_id, issue, stage, attempt: 1, outcome: "ok" as const, harness: "claude" as const, model: "claude-opus-5-5", cost_usd: cost, input_tokens: 1, output_tokens: 1,
    cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, tool_calls: 1, wall_seconds: 5, started_at, ended_at: started_at, events_path: "x",
  });
  it("sums the cost of a claim's runs, names its stages and its model, and counts a standing agent's 30 days", async () => {
    const { base, paths } = await consoleCtx();
    const started = "2026-11-22T09:00:00Z";
    await writeClaim(paths, { issue: 7, state: { ...initialChainState(7), stage: "implement", track: "issue", pr: { number: 21, head_sha: "a".repeat(40) } }, worktree: "/w", started_at: started, last_activity_at: started, run_id: null });
    await writeUsageRecord(paths, usage("7-plan-1-20261122T090100", 7, "plan", "2026-11-22T09:01:00Z", 1.25));
    await writeUsageRecord(paths, usage("7-implement-1-20261122T091000", 7, "implement", "2026-11-22T09:10:00Z", 2));
    await writeUsageRecord(paths, usage("8-plan-1-20261122T090100", 8, "plan", "2026-11-22T09:01:00Z", 9));
    await writeUsageRecord(paths, usage("standing-audit-20261121T000000", 0, "audit", "2026-11-21T00:00:00Z", 0.5));
    const s = await buildConsoleState({ ...base, registry: { audit: {} as never }, issues: () => new Map([[7, { title: "Seven", class: "tooling" }]]), upNext: () => [7] });
    expect(validate("console-state", s)).toEqual({ ok: true });
    expect(s.current).toHaveLength(1);
    expect(s.current[0]).toMatchObject({ issue: 7, title: "Seven", stage: "implement", model: "claude-opus-5-5", cost_usd: 3.25, pr: 21, elapsed_s: 3600 });
    expect(s.current[0].stages.map((x) => [x.name, x.status])).toEqual([["plan", "done"], ["implement", "running"], ["verify", "pending"], ["review", "pending"], ["fix", "pending"], ["merge", "pending"]]);
    expect(s.next_tick_at).toBeNull();
    expect(s.up_next).toEqual([{ issue: 7, title: "Seven", class: "tooling" }]);
    expect(s.agents.find((a) => a.name === "audit")?.cost_30d_usd).toBe(0.5);
  });

  const claim = (paths: Parameters<typeof writeClaim>[0], issue: number, over: Record<string, unknown>, started = "2026-11-22T09:00:00Z") =>
    writeClaim(paths, { issue, state: { ...initialChainState(issue), track: "issue", ...over } as never, worktree: "/w", started_at: started, last_activity_at: started, run_id: null });
  const names = (c: { stages: { name: string; status: string }[] }) => c.stages.map((x) => `${x.name}:${x.status}`).join(" ");
  it("leaves out a waiting claim, so with nothing else running current is empty and the next tick is set", async () => {
    const { base, paths } = await consoleCtx();
    await claim(paths, 50, { stage: "waiting", resumeStage: "review" }, "2026-11-20T09:00:00Z");
    for (const [n, st] of [[51, "paused"], [52, "blocked"], [53, "done"], [54, "released"], [55, "abandoned"]] as const) await claim(paths, n, { stage: st });
    const s = await buildConsoleState(base);
    expect(s.current).toEqual([]);
    expect(s.next_tick_at).toBe("2026-11-22T10:00:45.000Z");
    expect(validate("console-state", s)).toEqual({ ok: true });
  });
  it("puts a running claim first although a waiting one is older", async () => {
    const { base, paths } = await consoleCtx();
    await claim(paths, 50, { stage: "waiting" }, "2026-11-20T09:00:00Z");
    await claim(paths, 60, { stage: "verify" });
    const s = await buildConsoleState(base);
    expect(s.current.map((c) => c.issue)).toEqual([60]);
    expect(names(s.current[0])).toBe("plan:done implement:done verify:running review:pending fix:pending merge:pending");
  });
  it("marks plan running for a claimed chain", async () => {
    const { base, paths } = await consoleCtx();
    await claim(paths, 61, { stage: "claimed" });
    expect(names((await buildConsoleState(base)).current[0])).toBe("plan:running implement:pending verify:pending review:pending fix:pending merge:pending");
  });
  it("marks the stage that asked as running during a question check", async () => {
    const { base, paths } = await consoleCtx();
    await claim(paths, 62, { stage: "question-check", askingStage: "review", resumeStage: "review" });
    expect(names((await buildConsoleState(base)).current[0])).toBe("plan:done implement:done verify:done review:running fix:pending merge:pending");
  });
  it("marks an earlier stage whose newest run did not succeed as failed, and shows a spec track as one stage", async () => {
    const { base, paths } = await consoleCtx();
    await claim(paths, 63, { stage: "fix" });
    await writeUsageRecord(paths, { ...usage("63-review-1-20261122T090100", 63, "review", "2026-11-22T09:01:00Z", 1), outcome: "failed" });
    await claim(paths, 64, { stage: "spec", track: "spec" }, "2026-11-22T09:30:00Z");
    const s = await buildConsoleState(base);
    expect(names(s.current[0])).toBe("plan:done implement:done verify:done review:failed fix:running merge:pending");
    expect(names(s.current[1])).toBe("spec:running");
    expect(validate("console-state", s)).toEqual({ ok: true });
  });
  it("reports the agent's summary and its last run with the outcome", async () => {
    const { base, paths } = await consoleCtx();
    await writeAgentState(paths, "audit", { last_run: { at: "2026-11-22T06:00:00Z", run_id: "r", outcome: "failed" }, next_run: null, pending_events: [], paused: false, paused_by: null, failures: 1, summary: "Reviews actions" });
    const s = await buildConsoleState({ ...base, registry: { audit: {} as never, fresh: {} as never } });
    expect(s.agents.find((a) => a.name === "audit")).toMatchObject({ summary: "Reviews actions", last_run: { at: "2026-11-22T06:00:00Z", outcome: "failed" } });
    expect(s.agents.find((a) => a.name === "fresh")).toMatchObject({ summary: "", last_run: null });
    expect(validate("console-state", s)).toEqual({ ok: true });
  });
  it("marks the option a recommendation names", async () => {
    const { base, paths } = await consoleCtx();
    const q = { kind: "product", question: "Which?", options: [{ label: "Wait", cost: "a day" }, { label: "Ship now", cost: "risk" }], recommendation: "Ship now, because it is cheap" };
    writeFileSync(paths.questionsLog, JSON.stringify({ issue: 5, at: "2026-11-20T00:00:00Z", event: "asked", asking_stage: "plan", question_comment_id: 11, question: q }) + "\n");
    expect((await buildConsoleState(base)).questions[0].options).toEqual([{ label: "Wait", cost: "a day", recommended: false }, { label: "Ship now", cost: "risk", recommended: true }]);
  });
});

import { readdirSync } from "node:fs";
import { record } from "../src/events/store.ts";
import { openIndex } from "../src/events/index.ts";

describe("stage statuses from the chain's trail (spec 221 AC-1 to AC-3)", () => {
  const run = (issue: number, stage: string, started_at: string, outcome: "ok" | "failed" = "ok") => ({
    run_id: `${issue}-${stage}-1-${started_at.replace(/[-:]/g, "").slice(0, 15)}`, issue, stage, attempt: 1, outcome, harness: "claude" as const, model: "m", cost_usd: 1,
    input_tokens: 1, output_tokens: 1, cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, tool_calls: 1, wall_seconds: 5, started_at, ended_at: started_at, events_path: "x",
  });
  const at = (m: number) => new Date(Date.UTC(2026, 10, 22, 8, m)).toISOString();
  const names = (c: { stages: { name: string; status: string }[] }) => c.stages.map((x) => `${x.name}:${x.status}`).join(" ");
  /** Records the trail's transitions one minute apart from 08:00, creates the index, and writes the claim at its stage. */
  async function chain(paths: ReturnType<typeof statePaths>, issue: number, stage: string, hops: string[], claimedAt = 0, index = true) {
    for (let i = 1; i < hops.length; i++) await record(paths, "chain.transition", at(i), { from: hops[i - 1], to: hops[i], event: "x", attempt: 1, fixes: 0, track: "issue", rescue: false }, { issue });
    if (index) openIndex(paths).close();
    const started = at(claimedAt);
    await writeClaim(paths, { issue, state: { ...initialChainState(issue), track: "issue", stage } as never, worktree: "/w", started_at: started, last_activity_at: started, run_id: null });
  }
  const rows: [string, string, string[], string, number?][] = [
    ["verify red, fix", "fix", ["claimed", "plan", "implement", "verify", "fix"], "done done failed pending running pending"],
    ["verify, review, fix", "fix", ["claimed", "plan", "implement", "verify", "review", "fix"], "done done done done running pending"],
    ["a second verify red", "fix", ["claimed", "plan", "implement", "verify", "review", "fix", "verify", "fix"], "done done failed pending running pending"],
    ["review to merge", "merge", ["claimed", "plan", "implement", "verify", "review", "merge"], "done done done done pending running"],
    ["merge after fix", "merge", ["claimed", "plan", "implement", "verify", "fix", "verify", "review", "merge"], "done done done done pending running"],
    ["never enters implement", "review", ["claimed", "plan", "verify", "review"], "done pending done running pending pending"],
    ["resumed after a pause", "fix", ["claimed", "plan", "implement", "verify", "review", "paused", "review", "fix"], "done done done done running pending", 6],
    ["resumed after a block", "review", ["claimed", "plan", "implement", "verify", "fix", "verify", "blocked", "verify", "review"], "done done done running pending pending", 7],
  ];
  const expected = (cells: string) => cells.split(" ").map((st, i) => `${["plan", "implement", "verify", "review", "fix", "merge"][i]}:${st}`).join(" ");
  for (const [title, stage, hops, cells, claimedAt] of rows) {
    it(`AC-1: ${title}`, async () => {
      const { base, paths } = await consoleCtx();
      await chain(paths, 70, stage, hops, claimedAt);
      const s = await buildConsoleState(base);
      expect(names(s.current[0])).toBe(expected(cells));
      expect(validate("console-state", s)).toEqual({ ok: true });
    });
  }
  it("AC-1: a review whose newest run failed before fix reads failed", async () => {
    const { base, paths } = await consoleCtx();
    await chain(paths, 71, "fix", ["claimed", "plan", "implement", "verify", "review", "fix"]);
    await writeUsageRecord(paths, run(71, "review", at(4), "ok"));
    await writeUsageRecord(paths, run(71, "review", at(5), "failed"));
    expect(names((await buildConsoleState(base)).current[0])).toBe(expected("done done done failed running pending"));
  });
  it("AC-1: the runs counted start at the chain's start, not at a resumed claim's", async () => {
    const { base, paths } = await consoleCtx();
    await chain(paths, 72, "fix", ["claimed", "plan", "implement", "verify", "review", "paused", "review", "fix"], 6);
    await writeUsageRecord(paths, run(72, "plan", at(1), "failed"));
    expect(names((await buildConsoleState(base)).current[0])).toBe(expected("failed done done done running pending"));
  });
  it("AC-2: an index that cannot be loaded gives the earlier statuses, without an error", async () => {
    const { base, paths } = await consoleCtx();
    await chain(paths, 73, "fix", ["claimed", "plan", "implement", "verify", "fix"]);
    await writeUsageRecord(paths, run(73, "review", "2026-11-22T09:01:00Z", "failed"));
    mkdirSync(join(paths.events, "2026-01.jsonl"));
    writeFileSync(join(paths.events, "2026-01.jsonl", "f"), "x");
    const s = await buildConsoleState(base);
    expect(names(s.current[0])).toBe(expected("done done done failed running pending"));
    expect(validate("console-state", s)).toEqual({ ok: true });
  });
  it("AC-2: without an index file, or with no transition from claimed, the earlier statuses", async () => {
    const { base, paths } = await consoleCtx();
    await chain(paths, 74, "fix", ["claimed", "plan", "implement", "verify", "fix"], 0, false);
    expect(names((await buildConsoleState(base)).current[0])).toBe(expected("done done done done running pending"));
    const second = await consoleCtx();
    await chain(second.paths, 75, "fix", ["paused", "fix"]);
    expect(names((await buildConsoleState(second.base)).current[0])).toBe(expected("done done done done running pending"));
  });
  it("AC-2: an index file that is not a database is rebuilt from the store, so AC-1 applies", async () => {
    const { base, paths } = await consoleCtx();
    await chain(paths, 76, "fix", ["claimed", "plan", "implement", "verify", "fix"], 0, false);
    writeFileSync(paths.eventsIndex, "not a database, just text that is long enough to not be empty");
    expect(names((await buildConsoleState(base)).current[0])).toBe(expected("done done failed pending running pending"));
  });
  it("AC-3: the snapshot is valid and the event store's files are unchanged by the build", async () => {
    const { base, paths } = await consoleCtx();
    await chain(paths, 77, "fix", ["claimed", "plan", "implement", "verify", "fix"]);
    const months = () => readdirSync(paths.events).filter((f) => f.endsWith(".jsonl")).map((f) => [f, readFileSync(join(paths.events, f), "utf8")]);
    const before = months();
    expect(before.length).toBeGreaterThan(0);
    const s = await buildConsoleState(base);
    expect(validate("console-state", s)).toEqual({ ok: true });
    expect(months()).toEqual(before);
    expect(s.current[0]).toMatchObject({ issue: 77, stage: "fix", model: "", cost_usd: 0 });
    // Spec 368 AC-3: the returned start is the chain's start (the transition from claimed at 08:01) and elapsed counts from it.
    expect(s.current[0]).toMatchObject({ started_at: at(1), elapsed_s: 119 * 60 });
  });
  it("spec 368 AC-5: with several active tracks one build opens the index once and leaves claims and event months byte-identical", async () => {
    const { base, paths } = await consoleCtx();
    await chain(paths, 78, "fix", ["claimed", "plan", "implement", "verify", "fix"], 6);
    for (const [issue, track] of [[79, "spec"], [80, "design"]] as const) {
      await record(paths, "chain.transition", at(2), { from: "claimed", to: track, event: "x", attempt: 1, fixes: 0, track, rescue: false }, { issue });
      await writeClaim(paths, { issue, state: { ...initialChainState(issue), track, stage: track } as never, worktree: "/w", started_at: at(9), last_activity_at: at(9), run_id: null });
    }
    openIndex(paths).close();
    const files = (dir: string) => readdirSync(dir).sort().map((f) => [f, readFileSync(join(dir, f), "utf8")]);
    const before = [files(paths.events), files(paths.claims)];
    vi.mocked(openIndex).mockClear();
    const s = await buildConsoleState(base);
    expect(vi.mocked(openIndex)).toHaveBeenCalledTimes(1);
    expect(s.current.map((c) => [c.issue, c.started_at, c.elapsed_s])).toEqual([[78, at(1), 119 * 60], [79, at(2), 118 * 60], [80, at(2), 118 * 60]]);
    expect(validate("console-state", s)).toEqual({ ok: true });
    expect([files(paths.events), files(paths.claims)]).toEqual(before);
  });
  it("spec 368 AC-5: a fresh claimed->plan at the same instant leaves the earlier stage statuses as the store order gives them", async () => {
    const { base, paths } = await consoleCtx();
    const hop = (t: string, from: string, to: string) => record(paths, "chain.transition", t, { from, to, event: "x", attempt: 1, fixes: 0, track: "issue", rescue: false }, { issue: 81 });
    await hop(at(1), "claimed", "plan");
    await hop(at(1), "plan", "implement");
    await hop(at(1), "claimed", "plan");
    await hop(at(2), "plan", "verify");
    openIndex(paths).close();
    await writeClaim(paths, { issue: 81, state: { ...initialChainState(81), track: "issue", stage: "review" } as never, worktree: "/w", started_at: at(3), last_activity_at: at(3), run_id: null });
    expect(names((await buildConsoleState(base)).current[0])).toBe(expected("done pending done running pending pending"));
  });
});

interface Statement { Sid: string; Effect: string; Action: string | string[]; Resource: string | string[]; Condition?: Record<string, Record<string, string>> }
const list = (v: string | string[]) => (Array.isArray(v) ? v : [v]);
const SERVICE_OF: Record<string, string> = { S3: "s3", CloudFront: "cloudfront", DynamoDB: "dynamodb", IAM: "iam", Lambda: "lambda", ApiGatewayV2: "apigateway" };

describe("console/infra/pipeline-policy.json (spec 129 AC-1)", () => {
  const policy = () => (JSON.parse(readFileSync("console/infra/pipeline-policy.json", "utf8")) as { Version: string; Statement: Statement[] });
  const allows = () => policy().Statement.filter((s) => s.Effect === "Allow");
  const granted = () => new Set(allows().flatMap((s) => list(s.Action).map((a) => a.split(":")[0])));
  const serviceOf = (type: string) => SERVICE_OF[type.split("::")[1]!];

  it("names the service of every resource type in the stack", () => {
    const types = [...readFileSync("console/infra/stack.yaml", "utf8").matchAll(/^\s*Type:\s*(AWS::\S+)/gm)].map((m) => m[1]!);
    expect(types.length).toBeGreaterThan(10);
    for (const type of types) {
      expect(serviceOf(type), `${type} is outside the table`).toBeDefined();
      expect(granted(), type).toContain(serviceOf(type));
    }
    expect(serviceOf("AWS::SQS::Queue")).toBeUndefined();
  });

  it("has a statement for every service deploy.ts calls", () => {
    const source = readFileSync("tools/scheduler/src/console/deploy.ts", "utf8");
    // The first word of each argument list handed to the aws wrapper.
    const called = new Set([...source.matchAll(/(?:\.run|\.runText)\(\[\s*"([a-z0-9-]+)"/g)].map((m) => m[1]!));
    expect([...called]).toEqual(expect.arrayContaining(["cloudformation", "s3", "lambda", "cloudfront"]));
    for (const service of [...called, "ssm"]) expect(granted(), service).toContain(service);
  });

  it("holds no wildcard, scopes IAM to the console's role and never reads the secret", () => {
    for (const s of policy().Statement) {
      const actions = list(s.Action);
      for (const a of actions) {
        expect(["*", "iam:*"]).not.toContain(a);
        // An action pattern that would match either read of the client secret.
        const pattern = new RegExp(`^${a.replace(/\*/g, ".*").replace(/\?/g, ".")}$`, "i");
        for (const read of ["ssm:GetParameter", "ssm:GetParameters"]) expect(pattern.test(read), `${s.Sid}: ${a}`).toBe(false);
      }
      if (actions.some((a) => a.startsWith("iam:"))) {
        for (const r of list(s.Resource)) expect(r).toMatch(/^arn:aws:iam::\d{12}:role\/panelator-console\*$/);
      }
      if (actions.includes("iam:PassRole")) expect(s.Condition).toEqual({ StringEquals: { "iam:PassedToService": "lambda.amazonaws.com" } });
    }
    expect(allows().some((s) => list(s.Action).includes("iam:PassRole"))).toBe(true);
  });

  it("names the account and region of agents/scheduler.yaml", () => {
    const aws = (parseYaml(readFileSync("agents/scheduler.yaml", "utf8")) as { aws: { account_id: string; region: string } }).aws;
    const arns = policy().Statement.flatMap((s) => list(s.Resource)).filter((r) => r.startsWith("arn:"));
    expect(arns.length).toBeGreaterThan(5);
    for (const arn of arns) {
      const [, , , region, account] = arn.split(":");
      if (region) expect(region, arn).toBe(aws.region);
      if (account) expect(account, arn).toBe(aws.account_id);
    }
  });
});

describe("a failed console deploy (spec 129 AC-3)", () => {
  const ev = (id: string, logical: string, status: string, reason?: string) => ({ EventId: id, Timestamp: "2026-11-10T12:00:01Z", ResourceType: "AWS::IAM::Role", LogicalResourceId: logical, ResourceStatus: status, ResourceStatusReason: reason });
  const events = { StackEvents: [
    ev("4", "panelator-console", "ROLLBACK_COMPLETE"),
    ev("3", "Table", "CREATE_FAILED", "Resource creation cancelled"),
    ev("2", "ApiRole", "CREATE_FAILED", "not authorized to perform: iam:CreateRole"),
    ev("1", "OldThing", "CREATE_FAILED", "an earlier attempt"),
  ] };
  const stackWith = (status: string) => JSON.stringify({ Stacks: [{ StackStatus: status, Outputs: stackJson.Stacks[0].Outputs }] });
  const world = async () => {
    const w = await awsWorld({ cap: 100 });
    const printed: string[] = [];
    const fixture = (name: string, text = "") => writeFileSync(join(w.dir, "fixtures", name), text);
    const deploy = (clientId = "") => deployConsole({ ctx: w.ctx, maintainer: "me", clientId, credentialsPath: join(w.dir, "cred", "console.json"), templatePath: "t.yaml", build: async () => ({ appDir: "/tmp/app", lambdaZip: "/tmp/l.zip" }), print: (l) => printed.push(l), source: async () => SOURCE });
    const open = () => (existsSync(w.ctx.paths.awsLedger) ? (JSON.parse(readFileSync(w.ctx.paths.awsLedger, "utf8")).reservations as { released_at: string | null }[]).filter((r) => r.released_at === null).length : 0);
    const commands = () => w.calls().map((c) => c.slice(0, 2).join(" "));
    return { w, printed, fixture, deploy, open, commands };
  };

  it.each([["no stack", null], ["a ROLLBACK_COMPLETE stack", "ROLLBACK_COMPLETE"]])("prints the failed resource and releases the reservation it made when the first create leaves %s", async (_n, after) => {
    const t = await world();
    t.fixture("fail-deploy");
    t.fixture("events.json", JSON.stringify({ StackEvents: events.StackEvents.slice(0, 3) }));
    if (after) t.fixture("stack-after.json", stackWith(after));
    await expect(t.deploy()).rejects.toThrow(/cloudformation deploy failed/);
    expect(t.printed).toEqual(["CREATE_FAILED: AWS::IAM::Role ApiRole: not authorized to perform: iam:CreateRole"]);
    expect(t.open()).toBe(0);
  });

  it("keeps a reservation that existed before, and lists only this attempt's events", async () => {
    const t = await world();
    t.fixture("stack.json", stackWith("CREATE_COMPLETE"));
    await t.deploy();
    t.printed.length = 0;
    t.fixture("fail-deploy");
    t.fixture("events-before.json", JSON.stringify({ StackEvents: [events.StackEvents[3]] }));
    t.fixture("events.json", JSON.stringify(events));
    await expect(t.deploy()).rejects.toThrow();
    expect(t.printed).toEqual(["CREATE_FAILED: AWS::IAM::Role ApiRole: not authorized to perform: iam:CreateRole"]);
    expect(t.open()).toBe(3);
  });

  it("keeps the reservation when the failure leaves the stack in another state", async () => {
    const t = await world();
    t.fixture("fail-deploy");
    t.fixture("events.json", JSON.stringify(events));
    t.fixture("stack-after.json", stackWith("UPDATE_ROLLBACK_COMPLETE"));
    await expect(t.deploy()).rejects.toThrow();
    expect(t.open()).toBe(3);
  });

  it("prints the deploy's own error when the events cannot be read", async () => {
    const t = await world();
    t.fixture("fail-deploy");
    await expect(t.deploy()).rejects.toThrow(/Failed to create/);
    expect(t.printed).toHaveLength(1);
    expect(t.printed[0]).toContain("Failed to create/update the stack.");
  });

  it("deletes a ROLLBACK_COMPLETE stack and waits before it deploys", async () => {
    const t = await world();
    t.fixture("stack.json", stackWith("ROLLBACK_COMPLETE"));
    await t.deploy();
    const c = t.commands();
    expect(c.indexOf("cloudformation delete-stack")).toBeGreaterThan(-1);
    expect(c.indexOf("cloudformation wait")).toBeGreaterThan(c.indexOf("cloudformation delete-stack"));
    expect(c.indexOf("cloudformation deploy")).toBeGreaterThan(c.indexOf("cloudformation wait"));
  });

  it("refuses a client id while the secret is not stored, changing nothing and never reading it", async () => {
    const t = await world();
    t.fixture("no-secret");
    await expect(t.deploy("cid")).rejects.toThrow(/client secret is not stored.*aws ssm put-parameter --name \/panelator\/console\/github_client_secret --type SecureString.*--profile panelator-delivery --region us-east-2/s);
    expect(t.open()).toBe(0);
    expect(t.commands().filter((c) => c.startsWith("cloudformation"))).toEqual([]);
    expect(t.commands()).toContain("ssm describe-parameters");
    expect(t.commands().filter((c) => c.startsWith("ssm get-"))).toEqual([]);
  });

  describe("that stops before the launch (spec 322)", () => {
    afterEach(() => Object.assign(ledgerFault, { reserve: null, release: null, released: [] }));
    const denied = "An error occurred (AccessDenied): User is not authorized to perform: cloudformation:DescribeStacks";
    type World = Awaited<ReturnType<typeof world>>;
    type Row = { id: string; what: string; released_at: string | null };
    const openRows = (t: World) => (JSON.parse(readFileSync(t.w.ctx.paths.awsLedger, "utf8")).reservations as Row[]).filter((r) => r.released_at === null);
    const openWhats = (t: World) => openRows(t).map((r) => r.what);
    const parts = CONSOLE_PARTS.map((p) => p.what);
    const seed = (t: World, what: string) => writeFile(t.w.ctx.paths.awsLedger, JSON.stringify({ reservations: [{ id: "BEFORE", what, expected_monthly_usd: 0.8, why: "the console is the maintainer's interface", by: "console deploy", at: "2026-11-01T00:00:00Z", released_at: null }] }));
    const refused = (t: World) => t.fixture("fail-cf", denied);
    const failedDelete = (t: World) => {
      t.fixture("stack.json", stackWith("ROLLBACK_COMPLETE"));
      t.fixture("fail-delete");
    };

    it.each<[string, (t: World) => void, RegExp]>([
      ["describe-stacks is refused", refused, /not authorized to perform: cloudformation:DescribeStacks/],
      ["delete-stack fails", failedDelete, /delete-stack failed/],
      ["the wait for the deletion fails", (t) => {
        t.fixture("stack.json", stackWith("ROLLBACK_COMPLETE"));
        t.fixture("fail-wait");
      }, /wait failed/],
      ["the credentials file is not JSON", (t) => {
        mkdirSync(join(t.w.dir, "cred"));
        writeFileSync(join(t.w.dir, "cred", "console.json"), "not json");
      }, /JSON/],
      ["reserving a later part throws", () => { ledgerFault.reserve = parts[2]; }, /the ledger cannot be written/],
    ])("releases what it reserved when %s", async (_n, arrange, reason) => {
      const t = await world();
      arrange(t);
      await expect(t.deploy()).rejects.toThrow(reason);
      expect(openWhats(t)).toEqual([]);
      expect(t.commands()).not.toContain("cloudformation deploy");
    });

    it("releases only what it reserved, leaving a part that was open", async () => {
      const t = await world();
      await seed(t, parts[0]);
      refused(t);
      await expect(t.deploy()).rejects.toThrow(/DescribeStacks/);
      expect(openWhats(t)).toEqual([parts[0]]);
    });

    it.each([["a refused describe-stacks", refused], ["a failed delete", failedDelete]])("keeps the earlier reservation through %s", async (_n, arrange) => {
      const t = await world();
      await seed(t, EARLIER_CONSOLE_WHAT);
      arrange(t);
      await expect(t.deploy()).rejects.toThrow();
      expect(openWhats(t)).toEqual([EARLIER_CONSOLE_WHAT]);
    });

    it("keeps the parts and launches nothing when the earlier reservation cannot be released", async () => {
      const t = await world();
      await seed(t, EARLIER_CONSOLE_WHAT);
      ledgerFault.release = (id) => id === "BEFORE";
      await expect(t.deploy()).rejects.toThrow(/the ledger is locked/);
      expect(openWhats(t)).toEqual([EARLIER_CONSOLE_WHAT, ...parts]);
      expect(t.commands()).not.toContain("cloudformation deploy");
    });

    it("tries every release and throws the refusal when the releases throw", async () => {
      const t = await world();
      refused(t);
      ledgerFault.release = () => true;
      await expect(t.deploy()).rejects.toThrow(/DescribeStacks/);
      expect(ledgerFault.released).toEqual(openRows(t).map((r) => r.id));
      expect(t.printed).toHaveLength(3);
      for (const [i, what] of parts.entries()) {
        expect(t.printed[i]).toContain(what);
        expect(t.printed[i]).toContain("the ledger is locked");
      }
    });

    it.each([["no stack", null], ["a ROLLBACK_COMPLETE stack", "ROLLBACK_COMPLETE"]])("leaves nothing open when the next first create fails and leaves %s", async (_n, after) => {
      const t = await world();
      refused(t);
      await expect(t.deploy()).rejects.toThrow(/DescribeStacks/);
      rmSync(join(t.w.dir, "fixtures", "fail-cf"));
      t.fixture("fail-deploy");
      if (after) t.fixture("stack-after.json", stackWith(after));
      await expect(t.deploy()).rejects.toThrow(/cloudformation deploy failed/);
      expect(openWhats(t)).toEqual([]);
    });

    it("leaves each part open once when the next deploy succeeds", async () => {
      const t = await world();
      refused(t);
      await expect(t.deploy()).rejects.toThrow(/DescribeStacks/);
      rmSync(join(t.w.dir, "fixtures", "fail-cf"));
      t.fixture("stack.json", stackWith("CREATE_COMPLETE"));
      await t.deploy();
      expect(openWhats(t)).toEqual(parts);
    });
  });
});

describe("console check (spec 129 AC-4)", () => {
  const url = "https://c.example";
  type Answers = Partial<Record<"index" | "anonymous" | "put" | "changes" | "login", () => Response>>;
  const redirect = (clientId: string) => new Response(null, { status: 302, headers: { location: `https://github.com/login/oauth/authorize?client_id=${clientId}&state=x` } });
  const run = async (o: { clientId?: string; answers?: Answers; readKey?: () => Promise<string> } = {}) => {
    const clientId = o.clientId ?? "cid";
    const calls: { url: string; init: RequestInit }[] = [];
    const defaults: Required<Answers> = {
      index: () => new Response("<!doctype html>", { headers: { "content-type": "text/html" } }),
      anonymous: () => new Response("sign in", { status: 401 }),
      put: () => new Response('{"ok":true}'),
      changes: () => new Response(JSON.stringify({ changes: [{ id: 8 }] })),
      login: () => (clientId ? redirect(clientId) : new Response("sign-in is not configured", { status: 503 })),
    };
    const answers = { ...defaults, ...o.answers };
    const fetch = async (u: string, init: RequestInit = {}) => {
      calls.push({ url: u, init });
      const path = new URL(u).pathname;
      if (path === "/") return answers.index();
      if (path === "/state") return init.method === "PUT" ? answers.put() : answers.anonymous();
      return path === "/changes" ? answers.changes() : answers.login();
    };
    const out = await checkConsole({ url, clientId, fetch, readKey: o.readKey ?? (async () => SECRET), build: async () => ({ generated_at: "now" }), cursor: async () => 7 });
    expect(out.lines.join("\n")).not.toContain(SECRET);
    expect(calls.map((c) => c.url).join("\n")).not.toContain(SECRET);
    return { ...out, calls };
  };
  const failed = (lines: string[]) => lines.flatMap((l, i) => (l.startsWith("failed") ? [i + 1] : []));

  it("passes all five checks, sending the key only where the scheduler's routes take it", async () => {
    const out = await run();
    expect(out.ok).toBe(true);
    expect(out.lines).toHaveLength(5);
    expect(out.lines.every((l) => l.startsWith("ok  "))).toBe(true);
    const auth = out.calls.map((c) => (c.init.headers as Record<string, string> | undefined)?.authorization);
    expect(auth).toEqual([undefined, undefined, `Bearer ${SECRET}`, `Bearer ${SECRET}`, undefined]);
    expect(out.calls[3]!.url).toBe(`${url}/changes?after=7&wait=1`);
    expect(out.calls[4]!.init.redirect).toBe("manual");
  });
  it("reports sign-in as not configured yet without a client id", async () => {
    const out = await run({ clientId: "" });
    expect(out.ok).toBe(true);
    expect(out.lines[4]).toBe("ok  GET /auth/login: 503 (sign-in not configured yet)");
  });
  it.each<[number, string, Answers]>([
    [1, "the site is not HTML", { index: () => new Response("{}", { headers: { "content-type": "application/json" } }) }],
    [2, "an anonymous request gets the snapshot", { anonymous: () => new Response('{"snapshot":{}}') }],
    [3, "the push is refused", { put: () => new Response("key required", { status: 401 }) }],
    [4, "the changes are not a list", { changes: () => new Response("{}") }],
    [5, "sign-in sends another client id", { login: () => redirect("other") }],
  ])("fails check %i when %s", async (n, _what, answers) => {
    const out = await run({ answers });
    expect(out.ok).toBe(false);
    expect(failed(out.lines)).toEqual([n]);
  });
  it("fails checks 3 and 4 without a key file, and keeps the key out of a thrown error", async () => {
    const none = await run({ readKey: async () => { throw new Error("ENOENT console.json"); } });
    expect(failed(none.lines)).toEqual([3, 4]);
    expect(none.lines[2]).toContain("no API key: ENOENT console.json");
    const thrown = await run({ answers: { put: () => { throw new Error(`bad header Bearer ${SECRET}`); } } });
    expect(thrown.lines[2]).toBe("failed  PUT /state: bad header Bearer <key>");
  });
  it("the command exits non-zero without a URL from the flag or the block", async () => {
    const root = mkdtempSync(join(tmpdir(), "console-check-"));
    const config = join(root, "config.json");
    writeFileSync(config, JSON.stringify({ repo: "o/r", maintainer: "m", state_dir: join(root, "state"), app: { id: 1, installation_id: 1, private_key_path: join(root, "key.pem"), bot_login: "bot[bot]" }, credentials: { dir: join(root, "credentials") } }));
    const r = spawnSync(process.execPath, ["tools/scheduler/bin/scheduler.ts", "console", "check", "--config", config], { encoding: "utf8", timeout: 25_000, env: { ...process.env, HOME: root } });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("no console URL");
  }, 30_000);
});

describe("buildConsoleState: blocked (spec 282 AC-2)", () => {
  const sha = "a".repeat(40);
  const rec = (issue: number, since: string, condition: Parameters<typeof writeBlockedRecord>[1]["condition"], extra: object = {}, blocks?: number) => ({
    issue, state: { ...blockedChainState(issue), stage: "blocked" as const, track: "spec" as const, ...(blocks === undefined ? {} : { blocked: { on: condition, since, check: null, main_sha: null, blocks } }) },
    worktree: "/w", since, condition, pr: { number: 100 + issue, head_sha: sha }, ...extra,
  });

  it("is [] with no record", async () => {
    const { base } = await consoleCtx();
    const s = await buildConsoleState(base);
    expect(s.blocked).toEqual([]);
    expect(s.waiting).toEqual([]);
    expect(validate("console-state", s)).toEqual({ ok: true });
  });

  it("carries one entry per record, oldest first, with waits_on for each kind", async () => {
    const { base, paths } = await consoleCtx();
    await writeBlockedRecord(paths, rec(3, "2026-11-22T08:00:00Z", { kind: "board", main_sha: sha }));
    await writeBlockedRecord(paths, rec(1, "2026-11-22T07:00:00Z", { kind: "main_green", check: "test", main_sha: sha }, {}, 2));
    await writeBlockedRecord(paths, rec(2, "2026-11-22T07:30:00Z", { kind: "paths", paths: ["a.yml", "b.yml"], main_sha: sha }, { ended: { at: "2026-11-22T09:00:00Z", main_sha: sha } }, 1));
    const s = await buildConsoleState({ ...base, issues: () => new Map([[1, { title: "One", class: "tooling" }]]) });
    expect(s.blocked).toEqual([
      { issue: 1, title: "One", track: "spec", pr: 101, since: "2026-11-22T07:00:00Z", kind: "main_green", waits_on: "test", blocks: 2 },
      { issue: 2, title: "", track: "spec", pr: 102, since: "2026-11-22T07:30:00Z", kind: "paths", waits_on: "a.yml, b.yml", blocks: 1, ended_at: "2026-11-22T09:00:00Z" },
      { issue: 3, title: "", track: "spec", pr: 103, since: "2026-11-22T08:00:00Z", kind: "board", waits_on: "test board", blocks: 0 },
    ]);
    expect(validate("console-state", s)).toEqual({ ok: true });
  });

  it("leaves out a record with the issues condition and no pr (spec 390 AC-3)", async () => {
    const { base, paths } = await consoleCtx();
    await writeBlockedRecord(paths, rec(3, "2026-11-22T08:00:00Z", { kind: "board", main_sha: sha }));
    await writeBlockedRecord(paths, rec(1, "2026-11-22T07:00:00Z", { kind: "main_green", check: "test", main_sha: sha }, {}, 2));
    await writeBlockedRecord(paths, rec(2, "2026-11-22T07:30:00Z", { kind: "paths", paths: ["a.yml"], main_sha: sha }, {}, 1));
    const { pr: _pr, ...wait } = rec(4, "2026-11-22T09:00:00Z", { kind: "issues", issues: [5], main_sha: sha });
    await writeBlockedRecord(paths, wait);
    const s = await buildConsoleState(base);
    expect(s.blocked.map((b) => b.issue)).toEqual([1, 2, 3]);
    expect(s.waiting).toEqual([{ issue: 4, title: "", track: expect.any(String), since: "2026-11-22T09:00:00Z", waits_for: [{ issue: 5, title: "" }] }]);
    expect(validate("console-state", s)).toEqual({ ok: true });
  });

  it("lists waits with pr, ended_at and abandoned, in order (spec 538 AC-1)", async () => {
    const { base, paths } = await consoleCtx();
    await writeBlockedRecord(paths, rec(1, "2026-11-22T07:00:00Z", { kind: "board", main_sha: sha }));
    await writeBlockedRecord(paths, { ...rec(9, "2026-11-22T08:00:00Z", { kind: "issues", issues: [7, 3], main_sha: sha }), ended: { at: "2026-11-23T00:00:00Z", main_sha: sha, by: "abandoned", abandoned: [3] } });
    await writeBlockedRecord(paths, { ...rec(8, "2026-11-22T08:00:00Z", { kind: "issues", issues: [2], main_sha: sha }), ended: { at: "2026-11-23T01:00:00Z", main_sha: sha, by: "age" } });
    const { pr: _pr, ...wait } = rec(6, "2026-11-22T06:00:00Z", { kind: "issues", issues: [2], main_sha: sha });
    await writeBlockedRecord(paths, wait);
    const s = await buildConsoleState(base);
    expect(s.waiting.map((w) => w.issue)).toEqual([6, 8, 9]);
    expect(s.waiting[0]).not.toHaveProperty("pr");
    expect(s.waiting[1]).toMatchObject({ ended_at: "2026-11-23T01:00:00Z" });
    expect(s.waiting[1]).not.toHaveProperty("abandoned");
    expect(s.waiting[2]).toMatchObject({ pr: expect.any(Number), abandoned: [3], waits_for: [{ issue: 7, title: "" }, { issue: 3, title: "" }] });
    expect(s.blocked.map((b) => b.issue)).toEqual([1]);
    expect(validate("console-state", s)).toEqual({ ok: true });
    const cut = fitSnapshot({ ...s, actions: Array.from({ length: 50 }, (_, i) => ({ id: i, pad: "x".repeat(100) })) }, 2000);
    expect(cut.waiting).toEqual(s.waiting);
  });

  it("gives whole waiting entries with titles from the issues map (spec 538 AC-1)", async () => {
    const { base, paths } = await consoleCtx();
    await writeBlockedRecord(paths, { ...rec(9, "2026-11-22T08:00:00Z", { kind: "issues", issues: [7, 3], main_sha: sha }), ended: { at: "2026-11-23T00:00:00Z", main_sha: sha, by: "abandoned", abandoned: [3] } });
    const { pr: _pr, ...wait } = rec(6, "2026-11-22T06:00:00Z", { kind: "issues", issues: [2], main_sha: sha });
    await writeBlockedRecord(paths, wait);
    const titles = new Map([[6, "Six"], [9, "Nine"], [7, "Seven"], [3, "Three"], [2, "Two"]].map(([n, t]) => [n as number, { title: t as string, class: "tooling" }]));
    const s = await buildConsoleState({ ...base, issues: () => titles });
    expect(s.waiting).toEqual([
      { issue: 6, title: "Six", track: "spec", since: "2026-11-22T06:00:00Z", waits_for: [{ issue: 2, title: "Two" }] },
      { issue: 9, title: "Nine", track: "spec", since: "2026-11-22T08:00:00Z", waits_for: [{ issue: 7, title: "Seven" }, { issue: 3, title: "Three" }], pr: 109, ended_at: "2026-11-23T00:00:00Z", abandoned: [3] },
    ]);
    expect(validate("console-state", s)).toEqual({ ok: true });
  });

  it("is [] when a record cannot be read", async () => {
    const { base, paths } = await consoleCtx();
    writeFileSync(join(paths.blocked, "5.json"), "{ not json");
    const s = await buildConsoleState(base);
    expect(s.blocked).toEqual([]);
    expect(s.waiting).toEqual([]);
  });

  it("is never cut by fitSnapshot", async () => {
    const { base, paths } = await consoleCtx();
    await writeBlockedRecord(paths, rec(1, "2026-11-22T07:00:00Z", { kind: "main_green", check: "test", main_sha: sha }));
    const s = await buildConsoleState(base);
    const big = { ...s, actions: Array.from({ length: 50 }, (_, i) => ({ id: i, pad: "x".repeat(100) })) };
    const cut = fitSnapshot(big, 2000);
    expect(cut.blocked).toEqual(s.blocked);
  });
});

describe("consoleSource and the deploy record (spec 324 AC-1, AC-2)", () => {
  const repo = () => {
    const dir = mkdtempSync(join(tmpdir(), "console-source-"));
    git(dir, "init", "-q");
    mkdirSync(join(dir, "console"));
    writeFileSync(join(dir, "console", "a.txt"), "a\n");
    writeFileSync(join(dir, "other.txt"), "o\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-qm", "one");
    return dir;
  };
  const head = (dir: string) => ({ commit: git(dir, "rev-parse", "HEAD").trim(), console_tree: git(dir, "rev-parse", "HEAD:console").trim() });

  it("gives the commit and console tree of a clean checkout, also with a change outside console/", async () => {
    const dir = repo();
    expect(await consoleSource(dir)).toEqual(head(dir));
    writeFileSync(join(dir, "other.txt"), "changed\n");
    writeFileSync(join(dir, "new.txt"), "new\n");
    expect(await consoleSource(dir)).toEqual(head(dir));
  });

  it("is null with a modified or an untracked file under console/, and outside a repository", async () => {
    const modified = repo();
    writeFileSync(join(modified, "console", "a.txt"), "changed\n");
    expect(await consoleSource(modified)).toBeNull();
    const untracked = repo();
    git(untracked, "config", "status.showUntrackedFiles", "no");
    writeFileSync(join(untracked, "console", "b.txt"), "b\n");
    expect(await consoleSource(untracked)).toBeNull();
    expect(await consoleSource(mkdtempSync(join(tmpdir(), "no-repo-")))).toBeNull();
  });

  it("reads a record, and gives null for a missing or a malformed one", async () => {
    const dir = mkdtempSync(join(tmpdir(), "console-record-"));
    const path = join(dir, "deploy.json");
    expect(await readDeployRecord(path)).toBeNull();
    for (const bad of ["{", "null", "[]", JSON.stringify({ commit: "abc", console_tree: "def", deployed_at: "x" }), JSON.stringify({ commit: "a".repeat(40) })]) {
      writeFileSync(path, bad);
      expect(await readDeployRecord(path), bad).toBeNull();
    }
    const record = { commit: "a".repeat(40), console_tree: "b".repeat(40), deployed_at: "2026-11-01T00:00:00.000Z" };
    writeFileSync(path, JSON.stringify(record));
    expect(await readDeployRecord(path)).toEqual(record);
  });
});

describe("summary fields of a resumed chain (spec 368)", () => {
  const rec = (issue: number, stage: string, started_at: string, over: Record<string, unknown> = {}) => ({
    run_id: `${issue}-${stage}-1-${started_at.replace(/[-:]/g, "").slice(0, 15)}`, issue, stage, attempt: 1, outcome: "ok" as const, harness: "claude" as const, model: "m1", cost_usd: 1,
    input_tokens: 1, output_tokens: 1, cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, tool_calls: 1, wall_seconds: 5, started_at, ended_at: started_at, events_path: "x", ...over,
  });
  const CHAIN = "2026-11-20T08:00:00Z";
  const RESUME = "2026-11-22T09:00:00Z";
  async function setup(issue: number, track: "issue" | "spec" | "design", opts: { chainAt?: string; resumeAt?: string; resumes?: number; stage?: string; index?: boolean } = {}) {
    const ctx = await consoleCtx();
    const { paths } = ctx;
    await record(paths, "chain.transition", opts.chainAt ?? CHAIN, { from: "claimed", to: "plan", event: "x", attempt: 1, fixes: 0, track, rescue: false }, { issue });
    if (opts.index !== false) openIndex(paths).close();
    const started = opts.resumeAt ?? RESUME;
    const stage = opts.stage ?? (track === "issue" ? "implement" : track);
    await writeClaim(paths, { issue, state: { ...initialChainState(issue), track, stage } as never, worktree: "/w", started_at: started, last_activity_at: started, run_id: null });
    return ctx;
  }
  for (const track of ["issue", "spec", "design"] as const) {
    for (const via of ["pause", "unblock"]) {
      it(`AC-1 to AC-3: ${via} on the ${track} track keeps chain cost, model, start and elapsed`, async () => {
        const issue = 100 + (track === "issue" ? 0 : track === "spec" ? 1 : 2);
        const { base, paths } = await setup(issue, track);
        await record(paths, "chain.transition", "2026-11-21T08:00:00Z", { from: "plan", to: via === "pause" ? "paused" : "blocked", event: "x", attempt: 1, fixes: 0, track, rescue: false }, { issue });
        await writeUsageRecord(paths, rec(issue, "plan", CHAIN, { cost_usd: 1.25, model: "m1" }));
        await writeUsageRecord(paths, rec(issue, "implement", "2026-11-20T07:59:59Z", { cost_usd: 50, model: "early" }));
        await writeUsageRecord(paths, rec(issue, "implement", "2026-11-20T08:05:00Z", { outcome: "failed", cost_usd: 0, model: "mf" }));
        await writeUsageRecord(paths, { ...rec(issue, "implement", "2026-11-20T08:06:00Z", { model: "mn" }), cost_usd: null } as never);
        const legacy = rec(issue, "implement", "2026-11-20T08:07:00Z", { model: "ml" }) as Record<string, unknown>;
        delete legacy.cost_usd;
        writeFileSync(join(paths.usage, `${legacy.run_id}.json`), JSON.stringify(legacy));
        await writeUsageRecord(paths, rec(issue, "verify", "2026-11-20T08:10:00Z", { cost_usd: 2, model: "m2" }));
        await writeUsageRecord(paths, rec(issue + 50, "plan", RESUME, { cost_usd: 9 }));
        let s = await buildConsoleState(base);
        expect(validate("console-state", s)).toEqual({ ok: true });
        expect(s.current[0]).toMatchObject({ issue, model: "m2", cost_usd: 3.25, started_at: CHAIN, elapsed_s: 180000 });
        await writeUsageRecord(paths, rec(issue, "review", "2026-11-22T09:10:00Z", { cost_usd: 0.75, model: "m3" }));
        s = await buildConsoleState(base);
        expect(s.current[0]).toMatchObject({ model: "m3", cost_usd: 4, started_at: CHAIN, elapsed_s: 180000 });
        expect((await listClaims(paths))[0].started_at).toBe(RESUME);
      });
    }
  }
  it("AC-1: a fresh chain excludes the preceding one; no usage reads empty and zero; the boundary is inclusive", async () => {
    const { base, paths } = await setup(110, "issue");
    await writeUsageRecord(paths, rec(110, "plan", "2026-11-21T00:00:00Z", { cost_usd: 5, model: "old" }));
    await record(paths, "chain.transition", "2026-11-21T12:00:00Z", { from: "claimed", to: "plan", event: "x", attempt: 1, fixes: 0, track: "issue", rescue: false }, { issue: 110 });
    let s = await buildConsoleState(base);
    expect(s.current[0]).toMatchObject({ model: "", cost_usd: 0, started_at: "2026-11-21T12:00:00Z" });
    await writeUsageRecord(paths, rec(110, "plan", "2026-11-21T12:00:00Z", { cost_usd: 2, model: "edge" }));
    s = await buildConsoleState(base);
    expect(s.current[0]).toMatchObject({ model: "edge", cost_usd: 2 });
  });
  it("AC-3: elapsed rounds to the second, a future start is zero, and current is ordered by returned starts", async () => {
    const a = await setup(120, "issue", { chainAt: "2026-11-22T09:59:59.600Z", resumeAt: "2026-11-22T09:00:00Z" });
    expect((await buildConsoleState(a.base)).current[0].elapsed_s).toBe(0);
    const f = await setup(121, "issue", { chainAt: "2026-11-23T00:00:00Z" });
    expect((await buildConsoleState(f.base)).current[0].elapsed_s).toBe(0);
    const o = await setup(122, "issue", { chainAt: "2026-11-22T08:00:00Z", resumeAt: "2026-11-22T09:50:00Z" });
    await record(o.paths, "chain.transition", "2026-11-21T08:00:00Z", { from: "claimed", to: "plan", event: "x", attempt: 1, fixes: 0, track: "spec", rescue: false }, { issue: 123 });
    openIndex(o.paths).close();
    await writeClaim(o.paths, { issue: 123, state: { ...initialChainState(123), track: "spec", stage: "spec" } as never, worktree: "/w", started_at: "2026-11-22T09:10:00Z", last_activity_at: "2026-11-22T09:10:00Z", run_id: null });
    expect((await buildConsoleState(o.base)).current.map((c) => c.issue)).toEqual([123, 122]);
  });
  it("AC-4: without usable history the claim's own start bounds all four fields", async () => {
    const mk = async (kind: string) => {
      const ctx = await setup(130, "issue", { index: kind !== "none" });
      if (kind === "unreadable") { mkdirSync(join(ctx.paths.events, "2026-01.jsonl")); writeFileSync(join(ctx.paths.events, "2026-01.jsonl", "f"), "x"); }
      await writeUsageRecord(ctx.paths, rec(130, "plan", "2026-11-22T08:00:00Z", { cost_usd: 7, model: "pre" }));
      await writeUsageRecord(ctx.paths, rec(130, "plan", "2026-11-22T09:30:00Z", { cost_usd: 1, model: "post" }));
      return ctx;
    };
    for (const kind of ["none", "unreadable"]) {
      const { base } = await mk(kind);
      const s = await buildConsoleState(base);
      expect(validate("console-state", s)).toEqual({ ok: true });
      expect(s.current[0]).toMatchObject({ model: "post", cost_usd: 1, started_at: RESUME, elapsed_s: 3600 });
    }
    const c = await consoleCtx();
    openIndex(c.paths).close();
    await writeClaim(c.paths, { issue: 131, state: { ...initialChainState(131), track: "issue", stage: "implement" } as never, worktree: "/w", started_at: RESUME, last_activity_at: RESUME, run_id: null });
    expect((await buildConsoleState(c.base)).current[0]).toMatchObject({ model: "", cost_usd: 0, started_at: RESUME });
  });
  it("AC-5: usage files older than 30 days still count for the chain, not for a standing agent", async () => {
    const { base, paths } = await setup(140, "issue", { chainAt: "2026-10-01T08:00:00Z" });
    const old = new Date("2026-10-02T00:00:00Z");
    const oldRec = rec(140, "plan", "2026-10-02T00:00:00Z", { cost_usd: 3, model: "old" });
    await writeUsageRecord(paths, oldRec);
    await writeUsageRecord(paths, rec(0, "audit", "2026-10-02T00:00:00Z", { run_id: "standing-audit-20261002T000000", cost_usd: 4 }));
    await writeUsageRecord(paths, rec(0, "audit", "2026-11-21T00:00:00Z", { run_id: "standing-audit-20261121T000000", cost_usd: 0.5 }));
    for (const id of [oldRec.run_id, "standing-audit-20261002T000000"]) utimesSync(join(paths.usage, `${id}.json`), old, old);
    const ctx = { ...base, registry: { audit: {} as never } };
    let s = await buildConsoleState(ctx);
    expect(s.current[0]).toMatchObject({ model: "old", cost_usd: 3 });
    expect(s.agents.find((a) => a.name === "audit")?.cost_30d_usd).toBe(0.5);
    await writeUsageRecord(paths, rec(140, "implement", "2026-11-22T09:10:00Z", { cost_usd: 1, model: "new" }));
    s = await buildConsoleState(ctx);
    expect(s.current[0]).toMatchObject({ model: "new", cost_usd: 4 });
  });
  const hop = (paths: ReturnType<typeof statePaths>, issue: number, t: string, from: string, to: string, track = "issue") =>
    record(paths, "chain.transition", t, { from, to, event: "x", attempt: 1, fixes: 0, track, rescue: false }, { issue });
  const claimAt = (paths: ReturnType<typeof statePaths>, issue: number, track: string, stage: string, started: string, extra: Record<string, unknown> = {}) =>
    writeClaim(paths, { issue, state: { ...initialChainState(issue), track, stage, ...extra } as never, worktree: "/w", started_at: started, last_activity_at: started, run_id: null });

  for (const stage of ["implement", "question-check"]) {
    it(`AC-1, AC-2: repeated pauses and unblocks, with real departures, keep the chain's summary (${stage})`, async () => {
      const { base, paths } = await setup(160, "issue");
      await hop(paths, 160, "2026-11-20T20:00:00Z", "plan", "paused");
      await hop(paths, 160, "2026-11-21T08:00:00Z", "paused", "plan");
      await hop(paths, 160, "2026-11-21T09:00:00Z", "plan", "blocked");
      await hop(paths, 160, "2026-11-22T08:00:00Z", "blocked", "implement");
      await hop(paths, 160, "2026-11-22T08:30:00Z", "implement", "paused");
      await hop(paths, 160, "2026-11-22T09:00:00Z", "paused", "implement");
      openIndex(paths).close();
      await claimAt(paths, 160, "issue", stage, RESUME, stage === "question-check" ? { askingStage: "implement", resumeStage: "implement" } : {});
      await writeUsageRecord(paths, rec(160, "plan", CHAIN, { cost_usd: 1, model: "a" }));
      await writeUsageRecord(paths, rec(160, "plan", "2026-11-21T08:10:00Z", { cost_usd: 2, model: "b" }));
      await writeUsageRecord(paths, rec(160, "implement", "2026-11-22T08:10:00Z", { cost_usd: 4, model: "c" }));
      let s = await buildConsoleState(base);
      expect(s.current[0]).toMatchObject({ issue: 160, model: "c", cost_usd: 7, started_at: CHAIN, elapsed_s: 180000 });
      await writeUsageRecord(paths, rec(160, "implement", "2026-11-22T09:05:00Z", { cost_usd: 0.5, model: "d" }));
      s = await buildConsoleState(base);
      expect(s.current[0]).toMatchObject({ model: "d", cost_usd: 7.5, started_at: CHAIN, elapsed_s: 180000 });
      expect(validate("console-state", s)).toEqual({ ok: true });
    });
  }
  it("AC-1: ordering follows the returned chain starts, not the resume order, across all three tracks; equal starts keep claim order", async () => {
    const { base, paths } = await consoleCtx();
    // Resume order: 171 (09:00), 172 (09:30), 170 (09:50); chain-start order: 170, then 171 and 172 at the same instant.
    await hop(paths, 170, "2026-11-20T08:00:00Z", "claimed", "plan");
    await hop(paths, 171, "2026-11-21T08:00:00Z", "claimed", "spec", "spec");
    await hop(paths, 172, "2026-11-21T08:00:00Z", "claimed", "design", "design");
    openIndex(paths).close();
    await claimAt(paths, 170, "issue", "implement", "2026-11-22T09:50:00Z");
    await claimAt(paths, 171, "spec", "spec", "2026-11-22T09:00:00Z");
    await claimAt(paths, 172, "design", "design", "2026-11-22T09:30:00Z");
    const s = await buildConsoleState(base);
    expect(s.current.map((c) => [c.issue, c.started_at])).toEqual([[170, CHAIN], [171, "2026-11-21T08:00:00Z"], [172, "2026-11-21T08:00:00Z"]]);
    expect(validate("console-state", s)).toEqual({ ok: true });
  });
  it("AC-1, AC-2: runs are selected and ordered by instant, whatever the offset notation; equal instants keep the loader's order", async () => {
    const { base, paths } = await setup(180, "issue");
    // 08:30+02:00 is 06:30Z, before the start although its text sorts after "08:00"; 09:30+01:00 is 08:30Z, after it.
    await writeUsageRecord(paths, rec(180, "plan", "2026-11-20T08:30:00+02:00", { cost_usd: 100, model: "early" }));
    await writeUsageRecord(paths, rec(180, "plan", "2026-11-20T09:30:00+01:00", { cost_usd: 1, model: "in" }));
    await writeUsageRecord(paths, rec(180, "implement", "2026-11-20T10:00:00Z", { cost_usd: 1, model: "eq-a" }));
    await writeUsageRecord(paths, rec(180, "verify", "2026-11-20T11:00:00+01:00", { cost_usd: 1, model: "eq-b" }));
    const s = await buildConsoleState(base);
    const order = readdirSync(paths.usage).filter((f) => f.endsWith(".json")).sort();
    const lastOfEqual = order.filter((f) => f.startsWith("180-implement") || f.startsWith("180-verify")).at(-1)!.startsWith("180-implement") ? "eq-a" : "eq-b";
    expect(s.current[0].cost_usd).toBe(3);
    expect(s.current[0].model).toBe(["eq-a", "eq-b"].includes(s.current[0].model) ? lastOfEqual : "");
    expect(["eq-a", "eq-b"]).toContain(s.current[0].model);
  });
  it("AC-4: a failed trail query falls back to the claim for all four fields", async () => {
    const { base, paths } = await setup(190, "issue");
    await writeUsageRecord(paths, rec(190, "plan", "2026-11-22T08:00:00Z", { cost_usd: 7, model: "pre" }));
    await writeUsageRecord(paths, rec(190, "plan", "2026-11-22T09:30:00Z", { cost_usd: 1, model: "post" }));
    const real = DatabaseSync.prototype.prepare;
    const spy = vi.spyOn(DatabaseSync.prototype, "prepare").mockImplementation(function (this: DatabaseSync, sql: string) {
      if (sql.includes("chain.transition")) throw new Error("query failed");
      return real.call(this, sql);
    });
    try {
      const s = await buildConsoleState(base);
      expect(spy).toHaveBeenCalled();
      expect(validate("console-state", s)).toEqual({ ok: true });
      expect(s.current[0]).toMatchObject({ model: "post", cost_usd: 1, started_at: RESUME, elapsed_s: 3600 });
    } finally { spy.mockRestore(); }
  });
  it("AC-4: an index with no transition from claimed falls back to the claim, excluding pre-claim usage", async () => {
    const { base, paths } = await consoleCtx();
    await hop(paths, 191, "2026-11-20T08:00:00Z", "paused", "plan");
    openIndex(paths).close();
    await claimAt(paths, 191, "issue", "implement", RESUME);
    await writeUsageRecord(paths, rec(191, "plan", "2026-11-21T08:00:00Z", { cost_usd: 7, model: "pre" }));
    await writeUsageRecord(paths, rec(191, "plan", "2026-11-22T09:30:00Z", { cost_usd: 1, model: "post" }));
    const s = await buildConsoleState(base);
    expect(validate("console-state", s)).toEqual({ ok: true });
    expect(s.current[0]).toMatchObject({ model: "post", cost_usd: 1, started_at: RESUME, elapsed_s: 3600 });
  });
  it("AC-4: a corrupt index that is rebuilt from the store supplies the chain's history", async () => {
    const { base, paths } = await setup(192, "issue", { index: false });
    writeFileSync(paths.eventsIndex, "not a database, just text that is long enough to not be empty");
    await writeUsageRecord(paths, rec(192, "plan", "2026-11-21T08:00:00Z", { cost_usd: 7, model: "pre" }));
    await writeUsageRecord(paths, rec(192, "plan", "2026-11-22T09:30:00Z", { cost_usd: 1, model: "post" }));
    const s = await buildConsoleState(base);
    expect(validate("console-state", s)).toEqual({ ok: true });
    expect(s.current[0]).toMatchObject({ model: "post", cost_usd: 8, started_at: CHAIN, elapsed_s: 180000 });
  });
});

describe("the hardware evidence in the snapshot (spec 446 AC-6)", () => {
  const evidence = () => {
    const out: string[] = [];
    runConsoleEvidence(["--history", "h"], {
      env: {}, now: () => HW_NOW, port: { env: {}, prefixes: [], list: () => [], exists: () => false },
      record: () => ({ ok: true, value: baseRecord() }), openHistory: () => ({ read: () => null, write: () => {} }), out: (t) => out.push(t), err: () => {},
    });
    return JSON.parse(out.join(""));
  };
  const file = { read: { state: "ok", at: "2026-11-22T09:55:00.000Z" }, evidence: evidence() };
  it("carries a state file that validates, whole", async () => {
    const { base, paths } = await consoleCtx();
    mkdirSync(join(paths.root, "hardware"), { recursive: true });
    writeFileSync(paths.hardwareConsoleEvidence, JSON.stringify(file));
    const s = await buildConsoleState(base);
    expect((s as any).hardware).toEqual(file);
    expect(validate("console-state", s)).toEqual({ ok: true });
  });
  it("has no hardware key for an absent, an invalid or a garbled file", async () => {
    const { base, paths } = await consoleCtx();
    expect("hardware" in (await buildConsoleState(base))).toBe(false);
    mkdirSync(join(paths.root, "hardware"), { recursive: true });
    for (const text of [JSON.stringify({ ...file, extra: 1 }), JSON.stringify({ read: { state: "ok", at: "x" }, evidence: file.evidence }), "{not json", JSON.stringify({ read: file.read, evidence: { ...file.evidence, version: 2 } })]) {
      writeFileSync(paths.hardwareConsoleEvidence, text);
      const s = await buildConsoleState(base);
      expect("hardware" in s).toBe(false);
      expect(validate("console-state", s)).toEqual({ ok: true });
    }
  });
  it("never cuts hardware: an over-size snapshot loses questions, actions and changes first", () => {
    const actions = Array.from({ length: 3000 }, (_, i) => ({ id: i, pad: "z".repeat(100) }));
    const s = { generated_at: "t", questions: [], actions, changes: [], metrics: { m: "y".repeat(100) }, hardware: file };
    expect(sizeOf(s)).toBeGreaterThan(SNAPSHOT_MAX_BYTES);
    const r = fitSnapshot(s);
    expect(sizeOf(r)).toBeLessThanOrEqual(300000);
    expect(r.hardware).toEqual(file);
    expect(r.trimmed!.actions).toBeGreaterThan(0);
  });
});

describe("the recovery document in the snapshot (spec 476 AC-6)", () => {
  const T = "2026-11-22T10:00:00Z";
  const doc = (over: Record<string, unknown> = {}) => ({
    schema: "panelator-recovery-console", version: 1, generated_at: T, fresh_until: "2026-11-22T12:00:00Z",
    health: { available: false, reason: "no-input" }, coverage: { available: false, reason: "no-input" },
    drills: { available: false, reason: "no-input" }, capacity: { available: false, reason: "no-input" }, cost: { available: false, reason: "no-input" }, ...over,
  });
  const signed = doc({
    capacity: {
      available: true, observed_at: T, decision: "proceed", next_check_at: null, reasons: [], source_bytes: 1, peak_bytes: 1,
      growth_bytes_per_hour: -5, incomplete: 0, free_bytes: null, after_bytes: null,
    },
    cost: {
      available: true, basis: "synthetic", price_date: "2026-11-25", price_age_days: -3, horizon_months: 12, protection: "versioned", copy: "none", lock_days: null,
      repository_bytes: 1, added_bytes_per_day: 1, fits: true, months_within_cap: 12, reasons: [],
      expected_monthly_cents: 1, cap_cents: 100, committed_cents: 0,
      first_month: { low_cents: 1, expected_cents: 1, high_cents: 1 }, last_month: { low_cents: 1, expected_cents: 1, high_cents: 1 },
    },
  });
  const build = async (src?: () => any) => {
    const { base, paths } = await consoleCtx();
    return { s: (await buildConsoleState(src ? { ...base, recoveryConsole: src } : base)) as any, paths };
  };
  const logText = (paths: { serviceLog: string }) => { try { return readFileSync(paths.serviceLog, "utf8"); } catch { return ""; } };

  it("has no recovery key without a member or when it returns null", async () => {
    expect("recovery" in (await build()).s).toBe(false);
    expect("recovery" in (await build(() => null)).s).toBe(false);
    expect("recovery" in (await build(async () => null)).s).toBe(false);
  });
  it("carries valid text whole, signed values included", async () => {
    for (const d of [doc(), signed]) {
      const { s } = await build(() => JSON.stringify(d));
      expect(s.recovery).toEqual({ read: "ok", document: d });
      expect(validate("console-state", s)).toEqual({ ok: true });
    }
  });
  it("refuses everything else, logs only the kind, and does not fail", async () => {
    const canary = "CANARY-9f3a";
    const cases: Array<() => any> = [
      () => JSON.stringify(doc({ pad: canary })).padEnd(16385, " "), () => `{not json ${canary}`, () => JSON.stringify(doc({ version: 2 })),
      () => JSON.stringify({ canary }), () => "7", () => { throw new Error(canary); }, async () => { throw new Error(canary); }, () => 5,
    ];
    for (const c of cases) {
      const { s, paths } = await build(c);
      expect(s.recovery).toEqual({ read: "refused", document: null });
      expect(validate("console-state", s)).toEqual({ ok: true });
      const log = logText(paths);
      expect(log).toContain("recovery-console-refused");
      expect(log).not.toContain(canary);
    }
  });
  it("accepts exactly the byte bound", async () => {
    const text = JSON.stringify(doc());
    const { s } = await build(() => text + " ".repeat(16384 - Buffer.byteLength(text)));
    expect(s.recovery.read).toBe("ok");
  });
  it("never cuts recovery or hardware: an over-size snapshot loses questions, actions and changes first", () => {
    const actions = Array.from({ length: 3000 }, (_, i) => ({ id: i, pad: "z".repeat(100) }));
    const recovery = { read: "ok", document: doc() };
    const hardware = { read: { state: "ok", at: T }, evidence: null };
    const s = { generated_at: "t", questions: [], actions, changes: [], metrics: { m: "y".repeat(100) }, recovery, hardware };
    expect(sizeOf(s)).toBeGreaterThan(SNAPSHOT_MAX_BYTES);
    const r = fitSnapshot(s);
    expect(sizeOf(r)).toBeLessThanOrEqual(300000);
    expect(r.recovery).toEqual(recovery);
    expect(r.hardware).toEqual(hardware);
  });
  it("is named in the scheduler's sources by state.ts alone, and they import nothing from the recovery package", () => {
    const root = join(import.meta.dirname, "..");
    const files: string[] = [];
    const walk = (d: string) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith(".ts")) files.push(p); } };
    walk(join(root, "src")); walk(join(root, "bin"));
    const holders = files.filter((f) => /\brecoveryConsole\b/.test(readFileSync(f, "utf8"))).map((f) => f.slice(root.length + 1));
    expect(holders).toEqual(["src/console/state.ts"]);
    const recoveryDir = join(root, "..", "recovery");
    for (const f of files) {
      for (const m of readFileSync(f, "utf8").matchAll(/(?:from|import)\s+["'](\.[^"']*)["']/g)) {
        const target = join(f, "..", m[1]!);
        expect(target === recoveryDir || target.startsWith(`${recoveryDir}/`), `${f}: ${m[1]}`).toBe(false);
      }
    }
  });
});
