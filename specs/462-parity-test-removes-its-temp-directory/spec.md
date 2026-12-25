# 462. The web parity browser test removes its `panelator-parity-<random>` temp directory when it ends

Status: written 2026-12-25 for issue #1289. A spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
It marks two units of two landed specs, both built (their issues #441 and
#545 are closed), so the marks are plain: AC-21 of
[230-layout-editor](../230-layout-editor/spec.md) (by AC-1; the test that
criterion describes gains the removal) and AC-10 of
[278-web-checks-run-in-their-own-group](../278-web-checks-run-in-their-own-group/spec.md)
(by AC-1; the run's root no longer holds the parity test's directory at
teardown, unless the run was killed). Not a correction of a landed spec
(spec 200): no landed criterion asks that the test remove its directory, so
the fix adds behaviour that no landed criterion describes.
Class: bug. Domain: web-ui (the work lies in `web/`; no screen changes, section 6).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (a stage's own test run is its evidence, so stages run the web
package's checks by themselves on the delivery host) and section 10 ("Small
work skips layers": a bug spec hangs directly off a top design); `AGENTS.md`,
section "Build output and temporary files" (what is created outside the
worktree is removed before the session ends, also when the work failed;
[409-stage-build-output-stays-in-worktree](../409-stage-build-output-stays-in-worktree/spec.md));
[230-layout-editor](../230-layout-editor/spec.md) AC-21 (the parity test and
its temporary directory);
[278-web-checks-run-in-their-own-group](../278-web-checks-run-in-their-own-group/spec.md)
AC-10 (the one temp root of a run of the root configuration, which teardown
removes with what the parity test left in it).

## 1. Goal

`web/e2e/parity.spec.ts` makes a directory `panelator-parity-<random>`
directly in the temp directory (`mkdtempSync(join(tmpdir(), "panelator-parity-"))`,
line 68 on `main`), writes `scene.json` into it, has the Rust test host
write its `out/` there, and never removes it. The file imports no `rmSync`,
and nothing else under `web/e2e/` removes anything.

Under the root vitest configuration the directory does no harm: the global
setup (tools/scheduler/test/helpers/test-tmpdir.ts) points `TMPDIR` at the
run's own root, and teardown removes that root with everything in it
(spec 278 AC-10). But the package's `e2e` script is also run by itself
(`pnpm -F @panelator/web e2e`), by stages and by people working on `web/`.
Such a run has the system temp directory as its `TMPDIR` and leaves one
directory there each time. Nothing removes it afterwards: of the temp
directory's entries the scheduler's sweep takes only those whose names start
with `panelator-test-` and the Cargo output directories of spec 409
(tools/scheduler/src/service/sweep.ts), and on the scheduler's host the temp
directory is memory (`AGENTS.md`).

After this spec the test removes its own directory when it ends, whether it
passed, failed or timed out, and the whole `pnpm test` has a check that
fails when the `e2e` script leaves such a directory behind.

Why the test removes the directory itself, and the other ways are not taken:

- Naming the directory `panelator-test-…` so that the sweep takes it would
  leave it on a host with no scheduler, and for up to two hours on the
  scheduler's host; the sweep would also then take a directory that is no
  run's root.
- Writing the scene and the output under the worktree (Playwright's output
  directory) would change where spec 230 AC-21 puts them and leave them in
  the worktree instead; the issue asks for the removal, and no criterion
  asks for another place.
- A removal in a `finally` of the test body alone is not enough. When a
  Playwright test exceeds its timeout the runner stops waiting for the body
  and goes on to the `afterEach` hooks and the fixtures' teardown, which get
  a time slot of their own; a body left waiting on the page may never reach
  its `finally` before the worker exits. So the removal belongs in a
  teardown that the runner itself starts.

## 2. Out of scope

- A run that is killed before the test ends (a signal to the Playwright
  process, or the 580 second limit of `web/checks.test.ts` ending the script).
  No code of the test runs then. Under the root configuration the run's
  root still holds the directory and teardown, or the next run's removal of
  day-old roots, takes it; a killed run of the script by itself leaves one
  directory, which this spec accepts. The test removes no directory of an
  earlier run.
- Where the directory is made and what it is called: it stays a
  `panelator-parity-<random>` directory directly in `tmpdir()`.
- Everything else the parity test does (the fixture, the scene, the
  `cargo run` command, the assertions, the console lines, the timeout, the
  skip outside the project `desktop`).
- The other files under `web/e2e/`, which make no temp directory, and what
  Playwright, Vite or Cargo write and remove themselves.
- Temp directories that tests under `tools/` make (they run only under the
  root configuration, whose teardown removes the run's root), the global
  setup, the sweep and its list of names.
- `web/README.md`, the `e2e` script of `web/package.json` and
  `web/playwright.config.ts`.

## 3. Acceptance criteria

- AC-1. **The parity test removes its directory, whatever its outcome.**
  Given a Playwright run that includes `web/e2e/parity.spec.ts` (the
  package's `e2e` script by itself, or the same script started by
  `web/checks.test.ts`), when the test in the project `desktop` has made
  its `panelator-parity-<random>` directory and then ends in any of these
  ways: it passes; an assertion fails; the `cargo run` command exits with a
  non-zero status or anything else in the body throws; the test exceeds its
  timeout; then the directory is gone, with `scene.json`, `out/` and
  everything else in it, before the Playwright process exits. The removal is
  recursive and is made in a teardown that Playwright runs after every one
  of these outcomes: an `afterEach` hook of the file, or the teardown of a
  fixture that makes the directory. A `finally` in the test body alone does
  not meet this criterion (section 1). A removal that fails for a reason
  other than the directory being absent is not caught: it fails the test,
  since the directory is then still there. Given the projects `mobile` and
  `tablet`, where the test skips before it makes a directory, then the
  teardown removes whatever it made, or nothing, and does not fail. Given
  the test's failure output, then it is as on `main`: the scene is rebuilt
  from the fixture on every run and the test host's output is in the thrown
  error, so nothing needed to read a failure is in the removed directory.
  Everything section 2 lists is unchanged, and the test still does all that
  spec 230 AC-21 asks.

- AC-2. **The whole suite fails when the `e2e` script leaves a parity
  directory.** Given `web/checks.test.ts` in a run of the root configuration
  (where `tmpdir()` of the test's process and of the script it starts is the
  run's own root, spec 278 AC-10), when its test `e2e` runs, then the test
  reads the names in `tmpdir()` that start with `panelator-parity-` before
  it starts the script, and after the script has exited with status 0 it
  asserts that `tmpdir()` holds no name starting with `panelator-parity-`
  that was absent before. The assertion's message names the entries left.
  The existing assertion on the script's exit status comes first and is
  unchanged, so a failed script is still reported with the end of its
  output. The test's title stays `e2e`, and the file's other tests (the
  other nine scripts and the dependency rule) assert what they assert on
  `main`; the comparison may be made for every script of the list or for
  `e2e` alone. With this assertion and the `web/e2e/parity.spec.ts` of
  `main`, the test `e2e` fails, naming one entry: the test of the project
  `desktop` leaves its directory in the root. With AC-1 built it passes.

- AC-3. **Nothing else changes.** Given the implementation pull request,
  then the files it changes are `web/e2e/parity.spec.ts` and
  `web/checks.test.ts` and no other.

## 4. Interfaces and files

The implementation PR edits:

- `web/e2e/parity.spec.ts`: the removal of the test's directory in a
  teardown that Playwright runs after every outcome, and the import it
  needs (AC-1).
- `web/checks.test.ts`: the assertion of the test named e2e that the script
  left no new directory with the parity prefix in the temp directory (AC-2).

Neither file is a sensitive path, and the implementation changes no
sensitive path. The global setup of the root configuration
(tools/scheduler/test/helpers/test-tmpdir.ts) and the sweep
(tools/scheduler/src/service/sweep.ts) are read for this spec and stay
unchanged.

The tests that pin the change, searched for in every test file and test
directory of the repository: the two files above are the only test files
that name the parity test's directory or run the parity test. No other test
names the parity spec file or its directory prefix. Of the tests that name
spec 230 AC-21, the fixture test under web/src/features/config-form/model/
checks the fixture only and needs no change. No test names spec 278 AC-10
by its number, and the test of the global setup
(tools/scheduler/test/test-tmpdir.test.ts) asserts nothing about what the
parity test leaves in the root, so it needs no change.

This spec's own PR adds this file, the bullet in the parent's Children
section and the marks on spec 230 AC-21 and spec 278 AC-10.

## 5. Verification

- AC-2 is its own test: the test `e2e` of `web/checks.test.ts`, which
  `pnpm test` runs in the project `web`, which `pnpm test:affected` selects
  for a diff under `web/`, and which CI's required `test` check carries on
  the implementation pull request. It passes only when the `e2e` script,
  the parity test included, exited with status 0 and left no new
  `panelator-parity-` entry in the run's root, so it holds the passing
  outcome of AC-1.
- The review checks the rest of AC-1 by reading `web/e2e/parity.spec.ts` at
  the pull request's head: the removal is recursive, sits in an `afterEach`
  hook of the file or in the teardown of a fixture that makes the directory,
  is not only a `finally` of the test body, catches no error of the removal
  other than an absent directory, and does nothing harmful when no directory
  was made; and, in the diff, that the body's scene, command, assertions,
  console lines, timeout and skip are as before. The outcomes other than a
  pass (a failed assertion, a failed command, a timeout) are judged this
  way, by where the removal sits: no test of the suite makes the parity test
  fail.
- The review checks AC-2's wording by reading `web/checks.test.ts`: the
  names are read before the script starts, the comparison is on the prefix
  `panelator-parity-` in `tmpdir()`, the exit-status assertion comes first
  and is unchanged, and the title `e2e` is unchanged.
- The review checks AC-3 on the list of changed files it is handed.
- For the implement stage, reported in the pull request's description and
  read by the review as a claim (no criterion rests on it alone):
  1. Before changing `web/e2e/parity.spec.ts`, with AC-2's assertion
     written: `pnpm exec vitest run --project web web/checks.test.ts -t e2e`
     from the repository root. Expected: the test `e2e` fails on the new
     assertion, whose message names one `panelator-parity-` entry.
  2. After the change, the script by itself with a temp directory of its
     own: `d=$(mktemp -d) && TMPDIR="$d" pnpm -F @panelator/web e2e; ls "$d"`
     and then `rm -rf "$d"`. Expected: the script exits 0 and the listing
     holds no name that starts with `panelator-parity-` (it may hold other
     names, which this spec does not concern).
  3. `pnpm test:affected`, as `AGENTS.md` asks, with its output.

  Steps 1 and 2 give the result for a host on which the `e2e` script passes,
  as it does on the pipeline host since the builds recorded in
  [461-rustc-crash-on-the-pipeline-host](../461-rustc-crash-on-the-pipeline-host/spec.md).
  Where the script fails for a reason outside this diff (the test host not
  building, for example), step 1's test fails on the exit status before it
  reaches the new assertion, and the stage reports that with the output.
  Step 2's listing still holds no `panelator-parity-` name then, because a
  failed command is one of AC-1's outcomes, and CI's `test` check carries
  AC-2.

## 6. UI design

Screens: none

The change is to a browser test's cleanup and to the checks file that runs
the package's scripts. No page, state or viewport of the web app changes,
and nothing a person sees is drawn differently: everything is as it was.

## 7. Open decisions

None.
