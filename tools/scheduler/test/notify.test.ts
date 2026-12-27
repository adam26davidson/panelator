import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { LogNotifier } from "../src/notify/log.ts";
import { rateLimited } from "../src/notify/rate-limit.ts";
import type { Notification, Notifier } from "../src/notify/types.ts";

const n: Notification = { issue: 4, gate: "spec-present", label: "needs-spec", text: "missing Verification section" };

describe("LogNotifier", () => {
  it("appends one JSON line per notification", async () => {
    const dir = mkdtempSync(join(tmpdir(), "notify-"));
    const p = join(dir, "service.log");
    const log = new LogNotifier(p);
    await log.notify(n);
    await log.notify({ ...n, issue: 5 });
    const lines = readFileSync(p, "utf8").trim().split("\n");
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0])).toMatchObject({ kind: "notify", issue: 4, gate: "spec-present", label: "needs-spec" });
  });
});

describe("rateLimited (AC-27)", () => {
  function recorder(): Notifier & { calls: Notification[] } {
    const calls: Notification[] = [];
    return { calls, notify: async (x) => { calls.push(x); } };
  }
  it("delivers once per identity within the window, then again after it", async () => {
    let now = new Date("2026-10-12T00:00:00Z");
    const inner = recorder();
    const rl = rateLimited(inner, { hours: 4, repeatHours: 24, path: join(mkdtempSync(join(tmpdir(), "rl-")), "sent.json") }, () => now);
    await rl.notify(n);
    await rl.notify({ ...n, text: "different text, same identity" });
    expect(inner.calls).toHaveLength(1);
    now = new Date("2026-10-12T03:59:00Z");
    await rl.notify(n);
    expect(inner.calls).toHaveLength(1);
    now = new Date("2026-10-12T04:01:00Z");
    await rl.notify(n);
    expect(inner.calls).toHaveLength(2);
  });
  it("treats a different issue, gate or label as a different identity", async () => {
    const inner = recorder();
    const rl = rateLimited(inner, { hours: 4, repeatHours: 24, path: join(mkdtempSync(join(tmpdir(), "rl-")), "sent.json") }, () => new Date());
    await rl.notify(n);
    await rl.notify({ ...n, issue: 9 });
    await rl.notify({ ...n, label: "needs-human" });
    expect(inner.calls).toHaveLength(3);
  });
});

// ---- spec 099 AC-6, AC-7 ----
import { mkdtempSync as mkd099 } from "node:fs";
import { tmpdir as tmp099 } from "node:os";
import { join as join099 } from "node:path";
import { readFileSync as read099 } from "node:fs";
import { TelegramNotifier, readAlertIds } from "../src/notify/telegram.ts";
import { telegramChannel } from "../src/telegram/channel.ts";
import { TelegramClient } from "../src/telegram/client.ts";
import { fakeTelegram as fake099 } from "./helpers/fake-telegram.ts";
import { rateLimited as rl099 } from "../src/notify/rate-limit.ts";
import { LogNotifier as Log099 } from "../src/notify/log.ts";

describe("TelegramNotifier (spec 099 AC-6)", () => {
  const setup099 = async (on: boolean) => {
    const dir = mkd099(join099(tmp099(), "tgn-"));
    const server = await fake099();
    const logs: Record<string, unknown>[] = [];
    const chan = on ? telegramChannel(new TelegramClient("secret", 42, server.url)) : null;
    const n = TelegramNotifier(new Log099(join099(dir, "service.log")), { telegram: () => chan, alertsPath: join099(dir, "alerts.json"), outboxPath: join099(dir, "outbox.json"), now: () => new Date(), log: (r) => logs.push(r) });
    return { dir, server, logs, n };
  };
  it("delivers to the chat as `<gate>: <label> #<issue>`, records the id, and logs the channel", async () => {
    const t = await setup099(true);
    try {
      expect(await t.n.notify({ issue: 7, gate: "infra", label: "disk", text: "full" })).toEqual({ channel: "telegram" });
      const sent = t.server.sent.at(-1)!;
      expect(sent.text).toBe("infra: disk #7\n\nfull");
      expect((await readAlertIds(join099(t.dir, "alerts.json"))).length).toBe(1);
      expect(read099(join099(t.dir, "service.log"), "utf8")).toContain('"channel":"telegram"');
      expect(await t.n.notify({ issue: 0, gate: "infra", label: "x", text: "y" })).toEqual({ channel: "telegram" });
      expect(t.server.sent.at(-1)!.text).toBe("infra: x\n\ny");
    } finally { await t.server.close(); }
  });
  it("queues a refused send, once per outage", async () => {
    const t = await setup099(true);
    try {
      t.server.fail("sendMessage", 500, 2);
      expect(await t.n.notify({ issue: 0, gate: "infra", label: "a", text: "t" })).toEqual({ channel: "queued" });
      expect(await t.n.notify({ issue: 0, gate: "infra", label: "b", text: "t" })).toEqual({ channel: "queued" });
      expect(t.logs.filter((l) => l.kind === "telegram-send-failed")).toHaveLength(1);
      expect(read099(join099(t.dir, "service.log"), "utf8").match(/"kind":"notify"/g)).toHaveLength(2);
    } finally { await t.server.close(); }
  });
  it("queues with Telegram off, and the limiter reports suppressed", async () => {
    const t = await setup099(false);
    try {
      const lim = rl099(t.n, { hours: 1, repeatHours: 24, path: join099(t.dir, "sent.json") });
      expect(await lim.notify({ issue: 0, gate: "g", label: "l", text: "t" })).toEqual({ channel: "queued" });
      expect(await lim.notify({ issue: 0, gate: "g", label: "l", text: "t" })).toEqual({ channel: "suppressed" });
    } finally { await t.server.close(); }
  });
  it("keeps the last 200 alert ids", async () => {
    const t = await setup099(true);
    try {
      for (let i = 0; i < 203; i++) await t.n.notify({ issue: 0, gate: "g", label: String(i), text: "t" });
      expect((await readAlertIds(join099(t.dir, "alerts.json"))).length).toBe(200);
    } finally { await t.server.close(); }
  });
});

