import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { stat } from "node:fs/promises";
import { dirname } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyQuotaProbe, judgeQuotaProbe, quotaParams } from "../src/quota/book.ts";
import { HARNESS_PROBE_TIMEOUT_MS } from "../src/service/harness-probe.ts";
import { T, at, events, fakeSpawn, lim, okStream, rateEvent, readRaw, refusedStream, report, runProbe, world, writeBook } from "./helpers/quota-probe.ts";

afterEach(() => vi.useRealTimers());
const DAY = "2026-12-24T10:00:00.000Z";
const rate = rateEvent(T("03:39", "30"), [1.01, T("04:00")], [0.27, DAY]);
const day = 30 * 60_000;

describe("quota.probe_interval (spec 383 AC-1)", () => {
  const store = (defs: Record<string, unknown>, v?: string) => ({ definitions: defs, read: async () => ({ value: v }) }) as never;
  it("reads the parameter in milliseconds, and 30 minutes without it", async () => {
    expect((await quotaParams(store({ "quota.probe_interval": {} }, "10m"))).probeIntervalMs).toBe(600_000);
    expect((await quotaParams(store({}))).probeIntervalMs).toBe(1_800_000);
    expect((await quotaParams()).probeIntervalMs).toBe(1_800_000);
  });
});

describe("when a probe starts (spec 383 AC-2)", () => {
  it("starts at 03:39Z and not at 03:38Z, and records its run id", async () => {
    const paths = world(); writeBook(paths);
    expect(await judgeQuotaProbe(paths, at("03:38"), day)).toBeNull();
    expect(readRaw(paths).claude_probe).toBeUndefined();
    expect(await judgeQuotaProbe(paths, at("03:39"), day)).toEqual({ run_id: "quota-probe-20261223T033900", started_at: T("03:39") });
    expect(readRaw(paths).claude_probe).toEqual({ started_at: T("03:39"), run_id: "quota-probe-20261223T033900" });
  });
  it("starts no second one inside the interval after a failed probe", async () => {
    const paths = world(); writeBook(paths, { limits: { claude: lim("claude", "session", T("05:00")) } });
    const r = await runProbe(paths, fakeSpawn(""), "03:39");
    expect(r.started).not.toBeNull();
    for (const t of ["03:40", "04:08"]) expect(await judgeQuotaProbe(paths, at(t), day)).toBeNull();
    expect(await judgeQuotaProbe(paths, at("04:09"), day)).not.toBeNull();
  });
  it("starts none when a condition fails alone, leaving the book as it was", async () => {
    const cases: [string, Record<string, unknown>][] = [
      ["pi limit only", { limits: { "pi:openai": lim("pi:openai", "session", T("04:00")) } }],
      ["expired limit", { limits: { claude: lim("claude", "session", T("03:30")) } }],
      ["in flight", { in_flight: { "issue:1|x": { model: "m", started_at: T("03:35"), confirmed: true } } }],
      ["no claude_usage", { claude_usage: undefined }],
      ["recent probe", { claude_probe: { started_at: T("03:20"), run_id: "p" } }],
    ];
    for (const [name, over] of cases) {
      const paths = world(); writeBook(paths, over);
      const before = readRaw(paths);
      expect(await judgeQuotaProbe(paths, at("03:39"), day), name).toBeNull();
      expect(readRaw(paths), name).toEqual(before);
    }
  });
  it("starts with a null report and with only a model-scope claude limit", async () => {
    const paths = world(); writeBook(paths, { limits: { "claude:fable": lim("claude:fable", "model", T("04:00")) } });
    expect(await judgeQuotaProbe(paths, at("03:39"), day)).not.toBeNull();
    const p2 = world(); const b = writeBook(p2); b.claude_usage.report = null; writeBook(p2, { claude_usage: b.claude_usage });
    expect(await judgeQuotaProbe(p2, at("03:39"), day)).not.toBeNull();
  });
});

