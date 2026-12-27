/**
 * Runs shell commands asynchronously, each as the leader of a process group of its own, and ends the group of the
 * running command when the CLI is stopped by a signal (spec 520). A signal goes only to `-pgid` of a command this
 * module started: never to the CLI's own group and never to a process found by a name.
 */
import { spawn } from "node:child_process";
import { constants } from "node:os";

export const TERM_WAIT_MS = 5000;
export const KILL_WAIT_MS = 3000;
const POLL_MS = 100;
const MAX_CAPTURE = 64 * 1024 * 1024;

export type StopSignal = "SIGINT" | "SIGTERM" | "SIGHUP";
export const STOP_SIGNALS: StopSignal[] = ["SIGINT", "SIGTERM", "SIGHUP"];

/** Thrown by `run` when a stop signal has arrived: no further command starts. */
export class StoppedError extends Error {
  constructor() {
    super("stopped by a signal");
  }
}

export interface RunOptions {
  cwd: string | undefined;
  env: NodeJS.ProcessEnv;
  /** Capture standard output and error (bounded) instead of inheriting them. */
  capture?: boolean;
}

export interface RunResult {
  status: number | null;
  stdout: string;
  stderr: string;
  error?: Error;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export class GroupRunner {
  /** The first stop signal that arrived. */
  signal: StopSignal | undefined;
  /** The group left with processes after the escalation, if any. */
  leftover: number | undefined;
  private pgid: number | undefined;
  private escalated = false;
  private shutdown: Promise<void> | undefined;

  /** Handle a stop signal. Resolves when the running command's group is gone or the bounds have passed. */
  stop(sig: StopSignal): Promise<void> {
    if (this.signal !== undefined) {
      this.escalated = true;
      this.signalGroup("SIGKILL");
      return this.shutdown ?? Promise.resolve();
    }
    this.signal = sig;
    this.shutdown = this.endGroup(sig);
    return this.shutdown;
  }

  private signalGroup(sig: NodeJS.Signals): void {
    const pgid = this.pgid;
    if (pgid === undefined || !Number.isInteger(pgid) || pgid <= 1) return;
    try {
      process.kill(-pgid, sig);
    } catch {
      // the group is already gone
    }
  }

  private groupGone(pgid: number): boolean {
    try {
      process.kill(-pgid, 0);
      return false;
    } catch (e) {
      return (e as NodeJS.ErrnoException).code === "ESRCH";
    }
  }

  private async waitGone(pgid: number, ms: number, stopOnEscalate: boolean): Promise<boolean> {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (this.groupGone(pgid)) return true;
      if (stopOnEscalate && this.escalated) break;
      await sleep(POLL_MS);
    }
    return this.groupGone(pgid);
  }

  private async endGroup(sig: StopSignal): Promise<void> {
    const pgid = this.pgid;
    if (pgid === undefined) return;
    this.signalGroup(sig);
    if (await this.waitGone(pgid, TERM_WAIT_MS, true)) return;
    this.signalGroup("SIGKILL");
    if (!(await this.waitGone(pgid, KILL_WAIT_MS, false))) this.leftover = pgid;
  }

  run(cmdline: string, opts: RunOptions): Promise<RunResult> {
    if (this.signal !== undefined) return Promise.reject(new StoppedError());
    return new Promise((resolve) => {
      const capture = opts.capture === true;
      let stdout = "";
      let stderr = "";
      let settled = false;
      const done = (r: RunResult): void => {
        if (settled) return;
        settled = true;
        // Keep the group id once a stop has begun: the shutdown reads it, and a leader that exited may leave members.
        if (this.signal === undefined) this.pgid = undefined;
        resolve(r);
      };
      const child = spawn(cmdline, {
        shell: true,
        detached: true,
        cwd: opts.cwd,
        env: opts.env,
        stdio: ["ignore", capture ? "pipe" : "inherit", capture ? "pipe" : "inherit"],
      });
      if (child.pid !== undefined) this.pgid = child.pid;
      if (capture) {
        const out: Buffer[] = [];
        const err: Buffer[] = [];
        let outBytes = 0;
        let errBytes = 0;
        const text = (): void => {
          stdout = Buffer.concat(out).toString("utf8");
          stderr = Buffer.concat(err).toString("utf8");
        };
        const over = (): void => {
          this.signalGroup("SIGKILL");
          text();
          done({ status: null, stdout: "", stderr, error: new Error("output over 64 MiB") });
        };
        child.stdout?.on("data", (d: Buffer) => {
          if (outBytes > MAX_CAPTURE) return;
          out.push(d);
          outBytes += d.length;
          if (outBytes > MAX_CAPTURE) over();
        });
        child.stderr?.on("data", (d: Buffer) => {
          if (errBytes > MAX_CAPTURE) return;
          err.push(d);
          errBytes += d.length;
          if (errBytes > MAX_CAPTURE) over();
        });
        child.on("close", () => text());
      }
      child.on("error", (error) => done({ status: null, stdout, stderr, error }));
      // 'close' waits for the output pipes, 'exit' alone suffices when nothing is captured.
      child.on(capture ? "close" : "exit", (status) => done({ status, stdout, stderr }));
    });
  }
}

export const exitCodeFor = (sig: StopSignal): number => 128 + constants.signals[sig];
