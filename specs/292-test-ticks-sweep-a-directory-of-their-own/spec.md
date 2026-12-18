# 292. A test run's scheduler ticks sweep a directory of the run's own, never the root that holds every test's fixtures

Status: written 2026-12-18 from the delivery-system design for issue #625;
specs derived from that design need no maintainer approval (design section
11). Amends [278-web-checks-run-in-their-own-group](../278-web-checks-run-in-their-own-group/spec.md)
AC-10 (the global setup also sets `CLAUDE_CODE_TMPDIR`, so its file and its
test change), marked in this spec's PR (spec 039). Spec 278 is built (its
building issue #545 is closed), so the mark is plain and this spec's build
carries it out. Not a correction of a landed spec (spec 200): no landed
criterion asks which directory a test's tick sweeps, and spec 278 AC-10 asks
that the setup's file stay as it was.
Class: bug. Domain: automation (sensitive path tools/scheduler/,
process-spec section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 6.1 (infra health: "alarms, plus a periodic sweep") and section 4
(a stage's work is judged by `pnpm test`, so a test that fails for no fault
of the change costs a fix attempt);
[064-disk-sweep-and-infra-health](../064-disk-sweep-and-infra-health/spec.md)
section 3 (the stale leftovers of the temp directory: each direct entry
whose name starts with `panelator-test-` and whose `mtime` is older than the
age) and AC-1 (the tick's sweep), which this spec leaves as they are;
[059-full-disk-postpones-runs](../059-full-disk-postpones-runs/spec.md)
(the checked paths: `CLAUDE_CODE_TMPDIR`, else the system temp directory);
and [278-web-checks-run-in-their-own-group](../278-web-checks-run-in-their-own-group/spec.md)
AC-10 (one temp root for each run, set up once in the main process and
inherited by every worker), which this spec amends.

## 1. Goal

A test that passes alone must not fail because another test file's scheduler
swept its fixtures away. Today it can.

What happens on `main`, read and then reproduced on 2026-12-18:

- The global setup `tools/scheduler/test/helpers/test-tmpdir.ts` points
  `TMPDIR` at one root for the whole vitest run, `/tmp/panelator-test-<random>`.
  Every worker inherits it, and every test makes its fixtures directly in
  that root, most of them with `mkdtemp(join(tmpdir(), "panelator-test-..."))`.
- Every `Scheduler.tick` runs the disk sweep of spec 064 (`#sweep` in
  `tools/scheduler/src/service/loop.ts`, calling `sweepVolumes`). The sweep's
  temp directory is `checkedPaths(paths, null)[0]` in
  `tools/scheduler/src/runner/host-space.ts`: `CLAUDE_CODE_TMPDIR` when set,
  else `os.tmpdir()`. A stage's shell has no `CLAUDE_CODE_TMPDIR`, so in a
  test the temp directory is the run's shared root.
- `staleLeftovers` lists each direct entry of that directory whose name
  starts with `panelator-test-` and whose `mtime` is more than 2 hours
  before `deps.now()` (15 minutes when the volume is under the sweep
  floors), and the `sweep_volume` action removes them.
- Some worlds run their clock ahead of the real one.
  `tools/scheduler/test/e2e-10.test.ts` sets `deps.now` to the real time
  plus an offset that grows by 3 hours a tick, up to 27 hours;
  `tools/scheduler/test/e2e-5.test.ts` jumps the offset past a quota reset.
  To such a tick every `panelator-test-*` fixture directory of every other
  test file in the run is stale, however fresh, and the routine sweep
  (due on each such tick, since the clock moved more than an hour) removes
  them all.

Reproduced with a throwaway test (not committed): a `chainWorld` with the
default options, a sibling directory from
`mkdtempSync(join(tmpdir(), "panelator-test-slog-"))`, `deps.now` set to the
real time plus 3 hours, one tick. The sibling was gone, a directory named
`other-...` beside it was kept, and the action log held

```
{"kind":"sweep_volume","args":{"path":"/tmp/panelator-test-A6Gwb6","age":"stale"},"agent":"scheduler","run_id":"tick","why":"routine sweep: 1 stale leftovers on /tmp/panelator-test-A6Gwb6, once every 60 minutes",...,"status":"applied"}
```

This is the failure the issue reports: the ServiceLog test "bounds the queue
and records the drop" in `tools/scheduler/test/service-log.test.ts` wrote
`s.jsonl` synchronously into `panelator-test-slog-5XlR8E` and then could not
open it (`ENOENT`), in a whole run where the 30-hour world of `e2e-10` ran
beside it. It can strike any test file whose fixture directory carries the
prefix, at any point between making the directory and last using it, which
is why the failures look unrelated and do not repeat.

It is worse when the run is started with `CLAUDE_CODE_TMPDIR` set (a
maintainer's shell, or a harness that exports it): the test ticks then sweep
that real directory. If it is the directory the run's root lies in, a tick
under a clock ahead removes the roots of every vitest run on the host,
running or not, this run's own included.

The fix, *(agent's call)*: the global setup gives the run a second
directory, `harness-tmp` inside the root, and sets `CLAUDE_CODE_TMPDIR` to
it for the run, whatever the variable held. Every worker and every process a
test starts inherits it as they inherit `TMPDIR`, so in every test the
checked temp directory (the sweep's, the `sweep_volume` check's, the
pre-flight check's and the host probe's) is a directory that holds no test's
fixtures. A tick under any clock finds nothing there to remove. A test that
needs the sweep to find something already makes a directory of its own and
sets `CLAUDE_CODE_TMPDIR` to it for the test, and goes on doing so.

Why this and not the other ways:

- Setting `CLAUDE_CODE_TMPDIR` in each world helper (the issue's first
  suggestion) leaves out every scheduler a test builds without those
  helpers. Tests construct `Scheduler` in about twenty places
  (`tools/scheduler/test/helpers/e2e-routes.ts` twice,
  `tools/scheduler/test/helpers/loop-harness.ts`, and the loop, e2e and
  recovery test files directly), and the next new world would have to
  remember. The setup covers every one, present and future, in one place,
  and also the spawned `bin/scheduler.ts` of the bin test, which inherits
  the environment.
- Injecting the checked volumes through the scheduler's dependencies (the
  issue's second suggestion) changes production code in the sweep, the
  `sweep_volume` action, the pre-flight check and the host probe, each of
  which reads `checkedPaths` on its own, for a fault that is only in the
  tests' environment. The deployed scheduler reads the right directory
  today.
- Renaming the fixtures so they lack the prefix leaves the sweep reading
  the shared root, and the next fixture named with the prefix brings the
  fault back.
- A per-file directory from a vitest `setupFiles` entry would give each
  test file its own, but it needs the suite's projects and their test to
  change (spec 278), and it buys nothing here: nothing is put into the
  run's directory, so there is nothing for one file's tick to take from
  another.

## 2. Out of scope

- Any change under tools/scheduler/src/. The sweep, its ages and interval,
  the stale-leftover rule, the `sweep_volume` action and `checkedPaths` are
  as spec 064 and spec 059 leave them. The deployed scheduler's temp
  directory is unchanged.
- Where tests make their fixtures. They stay directly in the run's root, so
  the root's `mtime` moves as spec 064 section 3 and spec 278 AC-10 rely on,
  and the host's own sweep reads a running suite as it does today.
- The setup's pruning of day-old roots, the root's name and place, and the
  vitest projects, groups and `globalSetup` list of spec 278.
- The fake clocks of the e2e worlds. They are right for what those tests
  check.
- Showing which of the other unexplained scheduler flakes (issue #545's
  list) had this cause. A flake that remains after this is built is filed
  on its own.
- The suite's use of the host while the scheduler runs (#359, #360).

## 3. Acceptance criteria

- AC-1. **The setup gives the run a harness temp directory** (amending
  spec 278 AC-10, whose text says the setup's file is unchanged). Given the
  default export of `tools/scheduler/test/helpers/test-tmpdir.ts`, when it
  runs, then after making the root it makes the directory `harness-tmp`
  directly in the root and sets `process.env.CLAUDE_CODE_TMPDIR` to that
  directory's path, whether the variable was unset, empty or held another
  path. The file exports the name as a constant, `HARNESS_TMP`, which does
  not start with `PREFIX`. When the returned teardown runs, then
  `CLAUDE_CODE_TMPDIR` is as it was before the setup (deleted when it was
  unset), `TMPDIR` is restored and the root is removed, as today. The
  pruning of day-old roots, the root's name and its parent are unchanged.
  The file's doc comment says what the directory is for: the checked temp
  directory of every scheduler a test builds, so a tick's sweep never reads
  the root that holds the fixtures; and that a test which wants the sweep to
  find something makes a directory of its own (AC-4).

- AC-2. **The setup's test checks it.** Given
  `tools/scheduler/test/test-tmpdir.test.ts`, then:
  - its test of this run's root ("this run's temp files live under the
    run's own root") also checks, with the worker's environment as the run
    left it, that `process.env.CLAUDE_CODE_TMPDIR` equals
    `join(tmpdir(), HARNESS_TMP)`, that it is an existing directory, and
    that `checkedPaths` for any state paths has it as its first entry;
  - its test of setup and teardown ("a run's temp files, repo pairs
    included, are gone after its teardown and TMPDIR is restored") also
    checks that after `setup()` the variable is `join(root, HARNESS_TMP)`
    and that directory exists, and that after teardown the variable is what
    it was before the call. It runs the pair twice: once with the variable
    set to a path of the test's own before `setup()`, once with it deleted,
    and after teardown expects that path and `undefined` respectively;
  - the file restores the worker's `CLAUDE_CODE_TMPDIR` after each test, as
    it restores `TMPDIR`, so a failing assertion leaves the next test the
    run's value.
  The file's test of pruning is unchanged.

- AC-3. **A tick under a clock ahead leaves a fresh fixture alone.** Given
  the describe "Scheduler.tick: the disk sweep step (spec 064)" of
  `tools/scheduler/test/loop-6.test.ts`, then it has a second test, "does
  not sweep the root that holds the run's fixtures (spec 292)": the test
  sets no `CLAUDE_CODE_TMPDIR`; it makes a directory with
  `mkdtempSync(join(tmpdir(), "panelator-test-"))`, builds the scheduler
  with the file's `setup`, sets the directory's `mtime` to 3 hours before
  `deps.now()` and ticks. Then the tick reports no errors, the directory
  still exists, the service log holds no `disk-sweep` record, and the first
  volume of the report at `paths.diskSweep` has
  `process.env.CLAUDE_CODE_TMPDIR` as its path and `removed` 0. The test
  fails on `main` with AC-1 not built: the directory is removed. The
  describe's existing test ("sweeps a stale test root in the tick and
  writes its report") is unchanged and passes, which shows that a test's
  own `CLAUDE_CODE_TMPDIR` still wins.

- AC-4. **Tests that plant leftovers keep a directory of their own.** Given
  a test that needs the sweep, the `sweep_volume` action or the holders
  walk to find an entry in the temp directory, then it makes a directory of
  its own, sets `CLAUDE_CODE_TMPDIR` to it for the test and afterwards
  restores the value it found. No test creates an entry in the run's
  `harness-tmp` directory. The tests that do this today
  (`tools/scheduler/test/sweep.test.ts`,
  `tools/scheduler/test/e2e-sweep.test.ts` and the existing sweep test of
  `tools/scheduler/test/loop-6.test.ts`) already follow the rule and each
  restores the value it read, which is now the run's; none is changed.
  `tools/scheduler/test/host-space.test.ts` deletes the variable inside two
  tests to check the fallback to `os.tmpdir()` and restores it after each;
  it is unchanged and passes. `tools/scheduler/test/e2e-10.test.ts` reads
  the temp directory as `process.env.CLAUDE_CODE_TMPDIR || tmpdir()` for its
  full-volume world; it is unchanged and passes, and its 30-hour world now
  sweeps the empty `harness-tmp`.

- AC-5. **Nothing outside the test setup changes.** Given the implementation
  PR, then it changes no file under tools/scheduler/src/, no vitest
  configuration and no project list. Given the deployed scheduler, then its
  temp directory is `CLAUDE_CODE_TMPDIR` from its own environment or the
  system temp directory, as before, and its sweep judges a test run's root
  by the root's `mtime`, which fixtures made directly in the root still
  move.

## 4. Interfaces and files

The implementation changes these files and no other. In this section only a
path the implementation may change is in backticks.

- `tools/scheduler/test/helpers/test-tmpdir.ts` (sensitive path): the
  harness temp directory, the exported constant and the doc comment, AC-1.
- `tools/scheduler/test/test-tmpdir.test.ts` (sensitive path): AC-2.
- `tools/scheduler/test/loop-6.test.ts` (sensitive path): the new test of
  AC-3.
- `tools/scheduler/test/` (sensitive path): only for a test file that CI's
  whole suite shows to have relied on the checked temp directory being the
  run's root. The searches below found none; such a file is changed to
  follow AC-4 and the implementation PR names it and says why.
- `dev-logs/`: the implementation's log.

Not changed: every file under tools/scheduler/src/, the root vitest
configuration, the suite's project list in the scheduler's test helpers
(suite-projects.ts) and its test, and tools/test-affected/. The mark on
spec 278 AC-10 is written by this spec's PR, not by the implementation.

**The tests that pin what this spec changes.** Searched on 2026-12-18: "spec
278" in every test file of the repository, then AC-10 in the files that hit;
the helper's file name under tools/, web/ and agents/; the variable's name
and every use of the system temp directory that is not a fixture's parent
under tools/ and web/; and every construction of the scheduler in the tests.

- The setup's own test (listed above) holds the only assertions on the
  setup's behaviour; it gains AC-2's. No existing assertion in it becomes
  false.
- Hits that need no change: the two tests of tools/test-affected/ that name
  spec 278 (its AC-5, AC-6 and AC-9, not AC-10); the suite-projects test,
  which asserts only the setup's path in the global setup list; the sweep
  unit test, which imports the prefix constant and sets its own temp
  directory; the sweep e2e test and the existing loop sweep test, which set
  their own; the host-space test, which deletes the variable before it
  compares with the system temp directory; the tenth e2e file, which reads
  the variable first; and the harness-probe, process, jsonl, aws and
  credentials tests, which use the system temp directory for their own
  files and not as a checked path.
- No test asserts that a tick's sweep, a pre-flight check or a host probe
  reads the run's root as the temp directory.

## 5. Verification

- `pnpm test` passes (`pnpm test:affected` picks what to run for this diff,
  as AGENTS.md says), and `pnpm -F @panelator/scheduler typecheck` is clean.
  The change reaches every test file through the environment, which the
  affected-test selection cannot see, so the evidence that no other file
  relied on the old temp directory is CI's required `test` check on the
  implementation PR, which runs the whole suite. The PR is not merged
  around a failure there; a file it shows to have relied on the root is
  changed under AC-4.
- AC-3's test is shown to fail for the right reason: the implementation PR
  quotes its output with AC-1's assignment of `CLAUDE_CODE_TMPDIR` taken
  out of the setup (the directory is removed and the report's first volume
  is the run's root), and its passing output with the assignment in.
- AC-2's tests pass, and the PR quotes the run's `CLAUDE_CODE_TMPDIR` as
  one of them sees it: `<root>/harness-tmp` with the root a direct entry of
  the temp directory the run was started with.
- The tenth e2e file is run once on its own
  (`pnpm exec vitest run tools/scheduler/test/e2e-10.test.ts`) and passes;
  the action log of its 30-hour world, when it holds a `sweep_volume` row
  at all, names no path that is the run's root.
- No hardware check is asked for: the change is to the test suite's
  environment only.

## 6. Open decisions

None.
