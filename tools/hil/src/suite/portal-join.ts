// portal-join (spec 294 AC-6): after portal-screen, the same boot into the portal and the same QR code, then the join, which is
// required, and the two requests of AC-5 through the portal interface. The harness leaves without submitting the form.
import type { Board } from "../board.ts";
import { causeOf, DIAG_ALLOC_PATTERN, parseDiagAlloc, parseDiagClient, parseDiagHeap, STATUS_PATTERN, type ProbeOutcome } from "../lines.ts";
import { joinPortalHeld, notTried, portalAddress, portalRequests, probeAdapter, realRun, removeLeftovers, type Deps } from "../portal.ts";
import { lineIndex } from "./find.ts";
import type { HilTest, TestOutcome } from "./index.ts";
import { recordOutcome } from "./network.ts";
import { checkSecrets, noDump, publishable, reachPortal, Secret, StepFailed } from "./portal-screen.ts";
import { Failed, results } from "./provisioning.ts";

const QUOTED_LINES = 24;

type Step = "boot" | "hold" | "dump" | "qr" | "not-tried" | "scan" | "join" | "address" | "page" | "redirect" | "client" | "memory" | "secret" | "cleanup";

/** A failed step of the test: the message holds the step's name and what failed, never a line quoted whole. */
class StepError extends Failed {
  readonly step: Step;
  constructor(step: Step, message: string) {
    super(message);
    this.step = step;
  }
}

interface Facts {
  name?: string;
  join?: string;
  page?: number | null;
  redirect?: number | null;
  joinedCount?: number;
  leftCount?: number;
  /** The board's lines the failure quotes begin here. */
  from: number;
  /** The index from which the window's lines and the alloc lines are read. */
  upAt?: number;
  heapAt?: number;
  diag?: boolean;
  /** The harness's leaving, as a line index; the end of the lines when it has not left. */
  leftAt?: number;
  extra?: string;
}

const alloc = (lines: readonly string[]): string => {
  const parsed = lines.map(parseDiagAlloc).filter((a) => a !== null);
  if (parsed.length === 0) return "refused=0";
  const refused = parsed.reduce((n, a) => n + a.refused, 0);
  const caps = parsed.reduce((c, a) => (c | a.caps) >>> 0, 0);
  return `refused=${refused} min=${Math.min(...parsed.map((a) => a.min))} max=${Math.max(...parsed.map((a) => a.max))} caps=${caps.toString(16).padStart(8, "0")}`;
};

function summary(board: Board, f: Facts): string {
  const all = board.lines();
  const parts: string[] = [`portal ssid=${f.name ?? "unknown"}`, f.join ?? "join=not-reached"];
  if (f.page !== undefined) parts.push(`page=${f.page ?? "none"} redirect=${f.redirect ?? "none"}`);
  if (f.joinedCount !== undefined) parts.push(`client=joined x${f.joinedCount} client=left x${f.leftCount ?? 0}`);
  if (f.upAt !== undefined) {
    parts.push(alloc(noDump(all.slice(f.upAt))));
    if (f.diag) {
      const heaps = noDump(all.slice(f.heapAt ?? f.upAt, f.leftAt ?? all.length)).map(parseDiagHeap).filter((h) => h !== null);
      const low = (k: "internal" | "dma" | "largest"): string => (heaps.length ? String(Math.min(...heaps.map((h) => h[k]))) : "none");
      parts.push(`lowest internal=${low("internal")} dma=${low("dma")} largest=${low("largest")}`);
    } else parts.push("diag=off");
  }
  if (f.extra) parts.push(f.extra);
  return parts.join("; ");
}

export const portalJoin: HilTest = {
  name: "portal-join",
  async run(board) {
    const done = results.get(board);
    if (done?.get("portal-screen") !== "pass") return { status: "skip", message: "portal-screen did not pass" };
    if (!board.relay) return { status: "skip", message: "the run has no relay rig" };
    const start = board.lines().length;
    const facts: Facts = { from: start };
    let outcome: TestOutcome;
    try {
      outcome = await body(board, start, facts);
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e);
      if (e instanceof Secret) outcome = { status: "fail", message: `secret: ${text}` };
      else {
        const step: Step = e instanceof StepError || e instanceof StepFailed ? e.step : "boot";
        const lines = noDump(board.lines().slice(facts.from)).map(publishable).slice(-QUOTED_LINES);
        outcome = { status: "fail", message: `${step}: ${text}\n${summary(board, facts)}\nlines: ${redact(board, lines).join(" | ") || "none"}` };
      }
    }
    if (board.writeNetwork) {
      try {
        await board.writeNetwork();
      } catch (e) {
        const message = `the network configuration was not written back, the board is left unprovisioned: ${e instanceof Error ? e.message : String(e)}`;
        outcome = outcome.status === "fail" ? { ...outcome, message: `${outcome.message}\n${message}` } : { status: "fail", message };
      }
    }
    // Whatever a command's error or a driver line said, the rig's network name and passphrase are not published.
    if (outcome.status !== "skip") outcome = { ...outcome, message: redact(board, [outcome.message ?? ""])[0]! } as TestOutcome;
    done.set("portal-join", outcome.status);
    recordOutcome(board, "portal-join", outcome.status);
    return outcome;
  },
};

/** The lines a failure quotes, with the portal's password and the rig's passphrase and network name taken out of them. */
function redact(board: Board, lines: string[]): string[] {
  const rig = board.relay?.wifi;
  return lines.map((l) => {
    let out = l;
    for (const s of [...(rig && rig.psk !== "" ? [rig.psk] : []), ...(rig && rig.ssid !== "" ? [rig.ssid] : [])]) out = out.split(s).join("<withheld>");
    return out;
  });
}

