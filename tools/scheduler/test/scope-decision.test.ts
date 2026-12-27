import { mkdtempSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { validate } from "../src/schema/validate.ts";
import { initialChainState } from "../src/chain/machine.ts";
import { writePaused } from "../src/state/paused.ts";
import { checkInstallationScope } from "../src/contacts/scope.ts";
import { scopeCommand } from "../src/contacts/commands.ts";
import { CUT_SUFFIX } from "../src/notify/telegram.ts";
import { TelegramAnswers } from "../src/telegram/answers.ts";
import { TelegramClient } from "../src/telegram/client.ts";
import { telegramChannel } from "../src/telegram/channel.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";
import { formatScopeAuthLine, judgeScope, readScopeRecord, scopeKey, termHolds, writeScopeRecord, type ScopeRecord } from "../src/contacts/scope-decision.ts";
import { fakeTelegram } from "./helpers/fake-telegram.ts";

const mk = async () => {
  const paths = statePaths(join(mkdtempSync(join(tmpdir(), "scope-")), "state"));
  await ensureStateDirs(paths);
  return paths;
};
const found = (...repos: string[]) => ({ installations: [7], repository_selection: "selected" as const, repositories: [...repos, "o/r"].sort() });
const F = found("o/other");
const failed = (f = F) => ({ status: "failed" as const, reason: `also ${f.repositories.join(",")}`, found: f });
const NOW = new Date("2026-12-17T10:00:00Z");

describe("the scope check says what it found (spec 281 AC-1)", () => {
  const app = (installs: { id: number; repository_selection: string }[], repos: string[]) => ({ appInstallations: async () => installs, installationRepositories: async () => repos });
  const ctx = (a: ReturnType<typeof app>) => ({ app: a, installationId: 7, repo: "o/r" });
  it("returns found for a second repository, for all, for a second installation, and for a missing one", async () => {
    expect(await checkInstallationScope(ctx(app([{ id: 7, repository_selection: "selected" }], ["o/other", "o/r"])))).toMatchObject({ status: "failed", found: { installations: [7], repository_selection: "selected", repositories: ["o/other", "o/r"] } });
    const all = (await checkInstallationScope(ctx(app([{ id: 7, repository_selection: "all" }], ["o/r", "o/x"])))) as { reason: string; found: unknown };
    expect(all.reason).toContain("repository_selection is all (all repositories)");
    expect(all.reason).toContain("o/x");
    expect(all.found).toEqual({ installations: [7], repository_selection: "all", repositories: ["o/r", "o/x"] });
    const two = (await checkInstallationScope(ctx(app([{ id: 8, repository_selection: "selected" }, { id: 7, repository_selection: "selected" }], ["o/r"])))) as { found: unknown };
    expect(two.found).toEqual({ installations: [7, 8], repository_selection: "selected", repositories: ["o/r"] });
    const none = (await checkInstallationScope(ctx(app([{ id: 8, repository_selection: "selected" }], ["o/r"])))) as { found: unknown };
    expect(none.found).toEqual({ installations: [8], repository_selection: null, repositories: null });
  });
  it("gives the same result for the same answers", async () => {
    const a = app([{ id: 7, repository_selection: "selected" }], ["o/other", "o/r"]);
    expect(await checkInstallationScope(ctx(a))).toEqual(await checkInstallationScope(ctx(a)));
  });
});

describe("the record and the term rule (spec 281 AC-2, AC-3)", () => {
  it("reads missing, unparsable and invalid files as empty, the last two with a log line, and round-trips", async () => {
    const paths = await mk();
    const lines: Record<string, unknown>[] = [];
    expect(await readScopeRecord(paths, (r) => lines.push(r))).toEqual({ asked: null, decision: null });
    expect(lines).toEqual([]);
    mkdirSync(dirname(paths.contactsScope), { recursive: true });
    writeFileSync(paths.contactsScope, "{nope");
    expect(await readScopeRecord(paths, (r) => lines.push(r))).toEqual({ asked: null, decision: null });
    writeFileSync(paths.contactsScope, JSON.stringify({ asked: null, decision: { found: F, until: null, until_issue: null, recorded_at: "x", by: "command" } }));
    expect(await readScopeRecord(paths, (r) => lines.push(r))).toEqual({ asked: null, decision: null });
    expect(lines.map((l) => l.kind)).toEqual(["contact-scope-record-unreadable", "contact-scope-record-unreadable"]);
    const rec: ScopeRecord = { asked: { found: F, at: NOW.toISOString(), message_id: 5 }, decision: { found: F, until: "2026-12-20", until_issue: null, recorded_at: NOW.toISOString(), by: "telegram" } };
    await writeScopeRecord(paths, rec);
    expect(await readScopeRecord(paths)).toEqual(rec);
  });
  it("rejects malformed terms rather than silently keeping a scope indefinitely", async () => {
    const paths = await mk();
    mkdirSync(dirname(paths.contactsScope), { recursive: true });
    const decision = { found: F, until: "2026-12-20", until_issue: null, recorded_at: NOW.toISOString(), by: "command" };
    for (const term of [
      { until: "2026-99-99", until_issue: null },
      { until: "2026-02-30", until_issue: null },
      { until: null, until_issue: null },
      { until: "2026-12-20", until_issue: 12 },
      { until: null, until_issue: 0 },
      { until: null, until_issue: 1.5 },
    ]) {
      const rec = { asked: null, decision: { ...decision, ...term } };
      expect(validate("contact-scope", rec).ok, JSON.stringify(term)).toBe(false);
      writeFileSync(paths.contactsScope, JSON.stringify(rec));
      const log = vi.fn();
      expect(await readScopeRecord(paths, log)).toEqual({ asked: null, decision: null });
      expect(log).toHaveBeenCalledWith(expect.objectContaining({ kind: "contact-scope-record-unreadable" }));
    }
  });
  it("holds a date term through that day, and an issue term while the issue is open", async () => {
    const dec = (o: object) => ({ found: F, until: null, until_issue: null, recorded_at: "x", by: "command" as const, ...o });
    const log: Record<string, unknown>[] = [];
    const ctx = (issue: (n: number) => Promise<any>) => ({ now: NOW, gh: { issue }, log: (r: Record<string, unknown>) => log.push(r) });
    expect(await termHolds(dec({ until: "2026-12-17" }), ctx(async () => null))).toBe(true);
    expect(await termHolds(dec({ until: "2026-12-16" }), ctx(async () => null))).toBe(false);
    expect(await termHolds(dec({ until_issue: 3 }), ctx(async () => ({ state: "open" })))).toBe(true);
    expect(await termHolds(dec({ until_issue: 3 }), ctx(async () => ({ state: "closed" })))).toBe(false);
    expect(await termHolds(dec({ until_issue: 3 }), ctx(async () => null))).toBe(false);
    expect(await termHolds(dec({ until_issue: 3 }), ctx(async () => { throw Object.assign(new Error("gone"), { status: 410 }); }))).toBe(false);
    expect(log).toEqual([]);
    expect(await termHolds(dec({ until_issue: 3 }), ctx(async () => { throw Object.assign(new Error("down"), { status: 502 }); }))).toBe(true);
    expect(log.map((l) => l.kind)).toEqual(["contact-scope-term-unchecked"]);
  });
});

describe("judgeScope (spec 281 AC-3, AC-4)", () => {
  const setup = async (telegramConfigured = false) => {
    const paths = await mk();
    const log: Record<string, unknown>[] = [];
    const notices: { label: string; text: string }[] = [];
    const server = await fakeTelegram();
    const channel = telegramChannel(new TelegramClient("SECRET", 42, server.url));
    const gh = { issue: async (): Promise<any> => ({ state: "open" }) };
    const deps = (o: object = {}) => ({ paths, repo: "o/r", telegram: telegramConfigured ? channel : null, telegramConfigured, notifier: { notify: async (n: { label: string; text: string }) => { notices.push(n); } }, gh, now: () => NOW, log: (r: Record<string, unknown>) => log.push(r), ...o });
    return { paths, log, notices, server, deps };
  };
  it("asks once per scope through the notifier when no Telegram is configured, and records the question", async () => {
    const t = await setup();
    try {
      expect(await judgeScope(failed(), t.deps())).toEqual({ kind: "asked", why: "new" });
      expect(await judgeScope(failed(), t.deps())).toEqual({ kind: "pending" });
      expect(t.notices.map((n) => n.label)).toEqual(["contact-scope"]);
      expect(t.notices[0]!.text.split("\n")[0]).toBe("contact-scope: the App installation reaches more than o/r");
      expect((await readScopeRecord(t.paths)).asked).toEqual({ found: F, at: NOW.toISOString(), message_id: null });
      expect(await judgeScope(failed(found("o/second")), t.deps())).toEqual({ kind: "asked", why: "changed" });
      expect(t.notices).toHaveLength(2);
    } finally { await t.server.close(); }
  });
  it("spec 550 AC-5: with two expected repositories the question's first line and fix name both", async () => {
    const t = await setup();
    try {
      await judgeScope(failed(), t.deps({ expected: ["o/r", "o/r-private"] }));
      const lines = t.notices[0]!.text.split("\n");
      expect(lines[0]).toBe("contact-scope: the App installation reaches more than o/r and o/r-private");
      expect(t.notices[0]!.text).toContain("set Only select repositories to o/r and o/r-private");
      expect(formatScopeAuthLine({ status: "ok" }, "o/r", { asked: null, decision: null }, ["o/r", "o/r-private"])).toBe("installation scope ok (no repository but o/r and o/r-private)");
    } finally { await t.server.close(); }
  });
  it("leaves the record when the send is suppressed, and asks again at the next judgement", async () => {
    const t = await setup();
    try {
      const suppressed = t.deps({ notifier: { notify: async () => ({ channel: "suppressed" }) } });
      expect(await judgeScope(failed(), suppressed)).toMatchObject({ kind: "send-failed" });
      expect(await readScopeRecord(t.paths)).toEqual({ asked: null, decision: null });
      expect(await judgeScope(failed(), t.deps())).toEqual({ kind: "asked", why: "new" });
    } finally { await t.server.close(); }
  });
  it("fails the send when Telegram is configured but not attached", async () => {
    const t = await setup(true);
    try {
      expect(await judgeScope(failed(), t.deps({ telegram: null }))).toMatchObject({ kind: "send-failed" });
      expect(await readScopeRecord(t.paths)).toEqual({ asked: null, decision: null });
    } finally { await t.server.close(); }
  });
  it("sends the question with two buttons through the channel, cut to the limit with the whole found on record", async () => {
    const t = await setup(true);
    try {
      const big = found(...Array.from({ length: 130 }, (_, i) => `o/repository-with-a-long-name-${i}`));
      const r = { status: "failed" as const, reason: `the installation also reaches ${big.repositories.join(", ")}`, found: big };
      expect(await judgeScope(r, t.deps())).toEqual({ kind: "asked", why: "new" });
      const m = t.server.sent[0]! as { text: string; reply_markup: { inline_keyboard: { text: string; callback_data: string }[][] } };
      expect(m.text.length).toBeLessThanOrEqual(4096);
      expect(m.text.endsWith(CUT_SUFFIX)).toBe(true);
      expect(m.text.startsWith("contact-scope: the App installation reaches more than o/r")).toBe(true);
      expect(m.reply_markup.inline_keyboard[0]!.map((b) => b.callback_data)).toEqual([`scope:narrowed:${scopeKey(big)}`, `scope:keep30:${scopeKey(big)}`]);
      expect((await readScopeRecord(t.paths)).asked!.found).toEqual(big);
      const events = readdirSync(t.paths.events).flatMap((f) => readFileSync(join(t.paths.events, f), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)));
      expect(events.filter((e) => e.kind === "maintainer.contact" && e.payload.label === "contact-scope")).toHaveLength(1);
    } finally { await t.server.close(); }
  });
  it("is silent while a decision holds, still failed; asks again when its term ends; clears on ok; notes an unchecked scope", async () => {
    const t = await setup();
    try {
      await judgeScope(failed(), t.deps());
      const kept = await scopeCommand(["keep", "--until", "2026-12-18"], { paths: t.paths, now: () => NOW, log: () => {} });
      expect(kept.exitCode).toBe(0);
      expect(await judgeScope(failed(), t.deps())).toEqual({ kind: "kept" });
      expect(await judgeScope(failed(), t.deps({ now: () => new Date("2026-12-19T00:00:00Z") }))).toEqual({ kind: "asked", why: "term-ended" });
      expect(t.notices[1]!.text).toContain("until 2026-12-18");
      expect((await readScopeRecord(t.paths)).decision).toBeNull();
      const before = await readScopeRecord(t.paths);
      expect(await judgeScope({ status: "failed", reason: "scope check failed: boom" }, t.deps())).toMatchObject({ kind: "unchecked" });
      expect(t.notices.at(-1)).toEqual({ issue: 0, gate: "infra", label: "contact-scope-unchecked", text: "scope check failed: boom; the installation's scope was not verified on this run" });
      expect(await readScopeRecord(t.paths)).toEqual(before);
      expect(await judgeScope({ status: "ok" }, t.deps())).toEqual({ kind: "ok", cleared: true });
      expect(await readScopeRecord(t.paths)).toEqual({ asked: null, decision: null });
      expect(t.log.map((l) => l.kind)).toContain("contact-scope-ended");
    } finally { await t.server.close(); }
  });
  it("serializes concurrent judgements so a scope produces only one question", async () => {
    const t = await setup(true);
    try {
      const results = await Promise.all(Array.from({ length: 5 }, () => judgeScope(failed(), t.deps())));
      expect(results.filter((r) => r.kind === "asked")).toHaveLength(1);
      expect(results.filter((r) => r.kind === "pending")).toHaveLength(4);
      expect(t.server.sent).toHaveLength(1);
    } finally { await t.server.close(); }
  });
  it("leaves the old record when a changed scope's send throws, then retries", async () => {
    const t = await setup(true);
    try {
      await judgeScope(failed(), t.deps());
      const before = await readScopeRecord(t.paths);
      const send = vi.spyOn(t.deps().telegram!, "sendReply").mockRejectedValueOnce(new Error("unavailable"));
      expect(await judgeScope(failed(found("o/new")), t.deps())).toMatchObject({ kind: "send-failed" });
      expect(await readScopeRecord(t.paths)).toEqual(before);
      expect(t.log.at(-1)).toMatchObject({ kind: "contact-scope-send-failed" });
      send.mockRestore();
      expect(await judgeScope(failed(found("o/new")), t.deps())).toEqual({ kind: "asked", why: "changed" });
      expect(t.server.sent).toHaveLength(2);
    } finally { await t.server.close(); }
  });
  it("is the only writer of the record: no action kind mentions it", () => {
    const dir = join(import.meta.dirname, "..", "src", "actions");
    for (const f of readdirSync(dir)) {
      const text = readFileSync(join(dir, f), "utf8");
      expect(text).not.toContain("contactsScope");
      expect(text).not.toContain("scope.json");
    }
  });
});

