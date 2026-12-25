// The checks of a restored set beyond its digests (spec 465 AC-7 to AC-11). Each is a `Check` of drill.ts. A check that
// needs another package (the scheduler's reading of a hold, a register's loader) is bound by the caller. Nothing here
// starts a process but git, through the runner a check is given.
import { join } from "node:path";
import type { CaptureFs } from "./capture-fs.ts";
import type { Catalog } from "./catalog.ts";
import type { Check, CheckContext, CheckResult } from "./drill.ts";
import { readExport } from "./hosting-export.ts";
import type { GitRunner } from "./git-run.ts";
import { restoreGitArchive } from "./git-restore.ts";
import type { ManifestDataset } from "./manifest.ts";
import { readRestoredDatabase } from "./method-sqlite-online.ts";
import { layoutSchedulerState } from "./restore-layout.ts";

const pass = (): CheckResult => ({ status: "passed", codes: [] });
const result = (codes: Set<string> | string[]): CheckResult => { const c = [...codes]; return c.length === 0 ? pass() : { status: "failed", codes: c }; };
const dirOf = (ctx: CheckContext): string => join(ctx.set, "data", ctx.dataset.id);

/** SQLite: integrity, relationships, schema and row counts of every restored database against the manifest (AC-7). */
export function sqliteCheck(): Check {
  return {
    name: "sqlite",
    applies: (d) => d.snapshot === "sqlite-online",
    run(ctx) {
      const codes = new Set<string>();
      for (const want of ctx.dataset.schema ?? []) {
        const got = readRestoredDatabase(join(ctx.set, want.path));
        if (got === null || !got.integrity_ok) { codes.add("sqlite-corrupt"); continue; }
        if (got.foreign_key_violations > 0) codes.add("sqlite-relations");
        if (got.user_version !== want.user_version || got.schema_sha256 !== want.schema_sha256) codes.add("schema-mismatch");
        const rows = (ts: Array<{ name: string; rows: number }>): string => JSON.stringify(ts.map((t) => [t.name, t.rows]));
        if (rows(got.tables) !== rows(want.tables)) codes.add("count-mismatch");
      }
      return result(codes);
    },
  };
}

const CHUNK = 64 * 1024;

/** Reads a file through `fs` in chunks, calling `line` for each complete line; answers whether the file is empty or ends with a newline. */
function eachLine(fs: CaptureFs, path: string, line: (text: string) => void): boolean {
  const fd = fs.openRead(path);
  try {
    const buf = new Uint8Array(CHUNK);
    let pending: Buffer = Buffer.alloc(0);
    let last = 10;
    let any = false;
    for (let pos = 0; ; ) {
      const n = fs.read(fd, buf, buf.length, pos);
      if (n === 0) break;
      pos += n; any = true; last = buf[n - 1]!;
      let chunk: Buffer = Buffer.concat([pending, Buffer.from(buf.subarray(0, n))]);
      let nl: number;
      while ((nl = chunk.indexOf(10)) >= 0) { line(chunk.subarray(0, nl).toString("utf8")); chunk = chunk.subarray(nl + 1); }
      pending = Buffer.from(chunk);
    }
    return !any || last === 10;
  } finally { fs.close(fd); }
}

/** JSONL: complete tail, each line an object, the manifest's line count, and a named field in order within a file (AC-8). */
export function jsonlCheck(order: Record<string, string>): Check {
  return {
    name: "jsonl",
    applies: (d) => d.snapshot === "jsonl-prefix",
    run(ctx) {
      const codes = new Set<string>();
      const field = Object.prototype.hasOwnProperty.call(order, ctx.dataset.id) ? order[ctx.dataset.id]! : null;
      let lines = 0;
      for (const f of ctx.dataset.files.filter((x) => x.path.endsWith(".jsonl"))) {
        let prev: number | string | null = null;
        const complete = eachLine(ctx.fs, join(ctx.set, f.path), (text) => {
          lines++;
          let v: unknown;
          try { v = JSON.parse(text); } catch { codes.add("line-invalid"); return; }
          if (typeof v !== "object" || v === null || Array.isArray(v)) { codes.add("line-invalid"); return; }
          if (field === null) return;
          const cur = (v as Record<string, unknown>)[field];
          if (typeof cur !== "number" && typeof cur !== "string") { codes.add("order-broken"); return; }
          if (prev !== null && (typeof prev !== typeof cur || cur < prev)) codes.add("order-broken");
          prev = cur;
        });
        if (!complete) codes.add("tail-incomplete");
      }
      if (ctx.dataset.counts.lines !== undefined && lines !== ctx.dataset.counts.lines) codes.add("count-mismatch");
      return result(codes);
    },
  };
}

