import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { checkHostSpace, isSpaceFailure, type FreeSpace } from "../runner/host-space.ts";
import { DISK_FULL, HARNESS_AUTH, failureCause, outageBackoffS, transientCause } from "../chain/transient.ts";
import { validate } from "../schema/validate.ts";
import { appendFindings } from "../state/findings.ts";
import type { StatePaths } from "../state/paths.ts";
import type { Notifier } from "../notify/types.ts";

/**
 * Spec 100: the host monitor. A host that cannot work (no network, a full disk) pauses the scheduler, which probes for the
 * cause to clear and resumes by itself; no issue's bounds are touched. The downtime log records every interval the
 * scheduler was not running or was paused, so the windows that judge (liveness, verify pending, an outage's age) count
 * running time only.
 */

/** AC-1: the hosts whose reachability says the host can work. Any HTTP response is reached. */
export const PROBE_HOSTS = ["github.com", "api.github.com"] as const;
export const PROBE_TIMEOUT_MS = 10_000;
/** AC-5: a pause this old (wall clock) tells the maintainer, once. */
export const HOST_NOTICE_MS = 2 * 3600_000;
/** AC-6: downtime entries older than this are dropped. */
export const DOWNTIME_KEEP_MS = 90 * 24 * 3600_000;

export type DowntimeReason = "host" | "sleep" | "stopped" | "restart";
export interface Downtime { from: string; to: string; reason: DowntimeReason }
export interface Paused { since: string; cause: string; probes: number; next_probe_at: string; notified: boolean }
/**
 * Spec 104, spec 345 AC-7: `restart_pending_since` is when this process's pending self-restart first restricted what may
 * start (the serving drain or the full drain, not the batching before them), so the next process records the interval from
 * then as `restart` downtime.
 */
export interface HostState {
  paused: Paused | null;
  last_seen_at: string | null;
  downtime: Downtime[];
  restart_pending_since?: string;
  /** Spec 162 AC-1, AC-2: when the latest service process started, and how the latest one that stopped did. */
  started_at?: string;
  last_stop?: { at: string; reason: string };
}

const emptyState = (): HostState => ({ paused: null, last_seen_at: null, downtime: [] });

export interface ProbeDeps {
  paths: StatePaths;
  fetch?: typeof fetch;
  freeSpace?: (path: string) => Promise<FreeSpace>;
  log?: (rec: Record<string, unknown>) => void;
  /** Spec 351 AC-2: cancels the requests of a start that is stopped. */
  signal?: AbortSignal;
}

/** AC-1: null when the host can work, else the cause label. */
export async function probeHost(deps: ProbeDeps): Promise<string | null> {
  try {
    await checkHostSpace(deps.paths, null, { freeSpace: deps.freeSpace, log: deps.log ?? (() => {}) });
  } catch (e) {
    return (e as { code?: string }).code === DISK_FULL ? DISK_FULL : failureCause(String((e as Error).message), null);
  }
  const doFetch = deps.fetch ?? globalThis.fetch;
  for (const host of PROBE_HOSTS) {
    try {
      const timeout = AbortSignal.timeout(PROBE_TIMEOUT_MS);
      await doFetch(`https://${host}/`, { method: "HEAD", redirect: "manual", signal: deps.signal ? AbortSignal.any([deps.signal, timeout]) : timeout });
    } catch (e) {
      const code = (e as { code?: unknown }).code;
      return transientCause(e) ?? (typeof code === "string" ? code : failureCause(String((e as Error)?.message ?? e), null));
    }
  }
  return null;
}

