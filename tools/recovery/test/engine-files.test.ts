import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { processAlive } from "../src/capture-fs.ts";

const src = join(dirname(fileURLToPath(import.meta.url)), "..", "src");
const BEFORE = ["catalog.ts", "custody-register.ts", "custody.ts", "governance.ts", "headroom-assess.ts", "headroom.ts", "inventory.ts", "key-binding.ts", "plan-build.ts", "plan.ts", "policy.ts", "report.ts", "roots.ts", "s3-cost.ts", "s3-mirror.ts", "s3-options.ts", "s3-plan.ts", "s3-versions.ts", "scan.ts"];
/** The source files this spec added. */
export const ENGINE = readdirSync(src).filter((f) => !BEFORE.includes(f));

describe("spec 449 AC-3: what the engine touches", () => {
  it("only the sqlite method imports node:sqlite, and no engine file reaches further", () => {
    for (const f of ["capture-fs.ts", "repository.ts", "restic-repository.ts"]) expect(ENGINE, f).toContain(f);
    for (const f of ENGINE) {
      const t = readFileSync(join(src, f), "utf8");
      const mods = [...t.matchAll(/(?:from|import)\s+["']([^"']+)["']/g)].map((m) => m[1]!);
      for (const m of mods) expect(m.startsWith("node:") || m.startsWith("./"), `${f}: ${m}`).toBe(true);
      expect(mods.filter((m) => m === "node:sqlite").length > 0, f).toBe(f === "method-sqlite-online.ts");
      expect(mods.some((m) => /^node:(child_process|fs\/promises|net|tls|dgram|http|https|http2|worker_threads)$/.test(m)), f).toBe(false);
      expect(mods.some((m) => m === "node:fs") && f !== "capture-fs.ts", f).toBe(false);
      expect(mods.some((m) => /scheduler|\.\.\//.test(m)), f).toBe(false);
      expect(/fetch\(|process\.argv|process\.env|implements\s+KeyedRunner/.test(t), f).toBe(false);
      for (const bad of ["statSync", "realpathSync", "readlinkSync", "symlinkSync", "copyFileSync", "cpSync", "chownSync", "truncateSync"]) expect(new RegExp(`\\b${bad}\\b`).test(t), `${f} ${bad}`).toBe(false);
    }
  });
  it("processAlive tells a live process from a gone one", () => {
    expect(processAlive(process.pid)).toBe(true);
    expect(processAlive(2 ** 22 + 12345)).toBe(false);
    expect(processAlive(0)).toBe(false);
  });
});
