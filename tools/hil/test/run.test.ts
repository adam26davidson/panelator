import { existsSync as exists, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { consoleMarker, CUT_LINE, restoredLine, restoreFailedLine, RESTORE_LOG_LIMIT, schemaErrors } from "../src/result.ts";
import { readLastGood } from "../src/last-good.ts";
import type { LinkProbe } from "../src/link.ts";
import { deriveKind, runHil, type RunInput } from "../src/run.ts";
import { readCount, writeCount, type Count } from "../src/soak-count.ts";
import { summaryOf } from "../src/check.ts";
import { suite } from "../src/suite/index.ts";
import { banner, bootLines, HOST_MS, longConsole, makeBuild, lengthened, MAIN_SHA, netStatus, networkLines, NET, rig, SHA, spikeSample, status, switchedProbe, TIME_RULE_ZONE, timeLine, tzLine } from "./fakes.ts";

const input = (over: Partial<RunInput> = {}): RunInput => ({ kind: "pr", sha: SHA, runId: 9, buildDir: makeBuild(), ...over });
const BOARD = "/dev/serial/by-id/usb-1a86_USB_Serial-if00-port0";

describe("a flashing run (AC-12)", () => {
  it("is absent when no board is found, flashing nothing", async () => {
    const r = rig([], { ports: ["usb-FIBOCOM_L850"] });
    const res = await runHil(input(), r.deps);
    expect(res).toMatchObject({ outcome: "absent", board: { status: "absent" } });
    expect(res.reason).toMatch(/looked for/);
    expect(r.flasher.calls).toEqual([]);
    expect(r.serial.opens).toEqual([]);
  });

  it("is bricked when download mode cannot be entered twice", async () => {
    const r = rig([]);
    r.flasher.chip = [false, false];
    const res = await runHil(input(), r.deps);
    expect(res).toMatchObject({ outcome: "bricked", board: { status: "bricked" }, reason: "download mode could not be entered" });
    expect(r.flasher.calls).toEqual(["chip", "chip"]);
  });

  it("tries download mode a second time before declaring it", async () => {
    const r = rig([bootLines(SHA)]);
    r.flasher.chip = [false, true];
    expect((await runHil(input(), r.deps)).outcome).toBe("pass");
  });

  it("passes on a pr, with no last-good image and so no flash back; the board holds the last status line", async () => {
    const r = rig([bootLines(SHA)]);
    const res = await runHil(input(), r.deps);
    expect(res).toMatchObject({
      outcome: "pass", kind: "pr", sha: SHA, run_id: 9,
      board: { status: "ok", firmware_sha: SHA, uptime_s: 29, resets: 0, free_heap: 200000, free_psram: 8000000 },
      tests: [
        { name: "boot-banner", status: "pass" },
        { name: "panel-boot", status: "pass" },
        { name: "runtime-boot", status: "pass" },
        { name: "golden-frames", status: "pass" },
        { name: "call-budget", status: "pass" },
        { name: "declaration-imports", status: "pass" },
        { name: "frame-rate", status: "pass" },
        { name: "runtime-steady", status: "pass" },
        { name: "wifi-join", status: "pass" },
        { name: "net-cores", status: "pass" },
        { name: "relay-connect", status: "pass" },
        { name: "relay-traffic", status: "pass" },
        { name: "relay-reconnect", status: "pass" },
        { name: "spike-load", status: "pass" },
        { name: "screen-hello", status: "pass" },
        { name: "screen-apply", status: "pass" },
        { name: "screen-repush", status: "pass" },
        { name: "screen-refused", status: "pass" },
        { name: "screen-offline", status: "pass" },
        { name: "asset-store", status: "pass" },
        { name: "asset-offline", status: "pass" },
        { name: "asset-no-space", status: "pass" },
        { name: "asset-drop", status: "pass" },
        { name: "identity-created", status: "pass" },
        { name: "identity-kept", status: "pass" },
        { name: "claim-code", status: "pass" },
        { name: "reset-relay", status: "pass" },
        { name: "claim-claimed", status: "pass" },
        { name: "reset-button", status: "pass" },
        { name: "time-set", status: "pass" },
        { name: "time-rule", status: "pass" },
        { name: "time-cert-dates", status: "pass" },
        { name: "portal-screen", status: "pass" },
        { name: "portal-join", status: "pass" },
        { name: "provision-claim-push", status: "skip" },
        { name: "internal-ram", status: "pass" },
      ],
    });
    expect(r.flasher.calls.filter((c) => c.startsWith("flash"))).toHaveLength(1);
    expect(r.serial.opens.slice(0, 2)).toEqual([{ port: BOARD, options: { reset: false } }, { port: BOARD, options: { reset: true } }]);
    expect(res.before).toEqual({ firmware_sha: null, resets: null });
    expect(res.log).toContain("ESP-ROM:esp32s3-20210327");
    expect(readLastGood(r.cache)).toBeNull();
    expect(r.written).toHaveLength(1);
  });

  it("retains reset-button's actual write-back readiness across the three time tests", async () => {
    const lines = bootLines(SHA);
    const button = lines.findIndex((l) => l.startsWith("panelator reset source=button"));
    expect(button).toBeGreaterThanOrEqual(0);
    const ready = lines.findIndex((l, i) => i > button && l.startsWith("panelator net config=ok"));
    expect(ready).toBeGreaterThan(button);
    lines.splice(ready, 1);
    const r = rig([lines]);
    const res = await runHil(input(), r.deps);
    expect(res.tests.find((t) => t.name === "reset-button")?.status).toBe("pass");
    for (const name of ["time-set", "time-rule", "time-cert-dates"]) expect(res.tests.find((t) => t.name === name)?.status).toBe("pass");
    expect(res.tests.find((t) => t.name === "portal-screen")).toMatchObject({ status: "fail", message: expect.stringContaining("after reset-button's write-back") });
    expect(r.serial.holds).toHaveLength(2); // short and long of reset-button only; no portal-screen hold
  });

  it("stores the last-good image on a passing main run only", async () => {
    const r = rig([bootLines(SHA)]);
    await runHil(input({ kind: "main" }), r.deps);
    expect(readLastGood(r.cache)?.commit).toBe(SHA);
    const p = rig([bootLines(SHA)]);
    await runHil(input({ kind: "pr" }), p.deps);
    expect(readLastGood(p.cache)).toBeNull();
  });

  it.each(["hil-interp", "hil-interp-spike-plus5", "hil-interp-b16000"])(
    "never stores the image of the check %s, whatever the kind: the last-good image is flashed back (spec 191 AC-6)",
    async (checkName) => {
      const r = rig([bootLines(SHA), [banner(MAIN_SHA), status(MAIN_SHA, 11)]], { lastGood: MAIN_SHA });
      const res = await runHil(input({ kind: "main", checkName }), r.deps);
      expect(res).toMatchObject({ outcome: "pass", board: { firmware_sha: MAIN_SHA } });
      expect(readLastGood(r.cache)?.commit).toBe(MAIN_SHA);
      expect(r.flasher.calls.at(-1)).toMatch(/^flash:.*last-good$/);
    },
  );

  it("never stores an aot image: a passing main run flashes the last-good image back (spec 128 AC-13)", async () => {
    const r = rig([bootLines(SHA, "aot"), [banner(MAIN_SHA), status(MAIN_SHA, 11)]], { lastGood: MAIN_SHA });
    const res = await runHil(input({ kind: "main", mode: "aot", checkName: "hil-aot" }), r.deps);
    expect(res).toMatchObject({ outcome: "pass", board: { firmware_sha: MAIN_SHA } });
    expect(readLastGood(r.cache)?.commit).toBe(MAIN_SHA);
    expect(r.flasher.calls.at(-1)).toMatch(/^flash:.*last-good$/);
    const none = rig([bootLines(SHA, "aot")]);
    await runHil(input({ kind: "main", mode: "aot", checkName: "hil-aot" }), none.deps);
    expect(readLastGood(none.cache)).toBeNull();
  });

  it("flashes the last-good image back after a pr run and reads the board after it", async () => {
    const r = rig([bootLines(SHA), [banner(MAIN_SHA), status(MAIN_SHA, 11)]], { lastGood: MAIN_SHA });
    const res = await runHil(input(), r.deps);
    expect(res.outcome).toBe("pass");
    expect(r.flasher.calls).toEqual(["chip", expect.stringMatching(/^flash:.*hil-build/), expect.stringMatching(/^flash:.*last-good$/)]);
    expect(res.board).toMatchObject({ status: "ok", firmware_sha: MAIN_SHA, uptime_s: 11 });
  });

  it("is bricked when the flash back gives no banner", async () => {
    const r = rig([bootLines(SHA), []], { lastGood: MAIN_SHA });
    const res = await runHil(input(), r.deps);
    expect(res).toMatchObject({ outcome: "bricked", board: { status: "bricked" } });
  });

  it("fails a failed test on a booted board, and a failed main run puts the old last-good back", async () => {
    const r = rig([[banner(SHA, { flash: 4, psram: 8 }), status(SHA)], [banner(MAIN_SHA), status(MAIN_SHA)]], { lastGood: MAIN_SHA });
    const res = await runHil(input({ kind: "main" }), r.deps);
    expect(res.outcome).toBe("fail");
    expect(res.tests[0]).toMatchObject({ name: "boot-banner", status: "fail" });
    expect(res.tests[0]!.message).toContain("flash_mb 4");
    expect(readLastGood(r.cache)?.commit).toBe(MAIN_SHA);
    expect(res.board.firmware_sha).toBe(MAIN_SHA);
  });

  it("restores the last-good image when the image under test gives no banner: fail, board ok", async () => {
    const r = rig([[], [banner(MAIN_SHA), status(MAIN_SHA)]], { lastGood: MAIN_SHA });
    const res = await runHil(input(), r.deps);
    expect(res).toMatchObject({ outcome: "fail", board: { status: "ok", firmware_sha: MAIN_SHA } });
    expect(res.tests[0]!.message).toMatch(/did not boot.*restored/);
    expect(res.tests[0]!.message).toContain(MAIN_SHA);
  });

  it("is bricked when the restore does not boot either, or its flash fails", async () => {
    const a = rig([[], []], { lastGood: MAIN_SHA });
    expect((await runHil(input(), a.deps)).outcome).toBe("bricked");
    const b = rig([[]], { lastGood: MAIN_SHA });
    b.flasher.flashes = [true, false];
    const res = await runHil(input(), b.deps);
    expect(res).toMatchObject({ outcome: "bricked", board: { status: "bricked" } });
  });

  it("with no last-good image: fail when download mode answers, bricked when it does not", async () => {
    const a = rig([[]]);
    const res = await runHil(input(), a.deps);
    expect(res).toMatchObject({ outcome: "fail", board: { status: "ok", firmware_sha: SHA } });
    expect(res.tests[0]!.message).toMatch(/no last-good image exists yet/);
    const b = rig([[]]);
    b.flasher.chip = [true, false];
    const res2 = await runHil(input(), b.deps);
    expect(res2.outcome).toBe("bricked");
  });

  it("treats a failed flash of the image under test as not booting", async () => {
    const r = rig([[banner(MAIN_SHA), status(MAIN_SHA)]], { lastGood: MAIN_SHA });
    r.flasher.flashes = [false];
    const res = await runHil(input(), r.deps);
    expect(res).toMatchObject({ outcome: "fail", board: { firmware_sha: MAIN_SHA } });
  });

  it("counts a test that throws as a failed test, not a failed harness", async () => {
    const r = rig([bootLines(SHA)]);
    r.deps.tests = [{ name: "boom", run: async () => { throw new Error("kaboom"); } }, { name: "later", run: async () => ({ status: "skip" }) }];
    const res = await runHil(input(), r.deps);
    expect(res.outcome).toBe("fail");
    expect(res.tests.map((t) => [t.name, t.status])).toEqual([["boom", "fail"], ["later", "skip"]]);
    expect(res.tests[0]!.message).toContain("kaboom");
  });

  it("passes when every test passed or was skipped", async () => {
    const r = rig([bootLines(SHA)]);
    r.deps.tests = [{ name: "a", run: async () => ({ status: "pass" }) }, { name: "b", run: async () => ({ status: "skip" }) }];
    expect((await runHil(input(), r.deps)).outcome).toBe("pass");
  });
});

describe("the log of a flash back (spec 262)", () => {
  const long = (): string[] => [...bootLines(SHA), ...Array.from({ length: 600 }, (_, i) => `console line ${i} ${"y".repeat(80)}`), status(SHA, 40)];
  const lines = (log: string): string[] => log.split("\n").filter((l) => l !== "");
  it("marks the console, leaves the restore out and ends with the flashed-back line (AC-1, AC-2)", async () => {
    const r = rig([bootLines(SHA), [banner(MAIN_SHA), status(MAIN_SHA, 11)]], { lastGood: MAIN_SHA });
    const res = await runHil(input(), r.deps);
    const l = lines(res.log);
    expect(l.filter((x) => x === consoleMarker(SHA))).toHaveLength(1);
    expect(l.indexOf(consoleMarker(SHA))).toBeLessThan(l.findIndex((x) => x.includes("ESP-ROM")));
    expect(l.at(-1)).toBe(restoredLine(MAIN_SHA));
    expect(res.log).not.toContain(banner(MAIN_SHA));
    expect(res.log).not.toContain(status(MAIN_SHA, 11));
  });
  it("keeps the head of a long console (AC-4)", async () => {
    const r = rig([long(), [banner(MAIN_SHA), status(MAIN_SHA, 11)]], { lastGood: MAIN_SHA });
    const res = await runHil(input(), r.deps);
    expect(res.log.startsWith(`${consoleMarker(SHA)}\n`)).toBe(true);
    expect(res.log).toContain(banner(SHA));
    expect(res.log.split(CUT_LINE)).toHaveLength(2);
    expect(lines(res.log).at(-1)).toBe(restoredLine(MAIN_SHA));
    expect(res.log).not.toContain(banner(MAIN_SHA));
    expect(Buffer.byteLength(res.log)).toBeLessThanOrEqual(32768);
    expect(schemaErrors(res)).toBeNull();
  });
  it("keeps the failed restore's tail (AC-5)", async () => {
    const r = rig([bootLines(SHA), []], { lastGood: MAIN_SHA });
    const res = await runHil(input(), r.deps);
    expect(res.outcome).toBe("bricked");
    const i = res.log.indexOf(restoreFailedLine(MAIN_SHA));
    expect(res.log.startsWith(`${consoleMarker(SHA)}\n`)).toBe(true);
    expect(i).toBeGreaterThan(0);
    expect(Buffer.byteLength(res.log.slice(i))).toBeLessThanOrEqual(RESTORE_LOG_LIMIT + 200);
  });
  it("marks an image that gives no banner, then the restore line", async () => {
    const r = rig([[], [banner(MAIN_SHA), status(MAIN_SHA)]], { lastGood: MAIN_SHA });
    const l = lines((await runHil(input(), r.deps)).log);
    expect(l).toContain(consoleMarker(SHA));
    expect(l.at(-1)).toBe(restoredLine(MAIN_SHA));
  });
  it("writes no marker when the flash fails", async () => {
    const r = rig([[]], { lastGood: MAIN_SHA });
    r.flasher.flashes = [false];
    expect((await runHil(input(), r.deps)).log).not.toContain("--- hil: console of");
  });
  it("marks a passed main hil run, which stores and has no flash back line", async () => {
    const r = rig([bootLines(SHA)]);
    const res = await runHil(input({ kind: "main" }), r.deps);
    expect(res.log).toContain(consoleMarker(SHA));
    expect(res.log).not.toContain("was flashed back");
  });
  it("leaves a soak run's log without a marker", async () => {
    const r = rig([], { passive: [[status(MAIN_SHA, 700)]] });
    expect((await runHil(input({ kind: "soak", buildDir: null }), r.deps)).log).not.toContain("--- hil:");
  });
});

describe("a soak run (AC-15)", () => {
  it("reads a status line without flashing, resetting or querying", async () => {
    const r = rig([], { passive: [[status(MAIN_SHA, 700)]] });
    const res = await runHil(input({ kind: "soak", buildDir: null }), r.deps);
    expect(res).toMatchObject({ outcome: "pass", kind: "soak", board: { status: "ok", firmware_sha: MAIN_SHA, uptime_s: 700 } });
    expect(res.tests).toMatchObject([{ name: "status-line", status: "pass" }]);
    expect(r.flasher.calls).toEqual([]);
    expect(r.serial.opens).toEqual([{ port: BOARD, options: { reset: false } }]);
  });
  it("fails, board ok, other fields null, without a status line in 20 s; never bricked", async () => {
    const r = rig([], { passive: [["noise"]] });
    const res = await runHil(input({ kind: "soak", buildDir: null }), r.deps);
    expect(res).toMatchObject({ outcome: "fail", board: { status: "ok", firmware_sha: null, uptime_s: null, resets: null } });
    expect(res.tests).toMatchObject([{ name: "status-line", status: "fail" }]);
    expect(r.flasher.calls).toEqual([]);
  });
  it("is absent without a board", async () => {
    const r = rig([], { ports: [] });
    const res = await runHil(input({ kind: "soak", buildDir: null }), r.deps);
    expect(res.outcome).toBe("absent");
    expect(r.flasher.calls).toEqual([]);
  });
});

describe("a read with no status line names the last-good image (spec 421 AC-1)", () => {
  const named = { status: "ok", firmware_sha: MAIN_SHA, uptime_s: null, resets: null, free_heap: null, free_psram: null };
  it("case 1: a soak run with a last-good image names its commit", async () => {
    const r = rig([], { lastGood: MAIN_SHA, passive: [["noise"]] });
    const res = await runHil(input({ kind: "soak", buildDir: null }), r.deps);
    expect(res.outcome).toBe("fail");
    expect(res.board).toEqual(named);
    expect(res.tests).toEqual([{
      name: "status-line", status: "fail", duration_ms: expect.any(Number),
      message: `no status line within 20 s; board.firmware_sha names the last-good image ${MAIN_SHA}, the image the harness last put on the board`,
    }]);
    expect(r.flasher.calls).toEqual([]);
    expect(schemaErrors(res)).toBeNull();
  });
  it("case 2: without a last-good image firmware_sha stays null", async () => {
    const r = rig([], { passive: [["noise"]] });
    const res = await runHil(input({ kind: "soak", buildDir: null }), r.deps);
    expect(res.board).toEqual({ ...named, firmware_sha: null });
    expect(res.tests).toMatchObject([{ name: "status-line", status: "fail", message: "no status line within 20 s" }]);
  });
  it("case 3: a status line decides firmware_sha whatever the last-good image is", async () => {
    expect(SHA).not.toBe(MAIN_SHA);
    const r = rig([], { lastGood: MAIN_SHA, passive: [[status(SHA, 700)]] });
    const res = await runHil(input({ kind: "soak", buildDir: null }), r.deps);
    expect(res.outcome).toBe("pass");
    expect(res.board.firmware_sha).toBe(SHA);
  });
  it("case 4: a run whose build failed names the last-good image too", async () => {
    const runUrl = "https://github.com/o/r/actions/runs/9";
    const r = rig([], { lastGood: MAIN_SHA, passive: [["noise"]] });
    const res = await runHil(input({ kind: "pr", buildDir: null, buildFailed: { runUrl } }), r.deps);
    expect(res.outcome).toBe("fail");
    expect(res.board).toEqual(named);
    expect(res.tests).toHaveLength(1);
    expect(res.tests[0]).toMatchObject({ name: "build", status: "fail" });
    expect(res.tests[0]!.message).toContain(runUrl);
    expect(r.flasher.calls).toEqual([]);
  });
});

describe("the other results", () => {
  it("a failed build reads the board like a soak run and posts one failed test naming the run", async () => {
    const r = rig([], { passive: [[status(MAIN_SHA)]] });
    const res = await runHil(input({ buildDir: null, buildFailed: { runUrl: "https://github.com/o/r/actions/runs/9" } }), r.deps);
    expect(res).toMatchObject({ outcome: "fail", board: { status: "ok", firmware_sha: MAIN_SHA } });
    expect(res.tests).toHaveLength(1);
    expect(res.tests[0]).toMatchObject({ name: "build", status: "fail" });
    expect(res.tests[0]!.message).toContain("https://github.com/o/r/actions/runs/9");
    expect(r.flasher.calls).toEqual([]);
  });

  it("an error mid-run becomes a failed 'harness' test with the board read so far", async () => {
    const r = rig([bootLines(SHA)]);
    r.flasher.throwOnFlash = true;
    const res = await runHil(input(), r.deps);
    expect(res).toMatchObject({ outcome: "fail", tests: [{ name: "harness", status: "fail", message: "docker exploded" }] });
  });

  it("fails with 'board-lock' when the lock is not free in 15 minutes, flashing nothing", async () => {
    const r = rig([bootLines(SHA)]);
    writeFileSync(join(r.cache, "board.lock"), JSON.stringify({ pid: 1, at: r.clock.t }));
    const res = await runHil(input(), r.deps);
    expect(res).toMatchObject({ outcome: "fail", tests: [{ name: "board-lock", status: "fail" }] });
    expect(r.clock.t).toBeGreaterThanOrEqual(1_000_000 + 15 * 60_000);
    expect(r.flasher.calls).toEqual([]);
    expect(r.serial.opens).toEqual([]);
  });

  it("holds the lock until the result is written, then releases it", async () => {
    const r = rig([bootLines(SHA)]);
    let heldWhileWriting = false;
    const write = r.deps.writeResult;
    r.deps.writeResult = (x) => {
      heldWhileWriting = require_exists(join(r.cache, "board.lock"));
      write(x);
    };
    await runHil(input(), r.deps);
    expect(heldWhileWriting).toBe(true);
    expect(require_exists(join(r.cache, "board.lock"))).toBe(false);
  });

  it("derives the kind from the event, the ref and the soak input", () => {
    expect(deriveKind("pull_request", "refs/pull/1/merge", false)).toBe("pr");
    expect(deriveKind("push", "refs/heads/main", false)).toBe("main");
    expect(deriveKind("schedule", "refs/heads/main", false)).toBe("soak");
    expect(deriveKind("workflow_dispatch", "refs/heads/main", true)).toBe("soak");
    expect(deriveKind("workflow_dispatch", "refs/heads/main", false)).toBe("main");
    expect(deriveKind("workflow_dispatch", "refs/heads/issue-428", false)).toBe("pr");
  });

  it("cuts a huge log to 32 KB and still validates", async () => {
    const r = rig([[...Array.from({ length: 400 }, (_, i) => `noise line number ${i} ${"x".repeat(250)}`), ...bootLines(SHA)]]);
    const res = await runHil(input(), r.deps);
    expect(Buffer.byteLength(res.log)).toBeLessThanOrEqual(32768);
    expect(res.log).toContain(status(SHA));
  });
});

import { existsSync } from "node:fs";
function require_exists(p: string): boolean {
  return existsSync(p);
}
void mkdtempSync;
void tmpdir;

describe("the link of a run, and outcome rig (spec 276 AC-2, AC-6, AC-7)", () => {
  const caused = { status: "fail" as const, message: "link degraded: rx rose by 1", cause: "link" as const };
  /** A probe on the run's own clock: one byte a millisecond, and a new connection (bytes_sent from 0) from 2.5 s on. */
  const probeFor = (r: ReturnType<typeof rig>, log: number[] = []): LinkProbe => async () => {
    const ms = r.clock.t;
    log.push(ms);
    return { rtt_ms: 7, bytes_sent: ms < 2_500_000 ? ms % 1000000 : ms - 2_500_000, bytes_retrans: 0 };
  };
  const sampling = (wait: number) => ({
    name: "sampling",
    run: async (board: import("../src/board.ts").Board) => {
      await board.waitForLine(/^panelator wifi state=up /, board.config.timeouts_s.wifi * 1000);
      board.link.start(8443);
      await board.waitForLine(/(?!)/, wait);
      return caused;
    },
  });

  it.each([0, 13, 100])("samples once a second from start, and carries the summary with the host and the rssi (%i filler lines)", async (n) => {
    const r = rig([lengthened(bootLines(SHA), n)]);
    const asked: number[] = [];
    r.deps.network!.probe = probeFor(r, asked);
    r.deps.network!.hostKind = () => "wifi";
    r.deps.tests = [{ name: "before", run: async () => { await new Promise((ok) => setTimeout(ok, 0)); return { status: "pass" }; } }, sampling(3500)];
    const res = await runHil(input(), r.deps);
    expect(asked).toHaveLength(4);
    expect(asked.slice(1).map((t, i) => t - asked[i]!)).toEqual([1000, 1000, 1000]);
    expect(res.link).toEqual({ samples: 4, bytes_sent: expect.any(Number), bytes_retrans: 0, rtt_ms_max: 7, host: "wifi", rssi: -51 });
    expect(schemaErrors(res)).toBeNull();
  });

  it.each([0, 13, 100])("samples nothing before relay-connect starts it, and nothing without a rig (%i filler lines)", async (n) => {
    const r = rig([lengthened(bootLines(SHA), n)]);
    const asked: number[] = [];
    r.deps.network!.probe = probeFor(r, asked);
    r.deps.tests = [{ name: "idle", run: async (b) => { await b.waitForLine(/^panelator wifi state=up /, b.config.timeouts_s.wifi * 1000); await b.waitForLine(/(?!)/, 5000); return { status: "pass" }; } }];
    const res = await runHil(input(), r.deps);
    expect(asked).toEqual([]);
    expect(res.link).toMatchObject({ samples: 0, bytes_sent: 0, bytes_retrans: 0, rtt_ms_max: null, host: "unknown", rssi: -51 });
    const none = rig([bootLines(SHA)]);
    delete none.deps.network;
    const plain = await runHil(input(), none.deps);
    expect(plain).not.toHaveProperty("link");
    expect(schemaErrors(plain)).toBeNull();
  });

  it("sums the rises of one connection and starts a new one when bytes_sent falls", async () => {
    const r = rig([bootLines(SHA)]);
    let n = 0;
    const sent = [100, 600, 50, 250];
    r.deps.network!.probe = async () => ({ rtt_ms: 3 + n, bytes_sent: sent[n]!, bytes_retrans: [0, 10, 0, 4][n++]! });
    r.deps.tests = [sampling(3500)];
    const res = await runHil(input(), r.deps);
    expect(res.link).toMatchObject({ samples: 4, bytes_sent: 700, bytes_retrans: 14, rtt_ms_max: 6 });
  });

  it("ends a wait at once when the serial stream has ended while sampling", async () => {
    const r = rig([bootLines(SHA)]);
    r.deps.network!.probe = async () => null;
    let ended = false;
    const open = r.serial.open.bind(r.serial);
    r.serial.open = async (port, options) => {
      const session = await open(port, options);
      return { ...session, nextLine: (ms) => (ended ? Promise.resolve(null) : session.nextLine(ms)) };
    };
    let took = -1;
    r.deps.tests = [{ name: "ended", run: async (b) => {
      b.link.start(8443);
      ended = true;
      const t0 = b.now();
      const line = await b.waitForLine(/(?!)/, 10_000);
      took = b.now() - t0;
      return line === null && took < 10_000 ? { status: "pass" } : { status: "fail", message: "waited" };
    } }];
    const res = await runHil(input(), r.deps);
    expect(res.outcome).toBe("pass");
    expect(took).toBeLessThan(10_000);
  });

  it("is not failed by a probe that throws or answers null", async () => {
    const r = rig([bootLines(SHA)]);
    let n = 0;
    r.deps.network!.probe = async () => {
      if (n++ % 2) throw new Error("ss exploded");
      return null;
    };
    r.deps.tests = [{ name: "sampling", run: async (b) => { b.link.start(8443); await b.waitForLine(/(?!)/, 3500); return { status: "pass" }; } }];
    const res = await runHil(input(), r.deps);
    expect(res.outcome).toBe("pass");
    expect(res.link?.samples).toBe(0);
  });

  it("is rig when every failed test has cause link: summary, no stored image, the last-good image flashed back", async () => {
    const r = rig([bootLines(SHA), [banner(MAIN_SHA), status(MAIN_SHA, 11)]], { lastGood: MAIN_SHA });
    r.deps.tests = [{ name: "a", run: async () => ({ status: "pass" }) }, { name: "relay-traffic", run: async () => caused }, { name: "c", run: async () => ({ status: "skip" }) }];
    const res = await runHil(input({ kind: "main" }), r.deps);
    expect(res).toMatchObject({ outcome: "rig", board: { firmware_sha: MAIN_SHA } });
    expect(res.tests[1]).toMatchObject({ status: "fail", cause: "link" });
    expect(res.tests[0]).not.toHaveProperty("cause");
    expect(readLastGood(r.cache)?.commit).toBe(MAIN_SHA);
    expect(r.flasher.calls.at(-1)).toMatch(/^flash:.*last-good$/);
    expect(schemaErrors(res)).toBeNull();
    const lone = rig([bootLines(SHA)]);
    lone.deps.tests = [{ name: "relay-traffic", run: async () => caused }];
    await runHil(input({ kind: "main" }), lone.deps);
    expect(readLastGood(lone.cache)).toBeNull();
  });

  it("is rig when spike-load alone fails with cause link (spec 432 AC-3)", async () => {
    const spike = Array.from({ length: 25 }, (_, k) => spikeSample(SHA, 55 + 5 * k, 55 + 5 * k >= 100 ? { tx: 100 } : {})).flat();
    const lines = [...bootLines(SHA).slice(0, -networkLines(SHA).length), ...networkLines(SHA, { spike })];
    const r = rig([lines]);
    const p = switchedProbe();
    r.deps.network!.probe = p.probe(r.clock);
    r.deps.tests = suite.map((t) => (t.name === "spike-load" ? { name: t.name, run: async (b) => { p.degrade(r.clock); return t.run(b); } } : t));
    const res = await runHil(input(), r.deps);
    expect(res.outcome).toBe("rig");
    expect(res.tests.filter((t) => t.status === "fail").map((t) => [t.name, t.cause])).toEqual([["spike-load", "link"]]);
    expect(summaryOf(res)).toContain("spike-load: fail [link] (");
    expect(res.tests.find((t) => t.name === "screen-hello")).toMatchObject({ status: "skip", message: expect.stringContaining("spike-load did not pass") });
    expect(schemaErrors(res)).toBeNull();
  });

  it("is fail when one failed test has a cause and another has none", async () => {
    const r = rig([bootLines(SHA)]);
    r.deps.tests = [{ name: "a", run: async () => caused }, { name: "b", run: async () => ({ status: "fail", message: "wrong" }) }];
    const res = await runHil(input(), r.deps);
    expect(res.outcome).toBe("fail");
    expect(res.tests.map((t) => t.cause)).toEqual(["link", undefined]);
  });
});

describe("the carried soak count (spec 255 AC-1 to AC-4, AC-6)", () => {
  const L = MAIN_SHA;
  const N = "c".repeat(40);
  const line = (sha: string, resets: number, up = 700) => netStatus(sha, up, { resets });
  const back = (sha = L, resets = 0) => [banner(sha), line(sha, resets, 11)];
  const counted = (cache: string): Count | null => {
    const c = readCount(cache);
    return c.state === "ok" ? c.count : null;
  };
  const seed = (cache: string, count: Count): void => writeCount(cache, count);

  it("reads the board after the port is found and before the first chip query, under the lock, and reports it as before", async () => {
    const r = rig([bootLines(SHA)], { passive: [[line(L, 0)]] });
    const lock = `${r.cache}/board.lock`;
    const list = r.deps.ports.list;
    r.deps.ports.list = () => { r.flasher.order.push("port"); return list(); };
    const real = r.deps.serial;
    const lockedAt: boolean[] = [];
    r.deps.serial = { open: async (port, o) => { lockedAt.push(exists(lock)); return real.open(port, o); } };
    const res = await runHil(input(), r.deps);
    expect(r.flasher.order.slice(0, 4)).toEqual(["port", "open:passive", "chip", "flash"]);
    expect(lockedAt[0]).toBe(true);
    expect(res.before).toEqual({ firmware_sha: L, resets: 0 });
    expect(schemaErrors(res)).toBeNull();
  });

  it("carries before as null fields when no status line arrives, and on a bricked run", async () => {
    const r = rig([]);
    r.flasher.chip = [false, false];
    const res = await runHil(input(), r.deps);
    expect(res.outcome).toBe("bricked");
    expect(res.before).toEqual({ firmware_sha: null, resets: null });
  });

  it("carries before on a harness failure", async () => {
    const r = rig([], { passive: [[line(L, 2)]] });
    const res = await runHil(input({ buildDir: null }), r.deps);
    expect(res.tests[0]).toMatchObject({ name: "harness" });
    expect(res.before).toEqual({ firmware_sha: L, resets: 2 });
  });

  it("keeps before in the fallback when the result writer refuses the first result", async () => {
    const r = rig([bootLines(SHA)], { passive: [[line(L, 2)]] });
    const write = r.deps.writeResult;
    let writes = 0;
    r.deps.writeResult = (res) => {
      if (writes++ === 0) throw new Error("refused result");
      write(res);
    };
    const res = await runHil(input(), r.deps);
    expect(res).toMatchObject({ outcome: "fail", before: { firmware_sha: L, resets: 2 }, tests: [{ name: "harness", message: "refused result" }] });
    expect(r.written).toEqual([res]);
    expect(exists(`${r.cache}/board.lock`)).toBe(false);
  });

  it("carries no before in a soak run, a build-failed run or an absent run", async () => {
    const a = rig([], { passive: [[line(L, 0)]] });
    expect((await runHil(input({ kind: "soak", buildDir: null }), a.deps)).before).toBeUndefined();
    const b = rig([], { passive: [[line(L, 0)]] });
    expect((await runHil(input({ buildDir: null, buildFailed: { runUrl: "u" } }), b.deps)).before).toBeUndefined();
    const c = rig([], { ports: [] });
    expect((await runHil(input(), c.deps)).before).toBeUndefined();
  });

  it("a soak run and a build-failed run report the carried count", async () => {
    const a = rig([], { passive: [[line(L, 1)]] });
    seed(a.cache, { sha: L, carried: 4, seen: 0, open: true });
    const res = await runHil(input({ kind: "soak", buildDir: null }), a.deps);
    expect(res.board.resets).toBe(5);
    expect(counted(a.cache)).toEqual({ sha: L, carried: 4, seen: 1, open: true });
    const b = rig([], { passive: [[line(L, 1)]], cache: a.cache });
    expect((await runHil(input({ buildDir: null, buildFailed: { runUrl: "u" } }), b.deps)).board.resets).toBe(5);
  });

  it("reports -1 when the board's count fell below seen, and carries -1 on", async () => {
    const r = rig([], { passive: [[line(L, 1)]] });
    seed(r.cache, { sha: L, carried: 4, seen: 3, open: true });
    expect((await runHil(input({ kind: "soak", buildDir: null }), r.deps)).board.resets).toBe(-1);
    expect(counted(r.cache)).toEqual({ sha: L, carried: -1, seen: 1, open: true });
  });

  it("closes the count with the reported count when the flash begins, and opens it after the flash back", async () => {
    const r = rig([bootLines(SHA), back()], { lastGood: L, passive: [[line(L, 2)]] });
    seed(r.cache, { sha: L, carried: 1, seen: 0, open: true });
    const flash = r.flasher.flash.bind(r.flasher);
    let flashes = 0;
    r.flasher.flash = async (...args: Parameters<typeof flash>) => {
      if (flashes++ === 0) expect(counted(r.cache)).toEqual({ sha: L, carried: 3, seen: 2, open: false });
      return flash(...args);
    };
    const res = await runHil(input(), r.deps);
    expect(res.before).toEqual({ firmware_sha: L, resets: 3 });
    expect(res.board.resets).toBe(3);
    expect(counted(r.cache)).toEqual({ sha: L, carried: 3, seen: 0, open: true });
  });

  it("closes with -1 on no line or another commit's line", async () => {
    for (const passive of [[], [[line(N, 0)]]]) {
      const r = rig([bootLines(SHA), back()], { lastGood: L, passive });
      seed(r.cache, { sha: L, carried: 1, seen: 0, open: true });
      const res = await runHil(input(), r.deps);
      expect(res.board.resets).toBe(-1);
      expect(counted(r.cache)).toEqual({ sha: L, carried: -1, seen: 0, open: true });
    }
  });

  it("leaves the file as it was, but for seen, when the run flashes nothing", async () => {
    const r = rig([], { passive: [[line(L, 2)]] });
    r.flasher.chip = [false, false];
    seed(r.cache, { sha: L, carried: 1, seen: 0, open: true });
    await runHil(input(), r.deps);
    expect(counted(r.cache)).toEqual({ sha: L, carried: 1, seen: 2, open: true });
  });

  it("does not close when a harness error prevents the flash", async () => {
    const r = rig([], { passive: [[line(L, 2)]] });
    seed(r.cache, { sha: L, carried: 1, seen: 0, open: true });
    const res = await runHil(input({ buildDir: null }), r.deps);
    expect(res).toMatchObject({ before: { firmware_sha: L, resets: 3 }, tests: [{ name: "harness" }] });
    expect(counted(r.cache)).toEqual({ sha: L, carried: 1, seen: 2, open: true });
    expect(r.flasher.calls).toEqual([]);
  });

  it("carries before when the flash-back fails, leaving the count closed", async () => {
    const r = rig([bootLines(SHA), []], { lastGood: L, passive: [[line(L, 2)]] });
    seed(r.cache, { sha: L, carried: 1, seen: 0, open: true });
    const res = await runHil(input(), r.deps);
    expect(res).toMatchObject({ outcome: "bricked", before: { firmware_sha: L, resets: 3 } });
    expect(counted(r.cache)).toEqual({ sha: L, carried: 3, seen: 2, open: false });
  });

  it("an in-run restore opens the carried count before reporting its status", async () => {
    const r = rig([[], back()], { lastGood: L, passive: [[line(L, 2)]] });
    seed(r.cache, { sha: L, carried: 1, seen: 0, open: true });
    const res = await runHil(input(), r.deps);
    expect(res).toMatchObject({ outcome: "fail", before: { firmware_sha: L, resets: 3 }, board: { firmware_sha: L, resets: 3 } });
    expect(counted(r.cache)).toEqual({ sha: L, carried: 3, seen: 0, open: true });
  });

  it("changes nothing in a count that is not open, missing or invalid before the flash", async () => {
    const closed = rig([bootLines(SHA)], { passive: [[line(L, 2)]] });
    const c: Count = { sha: L, carried: 1, seen: 0, open: false };
    seed(closed.cache, c);
    await runHil(input(), closed.deps);
    expect(counted(closed.cache)).toEqual(c);
    const none = rig([bootLines(SHA)], { passive: [[line(L, 2)]] });
    await runHil(input(), none.deps);
    expect(exists(`${none.cache}/soak-count.json`)).toBe(false);
    const bad = rig([bootLines(SHA)], { passive: [[line(L, 2)]] });
    writeFileSync(`${bad.cache}/soak-count.json`, "nonsense");
    await runHil(input(), bad.deps);
    expect(readCount(bad.cache)).toEqual({ state: "invalid" });
  });

  it("an invalid file reports every line of the flashed-back image as -1", async () => {
    const r = rig([bootLines(SHA), back()], { lastGood: L, passive: [[line(L, 0)]] });
    writeFileSync(`${r.cache}/soak-count.json`, "nonsense");
    const res = await runHil(input(), r.deps);
    expect(res.board.resets).toBe(-1);
    expect(counted(r.cache)).toEqual({ sha: L, carried: -1, seen: 0, open: true });
  });

  it("opens the count for a passing main hil run's image, and its board count is the board's own", async () => {
    const r = rig([bootLines(SHA)]);
    const res = await runHil(input({ kind: "main" }), r.deps);
    expect(res.board.resets).toBe(0);
    expect(counted(r.cache)).toEqual({ sha: SHA, carried: 0, seen: 0, open: true });
  });

  it("follows the issue's scenario end to end in one cache (AC-6)", async () => {
    const P = "d".repeat(40);
    const cache = mkdtempSync(join(tmpdir(), "hil-cache-"));
    const soak = async (resets: number, sha = SHA) =>
      runHil(input({ kind: "soak", buildDir: null }), rig([], { cache, passive: [[line(sha, resets)]] }).deps);
    const pr = async (before: number) =>
      runHil(input({ sha: P }), rig([bootLines(P), back(SHA)], { cache, passive: [[line(SHA, before)]] }).deps);

    const stored = await runHil(input({ kind: "main", sha: SHA }), rig([bootLines(SHA)], { cache }).deps);
    expect(stored.outcome).toBe("pass");
    expect(counted(cache)).toEqual({ sha: SHA, carried: 0, seen: 0, open: true });
    expect((await soak(1)).board.resets).toBe(1);
    const first = await pr(1);
    expect(first.before).toEqual({ firmware_sha: SHA, resets: 1 });
    expect(first.board.resets).toBe(1);
    expect((await soak(0)).board.resets).toBe(1);
    const second = await pr(2);
    expect(second.before).toEqual({ firmware_sha: SHA, resets: 3 });
    expect(second.board.resets).toBe(3);
    expect((await soak(0)).board.resets).toBe(3);

    const next = await runHil(input({ kind: "main", sha: N }), rig([bootLines(N)], { cache, passive: [[line(SHA, 0)]] }).deps);
    expect(next.before).toEqual({ firmware_sha: SHA, resets: 3 });
    expect((await soak(0, N)).board.resets).toBe(0);
  });
});

describe("the evidence file's text (spec 478)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(HOST_MS);
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const section = (text: string, n: number): string => text.split(/^### stub /m)[n] ?? "";
  const inOrder = (text: string, ...parts: string[]): void => {
    let at = -1;
    for (const part of parts) {
      const i = text.indexOf(part, at + 1);
      expect(i, part).toBeGreaterThan(at);
      at = i;
    }
  };

  it("keeps the early, middle and late console lines the result cuts (AC-2, AC-7.1)", async () => {
    const lines = bootLines(SHA);
    const lastUp = lines.findLastIndex((l) => l.startsWith("panelator portal state=up"));
    lines.splice(lastUp + 1, 0, "LATE-MARK line");
    const noise = longConsole("noise", 400);
    noise.splice(200, 0, "MIDDLE-MARK line");
    const r = rig([["EARLY-MARK line", ...noise, ...lines]]);
    const res = await runHil(input(), r.deps);
    expect(r.evidence).toHaveLength(1);
    const text = r.evidence[0]!;
    inOrder(text, "EARLY-MARK line", "MIDDLE-MARK line", "LATE-MARK line");
    expect(res.log).not.toContain("MIDDLE-MARK");
    expect(schemaErrors(res)).toBeNull();
    expect(text).toContain(`sha: ${SHA}\nrun_id: 9\nkind: pr`);
    expect(text.indexOf("## console")).toBeLessThan(text.indexOf("## relay stubs"));
    expect(Buffer.byteLength(text)).toBeGreaterThan(32768);
  });

  it("holds the three time tests' board lines and the events of their five stubs (AC-3, AC-7.2)", async () => {
    const r = rig([bootLines(SHA)]);
    const res = await runHil(input(), r.deps);
    for (const name of ["time-set", "time-rule", "time-cert-dates"]) expect(res.tests.find((t) => t.name === name)?.status).toBe("pass");
    const text = r.evidence[0]!;
    expect(text).toContain(timeLine(HOST_MS, "Asia/Kolkata", 1));
    expect(text).toContain(tzLine("relay", "stored", "Asia/Kolkata", 19800));
    expect(text).toContain(tzLine("relay", "stored", TIME_RULE_ZONE, 0));
    // The status lines the tests judge (clock, unix_s, utc_offset_s) are kept with their values.
    const statusLines = text.split("\n").filter((l) => l.includes("clock=set"));
    expect(statusLines.some((l) => /unix_s=\d+/.test(l) && l.includes("utc_offset_s=19800"))).toBe(true);
    expect(statusLines.some((l) => l.includes("utc_offset_s=0"))).toBe(true);
    expect(statusLines.some((l) => l.includes("utc_offset_s=3600"))).toBe(true);
    const stubs = r.relay.stubs;
    const heads = [...text.matchAll(/^### stub (\d+) started_by=(\S+)$/gm)].map((m) => `${m[1]}:${m[2]}`);
    expect(heads.map((h) => h.split(":")[0])).toEqual(stubs.map((_, i) => String(i + 1)));
    const byTest = (name: string): number => heads.filter((h) => h.endsWith(`:${name}`)).length;
    expect([byTest("time-set"), byTest("time-rule"), byTest("time-cert-dates")]).toEqual([1, 1, 3]);
    // Every stub's every event is in its section, with the actual values.
    stubs.forEach((stub, i) => {
      const body = section(text, i + 1);
      for (const e of stub.events()) expect(body).toContain(JSON.stringify(e).split(NET.host).join("<host>"));
    });
    const timeEvents = stubs.flatMap((s, i) => s.events().filter((e) => e.event === "time").map((e) => ({ i, e })));
    expect(timeEvents.some(({ e }) => e.timezone === "Asia/Kolkata")).toBe(true);
    expect(timeEvents.some(({ e }) => e.timezone === TIME_RULE_ZONE)).toBe(true);
    expect(timeEvents.some(({ e }) => e.timezone === "UTC" && e.rule === "UTC0")).toBe(true);
    // The result's own log is no source of any of it.
    expect(res.tests.find((t) => t.name === "time-set")?.message ?? "").not.toContain("unix_ms");
  });

  it("keeps an earlier stub's events across a restart, an event no wait asked for and one that arrived during shutdown (AC-3, AC-7.2)", async () => {
    const r = rig([bootLines(SHA)]);
    let stopCalls = 0;
    r.relay.onStopAll = (stubs) => {
      stopCalls++;
      if (stopCalls === 1) stubs[0]!.add({ event: "late-one", conn: 1, n: 1 });
      if (stopCalls === 2) stubs.at(-1)!.add({ event: "shutdown-event", conn: 1, n: 2 });
    };
    r.deps.tests = [
      { name: "first", async run(b) { await b.relay!.start({ certDir: b.relay!.certDir, host: b.relay!.host, port: b.relay!.port, downRate: 0, downSize: 0 }); r.relay.stubs[0]!.add({ event: "unrequested", conn: 1, n: 0 }); await b.relay!.stopAll(); await b.relay!.start({ certDir: b.relay!.certDir, host: b.relay!.host, port: b.relay!.port, downRate: 0, downSize: 0 }); return { status: "pass" }; } },
    ];
    await runHil(input(), r.deps);
    const text = r.evidence[0]!;
    expect(r.relay.stubs).toHaveLength(2);
    inOrder(section(text, 1), '"event":"listening"', '"event":"unrequested"', '"event":"late-one"');
    expect(section(text, 2)).toContain('"event":"shutdown-event"');
    expect(text).toContain("started_by=first");
  });

  it("the mid-run network write ends every stub before it touches the board (spec 484 AC-1)", async () => {
    const r = rig([bootLines(SHA)]);
    r.deps.tests = [{ name: "first", async run(b) { await b.relay!.start({ certDir: b.relay!.certDir, host: b.relay!.host, port: b.relay!.port, downRate: 0, downSize: 0 }); await b.writeNetwork!(); return { status: "pass" }; } }];
    await runHil(input(), r.deps);
    const order = r.flasher.order;
    expect(order.filter((e) => e === "write")).toHaveLength(1);
    const start = order.indexOf("start");
    const write = order.indexOf("write");
    const between = order.slice(start + 1, write);
    expect(between, `order: ${order.join(" ")}`).toContain("stopAll");
    expect(between).not.toContain("start");
    expect(order[write + 1]).toBe("open:reset");
  });

  it("a stop that fails writes nothing (spec 484 AC-2)", async () => {
    const r = rig([bootLines(SHA)]);
    r.relay.stopFailures = 1;
    r.relay.stopError = "stop exploded";
    r.deps.tests = [{ name: "first", async run(b) { await b.relay!.start({ certDir: b.relay!.certDir, host: b.relay!.host, port: b.relay!.port, downRate: 0, downSize: 0 }); await b.writeNetwork!(); return { status: "pass" }; } }];
    const res = await runHil(input(), r.deps);
    expect(r.flasher.order).not.toContain("write");
    expect(r.flasher.written).toEqual([]);
    const t = res.tests.find((x) => x.name === "first");
    expect(t?.status).toBe("fail");
    expect(t?.message).toContain("stop exploded");
  });

  it("keeps a stub's heading when it has no events", async () => {
    const r = rig([bootLines(SHA)]);
    r.relay.silent = ["listening", "connected", "hello", "stats"];
    r.deps.tests = [{ name: "first", async run(b) { await b.relay!.start({ certDir: b.relay!.certDir, host: b.relay!.host, port: b.relay!.port, downRate: 0, downSize: 0 }); return { status: "pass" }; } }];
    await runHil(input(), r.deps);
    expect(r.evidence[0]).toContain("### stub 1 started_by=first\n(this stub has no events)");
  });

  it("writes this run's identity and the empty-source notes on early handled ends (AC-5, AC-7.4)", async () => {
    const identity = (text: string, kind: string): void => {
      expect(text).toContain(`sha: ${SHA}\nrun_id: 9\nkind: ${kind}`);
      expect(text).toContain("(no relay stub was started in this run)");
    };
    const absent = rig([], { ports: ["usb-FIBOCOM_L850"] });
    await runHil(input(), absent.deps);
    expect(absent.evidence).toHaveLength(1);
    identity(absent.evidence[0]!, "pr");
    expect(absent.evidence[0]).toContain("(no board text was read in this run)");

    const locked = rig([bootLines(SHA)]);
    writeFileSync(join(locked.cache, "board.lock"), JSON.stringify({ pid: 1, at: locked.clock.t }));
    await runHil(input(), locked.deps);
    expect(locked.evidence).toHaveLength(1);
    identity(locked.evidence[0]!, "pr");
    expect(locked.evidence[0]).toContain("(no board text was read in this run)");

    const thrown = rig([bootLines(SHA)]);
    thrown.flasher.throwOnFlash = true;
    await runHil(input(), thrown.deps);
    identity(thrown.evidence[0]!, "pr");

    const failedFlash = rig([[]]);
    failedFlash.flasher.flashes = [false];
    await runHil(input(), failedFlash.deps);
    identity(failedFlash.evidence[0]!, "pr");

    const soak = rig([], { passive: [[status(MAIN_SHA, 700)]] });
    await runHil(input({ kind: "soak", buildDir: null }), soak.deps);
    identity(soak.evidence[0]!, "soak");
    expect(soak.evidence[0]).toContain(status(MAIN_SHA, 700));

    const failedBuild = rig([[]]);
    await runHil(input({ buildDir: null, buildFailed: { runUrl: "https://example.test/run" } }), failedBuild.deps);
    identity(failedBuild.evidence[0]!, "pr");
  });

  it("leaves a successful flash back's console out and keeps a failed restore's labelled tail (AC-2)", async () => {
    const ok = rig([bootLines(SHA), [banner(MAIN_SHA), status(MAIN_SHA, 11)]], { lastGood: MAIN_SHA });
    await runHil(input(), ok.deps);
    expect(ok.evidence[0]).toContain(restoredLine(MAIN_SHA));
    expect(ok.evidence[0]).not.toContain(banner(MAIN_SHA));
    expect(ok.evidence[0]).not.toContain(status(MAIN_SHA, 11));

    const bad = rig([bootLines(SHA), []], { lastGood: MAIN_SHA });
    await runHil(input(), bad.deps);
    const text = bad.evidence[0]!;
    const i = text.indexOf(restoreFailedLine(MAIN_SHA));
    expect(i).toBeGreaterThan(0);
    expect(Buffer.byteLength(text.slice(i, text.indexOf("## relay stubs")))).toBeLessThanOrEqual(RESTORE_LOG_LIMIT + 200);
  });

  it("writes the evidence inside the lock, before the result (AC-5)", async () => {
    const r = rig([bootLines(SHA)]);
    const order: string[] = [];
    const lock = join(r.cache, "board.lock");
    const write = r.deps.writeResult;
    const ev = r.deps.writeEvidence!;
    r.deps.writeEvidence = (t) => { order.push(`evidence ${exists(lock)}`); ev(t); };
    r.deps.writeResult = (x) => { order.push(`result ${exists(lock)}`); write(x); };
    await runHil(input(), r.deps);
    expect(order).toEqual(["evidence true", "result true"]);
    expect(exists(lock)).toBe(false);
  });

  it("cannot pass when the evidence cannot be written: a failed harness test, a redacted message, a free lock, no live stub (AC-5)", async () => {
    const r = rig([bootLines(SHA)]);
    r.deps.tests = [{ name: "first", async run(b) { b.registerSecret("SEKRET-VALUE"); await b.relay!.start({ certDir: b.relay!.certDir, host: b.relay!.host, port: b.relay!.port, downRate: 0, downSize: 0 }); return { status: "pass" }; } }];
    r.deps.writeEvidence = () => { throw new Error(`disk full for SEKRET-VALUE ${NET.psk}`); };
    const res = await runHil(input(), r.deps);
    expect(res.outcome).toBe("fail");
    expect(res.tests).toMatchObject([{ name: "harness", status: "fail" }]);
    expect(res.tests[0]!.message).toContain("disk full");
    expect(JSON.stringify(res)).not.toContain("SEKRET-VALUE");
    expect(JSON.stringify(res)).not.toContain(NET.psk);
    expect(r.written).toHaveLength(1);
    expect(r.relay.stoppedAll).toBeGreaterThan(0);
    expect(exists(join(r.cache, "board.lock"))).toBe(false);
  });
});

describe("a reset into the ROM's download mode (spec 528)", () => {
  const RST = "rst:0x1 (POWERON),boot:0x20 (DOWNLOAD(USB/UART0))";
  const WAIT = "waiting for download";
  const DL = [RST, WAIT];
  const NOTE = `the board is in the ROM's download mode: ${RST} | ${WAIT}`;
  const REPEAT = "the harness reset the board once more after it read the ROM's download banner";
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(HOST_MS);
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  /** bootLines with `sessions` download sessions inserted as the reset of time-cert-dates reopens. */
  const withDownloads = (sessions: number): string[] => {
    const lines = bootLines(SHA);
    const at = lines.findIndex((l, i) => l === "reboot" && lines[i - 1]?.includes("attempt=2 error=cert"));
    expect(at).toBeGreaterThan(0);
    const insert = Array.from({ length: sessions }, () => [...DL, "reboot"]).flat();
    lines.splice(at + 1, 0, ...insert);
    return lines;
  };
  const opensReset = (r: ReturnType<typeof rig>): number => r.flasher.order.filter((o) => o === "open:reset").length;
  const test = (res: Awaited<ReturnType<typeof runHil>>, name: string) => res.tests.find((t) => t.name === name)!;

  it("resets once more and passes, naming the repeat (AC-2, AC-3.2)", async () => {
    const healthy = rig([bootLines(SHA)]);
    await runHil(input(), healthy.deps);
    const r = rig([withDownloads(1)]);
    const res = await runHil(input(), r.deps);
    expect(test(res, "time-cert-dates")).toMatchObject({ status: "pass", message: expect.stringContaining(REPEAT) });
    expect(test(res, "time-cert-dates").message).not.toContain("download mode:");
    expect(opensReset(r)).toBe(opensReset(healthy) + 1);
    expect(res.log).toContain(`--- hil: ${REPEAT} ---`);
    expect(test(res, "time-set").message ?? "").not.toContain(REPEAT);
  });

  it("names the download mode and the repeat when the second reset lands there too, and the next test only the mode (AC-3.1, AC-3.2)", async () => {
    const r = rig([withDownloads(2)]);
    const res = await runHil(input(), r.deps);
    const cert = test(res, "time-cert-dates");
    expect(cert.status).toBe("fail");
    expect(cert.message).toMatch(/^no boot banner after the reset within \d+ s/);
    expect(cert.message).toContain("lines:");
    expect(cert.message).toContain("stub events:");
    expect(cert.message!.endsWith(`; ${NOTE}; ${REPEAT}`)).toBe(true);
    const next = test(res, "portal-screen");
    expect(next.status).toBe("fail");
    expect(next.message!.endsWith(`; ${NOTE}`)).toBe(true);
    expect(next.message).not.toContain(REPEAT);
  });

  it("leaves other messages as they were (AC-3.3)", async () => {
    const r = rig([bootLines(SHA)]);
    const res = await runHil(input(), r.deps);
    for (const t of res.tests) expect(t.message ?? "").not.toMatch(/download mode|reset the board once more/);
  });

  it("logs each BOOT hold and its release before the line read after it (AC-5)", async () => {
    const r = rig([bootLines(SHA)]);
    await runHil(input(), r.deps);
    const text = r.evidence[0]!.split("\n");
    const holds = text.flatMap((l, i) => (l.startsWith("--- hil: BOOT hold: lines dtr=1 rts=0 for ") && l.endsWith(" ms ---") ? [i] : []));
    const releases = text.flatMap((l, i) => (l === "--- hil: BOOT release: lines dtr=0 rts=0 ---" ? [i] : []));
    // reset-button's two holds come first; portal-screen holds after them.
    expect(holds.length).toBeGreaterThanOrEqual(2);
    expect(releases).toHaveLength(holds.length);
    let before = -1;
    for (let k = 0; k < 2; k++) {
      const held = text.findIndex((l, i) => i > releases[k]! && l.startsWith("panelator button state=held"));
      expect(held).toBeGreaterThan(releases[k]!);
      expect(holds[k]!).toBeLessThan(releases[k]!);
      const prior = text.findLastIndex((l, i) => i < holds[k]! && l.startsWith("panelator "));
      expect(prior).toBeGreaterThan(before);
      expect(prior).toBeLessThan(holds[k]!);
      before = held;
    }
  });
});
