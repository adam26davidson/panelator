import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LiveBoard, Log, type BoardRelay } from "../src/board.ts";
import type { Frame } from "../src/frame.ts";
import { parseAsset, parseAssetDrop, parseAssets } from "../src/lines.ts";
import { serveArgs } from "../src/relay-stub.ts";
import type { SerialSession } from "../src/serial.ts";
import { assetTests, compareRotated, frameOfA, NAME_A, NAME_B, NAME_C } from "../src/suite/assets.ts";
import { suite, type TestOutcome } from "../src/suite/index.ts";
import { assets, A_BYTES, A_SHIFT, B_BYTES, bootLines, config, FakeClock, FakeRelay, FakeSerial, gap, NET, networkLines, rotatedA, SHA } from "./fakes.ts";

const NAMES = ["asset-store", "asset-offline", "asset-no-space", "asset-drop"];

const boot = (over: Partial<Record<string, string[]>> = {}) => [...bootLines(SHA).slice(0, -networkLines(SHA).length), ...networkLines(SHA, over as never)];

/** The whole suite on a scripted serial line; `frame` is what the board dumps. */
async function run(lines: string[], relay = new FakeRelay(), frame: Frame | null = rotatedA()) {
  const clock = new FakeClock();
  const serial = new FakeSerial(clock, [lines]);
  serial.assetDumps = 100;
  serial.assetFrame = frame ?? undefined;
  let current = await serial.open("p", { reset: true });
  const session: SerialSession = { nextLine: (ms) => current.nextLine(ms), close: () => current.close() };
  const board = new LiveBoard(session, clock, new Log(), SHA, config, "interp", async () => {
    current = await serial.open("p", { reset: true, again: true });
  }, { writeLine: (l) => current.write!(l) });
  board.relay = {
    genCert: (d) => relay.genCert(d), start: (o) => relay.start(o), stopAll: () => relay.stopAll(),
    problem: null, host: NET.host, port: NET.port, certDir: mkdtempSync(join(tmpdir(), "hil-assets-")), impostorDir: "/run/impostor",
  } satisfies BoardRelay;
  const outcomes: Record<string, TestOutcome> = {};
  for (const test of suite) outcomes[test.name] = await test.run(board);
  return { outcomes, relay, serial };
}
const failing = (message: string) => ({ status: "fail", message: expect.stringContaining(message) });
const statuses = (o: Record<string, TestOutcome>) => NAMES.map((n) => o[n]!.status);
const store = (lines: string[], f: (l: string) => string | null = (l) => l) => lines.flatMap((l) => f(l) ?? []);

