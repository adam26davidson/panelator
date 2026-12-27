import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const workspace = parse(
  readFileSync(join(import.meta.dirname, "..", "..", "..", "pnpm-workspace.yaml"), "utf8"),
) as Record<string, unknown>;

describe("pnpm-workspace.yaml build-script approval", () => {
  it("approves the builds of esbuild and the Chromium download, and nothing else", () => {
    const allow = workspace.allowBuilds as Record<string, unknown>;
    expect(allow).toBeTypeOf("object");
    expect(Object.keys(allow)).toEqual(["esbuild", "@playwright/browser-chromium"]);
    expect(allow.esbuild).toBe(true);
    expect(allow["@playwright/browser-chromium"]).toBe(true);
  });

  it("pins the shared toolchain in a catalog with one vitest range", () => {
    const catalog = workspace.catalog as Record<string, string>;
    expect(catalog).toBeTypeOf("object");
    expect(catalog.vitest).toBe("^3.2.4");
    expect(catalog["playwright-core"]).toBe(catalog["@playwright/browser-chromium"]);
  });

  it("sets no other build-script option", () => {
    for (const key of [
      "onlyBuiltDependencies", "neverBuiltDependencies", "ignoredBuiltDependencies",
      "strictDepBuilds", "dangerouslyAllowAllBuilds",
    ]) {
      expect(workspace, key).not.toHaveProperty(key);
    }
  });
});

const root = join(import.meta.dirname, "..", "..", "..");

/** The steps of every job of ci.yml, by job id (spec 244: the checks run as several jobs). */
function ciJobSteps<T>(): Record<string, T[]> {
  const ci = parse(readFileSync(join(root, ".github", "workflows", "ci.yml"), "utf8")) as {
    jobs: Record<string, { steps: T[] }>;
  };
  return Object.fromEntries(Object.entries(ci.jobs).map(([id, job]) => [id, job.steps]));
}

describe("pinned pnpm and install-before-run (spec 035)", () => {
  it("pins packageManager to one exact pnpm 10.x version", () => {
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { packageManager: string };
    expect(pkg.packageManager).toMatch(/^pnpm@10\.\d+\.\d+$/);
  });

  it("lets pnpm/action-setup read the version from packageManager", () => {
    const jobs = ciJobSteps<{ uses?: string; with?: Record<string, unknown> }>();
    const all = Object.values(jobs).flatMap((steps) => steps.filter((s) => s.uses?.startsWith("pnpm/action-setup")));
    expect(all.length).toBeGreaterThan(0);
    for (const steps of Object.values(jobs)) {
      expect(steps.filter((s) => s.uses?.startsWith("pnpm/action-setup")).length).toBeLessThanOrEqual(1);
    }
    for (const step of all) expect(step.with?.version).toBeUndefined();
  });

  it("installs a missing or stale node_modules before a script runs", () => {
    expect(workspace.verifyDepsBeforeRun).toBe("install");
  });
});

