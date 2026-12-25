// The layout of a restored set as a scheduler state directory, held (spec 457 AC-10). It reads a set that `restoreSet`
// verified and writes under an empty target, the recovery hold first. It releases nothing and starts nothing; its result
// holds no path.
import { createHash } from "node:crypto";
import { basename, dirname, join } from "node:path";
import type { CaptureFs } from "./capture-fs.ts";
import type { Catalog } from "./catalog.ts";
import { parseManifest } from "./manifest.ts";
import { parseCheckpointDoc, type CheckpointDoc } from "./method-writer-checkpoint.ts";

export interface LayoutDeps { fs: CaptureFs; now: () => number }
export interface LayoutRequest { set: string; catalog: Catalog; target: string; point: string }
export type LayoutResult =
  | { outcome: "refused"; code: "target-invalid" | "catalog-mismatch" | "generation-mismatch" }
  | { outcome: "invalid"; code: "path-escape" | "digest" | "layout" }
  | { outcome: "held"; files: number; bytes: number; datasets: number; skipped_datasets: number };

const STATE_ROOT = "scheduler-state";
const errCode = (e: unknown): string => (typeof e === "object" && e !== null && typeof (e as { code?: unknown }).code === "string" ? (e as { code: string }).code : "");
const absOk = (p: unknown): p is string => typeof p === "string" && p.startsWith("/") && !p.includes("\0") && !p.split("/").some((s) => s === "." || s === "..");
const within = (outer: string, inner: string): boolean => inner === outer || inner.startsWith(outer.endsWith("/") ? outer : `${outer}/`);
const safeRel = (p: string): boolean => p !== "" && !p.startsWith("/") && !p.includes("\0") && p.split("/").every((s) => s !== "" && s !== "." && s !== "..");
const sha = (b: Uint8Array): string => createHash("sha256").update(b).digest("hex");
const iso = (ms: number): string => `${new Date(ms).toISOString().slice(0, 19)}Z`;

export function layoutSchedulerState(deps: LayoutDeps, request: LayoutRequest): LayoutResult {
  const { fs } = deps;
  const { set, catalog, target, point } = request;
  const refuse = (code: "target-invalid" | "catalog-mismatch" | "generation-mismatch"): LayoutResult => ({ outcome: "refused", code });

  if (!absOk(target) || !absOk(set) || within(set, target) || within(target, set)) return refuse("target-invalid");
  let targetExists = true;
  try {
    const st = fs.lstat(target);
    if (st.kind !== "dir" || fs.readdir(target).length > 0) return refuse("target-invalid");
  } catch (e) {
    if (errCode(e) !== "ENOENT") throw e;
    targetExists = false;
  }

  let manifest;
  try { manifest = parseManifest(Buffer.from(fs.readFile(join(set, "manifest.json"))).toString("utf8")); } catch { manifest = null; }
  if (manifest === null || manifest.plan.catalog_version !== catalog.version) return refuse("catalog-mismatch");

  let generation: CheckpointDoc | null = null;
  let first: Uint8Array | null = null;
  for (const d of manifest.datasets.filter((x) => x.snapshot === "writer-checkpoint")) {
    let bytes: Uint8Array;
    try { bytes = fs.readFile(join(set, "data", d.id, "checkpoint.json")); } catch { return refuse("generation-mismatch"); }
    const doc = parseCheckpointDoc(Buffer.from(bytes).toString("utf8"));
    if (doc === null) return refuse("generation-mismatch");
    if (first !== null && Buffer.compare(Buffer.from(first), Buffer.from(bytes)) !== 0) return refuse("generation-mismatch");
    first = bytes;
    generation = doc;
  }

  const made = new Set<string>([target]);
  const ensureDir = (dir: string): void => {
    if (made.has(dir)) return;
    ensureDir(dirname(dir));
    try { fs.mkdir(dir); } catch (e) { if (errCode(e) !== "EEXIST") throw e; }
    made.add(dir);
  };
  if (!targetExists) { try { fs.mkdir(target); } catch (e) { if (errCode(e) !== "EEXIST") throw e; } }

  const write = (path: string, data: Uint8Array): void => {
    const fd = fs.createExclusive(path);
    try { fs.write(fd, data, data.length); } finally { fs.close(fd); }
  };

  // The hold is the first write.
  const hold = {
    format: "panelator-recovery-hold", version: 1, since: iso(deps.now()), point,
    generation: generation?.generation ?? null, checkpoint_at: generation?.at ?? null, positions: generation?.positions ?? [],
  };
  write(join(target, "recovery-hold.json"), Buffer.from(`${JSON.stringify(hold, null, 2)}\n`));

  let files = 0, bytes = 0, restored = 0, skipped = 0;
  for (const d of manifest.datasets) {
    const cat = catalog.datasets.find((x) => x.id === d.id);
    const matches = cat === undefined ? [] : cat.match.filter((m) => m.root === STATE_ROOT);
    if (matches.length === 0) { skipped++; continue; }
    const prefix = `data/${d.id}/`;
    const groups = new Map<number, Array<{ rest: string; path: string; bytes: number; sha256: string }>>();
    for (const f of d.files) {
      if (!f.path.startsWith(prefix)) return { outcome: "invalid", code: "layout" };
      const m = /^(\d+)\/(.+)$/.exec(f.path.slice(prefix.length));
      if (m === null) { if (f.path === `${prefix}checkpoint.json`) continue; return { outcome: "invalid", code: "layout" }; }
      const i = Number(m[1]);
      if (i >= matches.length || !safeRel(m[2]!)) return { outcome: "invalid", code: "layout" };
      if (!groups.has(i)) groups.set(i, []);
      groups.get(i)!.push({ rest: m[2]!, path: f.path, bytes: f.bytes, sha256: f.sha256 });
    }
    for (const [i, list] of groups) {
      const matchPath = matches[i]!.path;
      if (!safeRel(matchPath)) return { outcome: "invalid", code: "path-escape" };
      const isFile = list.length === 1 && list[0]!.rest === basename(matchPath);
      for (const f of list) {
        const rel = isFile ? matchPath : `${matchPath}/${f.rest}`;
        if (!safeRel(rel)) return { outcome: "invalid", code: "path-escape" };
        const dest = join(target, rel);
        if (!within(target, dest) || dest === target) return { outcome: "invalid", code: "path-escape" };
        let data: Uint8Array;
        try { data = fs.readFile(join(set, f.path)); } catch (e) { if (errCode(e) === "") throw e; return { outcome: "invalid", code: "digest" }; }
        if (data.length !== f.bytes || sha(data) !== f.sha256) return { outcome: "invalid", code: "digest" };
        ensureDir(dirname(dest));
        write(dest, data);
        const back = fs.readFile(dest);
        if (back.length !== f.bytes || sha(back) !== f.sha256) return { outcome: "invalid", code: "digest" };
        files++;
        bytes += f.bytes;
      }
    }
    restored++;
  }
  return { outcome: "held", files, bytes, datasets: restored, skipped_datasets: skipped };
}
