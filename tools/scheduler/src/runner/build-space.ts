import { readdir } from "node:fs/promises";
import type { AgentStageName } from "../types.ts";
import type { StatePaths } from "../state/paths.ts";
import { readClaim } from "../state/claims.ts";
import { allocatedBytes, HOLDER_WALK_MAX, SWEEP_FREE_BYTES } from "../service/sweep.ts";
import { statfsFreeSpace, type FreeSpace } from "./host-space.ts";

/**
 * Spec 362: a stage that builds starts only when its volume has room for what it may still write. The values change
 * when the host or the build does, so they are constants, not parameters.
 */
export const BUILD_STAGES: readonly AgentStageName[] = ["spec", "design", "implement", "fix"];
export const BUILD_RESERVE_BYTES = 8 * 2 ** 30;
export const LIGHT_RESERVE_BYTES = 2 ** 30;
export const MIN_NEED_BYTES = 512 * 2 ** 20;
export const BUILD_FLOOR_BYTES = SWEEP_FREE_BYTES;
export const BUILD_DEFER_S = 300;

export const isBuildStage = (stage: string): boolean => (BUILD_STAGES as readonly string[]).includes(stage);

/** AC-2: what a stage may still write, given the bytes its worktree holds now. */
export function needBytes(stage: string, held: number): number {
  const reserve = stage === "implement" || stage === "fix" ? BUILD_RESERVE_BYTES : LIGHT_RESERVE_BYTES;
  return Math.max(reserve - held, MIN_NEED_BYTES);
}

/** AC-4: whether a postponement is a build deferral (it carries no `quota`, and its reason starts with `space: `). */
export const isBuildDefer = (event: { type: string; reason?: string; postpone?: boolean; quota?: boolean }): boolean =>
  event.type === "stage_failed" && event.postpone === true && event.quota !== true && (event.reason ?? "").startsWith("space: ");

export interface AdmitResult {
  admitted: boolean;
  /** Null when free space could not be read (the stage is admitted). */
  free: number | null;
  need: number;
  reserved: number;
  floor: number;
  /** The issues counted in `reserved`. */
  running: number[];
}

export interface Blocked {
  issue: number;
  stage: string;
  required_bytes: number;
  at: string;
}

export interface BuildSpaceDeps {
  paths: StatePaths;
  freeSpace?: (path: string) => Promise<FreeSpace>;
  /** The bytes a worktree holds; a throw, or `cut`, counts as 0. */
  walk?: (worktree: string) => Promise<{ bytes: number; cut: boolean }>;
  now?: () => Date;
  log: (rec: Record<string, unknown>) => void;
}

export interface BuildSpace {
  admit(issue: number, stage: string, worktree: string): Promise<AdmitResult>;
  release(issue: number): void;
  /** AC-5: true once after each deferral. */
  takeSweepRequest(): boolean;
  blocked(): Blocked | null;
}

export function createBuildSpace(deps: BuildSpaceDeps): BuildSpace {
  const read = deps.freeSpace ?? statfsFreeSpace;
  const walk = deps.walk ?? ((w: string) => allocatedBytes(w, HOLDER_WALK_MAX));
  const now = deps.now ?? (() => new Date());
  const admitted = new Map<number, { stage: string; worktree: string }>();
  let chain: Promise<unknown> = Promise.resolve();
  let sweepAsked = false;
  let armed = false;
  let swept = false;
  let blocked: Blocked | null = null;

  const held = async (worktree: string): Promise<number> => {
    try {
      const r = await walk(worktree);
      return r.cut ? 0 : r.bytes;
    } catch {
      return 0;
    }
  };

  const building = async (self: number): Promise<Map<number, { stage: string; worktree: string }>> => {
    const out = new Map<number, { stage: string; worktree: string }>();
    for (const [n, v] of admitted) if (n !== self) out.set(n, v);
    const names = await readdir(deps.paths.claims).catch(() => [] as string[]);
    for (const name of names) {
      const m = /^(\d+)\.json$/.exec(name);
      if (!m) continue;
      const n = Number(m[1]);
      if (n === self || out.has(n)) continue;
      const claim = await readClaim(deps.paths, n).catch(() => null);
      if (claim?.run_id && isBuildStage(claim.state.stage)) out.set(n, { stage: claim.state.stage, worktree: claim.worktree });
    }
    return out;
  };

  const decide = async (issue: number, stage: string, worktree: string): Promise<AdmitResult> => {
    const floor = BUILD_FLOOR_BYTES;
    const need = needBytes(stage, await held(worktree));
    const others = await building(issue);
    let reserved = 0;
    for (const [, v] of others) reserved += needBytes(v.stage, await held(v.worktree));
    const running = [...others.keys()].sort((a, b) => a - b);
    let free: number | null = null;
    try {
      free = (await read(deps.paths.worktrees)).bytes;
    } catch (e) {
      deps.log({ kind: "host-space-unknown", path: deps.paths.worktrees, error: e instanceof Error ? e.message : String(e) });
    }
    if (free === null || free >= floor + need + reserved) {
      admitted.set(issue, { stage, worktree });
      blocked = null;
      armed = swept = false;
      return { admitted: true, free, need, reserved, floor, running };
    }
    sweepAsked = true;
    if (running.length > 0) {
      blocked = null;
      armed = swept = false;
    } else if (armed && swept) {
      const first = blocked === null;
      blocked = { issue, stage, required_bytes: floor + need, at: now().toISOString() };
      if (first) deps.log({ kind: "build-space-blocked", ...blocked });
    } else armed = true;
    return { admitted: false, free, need, reserved, floor, running };
  };

  return {
    admit(issue, stage, worktree) {
      const p = chain.then(() => decide(issue, stage, worktree));
      chain = p.catch(() => undefined);
      return p;
    },
    release(issue) {
      admitted.delete(issue);
    },
    takeSweepRequest() {
      if (!sweepAsked) return false;
      sweepAsked = false;
      if (armed) swept = true;
      return true;
    },
    blocked: () => blocked,
  };
}
