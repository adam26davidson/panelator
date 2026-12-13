import type { CommentAsItStands } from "../github/types.ts";
import type { QuestionLogEntry } from "../state/questions.ts";

const oneLine = (text: string) => text.replace(/\s*\n\s*/g, " ").trim();

/** Spec 254 AC-2: the reply comment to read for a verified id, or null when there is nothing to show. */
export function replyToRead(entry: QuestionLogEntry): number | null {
  if (entry.reply_comment_id === undefined || entry.reply_comment_id === null) return null;
  if (entry.channel === "telegram") return null;
  return entry.reply_comment_id;
}

/** Spec 254 AC-1 to AC-3: the text appended to a verified id's line (empty when nothing is appended). */
export function replySuffix(entry: QuestionLogEntry, maintainer: string, read: { ok: CommentAsItStands | null } | { error: string }): string {
  const id = entry.reply_comment_id;
  if ("error" in read) return ` | Reply #${id} could not be read (${read.error.split("\n")[0]})`;
  const c = read.ok;
  if (c === null) return ` | Reply #${id} no longer exists`;
  if (c.lastEditedAt === null) return "";
  const trusted = c.author === maintainer && c.editCount <= 100 && c.editors.every((e) => e === maintainer) && c.deletedBy.every((d) => d === maintainer);
  if (!trusted) return ` | Reply #${id} was edited by someone other than the maintainer, or its edit history cannot be checked; its current text is not shown`;
  const now = oneLine(c.body);
  if (now === oneLine(entry.answer ?? "")) return "";
  return ` | Reply #${id} as it stands, edited by the maintainer (last edit ${c.lastEditedAt}): ${now}`;
}
