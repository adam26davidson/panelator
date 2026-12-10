import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { notifierChain } from "../src/notify/chain.ts";
import { CONTACTS_KEPT, recordedNotifier } from "../src/notify/recorded.ts";
import { rateLimited } from "../src/notify/rate-limit.ts";
import { TelegramNotifier } from "../src/notify/telegram.ts";
import type { Notification, Notifier } from "../src/notify/types.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";
import { fakeChannel } from "./helpers/fake-channel.ts";
import { installEnospc, type EnospcSwitch } from "./helpers/enospc-fs.mjs";
import { TelegramApiError } from "../src/telegram/client.ts";

let sw: EnospcSwitch | undefined;
afterEach(() => sw?.restore());

const n: Notification = { issue: 0, gate: "infra", label: "host", text: "paused" };
const contacts = (events: string): { at: string; payload: { channel: string } }[] => {
  try {
    return readdirSync(events).filter((f) => f.endsWith(".jsonl")).flatMap((f) => readFileSync(join(events, f), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))).filter((e) => e.kind === "maintainer.contact");
  } catch { return []; }
};

async function world(channel: () => ReturnType<typeof fakeChannel> | null) {
  const paths = statePaths(mkdtempSync(join(tmpdir(), "panelator-test-chain-")));
  await ensureStateDirs(paths);
  const logged: Record<string, unknown>[] = [];
  let t = Date.parse("2026-11-22T23:00:00Z");
  const now = () => new Date((t += 1000));
  const chain = notifierChain({ paths, telegram: channel, now, log: (r) => logged.push(r), hours: 6, repeatHours: 24 });
  sw = installEnospc(paths.root);
  return { paths, chain, logged };
}

describe("notifierChain on a volume that takes no writes (spec 114 AC-5)", () => {
  it("a sent message is delivered; its contact event is kept and written later", async () => {
    const ch = fakeChannel();
    const w = await world(() => ch);
    expect(await w.chain.notify(n)).toEqual({ channel: "telegram" });
    expect(await w.chain.notify(n)).toEqual({ channel: "suppressed" });
    expect(ch.sent).toHaveLength(1);
    sw!.on = false;
    await w.chain.flush!();
    await w.chain.flush!();
    const c = contacts(w.paths.events);
    expect(c).toHaveLength(1);
    expect(c[0]!.payload.channel).toBe("telegram");
    expect(c[0]!.at).toMatch(/^2026-11-22T23:00:0\d\./);
  });

  for (const how of ["send throws", "no channel"]) {
    it(`a notice neither sent nor queued rejects and is sent on the next call (${how})`, async () => {
      const ch = fakeChannel();
      let first = true;
      const w = await world(() => {
        if (how === "no channel" && first) return null;
        return ch;
      });
      if (how === "send throws") ch.failNext = 1;
      await expect(w.chain.notify(n)).rejects.toMatchObject({ code: "ENOSPC" });
      first = false;
      expect(await w.chain.notify(n)).toEqual({ channel: "telegram" });
      expect(ch.sent).toHaveLength(1);
      expect(w.logged.filter((r) => String(r.error).startsWith("notify undelivered: 0:infra:host:"))).toHaveLength(1);
      sw!.on = false;
      await w.chain.flush!();
      expect(contacts(w.paths.events)).toHaveLength(1);
    });
  }
});

