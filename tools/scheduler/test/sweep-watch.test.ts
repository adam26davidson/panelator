import { afterEach, describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { standingWorld } from "./helpers/e2e-routes.ts";
import { readJsonLines } from "../src/filer/input.ts";
import { readAgentState, writeAgentState } from "../src/standing/state.ts";
import type { LogEntry } from "../src/actions/log.ts";
import type { FreeSpace } from "../src/runner/host-space.ts";
import { SPACE_WATCH_MS } from "../src/service/sweep.ts";

// Spec 503: a full volume is measured while a tick runs: a one-minute space watch and an ENOSPC pause start the disk sweep.

const T0 = new Date("2026-10-01T00:00:00Z");
const ROOMY: FreeSpace = { bytes: 20 * 2 ** 30, inodes: 3_000_000 };
const EMPTY: FreeSpace = { bytes: 0, inodes: 3_000_000 };
const savedTmp = process.env.CLAUDE_CODE_TMPDIR;
const cleanup: string[] = [];
afterEach(() => {
  if (savedTmp === undefined) delete process.env.CLAUDE_CODE_TMPDIR; else process.env.CLAUDE_CODE_TMPDIR = savedTmp;
  for (const p of cleanup.splice(0)) rmSync(p, { recursive: true, force: true });
});

async function world() {
  const tmp = mkdtempSync(join(tmpdir(), "sweep-watch-"));
  cleanup.push(tmp);
  process.env.CLAUDE_CODE_TMPDIR = tmp;
  // What each volume reports, a gate that holds the reads of a sweep step, and the reads in flight.
  const space = { tmp: ROOMY, root: ROOMY, failTmp: false };
  const reads = { calls: 0, inFlight: 0, maxInFlight: 0, gate: null as Promise<void> | null, gateAfter: Infinity };
  const w = await standingWorld({}, async () => ROOMY);
  w.deps.freeSpace = async (path) => {
    reads.calls++;
    reads.inFlight++;
    reads.maxInFlight = Math.max(reads.maxInFlight, reads.inFlight);
    try {
      if (reads.gate && reads.calls > reads.gateAfter) await reads.gate;
      if (path === tmp && space.failTmp) throw new Error("statfs failed");
      return path === tmp ? space.tmp : space.root;
    } finally { reads.inFlight--; }
  };
  for (const name of ["findings-filer", "action-audit", "operator"]) await writeAgentState(w.paths, name, { ...(await readAgentState(w.paths, name))!, paused: true, paused_by: "maintainer" });
  w.setNow(T0);
  let now = T0;
  const setNow = (d: Date) => { now = d; w.setNow(d); };
  /** Holds every read after the next `n` ones, until the returned function is called. */
  const gateAfterNext = (n: number) => { let release!: () => void; reads.gate = new Promise<void>((r) => { release = r; }); reads.gateAfter = reads.calls + n; return release; };
  const service = () => readJsonLines<Record<string, unknown> & { kind: string }>(w.paths.serviceLog);
  const kinds = async (kind: string) => (await service()).filter((r) => r.kind === kind);
  const actions = async () => (await readJsonLines<LogEntry>(w.paths.actionsLog)).filter((r) => r.kind === "sweep_volume");
  // A tick held in the listing step, which follows the sweep step.
  const hold = { enteredTick: false, release: () => {} };
  const releaseGate = new Promise<void>((r) => { hold.release = r; });
  const heldTick = async () => {
    const real = w.gh.listOpenIssues.bind(w.gh);
    w.gh.listOpenIssues = async () => { hold.enteredTick = true; await releaseGate; return real(); };
    const tick = w.scheduler.tick();
    for (let i = 0; i < 2000 && !hold.enteredTick; i++) await new Promise((r) => setTimeout(r, 5));
    expect(hold.enteredTick).toBe(true);
    return { tick };
  };
  return { ...w, tmp, space, reads, gateAfterNext, service, kinds, actions, hold, heldTick, setNow, now: () => now };
}

describe("the 2026-12-19 spell, replayed (spec 503 AC-5)", () => {
  it("measures a volume that empties while the tick runs, once per episode, and recovers on the next tick", async () => {
    const w = await world();
    const { tick } = await w.heldTick();
    expect(await w.kinds("disk-sweep-urgent")).toEqual([]);
    w.setNow(new Date(T0.getTime() + SPACE_WATCH_MS));
    w.space.tmp = EMPTY;
    await w.scheduler.watchSpace();
    const log = await w.service();
    expect(log.filter((r) => r.kind === "disk-sweep-triggered")).toEqual([expect.objectContaining({ trigger: "watch", path: w.tmp, free_bytes: 0 })]);
    expect(log.filter((r) => r.kind === "disk-sweep-urgent")).toEqual([expect.objectContaining({ path: w.tmp })]);
    expect(log.filter((r) => r.kind === "disk-sweep-alarm")).toEqual([expect.objectContaining({ path: w.tmp })]);
    expect(w.notifications.filter((n) => n.gate === "infra" && n.label === "disk_full")).toHaveLength(1);
    const findings = await readJsonLines<{ finding: Record<string, unknown> }>(w.paths.findingsQueue);
    expect(findings.filter((f) => f.finding.what === "host volume low after sweep")).toHaveLength(1);
    const state = await readAgentState(w.paths, "infra-health");
    expect(state!.pending_events.filter((e) => e.event === "infra_alarm" && (e.payload as { kind: string }).kind === "disk_full")).toHaveLength(1);

    // A second call within the interval reads nothing and logs nothing.
    const reads = w.reads.calls;
    const lines = (await w.service()).length;
    w.setNow(new Date(T0.getTime() + SPACE_WATCH_MS + 30_000));
    await w.scheduler.watchSpace();
    expect(w.reads.calls).toBe(reads);
    expect((await w.service()).length).toBe(lines);

    w.hold.release();
    await tick;
    // The volume recovers: the next tick's sweep step logs the recovery and sends no second part.
    w.space.tmp = ROOMY;
    w.setNow(new Date(T0.getTime() + 3 * SPACE_WATCH_MS));
    await w.scheduler.tick();
    await w.scheduler.sweepIdle();
    expect(await w.kinds("disk-sweep-recovered")).toHaveLength(1);
    expect(w.notifications.filter((n) => n.label === "disk_full")).toHaveLength(1);
    expect(await w.kinds("disk-sweep-alarm")).toHaveLength(1);
  }, 60_000);
});

describe("Scheduler.watchSpace (spec 503 AC-1)", () => {
  it("writes, logs and requests nothing when every volume is over the sweep floors or unreadable", async () => {
    const w = await world();
    w.setNow(new Date(T0.getTime() + SPACE_WATCH_MS));
    await w.scheduler.watchSpace();
    expect(w.reads.calls).toBeGreaterThan(0);
    w.space.failTmp = true;
    w.space.root = ROOMY;
    await w.scheduler.watchSpace();
    expect((existsSync(w.paths.serviceLog) ? await w.service() : []).filter((r) => r.kind !== "firmware")).toEqual([]);
    expect(existsSync(w.paths.actionsLog) ? await w.actions() : []).toEqual([]);
    expect(existsSync(w.paths.diskSweep)).toBe(false);
    expect(w.notifications).toEqual([]);
  });

  it("starts a sweep for a volume low in inodes, and names the first low volume", async () => {
    const w = await world();
    w.space.tmp = { bytes: ROOMY.bytes, inodes: 10 };
    w.space.root = EMPTY;
    await w.scheduler.watchSpace();
    const [trigger] = await w.kinds("disk-sweep-triggered");
    expect(trigger).toMatchObject({ trigger: "watch", free_inodes: expect.any(Number) });
    expect((await w.kinds("disk-sweep-triggered"))).toHaveLength(1);
    expect((await w.kinds("disk-sweep-urgent")).map((r) => r.path).sort()).toEqual([w.tmp, w.paths.root].sort());
  });

  it("reads nothing within the interval of a sweep step's start, and reads again at the interval", async () => {
    const w = await world();
    w.space.tmp = EMPTY;
    await w.scheduler.watchSpace();
    const calls = w.reads.calls;
    w.setNow(new Date(T0.getTime() + SPACE_WATCH_MS - 1));
    await w.scheduler.watchSpace();
    expect(w.reads.calls).toBe(calls);
    w.setNow(new Date(T0.getTime() + SPACE_WATCH_MS));
    await w.scheduler.watchSpace();
    expect(w.reads.calls).toBeGreaterThan(calls);
    expect(await w.kinds("disk-sweep-triggered")).toHaveLength(2);
  });

  it("does not count a sweep start later than now (the clock moved back)", async () => {
    const w = await world();
    w.space.tmp = EMPTY;
    w.setNow(new Date(T0.getTime() + 3600_000));
    await w.scheduler.watchSpace();
    w.setNow(T0);
    await w.scheduler.watchSpace();
    expect(await w.kinds("disk-sweep-triggered")).toHaveLength(2);
  });

  it("reads nothing under a recovery hold or after stop()", async () => {
    const w = await world();
    w.space.tmp = EMPTY;
    writeFileSync(w.paths.recoveryHold, "held");
    await w.scheduler.watchSpace();
    expect(w.reads.calls).toBe(0);
    rmSync(w.paths.recoveryHold);
    w.scheduler.stop("test");
    await w.scheduler.watchSpace();
    expect(w.reads.calls).toBe(0);
    expect(await w.kinds("disk-sweep-triggered")).toEqual([]);
  });

  it("starts no sweep when a hold, a stop or a sweep begins while it reads", async () => {
    const w = await world();
    w.space.tmp = EMPTY;
    const release = w.gateAfterNext(0);
    const call = w.scheduler.watchSpace();
    await new Promise((r) => setTimeout(r, 20));
    w.scheduler.stop("test");
    release();
    await call;
    expect(await w.kinds("disk-sweep-triggered")).toEqual([]);
    expect(await w.kinds("disk-sweep-urgent")).toEqual([]);
  });

  it("does nothing while a sweep step runs, and never queues one", async () => {
    const w = await world();
    w.space.tmp = EMPTY;
    w.space.root = EMPTY;
    const release = w.gateAfterNext(1); // the watch's one read passes, the sweep step's first read waits
    const first = w.scheduler.watchSpace();
    await new Promise((r) => setTimeout(r, 20));
    const calls = w.reads.calls;
    w.setNow(new Date(T0.getTime() + 10 * SPACE_WATCH_MS));
    await w.scheduler.watchSpace();
    expect(w.reads.calls).toBe(calls);
    release();
    await first;
    await w.scheduler.sweepIdle();
    expect(await w.kinds("disk-sweep-triggered")).toHaveLength(1);
    expect(w.reads.maxInFlight).toBe(1);
  });
});

describe("the timer (spec 503 AC-1, AC-4)", () => {
  it("starts when run() starts with SPACE_WATCH_MS, stops when it leaves its loop, and run() drains a sweep before recording the stop", async () => {
    const w = await world();
    const seen: { fn: () => void; ms: number; stopped: boolean }[] = [];
    w.deps.spaceWatch = (fn, ms) => { const e = { fn, ms, stopped: false }; seen.push(e); return () => { e.stopped = true; }; };
    w.space.tmp = EMPTY;
    w.space.root = EMPTY;
    const stops: string[] = [];
    const recordStop = w.deps.host!.recordStop.bind(w.deps.host!);
    w.deps.host!.recordStop = async (reason: string) => { stops.push(reason); return recordStop(reason); };
    let release = () => {};
    w.deps.sleep = async () => {
      expect(seen[0]!.stopped).toBe(false);
      w.setNow(new Date(T0.getTime() + SPACE_WATCH_MS));
      release = w.gateAfterNext(1); // the timer's watch starts a sweep step that waits on its first read
      seen[0]!.fn();
      await new Promise((r) => setTimeout(r, 50));
      w.scheduler.stop("test");
    };
    let ended = false;
    const run = w.scheduler.run().then(() => { ended = true; });
    await new Promise((r) => setTimeout(r, 400));
    expect(seen).toHaveLength(1);
    expect(seen[0]!.ms).toBe(60_000);
    expect(seen[0]!.stopped).toBe(true);
    expect(ended).toBe(false);
    expect(stops).toEqual([]);
    release();
    await run;
    expect(stops).toEqual(["test"]);
    expect(await w.kinds("disk-sweep-urgent")).not.toEqual([]);
  }, 60_000);
});

describe("a full-disk pause (spec 503 AC-2, AC-6)", () => {
  it("logs host-paused, disk-sweep-triggered and disk-sweep-urgent in order before the held tick ends", async () => {
    const w = await world();
    const { tick } = await w.heldTick();
    w.space.tmp = EMPTY;
    w.setProbe("ENOSPC");
    expect(await w.deps.host!.onTransient("ENOSPC", "write failed")).toBe(true);
    await w.scheduler.sweepIdle();
    const order = (await w.service()).map((r) => r.kind).filter((k) => ["host-paused", "disk-sweep-triggered", "disk-sweep-urgent"].includes(k));
    expect(order).toEqual(["host-paused", "disk-sweep-triggered", "disk-sweep-urgent"]);
    expect((await w.kinds("disk-sweep-triggered"))[0]).toMatchObject({ trigger: "host-paused", cause: "ENOSPC" });
    expect((await w.kinds("disk-sweep-urgent"))[0]).toMatchObject({ path: w.tmp });
    w.hold.release();
    await tick;
  }, 60_000);

  it("starts no sweep for a pause with another cause", async () => {
    const w = await world();
    const { tick } = await w.heldTick();
    w.space.tmp = EMPTY;
    w.setProbe("EAI_AGAIN");
    expect(await w.deps.host!.onTransient("EAI_AGAIN", "dns")).toBe(true);
    await w.scheduler.sweepIdle();
    expect(await w.kinds("host-paused")).toHaveLength(1);
    expect(await w.kinds("disk-sweep-triggered")).toEqual([]);
    expect(await w.kinds("disk-sweep-urgent")).toEqual([]);
    w.hold.release();
    await tick;
  }, 60_000);

  it("starts no sweep under a recovery hold or after stop()", async () => {
    const w = await world();
    w.space.tmp = EMPTY;
    w.scheduler.stop("test");
    await w.deps.host!.pauseFor("ENOSPC", "x");
    await w.scheduler.sweepIdle();
    expect(await w.kinds("host-paused")).toHaveLength(1);
    expect(await w.kinds("disk-sweep-triggered")).toEqual([]);
  });

  it("queues one sweep for pauses that come while a step runs, and never overlaps two steps", async () => {
    const w = await world();
    w.space.tmp = EMPTY;
    w.space.root = EMPTY;
    const release = w.gateAfterNext(1); // the watch's read passes; the sweep step's first read waits
    const watch = w.scheduler.watchSpace();
    await new Promise((r) => setTimeout(r, 20));
    // a pause begins while the watch's step runs
    await w.deps.host!.pauseFor("ENOSPC", "x");
    expect(await w.kinds("disk-sweep-triggered")).toHaveLength(2);
    release();
    await watch;
    await w.scheduler.sweepIdle();
    expect(w.reads.maxInFlight).toBe(1);
    expect((await w.kinds("disk-sweep-urgent")).length).toBe(4);
  });
});

describe("one sweep in a tick (spec 503 AC-3, AC-7)", () => {
  it("a tick that pauses for the write floor runs one sweep step: the pause's", async () => {
    const w = await world();
    w.space.root = { bytes: 10 * 2 ** 20, inodes: 50 };
    await w.scheduler.tick();
    await w.scheduler.sweepIdle();
    expect(await w.kinds("host-paused")).toHaveLength(1);
    expect(await w.kinds("disk-sweep-triggered")).toEqual([expect.objectContaining({ trigger: "host-paused", cause: "ENOSPC" })]);
    expect(await w.kinds("disk-sweep-urgent")).toEqual([expect.objectContaining({ path: w.paths.root })]);
    expect(await w.actions()).toHaveLength(1);
  }, 60_000);

  it("a watch sweep that starts before the tick's sweep step serves it", async () => {
    const w = await world();
    w.space.tmp = EMPTY;
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let entered = false;
    w.deps.scanChildren = async () => { entered = true; await gate; };
    const tick = w.scheduler.tick();
    for (let i = 0; i < 2000 && !entered; i++) await new Promise((r) => setTimeout(r, 5));
    expect(entered).toBe(true);
    await w.scheduler.watchSpace();
    release();
    const info = await tick;
    await w.scheduler.sweepIdle();
    expect(info.errors.filter((e) => e.startsWith("sweep:"))).toEqual([]);
    expect(await w.kinds("disk-sweep-urgent")).toEqual([expect.objectContaining({ path: w.tmp })]);
    expect(await w.actions()).toHaveLength(1);
  }, 60_000);

  it("a step still running from before the tick is waited for, and the tick then runs its own", async () => {
    const w = await world();
    w.space.tmp = EMPTY;
    w.space.root = EMPTY;
    const release = w.gateAfterNext(1);
    const watch = w.scheduler.watchSpace();
    await new Promise((r) => setTimeout(r, 20));
    const tick = w.scheduler.tick();
    await new Promise((r) => setTimeout(r, 50));
    release();
    await watch;
    const info = await tick;
    expect(info.errors).toEqual([]);
    expect((await w.kinds("disk-sweep-urgent")).length).toBeGreaterThanOrEqual(4);
  }, 60_000);
});

describe("failures of a sweep step (spec 503 AC-4)", () => {
  it("logs the failure of a step outside a tick and never throws; the tick's step it serves reports it in errors", async () => {
    const w = await world();
    w.space.tmp = EMPTY;
    mkdirSync(w.paths.diskSweep); // a report that cannot be written or read fails the step
    await expect(w.scheduler.watchSpace()).resolves.toBeUndefined();
    const failed = (await w.kinds("error")).filter((r) => String(r.error).startsWith("sweep: "));
    expect(failed).toHaveLength(1);
    // a failing step started since the tick began is in the tick's errors
    w.setNow(new Date(T0.getTime() + 5 * SPACE_WATCH_MS));
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let entered = false;
    w.deps.scanChildren = async () => { entered = true; await gate; };
    const tick = w.scheduler.tick();
    for (let i = 0; i < 2000 && !entered; i++) await new Promise((r) => setTimeout(r, 5));
    await w.scheduler.watchSpace();
    release();
    const info = await tick;
    expect(info.errors.filter((e) => e.startsWith("sweep: "))).toHaveLength(1);
    expect(readFileSync(w.paths.serviceLog, "utf8")).toContain("sweep: ");
  }, 60_000);
});
