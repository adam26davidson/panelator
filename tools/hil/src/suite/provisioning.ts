// The six tests of provisioning (spec 235 AC-20): the board makes and keeps a key, answers the backend's challenge,
// shows the claim code, wipes itself on the relay's word, is claimed, and wipes itself on the BOOT button. Each starts
// from the one before it and is skipped when that did not succeed. The last writes the network configuration back,
// whatever its outcome, so the board ends the run provisioned (AC-19 b).
import type { Board, BoardRelay } from "../board.ts";
import {
  CLAIM_PATTERN, IDENTITY_PATTERN, parseAuth, parseButton, parseClaim, parseIdentity, parseNet, parsePortal, parseReset, parseScreen, parseSetup,
  parseStatus, RESET_PATTERN, SETUP_PATTERN, STATUS_PATTERN, type Status,
} from "../lines.ts";
import type { Stub, StubEvent, StubOptions } from "../relay-stub.ts";
import { bannerAt, lineIndex } from "./find.ts";
import type { HilTest, TestOutcome } from "./index.ts";
import { judgeRendering, networkOutcome, recordOutcome, windows } from "./network.ts";
import { screenFile } from "./screens.ts";

const QUOTED_LINES = 14;
const QUOTED_EVENTS = 8;
const EXIT_WITHIN_MS = 5000;
const KEY = /^[0-9a-f]{16}$/;

interface State {
  /** The key of this run's first boot. */
  key?: string;
  /** The key_sha256 of the first valid auth event. */
  keySha?: string;
  authEvent?: StubEvent;
  stub?: Stub;
  /** The key the last boot made (a wipe makes a new one). */
  lastKey?: string;
}
const states = new WeakMap<Board, State>();
const stateOf = (board: Board): State => {
  const state = states.get(board) ?? {};
  states.set(board, state);
  return state;
};
const stubs = new WeakMap<Board, Stub[]>();

export class Failed extends Error {}
export const check = (ok: boolean, message: string): void => {
  if (!ok) throw new Failed(message);
};

const PROVISIONING_LINE = /panelator (identity|auth|message|claim|portal|setup|button|reset|screen|net|relay|status) /;

export function failure(board: Board, message: string): TestOutcome {
  const lines = board.lines().filter((l) => PROVISIONING_LINE.test(l) && !STATUS_PATTERN.test(l)).slice(-QUOTED_LINES);
  const status = board.lines().filter((l) => STATUS_PATTERN.test(l)).slice(-1);
  const events = (stubs.get(board) ?? []).flatMap((s) => s.events()).slice(-QUOTED_EVENTS).map((e) => JSON.stringify(e));
  return { status: "fail", message: `${message}\nlines: ${[...lines, ...status].join(" | ") || "none"}\nstub events: ${events.join(" ") || "none"}` };
}

async function expectLine(board: Board, pattern: RegExp, from: number, seconds: number, what: string): Promise<number> {
  const at = await lineIndex(board, pattern, from, board.now() + seconds * 1000);
  check(at >= 0, `no ${what} within ${seconds} s`);
  return at;
}

/** The first line from `from` on that `read` accepts, waiting `seconds` for it. */
export async function expectRead<T>(board: Board, pattern: RegExp, read: (line: string) => T | null, ok: (value: T) => boolean, from: number, seconds: number, what: string): Promise<{ at: number; value: T }> {
  const deadline = board.now() + seconds * 1000;
  for (let start = from; ; ) {
    const at = await lineIndex(board, pattern, start, deadline);
    check(at >= 0, `no ${what} within ${seconds} s`);
    const value = read(board.lines()[at]!);
    if (value !== null && ok(value)) return { at, value };
    start = at + 1;
  }
}

/** Ends the running stub, if any, and starts one with these options; the harness's own start, no filler. */
async function restart(board: Board, relay: BoardRelay, options: Partial<StubOptions> = {}): Promise<Stub> {
  const state = stateOf(board);
  if (state.stub) {
    state.stub.signal("SIGTERM");
    check(await state.stub.exited(EXIT_WITHIN_MS), "the stub did not stop on SIGTERM");
  }
  await relay.stopAll();
  const stub = await relay.start({
    certDir: relay.certDir, host: relay.host, port: relay.port, downRate: 0, downSize: board.config.expected.relay.down_size, challenge: true, ...options,
  });
  stubs.set(board, [...(stubs.get(board) ?? []), stub]);
  state.stub = stub;
  return stub;
}

/** The stub's event of that name, which must have `conn` and be of the sort the test says. */
async function expectEvent(stub: Stub, name: string, seconds: number, after?: StubEvent): Promise<StubEvent> {
  const event = await stub.waitForEvent(name, seconds * 1000, after);
  check(event !== null, `the stub printed no ${name} event within ${seconds} s`);
  return event!;
}

