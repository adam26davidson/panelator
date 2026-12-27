// The sequence of a HIL run: the flashing run of spec 106 AC-12, the soak run of AC-15, the build-failed run of
// AC-11, all under the board lock of AC-9. Hardware, clock, lock and files are injected.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LiveBoard, Log, type BoardRelay } from "./board.ts";
import type { EndToEnd } from "./e2e.ts";
import type { PortalRequests, RequestTarget, Run } from "./portal.ts";
import type { BoardConfig, Mode } from "./config.ts";
import { readFlasherArgs } from "./flasher-args.ts";
import type { ExtraImage } from "./flasher.ts";
import { readLastGood, storeLastGood } from "./last-good.ts";
import { hostKind, realHostProbe, summarize, type HostKind, type LinkProbe } from "./link.ts";
import { parseBanner, parseStatus, parseWifi, STATUS_PATTERN, type Banner, type Status } from "./lines.ts";
import { acquireLock, LockTimeout, type Clock } from "./lock.ts";
import { netFilePath, readNetFile, redactor, secretsOf, writeNvsImage, type NvsGenerator } from "./net-config.ts";
import { nvsPartition } from "./partition-table.ts";
import { findPort, type PortDeps } from "./port.ts";
import { formatEvidence, HARNESS_LABEL, sanitizeEvents } from "./evidence.ts";
import type { RelayRig, Stub } from "./relay-stub.ts";
import { readBefore, restoreLastGood, type Hardware } from "./restore.ts";
import { closeBefore, openBack, openNew, readCount, reported, writeCount } from "./soak-count.ts";
import { consoleMarker, cutLog, emptyBoard, restoredLine, restoreFailedLine, RESTORE_LOG_LIMIT, tailCut, type BoardFields, type HilResult, type Kind, type Outcome, type LinkSummary, type TestResult } from "./result.ts";
import type { SerialSession } from "./serial.ts";
import { downloadModeNote, REPEAT_NOTE } from "./download-mode.ts";
import { HOLD_LINES, RELEASE_LINES } from "./boot-hold.ts";
import { suite, type HilTest } from "./suite/index.ts";

/** What the run knows when it stops before it can say more. */
interface Partial_ {
  board: BoardFields;
  /** The link's summary of a run with a relay rig, set once the suite ended (spec 276 AC-6). */
  link?: LinkSummary;
  /** The before read of a flashing run (spec 255 AC-3): what the result carries as `before`, and the line the close of the count reads. */
  before?: NonNullable<HilResult["before"]>;
  line?: Status | null;
  /** Every relay stub the run started, kept across stops and restarts, for the evidence file (spec 478 AC-3). */
  stubs: { ordinal: number; startedBy: string; stub: Stub }[];
  /** The test the suite loop is running, "" outside it. */
  current: string;
}

/** The result with the run's before read, once the run had one (spec 255 AC-3). */
function withBefore(result: HilResult, partial: Partial_): HilResult {
  return partial.before && result.before === undefined ? { ...result, before: partial.before } : result;
}

/** The result with the run's link summary, when the suite got far enough to have one. */
function withLink(result: HilResult, partial: Partial_): HilResult {
  return partial.link && result.link === undefined ? { ...result, link: partial.link } : result;
}

/** The run's samples as the result carries them, with the rssi of the board's last wifi state=up line and the rig host's kind. */
function linkOf(board: LiveBoard, host: string, kindOf?: (host: string) => HostKind): LinkSummary {
  let rssi: number | null = null;
  for (const l of board.lines()) {
    const w = parseWifi(l);
    if (w?.state === "up") rssi = w.rssi;
  }
  return { ...summarize(board.link.samples()), host: (kindOf ?? ((h) => hostKind(h, realHostProbe)))(host), rssi };
}

export interface RunInput {
  kind: Kind;
  /** The commit under test (the check is on it). */
  sha: string;
  runId: number;
  /** The unpacked build artifact; null for a soak run and when the build failed. */
  buildDir: string | null;
  /** The mode of the image under test; interp when left out. */
  mode?: Mode;
  /** The check the run posts; only a run of `hil` stores a last-good image (spec 191 AC-6). hil when left out. */
  checkName?: string;
  /** Set when the build job failed or was cancelled: nothing is flashed. */
  buildFailed?: { runUrl: string };
}

