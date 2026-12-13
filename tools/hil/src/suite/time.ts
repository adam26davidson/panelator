// The three tests of the board's time (spec 247 AC-12): the board takes the time the stub sends and its rule, the rule's
// offset follows a transition close ahead and survives a reset, and a reconnection after the time is set refuses an
// expired certificate. Each starts from the one before it (time-set from reset-button) and is skipped when that did not
// succeed. Their stubs run with --down-rate 0.
import { readFileSync } from "node:fs";
import { X509Certificate } from "node:crypto";
import { join } from "node:path";
import type { Board, BoardRelay } from "../board.ts";
import { BANNER_PATTERN, parseCalls, parsePlacement, parseScreen, parseStatus, parseTime, parseTz, STATUS_PATTERN, type Status, type TimeLine, type TzLine } from "../lines.ts";
import type { Stub, StubEvent, StubOptions } from "../relay-stub.ts";
import { lineIndex } from "./find.ts";
import type { HilTest, TestOutcome } from "./index.ts";
import { networkOutcome, recordOutcome } from "./network.ts";
import { screenFile } from "./screens.ts";

/** The host's clock and the stub's certificate dates, which the unit tests replace (spec 247 AC-12). */
export const timeEnv = {
  now: (): number => Date.now(),
  sleep: (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms)),
  notAfterMs: (certDir: string): number => notAfterMs(certDir),
};

const QUOTED_LINES = 14;
const QUOTED_EVENTS = 8;
const EXIT_WITHIN_MS = 5000;
const CALLS_WITHIN_MS = 3000;
const AFTER_TRANSITION_MS = 3000;
const ZONE = "Etc/Panelator-Test";

class Failed extends Error {}
const check = (ok: boolean, message: string): void => {
  if (!ok) throw new Failed(message);
};

const stubs = new WeakMap<Board, Stub[]>();
const current = new WeakMap<Board, Stub>();
const results = new WeakMap<Board, Map<string, TestOutcome["status"]>>();

const TIME_LINE = /panelator (time|tz|screen|placement|relay|message|status|boot) /;

function failure(board: Board, message: string): TestOutcome {
  const lines = board.lines().filter((l) => TIME_LINE.test(l) && !STATUS_PATTERN.test(l)).slice(-QUOTED_LINES);
  const status = board.lines().filter((l) => STATUS_PATTERN.test(l)).slice(-1);
  const events = (stubs.get(board) ?? []).flatMap((s) => s.events()).slice(-QUOTED_EVENTS).map((e) => JSON.stringify(e));
  return { status: "fail", message: `${message}\nlines: ${[...lines, ...status].join(" | ") || "none"}\nstub events: ${events.join(" ") || "none"}` };
}

async function expectLine(board: Board, pattern: RegExp, from: number, seconds: number, what: string): Promise<number> {
  const at = await lineIndex(board, pattern, from, board.now() + seconds * 1000);
  check(at >= 0, `no ${what} within ${seconds} s`);
  return at;
}

/** The first line from `from` on that `read` accepts and `ok` holds for, waiting `seconds` for it. */
async function expectRead<T>(board: Board, pattern: RegExp, read: (line: string) => T | null, ok: (value: T) => boolean, from: number, seconds: number, what: string): Promise<{ at: number; value: T }> {
  const deadline = board.now() + seconds * 1000;
  for (let start = from; ; ) {
    const at = await lineIndex(board, pattern, start, deadline);
    check(at >= 0, `no ${what} within ${seconds} s`);
    const value = read(board.lines()[at]!);
    if (value !== null && ok(value)) return { at, value };
    start = at + 1;
  }
}

const expectTime = (board: Board, from: number, seconds: number, ok: (t: TimeLine) => boolean, what: string) => expectRead(board, /panelator time /, parseTime, ok, from, seconds, what);
const expectTz = (board: Board, from: number, seconds: number, ok: (t: TzLine) => boolean, what: string) => expectRead(board, /panelator tz /, parseTz, ok, from, seconds, what);

/** Ends the running stub, if any, and starts one with these options, with no filler. */
async function restart(board: Board, relay: BoardRelay, options: Partial<StubOptions> = {}): Promise<Stub> {
  const old = current.get(board);
  if (old) {
    old.signal("SIGTERM");
    check(await old.exited(EXIT_WITHIN_MS), "the stub did not stop on SIGTERM");
    current.delete(board);
  }
  await relay.stopAll();
  const stub = await relay.start({ certDir: relay.certDir, host: relay.host, port: relay.port, downRate: 0, downSize: board.config.expected.relay.down_size, ...options });
  stubs.set(board, [...(stubs.get(board) ?? []), stub]);
  current.set(board, stub);
  return stub;
}

