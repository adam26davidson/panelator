// The store register and its check against the catalog (spec 448 AC-1 to AC-3). The module reads and writes no file:
// the register's text and the stores the code declares are passed in. Problems name a source, a store key or a
// dataset id and a key, never a value from the file, a path or a sentence of the catalog.
import { parseDocument } from "yaml";
import { resolve, type Catalog } from "./catalog.ts";

export interface Classification { privacy: string; treatment: string; exclusion?: string }
export interface Source { root: string; declared_in: string; stores: Record<string, string> }
export interface Register {
  version: 1;
  sources: Record<string, Source>;
  classifications: Record<string, Classification>;
}
export type LoadedStores = { ok: true; register: Register } | { ok: false; problems: string[] };
export interface StoreProblem { code: string; subject: string }

const ID = /^[a-z][a-z0-9-]{0,47}$/;
const SOURCE = /^[a-z][a-z0-9-]{0,31}$/;
const KEY = /^[A-Za-z][A-Za-z0-9]{0,47}$/;
const KIND = /^[a-z][a-z0-9-]{0,31}$/;
const PRIVACY = ["public", "internal", "private", "secret"];
const TREATMENT = ["protect", "exclude"];
const EXCLUSION = ["rebuildable", "disposable", "secret-reissue", "secret-independent-recovery", "out-of-scope"];

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const repoRelative = (p: unknown): boolean =>
  typeof p === "string" && !p.startsWith("/") && p.split("/").every((s) => s !== "" && s !== "." && s !== "..");

