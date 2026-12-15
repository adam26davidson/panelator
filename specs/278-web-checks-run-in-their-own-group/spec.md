# 278. The whole `pnpm test` runs the web checks in a group of their own, after the scheduler's test files

Status: written 2026-12-15 for issue #545. A spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
It marks three units of two landed specs, both built (their issues #619 and
#1131 are closed), so the marks are plain and this spec's build carries out
the amended text: AC-3 of
[244-ci-checks-run-in-parallel-jobs](../244-ci-checks-run-in-parallel-jobs/spec.md)
(by AC-1), and AC-3 (by AC-5) and AC-7 (by AC-6) of
[263-stages-run-affected-tests](../263-stages-run-affected-tests/spec.md).
Not a correction of a landed spec (spec 200): spec 244 AC-3 asks for the
configuration this spec changes, and no landed criterion asks that the web
checks run apart from the other files.
Class: tooling. Domain: automation.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (a stage's own test run is its evidence, and a failed check goes
to the fix stage) and section 10 ("Small work skips layers": a tooling spec
hangs directly off a top design); `AGENTS.md` (the `pnpm test` rule and
`pnpm test:affected`, which runs the whole suite for a shared path);
[112-web-app-skeleton](../112-web-app-skeleton/spec.md) AC-14 and
[115-simulator-engine](../115-simulator-engine/spec.md) AC-17 (the web
checks file and its ten scripts);
[244-ci-checks-run-in-parallel-jobs](../244-ci-checks-run-in-parallel-jobs/spec.md)
AC-3 and AC-4 (the suite's parts);
[263-stages-run-affected-tests](../263-stages-run-affected-tests/spec.md)
(section 2 leaves "the web checks sharing workers with the timing-bound
scheduler tests" to this issue);
[006-no-human-stops](../006-no-human-stops/spec.md) AC-10 (the test wiring
is sensitive: nothing `pnpm test` runs may be dropped, skipped or narrowed).

## 1. Goal

In one run of the whole suite, the web package's builds and browser tests no
longer run beside the scheduler's test files. `web/checks.test.ts` moves to
a vitest project of its own, `web`, whose `sequence.groupOrder` is after the
two groups the suite has today, so it starts only when every other file has
finished. The same files run as before; only the order changes. CI's two
parts are untouched.

### What was checked

On `main` at 36f827f5, on the pipeline host (8 cores):

- `vitest.config.ts` runs `tools/**/*.test.ts` and `web/checks.test.ts` in
  one project, `tests`, at `groupOrder` 0, with `maxWorkers: "50%"`, which
  is 4 workers here. A second project, `after` (`groupOrder` 1), runs
  `tools/scheduler/test/e2e-event-kinds.test.ts` once the first has
  finished.
- `web/checks.test.ts` holds one worker for ten tests, each of which runs
  one `pnpm -F` script to its end: `typecheck`, `lint`, `fsd`, `knip`, the
  simulator's `typecheck` and `test`, the app's `test` (a vitest run with
  its own workers), `build` (Vite), `build-storybook`, and `e2e` (Playwright
  with Chromium). `build`, `build-storybook` and `e2e` each start with
  `node simulator/build-modules.ts`, which builds the spike modules with
  cargo. None of these children is counted by `maxWorkers`, so while the
  file runs, the three other workers' scheduler tests (real `git` and `node`
  child processes under fixed timeouts of 10 to 30 s) share the cores with
  a build that takes as many as it can.
- The pinned vitest (3.2.7) runs groups in turn: it sorts the group numbers
  and awaits each group's files before it starts the next (the loop over
  the sorted groups in its pool module, read in the installed package). So a
  later group never overlaps an earlier one.
- The same code applies `--shard` to each group separately, and throws
  "--shard <count> must be a smaller than count of test files" when a group
  has fewer files than shards and `passWithNoTests` is false. CI's
  `node-rest` job runs the part `rest` with `--shard=<i>/2` and
  `passWithNoTests` false, so a one-file group there would fail both shards.

### What the records show, and what this does not fix

The issue's record and spec 263's measurement show two sources of load:

1. **Inside one run:** the web checks' children beside the scheduler files,
   as above. Spec 263 found `web/checks.test.ts` taking 4, 2 and 1 minutes
   in three whole-suite runs of 32 to 46 minutes. The web side loses too:
   the record has a web unit test timing out at 5000 ms and the checks'
   own tests timing out inside whole-suite runs, each passing alone.
2. **Between runs:** other stages' suites, firmware builds in Docker and
   other host work. The record reports load averages of 13 to 25 on the 8
   cores while other stages ran.

This spec removes the first. No recorded run isolates it: every recorded
failing run also had the second. So the spec does not claim that the
timeouts end, only that one run of the suite no longer causes them by
itself, and its implementation PR records a whole-suite run (AC-8). The
second source is smaller than when the issue was filed:
`agents/scheduler.yaml` has `slots: 1` today, and since spec 263 a stage
runs the whole suite only when its diff touches a shared path or a path
outside `tools/`, `agents/` and `web/`.

### The choices

- **A group of their own, not a limit on the children** *(agent's call)*.
  The issue offers both. Limiting the children would mean a worker cap in
  each of the web package's vitest, Playwright, Vite, Storybook and cargo
  invocations, which slows the checks when they run alone and still leaves
  them beside the scheduler files. A group removes the overlap in one place
  and lets the checks use the whole host when their turn comes.
- **Last, not first** *(agent's call)*. The groups `tests` (0) and `after`
  (1) stay as spec 244 AC-3 has them, and `web` is 2. Either order removes
  the overlap; this one changes the least.
- **The part `rest` stays as it is** *(agent's call)*. A one-file group
  cannot be sharded (above). CI's `node-rest` shards each run on a runner of
  their own, and the issue reports CI's `test` check passing on the heads
  that failed locally. So in `rest` the checks file stays in the project
  `tests`, and `.github/workflows/ci.yml` does not change.
- **No timeout is raised.** The issue says that would only hide the
  contention.

**Cost.** The checks no longer share the wall time of the other files, so a
whole run is longer by about the time the checks take alone (minutes), less
whatever the scheduler files gain from the fourth worker and the freed
cores.

## 2. Out of scope

- Load from outside the run: other worktrees' suites, firmware builds, the
  HIL harness, `slots`, and any host-wide lock or limit on test runs.
- `maxWorkers`, the timeouts of individual scheduler tests (#359 and #263,
  both closed), and `web/checks.test.ts` itself: its ten scripts, their
  order and their time limits are unchanged.
- `tools/scheduler/test/console-package.test.ts`, which runs the console
  package's scripts beside the other files in the same way. The issue names
  the web checks; the console file is recorded as a finding of this spec's
  run.
- CI: `.github/workflows/ci.yml`, the parts `e2e-chains` and `rest`, the
  shards, the jobs' time limits (spec 265) and the required check.
- `pnpm test:docs`, the `docs` and `full` modes of `pnpm test:affected`, its
  table apart from one more shared file (AC-5), `AGENTS.md` and the stage
  prompts.

## 3. Acceptance criteria

- AC-1. **The suite's projects.** Given
  `tools/scheduler/test/helpers/suite-projects.ts`, then it exports
  `suiteProjects(part: string)`, which returns the list of vitest projects
  for a value of `PANELATOR_TEST_PART`. Below, "the defaults" are vitest's
  `configDefaults.exclude`, "the check" is
  `tools/scheduler/test/e2e-event-kinds.test.ts`, "the chains" are
  `tools/scheduler/test/<name>.test.ts` for each `<name>` of `E2E_FILES`,
  and "the setup" is `globalSetup:
  ["tools/scheduler/test/helpers/test-tmpdir.ts"]`.
  - `""` (the whole suite): three projects, in this order.
    `tests`: `include` exactly `["tools/**/*.test.ts"]`, `exclude` the
    defaults and the check, the setup, `sequence.groupOrder` 0.
    `after`: `include` exactly the check, `sequence.groupOrder` 1, no
    `globalSetup`.
    `web`: `include` exactly `["web/checks.test.ts"]`,
    `sequence.groupOrder` 2, the setup and no `exclude` of its own.
  - `"e2e-chains"`: as on `main`. `tests`: `include` exactly the chains,
    `exclude` the defaults and the check, the setup, `groupOrder` 0.
    `after` as above. No `web` project.
  - `"rest"`: as on `main`. One project, `tests`: `include` exactly
    `["tools/**/*.test.ts", "web/checks.test.ts"]`, `exclude` the defaults,
    the check and the chains, the setup, `groupOrder` 0.
  - any other value: it throws an `Error` with the message `main` has
    (`PANELATOR_TEST_PART is "<value>"; the allowed values are "e2e-chains",
    "rest", or unset or empty`).

  The module imports `configDefaults` from `vitest/config` and `E2E_FILES`
  from `tools/scheduler/test/helpers/e2e-files.ts`, and nothing else, so
  both the root configuration and a test can load it. The `web` project
  has the setup too, because vitest starts a project's global setup only
  for the projects of the files it is about to run: a run of the checks
  file without a `tests` file (`vitest run web/checks.test.ts`, or AC-6's
  `--project tests --project web web/checks.test.ts` for a diff that
  touches only `web/`) would otherwise give the checks' children the
  host's `TMPDIR`, and `web/e2e/parity.spec.ts` leaves a
  `panelator-parity-<random>` directory in it. As on `main`, where the file
  is in `tests`, such a run then has a root of its own, removed at
  teardown. In a whole run the setup runs once for `tests` and once for
  `web`: the second root is made inside the first (the first has already
  set `TMPDIR`), the `web` workers use it, and teardown restores `TMPDIR`
  and removes each root, so nothing is left in either order of teardown *(agent's call)*.

- AC-2. **The root configuration uses it.** Given `vitest.config.ts`, then
  it reads `PANELATOR_TEST_PART` (unset is `""`) as on `main`, and its
  default export has `projects: suiteProjects(part)`, `maxWorkers: "50%"`
  and `passWithNoTests: part === ""`, each as on `main` but for where the
  projects come from. Loading it with another value of the variable fails
  as on `main` (AC-1's error). Its comments say what each part runs, as
  today, and that the whole suite runs the web checks in a last group
  because their builds and browser tests are not counted by `maxWorkers`
  and would otherwise take the cores from the scheduler's timed tests
  (issue #545), and why `rest` keeps the file in `tests` (a one-file group
  cannot be sharded).

- AC-3. **The whole suite runs the web checks last and alone.** Given a
  plain `pnpm test` (the variable unset or empty), when it runs, then no
  test of `web/checks.test.ts` starts before every file of the projects
  `tests` and `after` has finished, so no process that the web checks start
  runs beside a test file of the same run. The files that run are the files
  that ran before: `pnpm exec vitest list --filesOnly` on the
  implementation branch and on its merge base with `main` print the same
  files, apart from the test file AC-7 adds. A failing web check still
  fails the run.

- AC-4. **CI's parts are as they were.** Given `PANELATOR_TEST_PART` set to
  `e2e-chains` or `rest`, then the projects, their files and their order
  are those of `main`, and `pnpm test --shard=<i>/2` with `rest` places
  every file of that part, `web/checks.test.ts` included, in exactly one of
  the two shards. `.github/workflows/ci.yml` is not in the diff, and
  the parts test of spec 244 AC-4 in `tools/hil/test/workflows.test.ts`
  passes unchanged: the `e2e-chains` and `rest` file sets are disjoint and
  their union is the unset set.

- AC-5. **A change to the projects runs the whole suite.** Given a changed
  path `tools/scheduler/test/helpers/suite-projects.ts`, when
  `pnpm test:affected` selects, then the path takes the `shared` rule and
  the mode is `full`, as for `tools/scheduler/test/helpers/e2e-files.ts`:
  the file decides what every run of the suite runs, so the tests that
  import it are not enough.

- AC-6. **The affected mode reaches the web checks in their project.**
  Given a selection in the mode `affected` with at least one test file,
  when `pnpm test:affected` runs it, then the command is
  `vitest run --project tests <files>` when `web/checks.test.ts` is not
  among the files, and `vitest run --project tests --project web <files>`
  when it is. In both cases `PANELATOR_TEST_PART` is removed from the
  command's environment, as the mode `full` already does, so the projects
  are those of the whole suite whatever the caller's shell holds. So a diff
  that touches `web/` and a package under `tools/` runs that package's
  selected files first and the web checks after them, in one vitest run,
  and a diff that touches only `web/` runs the web checks alone. The
  selection function reports the projects: the `Selection` it returns has
  `projects: string[]`, which is `["tests"]` or `["tests", "web"]` in the
  mode `affected` by the rule above and `[]` in the modes `docs` and
  `full`, and the CLI builds the command from it. What the script prints
  (spec 263 AC-9) is unchanged; the command line it echoes before the run
  shows the projects. The modes `docs` and `full` run what they ran.

- AC-7. **Tests pin the projects and the selection.** Given
  `tools/scheduler/test/suite-projects.test.ts`, then it calls
  `suiteProjects` with `""`, `"e2e-chains"` and `"rest"` and compares, for
  each, the projects' names in order and each project's `include`,
  `exclude`, `globalSetup` and `sequence.groupOrder` with AC-1 (the
  defaults taken from `vitest/config`, the chains from `E2E_FILES`). It
  checks that `"bogus"` throws an error naming `PANELATOR_TEST_PART`. And
  it checks, for the whole suite, that `web/checks.test.ts` is in no
  project's `include` but `web`'s and that `web`'s `groupOrder` is greater
  than every other project's. It fails when the file returns to the `tests`
  project, when the `web` project loses its group, or when `rest` gains a
  group. Given `tools/test-affected/test/select.test.ts`, then it also
  checks that `tools/scheduler/test/helpers/suite-projects.ts` takes the
  `shared` rule with the mode `full`; that a `web` path alone gives
  `projects` `["tests", "web"]`; that a `related` path alone gives
  `["tests"]`; that a mix of the two gives `["tests", "web"]`; and that the
  modes `docs` and `full` give `[]`. The file's existing cases pass, changed
  only where they compare a whole `Selection`.

- AC-8. **The suite passes, and the PR records a whole run.** Given the
  implementation branch, when `pnpm test:affected` runs from the repository
  root, then its mode is `full` (the diff changes `vitest.config.ts`) and it
  passes, as do `pnpm -F @panelator/scheduler typecheck` and
  `pnpm -F @panelator/test-affected typecheck`. The PR description quotes,
  from that run: vitest's `Test Files`, `Tests` and `Duration` lines; the
  result line of `web/checks.test.ts`, with the statement that it came after
  every other file's; and the host's load average when the run started. If
  the run fails only in files that pass when run alone, the implement
  prompt's rule applies (report both outputs and record a finding), and the
  description says what else was loading the host.

## 4. Interfaces and files

The implementation PR adds or edits:

- `vitest.config.ts` (sensitive path, the test wiring): the projects come
  from `suiteProjects` (AC-2). The same files run (AC-3).
- `tools/scheduler/test/helpers/suite-projects.ts` (new; sensitive path):
  `suiteProjects(part: string)`, returning a list of
  `{ test: { name: string; include: string[]; exclude?: string[];
  globalSetup?: string[]; sequence: { groupOrder: number } } }` (AC-1).
- `tools/scheduler/test/suite-projects.test.ts` (new; sensitive path):
  AC-7.
- `tools/scheduler/test/helpers/e2e-files.ts` (sensitive path): its comment
  only, which says the root configuration reads the list; the list itself
  is unchanged.
- `tools/test-affected/src/select.ts`: the new shared file (AC-5) and
  `projects` on `Selection` (AC-6).
- `tools/test-affected/src/cli.ts`: the command and environment of the mode
  `affected` (AC-6).
- `tools/test-affected/test/select.test.ts`: AC-7.

Not changed: .github/workflows/ci.yml, the root package.json, AGENTS.md,
everything under agents/, the web checks file and everything else under
web/, the parts test under tools/hil/test/, the global setup that points
TMPDIR at the run's root, and every other test file. No test is added to or
removed from what the suite runs but the one new test file.

**Security review.** The diff touches the test wiring (the root vitest
configuration) and tools/scheduler/, so it gets the security review. Its
criterion 10 is the one in play: nothing that `pnpm test` runs is dropped,
skipped or narrowed. The web checks file runs in every whole run and in
CI's `rest` part as before (AC-3, AC-4), the file lists are equal (AC-3),
and AC-7's test fails if a later change leaves the file in no project.
Neither the charter, a file under agents/, the required check nor a
workflow changes.

The spec PR itself adds this file, lists it under the parent design's
Children section, and writes the marks on spec 244 AC-3 and spec 263 AC-3
and AC-7.

## 5. Verification

- `pnpm test:affected` on the implementation PR is in the mode `full` and
  passes (AC-8); the PR quotes the lines AC-8 names.
- `pnpm exec vitest list --filesOnly` on the branch and on its merge base
  with `main` differ only by `tools/scheduler/test/suite-projects.test.ts`
  (AC-3). The PR quotes the count of each list.
- `PANELATOR_TEST_PART=rest pnpm exec vitest list --filesOnly --shard=1/2`
  and the same with `--shard=2/2` each exit 0, and
  `web/checks.test.ts` is in exactly one of the two lists (AC-4). If
  `vitest list` does not honour `--shard` on the pinned vitest, CI's two
  `node-rest` shards passing on the PR, with the checks file in the log of
  one, show the same.
- AC-6, once, by hand, recorded in the PR body and not committed: with an
  uncommitted edit to one file under `web/src/` and one `.ts` file under
  `tools/test-affected/src/`, `pnpm test:affected --dry-run` prints the
  mode `affected` with `web/checks.test.ts` among the files, and
  `pnpm test:affected` echoes a command with `--project tests --project
  web` and runs the `tools/` files before the web checks.
- CI's required `test` check passes on the PR: `node-e2e` and both
  `node-rest` shards run the parts as before (AC-4).
- After merge, the delivery reflection reads the findings of implement and
  fix runs: a whole-suite run on a host that runs nothing else should no
  longer report timeouts in untouched scheduler files. Timeouts that remain
  while other work loads the host are the second source of section 1, not
  a failure of this spec.

## 6. Open decisions

None.
