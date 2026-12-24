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
