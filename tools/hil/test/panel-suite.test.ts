// The panel-boot and frame-rate HIL tests and their parsers, on the fake serial source (spec 123 AC-12 to AC-14).
import { describe, expect, it } from "vitest";
import { LiveBoard, Log } from "../src/board.ts";
import { parsePanel, parseStatus } from "../src/lines.ts";
import { suite } from "../src/suite/index.ts";
import { frameRate } from "../src/suite/frame-rate.ts";
import { panelBoot } from "../src/suite/panel-boot.ts";
import { banner, bootLines, config, FakeClock, FakeSerial, panelLine, SHA, status } from "./fakes.ts";

/** A board on a scripted serial line, with the boot-banner test already run on it. */
async function booted(lines: string[]) {
  const clock = new FakeClock();
  const session = await new FakeSerial(clock, [lines]).open("p", { reset: true });
  const board = new LiveBoard(session, clock, new Log(), SHA, config);
  await suite[0]!.run(board);
  return { board, clock };
}
const panelBootOf = async (lines: string[]) => panelBoot.run((await booted(lines)).board);
const frameRateOf = async (lines: string[]) => {
  const { board } = await booted(lines);
  await panelBoot.run(board);
  return frameRate.run(board);
};
// The first status line after the banner covers start-up: frame-rate sets it aside.
const start = [banner(SHA), status(SHA, 0, { frames: 1, fps: "3.00", late: 4, frame_us_max: 90000 })];
const running = (first = {}, second = {}) => [
  ...start,
  panelLine(),
  status(SHA, 10, { frames: 550, late: 4, ...first }),
  status(SHA, 15, { frames: 850, late: 4, ...second }),
];

describe("what the suite expects (AC-12)", () => {
  it("is configuration", () => {
    expect(config.expected.panel).toEqual({
      board: "devkit_carrier_a1", w: 128, h: 64, chain: 1, scan: 32, driver: "fm6126a", depth: 8, min_refresh_hz: 60,
      brightness_max: 15, content_hz: 60, fps_tolerance: 0.5, max_late: 3, render_core: 1, net_core: 0,
    });
    expect(config.timeouts_s).toMatchObject({ panel: 10, frame_rate: 30 });
  });

  it("runs the tests in their order (spec 128 AC-16, AC-17)", () => {
    expect(suite.map((t) => t.name)).toEqual([
      "boot-banner", "panel-boot", "runtime-boot", "golden-frames", "call-budget", "declaration-imports", "frame-rate", "runtime-steady",
      "wifi-join", "net-cores", "relay-connect", "relay-traffic", "relay-reconnect", "spike-load",
      "screen-hello", "screen-apply", "screen-repush", "screen-refused", "screen-offline", "asset-store", "asset-offline", "asset-no-space", "asset-drop",
      "identity-created", "identity-kept", "claim-code", "reset-relay", "claim-claimed", "reset-button",
      "time-set", "time-rule", "time-cert-dates", "portal-screen", "portal-join", "provision-claim-push", "internal-ram",
    ]);
  });
});

describe("the console parsers (AC-12)", () => {
  it("reads both forms of the panel line", () => {
    expect(parsePanel(`${panelLine()} extra=1\r`)).toEqual({
      board: "devkit_carrier_a1", w: 128, h: 64, chain: 1, scan: 32, driver: "fm6126a", clk_hz: 8000000, depth: 8,
      refresh_hz: 84, brightness: 15, content_hz: 60, render_core: 1, net_core: 0,
    });
    expect(parsePanel("panelator panel error=config detail=scan")).toEqual({ error: "config", detail: "scan" });
    expect(parsePanel("panelator panel board=x w=1")).toBeNull();
    expect(parsePanel("panelator panel error=other detail=x")).toBeNull();
  });

  it("reads the four new status fields when they are there", () => {
    expect(parseStatus(status(SHA, 5, { frames: 7, late: 1, fps: "59.98", frame_us_max: 1234 }))).toMatchObject({
      uptime_s: 5, frames: 7, late: 1, fps: 59.98, frame_us_max: 1234,
    });
  });

  it("parses an older image's status line as before, the four absent", () => {
    const old = parseStatus(`panelator status sha=${SHA} uptime_s=5 resets=0 free_heap=1 free_psram=2`);
    expect(old).toEqual({ sha: SHA, uptime_s: 5, resets: 0, free_heap: 1, free_psram: 2 });
  });
});

