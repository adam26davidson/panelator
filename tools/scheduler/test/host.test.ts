import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { downtimeBetween, DOWNTIME_KEEP_MS, HostMonitor, PROBE_HOSTS, PROBE_TIMEOUT_MS, logStart, probeHost, readHostState, recordDowntime, recordStart, writeHostState } from "../src/service/host.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";
import { installEnospc } from "./helpers/enospc-fs.mjs";

const GIB = 2 ** 30;
let root: string;
beforeEach(async () => { root = mkdtempSync(join(tmpdir(), "host-")); await ensureStateDirs(statePaths(root)); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });
const ok = async () => ({ bytes: 20 * GIB, inodes: 1e6 });

describe("probeHost (spec 100 AC-1)", () => {
  it("passes when space is fine and both hosts answer, with HEAD, manual redirect and a timeout signal", async () => {
    const fetch = vi.fn(async (_u: string, _i?: RequestInit) => new Response(null, { status: 200 }));
    expect(await probeHost({ paths: statePaths(root), fetch: fetch as never, freeSpace: ok })).toBeNull();
    expect(fetch.mock.calls.map((c) => c[0])).toEqual(PROBE_HOSTS.map((h) => `https://${h}/`));
    const init = fetch.mock.calls[0][1]!;
    expect(init.method).toBe("HEAD");
    expect(init.redirect).toBe("manual");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(PROBE_TIMEOUT_MS).toBe(10_000);
  });
  it("fails with ENOSPC and makes no request when space is low", async () => {
    const fetch = vi.fn();
    expect(await probeHost({ paths: statePaths(root), fetch: fetch as never, freeSpace: async () => ({ bytes: 100 * 2 ** 20, inodes: 1e6 }) })).toBe("ENOSPC");
    expect(fetch).not.toHaveBeenCalled();
  });
  it("passes when the space cannot be read", async () => {
    const log: unknown[] = [];
    const fetch = async () => new Response(null, { status: 200 });
    expect(await probeHost({ paths: statePaths(root), fetch: fetch as never, freeSpace: async () => { throw new Error("nope"); }, log: (r) => log.push(r) })).toBeNull();
    expect(log.length).toBeGreaterThan(0);
  });
  it("fails with the transient cause of the first host that throws", async () => {
    const fetch = vi.fn(async () => { throw Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("getaddrinfo"), { code: "EAI_AGAIN" }) }); });
    expect(await probeHost({ paths: statePaths(root), fetch: fetch as never, freeSpace: ok })).toBe("EAI_AGAIN");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("treats a 403 and a 500 as reached", async () => {
    for (const status of [403, 500]) {
      const fetch = async () => new Response(null, { status });
      expect(await probeHost({ paths: statePaths(root), fetch: fetch as never, freeSpace: ok })).toBeNull();
    }
  });
  it("fails on a TimeoutError", async () => {
    const fetch = async () => { throw Object.assign(new Error("timed out"), { name: "TimeoutError" }); };
    expect(await probeHost({ paths: statePaths(root), fetch: fetch as never, freeSpace: ok })).toBe("TimeoutError");
  });
});

const iv = (from: string, to: string, reason: "host" | "sleep" | "stopped" = "host") => ({ from, to, reason });
describe("downtimeBetween (AC-6)", () => {
  const t = (h: number) => new Date(Date.UTC(2026, 10, 1, h)).toISOString();
  it("sums disjoint intervals", () => expect(downtimeBetween([iv(t(1), t(2)), iv(t(3), t(5))], t(0), t(10))).toBe(3 * 3600_000));
  it("counts overlapping and nested intervals once", () => expect(downtimeBetween([iv(t(1), t(4)), iv(t(2), t(5)), iv(t(2), t(3))], t(0), t(10))).toBe(4 * 3600_000));
  it("clips to the window", () => expect(downtimeBetween([iv(t(0), t(6))], t(2), t(4))).toBe(2 * 3600_000));
  it("is zero for no overlap or an empty window", () => {
    expect(downtimeBetween([iv(t(1), t(2))], t(3), t(4))).toBe(0);
    expect(downtimeBetween([iv(t(1), t(2))], t(4), t(3))).toBe(0);
  });
});

describe("host state file", () => {
  it("round-trips, reads a missing file as empty and rejects an invalid one", async () => {
    const paths = statePaths(root);
    expect(await readHostState(paths)).toEqual({ paused: null, last_seen_at: null, downtime: [] });
    const s = { paused: { since: "2026-11-01T00:00:00Z", cause: "EAI_AGAIN", probes: 2, next_probe_at: "2026-11-01T00:05:00Z", notified: false }, last_seen_at: "2026-11-01T00:01:00Z", downtime: [iv("2026-10-01T00:00:00Z", "2026-10-01T01:00:00Z", "sleep")] };
    await writeHostState(paths, s);
    expect(await readHostState(paths)).toEqual(s);
    writeFileSync(paths.host, JSON.stringify({ nope: 1 }));
    await expect(readHostState(paths)).rejects.toThrow(/invalid host state/);
  });
  it("recordDowntime appends and drops entries older than 90 days", async () => {
    const paths = statePaths(root);
    const now = Date.parse("2026-11-21T00:00:00Z");
    const old = iv(new Date(now - DOWNTIME_KEEP_MS - 7200_000).toISOString(), new Date(now - DOWNTIME_KEEP_MS - 3600_000).toISOString());
    await writeHostState(paths, { paused: null, last_seen_at: null, downtime: [old] });
    const fresh = iv("2026-11-20T00:00:00Z", "2026-11-20T01:00:00Z", "stopped");
    await recordDowntime(paths, fresh, now);
    expect((await readHostState(paths)).downtime).toEqual([fresh]);
  });
});

