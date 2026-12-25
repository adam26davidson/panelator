// The rig paragraph command of spec 426: looks for a serial candidate with the read-only
// `observePort` (a directory listing, never an open device), reads the public hardware
// record and prints the bounded paragraph of `renderRigContext`. It opens no device, starts
// no process and changes no HIL state.
import { readdirSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./config.ts";
import type { PortDeps } from "./port.ts";
import { observePort } from "./rig-status.ts";
import { SERIAL_STATES, summarize, type HardwareEvidenceSummary, type RecordInput } from "../../hardware-check/src/evidence-summary.ts";
import { loadPublicRecord } from "../../hardware-check/src/public-record.ts";
import { renderRigContext } from "../../hardware-check/src/stage-context.ts";

export type HostKind = "rig-host" | "cloud-runner" | null;
export const HISTORY_MAX = 16;
export const HISTORY_MAX_BYTES = 65536;
const FUTURE_MS = 120_000;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

export function hostKind(declared: boolean, env: Record<string, string | undefined>): HostKind {
  if (env.RUNNER_ENVIRONMENT === "github-hosted") return "cloud-runner";
  if (env.GITHUB_ACTIONS === "true" && env.RUNNER_ENVIRONMENT !== "self-hosted") return "cloud-runner";
  return declared ? "rig-host" : null;
}

type Serial = (typeof SERIAL_STATES)[number];
export interface Entry { host: "rig-host"; observed_at: string; serial: Serial }

export interface RigContextDeps {
  now: Date;
  declared: boolean;
  env: Record<string, string | undefined>;
  port: PortDeps;
  record: RecordInput;
  history?: { read(): string | null; write(text: string): void };
}

export function parseHistory(text: string | null): Entry[] {
  try {
    if (text === null || Buffer.byteLength(text, "utf8") > HISTORY_MAX_BYTES) return [];
    const v: unknown = JSON.parse(text);
    if (!Array.isArray(v)) return [];
    const out: Entry[] = [];
    for (const e of v) {
      if (typeof e !== "object" || e === null || Array.isArray(e)) continue;
      const keys = Object.keys(e).sort();
      if (keys.length !== 3 || keys[0] !== "host" || keys[1] !== "observed_at" || keys[2] !== "serial") continue;
      const { host, observed_at, serial } = e as Record<string, unknown>;
      if (host !== "rig-host" || typeof observed_at !== "string" || !INSTANT.test(observed_at) || Number.isNaN(Date.parse(observed_at))) continue;
      if (typeof serial !== "string" || !(SERIAL_STATES as readonly string[]).includes(serial)) continue;
      out.push({ host, observed_at, serial: serial as Serial });
    }
    return out;
  } catch {
    return [];
  }
}

export function keep(entries: Entry[], nowMs: number): Entry[] {
  const ok = entries
    .filter((e) => Date.parse(e.observed_at) - nowMs <= FUTURE_MS)
    .map((e, i) => ({ e, t: Date.parse(e.observed_at), i }))
    .sort((a, b) => b.t - a.t || b.i - a.i);
  const cand = ok.find((x) => x.e.serial === "candidate");
  const chosen = new Set<number>();
  if (cand) chosen.add(cand.i);
  for (const x of ok) {
    if (chosen.size >= HISTORY_MAX) break;
    chosen.add(x.i);
  }
  return ok.filter((x) => chosen.has(x.i)).sort((a, b) => a.t - b.t || a.i - b.i).map((x) => x.e);
}

/** The host observations of one run (spec 426 AC-5): on a rig host one read-only observation is added and the kept history written; elsewhere nothing is probed or written. */
export function observeHost(deps: Pick<RigContextDeps, "now" | "declared" | "env" | "port" | "history">): { host: unknown[]; kept: Entry[] } {
  const kind = hostKind(deps.declared, deps.env);
  const at = deps.now.toISOString();
  let history: Entry[] = [];
  try {
    history = parseHistory(deps.history?.read() ?? null);
  } catch {
    history = [];
  }
  let host: unknown[];
  let kept: Entry[];
  if (kind === "rig-host") {
    let serial: Serial = "unknown";
    try {
      serial = observePort(deps.port);
    } catch {
      serial = "unknown";
    }
    kept = keep([...history, { host: "rig-host", observed_at: at, serial }], deps.now.getTime());
    host = kept;
    if (deps.history) {
      try {
        deps.history.write(JSON.stringify(kept));
      } catch {
        // a failed write changes nothing else
      }
    }
  } else {
    kept = keep(history, deps.now.getTime());
    host = kind === "cloud-runner" ? [...kept, { host: "cloud-runner", observed_at: at, serial: "unknown" }] : kept;
  }
  return { host, kept };
}

export function buildRigContext(deps: RigContextDeps): { summary: HardwareEvidenceSummary; text: string } {
  const { host } = observeHost(deps);
  const summary = summarize({ now: deps.now, record: deps.record, host_observations: host });
  return { summary, text: renderRigContext(summary) };
}

export interface CommandIo {
  env: Record<string, string | undefined>;
  now: () => Date;
  port: PortDeps;
  record: () => RecordInput;
  openHistory: (file: string) => { read(): string | null; write(text: string): void };
  out: (s: string) => void;
  err: (s: string) => void;
}

export function runCommand(argv: string[], io: CommandIo): number {
  let declared = false;
  let json = false;
  let history: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--rig-host") declared = true;
    else if (a === "--json") json = true;
    else if (a === "--history") {
      const v = argv[++i];
      if (v === undefined || v === "" || v.startsWith("--")) {
        io.err("rig-context: usage: rig-context.ts [--rig-host] [--history <file>] [--json]\n");
        return 2;
      }
      history = v;
    } else {
      io.err("rig-context: usage: rig-context.ts [--rig-host] [--history <file>] [--json]\n");
      return 2;
    }
  }
  try {
    const r = buildRigContext({
      now: io.now(),
      declared,
      env: io.env,
      port: io.port,
      record: io.record(),
      history: history === undefined ? undefined : io.openHistory(history),
    });
    io.out(json ? JSON.stringify(r.summary) + "\n" : r.text + "\n");
    return 0;
  } catch {
    io.err("rig-context: the rig evidence could not be made\n");
    return 1;
  }
}

