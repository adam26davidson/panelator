// The five tests of the screen config (spec 224 AC-19): the board greets the stub, applies the screen it pushes, keeps
// it when it is pushed again, refuses one laid out for another panel without closing the connection, and renders the
// stored screen after a reset with no backend (the offline rule).
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Board, BoardRelay } from "../board.ts";
import {
  HELLO_PATTERN, parseBanner, parseCalls, parseHello, parsePlacement, parseScreen, parseStatus, parseStorage, SCREEN_PATTERN,
  STATUS_PATTERN, STORAGE_PATTERN, type ScreenLine, type Status,
} from "../lines.ts";
import type { Stub } from "../relay-stub.ts";
import { bannerAt, lineIndex } from "./find.ts";
import type { HilTest, TestOutcome } from "./index.ts";
import { judgeRendering, networkOutcome, recordOutcome, windows } from "./network.ts";

const SCREENS = new URL("../../screens/", import.meta.url);
const QUOTED_LINES = 12;
const QUOTED_EVENTS = 8;
const EVENT_WITHIN_MS = 5000;
const CALLS_WITHIN_MS = 2000;

/** What the five tests hand on to each other, per run. */
interface State {
  stub?: Stub;
  sha256?: string;
  bytes?: number;
  appliedAt?: number;
  calls?: number;
}
const states = new WeakMap<Board, State>();
const stateOf = (board: Board): State => {
  const state = states.get(board) ?? {};
  states.set(board, state);
  return state;
};
const stubs = new WeakMap<Board, Stub[]>();

class Failed extends Error {}
const check = (ok: boolean, message: string): void => {
  if (!ok) throw new Failed(message);
};

/** The screen's file as the harness writes it for the stub: the committed placements, and the panel of board.json. */
export function screenFile(board: Board, relay: BoardRelay, narrower = 0): string {
  const { panel, screens } = board.config.expected;
  const placements = (JSON.parse(readFileSync(new URL(screens.file, SCREENS), "utf8")) as { placements: unknown[] }).placements;
  const file = join(relay.certDir, `screen-${narrower}.json`);
  writeFileSync(file, JSON.stringify({ panel: { width: panel.w * panel.chain - narrower, height: panel.h }, placements }));
  return file;
}

async function startStub(board: Board, relay: BoardRelay, narrower = 0): Promise<Stub> {
  const { relay: expected } = board.config.expected;
  const stub = await relay.start({
    certDir: relay.certDir, host: relay.host, port: relay.port, downRate: 0, downSize: expected.down_size, pushScreen: screenFile(board, relay, narrower),
  });
  stubs.set(board, [...(stubs.get(board) ?? []), stub]);
  stateOf(board).stub = stub;
  return stub;
}

function failure(board: Board, message: string): TestOutcome {
  const lines = board.lines().filter((l) => /panelator (screen|hello|storage|placement|relay|status) /.test(l)).slice(-QUOTED_LINES);
  const events = (stubs.get(board) ?? []).flatMap((s) => s.events()).slice(-QUOTED_EVENTS).map((e) => JSON.stringify(e));
  return { status: "fail", message: `${message}\nlines: ${lines.join(" | ") || "none"}\nstub events: ${events.join(" ") || "none"}` };
}