export interface RunDeps extends Hardware {
  cache: string;
  ports: Omit<PortDeps, "prefixes">;
  isAlive?: (pid: number) => boolean;
  tests?: HilTest[];
  /** What the network tests need (spec 182): the network file's place, the stub and the NVS generator. */
  network?: {
    env: Record<string, string | undefined>;
    relay: RelayRig;
    nvs: NvsGenerator;
    /** Reads the stub's connection (spec 276 AC-1); a run without one samples nothing. */
    probe?: LinkProbe;
    /** Says whether the rig's host is on WiFi (spec 276 AC-6). */
    hostKind?: (host: string) => HostKind;
  };
  /** The commands of the portal test (nmcli, the kernel's lines); the real ones when absent (spec 280 AC-5). */
  commands?: Run;
  /** The two requests of portal-join (spec 294 AC-5); the real ones when absent. */
  requests?: (target: RequestTarget) => Promise<PortalRequests>;
  /** What provision-claim-push reaches outside the board (spec 309 AC-5); absent, the test is skipped. */
  e2e?: EndToEnd;
  /** Called with the finalized evidence text (spec 478) before the result, while the lock is still held; absent: no evidence file. */
  writeEvidence?: (text: string) => void;
  /** Called with the finished result while the lock is still held. */
  writeResult: (result: HilResult) => void;
}

export function deriveKind(event: string, ref: string, soakInput: boolean): Kind {
  if (event === "schedule") return "soak";
  if (event === "workflow_dispatch") return soakInput ? "soak" : ref === "refs/heads/main" ? "main" : "pr";
  return event === "push" ? "main" : "pr";
}

function boardFrom(status: Status | null, firmwareSha: string | null, state: BoardFields["status"] = "ok"): BoardFields {
  return {
    status: state,
    firmware_sha: status?.sha ?? firmwareSha,
    uptime_s: status?.uptime_s ?? null,
    resets: status?.resets ?? null,
    free_heap: status?.free_heap ?? null,
    free_psram: status?.free_psram ?? null,
  };
}

function lastStatus(lines: readonly string[]): Status | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    const s = parseStatus(lines[i]!);
    if (s) return s;
  }
  return null;
}

function finish(input: RunInput, log: Log, outcome: Outcome, board: BoardFields, tests: TestResult[], reason?: string): HilResult {
  const result: HilResult = { outcome, kind: input.kind, sha: input.sha, run_id: input.runId, board, tests, log: cutLog(log.text()) };
  if (reason !== undefined) result.reason = reason;
  return result;
}

/** The free text of a result with the rig's network replaced (spec 182 AC-17). */
function redactResult(result: HilResult, redact: (text: string) => string): HilResult {
  const out: HilResult = {
    ...result,
    tests: result.tests.map((t) => (t.message === undefined ? t : { ...t, message: redact(t.message) })),
    log: cutLog(redact(result.log)),
  };
  if (result.reason !== undefined) out.reason = redact(result.reason);
  return out;
}

interface Network {
  relay: BoardRelay;
  /** The NVS image to flash with the image under test; absent when nothing is to be written. */
  image?: ExtraImage;
  /** Writes the image file again, for a write in the middle of the run (spec 235 AC-19); absent when nothing is to be written. */
  makeImage?: () => Promise<ExtraImage>;
  cleanup(): void;
}