async function stopStub(board: Board, relay: BoardRelay): Promise<void> {
  const old = current.get(board);
  if (old) {
    old.signal("SIGTERM");
    check(await old.exited(EXIT_WITHIN_MS), "the stub did not stop on SIGTERM");
    current.delete(board);
  }
  await relay.stopAll();
}

async function expectEvent(stub: Stub, name: string, seconds: number, after?: StubEvent): Promise<StubEvent> {
  const event = await stub.waitForEvent(name, seconds * 1000, after);
  check(event !== null, `the stub printed no ${name} event within ${seconds} s`);
  return event!;
}

/** The status lines from `from` on, `count` of them, waiting for each. */
async function statuses(board: Board, from: number, count: number): Promise<{ at: number; status: Status }[]> {
  const found: { at: number; status: Status }[] = [];
  for (let next = from; found.length < count; ) {
    const at = await lineIndex(board, STATUS_PATTERN, next, board.now() + board.config.timeouts_s.status * 1000);
    check(at >= 0, `only ${found.length} of ${count} status lines within ${board.config.timeouts_s.status} s each`);
    const status = parseStatus(board.lines()[at]!);
    check(status !== null, `unparsable status line: ${board.lines()[at]}`);
    found.push({ at, status: status! });
    next = at + 1;
  }
  return found;
}

/** The host's time in milliseconds when the line at `at` arrived. */
const hostTimeOf = (board: Board, at: number): number => timeEnv.now() - (board.now() - board.arrivedAt(at));

/** The boot that starts at the first banner from `from` on. */
const bootAfter = (board: Board, from: number, seconds: number): Promise<number> => expectLine(board, BANNER_PATTERN, from, seconds, "boot banner");

/** The calls of the screen's widget in the calls line right after the status line at `at`. */
async function callsAfter(board: Board, at: number, module: string): Promise<number | undefined> {
  const found = await lineIndex(board, new RegExp(`panelator calls i=\\d+ module=${module} `), at + 1, board.now() + CALLS_WITHIN_MS);
  if (found < 0) return undefined;
  const nextStatus = board.lines().findIndex((l, i) => i > at && STATUS_PATTERN.test(l));
  return nextStatus >= 0 && nextStatus < found ? undefined : parseCalls(board.lines()[found]!)?.calls;
}

const test = (name: string, starts: string, body: (board: Board, relay: BoardRelay) => Promise<TestOutcome>): HilTest => ({
  name,
  async run(board) {
    const done = results.get(board) ?? new Map<string, TestOutcome["status"]>();
    results.set(board, done);
    const before = starts === "reset-button" ? networkOutcome(board, "reset-button")?.status : done.get(starts);
    let outcome: TestOutcome;
    if (before !== "pass") outcome = { status: "skip", message: `${starts} did not pass` };
    else if (!board.relay) outcome = { status: "skip", message: "the run has no relay rig" };
    else {
      try {
        outcome = await body(board, board.relay);
      } catch (e) {
        outcome = failure(board, e instanceof Error ? e.message : String(e));
      }
    }
    done.set(name, outcome.status);
    recordOutcome(board, name, outcome.status);
    return outcome;
  },
});

const pass = (message?: string): TestOutcome => (message ? { status: "pass", message } : { status: "pass" });

/**
 * The rule of time-rule (spec 247 AC-12): daylight time starts at T, the host's time plus 60 s rounded up to a second, and
 * ends half a year later. `d` is T's day of the year counted from 0 (the `n` form, February 29 counted), `hh:mm:ss` its UTC
 * time and `e` = (d + 182) mod 365.
 */
export function transitionRule(hostMs: number): { rule: string; at: Date } {
  const at = new Date(Math.ceil((hostMs + 60_000) / 1000) * 1000);
  const d = Math.round((Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()) - Date.UTC(at.getUTCFullYear(), 0, 1)) / 86_400_000);
  const e = (d + 182) % 365;
  const two = (n: number): string => String(n).padStart(2, "0");
  return { rule: `<+00>0<+01>-1,${d}/${two(at.getUTCHours())}:${two(at.getUTCMinutes())}:${two(at.getUTCSeconds())},${e}/0`, at };
}

