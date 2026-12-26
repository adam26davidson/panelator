import { existsSync, type Stats } from "node:fs";
import { lstat, readdir, realpath, rename, stat, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { ActionLog } from "../actions/log.ts";
import { applyAction, flushHeldActions, loadActionLevels, type ActionContext } from "../actions/index.ts";
import type { GitHubClient } from "../github/client.ts";
import type { Notifier } from "../notify/types.ts";
import type { ParameterStore } from "../parameters/store.ts";
import { checkedPaths, isSpaceFailure, MIN_FREE_BYTES, MIN_FREE_INODES, statfsFreeSpace, type FreeSpace } from "../runner/host-space.ts";
import { listWorktrees } from "../runner/worktree.ts";
import { readAgentState } from "../standing/state.ts";
import { readClaim } from "../state/claims.ts";
import { appendFindings } from "../state/findings.ts";
import { readJsonFile, StateFileError } from "../state/json-file.ts";
import type { StatePaths } from "../state/paths.ts";
import type { BuildSpace } from "../runner/build-space.ts";
import { CONSUMERS as CONSUMER_ORDER, type ConsumerReading, type OutsideReader } from "./outside.ts";
import { SWEEP_FREE_BYTES, SWEEP_FREE_INODES } from "../runner/disk-floors.ts";

export { SWEEP_FREE_BYTES, SWEEP_FREE_INODES };

export const STALE_MS = 2 * 3600_000;
export const URGENT_STALE_MS = 15 * 60_000;
export const SWEEP_INTERVAL_MS = 3600_000;

/** Spec 503 AC-1: the space watch reads the checked volumes this often, and a sweep step that started more recently suppresses it. */
export const SPACE_WATCH_MS = 60_000;
export const HOLDER_WALK_MAX = 500_000;
/** Spec 323 AC-1: the walk also stops this long after it began, so a slow disk does not hold up an alarm. */
export const HOLDER_WALK_MS = 45_000;
/** `lstat`s the walk runs at once. */
const WALK_BATCH = 64;
/** Spec 323 AC-2 and AC-3: how many holders, largest parts and largest files are kept. */
const TOP = 5;
/** The `PREFIX` of `test/helpers/test-tmpdir.ts`; a test asserts the two are equal. */
export const TEST_ROOT_PREFIX = "panelator-test-";

export type SweepAge = "stale" | "urgent";
export const AGE_MS: Record<SweepAge, number> = { stale: STALE_MS, urgent: URGENT_STALE_MS };

export interface Leftover {
  kind: "test-root" | "worktree" | "missing-worktree" | "build-output" | "temp-build-output";
  name: string;
  path: string;
}

export interface Holder {
  name: string;
  inodes: number;
  /** Space allocated to the entry and everything under it. */
  bytes: number;
  /** The walk was cut short or did not reach the entry: `inodes` and `bytes` are lower bounds. */
  cut?: true;
  mtime: string;
}

/** Spec 323 AC-3: whether a worktree is in use (`running`), kept on purpose, or neither. */
export type Held = "running" | "claim" | "paused" | "blocked" | "none";

/** A worktree, run directory or Cargo build output, its name relative to the state root. */
export interface LargeEntry {
  name: string;
  bytes: number;
  cut?: true;
  mtime: string;
  held?: Held;
}

export interface LargeFile {
  name: string;
  bytes: number;
  mtime: string;
}

/** Spec 323 AC-4: the volume as a whole, in bytes. */
export interface Usage {
  at: string;
  free_bytes: number;
  walked_bytes: number;
  used_bytes?: number;
  elsewhere_bytes?: number;
  cut?: true;
  /** Spec 519 AC-4: the fixed list of consumers outside the state directory, in its order. */
  outside?: ConsumerReading[];
  unattributed_bytes?: number;
  change?: { since: string; free_bytes: number; walked_bytes: number; elsewhere_bytes?: number; outside?: Record<string, number>; unattributed_bytes?: number };
}

export interface Measurement {
  holders: Holder[];
  /** The state root only, as `files`. */
  largest?: LargeEntry[];
  files?: LargeFile[];
  usage: Usage;
}

export interface VolumeReport {
  path: string;
  free_bytes: number;
  free_inodes: number | null;
  removed: number;
  freed_inodes: number;
  episode?: { since: string; alarmed: boolean };
  /** Spec 323 AC-5: when the volume's low spell started. */
  low_since?: string;
  holders: Holder[];
  largest?: LargeEntry[];
  files?: LargeFile[];
  usage?: Usage;
}

export interface DiskSweep {
  last_at: string;
  volumes: VolumeReport[];
}

export interface ListDeps {
  paths: StatePaths;
  repoDir: string;
  now: () => Date;
  /** Issues whose chain runs in this process. */
  activeIssues?: () => number[];
  /** The scheduler's user, given by tests; `process.getuid()` otherwise. */
  uid?: number;
}

/** The harness's temp directory, as spec 059 reads it. */
export function tempDir(paths: StatePaths): string {
  return checkedPaths(paths, null)[0];
}

/** Spec 059's checked paths for a run without a worktree: the temp directory and the state root. */
export const checkedVolumes = (paths: StatePaths): string[] => checkedPaths(paths, null);

const older = (mtimeMs: number, age: SweepAge, now: Date): boolean => now.getTime() - mtimeMs > AGE_MS[age];

async function entries(dir: string): Promise<string[]> {
  return readdir(dir).catch((e) => {
    if (["ENOENT", "ENOTDIR"].includes((e as NodeJS.ErrnoException).code ?? "")) return [];
    throw e;
  });
}

/**
 * The Cargo build output of a worktree: a `target` directory beside a `Cargo.toml`, at the worktree's root or one
 * level down (the repository's two Cargo workspaces, `.` and `backend/`), that Cargo marked with its `CACHEDIR.TAG`.
 */
export async function cargoTargets(worktree: string): Promise<string[]> {
  const out: string[] = [];
  const dirs = [worktree, ...(await entries(worktree)).filter((n) => n !== ".git" && n !== "node_modules").map((n) => join(worktree, n))];
  for (const dir of dirs) {
    const target = join(dir, "target");
    if (existsSync(join(dir, "Cargo.toml")) && (await lstat(target).catch(() => null))?.isDirectory() && existsSync(join(target, "CACHEDIR.TAG"))) out.push(target);
  }
  return out;
}

/** When Cargo last wrote to `target`: the newest `mtime` of it and the directories two levels under it (`debug/`, `debug/deps/`, `debug/.fingerprint/`, ...). */
export async function lastBuilt(target: string): Promise<number> {
  let newest = 0;
  let level = [target];
  for (let depth = 0; depth <= 2 && level.length; depth++) {
    const next: string[] = [];
    for (const dir of level) {
      const st = await lstat(dir).catch(() => null);
      if (!st?.isDirectory()) continue;
      newest = Math.max(newest, st.mtimeMs);
      if (depth < 2) next.push(...(await entries(dir)).map((n) => join(dir, n)));
    }
    level = next;
  }
  return newest;
}

/** The issues with a paused or a blocked record. By file name: a record that does not parse still protects its issue. */
async function recordedIssues(dir: string): Promise<Set<number>> {
  return new Set((await entries(dir)).flatMap((n) => /^(\d+)\.json$/.exec(n)?.[1] ?? []).map(Number));
}

/** Who holds the worktree `name`, the first that applies; null when it is neither an issue's nor a standing agent's. */
async function heldBy(name: string, paths: StatePaths, records: { active: Set<number>; paused: Set<number>; blocked: Set<number> }): Promise<Held | null> {
  const issue = /^issue-(\d+)$/.exec(name);
  if (issue) {
    const n = Number(issue[1]);
    if (records.active.has(n)) return "running";
    const claim = await readClaim(paths, n).catch(() => ({}) as { run_id?: string | null });
    // A claim with a stage run in it is active whatever process lists: the infra-health agent's `sweep_volume` has no
    // `activeIssues`, and its build may be reading `target/`.
    if (claim?.run_id) return "running";
    if (claim !== null) return "claim";
    return records.paused.has(n) ? "paused" : records.blocked.has(n) ? "blocked" : "none";
  }
  const standing = /^standing-(.+)$/.exec(name);
  if (standing) return (await readAgentState(paths, standing[1]).catch(() => null))?.running ? "running" : "none";
  return null;
}

async function heldRecords(deps: ListDeps) {
  return { active: new Set<number>(deps.activeIssues?.() ?? []), paused: await recordedIssues(deps.paths.paused), blocked: await recordedIssues(deps.paths.blocked) };
}

/**
 * The things the system created on this volume and can recreate, older than `age`. A closed list: nothing else is ever
 * listed. On the state root, an issue worktree with an active chain is never touched; one kept for its claim, paused or
 * blocked record keeps its files but not its Cargo build output (`build-output`), which can run to gigabytes per worktree.
 * On the temporary directory, beside test roots: a direct entry that is a directory carrying Cargo's two marks
 * (`CACHEDIR.TAG` and `.rustc_info.json`, regular files), owned by the scheduler's user and not written to for `age`
 * (`temp-build-output`, spec 409). No file's content is read.
 */
export async function staleLeftovers(volume: string, age: SweepAge, deps: ListDeps): Promise<Leftover[]> {
  const out: Leftover[] = [];
  const { paths } = deps;
  if (volume === tempDir(paths)) {
    for (const name of await entries(volume)) {
      const path = join(volume, name);
      const st = await lstat(path).catch(() => null);
      if (name.startsWith(TEST_ROOT_PREFIX)) {
        if (st && older(st.mtimeMs, age, deps.now())) out.push({ kind: "test-root", name, path });
        continue;
      }
      if (!st?.isDirectory()) continue;
      const uid = deps.uid ?? process.getuid?.();
      if (uid !== undefined && st.uid !== uid) continue;
      const marks = await Promise.all([join(path, "CACHEDIR.TAG"), join(path, ".rustc_info.json")].map((m) => lstat(m).then((x) => x.isFile(), () => false)));
      if (!marks.every(Boolean)) continue;
      const built = await lastBuilt(path).catch(() => null);
      if (built !== null && older(built, age, deps.now())) out.push({ kind: "temp-build-output", name, path });
    }
  }
  if (volume === paths.root) {
    const records = await heldRecords(deps);
    for (const name of await entries(paths.worktrees)) {
      const path = join(paths.worktrees, name);
      const by = await heldBy(name, paths, records);
      if (by === null || by === "running") continue;
      const held = by !== "none";
      const st = await lstat(path).catch(() => null);
      if (!st?.isDirectory()) continue;
      if (!held && older(st.mtimeMs, age, deps.now())) out.push({ kind: "worktree", name, path });
      // A worktree kept for its chain (blocked, paused, waiting) but with no run in it: its Cargo output goes, the
      // worktree stays. The next build in it recreates the output.
      else for (const target of await cargoTargets(path)) if (older(await lastBuilt(target), age, deps.now())) out.push({ kind: "build-output", name: join(name, relative(path, target)), path: target });
    }
    const prefix = paths.worktrees + "/";
    for (const path of await listWorktrees(deps.repoDir).catch(() => [] as string[]))
      if (path.startsWith(prefix) && !path.slice(prefix.length).includes("/") && !existsSync(path)) out.push({ kind: "missing-worktree", name: path.slice(prefix.length), path });
  }
  return out;
}

/** Counts `root` and what is under it, no symlink followed, stopping when `budget.left` runs out. Returns the entries counted and whether it was cut. */
export async function walkCount(root: string, budget: { left: number }): Promise<{ count: number; cut: boolean }> {
  let count = 0;
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop()!;
    if (budget.left <= 0) return { count, cut: true };
    budget.left--;
    count++;
    const st = await lstat(dir).catch(() => null);
    if (!st?.isDirectory()) continue;
    for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const path = join(dir, e.name);
      if (e.isDirectory()) stack.push(path);
      else {
        if (budget.left <= 0) return { count, cut: true };
        budget.left--;
        count++;
      }
    }
  }
  return { count, cut: false };
}

