// The three tests of the board's time (spec 247 AC-12): the board takes the time the relay sends and the clock screen
// runs on it, its offset follows a rule pushed with a transition close ahead and survives a reset, and a reconnection
// after the time is set refuses an expired certificate. They run after reset-button, in order, each skipped when the one
// before it did not succeed. The last writes the network configuration back, so the board ends the run provisioned.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { X509Certificate } from "node:crypto";
import type { Board } from "../board.ts";
import { BANNER_PATTERN, parseBanner, parseCalls, parseScreen, parseTime, parseTz, STATUS_PATTERN, TIME_PATTERN, TZ_PATTERN, type TimeLine, type TzLine } from "../lines.ts";
import type { Stub, StubEvent } from "../relay-stub.ts";
import { bootAfter, check, EXIT_WITHIN_MS, expectEvent, expectLine, expectRead, restart, stateOf, statuses, test } from "./provisioning.ts";
import { lineIndex } from "./find.ts";
import type { HilTest } from "./index.ts";
import { screenFile } from "./screens.ts";

/** The host's clock, which the tests compare the board's with; replaced by the unit tests. */
export const hostClock = { now: (): number => Date.now() };

const RULE_ZONE = "Etc/Panelator-Test";
/** How far ahead of the host's time the rule's daylight time starts, and how long after it a status line must say so. */
const AHEAD_S = 60;
const AFTER_S = 3;
/** The status lines read for the transition: at five seconds each, long enough for T and the 3 s after it. */
const TRANSITION_LINES = 40;

const two = (n: number): string => String(n).padStart(2, "0");

/**
 * The rule of time-rule for a transition at `startS` (whole UTC seconds): `<+00>0<+01>-1,<d>/<hh>:<mm>:<ss>,<e>/0`, with
 * `d` the day of the year of `startS` counted from 0 (the `n` form, February 29 counted), `hh:mm:ss` its UTC time and
 * `e` = (d + 182) mod 365.
 */
export function transitionRule(startS: number): string {
  const at = new Date(startS * 1000);
  const day = Math.round((Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()) - Date.UTC(at.getUTCFullYear(), 0, 1)) / 86_400_000);
  return `<+00>0<+01>-1,${day}/${two(at.getUTCHours())}:${two(at.getUTCMinutes())}:${two(at.getUTCSeconds())},${(day + 182) % 365}/0`;
}

/** The host's time, in milliseconds, when the line at `index` was read. */
const readAt = (board: Board, index: number): number => hostClock.now() - (board.now() - board.arrivedAt(index));

/** The index of the last boot banner read. */
const lastBanner = (board: Board): number => {
  const lines = board.lines();
  for (let i = lines.length - 1; i >= 0; i--) if (parseBanner(lines[i]!) !== null) return i;
  return -1;
};

const tzLine = (board: Board, from: number, ok: (t: TzLine) => boolean, seconds: number, what: string): Promise<{ at: number; value: TzLine }> =>
  expectRead(board, TZ_PATTERN, parseTz, ok, from, seconds, what);
const timeLine = (board: Board, from: number, ok: (t: TimeLine) => boolean, seconds: number, what: string): Promise<{ at: number; value: TimeLine }> =>
  expectRead(board, TIME_PATTERN, parseTime, ok, from, seconds, what);

/** The calls of the clock in the calls line right after the status line at `at`. */
async function clockCalls(board: Board, at: number, module: string): Promise<number | undefined> {
  const found = await lineIndex(board, new RegExp(`panelator calls i=\\d+ module=${module} `), at + 1, board.now() + board.config.timeouts_s.status * 1000);
  if (found < 0) return undefined;
  const next = board.lines().findIndex((l, i) => i > at && STATUS_PATTERN.test(l));
  return next >= 0 && next < found ? undefined : parseCalls(board.lines()[found]!)?.calls;
}