// ---- spec 102 ----
import { existsSync as ex102, readFileSync as rd102, writeFileSync as wr102 } from "node:fs";
import { recordedNotifier } from "../src/notify/recorded.ts";
import { readOutbox, type OutboxEntry } from "../src/notify/telegram.ts";
import type { TelegramChannel } from "../src/telegram/channel.ts";
import { statePaths } from "../src/state/paths.ts";

describe("rateLimited per gate, persisted and re-armed (spec 102 AC-5, AC-6)", () => {
  const H = 3_600_000;
  const t0 = Date.parse("2026-11-21T00:00:00Z");
  function mk(path: string, at: { v: number }, calls: Notification[] = []) {
    const inner: Notifier = { notify: async (x) => { calls.push(x); } };
    return { calls, rl: rateLimited(inner, { hours: 4, repeatHours: 24, path }, () => new Date(at.v)) };
  }
  const dir = () => mkdtempSync(join(tmpdir(), "rl102-"));
  it("a lasting gate repeats after 24 hours, another after 4", async () => {
    const at = { v: t0 };
    const { rl, calls } = mk(join(dir(), "s.json"), at);
    const st = { issue: 0, gate: "standing", label: "f:failed:x", text: "t" };
    const ab = { issue: 3, gate: "abandoned", label: "a", text: "t" };
    await rl.notify(st); await rl.notify(ab);
    at.v = t0 + 5 * H;
    expect(await rl.notify(st)).toEqual({ channel: "suppressed" });
    await rl.notify(ab);
    at.v = t0 + 23 * H;
    await rl.notify(st);
    at.v = t0 + 25 * H;
    await rl.notify(st);
    expect(calls.filter((c) => c.gate === "standing")).toHaveLength(2);
    expect(calls.filter((c) => c.gate === "abandoned")).toHaveLength(2);
  });
  it("survives a restart on the same path and prunes old entries", async () => {
    const path = join(dir(), "s.json");
    const at = { v: t0 };
    await mk(path, at).rl.notify({ issue: 0, gate: "infra", label: "host", text: "t" });
    await mk(path, at).rl.notify({ issue: 0, gate: "abandoned", label: "old", text: "t" });
    at.v = t0 + 2 * H;
    const b = mk(path, at);
    expect(await b.rl.notify({ issue: 0, gate: "infra", label: "host", text: "t" })).toEqual({ channel: "suppressed" });
    expect(Object.keys(JSON.parse(rd102(path, "utf8")))).toContain("0:infra:host");
    at.v = t0 + 30 * H;
    await b.rl.notify({ issue: 1, gate: "abandoned", label: "z", text: "t" });
    expect(Object.keys(JSON.parse(rd102(path, "utf8")))).toEqual(["1:abandoned:z"]);
  });
  it("clear re-arms by label prefix and touches nothing else, writing only on a match", async () => {
    const path = join(dir(), "s.json");
    const at = { v: t0 };
    const { rl, calls } = mk(path, at);
    const st = { issue: 0, gate: "standing", label: "f:failed:x", text: "t" };
    await rl.notify(st);
    const before = rd102(path, "utf8");
    wr102(path, before + " ");
    await rl.clear!({ issue: 0, gate: "infra", label: "f:failed:x" });
    await rl.clear!({ issue: 1, gate: "standing", labelPrefix: "f:failed:" });
    await rl.clear!({ issue: 0, gate: "standing", labelPrefix: "g:" });
    expect(rd102(path, "utf8")).toBe(before + " ");
    expect(await rl.notify(st)).toEqual({ channel: "suppressed" });
    await rl.clear!({ issue: 0, gate: "standing", labelPrefix: "f:failed:" });
    await rl.notify(st);
    expect(calls).toHaveLength(2);
  });
  it("forwards flush and clear through rateLimited and recordedNotifier", async () => {
    const seen: string[] = [];
    const inner: Notifier = { notify: async () => {}, flush: async () => { seen.push("flush"); return 3; }, clear: async (s) => { seen.push(`clear:${s.gate}`); } };
    const paths = statePaths(dir());
    const chain = rateLimited(recordedNotifier(inner, paths), { hours: 4, repeatHours: 24, path: join(dir(), "s.json") });
    expect(await chain.flush!()).toBe(3);
    await chain.clear!({ issue: 0, gate: "x" });
    expect(seen).toEqual(["flush", "clear:x"]);
  });
});

import { readdirSync as rdd203 } from "node:fs";
import { notifierChain as chain203 } from "../src/notify/chain.ts";
import { ensureStateDirs as ensure203 } from "../src/state/paths.ts";
import { fakeChannel as fakeCh203 } from "./helpers/fake-channel.ts";

