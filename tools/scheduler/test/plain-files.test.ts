import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { checkPlainFiles } from "../src/credentials/plain-files.ts";
import { CredentialStore } from "../src/credentials/store.ts";
import { notifierChain } from "../src/notify/chain.ts";
import type { TelegramChannel } from "../src/telegram/channel.ts";
import type { Notification, Notifier, NotifyResult } from "../src/notify/types.ts";
import { statePaths } from "../src/state/paths.ts";

const fake = join(dirname(fileURLToPath(import.meta.url)), "helpers", "fake-systemd-creds");
const DAY = 24 * 3_600_000;

async function setup(fromStore: string[] = ["github-app-key", "telegram-bot"]) {
  const root = mkdtempSync(join(tmpdir(), "plain-"));
  const store = new CredentialStore({ dir: join(root, "store"), systemdCreds: fake });
  await store.writeSecret("github-app-key", "k", "import");
  await store.writeSecret("telegram-bot", "{}", "import");
  const paths = { "github-app-key": join(root, "app.pem"), "telegram-bot": join(root, "telegram.json") };
  writeFileSync(paths["github-app-key"], "x");
  writeFileSync(paths["telegram-bot"], "y");
  const sp = statePaths(join(root, "state"));
  mkdirSync(join(root, "state"), { recursive: true });
  let t = Date.parse("2026-11-18T00:00:00Z");
  const notes: Notification[] = [];
  const logs: Record<string, unknown>[] = [];
  let result: NotifyResult | void | Error = undefined;
  const mk = () => ({
    store, paths, fromStore: new Set(fromStore), statePath: sp.plainFilesReminder,
    notifier: { notify: async (n: Notification) => { notes.push(n); if (result instanceof Error) throw result; return result; } } as Notifier,
    now: () => new Date(t), log: (r: Record<string, unknown>) => logs.push(r),
  });
  // The real notifier chain over the test's state directory, with a settable channel.
  let channel: TelegramChannel | null = null;
  const sent: string[] = [];
  const fakeChannel = { sendReply: async (text: string) => { sent.push(text); return sent.length; } } as unknown as TelegramChannel;
  const chain = () => notifierChain({ paths: sp, telegram: () => channel, now: () => new Date(t), log: (r) => logs.push(r), hours: 1, repeatHours: 24 });
  const mkChain = (n: Notifier) => ({ ...mk(), notifier: n });
  return {
    root, store, paths, sp, sent, notes, logs, mk, mkChain, chain,
    advance: (ms: number) => (t += ms),
    setResult: (r: NotifyResult | void | Error) => (result = r),
    attach: (on: boolean) => (channel = on ? fakeChannel : null),
  };
}