export function loadStores(text: string): LoadedStores {
  const doc = parseDocument(text, { uniqueKeys: true });
  if (doc.errors.length > 0) {
    const dup = doc.errors.some((e) => e.code === "DUPLICATE_KEY");
    return { ok: false, problems: [dup ? "register: a key is given twice in one mapping" : "register: not parseable as YAML"] };
  }
  const raw: unknown = doc.toJS();
  if (!isObj(raw)) return { ok: false, problems: ["register: not a mapping"] };
  const problems: string[] = [];
  for (const k of Object.keys(raw)) if (!["version", "sources", "classifications"].includes(k)) problems.push("register: an unexpected top-level key");
  for (const k of ["version", "sources", "classifications"]) if (!(k in raw)) problems.push(`register: key ${k} missing`);
  if ("version" in raw && raw.version !== 1) problems.push("register: key version must be 1");

  const sources: Record<string, Source> = {};
  if ("sources" in raw) {
    if (!isObj(raw.sources)) problems.push("register: key sources must be a mapping");
    else {
      let n = 0;
      for (const [name, s] of Object.entries(raw.sources)) {
        n++;
        const who = SOURCE.test(name) ? `source ${name}` : `sources[${n - 1}]`;
        if (!SOURCE.test(name)) problems.push(`${who}: the source name is malformed`);
        if (!isObj(s)) { problems.push(`${who}: not a mapping`); continue; }
        for (const k of Object.keys(s)) if (!["root", "declared_in", "stores"].includes(k)) problems.push(`${who}: an unexpected key`);
        let ok = true;
        for (const k of ["root", "declared_in", "stores"]) if (!(k in s)) { problems.push(`${who}: key ${k} missing`); ok = false; }
        if ("root" in s && !(typeof s.root === "string" && KIND.test(s.root))) { problems.push(`${who}: key root must be a root kind name`); ok = false; }
        if ("declared_in" in s && !repoRelative(s.declared_in)) { problems.push(`${who}: key declared_in must be a repo-relative path`); ok = false; }
        const stores: Record<string, string> = {};
        if ("stores" in s) {
          if (!isObj(s.stores)) { problems.push(`${who}: key stores must be a mapping`); ok = false; }
          else {
            let m = 0;
            for (const [key, id] of Object.entries(s.stores)) {
              m++;
              const what = KEY.test(key) ? `${who} store ${key}` : `${who} stores[${m - 1}]`;
              if (!KEY.test(key)) { problems.push(`${what}: the store key is malformed`); ok = false; continue; }
              if (typeof id !== "string" || !ID.test(id)) { problems.push(`${what}: the dataset id is malformed`); ok = false; continue; }
              stores[key] = id;
            }
          }
        }
        if (ok && SOURCE.test(name)) sources[name] = { root: s.root as string, declared_in: s.declared_in as string, stores };
      }
    }
  }

  const classifications: Record<string, Classification> = {};
  if ("classifications" in raw) {
    if (!isObj(raw.classifications)) problems.push("register: key classifications must be a mapping");
    else {
      let n = 0;
      for (const [id, c] of Object.entries(raw.classifications)) {
        n++;
        const who = ID.test(id) ? `classification ${id}` : `classifications[${n - 1}]`;
        let ok = ID.test(id);
        if (!ok) problems.push(`${who}: the dataset id is malformed`);
        if (!isObj(c)) { problems.push(`${who}: not a mapping`); continue; }
        const allowed = ["privacy", "treatment", ...(c.treatment === "exclude" ? ["exclusion"] : [])];
        for (const k of Object.keys(c)) if (!allowed.includes(k)) { problems.push(`${who}: an unexpected key`); ok = false; }
        for (const k of allowed) if (!(k in c)) { problems.push(`${who}: key ${k} missing`); ok = false; }
        const enums: Array<[string, string[]]> = [["privacy", PRIVACY], ["treatment", TREATMENT], ["exclusion", EXCLUSION]];
        for (const [k, vals] of enums) if (k in c && allowed.includes(k) && !(typeof c[k] === "string" && vals.includes(c[k] as string))) { problems.push(`${who}: key ${k}: unknown value`); ok = false; }
        if (ok) classifications[id] = c.exclusion === undefined
          ? { privacy: c.privacy as string, treatment: c.treatment as string }
          : { privacy: c.privacy as string, treatment: c.treatment as string, exclusion: c.exclusion as string };
      }
    }
  }
  if (problems.length > 0) return { ok: false, problems };
  return { ok: true, register: { version: 1, sources, classifications } };
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** `found`: source name -> store key -> the store's path relative to the source's root. */
export function checkStores(register: Register, catalog: Catalog, found: Record<string, Record<string, string>>): StoreProblem[] {
  const out: StoreProblem[] = [];
  const add = (code: string, subject: string): void => { out.push({ code, subject }); };
  const ids = new Set(catalog.datasets.map((d) => d.id));
  const names = new Set([...Object.keys(register.sources), ...Object.keys(found)]);
  for (const name of names) {
    const src = register.sources[name];
    const have = found[name];
    if (src === undefined || have === undefined) { add("source-unknown", name); continue; }
    if (!(src.root in catalog.root_kinds)) { add("root-unknown", name); continue; }
    for (const [key, path] of Object.entries(have)) {
      const subject = `${name}.${key}`;
      const line = Object.hasOwn(src.stores, key) ? src.stores[key] : undefined;
      if (line === undefined) { add("store-undeclared", subject); continue; }
      if (!ids.has(line)) { add("dataset-unknown", subject); continue; }
      const got = resolve(catalog, src.root, path);
      if (got === null) add("store-unresolved", subject);
      else if (got !== line) add("store-mismatch", subject);
    }
    for (const key of Object.keys(src.stores)) if (!Object.hasOwn(have, key)) add("store-stale", `${name}.${key}`);
  }
  for (const d of catalog.datasets) {
    const c = Object.hasOwn(register.classifications, d.id) ? register.classifications[d.id] : undefined;
    if (c === undefined) { add("classification-missing", d.id); continue; }
    if (c.privacy !== d.privacy || c.treatment !== d.treatment || c.exclusion !== d.exclusion) add("classification-changed", d.id);
  }
  for (const id of Object.keys(register.classifications)) if (!ids.has(id)) add("classification-stale", id);
  return out.sort((a, b) => cmp(a.code, b.code) || cmp(a.subject, b.subject));
}