function checkAuth(event: StubEvent, key: string, same?: string): void {
  check(event.valid === true, `the stub's auth event is not valid: ${JSON.stringify(event)}`);
  const sha = String(event.key_sha256);
  check(sha.startsWith(key), `the auth event's key_sha256 ${sha} does not begin with the board's key ${key}`);
  if (same !== undefined) check(sha === same, `the auth event's key_sha256 ${sha} is not the first one's ${same}`);
}

/** The status lines from `from` on, as many as `count`. */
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

/** The first of the next three status lines from `from` on for which `ok` holds. */
export async function statusWhere(board: Board, from: number, ok: (s: Status) => boolean, what: string): Promise<number> {
  const seen: string[] = [];
  for (let next = from; seen.length < 3; ) {
    const at = await lineIndex(board, STATUS_PATTERN, next, board.now() + board.config.timeouts_s.status * 1000);
    if (at < 0) break;
    const status = parseStatus(board.lines()[at]!);
    check(status !== null, `unparsable status line: ${board.lines()[at]}`);
    if (ok(status!)) return at;
    seen.push(board.lines()[at]!);
    next = at + 1;
  }
  throw new Failed(`no status line says ${what} among the next three${seen.length ? `: ${seen.join(" | ")}` : " (none arrived)"}`);
}

/** The boot that starts at the first banner from `from` on; its first line. */
export const bootAfter = (board: Board, from: number, seconds: number): Promise<number> => expectLine(board, /panelator boot /, from, seconds, "boot banner");

/** The exact reset-button write-back boot is consumed before any time test can replace its serial session. */
export const resetButtonBoot = new WeakMap<Board, { wipedFrom: number; ready: boolean; error?: string }>();

export const results = new WeakMap<Board, Map<string, TestOutcome["status"]>>();
const test = (name: string, starts: string, last: boolean, body: (board: Board, relay: BoardRelay) => Promise<TestOutcome>): HilTest => ({
  name,
  async run(board) {
    const done = results.get(board) ?? new Map<string, TestOutcome["status"]>();
    results.set(board, done);
    const before = starts === "screen-offline" ? networkOutcome(board, "screen-offline")?.status : done.get(starts);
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
    if (last && board.relay && board.writeNetwork) {
      const boot = { wipedFrom: board.lines().findLastIndex((l) => /panelator boot /.test(l)), ready: false } as { wipedFrom: number; ready: boolean; error?: string };
      resetButtonBoot.set(board, boot);
      try {
        const from = board.lines().length;
        await board.writeNetwork();
        // This is a prerequisite for portal-screen, not an additional pass/skip condition on reset-button or time-set.
        try {
          const banner = await bootAfter(board, from, board.config.timeouts_s.reset);
          const net = await expectRead(board, /panelator net /, parseNet, () => true, banner, board.config.timeouts_s.reset, "net config line after reset-button's write-back");
          boot.ready = net.value.config === "ok";
          if (!boot.ready) boot.error = "reset-button's write-back boot did not read config=ok";
        } catch (e) {
          boot.error = e instanceof Error ? e.message : String(e);
        }
      } catch (e) {
        const message = `the network configuration was not written back, the board is left unprovisioned: ${e instanceof Error ? e.message : String(e)}`;
        outcome = outcome.status === "fail" ? { ...outcome, message: `${outcome.message}\n${message}` } : { status: "fail", message };
      }
    }
    done.set(name, outcome.status);
    recordOutcome(board, name, outcome.status);
    return outcome;
  },
});

const pass = (message?: string): TestOutcome => (message ? { status: "pass", message } : { status: "pass" });

export const identityCreated: HilTest = test("identity-created", "screen-offline", false, async (board, relay) => {
  const { timeouts_s } = board.config;
  const state = stateOf(board);
  const first = bannerAt(board);
  check(first >= 0, "no boot banner");
  const created = board.lines().slice(first).map(parseIdentity).find((l) => l?.state === "created");
  check(created !== undefined && created !== null && "key" in created && KEY.test(created.key), "this run's first boot printed no identity state=created key=<16 hex>");
  const key = (created as { key: string }).key;
  state.key = key;
  state.lastKey = key;
  const mark = board.lines().length;
  const stub = await restart(board, relay);
  const { value } = await expectRead(board, /panelator auth /, parseAuth, (a) => "key" in a, mark, timeouts_s.reconnect, "auth key line");
  check("key" in value && value.key === key, `the board's auth key is ${"key" in value ? value.key : "none"}, not its identity's ${key}`);
  const event = await expectEvent(stub, "auth", timeouts_s.reconnect);
  checkAuth(event, key);
  state.keySha = String(event.key_sha256);
  state.authEvent = event;
  return pass(`auth key=${key}`);
});