describe("the probe run (spec 383 AC-3)", () => {
  it("runs the harness probe command in an empty temporary directory it removes, with no usage record or run directory", async () => {
    const paths = world(); writeBook(paths);
    const f = fakeSpawn(okStream());
    await runProbe(paths, f, "03:39");
    expect(f.seen.argv).toEqual(["claude", "-p", "--output-format", "stream-json", "--verbose", "--model", "claude-haiku-5-5", "--max-turns", "1", "--permission-mode", "dontAsk", "--strict-mcp-config", "--setting-sources", "project", "--tools", ""]);
    expect(f.seen.stdin).toBe("Reply with the word ok.");
    expect(f.seen.existedEmpty).toBe(true);
    expect(dirname(f.seen.cwd)).toBe(tmpdir());
    expect(existsSync(f.seen.cwd)).toBe(false);
    expect(readdirSync(paths.usage)).toEqual([]);
    expect(readdirSync(paths.runs)).toEqual([]);
    expect(readRaw(paths).in_flight).toEqual({});
  });
  const outcomeOf = async (f: ReturnType<typeof fakeSpawn>) => {
    const paths = world(); writeBook(paths);
    await runProbe(paths, f, "03:39");
    return events(paths).find((e) => e.kind === "quota.probe")!.payload;
  };
  it("judges each outcome", async () => {
    expect(await outcomeOf(fakeSpawn(okStream()))).toMatchObject({ outcome: "lifted", reason: null });
    expect(await outcomeOf(fakeSpawn(refusedStream(), 1))).toMatchObject({ outcome: "limited" });
    expect(await outcomeOf(fakeSpawn("throw"))).toMatchObject({ outcome: "failed", reason: "not started" });
    expect(await outcomeOf(fakeSpawn("error"))).toMatchObject({ outcome: "failed", reason: "not started" });
    expect(await outcomeOf(fakeSpawn(""))).toMatchObject({ outcome: "failed" });
  });
  it("a timeout is failed with reason timeout, whatever its retries carried", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const paths = world(); writeBook(paths);
    const retry = JSON.stringify({ type: "system", subtype: "api_retry", error_status: 429, error: "rate_limit", attempt: 1, max_retries: 3, retry_delay_ms: 1000 });
    const f = fakeSpawn(retry + "\n", 0, true);
    const p = runProbe(paths, f, "03:39", "03:40");
    for (let i = 0; i < 5000 && !f.seen.argv.length; i++) await stat(".");
    await vi.advanceTimersByTimeAsync(HARNESS_PROBE_TIMEOUT_MS + 1);
    await p;
    const e = events(paths).find((x) => x.kind === "quota.probe")!;
    expect(e.payload).toMatchObject({ outcome: "failed", reason: "timeout" });
    expect(f.seen.killed).toEqual(["SIGKILL"]);
  });
});

describe("what a result does to the book (spec 383 AC-4)", () => {
  const base = () => ({
    limits: { claude: lim("claude", "session", T("03:45")), "claude:fable": lim("claude:fable", "model", T("05:00")), "pi:openai": lim("pi:openai", "session", T("05:00")) },
    backoff: { claude: 2 },
  });
  const guarded = (b: Record<string, any>) => ({ window: b.window, capacity: b.capacity, costs: b.costs, in_flight: b.in_flight });
  it("a limited probe with a report moves the session limit, keeps the count and the others", async () => {
    const paths = world(); writeBook(paths, base());
    const before = readRaw(paths);
    await runProbe(paths, fakeSpawn(refusedStream(rate), 1), "03:39", "03:40");
    const b = readRaw(paths);
    expect(b.limits.claude).toMatchObject({ resets_at: T("04:00"), source: "stated", scope: "session", reason: "r" });
    expect(b.backoff).toEqual({ claude: 2 });
    expect(b.limits["claude:fable"]).toEqual(before.limits["claude:fable"]);
    expect(b.limits["pi:openai"]).toEqual(before.limits["pi:openai"]);
    expect(b.claude_usage.report).toMatchObject({ at: T("03:39", "30"), five_hour: { utilization: 1.01 } });
    expect(b.claude_usage.since).toEqual(before.claude_usage.since);
    expect(guarded(b)).toEqual(guarded(before));
    const ev = events(paths).filter((e) => e.kind === "quota.probe");
    expect(ev).toHaveLength(1);
    expect(ev[0].payload).toMatchObject({ outcome: "limited", report_applied: true, dropped: [], moved: [{ key: "claude", scope: "session", from: T("03:45"), to: T("04:00") }] });
    expect(events(paths).some((e) => e.kind === "quota.limit")).toBe(false);
  });
  it("a lifted probe drops its model's limits and counts, even without a report", async () => {
    const paths = world(); writeBook(paths, base());
    await runProbe(paths, fakeSpawn(okStream()), "03:39", "03:40");
    const b = readRaw(paths);
    expect(Object.keys(b.limits).sort()).toEqual(["claude:fable", "pi:openai"]);
    expect(b.backoff).toEqual({});
    expect(b.claude_usage.report.at).toBe(T("03:09"));
  });
  it("a weekly limit moves to the seven-day reset", async () => {
    const paths = world(); writeBook(paths, { limits: { claude: lim("claude", "weekly", "2026-12-25T00:00:00.000Z") } });
    await runProbe(paths, fakeSpawn(refusedStream(rate), 1), "03:39", "03:40");
    expect(readRaw(paths).limits.claude.resets_at).toBe(DAY);
  });
  it("a limited probe with no report, or a failed one with a report, leaves the book as it was", async () => {
    for (const f of [fakeSpawn(refusedStream(), 1), fakeSpawn(rate + "\n", 1)]) {
      const paths = world(); writeBook(paths, base());
      const before = readRaw(paths);
      await runProbe(paths, f, "03:39", "03:40");
      const b = readRaw(paths);
      delete b.claude_probe; delete before.claude_probe;
      expect(b).toEqual(before);
    }
  });
  it("moves neither an expired claude limit nor a model or unknown scope, and caps a far reset", async () => {
    for (const [scope, resets] of [["model", T("03:45")], ["unknown", T("03:45")], ["session", T("03:20")]] as const) {
      const paths = world(); writeBook(paths, { limits: { claude: lim("claude", scope, resets) } });
      const before = readRaw(paths).limits;
      await applyQuotaProbe(paths, { run_id: "p", model: "claude-haiku-5-5", outcome: "limited", started_at: T("03:29"), ended_at: T("03:30"), rate_limits: { at: T("03:30"), five_hour: { utilization: 1, resets_at: T("04:00") }, seven_day: { utilization: 0.3, resets_at: DAY } } }, at("03:30"), 5 * 3_600_000);
      expect(readRaw(paths).limits).toEqual(before);
    }
    const paths = world(); writeBook(paths, { limits: { claude: lim("claude", "session", T("04:00")) } });
    await applyQuotaProbe(paths, { run_id: "p", model: "claude-haiku-5-5", outcome: "limited", started_at: T("03:29"), ended_at: T("03:30"), rate_limits: { at: T("03:30"), five_hour: { utilization: 1, resets_at: "2026-12-23T20:00:00.000Z" }, seven_day: { utilization: 0.3, resets_at: DAY } } }, at("03:30"), 3_600_000);
    expect(readRaw(paths).limits.claude.resets_at).toBe(T("04:30"));
  });
  it("a report earlier than the book's replaces nothing and clears unreported_at", async () => {
    const paths = world(); const b = writeBook(paths); b.claude_usage.report = report(T("03:35")); b.claude_usage.unreported_at = T("03:36");
    writeBook(paths, { claude_usage: b.claude_usage });
    await applyQuotaProbe(paths, { run_id: "p", model: "claude-haiku-5-5", outcome: "lifted", started_at: T("03:29"), ended_at: T("03:30"), rate_limits: { at: T("03:30"), five_hour: { utilization: 1, resets_at: T("04:00") }, seven_day: { utilization: 0.3, resets_at: DAY } } }, at("03:40"), 5 * 3_600_000);
    const cu = readRaw(paths).claude_usage;
    expect(cu.report.at).toBe(T("03:35"));
    expect(cu.unreported_at).toBeNull();
  });
  it("forms a pair with the earlier report and adds no since entry", async () => {
    const paths = world(); const b = writeBook(paths);
    b.claude_usage.report = { ...report(T("03:00"), T("04:00")), five_hour: { utilization: 0.5, resets_at: T("04:00") } };
    b.claude_usage.since = [{ run_id: "s", model: "claude-opus-5-5", cost_usd: 2, ended_at: T("03:10") }];
    writeBook(paths, { claude_usage: b.claude_usage });
    await runProbe(paths, fakeSpawn(refusedStream(rate), 1), "03:39", "03:40");
    const cu = readRaw(paths).claude_usage;
    expect(cu.open.five_hour).toMatchObject({ usd: 2 });
    expect(cu.since).toEqual([]);
  });
});

