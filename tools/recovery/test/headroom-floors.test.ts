import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as floors from "../../scheduler/src/runner/disk-floors.ts";
import * as host from "../../scheduler/src/runner/host-space.ts";
import * as sweep from "../../scheduler/src/service/sweep.ts";

describe("spec 441 AC-1: one definition of the floors", () => {
  it("re-exports the same constants and function from the old files", () => {
    for (const k of ["MIN_FREE_BYTES", "MIN_FREE_INODES", "STATE_WRITE_FLOOR_BYTES", "STATE_WRITE_FLOOR_INODES", "statfsFreeSpace"] as const) {
      expect(host[k], k).toBe(floors[k]);
    }
    expect(sweep.SWEEP_FREE_BYTES).toBe(floors.SWEEP_FREE_BYTES);
    expect(sweep.SWEEP_FREE_INODES).toBe(floors.SWEEP_FREE_INODES);
  });
  it("has exactly one import statement in the floors file, from node:fs/promises", () => {
    const text = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../scheduler/src/runner/disk-floors.ts"), "utf8");
    const imports = text.match(/\bimport\b/g) ?? [];
    expect(imports.length).toBe(1);
    expect(text).toContain('import { statfs } from "node:fs/promises";');
    expect(text.includes(["tools", "recovery", "src"].join("/"))).toBe(false);
  });
});