/**
 * Spec 362 AC-2: the bytes allocated to `root` and everything under it, counted as `measure` counts a holder's (a hard
 * link once, no symbolic link followed, no other file system entered). Stops and reports `cut` after `max` entries.
 * Throws when `root` itself cannot be read.
 */
export async function allocatedBytes(root: string, max = HOLDER_WALK_MAX): Promise<{ bytes: number; cut: boolean }> {
  const top = await lstat(root);
  const linked = new Set<string>();
  let left = max;
  let bytes = 0;
  const add = (st: Stats): void => {
    left--;
    let b = st.blocks * 512;
    if (!st.isDirectory() && st.nlink > 1) {
      const key = `${st.dev}:${st.ino}`;
      if (linked.has(key)) b = 0;
      else linked.add(key);
    }
    bytes += b;
  };
  if (left <= 0) return { bytes, cut: true };
  add(top);
  const stack = top.isDirectory() ? [root] : [];
  while (stack.length) {
    const dir = stack.pop()!;
    const names = await readdir(dir).catch(() => [] as string[]);
    for (let i = 0; i < names.length; i += WALK_BATCH) {
      const batch = names.slice(i, i + WALK_BATCH).map((n) => join(dir, n));
      const stats = await Promise.all(batch.map((p) => lstat(p).catch(() => null)));
      for (const [j, st] of stats.entries()) {
        if (!st) continue;
        if (left <= 0) return { bytes, cut: true };
        add(st);
        if (st.isDirectory() && st.dev === top.dev) stack.push(batch[j]);
      }
    }
  }
  return { bytes, cut: false };
}