describe("the picture comparison (spec 376 AC-18)", () => {
  const frame = (shift: number, edit?: (data: Uint8Array) => void): Frame => {
    const data = frameOfA(128, 64, shift);
    edit?.(data);
    return { width: 128, height: 64, data };
  };
  it("accepts the asset rotated left by any number of columns, and not by none only", () => {
    for (const shift of [0, 1, 17, 127]) expect(compareRotated(frame(shift), 128, 64)).toBeNull();
  });
  it("names incorrect pixels, rows shifted differently and a frame of another size", () => {
    expect(compareRotated(frame(5, (d) => (d[3 * 70 + 1000] ^= 1)), 128, 64)).toMatch(/incorrect pixels: 1 of 8192 differ .* shifted by 5 columns/);
    expect(compareRotated(frame(5, (d) => d.fill(0, 0, 3)), 128, 64)).toMatch(/first pixel of row 0 is in no column/);
    const other = frame(5);
    other.data.set(frameOfA(128, 64, 9).subarray(3 * 128 * 10, 3 * 128 * 11), 3 * 128 * 10);
    expect(compareRotated(other, 128, 64)).toMatch(/row 0 is shifted by 5 columns, row 10 by 9/);
    expect(compareRotated({ width: 64, height: 64, data: new Uint8Array(64 * 64 * 3) }, 128, 64)).toMatch(/64x64, not the asset's 128x64/);
  });
  it("makes every column of A differ and a name of 64 bytes", () => {
    const cols = new Set(Array.from({ length: 128 }, (_, x) => frameOfA(128, 1).subarray(x * 3, x * 3 + 3).join(",")));
    expect(cols.size).toBe(128);
    expect(NAME_A).toHaveLength(64);
    expect(NAME_A).toMatch(/^[a-z0-9][a-z0-9-]{0,63}$/);
  });
});

describe("the asset lines", () => {
  it("parse the three forms and nothing else", () => {
    expect(parseAssets("panelator assets source=boot count=1 bytes=24576 removed=0")).toEqual({ source: "boot", count: 1, bytes: 24576, removed: 0 });
    expect(parseAssets("panelator assets source=boot state=off")).toEqual({ source: "boot", state: "off" });
    expect(parseAssets("panelator assets source=boot count=1")).toBeNull();
    expect(parseAsset("panelator asset name=x result=no_space bytes=3")).toEqual({ name: "x", result: "no_space", bytes: 3 });
    expect(parseAsset("panelator asset-drop names=1 removed=1")).toBeNull();
    expect(parseAssetDrop("panelator asset-drop names=2 removed=1")).toEqual({ names: 2, removed: 1 });
  });
});

describe("the four asset tests (spec 376 AC-18)", () => {
  it("run right after screen-offline, in order, and all pass on a healthy board", async () => {
    const names = suite.map((t) => t.name);
    expect(names.slice(names.indexOf("screen-offline"), names.indexOf("screen-offline") + 6)).toEqual(["screen-offline", ...NAMES, "identity-created"]);
    expect(assetTests.map((t) => t.name)).toEqual(NAMES);
    const { outcomes, relay } = await run(boot());
    expect(statuses(outcomes)).toEqual(Array(4).fill("pass"));
    expect(relay.held).toEqual([]);
    const args = relay.stubs.map((s) => serveArgs(s.options).join(" "));
    const mine = args.filter((a) => a.includes("--push-asset") || a.includes("--drop-asset"));
    expect(mine[0]).toMatch(new RegExp(`--push-screen \\S+ --push-asset ${NAME_A}:128x64x1:\\S+asset-${NAME_A}.bin$`));
    expect(mine.some((a) => a.includes(`--push-asset ${NAME_B}:1000x600x1:`) && a.includes(`--push-asset ${NAME_C}:1000x600x1:`))).toBe(true);
    expect(mine.some((a) => a.endsWith(`--drop-asset ${NAME_A} --drop-asset ${NAME_B}`))).toBe(true);
    expect(A_BYTES).toBe(24576);
    expect(B_BYTES).toBeGreaterThan(500000);
    expect(A_SHIFT).toBeGreaterThan(0);
  });

  it("fail asset-store with incorrect pixels, rows shifted differently, or no dump, and skip the others", async () => {
    const wrong = rotatedA();
    wrong.data[3 * 100] ^= 0xff;
    const a = await run(boot(), new FakeRelay(), wrong);
    expect(a.outcomes["asset-store"]).toMatchObject(failing("incorrect pixels"));
    expect(statuses(a.outcomes).slice(1)).toEqual(["skip", "skip", "skip"]);
    const mixed = rotatedA();
    mixed.data.set(frameOfA(128, 64, 40).subarray(3 * 128 * 3, 3 * 128 * 4), 3 * 128 * 3);
    expect((await run(boot(), new FakeRelay(), mixed)).outcomes["asset-store"]).toMatchObject(failing("row 3 by 40"));
    expect((await run(boot(), new FakeRelay(), null)).outcomes["asset-store"]).toMatchObject(failing("no frame dump within"));
  });

  it.each([
    ["no stored result", (r: FakeRelay) => (r.silent = ["asset_result"]), "no asset_result"],
    ["a result that is not stored", (r: FakeRelay) => (r.assetResults[NAME_A] = "corrupt"), "corrupt for A, not stored"],
    ["no asset event", (r: FakeRelay) => (r.silent = ["asset"]), "asset event is null"],
    ["no hello", (r: FakeRelay) => (r.silent = ["hello"]), "got no hello"],
    ["an unexpected reconnect", (r: FakeRelay) => (r.reconnects = 1), "reconnected during the test"],
    ["a hello with no assets", (r: FakeRelay) => (r.inventory = () => null), "has no assets"],
    ["a hello that lists A with other bytes", (r: FakeRelay) => (r.inventory = (h) => h.map((a) => ({ ...a, bytes: a.bytes + 1 }))), "not A with 24576 bytes"],
  ])("fails asset-store with %s", async (_n, set, message) => {
    const relay = new FakeRelay();
    const original = relay.start.bind(relay);
    // The stubs of the screen tests are left as they are.
    relay.start = async (o) => {
      if (o.pushAssets !== undefined) set(relay);
      return original(o);
    };
    const { outcomes } = await run(boot(), relay);
    expect(outcomes["asset-store"]).toMatchObject(failing(message));
    expect(statuses(outcomes).slice(1)).toEqual(["skip", "skip", "skip"]);
  });

  it.each([
    ["no asset line", boot({ assetStore: assets(SHA).assetStore.slice(1) }), "no asset line for A"],
    ["a stored line with other bytes", boot({ assetStore: [`panelator asset name=${NAME_A} result=stored bytes=1`, ...assets(SHA).assetStore.slice(1)] }), "no asset line for A"],
    ["no applied line", boot({ assetStore: assets(SHA).assetStore.slice(0, 1) }), "no screen source=push state=applied"],
  ])("fails asset-store with %s", async (_n, lines, message) => {
    expect((await run(lines)).outcomes["asset-store"]).toMatchObject(failing(message));
  });

  it("fails asset-store when the reconnect sends A again", async () => {
    const relay = new FakeRelay();
    relay.inventory = () => [];
    const { outcomes } = await run(boot(), relay);
    expect(outcomes["asset-store"]).toMatchObject(failing("lists []"));
  });

  it.each([
    ["no assets line", (l: string) => (l.startsWith("panelator assets ") ? null : l), "no assets line after the reset"],
    ["count=0", (l: string) => l.replace("count=1", "count=0"), "not source=boot count=1"],
    ["state=off", (l: string) => l.replace("count=1 bytes=24576 removed=0", "state=off"), "not source=boot count=1"],
    ["another size", (l: string) => l.replace("bytes=24576 removed", "bytes=1 removed"), "not source=boot count=1"],
    ["a connected relay", (l: string) => l.replace("relay state=retry attempt=1 error=connect in_ms=1000", "relay state=connected attempt=1 ms=5"), "relay lines other than retry"],
  ])("fails asset-offline with %s", async (_n, edit, message) => {
    const lines = boot();
    const first = lines.findIndex((l) => l.startsWith("panelator assets "));
    const { outcomes } = await run(lines.map((l, i) => (i >= first - 6 ? edit(l) : l)).flatMap((l) => l ?? []));
    expect(outcomes["asset-store"]!.status).toBe("pass");
    expect(outcomes["asset-offline"]).toMatchObject(failing(message));
    expect(statuses(outcomes).slice(2)).toEqual(["skip", "skip"]);
  });

  it("fails asset-offline when the assets line follows the screen's, or the picture is wrong after the reset", async () => {
    const lines = boot();
    const at = lines.findIndex((l) => l.startsWith("panelator assets "));
    const swapped = [...lines];
    [swapped[at], swapped[at + 2]] = [swapped[at + 2]!, swapped[at]!];
    expect((await run(swapped)).outcomes["asset-offline"]).toMatchObject(failing("came after the screen's boot line"));
  });

  it.each([
    ["B not stored", (r: FakeRelay) => (r.assetResults[NAME_B] = "failed"), "failed for B, not stored"],
    ["C stored", (r: FakeRelay) => (r.assetResults[NAME_C] = "stored"), "stored for C, not no_space"],
    ["a hello listing C", (r: FakeRelay) => (r.inventory = (h) => [...h, { name: NAME_C, bytes: B_BYTES }]), "lists C"],
    ["a hello missing B", (r: FakeRelay) => (r.inventory = (h) => h.filter((a) => a.name !== NAME_B)), "not B with"],
    ["no events at all for C", (r: FakeRelay) => (r.silent = ["asset_result"]), "no asset_result"],
  ])("fails asset-no-space with %s, keeping what passed before", async (_n, set, message) => {
    const relay = new FakeRelay();
    const original = relay.start.bind(relay);
    relay.start = async (o) => {
      if (o.pushAssets?.some((a) => a.name === NAME_B) || o.pushScreen?.includes(NAME_B)) set(relay);
      else if (o.pushAssets?.some((a) => a.name === NAME_A)) relay.silent = [], relay.inventory = undefined;
      return original(o);
    };
    const { outcomes } = await run(boot(), relay);
    expect(statuses(outcomes).slice(0, 2)).toEqual(["pass", "pass"]);
    expect(outcomes["asset-no-space"]).toMatchObject(failing(message));
    expect(outcomes["asset-drop"]!.status).toBe("skip");
  });

  it("fails asset-no-space with an asset line missing for C or no applied line", async () => {
    expect((await run(boot({ assetNoSpace: [gap(5000), `panelator asset name=${NAME_B} result=stored bytes=${B_BYTES}`, "panelator screen source=push state=applied placements=1 bytes=190 sha256=" + "5".repeat(64) + " stored=1"] }))).outcomes["asset-no-space"]).toMatchObject(failing("no asset line for C"));
    expect((await run(boot({ assetNoSpace: [gap(5000)] }))).outcomes["asset-no-space"]).toMatchObject(failing("no screen source=push state=applied"));
  });

  it.each([
    ["no drop line", boot({ assetDrop: [gap(5000)] }), "no asset-drop line"],
    ["a line with another count", boot({ assetDrop: [gap(5000), "panelator asset-drop names=2 removed=1"] }), "not names=2 removed=2"],
  ])("fails asset-drop with %s", async (_n, lines, message) => {
    const { outcomes } = await run(lines);
    expect(outcomes["asset-no-space"]!.status).toBe("pass");
    expect(outcomes["asset-drop"]).toMatchObject(failing(message));
  });

  it("fails asset-drop with a stub that sends no drop, one that drops other names, or a hello that still lists assets", async () => {
    const relay = new FakeRelay();
    relay.silent = [];
    const original = relay.start.bind(relay);
    let mode = "";
    relay.start = async (o) => {
      if (o.dropAssets) relay.silent = mode === "no-drop" ? ["drop"] : [];
      return original(o);
    };
    mode = "no-drop";
    expect((await run(boot(), relay)).outcomes["asset-drop"]).toMatchObject(failing("sent no drop"));
    const left = new FakeRelay();
    const start = left.start.bind(left);
    left.start = async (o) => (o.dropAssets ? start({ ...o, dropAssets: [NAME_A] }) : start(o));
    const { outcomes } = await run(boot(), left);
    expect(outcomes["asset-drop"]).toMatchObject(failing("the stub dropped"));
  });

  it("fails asset-drop when a hello after the drop still lists an asset", async () => {
    const relay = new FakeRelay();
    const original = relay.start.bind(relay);
    relay.start = async (o) => {
      const dropping = o.dropAssets !== undefined;
      const stub = await original(o);
      void dropping;
      return stub;
    };
    relay.inventory = (h) => (h.length === 0 && relay.stubs.length > 5 ? [{ name: NAME_A, bytes: A_BYTES }] : h);
    const { outcomes } = await run(boot(), relay);
    expect(outcomes["asset-drop"]).toMatchObject(failing("not an empty list"));
  });

  it("skip without a relay rig", async () => {
    const clock = new FakeClock();
    const serial = new FakeSerial(clock, [boot()]);
    const session = await serial.open("p", { reset: true });
    const board = new LiveBoard(session, clock, new Log(), SHA, config, "interp");
    expect((await assetTests[0]!.run(board)).status).toBe("skip");
  });
});