describe("CI installs Chromium with its libraries (spec 054)", () => {
  type Step = { uses?: string; run?: string; with?: Record<string, unknown> };

  const isChromiumInstall = (s: Step): boolean => {
    const tokens = (s.run ?? "").split(/\s+/);
    const at = ["playwright-core", "install", "--with-deps", "chromium"].map((t) => tokens.indexOf(t));
    return at.every((i, n) => i >= 0 && (n === 0 || i > (at[n - 1] ?? 0)));
  };

  // `pnpm test` or `pnpm test <args>`, not `pnpm test:docs` (spec 250 AC-8)
  const isSuiteRun = (s: Step): boolean => s.run === "pnpm test" || (s.run?.startsWith("pnpm test ") ?? false);

  function checkChromiumSteps(jobs: Record<string, Step[]>): string[] {
    const problems: string[] = [];
    for (const [id, steps] of Object.entries(jobs)) problems.push(...checkJob(id, steps));
    return problems;
  }

  function checkJob(id: string, steps: Step[]): string[] {
    const problems: string[] = [];
    const runsSuite = steps.some(isSuiteRun);
    for (const s of steps) {
      if (!s.uses?.startsWith("actions/cache")) continue;
      if (String(s.with?.path ?? "").split("\n").some((l) => l.includes("ms-playwright"))) {
        problems.push(`${id}: the Playwright browser must not be cached`);
      }
    }
    if (!runsSuite) return problems;
    const installs = steps.filter(isChromiumInstall);
    if (installs.length !== 1) problems.push(`${id}: expected one Chromium install step, found ${installs.length}`);
    const at = installs[0] ? steps.indexOf(installs[0]) : -1;
    const frozen = steps.findIndex((s) => s.run === "pnpm install --frozen-lockfile");
    const test = steps.findIndex(isSuiteRun);
    if (frozen < 0) problems.push(`${id}: no frozen install step`);
    if (installs.length === 1 && (at < frozen || at > test)) {
      problems.push(`${id}: Chromium install must come after the frozen install and before pnpm test`);
    }
    const setupNode = steps.find((s) => s.uses?.startsWith("actions/setup-node"));
    if (setupNode?.with?.cache !== "pnpm") problems.push(`${id}: setup-node must keep cache: pnpm`);
    return problems;
  }

  const jobs = ciJobSteps<Step>();
  const steps = jobs["node-e2e"] as Step[];
  const withSteps = (v: Step[]): Record<string, Step[]> => ({ ...jobs, "node-e2e": v });

  it("installs Chromium with its libraries before the suite and does not cache it", () => {
    expect(Object.values(jobs).some((j) => j.some(isSuiteRun))).toBe(true);
    expect(checkChromiumSteps(jobs)).toEqual([]);
  });

  it("fails when the step is removed, loses --with-deps, moves after the suite, or a cache is added", () => {
    const install = steps.find(isChromiumInstall) as Step;
    const without = steps.filter((s) => s !== install);
    const testAt = without.findIndex(isSuiteRun);
    const variants: Step[][] = [
      without,
      steps.map((s) => (s === install ? { ...s, run: s.run?.replace(" --with-deps", "") } : s)),
      [...without.slice(0, testAt + 1), install, ...without.slice(testAt + 1)],
      steps.flatMap((s) =>
        s === install
          ? [{ uses: "actions/cache@v4", with: { path: "~/.cache/ms-playwright", key: "x" } }, s]
          : [s],
      ),
    ];
    for (const v of variants) expect(checkChromiumSteps(withSteps(v)).length).toBeGreaterThan(0);
    // every job that runs the suite is held to it, and a cache in any job is refused
    const rest = jobs["node-rest"] as Step[];
    expect(checkChromiumSteps({ ...jobs, "node-rest": rest.filter((s) => !isChromiumInstall(s)) }).length).toBeGreaterThan(0);
    const cached: Step = { uses: "actions/cache@v4", with: { path: "~/.cache/ms-playwright", key: "x" } };
    expect(checkChromiumSteps({ ...jobs, backend: [...(jobs.backend as Step[]), cached] }).length).toBeGreaterThan(0);
  });
});

describe("CI runs the design package's lint (spec 055)", () => {
  type LintStep = { run?: string };
  const LINT_RUN = "pnpm -F @panelator/design-stage lint";

  function checkLint(jobs: Record<string, LintStep[]>, scripts: Record<string, string>): string[] {
    const problems: string[] = [];
    const lintSteps = Object.values(jobs).flatMap((steps) => steps.filter((s) => s.run === LINT_RUN));
    if (lintSteps.length !== 1) problems.push(`expected exactly one lint step, found ${lintSteps.length}`);
    for (const steps of Object.values(jobs)) {
      const frozen = steps.findIndex((s) => s.run === "pnpm install --frozen-lockfile");
      const at = steps.findIndex((s) => s.run === LINT_RUN);
      if (at >= 0 && (frozen < 0 || at < frozen)) problems.push("the lint step must come after the frozen install");
    }
    const lint = scripts.lint;
    if (lint === undefined) {
      problems.push("the package has no lint script");
    } else {
      let from = 0;
      for (const word of ["biome", "check", "knip", "--workspace"]) {
        const at = lint.split(/\s+/).indexOf(word, from);
        if (at < 0) {
          problems.push(`the lint script lacks ${word} in order`);
          break;
        }
        from = at + 1;
      }
    }
    return problems;
  }

  const jobs = ciJobSteps<LintStep>();
  const withoutLint = Object.fromEntries(
    Object.entries(jobs).map(([id, steps]) => [id, steps.filter((s) => s.run !== LINT_RUN)]),
  );
  const scripts = (
    JSON.parse(readFileSync(join(root, "tools", "design-stage", "package.json"), "utf8")) as {
      scripts: Record<string, string>;
    }
  ).scripts;

  it("has the lint step after the install and the lint script in the package", () => {
    expect(checkLint(jobs, scripts)).toEqual([]);
  });

  it("fails when the step or the script is removed", () => {
    const { lint: _lint, ...withoutScript } = scripts;
    expect(checkLint(withoutLint, scripts).length).toBeGreaterThan(0);
    expect(checkLint(jobs, withoutScript).length).toBeGreaterThan(0);
    // a second lint step in another job, or one before its job's install, is refused
    const lint = jobs["node-e2e"]?.find((s) => s.run === LINT_RUN) as LintStep;
    expect(checkLint({ ...jobs, "node-rest": [...(jobs["node-rest"] ?? []), lint] }, scripts).length).toBeGreaterThan(0);
    expect(checkLint({ ...withoutLint, "node-e2e": [lint, ...(withoutLint["node-e2e"] ?? [])] }, scripts).length).toBeGreaterThan(0);
  });
});