export type MeasureDeps = ListDeps & {
  /** Monotonic milliseconds, for the walk's time bound. */
  clock?: () => number;
  /** Spec 519 AC-1: reads the consumers outside the state directory; used for the state root only. */
  outside?: OutsideReader;
};

/** One accumulator of the walk; `done` once everything under its entry is counted. */
interface Tally {
  name: string;
  inodes: number;
  bytes: number;
  done: boolean;
  mtime: string;
}

const newTally = (name: string, st: Stats): Tally => ({ name, inodes: 0, bytes: 0, done: false, mtime: st.mtime.toISOString() });
const cutMark = (t: Tally): { cut?: true } => (t.done ? {} : { cut: true });

/**
 * Spec 323 AC-1 to AC-4: one walk of the volume's checked directory, giving every number of the measurement. The checked
 * path itself is resolved, so a symlink there is followed to its directory and that directory's file system is the
 * walk's (spec 498 AC-3). No symlink below it is followed, no directory on another file system than the resolved one is entered, a hard-linked file counts its bytes once, and the walk
 * stops after `max` entries or `HOLDER_WALK_MS`. It reads names and sizes, never a file's contents.
 */
export async function measure(volume: string, free: FreeSpace, previous: Usage | undefined, deps: MeasureDeps, max = HOLDER_WALK_MAX): Promise<Measurement> {
  const { paths } = deps;
  const state = volume === paths.root;
  const clock = deps.clock ?? (() => performance.now());
  const start = clock();
  let left = max;
  const spent = (): boolean => left <= 0 || clock() - start >= HOLDER_WALK_MS;
  const device = (await stat(volume)).dev;
  const linked = new Set<string>();
  const holders: Tally[] = [];
  const parts: Tally[] = [];
  const files: LargeFile[] = [];
  const targets = new Set<string>();

  const count = (path: string, st: Stats, tallies: Tally[]): void => {
    left--;
    let bytes = st.blocks * 512;
    if (!st.isDirectory() && st.nlink > 1) {
      const key = `${st.dev}:${st.ino}`;
      if (linked.has(key)) bytes = 0;
      else linked.add(key);
    }
    for (const t of tallies) {
      t.inodes++;
      t.bytes += bytes;
    }
    if (state && st.isFile() && (files.length < TOP || bytes > files[TOP - 1].bytes)) {
      files.push({ name: relative(volume, path), bytes, mtime: st.mtime.toISOString() });
      files.sort((a, b) => b.bytes - a.bytes).splice(TOP);
    }
  };
  /** The entry's own accumulator, for the parts of the state root that `largest` names. */
  const partOf = async (dir: string, path: string, st: Stats): Promise<Tally | null> => {
    if (!state) return null;
    const worktree = dir === paths.worktrees;
    if (worktree) for (const target of await cargoTargets(path).catch(() => [] as string[])) targets.add(target);
    if (!worktree && dir !== paths.runs && !targets.has(path)) return null;
    const part = newTally(relative(volume, path), st);
    parts.push(part);
    return part;
  };
  /** Walks what is under an entry already counted. Returns whether all of it was. */
  const under = async (path: string, st: Stats, tallies: Tally[]): Promise<boolean> => {
    if (!st.isDirectory() || st.dev !== device) return true;
    // Before the read: the directories queued when a bound is reached would each cost one more.
    if (spent()) return false;
    const names = await readdir(path).catch(() => [] as string[]);
    const below: { path: string; st: Stats; tallies: Tally[]; own: Tally | null }[] = [];
    let complete = true;
    for (let i = 0; i < names.length;) {
      if (spent()) {
        complete = false;
        break;
      }
      const batch = names.slice(i, i + Math.min(WALK_BATCH, left)).map((n) => join(path, n));
      i += batch.length;
      const stats = await Promise.all(batch.map((p) => lstat(p).catch(() => null)));
      for (const [j, childStat] of stats.entries()) {
        if (!childStat) continue;
        const child = batch[j];
        const own = await partOf(path, child, childStat);
        const inner = own ? [...tallies, own] : tallies;
        count(child, childStat, inner);
        if (childStat.isDirectory()) below.push({ path: child, st: childStat, tallies: inner, own });
        else if (own) own.done = true;
      }
    }
    for (const c of below) {
      const done = await under(c.path, c.st, c.tallies);
      if (c.own) c.own.done = done;
      complete &&= done;
    }
    return complete;
  };

  const first = state ? [paths.worktrees, paths.runs].map((p) => relative(volume, p)) : [];
  const names = await entries(volume);
  for (const name of [...first.filter((n) => names.includes(n)), ...names.filter((n) => !first.includes(n))]) {
    const path = join(volume, name);
    const st = await lstat(path).catch(() => null);
    if (!st) continue;
    const holder = newTally(name, st);
    holders.push(holder);
    if (spent()) continue;
    count(path, st, [holder]);
    holder.done = await under(path, st, [holder]);
  }

  const byInodes = free.inodes !== null && free.inodes < SWEEP_FREE_INODES;
  const walked = holders.reduce((sum, h) => sum + h.bytes, 0);
  const cut = holders.some((h) => !h.done);
  const usage: Usage = { at: deps.now().toISOString(), free_bytes: free.bytes, walked_bytes: walked };
  if (free.used !== undefined) {
    usage.used_bytes = free.used;
    usage.elsewhere_bytes = Math.max(0, free.used - walked);
  }
  if (cut) usage.cut = true;
  if (state && deps.outside) {
    const readings = await realpath(volume)
      .then((root) => deps.outside!({ root, device, linked }))
      .catch(() => null);
    if (readings) {
      usage.outside = readings;
      if (usage.elsewhere_bytes !== undefined) {
        usage.unattributed_bytes = Math.max(0, usage.elsewhere_bytes - readings.reduce((sum, r) => sum + (r.bytes ?? 0), 0));
      }
    }
  }
  if (previous && !previous.cut && !cut) {
    usage.change = { since: previous.at, free_bytes: free.bytes - previous.free_bytes, walked_bytes: walked - previous.walked_bytes };
    if (usage.elsewhere_bytes !== undefined && previous.elsewhere_bytes !== undefined) usage.change.elsewhere_bytes = usage.elsewhere_bytes - previous.elsewhere_bytes;
    if (usage.outside && previous.outside) {
      const was = new Map(previous.outside.map((r) => [r.name, r]));
      const outside: Record<string, number> = {};
      for (const r of usage.outside) {
        const w = was.get(r.name);
        if (r.bytes !== undefined && !r.cut && w?.bytes !== undefined && !w.cut) outside[r.name] = r.bytes - w.bytes;
      }
      usage.change.outside = outside;
      if (usage.unattributed_bytes !== undefined && previous.unattributed_bytes !== undefined && !usage.outside.some((r) => r.cut) && !previous.outside.some((r) => r.cut)) {
        usage.change.unattributed_bytes = usage.unattributed_bytes - previous.unattributed_bytes;
      }
    }
  }
  const measurement: Measurement = {
    holders: holders.sort((a, b) => (byInodes ? b.inodes - a.inodes : b.bytes - a.bytes)).slice(0, TOP)
      .map((h) => ({ name: h.name, inodes: h.inodes, bytes: h.bytes, ...cutMark(h), mtime: h.mtime })),
    usage,
  };
  if (!state) return measurement;
  const records = await heldRecords(deps);
  measurement.largest = [];
  for (const p of parts.sort((a, b) => b.bytes - a.bytes).slice(0, TOP)) {
    const [kind, worktree] = p.name.split(sep);
    const held = kind === relative(volume, paths.worktrees) ? (await heldBy(worktree, paths, records)) ?? "none" : undefined;
    measurement.largest.push({ name: p.name, bytes: p.bytes, ...cutMark(p), mtime: p.mtime, ...(held ? { held } : {}) });
  }
  measurement.files = files;
  return measurement;
}

