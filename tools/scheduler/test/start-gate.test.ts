import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { notifierChain } from "../src/notify/chain.ts";
import { HostMonitor, readHostState, writeHostState, type Paused } from "../src/service/host.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";
import { startFailureExit, unhandledRejectionHandler, waitForGithub, waitForStateSpace, withSendDeadline } from "../src/service/start-gate.ts";
import type { FreeSpace } from "../src/runner/host-space.ts";

const MIB = 2 ** 20;
const full: FreeSpace = { bytes: 10 * MIB, inodes: 500 };
const room: FreeSpace = { bytes: 20 * 2 ** 30, inodes: 1e6 };

function gate(reads: (FreeSpace | Error)[], opts: { send?: (t: string) => Promise<void>; signal?: AbortSignal } = {}) {
  const clock = { t: Date.parse("2026-11-22T23:00:00Z") };
  const sleeps: number[] = [];
  const err: string[] = [];
  const reads_ = [...reads];
  const run = () => waitForStateSpace({
    root: "/state", now: () => clock.t, stderr: (l) => err.push(l), send: opts.send, signal: opts.signal,
    freeSpace: async () => { const r = reads_.shift() ?? room; if (r instanceof Error) throw r; return r; },
    sleep: async (ms, signal) => { if (signal?.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" }); sleeps.push(ms / 1000); clock.t += ms; },
  });
  return { run, sleeps, err };
}

describe("waitForStateSpace (spec 114 AC-6)", () => {
  it("returns null at once, writing and sending nothing, when there is room", async () => {
    const sent: string[] = [];
    const g = gate([room], { send: async (t) => { sent.push(t); } });
    expect(await g.run()).toBeNull();
    expect(sent).toEqual([]);
    expect(g.err).toEqual([]);
    expect(g.sleeps).toEqual([]);
  });

  it("full for three reads then room: one stderr line, one message, the returned record, backed-off reads", async () => {
    const sent: string[] = [];
    const g = gate([full, full, full, room], { send: async (t) => { sent.push(t); } });
    const r = await g.run();
    expect(g.err).toEqual(["panelator-scheduler: state volume full, waiting to start: /state has 10 MiB free and 500 free inodes"]);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("cannot start");
    expect(sent[0]).toContain("/state");
    expect(sent[0]).toContain("10 MiB");
    expect(sent[0]).toContain("starts by itself");
    expect(g.sleeps).toEqual([60, 120, 240]);
    expect(r).toEqual({ since: "2026-11-22T23:00:00.000Z", waited_ms: 420_000, free_bytes: 10 * MIB, free_inodes: 500 });
  });

  it("a send that fails twice then succeeds delivers one message and never writes the token", async () => {
    let calls = 0;
    const sent: string[] = [];
    const g = gate([full, full, full, full, room], { send: async (t) => { if (++calls <= 2) throw new Error("Telegram sendMessage failed"); sent.push(t); } });
    await g.run();
    expect(sent).toHaveLength(1);
    expect(calls).toBe(3);
    expect(g.err.filter((l) => l.includes("not sent"))).toHaveLength(2);
    expect(g.err.join("\n")).not.toMatch(/bot\d|token/i);
  });

  it("returns null when the read throws, and counts a failing re-read as room", async () => {
    expect(await gate([new Error("statfs")]).run()).toBeNull();
    const g = gate([full, new Error("statfs")]);
    expect(await g.run()).toMatchObject({ free_bytes: 10 * MIB });
  });

  it("keeps waiting while the volume is above the write floor but under the launch floors", async () => {
    const g = gate([full, { bytes: 100 * MIB, inodes: 1e6 }, room]);
    await g.run();
    expect(g.sleeps).toEqual([60, 120]);
  });

  it("the stop signal ends the wait", async () => {
    const ac = new AbortController();
    ac.abort();
    await expect(gate([full], { signal: ac.signal }).run()).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("start failure helpers (spec 114 AC-7)", () => {
  const enospc = Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
  it("maps a space failure to exit 75 and its line, anything else to null", () => {
    expect(startFailureExit(enospc)).toEqual({ code: 75, line: "panelator-scheduler: state volume full during start: ENOSPC: no space left on device, write" });
    expect(startFailureExit(new Error("boom"))).toBeNull();
  });
  it("the unhandledRejection handler logs a space failure and rethrows any other reason", () => {
    const log: Record<string, unknown>[] = [];
    const h = unhandledRejectionHandler((r) => log.push(r));
    h(enospc);
    expect(log).toEqual([{ kind: "error", error: "unhandled: ENOSPC: no space left on device, write" }]);
    expect(() => h(new Error("boom"))).toThrow("boom");
  });
});

describe("waitForGithub (spec 351)", () => {
  const T0 = Date.parse("2026-12-08T08:00:00Z");
  const SECRET = "ghs_SENTINELSECRET";
  let root: string;
  beforeEach(async () => { root = mkdtempSync(join(tmpdir(), "gh-gate-")); await ensureStateDirs(statePaths(root)); });
  afterEach(() => { rmSync(root, { recursive: true, force: true }); });

  const dns = () => Object.assign(new Error(`getaddrinfo EAI_AGAIN ${SECRET}`), { status: 500, cause: Object.assign(new Error("getaddrinfo EAI_AGAIN"), { code: "EAI_AGAIN" }) });
  const http = (status: number) => Object.assign(new Error(`getaddrinfo EAI_AGAIN ${SECRET}`), { status });

  interface Opts {
    /** The host probe's answer at a moment, ms after the start. */
    host?: (at: number) => string | null;
    harness?: (at: number) => string | null;
    token?: (n: number) => Error | null;
    botLogin?: (n: number) => Error | null;
    send?: (at: number) => boolean;
    telegram?: boolean;
    /** Telegram takes the request and does not answer it while this holds. */
    hangs?: (at: number) => boolean;
    signal?: AbortSignal;
    onSleep?: (at: number) => void;
  }

  const world = (opts: Opts = {}) => {
    const paths = statePaths(root);
    const clock = { t: T0 };
    const at = () => clock.t - T0;
    const log: Record<string, unknown>[] = [];
    const events: unknown[] = [];
    const sent: { at: number; text: string }[] = [];
    const probes: number[] = [];
    const harnessRuns: number[] = [];
    const calls: { op: string; at: number }[] = [];
    const sleeps: number[] = [];
    const now = () => new Date(clock.t);
    const raw = { sendReply: async (text: string) => { if (opts.hangs?.(at())) await new Promise(() => {}); if (opts.send && !opts.send(at())) throw new Error("connection failed"); sent.push({ at: at(), text }); return sent.length; } };
    const channel = withSendDeadline(raw, 5);
    const notifier = notifierChain({ paths, telegram: () => (opts.telegram === false ? null : channel as never), now, log: (r) => log.push(r), hours: 24, repeatHours: 24 });
    const monitor = new HostMonitor({
      paths, now, write: (r) => log.push(r), notifier,
      emitEvent: async (e, p) => { events.push([e, p]); },
      probe: async () => { probes.push(at() / 1000); return opts.host?.(at()) ?? null; },
      probeHarness: async () => { harnessRuns.push(at()); return opts.harness?.(at()) ?? null; },
    });
    const count = (op: string) => calls.filter((c) => c.op === op).length;
    const op = (name: string, fail?: (n: number) => Error | null) => async () => {
      calls.push({ op: name, at: at() });
      const e = fail?.(count(name));
      if (e) throw e;
      return `${name}-${count(name)}`;
    };
    const run = () => waitForGithub({
      monitor, notifier, write: (r) => log.push(r), now: () => clock.t, signal: opts.signal,
      token: op("token", opts.token), botLogin: op("bot-login", opts.botLogin),
      sleep: async (ms) => { expect(ms).toBeGreaterThan(0); sleeps.push(ms / 1000); clock.t += ms; opts.onSleep?.(at()); },
    });
    const kinds = (kind: string) => log.filter((r) => r.kind === kind);
    const findings = () => { try { return readFileSync(paths.findingsQueue, "utf8").split("\n").filter(Boolean); } catch { return []; } };
    return { paths, run, monitor, log, kinds, events, sent, probes, harnessRuns, calls, sleeps, findings };
  };
  const pause = (over: Partial<Paused> = {}): Paused => ({ since: new Date(T0 - 3600_000).toISOString(), cause: "EAI_AGAIN", probes: 3, next_probe_at: new Date(T0 + 60_000).toISOString(), notified: false, ...over });
  const seed = (p: Paused) => writeHostState(statePaths(root), { paused: p, last_seen_at: null, downtime: [] });
  const downFor = (ms: number, cause = "EAI_AGAIN") => (at: number) => (at < ms ? cause : null);

  it("a healthy host probes once, then mints the token and looks up the bot in order", async () => {
    const w = world();
    expect(await w.run()).toEqual({ token: "token-1", botLogin: "bot-login-1" });
    expect(w.probes).toEqual([0]);
    expect(w.calls.map((c) => c.op)).toEqual(["token", "bot-login"]);
    expect(w.log).toEqual([]);
  });

  it("a DNS failure at preflight waits with backoff and attempts nothing until the probe passes", async () => {
    const w = world({ host: downFor(400_000) });
    await w.run();
    expect(w.sleeps).toEqual([60, 120, 240]);
    expect(w.probes).toEqual([0, 60, 180, 420]);
    expect(w.calls).toEqual([{ op: "token", at: 420_000 }, { op: "bot-login", at: 420_000 }]);
    expect(w.kinds("host-paused")).toHaveLength(1);
    expect(w.kinds("start-waiting")).toEqual([1, 2, 3].map((probes) => expect.objectContaining({ operation: "host-probe", cause: "EAI_AGAIN", probes, since: new Date(T0).toISOString() })));
    expect((await readHostState(w.paths)).downtime).toEqual([{ from: new Date(T0).toISOString(), to: new Date(T0 + 420_000).toISOString(), reason: "host" }]);
    expect(w.kinds("host-resumed")).toHaveLength(1);
  });

  it.each(["token", "bot-login"] as const)("a DNS failure at %s with a failing re-probe pauses, then mints a fresh token", async (operation) => {
    let down = false;
    const fail = (n: number) => { if (n > 1) return null; down = true; return dns(); };
    const w = world({ [operation === "token" ? "token" : "botLogin"]: fail, host: (at) => (down && at < 3 * 3600_000 ? "EAI_AGAIN" : null) });
    const r = await w.run();
    expect(r.token).toBe(`token-${w.calls.filter((c) => c.op === "token").length}`);
    expect(w.calls.filter((c) => c.op === "token")).toHaveLength(2);
    expect(w.calls.at(-2)!.at).toBeGreaterThanOrEqual(3 * 3600_000);
    expect(w.kinds("start-waiting")[0]).toMatchObject({ operation });
    expect(w.kinds("start-failed")).toEqual([]);
    expect(JSON.stringify([w.log, w.sent, w.findings()])).not.toContain(SECRET);
  });

  it("a timeout is treated the same, and a repeated failure after recovery pauses again", async () => {
    let probeFails = false;
    const w = world({
      token: (n) => { if (n > 2) return null; probeFails = true; return Object.assign(new Error("slow"), { name: "TimeoutError" }); },
      host: () => { const r = probeFails ? "TimeoutError" : null; probeFails = false; return r; },
    });
    await w.run();
    expect(w.kinds("host-paused")).toHaveLength(2);
    expect(w.calls.filter((c) => c.op === "token")).toHaveLength(3);
  });

  it.each(["token", "bot-login"] as const)("a transient failure of %s with a passing probe is a start failure", async (operation) => {
    const w = world({ [operation === "token" ? "token" : "botLogin"]: () => dns() });
    await expect(w.run()).rejects.toThrow(SECRET);
    expect(w.kinds("start-failed")).toEqual([{ kind: "start-failed", operation, cause: "EAI_AGAIN" }]);
    expect(w.probes).toHaveLength(2);
    expect(w.kinds("host-paused")).toEqual([]);
    expect(JSON.stringify(w.log)).not.toContain(SECRET);
  });

  it.each([401, 403, 404, 429])("HTTP %s is never retried or probed again, whatever its message says", async (status) => {
    const w = world({ token: () => http(status), host: (at) => (at ? "EAI_AGAIN" : null) });
    await expect(w.run()).rejects.toMatchObject({ status });
    expect(w.kinds("start-failed")).toEqual([{ kind: "start-failed", operation: "token", cause: `HTTP ${status}` }]);
    expect([w.probes.length, w.calls.length, w.sleeps.length]).toEqual([1, 1, 0]);
    expect(JSON.stringify(w.log)).not.toContain(SECRET);
  });

  it("another error is `bootstrap-error`", async () => {
    const w = world({ botLogin: () => new Error(SECRET) });
    await expect(w.run()).rejects.toThrow();
    expect(w.kinds("start-failed")).toEqual([{ kind: "start-failed", operation: "bot-login", cause: "bootstrap-error" }]);
  });

  it("ENOSPC keeps its own failure: no start record and no pause", async () => {
    const enospc = Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
    const w = world({ token: () => enospc });
    await expect(w.run()).rejects.toBe(enospc);
    expect(startFailureExit(enospc)?.code).toBe(75);
    expect(w.log).toEqual([]);
  });

  it("an arbitrary probe message is not recorded", async () => {
    const w = world({ host: downFor(60_000, `boom ${SECRET}`) });
    await w.run();
    expect(JSON.stringify(w.log)).not.toContain(SECRET);
    expect(w.kinds("start-waiting")[0]).toMatchObject({ cause: "host-error" });
  });

  it("a restored pause is served first, keeping its fields, with no probe before it is due", async () => {
    await seed(pause());
    const w = world();
    await w.run();
    expect(w.probes).toEqual([60]);
    expect(w.kinds("start-waiting")).toEqual([{ kind: "start-waiting", operation: "host-probe", since: pause().since, cause: "EAI_AGAIN", probes: 3, next_probe_at: pause().next_probe_at }]);
    expect(w.kinds("host-paused")).toEqual([]);
    expect(w.kinds("host-resumed")).toHaveLength(1);
  });

  it("a restored disk pause notifies at once", async () => {
    await seed(pause({ cause: "ENOSPC", since: new Date(T0).toISOString() }));
    const w = world();
    await w.run();
    expect(w.sent.map((s) => s.at)).toEqual([0]);
    expect(w.events).toMatchObject([["infra_alarm", { kind: "disk_full" }]]);
  });

  it("a restored harness pause ends only when the harness can authenticate", async () => {
    await seed(pause({ cause: "HARNESS_AUTH", next_probe_at: new Date(T0).toISOString() }));
    const w = world({ harness: (at) => (at < 100_000 ? "HARNESS_AUTH" : null) });
    await w.run();
    expect(w.harnessRuns.length).toBeGreaterThan(1);
    expect(w.calls[0].at).toBeGreaterThanOrEqual(100_000);
    expect(w.events).toMatchObject([["infra_alarm", { kind: "harness_auth" }]]);
  });

  describe("the two-hour alarm (AC-3)", () => {
    const HOUR = 3600_000;

    it("wakes for the deadline without probing early, raises all parts once and before any bootstrap", async () => {
      const w = world({ host: downFor(4 * HOUR) });
      await w.run();
      expect(w.sent.map((s) => s.at)).toEqual([2 * HOUR]);
      expect(w.sent[0].text).toContain("startup resumes automatically");
      expect(w.probes).not.toContain(2 * 3600);
      expect(w.probes.slice(0, 7)).toEqual([0, 60, 180, 420, 900, 1860, 3660]);
      expect(w.sleeps.filter((s) => s === 1800).length).toBeGreaterThan(2);
      expect(w.calls[0].at).toBeGreaterThanOrEqual(4 * HOUR);
      expect(w.kinds("host-paused-notice")).toHaveLength(1);
      expect(w.findings()).toHaveLength(1);
      expect(JSON.parse(w.findings()[0]).finding.stops_pipeline).toBe(true);
      expect(w.events).toEqual([["infra_alarm", expect.objectContaining({ kind: "host_outage" })]]);
    });

    it("an overdue alarm is raised at entry, saved, and not repeated by the next process", async () => {
      await seed(pause({ since: new Date(T0 - 3 * HOUR).toISOString() }));
      const ac = new AbortController();
      const first = world({ host: () => "EAI_AGAIN", signal: ac.signal, onSleep: () => ac.abort() });
      await expect(first.run()).rejects.toMatchObject({ name: "AbortError" });
      expect(first.sent.map((s) => s.at)).toEqual([0]);
      expect((await readHostState(first.paths)).paused?.notified).toBe(true);
      const second = world();
      await second.run();
      expect(second.sent).toEqual([]);
      expect(second.events).toEqual([]);
      expect(second.findings()).toHaveLength(1);
    });

    it.each([["a failed send", { send: (at: number) => at > 2 * HOUR }], ["a missing channel", { telegram: false }]])("%s queues the notice and the finding and alarm are still written", async (_n, extra) => {
      const w = world({ host: downFor(4 * HOUR), ...extra });
      await w.run();
      expect(w.findings()).toHaveLength(1);
      expect(w.events).toHaveLength(1);
      if ("send" in extra) {
        expect(w.sent).toHaveLength(1);
        expect(w.sent[0].at).toBeGreaterThan(2 * HOUR);
        expect(w.sent[0].at).toBeLessThan(4 * HOUR);
      } else expect(readFileSync(w.paths.telegramOutbox, "utf8")).toContain("startup resumes");
    });

    it.each([["an earlier queued notice (flush)", true], ["an empty outbox (the notice itself)", false]])("a send Telegram never answers, with %s, does not hold up the alarm or the probes", async (_n, earlier) => {
      await seed(pause({ since: new Date(T0 - 3 * HOUR).toISOString() }));
      if (earlier) writeFileSync(statePaths(root).telegramOutbox, JSON.stringify([{ identity: "7:chain_error:x", issue: 7, gate: "chain_error", label: "x", text: "earlier notice", queued_at: new Date(T0 - HOUR).toISOString(), repeats: 1 }]));
      let saved: boolean | undefined;
      const w = world({ host: downFor(HOUR / 4), hangs: (at) => at < HOUR / 8, onSleep: () => { saved ??= JSON.parse(readFileSync(statePaths(root).host, "utf8")).paused?.notified === true; } });
      await w.run();
      expect(saved).toBe(true);
      expect(w.findings()).toHaveLength(1);
      expect(w.events).toHaveLength(1);
      expect(w.kinds("host-paused-notice")).toHaveLength(1);
      expect(w.probes.length).toBeGreaterThan(1);
      expect(w.calls.map((c) => c.op)).toEqual(["token", "bot-login"]);
      // The outbox kept what was not answered and sent it, oldest first, once Telegram answered.
      const texts = w.sent.map((s) => s.text);
      expect(texts).toHaveLength(earlier ? 2 : 1);
      if (earlier) expect(texts[0]).toContain("earlier notice");
      expect(texts.at(-1)).toContain("startup resumes automatically");
    });

    it("a finding that cannot be written for lack of space is tried again at the next wakeup", async () => {
      await seed(pause({ since: new Date(T0 - 3 * HOUR).toISOString() }));
      let fail = true;
      const w = world();
      const real = w.monitor.noticeIfDue.bind(w.monitor);
      const { installEnospc } = await import("./helpers/enospc-fs.mjs");
      const sw = installEnospc(w.paths.findingsQueue);
      w.monitor.noticeIfDue = async (o) => { sw.on = fail; fail = false; await real(o); };
      await w.run();
      sw.restore();
      expect(w.findings()).toHaveLength(1);
      expect(w.sent).toHaveLength(1);
    });
  });

  describe("cancellation (AC-2)", () => {
    it("during the backoff: rejects, keeps the pause and writes no interval", async () => {
      const ac = new AbortController();
      const w = world({ host: () => "EAI_AGAIN", signal: ac.signal, onSleep: () => ac.abort() });
      await expect(w.run()).rejects.toMatchObject({ name: "AbortError" });
      const s = await readHostState(w.paths);
      expect(s.paused).toMatchObject({ probes: 1 });
      expect(s.downtime).toEqual([]);
      expect(w.calls).toEqual([]);
    });

    it("during an outstanding bootstrap request", async () => {
      const ac = new AbortController();
      const paths = statePaths(root);
      const monitor = new HostMonitor({ paths, now: () => new Date(T0), write: () => {}, notifier: { notify: async () => {} }, probe: async () => null });
      const records: unknown[] = [];
      const run = waitForGithub({ monitor, notifier: {}, write: (r) => records.push(r), signal: ac.signal, token: () => new Promise<string>(() => {}), botLogin: async () => "b" });
      setTimeout(() => ac.abort(), 10);
      await expect(run).rejects.toMatchObject({ name: "AbortError" });
      expect(records).toEqual([]);
    });
  });
});
