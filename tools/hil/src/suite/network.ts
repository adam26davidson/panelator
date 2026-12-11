// The five tests of the relay client (spec 182 AC-13 to AC-15): the board joins WiFi, keeps networking off core 1,
// refuses a server it does not trust, connects, exchanges traffic and reconnects, and the picture goes on.
import type { Board, BoardRelay } from "../board.ts";
import {
  CONNECTED_PATTERN, CONFORMANCE_PATTERN, NET_PATTERN, PANEL_PATTERN, parseBanner, parseNet, parseStatus, parseTasks, PLACEMENT_PATTERN,
  RUNTIME_PATTERN, STATUS_PATTERN, TASKS_PATTERN, WIFI_UP_PATTERN, type Status,
} from "../lines.ts";
import type { Stub } from "../relay-stub.ts";
import { bannerAt, lineIndex, seenAt } from "./find.ts";
import { strictFaults } from "./frame-rate.ts";
import type { HilTest, TestOutcome } from "./index.ts";
import { statusPair } from "./status-pair.ts";

const TASKS_WITHIN_S = 10;
const CLOSE_WITHIN_S = 10;
const EVENT_WITHIN_MS = 5000;
const QUOTED_LINES = 12;
const QUOTED_EVENTS = 8;
const NET_FIELDS = "net, connects, rx, rx_bytes, rx_malformed, tx, tx_bytes, tx_skipped";

/** What one run's tests hand on: the stubs started, and the one the board is connected to. */
interface State {
  stubs: Stub[];
  connected?: Stub;
  /** How each network test ended, and how many lines had been read when it did (spec 191 AC-8). */
  ended: Map<string, { status: TestOutcome["status"]; lines: number }>;
}
const states = new WeakMap<Board, State>();
const stateOf = (board: Board): State => {
  const state = states.get(board) ?? { stubs: [], ended: new Map() };
  states.set(board, state);
  return state;
};

class Failed extends Error {}
const check = (ok: boolean, message: string): void => {
  if (!ok) throw new Failed(message);
};

/** A failure carries the lines seen and the stubs' events. */
function failure(board: Board, message: string): TestOutcome {
  const lines = board.lines().filter((l) => /panelator (net|wifi|relay|tasks|status) /.test(l)).slice(-QUOTED_LINES);
  const events = stateOf(board).stubs.flatMap((s) => s.events()).slice(-QUOTED_EVENTS).map((e) => JSON.stringify(e));
  return { status: "fail", message: `${message}\nlines: ${lines.join(" | ") || "none"}\nstub events: ${events.join(" ") || "none"}` };
}

const test = (name: string, body: (board: Board, relay: BoardRelay) => Promise<TestOutcome>): HilTest => ({
  name,
  async run(board) {
    if (!board.relay) return { status: "skip", message: "the run has no relay rig" };
    let outcome: TestOutcome;
    try {
      outcome = await body(board, board.relay);
    } catch (e) {
      outcome = failure(board, e instanceof Error ? e.message : String(e));
    }
    stateOf(board).ended.set(name, { status: outcome.status, lines: board.lines().length });
    return outcome;
  },
});

/** Records how a test outside this file ended (spike-load), for the tests that start from it (spec 224 AC-19). */
export const recordOutcome = (board: Board, name: string, status: TestOutcome["status"]): void => {
  stateOf(board).ended.set(name, { status, lines: board.lines().length });
};

/** How a network test of this run ended, or undefined when it has not run. */
export const networkOutcome = (board: Board, name: string): { status: TestOutcome["status"]; lines: number } | undefined =>
  stateOf(board).ended.get(name);

/** The index of the first line matching `pattern` from `from` on, within `seconds`; a failure otherwise. */
async function expectLine(board: Board, pattern: RegExp, from: number, seconds: number, what: string): Promise<number> {
  const at = await lineIndex(board, pattern, from, board.now() + seconds * 1000);
  check(at >= 0, `no ${what} within ${seconds} s`);
  return at;
}

async function start(board: Board, relay: BoardRelay, certDir = relay.certDir): Promise<Stub> {
  const { down_rate, down_size } = board.config.expected.relay;
  const stub = await relay.start({ certDir, host: relay.host, port: relay.port, downRate: down_rate, downSize: down_size });
  stateOf(board).stubs.push(stub);
  return stub;
}