describe("a collapsed repeat on the full chain (spec 203 AC-2)", () => {
  it("resolves suppressed and writes no service-log line, contact or log record", async () => {
    const paths = statePaths(mkdtempSync(join(tmpdir(), "panelator-test-203-")));
    await ensure203(paths);
    const ch = fakeCh203();
    const logged: Record<string, unknown>[] = [];
    let t = Date.parse("2026-12-09T00:00:00Z");
    const now = () => new Date((t += 1000));
    const chain = chain203({ paths, telegram: () => ch, now, log: (r) => logged.push(r), hours: 6, repeatHours: 24 });
    const n: Notification = { issue: 0, gate: "standing", label: "f:failed:spec203", text: "standing agent f failed" };
    expect(await chain.notify(n)).toEqual({ channel: "telegram" });
    t += 3_600_000;
    expect(await chain.notify(n)).toEqual({ channel: "suppressed" });
    expect(ch.sent).toHaveLength(1);
    await chain.flush?.();
    const lines = rd102(paths.serviceLog, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);
    const notifyLines = lines.filter((l) => l.kind === "notify");
    expect(notifyLines).toHaveLength(1);
    expect(notifyLines[0]!.channel).toBe("telegram");
    expect(lines.some((l) => l.channel === "suppressed")).toBe(false);
    const events = rdd203(paths.events).filter((f) => f.endsWith(".jsonl"))
      .flatMap((f) => rd102(join(paths.events, f), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as { kind: string }));
    expect(events.filter((e) => e.kind === "maintainer.contact")).toHaveLength(1);
    const named = logged.filter((r) => { const s = JSON.stringify(r); return s.includes(n.label) || s.includes(n.text) || s.includes("suppressed"); });
    expect(named).toEqual([]);
  });
});