describe("panel-boot (AC-13)", () => {
  it("passes on the expected panel line, printed after or before the first status line", async () => {
    expect(await panelBootOf([...start, panelLine()])).toEqual({ status: "pass" });
    expect(await panelBootOf([banner(SHA), panelLine(), status(SHA)])).toEqual({ status: "pass" });
  });

  it("accepts a lower brightness and a faster refresh", async () => {
    expect(await panelBootOf([...start, panelLine({ brightness: 5, refresh_hz: 200 })])).toEqual({ status: "pass" });
  });

  it.each([
    ["board", "other"], ["w", 64], ["h", 32], ["chain", 2], ["scan", 16], ["driver", "shiftreg"], ["depth", 6],
    ["content_hz", 30], ["render_core", 0], ["net_core", 1], ["brightness", 16], ["refresh_hz", 59],
  ])("fails on a wrong %s, with the line seen", async (field, value) => {
    const line = panelLine({ [field]: value });
    const outcome = await panelBootOf([...start, line]);
    expect(outcome).toMatchObject({ status: "fail" });
    expect((outcome as { message: string }).message).toContain(line);
    expect((outcome as { message: string }).message).toContain(field);
  });

  it("fails on an error line and on an unparsable one", async () => {
    for (const line of ["panelator panel error=driver detail=begin", "panelator panel gibberish"]) {
      const outcome = await panelBootOf([...start, line]);
      expect(outcome).toMatchObject({ status: "fail" });
      expect((outcome as { message: string }).message).toContain(line);
    }
  });

  it("fails without a panel line, saying what was waited for", async () => {
    expect(await panelBootOf(start)).toMatchObject({ status: "fail", message: expect.stringMatching(/no panel line within 10 s/) });
  });

  it("fails on a panel line later than the timeout after the banner", async () => {
    const { board, clock } = await booted([...start, panelLine()]);
    clock.t += 11_000;
    expect(await panelBoot.run(board)).toMatchObject({ status: "fail", message: expect.stringMatching(/within 10 s/) });
  });

  it("is skipped when no banner was seen", async () => {
    expect(await panelBootOf([])).toMatchObject({ status: "skip", message: expect.stringMatching(/banner/) });
  });
});

describe("frame-rate (AC-14)", () => {
  it("passes on the second and third status lines after the banner", async () => {
    expect(await frameRateOf(running())).toEqual({ status: "pass" });
    expect(await frameRateOf(running({ fps: "59.50", frame_us_max: 16665 }, { fps: "60.50", late: 7 }))).toEqual({ status: "pass" });
  });

  it.each([
    ["a slow first window", { fps: "59.49" }, {}],
    ["a fast second window", {}, { fps: "60.51" }],
    ["a frame as long as the period", {}, { frame_us_max: 16667 }],
    ["frames that did not rise", {}, { frames: 550 }],
    ["too many late frames", {}, { late: 8 }],
  ])("fails on %s, with the two lines", async (_name, first, second) => {
    const lines = running(first, second);
    const outcome = await frameRateOf(lines);
    expect(outcome).toMatchObject({ status: "fail" });
    expect((outcome as { message: string }).message).toContain(lines[3]!);
    expect((outcome as { message: string }).message).toContain(lines[4]!);
  });

  it("says the fields are missing on an older image's status lines", async () => {
    const old = `panelator status sha=${SHA} uptime_s=5 resets=0 free_heap=1 free_psram=2`;
    const outcome = await frameRateOf([banner(SHA), old, panelLine(), old, old]);
    expect(outcome).toMatchObject({ status: "fail", message: expect.stringMatching(/fields.*missing/) });
  });

  it("fails when two status lines do not arrive in time", async () => {
    const outcome = await frameRateOf([...start, panelLine(), status(SHA)]);
    expect(outcome).toMatchObject({ status: "fail", message: expect.stringMatching(/within 30 s/) });
  });

  it("is skipped when no panel line was seen", async () => {
    expect(await frameRateOf(bootLines(SHA).filter((l) => !l.includes("panelator panel")))).toMatchObject({
      status: "skip", message: expect.stringMatching(/panel line/),
    });
  });
});