describe("HostMonitor", () => {
  const make = (probe: () => Promise<string | null>, clock = { t: Date.parse("2026-11-01T00:00:00Z") }) => {
    const log: Record<string, unknown>[] = [];
    const notes: unknown[] = [];
    const events: unknown[] = [];
    const m = new HostMonitor({ paths: statePaths(root), now: () => new Date(clock.t), write: (r) => log.push(r), notifier: { notify: async (n) => { notes.push(n); } }, emitEvent: async (e, p) => { events.push([e, p]); }, probe });
    return { m, log, notes, events, clock };
  };
  it("keeps the first moment a restart became pending, and the next process records it as restart downtime and clears it (spec 104 AC-1, AC-2)", async () => {
    const clock = { t: Date.parse("2026-11-01T00:00:00Z") };
    const { m } = make(async () => null, clock);
    await m.beginTick();
    await m.markRestartPending();
    clock.t += 600_000;
    await m.markRestartPending();
    expect((await readHostState(statePaths(root))).restart_pending_since).toBe("2026-11-01T00:00:00.000Z");
    clock.t += 3600_000;
    const next = make(async () => null, clock);
    await next.m.beginTick();
    await next.m.startupGap(60);
    const s = await readHostState(statePaths(root));
    expect(s.restart_pending_since).toBeUndefined();
    expect(s.downtime).toEqual([{ from: "2026-11-01T00:00:00.000Z", to: "2026-11-01T01:10:00.000Z", reason: "restart" }]);
    expect(next.log).toEqual([{ kind: "downtime", from: "2026-11-01T00:00:00.000Z", to: "2026-11-01T01:10:00.000Z", ms: 4200_000, reason: "restart" }]);
    expect(next.m.downtimeMs("2026-10-31T23:00:00Z", "2026-11-01T02:00:00Z")).toBe(4200_000);
  });
  it("records no restart interval when none was pending", async () => {
    const { m, log } = make(async () => null);
    await m.beginTick();
    await m.startupGap(60);
    expect(log).toEqual([]);
    expect((await readHostState(statePaths(root))).downtime).toEqual([]);
  });
  it("probes at most once per tick", async () => {
    const probe = vi.fn(async () => null);
    const { m } = make(probe);
    await m.beginTick();
    expect(await m.onTransient("EAI_AGAIN", "e")).toBe(false);
    expect(await m.onTransient("EAI_AGAIN", "e")).toBe(false);
    expect(probe).toHaveBeenCalledTimes(1);
    await m.beginTick();
    await m.onTransient("EAI_AGAIN", "e");
    expect(probe).toHaveBeenCalledTimes(2);
  });
  it("pauses, backs off 60, 120, ... 1800 and resumes with a host interval", async () => {
    let cause: string | null = "EAI_AGAIN";
    const { m, log, clock } = make(async () => cause);
    await m.beginTick();
    expect(await m.onTransient("EAI_AGAIN", "boom")).toBe(true);
    expect(m.paused).toMatchObject({ probes: 1, notified: false, next_probe_at: new Date(clock.t + 60_000).toISOString() });
    expect(log.filter((r) => r.kind === "host-paused")).toHaveLength(1);
    const waits: number[] = [];
    for (let i = 0; i < 8; i++) {
      clock.t = Date.parse(m.paused!.next_probe_at);
      expect(await m.probeIfDue()).toBe(false);
      waits.push(Date.parse(m.paused!.next_probe_at) - clock.t);
    }
    expect(waits.map((w) => w / 1000)).toEqual([120, 240, 480, 960, 1800, 1800, 1800, 1800]);
    expect(m.paused!.cause).toBe("EAI_AGAIN");
    cause = null;
    clock.t = Date.parse(m.paused!.next_probe_at);
    expect(await m.probeIfDue()).toBe(true);
    expect(m.paused).toBeNull();
    expect(log.some((r) => r.kind === "host-resumed")).toBe(true);
    expect((await readHostState(statePaths(root))).downtime).toMatchObject([{ reason: "host", from: "2026-11-01T00:00:00.000Z" }]);
  });
  it("notifies once after two hours, and at once for ENOSPC", async () => {
    const a = make(async () => "EAI_AGAIN");
    await a.m.beginTick();
    await a.m.onTransient("EAI_AGAIN", "boom");
    await a.m.noticeIfDue();
    expect(a.notes).toHaveLength(0);
    a.clock.t += 2 * 3600_000;
    await a.m.noticeIfDue();
    await a.m.noticeIfDue();
    expect(a.notes).toMatchObject([{ gate: "infra", issue: 0, label: "host" }]);
    expect(a.events).toMatchObject([["infra_alarm", { kind: "host_outage", cause: "EAI_AGAIN" }]]);
  });
  it("clears its infra notice on the probe that resumes, only then (spec 102 AC-6)", async () => {
    const clears: unknown[] = [];
    let cause: string | null = "EAI_AGAIN";
    const clock = { t: Date.parse("2026-11-01T00:00:00Z") };
    const m = new HostMonitor({ paths: statePaths(root), now: () => new Date(clock.t), write: () => {}, notifier: { notify: async () => {}, clear: async (sel) => { clears.push(sel); } }, emitEvent: async () => {}, probe: async () => cause });
    await m.beginTick();
    expect(await m.probeIfDue()).toBe(false);
    await m.onTransient("EAI_AGAIN", "boom");
    clock.t = Date.parse(m.paused!.next_probe_at);
    expect(await m.probeIfDue()).toBe(false);
    expect(clears).toEqual([]);
    cause = null;
    clock.t = Date.parse(m.paused!.next_probe_at);
    expect(await m.probeIfDue()).toBe(true);
    expect(clears).toEqual([{ issue: 0, gate: "infra", label: "host" }]);
  });
  it("logs a clear that rejects and still resumes (spec 102 AC-6)", async () => {
    const log: Record<string, unknown>[] = [];
    let cause: string | null = "EAI_AGAIN";
    const clock = { t: Date.parse("2026-11-01T00:00:00Z") };
    const m = new HostMonitor({ paths: statePaths(root), now: () => new Date(clock.t), write: (r) => log.push(r), notifier: { notify: async () => {}, clear: async () => { throw new Error("nope"); } }, emitEvent: async () => {}, probe: async () => cause });
    await m.beginTick();
    await m.onTransient("EAI_AGAIN", "boom");
    cause = null;
    clock.t = Date.parse(m.paused!.next_probe_at);
    expect(await m.probeIfDue()).toBe(true);
    expect(log).toContainEqual({ kind: "error", error: "notify clear: nope" });
    expect(m.paused).toBeNull();
  });
});

