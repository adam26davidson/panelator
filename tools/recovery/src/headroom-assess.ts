// The judgement of the headroom command (spec 441 AC-4 to AC-12, AC-14). A pure function: it calls no file-system
// function, reads no clock or environment and keeps no state, so a capture can call it again with a fresh reading.
import {
  MIN_FREE_BYTES, MIN_FREE_INODES, STATE_WRITE_FLOOR_BYTES, STATE_WRITE_FLOOR_INODES, SWEEP_FREE_BYTES, SWEEP_FREE_INODES,
  type FreeSpace,
} from "../../scheduler/src/runner/disk-floors.ts";

export type PathStatus = "ok" | "missing" | "denied" | "not-a-directory" | "link" | "unreadable";
export type Role = "source" | "staging";
export interface PathInput { role: Role; status: PathStatus; dev: number | null }
/** A reading is null when the free-space call failed. */
export type Reading = FreeSpace | null;

export interface VolumeGroup { index: number; roles: Role[]; first: number }
export interface Grouping { pathVolume: Array<number | null>; volumes: VolumeGroup[] }

/** AC-4: the `ok` paths grouped by device number; volumes numbered from 0 in the order of their first path. */
export function groupVolumes(paths: PathInput[]): Grouping {
  const byDev = new Map<number, number>();
  const volumes: VolumeGroup[] = [];
  const pathVolume = paths.map((p, i): number | null => {
    if (p.status !== "ok" || p.dev === null) return null;
    let v = byDev.get(p.dev);
    if (v === undefined) { v = volumes.length; byDev.set(p.dev, v); volumes.push({ index: v, roles: [], first: i }); }
    const g = volumes[v]!;
    if (!g.roles.includes(p.role)) g.roles.push(p.role);
    return v;
  });
  for (const g of volumes) g.roles.sort();
  return { pathVolume, volumes };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isInt = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v);
const isNat = (v: unknown): v is number => isInt(v) && v >= 0;
const nullNat = (v: unknown): boolean => v === null || isNat(v);

interface InvDataset {
  root: number; kind: string; id: string; state: string; treatment: string; complete: boolean;
  files: number | null; directories: number | null; links: number | null; other: number | null; bytes: number | null; allocated: number | null;
}
export interface Inventory { observedMs: number; hostLabel: string; catalogVersion: number; datasets: InvDataset[] }

/** AC-6: the inventory report as the command reads it, or null when it is anything else. Reads no other key. */
export function parseInventory(j: unknown): Inventory | null {
  if (!isObj(j) || j.format !== "panelator-recovery-inventory" || j.version !== 1) return null;
  if (typeof j.observed_at !== "string") return null;
  const observedMs = Date.parse(j.observed_at);
  if (!Number.isFinite(observedMs)) return null;
  if (typeof j.host_label !== "string" || !isInt(j.catalog_version) || !Array.isArray(j.roots)) return null;
  const datasets: InvDataset[] = [];
  for (const r of j.roots) {
    if (!isObj(r) || !isInt(r.index) || typeof r.kind !== "string" || !Array.isArray(r.datasets)) return null;
    for (const d of r.datasets) {
      if (!isObj(d) || typeof d.id !== "string" || typeof d.state !== "string" || typeof d.treatment !== "string" || typeof d.complete !== "boolean") return null;
      for (const k of ["files", "directories", "links", "other", "bytes", "allocated_bytes"]) if (!nullNat(d[k])) return null;
      const counted = d.treatment === "protect" && d.state === "local-copy-only";
      if (counted && ["files", "directories", "links", "other", "bytes", "allocated_bytes"].some((k) => d[k] === null)) return null;
      datasets.push({
        root: r.index, kind: r.kind, id: d.id, state: d.state, treatment: d.treatment, complete: d.complete,
        files: d.files as number | null, directories: d.directories as number | null, links: d.links as number | null,
        other: d.other as number | null, bytes: d.bytes as number | null, allocated: d.allocated_bytes as number | null,
      });
    }
  }
  return { observedMs, hostLabel: j.host_label, catalogVersion: j.catalog_version, datasets };
}

const counted = (d: InvDataset): boolean => d.treatment === "protect" && d.state === "local-copy-only";
const sizeOf = (d: InvDataset): number => Math.max(d.bytes!, d.allocated!);
const inodesOf = (d: InvDataset): number => d.files! + d.directories! + d.links! + d.other!;

// Exact arithmetic: a byte count times a window passes 2^53.
const ceilDiv = (a: bigint, b: bigint): bigint => { const q = a / b; return a > 0n && a % b !== 0n ? q + 1n : q; };
const mulDiv = (a: number, m: number, d: number): number => Number(ceilDiv(BigInt(a) * BigInt(m), BigInt(d)));

export interface Growth { over_s: number; bytes_per_hour: number; inodes_per_hour: number }

