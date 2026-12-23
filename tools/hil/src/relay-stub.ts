// The one interface through which the harness and its tests reach the relay stub of spec 111 (spec 182 AC-16). The
// real implementation spawns the binary; the tests use a fake.
import { spawn, type ChildProcess } from "node:child_process";
import { join } from "node:path";
import { createInterface } from "node:readline";

export interface StubEvent {
  event: string;
  [key: string]: unknown;
}

export type StubSignal = "SIGTERM" | "SIGSTOP" | "SIGKILL";

export interface StubOptions {
  /** The directory genCert wrote. */
  certDir: string;
  host: string;
  port: number;
  downRate: number;
  downSize: number;
  /** A screen config file the stub pushes to a board that greets it (spec 224 AC-17). */
  pushScreen?: string;
  /** The challenge, and at most one message after a valid auth (spec 235 AC-18); the three need `challenge`. */
  challenge?: boolean;
  claimCode?: string;
  claimedName?: string;
  factoryReset?: boolean;
  /** Send each board one `time` message (spec 247 AC-11), with these values; the three others need `time`. */
  time?: boolean;
  timeStartMs?: number;
  timeZone?: string;
  timeRule?: string;
  /** Assets the stub pushes to a hello that does not list them (spec 376 AC-17): `--push-asset <name>:<w>x<h>x<frames>:<file>`. */
  pushAssets?: { name: string; width: number; height: number; frames: number; file: string }[];
  /** Names the stub drops from a hello that lists them: `--drop-asset <name>`. */
  dropAssets?: string[];
}

export interface Stub {
  /** Every event read so far. */
  events(): readonly StubEvent[];
  /** The first event of that name (after the event `after`, when given), waiting up to `timeoutMs` for it; else null. */
  waitForEvent(name: string, timeoutMs: number, after?: StubEvent): Promise<StubEvent | null>;
  signal(signal: StubSignal): void;
  /** Whether the process has ended, waiting up to `timeoutMs`. */
  exited(timeoutMs: number): Promise<boolean>;
}

export interface RelayRig {
  /** Writes ca.pem, server.pem and server.key for `san` into `dir`, from a CA of its own. */
  genCert(dir: string, san: string): Promise<void>;
  /** Starts a stub and returns once it is listening. */
  start(options: StubOptions): Promise<Stub>;
  /** Kills every stub started that still runs. */
  stopAll(): Promise<void>;
}

const LISTEN_TIMEOUT_MS = 10_000;
const CERT_TIMEOUT_MS = 30_000;

export const genCertArgs = (dir: string, san: string): string[] => ["gen-cert", "--out", dir, "--san", san];

export const serveArgs = (o: StubOptions): string[] => [
  "serve",
  "--listen", `${o.host}:${o.port}`,
  "--tls-cert", join(o.certDir, "server.pem"),
  "--tls-key", join(o.certDir, "server.key"),
  "--down-rate", String(o.downRate),
  "--down-size", String(o.downSize),
  ...(o.pushScreen === undefined ? [] : ["--push-screen", o.pushScreen]),
  ...(o.challenge ? ["--challenge"] : []),
  ...(o.claimCode === undefined ? [] : ["--claim-code", o.claimCode]),
  ...(o.claimedName === undefined ? [] : ["--claimed-name", o.claimedName]),
  ...(o.factoryReset ? ["--factory-reset"] : []),
  ...(o.time ? ["--time"] : []),
  ...(o.timeStartMs === undefined ? [] : ["--time-start-ms", String(o.timeStartMs)]),
  ...(o.timeZone === undefined ? [] : ["--time-zone", o.timeZone]),
  ...(o.timeRule === undefined ? [] : ["--time-rule", o.timeRule]),
  ...(o.pushAssets ?? []).flatMap((a) => ["--push-asset", `${a.name}:${a.width}x${a.height}x${a.frames}:${a.file}`]),
  ...(o.dropAssets ?? []).flatMap((n) => ["--drop-asset", n]),
];

class Process implements Stub {
  private read: StubEvent[] = [];
  private waiters = new Set<() => void>();
  private ended = false;
  stderr = "";
  private child: ChildProcess;

  constructor(binary: string, args: string[]) {
    this.child = spawn(binary, args, { stdio: ["ignore", "pipe", "pipe"] });
    createInterface({ input: this.child.stdout! }).on("line", (line) => {
      try {
        this.read.push(JSON.parse(line) as StubEvent);
      } catch {
        this.stderr += `not an event: ${line}\n`;
      }
      this.wake();
    });
    this.child.stderr!.on("data", (d: Buffer) => (this.stderr = (this.stderr + d.toString()).slice(-2000)));
    const end = (): void => {
      this.ended = true;
      this.wake();
    };
    this.child.on("close", end);
    this.child.on("error", (e) => {
      this.stderr += e.message;
      end();
    });
  }

  private wake(): void {
    for (const w of [...this.waiters]) w();
  }

  private async until<T>(look: () => T | null, timeoutMs: number): Promise<T | null> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const found = look();
      if (found !== null) return found;
      const left = deadline - Date.now();
      if (left <= 0) return null;
      await new Promise<void>((resolve) => {
        const done = (): void => {
          clearTimeout(timer);
          this.waiters.delete(done);
          resolve();
        };
        const timer = setTimeout(done, left);
        this.waiters.add(done);
      });
    }
  }

  events(): readonly StubEvent[] {
    return this.read;
  }

  async waitForEvent(name: string, timeoutMs: number, after?: StubEvent): Promise<StubEvent | null> {
    const look = (): StubEvent | undefined => this.read.slice(after === undefined ? 0 : this.read.indexOf(after) + 1).find((e) => e.event === name);
    const found = await this.until<StubEvent | "ended">(() => look() ?? (this.ended ? "ended" : null), timeoutMs);
    return found === "ended" ? null : found;
  }

  signal(signal: StubSignal): void {
    if (!this.ended) this.child.kill(signal);
  }

  async exited(timeoutMs: number): Promise<boolean> {
    return (await this.until(() => (this.ended ? true : null), timeoutMs)) === true;
  }
}

/** The rig over the binary of `--relay-stub`. */
export function processRelayRig(binary: string): RelayRig {
  const started: Process[] = [];
  return {
    async genCert(dir, san) {
      const p = new Process(binary, genCertArgs(dir, san));
      started.push(p);
      if (!(await p.exited(CERT_TIMEOUT_MS))) throw new Error("the relay stub's gen-cert did not finish");
    },
    async start(options) {
      const p = new Process(binary, serveArgs(options));
      started.push(p);
      if (!(await p.waitForEvent("listening", LISTEN_TIMEOUT_MS))) throw new Error(`the relay stub did not start listening: ${p.stderr.trim()}`);
      return p;
    },
    async stopAll() {
      for (const p of started) p.signal("SIGKILL");
      for (const p of started) await p.exited(5000);
    },
  };
}
