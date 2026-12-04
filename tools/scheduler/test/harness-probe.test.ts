import { EventEmitter } from "node:events";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { claudeAdapter } from "../src/adapters/claude.ts";
import { HARNESS_PROBE_MODEL, HARNESS_PROBE_PROMPT, HARNESS_PROBE_TIMEOUT_MS, probeHarness } from "../src/service/harness-probe.ts";

const authStream = readFileSync(join(import.meta.dirname, "fixtures", "streams", "claude-auth-failed.jsonl"), "utf8");
const init = { type: "system", subtype: "init" };
const stream = (result: Record<string, unknown>) => [init, { type: "result", subtype: "success", ...result }].map((r) => JSON.stringify(r)).join("\n") + "\n";

interface Seen { argv: string[]; options: { cwd: string; env: NodeJS.ProcessEnv; shell?: unknown }; stdin: string; killed: string[] }

/** A spawn whose child prints `out` and exits `code`; with `out` null it says nothing until killed. */
function fakeSpawn(out: string | null, code = 0) {
  const seen = { argv: [], options: {} as Seen["options"], stdin: "", killed: [] } as Seen;
  let existed = false;
  const spawn = ((cmd: string, args: string[], options: Seen["options"]) => {
    seen.argv = [cmd, ...args];
    seen.options = options;
    existed = existsSync(options.cwd) && readdirSync(options.cwd).length === 0;
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(), stdout: new PassThrough(),
      kill: (signal: string) => { seen.killed.push(signal); setImmediate(() => child.emit("close", null)); return true; },
    });
    child.stdin.on("data", (d) => { seen.stdin += d; });
    if (out !== null) setImmediate(() => { child.stdout.write(out); setImmediate(() => child.emit("close", code)); });
    return child;
  }) as never;
  return { spawn, seen, emptyDir: () => existed };
}

async function probe(f: ReturnType<typeof fakeSpawn>) {
  const log: Record<string, unknown>[] = [];
  const result = await probeHarness({ adapter: claudeAdapter, log: (r) => log.push(r), spawn: f.spawn });
  expect(log).toEqual([{ kind: "harness-probe", result, ms: expect.any(Number) }]);
  expect(f.emptyDir()).toBe(true);
  expect(dirname(f.seen.options.cwd)).toBe(tmpdir());
  expect(existsSync(f.seen.options.cwd)).toBe(false);
  return result;
}

afterEach(() => vi.useRealTimers());

describe("probeHarness (spec 118 AC-4)", () => {
  it("spawns one tool-less turn without a shell, with the prompt on stdin, in an empty directory it removes", async () => {
    const f = fakeSpawn(authStream, 1);
    expect(await probe(f)).toBe("HARNESS_AUTH");
    expect(HARNESS_PROBE_MODEL).toBe("claude-haiku-5-5");
    expect(HARNESS_PROBE_TIMEOUT_MS).toBe(60_000);
    expect(HARNESS_PROBE_PROMPT).toBe("Reply with the word ok.");
    expect(f.seen.argv).toEqual(["claude", "-p", "--output-format", "stream-json", "--verbose", "--model", "claude-haiku-5-5", "--max-turns", "1", "--permission-mode", "dontAsk", "--strict-mcp-config", "--setting-sources", "project", "--tools", ""]);
    expect(f.seen.stdin).toBe("Reply with the word ok.");
    expect(f.seen.options.shell).toBeUndefined();
    expect(f.seen.options.env.CI).toBe("true");
    expect(f.seen.killed).toEqual([]);
  });
  it("passes an ok run and any answer the provider gave to an authenticated request", async () => {
    expect(await probe(fakeSpawn(stream({ is_error: false, result: "ok" })))).toBeNull();
    expect(await probe(fakeSpawn(stream({ is_error: true, api_error_status: 429, result: "limit" }), 1))).toBeNull();
    expect(await probe(fakeSpawn(stream({ is_error: true, api_error_status: 404, result: "no such model" }), 1))).toBeNull();
    expect(await probe(fakeSpawn(stream({ subtype: "error_max_turns", is_error: true }), 1))).toBeNull();
  });
  it("names the network when the harness cannot reach the API", async () => {
    expect(await probe(fakeSpawn(stream({ is_error: true, result: "API Error: Can't reach the API server — check your internet" }), 1))).toBe("Can't reach the API server");
  });
  it("cannot tell without a record or when the spawn fails", async () => {
    expect(await probe(fakeSpawn("", 1))).toBe("harness-probe-failed");
    const log: unknown[] = [];
    const throws = (() => { throw new Error("spawn claude ENOENT"); }) as never;
    expect(await probeHarness({ adapter: claudeAdapter, log: (r) => log.push(r), spawn: throws })).toBe("harness-probe-failed");
    const errors = ((..._a: unknown[]) => {
      const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), kill: () => true });
      setImmediate(() => child.emit("error", new Error("ENOENT")));
      return child;
    }) as never;
    expect(await probeHarness({ adapter: claudeAdapter, log: (r) => log.push(r), spawn: errors })).toBe("harness-probe-failed");
    expect(JSON.stringify(log)).not.toContain("ENOENT");
  });
  it("kills a run that says nothing until the timeout", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const f = fakeSpawn(null);
    const done = probe(f);
    // setImmediate is real: wait for the spawn without moving the faked clock.
    while (!f.seen.argv.length) await new Promise((r) => setImmediate(r));
    await vi.advanceTimersByTimeAsync(HARNESS_PROBE_TIMEOUT_MS - 1);
    expect(f.seen.killed).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(await done).toBe("harness-probe-failed");
    expect(f.seen.killed).toEqual(["SIGKILL"]);
  });
});