describe("an ended harness login (spec 118)", () => {
  const T = Date.parse("2026-11-01T00:00:00Z");
  const world = (opts: { host?: string | null; harness?: string | null; steps?: string[] } = {}) => {
    const clock = { t: T };
    const cause = { host: opts.host ?? null, harness: opts.harness === undefined ? "HARNESS_AUTH" : opts.harness };
    const log: Record<string, unknown>[] = [];
    const notes: { text: string }[] = [];
    const events: [string, unknown][] = [];
    const probe = vi.fn(async () => cause.host);
    const probeHarness = vi.fn(async () => cause.harness);
    const m = new HostMonitor({ paths: statePaths(root), now: () => new Date(clock.t), write: (r) => log.push(r), notifier: { notify: async (n) => { notes.push(n); } }, emitEvent: async (e, p) => { events.push([e, p]); }, probe, probeHarness, renewSteps: () => opts.steps });
    return { m, clock, cause, log, notes, events, probe, probeHarness };
  };
  const ERR = "run 7-spec-1 could not authenticate the harness: Failed to authenticate\nsecond line";

  it("pauses when the host passes and the harness probe cannot authenticate, probing once for two callers in a tick (AC-3)", async () => {
    const w = world();
    await w.m.beginTick();
    expect(await Promise.all([w.m.onTransient("HARNESS_AUTH", ERR), w.m.onTransient("HARNESS_AUTH", ERR)])).toEqual([true, true]);
    expect(await w.m.onTransient("HARNESS_AUTH", ERR)).toBe(true);
    expect(w.probeHarness).toHaveBeenCalledTimes(1);
    expect(w.m.paused).toEqual({ since: new Date(T).toISOString(), cause: "HARNESS_AUTH", probes: 1, next_probe_at: new Date(T + 60_000).toISOString(), notified: false });
    expect(w.log).toEqual([{ kind: "host-paused", cause: "HARNESS_AUTH", error: ERR }]);
  });
  it("takes the host probe's cause when the host probe fails, without a harness probe (AC-3)", async () => {
    const w = world({ host: "EAI_AGAIN" });
    await w.m.beginTick();
    expect(await w.m.onTransient("HARNESS_AUTH", ERR)).toBe(true);
    expect(w.m.paused!.cause).toBe("EAI_AGAIN");
    expect(w.probeHarness).not.toHaveBeenCalled();
  });
  it("returns false when the harness probe authenticated or could not tell, once per tick (AC-3)", async () => {
    for (const harness of [null, "harness-probe-failed"]) {
      const w = world({ harness });
      await w.m.beginTick();
      expect(await w.m.onTransient("HARNESS_AUTH", ERR)).toBe(false);
      expect(await w.m.onTransient("HARNESS_AUTH", ERR)).toBe(false);
      expect(w.probeHarness).toHaveBeenCalledTimes(1);
      await w.m.beginTick();
      await w.m.onTransient("HARNESS_AUTH", ERR);
      expect(w.probeHarness).toHaveBeenCalledTimes(2);
      expect(w.m.paused).toBeNull();
    }
  });
  it("never runs the harness probe for another cause, nor to end a pause of another cause (AC-3, AC-4)", async () => {
    const w = world();
    await w.m.beginTick();
    expect(await w.m.onTransient("EAI_AGAIN", "e")).toBe(false);
    w.cause.host = "EAI_AGAIN";
    await w.m.beginTick();
    expect(await w.m.onTransient("EAI_AGAIN", "e")).toBe(true);
    w.cause.host = null;
    w.clock.t += 60_000;
    expect(await w.m.probeIfDue()).toBe(true);
    expect(w.probeHarness).not.toHaveBeenCalled();
  });
  it("resumes only when both probes pass, backing off with the cause unchanged (AC-4)", async () => {
    const w = world();
    await w.m.beginTick();
    await w.m.onTransient("HARNESS_AUTH", ERR);
    const waits: number[] = [];
    for (const [host, harness] of [[null, "HARNESS_AUTH"], ["EAI_AGAIN", null], [null, "harness-probe-failed"]] as const) {
      Object.assign(w.cause, { host, harness });
      w.clock.t = Date.parse(w.m.paused!.next_probe_at);
      expect(await w.m.probeIfDue()).toBe(false);
      waits.push((Date.parse(w.m.paused!.next_probe_at) - w.clock.t) / 1000);
      expect(w.m.paused!.cause).toBe("HARNESS_AUTH");
    }
    expect(waits).toEqual([120, 240, 480]);
    expect(w.m.paused!.probes).toBe(4);
    Object.assign(w.cause, { host: null, harness: null });
    w.clock.t = Date.parse(w.m.paused!.next_probe_at);
    expect(await w.m.probeIfDue()).toBe(true);
    expect(w.m.paused).toBeNull();
    expect(w.log.filter((r) => r.kind === "host-resumed")).toHaveLength(1);
    expect((await readHostState(statePaths(root))).downtime).toEqual([{ from: new Date(T).toISOString(), to: new Date(w.clock.t).toISOString(), reason: "host" }]);
  });
  it("tells the maintainer on the first paused tick, once, with the sign-in steps and the alarm harness_auth (AC-5)", async () => {
    const w = world({ steps: ["step one", "step two"] });
    await w.m.beginTick();
    await w.m.onTransient("HARNESS_AUTH", ERR);
    await w.m.noticeIfDue();
    w.clock.t += 3 * 3600_000;
    await w.m.noticeIfDue();
    expect(w.notes).toMatchObject([{ gate: "infra", issue: 0, label: "host" }]);
    const text = w.notes[0]!.text;
    expect(text).toContain("paused: the Claude harness's login on the laptop has ended");
    expect(text).toContain("could not authenticate the harness: Failed to authenticate\n1. step one\n2. step two\n");
    expect(text).not.toContain("second line");
    expect(text).toContain("at most 30 minutes later");
    expect(text).toContain("Nothing is counted against any issue meanwhile");
    expect(w.events).toMatchObject([["infra_alarm", { kind: "harness_auth", cause: "HARNESS_AUTH" }]]);
    const findings = readFileSync(statePaths(root).findingsQueue, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(findings).toHaveLength(1);
    expect(JSON.stringify(findings[0])).toContain("host outage pauses the scheduler: HARNESS_AUTH");
    expect(JSON.stringify(findings[0])).toContain('"stops_pipeline":true');
  });
  it("names the one sign-in command when the catalogue is not loaded (AC-5)", async () => {
    const w = world();
    await w.m.beginTick();
    await w.m.onTransient("HARNESS_AUTH", ERR);
    await w.m.noticeIfDue();
    expect(w.notes[0]!.text).toContain("\n1. Run `claude auth login` on the laptop as the user the scheduler runs as\n");
    expect(w.notes[0]!.text).not.toContain("\n2. ");
  });
});

describe("a state volume that takes no writes (spec 114 AC-2 to AC-4)", () => {
  const HOUR = 3600_000;
  const spaceErr = () => Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
  async function world(opts: { notify?: (n: unknown) => Promise<unknown> } = {}) {
    const { installEnospc } = await import("./helpers/enospc-fs.mjs");
    const clock = { t: Date.parse("2026-11-22T23:00:00Z") };
    const log: Record<string, unknown>[] = [];
    const notes: unknown[] = [];
    const events: [string, Record<string, unknown>][] = [];
    const paths = statePaths(root);
    const probeCause = { v: null as string | null };
    const m = new HostMonitor({
      paths, now: () => new Date(clock.t), write: (r) => log.push(r),
      notifier: { notify: async (n) => { if (opts.notify) await opts.notify(n); notes.push(n); return { channel: "telegram" as const }; } },
      emitEvent: async (e, p) => { await writeHostStateProbe(); events.push([e, p as Record<string, unknown>]); }, probe: async () => probeCause.v,
    });
    const sw = installEnospc(paths.root);
    // The event emitter of the real loop writes under the state root; here it fails the same way.
    async function writeHostStateProbe(): Promise<void> { if (sw.on) throw spaceErr(); }
    return { m, clock, log, notes, events, paths, sw, probeCause } as { probeCause: { v: string | null }; m: HostMonitor; clock: { t: number }; log: Record<string, unknown>[]; notes: unknown[]; events: [string, Record<string, unknown>][]; paths: ReturnType<typeof statePaths>; sw: { on: boolean; restore(): void } };
  }

  it("pauseFor records the pause and the line with the given error and calls no probe", async () => {
    const w = await world();
    w.sw.on = false;
    await w.m.beginTick();
    await w.m.pauseFor("ENOSPC", "state volume under the write floor: /x has 3 MiB free and 9 free inodes (floor 64 MiB, 100 inodes)");
    expect(w.m.paused).toMatchObject({ cause: "ENOSPC", probes: 1, notified: false });
    expect(w.log).toEqual([{ kind: "host-paused", cause: "ENOSPC", error: expect.stringContaining("under the write floor") }]);
    await w.m.pauseFor("ENOSPC", "again");
    expect(w.log).toHaveLength(1);
    w.sw.restore();
  });

  it("holds the pause when host.json cannot be saved, logs once, and writes the whole pause after the resume", async () => {
    const w = await world();
    await w.m.beginTick();
    expect(await w.m.onTransient("ENOSPC", "x")).toBe(false); // the probe passes: no pause
    await w.m.beginTick(); // the probe result is memoised within a tick
    w.probeCause.v = "ENOSPC";
    expect(await w.m.onTransient("ENOSPC", "full")).toBe(true); // host.json cannot be saved; the pause holds
    expect(w.log.filter((r) => r.kind === "host-paused")).toHaveLength(1);
    w.probeCause.v = null;
    expect(w.m.paused?.cause).toBe("ENOSPC");
    for (let i = 0; i < 5; i++) await w.m.markSeen();
    expect(w.log.filter((r) => String(r.error).startsWith("host state:"))).toHaveLength(1);
    w.sw.on = false;
    w.clock.t += 2 * HOUR;
    // The probe passes (null): the pause ends and the file gets the whole state.
    expect(await w.m.probeIfDue()).toBe(true);
    const s = await readHostState(w.paths);
    expect(s.paused).toBeNull();
    expect(s.downtime).toHaveLength(1);
    expect(s.downtime[0]).toMatchObject({ from: "2026-11-22T23:00:00.000Z", reason: "host" });
    w.sw.restore();
  });

  it("a save failing with another error rejects", async () => {
    const w = await world();
    w.sw.on = false;
    await w.m.beginTick();
    w.sw.restore();
    rmSync(join(root, "host.json"), { force: true });
    writeFileSync(join(root, "host.json.tmp"), "");
    const bad = new HostMonitor({ paths: { ...w.paths, host: join(root, "no-such-dir-file", "x", "host.json") }, now: () => new Date(), write: () => {}, notifier: { notify: async () => {} }, probe: async () => null });
    writeFileSync(join(root, "no-such-dir-file"), "a file, not a directory");
    await bad.beginTick();
    await expect(bad.markSeen()).rejects.toThrow();
  });

  it("the notice sends first and each part stands alone: one message, nothing appended, then one finding and one alarm", async () => {
    const w = await world();
    await w.m.beginTick();
    await w.m.pauseFor("ENOSPC", "full");
    w.clock.t += 1000;
    await w.m.noticeIfDue();
    for (let i = 0; i < 10; i++) { w.clock.t += 1000; await w.m.noticeIfDue(); }
    expect(w.notes).toHaveLength(1);
    expect(w.notes[0]).toMatchObject({ label: "host", gate: "infra" });
    expect(w.m.paused?.notified).toBe(true);
    const due = "2026-11-22T23:00:01.000Z";
    w.sw.on = false;
    w.clock.t += 1000;
    await w.m.noticeIfDue();
    await w.m.noticeIfDue();
    const { readFileSync } = await import("node:fs");
    const findings = readFileSync(w.paths.findingsQueue, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ finding: { stops_pipeline: true }, timestamp: due });
    expect(w.events.filter(([e, p]) => e === "infra_alarm" && p.kind === "disk_full")).toHaveLength(1);
    expect(w.log.filter((r) => r.kind === "host-paused-notice")).toHaveLength(1);
    w.sw.restore();
  });

  it("a notification that rejects with a space failure is sent again on the next call and notified stays false between", async () => {
    let fail = true;
    const w = await world({ notify: async () => { if (fail) { fail = false; throw spaceErr(); } } });
    w.sw.on = false;
    await w.m.beginTick();
    await w.m.pauseFor("ENOSPC", "full");
    await w.m.noticeIfDue();
    expect(w.notes).toHaveLength(0);
    expect(w.m.paused?.notified).toBe(false);
    await w.m.noticeIfDue();
    expect(w.notes).toHaveLength(1);
    expect(w.m.paused?.notified).toBe(true);
    w.sw.restore();
  });

  it("a part failing with another error is logged and not retried while the later parts happen", async () => {
    const w = await world();
    w.sw.on = false;
    writeFileSync(join(root, "blocker"), "x");
    const broken = { ...w.paths, findingsQueue: join(root, "blocker", "findings.jsonl") };
    let calls = 0;
    const m2 = new HostMonitor({ paths: broken, now: () => new Date(w.clock.t), write: (r) => w.log.push(r), notifier: { notify: async () => { calls++; return { channel: "telegram" as const }; } }, emitEvent: async (e) => { w.events.push([e, {}]); }, probe: async () => null });
    await m2.beginTick();
    await m2.pauseFor("ENOSPC", "full");
    await m2.noticeIfDue();
    await m2.noticeIfDue();
    expect(calls).toBe(1);
    expect(w.log.filter((r) => String(r.error).startsWith("host notice finding:"))).toHaveLength(1);
    expect(w.events.filter(([e]) => e === "infra_alarm")).toHaveLength(1);
    w.sw.restore();
  });
});

