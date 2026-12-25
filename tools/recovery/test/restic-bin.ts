// Test-only: gives the tests the pinned Restic binary (spec 449 AC-1). Nothing under src/ imports this file, and the
// binary is fetched into a path the repository ignores, by checksum, and committed nowhere.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
export const PIN: { version: string; platform: string; url: string; asset_sha256: string; binary_sha256: string } =
  JSON.parse(readFileSync(join(here, "..", "restic.json"), "utf8"));
export const CACHE_DIR = join(here, "..", "node_modules", ".cache", `restic-${PIN.version}`);

export type Reason = "platform" | "download" | "checksum" | "decompress";
export type ResticBin = { path: string; reason: null } | { path: null; reason: Reason };

const sha256 = (b: Uint8Array): string => createHash("sha256").update(b).digest("hex");

/** The cached binary when its checksum holds; a file that fails the checksum is removed and never executed. */
export function findCached(cacheDir: string, binarySha: string): string | null {
  const file = join(cacheDir, "restic");
  if (!existsSync(file)) return null;
  if (sha256(readFileSync(file)) === binarySha) return file;
  rmSync(file, { force: true });
  return null;
}

export interface AcquireInit {
  cacheDir: string; platform: string; arch: string; pin: typeof PIN;
  download(url: string): Promise<Uint8Array>;
  decompress(bz2: Uint8Array): Uint8Array | null;
}

export async function acquire(init: AcquireInit): Promise<ResticBin> {
  const { cacheDir, pin } = init;
  const cached = findCached(cacheDir, pin.binary_sha256);
  if (cached !== null) return { path: cached, reason: null };
  if (init.platform !== "linux" || init.arch !== "x64") return { path: null, reason: "platform" };
  let asset: Uint8Array;
  try { asset = await init.download(pin.url); } catch { return { path: null, reason: "download" }; }
  if (sha256(asset) !== pin.asset_sha256) return { path: null, reason: "checksum" };
  const bin = init.decompress(asset);
  if (bin === null) return { path: null, reason: "decompress" };
  if (sha256(bin) !== pin.binary_sha256) return { path: null, reason: "checksum" };
  mkdirSync(cacheDir, { recursive: true });
  const tmp = join(cacheDir, `restic.${process.pid}.${Math.random().toString(36).slice(2)}`);
  writeFileSync(tmp, bin, { mode: 0o755 });
  chmodSync(tmp, 0o755);
  renameSync(tmp, join(cacheDir, "restic"));
  return { path: join(cacheDir, "restic"), reason: null };
}

const realInit = (): AcquireInit => ({
  cacheDir: CACHE_DIR, platform: process.platform, arch: process.arch, pin: PIN,
  async download(url) {
    const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
    if (!res.ok) throw new Error("download");
    return new Uint8Array(await res.arrayBuffer());
  },
  decompress(bz2) {
    const r = spawnSync("bzip2", ["-dc"], { input: bz2, maxBuffer: 1 << 30 });
    return r.status === 0 && r.stdout ? new Uint8Array(r.stdout) : null;
  },
});

/** Resolved once per test file, at collection. */
export const resticBin: ResticBin = await acquire(realInit());

/** `describe` for a suite that needs the binary: on GitHub's runners it fails with the reason word, elsewhere it is skipped. */
export function ruleFor(bin: ResticBin, env: Record<string, string | undefined>): "run" | "skip" | `fail:${Reason}` {
  if (bin.path !== null) return "run";
  return env.GITHUB_ACTIONS === "true" ? `fail:${bin.reason}` : "skip";
}
export function describeRestic(name: string, fn: (bin: string) => void): void {
  const rule = ruleFor(resticBin, process.env);
  if (rule === "run") { const p = resticBin.path!; describe(name, () => fn(p)); return; }
  if (rule === "skip") { describe.skip(name, () => fn("")); return; }
  describe(name, () => { it("needs the pinned restic binary", () => { throw new Error(`restic binary unavailable: ${rule.slice(5)}`); }); });
}

/** One test that always runs and prints the word. */
export function reportRestic(): void {
  it("reports whether the pinned restic binary is available", () => {
    console.log(resticBin.path !== null ? "restic: available" : `restic: unavailable (${resticBin.reason})`);
  });
}
