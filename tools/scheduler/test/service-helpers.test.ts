import {CredentialStore} from '../src/credentials/store.ts';
import {startTelegram,telegramCheck} from '../src/service/telegram-start.ts';
import {TelegramClient} from '../src/telegram/client.ts';
import {loadConfig,defaultConfigPath} from '../src/config.ts';
import {fakeTelegram} from './helpers/fake-telegram.ts';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { fastForwardMain, fetchOrigin, schedulerChanged } from "../src/service/git.ts";
import { SleepInhibitor } from "../src/service/inhibit.ts";
import { systemdStopUnit, systemdUnitActive } from "../src/service/units.ts";
import { ServiceLog } from "../src/service/log.ts";
import { git, repoPair } from "./helpers/repo-pair.ts";

describe('Telegram startup and delivery check',()=>{
 it('fails closed for missing/unauthorized credentials and never logs the token',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'tg-start-'));const path=join(dir,'telegram.json');const cfg={...loadConfig(defaultConfigPath),telegram:{credentials_path:path,long_poll_timeout_s:50}};const logs:unknown[]=[];const store=new CredentialStore({dir:join(dir,'store')});
  expect(await startTelegram(cfg,store,r=>logs.push(r))).toBeNull();
  writeFileSync(path,JSON.stringify({bot_token:'PRIVATE-TOKEN',chat_id:42}));const server=await fakeTelegram();try{
   const started=await startTelegram(cfg,store,r=>logs.push(r),server.url);expect(started).not.toBeNull();expect(started!.client).toBeInstanceOf(TelegramClient);expect(server.requests).toEqual([]);
   expect(await telegramCheck(cfg,store,server.url)).toBe('bot @test_bot, chat 42');expect(server.sent[0].text).toBe('panelator: Telegram channel connected');
   expect(await startTelegram(cfg,store,r=>logs.push(r),server.url)).not.toBeNull();expect(JSON.stringify(logs)).not.toContain('PRIVATE-TOKEN');
   server.fail('sendMessage',500);await expect(telegramCheck(cfg,store,server.url)).rejects.toThrow('sendMessage');
  }finally{await server.close();}
 });
});

describe("fastForwardMain (AC-17)", () => {
  it("fast-forwards and reports changed paths", async () => {
    const pair = repoPair();
    const other = join(pair.root, "other");
    git(pair.root, "clone", "-q", pair.origin, other);
    mkdirSync(join(other, "tools", "scheduler", "src"), { recursive: true });
    writeFileSync(join(other, "tools", "scheduler", "src", "x.ts"), "export {};\n");
    git(other, "add", "-A");
    git(other, "commit", "-q", "-m", "change");
    git(other, "push", "-q", "origin", "main");
    expect(await fastForwardMain(pair.repo)).toEqual({ moved: false, changedPaths: [] });
    await fetchOrigin(pair.repo);
    const r = await fastForwardMain(pair.repo);
    expect(r).toEqual({ moved: true, changedPaths: ["tools/scheduler/src/x.ts"] });
    expect(schedulerChanged(r.changedPaths)).toBe(true);
    expect(schedulerChanged(["web/a.ts"])).toBe(false);
  });
  it("counts agents/ changes as scheduler changes, so stage and profile edits restart it (I6)", () => {
    expect(schedulerChanged(["agents/stages/review.yaml"])).toBe(true);
    expect(schedulerChanged(["agents/profiles/backend/profile.yaml"])).toBe(true);
    expect(schedulerChanged(["docs/agents/x.md", "specs/001-scheduler-core/spec.md"])).toBe(false);
  });
});

