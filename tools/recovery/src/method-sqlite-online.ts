// The `sqlite-online` method (spec 449 AC-9): a database is snapshotted with `VACUUM INTO` on a read-only connection,
// into a staging name the engine generates, then checked. The paged backup starts again whenever another connection
// writes; `VACUUM INTO` reads in one transaction, so its end is bounded. The only engine file that imports node:sqlite.
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { RunError } from "./stage.ts";
import { DatasetError, copyRegular, emptyOutput, finish, guard, walkSources, type Found, type Method, type MethodContext, type MethodOutput, type SchemaInfo } from "./method.ts";

const HEADER = Buffer.from("SQLite format 3\0");
const BUSY_MS = 200;
const SIDECARS = ["-wal", "-shm", "-journal"];

function isSqlite(ctx: MethodContext, abs: string): boolean {
  const fd = guard(() => ctx.fs.openRead(abs));
  try {
    const buf = new Uint8Array(16);
    const n = guard(() => ctx.fs.read(fd, buf, 16, 0));
    return n === 16 && Buffer.from(buf).equals(HEADER);
  } finally { try { ctx.fs.close(fd); } catch { /* gone */ } }
}

const quote = (name: string): string => `"${name.replaceAll('"', '""')}"`;
const busy = (e: unknown): boolean => /locked|busy/i.test(String((e as { message?: unknown })?.message ?? ""));
// SQLite's result codes for a write the file system refuses: READONLY, FULL, CANTOPEN. The source's connection is
// read-only and was read before the snapshot began, so during `VACUUM INTO` these are about the target in the staging.
const TARGET_REFUSED = [8, 13, 14];

/**
 * What a failed `VACUUM INTO` is, after the source was read: `busy` to try again, a refused staging write (the run's
 * failure, spec 449 AC-12), or a source that cannot be read.
 */
export function vacuumFailure(e: unknown): "busy" | "staging-write-failed" | "source-denied" {
  if (busy(e)) return "busy";
  const code = (e as { errcode?: unknown } | null)?.errcode;
  return typeof code === "number" && TARGET_REFUSED.includes(code & 0xff) ? "staging-write-failed" : "source-denied";
}

/**
 * An upper bound of the snapshot's size: every page of the database is in the main file or in its write-ahead log, and
 * the snapshot is a compacted copy of those pages. Read just before the snapshot, not at the walk.
 */
function upperBound(ctx: MethodContext, abs: string): number {
  const main = guard(() => ctx.fs.lstat(abs)).size;
  let wal = 0;
  try { const st = ctx.fs.lstat(`${abs}-wal`); if (st.kind === "file") wal = st.size; } catch { /* no log: rollback-journal mode */ }
  return main + wal;
}

/** Checks the staged snapshot and reads what the manifest records of it. */
function inspect(path: string): SchemaInfo | null {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const check = db.prepare("PRAGMA integrity_check").all() as Array<Record<string, unknown>>;
    if (check.length !== 1 || Object.values(check[0]!)[0] !== "ok") return null;
    const uv = (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
    const sqls = (db.prepare("SELECT sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY name, type").all() as Array<{ sql: string }>).map((r) => r.sql);
    const names = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string }>).map((r) => r.name);
    const tables = names.map((name) => ({ name, rows: Number((db.prepare(`SELECT count(*) AS n FROM ${quote(name)}`).get() as { n: number | bigint }).n) }));
    return { path: "", user_version: uv, schema_sha256: createHash("sha256").update(sqls.join("\n")).digest("hex"), tables };
  } finally { db.close(); }
}

export interface RestoredDatabase {
  /** `PRAGMA integrity_check` answered the single row `ok`. */
  integrity_ok: boolean;
  /** The rows of `PRAGMA foreign_key_check`. */
  foreign_key_violations: number;
  user_version: number;
  schema_sha256: string;
  tables: Array<{ name: string; rows: number }>;
}

/**
 * What a drill compares of a restored database (spec 465 AC-7), read through an immutable read-only connection, so that
 * no `-wal`, `-shm` or journal file appears beside it and no byte changes. A file that cannot be read as a database is
 * `null`: the caller reports it as corrupt.
 */