describe("the event and the log line (spec 383 AC-5)", () => {
  it("records one quota.probe event with the whole payload and one log line", async () => {
    const paths = world(); writeBook(paths);
    const { log } = await runProbe(paths, fakeSpawn(okStream(rate)), "03:39", "03:40");
    const [e] = events(paths).filter((x) => x.kind === "quota.probe");
    expect(e).toMatchObject({ run_id: "quota-probe-20261223T033900", at: T("03:40") });
    expect(e.issue).toBeUndefined(); expect(e.agent).toBeUndefined();
    expect(e.payload).toMatchObject({
      run_id: "quota-probe-20261223T033900", model: "claude-haiku-5-5", outcome: "lifted", reason: null, cost_usd: 0.01, input_tokens: 5, output_tokens: 2,
      cache_read_tokens: 3, cache_write_tokens: 1, started_at: T("03:39"), ended_at: T("03:40"), wall_seconds: 60, report_applied: true, dropped: ["claude"], moved: [],
    });
    expect(e.payload.rate_limits.five_hour.utilization).toBe(1.01);
    expect(log).toEqual([{ kind: "quota-probe", run_id: "quota-probe-20261223T033900", model: "claude-haiku-5-5", outcome: "lifted", reason: null, cost_usd: 0.01, report_at: T("03:39", "30"), dropped: ["claude"], moved: [], ms: expect.any(Number) }]);
  });
  it("has no rate_limits key without a report, and cuts the reason to 300 characters", async () => {
    const paths = world(); writeBook(paths);
    const long = "x".repeat(400);
    const s = [JSON.stringify({ type: "system", subtype: "init" }), JSON.stringify({ type: "result", subtype: "success", is_error: true, api_error_status: 429, result: long })].join("\n") + "\n";
    await runProbe(paths, fakeSpawn(s, 1), "03:39", "03:40");
    const p = events(paths).find((x) => x.kind === "quota.probe")!.payload;
    expect("rate_limits" in p).toBe(false);
    expect(p.reason.length).toBeLessThanOrEqual(300);
  });
  it("keeps the book's update and the log line when the event store throws", async () => {
    const paths = world(); writeBook(paths);
    writeFileSync(paths.events, "not a directory");
    const { log } = await runProbe(paths, fakeSpawn(okStream(rate)), "03:39", "03:40");
    expect(readRaw(paths).limits.claude).toBeUndefined();
    expect(log.filter((l) => l.kind === "quota-probe")).toHaveLength(1);
  });
});
