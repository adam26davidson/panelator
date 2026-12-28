// The widget runtime's HIL tests and parsers, on the fake serial source (spec 128 AC-15 to AC-17).
import { describe, expect, it } from "vitest";
import { LiveBoard, Log } from "../src/board.ts";
import type { Mode } from "../src/config.ts";
import { parseBudget, parsePlacement, parseRuntime, parseStatus } from "../src/lines.ts";
import { suite, type TestOutcome } from "../src/suite/index.ts";
import {
  banner, budgetLine, config, conformanceLine, declarationLines, FakeClock, FakeSerial, frameLines, panelLine, placementLine, runtimeLine, SHA,
  status, widgetStatus,
} from "./fakes.ts";

/** The whole suite on a scripted serial line, by test name. */
async function run(lines: string[], mode: Mode = "interp"): Promise<Record<string, TestOutcome>> {
  const clock = new FakeClock();
  const session = await new FakeSerial(clock, [lines]).open("p", { reset: true });
  const board = new LiveBoard(session, clock, new Log(), SHA, config, mode);
  const outcomes: Record<string, TestOutcome> = {};
  for (const test of suite) outcomes[test.name] = await test.run(board);
  return outcomes;
}

const head = [banner(SHA), status(SHA, 0), panelLine()];
const placements = [placementLine(0), placementLine(1), placementLine(2)];
const loop = (second: Parameters<typeof widgetStatus>[2] = {}, third: Parameters<typeof widgetStatus>[2] = {}) => [
  widgetStatus(SHA, 5, { frames: 10, fps: "2.00" }),
  widgetStatus(SHA, 10, { frames: 300, ...second }),
  widgetStatus(SHA, 15, { frames: 600, ...third }),
];
const boot = (o: { runtime?: string; placed?: string[]; frames?: string[]; conformance?: string; budget?: string; status?: string[] } = {}) => [
  ...head, o.runtime ?? runtimeLine(), ...(o.placed ?? placements), ...(o.frames ?? frameLines()), o.conformance ?? conformanceLine(),
  o.budget ?? budgetLine(), ...declarationLines(), ...(o.status ?? loop()),
];
const failing = (message: RegExp | string) => ({
  status: "fail",
  message: typeof message === "string" ? expect.stringContaining(message) : expect.stringMatching(message),
});

describe("what the suite expects of the runtime (AC-15)", () => {
  it("is configuration", () => {
    expect(config.expected.runtime).toEqual({
      placements: 3, live_scene: "spike", budget_us: 5500, budget_slack_us: 1000,
      scenes: ["spike-clock", "spike-scroll", "spike-image", "spike", "clock-default", "clock-formats", "clock-minimum", "clock-zones", "image-default", "image-minimum"],
    });
    expect(config.timeouts_s).toMatchObject({ runtime: 15, conformance: 120 });
  });

  it("parses the lines, with trailing fields, and an older status line as before", () => {
    expect(parseRuntime(`${runtimeLine()} more=1`)).toMatchObject({ mode: "interp", placements: 3 });
    expect(parseRuntime("panelator runtime error=start")).toEqual({ error: "start" });
    expect(parsePlacement(`${placementLine(1, "error", "trap")} tick=60`)).toMatchObject({ i: 1, state: "error", detail: "trap", tick: 60 });
    expect(parseBudget(budgetLine(4200, "overrun", 4000))).toEqual({ budget_us: 4000, ended_us: 4200, result: "overrun" });
    expect(parseStatus(widgetStatus(SHA, 5, { overruns: 2, stopped: 1 }))).toMatchObject({
      frame_us_avg: 9000, widgets_us_max: 2000, compose_us_max: 3000, overruns: 2, stopped: 1,
    });
    expect(parseStatus(status(SHA))).not.toHaveProperty("overruns");
    expect(frameLines()).toHaveLength(50);
  });

  it("passes every test on a healthy board", async () => {
    const outcomes = await run(boot());
    // The five network tests, spike-load and the five screen tests, the four asset tests, the six provisioning tests the three time tests , portal-screen, portal-join , provision-claim-push and internal-ram are skipped without a relay rig (network.test.ts runs them).
    expect(Object.values(outcomes).map((o) => o.status)).toEqual([...Array<string>(8).fill("pass"), ...Array<string>(28).fill("skip")]);
  });
});

