import { describe, expect, it } from "vitest";
import { NAMED_READ_MAX, namedEntries, namesEntry } from "../src/chain/named-answers.ts";
import type { QuestionLogEntry } from "../src/state/questions.ts";

const e = (id: number, issue = 447): QuestionLogEntry => ({ event: "answered", issue, question_comment_id: id, reply_comment_id: id + 10, at: "2026-12-01T00:00:00Z", asking_stage: "spec" });

describe("spec 395 naming", () => {
  it("names an entry when the body holds the question id and the issue", () => {
    expect(namesEntry("recorded under question #101 on issue #447", e(101))).toBe(true);
    expect(namesEntry("question #101 on #447.", e(101))).toBe(true);
    expect(namesEntry("#447 question #101", e(101))).toBe(true);
    expect(namesEntry("see question #101 (#447)", e(101))).toBe(true);
    expect(namesEntry("question #101 on #447", e(101))).toBe(true);
  });
  it.each([
    ["the question id without the issue", "question #101"],
    ["the issue without the question id", "on #447"],
    ["a longer question id", "question #1012 on #447"],
    ["a longer issue number", "question #101 on #4470"],
    ["only question #447 beside question #101", "question #447 and question #101"],
    ["a repository-qualified issue", "question #101 on o/r#447"],
    ["a letter before the issue", "question #101 on abc#447"],
    ["a digit before the issue", "question #101 on 1#447"],
    ["an underscore before the issue", "question #101 on _#447"],
  ])("does not name for %s", (_n, body) => {
    expect(namesEntry(body, e(101))).toBe(false);
  });
  it("never names an entry without a question comment id", () => {
    expect(namesEntry("question #101 #447", { ...e(101), question_comment_id: undefined })).toBe(false);
  });
  it("leaves out entries rules 1 and 2 verify, keeps log order and counts an id once", () => {
    const body = "question #1 question #2 question #3 #447 #5";
    const all = [e(1), e(2, 5), e(3), e(3)];
    const got = namedEntries(body, all, (x) => x.issue === 5);
    expect(got.map((n) => n.entry.question_comment_id)).toEqual([1, 3]);
  });
  it("reads the first ten only", () => {
    const all = Array.from({ length: 11 }, (_, i) => e(100 + i));
    const body = `#447 ${all.map((x) => `question #${x.question_comment_id}`).join(" ")}`;
    const got = namedEntries(body, all, () => false);
    expect(got).toHaveLength(11);
    expect(got.filter((n) => n.read)).toHaveLength(NAMED_READ_MAX);
    expect(got[10]).toMatchObject({ read: false });
    expect(got[10]!.entry.question_comment_id).toBe(110);
  });
});
