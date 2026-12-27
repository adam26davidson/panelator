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

export type ReplyRead = { ok: CommentAsItStands | null } | { error: string };

const noBot = (login: string) => login.replace(/\[bot\]$/, "");
const TELEGRAM_MARKER = /<!-- panelator-telegram-answer:\d+ -->/;

/**
 * Spec 395 section 3, AC-2, and spec 542 section 3: whether the record of a named answer still stands, or why not. For a reply comment it is the
 * maintainer's own reply; for a Telegram entry it is the scheduler's unedited comment (the App's, with the Telegram-answer marker). `read` is null
 * when there was no reply comment to read. Pure.
 */
export function replyStands(entry: QuestionLogEntry, maintainer: string, appLogin: string, read: ReplyRead | null): { stands: true } | { stands: false; reason: string } {
  const id = entry.reply_comment_id;
  if (read === null) return { stands: false, reason: "it has no reply comment of the maintainer's to read" };
  if ("error" in read) return { stands: false, reason: `reply #${id} could not be read (${read.error.split("\n")[0]})` };
  const c = read.ok;
  if (c === null) return { stands: false, reason: `reply #${id} no longer exists` };
  if (entry.channel === "telegram") {
    const record = c.author !== null && noBot(c.author) === noBot(appLogin) && c.lastEditedAt === null && TELEGRAM_MARKER.test(c.body);
    return record ? { stands: true } : { stands: false, reason: `reply #${id} is not the scheduler's unedited record of the maintainer's Telegram answer` };
  }
  const own = c.author === maintainer
    && (c.lastEditedAt === null || (c.editCount <= 100 && c.editors.every((e) => e === maintainer) && c.deletedBy.every((d) => d === maintainer)));
  return own ? { stands: true } : { stands: false, reason: `reply #${id} is not the maintainer's own, or its edit history cannot be checked` };
}