describe("check-auth scope output (spec 281 AC-7)", () => {
  it("shows a matching decision's term without changing the record or verdict", () => {
    const decision = { found: F, until: "2026-12-20", until_issue: null, recorded_at: NOW.toISOString(), by: "command" as const };
    const record = { asked: { found: F, at: NOW.toISOString(), message_id: 50 }, decision };
    const before = structuredClone(record);
    expect(formatScopeAuthLine(failed(), "o/r", record)).toBe(`installation scope FAILED: ${failed().reason}; kept by the maintainer's decision of ${NOW.toISOString()} until 2026-12-20`);
    expect(formatScopeAuthLine(failed(), "o/r", { ...record, decision: { ...decision, until: null, until_issue: 12 } })).toBe(`installation scope FAILED: ${failed().reason}; kept by the maintainer's decision of ${NOW.toISOString()} until issue #12 closes`);
    expect(formatScopeAuthLine(failed(found("o/new")), "o/r", record)).toContain("open the App's installation settings");
    expect(formatScopeAuthLine({ status: "failed", reason: "scope check failed: offline" }, "o/r", record)).toContain("open the App's installation settings");
    expect(formatScopeAuthLine({ status: "ok" }, "o/r", record)).toBe("installation scope ok (o/r only)");
    expect(record).toEqual(before);
  });
});