/** The status line at or after `from`, waiting for it, with the network's fields. */
async function statusFrom(board: Board, from: number): Promise<{ at: number; line: string; status: Status }> {
  const at = await expectLine(board, STATUS_PATTERN, from, board.config.timeouts_s.status, "status line");
  const line = board.lines()[at]!;
  const status = parseStatus(line);
  check(status !== null, `unparsable status line: ${line}`);
  check(status!.net !== undefined, `the fields ${NET_FIELDS} are missing: ${line}`);
  return { at, line, status: status! };
}

export interface Window {
  first: Status;
  second: Status;
  both: string;
}

/** The status lines read from `from` on, as windows of two consecutive ones. */
export function windows(board: Board, from: number): Window[] {
  const seen = board.lines().slice(from).flatMap((line) => {
    const status = parseStatus(line);
    return status ? [{ line, status }] : [];
  });
  return seen.slice(1).map((second, i) => ({ first: seen[i]!.status, second: second.status, both: `${seen[i]!.line} | ${second.line}` }));
}

/** The rendering rule (AC-14). Returns what to say when nothing could be judged. */
export async function judgeRendering(board: Board, judged: Window[]): Promise<string | undefined> {
  const { panel, relay } = board.config.expected;
  const baseline = seenAt(board, PANEL_PATTERN) < 0 ? null : await statusPair(board);
  if (!baseline || "missing" in baseline || baseline.first.fps === undefined || baseline.second.fps === undefined) {
    return "rendering not judged: frame-rate had no window";
  }
  const base = Math.min(baseline.first.fps, baseline.second.fps);
  const baseLate = baseline.second.late! - baseline.first.late!;
  for (const { first, second, both } of judged) {
    let wrong: string[];
    if (seenAt(board, PLACEMENT_PATTERN) < 0) {
      wrong = strictFaults(first, second, panel);
    } else {
      wrong = [];
      if (!(second.frames! > first.frames!)) wrong.push(`frames did not rise (${first.frames} to ${second.frames})`);
      for (const s of [first, second]) {
        if (!(s.fps! <= panel.content_hz + panel.fps_tolerance + 1e-9)) wrong.push(`fps ${s.fps}, the loop runs ahead of ${panel.content_hz}`);
        if (!(s.fps! >= base - relay.fps_tolerance - 1e-9)) wrong.push(`fps ${s.fps}, below the baseline's ${base}`);
      }
      const late = second.late! - first.late!;
      // A loop that many frames a second slower skips that many more of the grid's (spec 182 section 5).
      const mostLate = baseLate + panel.max_late + relay.fps_tolerance * (second.uptime_s - first.uptime_s);
      if (!(late <= mostLate)) wrong.push(`late rose by ${late}, at most ${mostLate}`);
    }
    check(wrong.length === 0, `rendering: ${wrong.join("; ")}: window ${both}; baseline ${baseline.both}`);
  }
  return undefined;
}

const passed = (note?: string): TestOutcome => (note ? { status: "pass", message: note } : { status: "pass" });

export const wifiJoin = test("wifi-join", async (board, relay) => {
  if (bannerAt(board) < 0) return { status: "skip", message: "no boot banner was seen" };
  if (relay.problem !== null) return { status: "fail", message: relay.problem };
  const { timeouts_s, expected } = board.config;
  const conformanceAt = seenAt(board, CONFORMANCE_PATTERN);
  const baseAt = conformanceAt >= 0 ? conformanceAt : seenAt(board, RUNTIME_PATTERN);
  const deadline = (baseAt >= 0 ? board.arrivedAt(baseAt) : board.now()) + timeouts_s.wifi * 1000;
  const netAt = await lineIndex(board, NET_PATTERN, bannerAt(board), deadline);
  check(netAt >= 0, `no net line within ${timeouts_s.wifi} s`);
  const line = board.lines()[netAt]!;
  const net = parseNet(line);
  check(
    net?.config === "ok" && net.host === relay.host && net.port === relay.port && net.path === expected.relay.path,
    `the net line is not config=ok with the URL written (wss://${relay.host}:${relay.port}${expected.relay.path}): ${line}`,
  );
  const upAt = await lineIndex(board, WIFI_UP_PATTERN, netAt + 1, deadline);
  check(upAt >= 0 && board.arrivedAt(upAt) <= deadline, `no wifi state=up line within ${timeouts_s.wifi} s`);
  return passed();
});

