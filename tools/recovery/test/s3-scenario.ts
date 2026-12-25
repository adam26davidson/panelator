// Test-only: the steps shared by the fixtures of spec 456 AC-6, AC-9, AC-10 and AC-11, as functions of a resolved template,
// so that the same steps run with an altered policy. The tool runs only through the adapter over the dummy runner;
// the bucket is the in-memory simulation. Nothing here touches a network.
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { realCaptureFs } from "../src/capture-fs.ts";
import { capture, restoreSet } from "../src/capture.ts";
import type { Repository } from "../src/repository.ts";
import { keyClass, mirrorPlan, type Entry, type MirrorPlan } from "../src/s3-mirror.ts";
import { selectVersions } from "../src/s3-versions.ts";
import { world, type World } from "./capture-helpers.ts";
import { tempDir } from "./helpers.ts";
import { rig } from "./restic-rig.ts";
import { iso, simBucket, type SimBucket } from "./s3-sim.ts";
import type { Resolved } from "./s3-template.ts";

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

/** The files of a repository directory as `{ key, size }`, with `/` separators, in no particular order. */
export function listDir(location: string): Entry[] {
  const out: Entry[] = [];
  const walk = (dir: string, rel: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const r = rel === "" ? e.name : `${rel}/${e.name}`;
      if (e.isDirectory()) walk(join(dir, e.name), r);
      else out.push({ key: r, size: statSync(join(dir, e.name)).size });
    }
  };
  try { statSync(location); } catch { return out; }
  walk(location, "");
  return out;
}
export function digests(location: string): Map<string, string> {
  return new Map(listDir(location).map((e) => [e.key, createHash("sha256").update(readFileSync(join(location, e.key))).digest("hex")]));
}

export interface Local {
  bin: string; root: string; location: string; key: string; repo: Repository; w: World;
  t1: number; t2: number; t3: number;
  contentA: string; contentB: string; pointA: string; pointB: string;
  listA: Entry[]; listB: Entry[];
}

export function newRig(bin: string, root = tempDir()) { return rig(bin, { root }); }

/** Stores a synthetic set (one dataset `f` of one file) as a capture and returns the point. */
export function storeSet(w: World, content: string, repository: Repository): string {
  mkdirSync(join(w.src, "f"), { recursive: true });
  writeFileSync(join(w.src, "f", "f.txt"), content);
  const r = capture(w.request([{ dataset: "f", sources: [join(w.src, "f")] }]), { ...w.deps, repository });
  if (r.outcome !== "stored" || !r.point) throw new Error(`store ${r.outcome}`);
  return r.point;
}

/** Init and two captures of different synthetic sets one hour apart; the times t1 and t2 are those of the mirror runs. */
export function buildLocal(bin: string): Local {
  const root = tempDir();
  const r = rig(bin, { root });
  const w = world({ repository: r.repo });
  if (r.repo.init().outcome !== "ok") throw new Error("init");
  const t1 = w.clock.ms;
  const contentA = `set-A ${randomBytes(200).toString("hex")}`;
  const pointA = storeSet(w, contentA, r.repo);
  const listA = listDir(r.location);
  w.clock.ms = t1 + HOUR;
  const t2 = w.clock.ms;
  const contentB = `set-B ${randomBytes(200).toString("hex")}`;
  const pointB = storeSet(w, contentB, r.repo);
  const listB = listDir(r.location);
  return { bin, root, location: r.location, key: r.key, repo: r.repo, w, t1, t2, t3: t2 + HOUR, contentA, contentB, pointA, pointB, listA, listB };
}

export const newSim = (local: Local, resolved: Resolved): SimBucket => simBucket({ resolved, clock: () => local.w.clock.ms });