describe("TelegramNotifier outbox (spec 102 AC-1 to AC-3, AC-6, AC-8)", () => {
  function stub(opts: { failAfter?: number; failAll?: boolean } = {}) {
    const sent: { text: string; replyTo?: number; markup?: unknown }[] = [];
    let calls = 0;
    const state = { ...opts };
    const chan = { sendReply: async (text: string, replyTo?: number, markup?: unknown) => {
      calls++;
      if (state.failAll || (state.failAfter !== undefined && calls > state.failAfter)) throw new Error("boom");
      sent.push({ text, replyTo, markup });
      return 100 + sent.length;
    } } as unknown as TelegramChannel;
    return { chan, sent, state, calls: () => calls };
  }
  function setup(c: { current: TelegramChannel | null }) {
    const dir = mkdtempSync(join(tmpdir(), "ob102-"));
    const logs: Record<string, unknown>[] = [];
    const service = join(dir, "service.log");
    const clock = { v: Date.parse("2026-11-21T10:00:00Z") };
    const tn = TelegramNotifier(new LogNotifier(service), { telegram: () => c.current, alertsPath: join(dir, "alerts.json"), outboxPath: join(dir, "outbox.json"), now: () => new Date(clock.v), log: (r) => logs.push(r) });
    const box = () => readOutbox(join(dir, "outbox.json"));
    const lines = () => rd102(service, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
    return { dir, logs, tn, box, lines, clock };
  }
  const ab = (label: string, text = "t", gate = "abandoned") => ({ issue: 5, gate, label, text });

  it("AC-1: the question gates are logged only", async () => {
    const s = stub(); const t = setup({ current: s.chan });
    expect(await t.tn.notify(ab("q", "t", "question"))).toEqual({ channel: "log" });
    expect(await t.tn.notify(ab("q", "t", "question-reminder"))).toEqual({ channel: "log" });
    expect(s.calls()).toBe(0);
    expect(await t.box()).toEqual([]);
    expect(t.lines().map((l) => l.channel)).toEqual(["log", "log"]);
    expect(await t.tn.notify(ab("x"))).toEqual({ channel: "telegram" });
    expect(s.calls()).toBe(1);
  });
  it("AC-2: Telegram off queues with the seven fields; the same identity updates the entry", async () => {
    const t = setup({ current: null });
    expect(await t.tn.notify(ab("x", "one"))).toEqual({ channel: "queued" });
    t.clock.v += 1000;
    await t.tn.notify(ab("x", "two"));
    expect(await t.box()).toEqual([{ identity: "5:abandoned:x", issue: 5, gate: "abandoned", label: "x", text: "two", queued_at: "2026-11-21T10:00:00.000Z", repeats: 2 }]);
    expect(t.lines().map((l) => l.channel)).toEqual(["queued", "queued"]);
  });
  it("AC-2: a throwing channel queues, logs one failure per outage, and a success resets the flag", async () => {
    const s = stub({ failAll: true }); const t = setup({ current: s.chan });
    expect(await t.tn.notify(ab("a"))).toEqual({ channel: "queued" });
    expect(await t.tn.notify(ab("b"))).toEqual({ channel: "queued" });
    expect(t.logs.filter((l) => l.kind === "telegram-send-failed")).toHaveLength(1);
    expect((await t.box()).map((e) => e.label)).toEqual(["a", "b"]);
    s.state.failAll = false;
    expect(await t.tn.flush!()).toBe(2);
    s.state.failAll = true;
    await t.tn.notify(ab("c"));
    expect(t.logs.filter((l) => l.kind === "telegram-send-failed")).toHaveLength(2);
  });
  it("AC-2: the 101st entry drops the oldest", async () => {
    const t = setup({ current: null });
    for (let i = 0; i < 101; i++) await t.tn.notify(ab(`l${i}`));
    const box = await t.box();
    expect(box).toHaveLength(100);
    expect(box[0]!.label).toBe("l1");
    expect(t.logs.filter((l) => l.kind === "telegram-outbox-dropped")).toMatchObject([{ identity: "5:abandoned:l0" }]);
  });
  it("AC-3, AC-8: flush sends oldest first with the queued line, records ids, logs, no markup", async () => {
    const c = { current: null as TelegramChannel | null };
    const t = setup(c);
    await t.tn.notify(ab("a", "ta")); await t.tn.notify(ab("a", "ta")); await t.tn.notify(ab("b", "tb"));
    const s = stub(); c.current = s.chan;
    expect(await t.tn.flush!()).toBe(2);
    expect(s.sent.map((m) => m.text)).toEqual([
      "abandoned: a #5\nqueued 2026-11-21T10:00:00.000Z, repeated 2 times\n\nta",
      "abandoned: b #5\nqueued 2026-11-21T10:00:00.000Z\n\ntb",
    ]);
    for (const m of s.sent) { expect(m.markup).toBeUndefined(); expect(m.replyTo).toBeUndefined(); expect(m.text).not.toContain("@"); }
    expect(await t.box()).toEqual([]);
    expect(await readAlertIds(join(t.dir, "alerts.json"))).toEqual([101, 102]);
    expect(t.logs.filter((l) => l.kind === "telegram-outbox-sent")).toHaveLength(2);
    expect(await t.tn.flush!()).toBe(0);
  });
  it("AC-3: a throw on the second send leaves only the second queued; a later flush sends it", async () => {
    const c = { current: null as TelegramChannel | null };
    const t = setup(c);
    await t.tn.notify(ab("a")); await t.tn.notify(ab("b"));
    const s = stub({ failAfter: 1 }); c.current = s.chan;
    expect(await t.tn.flush!()).toBe(1);
    expect((await t.box()).map((e) => e.label)).toEqual(["b"]);
    expect(t.logs.filter((l) => l.kind === "telegram-send-failed")).toHaveLength(1);
    const ok = stub(); c.current = ok.chan;
    expect(await t.tn.flush!()).toBe(1);
    expect(await t.box()).toEqual([]);
  });
  it("AC-3: flush with Telegram off returns 0; a new notice goes after the queued ones, or behind them when the flush fails", async () => {
    const c = { current: null as TelegramChannel | null };
    const t = setup(c);
    expect(await t.tn.flush!()).toBe(0);
    await t.tn.notify(ab("a"));
    const s = stub(); c.current = s.chan;
    expect(await t.tn.notify(ab("b"))).toEqual({ channel: "telegram" });
    expect(s.sent.map((m) => m.text.split("\n")[0])).toEqual(["abandoned: a #5", "abandoned: b #5"]);
    c.current = null;
    await t.tn.notify(ab("c"));
    const bad = stub({ failAll: true }); c.current = bad.chan;
    expect(await t.tn.notify(ab("d"))).toEqual({ channel: "queued" });
    expect((await t.box()).map((e) => e.label)).toEqual(["c", "d"]);
    expect(bad.calls()).toBe(1);
  });
  it("AC-6: a clear stamps a queued entry and flush says cleared; a repeat before the flush removes the stamp; no match writes nothing", async () => {
    const c = { current: null as TelegramChannel | null };
    const t = setup(c);
    await t.tn.notify({ issue: 0, gate: "infra", label: "host", text: "paused" });
    t.clock.v += 60_000;
    await t.tn.clear!({ issue: 0, gate: "infra", label: "host" });
    const box = await t.box();
    expect(box).toHaveLength(1);
    expect(box[0]!.cleared_at).toBe("2026-11-21T10:01:00.000Z");
    const file = join(t.dir, "outbox.json");
    const before = rd102(file, "utf8");
    wr102(file, before + " ");
    await t.tn.clear!({ issue: 0, gate: "infra", label: "other" });
    await t.tn.clear!({ issue: 0, gate: "infra", label: "host" });
    expect(rd102(file, "utf8")).toBe(before + " ");
    await t.tn.notify({ issue: 0, gate: "infra", label: "host", text: "again" });
    const again = (await t.box())[0] as OutboxEntry;
    expect(again.repeats).toBe(2);
    expect(again.cleared_at).toBeUndefined();
    await t.tn.clear!({ issue: 0, gate: "infra", label: "host" });
    const s = stub(); c.current = s.chan;
    await t.tn.flush!();
    expect(s.sent[0]!.text).toBe("infra: host\nqueued 2026-11-21T10:00:00.000Z, repeated 2 times, cleared 2026-11-21T10:01:00.000Z\n\nagain");
  });
  it("AC-6: the standing clear leaves the filer's queued notice and its sent entry alone", async () => {
    const c = { current: null as TelegramChannel | null };
    const dir = mkdtempSync(join(tmpdir(), "chain102-"));
    const paths = statePaths(dir);
    const { ensureStateDirs } = await import("../src/state/paths.ts");
    await ensureStateDirs(paths);
    const tn = TelegramNotifier(new LogNotifier(paths.serviceLog), { telegram: () => c.current, alertsPath: paths.telegramAlerts, outboxPath: paths.telegramOutbox, now: () => new Date(), log: () => {} });
    const chain = rateLimited(recordedNotifier(tn, paths), { hours: 4, repeatHours: 24, path: paths.notifySent });
    const f = { issue: 0, gate: "standing", label: "findings-filer:ref1", text: "advisory" };
    expect(await chain.notify(f)).toEqual({ channel: "queued" });
    const before = await readOutbox(paths.telegramOutbox);
    await chain.clear!({ issue: 0, gate: "standing", labelPrefix: "findings-filer:failed:" });
    expect(await readOutbox(paths.telegramOutbox)).toEqual(before);
    expect(before[0]!.cleared_at).toBeUndefined();
    expect(await chain.notify(f)).toEqual({ channel: "suppressed" });
    const s = stub(); c.current = s.chan;
    expect(await chain.flush!()).toBe(1);
    expect(s.sent[0]!.text).not.toContain("cleared");
  });
  it("AC-2, AC-3: the event store holds only the two queued contacts after a flush", async () => {
    const c = { current: null as TelegramChannel | null };
    const dir = mkdtempSync(join(tmpdir(), "ev102-"));
    const paths = statePaths(dir);
    const { ensureStateDirs } = await import("../src/state/paths.ts");
    await ensureStateDirs(paths);
    const tn = TelegramNotifier(new LogNotifier(paths.serviceLog), { telegram: () => c.current, alertsPath: paths.telegramAlerts, outboxPath: paths.telegramOutbox, now: () => new Date(), log: () => {} });
    const chain = rateLimited(recordedNotifier(tn, paths), { hours: 4, repeatHours: 24, path: paths.notifySent });
    await chain.notify({ issue: 5, gate: "abandoned", label: "a", text: "one" });
    await chain.notify({ issue: 6, gate: "abandoned", label: "b", text: "two" });
    const s = stub(); c.current = s.chan;
    expect(await chain.flush!()).toBe(2);
    const { readdirSync } = await import("node:fs");
    const contacts = readdirSync(paths.events).filter((f) => f.endsWith(".jsonl")).flatMap((f) => rd102(join(paths.events, f), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))).filter((e) => e.kind === "maintainer.contact");
    expect(contacts.map((e) => e.payload.channel)).toEqual(["queued", "queued"]);
  });
});

