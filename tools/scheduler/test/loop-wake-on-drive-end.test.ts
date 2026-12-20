import { unlink } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TelegramClient } from "../src/telegram/client.ts";
import { telegramChannel } from "../src/telegram/channel.ts";
import { listPaused, writePaused } from "../src/state/paused.ts";
import { readClaim } from "../src/state/claims.ts";
import { fakeTelegram } from "./helpers/fake-telegram.ts";
import { ME, comment, prClaim, readyClaim, record, routes, setup, settled, waitFor, waiting, type Drive } from "./helpers/loop-harness.ts";

// Spec 199: a drive's end wakes the loop only when an answered question waits for a running slot.
describe("wake on a drive's end (spec 199)", () => {
  it("AC-5: a chain that stays pending with Telegram present lets the loop sleep poll_interval_s", async () => {
    const inProgress = {
      method: "GET", path: /^\/repos\/o\/r\/commits\/[0-9a-f]+\/check-runs$/,
      reply: () => ({ body: { total_count: 1, check_runs: [{ id: 1, name: "test", status: "in_progress", conclusion: null }] } }),
    };
    const t = await setup([inProgress, ...routes([])], 1);
    const server = await fakeTelegram();
    try {
      t.deps.telegram = telegramChannel(new TelegramClient("secret", 42, server.url));
      const { pr } = await prClaim(t, 3);
      const { s, deps } = t;
      let ticks = 0;
      const realTick = s.tick.bind(s);
      s.tick = async () => { ticks++; const info = await realTick(); if (ticks >= 3) s.stop("test"); return info; };
      const sleeps: { ms: number; ticks: number; active: number }[] = [];
      deps.sleep = async (ms) => { if (!sleeps.length) sleeps.push({ ms, ticks, active: s.active }); s.stop("test"); };
      await s.run();
      expect(sleeps).toEqual([{ ms: deps.cfg.poll_interval_s * 1000, ticks: 1, active: 0 }]);
      expect(t.gh.calls.filter((c) => c.url.startsWith(`/repos/o/r/commits/${pr.head_sha}/check-runs`))).toHaveLength(1);
      expect((await readClaim(t.paths, 3))?.state).toMatchObject({ stage: "verify", pr, pendingSince: deps.now().toISOString() });
      expect(t.started).toEqual([]);
    } finally { await server.close(); }
  }, 30_000);

  const gated = async (withRecord: boolean) => {
    let open: () => void = () => {};
    const gate = new Promise<void>((r) => { open = r; });
    const drive: Drive = async (_d, claim) => { if (claim.issue === 3) await gate; return claim; };
    const rs = routes([waiting()], {}, { 7: [comment(501, ME, "2026-10-12T09:00:00Z", "Use the file store.")] });
    const t = await setup(rs, 1, drive);
    const server = await fakeTelegram();
    t.deps.telegram = telegramChannel(new TelegramClient("secret", 42, server.url));
    const wakes: number[] = [];
    t.s.wake = () => { wakes.push(1); };
    await readyClaim(t, 3);
    await t.s.tick();
    await waitFor({ "drive 3 active": () => t.s.active === 1 });
    if (withRecord) await writePaused(t.paths, record({ phase: "resuming", answer: "Use the file store.", reply_comment_id: 501 }));
    await t.s.tick();
    await unlink(join(t.paths.claims, "3.json"));
    open();
    await settled(t.s);
    return { ...t, wakes, server };
  };

  it("AC-6: an answer waiting on a slot is woken by the drive that frees it", async () => {
    const t = await gated(true);
    try {
      expect(await listPaused(t.paths)).toEqual([expect.objectContaining({ phase: "resuming" })]);
      expect(t.wakes).toHaveLength(1);
      expect((await t.s.tick()).claimed).toEqual([7]);
    } finally { await t.server.close(); }
  }, 30_000);

  it("AC-6: with no answer waiting, the drive's end does not wake the loop", async () => {
    const t = await gated(false);
    try { expect(t.wakes).toHaveLength(0); } finally { await t.server.close(); }
  }, 30_000);
});