/** The run's certificates and NVS image (spec 182 AC-17). A refusal or a failure writes nothing and is the relay's problem. */
async function prepareNetwork(deps: RunDeps, buildDir: string, partial: Partial_): Promise<Network | null> {
  const network = deps.network;
  if (!network) return null;
  let dir: string | null = null;
  const cleanup = (): void => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  };
  const relay: BoardRelay = {
    genCert: (d, san) => network.relay.genCert(d, san),
    start: async (o) => {
      const stub = await network.relay.start(o);
      partial.stubs.push({ ordinal: partial.stubs.length + 1, startedBy: partial.current || HARNESS_LABEL, stub });
      return stub;
    },
    stopAll: () => network.relay.stopAll(),
    problem: null,
    host: "",
    port: 0,
    certDir: "",
    impostorDir: "",
  };
  try {
    const file = readNetFile(netFilePath(network.env));
    dir = mkdtempSync(join(tmpdir(), "hil-net-")); // mode 0700
    relay.host = file.host;
    relay.wifi = { ssid: file.ssid, psk: file.psk };
    relay.port = file.port;
    relay.certDir = join(dir, "certs");
    relay.impostorDir = join(dir, "impostor");
    await network.relay.genCert(relay.certDir, file.host);
    await network.relay.genCert(relay.impostorDir, file.host);
    const table = Object.values(readFlasherArgs(buildDir).flash_files).find((f) => f.endsWith("partition-table.bin"));
    if (!table) throw new Error("the build has no partition table");
    const nvs = nvsPartition(readFileSync(join(buildDir, table)));
    const url = `wss://${file.host}:${file.port}${deps.config.expected.relay.path}`;
    const ca = readFileSync(join(relay.certDir, "ca.pem"), "utf8");
    // Generated once, before the flash and before any serial reader runs. A write in the middle of the run (spec 235
    // AC-19) writes the same bytes to the file again: the values have not changed, so no docker step of the generator
    // runs in the middle of a run. In hil run 50171268628 four generator calls made in the middle of the run each ended
    // at their 60 s limit, and the host's kernel log of that time reports the docker daemon waiting for writeback
    // completion for more than two minutes: any docker step can stall when the host's disk is busy.
    const first = await writeNvsImage(network.nvs, dir, { ssid: file.ssid, pass: file.psk, url, ca }, nvs.size);
    const bytes = readFileSync(first);
    const makeImage = async (): Promise<ExtraImage> => {
      writeFileSync(first, bytes, { mode: 0o600 });
      return { offset: nvs.offset, file: first };
    };
    return { relay, image: { offset: nvs.offset, file: first }, makeImage, cleanup };
  } catch (e) {
    relay.problem = `no network configuration was written: ${e instanceof Error ? e.message : String(e)}`;
    return { relay, cleanup };
  }
}

export async function runHil(input: RunInput, deps: RunDeps): Promise<HilResult> {
  const log = new Log();
  // Read before anything runs: the board can name the rig's network in any run, a soak run included.
  const secrets = deps.network ? secretsOf(netFilePath(deps.network.env)) : { ssid: [], host: [], psk: [] };
  // The rig's host is found in the whole console, not in the result's cut of it (spec 478 AC-4).
  const published = (r: HilResult): HilResult => {
    const rigRedact = redactor(secrets, log.text());
    return redactResult(r, (text) => log.redact(rigRedact(text)));
  };
  const partial: Partial_ = { board: emptyBoard("ok"), stubs: [], current: "" };
  // Rendered at the end, with the final set of registered secrets (spec 478 AC-4).
  const writeEvidence = (): void => {
    if (!deps.writeEvidence) return;
    const full = log.text();
    const rigRedact = redactor(secrets, full);
    const redact = (text: string): string => log.redact(rigRedact(text));
    const stubs = partial.stubs.map((s) => ({ ordinal: s.ordinal, startedBy: s.startedBy, lines: sanitizeEvents(s.stub.events(), redact) }));
    deps.writeEvidence(formatEvidence({ sha: input.sha, run_id: input.runId, kind: input.kind }, redact(full), stubs));
  };
  let release: (() => void) | undefined;
  let result: HilResult;
  let timedOut: HilResult | undefined;
  try {
    try {
      release = await acquireLock(`${deps.cache}/board.lock`, {
        clock: deps.clock,
        timeoutMs: deps.config.timeouts_s.lock * 1000,
        isAlive: deps.isAlive,
      });
    } catch (e) {
      if (!(e instanceof LockTimeout)) throw e;
      timedOut = finish(input, log, "fail", emptyBoard("ok"), [{ name: "board-lock", status: "fail", duration_ms: deps.config.timeouts_s.lock * 1000, message: e.message }], e.message);
    }
    result = timedOut ?? withBefore(await body(input, deps, log, partial), partial);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    result = withBefore(withLink(finish(input, log, "fail", partial.board, [{ name: "harness", status: "fail", duration_ms: 0, message }], message), partial), partial);
  }
  result = published(result);
  try {
    try {
      writeEvidence();
      deps.writeResult(result);
    } catch (e) {
      // A result the schema refuses (or a file that cannot be written) becomes a harness failure; so does evidence that cannot be written.
      const message = e instanceof Error ? e.message : String(e);
      result = published(withBefore(withLink(finish(input, log, "fail", partial.board, [{ name: "harness", status: "fail", duration_ms: 0, message }], message), partial), partial));
      deps.writeResult(result);
    }
  } finally {
    release?.();
  }
  return result;
}

