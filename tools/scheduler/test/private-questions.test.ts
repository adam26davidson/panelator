import { describe, expect, it } from "vitest";
import { initialChainState } from "../src/chain/machine.ts";
import type { PausedRecord } from "../src/state/paused.ts";
import { emptyTelegram } from "../src/state/paused.ts";
import { matchUpdate, openQuestionsList } from "../src/telegram/questions.ts";

// Spec 558 AC-12: a private and a public question of issue 7, both open.
const base = (over: object): PausedRecord => ({
  issue: 7, phase: "paused", nonce: "a", state: initialChainState(7),
  question: { kind: "product", question: "Choose?", options: [{ label: "one", cost: "none" }], recommendation: "one" },
  asking_stage: "plan", question_comment_id: 1, asked_at: new Date(10000).toISOString(), reminded: false, answer: null, reply_comment_id: null,
  telegram: { ...emptyTelegram(), sent: true, message_id: 10, sent_at: new Date(10000).toISOString(), thread_message_ids: [10] }, ...over,
}) as PausedRecord;
const pub = base({ issue_title: "Public thing" });
const priv = base({ lane: "private", nonce: "b", state: { ...initialChainState(7), advisoryId: "GHSA-aaaa-bbbb-cccc" }, telegram: { ...emptyTelegram(), sent: true, message_id: 20, sent_at: new Date(10000).toISOString(), thread_message_ids: [20] } });
const pending = { list_message_id: 99, text: "the answer", at: "2026-12-28T00:00:00Z" };
const reply = (text: string) => ({ update_id: 1, message: { message_id: 30, date: 11, chat: { id: 1 }, text, reply_to_message: { message_id: 99 } } });
const cb = (data: string) => ({ update_id: 1, callback_query: { id: "c", data, message: { message_id: 99 } } }) as never;

describe("private questions in the Telegram list (spec 558 AC-12)", () => {
  it("lists a private record as p<n> Private fix <id> with pick:p<n>, a public one as before", () => {
    const l = openQuestionsList([priv, pub]);
    expect(l.text).toBe("p7 Private fix GHSA-aaaa-bbbb-cccc\n#7 Public thing");
    expect(l.reply_markup.inline_keyboard.map((r) => r[0]!.callback_data)).toEqual(["pick:p7", "pick:7"]);
  });
  it("picks a private record only by pick:p<n> or a reply naming p<n>, a public one only by pick:<n>, <n> or #<n>", () => {
    const both = [priv, pub];
    const who = (u: never) => { const m = matchUpdate(u, both, pending); return m.kind === "pick" ? m.record.nonce : m.kind; };
    expect(who(cb("pick:p7"))).toBe("b");
    expect(who(reply("p7") as never)).toBe("b");
    expect(who(cb("pick:7"))).toBe("a");
    expect(who(reply("#7") as never)).toBe("a");
    expect(who(reply("7") as never)).toBe("a");
    expect(matchUpdate(cb("pick:p7"), [pub], pending).kind).not.toBe("pick");
  });
});

import { privateNotifier } from "../src/notify/chain.ts";
describe("private notices (spec 558 AC-12)", () => {
  it("prefixes the label and the text so a private notice of issue 7 differs from a public one", async () => {
    const sent: { label: string; text: string; issue: number }[] = [];
    const n = privateNotifier({ notify: async (x) => { sent.push(x); } }, "GHSA-aaaa-bbbb-cccc", "o/sec");
    await n.notify({ issue: 7, gate: "question", label: "question-7", text: "Choose?" });
    expect(sent).toEqual([{ issue: 7, gate: "question", label: "private-question-7", text: "Private fix GHSA-aaaa-bbbb-cccc (o/sec#7): Choose?" }]);
  });
});