describe("recordStart (spec 162 AC-1)", () => {
  const S = "2026-11-01T01:00:00.000Z";
  const NOW = new Date("2026-11-02T00:00:00.000Z");
  const downtime = [iv("2026-10-01T00:00:00Z", "2026-10-01T01:00:00Z", "sleep")];
  const base = { paused: null, last_seen_at: "2026-11-01T05:00:00.000Z", downtime };
  const start = async (state: Parameters<typeof writeHostState>[1]) => {
    const paths = statePaths(root);
    await writeHostState(paths, state);
    return { result: await recordStart(paths, NOW), saved: await readHostState(paths) };
  };

  it("is `none` with no host.json, and saves started_at", async () => {
    const paths = statePaths(root);
    expect(await recordStart(paths, NOW)).toEqual({ previous: "none" });
    expect(await readHostState(paths)).toEqual({ paused: null, last_seen_at: null, downtime: [], started_at: NOW.toISOString() });
  });
  it("is `none` for a state with no started_at, keeping every other field", async () => {
    const { result, saved } = await start(base);
    expect(result).toEqual({ previous: "none" });
    expect(saved).toEqual({ ...base, started_at: NOW.toISOString() });
  });
  it.each([
    ["restart", "2026-11-01T06:00:00.000Z"],
    ["SIGTERM", S],
  ])("is the reason %s of a stop at or after the start", async (reason, at) => {
    const state = { ...base, started_at: S, last_stop: { at, reason } };
    const { result, saved } = await start(state);
    expect(result).toEqual({ previous: reason, previous_at: at });
    expect(saved).toEqual({ ...state, started_at: NOW.toISOString() });
  });
  it("is `unclean` when the last stop is before the start, with the last tick as previous_at", async () => {
    const state = { ...base, started_at: S, last_stop: { at: "2026-11-01T00:59:59.000Z", reason: "restart" } };
    const { result, saved } = await start(state);
    expect(result).toEqual({ previous: "unclean", previous_at: base.last_seen_at });
    expect(saved).toEqual({ ...state, started_at: NOW.toISOString() });
  });
  it("is `unclean` with no last_stop, and has no previous_at without a last tick", async () => {
    expect((await start({ ...base, started_at: S })).result).toEqual({ previous: "unclean", previous_at: base.last_seen_at });
    const { result, saved } = await start({ ...base, last_seen_at: null, started_at: S });
    expect(result).toEqual({ previous: "unclean" });
    expect(saved).toEqual({ ...base, last_seen_at: null, started_at: NOW.toISOString() });
  });
  it.each([["{"], [JSON.stringify({ nope: 1 })]])("is `unknown` for the unreadable state %s, and saves nothing", async (text) => {
    const paths = statePaths(root);
    writeFileSync(paths.host, text);
    expect(await recordStart(paths, NOW)).toEqual({ previous: "unknown", error: expect.any(String) });
    expect(readFileSync(paths.host, "utf8")).toBe(text);
  });
  it("logStart writes one `started` record, and `unknown` with the error when the save fails", async () => {
    const paths = statePaths(root);
    const records: Record<string, unknown>[] = [];
    await logStart(paths, NOW, (r) => records.push(r));
    await logStart({ ...paths, host: join(paths.host, "below-a-file.json") }, NOW, (r) => records.push(r));
    expect(records).toEqual([{ kind: "started", previous: "none" }, { kind: "started", previous: "unknown", error: expect.stringContaining("ENOTDIR") }]);
  });
  it("is called on the service path before the scheduler is built", () => {
    const source = readFileSync(join(import.meta.dirname, "..", "bin", "scheduler.ts"), "utf8");
    const call = source.indexOf("if(servicePath)await logStart(paths,new Date()");
    expect(call).toBeGreaterThan(source.indexOf("await waitForStateSpace("));
    expect(call).toBeLessThan(source.indexOf("new Scheduler("));
  });
});

