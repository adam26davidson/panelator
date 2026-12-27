import { configDefaults } from "vitest/config";
import { expect, test } from "vitest";
import { E2E_FILES } from "./helpers/e2e-files.ts";
import { suiteConfig, suiteProjects } from "./helpers/suite-projects.ts";

const defaults = configDefaults.exclude;
const check = "tools/scheduler/test/e2e-event-kinds.test.ts";
const chains = E2E_FILES.map((n) => `tools/scheduler/test/${n}.test.ts`);
const summary = (part: string) =>
  suiteProjects(part).map((p) => ({
    name: p.test.name,
    include: p.test.include,
    exclude: p.test.exclude,
    groupOrder: p.test.sequence.groupOrder,
  }));

test("the whole suite: tests, after, then the web checks in a last group", () => {
  expect(summary("")).toEqual([
    { name: "tests", include: ["tools/**/*.test.ts"], exclude: [...defaults, check], groupOrder: 0 },
    { name: "after", include: [check], exclude: undefined, groupOrder: 1 },
    { name: "web", include: ["web/checks.test.ts"], exclude: undefined, groupOrder: 2 },
  ]);
  expect("exclude" in suiteProjects("")[2].test).toBe(false);
});

test("e2e-chains has no web project", () => {
  expect(summary("e2e-chains")).toEqual([
    { name: "tests", include: chains, exclude: [...defaults, check], groupOrder: 0 },
    { name: "after", include: [check], exclude: undefined, groupOrder: 1 },
  ]);
});

test("rest keeps the web checks in tests, one group", () => {
  expect(summary("rest")).toEqual([
    {
      name: "tests",
      include: ["tools/**/*.test.ts", "web/checks.test.ts"],
      exclude: [...defaults, check, ...chains],
      groupOrder: 0,
    },
  ]);
});

test("no project declares a global setup; the configuration does, once", () => {
  for (const part of ["", "e2e-chains", "rest"]) {
    for (const p of suiteProjects(part)) expect("globalSetup" in p.test).toBe(false);
    const c = suiteConfig(part);
    expect(Object.keys(c).sort()).toEqual(["globalSetup", "maxWorkers", "passWithNoTests", "projects"]);
    expect(c.globalSetup).toEqual(["tools/scheduler/test/helpers/test-tmpdir.ts"]);
    expect(c.maxWorkers).toBe("50%");
    expect(c.passWithNoTests).toBe(part === "");
    expect(c.projects).toEqual(suiteProjects(part));
  }
});

test("a part that is not allowed throws an error naming the variable", () => {
  expect(() => suiteProjects("bogus")).toThrow(/PANELATOR_TEST_PART/);
  expect(() => suiteConfig("bogus")).toThrow(/PANELATOR_TEST_PART/);
});

test("the web checks are in the web project only, in the last group", () => {
  const ps = suiteProjects("");
  expect(ps.filter((p) => p.test.include.includes("web/checks.test.ts")).map((p) => p.test.name)).toEqual(["web"]);
  const web = ps.find((p) => p.test.name === "web")!;
  for (const p of ps) if (p !== web) expect(web.test.sequence.groupOrder).toBeGreaterThan(p.test.sequence.groupOrder);
});

test("the console package's checks stay in the project tests, beside the scheduler's files (spec 481)", () => {
  const C = "tools/scheduler/test/console-package.test.ts";
  const loose = (i: string) => i === C || i.includes("*");
  for (const part of ["", "rest"]) {
    const tests = suiteProjects(part).filter((p) => p.test.name === "tests");
    expect(tests).toHaveLength(1);
    expect(tests[0]!.test.include).toContain("tools/**/*.test.ts");
    expect(tests[0]!.test.exclude ?? []).not.toContain(C);
  }
  for (const part of ["", "rest", "e2e-chains"]) {
    for (const p of suiteProjects(part)) if (p.test.name !== "tests") expect(p.test.include.filter(loose)).toEqual([]);
  }
  for (const p of suiteProjects("e2e-chains")) if (p.test.name === "tests") expect(p.test.include.filter(loose)).toEqual([]);
});

test("the tests project of each part has the documentation-reads setup; after and web have none (spec 557)", () => {
  for (const part of ["", "e2e-chains", "rest"]) {
    for (const p of suiteProjects(part)) {
      if (p.test.name === "tests") expect(p.test.setupFiles).toEqual(["tools/scheduler/test/helpers/docs-reads.ts"]);
      else expect("setupFiles" in p.test).toBe(false);
    }
  }
});
