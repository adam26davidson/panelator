import { existsSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { demoteByHand, promoteByHand, promotionStep, type PromoteDeps } from "../src/firmware/promote.ts";
import { readReleases, writeReleases, type FirmwareRelease } from "../src/firmware/releases.ts";
import { releaseTick } from "../src/firmware/tick.ts";
import { notifierChain } from "../src/notify/chain.ts";
import type { Notification, Notifier, NotifyResult } from "../src/notify/types.ts";
import { writeJson } from "../src/firmware/json.ts";
import { validate } from "../src/schema/validate.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";
import { fakeChannel } from "./helpers/fake-channel.ts";
import { git, repoPair } from "./helpers/repo-pair.ts";

const T0 = new Date("2026-12-01T00:00:00Z");
const jsonl = (f: string) => (existsSync(f) ? readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

function release(tag: string, sha: string, over: Partial<FirmwareRelease> = {}): FirmwareRelease {
  return { tag, sha, published_at: "2026-11-01T00:00:00Z", channel: "beta", hil: { conclusion: "success", check_run_id: 1, at: "2026-11-01T01:00:00Z" },
    soak: { started_at: "2026-11-01T00:00:00Z", last_at: "2026-11-20T00:00:00Z", results: 5, clean: true, resets: 0 } as never, promoted_at: null, promoted_by: null, demoted_at: null, criteria: null, ...over };
}
const stable = (tag: string, sha: string, at: string, over: Partial<FirmwareRelease> = {}) => release(tag, sha, { channel: "stable", promoted_at: at, promoted_by: "scheduler", notice_owed: true, ...over });

function fake(result: () => NotifyResult | void | Error) {
  const calls: Notification[] = [];
  const n: Notifier = { async notify(x) { calls.push(x); const r = result(); if (r instanceof Error) throw r; return r; } };
  return { n, calls };
}

async function world() {
  const pair = repoPair();
  const sha = git(pair.repo, "rev-parse", "origin/main").trim();
  const p = statePaths(mkdtempSync(join(tmpdir(), "fwn-")));
  await ensureStateDirs(p);
  await writeJson(p.board, { status: "ok", since: null, reason: null, check_run_id: null, pr: null, confirmed_at: null, confirmed_by: null, as_of: null });
  const logs: Record<string, unknown>[] = [];
  const edits: string[] = [];
  let broken = false;
  let ch: ReturnType<typeof fakeChannel> | null = fakeChannel();
  const real = notifierChain({ paths: p, telegram: () => ch, now: () => T0, log: (r) => logs.push(r), hours: 4, repeatHours: 24 });
  const base = { paths: p, gh: { setReleasePrerelease: async (t: string) => { if (broken) throw new Error("edit failed"); edits.push(t); } }, repoDir: pair.repo, now: () => T0, log: (r: Record<string, unknown>) => logs.push(r) };
  const hand: PromoteDeps = base as never;
  const step = (notifier: Notifier, read = true, parameters?: PromoteDeps["parameters"]) => promotionStep({ ...base, parameters, notifier } as never, read);
  return {
    p, sha, logs, edits, real, hand, step, base,
    breakEdit: (v: boolean) => { broken = v; },
    channel: (c: ReturnType<typeof fakeChannel> | null) => { ch = c; },
    get ch() { return ch!; },
    seed: (rs: FirmwareRelease[]) => writeReleases(p, rs),
    notices: () => jsonl(p.serviceLog).filter((l) => l.kind === "notify" && l.gate === "firmware"),
    contacts: () => readdirSync(p.events).filter((f) => f.endsWith(".jsonl")).flatMap((f) => jsonl(join(p.events, f))).filter((e) => e.kind === "maintainer.contact"),
    kinds: (k: string) => readdirSync(p.events).filter((f) => f.endsWith(".jsonl")).flatMap((f) => jsonl(join(p.events, f))).filter((e) => e.kind === k),
  };
}
const text = (tag: string, by: string) => `Firmware ${tag} was promoted to stable by the ${by}. Nothing to do.`;

describe("the promotion message through the Notifier (spec 480)", () => {
  it("AC-1: one notification after the scheduler's promotion, in the same run", async () => {
    const w = await world();
    await w.seed([release("firmware-v1", w.sha)]);
    const r = await w.step(w.real);
    expect(r.stable).toBe("firmware-v1");
    expect(w.ch.sent).toHaveLength(1);
    expect(w.ch.sent[0]!.startsWith("firmware: promoted-firmware-v1\n\n")).toBe(true);
    expect(w.ch.sent[0]!.endsWith("by the scheduler. Nothing to do.")).toBe(true);
    expect(w.notices()).toHaveLength(1);
    expect(w.notices()[0]).toMatchObject({ gate: "firmware", label: "promoted-firmware-v1", text: text("firmware-v1", "scheduler"), channel: "telegram" });
    expect(w.contacts()).toHaveLength(1);
    expect(w.contacts()[0].payload).toEqual({ channel: "telegram", kind: "notification", label: "promoted-firmware-v1", text: text("firmware-v1", "scheduler") });
    expect(JSON.parse(readFileSync(w.p.telegramAlerts, "utf8"))).toEqual([1]);
    expect(w.logs.find((l) => l.kind === "firmware-promoted")).toEqual({ kind: "firmware-promoted", tag: "firmware-v1", by: "scheduler" });
  });

  it("AC-1: owed notices go out oldest first, also with promotion disabled or the read failed", async () => {
    const w = await world();
    await w.seed([stable("firmware-v2", w.sha, "2026-11-12T00:00:00Z"), stable("firmware-v1", w.sha, "2026-11-10T00:00:00Z")]);
    const f = fake(() => ({ channel: "telegram" }));
    await w.step(f.n, false, { read: async () => ({ value: false }) } as never);
    expect(f.calls).toEqual([
      { issue: 0, gate: "firmware", label: "promoted-firmware-v1", text: text("firmware-v1", "scheduler") },
      { issue: 0, gate: "firmware", label: "promoted-firmware-v2", text: text("firmware-v2", "scheduler") },
    ]);
  });

  it("AC-2: a hand promotion sets the mark, calls no notifier; a failed edit sets none; demote removes it", async () => {
    const w = await world();
    await w.seed([release("firmware-v1", w.sha)]);
    w.breakEdit(true);
    await expect(promoteByHand(w.hand, "firmware-v1")).rejects.toThrow(/edit failed/);
    expect((await readReleases(w.p))[0]).not.toHaveProperty("notice_owed");
    w.breakEdit(false);
    await promoteByHand(w.hand, "firmware-v1");
    expect((await readReleases(w.p))[0]).toMatchObject({ channel: "stable", promoted_by: "maintainer", notice_owed: true });
    expect(w.logs.find((l) => l.kind === "firmware-promoted")).toEqual({ kind: "firmware-promoted", tag: "firmware-v1", by: "maintainer" });
    expect(w.kinds("firmware.promoted")).toHaveLength(1);
    expect(w.contacts()).toHaveLength(0);
    await demoteByHand(w.hand, "firmware-v1", "bad");
    expect((await readReleases(w.p))[0]).not.toHaveProperty("notice_owed");
  });

  it("AC-2: the schema accepts true and absence, refuses other values", () => {
    const r = release("firmware-v1", "abc");
    expect(validate("firmware-release", { ...r, notice_owed: true }).ok).toBe(true);
    expect(validate("firmware-release", r).ok).toBe(true);
    for (const v of [false, null, "true"]) expect(validate("firmware-release", { ...r, notice_owed: v }).ok).toBe(false);
  });

  it("AC-2: a stable record without a mark owes nothing; a marked beta or superseded record loses the mark silently", async () => {
    const w = await world();
    await w.seed([stable("firmware-v1", w.sha, "2026-11-10T00:00:00Z", { notice_owed: undefined }), release("firmware-v2", w.sha, { notice_owed: true, hil: null }), stable("firmware-v3", w.sha, "2026-11-11T00:00:00Z", { promoted_by: "superseded" })]);
    const f = fake(() => undefined);
    await w.step(f.n);
    expect(f.calls).toHaveLength(0);
    for (const r of await readReleases(w.p)) expect(r).not.toHaveProperty("notice_owed");
  });

  it("AC-3: taken results remove the mark before the next release; suppressed logs a line", async () => {
    for (const result of [{ channel: "telegram" }, { channel: "queued" }, { channel: "log" }, undefined, { channel: "suppressed" }] as (NotifyResult | undefined)[]) {
      const w = await world();
      await w.seed([stable("firmware-v1", w.sha, "2026-11-10T00:00:00Z"), stable("firmware-v2", w.sha, "2026-11-11T00:00:00Z")]);
      const f = fake(() => result);
      let seen: unknown = null;
      const n: Notifier = { async notify(x, e) { if (x.label === "promoted-firmware-v2") seen = (await readReleases(w.p)).find((r) => r.tag === "firmware-v1"); return f.n.notify(x, e); } };
      await w.step(n);
      expect(seen).not.toHaveProperty("notice_owed");
      expect(f.calls).toHaveLength(2);
      for (const r of await readReleases(w.p)) expect(r).not.toHaveProperty("notice_owed");
      await w.step(n);
      expect(f.calls).toHaveLength(2);
      expect(w.logs.filter((l) => l.kind === "firmware-notice-suppressed")).toHaveLength(result?.channel === "suppressed" ? 2 : 0);
      expect(w.contacts()).toHaveLength(0);
    }
  });

  it("AC-3: a throw keeps the mark, goes on to the next, and is tried at the next tick", async () => {
    const w = await world();
    await w.seed([stable("firmware-v1", w.sha, "2026-11-10T00:00:00Z"), stable("firmware-v2", w.sha, "2026-11-11T00:00:00Z")]);
    const f = fake(() => new Error("down"));
    await w.step(f.n);
    expect(f.calls).toHaveLength(2);
    expect(w.logs.filter((l) => l.kind === "firmware-notice-failed")).toEqual([
      { kind: "firmware-notice-failed", tag: "firmware-v1", error: "down" }, { kind: "firmware-notice-failed", tag: "firmware-v2", error: "down" }]);
    expect((await readReleases(w.p)).every((r) => r.notice_owed === true)).toBe(true);
    await w.step(f.n);
    expect(f.calls).toHaveLength(4);
  });

  it("AC-4: a notice the chat cannot take is queued and arrives after a flush", async () => {
    const w = await world();
    w.channel(null);
    await w.seed([release("firmware-v1", w.sha)]);
    await w.step(w.real);
    await w.step(w.real);
    expect((await readReleases(w.p))[0]).not.toHaveProperty("notice_owed");
    expect(w.contacts().map((c) => c.payload.channel)).toEqual(["queued"]);
    expect(JSON.parse(readFileSync(w.p.telegramOutbox, "utf8"))).toHaveLength(1);
    await w.seed([...(await readReleases(w.p)), release("firmware-v2", w.sha)]);
    await promoteByHand(w.hand, "firmware-v2");
    await w.step(w.real);
    expect(JSON.parse(readFileSync(w.p.telegramOutbox, "utf8"))).toHaveLength(2);
    const ch = fakeChannel();
    w.channel(ch);
    await w.real.flush!();
    expect(ch.sent).toHaveLength(2);
    expect(ch.sent[0]).toMatch(/^firmware: promoted-firmware-v1\n/);
    expect(ch.sent[0]).toContain("queued ");
    expect(ch.sent[1]).toMatch(/^firmware: promoted-firmware-v2\n/);
  });

  it("AC-5: a notifier that throws neither undoes nor repeats the promotion, and releaseTick reports no error", async () => {
    const w = await world();
    await w.seed([release("firmware-v1", w.sha)]);
    let down = true;
    const f = fake(() => (down ? new Error("down") : { channel: "telegram" }));
    const errors: string[] = [];
    const rd = { ...w.base, notifier: f.n, cfg: {} as never, fetchOrigin: async () => {}, gh: { ...w.base.gh, listReleases: async () => [], tagCommit: async () => w.sha, checkRunsNamed: async () => [], workflowRuns: async () => [] } };
    await promoteByHand(w.hand, "firmware-v1");
    for (let i = 0; i < 4; i++) expect((await releaseTick(rd as never, errors))?.stable).toBe("firmware-v1");
    expect(errors.filter((e) => e.startsWith("firmware promotion"))).toEqual([]);
    expect((await readReleases(w.p))[0]).toMatchObject({ channel: "stable", notice_owed: true, promoted_at: T0.toISOString(), promoted_by: "maintainer" });
    expect(w.edits).toHaveLength(1);
    expect(w.kinds("firmware.promoted")).toHaveLength(1);
    expect(w.contacts()).toHaveLength(0);
    down = false;
    await releaseTick(rd as never, errors);
    await releaseTick(rd as never, errors);
    expect(f.calls.length).toBe(5);
    expect((await readReleases(w.p))[0]).not.toHaveProperty("notice_owed");
  });

  it("AC-6: a hand promotion is told by the next promotion step, unless demoted first", async () => {
    const w = await world();
    await w.seed([release("firmware-v1", w.sha), release("firmware-v2", w.sha)]);
    await promoteByHand(w.hand, "firmware-v1");
    await promoteByHand(w.hand, "firmware-v2");
    await demoteByHand(w.hand, "firmware-v2", "x");
    const f = fake(() => undefined);
    await w.step(f.n);
    expect(f.calls.map((c) => c.label)).toEqual(["promoted-firmware-v1"]);
    expect(f.calls[0]!.text.endsWith("by the maintainer. Nothing to do.")).toBe(true);
  });
});
