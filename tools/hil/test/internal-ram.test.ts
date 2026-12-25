import { describe, expect, it } from "vitest";
import type { Board } from "../src/board.ts";
import { internalRam } from "../src/suite/internal-ram.ts";
import { banner, config, SHA } from "./fakes.ts";

const line = (o: { min?: number | null; free?: number; net?: string; setup?: string } = {}) =>
  `panelator status sha=${SHA} uptime_s=5 resets=0 free_heap=1 free_psram=1 frames=1 late=0 fps=60.00 frame_us_max=1 frame_us_avg=1 widgets_us_max=1 compose_us_max=1 overruns=0 stopped=0` +
  ` net=${o.net ?? "off"} connects=0 rx=0 rx_bytes=0 rx_malformed=0 tx=0 tx_bytes=0 tx_skipped=0 screen=live pushes=0 push_refused=0 rx_unknown=0` +
  `${o.setup ? ` setup=${o.setup} msg_refused=0` : ""}${o.min === null ? "" : ` free_internal=${o.free ?? 20000} min_internal=${o.min ?? 15000}`}`;

const station = (min = 15000, free = 20000) => [banner(SHA), line({ net: "up", min, free })];
const portal = (min = 15000, free = 20000) => [banner(SHA), line({ net: "off", setup: "portal", min, free })];

async function run(lines: string[]) {
  let drained = false;
  const board = { commit: SHA, config, drain: async () => { drained = true; }, lines: () => lines } as unknown as Board;
  const outcome = await internalRam.run(board);
  expect(drained).toBe(true);
  return outcome;
}

describe("internal-ram (spec 444 AC-3, AC-4)", () => {
  it("passes with both modes above their floors and says each figure and boot count", async () => {
    expect(await run([...station(), ...station(14000, 19000), ...portal()])).toEqual({
      status: "pass",
      message: "station min_internal=14000 free_internal=19000 floor=8192 boots=2, portal min_internal=15000 free_internal=20000 floor=8192 boots=1",
    });
  });
  it("fails when the portal's figure is one byte under its floor", async () => {
    const out = await run([...station(), ...portal(8191)]);
    expect(out).toMatchObject({ status: "fail", message: expect.stringMatching(/^internal RAM under the floor: .*portal min_internal=8191 /) });
    expect(out).not.toHaveProperty("cause");
  });
  it("fails when the station's figure is one byte under its floor", async () => {
    expect(await run([...station(8191), ...portal()])).toMatchObject({ status: "fail", message: expect.stringContaining("station min_internal=8191") });
  });
  it("passes with a figure equal to the floor", async () => {
    expect((await run([...station(8192), ...portal(8192)])).status).toBe("pass");
  });
  it("counts a boot that showed the portal and then joined as a portal boot only", async () => {
    const out = await run([banner(SHA), line({ setup: "portal", min: 9000 }), line({ net: "up", setup: "none", min: 9000 })]);
    expect(out).toEqual({ status: "pass", message: expect.stringMatching(/^station not seen, portal min_internal=9000 .*boots=1$/) });
  });
  it("passes with station boots only, saying the portal was not seen", async () => {
    expect(await run(station())).toMatchObject({ status: "pass", message: expect.stringMatching(/portal not seen$/) });
  });
  it("skips when no boot had WiFi up", async () => {
    expect(await run([banner(SHA), line()])).toEqual({ status: "skip", message: "no boot of the run had WiFi up" });
  });
  it("skips when no banner was seen", async () => {
    expect((await run([line({ net: "up" })])).status).toBe("skip");
  });
  it("fails for a judged boot whose lines carry no min_internal", async () => {
    expect(await run([banner(SHA), line({ net: "up", min: null })])).toMatchObject({ status: "fail", message: expect.stringContaining("min_internal") });
  });
  it("does not judge a boot of another image", async () => {
    const other = [banner("b".repeat(40)), line({ net: "up", min: 100 })];
    expect((await run([...other, ...station()])).status).toBe("pass");
  });
  it("takes the lowest of a boot's lines and of a mode's boots, not the last read", async () => {
    const lines = [banner(SHA), line({ net: "up", min: 12000 }), line({ net: "up", min: 16000 }), ...station(10000), ...station(30000)];
    expect(await run(lines)).toMatchObject({ status: "pass", message: expect.stringContaining("station min_internal=10000 ") });
  });
});
