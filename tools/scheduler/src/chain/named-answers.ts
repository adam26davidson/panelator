import type { QuestionLogEntry } from "../state/questions.ts";

/** Spec 395 section 3: at most this many named entries are read for one stage input. */
export const NAMED_READ_MAX = 10;

/**
 * Spec 395 section 3: an issue's body *names* an answered entry when it holds `question #<id>` (not followed by a digit)
 * and `#<issue>` (not followed by a digit, not preceded by a letter, a digit, `_`, `/` or the word `question `).
 * Pure: the body is the one the scheduler read from GitHub.
 */
export function namesEntry(body: string, entry: QuestionLogEntry): boolean {
  if (entry.question_comment_id === undefined) return false;
  if (!new RegExp(`question #${entry.question_comment_id}(?!\\d)`).test(body)) return false;
  return new RegExp(`(?<![A-Za-z0-9_/])(?<!question )#${entry.issue}(?!\\d)`).test(body);
}

export interface NamedEntry {
  entry: QuestionLogEntry;
  /** False for a named entry past the bound: it is unverified and nothing is read for it. */
  read: boolean;
}

/**
 * Spec 395 section 3: the answered entries, in log order, that `verifiedByRules` (rules 1 and 2) does not verify and that
 * the body names; the first ten are to be read. An id counts once, by its first answered entry.
 */
export function namedEntries(body: string, answered: QuestionLogEntry[], verifiedByRules: (e: QuestionLogEntry) => boolean): NamedEntry[] {
  const seen = new Set<number>();
  const out: NamedEntry[] = [];
  for (const entry of answered) {
    const id = entry.question_comment_id;
    if (id === undefined || seen.has(id)) continue;
    seen.add(id);
    if (verifiedByRules(entry) || !namesEntry(body, entry)) continue;
    out.push({ entry, read: out.length < NAMED_READ_MAX });
  }
  return out;
}