export interface Step { plan: MirrorPlan | null; denied: number; put: number }
/** One mirror run as the writer: list the bucket, plan against `entries`, put the first `limit` uploads in plan order. */
export function mirrorStep(local: Local, sim: SimBucket, entries: Entry[], limit = Infinity): Step {
  const listed = sim.listObjects("writer");
  if (listed.outcome === "denied") return { plan: null, denied: 1, put: 0 };
  const plan = mirrorPlan(entries, listed.objects);
  let denied = 0, put = 0;
  for (const u of plan.uploads.slice(0, limit)) {
    const r = sim.putObject("writer", u.key, readFileSync(join(local.location, u.key)));
    if (r.outcome === "denied") denied++; else put++;
  }
  return { plan, denied, put };
}

/** The two mirror runs of the scenario, at t1 and t2. */
export function mirrorBoth(local: Local, sim: SimBucket): { first: Step; second: Step } {
  local.w.clock.ms = local.t1;
  const first = mirrorStep(local, sim, local.listA);
  local.w.clock.ms = local.t2;
  const second = mirrorStep(local, sim, local.listB);
  return { first, second };
}

export const LAYOUT_DIRS = ["index", "keys", "snapshots", "locks", ...Array.from({ length: 256 }, (_, i) => `data/${i.toString(16).padStart(2, "0")}`)];

export interface Fetched { dir: string; repo: Repository; denied: number; selected: number }
/** The repository as it stood at `atMs`, fetched as the recovery role into an empty directory. */
export function fetchAt(local: Local, sim: SimBucket, atMs: number, only?: { replace: Record<string, string> }): Fetched {
  const dir = join(tempDir(), "fetched");
  mkdirSync(dir, { recursive: true });
  for (const d of LAYOUT_DIRS) mkdirSync(join(dir, d), { recursive: true });
  const repo = rig(local.bin, { root: local.root, location: dir, key: local.key }).repo;
  const listed = sim.listObjectVersions("recovery");
  if (listed.outcome === "denied") return { dir, repo, denied: 1, selected: 0 };
  const sel = selectVersions(listed.versions, iso(atMs));
  let denied = 0;
  for (const s of sel.selected) {
    const got = sim.getObjectVersion("recovery", s.key, only?.replace[s.key] ?? s.version_id);
    if (got.outcome !== "ok") { denied++; continue; }
    mkdirSync(dirname(join(dir, s.key)), { recursive: true });
    writeFileSync(join(dir, s.key), got.bytes);
  }
  return { dir, repo, denied, selected: sel.selected.length };
}

export const pointsOf = (repo: Repository): string[] | string => { const p = repo.points(); return p.outcome === "ok" ? p.points.map((x) => x.id) : p.outcome; };

/** The writer, at t3, puts random bytes over every key and attempts to remove every version listed at t2. */
export function attack(local: Local, sim: SimBucket): { denied: number; attempts: number; versionsBefore: string[] } {
  const listed = sim.listObjectVersions("recovery");
  if (listed.outcome === "denied") throw new Error("setup");
  const before = listed.versions;
  local.w.clock.ms = local.t3;
  let denied = 0, attempts = 0;
  for (const k of [...new Set(before.map((v) => v.key))]) {
    const size = readFileSync(join(local.location, k)).length;
    sim.putObject("writer", k, randomBytes(size));
  }
  for (const v of before) {
    attempts += 2;
    if (sim.deleteObject("writer", v.key).outcome === "denied") denied++;
    if (sim.deleteObjectVersion("writer", v.key, v.version_id).outcome === "denied") denied++;
  }
  return { denied, attempts, versionsBefore: before.map((v) => `${v.key}@${v.version_id}`) };
}

export const restoreVerified = (local: Local, f: Fetched, point: string): { outcome: string; text: string | null } => {
  const target = join(tempDir(), "restored");
  const r = restoreSet({ fs: realCaptureFs, repository: f.repo }, point, target);
  let text: string | null = null;
  try { text = readFileSync(join(target, "data", "f", "0", "f.txt"), "utf8"); } catch { /* not restored */ }
  return { outcome: r.outcome, text };
};
export const classes = (sim: SimBucket): string[] => { const l = sim.listObjects("writer"); return l.outcome === "ok" ? l.objects.map((o) => keyClass(o.key)) : []; };