export const timeSet: HilTest = test("time-set", "reset-button", false, async (board, relay) => {
  const { timeouts_s, expected } = board.config;
  const { time: want, screens } = expected;
  check(board.writeNetwork !== undefined, "the run cannot write the network configuration");
  const booted = lastBanner(board);
  check(booted >= 0, "no boot banner");
  const none = board.lines().slice(booted).map(parseTz).find((t) => t?.source === "boot");
  check(none?.state === "none", `the boot after reset-button's wipe printed ${none ? `tz source=boot state=${none.state}` : "no tz source=boot line"}, not state=none`);
  const mark = board.lines().length;
  await board.writeNetwork!();
  const stub = await restart(board, relay, { pushScreen: screenFile(board, relay), time: true, timeZone: want.zone, timeRule: want.rule });
  // A board that connected once before the harness's reads began (the boot the network write leaves behind) already holds
  // the screen and the rule: its line then says unchanged, and the clock runs on all the same.
  await expectRead(board, /panelator screen /, parseScreen, (s) => s.source === "push" && (s.state === "applied" || s.state === "unchanged"), mark, timeouts_s.reset + timeouts_s.reconnect + timeouts_s.auth + timeouts_s.screen_apply, "screen source=push state=applied line");
  const placed = await lineIndex(board, /panelator placement scene=screen i=0 .* state=running /, mark, board.now() + timeouts_s.screen_apply * 1000);
  check(placed >= 0, `no placement line scene=screen i=0 state=running within ${timeouts_s.screen_apply} s`);
  const event = await expectEvent(stub, "time", timeouts_s.reconnect);
  const taken = await timeLine(board, mark, (t) => t.zone === want.zone, timeouts_s.time, `time line for ${want.zone}`);
  check(taken.value.unix_ms === event.unix_ms && taken.value.first, `the time line says unix_ms=${taken.value.unix_ms} first=${taken.value.first ? 1 : 0}, not the stub's unix_ms=${String(event.unix_ms)} first=1`);
  const stored = await tzLine(board, taken.at + 1, (t) => t.source === "relay", timeouts_s.time, "tz source=relay line");
  const east = 19_800;
  check((stored.value.state === "stored" || stored.value.state === "unchanged") && stored.value.zone === want.zone && stored.value.utc_offset_s === east, `the tz line says ${board.lines()[stored.at]}, not state=stored zone=${want.zone} utc_offset_s=${east}`);
  // The first status line after it closes a window that began before the time; the two after it begin after.
  const [, ...two_] = await statuses(board, stored.at + 1, 3);
  const calls: number[] = [];
  for (const { at, status } of two_) {
    const read = readAt(board, at) / 1000;
    check(status.clock === "set", `the status line says clock=${String(status.clock)}, not set: ${board.lines()[at]}`);
    check(status.utc_offset_s === east, `the status line says utc_offset_s=${String(status.utc_offset_s)}, not ${east}: ${board.lines()[at]}`);
    check(status.screen === "config", `the status line says screen=${String(status.screen)}, not config: ${board.lines()[at]}`);
    check(status.unix_s !== undefined && Math.abs(status.unix_s - read) <= want.tolerance_s, `the status line's unix_s=${String(status.unix_s)} is not within ${want.tolerance_s} s of the host's ${Math.floor(read)}: ${board.lines()[at]}`);
    const c = await clockCalls(board, at, screens.module);
    check(c !== undefined, `no calls line for ${screens.module} after the status line at uptime_s=${status.uptime_s}`);
    calls.push(c!);
  }
  const seconds = two_[1]!.status.uptime_s - two_[0]!.status.uptime_s;
  check(Math.abs(calls[1]! - calls[0]! - screens.hz * seconds) <= screens.calls_slack, `the clock's calls rose by ${calls[1]! - calls[0]!} in ${seconds} s, at ${screens.hz} Hz`);
  return { status: "pass", message: board.lines()[stored.at]! };
});

export const timeRule: HilTest = test("time-rule", "time-set", false, async (board, relay) => {
  const { timeouts_s } = board.config;
  check(board.reset !== undefined, "the run cannot reset the board");
  const startS = Math.ceil(hostClock.now() / 1000) + AHEAD_S;
  const rule = transitionRule(startS);
  const mark = board.lines().length;
  const stub = await restart(board, relay, { time: true, timeZone: RULE_ZONE, timeRule: rule });
  const taken = await timeLine(board, mark, (t) => t.zone === RULE_ZONE, timeouts_s.reconnect + timeouts_s.time, `time line for ${RULE_ZONE}`);
  check(!taken.value.first, `the time line after the restart says first=1: ${board.lines()[taken.at]}`);
  const stored = await tzLine(board, taken.at + 1, (t) => t.source === "relay", timeouts_s.time, "tz source=relay line");
  check(stored.value.state === "stored" && stored.value.zone === RULE_ZONE && stored.value.utc_offset_s === 0, `the tz line says ${board.lines()[stored.at]}, not state=stored zone=${RULE_ZONE} utc_offset_s=0 (rule ${rule})`);
  // Status lines until one says the transition has passed by 3 s: before T the offset is 0, after it 3600.
  let before = 0;
  let after = false;
  for (let next = stored.at + 1, seen = 0; !after; seen++) {
    check(seen < TRANSITION_LINES, `no status line 3 s after the transition at ${startS} (rule ${rule}) within ${TRANSITION_LINES} lines`);
    const [{ at, status }] = await statuses(board, next, 1);
    next = at + 1;
    check(status.unix_s !== undefined && status.utc_offset_s !== undefined, `the status line has no unix_s or utc_offset_s: ${board.lines()[at]}`);
    if (status.unix_s! < startS) {
      check(status.utc_offset_s === 0, `a status line read before the transition says utc_offset_s=${status.utc_offset_s}, not 0: ${board.lines()[at]}`);
      before++;
    } else if (status.unix_s! >= startS + AFTER_S) {
      check(status.utc_offset_s === 3600, `a status line read ${status.unix_s! - startS} s after the transition says utc_offset_s=${status.utc_offset_s}, not 3600 (rule ${rule}): ${board.lines()[at]}`);
      after = true;
    }
  }
  check(before > 0, `no status line was read before the transition at ${startS} (rule ${rule})`);
  // The rule survives a reset; the clock does not.
  stub.signal("SIGTERM");
  check(await stub.exited(EXIT_WITHIN_MS), "the stub did not stop on SIGTERM");
  stateOf(board).stub = undefined;
  const again = board.lines().length;
  await board.reset!();
  const banner = await bootAfter(board, again, timeouts_s.reset);
  const loaded = await tzLine(board, banner, (t) => t.source === "boot", timeouts_s.reset, "tz source=boot line after the reset");
  check(loaded.value.state === "loaded" && loaded.value.zone === RULE_ZONE, `the tz line after the reset says ${board.lines()[loaded.at]}, not state=loaded zone=${RULE_ZONE}`);
  for (const { at, status } of await statuses(board, banner, 2)) check(status.clock === "unset", `a status line after the reset says clock=${String(status.clock)}, not unset: ${board.lines()[at]}`);
  return { status: "pass", message: board.lines()[loaded.at]! };
});