export async function readDiskSweep(paths: StatePaths): Promise<DiskSweep | null> {
  return readJsonFile<DiskSweep>(paths.diskSweep);
}

export async function writeDiskSweep(paths: StatePaths, report: DiskSweep): Promise<void> {
  const tmp = paths.diskSweep + ".tmp";
  await writeFile(tmp, JSON.stringify(report, null, 2));
  await rename(tmp, paths.diskSweep);
}

export const underSweepFloor = (f: FreeSpace): boolean => f.bytes < SWEEP_FREE_BYTES || (f.inodes !== null && f.inodes < SWEEP_FREE_INODES);
export const underLaunchFloor = (f: FreeSpace): boolean => f.bytes < MIN_FREE_BYTES || (f.inodes !== null && f.inodes < MIN_FREE_INODES);

export interface SweepResult {
  removed: string[];
  freed_inodes: number;
  patches: string[];
}

export interface SweepDeps extends MeasureDeps {
  agentsDir: string;
  gh: Pick<GitHubClient, "rerunWorkflowRun" | "cancelWorkflowRun">;
  parameters?: ParameterStore;
  freeSpace?: (path: string) => Promise<FreeSpace>;
  log: (rec: Record<string, unknown>) => void;
  notifier: Pick<Notifier, "notify">;
  emitEvent?: (event: string, payload: unknown) => Promise<void>;
  /** Spec 114 AC-4: kept by the caller for the life of the process, so an episode is held when `disk-sweep.json` cannot be written. */
  memory?: SweepMemory;
  /** Spec 362 AC-5, AC-6: a waiting build asks for an urgent sweep of the state volume and, when blocked, raises the alarm. */
  buildSpace?: Pick<BuildSpace, "takeSweepRequest" | "blocked">;
}