describe("runtime-boot (AC-16)", () => {
  it.each([
    ["the other mode", runtimeLine({ mode: "aot" }), /mode aot, expected interp/],
    ["too few placements", runtimeLine({ placements: 2 }), /placements 2/],
    ["an error line", "panelator runtime error=start", /did not start/],
    ["gibberish", "panelator runtime ???", /unparsable/],
  ])("fails on %s", async (_name, runtime, message) => {
    expect((await run(boot({ runtime })))["runtime-boot"]).toMatchObject(failing(message));
  });

  // Spec 327 AC-5: the first runtime line is the start's only one, so this boot fails here, not only at runtime-steady.
  it("fails on a scene that could not be created, whatever runtime-steady finds", async () => {
    const pattern = [status(SHA, 5), status(SHA, 10), status(SHA, 15)];
    const outcomes = await run(boot({ runtime: "panelator runtime error=scene", placed: [], status: pattern }));
    expect(outcomes["runtime-boot"]).toMatchObject(failing(/did not start.*error=scene/s));
    expect(outcomes["runtime-steady"]).toMatchObject({ status: "skip" });
  });

  it("expects the mode given", async () => {
    expect((await run(boot({ runtime: runtimeLine({ mode: "aot" }) }), "aot"))["runtime-boot"]).toEqual({ status: "pass", message: runtimeLine({ mode: "aot" }) });
  });

  it("keeps the runtime line and the module lines after it in its message (spec 191 AC-11, AC-13)", async () => {
    const modules = ["spike-clock", "spike-scroll", "spike-image"].map((name, k) => `panelator module name=${name} sha256=${String(k).repeat(64)}`);
    const outcome = (await run(boot({ placed: [...modules, ...placements] })))["runtime-boot"];
    expect(outcome).toEqual({ status: "pass", message: [runtimeLine(), ...modules].join("\n") });
  });

  it("fails without a runtime line, and what starts from it is skipped", async () => {
    const outcomes = await run([...head, status(SHA, 5), status(SHA, 10), status(SHA, 15)]);
    expect(outcomes["runtime-boot"]).toMatchObject(failing(/no runtime line within 15 s/));
    for (const name of ["golden-frames", "call-budget", "declaration-imports", "runtime-steady"]) expect(outcomes[name]).toMatchObject({ status: "skip" });
    expect(outcomes["frame-rate"]).toEqual({ status: "pass" });
  });

  it("is skipped without a panel line", async () => {
    expect((await run([banner(SHA)]))["runtime-boot"]).toMatchObject({ status: "skip" });
  });
});

describe("golden-frames (AC-16)", () => {
  const frames = frameLines();
  const other = "0".repeat(64);
  const first = /sha256=(\w+)/.exec(frames[0]!)![1]!;
  it.each([
    ["a missing frame", frames.slice(1), /missing frame scene=spike-clock tick=0/],
    ["an extra frame", [...frames, `panelator frame scene=spike tick=7 sha256=${other}`], /extra frame scene=spike tick=7/],
    ["a frame printed twice", [...frames, frames[0]!], /printed twice/],
    ["a different frame", [frames[0]!.replace(first, other), ...frames.slice(1)], `scene=spike-clock tick=0: ${other}, golden ${first}`],
    ["a broken frame line", [...frames, "panelator frame scene=spike"], /unparsable frame line/],
  ])("fails on %s", async (_name, lines, message) => {
    expect((await run(boot({ frames: lines })))["golden-frames"]).toMatchObject(failing(message));
  });

  it("fails on errors, an unparsable line and a conformance line that never comes", async () => {
    expect((await run(boot({ conformance: conformanceLine(1) })))["golden-frames"]).toMatchObject(failing(/errors 1/));
    expect((await run(boot({ conformance: "panelator conformance ???" })))["golden-frames"]).toMatchObject(failing(/unparsable/));
    const outcomes = await run([...head, runtimeLine()]);
    expect(outcomes["golden-frames"]).toMatchObject(failing(/no conformance line within 120 s/));
    expect(outcomes["call-budget"]).toMatchObject({ status: "skip" });
  });
});

