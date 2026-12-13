import { configDefaults, defineConfig } from "vitest/config";
import { E2E_FILES } from "./tools/scheduler/test/helpers/e2e-files.ts";

const include = ["tools/**/*.test.ts", "web/checks.test.ts"];
/**
 * Test files that read what the other files left behind, so they run in a second group, after every file of the first
 * has finished (`sequence.groupOrder`). The e2e chains are split over several files for parallelism (issue #360), and
 * e2e-event-kinds.test.ts checks the events all of them recorded.
 */
const afterTheRest = ["tools/scheduler/test/e2e-event-kinds.test.ts"];
const e2eChains = E2E_FILES.map((name) => `tools/scheduler/test/${name}.test.ts`);

/**
 * PANELATOR_TEST_PART picks which part of the suite runs (spec 244 AC-3):
 * - unset or empty: the whole suite, as `pnpm test` always ran it;
 * - `e2e-chains`: the e2e chain files and the after group that reads what they left behind;
 * - `rest`: every other file, with no after group.
 * CI's node-e2e and node-rest jobs together run the whole suite.
 */
const part = process.env.PANELATOR_TEST_PART ?? "";
if (part !== "" && part !== "e2e-chains" && part !== "rest") {
  throw new Error(`PANELATOR_TEST_PART is "${part}"; the allowed values are "e2e-chains", "rest", or unset or empty`);
}

const testsProject = {
  test: {
    name: "tests",
    include: part === "e2e-chains" ? e2eChains : include,
    exclude: [...configDefaults.exclude, ...afterTheRest, ...(part === "rest" ? e2eChains : [])],
    // Only here: the after group's workers inherit the TMPDIR this sets, so both groups share the run's root.
    globalSetup: ["tools/scheduler/test/helpers/test-tmpdir.ts"],
    sequence: { groupOrder: 0 },
  },
};
const afterProject = {
  test: {
    name: "after",
    include: afterTheRest,
    sequence: { groupOrder: 1 },
  },
};

export default defineConfig({
  test: {
    passWithNoTests: part === "",
    // Files run in parallel, the tests within a file in order. Half the cores (vitest's default is all but one), since
    // two pipeline worktrees often run the suite at once and each test drives real git and node child processes.
    maxWorkers: "50%",
    projects: part === "rest" ? [testsProject] : [testsProject, afterProject],
  },
});