describe("fetchOrigin runs one fetch at a time (spec 163)", () => {
  /** A fetch the test settles by hand; `events` records each start and end per repository. */
  function controlled() {
    const events: string[] = [];
    const pending: { repo: string; resolve: () => void; reject: (e: Error) => void }[] = [];
    const run = (repo: string) => new Promise<void>((resolve, reject) => {
      const n = pending.length + 1;
      events.push(`start ${repo} ${n}`);
      pending.push({
        repo,
        resolve: () => { events.push(`end ${repo} ${n}`); resolve(); },
        reject: (e) => { events.push(`end ${repo} ${n}`); reject(e); },
      });
    });
    return { events, pending, run };
  }
  /** Lets every queued promise callback run. */
  const flush = () => new Promise<void>((r) => setImmediate(r));

  it("starts each fetch only after the previous one settled, in call order (AC-1)", async () => {
    const f = controlled();
    const done: number[] = [];
    const calls = [1, 2, 3].map((n) => fetchOrigin("/fake/ac1", f.run).then(() => { done.push(n); }));
    await flush();
    expect(f.events).toEqual(["start /fake/ac1 1"]);
    f.pending[0]!.resolve();
    await flush();
    expect(done).toEqual([1]);
    expect(f.events).toEqual(["start /fake/ac1 1", "end /fake/ac1 1", "start /fake/ac1 2"]);
    f.pending[1]!.resolve();
    await flush();
    expect(done).toEqual([1, 2]);
    expect(f.events.slice(3)).toEqual(["end /fake/ac1 2", "start /fake/ac1 3"]);
    f.pending[2]!.resolve();
    await Promise.all(calls);
    expect(done).toEqual([1, 2, 3]);
  });

  it.each(["resolve", "reject"] as const)("fails only the call whose fetch failed; the next one can %s (AC-2)", async (second) => {
    const f = controlled();
    const repo = `/fake/ac2-${second}`;
    const firstError = new Error("first fetch failed");
    const secondError = new Error("second fetch failed");
    const a = expect(fetchOrigin(repo, f.run)).rejects.toBe(firstError);
    const b = fetchOrigin(repo, f.run);
    const bOutcome = second === "resolve" ? expect(b).resolves.toBeUndefined() : expect(b).rejects.toBe(secondError);
    await flush();
    expect(f.pending).toHaveLength(1);
    f.pending[0]!.reject(firstError);
    await a;
    await flush();
    expect(f.events).toEqual([`start ${repo} 1`, `end ${repo} 1`, `start ${repo} 2`]);
    if (second === "resolve") f.pending[1]!.resolve();
    else f.pending[1]!.reject(secondError);
    await bOutcome;
  });

  it("does not make one repository wait for another (AC-3)", async () => {
    const f = controlled();
    const a = fetchOrigin("/fake/ac3-a", f.run);
    const b = fetchOrigin("/fake/ac3-b", f.run);
    await flush();
    expect(f.events).toEqual(["start /fake/ac3-a 1", "start /fake/ac3-b 2"]);
    f.pending[1]!.resolve();
    await b;
    f.pending[0]!.resolve();
    await a;
  });

  it("lets concurrent real fetches all succeed (AC-4)", async () => {
    const pair = repoPair();
    const other = join(pair.root, "other");
    git(pair.root, "clone", "-q", pair.origin, other);
    writeFileSync(join(other, "new.txt"), "new\n");
    git(other, "add", "-A");
    git(other, "commit", "-q", "-m", "change");
    git(other, "push", "-q", "origin", "main");
    const head = git(pair.origin, "rev-parse", "main").trim();
    expect(git(pair.repo, "rev-parse", "refs/remotes/origin/main").trim()).not.toBe(head);
    await Promise.all(Array.from({ length: 8 }, () => fetchOrigin(pair.repo)));
    expect(git(pair.repo, "rev-parse", "refs/remotes/origin/main").trim()).toBe(head);
  });
});

describe("stage scope units (I2)", () => {
  it("asks systemctl --user is-active and treats a non-zero exit as inactive", async () => {
    const calls: string[][] = [];
    const ok = async (cmd: string, args: string[]) => { calls.push([cmd, ...args]); return {}; };
    const fail = async (cmd: string, args: string[]) => { calls.push([cmd, ...args]); throw new Error("inactive"); };
    expect(await systemdUnitActive("panelator-stage-r1", { enabled: true, exec: ok })).toBe(true);
    expect(await systemdUnitActive("panelator-stage-r1", { enabled: true, exec: fail })).toBe(false);
    expect(calls[0]).toEqual(["systemctl", "--user", "is-active", "panelator-stage-r1"]);
  });
  it("stops a unit and swallows errors", async () => {
    const calls: string[][] = [];
    await systemdStopUnit("panelator-stage-r1", { enabled: true, exec: async (cmd, args) => { calls.push([cmd, ...args]); throw new Error("not loaded"); } });
    expect(calls).toEqual([["systemctl", "--user", "stop", "panelator-stage-r1"]]);
  });
  it("does nothing when scopes are disabled", async () => {
    const exec = async () => { throw new Error("must not run"); };
    expect(await systemdUnitActive("u", { enabled: false, exec })).toBe(false);
    await systemdStopUnit("u", { enabled: false, exec });
  });
});