export const identityKept: HilTest = test("identity-kept", "identity-created", false, async (board) => {
  const { timeouts_s } = board.config;
  const state = stateOf(board);
  check(board.reset !== undefined, "the run cannot reset the board");
  const mark = board.lines().length;
  await board.reset!();
  const banner = await bootAfter(board, mark, timeouts_s.reset);
  const { value } = await expectRead(board, IDENTITY_PATTERN, parseIdentity, (i) => i.state === "loaded" || i.state === "created" || i.state === "replaced", banner, timeouts_s.reset, "identity line after the reset");
  check(value.state === "loaded" && value.key === state.key, `the identity after the reset is ${JSON.stringify(value)}, not state=loaded key=${state.key}`);
  const event = await expectEvent(state.stub!, "auth", timeouts_s.reconnect, state.authEvent);
  checkAuth(event, state.key!, state.keySha);
  state.authEvent = event;
  return pass(`identity state=loaded key=${state.key}`);
});

export const claimCode: HilTest = test("claim-code", "identity-kept", false, async (board, relay) => {
  const { timeouts_s, expected } = board.config;
  const state = stateOf(board);
  const mark = board.lines().length;
  const stub = await restart(board, relay, { claimCode: expected.provisioning.claim_code });
  const sent = await expectEvent(stub, "sent", timeouts_s.reconnect + timeouts_s.auth);
  check(sent.type === "claim_code", `the stub sent ${String(sent.type)}, not claim_code`);
  const { at: claimAt } = await expectRead(board, CLAIM_PATTERN, parseClaim, (c) => c === "code", mark, timeouts_s.auth, "claim state=code line");
  const { at: screenAt } = await expectRead(board, SETUP_PATTERN, parseSetup, (s) => s === "code", mark, timeouts_s.auth, "setup screen=code line");
  const seen = await statuses(board, Math.max(claimAt, screenAt) + 1, 4);
  const three = seen.slice(1);
  for (const { status, at } of three) check(status.setup === "code", `the status line says setup=${String(status.setup)}, not code: ${board.lines()[at]}`);
  await judgeRendering(board, windows(board, three[0]!.at).slice(0, 2));
  const end = board.lines().length;
  stub.signal("SIGTERM");
  check(await stub.exited(EXIT_WITHIN_MS), "the stub did not stop on SIGTERM");
  state.stub = undefined;
  const closed = await expectLine(board, /panelator relay state=closed /, end, timeouts_s.reconnect, "relay state=closed line after the stub ended");
  await expectRead(board, SETUP_PATTERN, parseSetup, (s) => s === "none", closed, timeouts_s.status, "setup screen=none line after the relay closed");
  return pass(board.lines()[claimAt]);
});

export const resetRelay: HilTest = test("reset-relay", "claim-code", false, async (board, relay) => {
  const { timeouts_s } = board.config;
  const state = stateOf(board);
  const mark = board.lines().length;
  await restart(board, relay, { factoryReset: true });
  const { at: resetAt } = await expectRead(board, RESET_PATTERN, parseReset, (r) => r.source === "relay" && r.nvs === "ok" && r.storage === "ok", mark, timeouts_s.reconnect + timeouts_s.auth, "reset source=relay nvs=ok storage=ok line");
  const banner = await bootAfter(board, resetAt + 1, timeouts_s.reset);
  const { value } = await expectRead(board, IDENTITY_PATTERN, parseIdentity, () => true, banner, timeouts_s.reset, "identity line after the reset");
  check(value.state === "created", `the identity after the reset is ${JSON.stringify(value)}, not state=created`);
  const key = (value as { key: string }).key;
  check(key !== state.key, `the identity after the reset is the old key ${key}`);
  state.lastKey = key;
  await expectRead(board, /panelator screen /, parseScreen, (s) => s.source === "boot" && s.state === "none", banner, timeouts_s.reset, "screen source=boot state=none line after the reset");
  await expectRead(board, /panelator net /, parseNet, (n) => n.config === "missing", banner, timeouts_s.reset, "net config=missing line after the reset");
  const portal = await expectRead(board, /panelator portal /, parsePortal, (p) => p.state === "up", banner, timeouts_s.reset, "portal state=up line");
  check(/^panelator-[0-9a-f]{4}$/.test((portal.value as { ssid: string }).ssid), `the portal's ssid is ${(portal.value as { ssid: string }).ssid}, not panelator-<4 hex>`);
  await statusWhere(board, portal.at, (s) => s.setup === "portal", "setup=portal");
  return pass(board.lines()[resetAt]);
});

