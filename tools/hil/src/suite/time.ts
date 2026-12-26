// The three tests of the board's time (spec 247 AC-12): the board takes the time the stub sends and the clock screen
// runs on it with the offset of its rule (time-set); the offset follows a rule whose daylight time starts a minute
// ahead and the rule survives a reset (time-rule); and once the clock is set a connection whose certificate is out of
// date is refused as the cert error, while the first connection of a boot is not checked (time-cert-dates). Each starts
// from the one before it and is skipped when that did not succeed.
import { readFileSync } from "node:fs";
import { X509Certificate } from "node:crypto";
import { join } from "node:path";
import type { Board, BoardRelay } from "../board.ts";
import {
  parseCalls, parsePlacement, parseRelay, parseScreen, parseStatus, parseTime, parseTz, PLACEMENT_PATTERN, SCREEN_PATTERN,
  STATUS_PATTERN, TIME_PATTERN, TZ_PATTERN, type Status,
} from "../lines.ts";
import type { Stub, StubEvent, StubOptions } from "../relay-stub.ts";
import { lineIndex } from "./find.ts";
import type { HilTest, TestOutcome } from "./index.ts";
import { recordOutcome, networkOutcome } from "./network.ts";
import { screenFile } from "./screens.ts";
import { resetButtonBoot } from "./provisioning.ts";

const QUOTED_LINES = 14;
const QUOTED_EVENTS = 8;
const EXIT_WITHIN_MS = 5000;
const TEST_ZONE = "Etc/Panelator-Test";
const AFTER_T_S = 3;
const AHEAD_S = 60;
const DAY_MS = 86_400_000;
const CERT_RETRIES = 2;

class Failed extends Error {}
const check = (ok: boolean, message: string): void => {
  if (!ok) throw new Failed(message);
};

const TIME_LINE = /panelator (time|tz|relay|screen|placement|message|status|boot) /;
const stubs = new WeakMap<Board, Stub[]>();
const running = new WeakMap<Board, Stub>();

function failure(board: Board, message: string): TestOutcome {
  const lines = board.lines().filter((l) => TIME_LINE.test(l) && !STATUS_PATTERN.test(l)).slice(-QUOTED_LINES);
  const status = board.lines().filter((l) => STATUS_PATTERN.test(l)).slice(-1);
  const events = (stubs.get(board) ?? []).flatMap((s) => s.events()).slice(-QUOTED_EVENTS).map((e) => JSON.stringify(e));
  return { status: "fail", message: `${message}\nlines: ${[...lines, ...status].join(" | ") || "none"}\nstub events: ${events.join(" ") || "none"}` };
}

/** The first line from `from` on that matches, waiting `seconds` for it; a failure otherwise. */
async function expectLine(board: Board, pattern: RegExp, from: number, seconds: number, what: string): Promise<number> {
  const at = await lineIndex(board, pattern, from, board.now() + seconds * 1000);
  check(at >= 0, `no ${what} within ${seconds} s`);
  return at;
}

/** The first line from `from` on that `read` accepts, waiting `seconds` for it. */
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

/** Ends the running stub, if any, and starts one with these options; no filler. */
async function restart(board: Board, relay: BoardRelay, options: Partial<StubOptions>): Promise<Stub> {
  const before = running.get(board);
  if (before) {
    before.signal("SIGTERM");
    check(await before.exited(EXIT_WITHIN_MS), "the stub did not stop on SIGTERM");
  }
  await relay.stopAll();
  const stub = await relay.start({ certDir: relay.certDir, host: relay.host, port: relay.port, downRate: 0, downSize: board.config.expected.relay.down_size, ...options });
  stubs.set(board, [...(stubs.get(board) ?? []), stub]);
  running.set(board, stub);
  return stub;
}

async function expectEvent(stub: Stub, name: string, seconds: number, after?: StubEvent): Promise<StubEvent> {
  const event = await stub.waitForEvent(name, seconds * 1000, after);
  check(event !== null, `the stub printed no ${name} event within ${seconds} s`);
  return event!;
}

/** Maps the harness's clock to the host's: the host's time, in milliseconds, at the harness's time 0. */
const hostBase = (board: Board): number => Date.now() - board.now();

/** The day of the year counted from 0, and the UTC time of day, of a time in seconds. */
function dayAndTime(t: number): { d: number; hh: number; mm: number; ss: number } {
  const date = new Date(t * 1000);
  const d = Math.floor((t * 1000 - Date.UTC(date.getUTCFullYear(), 0, 1)) / DAY_MS);
  return { d, hh: date.getUTCHours(), mm: date.getUTCMinutes(), ss: date.getUTCSeconds() };
}

const two = (n: number): string => String(n).padStart(2, "0");