async function body(input: RunInput, deps: RunDeps, log: Log, partial: Partial_): Promise<HilResult> {
  const port = findPort({ ...deps.ports, prefixes: deps.config.port_prefixes });
  if (!port.found) {
    partial.board = emptyBoard("absent");
    return finish(input, log, "absent", partial.board, [], port.reason);
  }
  if (input.kind === "soak" || input.buildFailed) return soak(input, deps, log, partial, port.path);
  // Before anything writes the board's flash: the count of the image on it is read, and reported as `before` (spec 255 AC-3).
  const line = await readBefore(deps, port.path, input.sha);
  const adjusted = reported(deps.cache, line);
  partial.line = line;
  partial.before = { firmware_sha: adjusted?.sha ?? null, resets: adjusted?.resets ?? null };
  if (!input.buildDir) throw new Error("a flashing run needs the build artifact (--build-dir)");
  return withLink(await flashing(input, deps, log, partial, port.path, input.buildDir), partial);
}

async function timed<T>(clock: Clock, f: () => Promise<T>): Promise<[T, number]> {
  const start = clock.now();
  const value = await f();
  return [value, Math.max(0, Math.round(clock.now() - start))];
}

async function soak(input: RunInput, deps: RunDeps, log: Log, partial: Partial_, port: string): Promise<HilResult> {
  const session = await deps.serial.open(port, { reset: false });
  let status: Status | null;
  let ms: number;
  try {
    const board = new LiveBoard(session, deps.clock, log, input.sha, deps.config);
    [status, ms] = await timed(deps.clock, async () => {
      const line = await board.waitForLine(STATUS_PATTERN, deps.config.timeouts_s.soak * 1000);
      return line === null ? null : parseStatus(line);
    });
  } finally {
    await session.close();
  }
  // No status line: name the image the harness last put on the board, so the entry counts in that release's soak (spec 421).
  const lastGood = readLastGood(deps.cache);
  partial.board = boardFrom(reported(deps.cache, status), lastGood?.commit ?? null);
  if (input.buildFailed) {
    const message = `the build job did not succeed: ${input.buildFailed.runUrl}`;
    return finish(input, log, "fail", partial.board, [{ name: "build", status: "fail", duration_ms: 0, message }], message);
  }
  const test: TestResult = status
    ? { name: "status-line", status: "pass", duration_ms: ms }
    : { name: "status-line", status: "fail", duration_ms: ms, message: `no status line within ${deps.config.timeouts_s.soak} s${lastGood ? `; board.firmware_sha names the last-good image ${lastGood.commit}, the image the harness last put on the board` : ""}` };
  return finish(input, log, status ? "pass" : "fail", partial.board, [test]);
}

/** `note` is the host note (spec 494) of the last chip query when the harness stopped it, as a suffix for a message. */
async function downloadMode(deps: RunDeps, port: string, log: Log, tries: number): Promise<{ ok: boolean; suffix: string }> {
  let suffix = "";
  for (let i = 0; i < tries; i++) {
    const r = await deps.flasher.chipQuery(port);
    log.add(r.output);
    if (r.ok) return { ok: true, suffix: "" };
    suffix = r.note ? `: ${r.note}` : "";
  }
  return { ok: false, suffix };
}

