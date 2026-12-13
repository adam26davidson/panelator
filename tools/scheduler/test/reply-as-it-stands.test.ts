import { describe, expect, it } from "vitest";
import { replySuffix, replyToRead } from "../src/chain/reply-as-it-stands.ts";
import type { CommentAsItStands } from "../src/github/types.ts";
import type { QuestionLogEntry } from "../src/state/questions.ts";

const M = "maint";
const entry = (x: Partial<QuestionLogEntry> = {}): QuestionLogEntry => ({ issue: 1, at: "t", event: "answered", asking_stage: "plan", question_comment_id: 101, reply_comment_id: 111, answer: "done", channel: "issue", ...x });
const comment = (x: Partial<CommentAsItStands> = {}): CommentAsItStands => ({ id: 111, author: M, body: "done\nI renewed the login.\nRun the check first.", lastEditedAt: "2026-11-22T10:31:00Z", editors: [M], deletedBy: [], editCount: 1, ...x });
const sfx = (c: CommentAsItStands | null, e = entry()) => replySuffix(e, M, { ok: c });

describe("replyToRead", () => {
  it("names the reply unless there is none or it came by Telegram", () => {
    expect(replyToRead(entry())).toBe(111);
    expect(replyToRead(entry({ channel: undefined }))).toBe(111);
    expect(replyToRead(entry({ reply_comment_id: undefined }))).toBeNull();
    expect(replyToRead(entry({ channel: "telegram" }))).toBeNull();
  });
});
describe("replySuffix", () => {
  it("shows an edited maintainer reply", () => {
    expect(sfx(comment())).toBe(" | Reply #111 as it stands, edited by the maintainer (last edit 2026-11-22T10:31:00Z): done I renewed the login. Run the check first.");
  });
  it("appends nothing when equal or never edited", () => {
    expect(sfx(comment({ body: "done" }))).toBe("");
    expect(sfx(comment({ lastEditedAt: null }))).toBe("");
  });
  it("shows no text when the history cannot be trusted", () => {
    const note = " | Reply #111 was edited by someone other than the maintainer, or its edit history cannot be checked; its current text is not shown";
    expect(sfx(comment({ editors: ["other"] }))).toBe(note);
    expect(sfx(comment({ editors: [null] }))).toBe(note);
    expect(sfx(comment({ deletedBy: ["other"] }))).toBe(note);
    expect(sfx(comment({ author: "other" }))).toBe(note);
    expect(sfx(comment({ editCount: 101 }))).toBe(note);
  });
  it("notes a missing comment and a failed read", () => {
    expect(sfx(null)).toBe(" | Reply #111 no longer exists");
    expect(replySuffix(entry(), M, { error: "boom\nmore" })).toBe(" | Reply #111 could not be read (boom)");
  });
});
