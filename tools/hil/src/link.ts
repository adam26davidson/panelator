// The rig's link as the host kernel sees the stub's TCP connection (spec 276): the probe, the samples it gives and
// the rule that says whether a stretch of the run was link-degraded.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { networkInterfaces } from "node:os";

/** What the probe reads of one connection. */
export interface LinkReading {
  rtt_ms: number;
  bytes_sent: number;
  bytes_retrans: number;
}

/** A reading with the harness's clock. It holds no address and no port. */
export interface LinkSample extends LinkReading {
  at_ms: number;
}

/** Asked for the connection of a local port; null when there is none or it cannot be read. Never throws. */
export interface LinkProbe {
  (port: number): Promise<LinkReading | null>;
}

/** What `expected.link` of board.json says. */
export interface LinkLimits {
  retrans_share: number;
  rtt_ms: number;
  settle_s: number;
}

export const PROBE_TIMEOUT_MS = 2000;

/** The arguments of `ss` for the established TCP connections with local port `port`, each one element, for no shell. */
export const ssArgs = (port: number): string[] => ["-H", "-t", "-i", "-n", "state", "established", "sport", "=", `:${port}`];

/** The connection of `ss -H -t -i -n` output with the most bytes_sent; null when none can be read. */
export function parseSs(output: string): LinkReading | null {
  const blocks: string[] = [];
  for (const line of output.replace(/\r/g, "").split("\n")) {
    if (line.trim() === "") continue;
    if (/^\s/.test(line) && blocks.length > 0) blocks[blocks.length - 1] += ` ${line}`;
    else blocks.push(line);
  }
  let best: LinkReading | null = null;
  for (const block of blocks) {
    const rtt = /(?:^|\s)rtt:(\d+(?:\.\d+)?)\//.exec(block);
    const sent = /(?:^|\s)bytes_sent:(\d+)(?:\s|$)/.exec(block);
    if (!rtt || !sent) continue;
    const retrans = /(?:^|\s)bytes_retrans:(\d+)(?:\s|$)/.exec(block);
    const reading = { rtt_ms: Number(rtt[1]), bytes_sent: Number(sent[1]), bytes_retrans: retrans ? Number(retrans[1]) : 0 };
    if (best === null || reading.bytes_sent > best.bytes_sent) best = reading;
  }
  return best;
}

/** Runs a file with arguments; rejects on a failure to start, a non-zero exit or a timeout. */
export type RunFile = (file: string, args: string[], timeoutMs: number) => Promise<string>;

const execRun: RunFile = (file, args, timeoutMs) =>
  new Promise((resolve, reject) => {
    execFile(file, args, { timeout: timeoutMs, killSignal: "SIGKILL", maxBuffer: 1 << 20, shell: false }, (error, stdout) => {
      if (error) reject(error);
      else resolve(stdout);
    });
  });

/** The real probe: spawns `ss`. Every failure is a null, and nothing is logged. */
export function ssProbe(run: RunFile = execRun): LinkProbe {
  return async (port) => {
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
    try {
      return parseSs(await run("ss", ssArgs(port), PROBE_TIMEOUT_MS));
    } catch {
      return null;
    }
  };
}

/** The samples of a run, taken once a second from the moment `start` is called, on the harness's clock. */
export class LinkSampler {
  private port: number | null = null;
  private nextAt = 0;
  private kept: LinkSample[] = [];
  private probe: LinkProbe | undefined;
  private now: () => number;
  private everyMs: number;
  constructor(probe: LinkProbe | undefined, now: () => number, everyMs = 1000) {
    this.probe = probe;
    this.now = now;
    this.everyMs = everyMs;
  }

  /** Starts sampling the connection of this local port; nothing happens without a probe. */
  start(port: number): void {
    if (!this.probe || this.port !== null) return;
    this.port = port;
    this.nextAt = this.now();
  }

  samples(): readonly LinkSample[] {
    return this.kept;
  }

  /** Milliseconds until the next sample is due; Infinity when not sampling. */
  nextIn(): number {
    return this.port === null ? Infinity : Math.max(0, this.nextAt - this.now());
  }

  /** Takes a sample when one is due; a probe that throws or answers null adds none. */
  async tick(): Promise<void> {
    if (this.port === null || !this.probe || this.now() < this.nextAt) return;
    const at = this.now();
    this.nextAt = at + this.everyMs;
    try {
      const reading = await this.probe(this.port);
      if (reading) this.kept.push({ at_ms: at, rtt_ms: reading.rtt_ms, bytes_sent: reading.bytes_sent, bytes_retrans: reading.bytes_retrans });
    } catch {
      // Sampling never fails a test.
    }
  }
}

