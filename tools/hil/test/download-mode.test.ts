import { describe, expect, it } from "vitest";
import { downloadModeNote, isDownloadBanner, REPEAT_NOTE } from "../src/download-mode.ts";
import { LiveBoard, Log } from "../src/board.ts";
import type { SerialSession } from "../src/serial.ts";
import { banner, config, FakeClock, SHA } from "./fakes.ts";

const RST = "rst:0x1 (POWERON),boot:0x20 (DOWNLOAD(USB/UART0))";
const WAIT = "waiting for download";
const NOTE = `the board is in the ROM's download mode: ${RST} | ${WAIT}`;

describe("downloadModeNote (spec 528 AC-1)", () => {
  it("names the reported excerpt", () => {
    expect(downloadModeNote(["ESP-ROM:esp32s3-20210327", RST, WAIT])).toBe(NOTE);
  });
  it("matches a banner with trailing \\r or spaces", () => {
    expect(isDownloadBanner(`  ${WAIT}\r`)).toBe(true);
    expect(isDownloadBanner(`${WAIT}  `)).toBe(true);
    expect(isDownloadBanner(`x ${WAIT}`)).toBe(false);
    expect(downloadModeNote([RST, `${WAIT} \r`])).toBe(NOTE);
  });
  it("returns null with no banner, or when a boot line follows the last one", () => {
    expect(downloadModeNote([RST, "other"])).toBeNull();
    expect(downloadModeNote([RST, WAIT, banner(SHA)])).toBeNull();
    expect(downloadModeNote([WAIT, banner(SHA), RST, WAIT])).toBe(NOTE);
  });
  it("uses the last rst: line among the three before the banner, or none", () => {
    expect(downloadModeNote(["rst:0x2 old", "a", "b", "c", WAIT])).toBe(`the board is in the ROM's download mode: ${WAIT}`);
    expect(downloadModeNote(["rst:0x2 old", "rst:0x3 new", "a", WAIT])).toBe(`the board is in the ROM's download mode: rst:0x3 new | ${WAIT}`);
    expect(downloadModeNote([WAIT])).toBe(`the board is in the ROM's download mode: ${WAIT}`);
  });
});

function setup(sessions: string[][], withReopen = true, withNetwork = false) {
  const clock = new FakeClock();
  let reopens = 0;
  let current = 0;
  const make = (lines: string[]): SerialSession => ({
    nextLine: async (ms) => {
      const l = lines.shift();
      if (l !== undefined) { clock.t += 10; return l; }
      clock.t += ms;
      return null;
    },
    close: async () => {},
  });
  let live: SerialSession = make(sessions[0]!);
  const session: SerialSession = { nextLine: (ms) => live.nextLine(ms), close: () => live.close() };
  const reopen = async () => {
    reopens++;
    current++;
    if (current >= sessions.length && sessions.length === 0) throw new Error("no session");
    live = make(sessions[current] ?? []);
  };
  // A network write that leaves the board in the next session, as a real write ends in a reset.
  const writeNetwork = async () => { current++; live = make(sessions[current] ?? []); };
  const board = new LiveBoard(session, clock, new Log(), SHA, config, "interp", withReopen ? reopen : undefined, withNetwork ? { writeNetwork } : {});
  return { board, clock, reopens: () => reopens };
}

describe("LiveBoard's repeat (spec 528 AC-2)", () => {
  it("resets once more when a fresh board reads a download banner, and keeps every line", async () => {
    const s = setup([["ESP-ROM", RST, WAIT], [banner(SHA)]]);
    const line = await s.board.waitForLine(/panelator boot /, 60_000);
    expect(line).toBe(banner(SHA));
    expect(s.reopens()).toBe(1);
    expect(s.board.repeatedResets).toBe(1);
    expect(s.board.lines()).toEqual(["ESP-ROM", RST, WAIT, banner(SHA)]);
  });
  it("repeats in drain too", async () => {
    const s = setup([[RST, WAIT], [banner(SHA)]]);
    await s.board.drain();
    expect(s.reopens()).toBe(1);
    expect(s.board.lines()).toEqual([RST, WAIT, banner(SHA)]);
  });
  it("makes no third reset when the repeat lands in download mode again", async () => {
    const s = setup([[RST, WAIT], [RST, WAIT], [RST, WAIT]]);
    expect(await s.board.waitForLine(/panelator boot /, 60_000)).toBeNull();
    expect(s.reopens()).toBe(1);
    expect(s.board.repeatedResets).toBe(1);
  });
  it("disarms on a boot line: a later banner leads to no reset", async () => {
    const s = setup([[banner(SHA), RST, WAIT]]);
    await s.board.waitForLine(/never/, 1000);
    expect(s.reopens()).toBe(0);
  });
  it("arms again after a reset", async () => {
    const s = setup([[banner(SHA)], [banner(SHA), RST, WAIT], [RST, WAIT], [banner(SHA)]]);
    await s.board.waitForLine(/never/, 1000);
    await s.board.reset!();
    expect(s.reopens()).toBe(1);
    await s.board.waitForLine(/never/, 1000);
    expect(s.reopens()).toBe(1); // armed by the reset, disarmed by the boot line before the banner
    await s.board.reset!();
    expect(s.reopens()).toBe(2);
    await s.board.waitForLine(/panelator boot /, 60_000);
    expect(s.reopens()).toBe(3);
    expect(s.board.repeatedResets).toBe(1);
  });
  it("arms again after writeNetwork", async () => {
    const s = setup([[banner(SHA)], [RST, WAIT], [banner(SHA)]], true, true);
    await s.board.waitForLine(/never/, 1000); // the boot line disarms the board
    expect(s.reopens()).toBe(0);
    await s.board.writeNetwork!();
    expect(await s.board.waitForLine(/panelator boot /, 60_000)).toBe(banner(SHA));
    expect(s.reopens()).toBe(1);
    expect(s.board.repeatedResets).toBe(1);
    expect(s.board.lines()).toEqual([banner(SHA), RST, WAIT, banner(SHA)]);
  });
  it("arms nothing on writeNetwork without reopen", async () => {
    const s = setup([[banner(SHA)], [RST, WAIT]], false, true);
    await s.board.waitForLine(/never/, 1000);
    await s.board.writeNetwork!();
    expect(await s.board.waitForLine(/never/, 1000)).toBeNull();
    expect(s.reopens()).toBe(0);
    expect(s.board.repeatedResets).toBe(0);
  });
  it("rejects with the error of a rejected repeat", async () => {
    const clock = new FakeClock();
    const session: SerialSession = { nextLine: async () => WAIT, close: async () => {} };
    const board = new LiveBoard(session, clock, new Log(), SHA, config, "interp", async () => { throw new Error("no port"); });
    await expect(board.waitForLine(/x/, 1000)).rejects.toThrow("no port");
  });
  it("does nothing without reopen", async () => {
    const s = setup([[RST, WAIT]], false);
    expect(s.board.reset).toBeUndefined();
    expect(await s.board.waitForLine(/never/, 1000)).toBeNull();
    expect(s.board.repeatedResets).toBe(0);
  });
  it("keeps the original deadline across the repeat", async () => {
    const s = setup([[WAIT], []]);
    const start = s.clock.now();
    await s.board.waitForLine(/never/, 5000);
    expect(s.clock.now() - start).toBeLessThanOrEqual(5100);
  });
});
