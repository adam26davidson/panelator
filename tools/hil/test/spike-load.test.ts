// The rule of spec 191 AC-8, on the fake serial source and the fake relay rig.
import { describe, expect, it } from "vitest";
import { LiveBoard, Log } from "../src/board.ts";
import { parseCalls, parseModule, parseProfile } from "../src/lines.ts";
import { suite, type TestOutcome } from "../src/suite/index.ts";
import { banner, bootLines, callsLine, config, FakeClock, FakeRelay, FakeSerial, netStatus, network, networkLines, NET, SHA, spikeSample, spikeWindow, switchedProbe } from "./fakes.ts";

const boot = (spike: string[]) => [...bootLines(SHA).slice(0, -networkLines(SHA).length), ...networkLines(SHA, { spike, hello: [], apply: [], repush: [], refused: [], offline: [] })];

async function run(lines: string[], names = suite.map((t) => t.name), probe?: ReturnType<typeof switchedProbe>) {
  const clock = new FakeClock();
  const session = await new FakeSerial(clock, [lines]).open("p", { reset: true });
  const board = new LiveBoard(session, clock, new Log(), SHA, config, "interp", undefined, probe ? { probe: probe.probe(clock) } : {});
  const relay = new FakeRelay();
  board.relay = { genCert: (d) => relay.genCert(d), start: (o) => relay.start(o), stopAll: () => relay.stopAll(), problem: null, host: NET.host, port: NET.port, certDir: "/run/certs", impostorDir: "/run/impostor" };
  const outcomes: Record<string, TestOutcome> = {};
  for (const test of suite.filter((t) => names.includes(t.name))) {
    if (test.name === "spike-load") probe?.degrade(clock);
    outcomes[test.name] = await test.run(board);
  }
  return outcomes["spike-load"]!;
}

/** The window with one sample changed: `at` is its index among the 25. */
const sample = (up: number, o: Parameters<typeof spikeSample>[2] = {}) => spikeSample(SHA, up, o);
const window = (edit: (up: number) => string[] | undefined) =>
  Array.from({ length: 25 }, (_, k) => edit(55 + 5 * k) ?? sample(55 + 5 * k)).flat();

describe("the lines (spec 191 AC-3, AC-4)", () => {
  it("parses the calls and module lines, with trailing fields", () => {
    expect(parseCalls(`${callsLine(2, { hz: 60, calls: 7 })} more=1`)).toEqual({ i: 2, module: "m2", hz: 60, calls: 7, us_avg: 300, us_max: 900, overruns: 0 });
    expect(parseCalls("panelator calls i=x")).toBeNull();
    // The profile fields of AC-16, then any later field.
    expect(parseCalls(`${callsLine(1)} copy_us=41 draw_us=7 text_us=0 image_us=260 later=3`)?.profile).toEqual({ copy_us: 41, draw_us: 7, text_us: 0, image_us: 260 });
    expect(parseCalls(callsLine(1))?.profile).toBeUndefined();
    expect(parseCalls(`${callsLine(1)} copy_us=41 draw_us=7 text_us=0 image_us=260 compose_us=1375`)?.profile?.compose_us).toBe(1375);
    expect(
      parseProfile(
        "panelator profile frames=300 widgets_us_avg=5600 compose_us_avg=10800 wait_us_avg=120 wait_us_max=9000 convert_us_avg=4100 convert_us_max=4700 rest_us_avg=30 later=1",
      ),
    ).toEqual({
      frames: 300,
      widgets_us_avg: 5600,
      compose_us_avg: 10800,
      wait_us_avg: 120,
      wait_us_max: 9000,
      convert_us_avg: 4100,
      convert_us_max: 4700,
      rest_us_avg: 30,
    });
    expect(parseProfile("panelator profile frames=x")).toBeNull();
    expect(parseModule(`panelator module name=spike-clock sha256=${"ab".repeat(32)}`)).toEqual({ name: "spike-clock", sha256: "ab".repeat(32) });
    expect(parseModule("panelator module name=x sha256=ab")).toBeNull();
  });
});

