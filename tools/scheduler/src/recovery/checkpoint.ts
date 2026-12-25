// Spec 457 AC-1 to AC-4: the scheduler's checkpoint export. It copies the files of the three `writer-checkpoint`
// datasets at one stable generation into a directory the caller names. Nothing calls it (AC-5); it writes, removes and
// locks nothing under the state root.
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readSync, readdirSync, renameSync, rmSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";

/** The state-relative paths of the `scheduler-state` matches of every catalog dataset whose snapshot is `writer-checkpoint`. */
export const CHECKPOINT_PATHS: readonly string[] = [
  "claims", "paused", "blocked", "shortlist", "children", "design", "agents", "main-checks.json", "merge-watch.json", "host.json",
  "disk-sweep.json", "plain-files-reminder.json", "hardware/reminders.json", "telegram", "notify", "contacts", "credentials", "console",
];
/** Append-only logs whose length at the generation the document records; their bytes keep the `jsonl-prefix` method. */
export const CHECKPOINT_POSITIONS: readonly string[] = ["events", "questions/log.jsonl", "actions/log.jsonl", "parameters/history.jsonl"];

export interface CheckpointLimits { max_entries: number; max_depth: number; max_bytes: number; attempts: number }
export interface CheckpointDeps {
  /** Milliseconds since the epoch. */
  now: () => number;
  randomId: () => string;
  limits: CheckpointLimits;
  /** Test hook: called after each file of a pass is read, with the pass number (from 1) and the state-relative path. */
  hook?: (event: { pass: number; path: string }) => void;
}

export type RefusalCode = "path-invalid" | "path-overlap" | "dest-not-empty" | "limits-invalid";
export type ExportResult =
  | { outcome: "exported"; generation: string; attempts: number; files: number; bytes: number }
  | { outcome: "refused"; code: RefusalCode }
  | { outcome: "busy" }
  | { outcome: "too-large" };

export interface CheckpointDocument {
  format: "panelator-scheduler-checkpoint";
  version: 1;
  generation: string;
  at: string;
  attempts: number;
  paths: { path: string; present: boolean }[];
  files: { path: string; bytes: number; sha256: string }[];
  positions: { path: string; bytes: number }[];
  incomplete_tails: { path: string; bytes: number }[];
  skipped: { links: number; others: number; in_flight: number };
  complete: true;
}

const CHUNK = 64 * 1024;
const cmp = (a: string, b: string): number => Buffer.compare(Buffer.from(a), Buffer.from(b));
const absOk = (p: unknown): p is string => typeof p === "string" && p.startsWith("/") && !p.includes("\0") && !p.split("/").some((x) => x === "." || x === "..");
const pos = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0;
const within = (outer: string, inner: string): boolean => inner === outer || inner.startsWith(outer.endsWith("/") ? outer : `${outer}/`);
const MONTH_FILE = /^\d{4}-\d{2}\.jsonl$/;

class TooLarge extends Error {}
class Changed extends Error {}

interface Entry { rel: string; kind: "file" | "dir" | "link" | "other"; size: number; mtimeMs: number; ino: number; dev: number }
interface Walk {
  entries: Entry[];
  /** The regular files to copy (not in flight). */
  copy: Entry[];
  /** The position files that exist. */
  positions: Entry[];
  paths: { path: string; present: boolean }[];
  skipped: { links: number; others: number; in_flight: number };
}

const kindOf = (s: { isFile(): boolean; isDirectory(): boolean; isSymbolicLink(): boolean }): Entry["kind"] => (s.isFile() ? "file" : s.isDirectory() ? "dir" : s.isSymbolicLink() ? "link" : "other");
const entryOf = (rel: string, s: ReturnType<typeof lstatSync>): Entry => ({ rel, kind: kindOf(s), size: s.size, mtimeMs: s.mtimeMs, ino: s.ino, dev: s.dev });
const missing = (e: unknown): boolean => (e as NodeJS.ErrnoException).code === "ENOENT" || (e as NodeJS.ErrnoException).code === "ENOTDIR";
const lstatOrNull = (p: string): ReturnType<typeof lstatSync> | null => { try { return lstatSync(p); } catch (e) { if (missing(e)) return null; throw e; } };

