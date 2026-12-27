import { readdir } from "node:fs/promises";
import type { AgentStageName } from "../types.ts";
import type { ChainState } from "../chain/types.ts";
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

/** Spec 517 AC-3: the paths that no Cargo or ESP-IDF build reads. */
export const LIGHT_PATHS: readonly string[] = ["tools/", "agents/", "web/", "specs/", "docs/", "schemas/scheduler/", "hardware/", ".github/"];
/** Spec 517 AC-3: a file of a Rust or ESP-IDF build, wherever it lies. */
export const BUILD_FILE_NAMES: readonly string[] = ["Cargo.toml", "Cargo.lock", "build.rs", "rust-toolchain.toml", "CMakeLists.txt", "sdkconfig"];

export type ReserveClass = "build" | "light";

const isLightPath = (path: string): boolean =>
  LIGHT_PATHS.some((p) => path.startsWith(p)) && !path.split("/").some((seg) => BUILD_FILE_NAMES.includes(seg));

/** Spec 517 AC-3: the reserve class a chain state's stage asks with. */
export function reserveFor(state: ChainState): ReserveClass {
  const stage = state.stage === "waiting" ? state.resumeStage : state.stage;
  if (stage === "spec" || stage === "design") return "light";
  if (stage === "fix" && state.track === "spec") return "light";
  if (stage !== "implement" && stage !== "fix") return "build";
  const files = (state.plan?.tasks ?? []).flatMap((t) => t.files ?? []);
  return files.length > 0 && files.every(isLightPath) ? "light" : "build";
}

/** AC-2: what a stage may still write, given the bytes its worktree holds now. */
export function needBytes(stage: string, held: number, reserve?: ReserveClass): number {
  const cls = reserve ?? (stage === "implement" || stage === "fix" ? "build" : "light");
  const r = cls === "light" ? LIGHT_RESERVE_BYTES : BUILD_RESERVE_BYTES;
  return Math.max(r - held, MIN_NEED_BYTES);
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
  /** Spec 558 AC-4: the private lane's records; its claims are scanned beside the public ones, keyed `private:<n>`. */
  privatePaths?: StatePaths;
  freeSpace?: (path: string) => Promise<FreeSpace>;
  /** The bytes a worktree holds; a throw, or `cut`, counts as 0. */
  walk?: (worktree: string) => Promise<{ bytes: number; cut: boolean }>;
  now?: () => Date;
  log: (rec: Record<string, unknown>) => void;
}

export interface BuildSpace {
  /** `lane` (spec 558 AC-4): `private` keys the admission apart from the public issue of the same number. */
  admit(issue: number, stage: string, worktree: string, reserve?: ReserveClass, lane?: "private"): Promise<AdmitResult>;
  release(issue: number, lane?: "private"): void;
  /** AC-5: true once after each deferral. */
  takeSweepRequest(): boolean;
  blocked(): Blocked | null;
}

export function createBuildSpace(deps: BuildSpaceDeps): BuildSpace {
  const read = deps.freeSpace ?? statfsFreeSpace;
  const walk = deps.walk ?? ((w: string) => allocatedBytes(w, HOLDER_WALK_MAX));
  const now = deps.now ?? (() => new Date());
  const admitted = new Map<string, { stage: string; worktree: string; reserve?: ReserveClass }>();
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

  const keyOf = (n: number, lane?: "private"): string => `${lane === "private" ? "private" : "issue"}:${n}`;
  const building = async (self: string): Promise<Map<string, { stage: string; worktree: string; reserve?: ReserveClass }>> => {
    const out = new Map<string, { stage: string; worktree: string; reserve?: ReserveClass }>();
    for (const [k, v] of admitted) if (k !== self) out.set(k, v);
    for (const [lane, p] of [[undefined, deps.paths], ["private" as const, deps.privatePaths]] as const) {
      if (!p) continue;
      const names = await readdir(p.claims).catch(() => [] as string[]);
      for (const name of names) {
        const m = /^(\d+)\.json$/.exec(name);
        if (!m) continue;
        const n = Number(m[1]), k = keyOf(n, lane);
        if (k === self || out.has(k)) continue;
        const claim = await readClaim(p, n).catch(() => null);
        if (claim?.run_id && isBuildStage(claim.state.stage)) out.set(k, { stage: claim.state.stage, worktree: claim.worktree, reserve: reserveFor(claim.state) });
      }
    }
    return out;
  };

  const decide = async (issue: number, stage: string, worktree: string, reserve?: ReserveClass, lane?: "private"): Promise<AdmitResult> => {
    const self = keyOf(issue, lane);
    const floor = BUILD_FLOOR_BYTES;
    const need = needBytes(stage, await held(worktree), reserve);
    const others = await building(self);
    let reserved = 0;
    for (const [, v] of others) reserved += needBytes(v.stage, await held(v.worktree), v.reserve);
    const running = [...others.keys()].map((k) => Number(k.split(":")[1])).sort((a, b) => a - b);
    let free: number | null = null;
    try {
      free = (await read(deps.paths.worktrees)).bytes;
    } catch (e) {
      deps.log({ kind: "host-space-unknown", path: deps.paths.worktrees, error: e instanceof Error ? e.message : String(e) });
    }
    if (free === null || free >= floor + need + reserved) {
      admitted.set(self, { stage, worktree, reserve });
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
    admit(issue, stage, worktree, reserve, lane) {
      const p = chain.then(() => decide(issue, stage, worktree, reserve, lane));
      chain = p.catch(() => undefined);
      return p;
    },
    release(issue, lane) {
      admitted.delete(keyOf(issue, lane));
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
