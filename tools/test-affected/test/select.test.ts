import { describe, expect, it } from "vitest";
import { selectTests, type SelectInput } from "../src/select.ts";

const DOCS_FILES = [
  "tools/scheduler/test/design-tree.test.ts",
  "tools/scheduler/test/spec.test.ts",
  "tools/scheduler/test/stages.test.ts",
];
const E2E_NAMES = ["e2e-1", "e2e-2"];
const packages: SelectInput["packages"] = [
  {
    dir: "tools/scheduler",
    name: "@panelator/scheduler",
    scripts: ["test", "typecheck"],
    testFiles: [
      "tools/scheduler/test/a.test.ts",
      "tools/scheduler/test/e2e-1.test.ts",
      "tools/scheduler/test/e2e-event-kinds.test.ts",
    ],
  },
  {
    dir: "tools/schema-types",
    name: "@panelator/schema-types",
    scripts: ["generate", "typecheck", "lint"],
    testFiles: ["tools/schema-types/test/s1.test.ts", "tools/schema-types/test/s2.test.ts"],
  },
  { dir: "tools/hil", name: "@panelator/hil", scripts: ["typecheck"], testFiles: ["tools/hil/test/workflows.test.ts"] },
];
const schedulerTestFiles = ["tools/scheduler/test/a.test.ts", "tools/scheduler/test/e2e-1.test.ts", "tools/scheduler/test/e2e-event-kinds.test.ts"];

const run = (paths: string[], extra: Partial<SelectInput> = {}) =>
  selectTests({
    changed: paths.map((path) => ({ path, exists: true })),
    docsFiles: DOCS_FILES,
    related: [],
    e2eNames: E2E_NAMES,
    packages,
    schedulerTestFiles,
    agentsTestFiles: ["tools/hil/test/workflows.test.ts"],
    namedPaths: [],
    ...extra,
  });
const ruleOf = (path: string, extra: Partial<SelectInput> = {}) => run([path], extra).reasons[0]?.rule;

describe("selectTests rules (AC-3)", () => {
  it("docs: adds the test:docs files, mode docs", () => {
    const r = run(["specs/263-x/spec.md", "docs/product-spec.md"]);
    expect(r.reasons.map((x) => x.rule)).toEqual(["docs", "docs"]);
    expect(r.mode).toBe("docs");
    expect(r.files).toEqual(DOCS_FILES);
  });
  it("shared: a root file, .github, package.json, tsconfig, vitest config", () => {
    for (const p of ["README.md", ".github/workflows/ci.yml", "tools/hil/package.json", "tools/hil/tsconfig.build.json", "tools/hil/vitest.config.ts", "tools/scheduler/test/helpers/e2e-files.ts", "tools/scheduler/test/e2e-event-kinds.test.ts"]) {
      expect(ruleOf(p), p).toBe("shared");
    }
  });
  it("related: a .ts file under a package adds the related list and the package checks", () => {
    const r = run(["tools/schema-types/src/generate.ts"], { related: ["tools/schema-types/test/s1.test.ts"] });
    expect(r.reasons[0]?.rule).toBe("related");
    expect(r.mode).toBe("affected");
    expect(r.files).toEqual(["tools/schema-types/test/s1.test.ts"]);
    expect(r.checks).toEqual([
      { pkg: "@panelator/schema-types", script: "typecheck" },
      { pkg: "@panelator/schema-types", script: "lint" },
    ]);
  });
  it("package: a fixture or a deleted file adds every test file of the package", () => {
    const fixture = run(["tools/schema-types/test/fixtures/x.json"]);
    expect(fixture.reasons[0]?.rule).toBe("package");
    expect(fixture.files).toEqual(packages[1]!.testFiles);
    const deleted = selectTests({ ...baseInput(), changed: [{ path: "tools/schema-types/src/old.ts", exists: false }] });
    expect(deleted.reasons[0]?.rule).toBe("package");
    expect(deleted.files).toEqual(packages[1]!.testFiles);
  });
  it("agents: scheduler tests, docs tests and the tools test files that name agents/", () => {
    const r = run(["agents/scheduler.yaml"]);
    expect(r.reasons[0]?.rule).toBe("agents");
    expect(r.mode).toBe("affected");
    expect(r.files).toContain("tools/hil/test/workflows.test.ts");
    expect(r.files).toContain("tools/scheduler/test/a.test.ts");
    for (const f of DOCS_FILES) expect(r.files).toContain(f);
    expect(r.files).not.toContain("tools/scheduler/test/e2e-1.test.ts");
    expect(r.files).not.toContain("tools/scheduler/test/e2e-event-kinds.test.ts");
  });
  it("wire: adds the schema-types test files and web/checks.test.ts", () => {
    const r = run(["web/src/shared/api/wire.gen.ts"]);
    expect(r.reasons[0]?.rule).toBe("wire");
    expect(r.files).toEqual([...packages[1]!.testFiles, "web/checks.test.ts"].sort());
  });
  it("web: adds web/checks.test.ts", () => {
    const r = run(["web/src/app/x.tsx"]);
    expect(r.reasons[0]?.rule).toBe("web");
    expect(r.files).toEqual(["web/checks.test.ts"]);
  });
  it("other: the whole suite", () => {
    for (const p of ["backend/src/lib.rs", "schemas/a.json", "specs/1-x/notes.txt", "docs/other.md"]) {
      const r = run([p]);
      expect(r.reasons[0]?.rule, p).toBe("other");
      expect(r.mode, p).toBe("full");
    }
  });
});