describe("CI runs the design package's typecheck (spec 122)", () => {
  type TypecheckStep = { run?: string; if?: unknown; "continue-on-error"?: unknown; [key: string]: unknown };
  type Tsconfig = { compilerOptions?: { strict?: unknown }; include?: unknown };
  const TYPECHECK_RUN = "pnpm -F @panelator/design-stage typecheck";
  const GLOBS = ["src/**/*.ts", "test/**/*.ts", "test/**/*.tsx", ".storybook/**/*.ts"];

  function checkTypecheck(
    jobs: Record<string, TypecheckStep[]>,
    scripts: Record<string, string>,
    tsconfig: Tsconfig,
  ): string[] {
    const problems: string[] = [];
    const found = Object.values(jobs).flatMap((steps) => steps.filter((s) => s.run === TYPECHECK_RUN));
    if (found.length !== 1) problems.push(`expected exactly one typecheck step, found ${found.length}`);
    for (const steps of Object.values(jobs)) {
      const at = steps.findIndex((s) => s.run === TYPECHECK_RUN);
      const step = steps[at];
      if (step === undefined) continue;
      const frozen = steps.findIndex((s) => s.run === "pnpm install --frozen-lockfile");
      if (frozen < 0 || at < frozen) {
        problems.push("the typecheck step must come after the frozen install");
      }
      if (steps[at - 1]?.run !== LINT_RUN) problems.push("the typecheck step must come directly after the lint step");
      if (step.if !== undefined) problems.push("the typecheck step must not be conditional");
      if (step["continue-on-error"] !== undefined) problems.push("the typecheck step must fail the job");
      if (Object.keys(step).some((k) => k !== "run")) problems.push("the typecheck step must have no key but run");
    }
    const script = scripts.typecheck;
    if (script === undefined) {
      problems.push("the package has no typecheck script");
    } else {
      const words = script.split(/\s+/);
      const tsc = words.indexOf("tsc");
      if (tsc < 0 || words.indexOf("--noEmit", tsc + 1) < 0) {
        problems.push("the typecheck script lacks tsc --noEmit in order");
      }
    }
    if (tsconfig.compilerOptions?.strict !== true) problems.push("tsconfig.json is not strict");
    const include = Array.isArray(tsconfig.include) ? (tsconfig.include as unknown[]) : [];
    for (const glob of GLOBS) {
      if (!include.includes(glob)) problems.push(`tsconfig.json does not include ${glob}`);
    }
    return problems;
  }

  const LINT_RUN = "pnpm -F @panelator/design-stage lint";
  const jobs = ciJobSteps<TypecheckStep>();
  const mapJobs = (f: (steps: TypecheckStep[]) => TypecheckStep[]): Record<string, TypecheckStep[]> =>
    Object.fromEntries(Object.entries(jobs).map(([id, steps]) => [id, f(steps)]));
  const scripts = (
    JSON.parse(readFileSync(join(root, "tools", "design-stage", "package.json"), "utf8")) as {
      scripts: Record<string, string>;
    }
  ).scripts;
  const tsconfig = JSON.parse(readFileSync(join(root, "tools", "design-stage", "tsconfig.json"), "utf8")) as {
    compilerOptions: Record<string, unknown>;
    include: string[];
  };

  it("has the typecheck step after the install, the script and its coverage", () => {
    expect(checkTypecheck(jobs, scripts, tsconfig)).toEqual([]);
  });

  it("fails when the step, the script or the coverage goes away", () => {
    const { typecheck: _typecheck, ...withoutScript } = scripts;
    const variants: [string, string[]][] = [
      ["step removed", checkTypecheck(mapJobs((steps) => steps.filter((s) => s.run !== TYPECHECK_RUN)), scripts, tsconfig)],
      [
        "step with another key",
        checkTypecheck(
          mapJobs((steps) => steps.map((s) => (s.run === TYPECHECK_RUN ? { ...s, name: "x" } : s))),
          scripts,
          tsconfig,
        ),
      ],
      [
        "step not directly after the lint",
        checkTypecheck(
          mapJobs((steps) => steps.flatMap((s) => (s.run === TYPECHECK_RUN ? [{ run: "true" }, s] : [s]))),
          scripts,
          tsconfig,
        ),
      ],
      [
        "step with continue-on-error",
        checkTypecheck(
          mapJobs((steps) => steps.map((s) => (s.run === TYPECHECK_RUN ? { ...s, "continue-on-error": true } : s))),
          scripts,
          tsconfig,
        ),
      ],
      ["script removed", checkTypecheck(jobs, withoutScript, tsconfig)],
      [
        "script without --noEmit",
        checkTypecheck(jobs, { ...scripts, typecheck: "tsc -p tsconfig.json" }, tsconfig),
      ],
      [
        "strict false",
        checkTypecheck(jobs, scripts, {
          ...tsconfig,
          compilerOptions: { ...tsconfig.compilerOptions, strict: false },
        }),
      ],
      [
        "test/**/*.tsx dropped",
        checkTypecheck(jobs, scripts, {
          ...tsconfig,
          include: tsconfig.include.filter((g) => g !== "test/**/*.tsx"),
        }),
      ],
    ];
    for (const [label, problems] of variants) {
      expect(problems.length, label).toBeGreaterThan(0);
    }
  });
});