/** The rule whose daylight time starts at `t` (UTC seconds) and ends half a year later: `<+00>0<+01>-1,<d>/<hh>:<mm>:<ss>,<e>/0`. */
export function timeRule(t: number): string {
  const { d, hh, mm, ss } = dayAndTime(t);
  return `<+00>0<+01>-1,${d}/${two(hh)}:${two(mm)}:${two(ss)},${(d + 182) % 365}/0`;
}

/** T of time-rule: the host's time plus 60 s, rounded up to a second. */
export const startOf = (hostMs: number): number => Math.ceil((hostMs + AHEAD_S * 1000) / 1000);

/** The status lines from `from` on, as many as `count`, each with the host's time when it was read. */
async function statuses(board: Board, base: number, from: number, count: number): Promise<{ at: number; status: Status; read_ms: number }[]> {
  const found: { at: number; status: Status; read_ms: number }[] = [];
  for (let next = from; found.length < count; ) {
    const at = await expectLine(board, STATUS_PATTERN, next, board.config.timeouts_s.status, `status line (${found.length} of ${count})`);
    const status = parseStatus(board.lines()[at]!);
    check(status !== null, `unparsable status line: ${board.lines()[at]}`);
    found.push({ at, status: status!, read_ms: base + board.arrivedAt(at) });
    next = at + 1;
  }
  return found;
}

/** The calls of the clock in the calls line right after the status line at `at`. */
async function callsAfter(board: Board, at: number, module: string): Promise<number | undefined> {
  const found = await lineIndex(board, new RegExp(`panelator calls i=\\d+ module=${module} `), at + 1, board.now() + 2000);
  const next = board.lines().findIndex((l, i) => i > at && STATUS_PATTERN.test(l));
  return found < 0 || (next >= 0 && next < found) ? undefined : parseCalls(board.lines()[found]!)?.calls;
}

const results = new WeakMap<Board, Map<string, TestOutcome["status"]>>();
const test = (name: string, starts: string, body: (board: Board, relay: BoardRelay) => Promise<TestOutcome>): HilTest => ({
  name,
  async run(board) {
    const before = networkOutcome(board, starts)?.status ?? results.get(board)?.get(starts);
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
    const done = results.get(board) ?? new Map<string, TestOutcome["status"]>();
    results.set(board, done);
    done.set(name, outcome.status);
    recordOutcome(board, name, outcome.status);
    return outcome;
  },
});

const pass = (message?: string): TestOutcome => (message ? { status: "pass", message } : { status: "pass" });

export const timeSet: HilTest = test("time-set", "reset-button", async (board, relay) => {
  const { timeouts_s } = board.config;
  check(board.writeNetwork !== undefined, "the run cannot write the network configuration");
  const banner = board.lines().map((l, i) => (/panelator boot /.test(l) ? i : -1)).filter((i) => i >= 0).pop() ?? -1;
  check(banner >= 0, "no boot banner");
  const wipedFrom = resetButtonBoot.get(board)?.wipedFrom ?? banner;
  await expectRead(board, TZ_PATTERN, parseTz, (t) => t.source === "boot" && t.state === "none", wipedFrom, timeouts_s.reset, "tz source=boot state=none line after the wipe");
  const mark = board.lines().length;
  await board.writeNetwork!();
  // The boot after the write is read, and holds nothing time-set sends, before the stub starts (spec 500).
  const written = await expectLine(board, /panelator boot /, mark, timeouts_s.reset, "boot banner after the network write");
  const bootTz = await expectRead(board, TZ_PATTERN, parseTz, (t) => t.source === "boot", written, timeouts_s.reset, "tz source=boot line in the boot after the network write");
  const bootScreen = await expectRead(board, SCREEN_PATTERN, parseScreen, (s) => s.source === "boot", written, timeouts_s.reset, "screen source=boot line in the boot after the network write");
  check(bootTz.value.state === "none", `the boot after the network write already holds a stored rule before time-set's stub started: ${board.lines()[bootTz.at]}`);
  check(bootScreen.value.state === "none", `the boot after the network write already holds a stored screen before time-set's stub started: ${board.lines()[bootScreen.at]}`);
  try {
    return await afterStart(board, relay, written);
  } catch (e) {
    const again = board.lines().findIndex((l, i) => i > written && /panelator boot /.test(l));
    if (e instanceof Failed && again >= 0) throw new Failed(`${e.message}\nthe board booted again after time-set's stub started: ${board.lines()[again]}`);
    throw e;
  }
});

