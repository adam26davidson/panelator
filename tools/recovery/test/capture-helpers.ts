// Test-only helpers for the capture's tests: a synthetic plan, a world of temporary directories and the injected deps.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { realCaptureFs, type CaptureFs } from "../src/capture-fs.ts";
import type { CaptureDeps, CaptureRequest, Headroom } from "../src/capture.ts";
import { fileCopy } from "../src/method-file-copy.ts";
import { jsonlPrefix } from "../src/method-jsonl-prefix.ts";
import { sqliteOnline } from "../src/method-sqlite-online.ts";
import type { Repository } from "../src/repository.ts";
import type { Limits } from "../src/stage.ts";
import { tempDir } from "./helpers.ts";
import { referenceRepository, type RefRepo } from "./reference-repository.ts";

export const METHODS = { "file-copy": fileCopy, "jsonl-prefix": jsonlPrefix, "sqlite-online": sqliteOnline };
const CONTRACTS: Record<string, { consistency: string; incomplete_tail: string }> = {
  "file-copy": { consistency: "file", incomplete_tail: "none" },
  "jsonl-prefix": { consistency: "committed-prefix", incomplete_tail: "flag" },
  "sqlite-online": { consistency: "online-snapshot", incomplete_tail: "none" },
};

export interface CapSpec { dataset: string; sources: string[]; snapshot?: string; excludes?: string[]; privacy?: string; depends_on?: string[]; interval_s?: number | null; rpo_s?: number }
export function planOf(caps: CapSpec[], over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    format: "panelator-recovery-capture-plan", version: 1, authorizes: "nothing", policy_version: 3, catalog_version: 5, generated_at: "2026-03-01T00:00:00Z",
    evidence: { observed_at: "2026-03-01T00:00:00Z", age_s: 0, status: "fresh", host_label: "h" },
    roots: [], targets: [], datasets: [], denied_inputs: [], ready: true,
    captures: caps.map((c) => ({
      dataset: c.dataset, root: 0, sources: c.sources, excludes: c.excludes ?? [], privacy: c.privacy ?? "internal", priority: "standard", rpo_s: c.rpo_s ?? 86400, rto_s: null,
      frequency: "daily", interval_s: c.interval_s === undefined ? 86400 : c.interval_s, retention: {}, snapshot: c.snapshot ?? "file-copy",
      contract: { source: "local-root", ...CONTRACTS[c.snapshot ?? "file-copy"]!, manifest: [] }, depends_on: c.depends_on ?? [], unique_work: "none", files: null, bytes: null,
    })),
    ...over,
  };
}

export const LIMITS: Limits = { max_scratch_bytes: 64 << 20, max_scratch_inodes: 10_000, max_entries: 1000, max_depth: 8, file_attempts: 3, store_attempts: 3 };

export interface World {
  base: string; src: string; staging: string; state: string; repoDir: string; repo: RefRepo; deps: CaptureDeps;
  clock: { ms: number }; headroom: { next: () => Headroom };
  request(caps: CapSpec[], allow?: string[], over?: Partial<CaptureRequest>): CaptureRequest;
}

export function world(over: { fs?: CaptureFs; repository?: Repository } = {}): World {
  const base = tempDir();
  const src = join(base, "src");
  const staging = join(base, "staging");
  const state = join(base, "state");
  const repoDir = join(base, "repo");
  for (const d of [src, staging, state]) mkdirSync(d);
  const repo = referenceRepository(repoDir);
  repo.init();
  const clock = { ms: Date.parse("2026-03-01T12:00:00Z") };
  const headroom = { next: (): Headroom => ({ decision: "proceed", reasons: [], next_check_at: null }) };
  let n = 0;
  const deps: CaptureDeps = {
    fs: over.fs ?? realCaptureFs, repository: over.repository ?? repo, methods: METHODS, now: () => clock.ms,
    randomId: () => (++n).toString(16).padStart(32, "0"), headroom: () => headroom.next(), isAlive: () => false,
  };
  return {
    base, src, staging, state, repoDir, repo, deps, clock, headroom,
    request: (caps, allow = caps.map((c) => c.dataset), o = {}) => ({ plan: planOf(caps), allow, staging, state, limits: LIMITS, ...o }),
  };
}
