// The private manifest of a set (spec 449 AC-11). It is written at the root of the set and stored with the data, so it is
// encrypted by the repository and exists in plain text only in the staging.
import type { ManifestFile, SchemaInfo } from "./method.ts";

export const MANIFEST_FORMAT = "panelator-recovery-manifest";

export interface ManifestDataset {
  id: string; snapshot: string; privacy: string; priority: string;
  counts: { files: number; bytes: number; lines?: number; rows?: number };
  schema: SchemaInfo[] | null;
  files: ManifestFile[];
  incomplete_tails: Array<{ path: string; bytes: number }>;
  skipped: { links: number; others: number };
}
export interface Manifest {
  format: typeof MANIFEST_FORMAT; version: 1; run: string; checkpoint: string;
  plan: { policy_version: number; catalog_version: number; generated_at: string };
  repository: { kind: string; version: string };
  datasets: ManifestDataset[];
  complete: true;
}

export const iso = (ms: number): string => `${new Date(ms).toISOString().slice(0, 19)}Z`;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const nat = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
const str = (v: unknown): v is string => typeof v === "string";

/** The manifest in the fixed key order, as the bytes that are written. */
export function manifestText(m: Manifest): string {
  const ordered = {
    format: m.format, version: m.version, run: m.run, checkpoint: m.checkpoint,
    plan: { policy_version: m.plan.policy_version, catalog_version: m.plan.catalog_version, generated_at: m.plan.generated_at },
    repository: { kind: m.repository.kind, version: m.repository.version },
    datasets: m.datasets.map((d) => ({
      id: d.id, snapshot: d.snapshot, privacy: d.privacy, priority: d.priority, counts: d.counts, schema: d.schema,
      files: d.files.map((f) => ({ path: f.path, bytes: f.bytes, sha256: f.sha256 })), incomplete_tails: d.incomplete_tails, skipped: d.skipped,
    })),
    complete: m.complete,
  };
  return `${JSON.stringify(ordered, null, 2)}\n`;
}

/** The manifest when it has the form of AC-11, else null. */
export function parseManifest(text: string): Manifest | null {
  let j: unknown;
  try { j = JSON.parse(text); } catch { return null; }
  if (!isObj(j) || j.format !== MANIFEST_FORMAT || j.version !== 1 || !str(j.run) || !str(j.checkpoint) || j.complete !== true) return null;
  const p = j.plan, r = j.repository;
  if (!isObj(p) || !isObj(r) || !str(r.kind) || !str(r.version) || !str(p.generated_at) || typeof p.policy_version !== "number" || typeof p.catalog_version !== "number") return null;
  if (!Array.isArray(j.datasets)) return null;
  for (const d of j.datasets as unknown[]) {
    if (!isObj(d) || !str(d.id) || !str(d.snapshot) || !str(d.privacy) || !str(d.priority) || !isObj(d.counts) || !nat(d.counts.files) || !nat(d.counts.bytes)) return null;
    if (!Array.isArray(d.files) || !Array.isArray(d.incomplete_tails) || !isObj(d.skipped) || !(d.schema === null || Array.isArray(d.schema))) return null;
    for (const f of d.files as unknown[]) if (!isObj(f) || !str(f.path) || !nat(f.bytes) || !str(f.sha256) || !/^[0-9a-f]{64}$/.test(f.sha256)) return null;
    for (const t of d.incomplete_tails as unknown[]) if (!isObj(t) || !str(t.path) || !nat(t.bytes)) return null;
  }
  return j as unknown as Manifest;
}

/** The expected references that no file of the manifest matches. */
export function missingReferences(manifest: Manifest, expected: Array<{ sha256: string; bytes: number }>): Array<{ sha256: string; bytes: number }> {
  const have = new Set(manifest.datasets.flatMap((d) => d.files.map((f) => `${f.sha256}:${f.bytes}`)));
  return expected.filter((e) => !have.has(`${e.sha256}:${e.bytes}`));
}
