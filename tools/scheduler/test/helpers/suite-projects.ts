import { configDefaults } from "vitest/config";
import { E2E_FILES } from "./e2e-files.ts";

/**
 * The vitest projects of each part of the suite, and the `test` block of the root configuration (spec 278). A module
 * of its own that imports only vitest's defaults and the e2e file list, so vitest.config.ts and a test can load it.
 */

const SETUP = ["tools/scheduler/test/helpers/test-tmpdir.ts"];
const CHECK = "tools/scheduler/test/e2e-event-kinds.test.ts";
const WEB_CHECKS = "web/checks.test.ts";
const DOCS_READS = ["tools/scheduler/test/helpers/docs-reads.ts"];

interface Project {
  test: { name: string; include: string[]; exclude?: string[]; setupFiles?: string[]; sequence: { groupOrder: number } };
}

export function suiteProjects(part: string): Project[] {
  if (part !== "" && part !== "e2e-chains" && part !== "rest") {
    throw new Error(`PANELATOR_TEST_PART is "${part}"; the allowed values are "e2e-chains", "rest", or unset or empty`);
  }
  const chains = E2E_FILES.map((name) => `tools/scheduler/test/${name}.test.ts`);
  const after: Project = { test: { name: "after", include: [CHECK], sequence: { groupOrder: 1 } } };
  if (part === "rest") {
    return [
      {
        test: {
          name: "tests",
          include: ["tools/**/*.test.ts", WEB_CHECKS],
          exclude: [...configDefaults.exclude, CHECK, ...chains],
          sequence: { groupOrder: 0 },
          setupFiles: [...DOCS_READS],
        },
      },
    ];
  }
  if (part === "e2e-chains") {
    return [
      {
        test: { name: "tests", include: chains, exclude: [...configDefaults.exclude, CHECK], setupFiles: [...DOCS_READS], sequence: { groupOrder: 0 } },
      },
      after,
    ];
  }
  return [
    {
      test: {
        name: "tests",
        include: ["tools/**/*.test.ts"],
        exclude: [...configDefaults.exclude, CHECK],
        setupFiles: [...DOCS_READS],
        sequence: { groupOrder: 0 },
      },
    },
    after,
    { test: { name: "web", include: [WEB_CHECKS], sequence: { groupOrder: 2 } } },
  ];
}

export function suiteConfig(part: string): {
  globalSetup: string[];
  maxWorkers: "50%";
  passWithNoTests: boolean;
  projects: Project[];
} {
  return { globalSetup: [...SETUP], maxWorkers: "50%", passWithNoTests: part === "", projects: suiteProjects(part) };
}
