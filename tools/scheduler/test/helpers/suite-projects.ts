import { configDefaults } from "vitest/config";
import { E2E_FILES } from "./e2e-files.ts";

export interface SuiteProject {
  test: {
    name: string;
    include: string[];
    exclude?: string[];
    globalSetup?: string[];
    sequence: { groupOrder: number };
  };
}

const CHECK = "tools/scheduler/test/e2e-event-kinds.test.ts";
const WEB_CHECKS = "web/checks.test.ts";
const SETUP = ["tools/scheduler/test/helpers/test-tmpdir.ts"];

/**
 * The vitest projects for a value of PANELATOR_TEST_PART (spec 244 AC-3, spec 278 AC-1).
 *
 * The `web` project (whole suite only) holds the web checks, whose builds and browser tests are not counted by
 * `maxWorkers`; it runs in the last group so it never overlaps the scheduler's timed tests (issue #545). It has the
 * setup too: vitest 3.2.7 starts a project's global setup only for the projects of the files it is about to run, so a
 * run of the checks file without a `tests` file would otherwise leave the checks' children on the host's TMPDIR. In a
 * whole run the setup runs once for `tests` and once for `web`; the second root is made inside the first, and both
 * are removed at teardown. `rest` keeps the file in `tests`, because a one-file group cannot be sharded.
 */
export function suiteProjects(part: string): SuiteProject[] {
  if (part !== "" && part !== "e2e-chains" && part !== "rest") {
    throw new Error(`PANELATOR_TEST_PART is "${part}"; the allowed values are "e2e-chains", "rest", or unset or empty`);
  }
  const chains = E2E_FILES.map((name) => `tools/scheduler/test/${name}.test.ts`);
  const tests: SuiteProject = {
    test: {
      name: "tests",
      include: part === "e2e-chains" ? chains : part === "rest" ? ["tools/**/*.test.ts", WEB_CHECKS] : ["tools/**/*.test.ts"],
      exclude: [...configDefaults.exclude, CHECK, ...(part === "rest" ? chains : [])],
      globalSetup: [...SETUP],
      sequence: { groupOrder: 0 },
    },
  };
  if (part === "rest") return [tests];
  const after: SuiteProject = { test: { name: "after", include: [CHECK], sequence: { groupOrder: 1 } } };
  if (part === "e2e-chains") return [tests, after];
  const web: SuiteProject = {
    test: { name: "web", include: [WEB_CHECKS], globalSetup: [...SETUP], sequence: { groupOrder: 2 } },
  };
  return [tests, after, web];
}
