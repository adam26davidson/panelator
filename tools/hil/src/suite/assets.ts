// The four tests of the asset store (spec 376 AC-18): the board stores an asset the stub pushes and draws it, draws it again
// after a reset with no backend, refuses an asset that does not fit and keeps the screen, and removes what a drop names.
// The picture is read from a frame dump: the asset rotated left by a whole number of columns (the spike-image module
// shifts it), the same on every row.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Board, BoardRelay } from "../board.ts";
import { readFrame, type Frame } from "../frame.ts";
import { ASSET_DROP_PATTERN, ASSET_PATTERN, ASSETS_PATTERN, parseAsset, parseAssetDrop, parseAssets, parseScreen, SCREEN_PATTERN, type ScreenLine } from "../lines.ts";
import type { Stub, StubEvent, StubOptions } from "../relay-stub.ts";
import { lineIndex } from "./find.ts";
import type { HilTest, TestOutcome } from "./index.ts";
import { networkOutcome, recordOutcome } from "./network.ts";
import { check, Failed } from "./provisioning.ts";

const QUOTED_LINES = 12;
const QUOTED_EVENTS = 8;
const EXIT_WITHIN_MS = 5000;
const DUMP_ATTEMPTS = 3;
/** AC-16's row of the built-in table. */
const WIDGET = { namespace: "panelator-test", name: "spike-image", version: "0.1.0" };
export const NAME_A = `hil-asset-${"a".repeat(54)}`;
export const NAME_B = "hil-asset-b";
export const NAME_C = "hil-asset-c";
/** B and C: each within the limit of one asset, together over the budget (3500000), B over 500000. */
const BIG = { width: 1000, height: 600, frames: 1 };

/** The index and line of the first screen line from `from` on with that source and state. */
async function expectScreen(board: Board, from: number, seconds: number, source: ScreenLine["source"], state: ScreenLine["state"]): Promise<{ at: number; line: ScreenLine }> {
  const deadline = board.now() + seconds * 1000;
  for (let start = from; ; ) {
    const at = await lineIndex(board, SCREEN_PATTERN, start, deadline);
    check(at >= 0, `no screen source=${source} state=${state} line within ${seconds} s`);
    const line = parseScreen(board.lines()[at]!);
    if (line?.source === source && line.state === state) return { at, line };
    start = at + 1;
  }
}

interface Asset {
  name: string;
  width: number;
  height: number;
  frames: number;
  bytes: number;
  file: string;
}

/** The pixel at (x, y) of asset A: the columns all differ (the first byte is a bijection of x below 256). */
export const pixelOfA = (x: number, y: number): [number, number, number] => [(x * 37 + 11) & 255, (x * 91 + y * 13) & 255, (y * 53 + x * 29 + 5) & 255];

/** Asset A's frame, row by row. */
export function frameOfA(width: number, height: number, shift = 0): Uint8Array {
  const data = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(pixelOfA((x + shift) % width, y), (y * width + x) * 3);
  return data;
}

/**
 * Whether the frame is asset A (`width` x `height`, one frame) rotated left by a whole number of columns, the same on
 * every row: null when it is, else what differs. The shift is read from the first pixel of row 0.
 */
