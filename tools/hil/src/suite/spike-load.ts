// The rule of "a stable 60 Hz with the relay's traffic running" (spec 191 AC-8), judged over a window of status lines.
// A window whose only failed conditions are the rises of rx and tx, in a link-degraded span, fails with cause "link",
// and a window with such a fault carries a line on the link's figures (spec 432).
import type { Board } from "../board.ts";
import { figuresText, linkDegraded, spanFigures } from "../link.ts";
import { BANNER_PATTERN, CALLS_PATTERN, parseCalls, parseStatus, PLACEMENT_PATTERN, STATUS_PATTERN, type CallsLine, type Status } from "../lines.ts";
import { lineIndex, seenAt } from "./find.ts";
import type { HilTest } from "./index.ts";
import { networkOutcome, recordOutcome } from "./network.ts";

/** How long the last status line of a window is waited on for its calls lines. */
const CALLS_WITHIN_MS = 2000;

interface Sample {
  at: number;
  line: string;
  status: Status;
  calls: Map<number, CallsLine>;
}

const sampleAt = (board: Board, at: number): Sample | null => {
  const line = board.lines()[at]!;
  const status = parseStatus(line);
  if (!status) return null;
  const calls = new Map<number, CallsLine>();
  // The calls lines follow their status line at once, up to the next status line.
  for (let i = at + 1; i < board.lines().length && !STATUS_PATTERN.test(board.lines()[i]!); i++) {
    const c = parseCalls(board.lines()[i]!);
    if (c) calls.set(c.i, c);
  }
  return { at, line, status, calls };
};

/** The console text of placement i's calls line after the sample's status line. */
const callsText = (board: Board, s: Sample, i: number): string => {
  for (let k = s.at + 1; k < board.lines().length && !STATUS_PATTERN.test(board.lines()[k]!); k++) {
    if (parseCalls(board.lines()[k]!)?.i === i) return board.lines()[k]!;
  }
  return "";
};

const max = (values: (number | undefined)[]): number => Math.max(0, ...values.map((v) => v ?? 0));
const min = (values: (number | undefined)[]): number => Math.min(...values.map((v) => v ?? Number.POSITIVE_INFINITY));

