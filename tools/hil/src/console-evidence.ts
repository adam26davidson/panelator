// The console evidence command of spec 446: one bounded line of JSON, the version 5 hardware
// evidence summary with the rig host's observation, and the kept observations. It is read-only
// like the rig paragraph (spec 426): it lists the serial directory, opens no device, resets,
// flashes and selects nothing. It writes the kept observation history on a rig host and no
// other file, and names no path, zone, file or input text in any message.
//
//   node tools/hil/src/console-evidence.ts --history <file> [--rig-host] [--register <dir> --zone <zone> --hour <hour>] [--requirements <file>]
import { join } from "node:path";
import { summarizeV5 } from "../../hardware-check/src/evidence-summary.ts";
import { loadRegister, projectRegisterV3, reminderDay } from "../../hardware-check/src/order-register.ts";
import { loadPublicRecord } from "../../hardware-check/src/public-record.ts";
import type { RecordInput } from "../../hardware-check/src/evidence-summary.ts";
import { DEFAULT_REQUIREMENTS } from "../../hardware-check/src/acceptance-summary.ts";
import { INSIDE_MESSAGE, isInside, repositoryRoot } from "../../hardware-check/src/register-summary.ts";
import { loadExports, loadPackage, reconcile } from "../../hardware-check/src/supplier-reconciliation.ts";
import { projectAcceptance } from "../../hardware-check/src/unit-acceptance.ts";
import type { PortDeps } from "./port.ts";
import { fileHistory, observeHost, realPortDeps } from "./rig-context.ts";

export const MAX_CONSOLE_EVIDENCE_BYTES = 16384;
export const MAX_OBSERVATIONS = 16;
export const USAGE_MESSAGE = "usage: console-evidence --history <file> [--rig-host] [--register <dir> --zone <zone> --hour <hour>] [--requirements <file>]";
export const FAILURE_MESSAGE = "console-evidence failed";

export interface ConsoleEvidenceIo {
  env: Record<string, string | undefined>;
  now: () => Date;
  port: PortDeps;
  openHistory: (file: string) => { read(): string | null; write(text: string): void };
  out: (s: string) => void;
  err: (s: string) => void;
  record: () => RecordInput;
  /** The repository root the register's location rule and the default requirements file use. */
  root?: string;
}

interface Args { history: string; rigHost: boolean; register: string | null; zone: string | null; hour: number | null; requirements: string | null }

function parse(argv: string[]): Args | null {
  const seen = new Set<string>();
  const val: Record<string, string> = {};
  let rigHost = false;
  for (let i = 0; i < argv.length; i++) {
    const f = argv[i]!;
    if (seen.has(f)) return null;
    if (f === "--rig-host") {
      seen.add(f);
      rigHost = true;
      continue;
    }
    if (!["--history", "--register", "--zone", "--hour", "--requirements"].includes(f)) return null;
    const v = argv[i + 1];
    if (typeof v !== "string" || v === "" || v.startsWith("--")) return null;
    seen.add(f);
    val[f] = v;
    i++;
  }
  const register = val["--register"] ?? null;
  const zone = val["--zone"] ?? null;
  const hourText = val["--hour"] ?? null;
  if (val["--history"] === undefined) return null;
  if ((register === null) !== (zone === null) || (zone === null) !== (hourText === null)) return null;
  if (hourText !== null && !/^[0-9]{1,2}$/.test(hourText)) return null;
  if (register === null && val["--requirements"] !== undefined) return null;
  return { history: val["--history"], rigHost, register, zone, hour: hourText === null ? null : Number(hourText), requirements: val["--requirements"] ?? null };
}

export function runConsoleEvidence(argv: string[], io: ConsoleEvidenceIo): number {
  const args = parse(argv);
  if (args === null) {
    io.err(`${USAGE_MESSAGE}\n`);
    return 2;
  }
  try {
    const now = io.now();
    const root = io.root ?? repositoryRoot();
    const rule = args.register === null ? null : { zone: args.zone!, hour: args.hour! };
    if (rule !== null) {
      try {
        reminderDay(now, rule);
      } catch (e) {
        if (!(e instanceof RangeError)) throw e;
        io.err(`${USAGE_MESSAGE}\n`);
        return 2;
      }
      if (isInside(args.register!, root)) {
        io.err(`${INSIDE_MESSAGE}\n`);
        return 2;
      }
    }
    const record = io.record();
    const { host, kept } = observeHost({ now, declared: args.rigHost, env: io.env, port: io.port, history: io.openHistory(args.history) });
    let summary;
    if (rule === null) summary = summarizeV5({ now, record, host_observations: host });
    else {
      const register = loadRegister(args.register!);
      const pkg = loadPackage(args.requirements ?? join(root, DEFAULT_REQUIREMENTS));
      const exports = loadExports(args.register!, register, now);
      summary = summarizeV5({
        now, record, host_observations: host, register: projectRegisterV3(register, record, now, rule),
        reconciliation: reconcile({ now, pkg, register, exports }), acceptance: projectAcceptance(register, record, now),
      });
    }
    let observations = kept.slice(-MAX_OBSERVATIONS).map((e) => ({ observed_at: e.observed_at, serial: e.serial }));
    for (;;) {
      const line = JSON.stringify({ schema: "panelator-hardware-console", version: 1, summary, observations });
      if (Buffer.byteLength(line, "utf8") + 1 <= MAX_CONSOLE_EVIDENCE_BYTES) {
        io.out(`${line}\n`);
        return 0;
      }
      if (observations.length === 0) throw new Error("too large");
      observations = observations.slice(1);
    }
  } catch {
    try {
      io.err(`${FAILURE_MESSAGE}\n`);
    } catch {
      // nothing more can be said
    }
    return 1;
  }
}

if (import.meta.main) {
  const env = process.env;
  process.exitCode = runConsoleEvidence(process.argv.slice(2), {
    env,
    now: () => new Date(),
    port: realPortDeps(env),
    record: () => loadPublicRecord(repositoryRoot()),
    openHistory: fileHistory,
    out: (s) => void process.stdout.write(s),
    err: (s) => void process.stderr.write(s),
  });
}