export async function readHostState(paths: StatePaths): Promise<HostState> {
  let raw: string;
  try {
    raw = await readFile(paths.host, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return emptyState();
    throw e;
  }
  const data: unknown = JSON.parse(raw);
  const v = validate("host", data);
  if (!v.ok) throw new Error(`invalid host state: ${v.errors.join("; ")}`);
  return data as HostState;
}

export async function writeHostState(paths: StatePaths, state: HostState): Promise<void> {
  const v = validate("host", state);
  if (!v.ok) throw new Error(`invalid host state: ${v.errors.join("; ")}`);
  await mkdir(dirname(paths.host), { recursive: true });
  const tmp = `${paths.host}.tmp`;
  await writeFile(tmp, JSON.stringify(state, null, 2));
  await rename(tmp, paths.host);
}

export interface PreviousEnd { previous: string; previous_at?: string; error?: string }

function previousEnd({ started_at, last_stop, last_seen_at }: HostState): PreviousEnd {
  if (!started_at) return { previous: "none" };
  if (last_stop && Date.parse(last_stop.at) >= Date.parse(started_at)) return { previous: last_stop.reason, previous_at: last_stop.at };
  return { previous: "unclean", ...(last_seen_at ? { previous_at: last_seen_at } : {}) };
}

/** Spec 162 AC-1: says how the previous service process ended and saves this one's start. */
export async function recordStart(paths: StatePaths, now: Date): Promise<PreviousEnd> {
  let state: HostState;
  try {
    state = await readHostState(paths);
  } catch (e) {
    return { previous: "unknown", error: (e as Error).message };
  }
  await writeHostState(paths, { ...state, started_at: now.toISOString() });
  return previousEnd(state);
}

/**
 * Spec 162 AC-1: the `started` record of the service log; no failure here stops the start. Spec 351 AC-4: the service
 * passes the monitor it goes on with, so that its cached state holds the start and nothing it has not saved is lost.
 */
export async function logStart(paths: StatePaths, now: Date, write: (rec: Record<string, unknown>) => void, monitor?: HostMonitor): Promise<void> {
  const end = await (monitor ? monitor.recordStart(now) : recordStart(paths, now)).catch((e): PreviousEnd => ({ previous: "unknown", error: (e as Error).message }));
  write({ kind: "started", ...end });
}

function withDowntime(state: HostState, interval: Downtime, now: number): HostState {
  const kept = state.downtime.filter((d) => now - Date.parse(d.to) <= DOWNTIME_KEEP_MS);
  return { ...state, downtime: [...kept, interval] };
}

/** Spec 351 AC-6: the positive-length parts of [from, to] that no interval of `covered` holds. */
function uncovered(from: string, to: string, covered: readonly { from: string; to: string }[]): { from: string; to: string; ms: number }[] {
  const hi = Date.parse(to);
  const parts: { from: string; to: string; ms: number }[] = [];
  let at = Date.parse(from);
  let atText = from;
  const add = (end: number, endText: string) => { if (end > at) parts.push({ from: atText, to: endText, ms: end - at }); };
  for (const c of [...covered].sort((x, y) => Date.parse(x.from) - Date.parse(y.from))) {
    const a = Date.parse(c.from);
    const b = Date.parse(c.to);
    if (!(b > a) || b <= at || a >= hi) continue;
    add(a, c.from);
    at = b;
    atText = c.to;
  }
  add(hi, to);
  return parts;
}

/** AC-6: appends an interval to the downtime log, dropping entries older than DOWNTIME_KEEP_MS. */
export async function recordDowntime(paths: StatePaths, interval: Downtime, now: number = Date.parse(interval.to)): Promise<void> {
  await writeHostState(paths, withDowntime(await readHostState(paths), interval, now));
}

/** AC-6: the length of the union of the intervals clipped to [from, to]; overlapping entries count once. */
export function downtimeBetween(log: readonly Downtime[], from: string | number, to: string | number): number {
  const lo = typeof from === "number" ? from : Date.parse(from);
  const hi = typeof to === "number" ? to : Date.parse(to);
  if (!(hi > lo)) return 0;
  const clipped = log
    .map((d) => [Math.max(lo, Date.parse(d.from)), Math.min(hi, Date.parse(d.to))] as const)
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0]);
  let total = 0;
  let end = -Infinity;
  for (const [a, b] of clipped) {
    if (b <= end) continue;
    total += b - Math.max(a, end);
    end = b;
  }
  return total;
}

export interface HostMonitorDeps {
  paths: StatePaths;
  now: () => Date;
  /** The service log. */
  write: (rec: Record<string, unknown>) => void;
  notifier: Notifier;
  emitEvent?: (event: string, payload: unknown, exclude?: string) => Promise<void>;
  /** The host probe: null when the host can work, else the cause. */
  probe: () => Promise<string | null>;
  /** Spec 118 AC-4: the harness probe, run only for the cause HARNESS_AUTH; absent means passing. */
  probeHarness?: () => Promise<string | null>;
  /** Spec 118 AC-5: the catalogue's steps for renewing the harness's login, when the catalogue is loaded. */
  renewSteps?: () => string[] | undefined;
}