const joined = (board: Board, relay: BoardRelay): boolean =>
  relay.problem === null && seenAt(board, /panelator net config=ok /) >= 0 && seenAt(board, WIFI_UP_PATTERN) >= 0;

export const netCores = test("net-cores", async (board, relay) => {
  if (!joined(board, relay)) return { status: "skip", message: "the board did not join WiFi" };
  const upAt = seenAt(board, WIFI_UP_PATTERN);
  const deadline = board.arrivedAt(upAt) + TASKS_WITHIN_S * 1000;
  const at = await lineIndex(board, TASKS_PATTERN, upAt + 1, deadline);
  check(at >= 0 && board.arrivedAt(at) <= deadline, `no tasks line within ${TASKS_WITHIN_S} s of wifi state=up`);
  const line = board.lines()[at]!;
  const tasks = parseTasks(line);
  check(tasks !== null, `unparsable tasks line: ${line}`);
  const { core1_tasks, unpinned_tasks } = board.config.expected.relay;
  const wrong = [
    ...tasks!.core1.filter((t) => !core1_tasks.includes(t)).map((t) => `${t} on core 1`),
    ...tasks!.any.filter((t) => !unpinned_tasks.includes(t)).map((t) => `${t} unpinned`),
  ];
  check(wrong.length === 0, `unexpected tasks: ${wrong.join(", ")}: ${line}`);
  return passed();
});

export const relayConnect = test("relay-connect", async (board, relay) => {
  if (!joined(board, relay)) return { status: "skip", message: "the board did not join WiFi" };
  const { relay_connect } = board.config.timeouts_s;
  let mark = board.lines().length;
  const impostor = await start(board, relay, relay.impostorDir);
  await expectLine(board, /panelator relay state=retry .*error=cert /, mark, relay_connect, "relay state=retry error=cert line against the impostor");
  check((await impostor.waitForEvent("handshake_failed", EVENT_WITHIN_MS)) !== null, "the impostor emitted no handshake_failed");
  check(!board.lines().slice(mark).some((l) => CONNECTED_PATTERN.test(l)), "the board connected to the impostor");
  impostor.signal("SIGTERM");
  check(await impostor.exited(EVENT_WITHIN_MS), "the impostor did not stop on SIGTERM");
  mark = board.lines().length;
  const stub = await start(board, relay);
  await expectLine(board, CONNECTED_PATTERN, mark, relay_connect, "relay state=connected line");
  check((await stub.waitForEvent("connected", EVENT_WITHIN_MS)) !== null, "the stub emitted no connected");
  stateOf(board).connected = stub;
  return passed();
});

/** A CBOR byte string of `size` bytes with its head. */
const framed = (size: number): number => size + (size < 24 ? 1 : size < 256 ? 2 : size < 65536 ? 3 : 5);