describe("HostMonitor.recordStop (spec 162 AC-2)", () => {
  const NOW = new Date("2026-11-02T00:00:00.000Z");
  const monitor = (paths: ReturnType<typeof statePaths>) => new HostMonitor({ paths, now: () => NOW, write: () => {}, notifier: { notify: async () => {} }, probe: async () => null });

  it("saves last_stop keeping every other field", async () => {
    const paths = statePaths(root);
    const state = { paused: null, last_seen_at: "2026-11-01T05:00:00.000Z", downtime: [], started_at: "2026-11-01T01:00:00.000Z", restart_pending_since: "2026-11-01T04:00:00.000Z" };
    await writeHostState(paths, state);
    await monitor(paths).recordStop("restart");
    expect(await readHostState(paths)).toEqual({ ...state, last_stop: { at: NOW.toISOString(), reason: "restart" } });
  });
  it("throws when the save fails, a lack of space included", async () => {
    const paths = statePaths(root);
    const m = monitor(paths);
    await m.beginTick();
    mkdirSync(`${paths.host}.tmp`);
    await expect(m.recordStop("restart")).rejects.toThrow(/EISDIR/);
  });
});

describe("startup reuse of the monitor (spec 351 AC-2, AC-3, AC-4)", () => {
  const T = Date.parse("2026-11-01T00:00:00Z");
  const make = (extra: Partial<ConstructorParameters<typeof HostMonitor>[0]> = {}) => {
    const clock = { t: T };
    const log: Record<string, unknown>[] = [];
    const notes: string[] = [];
    const m = new HostMonitor({ paths: statePaths(root), now: () => new Date(clock.t), write: (r) => log.push(r), notifier: { notify: async (n) => { notes.push(n.text); } }, probe: async () => "EAI_AGAIN", ...extra });
    return { m, clock, log, notes };
  };

  it("load restores a pause without a tick, and probe is not memoized", async () => {
    const paused = { since: "2026-10-31T00:00:00.000Z", cause: "EAI_AGAIN", probes: 4, next_probe_at: "2026-11-01T00:05:00.000Z", notified: true };
    await writeHostState(statePaths(root), { paused, last_seen_at: null, downtime: [] });
    const probe = vi.fn(async () => null);
    const { m } = make({ probe });
    await m.load();
    expect(m.paused).toEqual(paused);
    await m.probe();
    await m.probe();
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it("the startup notice says that startup resumes automatically; the running one is unchanged", async () => {
    for (const startup of [true, false]) {
      await writeHostState(statePaths(root), { paused: { since: new Date(T - 3 * 3600_000).toISOString(), cause: "EAI_AGAIN", probes: 4, next_probe_at: new Date(T).toISOString(), notified: false }, last_seen_at: null, downtime: [] });
      const { m, notes } = make();
      await m.load();
      await m.noticeIfDue({ startup });
      expect(notes).toHaveLength(1);
      expect(notes[0]).toContain(startup ? "startup resumes automatically" : "and resumes by itself");
      expect(notes[0]).toContain(startup ? "cannot start" : "is paused");
    }
  });

  it("logStart through the monitor keeps the pending restart, the intervals and started_at for the first tick", async () => {
    const paths = statePaths(root);
    await writeHostState(paths, { paused: null, last_seen_at: null, downtime: [], started_at: "2026-10-30T00:00:00.000Z", restart_pending_since: "2026-10-31T23:00:00.000Z" });
    const { m, log } = make();
    await m.load();
    const records: Record<string, unknown>[] = [];
    await logStart(paths, new Date(T), (r) => records.push(r), m);
    expect(records).toEqual([{ kind: "started", previous: "unclean" }]);
    await m.beginTick();
    await m.startupGap(60);
    await m.markSeen();
    expect(await readHostState(paths)).toMatchObject({ started_at: new Date(T).toISOString(), downtime: [{ reason: "restart" }] });
    expect(log.filter((r) => r.kind === "downtime")).toHaveLength(1);
  });

  it("a start that cannot be saved for lack of space is kept and written by the next save", async () => {
    const paths = statePaths(root);
    const { m } = make();
    await m.load();
    const sw = installEnospc(root);
    const records: Record<string, unknown>[] = [];
    await logStart(paths, new Date(T), (r) => records.push(r), m);
    expect(records).toEqual([{ kind: "started", previous: "none" }]);
    sw.on = false;
    await m.markSeen();
    sw.restore();
    expect((await readHostState(paths)).started_at).toBe(new Date(T).toISOString());
  });

  it("an unreadable state is `unknown` and is not replaced by the start", async () => {
    const paths = statePaths(root);
    writeFileSync(paths.host, "{");
    const { m } = make();
    await m.load();
    const records: Record<string, unknown>[] = [];
    await logStart(paths, new Date(T), (r) => records.push(r), m);
    expect(records).toEqual([{ kind: "started", previous: "unknown", error: expect.any(String) }]);
    expect(readFileSync(paths.host, "utf8")).toBe("{");
  });

  it("probeHost's requests are cancelled by the given signal", async () => {
    const ac = new AbortController();
    const fetch = (_u: string, init?: RequestInit) => new Promise<Response>((_r, reject) => { init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason)); });
    const probing = probeHost({ paths: statePaths(root), fetch: fetch as never, freeSpace: ok, signal: ac.signal });
    setTimeout(() => ac.abort(), 10);
    expect(await probing).toBe("AbortError");
  });
});