const LOGIN_STEP = "Run `claude auth login` on the laptop as the user the scheduler runs as";

type NoticePart = "notify" | "log" | "finding" | "alarm" | "save";
/** Spec 114 AC-4: what the notice of one pause has done, in memory, and the values its texts are built from. */
interface NoticeState { startup: boolean; since: string; due: Date; done: Set<NoticePart>; cause: string; probes: number; lastError: string; steps: string[] }

export class HostMonitor {
  #d: HostMonitorDeps;
  #s: HostState | null = null;
  #tick = 0;
  #memo: { tick: number; cause: string | null } | null = null;
  /** Spec 118 AC-3: the tick's one harness probe, shared by callers that arrive while it runs. */
  #harnessMemo: { tick: number; result: Promise<string | null> } | null = null;
  #lastError = "unknown";
  #first = true;
  #queue: Promise<unknown> = Promise.resolve();
  #saveFailed = false;
  #notice: NoticeState | null = null;
  /** Why the state file could not be read, and whether this monitor has written it since. */
  #unreadable: string | null = null;
  #wrote = false;

  /** Spec 505 AC-1: the loop's judgement check, registered while `run()` runs. */
  #wakeCheck: (() => Promise<number>) | null = null;

  /** Spec 505 AC-1: the loop registers its judgement check (null when its loop ends). */
  useWakeCheck(check: (() => Promise<number>) | null): void {
    this.#wakeCheck = check;
  }

  /** Spec 505 AC-1: runs the judgement check and returns its wall reading; null when no loop runs. */
  async wakeCheck(): Promise<number | null> {
    const check = this.#wakeCheck;
    return check ? check() : null;
  }

  /** Spec 503 AC-2: told the cause of each pause the monitor begins, after its `host-paused` line. */
  #pausedListeners: ((cause: string) => void)[] = [];

  constructor(deps: HostMonitorDeps) {
    this.#d = deps;
  }

  /** Spec 503 AC-2: registers a listener for the pauses this monitor begins; one that throws is logged and the pause stands. */
  onPaused(listener: (cause: string) => void): void {
    this.#pausedListeners.push(listener);
  }

