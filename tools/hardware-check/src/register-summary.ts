// The summary command of spec 427 AC-15: the version 2 evidence summary of the
// public record of this repository and the projection of one private register
// directory, as one line of JSON. It writes only through `io`, names no path in
// any message, and refuses a directory inside this repository.
//
//   node tools/hardware-check/src/register-summary.ts --register <dir>
import { realpathSync } from "node:fs";
import { dirname, relative, resolve, isAbsolute, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { summarizeV2 } from "./evidence-summary.ts";
import { loadRegister, projectRegister } from "./order-register.ts";
import { loadPublicRecord } from "./public-record.ts";

export interface CommandIo {
  out(text: string): void;
  err(text: string): void;
  now(): Date;
}

export const USAGE_MESSAGE = "usage: register-summary --register <dir>";
export const INSIDE_MESSAGE = "the register directory must be outside this repository";
export const FAILURE_MESSAGE = "register-summary failed";

/** The root of the repository this module is in: tools/hardware-check/src/ is three levels down. */
export function repositoryRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
}

/** True when `dir` is the root or lies inside it, by its resolved path or its real path. */
export function isInside(dir: string, root: string): boolean {
  const within = (a: string, b: string) => {
    const r = relative(b, a);
    return r === "" || (r !== ".." && !r.startsWith(`..${sep}`) && !isAbsolute(r));
  };
  const realOrSelf = (p: string): string => {
    try {
      return realpathSync(p);
    } catch {
      return p;
    }
  };
  const d = resolve(dir);
  return within(d, root) || within(realOrSelf(d), realOrSelf(root));
}

function parse(argv: string[]): { register: string } | null {
  let register: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] !== "--register" || register !== null) return null;
    const v = argv[i + 1];
    if (typeof v !== "string" || v === "" || v.startsWith("--")) return null;
    register = v;
    i++;
  }
  return register === null ? null : { register };
}

export function runRegisterSummary(argv: string[], io: CommandIo): number {
  try {
    const args = parse(argv);
    if (args === null) {
      io.err(`${USAGE_MESSAGE}\n`);
      return 2;
    }
    const root = repositoryRoot();
    if (isInside(args.register, root)) {
      io.err(`${INSIDE_MESSAGE}\n`);
      return 2;
    }
    const now = io.now();
    const record = loadPublicRecord(root);
    const summary = summarizeV2({ now, record, register: projectRegister(loadRegister(args.register), record, now) });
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
  process.exitCode = runRegisterSummary(process.argv.slice(2), {
    out: (t) => void process.stdout.write(t),
    err: (t) => void process.stderr.write(t),
    now: () => new Date(),
  });
}