export function compareRotated(frame: Frame, width: number, height: number): string | null {
  if (frame.width !== width || frame.height !== height) return `the frame is ${frame.width}x${frame.height}, not the asset's ${width}x${height}`;
  const px = (x: number, y: number): [number, number, number] => {
    const at = (y * width + x) * 3;
    return [frame.data[at]!, frame.data[at + 1]!, frame.data[at + 2]!];
  };
  const same = (a: readonly number[], b: readonly number[]): boolean => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
  /** The shift whose column 0 of this row is the pixel there, or -1: the columns differ, so at most one. */
  const shiftOfRow = (y: number): number => {
    const first = px(0, y);
    for (let s = 0; s < width; s++) if (same(first, pixelOfA(s, y))) return s;
    return -1;
  };
  const shift = shiftOfRow(0);
  if (shift < 0) return "incorrect pixels: the first pixel of row 0 is in no column of the asset";
  let wrong = 0;
  let first: string | undefined;
  const shifted: string[] = [];
  for (let y = 0; y < height; y++) {
    let rowWrong = 0;
    for (let x = 0; x < width; x++) {
      if (!same(px(x, y), pixelOfA((x + shift) % width, y))) {
        rowWrong++;
        first ??= `x=${x} y=${y}`;
      }
    }
    if (rowWrong > 0) {
      wrong += rowWrong;
      const own = shiftOfRow(y);
      if (own >= 0 && own !== shift && shifted.length < 3) shifted.push(`row ${y} by ${own}`);
    }
  }
  if (wrong === 0) return null;
  if (shifted.length > 0) return `incorrect rows: row 0 is shifted by ${shift} columns, ${shifted.join(", ")} (the same shift on every row is required)`;
  return `incorrect pixels: ${wrong} of ${width * height} differ from the asset shifted by ${shift} columns, the first at ${first}`;
}

/** What the four tests hand on to each other, per run. */
interface State {
  stub?: Stub;
  a?: Asset;
  appliedSha?: string;
  held?: string[];
}
const states = new WeakMap<Board, State>();
const stateOf = (board: Board): State => {
  const state = states.get(board) ?? {};
  states.set(board, state);
  return state;
};
const stubs = new WeakMap<Board, Stub[]>();

function failure(board: Board, message: string): TestOutcome {
  const lines = board.lines().filter((l) => /panelator (screen|hello|storage|assets?|asset-drop|relay) /.test(l)).slice(-QUOTED_LINES);
  const events = (stubs.get(board) ?? []).flatMap((s) => s.events()).slice(-QUOTED_EVENTS).map((e) => JSON.stringify(e));
  return { status: "fail", message: `${message}\nlines: ${lines.join(" | ") || "none"}\nstub events: ${events.join(" ") || "none"}` };
}

const results = new WeakMap<Board, Map<string, TestOutcome["status"]>>();
const test = (name: string, starts: string, body: (board: Board, relay: BoardRelay) => Promise<TestOutcome>): HilTest => ({
  name,
  async run(board) {
    const done = results.get(board) ?? new Map<string, TestOutcome["status"]>();
    results.set(board, done);
    const before = starts === "screen-offline" ? networkOutcome(board, "screen-offline")?.status : done.get(starts);
    if (before !== "pass") return { status: "skip", message: `${starts} did not pass` };
    if (!board.relay) return { status: "skip", message: "the run has no relay rig" };
    let outcome: TestOutcome;
    try {
      outcome = await body(board, board.relay);
    } catch (e) {
      outcome = failure(board, e instanceof Error ? e.message : String(e));
    }
    done.set(name, outcome.status);
    recordOutcome(board, name, outcome.status);
    return outcome;
  },
});

const pass = (message?: string): TestOutcome => (message ? { status: "pass", message } : { status: "pass" });

function asset(relay: BoardRelay, name: string, width: number, height: number, frames: number, data: Uint8Array): Asset {
  const file = join(relay.certDir, `asset-${name}.bin`);
  writeFileSync(file, data);
  return { name, width, height, frames, bytes: width * height * 3 * frames, file };
}

/** The screen of AC-18: one placement of the test widget over the whole panel, naming the asset. */
function screenNaming(board: Board, relay: BoardRelay, name: string): string {
  const { panel } = board.config.expected;
  const file = join(relay.certDir, `asset-screen-${name}.json`);
  const width = panel.w * panel.chain;
  writeFileSync(file, JSON.stringify({
    panel: { width, height: panel.h },
    placements: [{ id: "image", widget: WIDGET, x: 0, y: 0, width, height: panel.h, z: 0, config: { asset: name } }],
  }));
  return file;
}