describe("pieces", () => {
  it("keeps at most CONTACTS_KEPT events and logs a dropped non-space record error once", async () => {
    const paths = statePaths(mkdtempSync(join(tmpdir(), "panelator-test-rec-")));
    await ensureStateDirs(paths);
    const logged: Record<string, unknown>[] = [];
    const inner: Notifier = { notify: async () => ({ channel: "telegram" }) };
    const rec = recordedNotifier(inner, paths, () => new Date("2026-11-22T00:00:00Z"), (r) => logged.push(r));
    sw = installEnospc(paths.root);
    for (let i = 0; i < CONTACTS_KEPT + 5; i++) await rec.notify({ ...n, label: `l${i}` });
    sw.on = false;
    await rec.flush!();
    expect(contacts(paths.events)).toHaveLength(CONTACTS_KEPT);
    expect(logged.filter((r) => String(r.error).startsWith("notify record:"))).toHaveLength(1);
    const bad = recordedNotifier(inner, paths, () => new Date("not a date"), (r) => logged.push(r));
    await expect(bad.notify(n)).resolves.toEqual({ channel: "telegram" });
    expect(logged.at(-1)!.error).toMatch(/^notify record:/);
  });

  it("concurrent flushes and notifies write each kept contact exactly once", async () => {
    const paths = statePaths(mkdtempSync(join(tmpdir(), "panelator-test-conc-")));
    await ensureStateDirs(paths);
    const inner: Notifier = { notify: async () => ({ channel: "telegram" }) };
    const rec = recordedNotifier(inner, paths, () => new Date("2026-11-22T00:00:00Z"));
    sw = installEnospc(paths.root);
    await rec.notify({ ...n, label: "host" });
    await rec.notify({ ...n, label: "disk_full" });
    sw.on = false;
    await Promise.all([rec.flush!(), rec.flush!(), rec.notify({ ...n, label: "third" }), rec.flush!()]);
    const labels = contacts(paths.events).map((e) => (e.payload as { label?: string }).label).sort();
    expect(labels).toEqual(["disk_full", "host", "third"]);
  });

  it("the rate limiter puts back the entry of an identity whose notify rejected", async () => {
    const dir = mkdtempSync(join(tmpdir(), "panelator-test-rl-"));
    let fail = true;
    const inner: Notifier = { notify: async () => { if (fail) throw new Error("boom"); return { channel: "telegram" }; } };
    const rl = rateLimited(inner, { hours: 1, repeatHours: 1, path: join(dir, "sent.json") });
    await expect(rl.notify(n)).rejects.toThrow("boom");
    fail = false;
    expect(await rl.notify(n)).toEqual({ channel: "telegram" });
    expect(await rl.notify(n)).toEqual({ channel: "suppressed" });
    let t = Date.parse("2026-01-01T00:00:00Z");
    const rl2 = rateLimited(inner, { hours: 1, repeatHours: 1, path: join(dir, "sent2.json") }, () => new Date(t));
    await rl2.notify(n);
    t += 2 * 3600_000;
    fail = true;
    await expect(rl2.notify(n)).rejects.toThrow("boom");
    fail = false;
    expect(await rl2.notify(n)).toEqual({ channel: "telegram" });
  });

  it("an outbox failure that is not a space failure still resolves { channel: log }", async () => {
    const dir = mkdtempSync(join(tmpdir(), "panelator-test-ob-"));
    const logged: Record<string, unknown>[] = [];
    const inner: Notifier = { notify: async () => ({ channel: "log" }) };
    const tn = TelegramNotifier(inner, { telegram: () => null, alertsPath: join(dir, "a.json"), outboxPath: dir, now: () => new Date(), log: (r) => logged.push(r) });
    expect(await tn.notify(n)).toEqual({ channel: "log" });
  });
});