describe("call-budget (AC-16)", () => {
  it.each([
    ["a call that returned", budgetLine(10, "returned"), /result returned/],
    ["another budget", budgetLine(4200, "overrun", 5000), /budget_us 5000/],
    ["a late end", budgetLine(6501), /ended_us 6501, at most 6500/],
    ["gibberish", "panelator budget ???", /unparsable/],
  ])("fails on %s", async (_name, budget, message) => {
    expect((await run(boot({ budget })))["call-budget"]).toMatchObject(failing(message));
  });

  it("allows the budget plus the slack, and fails without the line", async () => {
    expect((await run(boot({ budget: budgetLine(5000) })))["call-budget"]).toMatchObject({ status: "pass" });
    expect((await run([...head, runtimeLine(), conformanceLine()]))["call-budget"]).toMatchObject(failing(/no budget line/));
  });
});

describe("frame-rate with the widgets running (AC-17)", () => {
  it("judges no speed and says what the strict rule would have said", async () => {
    const slow = loop({ fps: "31.00", frame_us_max: 40000, late: 1 }, { fps: "30.00", late: 90 });
    const outcome = (await run(boot({ status: slow })))["frame-rate"];
    expect(outcome).toMatchObject({ status: "pass", message: expect.stringMatching(/^not judged.*fps 31.*late rose by 89.*panelator status/) });
    expect((outcome as { message: string }).message).toContain(slow[2]!);
  });

  it.each([
    ["a loop ahead of its rate", loop({}, { fps: "60.51" }), /ahead/],
    ["frames that did not rise", loop({}, { frames: 300 }), /did not rise/],
    ["status lines without the runtime's fields", [status(SHA, 5), status(SHA, 10), status(SHA, 15)], /missing/],
    ["too few status lines", loop().slice(0, 2), /within 30 s/],
  ])("fails on %s", async (_name, lines, message) => {
    expect((await run(boot({ status: lines })))["frame-rate"]).toMatchObject(failing(message));
  });

  it("sets aside the first status line after the conformance line, not after the banner", async () => {
    const lines = [...head, status(SHA, 1, { fps: "1.00" }), runtimeLine(), conformanceLine(), status(SHA, 5, { fps: "1.00" }),
      status(SHA, 10), status(SHA, 15)];
    expect((await run(lines))["frame-rate"]).toEqual({ status: "pass" });
  });
});

describe("runtime-steady (AC-17)", () => {
  it("passes with overruns that rose, giving both counts", async () => {
    const outcome = (await run(boot({ status: loop({ overruns: 1 }, { overruns: 5 }) })))["runtime-steady"];
    expect(outcome).toEqual({ status: "pass", message: "overruns 1 then 5" });
  });

  it.each([
    ["a stopped placement", boot({ status: loop({}, { stopped: 1 }) }), /stopped 1/],
    ["a placement line missing", boot({ placed: placements.slice(1) }), /no running placement line for spike i=0/],
    ["a placement in error", boot({ status: [...loop().slice(0, 2), `${placementLine(1, "error", "trap")} tick=3`, loop()[2]!] }), /in error/],
    ["too few status lines", boot({ status: [] }), /within 30 s/],
  ])("fails on %s", async (_name, lines, message) => {
    expect((await run(lines))["runtime-steady"]).toMatchObject(failing(message));
  });
});
