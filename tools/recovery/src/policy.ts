// The recovery policy and the catalog's conformance to it (spec 442 AC-1, AC-3, AC-4). A problem names a fixed key,
// a dataset id and a catalog key, or a code; never a value from a file. This file reads no file: the command does.
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import type { Catalog, Dataset } from "./catalog.ts";

export interface Frequency { interval_s: number | null; growth: string[] }
export interface Priority { rpo_s: number; rto_s: number | null; frequencies: string[] }
export interface Retention { hourly: number; daily: number; weekly: number; monthly: number; keep_last_usable: true }
export interface Contract { source: string; consistency: string; incomplete_tail: string; manifest: string[]; growth: string[] }
export interface Policy {
  version: 1;
  evidence: { max_age_s: number; max_future_s: number };
  capture_privacy: string[];
  frequencies: Record<string, Frequency>;
  priorities: Record<string, Priority>;
  retention: Record<string, Retention>;
  snapshots: Record<string, Contract>;
}
export interface PolicyProblem { key: string }
export type LoadedPolicy = { ok: true; policy: Policy } | { ok: false; problems: PolicyProblem[] };

export const GROWTH = ["append", "bounded", "static", "churn"];
const PRIVACY = ["public", "internal", "private"];
const FREQUENCIES = ["hourly", "daily", "on-creation"];
const PRIORITIES = ["critical", "standard"];
const SNAPSHOTS = ["file-copy", "jsonl-prefix", "sqlite-online", "writer-checkpoint", "git-bundle", "export"];
const SOURCES = ["local-root", "adapter"];
const CONSISTENCIES = ["file", "committed-prefix", "online-snapshot", "owner-checkpoint", "bundle", "adapter-export"];
const TAILS = ["flag", "none"];
const MANIFEST = ["schema-version", "counts", "digests", "checkpoint"];
const TOP = ["version", "evidence", "capture_privacy", "frequencies", "priorities", "retention", "snapshots"];

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const int = (v: unknown, lo: number, hi: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi;

export function loadPolicy(text: string): LoadedPolicy {
  let raw: unknown;
  try { raw = parse(text); } catch { return { ok: false, problems: [{ key: "file" }] }; }
  if (!isObj(raw)) return { ok: false, problems: [{ key: "file" }] };
  const problems: PolicyProblem[] = [];
  const bad = (key: string): void => { problems.push({ key }); };
  const exact = (m: Record<string, unknown>, keys: string[], holder: string): void => {
    for (const k of Object.keys(m)) if (!keys.includes(k)) bad(holder);
    for (const k of keys) if (!Object.hasOwn(m, k)) bad(k === "version" ? "version" : holder);
  };
  // a non-empty list of distinct values drawn from `allowed`
  const list = (v: unknown, allowed: string[]): v is string[] =>
    Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === "string" && allowed.includes(x)) && new Set(v).size === v.length;
  // a non-empty mapping whose keys are drawn from `allowed`
  const mapping = (v: unknown, allowed: string[], holder: string): Record<string, Record<string, unknown>> | null => {
    if (!isObj(v) || Object.keys(v).length === 0) { bad(holder); return null; }
    const out: Record<string, Record<string, unknown>> = {};
    for (const [k, x] of Object.entries(v)) {
      if (!allowed.includes(k)) { bad(holder); continue; }
      if (!isObj(x)) { bad(holder); continue; }
      out[k] = x;
    }
    return out;
  };

  for (const k of Object.keys(raw)) if (!TOP.includes(k)) bad("file");
  for (const k of TOP) if (!Object.hasOwn(raw, k)) bad(k);
  if (Object.hasOwn(raw, "version") && raw.version !== 1) bad("version");

  const ev = raw.evidence;
  if (Object.hasOwn(raw, "evidence")) {
    if (!isObj(ev)) bad("evidence");
    else {
      exact(ev, ["max_age_s", "max_future_s"], "evidence");
      if (Object.hasOwn(ev, "max_age_s") && !int(ev.max_age_s, 60, 2592000)) bad("max_age_s");
      if (Object.hasOwn(ev, "max_future_s") && !int(ev.max_future_s, 0, 3600)) bad("max_future_s");
    }
  }
  if (Object.hasOwn(raw, "capture_privacy")) {
    if (!list(raw.capture_privacy, [...PRIVACY, "secret"]) || (raw.capture_privacy as string[]).includes("secret")) bad("capture_privacy");
  }

  const freqs = Object.hasOwn(raw, "frequencies") ? mapping(raw.frequencies, FREQUENCIES, "frequencies") : null;
  const goodFreq = new Set<string>();
  if (freqs) for (const [name, f] of Object.entries(freqs)) {
    exact(f, ["interval_s", "growth"], "frequencies");
    let ok = true;
    if (Object.hasOwn(f, "interval_s")) {
      if (name === "on-creation") { if (f.interval_s !== null) { bad("interval_s"); ok = false; } }
      else if (!int(f.interval_s, 1, Number.MAX_SAFE_INTEGER)) { bad("interval_s"); ok = false; }
    }
    if (Object.hasOwn(f, "growth") && !list(f.growth, GROWTH)) { bad("growth"); ok = false; }
    if (ok && Object.hasOwn(f, "interval_s") && Object.hasOwn(f, "growth")) goodFreq.add(name);
  }

  const prios = Object.hasOwn(raw, "priorities") ? mapping(raw.priorities, PRIORITIES, "priorities") : null;
  if (prios) for (const p of Object.values(prios)) {
    exact(p, ["rpo_s", "rto_s", "frequencies"], "priorities");
    const rpoOk = Object.hasOwn(p, "rpo_s") && int(p.rpo_s, 1, Number.MAX_SAFE_INTEGER);
    if (Object.hasOwn(p, "rpo_s") && !rpoOk) bad("rpo_s");
    if (Object.hasOwn(p, "rto_s") && p.rto_s !== null && !int(p.rto_s, 1, Number.MAX_SAFE_INTEGER)) bad("rto_s");
    if (Object.hasOwn(p, "frequencies")) {
      if (!list(p.frequencies, FREQUENCIES)) bad("frequencies");
      else for (const f of p.frequencies) {
        if (!freqs || !Object.hasOwn(freqs, f)) { bad("frequencies"); continue; }
        const iv = freqs[f]!.interval_s;
        if (typeof iv === "number" && rpoOk && iv > (p.rpo_s as number)) bad("frequencies");
      }
    }
  }

  const rets = Object.hasOwn(raw, "retention") ? mapping(raw.retention, ["modelled-default"], "retention") : null;
  if (rets) for (const r of Object.values(rets)) {
    exact(r, ["hourly", "daily", "weekly", "monthly", "keep_last_usable"], "retention");
    let counts = 0;
    let zero = true;
    for (const k of ["hourly", "daily", "weekly", "monthly"]) {
      if (!Object.hasOwn(r, k)) continue;
      if (!int(r[k], 0, 1000)) bad(k);
      else { counts++; if (r[k] !== 0) zero = false; }
    }
    if (Object.hasOwn(r, "keep_last_usable") && r.keep_last_usable !== true) bad("keep_last_usable");
    if (counts === 4 && zero) bad("retention");
  }

  const snaps = Object.hasOwn(raw, "snapshots") ? mapping(raw.snapshots, SNAPSHOTS, "snapshots") : null;
  if (snaps) for (const [name, s] of Object.entries(snaps)) {
    exact(s, ["source", "consistency", "incomplete_tail", "manifest", "growth"], "snapshots");
    const inEnum = (k: string, vals: string[]): boolean => {
      if (!Object.hasOwn(s, k)) return false;
      if (typeof s[k] !== "string" || !vals.includes(s[k] as string)) { bad(k); return false; }
      return true;
    };
    const srcOk = inEnum("source", SOURCES);
    const conOk = inEnum("consistency", CONSISTENCIES);
    const tailOk = inEnum("incomplete_tail", TAILS);
    let manifest: string[] = [];
    if (Object.hasOwn(s, "manifest")) {
      if (!list(s.manifest, MANIFEST) || !s.manifest.includes("digests")) bad("manifest");
      else manifest = s.manifest;
    }
    if (Object.hasOwn(s, "growth") && !list(s.growth, GROWTH)) bad("growth");
    const consistency = conOk ? (s.consistency as string) : null;
    const want: Record<string, string> = { "sqlite-online": "online-snapshot", "jsonl-prefix": "committed-prefix", "writer-checkpoint": "owner-checkpoint" };
    if (conOk && name in want && consistency !== want[name]) bad("consistency");
    if (conOk && !(name in want) && ["online-snapshot", "committed-prefix", "owner-checkpoint"].includes(consistency!)) bad("consistency");
    if (tailOk && name === "jsonl-prefix" && s.incomplete_tail !== "flag") bad("incomplete_tail");
    if (tailOk && name !== "jsonl-prefix" && s.incomplete_tail === "flag") bad("incomplete_tail");
    if (Object.hasOwn(s, "manifest")) {
      if (name === "sqlite-online" && !manifest.includes("schema-version")) bad("manifest");
      if (name === "jsonl-prefix" && !manifest.includes("counts")) bad("manifest");
      if (name === "writer-checkpoint" && !manifest.includes("checkpoint")) bad("manifest");
    }
    if (srcOk && (name === "export") !== (s.source === "adapter")) bad("source");
  }

  if (problems.length > 0) return { ok: false, problems };
  return { ok: true, policy: raw as unknown as Policy };
}

