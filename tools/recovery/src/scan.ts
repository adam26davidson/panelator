// The scanner (spec 431 AC-8 to AC-10). It makes two kinds of file-system call on a root and beneath it: `lstat` on
// an entry, and `opendir`, `readSync` and `closeSync` on a directory. It opens no file, reads no link target, follows
// no link and writes nothing. Names and paths stay in memory for the walk and are never part of the result.
import { lstatSync, opendirSync } from "node:fs";
import { rulesOf, resolveRule, type Catalog, type KindRule } from "./catalog.ts";

export interface StatLike {
  isFile(): boolean;
  isDirectory(): boolean;
  isSymbolicLink(): boolean;
  size: number;
  blocks: number;
  nlink: number;
  dev: number;
  ino: number;
  mtimeMs: number;
}
export interface DirLike {
  readSync(): { name: string } | null;
  closeSync(): void;
}
export interface FsPair {
  lstat(path: string): StatLike;
  opendir(path: string): DirLike;
}
export const realFs: FsPair = {
  lstat: (p) => lstatSync(p),
  opendir: (p) => opendirSync(p),
};

export interface Limits { max_depth: number; max_entries: number }
export type RootStatus = "scanned" | "truncated" | "missing" | "denied" | "not-a-directory" | "link";
export type NotEnteredCode = "depth-limit" | "mount-not-crossed" | "directory-denied";

export interface Tally {
  files: number;
  directories: number;
  links: number;
  other: number;
  bytes: number;
  allocated: number;
  newest: number | null;
  oldest: number | null;
  /** Entries whose lstat failed. */
  unreadable: number;
  /** A link found exactly at a rule's path. */
  linkAtRule: boolean;
  /** Reason codes recorded for this dataset. */
  reasons: Set<string>;
}
export interface NotEntered { code: NotEnteredCode; segments: string[]; dataset: string | null }
export interface RootScan {
  kind: string;
  status: RootStatus;
  entries: number;
  links: number;
  mountBoundaries: number;
  deniedDirectories: number;
  unreadableEntries: number;
  datasets: Map<string, Tally>;
  unclassified: { entries: number; topLevel: number; files: number; bytes: number; allocated: number };
  notEntered: NotEntered[];
  /** Whether any directory was not entered for a code, per dataset id (null: none of its own). */
  unreadableDatasets: Set<string | null>;
  /** Directories (as path segments; empty for the root's own) whose open or listing failed with a coded error. */
  unreadableDirs: string[][];
}

const newTally = (): Tally => ({ files: 0, directories: 0, links: 0, other: 0, bytes: 0, allocated: 0, newest: null, oldest: null, unreadable: 0, linkAtRule: false, reasons: new Set() });
const code = (e: unknown): string | undefined => (typeof e === "object" && e !== null ? (e as { code?: string }).code : undefined);
const hasCode = (e: unknown): boolean => typeof code(e) === "string";
const denied = (e: unknown): boolean => code(e) === "EACCES" || code(e) === "EPERM";
const byteOrder = (a: string, b: string): number => Buffer.compare(Buffer.from(a), Buffer.from(b));
const startsWith = (full: string[], pre: string[]): boolean => pre.length <= full.length && pre.every((s, i) => s === full[i]);

