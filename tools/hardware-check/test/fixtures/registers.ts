// Fictional registers for spec 427. Nothing here is a real order, supplier or person.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stringify } from "yaml";
import { CANARIES as BASE_CANARIES } from "./records.ts";

export const HEX40 = "c0ffee".repeat(6) + "c0ff";
export const HEX64 = "ca4a41".repeat(10) + "ca4a";
export const REGISTER_CANARIES = [...BASE_CANARIES, HEX40, HEX64];

export const COMMIT = "1111111111111111111111111111111111111111";
export const COMMIT2 = "2222222222222222222222222222222222222222";
export const SHA = "a".repeat(64);
export const SHA2 = "b".repeat(64);

type R = Record<string, unknown>;
export interface Register extends R {
  packages: R[];
  attempts: R[];
  observations: R[];
  evidence: R[];
  actions: R[];
  receipts: R[];
}

export function emptyRegister(): Register {
  return { schema: "panelator-hardware-register", version: 1, packages: [], attempts: [], observations: [], evidence: [], actions: [], receipts: [] };
}

export const pkg = (id = "pkg-a", revision = "A2", commit = COMMIT, sha = SHA): R => ({ id, revision, design_commit: commit, gerber_sha256: sha });
export const attempt = (id: string, package_ = "pkg-a", replaces?: string): R => ({ id, package: package_, ...(replaces ? { replaces } : {}) });
export const obs = (attempt_: string, aspect: string, state: string, observed: string, count?: number): R => ({
  attempt: attempt_, aspect, state, observed, ...(count === undefined ? {} : { count }),
});
export const ev = (attempt_: string, kind: string, state: string, observed: string): R => ({ attempt: attempt_, kind, state, observed });

/** A register with one package, one attempt and a few fictional extras that the reader must skip. */
export function oneAttempt(): Register {
  const r = emptyRegister();
  r.packages.push({ ...pkg(), order_ref: "ORD-FICTIONAL-1", note: "fictional note" });
  r.attempts.push({ ...attempt("try-1"), order_ref: "ORD-FICTIONAL-2", cost: "USD 0 fictional" });
  r.observations.push(obs("try-1", "disposition", "submitted", "2026-12-01"));
  r.actions.push({ category: "follow-up", owner: "maintainer", state: "open", next: "fictional", due_on: "2026-12-30", attempt: "try-1" });
  return r;
}

export function recordFor(over: R = {}): { ok: true; value: unknown } {
  return { ok: true, value: { prototype: { revision: "A2", design_commit: COMMIT, gerber_sha256: SHA, ...over } } };
}

const made: string[] = [];
export function writeRegisterDir(value: unknown, extraFiles: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), "panelator-test-hwcheck-"));
  made.push(dir);
  writeFileSync(join(dir, "register.yaml"), typeof value === "string" ? value : stringify(value));
  for (const [name, text] of Object.entries(extraFiles)) writeFileSync(join(dir, name), text);
  return dir;
}
export function emptyDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "panelator-test-hwcheck-"));
  made.push(dir);
  return dir;
}
/** A filename-safe form of a canary, for a directory name. */
export const safeCanary = (c: string): string => c.replace(/[^A-Za-z0-9._-]/g, "_");
/**
 * A register directory whose own name (and its parent's) holds canaries.
 * `how` is a register value, a string of YAML, "unreadable" (register.yaml is a directory) or "missing".
 */
export function canaryNamedDir(how: unknown): string {
  const parent = mkdtempSync(join(tmpdir(), `panelator-test-hwcheck-${safeCanary(REGISTER_CANARIES[0]!)}-`));
  made.push(parent);
  const dir = join(parent, `reg-${safeCanary(REGISTER_CANARIES[1]!)}-${safeCanary(REGISTER_CANARIES[4]!)}`);
  mkdirSync(dir);
  if (how === "unreadable") mkdirSync(join(dir, "register.yaml"));
  else if (how === "missing") rmSync(dir, { recursive: true });
  else writeFileSync(join(dir, "register.yaml"), typeof how === "string" ? how : stringify(how));
  return dir;
}
export function removeMade(): void {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
}