describe("a documentation-only diff runs the documentation checks (spec 167)", () => {
  const read = (path: string): string => readFileSync(join(root, path), "utf8");
  const { scripts } = JSON.parse(read("package.json")) as { scripts: Record<string, string> };
  const PREFIX = "vitest run --project tests ";

  it("keeps pnpm test running the whole suite", () => {
    expect(scripts.test).toBe("node tools/test-affected/src/full-suite.ts");
  });

  it("runs exactly the five documentation-reading tests as test:docs", () => {
    const script = scripts["test:docs"] ?? "";
    expect(script.startsWith(PREFIX), script).toBe(true);
    const files = script.slice(PREFIX.length).split(" ");
    expect(files).toEqual([
      "tools/scheduler/test/design-tree.test.ts",
      "tools/scheduler/test/spec.test.ts",
      "tools/scheduler/test/stages.test.ts",
      "tools/scheduler/test/quota-capacity-replay.test.ts",
      "tools/test-affected/test/text-diffed-files.test.ts",
    ]);
    for (const file of files) expect(existsSync(join(root, file)), file).toBe(true);
    expect(files).not.toContain("tools/scheduler/test/e2e-event-kinds.test.ts");
  });

  it("states the rule in AGENTS.md and keeps the pnpm test rule", () => {
    const agents = read("AGENTS.md");
    expect(agents).toContain("pnpm test:docs");
    expect(agents).toContain("git diff --name-only origin/main...HEAD");
    expect(agents).toContain("the whole suite runs on every other pull request and on every push to `main`");
    expect(agents).toContain("run `pnpm test` from the repo root before claiming any task done");
  });

  it("names in AGENTS.md the tests that test:docs runs (spec 418 AC-2)", () => {
    const script = scripts["test:docs"] ?? "";
    expect(script.startsWith(PREFIX), script).toBe(true);
    const names = script
      .slice(PREFIX.length)
      .split(" ")
      .map((file) => (file.split("/").pop() ?? file).replace(/\.test\.ts$/, ""));
    const joined = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : (names[0] ?? "");
    expect(read("AGENTS.md").replace(/\s+/g, " ")).toContain(`it runs the ${joined} tests, which read those files.`);
  });

  it("points the fix and implement prompts to the rule", () => {
    for (const path of ["agents/stages/fix.md", "agents/stages/implement.md"]) {
      expect(read(path), path).toContain(
        "(`pnpm test:docs` for a diff that is documentation only, as `AGENTS.md` defines it)",
      );
    }
  });
});