export function fileHistory(file: string) {
  return {
    read(): string | null {
      try {
        if (statSync(file).size > HISTORY_MAX_BYTES) return null;
        return readFileSync(file, "utf8");
      } catch {
        return null;
      }
    },
    write(text: string): void {
      const tmp = `${file}.tmp-${process.pid}`;
      try {
        writeFileSync(tmp, text);
        renameSync(tmp, file);
      } catch {
        try { unlinkSync(tmp); } catch { /* ignore */ }
      }
    },
  };
}

/** The read-only port dependencies the command uses (spec 446 AC-2): a directory listing, never an open device. */
export function realPortDeps(env: Record<string, string | undefined>): PortDeps {
  return {
    env,
    prefixes: loadConfig().port_prefixes,
    list: () => readdirSync("/dev/serial/by-id"),
    exists: (file) => /^\/dev\/tty(?:USB|ACM)\d+$/.test(realpathSync(file)) && statSync(file).isCharacterDevice(),
  };
}

if (import.meta.main) {
  let code = 1;
  try {
    const root = dirname(dirname(dirname(dirname(fileURLToPath(import.meta.url)))));
    const env = process.env;
    code = runCommand(process.argv.slice(2), {
      env,
      now: () => new Date(),
      port: {
        env,
        prefixes: loadConfig().port_prefixes,
        list: () => readdirSync("/dev/serial/by-id"),
        exists: (file) => /^\/dev\/tty(?:USB|ACM)\d+$/.test(realpathSync(file)) && statSync(file).isCharacterDevice(),
      },
      record: () => loadPublicRecord(root),
      openHistory: fileHistory,
      out: (s) => process.stdout.write(s),
      err: (s) => process.stderr.write(s),
    });
  } catch {
    process.stderr.write("rig-context: the rig evidence could not be made\n");
    code = 1;
  }
  process.exitCode = code;
}
