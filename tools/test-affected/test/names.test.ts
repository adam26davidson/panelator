import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { namedPaths } from "../src/names.ts";

const F = "tools/p/test/x.test.ts";

describe("namedPaths (spec 433 AC-6)", () => {
  it("1: a literal relative to the test file", () => {
    expect(namedPaths(F, 'new URL("../src/cli.ts", import.meta.url)')).toEqual(["src/cli.ts", "tools/p/src/cli.ts", "tools/src/cli.ts"]);
  });
  it("2: a literal from the root", () => {
    expect(namedPaths(F, '"tools/q/bin/run.ts"')).toContain("tools/q/bin/run.ts");
  });
  it("3: a literal relative to the package", () => {
    expect(namedPaths(F, 'join(root, "bin/run.ts")')).toContain("tools/p/bin/run.ts");
  });
  it("4: joined segments, double and single quotes", () => {
    expect(namedPaths(F, 'join(here, "..", "bin", "run.ts")')).toContain("tools/p/bin/run.ts");
    expect(namedPaths(F, "join(agents, '..', 'tools', 'q', 'bin', 'run.ts')")).toContain("tools/q/bin/run.ts");
  });
  it("5: a .tsx path", () => {
    expect(namedPaths(F, '"src/a.tsx"')).toContain("tools/p/src/a.tsx");
  });
  it("6: a comment ending a sentence", () => {
    expect(namedPaths(F, "// see src/a.ts.")).toContain("tools/p/src/a.ts");
  });
  it("7: names nothing", () => {
    for (const t of ['"run.ts"', 'join(binDir, "run.ts")', '"src/a.tsv"', '"src/a.ts-old"', '"/abs/src/a.ts"']) {
      expect(namedPaths(F, t), t).toEqual([]);
    }
  });
  it("8: nothing leaves the repository, each path once", () => {
    const r = namedPaths(F, '"../../../../x/a.ts" "src/a.ts" "src/a.ts"');
    expect(r.some((p) => p.startsWith(".."))).toBe(false);
    expect(new Set(r).size).toBe(r.length);
  });
  it("finds the CLI under test in cli.test.ts (the issue's case)", () => {
    const text = readFileSync(fileURLToPath(new URL("./cli.test.ts", import.meta.url)), "utf8");
    expect(namedPaths("tools/test-affected/test/cli.test.ts", text)).toContain("tools/test-affected/src/cli.ts");
  });
});
