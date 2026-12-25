// Test-only (spec 465): the drill's world, both backends, a repository wrapper and a stepping clock. Nothing under src/
// imports it.
import { createHash } from "node:crypto";
import { chmodSync, existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe } from "vitest";
import { realCaptureFs, type CaptureFs } from "../src/capture-fs.ts";
import { capture } from "../src/capture.ts";
import type { Catalog, Dataset } from "../src/catalog.ts";
import { runDrill, type Check, type DrillRequest, type DrillResult } from "../src/drill.ts";
import type { DrillRecord } from "../src/drill-record.ts";
import { loadPolicy, policyPath, type Policy } from "../src/policy.ts";
import type { PlainResult, PointsResult, Repository } from "../src/repository.ts";
import { planOf, world, type CapSpec, type World } from "./capture-helpers.ts";
import { dataset } from "./helpers.ts";
import { tempDir } from "./helpers.ts";
import { describeRestic } from "./restic-bin.ts";
import { referenceRepository } from "./reference-repository.ts";
import { rig } from "./restic-rig.ts";

export const POLICY: Policy = (() => {
  const r = loadPolicy(readFileSync(policyPath(), "utf8"));
  if (!r.ok) throw new Error("policy on main invalid");
  return r.policy;
})();

export const VERSIONS = { policy_version: POLICY.version, catalog_version: 1 };
export const catalogOf = (datasets: Dataset[]): Catalog => ({ version: 1, root_kinds: { alpha: { describes: "Synthetic." } }, datasets });
export const protect = (id: string, snapshot = "file-copy", priority = "standard"): Dataset => dataset(id, [["alpha", id]], { snapshot, priority });

/** A clock that advances by `step` ms at every reading. */
export function stepClock(start: string, step: number): { now: () => number; readings: () => number } {
  let n = 0;
  const t0 = Date.parse(start);
  return { now: () => t0 + step * n++, readings: () => n };
}

export interface Backend {
  name: string;
  repo: Repository;
  /** The same repository, built anew (no object state of the first). */
  again(): Repository;
  /** Records what the repository holds now. */
  mark(): void;
  /** Overwrites what has been added to the repository since `mark`. */
  damageSinceMark(): void;
}

function listFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const n of readdirSync(dir)) { const p = join(dir, n); if (statSync(p).isDirectory()) listFiles(p, out); else out.push(p); }
  return out;
}

export function referenceBackend(): Backend {
  const location = join(tempDir(), "repo");
  const repo = referenceRepository(location);
  let before = new Set<string>();
  return {
    name: "reference", repo, again: () => referenceRepository(location),
    mark: () => { before = new Set(listFiles(location)); },
    damageSinceMark: () => { for (const f of listFiles(location)) if (!before.has(f) && f.includes("/set/")) writeFileSync(f, Buffer.from(`damaged ${f}`)); },
  };
}

export function resticBackend(bin: string): Backend {
  const r = rig(bin);
  let before = new Set<string>();
  return {
    name: "restic", repo: r.repo, again: () => rig(bin, { root: r.root, location: r.location, key: r.key }).repo,
    mark: () => { before = new Set(listFiles(r.location)); },
    damageSinceMark: () => { for (const f of listFiles(join(r.location, "data"))) if (!before.has(f)) { chmodSync(f, 0o600); writeFileSync(f, Buffer.from(`damaged ${createHash("sha256").update(f).digest("hex")}`)); } },
  };
}

/** The same body on the reference repository and on the pinned Restic (which follows spec 449 AC-1's rule). */
export function onBothBackends(name: string, body: (make: () => Backend) => void): void {
  describe(`${name} (reference repository)`, () => body(referenceBackend));
  describeRestic(`${name} (restic)`, (bin) => body(() => resticBackend(bin)));
}