async function startStub(board: Board, relay: BoardRelay, over: Partial<StubOptions>): Promise<Stub> {
  const stub = await relay.start({
    certDir: relay.certDir, host: relay.host, port: relay.port, downRate: 0, downSize: board.config.expected.relay.down_size, ...over,
  });
  stubs.set(board, [...(stubs.get(board) ?? []), stub]);
  stateOf(board).stub = stub;
  return stub;
}

async function expectHello(board: Board, stub: Stub, seconds: number): Promise<StubEvent> {
  const hello = await stub.waitForEvent("hello", seconds * 1000);
  check(hello !== null, `the stub got no hello within ${seconds} s`);
  return hello!;
}

/** The assets a hello lists, or undefined when it has no `assets`. */
function listed(hello: StubEvent): { name: string; bytes: number }[] | undefined {
  if (!Array.isArray(hello.assets)) return undefined;
  return hello.assets.map((a) => ({ name: String((a as { name?: unknown }).name), bytes: Number((a as { bytes?: unknown }).bytes) }));
}

/** The first `asset_result` for `name` after `from` (or any), waiting up to `seconds`. */
async function resultOf(stub: Stub, name: string, seconds: number): Promise<StubEvent> {
  let after: StubEvent | undefined;
  for (;;) {
    const event = await stub.waitForEvent("asset_result", seconds * 1000, after);
    check(event !== null, `the stub got no asset_result for ${name} within ${seconds} s`);
    if (event!.name === name) return event!;
    after = event!;
  }
}

async function stopStub(stub: Stub): Promise<void> {
  stub.signal("SIGTERM");
  check(await stub.exited(EXIT_WITHIN_MS), "the stub did not stop on SIGTERM");
}

/** A dumped frame equal to asset A rotated, read up to a few times while the scene draws its next frame. */
async function checkPicture(board: Board, a: Asset): Promise<number> {
  const { frame_dump } = board.config.timeouts_s;
  let last = "";
  for (let attempt = 0; attempt < DUMP_ATTEMPTS; attempt++) {
    let dump;
    try {
      dump = await readFrame(board, frame_dump);
    } catch (e) {
      throw new Failed(e instanceof Error ? e.message : String(e));
    }
    const different = compareRotated(dump.frame, a.width, a.height);
    if (different === null) return attempt + 1;
    last = different;
  }
  throw new Failed(`the dumped frame is not the asset rotated: ${last}`);
}

const noOtherHello = (stub: Stub, what: string): void => {
  const hellos = stub.events().filter((e) => e.event === "hello").length;
  check(hellos <= 1, `the board reconnected ${what}: the stub got ${hellos} hellos`);
};

const panelAsset = (board: Board, relay: BoardRelay): Asset => {
  const { panel } = board.config.expected;
  const width = panel.w * panel.chain;
  check(width <= 256, `the panel is ${width} columns wide, more than the 256 whose columns asset A can tell apart`);
  return asset(relay, NAME_A, width, panel.h, 1, frameOfA(width, panel.h));
};