describe("contacts scope commands (spec 281 AC-6)", () => {
  it("dispatches the host commands without GitHub credentials or a Telegram channel", async () => {
    const paths = await mk();
    const config = join(paths.root, "config.json");
    writeFileSync(config, JSON.stringify({ repo: "o/r", maintainer: "m", state_dir: paths.root, app: { id: 0, installation_id: 0, private_key_path: join(paths.root, "missing.pem"), bot_login: "bot[bot]" }, credentials: { dir: join(paths.root, "credentials") }, telegram: { credentials_path: join(paths.root, "missing-telegram.json") } }));
    const cli = (...words: string[]) => spawnSync(process.execPath, [join(import.meta.dirname, "../bin/scheduler.ts"), "contacts", "scope", ...words, "--config", config], { encoding: "utf8", timeout: 20_000, env: { ...process.env, HOME: paths.root } });
    const empty = cli();
    expect(empty.status, empty.stderr).toBe(0);
    expect(JSON.parse(empty.stdout)).toEqual({ asked: null, decision: null });
    await writeScopeRecord(paths, { asked: { found: F, at: NOW.toISOString(), message_id: null }, decision: null });
    const kept = cli("keep", "--until-issue", "574");
    expect(kept.status, kept.stderr).toBe(0);
    expect(JSON.parse(kept.stdout)).toMatchObject({ found: F, until: null, until_issue: 574, by: "command" });
    const cleared = cli("clear");
    expect(cleared.status, cleared.stderr).toBe(0);
    expect(await readScopeRecord(paths)).toEqual({ asked: null, decision: null });
    expect(readFileSync(paths.serviceLog, "utf8")).toContain('"reason":"cleared"');
  }, 60_000);
  it("prints, keeps, refuses and clears", async () => {
    const paths = await mk();
    const deps = { paths, now: () => NOW, log: () => {} };
    expect(await scopeCommand([], deps)).toEqual({ lines: ['{"asked":null,"decision":null}'], exitCode: 0 });
    expect(await scopeCommand(["keep", "--until", "2026-12-20"], deps)).toEqual({ lines: ["no wider scope is on record; nothing to keep"], exitCode: 1 });
    await writeScopeRecord(paths, { asked: { found: F, at: NOW.toISOString(), message_id: null }, decision: null });
    for (const bad of [["keep"], ["keep", "--until", "2026-12-16"], ["keep", "--until", "2026-13-40"], ["keep", "--until-issue", "0"], ["keep", "--until-issue", "x"], ["keep", "--until", "2026-12-20", "--until-issue", "3"]]) expect((await scopeCommand(bad, deps)).exitCode).toBe(1);
    expect((await readScopeRecord(paths)).decision).toBeNull();
    expect((await scopeCommand(["keep", "--until-issue", "9"], deps)).exitCode).toBe(0);
    expect((await readScopeRecord(paths)).decision).toMatchObject({ until: null, until_issue: 9, by: "command", found: F });
    expect((await scopeCommand(["keep", "--until", "2026-12-17"], deps)).exitCode).toBe(0);
    expect((await readScopeRecord(paths)).decision).toMatchObject({ until: "2026-12-17", until_issue: null, by: "command", found: F });
    expect((await scopeCommand(["clear"], deps)).exitCode).toBe(0);
    expect(await readScopeRecord(paths)).toEqual({ asked: null, decision: null });
  });
});

