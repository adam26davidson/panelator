// The catalog of persistent delivery data (spec 431 AC-3, AC-4, AC-10). Problems name a dataset id (or the
// position of an entry) and a key, never a value from the file.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

export interface Rule { root: string; path: string }
export interface Dataset {
  id: string;
  owner: string;
  source_of_truth: string;
  privacy: string;
  depends_on: string[];
  growth: string;
  unique_work: string;
  measure: string;
  producers: string[];
  match: Rule[];
  treatment: string;
  snapshot?: string;
  frequency?: string;
  retention?: string;
  priority?: string;
  validation?: string;
  restore?: string;
  exclusion?: string;
  reason?: string;
}
export interface Catalog {
  version: 1;
  root_kinds: Record<string, { describes: string }>;
  datasets: Dataset[];
}
export type Loaded = { ok: true; catalog: Catalog } | { ok: false; problems: string[] };

const ID = /^[a-z][a-z0-9-]{0,47}$/;
const KIND = /^[a-z][a-z0-9-]{0,31}$/;
const ENUMS: Record<string, string[]> = {
  source_of_truth: ["local", "git", "github", "aws", "derived"],
  privacy: ["public", "internal", "private", "secret"],
  growth: ["append", "bounded", "static", "churn"],
  unique_work: ["none", "saved", "possible"],
  measure: ["full", "top-level"],
  treatment: ["protect", "exclude"],
  snapshot: ["file-copy", "jsonl-prefix", "sqlite-online", "writer-checkpoint", "git-bundle", "export", "undecided"],
  frequency: ["hourly", "daily", "on-creation", "undecided"],
  retention: ["modelled-default", "undecided"],
  priority: ["critical", "standard", "undecided"],
  exclusion: ["rebuildable", "disposable", "secret-reissue", "secret-independent-recovery", "out-of-scope"],
};
const COMMON = ["id", "owner", "source_of_truth", "privacy", "depends_on", "growth", "unique_work", "measure", "producers", "match", "treatment"];
const PROTECT = ["snapshot", "frequency", "retention", "priority", "validation", "restore"];
const EXCLUDE = ["exclusion", "reason"];

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string" && v.length > 0;

