import { outageBackoffS, transientCause } from "../chain/transient.ts";
import type { Notifier } from "../notify/types.ts";
import type { TelegramChannel } from "../telegram/channel.ts";
import { isSpaceFailure, MIN_FREE_BYTES, MIN_FREE_INODES, statfsFreeSpace, underWriteFloor, type FreeSpace } from "../runner/host-space.ts";
import { HOST_NOTICE_MS, PROBE_TIMEOUT_MS, type HostMonitor } from "./host.ts";

/** Spec 114 AC-6: what a start that waited reports once it can write. */
export interface StartWaited { since: string; waited_ms: number; free_bytes: number; free_inodes: number | null }

export interface StartGateDeps {
  /** The state root. */
  root: string;
  freeSpace?: (path: string) => Promise<FreeSpace>;
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  stderr?: (line: string) => void;
  /** Sends one message to the maintainer; absent when Telegram is off. Its error must not carry the bot token. */
  send?: (text: string) => Promise<void>;
  signal?: AbortSignal;
}

const mib = (b: number): number => Math.floor(b / 2 ** 20);
const defaultSleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    const aborted = () => Object.assign(new Error("aborted"), { name: "AbortError" });
    if (signal?.aborted) return reject(aborted());
    const stop = () => { clearTimeout(t); reject(aborted()); };
    const t = setTimeout(() => { signal?.removeEventListener("abort", stop); resolve(); }, ms);
    signal?.addEventListener("abort", stop, { once: true });
  });

/**
 * Spec 114 AC-6: a scheduler started on a full state volume waits before its first write instead of dying, tells the
 * maintainer once (again at each re-read until a send succeeds), and returns when the volume is above the launch
 * floors. A read that fails counts as room: the gate never blocks a start on its own failure. Null when it did not wait.
 */
export async function waitForStateSpace(deps: StartGateDeps): Promise<StartWaited | null> {
  const read = deps.freeSpace ?? statfsFreeSpace;
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? defaultSleep;
  const stderr = deps.stderr ?? ((l: string) => { process.stderr.write(l + "\n"); });
  let first: FreeSpace;
  try {
    first = await read(deps.root);
  } catch {
    return null;
  }
  if (!underWriteFloor(first)) return null;
  const t0 = now();
  const since = new Date(t0).toISOString();
  const numbers = `${deps.root} has ${mib(first.bytes)} MiB free and ${first.inodes ?? "unknown"} free inodes`;
  stderr(`panelator-scheduler: state volume full, waiting to start: ${numbers}`);
  const text = `The scheduler cannot start: the state volume is full (${numbers}). It starts by itself when there is room.`;
  let sent = false;
  const trySend = async (): Promise<void> => {
    if (sent || !deps.send) return;
    try {
      await deps.send(text);
      sent = true;
    } catch (e) {
      stderr(`panelator-scheduler: state volume notice not sent: ${e instanceof Error ? e.message : "send failed"}`);
    }
  };
  await trySend();
  for (let n = 1; ; n++) {
    await sleep(outageBackoffS(n) * 1000, deps.signal);
    let f: FreeSpace;
    try {
      f = await read(deps.root);
    } catch {
      break;
    }
    if (f.bytes >= MIN_FREE_BYTES && (f.inodes === null || f.inodes >= MIN_FREE_INODES)) break;
    await trySend();
  }
  return { since, waited_ms: now() - t0, free_bytes: first.bytes, free_inodes: first.inodes };
}

/** AC-7: the exit a start failure earns: 75 and its one stderr line for a space failure, else null (the failure ends as it does today). */
export function startFailureExit(e: unknown): { code: 75; line: string } | null {
  if (!isSpaceFailure(e)) return null;
  return { code: 75, line: `panelator-scheduler: state volume full during start: ${e instanceof Error ? e.message : String(e)}` };
}

/** AC-7: the running service's `unhandledRejection` handler: a space failure is logged and the process goes on; any other reason is rethrown, which ends the process as today. */
export function unhandledRejectionHandler(log: (rec: Record<string, unknown>) => void): (reason: unknown) => void {
  return (reason) => {
    if (!isSpaceFailure(reason)) throw reason;
    log({ kind: "error", error: `unhandled: ${reason instanceof Error ? reason.message : String(reason)}` });
  };
}

/**
 * Spec 351 AC-3: the channel a waiting start sends through. A send Telegram does not answer in time fails, so the
 * notifier keeps the notice in its outbox and the wait goes on. The abandoned request may still arrive, and the
 * notice is then sent again.
 */
export function withSendDeadline<C extends Pick<TelegramChannel, "sendReply">>(channel: C, ms: number = PROBE_TIMEOUT_MS): C {
  return {
    ...channel,
    sendReply: (...args: Parameters<TelegramChannel["sendReply"]>) => new Promise<number>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("send timed out")), ms);
      void channel.sendReply(...args).then(resolve, reject).finally(() => clearTimeout(t));
    }),
  };
}