type AlarmPart = "notify" | "log" | "finding" | "alarm";
/** What one episode's alarm has done, and the values it was built from. */
interface AlarmEpisode { since: string; done: Set<AlarmPart>; path: string; free_bytes: number; free_inodes: number | null; removed: number; freed: number; numbers: string; breakdown: string; measured: Partial<Measurement> }
/** `low` is the start of the volume's low spell (spec 323 AC-5), null when it has none, absent until this process judged it. */
export type SweepMemory = Map<string, { episode?: AlarmEpisode; low?: string | null }>;
export const newSweepMemory = (): SweepMemory => new Map();

const mib = (b: number): number => Math.floor(b / 2 ** 20);
const signedMib = (b: number): string => `${b < 0 ? "-" : "+"}${mib(Math.abs(b))} MiB`;
/** A name in a code span: the finding becomes a public issue, and a path such as `node_modules/@scope` must mention nobody. */
const code = (name: string): string => `\`${name.replace(/[`\p{Cc}]/gu, "?")}\``;

/** Spec 323 AC-6: where the bytes are, as the notification and the finding say it. What the measurement lacks is left out. */
function breakdownText({ holders = [], largest, files, usage }: Partial<Measurement>): string {
  const atLeast = (cut?: true) => (cut ? ">=" : "");
  const text = [`Largest holders: ${holders.map((h) => `${code(h.name)} (${atLeast(h.cut)}${mib(h.bytes)} MiB, ${atLeast(h.cut)}${h.inodes} inodes, mtime ${h.mtime})`).join("; ") || "none found"}.`];
  if (largest?.length) text.push(`Largest parts: ${largest.map((p) => `${code(p.name)} (${atLeast(p.cut)}${mib(p.bytes)} MiB${p.held ? `, held: ${p.held}` : ""})`).join("; ")}.`);
  if (files?.length) text.push(`Largest files: ${files.map((f) => `${code(f.name)} (${mib(f.bytes)} MiB)`).join("; ")}.`);
  if (usage?.elsewhere_bytes !== undefined) text.push(`Used elsewhere on the volume: ${usage.cut ? "at most " : ""}${mib(usage.elsewhere_bytes)} MiB.`);
  if (usage?.outside) {
    const reading = (r: ConsumerReading): string => {
      const note = r.error !== undefined ? "unreadable"
        : r.skipped === "other-volume" ? "another file system"
        : r.skipped === "overlap" ? "overlaps another entry"
        : r.skipped === "missing" ? "absent"
        : r.skipped === "unavailable" ? "not available" : null;
      if (note === null && r.bytes === undefined) return `${code(r.name)} (unreadable)`;
      if (note !== null) return `${code(r.name)} (${note})`;
      return `${code(r.name)} (${atLeast(r.cut)}${mib(r.bytes!)} MiB${r.files !== undefined ? `, ${r.files} files` : ""})`;
    };
    const anyCut = Boolean(usage.cut) || usage.outside.some((r) => r.cut);
    const rest = usage.unattributed_bytes === undefined ? "" : ` Not attributed: ${anyCut ? "at most " : ""}${mib(usage.unattributed_bytes)} MiB.`;
    text.push(`Outside the state directory: ${usage.outside.map(reading).join("; ")}.${rest}`);
  }
  const change = usage?.change;
  if (change) {
    const elsewhere = change.elsewhere_bytes === undefined ? "" : `, elsewhere on the volume ${signedMib(change.elsewhere_bytes)}`;
    text.push(`Change since ${change.since}: free space ${signedMib(change.free_bytes)}, checked directory ${signedMib(change.walked_bytes)}${elsewhere}.`);
    if (change.outside) {
      const clauses = CONSUMER_ORDER.filter((n) => change.outside![n] !== undefined).map((n) => `${code(n)} ${signedMib(change.outside![n])}`);
      if (change.unattributed_bytes !== undefined) clauses.push(`not attributed ${signedMib(change.unattributed_bytes)}`);
      if (clauses.length) text.push(`Change outside the state directory since ${change.since}: ${clauses.join("; ")}.`);
    }
  }
  return text.join(" ");
}