const assetStore: HilTest = test("asset-store", "screen-offline", async (board, relay) => {
  const { timeouts_s } = board.config;
  const state = stateOf(board);
  const a = panelAsset(board, relay);
  state.a = a;
  await relay.stopAll();
  const mark = board.lines().length;
  const options = { pushScreen: screenNaming(board, relay, a.name), pushAssets: [a] };
  const stub = await startStub(board, relay, options);
  await expectHello(board, stub, timeouts_s.relay_connect);
  const result = await resultOf(stub, a.name, timeouts_s.backend);
  check(result.result === "stored", `the stub got asset_result ${String(result.result)} for A, not stored`);
  const sent = await stub.waitForEvent("asset", timeouts_s.backend * 1000);
  check(sent !== null && sent.name === a.name && sent.bytes === a.bytes, `the stub's asset event is ${JSON.stringify(sent)}, not A with ${a.bytes} bytes`);
  const push = await stub.waitForEvent("push", timeouts_s.screen_apply * 1000);
  check(push !== null, "the stub sent no push");
  const { at, line } = await expectScreen(board, mark, timeouts_s.screen_apply, "push", "applied");
  check(line.sha256 === push!.sha256 && line.bytes === push!.bytes, `the applied line has sha256 ${String(line.sha256)} and ${String(line.bytes)} bytes, the push ${String(push!.sha256)} and ${String(push!.bytes)}`);
  state.appliedSha = line.sha256;
  const assetAt = await lineIndex(board, ASSET_PATTERN, mark, board.now() + timeouts_s.screen_apply * 1000);
  const printed = assetAt < 0 ? null : parseAsset(board.lines()[assetAt]!);
  check(printed?.name === a.name && printed.result === "stored" && printed.bytes === a.bytes, `no asset line for A with result=stored bytes=${a.bytes}: ${assetAt < 0 ? "none" : board.lines()[assetAt]}`);
  const tries = await checkPicture(board, a);
  noOtherHello(stub, "during the test");
  // After a reconnect, the hello lists A and the stub sends no asset.
  await stopStub(stub);
  const again = await startStub(board, relay, options);
  const hello = await expectHello(board, again, timeouts_s.reconnect);
  const held = listed(hello);
  check(held !== undefined, "the hello after the reconnect has no assets");
  check(held!.some((h) => h.name === a.name && h.bytes === a.bytes), `the hello after the reconnect lists ${JSON.stringify(held)}, not A with ${a.bytes} bytes`);
  await expectScreen(board, mark, timeouts_s.screen_apply, "push", "unchanged");
  const sentAgain = again.events().filter((e) => e.event === "asset" || e.event === "asset_result");
  check(sentAgain.length === 0, `the stub sent A again: ${JSON.stringify(sentAgain)}`);
  return pass(`${board.lines()[at]} (frame read in ${tries} dump${tries === 1 ? "" : "s"})`);
});

const assetOffline: HilTest = test("asset-offline", "asset-store", async (board, relay) => {
  const { timeouts_s } = board.config;
  const state = stateOf(board);
  const a = state.a!;
  await relay.stopAll();
  check(board.reset !== undefined, "the run cannot reset the board");
  const mark = board.lines().length;
  await board.reset!();
  const bannerFrom = await lineIndex(board, /panelator boot /, mark, board.now() + timeouts_s.banner * 1000);
  check(bannerFrom >= 0, `no boot banner after the reset within ${timeouts_s.banner} s`);
  const assetsAt = await lineIndex(board, ASSETS_PATTERN, bannerFrom, board.now() + timeouts_s.runtime * 1000);
  check(assetsAt >= 0, `no assets line after the reset within ${timeouts_s.runtime} s`);
  const assets = parseAssets(board.lines()[assetsAt]!);
  check(assets !== null && !("state" in assets) && assets.count === 1 && assets.bytes === a.bytes, `the assets line is not source=boot count=1 bytes=${a.bytes}: ${board.lines()[assetsAt]}`);
  const { at, line } = await expectScreen(board, bannerFrom, timeouts_s.runtime + timeouts_s.conformance, "boot", "applied");
  check(assetsAt < at, "the assets line came after the screen's boot line");
  check(line.sha256 === state.appliedSha, `the boot's screen is ${String(line.sha256)}, not ${String(state.appliedSha)}`);
  await checkPicture(board, a);
  const relayLines = board.lines().slice(bannerFrom).filter((l) => /panelator relay /.test(l));
  check(relayLines.every((l) => /state=retry /.test(l)), `relay lines other than retry with no backend: ${relayLines.join(" | ")}`);
  return pass(board.lines()[assetsAt]);
});

