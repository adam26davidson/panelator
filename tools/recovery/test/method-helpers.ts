// Test-only: a real stage and method context over a temporary directory.
import { join } from "node:path";
import { realCaptureFs, type CaptureFs } from "../src/capture-fs.ts";
import type { Method, MethodContext } from "../src/method.ts";
import { MARKER, createStage, type Limits } from "../src/stage.ts";
import { tempDir } from "./helpers.ts";

export const LIMITS: Limits = { max_scratch_bytes: 64 << 20, max_scratch_inodes: 10_000, max_entries: 1000, max_depth: 8, file_attempts: 3, store_attempts: 3 };

export function runMethod(method: Method, sources: string[], over: { fs?: CaptureFs; limits?: Partial<Limits>; excludes?: string[]; id?: string; staging?: string } = {}) {
  const fs = over.fs ?? realCaptureFs;
  const limits = { ...LIMITS, ...over.limits };
  const staging = over.staging ?? join(tempDir(), "run-x");
  const stage = createStage(fs, staging, MARKER, limits);
  const ctx: MethodContext = { fs, stage, id: over.id ?? "ds", sources, excludes: over.excludes ?? [], limits };
  return { stage, staging, ctx, run: () => method.run(ctx) };
}

/** A CaptureFs that calls `hook(name, args)` before each call, to change the world between two reads. */
export function hooked(hook: (name: string, args: unknown[]) => void, base: CaptureFs = realCaptureFs): CaptureFs {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(base)) out[k] = (...a: unknown[]) => { hook(k, a); return (v as (...x: unknown[]) => unknown)(...a); };
  return out as unknown as CaptureFs;
}