const results = new WeakMap<Board, Map<string, TestOutcome["status"]>>();
const test = (name: string, starts: string, body: (board: Board, relay: BoardRelay) => Promise<TestOutcome>): HilTest => ({
  name,
  async run(board) {
    const done = results.get(board) ?? new Map<string, TestOutcome["status"]>();
    results.set(board, done);
    const before = starts === "spike-load" ? networkOutcome(board, "spike-load")?.status : done.get(starts);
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

async function expectLine(board: Board, pattern: RegExp, from: number, seconds: number, what: string): Promise<number> {
  const at = await lineIndex(board, pattern, from, board.now() + seconds * 1000);
  check(at >= 0, `no ${what} within ${seconds} s`);
  return at;
}

/** The index of the first screen line from `from` on with that source and state. */
export async function expectScreen(board: Board, from: number, seconds: number, source: ScreenLine["source"], state: ScreenLine["state"]): Promise<{ at: number; line: ScreenLine }> {
  const deadline = board.now() + seconds * 1000;
  for (let start = from; ; ) {
    const at = await lineIndex(board, SCREEN_PATTERN, start, deadline);
    check(at >= 0, `no screen source=${source} state=${state} line within ${seconds} s`);
    const line = parseScreen(board.lines()[at]!);
    if (line?.source === source && line.state === state) return { at, line };
    start = at + 1;
  }
}

/** The firmware version of an image built from this banner (spec 224 AC-5). */
const versionOf = (board: Board): string => `0.0.0-dev+g${parseBanner(board.lines()[bannerAt(board)]!)!.sha.slice(0, 40)}`;

/** The placement line of the screen's first placement from `from` on: running, and the widget the file names. The board prints it before the applied line (spec 224 AC-9), so `from` is the start of the boot or connection. */
async function expectPlacement(board: Board, from: number, module: string): Promise<void> {
  const at = await lineIndex(board, /panelator placement scene=screen i=0 /, from, board.now() + board.config.timeouts_s.screen_apply * 1000);
  const placed = at < 0 ? null : parsePlacement(board.lines()[at]!);
  check(placed?.module === module && placed.state === "running", `no placement line scene=screen i=0 module=${module} state=running with the applied line`);
}

/** The status lines from `from` on, as many as `count`, waiting for them. */
async function statuses(board: Board, from: number, count: number): Promise<{ at: number; status: Status }[]> {
  const found: { at: number; status: Status }[] = [];
  let next = from;
  while (found.length < count) {
    const at = await lineIndex(board, STATUS_PATTERN, next, board.now() + board.config.timeouts_s.status * 1000);
    check(at >= 0, `only ${found.length} of ${count} status lines within ${board.config.timeouts_s.status} s each`);
    const status = parseStatus(board.lines()[at]!);
    check(status !== null, `unparsable status line: ${board.lines()[at]}`);
    found.push({ at, status: status! });
    next = at + 1;
  }
  return found;
}

/** The calls of the screen's widget in the calls line right after the status line at `at`, waiting for it. */
async function callsAfter(board: Board, at: number, module: string): Promise<number | undefined> {
  const found = await lineIndex(board, new RegExp(`panelator calls i=\\d+ module=${module} `), at + 1, board.now() + CALLS_WITHIN_MS);
  if (found < 0) return undefined;
  const nextStatus = board.lines().findIndex((l, i) => i > at && STATUS_PATTERN.test(l));
  return nextStatus >= 0 && nextStatus < found ? undefined : parseCalls(board.lines()[found]!)?.calls;
}

/**
 * The two windows of the rule: the status lines after `from`, the screen config and the pushes the test says. The
 * first status line after `from` closes a window that began before the applied line (the apply, and at boot the
 * start of the content loop and of WiFi, fall in it), so the rule is judged on the windows after it: spec 224 AC-9
 * holds the content rate in every window that begins after the `applied` line.
 */
async function holdsTheScreen(board: Board, from: number, pushes: number | undefined): Promise<{ both: string; calls: number[] }> {
  const { screens } = board.config.expected;
  const [straddling, ...three] = await statuses(board, from, 4);
  for (const { status, at } of [straddling!, ...three]) {
    check(status.screen === "config", `the status line says screen=${String(status.screen)}, not config: ${board.lines()[at]}`);
    if (pushes !== undefined) check(status.pushes === pushes, `pushes is ${String(status.pushes)}, not ${pushes}: ${board.lines()[at]}`);
  }
  const judged = windows(board, three[0]!.at).slice(0, 2);
  const note = await judgeRendering(board, judged);
  const calls: (number | undefined)[] = [];
  for (const { at } of three) calls.push(await callsAfter(board, at, screens.module));
  check(calls.every((c) => c !== undefined), `no calls line for ${screens.module} after each status line`);
  const rise = calls[2]! - calls[0]!;
  const seconds = three[2]!.status.uptime_s - three[0]!.status.uptime_s;
  check(Math.abs(rise - screens.hz * seconds) <= screens.calls_slack, `${screens.module}'s calls rose by ${rise} in ${seconds} s, at ${screens.hz} Hz`);
  return { both: note ?? "", calls: calls as number[] };
}

export const screenHello: HilTest = test("screen-hello", "spike-load", async (board, relay) => {
  const { timeouts_s, panel } = { timeouts_s: board.config.timeouts_s, panel: board.config.expected.panel };
  const from = bannerAt(board);
  const storage = board.lines().slice(from).map(parseStorage).find((s) => s !== null);
  check(storage !== undefined && storage !== "failed", `no storage line that is not state=failed this boot (${String(storage)})`);
  check(board.lines().slice(from).some((l) => parseScreen(l)?.source === "boot" && parseScreen(l)?.state === "none"), "no screen source=boot state=none line this boot");
  await relay.stopAll();
  const mark = board.lines().length;
  const stub = await startStub(board, relay);
  const hello = await stub.waitForEvent("hello", timeouts_s.relay_connect * 1000);
  check(hello !== null, `the stub got no hello within ${timeouts_s.relay_connect} s`);
  const wantVersion = versionOf(board);
  const size = hello!.panel as { width?: number; height?: number };
  check(hello!.firmware_version === wantVersion, `the hello's version is ${String(hello!.firmware_version)}, not ${wantVersion}`);
  check(size.width === panel.w * panel.chain && size.height === panel.h, `the hello's panel is ${JSON.stringify(size)}, not ${panel.w * panel.chain}x${panel.h}`);
  const at = await expectLine(board, HELLO_PATTERN, mark, 10, "hello line");
  const line = parseHello(board.lines()[at]!);
  check(line !== null && line.bytes === hello!.bytes, `the hello line says ${String(line?.bytes)} bytes, the stub got ${String(hello!.bytes)}: ${board.lines()[at]}`);
  return pass(board.lines()[at]);
});

export const screenApply: HilTest = test("screen-apply", "screen-hello", async (board) => {
  const { timeouts_s } = board.config;
  const stub = stateOf(board).stub!;
  const push = await stub.waitForEvent("push", timeouts_s.screen_apply * 1000);
  check(push !== null, "the stub sent no push");
  const { at, line } = await expectScreen(board, bannerAt(board), timeouts_s.screen_apply, "push", "applied");
  check(line.sha256 === push!.sha256 && line.bytes === push!.bytes, `the applied line has sha256 ${String(line.sha256)} and ${String(line.bytes)} bytes, the push ${String(push!.sha256)} and ${String(push!.bytes)}`);
  check(line.stored === 1 && line.placements === 1, `the applied line is not placements=1 stored=1: ${board.lines()[at]}`);
  await expectPlacement(board, bannerAt(board), board.config.expected.screens.module);
  const state = stateOf(board);
  state.sha256 = line.sha256;
  state.bytes = line.bytes;
  state.appliedAt = at;
  const held = await holdsTheScreen(board, at + 1, 1);
  state.calls = held.calls[2];
  return pass(board.lines()[at]);
});

export const screenRepush: HilTest = test("screen-repush", "screen-apply", async (board, relay) => {
  const { timeouts_s } = board.config;
  const state = stateOf(board);
  state.stub!.signal("SIGTERM");
  check(await state.stub!.exited(EVENT_WITHIN_MS), "the stub did not stop on SIGTERM");
  const mark = board.lines().length;
  const stub = await startStub(board, relay);
  check((await stub.waitForEvent("hello", timeouts_s.reconnect * 1000)) !== null, `no new hello within ${timeouts_s.reconnect} s`);
  const { at, line } = await expectScreen(board, mark, timeouts_s.screen_apply, "push", "unchanged");
  check(line.sha256 === state.sha256, `the unchanged line has sha256 ${String(line.sha256)}, not ${String(state.sha256)}`);
  const next = (await statuses(board, at + 1, 1))[0]!;
  check(!board.lines().slice(mark).some((l) => parsePlacement(l)?.scene === "screen"), "a placement line followed: the scene was rebuilt");
  const calls = await callsAfter(board, next.at, board.config.expected.screens.module);
  check(calls !== undefined && calls >= (state.calls ?? 0), `the clock's calls went from ${String(state.calls)} to ${String(calls)}: it started again`);
  return pass(board.lines()[at]);
});

export const screenRefused: HilTest = test("screen-refused", "screen-repush", async (board, relay) => {
  const { timeouts_s, screens } = { timeouts_s: board.config.timeouts_s, screens: board.config.expected.screens };
  const state = stateOf(board);
  const lastStatus = board.lines().map(parseStatus).findLast((s) => s !== null);
  const before = lastStatus?.push_refused;
  check(before !== undefined, "no status line with push_refused before the restart");
  state.stub!.signal("SIGTERM");
  check(await state.stub!.exited(EVENT_WITHIN_MS), "the stub did not stop on SIGTERM");
  const mark = board.lines().length;
  await startStub(board, relay, screens.narrower_by);
  const { at, line } = await expectScreen(board, mark, timeouts_s.reconnect + timeouts_s.screen_apply, "push", "refused");
  check(line.reason === "panel", `the screen was refused for ${String(line.reason)}, not panel`);
  const next = (await statuses(board, at + 1, 1))[0]!;
  check(next.status.screen === "config", `the status line says screen=${String(next.status.screen)}, not config`);
  check(next.status.push_refused === before! + 1, `push_refused is ${String(next.status.push_refused)}, not ${before! + 1}`);
  const since = board.lines().slice(at + 1);
  check(!since.some((l) => /panelator relay state=(closed|retry) /.test(l)), "the relay closed after the refusal");
  check(next.status.net === "up", `net is ${String(next.status.net)}, not up`);
  check(!since.some((l) => parseScreen(l)?.state === "applied"), "an applied line followed the refusal");
  return pass(board.lines()[at]);
});

export const screenOffline: HilTest = test("screen-offline", "screen-refused", async (board, relay) => {
  const { timeouts_s, screens } = { timeouts_s: board.config.timeouts_s, screens: board.config.expected.screens };
  const state = stateOf(board);
  await relay.stopAll();
  check(board.reset !== undefined, "the run cannot reset the board");
  const mark = board.lines().length;
  await board.reset!();
  const bannerFrom = await expectLine(board, /panelator boot /, mark, timeouts_s.banner, "boot banner after the reset");
  const { at, line } = await expectScreen(board, bannerFrom, timeouts_s.runtime + timeouts_s.conformance, "boot", "applied");
  check(line.sha256 === state.sha256 && line.placements === 1, `the boot's screen is ${String(line.sha256)} with ${String(line.placements)} placements, not ${String(state.sha256)} with 1`);
  await expectPlacement(board, bannerFrom, screens.module);
  const held = await holdsTheScreen(board, at + 1, undefined);
  const relayLines = board.lines().slice(at).filter((l) => /panelator relay /.test(l));
  check(relayLines.every((l) => /state=retry /.test(l)), `relay lines other than retry with no backend: ${relayLines.join(" | ")}`);
  return pass(held.both || board.lines()[at]);
});

export const screenTests: HilTest[] = [screenHello, screenApply, screenRepush, screenRefused, screenOffline];
void STORAGE_PATTERN;