export const relayTraffic = test("relay-traffic", async (board) => {
  const stub = stateOf(board).connected;
  if (!stub) return { status: "skip", message: "the board did not connect to the stub" };
  const { expected, timeouts_s } = board.config;
  const { down_rate, down_size, up_rate, up_size, rate_tolerance } = expected.relay;
  // The last connected line: relay-connect's.
  const connectedAt = board.lines().findLastIndex((l) => CONNECTED_PATTERN.test(l));
  let previous = await statusFrom(board, (await statusFrom(board, connectedAt + 1)).at + 1);
  const deadline = board.now() + timeouts_s.reconnect * 1000;
  let window: Window;
  for (;;) {
    const next = await statusFrom(board, previous.at + 1);
    if (previous.status.net === "up" && next.status.net === "up" && previous.status.connects === next.status.connects) {
      window = { first: previous.status, second: next.status, both: `${previous.line} | ${next.line}` };
      break;
    }
    check(board.now() < deadline, `no window with net=up and connects unchanged within ${timeouts_s.reconnect} s`);
    previous = next;
  }
  const { first, second, both } = window;
  const seconds = second.uptime_s - first.uptime_s - 1;
  const rose = (field: "rx" | "rx_bytes" | "rx_malformed" | "tx"): number => second[field]! - first[field]!;
  const wrong: string[] = [];
  const least = (rate: number): number => (1 - rate_tolerance) * rate * seconds;
  if (rose("rx") < least(down_rate)) wrong.push(`rx rose by ${rose("rx")}, at least ${Math.ceil(least(down_rate))}`);
  if (rose("rx_malformed") !== 0) wrong.push(`rx_malformed rose by ${rose("rx_malformed")}`);
  if (rose("rx_bytes") !== framed(down_size) * rose("rx")) wrong.push(`rx_bytes rose by ${rose("rx_bytes")}, not ${framed(down_size)} a frame`);
  if (rose("tx") < least(up_rate)) wrong.push(`tx rose by ${rose("tx")}, at least ${Math.ceil(least(up_rate))}`);
  const stats = stub.events().findLast((e) => e.event === "stats");
  if (!stats) {
    wrong.push("the stub emitted no stats");
  } else {
    if (stats.malformed !== 0) wrong.push(`the stub counted ${String(stats.malformed)} malformed frames`);
    if (!(Number(stats.received) > 0)) wrong.push("the stub received nothing");
    // Each connection's first frame is the board's hello (spec 224 AC-18): the filler's bytes plus the hello's.
    const hello = stub.events().find((e) => e.event === "hello" && e.conn === stats.conn);
    if (!hello) {
      wrong.push(`the stub saw no hello on connection ${String(stats.conn)}`);
    } else if (stats.received_bytes !== (Number(stats.received) - 1) * framed(up_size) + Number(hello.bytes)) {
      wrong.push(
        `the stub received ${String(stats.received_bytes)} bytes in ${String(stats.received)} frames, not ${framed(up_size)} each and one hello of ${String(hello.bytes)}`,
      );
    }
  }
  // Filler is no screen: it adds no screen line and no push_refused (spec 224 AC-6).
  if (second.push_refused !== undefined && second.push_refused !== 0) wrong.push(`push_refused is ${second.push_refused}`);
  if (board.lines().some((l) => /panelator screen source=push state=refused /.test(l))) wrong.push("the board refused a screen: filler is not one");
  check(wrong.length === 0, `${wrong.join("; ")}: ${both}`);
  return passed(await judgeRendering(board, [window]));
});

export const relayReconnect = test("relay-reconnect", async (board, relay) => {
  const state = stateOf(board);
  let stub = state.connected;
  if (!stub) return { status: "skip", message: "the board did not connect to the stub" };
  const { expected, timeouts_s } = board.config;
  const began = board.lines().length;

  // An announced close.
  let mark = board.lines().length;
  stub.signal("SIGTERM");
  const closedAt = await expectLine(
    board, /panelator relay state=closed reason=peer_closed code=1001 /, mark, CLOSE_WITHIN_S, "relay state=closed reason=peer_closed code=1001 line",
  );
  check(await stub.exited(EVENT_WITHIN_MS), "the stub did not stop on SIGTERM");
  // Reads on for as long as the stub is down: nothing matches this pattern.
  await board.waitForLine(/(?!)/, expected.relay.down_s * 1000);
  const down = windows(board, closedAt + 1).filter((w) => w.first.net === "wifi" && w.second.net === "wifi");
  check(down.length > 0, `no window with net=wifi while the stub was down for ${expected.relay.down_s} s`);
  const note = await judgeRendering(board, down);
  const before = down.at(-1)!.second.connects!;
  mark = board.lines().length;
  stub = await start(board, relay);
  let connectedAt = await expectLine(board, CONNECTED_PATTERN, mark, timeouts_s.reconnect, "relay state=connected line after the close");
  const after = await statusFrom(board, connectedAt + 1);
  check(after.status.connects === before + 1, `connects is ${after.status.connects} after reconnecting, expected ${before + 1}`);

  // A silent loss: the connection stays open and nothing arrives.
  mark = board.lines().length;
  stub.signal("SIGSTOP");
  await expectLine(board, /panelator relay state=closed reason=timeout /, mark, timeouts_s.liveness, "relay state=closed reason=timeout line");
  stub.signal("SIGKILL");
  check(await stub.exited(EVENT_WITHIN_MS), "the stub did not die");
  mark = board.lines().length;
  stub = await start(board, relay);
  connectedAt = await expectLine(board, CONNECTED_PATTERN, mark, timeouts_s.reconnect, "relay state=connected line after the silent loss");

  const since = board.lines().slice(began);
  check(!since.some((l) => parseBanner(l) !== null), "the board restarted: a banner line was seen");
  const resets = new Set(windows(board, began).flatMap((w) => [w.first.resets, w.second.resets]));
  check(resets.size <= 1, `resets changed: ${[...resets].join(", ")}`);
  return passed(note);
});