describe("SleepInhibitor (AC-30)", () => {
  it("spawns one inhibitor while held and kills it on release", () => {
    const spawned: string[][] = [];
    let killed = 0;
    const fakeSpawn = ((cmd: string, args: string[]) => { spawned.push([cmd, ...args]); return { kill: () => { killed++; return true; }, unref() {}, on() {} }; }) as never;
    const i = new SleepInhibitor({ enabled: true, spawn: fakeSpawn });
    i.acquire();
    i.acquire();
    expect(spawned).toHaveLength(1);
    expect(spawned[0]).toEqual(["systemd-inhibit", "--what=sleep:idle", "--who=panelator-scheduler", "--why=stage in flight", "--mode=block", "sleep", "infinity"]);
    expect(i.held).toBe(true);
    i.release();
    expect(killed).toBe(1);
    expect(i.held).toBe(false);
  });
  it("drops the hold on a spawn error (missing binary) and spawns again on the next acquire", () => {
    let spawns = 0;
    const handlers: Record<string, (arg: unknown) => void> = {};
    const fakeSpawn = (() => { spawns++; return { kill: () => true, unref() {}, on(ev: string, fn: (arg: unknown) => void) { handlers[ev] = fn; } }; }) as never;
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const i = new SleepInhibitor({ enabled: true, spawn: fakeSpawn });
      i.acquire();
      expect(i.held).toBe(true);
      handlers.error!(new Error("ENOENT"));
      expect(i.held).toBe(false);
      expect(errSpy).toHaveBeenCalledWith("sleep inhibitor unavailable: ENOENT");
      i.acquire();
      expect(spawns).toBe(2);
    } finally {
      errSpy.mockRestore();
    }
  });
  it("logs one inhibit-unavailable record however often systemd-inhibit is missing or exits at once, and never throws", () => {
    const handlers: Record<string, (...a: unknown[]) => void>[] = [];
    let throwNext = false;
    const fakeSpawn = (() => {
      if (throwNext) throw new Error("EACCES");
      const h: Record<string, (...a: unknown[]) => void> = {};
      handlers.push(h);
      return { kill: () => true, unref() {}, on(ev: string, fn: (...a: unknown[]) => void) { h[ev] = fn; } };
    }) as never;
    const logged: Record<string, unknown>[] = [];
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const i = new SleepInhibitor({ enabled: true, spawn: fakeSpawn, log: (r) => logged.push(r) });
      i.acquire("issue 3");
      handlers[0]!.error!(new Error("spawn systemd-inhibit ENOENT"));
      i.acquire("issue 4");
      handlers[1]!.exit!(1, null);
      throwNext = true;
      expect(() => i.acquire("issue 5")).not.toThrow();
      expect(i.held).toBe(false);
      i.release();
      // Neither child ever spawned, so no lock was taken and none is logged as acquired.
      expect(logged).toEqual([{ kind: "inhibit-unavailable", error: "spawn systemd-inhibit ENOENT" }]);
    } finally {
      errSpy.mockRestore();
    }
  });
  it("logs no inhibit-acquired for a real spawn of a missing binary, whose ENOENT arrives on a later turn", async () => {
    const logged: Record<string, unknown>[] = [];
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const i = new SleepInhibitor({ enabled: true, bin: "/nonexistent/systemd-inhibit", log: (r) => logged.push(r) });
      i.acquire("issue 6");
      await new Promise((r) => setTimeout(r, 200));
      expect(i.held).toBe(false);
      expect(logged.map((r) => r.kind)).toEqual(["inhibit-unavailable"]);
    } finally {
      errSpy.mockRestore();
    }
  });
  it("logs one record per transition and ignores the exit its own kill causes", () => {
    const handlers: Record<string, (...a: unknown[]) => void> = {};
    const fakeSpawn = (() => ({ kill: () => { handlers.exit!(null, "SIGTERM"); return true; }, unref() {}, on(ev: string, fn: (...a: unknown[]) => void) { handlers[ev] = fn; if (ev === "spawn") fn(); } })) as never;
    const logged: Record<string, unknown>[] = [];
    const i = new SleepInhibitor({ enabled: true, spawn: fakeSpawn, log: (r) => logged.push(r) });
    i.acquire("standing infra-health");
    i.acquire("issue 3");
    i.release();
    i.release();
    expect(logged).toEqual([{ kind: "inhibit-acquired", why: "standing infra-health" }, { kind: "inhibit-released" }]);
  });
  it("does nothing when disabled", () => {
    const i = new SleepInhibitor({ enabled: false, spawn: (() => { throw new Error("no"); }) as never });
    i.acquire();
    expect(i.held).toBe(false);
  });
});

describe("ServiceLog (AC-31)", () => {
  it("writes tick and stopped trailers as JSONL", () => {
    const p = join(mkdtempSync(join(tmpdir(), "log-")), "service.jsonl");
    const log = new ServiceLog(p);
    log.tick({ claimed: [7], eligible: 2 });
    log.stopped("SIGTERM");
    const lines = readFileSync(p, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(lines[0]).toMatchObject({ kind: "tick", claimed: [7], eligible: 2, at: expect.any(String) });
    expect(lines[1]).toMatchObject({ kind: "stopped", reason: "SIGTERM" });
  });
});
