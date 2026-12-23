import { spawn as nodeSpawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HARNESS_PROBE_PROMPT } from "../adapters/claude.ts";
import { JsonlSplitter } from "../adapters/jsonl.ts";
import type { Adapter, Command } from "../adapters/types.ts";
import { HARNESS_AUTH, transientRun } from "../chain/transient.ts";

/**
 * Spec 118 AC-4: one small run of the harness that shows whether a run can authenticate. It writes no run directory, no
 * quota-book entry and no event, and logs one line that holds nothing of the stream.
 */

export const HARNESS_PROBE_MODEL = "claude-haiku-5-5";
export const HARNESS_PROBE_TIMEOUT_MS = 60_000;
export { HARNESS_PROBE_PROMPT };
const UNKNOWN = "harness-probe-failed";

export interface HarnessProbeDeps {
  adapter: Pick<Adapter, "probeCommand" | "judge">;
  log: (rec: Record<string, unknown>) => void;
  /** Test seam; node's `spawn` when unset. */
  spawn?: typeof nodeSpawn;
}

export interface Ran { events: unknown[]; exitCode: number | null; timedOut: boolean; spawnFailed: boolean }

export function runProbeCommand(command: Command, cwd: string, spawn: typeof nodeSpawn): Promise<Ran> {
  return new Promise((resolve) => {
    const splitter = new JsonlSplitter();
    const events: unknown[] = [];
    let timedOut = false;
    let timer: NodeJS.Timeout | undefined;
    let done = false;
    const finish = (exitCode: number | null, spawnFailed: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      events.push(...splitter.end().records);
      resolve({ events, exitCode, timedOut, spawnFailed });
    };
    try {
      const child = spawn(command.argv[0], command.argv.slice(1), { cwd, env: { ...process.env, ...command.env }, stdio: ["pipe", "pipe", "ignore"] });
      child.on("error", () => finish(null, true));
      child.on("close", (code) => finish(code, false));
      child.stdout!.on("data", (chunk) => events.push(...splitter.push(chunk as Buffer)));
      child.stdin!.on("error", () => {});
      child.stdin!.end(command.stdin ?? "");
      timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGKILL");
        // A process the harness left behind may hold the pipe open: `close` must not wait for it.
        child.stdout!.destroy();
      }, HARNESS_PROBE_TIMEOUT_MS);
    } catch {
      finish(null, true);
    }
  });
}

/** `null` when the run got past authentication, `HARNESS_AUTH` when it did not, another label when it could not tell. */
export async function probeHarness(deps: HarnessProbeDeps): Promise<string | null> {
  const started = Date.now();
  let result: string | null = UNKNOWN;
  let cwd: string | undefined;
  try {
    cwd = await mkdtemp(join(tmpdir(), "panelator-harness-probe-"));
    const r = await runProbeCommand(deps.adapter.probeCommand!(HARNESS_PROBE_MODEL), cwd, deps.spawn ?? nodeSpawn);
    const judgement = deps.adapter.judge(r.events, r.exitCode, r.timedOut);
    result = judgement.authFailed ? HARNESS_AUTH
      : transientRun(judgement) ?? (r.timedOut || r.spawnFailed || !r.events.length ? UNKNOWN : null);
  } catch {
    result = UNKNOWN;
  } finally {
    if (cwd) await rm(cwd, { recursive: true, force: true }).catch(() => {});
  }
  deps.log({ kind: "harness-probe", result, ms: Date.now() - started });
  return result;
}
