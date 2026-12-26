// Spec 494 AC-5, AC-6.1 to AC-6.6: what a run says when the reader did not attach or a docker step was stopped.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { writeNvsImage } from "../src/net-config.ts";
import { runHil, type RunInput } from "../src/run.ts";
import type { HilTest } from "../src/suite/index.ts";
import { banner, bootLines, FakeNvs, makeBuild, MAIN_SHA, rig, SHA, status } from "./fakes.ts";

const input = (over: Partial<RunInput> = {}): RunInput => ({ kind: "pr", sha: SHA, runId: 9, buildDir: makeBuild(), ...over });
const pass: HilTest = { name: "later", run: async () => ({ status: "pass" }) };
const failing: HilTest = { name: "fails", run: async () => ({ status: "fail", message: "nope" }) };
const calling = (name: string, f: (b: any) => Promise<void>): HilTest => ({
  name,
  run: async (b) => {
    await f(b);
    return { status: "pass" };
  },
});
const back = [banner(MAIN_SHA), status(MAIN_SHA, 11)];

describe("a reader that did not attach (spec 494 AC-5)", () => {
  it("is a harness failure before the flash, and flashes nothing", async () => {
    const r = rig([bootLines(SHA)]);
    r.serial.rejectOpen = { at: 1, message: "boom" };
    const res = await runHil(input(), r.deps);
    expect(res.tests).toMatchObject([{ name: "harness", status: "fail", message: "boom" }]);
    expect(res.reason).toBe("boom");
    expect(r.flasher.calls).toEqual([]);
  });
  it("is a harness failure in a soak run", async () => {
    const r = rig([]);
    r.serial.rejectOpen = { at: 1, message: "boom" };
    const res = await runHil(input({ kind: "soak", buildDir: null }), r.deps);
    expect(res.tests).toMatchObject([{ name: "harness", status: "fail", message: "boom" }]);
    expect(res.reason).toBe("boom");
  });
  it("after the flash is one failed boot-banner, and the last-good image is flashed back", async () => {
    const r = rig([back], { lastGood: MAIN_SHA });
    r.deps.tests = [pass];
    r.serial.rejectOpen = { at: 2, message: "boom" };
    const res = await runHil(input(), r.deps);
    expect(res.tests).toEqual([{ name: "boot-banner", status: "fail", duration_ms: 0, message: "boom" }]);
    expect(res.outcome).toBe("fail");
    expect(r.flasher.calls.at(-1)).toMatch(/^flash:.*last-good$/);
    expect(JSON.stringify(res)).not.toContain("did not boot");
  });
  it("inside a test's reset fails that test and the run goes on", async () => {
    const r = rig([bootLines(SHA)]);
    r.deps.tests = [calling("resets", (b) => b.reset()), pass];
    r.serial.rejectOpen = { at: 3, message: "boom" };
    const res = await runHil(input(), r.deps);
    expect(res.tests).toMatchObject([{ name: "resets", status: "fail", message: "threw: boom" }, { name: "later", status: "pass" }]);
  });
  it("in the flash back is the reason of a bricked run", async () => {
    const r = rig([[]], { lastGood: MAIN_SHA });
    r.deps.tests = [failing];
    r.serial.rejectOpen = { at: 3, message: "boom" };
    const res = await runHil(input(), r.deps);
    expect(res).toMatchObject({ outcome: "bricked", reason: `the last-good image ${MAIN_SHA} was not running after the flash back: the serial reader did not attach after flashing ${MAIN_SHA}: boom` });
  });
});