async function body(board: Board, start: number, facts: Facts): Promise<TestOutcome> {
  const rig = board.relay!;
  const { timeouts_s, expected } = board.config;
  const run = board.commands ?? realRun;
  const deps: Deps = { run, iface: expected.provisioning.portal_if, seconds: timeouts_s.portal, now: () => board.now(), ...(board.wait ? { sleep: board.wait } : {}) };
  const left: string[] = [];
  // (a) What an interrupted run left behind, of the harness's own names.
  const leftovers = await removeLeftovers(deps);
  left.push(...leftovers.left);
  // (b) The boot into the portal and its QR code.
  const reached = await reachPortal(board, start, false);
  const { name, password, upAt, heapAt, diag } = reached;
  Object.assign(facts, { name, upAt, heapAt, diag, from: upAt });
  // (c) The join is required.
  const why = await notTried(run, deps.iface, rig.host);
  if (why !== null) {
    facts.join = `join=not-tried reason=${why}`;
    throw new StepError("not-tried", `the join is required and was not tried: ${why}`);
  }
  await board.drain();
  const joinFrom = board.lines().length;
  const held = await joinPortalHeld(deps, name, password);
  left.push(...held.left);
  if (held.kind === "failed") {
    const probed = rig.wifi === undefined ? { outcome: { kind: "unlisted" } as ProbeOutcome, left: [] } : await probeAdapter(deps, rig.wifi);
    left.push(...probed.left);
    const probe = probed.outcome;
    await board.drain();
    const after = await lineIndex(board, STATUS_PATTERN, board.lines().length, board.now() + timeouts_s.status * 1000);
    await board.drain();
    const side = noDump(board.lines().slice(joinFrom, after < 0 ? undefined : after));
    const clients = side.map(parseDiagClient).filter((c) => c !== null);
    const joinedCount = clients.filter((c) => c.client === "joined").length;
    const driver = side.filter((l) => /^[WE] \(\d+\) wifi:/.test(l));
    const c = causeOf(held, probe, { diag, clientJoined: joinedCount, driverLines: driver.length });
    const adapter = probe.kind === "joined" ? `adapter=joined chan=${probe.chan}` : probe.kind === "failed" ? `adapter=failed (${probe.text})` : "adapter=unlisted";
    Object.assign(facts, {
      join: `join=failed step=${held.step} (${held.text}; seen ${held.seen || "none"}; kernel: ${held.kernel.join(" | ") || "no lines"})`,
      joinedCount, leftCount: clients.length - joinedCount,
      extra: `${adapter}; driver lines ${driver.length}; cause=${c.cause}${c.cause === "board" ? ` reason=${c.boardReason}` : ""}: ${c.reason}`,
    });
    throw new StepError(held.step, `the join failed${left.length ? `; the harness could not remove: ${left.join(", ")}` : ""}`);
  }
  facts.join = "join=ok";
  // (d) The two requests, then leaving without submitting the form.
  let failure: StepError | null = null;
  let leftAt = board.lines().length;
  try {
    const address = await portalAddress(deps);
    if (address === null) throw new StepError("address", "the portal interface holds no IPv4 address in 192.168.4.0/24, so no request was made");
    const out = await (board.requests ?? portalRequests)({ localAddress: address, seconds: timeouts_s.portal });
    facts.page = out.page.status;
    facts.redirect = out.redirect.status;
    if (out.page.failed.length > 0) throw new StepError("page", `GET / failed: ${out.page.failed.join(", ")}`);
    if (out.redirect.failed.length > 0) throw new StepError("redirect", `GET /generate_204 failed: ${out.redirect.failed.join(", ")}`);
  } catch (e) {
    failure = e instanceof StepError ? e : new StepError("page", e instanceof Error ? e.message : String(e));
  } finally {
    await board.drain();
    leftAt = board.lines().length;
    left.push(...(await held.leave()));
  }
  facts.leftAt = leftAt;
  // The first status line after leaving carries the heap line and the stations' departure.
  await lineIndex(board, STATUS_PATTERN, leftAt, board.now() + timeouts_s.status * 1000);
  await board.drain();
  const lines = noDump(board.lines().slice(joinFrom));
  const clients = lines.map(parseDiagClient).filter((c) => c !== null);
  facts.joinedCount = clients.filter((c) => c.client === "joined").length;
  facts.leftCount = clients.length - facts.joinedCount;
  if (failure) throw failure;
  // (e) The board's side, with the diagnostics.
  if (diag) {
    const beforeLeave = noDump(board.lines().slice(joinFrom, leftAt)).map(parseDiagClient).filter((c) => c !== null);
    if (!beforeLeave.some((c) => c.client === "joined")) throw new StepError("client", "no client=joined line was printed after the join began");
    const window = noDump(board.lines().slice(heapAt, leftAt));
    const floor = expected.provisioning.portal_largest_min;
    const low = window.map(parseDiagHeap).filter((h) => h !== null).filter((h) => h.largest < floor);
    if (low.length > 0) throw new StepError("memory", `${low.length} heap line(s) have largest under ${floor} (lowest ${Math.min(...low.map((h) => h.largest))})`);
    const firstStatus = window.findIndex((l) => STATUS_PATTERN.test(l));
    const opening = firstStatus < 0 ? window : window.slice(0, firstStatus);
    if (opening.some((l) => DIAG_ALLOC_PATTERN.test(l))) throw new StepError("memory", "an alloc line was printed between the window's opening and the first status line after it");
  }
  // (f) No secret in the lines of the test.
  checkSecrets(board, start, password);
  // (g) What the harness created is removed.
  if (left.length > 0) throw new StepError("cleanup", `the harness could not remove what it created: ${left.join(", ")}`);
  return { status: "pass", message: summary(board, facts) };
}

export const portalJoinTests: HilTest[] = [portalJoin];