describe("TelegramNotifier while the outbox cannot be written (spec 207)", () => {
  /** A notifier on a fresh state dir; `on` decides whether the chat is reachable; ENOSPC is armed but off. */
  function setup(dir = mkdtempSync(join(tmpdir(), "panelator-test-207-"))) {
    const ch = fakeChannel();
    const state = { on: true, refuse: 0 };
    const channel = {
      async sendReply(text: string): Promise<number> {
        if (state.refuse > 0) { state.refuse--; throw new TelegramApiError(400, "Bad Request: message is too long", true); }
        return ch.sendReply(text);
      },
    } as unknown as ReturnType<typeof fakeChannel>;
    const logged: Record<string, unknown>[] = [];
    let t = Date.parse("2026-12-10T10:00:00Z");
    const inner: Notifier = { notify: async (_n, r) => ({ channel: r?.channel ?? "log" }) };
    const make = () => TelegramNotifier(inner, { telegram: () => (state.on ? channel : null), alertsPath: join(dir, "alerts.json"), outboxPath: join(dir, "outbox.json"), now: () => new Date((t += 1000)), log: (r) => logged.push(r) });
    const tn = make();
    sw?.restore();
    sw = installEnospc(dir);
    sw.on = false;
    const box = () => { try { return JSON.parse(readFileSync(join(dir, "outbox.json"), "utf8")) as { identity: string; queued_at: string; repeats: number; cleared_at?: string }[]; } catch { return []; } };
    const kinds = (k: string) => logged.filter((r) => r.kind === k);
    return { dir, ch, state, tn, make, logged, box, kinds };
  }
  const note = (label: string): Notification => ({ issue: 0, gate: "infra", label, text: `t-${label}` });

  async function queueThree(w: ReturnType<typeof setup>) {
    w.state.on = false;
    for (const l of ["a", "b", "c"]) expect(await w.tn.notify(note(l))).toEqual({ channel: "queued" });
    w.state.on = true;
    sw!.on = true;
  }

  it("AC-1: each entry is sent once while removals fail; one unwritten line", async () => {
    const w = setup();
    await queueThree(w);
    expect(await w.tn.flush!()).toBe(3);
    expect(w.ch.sent.map((s) => s.split(":")[1]!.split("\n")[0]!.trim())).toEqual(["a", "b", "c"]);
    expect(await w.tn.flush!()).toBe(0);
    expect(w.ch.sent).toHaveLength(3);
    expect(w.kinds("telegram-outbox-sent")).toHaveLength(3);
    const un = w.kinds("telegram-outbox-unwritten");
    expect(un).toHaveLength(1);
    expect(un[0]).toMatchObject({ identity: "0:infra:a", error: expect.stringMatching(/ENOSPC/) });
    expect(w.box()).toHaveLength(3);
  });

  it("AC-1: a refused entry is not sent again and its refusal is logged once", async () => {
    const w = setup();
    w.state.on = false;
    await w.tn.notify(note("a"));
    w.state.on = true;
    sw!.on = true;
    w.state.refuse = 1;
    expect(await w.tn.flush!()).toBe(0);
    w.state.refuse = 1;
    expect(await w.tn.flush!()).toBe(0);
    expect(w.state.refuse).toBe(1);
    expect(w.kinds("telegram-outbox-refused")).toHaveLength(1);
    expect(w.kinds("telegram-outbox-unwritten")).toHaveLength(1);
  });

  it("AC-2: once writes succeed, a flush empties the file and sends nothing", async () => {
    const w = setup();
    await queueThree(w);
    await w.tn.flush!();
    sw!.on = false;
    expect(await w.tn.flush!()).toBe(0);
    expect(w.ch.sent).toHaveLength(3);
    expect(w.box()).toEqual([]);
  });

  it("AC-2: a notice for a handled identity is queued as a new entry; a clear leaves the handled entry out", async () => {
    const w = setup();
    w.state.on = false;
    await w.tn.notify(note("a"));
    const old = w.box()[0]!;
    w.state.on = true;
    sw!.on = true;
    expect(await w.tn.flush!()).toBe(1);
    sw!.on = false;
    w.state.on = false;
    expect(await w.tn.notify(note("a"))).toEqual({ channel: "queued" });
    const b = w.box();
    expect(b).toHaveLength(1);
    expect(b[0]).toMatchObject({ identity: old.identity, repeats: 1 });
    expect(b[0]!.queued_at).not.toBe(old.queued_at);
    w.state.on = true;
    expect(await w.tn.flush!()).toBe(1);
    expect(await w.tn.flush!()).toBe(0);
    expect(w.ch.sent).toHaveLength(2);

    const v = setup();
    v.state.on = false;
    await v.tn.notify(note("a"));
    await v.tn.notify(note("b"));
    v.state.on = true;
    sw!.on = true;
    const real = v.ch.sendReply.bind(v.ch);
    let calls = 0;
    v.ch.sendReply = async (t: string) => { if (++calls > 1) throw new Error("down"); return real(t); };
    expect(await v.tn.flush!()).toBe(1);
    sw!.on = false;
    await v.tn.clear!({ issue: 0, gate: "infra" });
    const c = v.box();
    expect(c.map((e) => e.identity)).toEqual(["0:infra:b"]);
    expect(c[0]!.cleared_at).toBeDefined();
  });

  it("AC-3: a fresh notice is sent at once though the handled entry cannot be removed", async () => {
    const w = setup();
    w.state.on = false;
    await w.tn.notify(note("a"));
    w.state.on = true;
    sw!.on = true;
    expect(await w.tn.notify(note("b"))).toEqual({ channel: "telegram" });
    expect(w.ch.sent).toHaveLength(2);
    expect(await w.tn.notify(note("c"))).toEqual({ channel: "telegram" });
    expect(w.ch.sent).toHaveLength(3);
    expect(w.ch.sent[2]).toContain("t-c");
  });

  it("AC-4: a restart repeats each still-filed entry once", async () => {
    const w = setup();
    await queueThree(w);
    await w.tn.flush!();
    sw!.on = false;
    const again = w.make();
    expect(await again.flush!()).toBe(3);
    expect(await again.flush!()).toBe(0);
    expect(w.ch.sent).toHaveLength(6);
    expect(w.box()).toEqual([]);
  });

  it("AC-5: the issue's case", async () => {
    const w = setup();
    w.state.on = false;
    await w.tn.notify(note("a"));
    w.state.on = true;
    sw!.on = true;
    const r: number[] = [];
    for (let i = 0; i < 5; i++) r.push(await w.tn.flush!());
    expect(r).toEqual([1, 0, 0, 0, 0]);
    expect(w.ch.sent).toHaveLength(1);
    expect(w.kinds("telegram-outbox-sent")).toHaveLength(1);
    expect(w.kinds("telegram-outbox-unwritten")).toHaveLength(1);
    sw!.on = false;
    expect(await w.tn.flush!()).toBe(0);
    expect(w.ch.sent).toHaveLength(1);
    expect(w.box()).toEqual([]);
  });
});