describe("the maintainer answers in the chat (spec 281 AC-5)", () => {
  const world = async (scopeNow: () => Promise<any> = async () => failed(), cfg: object = { repo: "o/r" }) => {
    const paths = await mk();
    const server = await fakeTelegram();
    const channel = telegramChannel(new TelegramClient("SECRET", 42, server.url));
    const log: Record<string, unknown>[] = [];
    const notifier = { notify: async () => ({ channel: "telegram" as const }) };
    const d = { paths, telegram: channel, cfg, now: () => NOW, log: (r: Record<string, unknown>) => log.push(r), scope: scopeNow, notifier, gh: { issue: async () => ({ state: "open" }) } };
    const answers = new TelegramAnswers(d as never, () => {});
    await writeScopeRecord(paths, { asked: { found: F, at: NOW.toISOString(), message_id: 50 }, decision: null });
    const cb = (id: number, data: string) => ({ update_id: id, callback_query: { id: `c${id}`, data, message: { message_id: 50, date: 1, chat: { id: 42 } } } });
    const text = (id: number, t: string, replyTo = 50) => ({ update_id: id, message: { message_id: 100 + id, date: 1, chat: { id: 42 }, text: t, reply_to_message: { message_id: replyTo } } });
    const last = () => String(server.sent.at(-1)!.text);
    return { paths, server, channel, answers, cb, text, last, log };
  };
  it("keeps by button and by reply, with the replies and the replaced keyboard", async () => {
    const w = await world();
    try {
      await w.answers.handle(w.cb(1, `scope:keep30:${scopeKey(F)}`) as never);
      expect(w.last()).toBe("Recorded: this scope is kept until 2027-01-16.\nIt is asked about again when the scope changes or the term ends.");
      expect(w.server.answeredCallbacks).toHaveLength(1);
      expect(w.server.edits).toHaveLength(1);
      expect((await readScopeRecord(w.paths)).decision).toMatchObject({ until: "2027-01-16", by: "telegram" });
      await w.answers.handle(w.text(2, "keep until #12") as never);
      expect(w.last()).toContain("kept until issue #12 closes.");
      expect((await readScopeRecord(w.paths)).decision).toMatchObject({ until: null, until_issue: 12 });
    } finally { await w.server.close(); }
  });
  it("answers a stale button, a bad reply and a narrowed that is not yet true without recording", async () => {
    const w = await world();
    try {
      await w.answers.handle(w.cb(1, "scope:keep30:deadbeef") as never);
      expect(w.last()).toBe("That question is about an earlier scope; nothing was recorded.");
      await w.answers.handle(w.text(2, "keep until 2020-01-01") as never);
      expect(w.last()).toContain("keep until YYYY-MM-DD");
      await w.answers.handle(w.text(3, "Narrowed") as never);
      expect(w.last()).toMatch(/^Not narrowed yet: /);
      expect((await readScopeRecord(w.paths)).decision).toBeNull();
    } finally { await w.server.close(); }
  });
  it("bounds an oversized not-narrowed reply and journals it before later answers", async () => {
    const large = found(...Array.from({ length: 130 }, (_, i) => `o/repository-${i}-${"long".repeat(15)}`));
    const w = await world(async () => failed(large));
    try {
      await writeScopeRecord(w.paths, { asked: { found: large, at: NOW.toISOString(), message_id: 50 }, decision: null });
      const send = w.channel.sendReply;
      vi.spyOn(w.channel, "sendReply").mockImplementation((text, ...args) => {
        if (text.length > 4096) throw new Error("message is too long");
        return send(text, ...args);
      });
      const before = await readScopeRecord(w.paths);
      await w.answers.handle(w.text(1, "narrowed"));
      expect(w.last()).toMatch(/^Not narrowed yet: /);
      expect(w.last().length).toBeLessThanOrEqual(4096);
      expect(w.last().endsWith(CUT_SUFFIX)).toBe(true);
      expect(await readScopeRecord(w.paths)).toEqual(before);
      await w.answers.handle(w.text(2, "keep until #12"));
      expect((await readScopeRecord(w.paths)).decision).toMatchObject({ found: large, until_issue: 12 });
      expect(JSON.parse(readFileSync(w.paths.telegramPending, "utf8")).handled).toEqual([1, 2]);
    } finally { await w.server.close(); }
  });
  it.each([false, true])("processes and journals an expired callback acknowledgement (stale: %s)", async (stale) => {
    const w = await world();
    try {
      w.server.fail("answerCallbackQuery", 400, 1, JSON.stringify({ ok: false, error_code: 400, description: "Bad Request: query is too old and response timeout expired or query ID is invalid" }));
      const update = w.cb(1, `scope:keep30:${stale ? "deadbeef" : scopeKey(F)}`);
      await w.answers.handle(update);
      if (stale) {
        expect(w.last()).toBe("That question is about an earlier scope; nothing was recorded.");
        expect((await readScopeRecord(w.paths)).decision).toBeNull();
      } else {
        expect(w.last()).toContain("Recorded: this scope is kept until 2027-01-16.");
        expect((await readScopeRecord(w.paths)).decision).toMatchObject({ until: "2027-01-16", by: "telegram" });
      }
      const sent = w.server.sent.length;
      await w.answers.handle(update);
      expect(w.server.sent).toHaveLength(sent);
      await w.answers.handle(w.text(2, "keep until #12"));
      expect(JSON.parse(readFileSync(w.paths.telegramPending, "utf8")).handled).toEqual([1, 2]);
      expect((await readScopeRecord(w.paths)).decision).toMatchObject({ until_issue: 12 });
    } finally { await w.server.close(); }
  });
  it("treats an already-installed chosen keyboard as success for repeated valid replies", async () => {
    const w = await world();
    try {
      await w.answers.handle(w.text(1, "keep until #12"));
      expect(w.server.edits).toHaveLength(1);
      w.server.fail("editMessageReplyMarkup", 400, 1, JSON.stringify({ ok: false, error_code: 400, description: "Bad Request: message is not modified: specified new reply markup is exactly the same" }));
      const repeated = w.text(2, "keep until #12");
      await w.answers.handle(repeated);
      expect(w.last()).toContain("Recorded: this scope is kept until issue #12 closes.");
      expect((await readScopeRecord(w.paths)).decision).toMatchObject({ until_issue: 12 });
      const sent = w.server.sent.length;
      await w.answers.handle(repeated);
      expect(w.server.sent).toHaveLength(sent);
      await w.answers.handle(w.text(3, "keep until #13"));
      expect((await readScopeRecord(w.paths)).decision).toMatchObject({ until_issue: 13 });
      expect(JSON.parse(readFileSync(w.paths.telegramPending, "utf8")).handled).toEqual([1, 2, 3]);
    } finally { await w.server.close(); }
  });
  it.each(["answerCallbackQuery", "editMessageReplyMarkup"])("does not swallow unrelated errors from %s", async (method) => {
    const w = await world();
    try {
      w.server.fail(method, 400);
      await expect(w.answers.handle(w.cb(1, `scope:keep30:${scopeKey(F)}`))).rejects.toThrow("Telegram API 400: test error");
      expect(() => readFileSync(w.paths.telegramPending, "utf8")).toThrow();
    } finally { await w.server.close(); }
  });
  it("handles scope answers before reading paused records, including a pausing question", async () => {
    const w = await world();
    try {
      await writePaused(w.paths, { issue: 7, phase: "pausing", state: initialChainState(7), question: { kind: "product", question: "Choose?", options: [{ label: "one", cost: "none" }], recommendation: "one" }, asking_stage: "plan", nonce: "pending", question_comment_id: null, asked_at: null, reminded: false, answer: null, reply_comment_id: null });
      await w.answers.handle(w.text(1, "keep until 2026-12-17") as never);
      expect((await readScopeRecord(w.paths)).decision).toMatchObject({ until: "2026-12-17", by: "telegram" });
      // An unreadable paused record proves the scope path doesn't even read them.
      writeFileSync(join(w.paths.paused, "7.json"), "not JSON");
      await w.answers.handle(w.text(2, "keep until #7") as never);
      expect((await readScopeRecord(w.paths)).decision).toMatchObject({ until_issue: 7 });
      expect(JSON.parse(readFileSync(w.paths.telegramPending, "utf8")).handled).toEqual([1, 2]);
      expect(readdirSync(w.paths.events)).toHaveLength(0);
    } finally { await w.server.close(); }
  });
  it("keeps alert replies separate from scope answers", async () => {
    const w = await world();
    try {
      writeFileSync(w.paths.telegramAlerts, JSON.stringify([88]));
      await w.answers.handle(w.text(1, "keep until #7", 88) as never);
      expect(w.last()).toContain("Alerts take no reply");
      expect((await readScopeRecord(w.paths)).decision).toBeNull();
    } finally { await w.server.close(); }
  });
  it("asks about a changed scope on narrowed and reports an unchecked check without changing the record", async () => {
    const changed = await world(async () => failed(found("o/changed")));
    try {
      await changed.answers.handle(changed.cb(1, `scope:narrowed:${scopeKey(F)}`) as never);
      expect(changed.last()).toBe("The scope changed; see the new question.");
      expect((await readScopeRecord(changed.paths)).asked!.found).toEqual(found("o/changed"));
      expect(changed.server.sent).toHaveLength(2); // one question, one reply
    } finally { await changed.server.close(); }
    const unchecked = await world(async () => { throw new Error("offline"); });
    try {
      const before = await readScopeRecord(unchecked.paths);
      await unchecked.answers.handle(unchecked.text(1, "done") as never);
      expect(unchecked.last()).toBe("Could not check: scope check failed: offline");
      expect(await readScopeRecord(unchecked.paths)).toEqual(before);
      expect(readdirSync(unchecked.paths.events)).toHaveLength(0);
    } finally { await unchecked.server.close(); }
  });
  it("does not record a keep for a question superseded while acknowledging the button", async () => {
    const w = await world();
    try {
      const newer: ScopeRecord = { asked: { found: found("o/new"), at: NOW.toISOString(), message_id: 51 }, decision: null };
      vi.spyOn(w.channel, "answerCallback").mockImplementationOnce(async () => { await writeScopeRecord(w.paths, newer); });
      await w.answers.handle(w.cb(1, `scope:keep30:${scopeKey(F)}`) as never);
      expect(w.last()).toBe("That question is about an earlier scope; nothing was recorded.");
      expect(await readScopeRecord(w.paths)).toEqual(newer);
      expect(w.server.edits).toHaveLength(0);
    } finally { await w.server.close(); }
  });
  it("spec 550 AC-5: with the private lane set, a narrowed answer is told no repository but both", async () => {
    const w = await world(async () => ({ status: "ok" }), { repo: "o/r", private_lane: { repo: "o/r-private" } });
    try {
      await w.answers.handle(w.cb(1, `scope:narrowed:${scopeKey(F)}`) as never);
      expect(w.last()).toBe("The installation reaches no repository but o/r and o/r-private.");
    } finally { await w.server.close(); }
  });
  it("clears the record on a narrowed answer when the scope is ok, and handles the update once", async () => {
    const w = await world(async () => ({ status: "ok" }));
    try {
      await w.answers.handle(w.cb(1, `scope:narrowed:${scopeKey(F)}`) as never);
      expect(w.last()).toBe("The installation reaches o/r only.");
      expect(await readScopeRecord(w.paths)).toEqual({ asked: null, decision: null });
      const n = w.server.sent.length;
      await w.answers.handle(w.cb(1, `scope:narrowed:${scopeKey(F)}`) as never);
      expect(w.server.sent).toHaveLength(n);
    } finally { await w.server.close(); }
  });
});