describe("checkPlainFiles (spec 072 AC-3 to AC-6)", () => {
  it("sends once naming both, and not again at 0, 1 hour, 8 or 30 days or after a restart (spec 282 AC-5)", async () => {
    const t = await setup();
    await checkPlainFiles(t.mk());
    expect(t.notes.map((n) => n.text)).toHaveLength(1);
    expect(t.notes.map((n) => n.text)[0]).toContain(`- ${t.paths["github-app-key"]} (github-app-key)\n- ${t.paths["telegram-bot"]} (telegram-bot)\nDelete them by hand; this notice is not repeated.`);
    expect(t.notes).toEqual([{ issue: 0, gate: "credential", label: "plain-files", text: t.notes.map((n) => n.text)[0] }]);
    expect(JSON.parse(readFileSync(t.sp.plainFilesReminder, "utf8")).files).toHaveLength(2);
    t.advance(3_600_000);
    await checkPlainFiles(t.mk());
    await checkPlainFiles(t.mk());
    t.advance(8 * DAY);
    await checkPlainFiles(t.mk());
    t.advance(22 * DAY);
    await checkPlainFiles(t.mk());
    expect(t.notes).toHaveLength(1);
    expect(existsSync(t.sp.findingsQueue)).toBe(false);
  });
  it("a second file appearing is told once more, and the state is removed once both are gone", async () => {
    const t = await setup();
    const { rmSync } = await import("node:fs");
    rmSync(t.paths["github-app-key"]);
    await checkPlainFiles(t.mk());
    expect(t.notes.map((n) => n.text)[0]).toContain("telegram.json");
    expect(t.notes.map((n) => n.text)[0]).not.toContain("app.pem");
    writeFileSync(t.paths["github-app-key"], "x");
    t.advance(DAY);
    await checkPlainFiles(t.mk());
    expect(t.notes).toHaveLength(2);
    expect(t.notes.map((n) => n.text)[1]).toContain("app.pem");
    rmSync(t.paths["telegram-bot"]);
    rmSync(t.paths["github-app-key"]);
    await checkPlainFiles(t.mk());
    expect(t.notes).toHaveLength(2);
    expect(existsSync(t.sp.plainFilesReminder)).toBe(false);
    writeFileSync(t.paths["telegram-bot"], "y");
    await checkPlainFiles(t.mk());
    expect(t.notes).toHaveLength(3);
  });
  it("a state file from before spec 282 that names every file sends nothing, whatever its sent_at", async () => {
    const t = await setup();
    writeFileSync(t.sp.plainFilesReminder, JSON.stringify({ sent_at: "2026-01-01T00:00:00Z", files: [t.paths["github-app-key"], t.paths["telegram-bot"]] }) + "\n");
    await checkPlainFiles(t.mk());
    expect(t.notes).toEqual([]);
  });
  it("logs plain-files-remain on the first check only, and not when a notice was due", async () => {
    const t = await setup();
    await checkPlainFiles({ ...t.mk(), first: true });
    expect(t.logs).toEqual([]);
    await checkPlainFiles({ ...t.mk(), first: true });
    expect(t.logs).toEqual([{ kind: "plain-files-remain", files: [t.paths["github-app-key"], t.paths["telegram-bot"]] }]);
    await checkPlainFiles({ ...t.mk(), first: false });
    expect(t.logs).toHaveLength(1);
  });
  it("does not name a credential the process read from its file, an entry removed from the index, or a directory", async () => {
    const t = await setup(["github-app-key"]);
    await t.store.removeSecret("github-app-key");
    await checkPlainFiles(t.mk());
    expect(t.notes.map((n) => n.text)).toEqual([]);
    const d = await setup(["telegram-bot"]);
    const { rmSync } = await import("node:fs");
    rmSync(d.paths["telegram-bot"]);
    mkdirSync(d.paths["telegram-bot"]);
    await checkPlainFiles(d.mk());
    expect(d.notes.map((n) => n.text)).toEqual([]);
  });
  it("logs a throwing notification as a failed reminder, writes no state, resolves, and the next check tries again (AC-4)", async () => {
    const t = await setup();
    t.setResult(new Error("down"));
    await checkPlainFiles(t.mk());
    expect(existsSync(t.sp.plainFilesReminder)).toBe(false);
    expect(t.logs).toEqual([{ kind: "plain-files-reminder-failed", error: "down" }]);
    t.setResult(undefined);
    await checkPlainFiles(t.mk());
    expect(t.notes).toHaveLength(2);
  });
  it("counts only a notice the chat took or will take as sent (AC-3)", async () => {
    const t = await setup();
    t.setResult({ channel: "log" });
    await checkPlainFiles(t.mk());
    expect(existsSync(t.sp.plainFilesReminder)).toBe(false);
    t.setResult({ channel: "suppressed" });
    await checkPlainFiles(t.mk());
    expect(existsSync(t.sp.plainFilesReminder)).toBe(false);
    expect(t.logs).toEqual([{ kind: "plain-files-reminder-unsent", channel: "log" }, { kind: "plain-files-reminder-unsent", channel: "suppressed" }]);
    t.setResult({ channel: "telegram" });
    await checkPlainFiles(t.mk());
    expect(existsSync(t.sp.plainFilesReminder)).toBe(true);
    expect(t.notes).toHaveLength(3);
    await checkPlainFiles(t.mk());
    expect(t.notes).toHaveLength(3);
    const v = await setup();
    v.setResult(undefined);
    await checkPlainFiles(v.mk());
    expect(existsSync(v.sp.plainFilesReminder)).toBe(true);
    const q = await setup();
    q.setResult({ channel: "queued" });
    await checkPlainFiles(q.mk());
    expect(existsSync(q.sp.plainFilesReminder)).toBe(true);
  });
  it("sends exactly one message through the chain when the channel is attached (AC-1)", async () => {
    const t = await setup();
    t.attach(true);
    await checkPlainFiles(t.mkChain(t.chain()));
    expect(t.sent).toHaveLength(1);
    expect(t.sent[0]).toContain("credential: plain-files");
    expect(t.sent[0]).toContain(`- ${t.paths["github-app-key"]} (github-app-key)`);
    expect(t.sent[0]).toContain(`- ${t.paths["telegram-bot"]} (telegram-bot)`);
  });
  it("queues a reminder before Telegram connects and delivers it once on flush (AC-2)", async () => {
    const t = await setup();
    const n = t.chain();
    await checkPlainFiles(t.mkChain(n));
    expect(t.sent).toEqual([]);
    expect(JSON.parse(readFileSync(t.sp.telegramOutbox, "utf8"))).toHaveLength(1);
    expect(existsSync(t.sp.plainFilesReminder)).toBe(true);
    t.attach(true);
    expect(await n.flush!()).toBe(1);
    expect(t.sent).toHaveLength(1);
    expect(t.sent[0]).toContain(`- ${t.paths["github-app-key"]} (github-app-key)`);
    t.advance(3_600_000);
    await checkPlainFiles(t.mkChain(n));
    expect(t.sent).toHaveLength(1);
    expect(JSON.parse(readFileSync(t.sp.telegramOutbox, "utf8"))).toHaveLength(0);
  });
  it("throws when the index cannot be read", async () => {
    const t = await setup();
    writeFileSync(join(t.store.dir, "index.json"), "{");
    await expect(checkPlainFiles(t.mk())).rejects.toThrow();
  });
});
