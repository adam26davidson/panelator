import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const FILES = ["runbook-steps.ts", "runbook.ts", "rehearsal.ts"].map((f) => join(repo, "tools/recovery/src", f));

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    if (n === "node_modules" || n === "target" || n === ".git") continue;
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}

describe("spec 483 AC-20: inactive", () => {
  it("keeps the three sources to ./ imports and clear of the banned names", () => {
    for (const f of FILES) {
      const t = readFileSync(f, "utf8");
      const mods = [...t.matchAll(/(?:from|import)\s+["']([^"']+)["']/g)].map((m) => m[1]!);
      for (const m of mods) {
        expect(m.startsWith("./"), `${f} ${m}`).toBe(true);
        expect(/drill|health/.test(m), `${f} ${m}`).toBe(false);
      }
      for (const bad of ["process.", ["fet", "ch("].join(""), "Date.now", "new Date()"]) expect(t.includes(bad), `${f} ${bad}`).toBe(false);
      expect(/["'`]real["'`]/.test(t), f).toBe(false);
    }
  });
  it("is named by no scheduler, hil, console, agents or workflow file", () => {
    const needles = ["recovery/src/" + "runbook", "recovery/src/" + "rehearsal", "recovery/" + "runbook.txt", "recovery/" + "activation.txt"];
    for (const dir of ["tools/scheduler/src", "tools/scheduler/bin", "tools/hil/src", "console/src", "agents", ".github/workflows"]) {
      let files: string[] = [];
      try { files = walk(join(repo, dir)); } catch { continue; }
      for (const f of files) {
        if (!/\.(ts|tsx|js|mjs|json|ya?ml|md|txt|sh)$/.test(f)) continue;
        const t = readFileSync(f, "utf8");
        for (const n of needles) expect(t.includes(n), `${f} ${n}`).toBe(false);
      }
    }
  });
});

describe("spec 483 AC-21: the README entry", () => {
  it("names the two texts and holds the three phrases, before the sentence on CI's typecheck", () => {
    const text = readFileSync(join(repo, "tools/README.md"), "utf8");
    const at = text.indexOf("- `recovery/`");
    const entry = text.slice(at, text.indexOf("\n- `scheduler/`", at));
    const ci = entry.indexOf("CI's `node-e2e` job runs");
    expect(ci).toBeGreaterThan(0);
    for (const p of ["tools/recovery/runbook.txt", "tools/recovery/activation.txt", "rehearsed on synthetic data only", "no command runs a recovery", "approves nothing"]) {
      expect(entry, p).toContain(p);
      expect(entry.indexOf(p), p).toBeLessThan(ci);
    }
  });
});