const assetNoSpace: HilTest = test("asset-no-space", "asset-offline", async (board, relay) => {
  const { timeouts_s } = board.config;
  const state = stateOf(board);
  const data = new Uint8Array(BIG.width * BIG.height * 3 * BIG.frames).fill(0x40);
  const b = asset(relay, NAME_B, BIG.width, BIG.height, BIG.frames, data);
  const c = asset(relay, NAME_C, BIG.width, BIG.height, BIG.frames, data);
  check(b.bytes > 500000 && c.bytes <= 3000000 && b.bytes + c.bytes > 3500000, "the harness's B and C do not fit the rule of AC-18");
  await relay.stopAll();
  const mark = board.lines().length;
  const screen = screenNaming(board, relay, b.name);
  const stub = await startStub(board, relay, { pushScreen: screen, pushAssets: [b, c] });
  await expectHello(board, stub, timeouts_s.relay_connect);
  const rb = await resultOf(stub, b.name, timeouts_s.backend);
  check(rb.result === "stored", `the stub got asset_result ${String(rb.result)} for B, not stored`);
  const rc = await resultOf(stub, c.name, timeouts_s.backend);
  check(rc.result === "no_space", `the stub got asset_result ${String(rc.result)} for C, not no_space`);
  const { at } = await expectScreen(board, mark, timeouts_s.screen_apply, "push", "applied");
  const printed = board.lines().slice(mark).map(parseAsset).filter((l) => l !== null);
  check(printed.some((l) => l.name === b.name && l.result === "stored" && l.bytes === b.bytes), `no asset line for B with result=stored bytes=${b.bytes}`);
  check(printed.some((l) => l.name === c.name && l.result === "no_space"), "no asset line for C with result=no_space");
  noOtherHello(stub, "during the test");
  await stopStub(stub);
  const again = await startStub(board, relay, { pushScreen: screen });
  const held = listed(await expectHello(board, again, timeouts_s.reconnect));
  check(held !== undefined, "the hello after the reconnect has no assets");
  check(held!.some((h) => h.name === b.name && h.bytes === b.bytes), `the hello after the reconnect lists ${JSON.stringify(held)}, not B with ${b.bytes} bytes`);
  check(!held!.some((h) => h.name === c.name), "the hello after the reconnect lists C");
  state.held = held!.map((h) => h.name);
  return pass(board.lines()[at]);
});

const assetDrop: HilTest = test("asset-drop", "asset-no-space", async (board, relay) => {
  const { timeouts_s } = board.config;
  const held = stateOf(board).held!;
  await relay.stopAll();
  const mark = board.lines().length;
  const stub = await startStub(board, relay, { dropAssets: held });
  const hello = await expectHello(board, stub, timeouts_s.relay_connect);
  const names = (listed(hello) ?? []).map((h) => h.name).sort();
  check(held.every((n) => names.includes(n)), `the hello lists ${JSON.stringify(names)}, not what the last test left: ${JSON.stringify(held)}`);
  const dropped = await stub.waitForEvent("drop", timeouts_s.screen_apply * 1000);
  check(dropped !== null, "the stub sent no drop");
  const sent = Array.isArray(dropped!.names) ? (dropped!.names as unknown[]).map(String).sort() : [];
  check(JSON.stringify(sent) === JSON.stringify([...held].sort()), `the stub dropped ${JSON.stringify(sent)}, not ${JSON.stringify([...held].sort())}`);
  const at = await lineIndex(board, ASSET_DROP_PATTERN, mark, board.now() + timeouts_s.screen_apply * 1000);
  check(at >= 0, `no asset-drop line within ${timeouts_s.screen_apply} s`);
  const line = parseAssetDrop(board.lines()[at]!);
  check(line !== null && line.names === held.length && line.removed === held.length, `the asset-drop line is not names=${held.length} removed=${held.length}: ${board.lines()[at]}`);
  noOtherHello(stub, "during the test");
  await stopStub(stub);
  const again = await startStub(board, relay, {});
  const left = listed(await expectHello(board, again, timeouts_s.reconnect));
  check(left !== undefined, "the hello after the reconnect has no assets");
  check(left!.length === 0, `the hello after the drop lists ${JSON.stringify(left)}, not an empty list`);
  return pass(board.lines()[at]);
});

export const assetTests: HilTest[] = [assetStore, assetOffline, assetNoSpace, assetDrop];
