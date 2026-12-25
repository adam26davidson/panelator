// portal-screen (spec 280 AC-6, AC-7, AC-8): from a factory reset to the portal's QR code read from a frame dump, then the
// join tried once and reported. The pass is the QR code; the join is evidence and never changes the status, unless the harness
// could not remove what it created.
import type { Board } from "../board.ts";
import { readFrame } from "../frame.ts";
import {
  causeOf, DIAG_HEAP_PATTERN, isDriverLine, parseButton, parseDiagClient, parseDiagHeap, parseIdentity, parseNet, parsePanel, parsePortal, parseReset,
  parseScreen, STATUS_PATTERN, type ProbeOutcome,
} from "../lines.ts";
import { checkBoardName, joinPortal, maskMacs, notTried, probeAdapter, type Deps, type JoinOutcome } from "../portal.ts";
import { realRun } from "../portal.ts";
import { readQr } from "../qr.ts";
import { lineIndex } from "./find.ts";
import type { HilTest, TestOutcome } from "./index.ts";
import { recordOutcome } from "./network.ts";
import { bootAfter, check, checkWipeStack, expectRead, Failed, failure, resetButtonBoot, results, statusWhere } from "./provisioning.ts";

const QR = /^WIFI:T:WPA;S:([^;]+);P:([^;]*);;$/;
const CROCKFORD8 = /^[0-9A-HJKMNP-TV-Z]{8}$/;
const MAC_OR_IP = /\b\d{1,3}(\.\d{1,3}){3}\b/g;

/** A secret in a line: the kind is the message, never the value. */
export class Secret extends Failed {}

export const publishable = (line: string): string => maskMacs(line).replace(MAC_OR_IP, "<ip>");

/** The board's lines of the test without dump lines. */
export const noDump = (lines: readonly string[]): string[] => lines.filter((l) => !l.startsWith("panelator frame-dump "));

export function checkSecrets(board: Board, from: number, password: string | null): void {
  const lines = noDump(board.lines().slice(from));
  if (password !== null && lines.some((l) => l.includes(password))) throw new Secret("a line the board printed holds the portal's password");
  const rig = board.relay?.wifi;
  if (rig !== undefined && rig.psk !== "" && lines.some((l) => l.includes(rig.psk))) throw new Secret("a line the board printed holds the rig's WiFi passphrase");
  if (rig !== undefined && lines.some((l) => isDriverLine(l) && l.includes(rig.ssid))) throw new Secret("a driver line the board printed holds the rig's network name");
}

interface Attempt {
  message: string;
  left: string[];
}

