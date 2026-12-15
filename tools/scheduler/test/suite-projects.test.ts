import { describe, expect, it } from "vitest";
import { configDefaults } from "vitest/config";
import { E2E_FILES } from "./helpers/e2e-files.ts";
import { suiteProjects } from "./helpers/suite-projects.ts";

const CHECK = "tools/scheduler/test/e2e-event-kinds.test.ts";
const SETUP = ["tools/scheduler/test/helpers/test-tmpdir.ts"];
const chains = E2E_FILES.map((n) => `tools/scheduler/test/${n}.test.ts`);

const shape = (part: string) =>
  suiteProjects(part).map((p) => ({
    name: p.test.name,
    include: p.test.include,
    exclude: p.test.exclude,
    globalSetup: p.test.globalSetup,
    groupOrder: p.test.sequence.groupOrder,
  }));

describe("suiteProjects", () => {
  it("whole suite: tests, after, web", () => {
    expect(shape("")).toEqual([
      { name: "tests", include: ["tools/**/*.test.ts"], exclude: [...configDefaults.exclude, CHECK], globalSetup: SETUP, groupOrder: 0 },
      { name: "after", include: [CHECK], exclude: undefined, globalSetup: undefined, groupOrder: 1 },
      { name: "web", include: ["web/checks.test.ts"], exclude: undefined, globalSetup: SETUP, groupOrder: 2 },
    ]);
  });

  it("e2e-chains: the chains and the after group", () => {
    expect(shape("e2e-chains")).toEqual([
      { name: "tests", include: chains, exclude: [...configDefaults.exclude, CHECK], globalSetup: SETUP, groupOrder: 0 },
      { name: "after", include: [CHECK], exclude: undefined, globalSetup: undefined, groupOrder: 1 },
    ]);
  });

  it("rest: one project that keeps the web checks", () => {
    expect(shape("rest")).toEqual([
      {
        name: "tests",
        include: ["tools/**/*.test.ts", "web/checks.test.ts"],
        exclude: [...configDefaults.exclude, CHECK, ...chains],
        globalSetup: SETUP,
        groupOrder: 0,
      },
    ]);
  });

  it("rejects another value", () => {
    expect(() => suiteProjects("bogus")).toThrow(/PANELATOR_TEST_PART/);
  });

  it("whole suite: the web checks are in the web project only, in the last group", () => {
    const ps = suiteProjects("");
    const holders = ps.filter((p) => p.test.include.includes("web/checks.test.ts")).map((p) => p.test.name);
    expect(holders).toEqual(["web"]);
    const web = ps.find((p) => p.test.name === "web")!;
    for (const p of ps) if (p !== web) expect(web.test.sequence.groupOrder).toBeGreaterThan(p.test.sequence.groupOrder);
  });
});
