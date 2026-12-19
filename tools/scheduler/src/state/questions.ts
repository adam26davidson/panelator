import { appendFile, readFile } from "node:fs/promises";
import { validate } from "../schema/validate.ts";
import { record } from "../events/store.ts";
import type { AskingStage, Question } from "../types.ts";
import type { StatePaths } from "./paths.ts";

export type RequestOutcome = "approved" | "denied" | "verified" | "check_failed" | "declined" | "text";
export interface QuestionLogEntry {
  channel?: 'telegram'|'issue';
  telegram_message_id?: number;
  issue: number;
  at: string;
  event: "asked" | "checked" | "sent" | "delivered" | "reminded" | "answered";
  asking_stage: AskingStage;
  question_comment_id?: number;
  question?: Question;
  verdict?: string;
  reasoning?: string;
  reply_comment_id?: number;
  answer?: string;
  request?: Question["request"];
  outcome?: RequestOutcome;
}

export async function appendQuestionLog(p: StatePaths, entry: QuestionLogEntry, contactText = ""): Promise<void> {
  const v = validate("question-log-entry", entry);
  if (!v.ok) throw new Error(`invalid question-log entry: ${v.errors.join("; ")}`);
  await appendFile(p.questionsLog, JSON.stringify(entry) + "\n");
  await record(p, "question", entry.at, entry as unknown as Record<string, unknown>, { issue: entry.issue });
  if (entry.event === "sent" || entry.event === "reminded") {
    // Spec 068 AC-3: a sent request is one contact whose kind is the request's type, carrying the request.
    const asRequest = entry.event === "sent" && entry.request !== undefined;
    await record(p, "maintainer.contact", entry.at, {
      channel: entry.channel ?? "issue", kind: asRequest ? entry.request!.type : entry.event === "sent" ? "question" : "reminder", issue: entry.issue,
      ...(entry.question_comment_id === undefined ? {} : { question_comment_id: entry.question_comment_id }), label: asRequest ? "request" : entry.asking_stage, text: contactText,
      ...(asRequest ? { request: entry.request } : {}),
    }, { issue: entry.issue });
  } else if (entry.event === "answered" && entry.request !== undefined) {
    await record(p, "maintainer.contact", entry.at, {
      channel: entry.channel ?? "issue", kind: entry.request.type, issue: entry.issue,
      ...(entry.question_comment_id === undefined ? {} : { question_comment_id: entry.question_comment_id }), label: "answer", text: entry.answer ?? "",
      request: entry.request, ...(entry.outcome === undefined ? {} : { outcome: entry.outcome }),
    }, { issue: entry.issue });
  }
}

/** Every `answered` line of the log, oldest first. */
export async function answeredEntries(p: StatePaths): Promise<QuestionLogEntry[]> {
  let text: string;
  try {
    text = await readFile(p.questionsLog, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
  const out: QuestionLogEntry[] = [];
  for (const line of text.split("\n")) {
    if (!line) continue;
    let e: QuestionLogEntry;
    try {
      e = JSON.parse(line) as QuestionLogEntry;
    } catch {
      continue; // a line torn by a crash mid-append verifies nothing
    }
    if (e.event === "answered") out.push(e);
  }
  return out;
}

/** The `answered` line for a question comment, if any: the citation check and the resume's no-duplicate rule use it. */
export async function answeredEntry(p: StatePaths, questionCommentId: number): Promise<QuestionLogEntry | null> {
  return (await answeredEntries(p)).find((e) => e.question_comment_id === questionCommentId) ?? null;
}

/** The issue's own answered questions, oldest first; the question check also reads rewrite predecessors' (spec 331). */
export async function answeredForIssue(p: StatePaths, issue: number): Promise<QuestionLogEntry[]> {
  return (await answeredEntries(p)).filter((e) => e.issue === issue);
}