describe("the design package's typecheck covers the stories and kits (spec 298)", () => {
  type DesignsProject = { extends?: unknown; compilerOptions?: Record<string, unknown>; include?: unknown; exclude?: unknown };
  const INCLUDES = ["../../specs/*/design/*.ts", "../../specs/*/design/*.tsx"];

  function hasCommand(commands: string[][], project: string): boolean {
    return commands.some((words) => {
      const p = words.indexOf("-p");
      return words.includes("tsc") && words.includes("--noEmit") && p >= 0 && words[p + 1] === project;
    });
  }

  function checkDesigns(scripts: Record<string, string>, project: DesignsProject): string[] {
    const problems: string[] = [];
    const commands = (scripts.typecheck ?? "").split("&&").map((c) => c.trim().split(/\s+/));
    if (!hasCommand(commands, "tsconfig.json")) problems.push("no tsc --noEmit -p tsconfig.json command");
    if (!hasCommand(commands, "tsconfig.designs.json")) problems.push("no tsc --noEmit -p tsconfig.designs.json command");
    if (project.extends !== "./tsconfig.json") problems.push("designs project does not extend ./tsconfig.json");
    const include = Array.isArray(project.include) ? (project.include as unknown[]) : [];
    for (const glob of INCLUDES) if (!include.includes(glob)) problems.push(`designs project does not include ${glob}`);
    const options = project.compilerOptions ?? {};
    if ("strict" in options && options.strict !== true) problems.push("designs project sets strict other than true");
    if ("noEmit" in options && options.noEmit !== true) problems.push("designs project sets noEmit other than true");
    if ("exclude" in project) problems.push("designs project has an exclude");
    return problems;
  }

  const read = <T>(name: string): T => JSON.parse(readFileSync(join(root, "tools", "design-stage", name), "utf8")) as T;
  const scripts = read<{ scripts: Record<string, string> }>("package.json").scripts;
  const project = read<DesignsProject>("tsconfig.designs.json");
  const both = "tsc --noEmit -p tsconfig.json && tsc --noEmit -p tsconfig.designs.json";

  it("checks both projects and has the designs project cover the stories", () => {
    expect(checkDesigns(scripts, project)).toEqual([]);
  });

  it("fails for each way the coverage can go", () => {
    const { extends: _extends, ...noExtends } = project;
    const variants: [string, string[]][] = [
      ["script as on main", checkDesigns({ ...scripts, typecheck: "tsc --noEmit -p tsconfig.json" }, project)],
      [
        "second command without --noEmit",
        checkDesigns({ ...scripts, typecheck: "tsc --noEmit -p tsconfig.json && tsc -p tsconfig.designs.json" }, project),
      ],
      ["extends removed", checkDesigns({ ...scripts, typecheck: both }, noExtends)],
      [
        "tsx dropped",
        checkDesigns(scripts, { ...project, include: INCLUDES.filter((g) => !g.endsWith(".tsx")) }),
      ],
      [
        "strict false",
        checkDesigns(scripts, { ...project, compilerOptions: { ...project.compilerOptions, strict: false } }),
      ],
      ["exclude", checkDesigns(scripts, { ...project, exclude: ["../../specs/241-web-login-and-boards"] })],
    ];
    for (const [label, problems] of variants) {
      expect(problems.length, label).toBeGreaterThan(0);
    }
  });
});