/** AC-7: the join tried once; the message says what happened and, for a failure, the cause. */
async function attempt(board: Board, name: string, password: string, portalAt: number, diag: boolean): Promise<Attempt> {
  const rig = board.relay!;
  const { timeouts_s, expected } = board.config;
  const run = board.commands ?? realRun;
  const deps: Deps = { run, iface: expected.provisioning.portal_if, seconds: timeouts_s.portal, now: () => board.now(), ...(board.wait ? { sleep: board.wait } : {}) };
  const why = await notTried(run, deps.iface, rig.host);
  if (why !== null) return { message: `join=not-tried reason=${why}`, left: [] };
  const left: string[] = [];
  const probed = rig.wifi === undefined ? { outcome: { kind: "unlisted" } as ProbeOutcome, left: [] } : await probeAdapter(deps, rig.wifi);
  left.push(...probed.left);
  const probe = probed.outcome;
  const adapter = probe.kind === "joined" ? `adapter=joined chan=${probe.chan}` : probe.kind === "failed" ? `adapter=failed (${probe.text})` : "adapter=unlisted";
  // The board's lines are read only while a wait reads them: take what it printed during the probe before the join's start.
  await board.drain();
  const start = board.lines().length;
  let activationEnd: number | undefined;
  const joined: JoinOutcome = await joinPortal({ ...deps, activationEnded: async () => {
    await board.drain();
    activationEnd = board.lines().length;
  } }, name, password);
  left.push(...joined.left);
  const parts = [adapter];
  if (joined.kind === "ok") parts.push("join=ok");
  else parts.push(`join=failed step=${joined.step} (${joined.text}; seen ${joined.seen || "none"}; kernel: ${joined.kernel.join(" | ") || "no lines"})`);
  // The board's side: its lines from the start of the join to the first status line after its end.
  await board.drain();
  const after = await lineIndex(board, STATUS_PATTERN, activationEnd ?? board.lines().length, board.now() + timeouts_s.status * 1000);
  await board.drain(); // include the heap line printed directly after that status, without extending the client/driver interval
  const side = noDump(board.lines().slice(start, after < 0 ? undefined : after));
  const driver = side.filter(isDriverLine);
  const clients = side.map(parseDiagClient).filter((c) => c !== null);
  const joinedCount = clients.filter((c) => c.client === "joined").length;
  if (!diag) parts.push("board: diag=off");
  else {
    const heaps = noDump(board.lines().slice(portalAt)).map(parseDiagHeap).filter((h) => h !== null);
    const low = (k: "internal" | "dma" | "largest"): string => (heaps.length ? String(Math.min(...heaps.map((h) => h[k]))) : "none");
    parts.push(
      `board: client=joined x${joinedCount} client=left x${clients.length - joinedCount}; driver lines ${driver.length}${driver.length ? ` (${driver.slice(0, 3).map(publishable).join(" | ")})` : ""}; ` +
        `lowest internal=${low("internal")} dma=${low("dma")} largest=${low("largest")}`,
    );
  }
  if (joined.kind === "failed") {
    const c = causeOf(joined, probe, { diag, clientJoined: joinedCount, driverLines: driver.length });
    parts.push(`cause=${c.cause}${c.cause === "board" ? ` reason=${c.boardReason}` : ""}: ${c.reason}`);
  }
  return { message: parts.join("; "), left };
}

export const portalScreen: HilTest = {
  name: "portal-screen",
  async run(board) {
    const done = results.get(board);
    if (done?.get("reset-button") !== "pass") return { status: "skip", message: "reset-button did not pass" };
    if (!board.relay) return { status: "skip", message: "the run has no relay rig" };
    const start = board.lines().length;
    let outcome: TestOutcome;
    try {
      outcome = await body(board, start);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      // A failure about a secret quotes no line; the others quote the board's lines with dump lines withheld.
      outcome = e instanceof Secret ? { status: "fail", message } : failure(board, message);
    }
    if (board.writeNetwork) {
      try {
        await board.writeNetwork();
      } catch (e) {
        const message = `the network configuration was not written back, the board is left unprovisioned: ${e instanceof Error ? e.message : String(e)}`;
        outcome = outcome.status === "fail" ? { ...outcome, message: `${outcome.message}\n${message}` } : { status: "fail", message };
      }
    }
    done.set("portal-screen", outcome.status);
    recordOutcome(board, "portal-screen", outcome.status);
    return outcome;
  },
};

/** A failure of one of the shared steps, naming which (spec 294 AC-4 d). */
export class StepFailed extends Failed {
  readonly step: "boot" | "hold" | "dump" | "qr" | "secret";
  constructor(step: StepFailed["step"], message: string) {
    super(message);
    this.step = step;
  }
}

async function inStep<T>(step: StepFailed["step"], fn: () => Promise<T> | T, entered?: (step: string) => void): Promise<T> {
  entered?.(step);
  try {
    return await fn();
  } catch (e) {
    if (e instanceof Secret) throw e;
    throw new StepFailed(step, e instanceof Error ? e.message : String(e));
  }
}

