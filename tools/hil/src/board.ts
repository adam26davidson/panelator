// The board as a test sees it: the lines read so far, and a wait for the next matching line.
import type { BoardConfig, Mode } from "./config.ts";
import type { EndToEnd } from "./e2e.ts";
import { LinkSampler, type LinkProbe, type LinkSample } from "./link.ts";
import { repeatsWithheld, withheldLine } from "./frame.ts";
import { maskMacs } from "./portal.ts";
import type { PortalRequests, RequestTarget, Run } from "./portal.ts";
import type { Clock } from "./lock.ts";
import type { RelayRig } from "./relay-stub.ts";
import type { SerialSession } from "./serial.ts";
import { isBootLine, isDownloadBanner, REPEAT_NOTE } from "./download-mode.ts";

/** The relay rig as a test reaches it (spec 182 AC-16): the stub, and what the harness wrote to the board. */
export interface BoardRelay extends RelayRig {
  /** Why no network configuration was written to the board; null when it was. */
  problem: string | null;
  /** The rig's WiFi (spec 182 AC-17), for the portal test's probe and its check that no line holds the passphrase. */
  wifi?: { ssid: string; psk: string };
  /** The rig's address, as written into the board's URL. */
  host: string;
  port: number;
  /** The certificates of the run's stub, and of an impostor from another CA with the same names. */
  certDir: string;
  impostorDir: string;
}

/** The samples of the stub's connection (spec 276 AC-2): started by relay-connect, kept for the tests. */
export interface BoardLink {
  /** Starts sampling the connection of this local port. */
  start(port: number): void;
  samples(): readonly LinkSample[];
}

export interface Board {
  /** The link's samples; none in a run without a relay rig. */
  link: BoardLink;
  /** The relay rig; absent when the run has none. */
  relay?: BoardRelay;
  /** The commands of the portal test (nmcli and the kernel's lines), and a wait; the real ones when absent (spec 280 AC-5). */
  commands?: Run;
  /** The two requests of portal-join (spec 294 AC-5); the real ones when absent. */
  requests?: (target: RequestTarget) => Promise<PortalRequests>;
  wait?: (ms: number) => Promise<void>;
  /** What the end-to-end test reaches outside the board; absent when the run was given no artifacts (spec 309 AC-5). */
  e2e?: EndToEnd;
  /** The commit under test. */
  commit: string;
  config: BoardConfig;
  /** The execution mode the image under test was built in (spec 128 AC-15). */
  mode: Mode;
  /** Adds a newly learned secret to this run's retroactive publication redactor. */
  registerSecret(value: string): void;
  /** Every raw line read so far, private test evidence, never publication-ready. */
  lines(): readonly string[];
  /** The monotonic time in milliseconds, and when the line at `index` of lines() arrived. */
  now(): number;
  arrivedAt(index: number): number;
  /** The first line matching `pattern` that arrives (or was read but not yet consumed) within `timeoutMs`, else null. */
  waitForLine(pattern: RegExp, timeoutMs: number): Promise<string | null>;
  /** Reads every line the board has printed so far into lines(), without waiting for more. */
  drain(): Promise<void>;
  /** Resets the board and goes on reading its console; absent where the run cannot (spec 224 AC-19). */
  reset?(): Promise<void>;
  /** Holds the BOOT button for `ms` without resetting the board (spec 235 AC-19). */
  holdBoot?(ms: number): Promise<void>;
  /** Writes one line to the board's console (spec 280 AC-4 a). */
  writeLine?(line: string): Promise<void>;
  /** Writes the network configuration image alone and resets the board, going on reading its console (spec 235 AC-19). */
  writeNetwork?(): Promise<void>;
}

