import type { ParsedSpec } from "../spec/parse.ts";
import type { NonWaitingPlanResult } from "../types.ts";
import { isSensitive } from "./sensitive.ts";

const ALWAYS_ALLOWED = [/^schemas\//, /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|Cargo\.lock|dependencies\.lock)$/];

function inScope(file: string, scope: string[]): boolean {
  return scope.some((s) => (s.endsWith("/") ? file.startsWith(s) : file === s));
}

export type ScopeResult = { ok: true } | { ok: false; violations: string[] };

/** `extraAllowed` entries are allowed like plan scope (AC-18: a fix recording an answer passes `docs/decisions/`). */
export function scopeGate(diffFiles: string[], plan: NonWaitingPlanResult, spec: ParsedSpec, sensitiveGlobs: string[], extraAllowed: string[] = []): ScopeResult {
  const scope = [...plan.tasks.flatMap((t) => t.files), ...extraAllowed];
  const violations: string[] = [];
  for (const f of diffFiles) {
    const allowed = ALWAYS_ALLOWED.some((re) => re.test(f));
    if (!allowed && !inScope(f, scope)) violations.push(`${f}: outside plan file scope`);
  }
  for (const f of isSensitive(diffFiles, sensitiveGlobs)) {
    if (!inScope(f, spec.listedPaths)) violations.push(`${f}: sensitive path not listed in the spec`);
  }
  return violations.length ? { ok: false, violations } : { ok: true };
}
