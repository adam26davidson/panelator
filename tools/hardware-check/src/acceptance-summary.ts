// The acceptance command of spec 430: the version 5 evidence summary of the
// public record of this repository, the projection of one private register
// directory, the offline comparison of the supplier exports with the package
// and the unit acceptance of the same register, as one line of JSON. It writes
// only through `io`, names no path, zone or file in any message, refuses a
// register directory inside this repository, and writes no file. It orders,
// flashes, resets and accepts nothing.
//
//   node tools/hardware-check/src/acceptance-summary.ts --register <dir> --zone <zone> --hour <hour> [--requirements <file>]
import { join } from "node:path";
import { summarizeV5, type HardwareEvidenceSummaryV5 } from "./evidence-summary.ts";
import { loadRegister, projectRegisterV3, reminderDay } from "./order-register.ts";
import { loadPublicRecord } from "./public-record.ts";
import { INSIDE_MESSAGE, isInside, repositoryRoot, type CommandIo } from "./register-summary.ts";
import { loadExports, loadPackage, reconcile } from "./supplier-reconciliation.ts";
import { projectAcceptance } from "./unit-acceptance.ts";

export const USAGE_MESSAGE = "usage: acceptance-summary --register <dir> --zone <zone> --hour <hour> [--requirements <file>]";
export const FAILURE_MESSAGE = "acceptance-summary failed";
export const DEFAULT_REQUIREMENTS = "hardware/carrier/assembly-requirements.yaml";

const FLAGS = ["--register", "--zone", "--hour", "--requirements"];

function parse(argv: string[]): { register: string; zone: string; hour: number; requirements: string | null } | null {
  const got: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]!;
    if (!FLAGS.includes(flag) || Object.hasOwn(got, flag)) return null;
    const v = argv[i + 1];
    if (typeof v !== "string" || v === "" || v.startsWith("--")) return null;
    got[flag] = v;
    i++;
  }
  const hour = got["--hour"];
  if (got["--register"] === undefined || got["--zone"] === undefined || hour === undefined || !/^[0-9]{1,2}$/.test(hour)) return null;
  return { register: got["--register"], zone: got["--zone"], hour: Number(hour), requirements: got["--requirements"] ?? null };
}

/** The version 5 summary of the flags, or the exit code 2 after a usage message written with `usage`. Throws on any other failure. */
export function buildSummaryV5(argv: string[], io: CommandIo, usage: string): HardwareEvidenceSummaryV5 | 2 {
  const args = parse(argv);
  if (args === null) {
    io.err(`${usage}\n`);
    return 2;
  }
  const rule = { zone: args.zone, hour: args.hour };
  const now = io.now();
  try {
    reminderDay(now, rule);
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
    io.err(`${usage}\n`);
    return 2;
  }
  const root = repositoryRoot();
  if (isInside(args.register, root)) {
    io.err(`${INSIDE_MESSAGE}\n`);
    return 2;
  }
  const record = loadPublicRecord(root);
  const register = loadRegister(args.register);
  const pkg = loadPackage(args.requirements ?? join(root, DEFAULT_REQUIREMENTS));
  const exports = loadExports(args.register, register, now);
  return summarizeV5({
    now, record, register: projectRegisterV3(register, record, now, rule), reconciliation: reconcile({ now, pkg, register, exports }),
    acceptance: projectAcceptance(register, record, now),
  });
}

export function runAcceptanceSummary(argv: string[], io: CommandIo): number {
  try {
    const summary = buildSummaryV5(argv, io, USAGE_MESSAGE);
    if (summary === 2) return 2;
    io.out(`${JSON.stringify(summary)}\n`);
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
  process.exitCode = runAcceptanceSummary(process.argv.slice(2), {
    out: (t) => void process.stdout.write(t),
    err: (t) => void process.stderr.write(t),
    now: () => new Date(),
  });
}
