import { mkdtempSync, readFileSync, readdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { applyResult, confirmBoardBack, markBricked, sendBoardAlert, type AlertDeps } from "../src/firmware/board.ts";
import { notifierChain } from "../src/notify/chain.ts";
import type { Notification, Notifier, NotifyResult } from "../src/notify/types.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";
import { hilResult } from "./helpers/hil.ts";
import { fakeChannel } from "./helpers/fake-channel.ts";

const at = new Date("2026-12-01T00:00:00Z");
const who = { check_run_id: 1, pr: 5 };
const H = 3_600_000;
const jsonl = (f: string) => (existsSync(f) ? readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

async function world() {
  const p = statePaths(mkdtempSync(join(tmpdir(), "fwa-")));
  await ensureStateDirs(p);
  let now = at;
  const logs: Record<string, unknown>[] = [];
  let ch: ReturnType<typeof fakeChannel> | null = fakeChannel();
  const notifier = notifierChain({ paths: p, telegram: () => ch, now: () => now, log: (r) => logs.push(r), hours: 4, repeatHours: 24 });
  const d: AlertDeps = { paths: p, repo: "o/r", now: () => now, notifier, log: (r) => logs.push(r) };
  return {
    p, d, logs, notifier,
    setNow: (t: Date) => { now = t; },
    channel: (c: ReturnType<typeof fakeChannel> | null) => { ch = c; },
    get ch() { return ch!; },
    notices: () => jsonl(p.serviceLog).filter((l) => l.kind === "notify" && l.gate === "firmware"),
    contacts: () => readdirSync(p.events).flatMap((f) => jsonl(join(p.events, f))).filter((e) => e.kind === "maintainer.contact"),
  };
}

function fake(result: () => NotifyResult | void | Error, clear?: () => void) {
  const calls: Notification[] = [];
  const clears: unknown[] = [];
  const n: Notifier = {
    async notify(x) { calls.push(x); const r = result(); if (r instanceof Error) throw r; return r; },
    clear: async (s) => { clears.push(s); clear?.(); },
  };
  return { n, calls, clears };
}
const alertRecord = (p: { firmwareAlert: string }) => (existsSync(p.firmwareAlert) ? JSON.parse(readFileSync(p.firmwareAlert, "utf8")) : null);

describe("the board's alert through the Notifier (spec 285)", () => {
  it("AC-1: one notification, text unchanged, no direct send or board-alert line", async () => {
    const w = await world();
    await sendBoardAlert(w.d);
    expect(w.ch.sent).toHaveLength(0);
    await applyResult(w.p, at, at, hilResult("bricked"), who);
    await sendBoardAlert(w.d);
    expect(w.ch.sent).toHaveLength(1);
    expect(w.ch.sent[0]!.startsWith("firmware: board-bricked\n\nThe test board is bricked.")).toBe(true);
    expect(w.ch.sent[0]).toContain("PR #5");
    expect(w.ch.sent[0]).toContain("https://github.com/o/r/runs/1");
    expect(w.ch.sent[0]!.endsWith("Firmware work waits until then; other work continues.")).toBe(true);
    const text = w.ch.sent[0]!.split("\n\n").slice(1).join("\n\n");
    expect(w.notices()).toHaveLength(1);
    expect(w.notices()[0]).toMatchObject({ gate: "firmware", label: "board-bricked", text, channel: "telegram" });
    expect(jsonl(w.p.serviceLog).filter((l) => l.kind === "board-alert")).toHaveLength(0);
    expect(w.contacts()).toHaveLength(1);
    expect(w.contacts()[0].payload).toEqual({ channel: "telegram", kind: "notification", label: "board-bricked", text });
    expect(JSON.parse(readFileSync(w.p.telegramAlerts, "utf8"))).toEqual([1]);
  });

  it("AC-2: once per change, once more after 24 hours; an old record counts", async () => {
    const w = await world();
    await applyResult(w.p, at, at, hilResult("bricked"), who);
    await sendBoardAlert(w.d);
    await sendBoardAlert(w.d);
    await applyResult(w.p, at, at, hilResult("bricked"), who);
    await sendBoardAlert(w.d);
    expect(w.ch.sent).toHaveLength(1);
    for (const h of [25, 60]) { w.setNow(new Date(at.getTime() + h * H)); await sendBoardAlert(w.d); }
    expect(w.ch.sent).toHaveLength(2);

    const v = await world();
    await applyResult(v.p, at, at, hilResult("bricked"), who);
    const { readBoard } = await import("../src/firmware/board.ts");
    const b = await readBoard(v.p);
    const { writeFileSync } = await import("node:fs");
    writeFileSync(v.p.firmwareAlert, JSON.stringify({ status: b.status, since: b.since, alerted_at: at.toISOString(), reminded_at: null }));
    await sendBoardAlert(v.d);
    expect(v.ch.sent).toHaveLength(0);
  });

  it("AC-3: the record follows the result", async () => {
    for (const r of [{ channel: "telegram" }, { channel: "queued" }, { channel: "log" }, undefined] as (NotifyResult | undefined)[]) {
      const w = await world();
      await applyResult(w.p, at, at, hilResult("bricked"), who);
      const f = fake(() => r);
      await sendBoardAlert({ ...w.d, notifier: f.n });
      expect(alertRecord(w.p)).toMatchObject({ status: "bricked", alerted_at: at.toISOString(), reminded_at: null });
      await sendBoardAlert({ ...w.d, notifier: f.n });
      expect(f.calls).toHaveLength(1);
      w.setNow(new Date(at.getTime() + 25 * H));
      await sendBoardAlert({ ...w.d, now: () => new Date(at.getTime() + 25 * H), notifier: f.n });
      expect(f.calls).toHaveLength(2);
      expect(alertRecord(w.p).reminded_at).toBe(new Date(at.getTime() + 25 * H).toISOString());
    }
    const w = await world();
    await applyResult(w.p, at, at, hilResult("bricked"), who);
    const s = fake(() => ({ channel: "suppressed" }));
    await sendBoardAlert({ ...w.d, notifier: s.n });
    await sendBoardAlert({ ...w.d, notifier: s.n });
    expect(s.calls).toHaveLength(2);
    expect(alertRecord(w.p)).toBeNull();
    expect(w.logs).toContainEqual({ kind: "board-alert-unsent", status: "bricked", channel: "suppressed" });
    let fail = true;
    const t = fake(() => (fail ? new Error("neither sent nor queued") : { channel: "telegram" }));
    const w2 = await world();
    await applyResult(w2.p, at, at, hilResult("bricked"), who);
    await expect(sendBoardAlert({ ...w2.d, notifier: t.n })).resolves.toBeUndefined();
    expect(alertRecord(w2.p)).toBeNull();
    expect(w2.logs).toContainEqual({ kind: "board-alert-failed", error: "neither sent nor queued" });
    fail = false;
    await sendBoardAlert({ ...w2.d, notifier: t.n });
    expect(t.calls).toHaveLength(2);
    expect(alertRecord(w2.p)).not.toBeNull();
  });

  it("AC-4: an alert queued while the chat is away arrives once it is back", async () => {
    const w = await world();
    w.channel(null);
    await applyResult(w.p, at, at, hilResult("bricked"), who);
    await sendBoardAlert(w.d);
    await sendBoardAlert(w.d);
    expect(JSON.parse(readFileSync(w.p.telegramOutbox, "utf8"))).toHaveLength(1);
    expect(alertRecord(w.p)).not.toBeNull();
    const ch = fakeChannel();
    w.channel(ch);
    expect(await w.notifier.flush!()).toBe(1);
    expect(ch.sent).toHaveLength(1);
    expect(ch.sent[0]).toMatch(/^firmware: board-bricked\nqueued \S+\n\nThe test board is bricked\./);
    expect(await w.notifier.flush!()).toBe(0);
    expect(ch.sent).toHaveLength(1);

    const v = await world();
    v.channel(null);
    await applyResult(v.p, at, at, hilResult("bricked"), who);
    await sendBoardAlert(v.d);
    v.setNow(new Date(at.getTime() + 25 * H));
    await sendBoardAlert(v.d);
    const box = JSON.parse(readFileSync(v.p.telegramOutbox, "utf8"));
    expect(box).toHaveLength(1);
    expect(box[0].repeats).toBe(2);
    const c2 = fakeChannel();
    v.channel(c2);
    await v.notifier.flush!();
    expect(c2.sent).toHaveLength(1);
    expect(c2.sent[0]).toContain("repeated 2 times");
  });

  it("AC-5: an ended change is cleared first", async () => {
    const a = await world();
    await applyResult(a.p, at, at, hilResult("bricked"), who);
    await sendBoardAlert(a.d);
    a.setNow(new Date(at.getTime() + H));
    await confirmBoardBack(a.p, a.d.now());
    await sendBoardAlert(a.d);
    expect(alertRecord(a.p)).toBeNull();
    a.setNow(new Date(at.getTime() + 2 * H));
    const { markBricked } = await import("../src/firmware/board.ts");
    await markBricked(a.p, a.d.now(), "again");
    await sendBoardAlert(a.d);
    expect(a.ch.sent).toHaveLength(2);

    const b = await world();
    b.channel(null);
    await applyResult(b.p, at, at, hilResult("bricked"), who);
    await sendBoardAlert(b.d);
    b.setNow(new Date(at.getTime() + H));
    await confirmBoardBack(b.p, b.d.now());
    await sendBoardAlert(b.d);
    const ch = fakeChannel();
    b.channel(ch);
    await b.notifier.flush!();
    expect(ch.sent).toHaveLength(1);
    expect(ch.sent[0]).toMatch(/queued \S+, cleared \S+/);

    const c = await world();
    await applyResult(c.p, at, at, hilResult("absent"), who);
    await sendBoardAlert(c.d);
    c.setNow(new Date(at.getTime() + H));
    const { markBricked: mb } = await import("../src/firmware/board.ts");
    await mb(c.p, c.d.now(), "worse");
    await sendBoardAlert(c.d);
    expect(c.ch.sent.map((t) => t.split("\n")[0])).toEqual(["firmware: board-absent", "firmware: board-bricked"]);

    const e = await world();
    await applyResult(e.p, at, at, hilResult("absent"), who);
    let boom = true;
    const f = fake(() => ({ channel: "telegram" }), () => { if (boom) throw new Error("no clear"); });
    await sendBoardAlert({ ...e.d, notifier: f.n });
    e.setNow(new Date(at.getTime() + H));
    await markBricked(e.p, e.d.now(), "worse");
    await sendBoardAlert({ ...e.d, notifier: f.n });
    expect(e.logs).toContainEqual({ kind: "board-alert-clear-failed", error: "no clear" });
    expect(alertRecord(e.p)).toMatchObject({ status: "absent" });
    expect(f.calls.map((x) => x.label)).toEqual(["board-absent"]);
    boom = false;
    await sendBoardAlert({ ...e.d, notifier: f.n });
    expect(f.calls.map((x) => x.label)).toEqual(["board-absent", "board-bricked"]);
    expect(alertRecord(e.p)).toMatchObject({ status: "bricked" });
    expect(f.clears).toEqual([{ issue: 0, gate: "firmware", labelPrefix: "board-" }, { issue: 0, gate: "firmware", labelPrefix: "board-" }]);
  });
});