  async #state(): Promise<HostState> {
    return (this.#s ??= await readHostState(this.#d.paths).catch((e) => {
      this.#unreadable = (e as Error).message;
      this.#d.write({ kind: "error", error: `host state: ${(e as Error).message}` });
      return emptyState();
    }));
  }

  /**
   * The state to change and save at once: read after the await, so that a change saved in the meantime is kept
   * (a restart mark set between two stages lands while a tick is saving).
   */
  async #current(): Promise<HostState> {
    const loaded = await this.#state();
    return this.#s ?? loaded;
  }

  /**
   * The in-memory state is what the process acts on (spec 114 AC-3): a save that fails for lack of space completes, is
   * logged once per run of failures, and the next save writes the whole current state.
   */
  async #save(next: HostState): Promise<void> {
    try {
      await this.#write(next);
      this.#saveFailed = false;
    } catch (e) {
      if (!isSpaceFailure(e)) throw e;
      if (!this.#saveFailed) this.#d.write({ kind: "error", error: `host state: ${(e as Error).message}` });
      this.#saveFailed = true;
    }
  }

  /** Takes `next` as the state and writes it after the saves already queued. */
  #write(next: HostState): Promise<void> {
    this.#s = next;
    this.#wrote = true;
    const p = this.#queue.then(() => writeHostState(this.#d.paths, next));
    this.#queue = p.catch(() => {});
    return p;
  }

  /** Loads the state; called by the loop at the start of each tick, so the synchronous readers below see the log. */
  async beginTick(): Promise<void> {
    await this.#state();
    this.#tick++;
  }

  /** Spec 351 AC-2: loads the state without starting a tick. */
  async load(): Promise<void> {
    await this.#state();
  }

  /** Spec 351 AC-1: a fresh probe, outside the tick's memo. */
  probe(): Promise<string | null> {
    return this.#d.probe();
  }

  /** Spec 162 AC-1 through this monitor's state (spec 351 AC-4): an unreadable file is not replaced just to say so. */
  async recordStart(now: Date): Promise<PreviousEnd> {
    const s = await this.#current();
    if (this.#unreadable !== null && !this.#wrote) return { previous: "unknown", error: this.#unreadable };
    const end: PreviousEnd = this.#unreadable === null ? previousEnd(s) : { previous: "unknown", error: this.#unreadable };
    await this.#save({ ...s, started_at: now.toISOString() });
    return end;
  }

  get paused(): Paused | null {
    return this.#s?.paused ?? null;
  }

  /** AC-2: the probe runs at most once per tick; true when the host cannot work (the scheduler is, or now becomes, paused). */
  async onTransient(cause: string, error: string): Promise<boolean> {
    const s = await this.#state();
    if (s.paused) return true;
    let result: string | null;
    if (this.#memo && this.#memo.tick === this.#tick) result = this.#memo.cause;
    else {
      result = await this.#d.probe();
      this.#memo = { tick: this.#tick, cause: result };
    }
    if (result === null) {
      // Spec 118 AC-3: a host that is reachable may still not authenticate; only that label asks the harness.
      if (cause !== HARNESS_AUTH) return false;
      if (this.#harnessMemo?.tick !== this.#tick) this.#harnessMemo = { tick: this.#tick, result: this.#probeHarness() };
      if ((await this.#harnessMemo.result) !== HARNESS_AUTH) return false;
      result = HARNESS_AUTH;
    }
    // A pause begun by a concurrent caller while a probe ran keeps its own record. Read without an await between the
    // check and the begin, so two callers sharing one probe record one pause.
    if (this.#s!.paused) return true;
    // The cause recorded is the probe's: what the host cannot do, not the label of the one failure that asked.
    await this.#begin(this.#s!, result, error);
    return true;
  }

  #probeHarness(): Promise<string | null> {
    return this.#d.probeHarness?.() ?? Promise.resolve(null);
  }

  /** Spec 114 AC-2: pauses without a probe, for a cause the caller has measured (a state volume under the write floor). */
  async pauseFor(cause: string, error: string): Promise<void> {
    const s = await this.#state();
    if (s.paused) return;
    await this.#begin(s, cause, error);
  }

  async #begin(cur: HostState, cause: string, error: string): Promise<void> {
    const now = this.#d.now();
    this.#lastError = error;
    this.#notice = null;
    await this.#save({ ...cur, paused: { since: now.toISOString(), cause, probes: 1, next_probe_at: new Date(now.getTime() + outageBackoffS(1) * 1000).toISOString(), notified: false } });
    this.#d.write({ kind: "host-paused", cause, error });
    for (const listener of this.#pausedListeners) {
      try {
        listener(cause);
      } catch (e) {
        this.#d.write({ kind: "error", error: `host pause listener: ${e instanceof Error ? e.message : String(e)}` });
      }
    }
  }

  /** AC-4: re-probes a paused host when due. True when it resumed on this call. */
  async probeIfDue(): Promise<boolean> {
    const s = await this.#state();
    const p = s.paused;
    if (!p) return false;
    const now = this.#d.now();
    if (now.getTime() < Date.parse(p.next_probe_at)) return false;
    let result = await this.#d.probe();
    // Spec 118 AC-4: a pause for the login ends only when a run can authenticate again; the recorded cause stays.
    if (result === null && p.cause === HARNESS_AUTH) result = await this.#probeHarness();
    // The harness probe may take a minute: what was written meanwhile (a sleep's downtime) is kept.
    const s2 = this.#s!;
    if (result !== null) {
      const probes = p.probes + 1;
      await this.#save({ ...s2, paused: { ...p, probes, next_probe_at: new Date(now.getTime() + outageBackoffS(probes) * 1000).toISOString() } });
      return false;
    }
    const interval: Downtime = { from: p.since, to: now.toISOString(), reason: "host" };
    await this.#save({ ...withDowntime(s2, interval, now.getTime()), paused: null });
    this.#memo = { tick: this.#tick, cause: null };
    this.#harnessMemo = { tick: this.#tick, result: Promise.resolve(null) };
    this.#d.write({ kind: "host-resumed", since: p.since, cause: p.cause, probes: p.probes, paused_ms: now.getTime() - Date.parse(p.since) });
    // Spec 114 AC-4: the last attempt at the parts of the notice that are still outstanding.
    await this.#finishNotice(p.since);
    // Spec 102 AC-6: the condition cleared, so the next pause notifies at once; a queued notice stays and is sent marked cleared.
    try {
      await this.#d.notifier.clear?.({ issue: 0, gate: "infra", label: "host" });
    } catch (e) {
      this.#d.write({ kind: "error", error: `notify clear: ${(e as Error).message}` });
    }
    return true;
  }

  /**
   * AC-5 as amended by spec 114 AC-4: the one notice of a long pause. In order: the notification, the log line, the
   * finding, the `infra_alarm`, the save of `notified`. Each part is tried again on each paused tick after a space
   * failure until it succeeds; a part that fails otherwise is logged and not retried.
   */
  async noticeIfDue(opts: { startup?: boolean } = {}): Promise<void> {
    const s = await this.#state();
    const p = s.paused;
    if (!p) return;
    const now = this.#d.now();
    let st = this.#notice?.since === p.since ? this.#notice : null;
    if (!st) {
      if (p.notified) return;
      const ms = now.getTime() - Date.parse(p.since);
      if (!(ms >= HOST_NOTICE_MS || p.cause === DISK_FULL || p.cause === HARNESS_AUTH)) return;
      st = this.#notice = { startup: opts.startup === true, since: p.since, due: now, done: new Set(), cause: p.cause, probes: p.probes, lastError: this.#lastError, steps: this.#d.renewSteps?.() ?? [] };
    }
    await this.#runNotice(st, now, false);
  }

  async #runNotice(st: NoticeState, now: Date, resuming: boolean): Promise<void> {
    const ms = now.getTime() - Date.parse(st.since);
    const minutes = Math.floor(ms / 60_000);
    const age = minutes >= 120 ? `${Math.floor(minutes / 60)} h` : `${minutes} min`;
    // Spec 118 AC-5: an ended login says what the maintainer does about it.
    const steps = st.steps.length ? st.steps : [LOGIN_STEP];
    // Spec 351 AC-3: the same notice from a process that has not started says that its startup resumes.
    const [state, subject, resumes] = st.startup ? ["cannot start", "Startup", "resumes automatically"] : ["is paused", "The scheduler", "resumes by itself"];
    const text = st.cause === HARNESS_AUTH
      ? `The scheduler ${state}: the Claude harness's login on the laptop has ended. The run reported: ${st.lastError.split("\n")[0]}\n${steps.map((x, i) => `${i + 1}. ${x}`).join("\n")}\n${subject} ${resumes} at its next probe after the sign-in, at most 30 minutes later. Nothing is counted against any issue meanwhile.`
      : `The scheduler ${state}: the host cannot work (${st.cause}). It has been paused for ${age} (since ${st.since}) and ${st.startup ? "startup " : ""}${resumes} when the host probe passes. Nothing is counted against any issue meanwhile.`;
    const alarmKind = st.cause === DISK_FULL ? "disk_full" : st.cause === HARNESS_AUTH ? "harness_auth" : "host_outage";
    const parts: [NoticePart, () => Promise<void>][] = [
      ["notify", async () => { await this.#d.notifier.notify({ issue: 0, gate: "infra", label: "host", text }); }],
      ["log", async () => { this.#d.write({ kind: "host-paused-notice", since: st.since, cause: st.cause, probes: st.probes }); }],
      ["finding", async () => {
        await appendFindings(this.#d.paths, { issue: 0, stage: "scheduler", run_id: "host-probe", timestamp: st.due.toISOString() }, [{
          what: `host outage pauses the scheduler: ${st.cause}`, where: "scheduler host",
          evidence: `paused since ${st.since}; ${st.probes} probe${st.probes === 1 ? "" : "s"}; last error: ${st.lastError}`,
          noticed_how: "scheduler host probe", stops_pipeline: true,
        }]);
      }],
      ["alarm", async () => { await this.#d.emitEvent?.("infra_alarm", { kind: alarmKind, since: st.since, probes: st.probes, cause: st.cause }); }],
      ["save", async () => {
        const cur = await this.#state();
        if (!resuming && cur.paused?.since === st.since && !cur.paused.notified) await this.#save({ ...cur, paused: { ...cur.paused, notified: true } });
      }],
    ];
    for (const [name, run] of parts) {
      if (st.done.has(name)) continue;
      if (name === "save" && !st.done.has("notify")) continue;
      try {
        await run();
        st.done.add(name);
      } catch (e) {
        if (isSpaceFailure(e)) {
          if (resuming) this.#d.write({ kind: "error", error: `host notice ${name}: ${(e as Error).message}` });
          continue;
        }
        this.#d.write({ kind: "error", error: `host notice ${name}: ${(e as Error).message}` });
        st.done.add(name);
      }
    }
  }

  /** The tick that resumes makes the last attempt at what is outstanding; what still fails is logged and dropped. */
  async #finishNotice(since: string): Promise<void> {
    const st = this.#notice;
    this.#notice = null;
    if (!st || st.since !== since || st.done.size >= 5) return;
    await this.#runNotice(st, this.#d.now(), true);
  }

  /** AC-6: a sleep the loop detected. */
  async recordSleep(sleptMs: number): Promise<void> {
    const s = await this.#current();
    const now = this.#d.now();
    await this.#save(withDowntime(s, { from: new Date(now.getTime() - sleptMs).toISOString(), to: now.toISOString(), reason: "sleep" }, now.getTime()));
  }

  /** Spec 104 AC-1: the moment a self-restart first restricted admissions, kept for the next process; a later call keeps the first. */
  async markRestartPending(): Promise<void> {
    const s = await this.#current();
    if (s.restart_pending_since) return;
    await this.#save({ ...s, restart_pending_since: this.#d.now().toISOString() });
  }

  /**
   * AC-6: on the first tick of a process, a gap since the last tick of the previous one is downtime. Spec 104 AC-2: so is
   * the time the previous process spent with a restart pending, during which it resumed no claim.
   */
  async startupGap(pollIntervalS: number): Promise<void> {
    if (!this.#first) return;
    this.#first = false;
    let s = await this.#state();
    const now = this.#d.now();
    const to = now.toISOString();
    // Spec 351 AC-6: time measured as a host pause, ended or open, is not also the restart's or the stop's.
    const hostTime = [...s.downtime.filter((d) => d.reason === "host"), ...(s.paused ? [{ from: s.paused.since, to }] : [])];
    const append = async (base: HostState, from: string, reason: "restart" | "stopped"): Promise<HostState> => {
      const parts = uncovered(from, to, hostTime);
      const next = parts.reduce((acc, p) => withDowntime(acc, { from: p.from, to: p.to, reason }, now.getTime()), base);
      await this.#save(next);
      for (const p of parts) this.#d.write({ kind: "downtime", from: p.from, to: p.to, ms: p.ms, reason });
      return next;
    };
    if (s.restart_pending_since) {
      const { restart_pending_since: from, ...rest } = s;
      s = await append(rest, from, "restart");
    }
    if (!s.last_seen_at) return;
    if (now.getTime() - Date.parse(s.last_seen_at) <= 2 * pollIntervalS * 1000) return;
    await append(s, s.last_seen_at, "stopped");
  }

  /** Spec 162 AC-2: how this process stopped, for the next one. Every failure is thrown: the caller reports it. */
  async recordStop(reason: string): Promise<void> {
    const s = await this.#state();
    await this.#write({ ...s, last_stop: { at: this.#d.now().toISOString(), reason } });
  }

  /** AC-6: written at the end of every tick. */
  async markSeen(): Promise<void> {
    const s = await this.#current();
    await this.#save({ ...s, last_seen_at: this.#d.now().toISOString() });
  }

  /** The downtime inside [from, to], synchronous over the log loaded at the start of the tick. */
  downtimeMs(from: string | number, to: string | number): number {
    return downtimeBetween(this.#s?.downtime ?? [], from, to);
  }

  /** The tick line's `host` field while paused. */
  summary(): { paused_since: string; cause: string; probes: number; next_probe_at: string } | null {
    const p = this.paused;
    return p ? { paused_since: p.since, cause: p.cause, probes: p.probes, next_probe_at: p.next_probe_at } : null;
  }
}