function walk(root: string, limits: CheckpointLimits): Walk {
  const w: Walk = { entries: [], copy: [], positions: [], paths: [], skipped: { links: 0, others: 0, in_flight: 0 } };
  let count = 0;
  let bytes = 0;
  const seen = (): void => { if (++count > limits.max_entries) throw new TooLarge(); };
  const visit = (rel: string, st: ReturnType<typeof lstatSync>, depth: number, topDev: number): void => {
    seen();
    const e = entryOf(rel, st);
    w.entries.push(e);
    if (e.kind === "link") { w.skipped.links++; return; }
    if (e.kind === "dir") {
      if (e.dev !== topDev) { w.skipped.others++; return; }
      if (depth + 1 > limits.max_depth) throw new TooLarge();
      for (const name of readdirSync(join(root, rel)).sort(cmp)) {
        const child = `${rel}/${name}`;
        const cs = lstatOrNull(join(root, child));
        if (cs) visit(child, cs, depth + 1, topDev);
      }
      return;
    }
    if (e.kind !== "file") { w.skipped.others++; return; }
    if (rel.endsWith(".tmp") || rel.endsWith(".lock")) { w.skipped.in_flight++; return; }
    bytes += e.size;
    if (bytes > limits.max_bytes) throw new TooLarge();
    w.copy.push(e);
  };
  for (const p of CHECKPOINT_PATHS) {
    const st = lstatOrNull(join(root, p));
    w.paths.push({ path: p, present: st !== null });
    if (st) visit(p, st, 0, st.dev);
  }
  for (const p of CHECKPOINT_POSITIONS) {
    const st = lstatOrNull(join(root, p));
    if (!st) continue;
    if (p === "events") {
      if (!st.isDirectory()) continue;
      for (const name of readdirSync(join(root, p)).sort(cmp)) {
        if (!MONTH_FILE.test(name)) continue;
        const cs = lstatOrNull(join(root, p, name));
        if (!cs || !cs.isFile()) continue;
        seen();
        const e = entryOf(`${p}/${name}`, cs);
        w.entries.push(e);
        w.positions.push(e);
      }
    } else if (st.isFile()) {
      seen();
      const e = entryOf(p, st);
      w.entries.push(e);
      w.positions.push(e);
    }
  }
  return w;
}

const signature = (w: Walk): string => JSON.stringify(w.entries.map((e) => [e.rel, e.kind, e.size, e.mtimeMs, e.ino]).sort((a, b) => cmp(a[0] as string, b[0] as string)));

/** The length of the bytes up to and including the last newline of the first `size` bytes of the open file. */
function committedLength(fd: number, size: number): number {
  const buf = Buffer.alloc(CHUNK);
  let end = size;
  while (end > 0) {
    const start = Math.max(0, end - CHUNK);
    const n = readSync(fd, buf, 0, end - start, start);
    if (n !== end - start) throw new Changed();
    const i = buf.subarray(0, n).lastIndexOf(10);
    if (i >= 0) return start + i + 1;
    end = start;
  }
  return 0;
}

const openRead = (p: string): number => openSync(p, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);

interface Pass {
  files: { path: string; bytes: number; sha256: string }[];
  positions: { path: string; bytes: number }[];
  tails: { path: string; bytes: number }[];
  bytes: number;
}