export const claimClaimed: HilTest = test("claim-claimed", "reset-relay", false, async (board, relay) => {
  const { timeouts_s, expected } = board.config;
  const { claimed_name } = expected.provisioning;
  check(board.writeNetwork !== undefined, "the run cannot write the network configuration");
  const mark = board.lines().length;
  await board.writeNetwork!();
  await restart(board, relay, { claimedName: claimed_name });
  const { at: claimAt } = await expectRead(board, CLAIM_PATTERN, parseClaim, (c) => c === "claimed", mark, timeouts_s.reset + timeouts_s.reconnect + timeouts_s.auth, "claim state=claimed line");
  const { at: setupAt } = await expectRead(board, SETUP_PATTERN, parseSetup, (s) => s === "claimed", mark, timeouts_s.auth, "setup screen=claimed line");
  await statusWhere(board, setupAt, (s) => s.setup === "claimed", "setup=claimed");
  const again = board.lines().length;
  await restart(board, relay, { claimedName: claimed_name, pushScreen: screenFile(board, relay) });
  await expectRead(board, CLAIM_PATTERN, parseClaim, (c) => c === "claimed", again, timeouts_s.reconnect + timeouts_s.auth, "second claim state=claimed line");
  await expectRead(board, /panelator screen /, parseScreen, (s) => s.source === "push" && s.state === "applied", again, timeouts_s.screen_apply, "screen source=push state=applied line");
  const { at: noneAt } = await expectRead(board, SETUP_PATTERN, parseSetup, (s) => s === "none", again, timeouts_s.auth, "setup screen=none line after the screen was pushed");
  await statusWhere(board, noneAt, (s) => s.setup === "none" && s.screen === "config", "setup=none screen=config");
  return pass(board.lines()[claimAt]);
});

/** Spec 438 AC-4: the least bytes of the button task's stack the wipe may leave unused, under which reset-button and portal-screen fail. */
export const WIPE_STACK_FLOOR = 1024;

/** Fails a button reset line whose `stack_min` is absent or under the floor (spec 438 AC-4). */
export function checkWipeStack(stackMin: number | null): void {
  check(stackMin !== null && stackMin >= WIPE_STACK_FLOOR, `the wipe left stack_min=${stackMin ?? "none"} bytes of the button task's stack, under ${WIPE_STACK_FLOOR}`);
}

export const resetButton: HilTest = test("reset-button", "claim-claimed", true, async (board) => {
  const { timeouts_s, expected } = board.config;
  const { provisioning: p } = expected;
  const state = stateOf(board);
  check(board.holdBoot !== undefined, "the run cannot hold the BOOT button");
  let mark = board.lines().length;
  await board.holdBoot!(p.hold_short_s * 1000);
  const held = await expectRead(board, /panelator button /, parseButton, (b) => b.state === "held", mark, timeouts_s.reset, "button state=held line after the short hold");
  const released = await expectRead(board, /panelator button /, parseButton, (b) => b.state === "released", held.at + 1, timeouts_s.reset, "button state=released line after the short hold");
  const ms = (released.value as { held_ms: number }).held_ms;
  check(ms >= p.held_min_ms - p.held_tolerance_ms && ms <= p.held_max_ms + p.held_tolerance_ms, `held_ms is ${ms}, not from ${p.held_min_ms} to ${p.held_max_ms} (within ${p.held_tolerance_ms})`);
  await statuses(board, released.at + 1, 1);
  check(!board.lines().slice(mark).some((l) => parseReset(l) !== null), "a reset line followed the short hold");
  mark = board.lines().length;
  await board.holdBoot!(p.hold_long_s * 1000);
  const long = await expectRead(board, /panelator button /, parseButton, (b) => b.state === "held", mark, timeouts_s.reset, "button state=held line after the long hold");
  const reset = await expectRead(board, RESET_PATTERN, parseReset, (r) => r.source === "button" && r.nvs === "ok" && r.storage === "ok", long.at + 1, timeouts_s.reset, "reset source=button nvs=ok storage=ok line after the long hold");
  checkWipeStack((reset.value as { stack_min: number | null }).stack_min);
  const banner = await bootAfter(board, reset.at + 1, timeouts_s.reset);
  const identity = await expectRead(board, IDENTITY_PATTERN, parseIdentity, () => true, banner, timeouts_s.reset, "identity line after the long hold");
  const key = (identity.value as { key?: string }).key;
  check(identity.value.state === "created" && key !== undefined && key !== state.lastKey, `the identity after the long hold is ${JSON.stringify(identity.value)}, not a new key`);
  await expectRead(board, /panelator screen /, parseScreen, (s) => s.source === "boot" && s.state === "none", banner, timeouts_s.reset, "screen source=boot state=none line after the long hold");
  await expectRead(board, /panelator portal /, parsePortal, (q) => q.state === "up", banner, timeouts_s.reset, "portal state=up line after the long hold");
  return pass(board.lines()[reset.at]);
});

export const provisioningTests: HilTest[] = [identityCreated, identityKept, claimCode, resetRelay, claimClaimed, resetButton];
