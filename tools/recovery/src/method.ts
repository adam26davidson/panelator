// What a snapshot method is and what the methods share (spec 449 AC-7 to AC-9): the walk of a dataset's sources, which
// follows no link and enters no other device, and the copy of one regular file through one descriptor.
import { createHash } from "node:crypto";
import { basename, join } from "node:path";
import type { CaptureFs, Stat } from "./capture-fs.ts";
import type { Limits, Stage } from "./stage.ts";

export type DatasetFailure =
  | "source-changed" | "source-missing" | "source-denied" | "entry-limit" | "depth-limit" | "source-busy" | "snapshot-invalid";

/** A failure of one dataset. */
export class DatasetError extends Error {
  readonly code: DatasetFailure;
  constructor(code: DatasetFailure) { super(code); this.code = code; }
}

export interface ManifestFile { path: string; bytes: number; sha256: string }
export interface SchemaInfo { path: string; user_version: number; schema_sha256: string; tables: Array<{ name: string; rows: number }> }
export interface MethodOutput {
  files: ManifestFile[];
  counts: { files: number; bytes: number; lines?: number; rows?: number };
  schema: SchemaInfo[] | null;
  incomplete_tails: Array<{ path: string; bytes: number }>;
  skipped: { links: number; others: number };
}

export interface MethodContext {
  fs: CaptureFs;
  stage: Stage;
  /** The dataset's id: the directory its files go under. */
  id: string;
  sources: string[];
  excludes: string[];
  limits: Limits;
}

export interface Method {
  /** The contract the method keeps, compared by the capture with the plan's. */
  consistency: string;
  incomplete_tail: string;
  run(ctx: MethodContext): MethodOutput;
}

export const CHUNK = 64 * 1024;
const cmp = (a: string, b: string): number => (Buffer.compare(Buffer.from(a), Buffer.from(b)));
const codeOf = (e: unknown): string => (typeof e === "object" && e !== null && typeof (e as { code?: unknown }).code === "string" ? (e as { code: string }).code : "");

/** The dataset failure for an error of reading a source. Errors with no code are not ours and propagate. */
export function sourceError(e: unknown): never {
  const c = codeOf(e);
  if (c === "ENOENT" || c === "ENOTDIR") throw new DatasetError("source-missing");
  if (c === "ELOOP") throw new DatasetError("source-changed");
  if (c !== "") throw new DatasetError("source-denied");
  throw e;
}
export const guard = <T>(f: () => T): T => { try { return f(); } catch (e) { if (e instanceof DatasetError) throw e; return sourceError(e); } };

export function emptyOutput(): MethodOutput {
  return { files: [], counts: { files: 0, bytes: 0 }, schema: null, incomplete_tails: [], skipped: { links: 0, others: 0 } };
}

export const underExclude = (path: string, excludes: string[]): boolean => excludes.some((x) => path === x || path.startsWith(x.endsWith("/") ? x : `${x}/`));

export interface Found { abs: string; rel: string; stat: Stat; dir: string[] }
export interface Visitor {
  /** Handles one regular file; returns false when it took none and the plain copy should be used. */
  file(found: Found, dest: string): void;
  /** Whether a directory entry is left out (a sidecar, for instance). Called with the directory's listing. */
  leaveOut?(name: string, listing: string[], dirAbs: string): boolean;
}

/** Walks every source in order, calling the visitor for each regular file. */
export function walkSources(ctx: MethodContext, out: MethodOutput, visitor: Visitor): void {
  let entries = 0;
  const seen = (): void => { if (++entries > ctx.limits.max_entries) throw new DatasetError("entry-limit"); };
  ctx.sources.forEach((source, index) => {
    const base = `data/${ctx.id}/${index}`;
    const top = guard(() => ctx.fs.lstat(source));
    if (underExclude(source, ctx.excludes)) return;
    if (top.kind === "file") { seen(); visitor.file({ abs: source, rel: basename(source), stat: top, dir: [] }, `${base}/${basename(source)}`); return; }
    if (top.kind !== "dir") { if (top.kind === "link") out.skipped.links++; else out.skipped.others++; return; }
    const walk = (abs: string, rel: string, depth: number): void => {
      const names = guard(() => ctx.fs.readdir(abs)).sort(cmp);
      for (const name of names) {
        if (visitor.leaveOut?.(name, names, abs)) continue;
        const p = join(abs, name);
        if (underExclude(p, ctx.excludes)) continue;
        seen();
        const st = guard(() => ctx.fs.lstat(p));
        const r = rel === "" ? name : `${rel}/${name}`;
        if (st.kind === "link") out.skipped.links++;
        else if (st.kind === "dir") {
          if (st.dev !== top.dev) { out.skipped.others++; continue; }
          if (depth + 1 > ctx.limits.max_depth) throw new DatasetError("depth-limit");
          walk(p, r, depth + 1);
        } else if (st.kind === "file") visitor.file({ abs: p, rel: r, stat: st, dir: [] }, `${base}/${r}`);
        else out.skipped.others++;
      }
    };
    walk(source, "", 0);
  });
}