export function policyPath(): string {
  return fileURLToPath(new URL("../policy.yaml", import.meta.url));
}

export interface ConformProblem { dataset: string; key: string; code: string }

const POLICY_FIELDS = ["snapshot", "frequency", "retention", "priority", "validation", "restore"] as const;
const has = (m: Record<string, unknown>, k: string | undefined): boolean => k !== undefined && Object.hasOwn(m, k);

export function conform(catalog: Catalog, policy: Policy): ConformProblem[] {
  const own = new Map<string, ConformProblem[]>();
  const smallest = Math.min(...Object.values(policy.priorities).map((p) => p.rpo_s));
  for (const d of catalog.datasets) {
    const out: ConformProblem[] = [];
    const add = (key: string, code: string): void => { out.push({ dataset: d.id, key, code }); };
    if (d.treatment === "protect") {
      for (const k of POLICY_FIELDS) if (d[k] === "undecided") add(k, "undecided");
      const decided = (k: (typeof POLICY_FIELDS)[number]): string | undefined => (d[k] === undefined || d[k] === "undecided" ? undefined : d[k]);
      const prio = decided("priority");
      const ret = decided("retention");
      const snap = decided("snapshot");
      const freq = decided("frequency");
      const prioKnown = has(policy.priorities, prio);
      if (prio !== undefined && !prioKnown) add("priority", "priority-unknown");
      if (ret !== undefined && !has(policy.retention, ret)) add("retention", "retention-unknown");
      const snapKnown = has(policy.snapshots, snap);
      if (snap !== undefined && !snapKnown) add("snapshot", "snapshot-unknown");
      if (prioKnown && freq !== undefined && !policy.priorities[prio!]!.frequencies.includes(freq)) add("frequency", "frequency-not-allowed");
      if (!policy.capture_privacy.includes(d.privacy)) add("privacy", "privacy-not-capturable");
      if (has(policy.frequencies, freq) && !policy.frequencies[freq!]!.growth.includes(d.growth)) add("frequency", "growth-not-accepted");
      if (snapKnown) {
        const c = policy.snapshots[snap!]!;
        if (!c.growth.includes(d.growth)) add("snapshot", "growth-not-accepted");
        if ((c.source === "local-root" && d.match.length === 0) || (c.source === "adapter" && d.match.length > 0)) add("match", "source-mismatch");
      }
      if (d.unique_work === "saved" && prioKnown && policy.priorities[prio!]!.rpo_s !== smallest) add("priority", "saved-work-priority");
    } else if (d.exclusion === "disposable" && d.unique_work === "saved") add("exclusion", "disposable-saved-work");
    own.set(d.id, out);
  }
  const byId = new Map<string, Dataset>(catalog.datasets.map((d) => [d.id, d]));
  const memo = new Map<string, boolean>();
  const bad = (id: string): boolean => {
    const known = memo.get(id);
    if (known !== undefined) return known;
    memo.set(id, false); // the catalog is acyclic; this only guards a caller's own graph
    const d = byId.get(id)!;
    let r = own.get(id)!.length > 0;
    if (!r && d.treatment === "exclude" && d.exclusion === "rebuildable") {
      r = d.depends_on.some((dep) => {
        const x = byId.get(dep);
        return !x || !(x.treatment === "protect" || (x.treatment === "exclude" && x.exclusion === "rebuildable")) || bad(dep);
      });
      if (r) own.get(id)!.push({ dataset: id, key: "depends_on", code: "rebuildable-from-unprotected" });
    }
    memo.set(id, r);
    return r;
  };
  for (const d of catalog.datasets) bad(d.id);
  const all = [...own.values()].flat();
  const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  return all.sort((a, b) => cmp(a.dataset, b.dataset) || cmp(a.key, b.key) || cmp(a.code, b.code));
}
