import { defineConfig } from "vitest/config";
import { suiteConfig } from "./tools/scheduler/test/helpers/suite-projects.ts";

/**
 * PANELATOR_TEST_PART picks which part of the suite runs (spec 244 AC-3); the projects are in
 * tools/scheduler/test/helpers/suite-projects.ts:
 * - unset or empty: the whole suite, as `pnpm test` always ran it. The web checks run in a last group, `web`, after
 *   every other file: their builds and browser tests are not counted by `maxWorkers` and would otherwise take the
 *   cores from the scheduler's timed tests (issue #545);
 * - `e2e-chains`: the e2e chain files and the after group that reads what they left behind;
 * - `rest`: every other file, with no after group. The web checks stay in `tests` here, because a one-file group
 *   cannot be sharded (CI's node-rest runs this part with --shard).
 * CI's node-e2e and node-rest jobs together run the whole suite.
 *
 * The global setup (the run's temp root) is declared here, at the root, and on no project: vitest runs the root's
 * setup once in every run, and a setup on two projects would nest two temp roots (spec 278 AC-10).
 *
 * maxWorkers is half the cores (vitest's default is all but one), since each test drives real git and node child
 * processes and other host load remains. Whole-suite runs are admitted one at a time per Linux host by
 * tools/test-affected/src/full-suite.ts (spec 460), the root `test` script. Files run in parallel, the tests within a
 * file in order.
 */
export default defineConfig({ test: suiteConfig(process.env.PANELATOR_TEST_PART ?? "") });