// ---- issue #452: writes of notify/sent.json are serialized (spec 102 AC-5) ----
const writes452 = vi.hoisted(() => ({ inFlight: new Map<string, number>(), maxOverlap: new Map<string, number>() }));
vi.mock("../src/credentials/check.ts", async (importActual) => {
  const real = await importActual<typeof import("../src/credentials/check.ts")>();
  return {
    ...real,
    writeJsonAtomic: async (path: string, data: unknown) => {
      const cur = (writes452.inFlight.get(path) ?? 0) + 1;
      writes452.inFlight.set(path, cur);
      writes452.maxOverlap.set(path, Math.max(writes452.maxOverlap.get(path) ?? 0, cur));
      try { await real.writeJsonAtomic(path, data); } finally { writes452.inFlight.set(path, writes452.inFlight.get(path)! - 1); }
    },
  };
});

describe("rateLimited serializes its saves (issue #452, spec 102 AC-5)", () => {
  const t0 = Date.parse("2026-12-10T00:00:00Z");
  const deferred = () => { let release!: () => void; const p = new Promise<void>((r) => { release = r; }); return { p, release }; };
  it("two concurrent notices never write sent.json together, and the file holds both", async () => {
    const path = join(mkdtempSync(join(tmpdir(), "rl452-")), "notify", "sent.json");
    const calls: Notification[] = [];
    const rl = rateLimited({ notify: async (x) => { calls.push(x); } }, { hours: 4, repeatHours: 24, path }, () => new Date(t0));
    const a = { issue: 1, gate: "abandoned", label: "a", text: "t" };
    const b = { issue: 0, gate: "standing", label: "filer:failed:spawn: spawn E2BIG with a longer label", text: "t" };
    await Promise.all([rl.notify(a), rl.notify(b)]);
    expect(writes452.maxOverlap.get(path)).toBe(1);
    expect(Object.keys(JSON.parse(readFileSync(path, "utf8"))).sort()).toEqual(["0:standing:filer:failed:spawn: spawn E2BIG with a longer label", "1:abandoned:a"]);
    expect(ex102(path + ".tmp")).toBe(false);
    const after = rateLimited({ notify: async (x) => { calls.push(x); } }, { hours: 4, repeatHours: 24, path }, () => new Date(t0 + 3_600_000));
    expect(await after.notify(a)).toEqual({ channel: "suppressed" });
    expect(await after.notify(b)).toEqual({ channel: "suppressed" });
    expect(calls).toHaveLength(2);
  });
  it("the file read after concurrent notices and a clear equals the final map", async () => {
    const path = join(mkdtempSync(join(tmpdir(), "rl452-")), "sent.json");
    const gate = deferred();
    const rl = rateLimited({ notify: async () => { await gate.p; } }, { hours: 4, repeatHours: 24, path }, () => new Date(t0));
    const a = { issue: 0, gate: "standing", label: "f:failed:x", text: "t" };
    const b = { issue: 2, gate: "abandoned", label: "b", text: "t" };
    const pa = rl.notify(a);
    const pb = rl.notify(b);
    await new Promise((r) => setTimeout(r, 0));
    const pc = rl.clear!({ issue: 0, gate: "standing", labelPrefix: "f:failed:" });
    gate.release();
    await Promise.all([pa, pb, pc]);
    expect(writes452.maxOverlap.get(path)).toBe(1);
    expect(Object.keys(JSON.parse(readFileSync(path, "utf8")))).toEqual(["2:abandoned:b"]);
    expect(ex102(path + ".tmp")).toBe(false);
  });
});

// ---- spec 206 ----
import { CUT_SUFFIX, MESSAGE_MAX, fitMessage, isRefusal } from "../src/notify/telegram.ts";
import { TelegramApiError } from "../src/telegram/client.ts";