/** Reads (and, when `out` is given, copies) one file; throws Changed when its size or time changed under the read. */
function readOne(root: string, out: string | null, e: Entry, jsonl: boolean): { bytes: number; sha256: string; tail: number } {
  const fd = openRead(join(root, e.rel));
  let wfd = -1;
  try {
    const st0 = fstatSync(fd);
    if (!st0.isFile()) throw new Changed();
    const keep = jsonl ? committedLength(fd, st0.size) : st0.size;
    const hash = createHash("sha256");
    if (out !== null) { mkdirSync(dirname(out), { recursive: true, mode: 0o700 }); wfd = openSync(out, "wx", 0o600); }
    const buf = Buffer.alloc(CHUNK);
    let at = 0;
    while (out !== null && at < keep) {
      const n = readSync(fd, buf, 0, Math.min(CHUNK, keep - at), at);
      if (n <= 0) throw new Changed();
      hash.update(buf.subarray(0, n));
      let done = 0;
      while (done < n) done += writeSync(wfd, buf, done, n - done);
      at += n;
    }
    const st1 = fstatSync(fd);
    if (st1.size !== st0.size || st1.mtimeMs !== st0.mtimeMs) throw new Changed();
    return { bytes: keep, sha256: out === null ? "" : hash.digest("hex"), tail: st0.size - keep };
  } finally {
    if (wfd >= 0) closeSync(wfd);
    closeSync(fd);
  }
}

