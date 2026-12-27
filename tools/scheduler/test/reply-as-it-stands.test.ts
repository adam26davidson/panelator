import { describe, expect, it } from "vitest";
import { replyStands, replySuffix, replyToRead } from "../src/chain/reply-as-it-stands.ts";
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

describe("replyStands (spec 395)", () => {
  const A = "app[bot]";
  const stands = (c: CommentAsItStands | null, e = entry()) => replyStands(e, M, A, { ok: c });
  const notOwn = { stands: false, reason: "reply #111 is not the maintainer's own, or its edit history cannot be checked" };
  it("stands when never edited or edited only by the maintainer, whatever kind, flag or date", () => {
    expect(stands(comment({ lastEditedAt: null, editors: [], editCount: 0 }))).toEqual({ stands: true });
    expect(stands(comment())).toEqual({ stands: true });
    const q = { kind: "capability", protected_change: true } as unknown as QuestionLogEntry["question"];
    expect(stands(comment(), entry({ question: q, at: "2020-01-01T00:00:00Z" }))).toEqual({ stands: true });
  });
  it("gives each reason", () => {
    expect(replyStands(entry({ reply_comment_id: undefined }), M, A, null)).toEqual({ stands: false, reason: "it has no reply comment of the maintainer's to read" });
    expect(stands(null)).toEqual({ stands: false, reason: "reply #111 no longer exists" });
    expect(replyStands(entry(), M, A, { error: "boom\nmore" })).toEqual({ stands: false, reason: "reply #111 could not be read (boom)" });
    expect(stands(comment({ author: "other", lastEditedAt: null }))).toEqual(notOwn);
    expect(stands(comment({ editors: ["other"] }))).toEqual(notOwn);
    expect(stands(comment({ editors: [null] }))).toEqual(notOwn);
    expect(stands(comment({ deletedBy: ["other"] }))).toEqual(notOwn);
    expect(stands(comment({ editCount: 101 }))).toEqual(notOwn);
  });
  describe("a Telegram entry (spec 542)", () => {
    const tg = entry({ channel: "telegram" });
    const rec = (x: Partial<CommentAsItStands> = {}) => comment({ author: "app", lastEditedAt: null, editors: [], editCount: 0, body: "Answer\n<!-- panelator-telegram-answer:5 -->", ...x });
    const notRecord = { stands: false, reason: "reply #111 is not the scheduler's unedited record of the maintainer's Telegram answer" };
    it("stands for the App's unedited marked comment, with or without [bot] on either login", () => {
      expect(stands(rec(), tg)).toEqual({ stands: true });
      expect(stands(rec({ author: "app[bot]" }), tg)).toEqual({ stands: true });
      expect(replyStands(tg, M, "app", { ok: rec({ author: "app[bot]" }) })).toEqual({ stands: true });
    });
    it("gives each reason", () => {
      expect(replyStands(entry({ channel: "telegram", reply_comment_id: undefined }), M, A, null)).toEqual({ stands: false, reason: "it has no reply comment of the maintainer's to read" });
      expect(stands(null, tg)).toEqual({ stands: false, reason: "reply #111 no longer exists" });
      expect(replyStands(tg, M, A, { error: "boom\nmore" })).toEqual({ stands: false, reason: "reply #111 could not be read (boom)" });
      expect(stands(rec({ author: M }), tg)).toEqual(notRecord);
      expect(stands(rec({ author: "other" }), tg)).toEqual(notRecord);
      expect(stands(rec({ lastEditedAt: "2026-11-22T10:31:00Z", editors: ["app"] }), tg)).toEqual(notRecord);
      expect(stands(rec({ lastEditedAt: "2026-11-22T10:31:00Z", editors: [M] }), tg)).toEqual(notRecord);
      expect(stands(rec({ body: "Answer" }), tg)).toEqual(notRecord);
      expect(stands(rec({ body: "<!-- panelator-telegram-answer:x -->" }), tg)).toEqual(notRecord);
    });
    it("rejects an App-authored reply comment of another channel", () => {
      expect(stands(rec(), entry())).toEqual(notOwn);
      expect(stands(rec(), entry({ channel: undefined }))).toEqual(notOwn);
    });
  });
});