function baseInput(): SelectInput {
  return { changed: [], docsFiles: DOCS_FILES, related: [], e2eNames: E2E_NAMES, packages, schedulerTestFiles, agentsTestFiles: [], namedPaths: [] };
}

describe("selectTests modes", () => {
  it("package.json under tools/scheduler and a root README are full", () => {
    expect(run(["tools/scheduler/package.json"]).mode).toBe("full");
    const r = run(["README.md"]);
    expect(r.mode).toBe("full");
    expect(r.files).toEqual([]);
  });
  it("full still lists the package checks of related paths", () => {
    const r = run(["README.md", "tools/hil/src/a.ts"], { related: [] });
    expect(r.mode).toBe("full");
    expect(r.checks).toEqual([{ pkg: "@panelator/hil", script: "typecheck" }]);
  });
  it("an e2e chain file selected through an import is left out; a changed one is kept", () => {
    const r = run(["tools/scheduler/src/x.ts"], { related: ["tools/scheduler/test/a.test.ts", "tools/scheduler/test/e2e-1.test.ts"] });
    expect(r.files).toEqual(["tools/scheduler/test/a.test.ts"]);
    const k = run(["tools/scheduler/test/e2e-1.test.ts"], { related: ["tools/scheduler/test/e2e-1.test.ts"] });
    expect(k.files).toEqual(["tools/scheduler/test/e2e-1.test.ts"]);
  });
  it("a mix of related and web gives the union, never e2e-event-kinds", () => {
    const r = run(["tools/hil/src/a.ts", "web/src/x.ts"], {
      related: ["tools/hil/test/workflows.test.ts", "tools/scheduler/test/e2e-event-kinds.test.ts"],
    });
    expect(r.mode).toBe("affected");
    expect(r.files).toEqual(["tools/hil/test/workflows.test.ts", "web/checks.test.ts"]);
  });
  it("an empty related list is affected with no test file", () => {
    const r = run(["tools/hil/src/a.ts"], { related: [] });
    expect(r.mode).toBe("affected");
    expect(r.files).toEqual([]);
  });
  it("a related file outside the named packages is left out", () => {
    const r = run(["tools/hil/src/a.ts"], { related: ["tools/other/test/x.test.ts", "tools/hil/test/workflows.test.ts"] });
    expect(r.files).toEqual(["tools/hil/test/workflows.test.ts"]);
  });
  it("a related error gives full with a fallback naming it", () => {
    const r = run(["tools/hil/src/a.ts"], { related: new Error("vitest list broke") });
    expect(r.mode).toBe("full");
    expect(r.fallback).toContain("vitest list broke");
  });
  it("checks run once per package", () => {
    const r = run(["tools/hil/src/a.ts", "tools/hil/src/b.ts", "tools/hil/test/fx.json"]);
    expect(r.checks).toEqual([{ pkg: "@panelator/hil", script: "typecheck" }]);
  });
});