describe("spike-load (spec 191 AC-8)", () => {
  it("passes a healthy window and reports its numbers", async () => {
    const out = await run(boot(spikeWindow(SHA)));
    expect(out.status).toBe("pass");
    const message = (out as { message: string }).message;
    expect(message.split("\n")[0]).toBe(`spike-load mode=interp scene=spike budget_us=${config.expected.runtime.budget_us} window_s=120 pass=true`);
    expect(message).toContain("fps min=60 max=60");
    expect(message).toContain("rise late=0 overruns=0 rx=2400 tx=600");
    expect(message).toContain("min free_heap=200000 free_psram=8000000");
    expect(message).toContain("i=1 module=m1 hz=1 calls=120 us_avg_max=300 us_max=900");
    // Three status lines of the window, each followed by its calls lines (AC-13).
    const quoted = message.split("\n").slice(message.split("\n").indexOf("lines:") + 1);
    expect(quoted.filter((l) => l.startsWith("panelator status ")).length).toBe(3);
    expect(quoted[0]).toMatch(/^panelator status .*net=up/);
    expect(quoted[1]).toMatch(/^panelator calls i=0 /);
  });

  it.each([
    ["1: net down", window((up) => (up === 100 ? [netStatus(SHA, up, { net: "wifi" })] : undefined)), "1: net was not up"],
    ["1: connects", window((up) => (up === 100 ? sample(up, { connects: 2 }) : undefined)), "1: connects changed"],
    ["1: rx short", window((up) => (up >= 100 ? sample(up, { rx: 1500 }) : undefined)), "1: rx rose"],
    ["1: tx short", window((up) => (up >= 100 ? sample(up, { tx: 100 }) : undefined)), "1: tx rose"],
    ["2: fps", window((up) => (up === 100 ? sample(up, { fps: "58.00" }) : undefined)), "2: fps outside"],
    ["3: late", window((up) => (up >= 100 ? sample(up, { late: 4 }) : undefined)), "3: late rose by 4"],
    ["4: overruns", window((up) => (up >= 100 ? [netStatus(SHA, up).replace("overruns=0", "overruns=1"), ...[0, 1, 2].map((i) => callsLine(i, { calls: up }))] : undefined)), "4: overruns rose"],
    ["4: stopped", window((up) => (up === 100 ? [netStatus(SHA, up).replace("stopped=0", "stopped=1"), ...[0, 1, 2].map((i) => callsLine(i, { calls: up }))] : undefined)), "4: stopped is not 0"],
    ["5: a widget that did not draw", window((up) => (up >= 100 ? sample(up, { calls: 100 }) : undefined)), "5: placement 0"],
    ["5: no calls line", window((up) => (up === 175 ? [netStatus(SHA, up)] : undefined)), "5: placement 0 has no calls line after the last"],
    ["6: resets", window((up) => (up === 100 ? [netStatus(SHA, up, { resets: 1 }), ...[0, 1, 2].map((i) => callsLine(i, { calls: up }))] : undefined)), "6: resets changed"],
    ["6: a banner", window((up) => (up === 100 ? [banner(SHA), ...sample(up)] : undefined)), "6: a banner line was seen"],
  ])("fails when %s", async (_name, lines, why) => {
    const out = await run(boot(lines));
    expect(out.status).toBe("fail");
    const message = (out as { message: string }).message;
    expect(message.split("\n")[0]).toMatch(new RegExp(`^spike-load mode=interp scene=spike budget_us=${config.expected.runtime.budget_us} window_s=\\d+ pass=false$`));
    expect(message).toContain(why);
    expect(out).not.toHaveProperty("cause");
  });

  it("is cut short when no status line arrives within the status timeout", async () => {
    const out = await run(boot(spikeWindow(SHA).slice(0, 40)));
    expect(out).toMatchObject({ status: "fail", message: expect.stringContaining("the window was cut short") });
  });

  it("is skipped when relay-reconnect did not pass", async () => {
    const out = await run(boot(spikeWindow(SHA)).filter((l) => !l.includes("state=closed reason=timeout")).slice(0, -1), ["relay-reconnect", "spike-load"]);
    expect(out.status).not.toBe("pass");
    const clean = await run(boot(spikeWindow(SHA)), ["spike-load"]);
    expect(clean).toMatchObject({ status: "skip", message: "relay-reconnect did not pass" });
  });

  it("is skipped when no placement line was seen (the pattern)", async () => {
    const lines = boot(spikeWindow(SHA)).filter((l) => !l.startsWith("panelator placement "));
    const out = await run(lines, ["relay-connect", "relay-traffic", "relay-reconnect", "spike-load"]);
    expect(out).toMatchObject({ status: "skip" });
  });
});

