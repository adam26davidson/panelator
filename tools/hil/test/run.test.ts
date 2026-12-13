import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readLastGood } from "../src/last-good.ts";
import { deriveKind, runHil, type RunInput } from "../src/run.ts";
import { readCount, writeCount } from "../src/soak-count.ts";
import { schemaErrors } from "../src/result.ts";
import { banner, bootLines, makeBuild, MAIN_SHA, rig, SHA, status } from "./fakes.ts";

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
      board: { status: "ok", firmware_sha: SHA, uptime_s: 28, resets: 0, free_heap: 200000, free_psram: 8000000 },
      tests: [
        { name: "boot-banner", status: "pass" },
        { name: "panel-boot", status: "pass" },
        { name: "runtime-boot", status: "pass" },
        { name: "golden-frames", status: "pass" },
        { name: "call-budget", status: "pass" },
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
        { name: "identity-created", status: "pass" },
        { name: "identity-kept", status: "pass" },
        { name: "claim-code", status: "pass" },
        { name: "reset-relay", status: "pass" },
        { name: "claim-claimed", status: "pass" },
        { name: "reset-button", status: "pass" },
      ],
    });
    expect(r.flasher.calls.filter((c) => c.startsWith("flash"))).toHaveLength(1);
    expect(r.serial.opens[0]).toEqual({ port: BOARD, options: { reset: false, beforeFlash: true } });
    expect(r.serial.opens[1]).toEqual({ port: BOARD, options: { reset: true } });
    expect(res.log).toContain("ESP-ROM:esp32s3-20210327");
    expect(readLastGood(r.cache)).toBeNull();
    expect(r.written).toHaveLength(1);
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

