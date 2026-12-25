// The custody register of secrets (spec 447 AC-1, AC-3, AC-5). A problem names a fixed key or a code and an id, never a
// value from a file. This file reads no file: the command does.
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import type { Catalog } from "./catalog.ts";

export interface Step { id: string; text: string }
export interface CustodyClass {
  id: string;
  holds: string;
  method: "recover" | "reissue";
  datasets: string[];
  needs: string[];
  copies?: number;
  lost?: string;
  procedures: Record<string, Step[]>;
}
export interface Custody { version: 1; classes: CustodyClass[] }
export interface CustodyProblem { key: string }
export type LoadedCustody = { ok: true; register: Custody } | { ok: false; problems: CustodyProblem[] };
export interface Conformance { code: string; id: string }

export const custodyPath = (): string => fileURLToPath(new URL("../custody.yaml", import.meta.url));

const WORDS = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const TOP = ["version", "classes"];
const CLASS_KEYS = ["id", "holds", "method", "datasets", "needs", "copies", "lost", "procedures"];
const RECOVER_PROCEDURES = ["establish", "verify", "rotate", "lost"];
const REISSUE_PROCEDURES = ["reissue"];

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;

export function loadCustody(text: string): LoadedCustody {
  let raw: unknown;
  try { raw = parse(text); } catch { return { ok: false, problems: [{ key: "file" }] }; }
  if (!isObj(raw)) return { ok: false, problems: [{ key: "file" }] };
  const problems: CustodyProblem[] = [];
  const bad = (key: string): void => { problems.push({ key }); };

  for (const k of Object.keys(raw)) if (!TOP.includes(k)) bad("file");
  for (const k of TOP) if (!Object.hasOwn(raw, k)) bad(k);
  if (Object.hasOwn(raw, "version") && raw.version !== 1) bad("version");
  const list = raw.classes;
  if (Object.hasOwn(raw, "classes") && (!Array.isArray(list) || list.length === 0)) bad("classes");
  if (!Array.isArray(list) || list.length === 0) return finish(problems, raw);

  const seen = new Set<string>();
  for (const c of list) {
    if (!isObj(c)) { bad("classes"); continue; }
    const method = c.method === "recover" || c.method === "reissue" ? c.method : null;
    for (const k of Object.keys(c)) if (!CLASS_KEYS.includes(k)) bad("classes");
    for (const k of ["id", "holds", "method", "datasets", "needs", "procedures"]) if (!Object.hasOwn(c, k)) bad(k);
    if (Object.hasOwn(c, "id")) {
      if (typeof c.id !== "string" || !WORDS.test(c.id) || c.id.length > 48) bad("id");
      else if (seen.has(c.id)) bad("id");
      else seen.add(c.id);
    }
    if (Object.hasOwn(c, "holds") && !isStr(c.holds)) bad("holds");
    if (Object.hasOwn(c, "method") && method === null) bad("method");
    for (const k of ["datasets", "needs"]) {
      if (!Object.hasOwn(c, k)) continue;
      const v = c[k];
      if (!Array.isArray(v) || !v.every((x) => typeof x === "string" && WORDS.test(x)) || new Set(v).size !== v.length) bad(k);
    }
    if (method === "recover") {
      if (!Object.hasOwn(c, "copies")) bad("copies");
      else if (typeof c.copies !== "number" || !Number.isInteger(c.copies) || c.copies < 1) bad("copies");
      if (!Object.hasOwn(c, "lost")) bad("lost");
      else if (!isStr(c.lost)) bad("lost");
      if (Array.isArray(c.needs) && c.needs.length > 0) bad("needs");
    } else if (method === "reissue") {
      if (Object.hasOwn(c, "copies")) bad("copies");
      if (Object.hasOwn(c, "lost")) bad("lost");
    }
    if (Object.hasOwn(c, "procedures")) {
      const p = c.procedures;
      if (!isObj(p)) bad("procedures");
      else {
        const want = method === "recover" ? RECOVER_PROCEDURES : method === "reissue" ? REISSUE_PROCEDURES : null;
        if (want) {
          for (const k of Object.keys(p)) if (!want.includes(k)) bad("procedures");
          for (const k of want) if (!Object.hasOwn(p, k)) bad("procedures");
        }
        for (const steps of Object.values(p)) {
          if (!Array.isArray(steps) || steps.length === 0) { bad("steps"); continue; }
          const stepIds = new Set<string>();
          for (const s of steps) {
            if (!isObj(s)) { bad("steps"); continue; }
            for (const k of Object.keys(s)) if (k !== "id" && k !== "text") bad("steps");
            if (!Object.hasOwn(s, "id")) bad("id");
            else if (typeof s.id !== "string" || !WORDS.test(s.id) || stepIds.has(s.id)) bad("id");
            else stepIds.add(s.id);
            if (!Object.hasOwn(s, "text")) bad("text");
            else if (!isStr(s.text) || /^\s*\d+\./.test(s.text)) bad("text");
          }
        }
      }
    }
  }

  // needs: names a class, not itself, no cycle
  const byId = new Map<string, string[]>();
  for (const c of list) if (isObj(c) && typeof c.id === "string" && Array.isArray(c.needs) && !byId.has(c.id)) byId.set(c.id, c.needs.filter((x): x is string => typeof x === "string"));
  for (const [id, needs] of byId) for (const n of needs) {
    if (n === id || !byId.has(n)) bad("needs");
  }
  const state = new Map<string, number>();
  let cyclic = false;
  const visit = (id: string): void => {
    if (state.get(id) === 2) return;
    if (state.get(id) === 1) { cyclic = true; return; }
    state.set(id, 1);
    for (const n of byId.get(id) ?? []) if (n !== id && byId.has(n)) visit(n);
    state.set(id, 2);
  };
  for (const id of byId.keys()) visit(id);
  if (cyclic) bad("needs");
  return finish(problems, raw);
}

