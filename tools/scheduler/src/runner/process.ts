import { spawn } from "node:child_process";

export interface SpawnOptions {
  argv: string[];
  env: Record<string, string>;
  /** Written to the child's stdin, which is then closed; without it stdin is ignored. */
  stdin?: string;
  cwd: string;
  timeoutMs: number;
  onStdoutChunk: (chunk: Buffer) => void;
  onStderrChunk?: (chunk: Buffer) => void;
  graceMs?: number;
  scope?: { enabled: boolean; unitName: string; systemdRunBin?: string; runtimeMaxSec?: number };
  killOnEvent?: () => boolean;
  /** Spec 482 AC-6: the caller ends the run at any time; the process group the runner started is signalled, never a name match. */
  stop?: AbortSignal;
  /** Spec 245 AC-1: called before the first signal of a kill. */
  onKill?: (why: "timeout" | "event" | "stop") => void;
  /** Spec 370 AC-2: called once, from the child's successful `spawn` event; never on a spawn error. */
  onSpawn?: () => void;
}

export interface SpawnResult {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  timedOut: boolean;
  killedByEvent: boolean;
  /** Spec 482 AC-6: the caller's `stop` ended the run. */
  stoppedByCaller: boolean;
  pgid: number;
  wallMs: number;
}

export function scopeArgv(argv: string[], unitName: string, bin = "systemd-run", runtimeMaxSec?: number): string[] {
  return [bin, "--user", "--scope", "--quiet", "--unit", unitName, "-p", "MemoryMax=50%", "-p", "OOMPolicy=continue", "-p", "KillMode=control-group", ...(runtimeMaxSec === undefined ? [] : ["-p", `RuntimeMaxSec=${runtimeMaxSec}`]), "--", ...argv];
}

export function isProcessGroupAlive(pgid: number): boolean {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

function killGroup(pgid: number, sig: NodeJS.Signals): void {
  try {
    process.kill(-pgid, sig);
  } catch {
    /* already gone */
  }
}

async function waitGroupGone(pgid: number, maxMs: number): Promise<void> {
  const start = Date.now();
  while (isProcessGroupAlive(pgid) && Date.now() - start < maxMs) await new Promise((r) => setTimeout(r, 200));
}

export function spawnBounded(o: SpawnOptions): Promise<SpawnResult> {
  const argv = o.scope?.enabled ? scopeArgv(o.argv, o.scope.unitName, o.scope.systemdRunBin, o.scope.runtimeMaxSec) : o.argv;
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const child = spawn(argv[0], argv.slice(1), {
      cwd: o.cwd,
      env: { ...process.env, ...o.env },
      detached: true,
      stdio: [o.stdin === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    });
    if (o.stdin !== undefined && child.stdin) {
      // A child that exits without reading its input raises EPIPE here; its exit is reported as usual.
      child.stdin.on("error", () => {});
      child.stdin.end(o.stdin);
    }
    child.once("spawn", () => o.onSpawn?.());
    const pgid = child.pid!;
    let timedOut = false;
    let killedByEvent = false;
    let killing = false;
    let killTimer: NodeJS.Timeout | undefined;
    const grace = o.graceMs ?? 10_000;

    let stoppedByCaller = false;
    const kill = (why: "timeout" | "event" | "stop") => {
      if (killing) return;
      killing = true;
      o.onKill?.(why);
      if (why === "timeout") timedOut = true;
      else if (why === "stop") stoppedByCaller = true;
      else killedByEvent = true;
      killGroup(pgid, "SIGTERM");
      killTimer = setTimeout(() => killGroup(pgid, "SIGKILL"), grace);
      killTimer.unref();
    };

    const timer = setTimeout(() => kill("timeout"), o.timeoutMs);
    if (o.stop?.aborted) kill("stop");
    else o.stop?.addEventListener("abort", () => kill("stop"), { once: true });
    child.stdout!.on("data", (c: Buffer) => {
      o.onStdoutChunk(c);
      if (o.killOnEvent?.()) kill("event");
    });
    child.stderr!.on("data", (c: Buffer) => o.onStderrChunk?.(c));
    child.on("error", (e) => {
      clearTimeout(timer);
      clearTimeout(killTimer);
      reject(e);
    });
    child.on("close", async (exitCode, signal) => {
      clearTimeout(timer);
      clearTimeout(killTimer);
      if (killing || isProcessGroupAlive(pgid)) {
        killGroup(pgid, "SIGKILL");
        await waitGroupGone(pgid, 30_000);
      }
      resolve({ exitCode, signal, timedOut, killedByEvent, stoppedByCaller, pgid, wallMs: Date.now() - started });
    });
  });
}