const iso = (ms: number): string => new Date(Math.floor(ms / 1000) * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");

export function exportCheckpoint(root: string, dest: string, deps: CheckpointDeps): ExportResult {
  const refuse = (code: RefusalCode): ExportResult => ({ outcome: "refused", code });
  if (!absOk(root) || !absOk(dest)) return refuse("path-invalid");
  if (within(root, dest) || within(dest, root)) return refuse("path-overlap");
  const L = deps.limits;
  if (![L?.max_entries, L?.max_depth, L?.max_bytes, L?.attempts].every(pos)) return refuse("limits-invalid");
  const d0 = lstatOrNull(dest);
  if (d0 && (!d0.isDirectory() || readdirSync(dest).length > 0)) return refuse("dest-not-empty");
  const createdDest = d0 === null;
  if (createdDest) mkdirSync(dest, { recursive: true, mode: 0o700 });
  const filesDir = join(dest, "files");
  const clean = (): void => { rmSync(filesDir, { recursive: true, force: true }); rmSync(join(dest, "checkpoint.json.tmp"), { force: true }); };
  const giveUp = (): void => { if (createdDest) rmSync(dest, { recursive: true, force: true }); else clean(); };
  const at = iso(deps.now());
  try {
    for (let pass = 1; pass <= L.attempts; pass++) {
      clean();
      let result: { w: Walk; p: Pass } | null = null;
      try {
        const w = walk(root, L);
        const before = signature(w);
        const p: Pass = { files: [], positions: [], tails: [], bytes: 0 };
        let stable = true;
        try {
          for (const e of w.copy) {
            const jsonl = e.rel.endsWith(".jsonl");
            const r = readOne(root, join(filesDir, e.rel), e, jsonl);
            p.files.push({ path: e.rel, bytes: r.bytes, sha256: r.sha256 });
            p.bytes += r.bytes;
            if (r.tail > 0) p.tails.push({ path: e.rel, bytes: r.tail });
            deps.hook?.({ pass, path: e.rel });
          }
          for (const e of w.positions) {
            const r = readOne(root, null, e, true);
            p.positions.push({ path: e.rel, bytes: r.bytes });
            if (r.tail > 0) p.tails.push({ path: e.rel, bytes: r.tail });
            deps.hook?.({ pass, path: e.rel });
          }
        } catch (e) {
          if (e instanceof Changed || missing(e) || (e as NodeJS.ErrnoException).code === "EEXIST") stable = false;
          else throw e;
        }
        if (stable && signature(walk(root, L)) === before) result = { w, p };
      } catch (e) {
        if (e instanceof TooLarge) { giveUp(); return { outcome: "too-large" }; }
        throw e;
      }
      if (!result) continue;
      const { w, p } = result;
      const doc: CheckpointDocument = {
        format: "panelator-scheduler-checkpoint",
        version: 1,
        generation: deps.randomId(),
        at,
        attempts: pass,
        paths: w.paths,
        files: p.files.sort((a, b) => cmp(a.path, b.path)),
        positions: p.positions.sort((a, b) => cmp(a.path, b.path)),
        incomplete_tails: p.tails.sort((a, b) => cmp(a.path, b.path)),
        skipped: { links: w.skipped.links, others: w.skipped.others, in_flight: w.skipped.in_flight },
        complete: true,
      };
      mkdirSync(filesDir, { recursive: true, mode: 0o700 });
      const tmp = join(dest, "checkpoint.json.tmp");
      const fd = openSync(tmp, "wx", 0o600);
      try { const b = Buffer.from(`${JSON.stringify(doc, null, 2)}\n`); let done = 0; while (done < b.length) done += writeSync(fd, b, done, b.length - done); } finally { closeSync(fd); }
      renameSync(tmp, join(dest, "checkpoint.json"));
      return { outcome: "exported", generation: doc.generation, attempts: pass, files: doc.files.length, bytes: p.bytes };
    }
    giveUp();
    return { outcome: "busy" };
  } catch (e) {
    giveUp();
    throw e;
  }
}

// ---- the document's parser

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const keysAre = (o: Record<string, unknown>, keys: string[]): boolean => { const k = Object.keys(o); return k.length === keys.length && keys.every((x) => k.includes(x)); };
const relOk = (p: unknown): p is string => typeof p === "string" && p !== "" && !p.startsWith("/") && !p.includes("\0") && p.split("/").every((s) => s !== "" && s !== "." && s !== "..");
const nat = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
const list = <T>(v: unknown, f: (x: unknown) => x is T): v is T[] => Array.isArray(v) && v.every(f);

export function parseCheckpoint(text: string): CheckpointDocument | null {
  let v: unknown;
  try { v = JSON.parse(text); } catch { return null; }
  if (!isObj(v) || !keysAre(v, ["format", "version", "generation", "at", "attempts", "paths", "files", "positions", "incomplete_tails", "skipped", "complete"])) return null;
  if (v.format !== "panelator-scheduler-checkpoint" || v.version !== 1 || v.complete !== true) return null;
  if (typeof v.generation !== "string" || v.generation === "") return null;
  if (typeof v.at !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(v.at) || Number.isNaN(Date.parse(v.at))) return null;
  if (!pos(v.attempts)) return null;
  const pathEntry = (x: unknown): x is { path: string; present: boolean } => isObj(x) && keysAre(x, ["path", "present"]) && relOk(x.path) && typeof x.present === "boolean";
  const sized = (x: unknown): x is { path: string; bytes: number } => isObj(x) && keysAre(x, ["path", "bytes"]) && relOk(x.path) && nat(x.bytes);
  const filed = (x: unknown): x is { path: string; bytes: number; sha256: string } => isObj(x) && keysAre(x, ["path", "bytes", "sha256"]) && relOk(x.path) && nat(x.bytes) && typeof x.sha256 === "string" && /^[0-9a-f]{64}$/.test(x.sha256);
  if (!list(v.paths, pathEntry) || !list(v.files, filed) || !list(v.positions, sized) || !list(v.incomplete_tails, sized)) return null;
  const s = v.skipped;
  if (!isObj(s) || !keysAre(s, ["links", "others", "in_flight"]) || !nat(s.links) || !nat(s.others) || !nat(s.in_flight)) return null;
  return {
    format: "panelator-scheduler-checkpoint", version: 1, generation: v.generation, at: v.at, attempts: v.attempts,
    paths: v.paths.map((x) => ({ path: x.path, present: x.present })),
    files: v.files.map((x) => ({ path: x.path, bytes: x.bytes, sha256: x.sha256 })),
    positions: v.positions.map((x) => ({ path: x.path, bytes: x.bytes })),
    incomplete_tails: v.incomplete_tails.map((x) => ({ path: x.path, bytes: x.bytes })),
    skipped: { links: s.links, others: s.others, in_flight: s.in_flight }, complete: true,
  };
}
