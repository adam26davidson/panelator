// The board as a test sees it: the lines read so far, and a wait for the next matching line.
import type { BoardConfig, Mode } from "./config.ts";
import { repeatsWithheld, withheldLine } from "./dump.ts";
import type { ProvisionKit } from "./provision-kit.ts";
import type { Clock } from "./lock.ts";
import type { RelayRig } from "./relay-stub.ts";
import type { SerialSession } from "./serial.ts";

/** The relay rig as a test reaches it (spec 182 AC-16): the stub, and what the harness wrote to the board. */
export interface BoardRelay extends RelayRig {
  /** Why no network configuration was written to the board; null when it was. */
  problem: string | null;
  /** The rig's WiFi (spec 246 AC-6): the portal is given it. */
  wifi?: { ssid: string; psk: string };
  /** The rig's address, as written into the board's URL. */
  host: string;
  port: number;
  /** The certificates of the run's stub, and of an impostor from another CA with the same names. */
  certDir: string;
  impostorDir: string;
}

export interface Board {
  /** The relay rig; absent when the run has none. */
  relay?: BoardRelay;
  /** The equipment of the end-to-end test (spec 246); absent when the run was given no backend, test host and modules. */
  provision?: ProvisionKit;
  /** The commit under test. */
  commit: string;
  config: BoardConfig;
  /** The execution mode the image under test was built in (spec 128 AC-15). */
  mode: Mode;
  /** Every line read so far. */
  lines(): readonly string[];
  /** The monotonic time in milliseconds, and when the line at `index` of lines() arrived. */
  now(): number;
  arrivedAt(index: number): number;
  /** The first line matching `pattern` that arrives (or was read but not yet consumed) within `timeoutMs`, else null. */
  waitForLine(pattern: RegExp, timeoutMs: number): Promise<string | null>;
  /** Resets the board and goes on reading its console; absent where the run cannot (spec 224 AC-19). */
  reset?(): Promise<void>;
  /** Holds the BOOT button for `ms` without resetting the board (spec 235 AC-19). */
  holdBoot?(ms: number): Promise<void>;
  /** Writes one line to the board's console (spec 246 AC-4 a). */
  writeLine?(line: string): Promise<void>;
  /** Writes the network configuration image alone and resets the board, going on reading its console (spec 235 AC-19). */
  writeNetwork?(): Promise<void>;
}

export class Log {
  private parts: string[] = [];
  add(text: string): void {
    for (const line of text.replace(/\r/g, "").split("\n")) if (line !== "" && !repeatsWithheld(line, this.parts.at(-1))) this.parts.push(line);
  }
  text(): string {
    return this.parts.length ? `${this.parts.join("\n")}\n` : "";
  }
}

export class LiveBoard implements Board {
  private read: string[] = [];
  private times: number[] = [];
  private cursor = 0;
  private session: SerialSession;
  private clock: Clock;
  private log: Log;
  readonly commit: string;
  readonly config: BoardConfig;
  readonly mode: Mode;
  relay?: BoardRelay;
  provision?: ProvisionKit;
  readonly reset: (() => Promise<void>) | undefined;
  readonly holdBoot: ((ms: number) => Promise<void>) | undefined;
  readonly writeNetwork: (() => Promise<void>) | undefined;
  readonly writeLine: ((line: string) => Promise<void>) | undefined;

  constructor(session: SerialSession, clock: Clock, log: Log, commit: string, config: BoardConfig, mode: Mode = "interp", reopen?: () => Promise<void>, extra: { holdBoot?: (ms: number) => Promise<void>; writeNetwork?: () => Promise<void>; writeLine?: (line: string) => Promise<void> } = {}) {
    this.writeLine = extra.writeLine;
    this.reset = reopen;
    this.holdBoot = extra.holdBoot;
    this.writeNetwork = extra.writeNetwork;
    this.mode = mode;
    this.session = session;
    this.clock = clock;
    this.log = log;
    this.commit = commit;
    this.config = config;
  }

  lines(): readonly string[] {
    return this.read;
  }

  now(): number {
    return this.clock.now();
  }

  arrivedAt(index: number): number {
    return this.times[index]!;
  }

  async waitForLine(pattern: RegExp, timeoutMs: number): Promise<string | null> {
    const deadline = this.clock.now() + timeoutMs;
    for (;;) {
      while (this.cursor < this.read.length) {
        const line = this.read[this.cursor++]!;
        if (pattern.test(line)) return line;
      }
      const remaining = deadline - this.clock.now();
      if (remaining <= 0) return null;
      const line = await this.session.nextLine(remaining);
      if (line === null) return null;
      const clean = line.replace(/\r?\n$/, "").replace(/\r$/, "");
      this.read.push(clean);
      this.times.push(this.clock.now());
      // A dump holds what the panel shows, the portal's password and the claim code among it: never in the log (spec 246 AC-4 b).
      this.log.add(withheldLine(clean));
    }
  }
}