export interface Copied { bytes: number; sha256: string; lines: number }

/**
 * Copies a regular file through one descriptor. `committed` decides how much of what was read is kept (the whole of it
 * for a plain copy). Returns null when the file changed under the copy, after which nothing of it is left in the staging.
 */
export function copyOnce(ctx: MethodContext, f: Found, dest: string, mode: "whole" | "prefix"): (Copied & { tail: number }) | null {
  const { fs, stage } = ctx;
  const fd = guard(() => fs.openRead(f.abs));
  const staged = { file: null as ReturnType<Stage["openFile"]> | null };
  try {
    const st0 = guard(() => fs.fstat(fd));
    if (st0.kind !== "file") throw new DatasetError("source-changed");
    staged.file = stage.openFile(dest);
    const hash = createHash("sha256");
    const buf = new Uint8Array(CHUNK);
    let pos = 0;
    let kept = 0;
    let lines = 0;
    let pending: Buffer = Buffer.alloc(0);
    const limit = st0.size;
    for (;;) {
      const want = Math.min(CHUNK, limit - pos);
      if (want <= 0) break;
      const n = guard(() => fs.read(fd, buf, want, pos));
      if (n === 0) break;
      pos += n;
      if (mode === "whole") { hash.update(buf.subarray(0, n)); staged.file.write(buf, n); kept += n; continue; }
      const chunk = Buffer.concat([pending, Buffer.from(buf.subarray(0, n))]);
      const nl = chunk.lastIndexOf(10);
      if (nl < 0) { pending = chunk; continue; }
      const keep = chunk.subarray(0, nl + 1);
      for (let i = keep.indexOf(10); i >= 0; i = keep.indexOf(10, i + 1)) lines++;
      hash.update(keep);
      staged.file.write(keep, keep.length);
      kept += keep.length;
      pending = Buffer.from(chunk.subarray(nl + 1));
    }
    const st1 = guard(() => fs.fstat(fd));
    const changed = mode === "whole"
      ? st1.size !== st0.size || st1.mtimeMs !== st0.mtimeMs || pos !== st0.size
      : st1.size < st0.size || pos < st0.size;
    if (changed) { staged.file.abort(); staged.file = null; if (mode === "prefix") throw new DatasetError("source-changed"); return null; }
    staged.file.close();
    staged.file = null;
    return { bytes: kept, sha256: hash.digest("hex"), lines, tail: mode === "prefix" ? pending.length : 0 };
  } finally {
    if (staged.file !== null) { try { staged.file.abort(); } catch { /* the staging is removed whole */ } }
    try { fs.close(fd); } catch { /* the descriptor is gone */ }
  }
}

/** The plain copy, tried at most `file_attempts` times. */
export function copyRegular(ctx: MethodContext, f: Found, dest: string, out: MethodOutput, mode: "whole" | "prefix" = "whole"): Copied & { tail: number } {
  for (let attempt = 0; attempt < ctx.limits.file_attempts; attempt++) {
    const r = copyOnce(ctx, f, dest, mode);
    if (r !== null) {
      out.files.push({ path: dest, bytes: r.bytes, sha256: r.sha256 });
      out.counts.files++;
      out.counts.bytes += r.bytes;
      return r;
    }
  }
  throw new DatasetError("source-changed");
}

export function finish(out: MethodOutput): MethodOutput {
  out.files.sort((a, b) => cmp(a.path, b.path));
  out.incomplete_tails.sort((a, b) => cmp(a.path, b.path));
  return out;
}