export const timeSet: HilTest = test("time-set", "reset-button", async (board, relay) => {
  const { timeouts_s, expected } = board.config;
  const { time, screens } = expected;
  check(board.writeNetwork !== undefined, "the run cannot write the network configuration");
  const mark = board.lines().length;
  await board.writeNetwork!();
  const banner = await bootAfter(board, mark, timeouts_s.reset);
  await expectTz(board, banner, timeouts_s.reset, (t) => t.source === "boot" && t.state === "none", "tz source=boot state=none line after the wipe");
  const stub = await restart(board, relay, { pushScreen: screenFile(board, relay), time: true, timeZone: time.zone, timeRule: time.rule });
  const wait = timeouts_s.reconnect + timeouts_s.screen_apply;
  await expectRead(board, /panelator screen /, parseScreen, (s) => s.source === "push" && s.state === "applied", banner, wait, "screen source=push state=applied line");
  const placement = await expectLine(board, /panelator placement scene=screen i=0 /, banner, timeouts_s.screen_apply, "placement line of the clock");
  const placed = parsePlacement(board.lines()[placement]!);
  check(placed?.module === screens.module && placed.state === "running", `the clock's placement line is not state=running: ${board.lines()[placement]}`);
  const event = await expectEvent(stub, "time", timeouts_s.time);
  const taken = await expectTime(board, banner, timeouts_s.time, (t) => t.unix_ms === event.unix_ms && t.zone === time.zone && t.first, `time unix_ms=${String(event.unix_ms)} zone=${time.zone} first=1 line`);
  const stored = await expectTz(board, taken.at, timeouts_s.time, (t) => t.source === "relay" && t.state === "stored" && t.zone === time.zone && t.utc_offset_s === 19800, `tz source=relay state=stored zone=${time.zone} utc_offset_s=19800 line`);
  const [straddling, ...three] = await statuses(board, stored.at + 1, 4);
  for (const { status, at } of [straddling!, ...three]) {
    check(status.clock === "set", `the status line says clock=${String(status.clock)}, not set: ${board.lines()[at]}`);
    check(status.utc_offset_s === 19800, `the status line says utc_offset_s=${String(status.utc_offset_s)}, not 19800: ${board.lines()[at]}`);
    check(status.screen === "config", `the status line says screen=${String(status.screen)}, not config: ${board.lines()[at]}`);
    const host = hostTimeOf(board, at) / 1000;
    check(Math.abs((status.unix_s ?? 0) - host) <= time.tolerance_s, `the board's unix_s ${String(status.unix_s)} is ${Math.round((status.unix_s ?? 0) - host)} s from the host's clock, beyond ${time.tolerance_s} s: ${board.lines()[at]}`);
  }
  const calls: (number | undefined)[] = [];
  for (const { at } of three) calls.push(await callsAfter(board, at, screens.module));
  check(calls.every((c) => c !== undefined), `no calls line for ${screens.module} after each status line`);
  const rise = calls[2]! - calls[0]!;
  const seconds = three[2]!.status.uptime_s - three[0]!.status.uptime_s;
  check(Math.abs(rise - screens.hz * seconds) <= screens.calls_slack, `${screens.module}'s calls rose by ${rise} in ${seconds} s, at ${screens.hz} Hz`);
  return pass(board.lines()[taken.at]);
});

export const timeRule: HilTest = test("time-rule", "time-set", async (board, relay) => {
  const { timeouts_s } = board.config;
  const { rule, at } = transitionRule(timeEnv.now());
  const mark = board.lines().length;
  await restart(board, relay, { time: true, timeZone: ZONE, timeRule: rule });
  const taken = await expectTime(board, mark, timeouts_s.reconnect, (t) => t.zone === ZONE && !t.first, `time zone=${ZONE} first=0 line`);
  const stored = await expectTz(board, taken.at, timeouts_s.reconnect, (t) => t.source === "relay" && t.state === "stored" && t.zone === ZONE && t.utc_offset_s === 0, `tz source=relay state=stored zone=${ZONE} utc_offset_s=0 line`);
  // A status line read before T says 0; one read 3 s or more after T says 3600.
  const [before] = await statuses(board, stored.at + 1, 1);
  check((before!.status.unix_s ?? 0) * 1000 < at.getTime(), `the board was slower than 60 s to take the rule: the status line came after ${at.toISOString()}`);
  check(before!.status.utc_offset_s === 0, `the status line before the transition says utc_offset_s=${String(before!.status.utc_offset_s)}, not 0: ${board.lines()[before!.at]}`);
  const after = at.getTime() + AFTER_TRANSITION_MS;
  const waitMs = after - timeEnv.now();
  if (waitMs > 0) await timeEnv.sleep(waitMs);
  for (let from = before!.at + 1; ; ) {
    const [next] = await statuses(board, from, 1);
    // The status line's own clock decides, not when the harness read it: a line may be read long after it was written.
    if ((next!.status.unix_s ?? 0) * 1000 >= after) {
      check(next!.status.utc_offset_s === 3600, `the status line after the transition says utc_offset_s=${String(next!.status.utc_offset_s)}, not 3600: ${board.lines()[next!.at]}`);
      break;
    }
    from = next!.at + 1;
  }
  await stopStub(board, relay);
  check(board.reset !== undefined, "the run cannot reset the board");
  const resetMark = board.lines().length;
  await board.reset!();
  const banner = await bootAfter(board, resetMark, timeouts_s.reset);
  await expectTz(board, banner, timeouts_s.reset, (t) => t.source === "boot" && t.state === "loaded" && t.zone === ZONE, `tz source=boot state=loaded zone=${ZONE} line`);
  const [first, second] = await statuses(board, banner, 2);
  for (const { status, at: line } of [first!, second!]) check(status.clock === "unset", `the status line after the reset says clock=${String(status.clock)}, not unset: ${board.lines()[line]}`);
  return pass(`rule ${rule}`);
});