const spikeLoadTest: HilTest = {
  name: "spike-load",
  async run(board: Board) {
    const { expected, timeouts_s, spike } = board.config;
    const reconnect = networkOutcome(board, "relay-reconnect");
    if (reconnect?.status !== "pass") return { status: "skip", message: "relay-reconnect did not pass" };
    if (seenAt(board, PLACEMENT_PATTERN) < 0) return { status: "skip", message: "no placement line was seen" };
    const { relay, panel, runtime } = expected;
    const head = (window_s: number, pass: boolean): string =>
      `spike-load mode=${board.mode} scene=${runtime.live_scene} budget_us=${runtime.budget_us} window_s=${window_s} pass=${pass}`;
    const fail = (window_s: number, why: string): { status: "fail"; message: string } => ({ status: "fail", message: `${head(window_s, false)}\n${why}` });

    // The first status line that says net=up after relay-reconnect ended.
    let from = reconnect.lines;
    let startAt = -1;
    const deadline = board.now() + timeouts_s.status * 1000;
    while (startAt < 0) {
      const at = await lineIndex(board, STATUS_PATTERN, from, deadline);
      if (at < 0) return fail(0, `no status line with net=up within ${timeouts_s.status} s of the end of relay-reconnect`);
      if (parseStatus(board.lines()[at]!)?.net === "up") startAt = at;
      from = at + 1;
    }
    const startUptime = parseStatus(board.lines()[startAt]!)!.uptime_s;
    // Reads on until a status line is at least window_s seconds of uptime_s after the first.
    let lastAt = startAt;
    for (;;) {
      const last = sampleAt(board, lastAt)!;
      if (last.status.uptime_s - startUptime >= spike.window_s) break;
      const at = await lineIndex(board, STATUS_PATTERN, lastAt + 1, board.now() + timeouts_s.status * 1000);
      if (at < 0) {
        return fail(last.status.uptime_s - startUptime, `the window was cut short: no status line within ${timeouts_s.status} s after uptime_s=${last.status.uptime_s}`);
      }
      lastAt = at;
    }
    // The last status line's calls lines.
    const wanted = runtime.placements;
    const callsDeadline = board.now() + CALLS_WITHIN_MS;
    while (sampleAt(board, lastAt)!.calls.size < wanted && board.now() < callsDeadline) {
      await board.waitForLine(CALLS_PATTERN, Math.max(1, callsDeadline - board.now()));
    }
    const samples = board.lines().flatMap((_, i) => (i >= startAt && i <= lastAt && STATUS_PATTERN.test(board.lines()[i]!) ? [sampleAt(board, i)] : [])).filter((s): s is Sample => s !== null);
    const first = samples[0]!;
    const last = samples.at(-1)!;
    const rest = samples.slice(1);
    const dt = last.status.uptime_s - first.status.uptime_s;
    const rise = (f: (s: Status) => number | undefined): number => (f(last.status) ?? 0) - (f(first.status) ?? 0);
    const tolerated = (rate: number): number => (1 - relay.rate_tolerance) * rate * (dt - 1);

    const failed: string[] = [];
    let rateFaults = 0;
    // 1. traffic flowed
    const notUp = samples.filter((s) => s.status.net !== "up");
    if (notUp.length) failed.push(`1: net was not up in ${notUp.length} lines, first: ${notUp[0]!.line}`);
    const connects = [...new Set(samples.map((s) => s.status.connects))];
    if (connects.length > 1) failed.push(`1: connects changed: ${connects.join(", ")}`);
    if (rise((s) => s.rx) < tolerated(relay.down_rate)) {
      failed.push(`1: rx rose by ${rise((s) => s.rx)}, at least ${tolerated(relay.down_rate).toFixed(1)}`);
      rateFaults++;
    }
    if (rise((s) => s.tx) < tolerated(relay.up_rate)) {
      failed.push(`1: tx rose by ${rise((s) => s.tx)}, at least ${tolerated(relay.up_rate).toFixed(1)}`);
      rateFaults++;
    }
    // 2. the rate
    const off = rest.filter((s) => s.status.fps === undefined || Math.abs(s.status.fps - panel.content_hz) > panel.fps_tolerance);
    if (off.length) failed.push(`2: fps outside ${panel.content_hz} +- ${panel.fps_tolerance} in ${off.length} lines, first: ${off[0]!.line}`);
    // 3. late
    if (rise((s) => s.late) > panel.max_late) failed.push(`3: late rose by ${rise((s) => s.late)}, at most ${panel.max_late}`);
    // 4. no overruns, nothing stopped
    if (rise((s) => s.overruns) !== 0) failed.push(`4: overruns rose by ${rise((s) => s.overruns)}`);
    const stopped = samples.filter((s) => s.status.stopped !== 0);
    if (stopped.length) failed.push(`4: stopped is not 0 in ${stopped.length} lines, first: ${stopped[0]!.line}`);
    // 5. every widget drew at its declared rate
    const hzOf = (i: number): number => samples.map((s) => s.calls.get(i)?.hz).find((h) => h !== undefined) ?? -1;
    const placements: string[] = [];
    for (let i = 0; i < wanted; i++) {
      const a = first.calls.get(i);
      const b = last.calls.get(i);
      const hz = hzOf(i);
      const seen = samples.map((s) => s.calls.get(i)).filter((c): c is CallsLine => c !== undefined);
      const module = (b ?? a)?.module ?? "?";
      const rose = b && a ? b.calls - a.calls : 0;
      placements.push(`i=${i} module=${module} hz=${hz} calls=${rose} us_avg_max=${max(seen.slice(1).map((c) => c.us_avg))} us_max=${max(seen.slice(1).map((c) => c.us_max))}`);
      if (hz === 0) continue;
      if (!a || !b) failed.push(`5: placement ${i} has no calls line after the ${a ? "last" : "first"} status line`);
      else if (rose < tolerated(hz)) failed.push(`5: placement ${i} (${module}) calls rose by ${rose}, at least ${tolerated(hz).toFixed(1)} at ${hz} Hz`);
    }
    // 6. no restart
    const resets = [...new Set(samples.map((s) => s.status.resets))];
    if (resets.length > 1) failed.push(`6: resets changed: ${resets.join(", ")}`);
    const banners = board.lines().slice(startAt, lastAt + 1).filter((l) => BANNER_PATTERN.test(l));
    if (banners.length) failed.push(`6: a banner line was seen: ${banners[0]}`);

    const fps = rest.map((s) => s.status.fps);
    const numbers = [
      `fps min=${min(fps)} max=${max(fps)}`,
      `rise late=${rise((s) => s.late)} overruns=${rise((s) => s.overruns)} rx=${rise((s) => s.rx)} tx=${rise((s) => s.tx)}`,
      `max frame_us_max=${max(rest.map((s) => s.status.frame_us_max))} frame_us_avg=${max(rest.map((s) => s.status.frame_us_avg))} widgets_us_max=${max(rest.map((s) => s.status.widgets_us_max))} compose_us_max=${max(rest.map((s) => s.status.compose_us_max))} present_us_max=${max(rest.map((s) => s.status.present_us_max))}`,
      `min free_heap=${min(samples.map((s) => s.status.free_heap))} free_psram=${min(samples.map((s) => s.status.free_psram))}`,
      ...placements,
    ];
    // Three status lines of the window (its first, middle and last), each with its calls lines, for the dev-log (AC-13).
    const quoted = [...new Set([0, Math.floor((samples.length - 1) / 2), samples.length - 1])].flatMap((k) => {
      const s = samples[k]!;
      return [s.line, ...[...s.calls.keys()].sort((x, y) => x - y).map((i) => callsText(board, s, i))];
    });
    const pass = failed.length === 0;
    // The span of the window on the harness's clock, set against the link's figures when a rate fault failed (spec 432).
    let linkLine: string[] = [];
    let degraded = false;
    if (rateFaults > 0) {
      const spanFrom = board.arrivedAt(first.at);
      const spanTo = board.arrivedAt(last.at);
      const all = board.link.samples();
      degraded = linkDegraded(all, spanFrom, spanTo, expected.link);
      linkLine = [`${degraded ? "link degraded" : "link not degraded"}: ${figuresText(spanFigures(all, spanFrom, spanTo))}`];
    }
    const message = [head(dt, pass), ...numbers, ...(pass ? [] : ["failed:", ...failed]), ...linkLine, "lines:", ...quoted].join("\n");
    if (pass) return { status: "pass", message };
    return degraded && rateFaults === failed.length ? { status: "fail", message, cause: "link" } : { status: "fail", message };
  },
};

/** The test, recording how it ended for the screen tests that start from it (spec 224 AC-19). */
export const spikeLoad: HilTest = {
  name: spikeLoadTest.name,
  async run(board) {
    const outcome = await spikeLoadTest.run(board);
    recordOutcome(board, spikeLoadTest.name, outcome.status);
    return outcome;
  },
};