async function flashing(
  input: RunInput,
  deps: RunDeps,
  log: Log,
  partial: Partial_,
  port: string,
  buildDir: string,
): Promise<HilResult> {
  const bricked = (reason: string, tests: TestResult[] = []): HilResult => {
    partial.board = emptyBoard("bricked");
    return finish(input, log, "bricked", partial.board, tests, reason);
  };
  const entered = await downloadMode(deps, port, log, 2);
  if (!entered.ok) return bricked(`download mode could not be entered${entered.suffix}`);

  const lastGood = readLastGood(deps.cache);
  const tests: TestResult[] = [];
  const network = await prepareNetwork(deps, buildDir, partial);
  // The count of the image on the board is closed as the write to its flash begins, and not before (spec 255 AC-3).
  const closed = closeBefore(readCount(deps.cache), partial.line ?? null);
  if (closed) writeCount(deps.cache, closed);
  let flashed;
  try {
    flashed = await deps.flasher.flash(port, buildDir, network?.image);
  } catch (e) {
    network?.cleanup();
    throw e;
  }
  // The CSV is gone already; the image holds the passphrase too, whatever the flash did.
  if (network?.image) rmSync(network.image.file, { force: true });
  log.add(flashed.output);
  const flashFailed = `flashing the image under test failed${flashed.note ? `: ${flashed.note}` : ""}`;
  let noBoot: string | null = flashed.ok ? null : flashFailed;
  let banner: Banner | null = null;
  let board: LiveBoard | undefined;
  try {
  if (flashed.ok) {
    // The session a test reads through; the board's reset (spec 224 AC-19) swaps what is behind it.
    log.add(consoleMarker(input.sha));
    let current!: SerialSession;
    // A reader that did not attach is not known to mean the image did not boot: a failed boot-banner, without the
    // "did not boot" text, and the run restores the last-good image as for any failed test (spec 494 AC-5.2).
    let attachFailed = false;
    try {
      current = await deps.serial.open(port, { reset: true });
    } catch (e) {
      attachFailed = true;
      tests.push({ name: "boot-banner", status: "fail", duration_ms: 0, message: e instanceof Error ? e.message : String(e) });
    }
    const session: SerialSession = { nextLine: (ms) => current.nextLine(ms), close: () => current.close() };
    const reopen = async (): Promise<void> => {
      await current.close();
      current = await deps.serial.open(port, { reset: true, again: true });
    };
    if (!attachFailed) try {
      const writeNetwork = async (): Promise<void> => {
        if (!network?.makeImage) throw new Error(network?.relay.problem ?? "the run has no network configuration to write");
        // The write resets the board when the flasher finishes and the reader's reopening
        // resets it again, and the harness reads nothing of the boot between. That boot can
        // join WiFi and reach a stub still running, which does what its options say: erase
        // the configuration, or push a screen the board then stores (hil run 50215242356).
        // So every write ends every stub first; a test starts the stub it needs after it.
        await network.relay.stopAll();
        const image = await network.makeImage();
        await current.close();
        let writeError: Error | undefined;
        try {
          const written = await deps.flasher.writeImage(port, image);
          log.add(written.output);
          if (!written.ok) throw new Error(`writing the network configuration failed${written.note ? `: ${written.note}` : ""}`);
        } catch (e) {
          writeError = e instanceof Error ? e : new Error(String(e));
        }
        rmSync(image.file, { force: true });
        try {
          current = await deps.serial.open(port, { reset: true, again: true });
        } catch (e) {
          // The write's own error first, then the reader's (a rejection here would otherwise replace it).
          const reader = e instanceof Error ? e.message : String(e);
          throw new Error(writeError ? `${writeError.message}; ${reader}` : reader);
        }
        if (writeError) throw writeError;
      };
      const holdBoot = async (ms: number): Promise<void> => {
        if (!current.holdBoot) throw new Error("the serial reader cannot hold the BOOT button");
        // Log-only markers of what the reader's lines do (spec 528 AC-5); they are no console lines.
        log.add(`--- hil: BOOT hold: ${HOLD_LINES} for ${ms} ms ---`);
        await current.holdBoot(ms);
        log.add(`--- hil: BOOT release: ${RELEASE_LINES} ---`);
      };
      const writeLine = async (line: string): Promise<void> => {
        if (!current.write) throw new Error("the serial reader cannot write to the board");
        await current.write(line);
      };
      const live = new LiveBoard(session, deps.clock, log, input.sha, deps.config, input.mode, reopen, { holdBoot, writeNetwork, writeLine, ...(deps.network?.probe ? { probe: deps.network.probe } : {}) });
      live.relay = network?.relay;
      if (deps.commands) live.commands = deps.commands;
      if (deps.requests) live.requests = deps.requests;
      if (deps.e2e) live.e2e = deps.e2e;
      board = live;
      for (const test of deps.tests ?? suite) {
        partial.current = test.name;
        const repeatsBefore = live.repeatedResets;
        const [outcome, ms] = await timed(deps.clock, async () => {
          try {
            return await test.run(live);
          } catch (e) {
            return { status: "fail" as const, message: `threw: ${e instanceof Error ? e.message : String(e)}` };
          }
        });
        partial.current = "";
        const t: TestResult = { name: test.name, status: outcome.status, duration_ms: ms };
        let message = "message" in outcome ? outcome.message : undefined;
        // What the console showed, and a reset the harness repeated (spec 528 AC-3).
        const mode = outcome.status === "fail" ? downloadModeNote(live.lines()) : null;
        if (mode !== null) message = message === undefined || message === "" ? mode : `${message}; ${mode}`;
        if (live.repeatedResets > repeatsBefore) message = message === undefined || message === "" ? REPEAT_NOTE : `${message}; ${REPEAT_NOTE}`;
        if (message !== undefined) t.message = message;
        if (outcome.status === "fail" && outcome.cause !== undefined) t.cause = outcome.cause;
        tests.push(t);
        if (outcome.status === "fail" && outcome.noBanner) noBoot = message ?? outcome.message;
      }
      for (const l of live.lines()) banner = banner ?? parseBanner(l);
      partial.board = boardFrom(reported(deps.cache, lastStatus(live.lines())), banner?.sha ?? null);
    } finally {
      if (network && board) partial.link = linkOf(board, network.relay.host, deps.network?.hostKind);
      await session.close();
    }
  } else {
    tests.push({ name: "boot-banner", status: "fail", duration_ms: 0, message: flashFailed });
  }
  } finally {
    // Whatever happened, no stub outlives the tests and nothing of the run's keys stays behind.
    try {
      await network?.relay.stopAll();
    } finally {
      network?.cleanup();
    }
  }

  if (noBoot !== null) return didNotBoot(input, deps, log, partial, port, tests, lastGood, noBoot);

  const passed = tests.every((t) => t.status !== "fail");
  // A run whose every failure the rig's link explains is the rig's, not the image's (spec 276 AC-7).
  const outcome: Outcome = passed ? "pass" : tests.filter((t) => t.status === "fail").every((t) => t.cause === "link") ? "rig" : "fail";
  // Only a run of the `hil` check stores the last-good image (spec 191 AC-6): a run of another mode, scene or budget
  // is not the firmware as it ships, and the stored image is what later runs restore and soak.
  if (input.kind === "main" && passed && (input.checkName ?? "hil") === "hil") {
    storeLastGood(deps.cache, buildDir, input.sha);
    writeCount(deps.cache, openNew(input.sha));
  } else if (lastGood) {
    const back = await flashBack(deps, port, lastGood, log);
    if (!back.ok) return bricked(`the last-good image ${lastGood.commit} was not running after the flash back: ${back.message}`, tests);
    partial.board = boardFrom(back.status, lastGood.commit);
  }
  return finish(input, log, outcome, partial.board, tests);
}