describe("startup gaps exclude measured host time (spec 351 AC-6)", () => {
  const at = (hms: string) => `2026-12-08T${hms}.000Z`;
  const span = (from: string, to: string, reason: "host" | "restart" | "stopped" | "sleep" = "host") => ({ from: at(from), to: at(to), reason });
  const run = async (state: Parameters<typeof writeHostState>[1], nowAt = "08:46:05") => {
    const paths = statePaths(root);
    await writeHostState(paths, state);
    const log: Record<string, unknown>[] = [];
    const m = new HostMonitor({ paths, now: () => new Date(at(nowAt)), write: (r) => log.push(r), notifier: { notify: async () => {} }, probe: async () => null });
    await m.beginTick();
    await m.startupGap(5);
    await m.startupGap(5);
    const saved = await readHostState(paths);
    const added = saved.downtime.slice(state.downtime.length);
    expect(log).toEqual(added.map((d) => ({ kind: "downtime", ...d, ms: Date.parse(d.to) - Date.parse(d.from) })));
    expect(saved.restart_pending_since).toBeUndefined();
    return { added, saved };
  };
  const state = (downtime: ReturnType<typeof span>[], extra: object = {}) => ({ paused: null, last_seen_at: at("08:19:00"), restart_pending_since: at("08:18:00"), downtime, ...extra });

  it("the gap of 08:18 to 08:46:05 around a startup pause keeps both labels and the same union", async () => {
    const { added, saved } = await run(state([span("08:19:20", "08:46:00")]));
    expect(added).toEqual([
      span("08:18:00", "08:19:20", "restart"), span("08:46:00", "08:46:05", "restart"),
      span("08:19:00", "08:19:20", "stopped"), span("08:46:00", "08:46:05", "stopped"),
    ]);
    expect(downtimeBetween(saved.downtime, at("08:00:00"), at("09:00:00"))).toBe((28 * 60 + 5) * 1000);
  });
  it("merges overlapping and clips outlying host intervals, and leaves other reasons alone", async () => {
    const before = [span("08:25:00", "08:35:00"), span("08:00:00", "08:18:30"), span("08:20:00", "08:30:00"), span("08:40:00", "09:00:00"), span("08:36:00", "08:37:00", "sleep")];
    const { added } = await run(state(before, { last_seen_at: null }));
    expect(added).toEqual([span("08:18:30", "08:20:00", "restart"), span("08:35:00", "08:40:00", "restart")]);
  });
  it("appends nothing for a candidate wholly inside a host interval, and still consumes the marker", async () => {
    expect((await run(state([span("08:00:00", "08:50:00")]))).added).toEqual([]);
  });
  it("excludes the open pause from its start", async () => {
    const paused = { since: at("08:20:00"), cause: "EAI_AGAIN", probes: 2, next_probe_at: at("09:00:00"), notified: false };
    expect((await run(state([], { paused }))).added).toEqual([span("08:18:00", "08:20:00", "restart"), span("08:19:00", "08:20:00", "stopped")]);
  });
  it("with no host time records what spec 100 and spec 104 did, and nothing without a tick or a marker", async () => {
    expect((await run(state([]))).added).toEqual([span("08:18:00", "08:46:05", "restart"), span("08:19:00", "08:46:05", "stopped")]);
    expect((await run({ paused: null, last_seen_at: null, downtime: [] })).added).toEqual([]);
  });
});