describe("a soak run (AC-15)", () => {
  it("reads a status line without flashing, resetting or querying", async () => {
    const r = rig([[status(MAIN_SHA, 700)]]);
    const res = await runHil(input({ kind: "soak", buildDir: null }), r.deps);
    expect(res).toMatchObject({ outcome: "pass", kind: "soak", board: { status: "ok", firmware_sha: MAIN_SHA, uptime_s: 700 } });
    expect(res.tests).toMatchObject([{ name: "status-line", status: "pass" }]);
    expect(r.flasher.calls).toEqual([]);
    expect(r.serial.opens).toEqual([{ port: BOARD, options: { reset: false } }]);
  });
  it("fails, board ok, other fields null, without a status line in 20 s; never bricked", async () => {
    const r = rig([["noise"]]);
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

describe("the other results", () => {
  it("a failed build reads the board like a soak run and posts one failed test naming the run", async () => {
    const r = rig([[status(MAIN_SHA)]]);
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

describe("the carried count (spec 255)", () => {
  const L = MAIN_SHA;
  const N = "c".repeat(40);
  const st = (sha: string, resets: number, up = 700) => status(sha, up).replace("resets=0", `resets=${resets}`);
  const soakRun = (sha = SHA) => input({ kind: "soak", sha, buildDir: null });

  it("reads the board after the port is found and before the first chip query, under the lock, without resetting it", async () => {
    const r = rig([bootLines(SHA)]);
    const seen: { lock: boolean; calls: string[]; options: unknown }[] = [];
    const real = r.deps.serial;
    r.deps.serial = {
      open: async (port, options) => {
        if (options.beforeFlash) seen.push({ lock: existsSync(`${r.cache}/board.lock`), calls: [...r.flasher.calls], options });
        return real.open(port, options);
      },
    };
    r.serial.beforeReads = [[st(L, 4)]];
    const res = await runHil(input(), r.deps);
    expect(seen).toEqual([{ lock: true, calls: [], options: { reset: false, beforeFlash: true } }]);
    expect(res.before).toEqual({ firmware_sha: L, resets: 4 });
    expect(schemaErrors(res)).toBeNull();
  });

  it("reports both null when no status line arrives before the flash, and a soak or build-failed run carries no before", async () => {
    const r = rig([bootLines(SHA), [st(L, 0)], ["noise"]]);
    expect((await runHil(input(), r.deps)).before).toEqual({ firmware_sha: null, resets: null });
    expect(await runHil(soakRun(L), r.deps)).not.toHaveProperty("before");
    const failed = await runHil(input({ buildDir: null, buildFailed: { runUrl: "u" } }), r.deps);
    expect(failed).not.toHaveProperty("before");
  });

  it("leaves the count open when the run flashes nothing, keeping only the seen update", async () => {
    const r = rig([]);
    writeCount(r.cache, { sha: L, carried: 2, seen: 0, open: true });
    r.flasher.chip = [false, false];
    r.serial.beforeReads = [[st(L, 1)]];
    const res = await runHil(input(), r.deps);
    expect(res).toMatchObject({ outcome: "bricked", before: { firmware_sha: L, resets: 3 } });
    expect(readCount(r.cache).count).toEqual({ sha: L, carried: 2, seen: 1, open: true });
    expect(r.flasher.calls).toEqual(["chip", "chip"]);
  });

  it("leaves the count open when the harness throws before the write", async () => {
    const r = rig([]);
    writeCount(r.cache, { sha: L, carried: 2, seen: 0, open: true });
    r.serial.beforeReads = [[st(L, 1)]];
    await runHil(input({ buildDir: null }), r.deps);
    expect(readCount(r.cache).count).toMatchObject({ carried: 2, open: true });
  });

  it("reports the carried count plus the board's, and -1 when the board's count fell below the last one seen", async () => {
    const r = rig([[st(L, 1)], [st(L, 2)], [st(L, 3)]]);
    writeCount(r.cache, { sha: L, carried: 4, seen: 0, open: true });
    expect((await runHil(soakRun(), r.deps)).board.resets).toBe(5);
    expect((await runHil(soakRun(), r.deps)).board.resets).toBe(6);
    // a flash that was not accounted for: the board counts from 0 again
    const r2 = rig([[st(L, 1)]]);
    writeCount(r2.cache, { sha: L, carried: 4, seen: 3, open: true });
    expect((await runHil(soakRun(), r2.deps)).board.resets).toBe(-1);
    expect(readCount(r2.cache).count).toMatchObject({ carried: -1 });
    // another image's line, and a file that does not exist, are the board's count unchanged
    const r3 = rig([[st(N, 7)]]);
    writeCount(r3.cache, { sha: L, carried: 4, seen: 0, open: true });
    expect((await runHil(soakRun(), r3.deps)).board.resets).toBe(7);
    const r4 = rig([[st(L, 7)]]);
    expect((await runHil(soakRun(), r4.deps)).board.resets).toBe(7);
    expect(existsSync(`${r4.cache}/soak-count.json`)).toBe(false);
  });

  it("survives the reflash of other runs, end to end with the fake board", async () => {
    const r = rig([
      bootLines(L), // main, L becomes last-good
      [st(L, 1)], // soak
      bootLines(SHA), [banner(L), st(L, 0)], // pr, then the flash back
      [st(L, 0)], // soak
      bootLines(SHA), [banner(L), st(L, 0)], // second pr
      [st(L, 0)], // soak
      bootLines(N), // main of a new commit
      [st(N, 0)], // soak
    ]);
    const run = (i: RunInput, before: string[] = []) => {
      r.serial.beforeReads = [before];
      r.relay.version = `0.0.0-dev+g${i.sha}`;
      return runHil(i, r.deps);
    };
    const main = await run(input({ kind: "main", sha: L }));
    expect(main).toMatchObject({ outcome: "pass", board: { resets: 0 } });
    expect(readCount(r.cache).count).toEqual({ sha: L, carried: 0, seen: 0, open: true });
    expect((await run(soakRun(L))).board.resets).toBe(1);
    const pr = await run(input(), [st(L, 1)]);
    expect(pr.before).toEqual({ firmware_sha: L, resets: 1 });
    expect(pr.board.resets).toBe(1);
    expect((await run(soakRun(L))).board.resets).toBe(1);
    const pr2 = await run(input(), [st(L, 2)]);
    expect(pr2.before).toEqual({ firmware_sha: L, resets: 3 });
    expect((await run(soakRun(L))).board.resets).toBe(3);
    expect(await run(input({ kind: "main", sha: N }), [st(L, 0)])).toMatchObject({ outcome: "pass", before: { firmware_sha: L, resets: 3 } });
    expect(readCount(r.cache).count).toEqual({ sha: N, carried: 0, seen: 0, open: true });
    expect((await run(soakRun(N))).board.resets).toBe(0);
  });

  it("closes the count to the before read's value, or -1 for no line or another commit's line", async () => {
    for (const [before, carried] of [[[st(L, 2)], 2], [[], -1], [[st(N, 0)], -1]] as const) {
      const r = rig([bootLines(SHA), [banner(L), st(L, 0)]], { lastGood: L });
      writeCount(r.cache, { sha: L, carried: 0, seen: 0, open: true });
      r.serial.beforeReads = [[...before]];
      await runHil(input(), r.deps);
      // closed at the flash, opened again by the flash back with the closed carried count kept
      expect(readCount(r.cache).count).toEqual({ sha: L, carried, seen: 0, open: true });
    }
  });

  it("opens a missing, invalid or other-commit count when the last-good image is flashed back", async () => {
    const back = (setup: (cache: string) => void) => {
      const r = rig([bootLines(SHA), [banner(L), st(L, 0)]], { lastGood: L });
      setup(r.cache);
      return runHil(input(), r.deps).then(() => ({ count: readCount(r.cache).count, board: r }));
    };
    expect((await back(() => {})).count).toEqual({ sha: L, carried: 0, seen: 0, open: true });
    expect((await back((c) => writeFileSync(`${c}/soak-count.json`, "nonsense"))).count).toEqual({ sha: L, carried: -1, seen: 0, open: true });
    expect((await back((c) => writeCount(c, { sha: N, carried: 5, seen: 0, open: true }))).count).toEqual({ sha: L, carried: 0, seen: 0, open: true });
  });
});