function finish(problems: CustodyProblem[], raw: Record<string, unknown>): LoadedCustody {
  if (problems.length > 0) return { ok: false, problems };
  return { ok: true, register: raw as unknown as Custody };
}

/** The problems of a valid register against a valid catalog, sorted. */
export function conformCustody(register: Custody, catalog: Catalog): Conformance[] {
  const out: Conformance[] = [];
  const byId = new Map(catalog.datasets.map((d) => [d.id, d]));
  const claims = new Map<string, number>();
  for (const c of register.classes) for (const id of c.datasets) {
    claims.set(id, (claims.get(id) ?? 0) + 1);
    const d = byId.get(id);
    if (!d) { out.push({ code: "dataset-unknown", id }); continue; }
    if (d.privacy !== "secret") out.push({ code: "dataset-not-secret", id });
    if (c.method === "recover" && d.exclusion === "secret-reissue") out.push({ code: "recover-in-reissue-dataset", id: c.id });
  }
  for (const [id, n] of claims) if (n > 1) out.push({ code: "dataset-claimed-twice", id });
  for (const d of catalog.datasets) if (d.privacy === "secret" && !claims.has(d.id)) out.push({ code: "dataset-unclaimed", id: d.id });
  return out.sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export const CHECKLIST_HEAD = [
  "Recovery material is never placed in version control, agent inputs, CI, metrics, the console, logs or the archive it unlocks.",
  "Every holding is independent of the laptop and of the delivery AWS account.",
  "This checklist records no arrangement and approves none: recovery-key arrangements need the maintainer's explicit approval.",
  "Live access to a key goes through the scheduler's credential store and wrappers, requested as a credential request.",
  "Keep a printed copy with each holding: the checklist must be readable without the laptop.",
];

/** The classes in checklist order: recover classes, then reissue classes after the classes they need. */
export function checklistOrder(register: Custody): CustodyClass[] {
  const recover = register.classes.filter((c) => c.method === "recover");
  const rest = register.classes.filter((c) => c.method === "reissue");
  const out = [...recover];
  const done = new Set(recover.map((c) => c.id));
  const pending = [...rest];
  while (pending.length > 0) {
    let i = pending.findIndex((c) => c.needs.every((n) => done.has(n)));
    if (i < 0) i = 0;
    const [c] = pending.splice(i, 1);
    out.push(c!);
    done.add(c!.id);
  }
  return out;
}

export function renderChecklist(register: Custody): string {
  const lines: string[] = [...CHECKLIST_HEAD, ""];
  for (const c of checklistOrder(register)) {
    lines.push(`## ${c.id}`, `holds: ${c.holds}`, `method: ${c.method}`);
    lines.push(`datasets: ${c.datasets.length ? c.datasets.join(", ") : "none"}`);
    lines.push(`needs: ${c.needs.length ? c.needs.join(", ") : "none"}`);
    if (c.method === "recover") lines.push(`copies: ${c.copies}`, `lost: ${c.lost}`);
    for (const [name, steps] of Object.entries(c.procedures)) {
      lines.push("", `### ${name}`);
      steps.forEach((s, i) => lines.push(`${i + 1}. [ ] ${s.text}`));
    }
    lines.push("");
  }
  return lines.join("\n");
}