describe("CI runs the typechecks of the HIL harness and the hardware check (spec 299; spec 488)", () => {
  type Step = { run?: string; if?: unknown; "continue-on-error"?: unknown; [key: string]: unknown };
  type Tsconfig = { compilerOptions?: { strict?: unknown }; include?: unknown; exclude?: unknown };
  type Row = { name: string; dir: string; globs: [string, ...string[]] };
  const ROWS: Row[] = [
    { name: "@panelator/hil", dir: "tools/hil", globs: ["src/**/*.ts", "test/**/*.ts"] },
    { name: "@panelator/hardware-check", dir: "tools/hardware-check", globs: ["test/**/*.ts"] },
    { name: "@panelator/recovery", dir: "tools/recovery", globs: ["src/**/*.ts", "test/**/*.ts"] },
    { name: "@panelator/schema-types", dir: "tools/schema-types", globs: ["src/**/*.ts", "test/**/*.ts"] },
    { name: "@panelator/test-affected", dir: "tools/test-affected", globs: ["src/**/*.ts", "test/**/*.ts"] },
  ];
  const INSTALL = "pnpm install --frozen-lockfile";
  const runOf = (row: Row): string => `pnpm -F ${row.name} typecheck`;

  function checkTypecheck(
    jobs: Record<string, Step[]>,
    scripts: Record<string, string>,
    tsconfig: Tsconfig,
    row: Row,
  ): string[] {
    const problems: string[] = [];
    const run = runOf(row);
    const found = Object.entries(jobs).flatMap(([id, steps]) => steps.filter((s) => s.run === run).map(() => id));
    if (found.length !== 1 || found[0] !== "node-e2e") {
      problems.push(`expected one typecheck step, in node-e2e, found them in [${found.join(", ")}]`);
    }
    for (const steps of Object.values(jobs)) {
      const at = steps.findIndex((s) => s.run === run);
      const step = steps[at];
      if (step === undefined) continue;
      const frozen = steps.findIndex((s) => s.run === INSTALL);
      if (frozen < 0 || at < frozen) problems.push("the typecheck step must come after the frozen install");
      if (Object.keys(step).some((k) => k !== "run")) problems.push("the typecheck step must have no key but run");
    }
    const words = (scripts.typecheck ?? "").split(/\s+/);
    const tsc = words.indexOf("tsc");
    if (tsc < 0 || words.indexOf("--noEmit", tsc + 1) < 0) problems.push("the typecheck script lacks tsc --noEmit in order");
    if (tsconfig.compilerOptions?.strict !== true) problems.push("tsconfig.json is not strict");
    const include = Array.isArray(tsconfig.include) ? (tsconfig.include as unknown[]) : [];
    for (const glob of row.globs) {
      if (!include.includes(glob)) problems.push(`tsconfig.json does not include ${glob}`);
    }
    if ("exclude" in tsconfig) problems.push("tsconfig.json has an exclude");
    return problems;
  }

  const jobs = ciJobSteps<Step>();
  const read = <T>(dir: string, name: string): T => JSON.parse(readFileSync(join(root, dir, name), "utf8")) as T;
  const load = (row: Row) => ({
    scripts: read<{ scripts: Record<string, string> }>(row.dir, "package.json").scripts,
    tsconfig: read<{ compilerOptions: Record<string, unknown>; include: string[] }>(row.dir, "tsconfig.json"),
  });

  it("has each typecheck step after the install, the script and its coverage", () => {
    for (const row of ROWS) {
      const { scripts, tsconfig } = load(row);
      expect(checkTypecheck(jobs, scripts, tsconfig, row), row.name).toEqual([]);
    }
  });

  it("fails when a step, a script or what it covers goes away", () => {
    for (const row of ROWS) {
      const { scripts, tsconfig } = load(row);
      const run = runOf(row);
      const step: Step = { run };
      const mapStep = (f: (s: Step) => Step[]): Record<string, Step[]> =>
        Object.fromEntries(
          Object.entries(jobs).map(([id, steps]) => [id, steps.flatMap((s) => (s.run === run ? f(s) : [s]))]),
        );
      const removed = mapStep(() => []);
      const docs = removed.docs ?? [];
      const afterInstall = docs.findIndex((s) => s.run === INSTALL) + 1;
      expect(afterInstall, "the docs job has a frozen install").toBeGreaterThan(0);
      const { typecheck: _typecheck, ...withoutScript } = scripts;
      const check = (j: Record<string, Step[]>): string[] => checkTypecheck(j, scripts, tsconfig, row);
      const variants: [string, string[]][] = [
        ["step removed", check(removed)],
        ["second copy in node-rest", check({ ...jobs, "node-rest": [...(jobs["node-rest"] ?? []), step] })],
        [
          "step moved to docs",
          check({ ...removed, docs: [...docs.slice(0, afterInstall), step, ...docs.slice(afterInstall)] }),
        ],
        ["continue-on-error", check(mapStep((s) => [{ ...s, "continue-on-error": true }]))],
        ["if", check(mapStep((s) => [{ ...s, if: "always()" }]))],
        ["step before the install", check({ ...removed, "node-e2e": [step, ...(removed["node-e2e"] ?? [])] })],
        ["script removed", checkTypecheck(jobs, withoutScript, tsconfig, row)],
        ["script without --noEmit", checkTypecheck(jobs, { ...scripts, typecheck: "tsc -p tsconfig.json" }, tsconfig, row)],
        [
          "strict false",
          checkTypecheck(jobs, scripts, { ...tsconfig, compilerOptions: { ...tsconfig.compilerOptions, strict: false } }, row),
        ],
        [
          "first glob dropped",
          checkTypecheck(jobs, scripts, { ...tsconfig, include: tsconfig.include.filter((g) => g !== row.globs[0]) }, row),
        ],
        ["exclude added", checkTypecheck(jobs, scripts, { ...tsconfig, exclude: ["test"] }, row)],
      ];
      for (const [label, problems] of variants) {
        expect(problems.length, `${row.name}: ${label}`).toBeGreaterThan(0);
      }
    }
  });

  // Spec 488 AC-4: every package under tools/ with a typecheck script has its step.
  type Pkg = { name: string; scripts: Record<string, string>; tsconfig: Tsconfig | undefined };

  function checkRule(
    allJobs: Record<string, Step[]>,
    name: string,
    scripts: Record<string, string>,
    tsconfig: Tsconfig | undefined,
  ): string[] {
    const problems: string[] = [];
    const run = `pnpm -F ${name} typecheck`;
    const found = Object.entries(allJobs).flatMap(([id, steps]) => steps.filter((s) => s.run === run).map(() => id));
    if (found.length !== 1 || found[0] !== "node-e2e") {
      problems.push(`expected one typecheck step, in node-e2e, found them in [${found.join(", ")}]`);
    }
    for (const steps of Object.values(allJobs)) {
      const at = steps.findIndex((s) => s.run === run);
      const step = steps[at];
      if (step === undefined) continue;
      const frozen = steps.findIndex((s) => s.run === INSTALL);
      if (frozen < 0 || at < frozen) problems.push("the typecheck step must come after the frozen install");
      if (Object.keys(step).some((k) => k !== "run")) problems.push("the typecheck step must have no key but run");
    }
    const words = (scripts.typecheck ?? "").split(/\s+/);
    const tsc = words.indexOf("tsc");
    if (tsc < 0 || words.indexOf("--noEmit", tsc + 1) < 0) problems.push("the typecheck script lacks tsc --noEmit in order");
    if (tsconfig === undefined) {
      problems.push("no tsconfig.json");
      return problems;
    }
    if (tsconfig.compilerOptions?.strict !== true) problems.push("tsconfig.json is not strict");
    if (!Array.isArray(tsconfig.include) || tsconfig.include.length === 0) problems.push("tsconfig.json has no include");
    if ("exclude" in tsconfig) problems.push("tsconfig.json has an exclude");
    return problems;
  }

  const listPackages = (): Pkg[] => {
    const out: Pkg[] = [];
    for (const entry of readdirSync(join(root, "tools"), { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const manifest = join(root, "tools", entry.name, "package.json");
      if (!existsSync(manifest)) continue;
      const pkg = JSON.parse(readFileSync(manifest, "utf8")) as { name: string; scripts?: Record<string, unknown> };
      const script = pkg.scripts?.typecheck;
      if (typeof script !== "string") continue;
      const tsPath = join(root, "tools", entry.name, "tsconfig.json");
      out.push({
        name: pkg.name,
        scripts: { typecheck: script },
        tsconfig: existsSync(tsPath) ? (JSON.parse(readFileSync(tsPath, "utf8")) as Tsconfig) : undefined,
      });
    }
    return out;
  };

  it("has a step, a script and a project for every package under tools/ with a typecheck script", () => {
    const pkgs = listPackages();
    expect(pkgs.map((p) => p.name)).toEqual(expect.arrayContaining(ROWS.map((r) => r.name)));
    for (const p of pkgs) {
      expect(checkRule(jobs, p.name, p.scripts, p.tsconfig), p.name).toEqual([]);
    }
  });

  it("fails the rule when a step, a script or a project goes away, or a package has no step", () => {
    for (const p of listPackages()) {
      const run = `pnpm -F ${p.name} typecheck`;
      const mapStep = (f: (s: Step) => Step[]): Record<string, Step[]> =>
        Object.fromEntries(
          Object.entries(jobs).map(([id, steps]) => [id, steps.flatMap((s) => (s.run === run ? f(s) : [s]))]),
        );
      const tsconfig: Tsconfig = p.tsconfig ?? {};
      const variants: [string, string[]][] = [
        ["step removed", checkRule(mapStep(() => []), p.name, p.scripts, p.tsconfig)],
        [
          "continue-on-error",
          checkRule(mapStep((s) => [{ ...s, "continue-on-error": true }]), p.name, p.scripts, p.tsconfig),
        ],
        ["script without --noEmit", checkRule(jobs, p.name, { typecheck: "tsc -p tsconfig.json" }, p.tsconfig)],
        [
          "strict false",
          checkRule(jobs, p.name, p.scripts, { ...tsconfig, compilerOptions: { ...tsconfig.compilerOptions, strict: false } }),
        ],
        ["empty include", checkRule(jobs, p.name, p.scripts, { ...tsconfig, include: [] })],
        ["exclude added", checkRule(jobs, p.name, p.scripts, { ...tsconfig, exclude: ["test"] })],
      ];
      for (const [label, problems] of variants) {
        expect(problems.length, `${p.name}: ${label}`).toBeGreaterThan(0);
      }
    }
    const probe = listPackages().find((p) => p.name === "@panelator/test-affected");
    const problems = checkRule(jobs, "@panelator/zz-probe", { typecheck: "tsc --noEmit -p tsconfig.json" }, probe?.tsconfig);
    expect(problems.length, "a package with the script and no step").toBeGreaterThan(0);
  });
});

describe("the three Biome configs select the recommended rules with the preset (spec 302)", () => {
  const CONFIGS = ["tools/design-stage/biome.json", "console/biome.json", "web/biome.json"];

  function checkPreset(config: unknown): string[] {
    const problems: string[] = [];
    const rules = (config as { linter?: { rules?: Record<string, unknown> } }).linter?.rules ?? {};
    if (rules.preset !== "recommended") problems.push('linter.rules.preset is not "recommended"');
    if (Object.hasOwn(rules, "recommended")) problems.push("linter.rules has the deprecated key recommended");
    return problems;
  }

  const withRules = (rules: Record<string, unknown>): unknown => ({ linter: { enabled: true, rules } });

  it("has the recommended preset in each of the three configs", () => {
    for (const path of CONFIGS) {
      const config: unknown = JSON.parse(readFileSync(join(root, path), "utf8"));
      expect(checkPreset(config), path).toEqual([]);
    }
  });

  it("fails for each way the recommended rules can be lost or the old field kept", () => {
    const override = { a11y: { useSemanticElements: "off" } };
    expect(checkPreset(withRules({ preset: "recommended", ...override }))).toEqual([]);
    const variants: [string, unknown][] = [
      ["config as on main", withRules({ recommended: true })],
      ["preset none, as biome migrate writes", withRules({ preset: "none" })],
      ["preset all", withRules({ preset: "all" })],
      ["no preset key", withRules(override)],
      ["no linter key", {}],
      ["recommended beside the preset", withRules({ preset: "recommended", recommended: true })],
    ];
    for (const [label, config] of variants) {
      expect(checkPreset(config).length, label).toBeGreaterThan(0);
    }
  });
});
