import { defineConfig } from "vitest/config";
import { suiteProjects } from "./tools/scheduler/test/helpers/suite-projects.ts";

/**
 * PANELATOR_TEST_PART picks which part of the suite runs (spec 244 AC-3):
 * - unset or empty: the whole suite, as `pnpm test` always ran it;
 * - `e2e-chains`: the e2e chain files and the after group that reads what they left behind;
 * - `rest`: every other file, with no after group.
 * CI's node-e2e and node-rest jobs together run the whole suite.
 *
 * The after group exists because e2e-event-kinds.test.ts reads what the e2e chains left behind, so it runs after every
 * file of the first group has finished (`sequence.groupOrder`). The chains are split over several files (issue #360).
 *
 * The whole suite runs the web checks (web/checks.test.ts) in a last group of their own: their builds and browser
 * tests are not counted by `maxWorkers` and would otherwise take the cores from the scheduler's timed tests (issue
 * #545, spec 278). `rest` keeps the file in `tests`, because a one-file group cannot be sharded.
 *
 * An unknown value throws when suiteProjects is called, as before.
 */
const part = process.env.PANELATOR_TEST_PART ?? "";

export default defineConfig({
  test: {
    passWithNoTests: part === "",
    // Files run in parallel, the tests within a file in order. Half the cores (vitest's default is all but one), since
    // two pipeline worktrees often run the suite at once and each test drives real git and node child processes.
    maxWorkers: "50%",
    projects: suiteProjects(part),
  },
});
