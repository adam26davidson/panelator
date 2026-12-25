import { describe, expect, it } from "vitest";
import { vitestRun } from "../src/command.ts";
import type { Selection } from "../src/select.ts";

const sel = (over: Partial<Selection>): Selection => ({ mode: "affected", reasons: [], files: [], projects: [], checks: [], named: [], ...over });

describe("vitestRun (spec 278 AC-9)", () => {
  it("affected: the projects, then the files", () => {
    const r = vitestRun(sel({ projects: ["tests"], files: ["a.test.ts", "b.test.ts"] }), {});
    expect(r?.cmd).toBe("pnpm");
    expect(r?.args).toEqual(["exec", "vitest", "run", "--project", "tests", "a.test.ts", "b.test.ts"]);
  });
  it("affected with the web checks names both projects before the files", () => {
    const r = vitestRun(sel({ projects: ["tests", "web"], files: ["tools/x/test/a.test.ts", "web/checks.test.ts"] }), {});
    expect(r?.args).toEqual([
      "exec", "vitest", "run", "--project", "tests", "--project", "web", "tools/x/test/a.test.ts", "web/checks.test.ts",
    ]);
  });
  it("full runs the root test script, which admits one whole suite per host (spec 460 AC-3)", () => {
    const r = vitestRun(sel({ mode: "full" }), {});
    expect(r?.cmd).toBe("pnpm");
    expect(r?.args).toEqual(["run", "test"]);
  });
  it("the env loses PANELATOR_TEST_PART and the given one is unchanged", () => {
    for (const s of [sel({ mode: "full" }), sel({ projects: ["tests"], files: ["a.test.ts"] })]) {
      const env = { PANELATOR_TEST_PART: "rest", OTHER: "1" };
      const r = vitestRun(s, env);
      expect(r?.env).toEqual({ OTHER: "1" });
      expect(env).toEqual({ PANELATOR_TEST_PART: "rest", OTHER: "1" });
    }
  });
  it("docs and affected with no file give undefined", () => {
    expect(vitestRun(sel({ mode: "docs", files: ["a.test.ts"] }), {})).toBeUndefined();
    expect(vitestRun(sel({}), {})).toBeUndefined();
  });
});
