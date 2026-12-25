import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LiveBoard, Log, type BoardRelay } from "../src/board.ts";
import { parseHello, parseScreen, parseStatus, parseStorage } from "../src/lines.ts";
import type { SerialSession } from "../src/serial.ts";
import { suite, type TestOutcome } from "../src/suite/index.ts";
import { screenFile } from "../src/suite/screens.ts";
import { bootLines, config, connected, FakeClock, FakeRelay, FakeSerial, NET, netStatus, network, networkLines, SCREEN_SHA, SHA, screens } from "./fakes.ts";
import { serveArgs } from "../src/relay-stub.ts";

const NAMES = ["screen-hello", "screen-apply", "screen-repush", "screen-refused", "screen-offline"];

const boot = (over: Partial<ReturnType<typeof network>> = {}, head: string[] = bootLines(SHA).slice(0, -networkLines(SHA).length)) => [
  ...head,
  ...networkLines(SHA, over),
];

/** The whole suite on a scripted serial line, with a fake rig and a board that can reset. */
async function run(lines: string[], relay = new FakeRelay(), resettable = true) {
  const clock = new FakeClock();
  const serial = new FakeSerial(clock, [lines]);
  serial.assetDumps = 2;
  let current = await serial.open("p", { reset: true });
  const session: SerialSession = { nextLine: (ms) => current.nextLine(ms), close: () => current.close() };
  const reopen = async (): Promise<void> => {
    current = await serial.open("p", { reset: true, again: true });
  };
  const board = new LiveBoard(session, clock, new Log(), SHA, config, "interp", resettable ? reopen : undefined, { writeLine: (l) => current.write!(l) });
  const certDir = mkdtempSync(join(tmpdir(), "hil-screens-"));
  board.relay = {
    genCert: (d) => relay.genCert(d),
    start: (o) => relay.start(o),
    stopAll: () => relay.stopAll(),
    problem: null,
    host: NET.host,
    port: NET.port,
    certDir,
    impostorDir: "/run/impostor",
  } satisfies BoardRelay;
  const outcomes: Record<string, TestOutcome> = {};
  for (const test of suite) outcomes[test.name] = await test.run(board);
  return { outcomes, relay, board, certDir };
}
const failing = (message: string) => ({ status: "fail", message: expect.stringContaining(message) });
const statuses = (o: Record<string, TestOutcome>) => NAMES.map((n) => o[n]!.status);