describe("TelegramNotifier refusals and the message limit (spec 206)", () => {
  /** `refuse(call)` decides, per 1-based call, what the stub throws; undefined accepts. */
  function stub206(refuse: (call: number) => Error | undefined = () => undefined) {
    const sent: { text: string; replyTo?: number; markup?: unknown }[] = [];
    let calls = 0;
    const state = { refuse };
    const chan = { sendReply: async (text: string, replyTo?: number, markup?: unknown) => {
      calls++;
      const err = state.refuse(calls);
      if (err) throw err;
      sent.push({ text, replyTo, markup });
      return 100 + sent.length;
    } } as unknown as TelegramChannel;
    return { chan, sent, state, calls: () => calls };
  }
  const tooLong = () => new TelegramApiError(400, "Bad Request: message is too long", true);
  const chatNotFound = () => new TelegramApiError(400, "Bad Request: chat not found", true);
  function setup(c: { current: TelegramChannel | null }) {
    const dir = mkdtempSync(join(tmpdir(), "ob206-"));
    const logs: Record<string, unknown>[] = [];
    const service = join(dir, "service.log");
    const clock = { v: Date.parse("2026-12-10T10:00:00Z") };
    const tn = TelegramNotifier(new LogNotifier(service), { telegram: () => c.current, alertsPath: join(dir, "alerts.json"), outboxPath: join(dir, "outbox.json"), now: () => new Date(clock.v), log: (r) => logs.push(r) });
    const box = () => readOutbox(join(dir, "outbox.json"));
    const lines = () => rd102(service, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
    return { dir, logs, tn, box, lines, clock };
  }
  const ab = (label: string, text = "t") => ({ issue: 5, gate: "abandoned", label, text });

  it("AC-1: a long direct message is cut to exactly the limit, the log keeps the full text", async () => {
    const s = stub206(); const t = setup({ current: s.chan });
    const long = "x".repeat(5000);
    expect(await t.tn.notify(ab("a", long))).toEqual({ channel: "telegram" });
    const m = s.sent[0]!.text;
    expect(MESSAGE_MAX).toBe(4096);
    expect(m).toHaveLength(4096);
    expect(m.endsWith(CUT_SUFFIX)).toBe(true);
    expect(m.startsWith("abandoned: a #5\n\n")).toBe(true);
    expect(s.sent[0]!.markup).toBeUndefined();
    expect(t.lines()[0]).toMatchObject({ kind: "notify", channel: "telegram", text: long });
  });
  it("AC-1: a long queued message is cut on the flush with its queued line; the outbox kept the full text", async () => {
    const c = { current: null as TelegramChannel | null };
    const t = setup(c);
    const long = "y".repeat(5000);
    await t.tn.notify(ab("a", long));
    expect((await t.box())[0]!.text).toBe(long);
    const s = stub206(); c.current = s.chan;
    expect(await t.tn.flush!()).toBe(1);
    const m = s.sent[0]!.text;
    expect(m).toHaveLength(4096);
    expect(m.startsWith("abandoned: a #5\nqueued 2026-12-10T10:00:00.000Z\n\n")).toBe(true);
    expect(m.endsWith(CUT_SUFFIX)).toBe(true);
  });
  it("AC-1: a message of exactly the limit is unchanged; a cut inside a surrogate pair keeps no lone half", async () => {
    const exact = "z".repeat(4096);
    expect(fitMessage(exact)).toBe(exact);
    expect(fitMessage("short")).toBe("short");
    const keep = MESSAGE_MAX - CUT_SUFFIX.length;
    // one ASCII char puts the high half of a pair at the last kept index when `keep` is odd, else none needed
    const pad = keep % 2 === 1 ? "" : "a";
    const emoji = pad + "😀".repeat(3000);
    const out = fitMessage(emoji);
    expect(out).toHaveLength(4095);
    expect(out.endsWith(CUT_SUFFIX)).toBe(true);
    expect(out.isWellFormed()).toBe(true);
    const s = stub206(); const t = setup({ current: s.chan });
    // direct form: heading "abandoned: e #5\n\n" is 17 units; pad so the cut lands inside a pair
    const head = "abandoned: e #5\n\n".length;
    const p2 = (keep - head) % 2 === 1 ? "" : "a";
    await t.tn.notify(ab("e", p2 + "😀".repeat(3000)));
    expect(s.sent[0]!.text).toHaveLength(4095);
    expect(s.sent[0]!.text.isWellFormed()).toBe(true);
  });
  it("AC-2: isRefusal accepts only a Bot API 400 not about the chat", () => {
    expect(isRefusal(tooLong())).toBe(true);
    expect(isRefusal(new TelegramApiError(400, "Bad Request: message is too long", false))).toBe(false);
    for (const code of [401, 403, 429, 500]) expect(isRefusal(new TelegramApiError(code, "Bad Request: message is too long", true))).toBe(false);
    expect(isRefusal(chatNotFound())).toBe(false);
    expect(isRefusal(new TelegramApiError(400, "Bad Request: group CHAT was upgraded", true))).toBe(false);
    expect(isRefusal(new Error("boom"))).toBe(false);
    expect(isRefusal(undefined)).toBe(false);
  });
  it("AC-2: a refused middle entry is dropped and logged; the flush goes on", async () => {
    const c = { current: null as TelegramChannel | null };
    const t = setup(c);
    await t.tn.notify(ab("a", "ta")); await t.tn.notify(ab("b", "tb")); await t.tn.notify(ab("c", "tc"));
    const s = stub206((n) => (n === 2 ? tooLong() : undefined)); c.current = s.chan;
    expect(await t.tn.flush!()).toBe(2);
    expect(s.sent.map((m) => m.text.split("\n")[0])).toEqual(["abandoned: a #5", "abandoned: c #5"]);
    expect(await t.box()).toEqual([]);
    const refused = t.logs.filter((l) => l.kind === "telegram-outbox-refused");
    expect(refused).toEqual([{ kind: "telegram-outbox-refused", identity: "5:abandoned:b", queued_at: "2026-12-10T10:00:00.000Z", repeats: 1, error: tooLong().message, text: "tb" }]);
    expect(t.logs.filter((l) => l.kind === "telegram-send-failed")).toHaveLength(0);
    expect(await readAlertIds(join(t.dir, "alerts.json"))).toEqual([101, 102]);
  });
  it("AC-2: after a refusal, a non-refusal failure stops the flush as before", async () => {
    const c = { current: null as TelegramChannel | null };
    const t = setup(c);
    await t.tn.notify(ab("a")); await t.tn.notify(ab("b")); await t.tn.notify(ab("c"));
    const s = stub206((n) => (n === 1 ? tooLong() : n === 2 ? new Error("down") : undefined)); c.current = s.chan;
    expect(await t.tn.flush!()).toBe(0);
    expect((await t.box()).map((e) => e.label)).toEqual(["b", "c"]);
    expect(t.logs.filter((l) => l.kind === "telegram-send-failed")).toHaveLength(1);
  });
  it("AC-3: a refused fresh notice is logged, not queued; the next one goes out at once", async () => {
    const s = stub206(() => tooLong()); const t = setup({ current: s.chan });
    expect(await t.tn.notify(ab("a"))).toEqual({ channel: "log" });
    expect(await t.box()).toEqual([]);
    expect(t.logs.filter((l) => l.kind === "telegram-send-refused")).toEqual([{ kind: "telegram-send-refused", identity: "5:abandoned:a", error: tooLong().message }]);
    expect(t.logs.filter((l) => l.kind === "telegram-send-failed")).toHaveLength(0);
    expect(t.lines().map((l) => l.channel)).toEqual(["log"]);
    s.state.refuse = () => undefined;
    expect(await t.tn.notify(ab("b"))).toEqual({ channel: "telegram" });
    expect(s.sent).toHaveLength(1);
  });
  it("AC-4: a 400 about the chat is an outage: queued, and the flush stops at the head", async () => {
    const s = stub206(() => chatNotFound()); const c = { current: s.chan as TelegramChannel | null }; const t = setup(c);
    expect(await t.tn.notify(ab("a"))).toEqual({ channel: "queued" });
    expect(await t.tn.notify(ab("b"))).toEqual({ channel: "queued" });
    expect(await t.tn.flush!()).toBe(0);
    expect((await t.box()).map((e) => e.label)).toEqual(["a", "b"]);
    expect(t.logs.filter((l) => l.kind === "telegram-send-failed")).toHaveLength(1);
    expect(t.logs.filter((l) => String(l.kind).endsWith("-refused"))).toHaveLength(0);
  });
  it("AC-5: the issue's case: a head entry refused for length no longer holds back the rest", async () => {
    const c = { current: null as TelegramChannel | null };
    const t = setup(c);
    await t.tn.notify(ab("first", "f")); await t.tn.notify(ab("second", "s"));
    const s = stub206((n) => (n === 1 ? tooLong() : undefined)); c.current = s.chan;
    expect(await t.tn.flush!()).toBe(1);
    expect(s.sent.map((m) => m.text.split("\n")[0])).toEqual(["abandoned: second #5"]);
    expect(await t.box()).toEqual([]);
    expect(t.logs.filter((l) => l.kind === "telegram-outbox-refused")).toMatchObject([{ identity: "5:abandoned:first" }]);
    expect(await t.tn.notify(ab("third"))).toEqual({ channel: "telegram" });
    expect(s.sent.at(-1)!.text.split("\n")[0]).toBe("abandoned: third #5");
  });
});

// ---- spec 475: only a notice that was sent or queued is a maintainer contact ----
import { readdirSync as rdd475, readFileSync as rd475 } from "node:fs";
import { notifierChain as chain475 } from "../src/notify/chain.ts";
import { recordedNotifier as rec475 } from "../src/notify/recorded.ts";
import { ensureStateDirs as ensure475, statePaths as sp475 } from "../src/state/paths.ts";
import { fakeChannel as fakeCh475 } from "./helpers/fake-channel.ts";
import { TelegramApiError as ApiErr475 } from "../src/telegram/client.ts";
import type { NotifyResult } from "../src/notify/types.ts";

const FUNDS475: NonNullable<Notification["contact"]> = { kind: "funds", request: { type: "funds", amount_usd: 1, purpose: "p", charter_goal: "g" } };
async function world475() {
  const paths = sp475(mkdtempSync(join(tmpdir(), "panelator-test-475-")));
  await ensure475(paths);
  const events = () => rdd475(paths.events).filter((f) => f.endsWith(".jsonl")).flatMap((f) => rd475(join(paths.events, f), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))).filter((e) => e.kind === "maintainer.contact");
  const serviceLog = () => rd475(paths.serviceLog, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  return { paths, events, serviceLog };
}

describe("the recorder writes an event only for a delivering result (spec 475 AC-1)", () => {
  const cases: [string, NotifyResult | void, boolean][] = [["telegram", { channel: "telegram" }, true], ["queued", { channel: "queued" }, true], ["log", { channel: "log" }, false], ["suppressed", { channel: "suppressed" }, false], ["no result", undefined, false]];
  for (const [name, result, recorded] of cases) {
    for (const contact of [undefined, FUNDS475]) {
      it(`${name}, ${contact ? "funds" : "notification"}: ${recorded ? "one event" : "no event"}, inner called once, result passed through`, async () => {
        const w = await world475();
        const inner = { notify: vi.fn(async () => result) };
        const r = rec475(inner, w.paths, () => new Date("2026-12-20T00:00:00Z"));
        const note: Notification = { issue: 3, gate: "abandoned", label: "x", text: "t", ...(contact ? { contact } : {}) };
        expect(await r.notify(note)).toBe(result);
        expect(inner.notify).toHaveBeenCalledExactlyOnceWith(note, undefined);
        const expected = recorded ? [{ channel: result!.channel, kind: contact?.kind ?? "notification", issue: 3, label: "x", text: "t", ...(contact ? { request: contact.request } : {}) }] : [];
        expect(w.events().map((e) => e.payload)).toEqual(expected);
        await r.flush!();
        expect(w.events().map((e) => e.payload)).toEqual(expected);
      });
    }
  }
  it("a rejection is passed on and records nothing", async () => {
    const w = await world475();
    const error = new Error("boom");
    const inner = { notify: vi.fn(async () => { throw error; }) };
    const r = rec475(inner, w.paths);
    await expect(r.notify({ issue: 1, gate: "g", label: "l", text: "t" })).rejects.toBe(error);
    expect(inner.notify).toHaveBeenCalledTimes(1);
    await r.flush!();
    expect(w.events()).toHaveLength(0);
  });
});

describe("the chain's contact events (spec 475 AC-2)", () => {
  const build = async (tel: () => ReturnType<typeof fakeCh475> | null) => {
    const w = await world475();
    const logged: Record<string, unknown>[] = [];
    let t = Date.parse("2026-12-20T00:00:00Z");
    const chain = chain475({ paths: w.paths, telegram: tel, now: () => new Date((t += 1000)), log: (r) => logged.push(r), hours: 6, repeatHours: 24 });
    return { ...w, chain, logged };
  };
  it("the question gates leave a log line and no event", async () => {
    const ch = fakeCh475();
    const c = await build(() => ch);
    expect(await c.chain.notify({ issue: 1, gate: "question", label: "needs-decision", text: "q" })).toEqual({ channel: "log" });
    expect(await c.chain.notify({ issue: 2, gate: "question-reminder", label: "needs-decision", text: "r" })).toEqual({ channel: "log" });
    expect(ch.sent).toEqual([]);
    expect(c.events()).toHaveLength(0);
    expect(c.serviceLog().filter((l) => l.kind === "notify").map((l) => [l.gate, l.channel])).toEqual([["question", "log"], ["question-reminder", "log"]]);
  });
  it("another gate: one telegram event, or with a funds contact one funds event", async () => {
    const c = await build(() => fakeCh475());
    await c.chain.notify({ issue: 1, gate: "abandoned", label: "a", text: "t" });
    await c.chain.notify({ issue: 2, gate: "abandoned", label: "b", text: "t", contact: FUNDS475 });
    expect(c.events().map((e) => [e.payload.channel, e.payload.kind])).toEqual([["telegram", "notification"], ["telegram", "funds"]]);
    expect(c.events()[1].payload.request).toEqual(FUNDS475.request);
  });
  it("no channel or an outage: one queued event, none more after the flush", async () => {
    const holder = { ch: null as ReturnType<typeof fakeCh475> | null };
    const c = await build(() => holder.ch);
    expect(await c.chain.notify({ issue: 1, gate: "abandoned", label: "a", text: "t" })).toEqual({ channel: "queued" });
    const ch = fakeCh475(); ch.failNext = 1; holder.ch = ch;
    expect(await c.chain.notify({ issue: 2, gate: "abandoned", label: "b", text: "t", contact: FUNDS475 })).toEqual({ channel: "queued" });
    expect(c.events().map((e) => [e.payload.channel, e.payload.kind])).toEqual([["queued", "notification"], ["queued", "funds"]]);
    expect(c.events()[1].payload.request).toEqual(FUNDS475.request);
    expect(await c.chain.flush!()).toBe(2);
    expect(ch.sent).toHaveLength(2);
    expect(c.events()).toHaveLength(2);
  });
  it("a refused send leaves the refusal record, a log line and no event", async () => {
    const refusing = fakeCh475();
    refusing.sendReply = async () => { throw new ApiErr475(400, "Bad Request: message is too long", true); };
    const c = await build(() => refusing);
    expect(await c.chain.notify({ issue: 1, gate: "abandoned", label: "a", text: "t" })).toEqual({ channel: "log" });
    expect(await c.chain.notify({ issue: 2, gate: "abandoned", label: "b", text: "t", contact: FUNDS475 })).toEqual({ channel: "log" });
    expect(c.logged.filter((r) => r.kind === "telegram-send-refused")).toHaveLength(2);
    expect(c.serviceLog().filter((l) => l.kind === "notify").map((l) => l.channel)).toEqual(["log", "log"]);
    expect(c.events()).toHaveLength(0);
  });
});

describe("record_text replaces the recorded event's text (spec 549 AC-7)", () => {
  for (const channel of ["telegram", "queued"] as const) {
    it(`${channel}: the inner notifier gets the original, the event only the replacement`, async () => {
      const w = await world475();
      const inner = { notify: vi.fn(async () => ({ channel }) as NotifyResult) };
      const r = rec475(inner, w.paths, () => new Date("2026-12-20T00:00:00Z"));
      const note: Notification = { issue: 0, gate: "security", label: "security-advisories", text: "GHSA-CANARY private title", record_text: "Security advisory notice: 1 advisories listed." };
      await r.notify(note);
      expect(inner.notify).toHaveBeenCalledExactlyOnceWith(note, undefined);
      expect(w.events().map((e) => e.payload)).toEqual([{ channel, kind: "notification", label: "security-advisories", text: "Security advisory notice: 1 advisories listed." }]);
      expect(JSON.stringify(w.events())).not.toContain("CANARY");
    });
  }
  it("a notice without it is recorded with its own text, and a log-only one records nothing", async () => {
    const w = await world475();
    const results: NotifyResult[] = [{ channel: "telegram" }, { channel: "log" }];
    const r = rec475({ notify: vi.fn(async () => results.shift()) }, w.paths, () => new Date("2026-12-20T00:00:00Z"));
    await r.notify({ issue: 2, gate: "g", label: "l", text: "plain" });
    await r.notify({ issue: 2, gate: "g", label: "l", text: "x", record_text: "y" });
    expect(w.events().map((e) => e.payload)).toEqual([{ channel: "telegram", kind: "notification", issue: 2, label: "l", text: "plain" }]);
  });
});