/** The measurement's fields of a log line or payload, `usage` first, so a line that is cut still has it. */
const measuredFields = ({ usage, holders, largest, files }: Partial<Measurement>) => ({ usage, holders, ...(largest ? { largest } : {}), ...(files ? { files } : {}) });

/**
 * The alarm of spec 064 AC-2 as amended by spec 114 AC-4: the notification first, then the log line, the finding and
 * the `infra_alarm`. A part that fails for lack of space is tried again by each later sweep of the episode; one that
 * fails otherwise is logged and not retried; a part that succeeded is not repeated.
 */
async function runAlarm(ep: AlarmEpisode, d: SweepDeps): Promise<void> {
  const parts: [AlarmPart, () => Promise<void>][] = [
    ["notify", async () => {
      await d.notifier.notify({
        issue: 0, gate: "infra", label: "disk_full",
        text: `Host volume ${ep.path} is low after the sweep: ${ep.numbers}. The sweep removed ${ep.removed} entries and freed ${ep.freed} inodes. ${ep.breakdown}`,
      });
    }],
    ["log", async () => { d.log({ kind: "disk-sweep-alarm", path: ep.path, free_bytes: ep.free_bytes, free_inodes: ep.free_inodes, removed: ep.removed, ...measuredFields(ep.measured) }); }],
    ["finding", async () => {
      await appendFindings(d.paths, { issue: 0, stage: "scheduler", run_id: "disk-sweep", timestamp: ep.since }, [{
        what: "host volume low after sweep", where: ep.path,
        evidence: `${ep.path} has ${ep.numbers} after the sweep removed ${ep.removed} entries (${ep.freed} inodes). ${ep.breakdown}`,
        noticed_how: "scheduler disk sweep", stops_pipeline: true,
      }]);
    }],
    ["alarm", async () => { await d.emitEvent?.("infra_alarm", { kind: "disk_full", path: ep.path, since: ep.since, free_bytes: ep.free_bytes, free_inodes: ep.free_inodes, removed: ep.removed, ...measuredFields(ep.measured) }); }],
  ];
  for (const [name, run] of parts) {
    if (ep.done.has(name)) continue;
    try {
      await run();
      ep.done.add(name);
    } catch (e) {
      if (isSpaceFailure(e)) continue;
      d.log({ kind: "error", error: `disk sweep alarm ${name}: ${e instanceof Error ? e.message : String(e)}` });
      ep.done.add(name);
    }
  }
}

