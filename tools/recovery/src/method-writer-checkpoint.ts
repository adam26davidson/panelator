// The `writer-checkpoint` method (spec 457 AC-6). The scheduler's own export is the source: this method copies the files
// of an export directory and reads nothing under the live state root, which it is only told the name of. The document's
// form is written again here; nothing is imported from the scheduler (spec 449 AC-3, spec 457 AC-16).
import { createHash } from "node:crypto";
import { basename, join } from "node:path";
import type { CaptureFs } from "./capture-fs.ts";
import { DatasetError, emptyOutput, finish, type Method, type MethodContext, type MethodOutput } from "./method.ts";

export interface WriterCheckpointBinding {
  /** The scheduler's state root the export was made from. */
  root: string;
  /** The directory of the export. */
  export: string;
  /** Milliseconds since the epoch. */
  now: () => number;
  max_age_s: number;
}

export interface CheckpointDoc {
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

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const keysAre = (o: Record<string, unknown>, keys: string[]): boolean => { const k = Object.keys(o); return k.length === keys.length && keys.every((x) => k.includes(x)); };
const relOk = (p: unknown): p is string => typeof p === "string" && p !== "" && !p.startsWith("/") && !p.includes("\0") && p.split("/").every((s) => s !== "" && s !== "." && s !== "..");
const nat = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
const list = <T>(v: unknown, f: (x: unknown) => x is T): v is T[] => Array.isArray(v) && v.every(f);

/** The document when it has the form of spec 457 AC-4, else null. */
export function parseCheckpointDoc(text: string): CheckpointDoc | null {
  let v: unknown;
  try { v = JSON.parse(text); } catch { return null; }
  if (!isObj(v) || !keysAre(v, ["format", "version", "generation", "at", "attempts", "paths", "files", "positions", "incomplete_tails", "skipped", "complete"])) return null;
  if (v.format !== "panelator-scheduler-checkpoint" || v.version !== 1 || v.complete !== true) return null;
  if (typeof v.generation !== "string" || v.generation === "") return null;
  if (typeof v.at !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(v.at) || Number.isNaN(Date.parse(v.at))) return null;
  if (!nat(v.attempts) || v.attempts < 1) return null;
  const pathEntry = (x: unknown): x is { path: string; present: boolean } => isObj(x) && keysAre(x, ["path", "present"]) && relOk(x.path) && typeof x.present === "boolean";
  const sized = (x: unknown): x is { path: string; bytes: number } => isObj(x) && keysAre(x, ["path", "bytes"]) && relOk(x.path) && nat(x.bytes);
  const filed = (x: unknown): x is { path: string; bytes: number; sha256: string } => isObj(x) && keysAre(x, ["path", "bytes", "sha256"]) && relOk(x.path) && nat(x.bytes) && typeof x.sha256 === "string" && /^[0-9a-f]{64}$/.test(x.sha256);
  if (!list(v.paths, pathEntry) || !list(v.files, filed) || !list(v.positions, sized) || !list(v.incomplete_tails, sized)) return null;
  const s = v.skipped;
  if (!isObj(s) || !keysAre(s, ["links", "others", "in_flight"]) || !nat(s.links) || !nat(s.others) || !nat(s.in_flight)) return null;
  return {
    format: "panelator-scheduler-checkpoint", version: 1, generation: v.generation, at: v.at, attempts: v.attempts,
    paths: v.paths.map((x) => ({ path: x.path, present: x.present })), files: v.files.map((x) => ({ path: x.path, bytes: x.bytes, sha256: x.sha256 })),
    positions: v.positions.map((x) => ({ path: x.path, bytes: x.bytes })), incomplete_tails: v.incomplete_tails.map((x) => ({ path: x.path, bytes: x.bytes })),
    skipped: { links: s.links, others: s.others, in_flight: s.in_flight }, complete: true,
  };
}

const absOk = (p: unknown): p is string => typeof p === "string" && p.startsWith("/") && !p.includes("\0") && !p.split("/").some((s) => s === "." || s === "..");
const within = (outer: string, inner: string): boolean => inner === outer || inner.startsWith(outer.endsWith("/") ? outer : `${outer}/`);
const invalid = (): never => { throw new DatasetError("snapshot-invalid"); };
const sha = (b: Uint8Array): string => createHash("sha256").update(b).digest("hex");

/** The bytes of a regular file of the export; anything else, or any error of reading it, is an invalid snapshot. */
function readRegular(fs: CaptureFs, path: string): Uint8Array {
  try {
    if (fs.lstat(path).kind !== "file") return invalid();
    return fs.readFile(path);
  } catch (e) {
    if (e instanceof DatasetError) throw e;
    return invalid();
  }
}

/** The regular files under an export path, as paths relative to `<export>/files`; none when the path is absent. */
function filesUnder(fs: CaptureFs, base: string, rel: string): string[] {
  let st;
  try { st = fs.lstat(join(base, rel)); } catch (e) { if ((e as { code?: string }).code === "ENOENT") return []; return invalid(); }
  if (st.kind === "file") return [rel];
  if (st.kind !== "dir") return [];
  const out: string[] = [];
  try { for (const n of fs.readdir(join(base, rel)).sort()) out.push(...filesUnder(fs, base, `${rel}/${n}`)); } catch (e) { if (e instanceof DatasetError) throw e; return invalid(); }
  return out;
}

export function writerCheckpoint(binding: WriterCheckpointBinding): Method {
  const { root, export: exp } = binding;
  if (!absOk(root) || !absOk(exp)) throw new Error("writerCheckpoint: root and export must be absolute paths without . or .. segments");
  if (within(root, exp) || within(exp, root)) throw new Error("writerCheckpoint: root and export must not overlap");
  if (!Number.isInteger(binding.max_age_s) || binding.max_age_s <= 0) throw new Error("writerCheckpoint: max_age_s must be a positive integer");
  return {
    consistency: "owner-checkpoint",
    incomplete_tail: "none",
    run(ctx: MethodContext): MethodOutput {
      const { fs, stage, id } = ctx;
      const docBytes = readRegular(fs, join(exp, "checkpoint.json"));
      const doc = parseCheckpointDoc(Buffer.from(docBytes).toString("utf8"));
      if (doc === null) return invalid();
      const at = Date.parse(doc.at);
      const now = binding.now();
      if (at > now || now - at > binding.max_age_s * 1000) return invalid();
      const listed = new Map(doc.files.map((f) => [f.path, f]));
      const base = join(exp, "files");
      // The whole export is checked against the document, so a corrupted entry fails every dataset.
      for (const e of doc.paths) for (const p of filesUnder(fs, base, e.path)) if (!listed.has(p)) return invalid();
      for (const f of doc.files) {
        const data = readRegular(fs, join(base, f.path));
        if (data.length !== f.bytes || sha(data) !== f.sha256) return invalid();
      }
      const plan: Array<{ dest: string; data: Uint8Array; sha256: string }> = [];
      ctx.sources.forEach((source, i) => {
        if (!within(root, source) || source === root) return invalid();
        const rel = source.slice(root.length).replace(/^\/+/, "");
        const entry = doc.paths.find((p) => p.path === rel);
        if (entry === undefined) return invalid();
        const under = (p: string): boolean => p === rel || p.startsWith(`${rel}/`);
        for (const p of filesUnder(fs, base, rel)) if (!listed.has(p)) return invalid();
        if (!entry.present) { if (doc.files.some((f) => under(f.path))) return invalid(); return; }
        for (const f of doc.files.filter((x) => under(x.path))) {
          const data = readRegular(fs, join(base, f.path));
          if (data.length !== f.bytes || sha(data) !== f.sha256) return invalid();
          const tail = f.path === rel ? basename(rel) : f.path.slice(rel.length + 1);
          plan.push({ dest: `data/${id}/${i}/${tail}`, data, sha256: f.sha256 });
        }
      });
      const out = emptyOutput();
      for (const p of plan) {
        const file = stage.openFile(p.dest);
        file.write(p.data, p.data.length);
        file.close();
        out.files.push({ path: p.dest, bytes: p.data.length, sha256: p.sha256 });
      }
      const dest = `data/${id}/checkpoint.json`;
      const file = stage.openFile(dest);
      file.write(docBytes, docBytes.length);
      file.close();
      out.files.push({ path: dest, bytes: docBytes.length, sha256: sha(docBytes) });
      out.counts.files = out.files.length;
      out.counts.bytes = out.files.reduce((a, f) => a + f.bytes, 0);
      return finish(out);
    },
  };
}
