import { stringify } from "yaml";
import { catalogPath, loadCatalog, readCatalogFile, type Catalog } from "../src/catalog.ts";

export function mainCatalog(): Catalog {
  const r = loadCatalog(readCatalogFile(catalogPath()));
  if (!r.ok) throw new Error(`catalog on main invalid: ${r.problems.join("; ")}`);
  return r.catalog;
}

/** A deep copy of the catalog on main as a plain object, changed by `fn`, as YAML text. */
export function mutated(fn: (c: any) => void): string {
  const c = JSON.parse(JSON.stringify(mainCatalog()));
  fn(c);
  return stringify(c);
}

export const ds = (c: any, id: string): any => c.datasets.find((d: any) => d.id === id);

/** A small catalog for scanner and report fixtures. */
export function fixtureCatalog(datasets: any[], kinds: string[] = ["alpha", "beta"]): string {
  return stringify({ version: 1, root_kinds: Object.fromEntries(kinds.map((k) => [k, { describes: "A synthetic root." }])), datasets });
}

export function dataset(id: string, rules: Array<[string, string]>, o: Record<string, unknown> = {}): any {
  return {
    id, owner: "test", source_of_truth: "local", privacy: "internal", depends_on: [], growth: "static", unique_work: "none", measure: "full",
    producers: ["tools/recovery/catalog.yaml"], match: rules.map(([root, path]) => ({ root, path })), treatment: "protect",
    snapshot: "file-copy", frequency: "daily", retention: "modelled-default", priority: "standard", validation: "Compare sizes.", restore: "Copy back.",
    ...o,
  };
}

export const excluded = (id: string, rules: Array<[string, string]>, o: Record<string, unknown> = {}): any => {
  const d = dataset(id, rules, { treatment: "exclude", exclusion: "disposable", reason: "Disposable.", ...o });
  for (const k of ["snapshot", "frequency", "retention", "priority", "validation", "restore"]) delete d[k];
  return d;
};

import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export function loaded(text: string): Catalog {
  const r = loadCatalog(text);
  if (!r.ok) throw new Error(`fixture catalog invalid: ${r.problems.join("; ")}`);
  return r.catalog;
}

const made: string[] = [];
export function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), "panelator-test-recovery-"));
  made.push(d);
  return d;
}
function restoreModes(p: string): void {
  let st;
  try { st = lstatSync(p); } catch { return; }
  if (st.isSymbolicLink()) return;
  if (st.isDirectory()) {
    try { chmodSync(p, 0o755); } catch { /* ignore */ }
    for (const n of readdirSync(p)) restoreModes(join(p, n));
  }
}
export function cleanTemp(): void {
  for (const d of made.splice(0)) { restoreModes(d); rmSync(d, { recursive: true, force: true }); }
}

/** Builds a tree: a string is a file's content, `{ link }` a symbolic link, `null` a directory. */
export type Spec = Record<string, string | { link: string } | null>;
export function build(base: string, spec: Spec): void {
  mkdirSync(base, { recursive: true });
  for (const [rel, v] of Object.entries(spec)) {
    const p = join(base, rel);
    mkdirSync(dirname(p), { recursive: true });
    if (v === null) mkdirSync(p, { recursive: true });
    else if (typeof v === "string") writeFileSync(p, v);
    else symlinkSync(v.link, p);
  }
}
export const isRoot = (): boolean => process.getuid?.() === 0;

import { readFileSync as readFileSyncP } from "node:fs";
import { parse as parseYaml } from "yaml";
import { loadPolicy, policyPath, type Policy } from "../src/policy.ts";

export const policyText = (): string => readFileSyncP(policyPath(), "utf8");
export function mainPolicy(): Policy {
  const r = loadPolicy(policyText());
  if (!r.ok) throw new Error("policy on main invalid");
  return r.policy;
}
/** The policy on main as a plain object, changed by `fn`, as YAML text. */
export function mutatedPolicy(fn: (p: any) => void): string {
  const p = parseYaml(policyText());
  fn(p);
  return stringify(p);
}

import { loadStores, type Register } from "../src/governance.ts";

export const storesPath = (): string => catalogPath().replace(/catalog\.yaml$/, "stores.yaml");
export const storesText = (): string => readFileSyncP(storesPath(), "utf8");
export function mainStores(): Register {
  const r = loadStores(storesText());
  if (!r.ok) throw new Error(`register on main invalid: ${r.problems.join("; ")}`);
  return r.register;
}
/** The register on main as a plain object, changed by `fn`. */
export function mutatedStores(fn: (r: any) => void): Register {
  const r = JSON.parse(JSON.stringify(mainStores()));
  fn(r);
  return r;
}
/** A fixture register: one source, with classification lines derived from the fixture catalog's datasets. */
export function fixtureRegister(catalog: Catalog, stores: Record<string, string>, o: { source?: string; root?: string; declared_in?: string } = {}): Register {
  return {
    version: 1,
    sources: { [o.source ?? "src"]: { root: o.root ?? "alpha", declared_in: o.declared_in ?? "tools/recovery/catalog.yaml", stores } },
    classifications: Object.fromEntries(catalog.datasets.map((d) => [d.id, { privacy: d.privacy, treatment: d.treatment, ...(d.exclusion ? { exclusion: d.exclusion } : {}) }])),
  };
}

import { custodyPath, loadCustody, type Custody } from "../src/custody-register.ts";
export const registerText = (): string => readFileSyncP(custodyPath(), "utf8");
export function mainRegister(): Custody {
  const r = loadCustody(registerText());
  if (!r.ok) throw new Error("register on main invalid");
  return r.register;
}
