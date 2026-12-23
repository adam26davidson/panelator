import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PassThrough } from "node:stream";
import { claudeAdapter } from "../../src/adapters/claude.ts";
import type { Book, Limit } from "../../src/quota/book.ts";
import { startQuotaProbe } from "../../src/quota/probe.ts";
import { emptyUsage, type Report } from "../../src/quota/utilisation.ts";
import { statePaths } from "../../src/state/paths.ts";

export const T = (hhmm: string, s = "00") => `2026-12-23T${hhmm}:${s}.000Z`;
export const at = (hhmm: string, s = "00") => new Date(T(hhmm, s));
export const epoch = (iso: string) => Math.floor(Date.parse(iso) / 1000);

export function world() {
  const paths = statePaths(mkdtempSync(join(tmpdir(), "quota-probe-")));
  for (const d of [paths.usage, paths.runs, dirname(paths.quota)]) mkdirSync(d, { recursive: true });
  return paths;
}
export const lim = (key: string, scope: Limit["scope"], resets_at: string, source: Limit["source"] = "backoff"): Limit => ({ key, scope, resets_at, source, reason: "r", hit_at: T("03:00"), run_id: "x" });
export const report = (atIso: string, five = T("04:00"), seven = "2026-12-24T10:00:00.000Z"): Report => ({
  at: atIso, run_id: "old", five_hour: { utilization: 0.5, resets_at: five }, seven_day: { utilization: 0.2, resets_at: seven },
});
export function writeBook(paths: ReturnType<typeof world>, over: Partial<Book> & Record<string, unknown> = {}) {
  const cu = emptyUsage();
  cu.report = report(T("03:09"));
  const book = { limits: { claude: lim("claude", "session", T("04:00")) }, backoff: {}, window: null, capacity: [], costs: {}, seeded: true, in_flight: {}, capacity_rule: 3, claude_usage: cu, ...over };
  writeFileSync(paths.quota, JSON.stringify(book, null, 2));
  return book;
}
export const readRaw = (paths: ReturnType<typeof world>) => JSON.parse(readFileSync(paths.quota, "utf8"));
export const events = (paths: ReturnType<typeof world>) => (existsSync(paths.events) ? readdirSync(paths.events) : []).flatMap((f) => readFileSync(join(paths.events, f), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, any>));

export interface Seen { argv: string[]; cwd: string; stdin: string; killed: string[]; existedEmpty: boolean }
/** A spawn whose child prints `out` and exits `code`; `null` says nothing until killed; "throw" and "error" fail to start. */
export function fakeSpawn(out: string | null | "throw" | "error", code = 0, hang = false) {
  const seen: Seen = { argv: [], cwd: "", stdin: "", killed: [], existedEmpty: false };
  const spawn = ((cmd: string, args: string[], options: { cwd: string }) => {
    if (out === "throw") throw new Error("ENOENT");
    seen.argv = [cmd, ...args];
    seen.cwd = options.cwd;
    seen.existedEmpty = existsSync(options.cwd) && readdirSync(options.cwd).length === 0;
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(), stdout: Object.assign(new PassThrough(), {}),
      kill: (signal: string) => { seen.killed.push(signal); setImmediate(() => child.emit("close", null)); return true; },
    });
    child.stdin.on("data", (d) => { seen.stdin += d; });
    if (out === "error") setImmediate(() => child.emit("error", new Error("spawn")));
    else if (out !== null) setImmediate(() => { child.stdout.write(out); if (!hang) setImmediate(() => child.emit("close", code)); });
    return child;
  }) as never;
  return { spawn, seen };
}

const line = (r: Record<string, unknown>) => JSON.stringify(r);
export const rateEvent = (writtenAt: string, five: [number, string], seven: [number, string]) => line({
  type: "rate_limit_event", written_at: writtenAt,
  rate_limit_info: { status: "allowed", unifiedWindows: { five_hour: { utilization: five[0], resetsAt: epoch(five[1]) }, seven_day: { utilization: seven[0], resetsAt: epoch(seven[1]) } } },
});
export const okStream = (rate?: string) => [line({ type: "system", subtype: "init" }), ...(rate ? [rate] : []), line({ type: "result", subtype: "success", is_error: false, result: "ok", total_cost_usd: 0.01, usage: { input_tokens: 5, output_tokens: 2, cache_read_input_tokens: 3, cache_creation_input_tokens: 1 } })].join("\n") + "\n";
export const refusedStream = (rate?: string) => [line({ type: "system", subtype: "init" }), ...(rate ? [rate] : []), line({ type: "result", subtype: "success", is_error: true, api_error_status: 429, result: "You've hit your 5-hour limit · resets 5am (Europe/Berlin)", total_cost_usd: 0 })].join("\n") + "\n";

/** Runs the probe with the clock at `start` then `end`; returns the log lines and the run's seen data. */
export async function runProbe(paths: ReturnType<typeof world>, f: ReturnType<typeof fakeSpawn>, start: string, end = start) {
  const log: Record<string, unknown>[] = [];
  const times = [at(start), at(end)];
  const started = await startQuotaProbe({ paths, adapter: claudeAdapter, log: (r) => log.push(r), now: () => times.shift() ?? at(end), spawn: f.spawn });
  if (started) await started.done;
  return { started, log };
}