/** The flash back of the last-good image, its console in a log of its own; the run's log gets one line, or the failed restore's tail (spec 262 AC-1). */
async function flashBack(deps: RunDeps, port: string, lastGood: NonNullable<ReturnType<typeof readLastGood>>, log: Log): ReturnType<typeof restoreLastGood> {
  const own = new Log();
  const back = await restoreLastGood(deps, port, lastGood, own, true);
  if (back.ok) {
    // The image is on the board again with its own count restarting at 0 (spec 255 AC-2); its status line reads after that.
    writeCount(deps.cache, openBack(readCount(deps.cache), lastGood.commit));
    back.status = reported(deps.cache, back.status);
    log.add(restoredLine(lastGood.commit));
  } else {
    log.add(restoreFailedLine(lastGood.commit));
    log.add(tailCut(own.text(), RESTORE_LOG_LIMIT));
  }
  return back;
}

async function didNotBoot(
  input: RunInput,
  deps: RunDeps,
  log: Log,
  partial: Partial_,
  port: string,
  tests: TestResult[],
  lastGood: ReturnType<typeof readLastGood>,
  why: string,
): Promise<HilResult> {
  const annotate = (extra: string): void => {
    const t = tests.find((x) => x.name === "boot-banner");
    if (t) t.message = `${why}; ${extra}`;
  };
  if (lastGood) {
    const back = await flashBack(deps, port, lastGood, log);
    if (back.ok) {
      annotate(`the image under test did not boot; the last-good image ${lastGood.commit} was restored`);
      partial.board = boardFrom(back.status, lastGood.commit);
      return finish(input, log, "fail", partial.board, tests);
    }
    partial.board = emptyBoard("bricked");
    return finish(input, log, "bricked", partial.board, tests, `the image under test did not boot and the restore of ${lastGood.commit} failed: ${back.message}`);
  }
  const entered = await downloadMode(deps, port, log, 1);
  if (entered.ok) {
    annotate("no last-good image exists yet, so none was restored; the board answers in download mode");
    partial.board = { ...emptyBoard("ok"), firmware_sha: input.sha };
    return finish(input, log, "fail", partial.board, tests);
  }
  partial.board = emptyBoard("bricked");
  return finish(input, log, "bricked", partial.board, tests, `the image under test did not boot, no last-good image exists and download mode does not answer${entered.suffix}`);
}