async function afterStart(board: Board, relay: BoardRelay, mark: number): Promise<TestOutcome> {
  const { timeouts_s, expected } = board.config;
  const want = expected.time;
  const { screens } = expected;
  const base = hostBase(board);
  const stub = await restart(board, relay, { pushScreen: screenFile(board, relay), time: true, timeZone: want.zone, timeRule: want.rule });
  const wait = timeouts_s.reconnect + timeouts_s.screen_apply;
  await expectRead(board, SCREEN_PATTERN, parseScreen, (s) => s.source === "push" && s.state === "applied", mark, wait, "screen source=push state=applied line");
  await expectRead(board, PLACEMENT_PATTERN, parsePlacement, (p) => p.scene === "screen" && p.module === screens.module && p.state === "running", mark, timeouts_s.screen_apply, `placement line module=${screens.module} state=running`);
  const event = await expectEvent(stub, "time", wait);
  const taken = await expectRead(board, TIME_PATTERN, parseTime, (t) => t.first, mark, timeouts_s.time, "time line with first=1");
  check(taken.value.unix_ms === event.unix_ms && taken.value.zone === want.zone, `the board's time line is ${board.lines()[taken.at]}, not unix_ms=${String(event.unix_ms)} zone=${want.zone} first=1`);
  const tz = await expectRead(board, TZ_PATTERN, parseTz, (t) => t.source === "relay", taken.at + 1, timeouts_s.time, "tz source=relay line");
  check(tz.value.state === "stored" && tz.value.zone === want.zone && tz.value.utc_offset_s === want.utc_offset_s, `the board's tz line is ${board.lines()[tz.at]}, not state=stored zone=${want.zone} utc_offset_s=${want.utc_offset_s}`);
  const seen = await statuses(board, base, tz.at + 1, 3);
  for (const { at, status, read_ms } of seen.slice(1)) {
    const line = board.lines()[at]!;
    check(status.clock === "set", `the status line says clock=${String(status.clock)}, not set: ${line}`);
    check(status.utc_offset_s === want.utc_offset_s, `the status line says utc_offset_s=${String(status.utc_offset_s)}, not ${want.utc_offset_s}: ${line}`);
    check(status.screen === "config", `the status line says screen=${String(status.screen)}, not config: ${line}`);
    const off = Math.abs((status.unix_s ?? 0) - read_ms / 1000);
    check(off <= want.tolerance_s, `the board's clock is ${off.toFixed(1)} s from the host's (unix_s=${String(status.unix_s)}), more than ${want.tolerance_s} s: ${line}`);
  }
  const calls = [];
  for (const { at } of seen) calls.push(await callsAfter(board, at, screens.module));
  check(calls.every((c) => c !== undefined), `no calls line for ${screens.module} after each status line`);
  const seconds = seen[2]!.status.uptime_s - seen[0]!.status.uptime_s;
  const rise = calls[2]! - calls[0]!;
  check(Math.abs(rise - screens.hz * seconds) <= screens.calls_slack, `${screens.module}'s calls rose by ${rise} in ${seconds} s, at ${screens.hz} Hz`);
  return pass(board.lines()[tz.at]);
}

export const timeRuleTest: HilTest = test("time-rule", "time-set", async (board, relay) => {
  const { timeouts_s } = board.config;
  check(board.reset !== undefined, "the run cannot reset the board");
  const base = hostBase(board);
  const t = startOf(Date.now());
  const rule = timeRule(t);
  const mark = board.lines().length;
  await restart(board, relay, { time: true, timeZone: TEST_ZONE, timeRule: rule });
  const taken = await expectRead(board, TIME_PATTERN, parseTime, (x) => !x.first, mark, timeouts_s.reconnect, "time line with first=0");
  const tz = await expectRead(board, TZ_PATTERN, parseTz, (x) => x.source === "relay", taken.at + 1, timeouts_s.reconnect, "tz source=relay line");
  check(tz.value.state === "stored" && tz.value.zone === TEST_ZONE && tz.value.utc_offset_s === 0, `the board's tz line is ${board.lines()[tz.at]}, not state=stored zone=${TEST_ZONE} utc_offset_s=0`);
  let before = 0;
  let after = 0;
  for (let next = tz.at + 1; after === 0; ) {
    const [one] = await statuses(board, base, next, 1);
    next = one!.at + 1;
    const line = board.lines()[one!.at]!;
    if (one!.read_ms < t * 1000) {
      check(one!.status.utc_offset_s === 0, `a status line read before T says utc_offset_s=${String(one!.status.utc_offset_s)}, not 0: ${line}`);
      before++;
    } else if (one!.read_ms >= (t + AFTER_T_S) * 1000) {
      check(one!.status.utc_offset_s === 3600, `a status line read ${AFTER_T_S} s or more after T says utc_offset_s=${String(one!.status.utc_offset_s)}, not 3600: ${line}`);
      after++;
    }
    check(one!.read_ms < (t + AHEAD_S + 30) * 1000, "no status line read after T arrived in time");
  }
  check(before > 0, "no status line was read before T");
  const stub = running.get(board)!;
  stub.signal("SIGTERM");
  check(await stub.exited(EXIT_WITHIN_MS), "the stub did not stop on SIGTERM");
  running.delete(board);
  const end = board.lines().length;
  await board.reset!();
  const banner = await expectLine(board, /panelator boot /, end, timeouts_s.reset, "boot banner after the reset");
  const loaded = await expectRead(board, TZ_PATTERN, parseTz, (x) => x.source === "boot", banner, timeouts_s.reset, "tz source=boot line after the reset");
  check(loaded.value.state === "loaded" && loaded.value.zone === TEST_ZONE, `the boot's tz line is ${board.lines()[loaded.at]}, not state=loaded zone=${TEST_ZONE}`);
  const [first] = await statuses(board, base, banner, 1);
  check(first!.status.clock === "unset", `the status line after the reset says clock=${String(first!.status.clock)}, not unset`);
  return pass(board.lines()[loaded.at]);
});

