# 468. A failed console script's message names the failed tests first, and the console's rendered tests write no jsdom noise

Status: written 2026-12-25 for issue #1839. A spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
It marks two units of one landed spec, which is built (its issue #101 is
closed), so the marks are plain: section 5 of
[051-console](../051-console/spec.md) (by AC-2, the failure message, and by
AC-5, the check for jsdom's lines) and section 6 of the same spec (by AC-2).
Not a correction of a landed spec (spec 200): spec 051 asks that a failed
script fail "with the end of the script's output", and this spec changes
what the message holds and adds a check no landed criterion describes.
Class: bug. Domain: backend (the work lies in `tools/scheduler/test/` and in
the console's test support under `console/test/`; nothing under `web/`,
`widgets/` or `sdk/` changes, and no screen of the console changes).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (a failed check goes back to a stage with the history of what
failed, which has to say what failed), section 9 (the console) and section
10 ("Small work skips layers": a bug spec hangs directly off a top design);
[051-console](../051-console/spec.md) sections 5 and 6 (the three tests that
run the console package's scripts and fail with the end of their output).

## 1. Goal

`tools/scheduler/test/console-package.test.ts` runs the console package's
`test`, `typecheck` and `lint` scripts, and is how `pnpm test` and CI's
`test` check reach the console's own suite. When the console's suite fails,
the message of the failed test is all a later stage learns about it. Two
things change:

1. The message of a failed script starts with how the script ended and with
   the name and first error line of each failed test (up to ten), and then
   shows the end of standard error and the end of standard output, each
   under its own heading. On `main` it is the last 6000 characters of
   standard output, a newline and standard error joined.
2. The console's rendered tests stop writing jsdom's line
   `Not implemented: Window's scrollTo() method`, and the test of the `test`
   script fails when a passing suite writes such a line again.

The scripts, their order, their limits and the environment they run in stay
as they are.

### What was checked

On `main` at 1e9e484f, in this run:

- `tools/scheduler/test/console-package.test.ts` line 13 joins the output as
  standard output, a newline, standard error; line 22 fails with its last
  6000 characters.
- A passing run of the console's `test` script (274 tests in 5 files) wrote
  12,026 bytes to standard output and 31,977 bytes to standard error. 153
  lines of standard error were
  `Not implemented: Window's scrollTo() method`, each under a heading line
  of Vitest's that names the test. All of them come from
  `console/test/screens.test.tsx`, the one file that runs under jsdom: the
  router (`@tanstack/react-router`) calls `window.scrollTo` on a navigation,
  and jsdom 27.4.0 does not implement it. The console's own sources never
  call it.
- With one line added to `console/test/harness.tsx` that replaces
  `window.scrollTo` with a function that does nothing, the 128 tests of
  `console/test/screens.test.tsx` passed and wrote nothing to standard
  error. The web app's test setup has the same line
  (web/src/app/test-setup.ts line 10).
- With a test made to fail, Vitest 3.2.7 wrote to **standard error** the
  block that starts `Failed Tests <n>`: for each failed test a line
  ` FAIL  <file> > <suite> > <test>`, then the error's first line
  (`AssertionError: expected 1 to be 2 // Object.is equality`), the diff and
  the code frame. To **standard output** it wrote the list of files with
  their slow and failed tests and, last, the counts. So on `main` the
  message of a failed run is the end of standard error: jsdom's blocks,
  then `Failed Tests <n>` and the block below it.
- What a stage's history keeps of a failed check, in the scheduler:
  `cleanJobLog` (tools/scheduler/src/github/job-log.ts) removes escape
  sequences and blank lines from the job's log and keeps the last 200 lines
  before the last `##[error]` line; `checkFailureEntry`
  (tools/scheduler/src/chain/machine.ts) keeps that excerpt from its first
  line that matches `FAILURE_MARKER` on, and cuts the entry to
  `HISTORY_ENTRY_MAX`, 4000 characters, from the front. The first marker is
  the outer run's line ` FAIL  tools/scheduler/test/console-package.test.ts > ...`,
  so the history holds about the first 3700 characters of the message. On
  `main` those are jsdom's blocks, about thirty of them, as the plan stage of
  issue #1199 reported.

So the order inside the message decides what a retried stage reads: what
names the failure has to come first, and the whole message has to stay well
under 200 lines, so that the kept part of the log holds its start.

## 2. Out of scope

- The scheduler's own cut of a check's log: `cleanJobLog`,
  `checkFailureEntry`, `FAILURE_MARKER` and `HISTORY_ENTRY_MAX` are read by
  a test of this spec (AC-4) and are not changed.
- web/checks.test.ts, which has the same two lines for the web package's
  scripts. Issue #1320 covers it, and its spec
  (specs/467-web-check-limit-stops-its-processes/spec.md, an open pull
  request while this is written) gives that file a message and a helper of
  its own. This spec neither uses nor waits for that helper: it is a module
  of the web package, and its message puts the end of standard output
  first, which for Vitest is the list of passed files and not the failed
  tests.
- What happens to the processes of a console script that reaches its limit
  of 280 s. On `main` the limit ends one shell, as the web checks' did; the
  run of spec 467 recorded the console file as a finding. This spec changes
  what the message says about such an end (AC-2 part 1) and nothing about
  the processes.
- Other lines the console's suite writes to standard error (two lines
  `context canceled` in the run above), Vitest's reporter and configuration
  for the console (console/vitest.config.ts), and the console's screens,
  API and sources under console/src/ and console/api/.
- The `typecheck` and `lint` scripts' own output. Their failed tests get the
  same message (AC-2), which for them has no part 2.

## 3. Acceptance criteria

- AC-1. **What the three tests run is unchanged.** Given
  `tools/scheduler/test/console-package.test.ts` after the change, then it
  has the same three tests under the same names in the same order (`test`,
  `typecheck`, `lint`), each with a limit of 300 s, each running
  `pnpm -F @panelator/console <script>` from the repository root with
  `exec`, a time limit of 280 s and a size limit of 32 MiB, in the
  environment of the test run less the variables whose names start with
  `VITEST` and less `NODE_ENV`, as on `main`. A script that exits 0 passes
  its test, but for AC-5.

- AC-2. **The message of a failed script.** Given a script the helper ran
  that did not end with exit status 0, then its test fails with a message
  built from the command, the error `exec` reported and the two streams,
  as follows *(agent's call)*.

  Each stream is first made into its **lines**: escape sequences (the
  escape character, `[`, parameters and a final letter, which Vitest writes
  for colour) are removed, the text is split at newlines, a carriage return
  at the end of a line is removed, and lines that are empty or hold only
  white space are left out. Counts below count these lines. A line "cut to
  160" is its first 160 characters.

  The message is these parts in this order, each line of each part on a
  line of its own:

  1. **How it ended.** One line: the command (`pnpm -F @panelator/console test`),
     a colon, a space and one of:
     - `exit status <n>`, when the error's `code` is a number;
     - `stopped by the helper with <signal> (its limits are 280 s and 32 MiB for each stream)`,
       when the error has a `signal` and its `killed` is true, which is what
       `exec` reports when it ends the shell at either limit;
     - `ended by <signal>`, when the error has a `signal` and `killed` is not
       true;
     - otherwise the first line of the error's message, cut to 200.
  2. **The failed tests.** A failed line is a line that, after its leading
     white space, starts with `FAIL` followed by white space. The failed
     lines are those of standard error in their order, then those of
     standard output in theirs; `<k>` is their number. With `<k>` 0 this
     part is absent. Otherwise: a heading, `--- failed: <k> ---` for at most
     ten and `--- failed: first 10 of <k> ---` for more; then, for each of
     the first ten, the failed line without its leading and trailing white
     space, cut to 160; and, when the next line of the same stream exists
     and is not a failed line, that line without its leading and trailing
     white space, cut to 160, after two spaces. (Vitest writes one failed
     line for each failed test, or several in a row for tests that failed
     with the same error, and the error's first line below them.)
  3. **Standard error.** A heading and, below it, the last 25 lines of
     standard error, each cut to 160 with its leading white space kept. The
     heading is `--- stderr, last 25 of <n> lines ---`; for a stream of at
     most 25 lines, which is then shown whole, `--- stderr, <n> lines ---`;
     for a stream with no line, `--- stderr, empty ---` and nothing below
     it.
  4. **Standard output.** The same with `stdout` in the heading and the
     last 15 lines.

  So the message has at most 64 lines (1, 21, 26 and 16), and parts 1 and 2
  have at most 22 lines and about 3300 characters. The numbers are chosen
  so that parts 1 and 2 fit, after the outer run's own `FAIL` or `×` line,
  in what `checkFailureEntry` keeps, and so that the message twice, which
  is how a failed run's log holds it (Vitest's default reporter writes a
  failed test's error message under its `×` line when the file ends, and
  again in its `Failed Tests` block), with the lines the outer run writes
  around the two copies (about 20 after the second) stays inside the 200
  lines `cleanJobLog` keeps (2 × 64 + about 20 is under 150), so that the
  window begins before the first copy and the first marker in it is not
  inside a copy. Standard error comes before standard output because Vitest writes
  a failed test's error, diff and code frame there, and because `pnpm`
  writes there why a script failed; for `typecheck` the compiler's errors
  are on standard output and follow it.

- AC-3. **The message is a function with tests of its own.** Given the tree
  after the change, then `tools/scheduler/test/helpers/script-failure.ts`
  exports the function that builds the message of AC-2 from a command, the
  error `exec` reported (or the fields of it that AC-2 names) and the two
  streams, with no process started and no file read, and
  `tools/scheduler/test/console-package.test.ts` uses it for the message of
  its failing assertion. `tools/scheduler/test/script-failure.test.ts`
  holds its tests, which run in well under a second and start no script:

  1. **Failed tests lead, noise does not matter.** Standard error is 150
     blocks of two lines (a heading line of Vitest's naming a test, then
     `Not implemented: Window's scrollTo() method`), each followed by an
     empty line and each line wrapped in the escape sequences Vitest writes;
     then a line `Failed Tests 3` between rules; then, for each of three
     tests, a failed line with a name of its own, an error line with a text
     of its own, and 30 further lines. Standard output is 300 lines ending
     in the counts. The error has `code` 1. The test asserts: the first
     line is `pnpm -F @panelator/console test: exit status 1`; the second
     is `--- failed: 3 ---`; lines 3 to 8 are the three failed lines, each
     followed by its error line after two spaces, in order; line 9 is
     `--- stderr, last 25 of <n> lines ---` with the fixture's count of
     non-empty lines; the message holds no escape character; and it has at
     most 64 lines.
  2. **More than ten.** With twelve such failed tests the heading is
     `--- failed: first 10 of 12 ---`, the 20 lines below it are the first
     ten pairs, and the next line is the heading of standard error.
  3. **Tests that share an error.** With two failed lines in a row and one
     error line below them, part 2 holds the first failed line, the second
     failed line and then the error line after two spaces: three lines
     under a heading with `<k>` 2.
  4. **No failed line.** With a standard output of three lines that each
     hold `error TS2322` and a standard error of two lines, the message has
     no line that starts with `--- failed`; its second line is
     `--- stderr, 2 lines ---`, followed by the two lines, then
     `--- stdout, 3 lines ---` and the three lines.
  5. **The tails and the cuts.** With 100 numbered lines in each stream,
     one of them 300 characters long and among the last 15, the heading of
     standard error is `--- stderr, last 25 of 100 lines ---` and its part
     holds lines 76 to 100 and not line 75; the heading of standard output
     is `--- stdout, last 15 of 100 lines ---` and its part holds lines 86
     to 100 and not line 85; the long line appears with 160 characters; an
     empty stream gives `--- stdout, empty ---` with the next line, if any,
     not belonging to it.
  6. **The endings.** `code` 3 gives a first line that ends
     `exit status 3`. A `signal` of `SIGTERM` with `killed` true gives one
     that holds `stopped by the helper with SIGTERM` and both limits. A
     `signal` of `SIGKILL` without `killed` gives one that ends
     `ended by SIGKILL`. A `code` that is a string and no `signal` gives the
     first line of the error's message.

- AC-4. **The names reach a stage's history.** Given the functions
  `cleanJobLog` and `checkFailureEntry` as they are on `main`, then a test
  in `tools/scheduler/test/script-failure.test.ts` shows that the message
  of the largest case survives both cuts. It builds the message of ten
  failed tests whose failed lines and error lines are each longer than 160
  characters and each differ within their first 100 characters, with 150
  blocks of jsdom's line before them in standard error, 30 further lines
  after each error line and a standard output of 300 lines. It builds a
  job log the way a failed run of the suite writes one: 300 lines that
  match no failure marker; the line
  ` × tools/scheduler/test/console-package.test.ts > the console package (spec 051) > passes its test script`;
  a line that is `   → ` and the message (the reporter's copy under the
  `×` line); two lines that match no failure marker; the line
  ` FAIL  tools/scheduler/test/console-package.test.ts > the console package (spec 051) > passes its test script`;
  a line that is `AssertionError: `, the message and `: expected 1 to be 0`
  (the second copy); twelve further lines that match no failure marker; and
  `##[error]Process completed with exit code 1.`. It passes that log
  through `cleanJobLog` with 200 lines, puts a check's name and a newline
  before the result and passes it to `checkFailureEntry`. It asserts that
  the entry is at most `HISTORY_ENTRY_MAX` characters long and holds the
  first line of the message, the heading `--- failed: 10 ---`, and the
  first 160 characters of every one of the ten failed lines and of the ten
  error lines. The test imports the two functions and the constant from
  the scheduler's sources and changes none of them.

- AC-5. **jsdom's line is gone, and stays gone.** Given the console's test
  harness after the change, then `console/test/harness.tsx` replaces
  `window.scrollTo` with a function that does nothing, before the app is
  rendered, so that every test that mounts the app through the harness has
  it *(agent's call: the harness, not a setup file, because
  `console/test/screens.test.tsx` is the one file that runs under jsdom
  and it mounts only through the harness, and so console/vitest.config.ts
  needs no change)*. No test of the console asserts a scroll position, and
  none is changed or removed.

  Given the console's `test` script exits 0, then its test in
  `tools/scheduler/test/console-package.test.ts` also asserts that no line
  of the script's standard error holds `Not implemented:`. When one does,
  the test fails with a message that gives the number of such lines, the
  first of them with the line before it (Vitest's heading, which names the
  test file and the test), and one sentence saying that jsdom lacks the
  browser function the line names and that the console's test harness has
  to replace it. This check is made for the `test` script only.

- AC-6. **The file's comment.** Given
  `tools/scheduler/test/console-package.test.ts`, then the comment at its
  top says that a failed script's message gives how it ended, the failed
  tests and the end of each stream, and that the `test` script may write no
  jsdom `Not implemented:` line, naming this spec beside spec 051.

## 4. Interfaces and files

The implementation changes or adds these four files and no other:

- `tools/scheduler/test/console-package.test.ts`: the helper keeps the two
  streams apart and the error it was given, the failing assertion's message
  comes from the new function, the check of AC-5, and the comment (AC-1,
  AC-2, AC-5, AC-6).
- `tools/scheduler/test/helpers/script-failure.ts`, new: the function that
  builds the message (AC-2, AC-3).
- `tools/scheduler/test/script-failure.test.ts`, new: the tests of AC-3 and
  AC-4.
- `console/test/harness.tsx`: the replacement of the scroll function
  (AC-5).

The first three lie under tools/scheduler/, which is a sensitive path; the
fourth is not sensitive. The scheduler's sources that AC-4 reads
(tools/scheduler/src/github/job-log.ts and
tools/scheduler/src/chain/machine.ts) are not changed, and neither are
console/vitest.config.ts, the root vitest.config.ts, the suite's projects
(tools/scheduler/test/helpers/suite-projects.ts), web/checks.test.ts and the
console's test files other than the harness. The new test file is found by
the pattern the suite's projects already have for test files under tools/,
so no list of files gains an entry.

The spec PR writes the three marks on spec 051 (two under the heading of
its section 5, one under the heading of its section 6) and the bullet in
the parent design's section "Children"; the implementation changes neither
file.

Tests that pin what changes: the searches found no other test to change. No
test file other than the changed one names the console bridge or holds its
message; no test names sections 5 or 6 of spec 051 for the message; and
the tests of the scheduler's two cuts (tools/scheduler/test/chain.test.ts
and tools/scheduler/test/job-log.test.ts) assert those functions, which
stay as they are. console/test/screens.test.tsx imports the harness and
needs no change.

## 5. Verification

- **Tests that the whole suite runs.** The tests of AC-3 and AC-4 are in the
  new test file, and the three tests of the console bridge, with the check
  of AC-5, are in the changed one. Both are under tools/ and neither is one
  of the e2e chain files, so the whole suite runs them in its project
  `tests` and CI runs them in the part `rest`; CI's required `test` check
  carries them. They hold AC-2 (tests 1 to 6 of AC-3), AC-4 (its one test)
  and the second half of AC-5: with the check in place, the test of the
  `test` script passes only when the console's suite passes and writes no
  such line, so a green `test` check on the pull request shows the harness
  change works.
- **The review, by reading the head and the diff.** AC-1: the three tests,
  the command, the environment filter and the three limits are as on
  `main`. AC-2: the function's parts, their order, the numbers 10, 25, 15,
  160 and 200, and the headings, read against the criterion. AC-3: the
  function starts no process and reads no file, and the bridge's failing
  assertion uses it. AC-4: the test imports the scheduler's two functions
  and the constant and the diff changes neither source file. AC-5: the
  harness replaces the function before rendering; the check is made only
  for `test` and only after the exit status was asserted. AC-6: the
  comment. From the list of changed files it is handed: the pull request
  changes only the four paths of section 4.
- **The implement stage.** It runs `pnpm test:affected` as `AGENTS.md`
  says. The diff holds a path under console/, which is outside tools/,
  agents/ and web/, so the command chooses the whole suite, and the stage
  gives it a command limit as `AGENTS.md` says. Before it changes the
  harness, the stage may run the changed bridge file once and report the
  number of lines the check of AC-5 counts (153 on `main` at 1e9e484f in
  the spec's run; the number follows the tests that navigate, so the stage
  reports what it sees). No criterion rests on that report: the review
  reads it as a claim, and the green `test` check holds what AC-5 asks.

## 6. Open decisions

None.