export interface PortalReached {
  name: string;
  password: string;
  /** The index of the `portal state=up` line. */
  upAt: number;
  /** The index of the window's opening heap line, or -1 when the image prints none (`diag=off`). */
  heapAt: number;
  diag: boolean;
  /** The identity key this boot created. */
  key: string;
  /** The board's lines of the steps, addresses and MAC addresses masked. */
  evidence: string[];
  header: { setup: string; width: number; height: number };
}

/** Spec 280 AC-6 (a) to (c) and (e): the wait for the `net config=` line of the current boot, the hold, the reset and the boot into
 * the portal, the frame dump with its QR code (the password is registered as a secret) and the check for secrets. `portal-join` shares it. */
export async function reachPortal(
  board: Board, start: number, fromResetButton: boolean,
  known: (facts: { name?: string; password?: string; upAt?: number; bannerAt?: number }) => void = () => {},
  entered?: (step: string) => void,
  /** Told each step's evidence as it is read: a line of the board's, or what stands for a frame dump (spec 309 AC-6). */
  observed: (step: string, text: string) => void = () => {},
  /** Leaves (e), the check for secrets, to the caller, whose own steps place it (spec 309 AC-6 step 7). */
  deferSecrets = false,
): Promise<PortalReached> {
  const { timeouts_s, expected } = board.config;
  const { provisioning: p } = expected;
  const boot = await inStep("boot", async () => {
    check(board.holdBoot !== undefined, "the run cannot hold the BOOT button");
    // (a) Keep the actual reset-button write-back evidence even when a time test replaced its session; also require the
    // current boot to be ready. A config=ok from an earlier boot cannot establish that the current one reads BOOT.
    const prerequisite = fromResetButton ? resetButtonBoot.get(board) : undefined;
    if (prerequisite) check(prerequisite.ready, prerequisite.error ?? "no net config=ok line of reset-button's write-back boot");
    const currentBoot = board.lines().findLastIndex((l) => /panelator boot /.test(l));
    const found = await expectRead(board, /panelator net /, parseNet, (n) => n.config === "ok", Math.max(currentBoot, 0), timeouts_s.reset, "net config=ok line of the current boot after the write-back");
    observed("boot", board.lines()[found.at]!);
    return found;
  }, entered);
  const ready = boot;
  // (b) the hold, the reset and the portal's lines.
  const held = await inStep("hold", async () => {
    const mark = board.lines().length;
    await board.holdBoot!(p.hold_long_s * 1000);
    const long = await expectRead(board, /panelator button /, parseButton, (b) => b.state === "held", mark, timeouts_s.reset, "button state=held line");
    observed("hold", board.lines()[long.at]!);
    const reset = await expectRead(board, /panelator reset /, parseReset, (r) => r.source === "button" && r.nvs === "ok" && r.storage === "ok", long.at + 1, timeouts_s.reset, "reset source=button nvs=ok storage=ok line");
    observed("hold", board.lines()[reset.at]!);
    // portal-screen (fromResetButton) alone holds the wipe's stack margin (spec 438 AC-4); portal-join does not.
    if (fromResetButton) checkWipeStack((reset.value as { stack_min: number | null }).stack_min);
    return { long, reset };
  }, entered);
  const { long, reset } = held;
  const booted = await inStep("boot", async () => {
    const banner = await bootAfter(board, reset.at + 1, timeouts_s.reset);
    observed("boot", board.lines()[banner]!);
    const identity = await expectRead(board, /panelator identity /, parseIdentity, (i) => i.state === "created", banner, timeouts_s.reset, "identity state=created line");
    observed("boot", board.lines()[identity.at]!);
    const screen = await expectRead(board, /panelator screen /, parseScreen, (s) => s.source === "boot" && s.state === "none", banner, timeouts_s.reset, "screen source=boot state=none line");
    observed("boot", board.lines()[screen.at]!);
    const missing = await expectRead(board, /panelator net /, parseNet, (n) => n.config === "missing", banner, timeouts_s.reset, "net config=missing line");
    observed("boot", board.lines()[missing.at]!);
    const up = await expectRead(board, /panelator portal /, parsePortal, (q) => q.state === "up", banner, timeouts_s.reset, "portal state=up line");
    observed("boot", board.lines()[up.at]!);
    const name = (up.value as { ssid: string }).ssid;
    check(checkBoardName(name), "the portal's ssid is not panelator-<4 hex>");
    known({ name, upAt: up.at, bannerAt: banner });
    return { banner, identity, screen, missing, up, name };
  }, entered);
  const { banner, identity, screen, missing, up, name } = booted;
  // (c) the frame dump and its QR code.
  const dump = await inStep("dump", async () => {
    await statusWhere(board, up.at, (s) => s.setup === "portal", "setup=portal");
    const panel = board.lines().map(parsePanel).find((v) => v !== null && "w" in v) as { w: number; h: number } | undefined;
    check(panel !== undefined, "the run has no panel line to give the panel's width and height");
    let d = await readFrame(board, timeouts_s.frame_dump);
    for (let again = 0; again < 2 && d.header.setup !== "portal"; again++) d = await readFrame(board, timeouts_s.frame_dump);
    check(d.header.setup === "portal", `the frame dump says setup=${d.header.setup}, not portal`);
    check(d.header.width === panel!.w && d.header.height === panel!.h, `the frame dump is ${d.header.width}x${d.header.height}, not the panel's ${panel!.w}x${panel!.h}`);
    observed("dump", `frame dump setup=${d.header.setup} ${d.header.width}x${d.header.height} (payload not kept)`);
    return d;
  }, entered);
  const password = await inStep("qr", () => {
    const text = readQr(dump.frame);
    const m = text === null ? null : QR.exec(text);
    check(m !== null, "the frame's QR code does not decode to WIFI:T:WPA;S:<name>;P:<password>;;");
    const secret = m![2]!;
    board.registerSecret(secret);
    known({ password: secret });
    check(m![1] === name, "the QR code names another network than the portal's ssid line");
    check(CROCKFORD8.test(secret), "the QR code's password is not 8 symbols of the Crockford alphabet");
    return secret;
  }, entered);
  // (d) the diagnostic lines.
  const after = await lineIndex(board, DIAG_HEAP_PATTERN, up.at + 1, board.now() + timeouts_s.status * 1000);
  // The window opens when the portal's scan returns, so its first heap line may come before the portal's up line (spec 294).
  const heapAt = after < 0 ? -1 : board.lines().findIndex((l, i) => i >= banner && DIAG_HEAP_PATTERN.test(l));
  // (e) no secret in what has been printed.
  if (!deferSecrets) await inStep("secret", () => checkSecrets(board, start, password));
  const evidence = [ready.at, long.at, reset.at, banner, identity.at, screen.at, missing.at, up.at].map((at) => publishable(board.lines()[at]!));
  return { name, password, upAt: up.at, heapAt, diag: heapAt >= 0, key: (identity.value as { key: string }).key, evidence, header: dump.header };
}

async function body(board: Board, start: number): Promise<TestOutcome> {
  const reached = await reachPortal(board, start, true);
  const { name, password, diag, evidence, header } = reached;
  const tried = await attempt(board, name, password, reached.upAt, diag);
  checkSecrets(board, start, password);
  if (tried.left.length > 0) return { status: "fail", message: `the harness could not remove what it created: ${tried.left.join(", ")}` };
  // Keep the AC-6 evidence in the test result as well as the (bounded) console log; no dump bytes or QR payload.
  return { status: "pass", message: `portal ssid=${name} qr=ok${diag ? "" : " diag=off"}; ${tried.message}\nsteps: ${evidence.join(" | ")} | frame setup=${header.setup} width=${header.width} height=${header.height} qr=ok; secret-check=ok` };
}

export const portalScreenTests: HilTest[] = [portalScreen];