export function scanRoot(catalog: Catalog, kind: string, path: string, limits: Limits, fs: FsPair): RootScan {
  const rules = rulesOf(catalog, kind);
  const out: RootScan = {
    kind, status: "scanned", entries: 0, links: 0, mountBoundaries: 0, deniedDirectories: 0, unreadableEntries: 0,
    datasets: new Map(), unclassified: { entries: 0, topLevel: 0, files: 0, bytes: 0, allocated: 0 }, notEntered: [], unreadableDatasets: new Set(), unreadableDirs: [],
  };
  let rootStat: StatLike;
  try { rootStat = fs.lstat(path); } catch (e) {
    if (code(e) === "ENOENT") { out.status = "missing"; return out; }
    if (denied(e)) { out.status = "denied"; return out; }
    throw e;
  }
  if (rootStat.isSymbolicLink()) { out.status = "link"; return out; }
  if (!rootStat.isDirectory()) { out.status = "not-a-directory"; return out; }
  const rootDev = rootStat.dev;
  const seenInodes = new Set<string>();
  let truncated = false;

  const tallyOf = (id: string): Tally => {
    let t = out.datasets.get(id);
    if (!t) { t = newTally(); out.datasets.set(id, t); }
    return t;
  };
  const touch = (t: { newest: number | null; oldest: number | null }, ms: number): void => {
    if (!Number.isFinite(ms)) return;
    if (t.newest === null || ms > t.newest) t.newest = ms;
    if (t.oldest === null || ms < t.oldest) t.oldest = ms;
  };
  const ruleBelowOrAt = (segs: string[], strictly: boolean): boolean => rules.some((r) => startsWith(r.segments, segs) && (!strictly || r.segments.length > segs.length));

  // A coded failure of a directory below the root: the directory stays counted, its dataset is incomplete, the scan goes on.
  const noteUnreadableDir = (segs: string[]): void => {
    out.unreadableDirs.push(segs);
    out.unreadableEntries++;
    const rule = resolveRule(rules, segs);
    out.unreadableDatasets.add(rule ? rule.dataset.id : null);
    if (rule) tallyOf(rule.dataset.id).reasons.add("entry-unreadable");
  };
  // Reads and closes an open directory; a coded failure of either keeps the names read so far and records the directory once.
  const readAll = (dir: DirLike, segs: string[]): string[] => {
    const names: string[] = [];
    let failed = false;
    try {
      for (let ent = dir.readSync(); ent !== null; ent = dir.readSync()) names.push(ent.name);
    } catch (e) {
      if (!hasCode(e)) { try { dir.closeSync(); } catch { /* the first failure is the one reported */ } throw e; }
      failed = true;
    }
    try { dir.closeSync(); } catch (e) {
      if (!hasCode(e)) throw e;
      failed = true;
    }
    if (failed) noteUnreadableDir(segs);
    return names;
  };

  const walk = (dirPath: string, segs: string[], depth: number): void => {
    let dir: DirLike;
    try { dir = fs.opendir(dirPath); } catch (e) {
      if (denied(e)) { noteNotEntered("directory-denied", segs); return; }
      if (hasCode(e)) { noteUnreadableDir(segs); return; }
      throw e;
    }
    const names = readAll(dir, segs);
    names.sort(byteOrder);
    for (const name of names) {
      if (truncated) return;
      visit(`${dirPath}/${name}`, [...segs, name], depth + 1);
    }
  };

  const noteNotEntered = (c: NotEnteredCode, segs: string[]): void => {
    const rule = resolveRule(rules, segs);
    const id = rule ? rule.dataset.id : null;
    out.notEntered.push({ code: c, segments: segs, dataset: id });
    if (c === "mount-not-crossed") out.mountBoundaries++;
    if (c === "directory-denied") out.deniedDirectories++;
    if (id) tallyOf(id).reasons.add(c);
  };

  const visit = (p: string, segs: string[], depth: number): void => {
    out.entries++;
    const rule: KindRule | null = resolveRule(rules, segs);
    let st: StatLike | null = null;
    try { st = fs.lstat(p); } catch { st = null; }
    if (out.entries >= limits.max_entries) truncated = true;
    if (st === null) {
      out.unreadableEntries++;
      out.unreadableDatasets.add(rule ? rule.dataset.id : null);
      if (rule) { const t = tallyOf(rule.dataset.id); t.unreadable++; t.reasons.add("entry-unreadable"); } else { out.unclassified.entries++; if (depth === 1) out.unclassified.topLevel++; }
      return;
    }
    const isLink = st.isSymbolicLink();
    const isDir = !isLink && st.isDirectory();
    const isFile = !isLink && !isDir && st.isFile();
    let counted = true;
    if (isFile && st.nlink > 1) {
      const key = `${st.dev}:${st.ino}`;
      if (seenInodes.has(key)) counted = false; else seenInodes.add(key);
    }
    if (isLink) out.links++;
    if (rule) {
      const t = tallyOf(rule.dataset.id);
      if (counted) {
        if (isLink) t.links++; else if (isDir) t.directories++; else if (isFile) { t.files++; t.bytes += st.size; t.allocated += st.blocks * 512; } else t.other++;
        touch(t, st.mtimeMs);
      }
      if (isLink && rule.segments.length === segs.length) { t.linkAtRule = true; t.reasons.add("link-not-followed"); }
    } else if (!(isDir && ruleBelowOrAt(segs, true))) {
      // An unmatched directory leading to an explicit rule is structural, not dataset coverage (spec 582).
      const u = out.unclassified;
      u.entries++;
      if (depth === 1) u.topLevel++;
      if (isFile && counted) { u.files++; u.bytes += st.size; u.allocated += st.blocks * 512; }
    }
    if (!isDir || truncated) return;
    // A directory: entered unless one of the reasons below holds.
    if (st.dev !== rootDev) { noteNotEntered("mount-not-crossed", segs); return; }
    if (depth >= limits.max_depth) { noteNotEntered("depth-limit", segs); return; }
    if (rule) {
      const d = rule.dataset;
      if (d.privacy === "secret" && !ruleBelowOrAt(segs, true)) return;
      if (d.measure === "top-level" && rule.segments.length !== segs.length && !ruleBelowOrAt(segs, false)) return;
    }
    walk(p, segs, depth);
  };

  // The root's own directory is read like any other; a failure to open it is the root's status.
  let rootDir: DirLike;
  try { rootDir = fs.opendir(path); } catch (e) {
    if (code(e) === "ENOENT") { out.status = "missing"; return out; }
    if (code(e) === "ENOTDIR") { out.status = "not-a-directory"; return out; }
    if (denied(e)) { out.status = "denied"; return out; }
    throw e;
  }
  const names = readAll(rootDir, []);
  names.sort(byteOrder);
  for (const name of names) {
    if (truncated) break;
    visit(`${path}/${name}`, [name], 1);
  }
  if (truncated) out.status = "truncated";
  return out;
}