export function readRestoredDatabase(path: string): RestoredDatabase | null {
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(`${pathToFileURL(path).href}?immutable=1`, { readOnly: true });
    const check = db.prepare("PRAGMA integrity_check").all() as Array<Record<string, unknown>>;
    const integrity_ok = check.length === 1 && Object.values(check[0]!)[0] === "ok";
    if (!integrity_ok) return { integrity_ok, foreign_key_violations: 0, user_version: 0, schema_sha256: "", tables: [] };
    const fk = (db.prepare("PRAGMA foreign_key_check").all() as unknown[]).length;
    const uv = (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
    const sqls = (db.prepare("SELECT sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY name, type").all() as Array<{ sql: string }>).map((r) => r.sql);
    const names = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string }>).map((r) => r.name);
    const tables = names.map((name) => ({ name, rows: Number((db!.prepare(`SELECT count(*) AS n FROM ${quote(name)}`).get() as { n: number | bigint }).n) }));
    return { integrity_ok, foreign_key_violations: fk, user_version: uv, schema_sha256: createHash("sha256").update(sqls.join("\n")).digest("hex"), tables };
  } catch { return null; } finally { try { db?.close(); } catch { /* closed */ } }
}

function snapshot(ctx: MethodContext, f: Found, dest: string, out: MethodOutput): void {
  const { stage, fs } = ctx;
  // Set aside before anything is written (AC-12): the tool, not the stage, writes the snapshot, so a snapshot that
  // could pass the limit is not begun.
  const reserved = upperBound(ctx, f.abs);
  stage.reserve(reserved);
  let tmp: string | null = null;
  try {
    tmp = stage.createTmp();
    let lastBusy = false;
    let done = false;
    for (let attempt = 0; attempt < ctx.limits.file_attempts && !done; attempt++) {
      let db: DatabaseSync | null = null;
      try {
        let reading = true;
        try {
          db = new DatabaseSync(f.abs, { readOnly: true, timeout: BUSY_MS });
          db.prepare("PRAGMA schema_version").get();
          reading = false;
          db.prepare("VACUUM INTO ?").run(tmp);
        } catch (e) {
          const what = reading ? (busy(e) ? "busy" : "source-denied") : vacuumFailure(e);
          if (what === "staging-write-failed") throw new RunError(what);
          if (what === "source-denied") throw new DatasetError(what);
          throw e;
        }
        done = true;
      } catch (e) {
        if (e instanceof DatasetError || e instanceof RunError) throw e;
        lastBusy = true;
        // The target must be empty for the next attempt.
        fs.unlink(tmp);
        const fd = fs.createExclusive(tmp);
        fs.close(fd);
      } finally { try { db?.close(); } catch { /* closed */ } }
    }
    if (!done) { void lastBusy; throw new DatasetError("source-busy"); }
    let info: SchemaInfo | null;
    try { info = inspect(tmp); } catch { info = null; }
    if (info === null) throw new DatasetError("snapshot-invalid");
    const size = stage.adopt(tmp, dest, reserved);
    tmp = null;
    // The digest of the staged file: read back through the capture's file system.
    const hash = createHash("sha256");
    const fd = guard(() => fs.openRead(stage.pathOf(dest)));
    try {
      const buf = new Uint8Array(64 * 1024);
      for (let pos = 0; ; ) { const n = fs.read(fd, buf, buf.length, pos); if (n === 0) break; pos += n; hash.update(buf.subarray(0, n)); }
    } finally { fs.close(fd); }
    info.path = dest;
    (out.schema ??= []).push(info);
    out.files.push({ path: dest, bytes: size, sha256: hash.digest("hex") });
    out.counts.files++;
    out.counts.bytes += size;
    out.counts.rows = (out.counts.rows ?? 0) + info.tables.reduce((a, t) => a + t.rows, 0);
  } finally {
    if (tmp !== null) { try { stage.dropTmp(tmp, reserved); } catch { /* removed with the staging */ } }
  }
}

export const sqliteOnline: Method = {
  consistency: "online-snapshot",
  incomplete_tail: "none",
  run(ctx) {
    const out = emptyOutput();
    const dbCache = new Map<string, boolean>();
    const isDb = (abs: string): boolean => { let v = dbCache.get(abs); if (v === undefined) { v = isSqlite(ctx, abs); dbCache.set(abs, v); } return v; };
    walkSources(ctx, out, {
      leaveOut(name, listing, dir) {
        const suffix = SIDECARS.find((s) => name.endsWith(s) && name.length > s.length);
        if (suffix === undefined) return false;
        const owner = name.slice(0, -suffix.length);
        if (!listing.includes(owner)) return false;
        try { return ctx.fs.lstat(`${dir}/${owner}`).kind === "file" && isDb(`${dir}/${owner}`); } catch { return false; }
      },
      file(f, dest) {
        if (f.stat.size >= 16 && isDb(f.abs)) snapshot(ctx, f, dest, out);
        else copyRegular(ctx, f, dest, out);
      },
    });
    out.counts.rows ??= 0;
    return finish(out);
  },
};