/**
 * The tick step of spec 064 AC-1 and AC-2: measure each checked volume, remove the stale leftovers (urgently under the
 * sweep floors, hourly otherwise) as `sweep_volume` actions, and alarm once per episode when a volume stays under a
 * launch floor. After an hourly sweep that requested a removal the free space is read again for the report and the
 * measurement, while the floors are judged on the first reading (spec 498 AC-1, AC-2). A volume is measured hourly, when a low spell starts and when the alarm is raised (spec 323 AC-5). Throws after all volumes are done when a sweep failed.
 */
export async function sweepVolumes(d: SweepDeps): Promise<void> {
  const now = d.now();
  const read = d.freeSpace ?? statfsFreeSpace;
  // Spec 501 AC-3: what a full state volume held of an earlier step's `sweep_volume` rows is written before this step reads a volume.
  const actionLog = new ActionLog(d.paths.actionsLog, d.paths);
  await flushHeldActions(actionLog);
  // Spec 328 AC-1: the report is the sweep's own, so an unreadable one is rebuilt as a missing one is; the alarm's
  // progress is in `memory`, not lost with it.
  const previous = await readDiskSweep(d.paths).catch((e: unknown) => {
    if (!(e instanceof StateFileError)) throw e;
    d.log({ kind: "state-file-unreadable", file: e.file, error: e.message });
    return null;
  });
  const due = !previous || now.getTime() - Date.parse(previous.last_at) >= SWEEP_INTERVAL_MS;
  const ctxBase: Omit<ActionContext, "onSweep"> = {
    paths: d.paths, parameters: d.parameters as ParameterStore, log: actionLog,
    levels: loadActionLevels(join(d.agentsDir, "actions.yaml")), gh: d.gh, now: d.now, repoDir: d.repoDir, serviceLog: d.log, activeIssues: d.activeIssues,
  };
  const request = async (path: string, age: SweepAge, why: string): Promise<{ result: SweepResult | null; error: string | null }> => {
    let result: SweepResult | null = null;
    const row = await applyAction({ ...ctxBase, onSweep: (r) => { result = r; } }, { kind: "sweep_volume", args: { path, age }, agent: "scheduler", run_id: "tick", why }, ["sweep_volume"]);
    return { result, error: row.status === "applied" ? null : `sweep_volume ${path} ${age} ${row.status}: ${row.reason ?? ""}` };
  };
  const memory = d.memory ?? newSweepMemory();
  const reports: VolumeReport[] = [];
  const errors: string[] = [];
  let changed = false;
  let urgent = false;
  for (const path of checkedVolumes(d.paths)) {
    const prev = previous?.volumes.find((v) => v.path === path);
    let free: FreeSpace;
    try {
      free = await read(path);
    } catch (e) {
      d.log({ kind: "host-space-unknown", path, error: e instanceof Error ? e.message : String(e) });
      if (prev) reports.push(prev);
      continue;
    }
    let judged = free;
    let result: SweepResult | null = null;
    let swept = false;
    const state = path === d.paths.root;
    // Spec 362 AC-5: a build waiting for space asks for one urgent sweep of the state volume, whatever its free space.
    const waiting = state && d.buildSpace ? d.buildSpace.takeSweepRequest() : false;
    const blocked = state ? d.buildSpace?.blocked() ?? null : null;
    if (underSweepFloor(free) || waiting) {
      d.log({ kind: "disk-sweep-urgent", path, free_bytes: free.bytes, free_inodes: free.inodes, ...(waiting ? { reason: "build-waiting" } : {}) });
      const why = underSweepFloor(free)
        ? `volume ${path} has ${mib(free.bytes)} MiB and ${free.inodes ?? "unknown"} inodes free, under the sweep floors`
        : `a build is waiting for space on ${path}, which has ${mib(free.bytes)} MiB free`;
      const r = await request(path, "urgent", waiting && underSweepFloor(free) ? `${why}; a build is waiting for space` : why).catch((e) => ({ result: null, error: String(e) }));
      result = r.result;
      if (r.error) errors.push(r.error);
      swept = urgent = true;
      try {
        free = await read(path);
        judged = free;
      } catch (e) {
        d.log({ kind: "host-space-unknown", path, error: e instanceof Error ? e.message : String(e) });
      }
    } else if (due) {
      swept = true;
      let requested = false;
      try {
        const count = (await staleLeftovers(path, "stale", d)).length;
        if (count > 0) {
          requested = true;
          const r = await request(path, "stale", `routine sweep: ${count} stale leftovers on ${path}, once every ${SWEEP_INTERVAL_MS / 60_000} minutes`);
          result = r.result;
          if (r.error) errors.push(r.error);
        }
      } catch (e) {
        errors.push(`${path}: ${e instanceof Error ? e.message : String(e)}`);
      }
      if (requested) {
        try {
          free = await read(path);
        } catch (e) {
          d.log({ kind: "host-space-unknown", path, error: e instanceof Error ? e.message : String(e) });
        }
      }
    }
    const report: VolumeReport = {
      path, free_bytes: free.bytes, free_inodes: free.inodes,
      removed: swept ? result?.removed.length ?? 0 : prev?.removed ?? 0,
      freed_inodes: swept ? result?.freed_inodes ?? 0 : prev?.freed_inodes ?? 0,
      holders: prev?.holders ?? [],
    };
    if (prev?.episode) report.episode = prev.episode;
    const known = memory.get(path) ?? {};
    memory.set(path, known);
    if (!report.episode && known.episode) report.episode = { since: known.episode.since, alarmed: true };
    const over = underLaunchFloor(judged) || blocked !== null;
    const raise = over && !report.episode?.alarmed;
    // What this process knows wins over a report it could not rewrite; a restarted process takes the report's.
    const recorded = known.low === undefined ? prev?.low_since ?? null : known.low;
    known.low = underSweepFloor(judged) ? recorded ?? now.toISOString() : null;
    if (known.low) report.low_since = known.low;
    if (known.low !== (prev?.low_since ?? null)) changed = true;
    const spellStarts = recorded === null && known.low !== null;
    const taken = raise || spellStarts || due ? await measure(path, free, prev?.usage, { ...d, now: () => now }).catch(() => null) : null;
    const kept: Partial<Measurement> = taken ?? { holders: report.holders, largest: prev?.largest, files: prev?.files, usage: prev?.usage };
    Object.assign(report, measuredFields(kept));
    if (spellStarts && !raise && taken) d.log({ kind: "disk-sweep-holders", path, free_bytes: free.bytes, free_inodes: free.inodes, ...measuredFields(taken) });
    if (raise) {
      const since = now.toISOString();
      report.episode = { since, alarmed: true };
      changed = true;
      const numbers = `${mib(free.bytes)} MiB and ${free.inodes ?? "unknown"} free inodes${blocked ? `, with issue #${blocked.issue}'s ${blocked.stage} stage waiting for ${mib(blocked.required_bytes)} MiB` : ""}`;
      known.episode = { since, done: new Set(), path, free_bytes: free.bytes, free_inodes: free.inodes, removed: report.removed, freed: report.freed_inodes, numbers, breakdown: breakdownText(kept), measured: kept };
      await runAlarm(known.episode, d);
    } else if (!over && report.episode) {
      if (known.episode) await runAlarm(known.episode, d);
      delete known.episode;
      d.log({ kind: "disk-sweep-recovered", path, since: report.episode.since });
      delete report.episode;
      changed = true;
    } else if (over && known.episode) {
      await runAlarm(known.episode, d);
    }
    reports.push(report);
  }
  if (due || changed || urgent) await writeDiskSweep(d.paths, { last_at: due ? now.toISOString() : previous!.last_at, volumes: reports });
  if (errors.length) throw new Error(errors.join("; "));
}
