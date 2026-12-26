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
Revised 2026-12-17, before it was built, to answer the plan stage: the run's
temp root is declared once for the whole configuration (AC-1, AC-2, AC-10),
the command of the mode `affected` is built by a tested function (AC-9), and
AC-8 says how the whole run is recorded and which failures it accepts. The
mark on spec 244 AC-3 gained the clause on the global setup.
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
parts run the files they ran, in the order they ran them. Every run still
has one temp root of its own, made directly in the host's temp directory:
the configuration declares the global setup once, for all its projects,
where `main` declares it on the project `tests`.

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
- The same vitest starts global setups in the main process before the first
  group runs: one for each project that has a file in the run, and always
  the root project's (`initializeGlobalSetup` in its `cli-api` chunk). The
  workers of every group inherit the `TMPDIR` the setups leave. So the same
  setup on two projects runs twice before any test, the second root is made
  inside the first, and every fixture of the run goes into the inner one.
  The outer root's `mtime` then never moves, and the sweep of
  [064-disk-sweep-and-infra-health](../064-disk-sweep-and-infra-health/spec.md)
  reads a `panelator-test-` root in the temp directory whose `mtime` is 2
  hours old (15 minutes when the volume is under the sweep floors) as a
  root with no suite in it. A whole run here takes longer than 15 minutes.
- Tried on 2026-12-17 with the pinned vitest, in a scratch directory: a
  configuration with `globalSetup` at the root of `test` and two inline
  projects that declare none, in groups 0 and 2. The setup ran once, in the
  root project, before any test, and its teardown once at the end, in each
  of: a whole run; a run of the later project's file alone; the same with
  `--project tests --project web`; a run with `--project tests` and one
  file; and a run with `--shard=1/2`. Every test of both projects saw the
  `TMPDIR` the setup had set, and the later group's file started after the
  earlier group's files had ended. An inline project does not inherit the
  root's `globalSetup`, so it does not run a second time.
- `pnpm exec vitest list --filesOnly --project tests <files>` on `main`
  prints each file with its project (`[tests] web/checks.test.ts`), so the
  command lists what a run with the same `--project` arguments would run,
  without running it.