/** The `notAfter` of the stub's server certificate, in milliseconds. */
export function notAfterMs(certDir: string): number {
  return Date.parse(new X509Certificate(readFileSync(join(certDir, "server.pem"))).validTo);
}

export const timeCertDates: HilTest = test("time-cert-dates", "time-rule", async (board, relay) => {
  const { timeouts_s } = board.config;
  const notAfter = timeEnv.notAfterMs(relay.certDir);
  check(Number.isFinite(notAfter), "the stub's certificate has no readable notAfter");
  let mark = board.lines().length;
  // The first connection of the boot is not date-checked, whatever the clock says.
  const far = await restart(board, relay, { time: true, timeZone: "UTC", timeRule: "UTC0", timeStartMs: notAfter + 86_400_000 });
  const farEvent = await expectEvent(far, "time", timeouts_s.reconnect + timeouts_s.time);
  await expectTime(board, mark, timeouts_s.time, (t) => t.unix_ms === farEvent.unix_ms && t.first, "time first=1 line with the stub's time");
  // The same certificate, a connection after the clock is past its notAfter: refused as the cert error.
  mark = board.lines().length;
  const near = await restart(board, relay, { time: true, timeZone: "UTC", timeRule: "UTC0" });
  const hellos = (stub: Stub): number => stub.events().filter((e) => e.event === "hello").length;
  const hellosAtStart = hellos(near);
  const wait = timeouts_s.reconnect + timeouts_s.time;
  const deadline = board.now() + wait * 1000;
  let errors = 0;
  for (let from = mark; errors < 2; ) {
    const at = await lineIndex(board, /panelator relay state=retry .*error=cert /, from, deadline);
    check(at >= 0, `only ${errors} relay state=retry error=cert lines within ${wait} s, not 2`);
    errors++;
    from = at + 1;
  }
  check(!board.lines().slice(mark).some((l) => /panelator relay state=connected /.test(l)), "the board connected with the clock past the certificate's notAfter");
  check(hellos(near) === hellosAtStart, "the stub got a hello from the board with the clock past the certificate's notAfter");
  // A reset puts the clock back to unset: the first connection of the boot is not date-checked, and the time is the host's.
  check(board.reset !== undefined, "the run cannot reset the board");
  mark = board.lines().length;
  await board.reset!();
  const banner = await bootAfter(board, mark, timeouts_s.reset);
  await expectLine(board, /panelator relay state=connected /, banner, timeouts_s.reconnect + timeouts_s.reset, "relay state=connected line after the reset");
  const hostEvent = await expectEvent(near, "time", timeouts_s.time);
  const host = await expectTime(board, banner, timeouts_s.time, (t) => t.unix_ms === hostEvent.unix_ms && t.first, "time first=1 line with the host's time");
  // The certificate's dates now hold the clock's time: a further connection of the same boot is accepted.
  mark = board.lines().length;
  await restart(board, relay, { time: true, timeZone: "UTC", timeRule: "UTC0" });
  await expectLine(board, /panelator relay state=connected /, mark, timeouts_s.reconnect, "relay state=connected line with the clock set");
  return pass(board.lines()[host.at]);
});

export const timeTests: HilTest[] = [timeSet, timeRule, timeCertDates];