describe("selectTests projects (spec 278 AC-5, AC-6)", () => {
  it("the suite's projects file is shared and runs the whole suite", () => {
    const r = run(["tools/scheduler/test/helpers/suite-projects.ts"]);
    expect(r.reasons[0]?.rule).toBe("shared");
    expect(r.mode).toBe("full");
  });
  it("a web path alone gives tests and web", () => {
    expect(run(["web/src/app.tsx"]).projects).toEqual(["tests", "web"]);
  });
  it("a related path alone gives tests", () => {
    const r = run(["tools/schema-types/src/generate.ts"], { related: ["tools/schema-types/test/s1.test.ts"] });
    expect(r.projects).toEqual(["tests"]);
  });
  it("a mix of the two gives tests and web", () => {
    const r = run(["tools/schema-types/src/generate.ts", "web/src/app.tsx"], { related: ["tools/schema-types/test/s1.test.ts"] });
    expect(r.projects).toEqual(["tests", "web"]);
  });
  it("the modes docs and full give no projects", () => {
    expect(run(["specs/263-x/spec.md"]).projects).toEqual([]);
    expect(run(["README.md"]).projects).toEqual([]);
  });
});

describe("selectTests named paths (spec 433 AC-7)", () => {
  const SRC = "tools/schema-types/src/generate.ts";
  const names = (file: string, ...paths: string[]) => ({ file, paths });
  it("1: a test file of the same package that names the path", () => {
    const r = run([SRC], { namedPaths: [names("tools/schema-types/test/s2.test.ts", SRC)] });
    expect(r.mode).toBe("affected");
    expect(r.files).toEqual(["tools/schema-types/test/s2.test.ts"]);
    expect(r.named).toEqual([{ path: SRC, file: "tools/schema-types/test/s2.test.ts" }]);
    expect(r.checks).toEqual([
      { pkg: "@panelator/schema-types", script: "typecheck" },
      { pkg: "@panelator/schema-types", script: "lint" },
    ]);
  });
  it("2: a test file of another package", () => {
    const r = run([SRC], { namedPaths: [names("tools/hil/test/workflows.test.ts", SRC)] });
    expect(r.files).toEqual(["tools/hil/test/workflows.test.ts"]);
  });
  it("3: a file in vitest's list is listed once and has no named pair", () => {
    const f = "tools/schema-types/test/s1.test.ts";
    const r = run([SRC], { related: [f], namedPaths: [names(f, SRC)] });
    expect(r.files).toEqual([f]);
    expect(r.named).toEqual([]);
  });
  it("4: an unchanged e2e chain file is left out", () => {
    const r = run([SRC], { namedPaths: [names("tools/scheduler/test/e2e-1.test.ts", SRC)] });
    expect(r.files).not.toContain("tools/scheduler/test/e2e-1.test.ts");
    expect(r.named).toEqual([]);
  });
  it("5: an unchanged named path, and a deleted file's path, add nothing", () => {
    const deleted = "tools/schema-types/src/old.ts";
    const r = selectTests({
      ...baseInput(),
      changed: [{ path: SRC, exists: true }, { path: deleted, exists: false }],
      namedPaths: [names("tools/hil/test/workflows.test.ts", "tools/x/src/other.ts", deleted)],
    });
    expect(r.files).not.toContain("tools/hil/test/workflows.test.ts");
    expect(r.named).toEqual([]);
  });
  it("6: a shared path beside it gives full and no named pair", () => {
    const r = run([SRC, "README.md"], { namedPaths: [names("tools/hil/test/workflows.test.ts", SRC)] });
    expect(r.mode).toBe("full");
    expect(r.files).toEqual([]);
    expect(r.named).toEqual([]);
  });
  it("7: a related list that is an error gives full with the reason", () => {
    const r = run([SRC], { related: new Error("boom"), namedPaths: [names("tools/hil/test/workflows.test.ts", SRC)] });
    expect(r.mode).toBe("full");
    expect(r.fallback).toContain("boom");
    expect(r.named).toEqual([]);
  });
});