/** Git: the archive restored into the scratch directory, fsck'd and its refs compared, by spec 458's restore (AC-9). */
export function gitCheck(deps: { runner: GitRunner; path: string }): Check {
  return {
    name: "git",
    applies: (d) => d.snapshot === "git-bundle",
    run(ctx) {
      const r = restoreGitArchive({ fs: ctx.fs, runner: deps.runner, path: deps.path }, { dir: dirOf(ctx), target: ctx.scratch });
      if (r.status !== "verified") return { status: "failed", codes: r.codes.length > 0 ? r.codes : ["failed"] };
      return r.refs.length > 0 ? pass() : { status: "failed", codes: ["no-refs"] };
    },
  };
}

/** The hosting export: read back and complete (AC-9). */
export function exportCheck(): Check {
  return {
    name: "export",
    applies: (d) => d.snapshot === "export",
    run(ctx) {
      const r = readExport(ctx.fs, dirOf(ctx));
      if (r.status !== "verified") return { status: "failed", codes: [`export-${r.status}`] };
      return r.doc.complete ? pass() : { status: "failed", codes: ["export-incomplete"] };
    },
  };
}

/** Attachments a dataset's own documents refer to must be files of the dataset (AC-10). The reader is the caller's. */
export function referenceCheck(deps: { dataset: string; read: (fs: CaptureFs, dir: string) => Array<{ sha256: string }> | null | Promise<Array<{ sha256: string }> | null> }): Check {
  return {
    name: "references",
    applies: (d) => d.id === deps.dataset,
    async run(ctx) {
      const refs = await deps.read(ctx.fs, dirOf(ctx));
      if (refs === null) return { status: "failed", codes: ["references-unreadable"] };
      const have = new Set(ctx.dataset.files.map((f) => f.sha256));
      return refs.some((r) => !have.has(r.sha256)) ? { status: "failed", codes: ["reference-missing"] } : pass();
    },
  };
}

/**
 * A scheduler's state laid out held, then handed to the caller's `after` (AC-11). It applies to the first dataset of
 * the manifest that the catalog matches under the root kind `scheduler-state` and to no other, so one check object
 * serves one drill, and the drill must ask `applies` in the manifest's order. The state that was laid out is removed
 * again, the hold last and never before the files it holds back.
 */
export function schedulerLayoutCheck(deps: { catalog: Catalog; now: () => number; after?: (target: string) => CheckResult | Promise<CheckResult> }): Check {
  let first: string | null = null;
  return {
    name: "scheduler-layout",
    applies(d: ManifestDataset): boolean {
      if (first === null && deps.catalog.datasets.some((c) => c.id === d.id && c.match.some((m) => m.root === "scheduler-state"))) first = d.id;
      return first === d.id;
    },
    async run(ctx) {
      const target = join(ctx.scratch, "state");
      const laid = layoutSchedulerState({ fs: ctx.fs, now: deps.now }, { set: ctx.set, catalog: deps.catalog, target, point: ctx.manifest.run });
      try {
        if (laid.outcome !== "held") return { status: "failed", codes: [laid.code] };
        return deps.after === undefined ? pass() : await deps.after(target);
      } finally { unlay(ctx.fs, target, target); }
    },
  };
}

/** Removes everything under `dir` except the hold at the top of `top`, files before the directories that hold them. */
function unlay(fs: CaptureFs, top: string, dir: string): void {
  let names: string[];
  try { names = fs.readdir(dir); } catch { return; }
  for (const n of names) {
    const p = join(dir, n);
    try {
      if (fs.lstat(p).kind === "dir") { unlay(fs, top, p); fs.rmdir(p); }
      else if (!(dir === top && n === "recovery-hold.json")) fs.unlink(p);
    } catch { /* the drill's own removal reports what is left */ }
  }
}