describe("the five screen tests (spec 224 AC-19)", () => {
  it("run after spike-load, in order, and all pass on a healthy board", async () => {
    expect(suite.map((t) => t.name).slice(-23, -17)).toEqual(["spike-load", ...NAMES]);
    const { outcomes, relay } = await run(boot());
    expect(statuses(outcomes)).toEqual(Array(5).fill("pass"));
    // Every stub of the five runs without filler, with the screen file the harness wrote.
    const pushing = relay.stubs.filter((s) => s.options.pushScreen !== undefined).slice(0, 3);
    expect(pushing.map((s) => s.options.downRate)).toEqual([0, 0, 0]);
    expect(serveArgs(pushing[0]!.options)).toContain("--push-screen");
  });

  it("write the screen files with the panel of board.json, one LED narrower for screen-refused, and no panel in the committed file", async () => {
    const committed = readFileSync(new URL("../screens/clock.json", import.meta.url), "utf8");
    expect(committed).not.toMatch(/"panel"/);
    const { outcomes, relay } = await run(boot());
    expect(statuses(outcomes)).toEqual(Array(5).fill("pass"));
    const files = relay.stubs.filter((s) => s.options.pushScreen !== undefined).slice(0, 3).map((s) => JSON.parse(readFileSync(s.options.pushScreen!, "utf8")));
    const { w, h } = config.expected.panel;
    expect(files.map((f) => f.panel)).toEqual([{ width: w, height: h }, { width: w, height: h }, { width: w - 1, height: h }]);
    expect(files[0].placements).toEqual(JSON.parse(committed).placements);
    expect(screenFile).toBeTypeOf("function");
  });

  it.each([
    ["no storage line", { }, (l: string) => parseStorage(l) !== null, "storage line"],
  ])("screen-hello fails with %s", async (_n, over, drop, message) => {
    const head = bootLines(SHA).slice(0, -networkLines(SHA).length).filter((l) => !drop(l));
    const { outcomes } = await run(boot(over, head));
    expect(outcomes["screen-hello"]).toMatchObject(failing(message));
    expect(statuses(outcomes).slice(1)).toEqual(Array(4).fill("skip"));
  });

  it("screen-hello fails with a storage line that says failed, a boot that held a screen, a wrong version, a wrong panel or a wrong byte count", async () => {
    const head = bootLines(SHA).slice(0, -networkLines(SHA).length);
    const failed = await run(boot({}, head.map((l) => (parseStorage(l) ? "panelator storage state=failed" : l))));
    expect(failed.outcomes["screen-hello"]).toMatchObject(failing("storage line that is not state=failed"));
    const held = await run(boot({}, head.map((l) => (parseScreen(l)?.state === "none" ? `panelator screen source=boot state=applied placements=1 bytes=1 sha256=${SCREEN_SHA} stored=1` : l))));
    expect(held.outcomes["screen-hello"]).toMatchObject(failing("state=none"));
    const relay = new FakeRelay();
    relay.version = "0.0.0-dev+gwrong";
    expect((await run(boot(), relay)).outcomes["screen-hello"]).toMatchObject(failing("the hello's version"));
    expect((await run(boot({ hello: [`panelator hello bytes=81 version=0.0.0-dev+g${SHA} w=128 h=64`] }))).outcomes["screen-hello"]).toMatchObject(failing("the hello line says 81 bytes"));
    const silent = new FakeRelay();
    silent.silent = ["hello"];
    expect((await run(boot(), silent)).outcomes["screen-hello"]).toMatchObject(failing("got no hello"));
  });

  it.each([
    ["no applied line", { apply: [] }, "no screen source=push state=applied"],
    ["a screen not stored", { apply: screens(SHA).apply.map((l) => l.replace("stored=1", "stored=0")) }, "not placements=1 stored=1"],
    ["another sha256", { apply: screens(SHA).apply.map((l) => l.replace(SCREEN_SHA, "6".repeat(64))) }, "has sha256"],
    ["no placement line", { apply: screens(SHA).apply.filter((l) => !l.startsWith("panelator placement ")) }, "no placement line scene=screen"],
    ["a status line that says live", { apply: screens(SHA).apply.map((l) => l.replace("screen=config", "screen=live")) }, "not config"],
    ["a clock whose calls do not rise", { apply: screens(SHA).apply.map((l) => l.replace(/calls=(1[12])\b/, "calls=10")) }, "calls rose by"],
  ])("screen-apply fails with %s", async (_n, over, message) => {
    const { outcomes } = await run(boot(over));
    expect(outcomes["screen-apply"]).toMatchObject(failing(message));
    expect(outcomes["screen-hello"]!.status).toBe("pass");
    expect(statuses(outcomes).slice(2)).toEqual(["skip", "skip", "skip"]);
    expect((outcomes["screen-apply"] as { message: string }).message).toContain("stub events:");
  });

  it.each([
    ["a screen applied again", { repush: [screens(SHA).apply[1]!, ...screens(SHA).repush.slice(1)] }, "no screen source=push state=unchanged"],
    ["another sha256", { repush: screens(SHA).repush.map((l) => l.replace(SCREEN_SHA, "6".repeat(64))) }, "unchanged line has sha256"],
    ["a rebuilt scene", { repush: [screens(SHA).repush[0]!, screens(SHA).apply[0]!, ...screens(SHA).repush.slice(1)] }, "was rebuilt"],
    ["a clock that started again", { repush: screens(SHA).repush.map((l) => l.replace("calls=13", "calls=0")) }, "started again"],
  ])("screen-repush fails with %s", async (_n, over, message) => {
    const { outcomes } = await run(boot(over));
    expect(outcomes["screen-repush"]).toMatchObject(failing(message));
    expect(statuses(outcomes).slice(3)).toEqual(["skip", "skip"]);
  });

  it.each([
    ["no refusal", { refused: [] }, "no screen source=push state=refused"],
    ["another reason", { refused: screens(SHA).refused.map((l) => l.replace("reason=panel", "reason=limit")) }, "refused for limit"],
    ["a count that did not rise", { refused: screens(SHA).refused.map((l) => l.replace("push_refused=1", "push_refused=0")) }, "push_refused is 0"],
    ["a closed connection", { refused: [screens(SHA).refused[0]!, "panelator relay state=closed reason=peer_closed code=1000 after_s=3", ...screens(SHA).refused.slice(1)] }, "closed after the refusal"],
    ["an applied line after it", { refused: [screens(SHA).refused[0]!, screens(SHA).apply[1]!, ...screens(SHA).refused.slice(1)] }, "an applied line followed"],
  ])("screen-refused fails with %s", async (_n, over, message) => {
    const { outcomes } = await run(boot(over));
    expect(outcomes["screen-refused"]).toMatchObject(failing(message));
    expect(outcomes["screen-offline"]!.status).toBe("skip");
  });

  it.each([
    ["no stored screen", (l: string) => l.replace("state=applied", "state=none"), "state=applied line"],
    ["another screen", (l: string) => l.replace(SCREEN_SHA, "6".repeat(64)), "the boot's screen is"],
  ])("screen-offline fails with %s", async (_n, change, message) => {
    const offline = screens(SHA).offline.map((l) => (parseScreen(l)?.source === "boot" ? change(l) : l));
    const { outcomes } = await run(boot({ offline }));
    expect(outcomes["screen-offline"]).toMatchObject(failing(message));
  });

  it("judge only the windows that begin after the applied line: a slow first window after the boot passes, a slow later one fails", async () => {
    const slowAt = (up: number) => (l: string) => (parseStatus(l)?.uptime_s === up ? l.replace("fps=60.00", "fps=49.31") : l);
    const passing = await run(boot({ offline: screens(SHA).offline.map(slowAt(19)) }));
    expect(passing.outcomes["screen-offline"]!.status).toBe("pass");
    const failed = await run(boot({ offline: screens(SHA).offline.map(slowAt(21)) }));
    expect(failed.outcomes["screen-offline"]).toMatchObject(failing("fps 49.31, below the baseline's"));
  });

  it("screen-offline fails when the relay does more than retry, or when the board cannot reset, and the others still pass", async () => {
    const offline = screens(SHA).offline.flatMap((l) => (l.includes("state=retry") ? [l, connected] : [l]));
    expect((await run(boot({ offline }))).outcomes["screen-offline"]).toMatchObject(failing("relay lines other than retry"));
    const stuck = await run(boot(), new FakeRelay(), false);
    expect(stuck.outcomes["screen-offline"]).toMatchObject(failing("cannot reset"));
    expect(statuses(stuck.outcomes).slice(0, 4)).toEqual(Array(4).fill("pass"));
  });

  it("are skipped when spike-load did not pass, with the message", async () => {
    const lines = boot({ spike: [] });
    const { outcomes } = await run(lines);
    expect(outcomes["spike-load"]!.status).not.toBe("pass");
    expect(outcomes["screen-hello"]).toEqual({ status: "skip", message: "spike-load did not pass" });
    expect(outcomes["screen-apply"]).toEqual({ status: "skip", message: "screen-hello did not pass" });
  });

  it("the status line carries the screen's fields, and the hello and screen lines parse", () => {
    expect(parseStatus(netStatus(SHA, 5, { screen: "config", pushes: 2, push_refused: 1 }))).toMatchObject({ screen: "config", pushes: 2, push_refused: 1, rx_unknown: 0 });
    expect(parseStatus(netStatus(SHA, 5))).toMatchObject({ screen: "live", pushes: 0 });
    expect(parseHello("panelator hello bytes=80 version=0.0.0-dev+gabc w=128 h=64")).toEqual({ bytes: 80, version: "0.0.0-dev+gabc", w: 128, h: 64 });
    expect(parseScreen(`panelator screen source=push state=unchanged sha256=${SCREEN_SHA}`)).toEqual({ source: "push", state: "unchanged", sha256: SCREEN_SHA });
    expect(parseScreen("panelator screen source=boot state=refused reason=pattern")).toEqual({ source: "boot", state: "refused", reason: "pattern" });
    expect(parseStorage("panelator storage state=formatted total=1 used=2")).toBe("formatted");
    expect(parseHello("panelator hello nonsense")).toBeNull();
  });
});