/** A repository that delegates and lets a test change what an operation answers or leaves. */
export interface Hooks {
  verify?: (real: Repository, o: { readData: boolean }) => PlainResult;
  points?: (real: Repository) => PointsResult;
  restore?: (real: Repository, point: string, target: string) => PlainResult;
  afterRestore?: (point: string, target: string) => void;
}
export function wrap(real: Repository, h: Hooks): Repository & { calls: string[] } {
  const calls: string[] = [];
  return {
    kind: real.kind, location: real.location, calls,
    version: () => { calls.push("version"); return real.version(); },
    init: () => { calls.push("init"); return real.init(); },
    store: (s, t) => { calls.push("store"); return real.store(s, t); },
    points: () => { calls.push("points"); return h.points ? h.points(real) : real.points(); },
    verify: (o) => { calls.push("verify"); return h.verify ? h.verify(real, o) : real.verify(o); },
    restore: (p, t) => {
      calls.push("restore");
      const r = h.restore ? h.restore(real, p, t) : real.restore(p, t);
      if (r.outcome === "ok") h.afterRestore?.(p, t);
      return r;
    },
    clearStaleLocks: () => { calls.push("clearStaleLocks"); return real.clearStaleLocks(); },
  };
}

/** The world of a capture over any repository, initialized. */
export function worldOn(repository: Repository): World {
  const w = world({ repository });
  (w as { repo: Repository }).repo = repository;
  const r = repository.init();
  if (r.outcome !== "ok") throw new Error(`init: ${r.outcome}`);
  return w;
}

const CONTRACTS: Record<string, { consistency: string; incomplete_tail: string }> = {
  "git-bundle": { consistency: "bundle", incomplete_tail: "none" },
  export: { consistency: "adapter-export", incomplete_tail: "none" },
};

/** Captures `caps` at `at` and answers the point's id. */
export function captureAt(w: World, caps: CapSpec[], at: string, methods = w.deps.methods, plan?: Record<string, unknown>): string {
  w.clock.ms = Date.parse(at);
  const p = plan ?? planOf(caps, VERSIONS);
  if (plan === undefined) for (const c of (p as { captures: Array<{ snapshot: string; contract: Record<string, unknown> }> }).captures) if (CONTRACTS[c.snapshot]) c.contract = { source: "x", ...CONTRACTS[c.snapshot], manifest: [] };
  const res = capture(w.request(caps, undefined, { plan: p }), { ...w.deps, methods });
  if (res.outcome !== "stored") throw new Error(`capture ${res.outcome}: ${JSON.stringify(res)}`);
  return res.point!;
}

export const NOW = "2026-03-02T12:00:00Z";

export function request(catalog: Catalog, over: Partial<DrillRequest> = {}): DrillRequest {
  return { kind: "full", evidence: "synthetic", catalog, policy: POLICY, work: join(tempDir(), "work"), max_fallback: 2, sample: null, ...over };
}

export async function drill(repository: Repository, catalog: Catalog, checks: Check[], over: Partial<DrillRequest> = {}, deps: { fs?: CaptureFs; now?: () => number } = {}): Promise<DrillRecord> {
  const r = await runDrill({ fs: deps.fs ?? realCaptureFs, repository, now: deps.now ?? stepClock(NOW, 1000).now, checks }, request(catalog, over));
  if ("outcome" in r && r.outcome === "refused") throw new Error(`refused: ${(r as { codes: string[] }).codes.join()}`);
  return r as DrillRecord;
}

export const result = (r: DrillResult): DrillRecord => r as DrillRecord;

/** Removes what a capture leaves on this machine: the sources, the staging and the state (spec 465 AC-2). */
export function removeMachine(w: World): void {
  for (const d of [w.src, w.staging, w.state]) { try { rmTree(d); } catch { /* none */ } }
}
import { rmSync } from "node:fs";
function rmTree(d: string): void { rmSync(d, { recursive: true, force: true }); }

/** A check that records what it was run on. */
export function recorder(name: string, applies: (id: string) => boolean = () => true, status: "passed" | "failed" = "passed", codes: string[] = []): Check & { ran: string[] } {
  const ran: string[] = [];
  return { name, ran, applies: (d) => applies(d.id), run: (ctx) => { ran.push(ctx.dataset.id); return { status, codes }; } };
}