function growthOf(cur: Inventory, prev: Inventory | null): Growth | null {
  if (prev === null || prev.hostLabel !== cur.hostLabel || prev.catalogVersion !== cur.catalogVersion) return null;
  const diff = cur.observedMs - prev.observedMs;
  if (diff < 60_000) return null;
  const over = Math.floor(diff / 1000);
  const key = (d: InvDataset): string => JSON.stringify([d.root, d.kind, d.id]);
  const before = new Map(prev.datasets.filter((d) => counted(d) && d.complete).map((d) => [key(d), d]));
  let db = 0n, di = 0n, n = 0;
  for (const d of cur.datasets) {
    const p = before.get(key(d));
    if (!p || !counted(d) || !d.complete) continue;
    n++;
    db += BigInt(sizeOf(d)) - BigInt(sizeOf(p));
    di += BigInt(inodesOf(d)) - BigInt(inodesOf(p));
  }
  if (n === 0) return null;
  return { over_s: over, bytes_per_hour: Number(ceilDiv(db * 3600n, BigInt(over))), inodes_per_hour: Number(ceilDiv(di * 3600n, BigInt(over))) };
}

interface PrevReport { observedMs: number; paths: Array<{ role: unknown; volume: unknown }>; volumes: Map<number, { bytes: number | null; inodes: number | null }> }

function parsePrevious(j: unknown, label: string, nowMs: number, paths: PathInput[], pathVolume: Array<number | null>): { prev: PrevReport; over: number } | null {
  if (!isObj(j) || j.format !== "panelator-recovery-headroom" || j.version !== 1 || typeof j.observed_at !== "string") return null;
  const ms = Date.parse(j.observed_at);
  if (!Number.isFinite(ms)) return null;
  const diff = nowMs - ms;
  if (diff < 1000 || diff > 86_400_000) return null;
  if (j.host_label !== label || !Array.isArray(j.paths) || j.paths.length !== paths.length || !Array.isArray(j.volumes)) return null;
  for (let i = 0; i < paths.length; i++) {
    const p = j.paths[i];
    if (!isObj(p) || p.role !== paths[i]!.role || p.volume !== pathVolume[i]) return null;
  }
  const volumes = new Map<number, { bytes: number | null; inodes: number | null }>();
  for (const v of j.volumes) {
    if (!isObj(v) || !isNat(v.index) || !nullNat(v.free_bytes) || !nullNat(v.free_inodes)) return null;
    volumes.set(v.index, { bytes: v.free_bytes as number | null, inodes: v.free_inodes as number | null });
  }
  return { prev: { observedMs: ms, paths: [], volumes }, over: Math.floor(diff / 1000) };
}

export interface AssessInput {
  paths: PathInput[];
  /** One reading per volume, in volume order (AC-4); null when the call failed. */
  readings: Reading[];
  inventory: unknown;
  previousInventory: unknown;
  previous: unknown;
  windowS: number;
  maxScratchBytes: number | null;
  maxScratchInodes: number | null;
  hostLabel: string;
  now: Date;
}
export interface Reason { code: string; path: number | null; volume: number | null }
export interface Gap { code: string; volume: number | null }
export interface Assessment { document: Record<string, unknown>; decision: "proceed" | "defer" }

const iso = (ms: number): string => `${new Date(ms).toISOString().slice(0, 19)}Z`;
const pair = (bytes: number, inodes: number): { bytes: number; inodes: number } => ({ bytes, inodes });
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const at = (n: number | null): number => (n === null ? -1 : n);

function normalize(r: Reading): { bytes: number; inodes: number | null; used: number | null } | null {
  if (r === null || typeof r !== "object") return null;
  const b = r.bytes as unknown, i = r.inodes as unknown, u = r.used as unknown;
  const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
  if (!num(b) || !(i === null || num(i))) return null;
  return { bytes: Math.floor(b), inodes: i === null ? null : Math.floor(i), used: num(u) ? Math.floor(u) : null };
}

