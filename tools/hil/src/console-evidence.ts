// The console evidence command of spec 446: one bounded line of JSON that holds the version 5 hardware summary
// (the public record, the rig host's one read-only observation and, with --register, the projection of one private
// register directory) and the kept observations of the rig host. It opens no device, resets, flashes and selects
// nothing, writes no file but the history, and names no path, zone, file or input text in any message.
//
//   node tools/hil/src/console-evidence.ts --history <file> [--rig-host] [--register <dir> --zone <zone> --hour <hour>] [--requirements <file>]
import { readdirSync, realpathSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./config.ts";
import type { PortDeps } from "./port.ts";
import { fileHistory, hostStep } from "./rig-context.ts";
import { summarizeV5, type RecordInput, type SummaryInputV5 } from "../../hardware-check/src/evidence-summary.ts";
import { loadRegister, projectRegisterV3, reminderDay } from "../../hardware-check/src/order-register.ts";
import { DEFAULT_REQUIREMENTS } from "../../hardware-check/src/acceptance-summary.ts";
import { loadPublicRecord } from "../../hardware-check/src/public-record.ts";
import { INSIDE_MESSAGE, isInside } from "../../hardware-check/src/register-summary.ts";
import { loadExports, loadPackage, reconcile } from "../../hardware-check/src/supplier-reconciliation.ts";
import { projectAcceptance } from "../../hardware-check/src/unit-acceptance.ts";

export const MAX_CONSOLE_EVIDENCE_BYTES = 16384;
export const MAX_CONSOLE_OBSERVATIONS = 16;
export const USAGE_MESSAGE =
  "usage: console-evidence --history <file> [--rig-host] [--register <dir> --zone <zone> --hour <hour>] [--requirements <file>]";
export const FAILURE_MESSAGE = "console-evidence failed";

export interface CommandIo {
  env: Record<string, string | undefined>;
  now: () => Date;
  port: PortDeps;
  /** The root of this repository (the place of the default requirements and of the refusal of a register inside it). */
  root: string;
  record: () => RecordInput;
  openHistory: (file: string) => { read(): string | null; write(text: string): void };
  out: (s: string) => void;
  err: (s: string) => void;
}

interface Args {
  history: string;
  rigHost: boolean;
  register: { dir: string; zone: string; hour: number } | null;
  requirements: string | null;
}

const VALUE_FLAGS = ["--history", "--register", "--zone", "--hour", "--requirements"];

function parse(argv: string[]): Args | null {
  const got: Record<string, string> = {};
  let rigHost = false;
  let seenRig = false;
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]!;
    if (flag === "--rig-host") {
      if (seenRig) return null;
      seenRig = rigHost = true;
      continue;
    }
    if (!VALUE_FLAGS.includes(flag) || Object.hasOwn(got, flag)) return null;
    const v = argv[i + 1];
    if (typeof v !== "string" || v === "" || v.startsWith("--")) return null;
    got[flag] = v;
    i++;
  }
  const history = got["--history"];
  if (history === undefined) return null;
  const trio = ["--register", "--zone", "--hour"].filter((f) => got[f] !== undefined).length;
  if (trio !== 0 && trio !== 3) return null;
  let register: Args["register"] = null;
  if (trio === 3) {
    const hour = got["--hour"]!;
    if (!/^[0-9]{1,2}$/.test(hour)) return null;
    register = { dir: got["--register"]!, zone: got["--zone"]!, hour: Number(hour) };
  }
  return { history, rigHost, register, requirements: got["--requirements"] ?? null };
}

const line = (summary: unknown, observations: unknown[]): string =>
  `${JSON.stringify({ schema: "panelator-hardware-console", version: 1, summary, observations })}\n`;

export function runCommand(argv: string[], io: CommandIo): number {
  try {
    const args = parse(argv);
    if (args === null) {
      io.err(`${USAGE_MESSAGE}\n`);
      return 2;
    }
    const now = io.now();
    if (args.register !== null) {
      try {
        reminderDay(now, { zone: args.register.zone, hour: args.register.hour });
      } catch (e) {
        if (!(e instanceof RangeError)) throw e;
        io.err(`${USAGE_MESSAGE}\n`);
        return 2;
      }
      if (isInside(args.register.dir, io.root)) {
        io.err(`${INSIDE_MESSAGE}\n`);
        return 2;
      }
    }
    const record = io.record();
    const step = hostStep({ now, declared: args.rigHost, env: io.env, port: io.port, history: io.openHistory(args.history) });
    const input: SummaryInputV5 = { now, record, host_observations: step.host };
    if (args.register !== null) {
      const { dir, zone, hour } = args.register;
      const register = loadRegister(dir);
      const pkg = loadPackage(args.requirements ?? join(io.root, DEFAULT_REQUIREMENTS));
      const exports = loadExports(dir, register, now);
      input.register = projectRegisterV3(register, record, now, { zone, hour });
      input.reconciliation = reconcile({ now, pkg, register, exports });
      input.acceptance = projectAcceptance(register, record, now);
    }
    const summary = summarizeV5(input);
    let observations = step.kept.slice(-MAX_CONSOLE_OBSERVATIONS).map((e) => ({ observed_at: e.observed_at, serial: e.serial }));
    let text = line(summary, observations);
    while (Buffer.byteLength(text, "utf8") > MAX_CONSOLE_EVIDENCE_BYTES && observations.length > 0) {
      observations = observations.slice(1);
      text = line(summary, observations);
    }
    if (Buffer.byteLength(text, "utf8") > MAX_CONSOLE_EVIDENCE_BYTES) throw new Error("too large");
    io.out(text);
    return 0;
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
      root,
      record: () => loadPublicRecord(root),
      openHistory: fileHistory,
      out: (s) => void process.stdout.write(s),
      err: (s) => void process.stderr.write(s),
    });
  } catch {
    process.stderr.write(`${FAILURE_MESSAGE}\n`);
    code = 1;
  }
  process.exitCode = code;
}