/** The samples with the number of their connection: a sample whose bytes_sent is lower than the one before starts one. */
function connections(all: readonly LinkSample[]): { s: LinkSample; conn: number }[] {
  let conn = 0;
  return all.map((s, i) => {
    if (i > 0 && s.bytes_sent < all[i - 1]!.bytes_sent) conn++;
    return { s, conn };
  });
}

/** The samples of a span [from, to] of the clock (spec 276 section 3, Terms): those of the connection of the last sample taken within it, with the last before it. */
export function spanSamples(all: readonly LinkSample[], from: number, to: number): LinkSample[] {
  const tagged = connections(all);
  const within = tagged.filter((t) => t.s.at_ms >= from && t.s.at_ms <= to);
  if (within.length === 0) return [];
  const conn = within[within.length - 1]!.conn;
  const mine = tagged.filter((t) => t.conn === conn);
  const before = mine.filter((t) => t.s.at_ms < from).at(-1);
  return [...(before ? [before.s] : []), ...mine.filter((t) => t.s.at_ms >= from && t.s.at_ms <= to).map((t) => t.s)];
}

export interface SpanFigures {
  samples: number;
  bytes_sent: number;
  bytes_retrans: number;
  rtt_ms_max: number | null;
}

/** A span's figures: its samples, the rises of bytes_sent and bytes_retrans from the first to the last, the largest rtt. */
export function spanFigures(all: readonly LinkSample[], from: number, to: number): SpanFigures {
  const s = spanSamples(all, from, to);
  if (s.length === 0) return { samples: 0, bytes_sent: 0, bytes_retrans: 0, rtt_ms_max: null };
  const first = s[0]!;
  const last = s[s.length - 1]!;
  return {
    samples: s.length,
    bytes_sent: last.bytes_sent - first.bytes_sent,
    bytes_retrans: last.bytes_retrans - first.bytes_retrans,
    rtt_ms_max: Math.max(...s.map((x) => x.rtt_ms)),
  };
}

export const figuresText = (f: SpanFigures): string =>
  `link: ${f.samples} samples, bytes_sent rose by ${f.bytes_sent}, bytes_retrans by ${f.bytes_retrans}, rtt_ms at most ${f.rtt_ms_max ?? "none"}`;

/** Whether a span [from, to] was link-degraded (spec 276 section 3, Terms). */
export function linkDegraded(all: readonly LinkSample[], from: number, to: number, limits: Pick<LinkLimits, "retrans_share" | "rtt_ms">): boolean {
  const s = spanSamples(all, from, to);
  if (s.length < 2) return false;
  const f = spanFigures(all, from, to);
  return f.bytes_retrans > limits.retrans_share * f.bytes_sent || s.some((x) => x.rtt_ms >= limits.rtt_ms);
}

/** The run's summary of its samples for the result: rises are summed between consecutive samples of one connection. */
export function summarize(all: readonly LinkSample[]): SpanFigures {
  let sent = 0;
  let retrans = 0;
  const t = connections(all);
  for (let i = 1; i < t.length; i++) {
    if (t[i]!.conn !== t[i - 1]!.conn) continue;
    sent += t[i]!.s.bytes_sent - t[i - 1]!.s.bytes_sent;
    retrans += Math.max(0, t[i]!.s.bytes_retrans - t[i - 1]!.s.bytes_retrans);
  }
  return { samples: all.length, bytes_sent: sent, bytes_retrans: retrans, rtt_ms_max: all.length ? Math.max(...all.map((x) => x.rtt_ms)) : null };
}

export type HostKind = "wifi" | "wired" | "unknown";

/** What hostKind reads of the machine; the tests give their own. */
export interface HostProbe {
  interfaces(): Record<string, readonly { address: string }[] | undefined>;
  exists(path: string): boolean;
}

/** Whether the interface that holds `address` is a wireless one. Runs no command; the address is not kept. */
export function hostKind(address: string, probe: HostProbe): HostKind {
  try {
    for (const [name, addrs] of Object.entries(probe.interfaces())) {
      if (!addrs?.some((a) => a.address === address)) continue;
      if (!/^[A-Za-z0-9_.:-]+$/.test(name)) return "unknown";
      return probe.exists(`/sys/class/net/${name}/wireless`) ? "wifi" : "wired";
    }
  } catch {
    // unknown
  }
  return "unknown";
}

/** The real machine's interfaces. */
export const realHostProbe: HostProbe = { interfaces: () => networkInterfaces(), exists: existsSync };