describe("a docker step stopped at its limit says so (spec 494 AC-6)", () => {
  const N = "host step slow: docker flash did not finish within 300 s and was stopped; its container printed nothing";
  it("AC-6.1: download mode", async () => {
    const a = rig([]);
    a.flasher.chip = [false, false];
    a.flasher.chipNotes = [undefined, N];
    expect((await runHil(input(), a.deps)).reason).toBe(`download mode could not be entered: ${N}`);
    const b = rig([]);
    b.flasher.chip = [false, false];
    expect((await runHil(input(), b.deps)).reason).toBe("download mode could not be entered");
  });
  it("AC-6.1: download mode after an image that did not boot", async () => {
    const a = rig([[]]);
    a.flasher.chip = [true, false];
    a.flasher.chipNotes = [undefined, N];
    expect((await runHil(input(), a.deps)).reason).toBe(`the image under test did not boot, no last-good image exists and download mode does not answer: ${N}`);
    const b = rig([[]]);
    b.flasher.chip = [true, false];
    expect((await runHil(input(), b.deps)).reason).toBe("the image under test did not boot, no last-good image exists and download mode does not answer");
  });
  it("AC-6.2: the flash of the image under test", async () => {
    const tail = "; no last-good image exists yet, so none was restored; the board answers in download mode";
    const a = rig([[]]);
    a.flasher.flashes = [false];
    a.flasher.flashNotes = [N];
    expect((await runHil(input(), a.deps)).tests[0]!.message).toBe(`flashing the image under test failed: ${N}${tail}`);
    const b = rig([[]]);
    b.flasher.flashes = [false];
    expect((await runHil(input(), b.deps)).tests[0]!.message).toBe(`flashing the image under test failed${tail}`);
  });
  it("AC-6.3: the flash back", async () => {
    const reason = (m: string): string => `the last-good image ${MAIN_SHA} was not running after the flash back: flashing ${MAIN_SHA} failed${m}`;
    const a = rig([[]], { lastGood: MAIN_SHA });
    a.deps.tests = [failing];
    a.flasher.flashes = [true, false];
    a.flasher.flashNotes = [undefined, N];
    expect((await runHil(input(), a.deps)).reason).toBe(reason(`: ${N}`));
    const b = rig([[]], { lastGood: MAIN_SHA });
    b.deps.tests = [failing];
    b.flasher.flashes = [true, false];
    expect((await runHil(input(), b.deps)).reason).toBe(reason(""));
  });
  it("AC-6.4: the write of the network configuration, with and without the reader failing too", async () => {
    const t = calling("writes", (b) => b.writeNetwork());
    const msg = async (note: string | undefined, rejectAt?: number): Promise<string | undefined> => {
      const r = rig([bootLines(SHA)]);
      r.deps.tests = [t];
      r.flasher.flashes = [true, false];
      if (note) r.flasher.writeNotes = [note];
      if (rejectAt) r.serial.rejectOpen = { at: rejectAt, message: "boom" };
      return (await runHil(input(), r.deps)).tests[0]!.message;
    };
    expect(await msg(N)).toBe(`threw: writing the network configuration failed: ${N}`);
    expect(await msg(undefined)).toBe("threw: writing the network configuration failed");
    expect(await msg(N, 3)).toBe(`threw: writing the network configuration failed: ${N}; boom`);
  });
  it("AC-6.5: the generator, through the relay's problem", async () => {
    const t = calling("writes", (b) => b.writeNetwork());
    const a = rig([bootLines(SHA)]);
    a.deps.tests = [t];
    a.nvs.ok = false;
    a.nvs.note = N;
    expect((await runHil(input(), a.deps)).tests[0]!.message).toBe(`threw: no network configuration was written: the NVS partition generator failed: ${N}`);
    const b = rig([bootLines(SHA)]);
    b.deps.tests = [t];
    b.nvs.ok = false;
    expect((await runHil(input(), b.deps)).tests[0]!.message).toBe("threw: no network configuration was written: the NVS partition generator failed");
  });
});

describe("writeNvsImage (spec 494 AC-6.5)", () => {
  const values = { ssid: "s", pass: "p", url: "wss://h:1/x", ca: "CA" };
  const dir = (): string => mkdtempSync(join(tmpdir(), "hil-nvs-"));
  it("names the note and no output", async () => {
    const g = new FakeNvs();
    g.ok = false;
    g.note = "host step slow: docker nvs-image did not finish within 60 s and was stopped; its container had printed output";
    await expect(writeNvsImage(g, dir(), values, 0x6000)).rejects.toThrow(`the NVS partition generator failed: ${g.note}`);
  });
  it("is main's text with no note", async () => {
    const g = new FakeNvs();
    g.ok = false;
    await expect(writeNvsImage(g, dir(), values, 0x6000)).rejects.toThrow(/^the NVS partition generator failed$/);
  });
});