export type BootstrapOperation = "host-probe" | "token" | "bot-login";

export interface GithubGateDeps<T> {
  /** The monitor the running service goes on with; its probe is the host probe. */
  monitor: HostMonitor;
  /** `app.refreshTokenFile(paths)`. */
  token: () => Promise<T>;
  /** `app.botLogin()`. */
  botLogin: () => Promise<string>;
  notifier: Pick<Notifier, "flush">;
  /** The service log. */
  write: (rec: Record<string, unknown>) => void;
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  signal?: AbortSignal;
}

/** Spec 351 AC-5: a label that holds nothing of the failure's own text: a code, `HTTP <status>`, an abort's name or git's message. */
function safeCause(cause: string): string {
  return /^(?:[A-Z][A-Z0-9_]{1,40}|HTTP (?:\d{3}|5xx)|AbortError|TimeoutError)$/.test(cause) || transientCause(new Error(cause)) === cause ? cause : "host-error";
}

function httpStatus(error: unknown): string | null {
  let e = error;
  for (let depth = 0; depth <= 5 && typeof e === "object" && e !== null; depth++) {
    const { status, cause } = e as { status?: unknown; cause?: unknown };
    if (typeof status === "number") return `HTTP ${status}`;
    e = cause;
  }
  return null;
}

/**
 * Spec 351: the two GitHub operations a service start needs. While the host cannot work the process waits here in the
 * host monitor's pause, raising its alarm, instead of dying; a failure the host probe does not confirm is thrown.
 * A stop through `signal` rejects with its reason and leaves the saved pause as it is.
 */
export async function waitForGithub<T>(deps: GithubGateDeps<T>): Promise<{ token: T; botLogin: string }> {
  const { monitor } = deps;
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? defaultSleep;
  const signal = deps.signal ?? new AbortController().signal;

  const cancellable = <R>(run: () => Promise<R>): Promise<R> => new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const stop = () => reject(signal.reason);
    signal.addEventListener("abort", stop, { once: true });
    void run().then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });

  // AC-3: a notice that cannot be delivered or saved never ends the wait.
  const attempt = async (what: string, run: () => Promise<unknown>): Promise<void> => {
    try {
      await cancellable(async () => run());
    } catch (e) {
      signal.throwIfAborted();
      deps.write({ kind: "error", error: `start ${what}: ${transientCause(e) ?? "failed"}` });
    }
  };

  /** AC-2, AC-3: returns once the monitor has resumed; wakes for the next probe or the notice's deadline. */
  const waitOut = async (operation: BootstrapOperation): Promise<void> => {
    const waiting = () => {
      const p = monitor.paused!;
      deps.write({ kind: "start-waiting", operation, since: p.since, cause: p.cause, probes: p.probes, next_probe_at: p.next_probe_at });
    };
    waiting();
    for (;;) {
      signal.throwIfAborted();
      await attempt("notify flush", async () => deps.notifier.flush?.());
      await attempt("host notice", () => monitor.noticeIfDue({ startup: true }));
      const p = monitor.paused!;
      let wake = Date.parse(p.next_probe_at);
      if (now() >= wake) {
        if (await cancellable(() => monitor.probeIfDue())) return;
        waiting();
        continue;
      }
      const deadline = Date.parse(p.since) + HOST_NOTICE_MS;
      if (!p.notified && deadline > now()) wake = Math.min(wake, deadline);
      await cancellable(() => sleep(wake - now(), signal));
    }
  };

  await monitor.load();
  let preflight = true;
  let operation: BootstrapOperation = "host-probe";
  for (;;) {
    signal.throwIfAborted();
    if (monitor.paused) {
      await waitOut(operation);
      // AC-4: a recovered host goes straight to the bootstrap.
      preflight = false;
    }
    if (preflight) {
      const host = await cancellable(() => monitor.probe());
      if (host !== null) {
        await monitor.pauseFor(safeCause(host), `startup host probe: ${safeCause(host)}`);
        continue;
      }
      preflight = false;
    }
    let running: "token" | "bot-login" = "token";
    try {
      const token = await cancellable(deps.token);
      running = "bot-login";
      return { token, botLogin: await cancellable(deps.botLogin) };
    } catch (e) {
      signal.throwIfAborted();
      // Spec 114 AC-7: a full volume keeps its own exit.
      if (isSpaceFailure(e)) throw e;
      const cause = transientCause(e);
      if (cause !== null) {
        const host = await cancellable(() => monitor.probe());
        if (host !== null) {
          operation = running;
          await monitor.pauseFor(safeCause(host), `startup ${running}: ${cause}`);
          continue;
        }
      }
      deps.write({ kind: "start-failed", operation: running, cause: cause ?? httpStatus(e) ?? "bootstrap-error" });
      throw e;
    }
  }
}