/** The notAfter of the stub's certificate, in milliseconds. */
export const notAfterMs = (pem: string): number => Date.parse(new X509Certificate(pem).validTo);

export const timeCertDates: HilTest = test("time-cert-dates", "time-rule", async (board, relay) => {
  const { timeouts_s } = board.config;
  check(board.reset !== undefined, "the run cannot reset the board");
  const past = notAfterMs(readFileSync(join(relay.certDir, "server.pem"), "utf8")) + DAY_MS;
  let mark = board.lines().length;
  await restart(board, relay, { time: true, timeZone: "UTC", timeRule: "UTC0", timeStartMs: past });
  await expectRead(board, /panelator relay state=connected /, parseRelay, (r) => r.state === "connected", mark, timeouts_s.reconnect, "relay state=connected line (the first connection of a boot is not checked)");
  const first = await expectRead(board, TIME_PATTERN, parseTime, (x) => x.first, mark, timeouts_s.time, "time line with first=1");
  check(first.value.unix_ms >= past, `the board's time is ${first.value.unix_ms}, not from ${past}`);
  const utc = await expectRead(board, TZ_PATTERN, parseTz, (x) => x.source === "relay", first.at + 1, timeouts_s.time, "tz source=relay line");
  check(utc.value.zone === "UTC" && utc.value.utc_offset_s === 0, `the board's tz line is ${board.lines()[utc.at]}, not zone=UTC utc_offset_s=0`);
  // The same certificate, with the clock set past its notAfter: refused on every attempt.
  mark = board.lines().length;
  const refusing = await restart(board, relay, { time: true, timeZone: "UTC", timeRule: "UTC0" });
  const deadline = board.now() + timeouts_s.reconnect * 1000;
  let seen = 0;
  for (let next = mark; seen < CERT_RETRIES; ) {
    const at = await lineIndex(board, /panelator relay state=retry /, next, deadline);
    check(at >= 0, `only ${seen} of ${CERT_RETRIES} relay state=retry ... error=cert lines within ${timeouts_s.reconnect} s`);
    const line = parseRelay(board.lines()[at]!);
    check(line?.state === "retry" && line.error === "cert", `a relay retry line says ${board.lines()[at]}, not error=cert`);
    seen++;
    next = at + 1;
  }
  check(!board.lines().slice(mark).some((l) => parseRelay(l)?.state === "connected"), "the board connected to a stub whose certificate is out of date for its clock");
  check(!refusing.events().some((e) => e.event === "hello"), "the stub reports a hello from a board that should have refused its certificate");
  // A reset: the first connection of a boot is accepted, and the clock is set again from the host's time.
  mark = board.lines().length;
  await board.reset!();
  const banner = await expectLine(board, /panelator boot /, mark, timeouts_s.reset, "boot banner after the reset");
  await expectRead(board, /panelator relay state=connected /, parseRelay, (r) => r.state === "connected", banner, timeouts_s.reconnect + timeouts_s.reset, "relay state=connected line after the reset");
  const again = await expectRead(board, TIME_PATTERN, parseTime, (x) => x.first, banner, timeouts_s.time, "time line with first=1 after the reset");
  const event = await expectEvent(refusing, "time", timeouts_s.time);
  check(Math.abs(again.value.unix_ms - Number(event.unix_ms)) < 1000 * board.config.timeouts_s.time, `the board's time ${again.value.unix_ms} is not the host's ${String(event.unix_ms)}`);
  // The dates of the certificate now hold the clock's time.
  mark = board.lines().length;
  await restart(board, relay, { time: true, timeZone: "UTC", timeRule: "UTC0" });
  await expectRead(board, /panelator relay state=connected /, parseRelay, (r) => r.state === "connected", mark, timeouts_s.reconnect, "relay state=connected line with a valid certificate");
  return pass(board.lines()[utc.at]);
});

export const timeTests: HilTest[] = [timeSet, timeRuleTest, timeCertDates];