describe("spike-load and the link (spec 432 AC-1, AC-2, AC-4)", () => {
  const txShort = window((up) => (up >= 100 ? sample(up, { tx: 100 }) : undefined));
  const rxShort = window((up) => (up >= 100 ? sample(up, { rx: 1500 }) : undefined));
  const degraded = () => switchedProbe();
  const clean = () => ({ probe: switchedProbe().probe, degrade: () => {} });
  const messageOf = (o: TestOutcome) => (o as { message: string }).message.split("\n");
  const FIRST = /^spike-load mode=interp scene=spike budget_us=\d+ window_s=\d+ pass=false$/;

  it.each([
    ["tx", txShort, "1: tx rose by"],
    ["rx", rxShort, "1: rx rose by"],
  ])("fails with cause link for a short %s alone in a degraded span", async (_n, lines, why) => {
    const out = await run(boot(lines), undefined, degraded());
    expect(out).toMatchObject({ status: "fail", cause: "link" });
    const m = messageOf(out);
    expect(m[0]).toMatch(FIRST);
    const failedAt = m.findIndex((l) => l.startsWith(why));
    const linkAt = m.findIndex((l) => l.startsWith("link degraded: link: "));
    expect(failedAt).toBeGreaterThan(0);
    expect(linkAt).toBe(failedAt + 1);
    expect(m[linkAt + 1]).toBe("lines:");
  });

  it("fails with no cause for a rate fault in a span that is not degraded", async () => {
    const out = await run(boot(txShort), undefined, clean());
    expect(out.status).toBe("fail");
    expect(out).not.toHaveProperty("cause");
    expect(messageOf(out).some((l) => l.startsWith("link not degraded: link: "))).toBe(true);
  });

  it("fails with no cause for a rate fault in a run without a probe", async () => {
    const out = await run(boot(txShort));
    expect(out).not.toHaveProperty("cause");
    expect(messageOf(out)).toContain("link not degraded: link: 0 samples, bytes_sent rose by 0, bytes_retrans by 0, rtt_ms at most none");
  });

  it("fails with no cause for a rate fault beside another failed condition", async () => {
    const out = await run(boot(window((up) => (up >= 100 ? sample(up, { tx: 100, late: 4 }) : undefined))), undefined, degraded());
    expect(out.status).toBe("fail");
    expect(out).not.toHaveProperty("cause");
  });

  it("fails with no cause and no line on the link for a changed connects alone", async () => {
    const out = await run(boot(window((up) => (up === 100 ? sample(up, { connects: 2 }) : undefined))), undefined, degraded());
    expect(out.status).toBe("fail");
    expect(out).not.toHaveProperty("cause");
    expect(messageOf(out).some((l) => l.startsWith("link degraded:") || l.startsWith("link not degraded:"))).toBe(false);
  });

  it("passes a healthy window in a degraded span, with no line on the link", async () => {
    const out = await run(boot(spikeWindow(SHA)), undefined, degraded());
    expect(out.status).toBe("pass");
    expect(messageOf(out).some((l) => l.startsWith("link degraded:") || l.startsWith("link not degraded:"))).toBe(false);
  });
});
