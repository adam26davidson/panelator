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