export function assess(inp: AssessInput): Assessment {
  const nowMs = inp.now.getTime();
  const inv = parseInventory(inp.inventory);
  if (inv === null) throw new Error("inventory-invalid");
  const prevInv = parseInventory(inp.previousInventory);
  const { pathVolume, volumes } = groupVolumes(inp.paths);
  const reasons: Reason[] = [];
  const gaps: Gap[] = [];
  inp.paths.forEach((p, i) => { if (p.status !== "ok") reasons.push({ code: `path-${p.status}`, path: i, volume: null }); });

  const low = pair(SWEEP_FREE_BYTES, SWEEP_FREE_INODES);
  const launch = pair(MIN_FREE_BYTES, MIN_FREE_INODES);
  const write = pair(STATE_WRITE_FLOOR_BYTES, STATE_WRITE_FLOOR_INODES);
  const under = (b: number, i: number | null, f: { bytes: number; inodes: number }): boolean => b < f.bytes || (i !== null && i < f.inodes);

  // AC-6
  const dsets = inv.datasets;
  const cnt = dsets.filter(counted);
  const sourceBytes = cnt.reduce((s, d) => s + sizeOf(d), 0);
  const sourceInodes = cnt.reduce((s, d) => s + inodesOf(d), 0);
  const incomplete = dsets.filter((d) => d.treatment === "protect" && ((counted(d) && !d.complete) || d.state === "denied" || d.state === "unknown")).length;
  if (incomplete > 0) reasons.push({ code: "estimate-incomplete", path: null, volume: null });

  // AC-7, AC-8
  const growth = growthOf(inv, prevInv);
  if (growth === null) gaps.push({ code: "growth-unmeasured", volume: null });
  const allowBytes = growth !== null && growth.bytes_per_hour > 0 ? mulDiv(growth.bytes_per_hour, inp.windowS, 3600) : 0;
  const allowInodes = growth !== null && growth.inodes_per_hour > 0 ? mulDiv(growth.inodes_per_hour, inp.windowS, 3600) : 0;
  const peakBytes = sourceBytes + allowBytes;
  const peakInodes = sourceInodes + allowInodes;
  if ((inp.maxScratchBytes !== null && inp.maxScratchBytes < peakBytes) || (inp.maxScratchInodes !== null && inp.maxScratchInodes < peakInodes)) {
    reasons.push({ code: "scratch-bound-exceeded", path: null, volume: null });
  }

  // AC-10
  const pp = parsePrevious(inp.previous, inp.hostLabel, nowMs, inp.paths, pathVolume);
  if (pp === null) gaps.push({ code: "trend-unmeasured", volume: null });

  const volDocs = volumes.map((g) => {
    const rd = normalize(inp.readings[g.index] ?? null);
    const staging = g.roles.includes("staging");
    const demandB = staging ? peakBytes : 0;
    const demandI = staging ? peakInodes : 0;
    const freeB = rd ? rd.bytes : null;
    const freeI = rd ? rd.inodes : null;
    const afterB = freeB === null ? null : freeB - demandB;
    const afterI = freeI === null ? null : freeI - demandI;
    const level = rd === null ? "unknown" : under(rd.bytes, rd.inodes, write) ? "write-floor" : under(rd.bytes, rd.inodes, launch) ? "launch-floor" : under(rd.bytes, rd.inodes, low) ? "low" : "ok";
    if (rd !== null && rd.inodes === null) gaps.push({ code: "inodes-not-reported", volume: g.index });

    let trend: Record<string, number | null> | null = null;
    const before = pp?.prev.volumes.get(g.index);
    if (pp && before && before.bytes !== null && freeB !== null) {
      const over = pp.over;
      const fallB = before.bytes - freeB;
      const fallI = before.inodes !== null && freeI !== null ? before.inodes - freeI : null;
      trend = {
        over_s: over, fall_bytes: fallB, fall_inodes: fallI,
        projected_fall_bytes: fallB > 0 ? mulDiv(fallB, inp.windowS, over) : 0,
        projected_fall_inodes: fallI === null ? null : fallI > 0 ? mulDiv(fallI, inp.windowS, over) : 0,
      };
    }

    let code: string | null = null;
    if (rd === null) code = "reading-missing";
    else if (level !== "ok") code = "volume-low";
    else if (afterB! < low.bytes || (afterI !== null && afterI < low.inodes)) code = "peak-exceeds-headroom";
    else if (trend !== null) {
      const pb = trend.projected_fall_bytes as number, pi = trend.projected_fall_inodes;
      if (afterB! - pb < low.bytes || (afterI !== null && pi !== null && afterI - pi < low.inodes)) code = "pressure";
    }
    if (code !== null) reasons.push({ code, path: null, volume: g.index });
    return {
      index: g.index, roles: g.roles, level, free_bytes: freeB, free_inodes: freeI, used_bytes: rd ? rd.used : null,
      demand_bytes: demandB, demand_inodes: demandI, after_bytes: afterB, after_inodes: afterI, trend,
    };
  });

  reasons.sort((a, b) => cmp(a.code, b.code) || at(a.path) - at(b.path) || at(a.volume) - at(b.volume));
  gaps.sort((a, b) => cmp(a.code, b.code) || at(a.volume) - at(b.volume));
  const decision = reasons.length > 0 ? "defer" : "proceed";
  const document = {
    format: "panelator-recovery-headroom", version: 1, observed_at: iso(nowMs), host_label: inp.hostLabel, window_s: inp.windowS, concurrent_runs: 1,
    floors: { low, launch, write },
    paths: inp.paths.map((p, i) => ({ index: i, role: p.role, status: p.status, volume: pathVolume[i] })),
    volumes: volDocs,
    estimate: {
      datasets: cnt.length, incomplete, source_bytes: sourceBytes, source_inodes: sourceInodes, growth,
      allowance_bytes: allowBytes, allowance_inodes: allowInodes, peak_bytes: peakBytes, peak_inodes: peakInodes,
      max_scratch_bytes: inp.maxScratchBytes, max_scratch_inodes: inp.maxScratchInodes,
    },
    decision, reasons, gaps,
    next_check_at: decision === "defer" ? iso(nowMs + inp.windowS * 1000) : null,
  };
  return { document, decision };
}