describe("HostMonitor.onPaused (spec 503 AC-2)", () => {
  const monitor = (write: (r: Record<string, unknown>) => void, probe: () => Promise<string | null> = async () => "ENOSPC") =>
    new HostMonitor({ paths: statePaths(root), now: () => new Date("2026-12-19T22:00:00Z"), write, notifier: { notify: async () => {} } as never, emitEvent: async () => {}, probe });
  it("calls each listener once with the cause, after the host-paused line, on a pause from onTransient and from pauseFor", async () => {
    const lines: Record<string, unknown>[] = [];
    const m = monitor((r) => lines.push(r));
    const seen: string[] = [];
    m.onPaused((c) => seen.push(`a:${c}:${lines.at(-1)!.kind}`));
    m.onPaused((c) => seen.push(`b:${c}`));
    expect(await m.onTransient("write", "ENOSPC: no space")).toBe(true);
    expect(seen).toEqual(["a:ENOSPC:host-paused", "b:ENOSPC"]);
    // a pause already in place begins nothing
    expect(await m.onTransient("write", "again")).toBe(true);
    await m.pauseFor("ENOSPC", "again");
    expect(seen).toHaveLength(2);
    rmSync(statePaths(root).host);
    const m2 = monitor((r) => lines.push(r));
    const seen2: string[] = [];
    m2.onPaused((c) => seen2.push(c));
    await m2.pauseFor("ENOSPC", "state volume under the write floor");
    expect(seen2).toEqual(["ENOSPC"]);
  });
  it("logs a listener that throws, runs the others and still records the pause", async () => {
    const lines: Record<string, unknown>[] = [];
    const m = monitor((r) => lines.push(r));
    const seen: string[] = [];
    m.onPaused(() => { throw new Error("boom"); });
    m.onPaused((c) => seen.push(c));
    await m.pauseFor("ENOSPC", "x");
    expect(lines.map((r) => r.kind)).toEqual(["host-paused", "error"]);
    expect(lines[1]).toMatchObject({ error: "host pause listener: boom" });
    expect(seen).toEqual(["ENOSPC"]);
    expect((await readHostState(statePaths(root))).paused).toMatchObject({ cause: "ENOSPC" });
  });
});
