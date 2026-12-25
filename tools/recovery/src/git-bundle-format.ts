// The shared reading of a bundle's header and of the archive document (spec 458 AC-3, AC-4, AC-10). Reads only through a CaptureFs.
import { createHash } from "node:crypto";
import type { CaptureFs } from "./capture-fs.ts";
import { byteOrder, type GitRef } from "./git-refs.ts";

export const ARCHIVE_FORMAT = "panelator-recovery-git-archive";
export const GIT_UNSUPPORTED: ReadonlyArray<{ object: string; reason: string }> = Object.freeze([
  { object: "config", reason: "repository configuration holds credentials and local settings; only sanitized remote URLs are recorded" },
  { object: "hooks", reason: "hooks are executable and never archived or run" },
  { object: "reflogs", reason: "reflogs are local history of ref movements, not reachable data" },
  { object: "index", reason: "the index is a working-tree cache" },
  { object: "working-tree", reason: "uncommitted changes are counted in work.json and not archived" },
  { object: "untracked-files", reason: "untracked files are counted in work.json and never silently included" },
  { object: "ignored-files", reason: "ignored files are neither counted nor archived" },
  { object: "stashes", reason: "stashes are counted in work.json and cannot be named in the allow list" },
  { object: "linked-worktrees", reason: "linked worktrees are counted and their trees are not inspected" },
  { object: "unreachable-objects", reason: "only objects reachable from allowlisted refs are archived" },
  { object: "other-refs", reason: "refs outside the allow list, including notes and stash, are counted and not archived" },
  { object: "submodule-contents", reason: "a submodule is a pointer to another repository, whose objects are not archived" },
  { object: "lfs-objects", reason: "large-file storage objects live outside the repository's object store" },
]);

export interface BundleHeader { first: string; prerequisites: string[]; heads: GitRef[]; object_format: string }
export interface BundleInfo { bytes: number; sha256: string; header: BundleHeader }
const HEX = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
export const isOid = (s: unknown): s is string => typeof s === "string" && HEX.test(s);

export function parseHeader(text: string): BundleHeader | null {
  const lines = text.split("\n");
  const first = lines[0] ?? "";
  if (first !== "# v2 git bundle" && first !== "# v3 git bundle") return null;
  const h: BundleHeader = { first, prerequisites: [], heads: [], object_format: "sha1" };
  for (const line of lines.slice(1)) {
    if (line === "") return h;
    if (line.startsWith("@")) { const [k, v] = line.slice(1).split("="); if (k === "object-format" && v) h.object_format = v; continue; }
    if (line.startsWith("-")) { h.prerequisites.push(line.slice(1)); continue; }
    const at = line.indexOf(" ");
    if (at < 0 || !isOid(line.slice(0, at))) return null;
    h.heads.push({ name: line.slice(at + 1), object: line.slice(0, at) });
  }
  return null;
}

/** Size, SHA-256 and header of a bundle file, read in chunks through the capture's file system. Null: no header. */
export function readBundle(fs: CaptureFs, path: string): BundleInfo | null {
  const fd = fs.openRead(path);
  try {
    const hash = createHash("sha256");
    const buf = new Uint8Array(64 * 1024);
    let head: Buffer = Buffer.alloc(0);
    let headDone = false;
    let pos = 0;
    for (;;) {
      const n = fs.read(fd, buf, buf.length, pos);
      if (n === 0) break;
      pos += n;
      hash.update(buf.subarray(0, n));
      if (!headDone) {
        head = Buffer.concat([head, Buffer.from(buf.subarray(0, n))]);
        if (head.includes("\n\n")) headDone = true;
        else if (head.length > 8 << 20) return null;
      }
    }
    if (!headDone) return null;
    const text = head.subarray(0, head.indexOf("\n\n") + 2).toString("latin1");
    const header = parseHeader(text);
    return header === null ? null : { bytes: pos, sha256: hash.digest("hex"), header };
  } finally { fs.close(fd); }
}

export interface ArchiveDoc {
  format: string; version: number; git_version: string; object_format: string;
  bundle: { path: string; bytes: number; sha256: string; header: string };
  allow: string[]; refs: GitRef[]; head: { ref: string | null; archived: boolean };
  remotes: unknown[]; unsupported: unknown[]; found: unknown; codes: string[];
}
export const ARCHIVE_KEYS = ["format", "version", "git_version", "object_format", "bundle", "allow", "refs", "head", "remotes", "unsupported", "found", "codes"];
const same = (a: unknown[], b: unknown[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
export const safeRel = (p: string): boolean => /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/.test(p) && p.split("/").every((s) => s !== "." && s !== "..");

export function parseArchive(text: string): ArchiveDoc | null {
  let d: unknown;
  try { d = JSON.parse(text); } catch { return null; }
  if (!isObj(d) || !same(Object.keys(d), ARCHIVE_KEYS) || d.format !== ARCHIVE_FORMAT || d.version !== 1) return null;
  const b = d.bundle;
  if (typeof d.git_version !== "string" || typeof d.object_format !== "string" || !/^[a-z0-9]+$/.test(d.object_format)) return null;
  if (!isObj(b) || !same(Object.keys(b), ["path", "bytes", "sha256", "header"]) || typeof b.path !== "string" || !safeRel(b.path) || !Number.isInteger(b.bytes) || typeof b.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(b.sha256) || typeof b.header !== "string") return null;
  if (!Array.isArray(d.allow) || !d.allow.every((x) => typeof x === "string") || !Array.isArray(d.refs) || !Array.isArray(d.codes)) return null;
  const refs = d.refs as unknown[];
  if (!refs.every((r) => isObj(r) && same(Object.keys(r), ["name", "object"]) && typeof r.name === "string" && r.name.startsWith("refs/") && isOid(r.object))) return null;
  const names = (refs as GitRef[]).map((r) => r.name);
  if (names.some((n, i) => i > 0 && byteOrder(names[i - 1]!, n) >= 0)) return null;
  const h = d.head;
  if (!isObj(h) || !same(Object.keys(h), ["ref", "archived"]) || !(h.ref === null || typeof h.ref === "string") || typeof h.archived !== "boolean") return null;
  if (!Array.isArray(d.remotes) || !Array.isArray(d.unsupported)) return null;
  return d as unknown as ArchiveDoc;
}
