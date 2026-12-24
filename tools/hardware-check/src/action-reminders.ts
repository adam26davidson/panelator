// The reminder command of spec 428: the version 3 evidence summary of the public
// record of this repository and the projection of one private register
// directory, made into a reminder plan, as one line of JSON. It writes only
// through `io`, names no path, zone or file in any message, refuses a directory
// inside this repository, and writes no file. It sends nothing to anyone.
//
//   node tools/hardware-check/src/action-reminders.ts --register <dir> --zone <zone> --hour <hour>
import { summarizeV3 } from "./evidence-summary.ts";
import { loadRegister, projectRegisterV3, reminderDay } from "./order-register.ts";
import { loadPublicRecord } from "./public-record.ts";
import { planReminders } from "./reminder-plan.ts";
import { INSIDE_MESSAGE, isInside, repositoryRoot, type CommandIo } from "./register-summary.ts";

export const USAGE_MESSAGE = "usage: action-reminders --register <dir> --zone <zone> --hour <hour>";
export const FAILURE_MESSAGE = "action-reminders failed";

function parse(argv: string[]): { register: string; zone: string; hour: number } | null {
  const got: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]!;
    if ((flag !== "--register" && flag !== "--zone" && flag !== "--hour") || Object.hasOwn(got, flag)) return null;
    const v = argv[i + 1];
    if (typeof v !== "string" || v === "" || v.startsWith("--")) return null;
    got[flag] = v;
    i++;
  }
  const hour = got["--hour"];
  if (got["--register"] === undefined || got["--zone"] === undefined || hour === undefined || !/^[0-9]{1,2}$/.test(hour)) return null;
  return { register: got["--register"], zone: got["--zone"], hour: Number(hour) };
}

export function runActionReminders(argv: string[], io: CommandIo): number {
  try {
    const args = parse(argv);
    if (args === null) {
      io.err(`${USAGE_MESSAGE}\n`);
      return 2;
    }
    const rule = { zone: args.zone, hour: args.hour };
    const now = io.now();
    let day: string;
    try {
      day = reminderDay(now, rule);
    } catch (e) {
      if (!(e instanceof RangeError)) throw e;
      io.err(`${USAGE_MESSAGE}\n`);
      return 2;
    }
    const root = repositoryRoot();
    if (isInside(args.register, root)) {
      io.err(`${INSIDE_MESSAGE}\n`);
      return 2;
    }
    const record = loadPublicRecord(root);
    const summary = summarizeV3({ now, record, register: projectRegisterV3(loadRegister(args.register), record, now, rule) });
    io.out(`${JSON.stringify(planReminders(summary, day))}\n`);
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
  process.exitCode = runActionReminders(process.argv.slice(2), {
    out: (t) => void process.stdout.write(t),
    err: (t) => void process.stderr.write(t),
    now: () => new Date(),
  });
}