export class Log {
  private parts: string[] = [];
  private secrets = new Set<string>();
  registerSecret(value: string): void {
    if (value !== "") this.secrets.add(value);
  }
  /** Applied on publication, not ingestion: it covers lines captured before a QR was decoded too. */
  redact(text: string): string {
    let clean = text;
    for (const value of [...this.secrets].sort((a, b) => b.length - a.length)) clean = clean.split(value).join("<secret>");
    return clean.split("\n").map((line) => maskMacs(withheldLine(line))).join("\n");
  }
  add(text: string): void {
    for (const raw of text.replace(/\r/g, "").split("\n")) {
      const line = maskMacs(withheldLine(raw));
      if (line !== "" && !repeatsWithheld(line, this.parts.at(-1))) this.parts.push(line);
    }
  }
  text(): string {
    return this.redact(this.parts.length ? `${this.parts.join("\n")}\n` : "");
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
  readonly link: LinkSampler;
  readonly reset: (() => Promise<void>) | undefined;
  /** How many times the harness reset the board once more after a download banner (spec 528 AC-2). */
  repeatedResets = 0;
  private armed = false;
  private readonly reopen: (() => Promise<void>) | undefined;
  readonly holdBoot: ((ms: number) => Promise<void>) | undefined;
  readonly writeNetwork: (() => Promise<void>) | undefined;
  commands?: Run;
  requests?: (target: RequestTarget) => Promise<PortalRequests>;
  wait?: (ms: number) => Promise<void>;
  e2e?: EndToEnd;
  readonly writeLine: ((line: string) => Promise<void>) | undefined;

  constructor(session: SerialSession, clock: Clock, log: Log, commit: string, config: BoardConfig, mode: Mode = "interp", reopen?: () => Promise<void>, extra: { holdBoot?: (ms: number) => Promise<void>; writeNetwork?: () => Promise<void>; writeLine?: (line: string) => Promise<void>; probe?: LinkProbe } = {}) {
    this.link = new LinkSampler(extra.probe, () => this.clock.now());
    this.reopen = reopen;
    this.armed = reopen !== undefined;
    this.reset = reopen && (async () => {
      await reopen();
      this.armed = true;
    });
    this.holdBoot = extra.holdBoot;
    this.writeLine = extra.writeLine;
    const write = extra.writeNetwork;
    this.writeNetwork = write && (async () => {
      await write();
      if (this.reopen) this.armed = true;
    });
    this.mode = mode;
    this.session = session;
    this.clock = clock;
    this.log = log;
    this.commit = commit;
    this.config = config;
  }

  registerSecret(value: string): void {
    this.log.registerSecret(value);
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

  async drain(): Promise<void> {
    await this.link.tick();
    for (;;) {
      const line = await this.session.nextLine(0);
      if (line === null) return;
      await this.take(line);
    }
  }

  private async take(line: string): Promise<void> {
    const clean = line.replace(/\r?\n$/, "").replace(/\r$/, "");
    this.read.push(clean);
    this.times.push(this.clock.now());
    // A dump holds what the panel shows, the portal's password among it: never in the log (spec 280 AC-4 b).
    this.log.add(maskMacs(withheldLine(clean)));
    if (isBootLine(clean)) this.armed = false;
    else if (this.armed && isDownloadBanner(clean)) {
      // The banner comes from the strapping pins as EN rose, not from the image: reset once more, once (spec 528 AC-2).
      this.armed = false;
      this.log.add(`--- hil: ${REPEAT_NOTE} ---`);
      this.repeatedResets++;
      await this.reopen!();
    }
  }

  async waitForLine(pattern: RegExp, timeoutMs: number): Promise<string | null> {
    const deadline = this.clock.now() + timeoutMs;
    for (;;) {
      while (this.cursor < this.read.length) {
        const line = this.read[this.cursor++]!;
        if (pattern.test(line)) return line;
      }
      await this.link.tick();
      const remaining = deadline - this.clock.now();
      if (remaining <= 0) return null;
      // A wait ends when the next sample is due, so that sampling goes on while nothing arrives.
      const wait = Math.min(remaining, this.link.nextIn());
      const before = this.clock.now();
      const line = await this.session.nextLine(wait);
      if (line === null) {
        // A null that came back before the wait had gone is an ended stream, not a due sample.
        if (wait < remaining && this.clock.now() - before >= wait) continue;
        return null;
      }
      await this.take(line);
    }
  }
}