export function validRulePath(p: unknown): boolean {
  if (typeof p !== "string") return false;
  if (p === ".") return true;
  if (/[\\*?[]/.test(p)) return false;
  const segs = p.split("/");
  return segs.every((s) => s !== "" && s !== "." && s !== "..");
}

export function loadCatalog(text: string): Loaded {
  let raw: unknown;
  try { raw = parse(text); } catch { return { ok: false, problems: ["catalog: not parseable as YAML"] }; }
  const problems: string[] = [];
  if (!isObj(raw)) return { ok: false, problems: ["catalog: not a mapping"] };
  for (const k of Object.keys(raw)) if (!["version", "root_kinds", "datasets"].includes(k)) problems.push("catalog: unexpected top-level key");
  for (const k of ["version", "root_kinds", "datasets"]) if (!(k in raw)) problems.push(`catalog: key ${k} missing`);
  if (raw.version !== 1) problems.push("catalog: key version must be 1");
  const kinds: Record<string, { describes: string }> = {};
  if (!isObj(raw.root_kinds)) problems.push("catalog: key root_kinds must be a mapping");
  else for (const [k, v] of Object.entries(raw.root_kinds)) {
    if (!KIND.test(k)) { problems.push("root_kinds: a kind name is malformed"); continue; }
    if (!isObj(v) || Object.keys(v).length !== 1 || !isStr(v.describes)) { problems.push(`root_kinds ${k}: must be a mapping with the one key describes`); continue; }
    kinds[k] = { describes: v.describes };
  }
  if (!Array.isArray(raw.datasets)) { problems.push("catalog: key datasets must be a list"); return { ok: false, problems }; }
  const ids = new Set<string>();
  const entries: Dataset[] = [];
  raw.datasets.forEach((d: unknown, i: number) => {
    const name = isObj(d) && typeof d.id === "string" && ID.test(d.id) ? d.id : `datasets[${i}]`;
    const bad = (key: string, why: string) => problems.push(`dataset ${name}: key ${key}: ${why}`);
    if (!isObj(d)) { bad("-", "not a mapping"); return; }
    if (typeof d.id !== "string" || !ID.test(d.id)) bad("id", "malformed");
    else if (ids.has(d.id)) bad("id", "duplicate");
    else ids.add(d.id);
    const treatment = d.treatment;
    const allowed = new Set([...COMMON, ...(treatment === "protect" ? PROTECT : treatment === "exclude" ? EXCLUDE : [])]);
    for (const k of Object.keys(d)) if (!allowed.has(k)) bad("-", "an unexpected key");
    for (const k of allowed) if (!(k in d)) bad(k, "missing");
    for (const [k, vals] of Object.entries(ENUMS)) if (k in d && allowed.has(k) && !vals.includes(d[k] as string)) bad(k, "unknown value");
    if ("owner" in d && !isStr(d.owner)) bad("owner", "must be a string");
    for (const k of ["validation", "restore", "reason"]) if (allowed.has(k) && k in d && !isStr(d[k])) bad(k, "must be a sentence or undecided");
    if ("depends_on" in d && (!Array.isArray(d.depends_on) || !d.depends_on.every(isStr))) bad("depends_on", "must be a list of ids");
    if ("producers" in d && (!Array.isArray(d.producers) || !d.producers.every((p) => isStr(p) && !p.startsWith("/") && !p.split("/").some((s) => s === ".." || s === "")))) bad("producers", "must be a list of repo-relative paths");
    if ("match" in d) {
      if (!Array.isArray(d.match)) bad("match", "must be a list");
      else d.match.forEach((r: unknown) => {
        if (!isObj(r) || Object.keys(r).length !== 2 || typeof r.root !== "string" || typeof r.path !== "string") { bad("match", "each rule needs exactly root and path"); return; }
        if (!(r.root in kinds)) bad("match", "a rule's root is no root kind");
        if (!validRulePath(r.path)) bad("match", "a rule's path is not a plain relative path");
      });
    }
    if (Array.isArray(d.producers) && Array.isArray(d.match) && d.producers.length === 0 && d.match.length > 0 && d.owner !== "maintainer") bad("producers", "empty with a non-empty match");
    if (d.privacy === "secret" && !(treatment === "exclude" && (d.exclusion === "secret-reissue" || d.exclusion === "secret-independent-recovery"))) bad("privacy", "a secret dataset must be excluded as secret-reissue or secret-independent-recovery");
    if ((d.exclusion === "secret-reissue" || d.exclusion === "secret-independent-recovery") && d.privacy !== "secret") bad("exclusion", "a secret exclusion needs privacy secret");
    if (d.exclusion === "rebuildable" && Array.isArray(d.depends_on) && d.depends_on.length === 0 && d.source_of_truth === "local") bad("exclusion", "rebuildable needs a dependency or a source of truth other than local");
    if (d.measure === "top-level" && treatment === "protect") bad("measure", "top-level is not for a protect entry");
    entries.push(d as unknown as Dataset);
  });
  // rules: unique (root, path)
  const seen = new Set<string>();
  for (const d of entries) {
    if (!Array.isArray(d.match)) continue;
    for (const r of d.match) {
      if (!isObj(r)) continue;
      const key = `${r.root}\u0000${r.path}`;
      if (seen.has(key)) problems.push(`dataset ${ID.test(d.id) ? d.id : "?"}: key match: a root and path are ruled twice`);
      seen.add(key);
    }
  }
  // depends_on: known and acyclic
  const byId = new Map(entries.filter((d) => typeof d.id === "string" && ID.test(d.id)).map((d) => [d.id, d]));
  entries.forEach((d, i) => {
    if (!Array.isArray(d.depends_on)) return;
    const nm = typeof d.id === "string" && ID.test(d.id) ? d.id : `datasets[${i}]`;
    for (const dep of d.depends_on) if (!byId.has(dep)) problems.push(`dataset ${nm}: key depends_on: an unknown dataset`);
  });
  const state = new Map<string, number>();
  const visit = (id: string): boolean => {
    if (state.get(id) === 2) return false;
    if (state.get(id) === 1) return true;
    state.set(id, 1);
    const deps = byId.get(id)?.depends_on;
    for (const dep of Array.isArray(deps) ? deps : []) if (byId.has(dep) && visit(dep)) return true;
    state.set(id, 2);
    return false;
  };
  for (const id of byId.keys()) if (visit(id)) { problems.push(`dataset ${id}: key depends_on: a cycle`); break; }
  if (problems.length > 0) return { ok: false, problems };
  return { ok: true, catalog: { version: 1, root_kinds: kinds, datasets: entries } };
}

export interface KindRule { dataset: Dataset; path: string; segments: string[] }

/** The rules of one root kind, longest path first. */
export function rulesOf(catalog: Catalog, kind: string): KindRule[] {
  const out: KindRule[] = [];
  for (const d of catalog.datasets) for (const r of d.match) if (r.root === kind) out.push({ dataset: d, path: r.path, segments: r.path === "." ? [] : r.path.split("/") });
  return out.sort((a, b) => b.segments.length - a.segments.length);
}

const isPrefix = (pre: string[], full: string[]): boolean => pre.length <= full.length && pre.every((s, i) => s === full[i]);

/** The rule with the longest path that equals the path or is an ancestor of it. */
export function resolveRule(rules: KindRule[], segments: string[]): KindRule | null {
  for (const r of rules) if (isPrefix(r.segments, segments)) return r;
  return null;
}

export function resolve(catalog: Catalog, kind: string, relativePath: string): string | null {
  const segs = relativePath === "." || relativePath === "" ? [] : relativePath.split("/");
  return resolveRule(rulesOf(catalog, kind), segs)?.dataset.id ?? null;
}

export function catalogPath(): string {
  return fileURLToPath(new URL("../catalog.yaml", import.meta.url));
}

/** The only read of a file this package makes: the catalog file. */
export function readCatalogFile(path: string): string {
  return readFileSync(path, "utf8");
}