- On this host on 2026-12-17, in a worktree at `main` (96d521f4):
  `cargo build --release --locked -p panelator-test-host` failed after 12
  seconds, exit 101, with rustc 1.98.0 ending on SIGSEGV while compiling
  `wast` 263.0.0. `web/e2e/parity.spec.ts` runs that crate with
  `cargo run --release --locked`, so the checks' `e2e` test cannot pass on
  this host as it is, with or without this spec's change. A second build,
  with the larger stack the compiler's message suggests
  (`RUST_MIN_STACK=16777216`), failed on `wast` in the same way, and a
  `rustc` compiling `miniz_oxide` 0.9.1 was still running, with four
  minutes of CPU time, when a 300 second limit stopped the build. A `cargo
  run` of the same crate with a `rustc` on `miniz_oxide`, started on
  2026-12-15 in another checkout on the host, was still alive two days
  later. So on this host the build either fails quickly or does not end.
  CI's `node-rest` passes the file with the same pinned compiler. Both recorded whole runs
  of the first implementation failed at `e2e` and at nothing else in the
  checks file.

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
- **The global setup is declared once, at the root of the configuration**
  *(agent's call)*. With the web checks in a project of their own, a setup
  on `tests` alone leaves a run of the checks file without a root, and the
  same setup on both projects nests two roots (above). Declared at the root
  it runs once in every run, whichever projects have files, so each run has
  one root, a direct entry of the host's temp directory, as on `main`. The
  other way was to have the setup do nothing when `TMPDIR` is already a
  run's root. That makes the helper guess from a directory's name, changes
  a sensitive helper that spec 064 reads, and would let a run started
  inside another run's root share it and not remove what it made. The
  helper is unchanged.
- **A host that cannot build the test host does not fail AC-8** *(agent's
  call)*. The checks' `e2e` test fails on the pipeline host because cargo
  cannot build `panelator-test-host` there (above), which no file of this
  spec's diff touches. Asking for a green whole run would make the spec
  unbuildable on the only host that runs it, and the fix of the compiler's
  crash is not this issue's. So AC-8 names the one command that shows the
  host's condition, and accepts the `e2e` failure only with that shown and
  the checks' ten other tests passing after every other file.
- **The command of the mode `affected` is built by a function with a unit
  test** *(agent's call)*. The first version asked for a run by hand that
  ends only when the web checks end. AC-9 replaces it.

**Cost.** The checks no longer share the wall time of the other files, so a
whole run is longer by about the time the checks take alone (minutes), less
whatever the scheduler files gain from the fourth worker and the freed
cores.

## 2. Out of scope

> Amended by [481-console-checks-stay-in-the-first-group](../481-console-checks-stay-in-the-first-group/spec.md) section 1: the console file stays in the project `tests`, because its three scripts were measured at about one core for about a minute.

- Load from outside the run: other worktrees' suites, firmware builds, the
  HIL harness, `slots`, and any host-wide lock or limit on test runs.
- `maxWorkers`, the timeouts of individual scheduler tests (#359 and #263,
  both closed), and `web/checks.test.ts` itself: its ten scripts, their
  order and their time limits are unchanged.
- The compiler's crash on the pipeline host, the release profile of the
  Rust workspace, and how `web/e2e/parity.spec.ts` runs the test host. They
  are recorded as a finding of this spec's run.
- The global setup itself (tools/scheduler/test/helpers/test-tmpdir.ts) and
  the sweep of spec 064. Only where the setup is declared changes.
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
  and "the setup" is the list
  `["tools/scheduler/test/helpers/test-tmpdir.ts"]`.
  - `""` (the whole suite): three projects, in this order.
    `tests`: `include` exactly `["tools/**/*.test.ts"]`, `exclude` the
    defaults and the check, `sequence.groupOrder` 0.
    `after`: `include` exactly the check, `sequence.groupOrder` 1.
    `web`: `include` exactly `["web/checks.test.ts"]`,
    `sequence.groupOrder` 2, and no `exclude` of its own.
  - `"e2e-chains"`: two projects. `tests`: `include` exactly the chains,
    `exclude` the defaults and the check, `groupOrder` 0. `after` as above.
    No `web` project.
  - `"rest"`: one project, `tests`: `include` exactly
    `["tools/**/*.test.ts", "web/checks.test.ts"]`, `exclude` the defaults,
    the check and the chains, `groupOrder` 0.
  - any other value: it throws an `Error` with the message `main` has
    (`PANELATOR_TEST_PART is "<value>"; the allowed values are "e2e-chains",
    "rest", or unset or empty`).

  No project of any part has a `globalSetup` property *(agent's call)*: the
  configuration declares the setup once, for all of them (AC-2, AC-10). On
  `main` the project `tests` carries it. The files and the order of every
  part are otherwise those of `main`, but for the `web` project of the
  whole suite.

  The module imports `configDefaults` from `vitest/config` and `E2E_FILES`
  from `tools/scheduler/test/helpers/e2e-files.ts`, and nothing else, so
  both the root configuration and a test can load it.

- AC-2. **The root configuration is built in the same module.** Given
  `tools/scheduler/test/helpers/suite-projects.ts`, then it also exports
  `suiteConfig(part: string)`, which returns the whole `test` block of the
  root configuration: `globalSetup` the setup, `maxWorkers: "50%"`,
  `passWithNoTests: part === ""` and `projects: suiteProjects(part)`, and
  no other property. It throws AC-1's error for a value that is not
  allowed. Given `vitest.config.ts`, then it reads `PANELATOR_TEST_PART`
  (unset is `""`) as on `main`, and its default export is
  `defineConfig({ test: suiteConfig(part) })`, with no project and no
  option of its own. Loading it with another value of the variable fails as
  on `main`. Its comments say what each part runs, as today; that the whole
  suite runs the web checks in a last group because their builds and
  browser tests are not counted by `maxWorkers` and would otherwise take
  the cores from the scheduler's timed tests (issue #545); why `rest` keeps
  the file in `tests` (a one-file group cannot be sharded); and that the
  global setup is declared here, at the root, and on no project, because
  vitest runs the root's setup once in every run and a setup on two
  projects would nest two temp roots (AC-10).

- AC-3. **The whole suite runs the web checks last and alone.** Given a
  plain `pnpm test` (the variable unset or empty), when it runs, then no
  test of `web/checks.test.ts` starts before every file of the projects
  `tests` and `after` has finished, so no process that the web checks start
  runs beside a test file of the same run. The files that run are the files
  that ran before: `pnpm exec vitest list --filesOnly` on the
  implementation branch and on its merge base with `main` print the same
  files, apart from the two test files that AC-7 and AC-9 add and the
  project's name printed before `web/checks.test.ts`. A failing web check
  still fails the run.

- AC-4. **CI's parts run what they ran.** Given `PANELATOR_TEST_PART` set
  to `e2e-chains` or `rest`, then the projects' names, their files and
  their order are those of `main`, and `pnpm test --shard=<i>/2` with `rest`
  places every file of that part, `web/checks.test.ts` included, in exactly
  one of the two shards. The projects themselves differ from `main` in one
  thing only: `tests` has no `globalSetup` of its own, because the
  configuration declares it (AC-2). The run's temp root is made as on
  `main` (AC-10). `.github/workflows/ci.yml` is not in the diff, and the
  parts test of spec 244 AC-4 in `tools/hil/test/workflows.test.ts` passes
  unchanged: the `e2e-chains` and `rest` file sets are disjoint and their
  union is the unset set.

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
  `full`, and the CLI builds the command from it with AC-9's function. What
  the script prints (spec 263 AC-9) is unchanged; the command line it
  echoes before the run shows the projects. The modes `docs` and `full` run
  what they ran.

- AC-7. **Tests pin the projects, the configuration and the selection.**
  Given `tools/scheduler/test/suite-projects.test.ts`, then it calls
  `suiteProjects` with `""`, `"e2e-chains"` and `"rest"` and compares, for
  each, the projects' names in order and each project's `include`,
  `exclude` and `sequence.groupOrder` with AC-1 (the defaults taken from
  `vitest/config`, the chains from `E2E_FILES`), and checks that no project
  of any part has a `globalSetup` property. It calls `suiteConfig` with the
  same three values and checks that `globalSetup` is exactly the setup,
  `maxWorkers` is `"50%"`, `passWithNoTests` is true for `""` and false for
  the two parts, `projects` equals `suiteProjects` of the same value, and
  the object has no other key. It checks that `"bogus"` makes both
  functions throw an error naming `PANELATOR_TEST_PART`. And it checks, for
  the whole suite, that `web/checks.test.ts` is in no project's `include`
  but `web`'s and that `web`'s `groupOrder` is greater than every other
  project's. It fails when the file returns to the `tests` project, when
  the `web` project loses its group, when `rest` gains a group, when a
  project gains a global setup, or when the configuration loses its own.
  Given `tools/test-affected/test/select.test.ts`, then it also
  checks that `tools/scheduler/test/helpers/suite-projects.ts` takes the
  `shared` rule with the mode `full`; that a `web` path alone gives
  `projects` `["tests", "web"]`; that a `related` path alone gives
  `["tests"]`; that a mix of the two gives `["tests", "web"]`; and that the
  modes `docs` and `full` give `[]`. The file's existing cases pass, changed
  only where they compare a whole `Selection`.

- AC-8. **The whole run is recorded from a file, and a host that cannot
  build the test host does not fail it.** Given the implementation branch
  with its work committed, when the implement stage makes its whole run,
  then the three paragraphs below hold.

  **The record.** The stage makes a directory outside the worktree
  (`mktemp -d`), writes the content of `/proc/loadavg` to a file in it
  immediately before the run, and runs `pnpm test:affected` once from the
  repository root, in the foreground, with no other build or test of its
  own beside it. The command's whole output, stdout and stderr, is also
  written to a file `whole-run.log` in that directory, and its exit status
  is kept (for example
  `set -o pipefail; pnpm test:affected 2>&1 | tee "$dir/whole-run.log"`).
  The mode is `full`, because the diff changes `vitest.config.ts`. The PR
  description quotes, each copied from those files: the load average line;
  the lines of `whole-run.log` that hold `Test Files`, `Tests` and
  `Duration`; the last three result lines of test files with their line
  numbers (from `grep -n`), which show the result of `web/checks.test.ts`
  after the result of every other file; the script's last line; and the
  exit status. A line that the file does not hold is reported as missing,
  with the command that looked for it. A fix stage that makes the whole
  run again records it the same way.

  **Passing.** The criterion is met when that run exits 0: every test file
  passes, and so do the package checks the script runs for the packages
  under `tools/` that the diff touches.

  **The failures it accepts** *(agent's call)*. The criterion is also met
  when the run exits non-zero, the package checks pass, and every failed
  test is of one of these two kinds, each recorded as said:
  1. A test in a file other than `web/checks.test.ts`, when that file
     passes run alone afterwards with `pnpm exec vitest run <file>`. This
     is the implement prompt's rule: the description quotes both outputs
     and says what else was loading the host, and the stage records a
     finding.
  2. The `e2e` test of `web/checks.test.ts`, when all of these hold. The
     file's ten other tests (nine checks and the dependency rule) pass in
     the whole run. `cargo build --release --locked -p panelator-test-host`,
     run after the whole run from the repository root under `timeout 600`
     with its output written to a file in the same directory, does not exit
     0 (a build the limit stops counts, with exit status 124); the
     description quotes its exit status and the last 20 lines of that
     file. (On this host a `rustc` that cargo started may not end by
     itself: after the limit the stage stops the `rustc` processes that
     this command left, found by their `--out-dir` under the worktree, and
     no other.) And `git diff --name-only` between the merge base with
     `main` and the branch lists only `vitest.config.ts` and paths under
     `tools/`; the description quotes the list. The description then also
     quotes the last 40 lines that `whole-run.log` holds of the `e2e`
     test's failure, and lists the `cargo` and `rustc` processes on the
     host that the run did not start (from `ps`), and the stage records the
     host's build failure as a finding. No run on the merge base is asked
     for: that cargo command and the web package's scripts read no file
     the diff holds, so the same command fails the same way there.

  With kind 2, what shows that the checks pass in the project `web` is:
  the ten tests that passed there, after every other file's result; CI's
  `node-rest` job, which runs the same file with the same ten scripts and
  passes at the PR's head; and AC-10, by which the checks' child processes
  get the same environment as on `main`. A reviewer reads a run recorded
  this way as meeting the criterion.

  A failure of any other kind is not accepted: another test of the checks
  file, a file that fails alone, or the `e2e` test while the cargo build
  exits 0. In the last case the stage runs
  `pnpm exec vitest run web/checks.test.ts -t e2e` once, under a limit of
  no less than 660 seconds (the test's own is 600), and quotes the end of
  its output: when it passes, kind 1's rule applies to it; when it fails,
  the stage reports the criterion as not met, with both outputs.

- AC-9. Amended by [460-one-whole-suite-per-host](../460-one-whole-suite-per-host/spec.md) AC-3: full mode returns the gated root test command while other modes and environment copying remain unchanged. **A tested function builds the vitest command.** Given
  `tools/test-affected/src/command.ts`, then it exports
  `vitestRun(selection: Selection, env: NodeJS.ProcessEnv)`, which returns
  `{ cmd: string; args: string[]; env: NodeJS.ProcessEnv }` or `undefined`,
  reads nothing but its arguments and starts no process:
  - mode `full`: `cmd` `"pnpm"`, `args` exactly `["exec", "vitest", "run"]`;
  - mode `affected` with at least one file: `cmd` `"pnpm"`, `args`
    `["exec", "vitest", "run"]`, then `"--project"` and the name for each
    entry of `selection.projects` in order, then `selection.files` in
    order;
  - mode `docs`, and mode `affected` with no file: `undefined`.

  The `env` it returns is a copy of the one given without the key
  `PANELATOR_TEST_PART`; the object given is not changed. Given
  `tools/test-affected/src/cli.ts`, then in the modes `full` and `affected`
  it runs exactly what `vitestRun(selection, process.env)` returns, and
  builds no vitest command of its own; the mode `docs` and the message for
  no selected file are as on `main`. Given
  `tools/test-affected/test/command.test.ts`, then it checks: for a
  selection with `projects` `["tests"]` and two files, the `args` in full;
  for `projects` `["tests", "web"]` with a `tools/` file and
  `web/checks.test.ts`, the `args` in full, with
  `"--project", "tests", "--project", "web"` before the files; for an `env`
  holding `PANELATOR_TEST_PART: "rest"` and one other key, that the
  returned `env` has the other key and not the variable, in both modes, and
  that the object given still has it; the `args` of the mode `full`; and
  `undefined` for the mode `docs` and for `affected` with no file. This
  replaces the run by hand that this spec first asked for: no check of
  AC-6 needs the web checks to run.

- AC-10. Amended by [462-parity-test-removes-its-temp-directory](../462-parity-test-removes-its-temp-directory/spec.md) AC-1: the parity test removes its own directory when it ends, so teardown finds one in the root only after a run that was killed before the test ended, and teardown itself is unchanged. Amended by [292-test-ticks-sweep-a-directory-of-their-own](../292-test-ticks-sweep-a-directory-of-their-own/spec.md) AC-1: the setup also makes a directory `harness-tmp` in the root and sets `CLAUDE_CODE_TMPDIR` to it for the run, which teardown restores, so the setup's file and the two tests of `tools/scheduler/test/test-tmpdir.test.ts` that check the root and the teardown change. **One temp root for each run, directly in the host's temp
  directory.** Given any run of the root configuration that runs a test
  file (a whole run; `vitest run web/checks.test.ts`;
  `vitest run --project tests --project web web/checks.test.ts`; a run of
  the part `e2e-chains` or `rest`, sharded or not), when it starts, then
  the global setup runs exactly once, in the main process, before any
  worker starts. Every worker of every project, and every process a test
  starts, has as `TMPDIR` the one root that setup made, which is a direct
  entry of the temp directory the run was started with and whose name
  starts with `panelator-test-`. The tests' fixtures are made directly in
  that root, so its `mtime` moves as on `main` and spec 064's sweep reads a
  running suite as it does today. Teardown restores `TMPDIR` and removes
  the root, with what `web/e2e/parity.spec.ts` left in it. The setup's own
  file is unchanged. Given `tools/scheduler/test/test-tmpdir.test.ts`, then
  its test of this run's root ("this run's temp files live under the run's
  own root") also checks that the directory holding the root is not itself
  a run's root: the base name of the parent of `tmpdir()` does not start
  with `PREFIX`. It fails when a project's setup runs beside the
  configuration's. The file's other tests are unchanged.

## 4. Interfaces and files

The implementation PR adds or edits:

- `vitest.config.ts` (sensitive path, the test wiring): its `test` block
  comes from `suiteConfig` (AC-2). The same files run (AC-3).
- `tools/scheduler/test/helpers/suite-projects.ts` (new; sensitive path):
  `suiteProjects(part: string)`, returning a list of
  `{ test: { name: string; include: string[]; exclude?: string[];
  sequence: { groupOrder: number } } }` (AC-1), and
  `suiteConfig(part: string)`, returning `{ globalSetup: string[];
  maxWorkers: "50%"; passWithNoTests: boolean; projects: ... }` with that
  list (AC-2).
- `tools/scheduler/test/suite-projects.test.ts` (new; sensitive path):
  AC-7.
- `tools/scheduler/test/test-tmpdir.test.ts` (sensitive path): one more
  assertion in its first test (AC-10).
- `tools/scheduler/test/helpers/e2e-files.ts` (sensitive path): its comment
  only, which says the root configuration reads the list; the list itself
  is unchanged.
- `tools/scheduler/test/helpers/e2e-chain.ts` (sensitive path): only its
  comment on the event-kind check, which says the check runs after every
  other file; the web checks now run after it.
- `tools/test-affected/src/select.ts`: the new shared file (AC-5) and
  `projects` on `Selection` (AC-6).
- `tools/test-affected/src/command.ts` (new): `vitestRun` (AC-9).
- `tools/test-affected/src/cli.ts`: runs what `vitestRun` returns in the
  modes `full` and `affected` (AC-6, AC-9).
- `tools/test-affected/test/select.test.ts`: AC-7.
- `tools/test-affected/test/command.test.ts` (new): AC-9.

Not changed: .github/workflows/ci.yml, the root package.json, AGENTS.md,
everything under agents/, the web checks file and everything else under
web/, every Rust file, the parts test under tools/hil/test/, the global
setup that points TMPDIR at the run's root
(tools/scheduler/test/helpers/test-tmpdir.ts), the sweep under
tools/scheduler/src/, the CLI's own test under tools/test-affected/test/,
and every other test file. No test is added to or removed from what the
suite runs but the two new test files.

The tests that pin what changes were searched for (the names of the files
above, `globalSetup`, `PANELATOR_TEST_PART`, and specs 244 and 263 with the
marked criteria). Those that change are listed above. The parts test under
tools/hil/test/ and the sweep's test of the two prefixes read what this
spec leaves as it is, and pass unchanged.

**Security review.** The diff touches the test wiring (the root vitest
configuration) and tools/scheduler/, so it gets the security review. Its
criterion 10 is the one in play: nothing that `pnpm test` runs is dropped,
skipped or narrowed. The web checks file runs in every whole run and in
CI's `rest` part as before (AC-3, AC-4), the file lists are equal (AC-3),
and AC-7's test fails if a later change leaves the file in no project.
Every run keeps its temp root (AC-10). AC-8 accepts a failing local run
only in the two kinds it names, and CI's required check is as it was.
Neither the charter, a file under agents/, the required check nor a
workflow changes.

The spec PR itself adds this file, lists it under the parent design's
Children section, and writes the marks on spec 244 AC-3 and spec 263 AC-3
and AC-7.

## 5. Verification

- The whole run of `pnpm test:affected` on the implementation PR is
  recorded as AC-8 says, from the files it names, and is either a pass or a
  failure of the two kinds AC-8 accepts.
- `pnpm exec vitest list --filesOnly` on the branch and on its merge base
  with `main` differ only by `tools/scheduler/test/suite-projects.test.ts`,
  `tools/test-affected/test/command.test.ts` and the project printed before
  `web/checks.test.ts` (AC-3). The PR quotes the count of each list.
- `pnpm exec vitest list --filesOnly --project tests --project web
  tools/test-affected/test/select.test.ts web/checks.test.ts` on the branch
  prints the first file under `[tests]` and the second under `[web]`
  (AC-6, on the real configuration, in seconds and without running a
  test). The PR quotes the two lines.
- `PANELATOR_TEST_PART=rest pnpm exec vitest list --filesOnly` on the
  branch holds `web/checks.test.ts` under `[tests]`, and CI's two
  `node-rest` shards pass on the PR with the checks file in the log of
  exactly one (AC-4). `vitest list` does not honour `--shard` on the
  pinned vitest, so the shards are CI's to show.
- AC-10: `tools/scheduler/test/test-tmpdir.test.ts` passes in the whole
  run, in the project `tests`, and in CI's `node-rest`.
- AC-6 and AC-9 need no run by hand: `tools/test-affected/test/select.test.ts`
  and `tools/test-affected/test/command.test.ts` cover the selection and
  the command, and the `vitest list` line above shows the projects on the
  real configuration.
- CI's required `test` check passes on the PR: `node-e2e` and both
  `node-rest` shards run the parts as before (AC-4).
- After merge, the delivery reflection reads the findings of implement and
  fix runs: a whole-suite run on a host that runs nothing else should no
  longer report timeouts in untouched scheduler files. Timeouts that remain
  while other work loads the host are the second source of section 1, and
  an `e2e` failure while the host cannot build the test host is the host's;
  neither is a failure of this spec.

## 6. Open decisions

None.
