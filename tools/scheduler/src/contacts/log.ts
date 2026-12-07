import { appendFile, mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { validate } from "../schema/validate.ts";
import type { StatePaths } from "../state/paths.ts";

/** Spec 083 AC-3: the two shapes of a contacts log line. */
export type ContactLogLine =
  | { at: string; event: "refused"; actor: string; run_id: string | null; party: string; command: string[] }
  | {
      at: string; event: "removed"; actor: "maintainer"; party: string;
      entry: { party: string; channel: string; approved_at: string; question_comment_id: number | string | null; issue: number | null };
    };

/** The one writer of contacts/log.jsonl. Throws, writing nothing, on a line that fails the schema. */
export async function appendContactLog(paths: StatePaths, line: ContactLogLine): Promise<void> {
  const v = validate("contacts-log-entry", line);
  if (!v.ok) throw new Error(`invalid contacts log entry: ${v.errors.join("; ")}`);
  await mkdir(dirname(paths.contactsLog), { recursive: true });
  await appendFile(paths.contactsLog, JSON.stringify(line) + "\n");
}

export async function readContactLog(paths: StatePaths, since?: string): Promise<ContactLogLine[]> {
  let text: string;
  try {
    text = await readFile(paths.contactsLog, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
  return text.split("\n").filter(Boolean).map((l) => JSON.parse(l) as ContactLogLine).filter((l) => !since || l.at >= since);
}

const CONTENT_FLAGS = new Set(["--body", "-b", "--body-file", "--title", "-t", "--field", "-f", "--raw-field", "-F", "--input"]);

/** The letters of the content-carrying short flags. */
const CONTENT_LETTERS = new Set([...CONTENT_FLAGS].filter((f) => f.length === 2).map((f) => f[1]));

/** Where the first content letter after the dash is, or -1. */
const contentAt = (a: string): number => a.split("").findIndex((c, i) => i > 0 && CONTENT_LETTERS.has(c));

/** A single-dash argument of three or more characters, starting with a letter, that holds a content letter. */
const isGroup = (a: string): boolean => /^-[A-Za-z]./s.test(a) && contentAt(a) > 0;

const canTakeValue = (a: string): boolean => CONTENT_FLAGS.has(a) || (isGroup(a) && CONTENT_LETTERS.has(a[a.length - 1]));

/**
 * Spec 083 AC-1: argv after `gh` with the value of every content-carrying flag replaced by `<omitted>`.
 * Spec 159: that includes values attached to a short flag or a group of them. Which short flags are
 * boolean depends on the subcommand, so this errs toward omitting too much.
 */
export function redactCommand(argv: string[]): string[] {
  return argv.map((a, i) => {
    // Judged on the argument as given, so an omitted one can still claim the next.
    if (i > 0 && canTakeValue(argv[i - 1])) return "<omitted>";
    const eq = a.indexOf("=");
    if (a.startsWith("--") && eq > 0 && CONTENT_FLAGS.has(a.slice(0, eq))) return `${a.slice(0, eq)}=<omitted>`;
    if (!isGroup(a)) return a;
    const k = contentAt(a);
    if (k === a.length - 1) return a;
    return a.slice(0, k + 1) + (a[k + 1] === "=" ? "=<omitted>" : "<omitted>");
  });
}