/** The end of the certificate's validity, in milliseconds. */
export function notAfterMs(pem: string): number {
  return Date.parse(new X509Certificate(pem).validTo);
}

const CERT_RETRY = /panelator relay state=retry .* error=cert /;
const CONNECTED = /panelator relay state=connected /;
const HELLO_FROM_STUB = (events: readonly StubEvent[]): boolean => events.some((e) => e.event === "hello");

export const timeCertDates: HilTest = test("time-cert-dates", "time-rule", true, async (board, relay) => {
  const { timeouts_s, expected } = board.config;
  check(board.reset !== undefined, "the run cannot reset the board");
  const notAfter = notAfterMs(readFileSync(join(relay.certDir, "server.pem"), "utf8"));
  check(Number.isFinite(notAfter), "the stub's server.pem has no readable notAfter");
  const past = notAfter + 86_400_000;
  // The board, just reset and retrying, connects: the first connection of a boot is not checked, and it takes a time past the dates.
  let mark = board.lines().length;
  await restart(board, relay, { time: true, timeZone: "UTC", timeRule: "UTC0", timeStartMs: past });
  const first = await timeLine(board, mark, () => true, timeouts_s.reconnect + timeouts_s.time, "time line");
  check(first.value.first && first.value.unix_ms >= past, `the time line says ${board.lines()[first.at]}, not first=1 with unix_ms from ${past}`);
  // The same certificate, the time from the host's clock: the board's clock is past the dates, so it refuses the certificate.
  mark = board.lines().length;
  const second = await restart(board, relay, { time: true, timeZone: "UTC", timeRule: "UTC0" });
  const deadline = board.now() + timeouts_s.reconnect * 1000;
  let retries = 0;
  for (let from = mark; retries < 2; ) {
    const at = await lineIndex(board, CERT_RETRY, from, deadline);
    check(at >= 0, `${retries} relay state=retry error=cert lines within ${timeouts_s.reconnect} s, not 2`);
    retries++;
    from = at + 1;
  }
  check(!board.lines().slice(mark).some((l) => CONNECTED.test(l)), "the board connected with the clock past the certificate's dates");
  check(!HELLO_FROM_STUB(second.events()), "the stub reports a hello from a board that should have refused its certificate");
  // A reset: the first connection of a boot is not checked, and the time is the host's.
  mark = board.lines().length;
  await board.reset!();
  const banner = await bootAfter(board, mark, timeouts_s.reset);
  await expectLine(board, CONNECTED, banner, timeouts_s.reset + timeouts_s.reconnect, "relay state=connected line after the reset");
  const host = await timeLine(board, banner, () => true, timeouts_s.time + timeouts_s.reconnect, "time line after the reset");
  const hostS = readAt(board, host.at) / 1000;
  check(host.value.first && Math.abs(host.value.unix_ms / 1000 - hostS) <= expected.time.tolerance_s, `the time line after the reset says ${board.lines()[host.at]}, not first=1 with the host's time ${Math.floor(hostS)}`);
  // The dates of the certificate now hold the clock's time: the board connects again.
  mark = board.lines().length;
  const last = await restart(board, relay, { time: true, timeZone: "UTC", timeRule: "UTC0" });
  await expectLine(board, CONNECTED, mark, timeouts_s.reconnect, "relay state=connected line with the clock inside the certificate's dates");
  await expectEvent(last, "hello", timeouts_s.reconnect);
  return { status: "pass", message: board.lines()[first.at]! };
});

export const timeTests: HilTest[] = [timeSet, timeRule, timeCertDates];
