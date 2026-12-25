# 467. A web check that reaches its limit stops every process it started, and a failing check's message shows the end of each stream

Status: written 2026-12-25 for issue #1320. A spec derived from its parent
design needs no maintainer approval (delivery-system design section 11).
It marks two units of two landed specs, both built (their issues #434 and
#435 are closed), so the marks are plain: AC-14 of
[112-web-app-skeleton](../112-web-app-skeleton/spec.md) (by AC-2, the limit,
and by AC-4, the failure message) and AC-17 of
[115-simulator-engine](../115-simulator-engine/spec.md) (by AC-4, the
failure message). Not a correction of a landed spec (spec 200): no landed
criterion asks that a check's processes be stopped at its limit, and AC-4
changes what spec 112 AC-14 asks a failing check to show.
Class: bug. Domain: web-ui (the work lies in `web/`; no screen changes, section 6).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (a stage's own test run is its evidence, and a failed check goes
to the fix stage, which needs to read where it failed) and section 10
("Small work skips layers": a bug spec hangs directly off a top design);
[112-web-app-skeleton](../112-web-app-skeleton/spec.md) AC-14 (the checks
file: one test per script, failing with the end of the script's output);
[115-simulator-engine](../115-simulator-engine/spec.md) AC-17 (the output
of two passing checks is written out);
[278-web-checks-run-in-their-own-group](../278-web-checks-run-in-their-own-group/spec.md)
section 2 and AC-10 (the file's scripts, order and limits, and the run's
temp root, which this spec leaves as they are);
[462-parity-test-removes-its-temp-directory](../462-parity-test-removes-its-temp-directory/spec.md)
AC-2 (the check that a script left no parity directory, unchanged);
[461-rustc-crash-on-the-pipeline-host](../461-rustc-crash-on-the-pipeline-host/spec.md)
(issue #1273, the compiler that does not end, which is why checks reached
their limit).

## 1. Goal

The helper `run` in `web/checks.test.ts` runs each of the web package's ten
scripts. Two things change:

1. When a script reaches its time limit, the helper stops every process the
   script started, and the test ends only when they are gone. On `main` the
   limit ends one shell and leaves the rest running.
2. A failing check's message says how the script ended and shows the end of
   standard output and the end of standard error, each under its own
   heading. On `main` it is the last 6000 characters of both joined, which
   for `e2e` is the preview server's proxy errors and never Playwright's
   summary.

The scripts, their order, their limits and what a passing check prints stay
as they are.

### What was checked

On `main` at 7438c873:

- `web/checks.test.ts` lines 16 to 22 run `pnpm -F <pkg> <script>` with
  `exec` and `timeout: 580_000`. Node's `exec` signals the shell it started
  when the time passes, and nothing below it. The same holds for its
  `maxBuffer` of 32 MiB.
- Line 20 joins the output as standard output, a newline, standard error,
  and line 46 fails with its last 6000 characters.
- For `e2e` the tree is pnpm, the Playwright runner, a worker, and, from
  `web/e2e/parity.spec.ts` lines 83 to 100, a `cargo run --release` started
  with `execFileSync`, with `rustc` below it. The worker's thread is blocked
  in that call.

In the installed Playwright (1.64.1, the catalog's pin), read in the main
checkout's `node_modules`:

- `playwright-core/lib/coreBundle.js` line 10030: every process Playwright
  launches is started with `detached: true` on Linux and macOS, so it leads
  a process group of its own. `playwright/lib/runner/index.js` line 870
  starts the `webServer` command this way, and the browser is started the
  same way. So a signal to the process group of the script does not reach
  the preview server or Chromium. This answers what the issue could not
  check: Playwright's children do leave the group.
- `playwright/lib/common/index.js` lines 1934 to 1937: a worker process
  installs empty handlers for `SIGINT` and `SIGTERM`. A worker blocked in
  `execFileSync` runs no handler at all. So `SIGTERM` does not end the
  worker of the parity test.

So neither a signal to one process group nor `SIGTERM` is enough: the
processes have to be found by descent, and ended with `SIGKILL`.

`tools/scheduler/src/runner/process.ts` starts a stage as the leader of a
process group and signals that group when the stage is stopped. On `main`
the scripts run in the group of the test run, so that signal reaches pnpm,
the Playwright runner, the worker, cargo and rustc. AC-1 keeps this.

## 2. Out of scope

- Why a check reaches its limit: the compiler on the pipeline host (#1273,
  spec 461), and how `web/e2e/parity.spec.ts` runs the test host, its
  540 s limit included.
- The ten scripts, their order, the 580 s limit of a script and the 600 s
  limit of its test, and the test of the dependency rule.
- A script that ends by itself and leaves a process behind, and a test run
  that is itself stopped while a script runs (a stage's deadline, an
  interrupt at the terminal). Neither reaches the limit. AC-1 keeps what
  the scheduler's signal reaches today.
- A process whose parent ended before the limit, so that another process
  adopted it. It is not found by descent. In the trees the ten scripts
  start, every parent waits for its children. Marking the tree with an
  environment variable would find such a process, on Linux only and at the
  cost of changing what the scripts are started with; it is not done.
- The processes the issue names as possibly still running on the host.
  Stopping them is the maintainer's; no pull request does it.
- tools/scheduler/test/console-package.test.ts, which runs the console
  package's scripts with the same `exec` and `timeout`. The issue names the
  web checks; the console file is recorded as a finding of this spec's run.
- The scheduler's own stop of a stage (tools/scheduler/src/runner/process.ts),
  `vitest.config.ts`, the suite's projects, `pnpm test:affected` and CI.

## 3. Acceptance criteria

- AC-1. **What a check runs is unchanged.** Given `web/checks.test.ts` after
  the change, then it has the same ten checks under the same names in the
  same order, each a test with a limit of 600 s that runs
  `pnpm -F <pkg> <script>` from the repository root under a limit of 580 s,
  with the environment of the test run less the variables whose names start
  with `VITEST` and less `NODE_ENV`, and with no variable added. A passing
  check with `show` writes its whole output, standard output, a newline,
  then standard error, as on `main`. The check that a script left no
  `panelator-parity-` directory (spec 462 AC-2) and the test of the
  dependency rule are unchanged. The script is not started as the leader of
  a process group or session of its own (no `detached`), so a signal to the
  process group of the test run reaches the processes it reaches on `main`.
  The helper's promise resolves, as on `main`, when the script has ended
  and both of its streams are closed.

- AC-2. **At the limit, every process the script started is stopped.** Given
  a command the helper started that is still running when its limit passes,
  when the helper's promise resolves, then no process the command started
  is running: not a descendant that leads a process group of its own, not
  one that ignores `SIGTERM`, and not one blocked in a synchronous child
  process or the child it waits for. A process counts as running while the
  process table holds it in a state other than ended and waiting to be
  collected (state `Z`). The helper does it this way *(agent's call)*:

  1. **By descent.** The processes are those the process table shows with
     the started process among their ancestors, and the started process
     itself. The list is taken when the limit passes, while the started
     process is alive, and before any process is ended. The table is read
     from `/proc` or with `ps`, the implementation's choice.
  2. **Suspended first.** Each process found is sent `SIGSTOP`, and the
     list is taken again, until a pass finds no process that was not
     already suspended. A suspended process starts no child and keeps its
     process id, so the list is then complete and no id on it can pass to
     another process.
  3. **Then ended.** Every process on the list is sent `SIGKILL`. There is
     no `SIGTERM` and no grace period: section 1 shows that `SIGTERM` does
     not end the worker, and a parent that ends first leaves children that
     descent no longer finds. What the processes leave is in the run's temp
     root, which teardown removes (spec 278 AC-10), and in the worktree's
     build output.
  4. **Waited for.** The helper waits until none of them is running, and
     its promise resolves no later than 15 s after the limit, so the test's
     own limit of 600 s is not reached first. A process still running then
     is named in the message as still running.

  The helper signals no process that is not on the list. Where the process
  table cannot be read, the helper sends `SIGKILL` to the process it
  started, and the message says that the others could not be listed. The
  promise resolves in every case: also when the command cannot be started,
  and when at the limit the started process has already ended while a
  stream is still open, where the list is empty, the helper stops reading
  and the message says that 0 processes were stopped.

- AC-3. **The size limit stops the same way.** Given a command that writes
  more than the helper's size limit to standard output or to standard
  error, then the helper stops it as AC-2 says, and its result says which
  stream passed the limit. For a check the limit is 32 MiB for each stream,
  as on `main`.

- AC-4. **The message of a failing check.** Given a command the helper ran,
  then the result holds `code`, `out` and `message`:

  - `code` is the command's exit status when it ended by itself, and 1 when
    a signal ended it, when the helper stopped it or when it could not be
    started (as on `main`).
  - `out` is the whole standard output, a newline, and the whole standard
    error, as on `main`.
  - `message` is these parts in this order, each starting on a new line:
    1. The command as started, a colon, and how it ended, with the time it
       ran in whole seconds. One of: `exit status <n> after <t> s`;
       `ended by <signal> after <t> s`;
       `reached its limit of <limit> s, stopped <k> processes`;
       `wrote more than <size> to <stream> after <t> s, stopped <k> processes`;
       `could not be started: <error>`.
    2. When the helper stopped the command: one line for each process on
       the list of AC-2, the started process first, holding its process id
       and the first 200 characters of its command line. A process still
       running after the wait has ` (still running)` at the end of its
       line.
    3. The heading of standard output and, below it, its last 4000
       characters. The heading is `--- stdout, last 4000 of <n> characters ---`;
       for a stream of at most 4000 characters, which is then shown whole,
       `--- stdout, <n> characters ---`; for an empty stream,
       `--- stdout, empty ---` and nothing below it.
    4. The same for standard error, with `stderr` in the heading.

  Given a check whose script does not exit 0, then its test fails with
  `message` as the assertion's message. The numbers 4000 and 200 are an
  agent's call: the end of Playwright's output is its summary, which names
  each failed test in a line, and the two parts together stay near the 6000
  characters of `main`.

- AC-5. **The helper is a module with tests of its own.** Given the tree
  after the change, then `web/checks-run.ts` exports the helper in two
  forms: `runCommand(command, args, options)`, where `options` holds the
  working directory, the environment, the time limit in milliseconds and
  the size limit in bytes, and `run(script, pkg)`, which calls it with the
  values of AC-1 and AC-3. `web/checks.test.ts` imports `run` from it and
  calls no function of `node:child_process` to run a script. The file gains
  a second `describe`, named for this spec and placed before the checks, so
  that a broken helper fails in seconds and before the first script. None
  of its tests has `e2e` in its name, because a run of the browser check
  alone selects by that name (spec 278 AC-8). Each test calls `runCommand`
  with `process.execPath` and a script the test writes into a directory it
  makes under the temp directory and removes when it ends, whatever the
  outcome. Every process of a fixture ends by itself within two minutes,
  and the test's cleanup ends any that is still running. The tests:

  1. **The limit.** The fixture's first process starts a child that leads a
     process group of its own (`detached: true`) and waits, and a second
     child that installs empty handlers for `SIGTERM` and `SIGINT` and then
     blocks in `execFileSync` on a third process, which starts a fourth
     that waits. Each of the five writes its process id to a file in the
     directory when it starts. The limit is a few seconds, long enough for
     the five files to be there on a loaded host. The test asserts: the
     five files are there; `code` is 1; the first line of `message` says
     the limit was reached; every one of the five ids starts a line of the
     list in `message`; no line says `(still running)`; and, read at once
     after the promise resolves and without waiting, none of the five ids
     is running in the sense of AC-2.
  2. **The two streams.** The fixture writes `OUT-START`, 10,000 other
     characters and `OUT-END` to standard output, then `ERR-START`, 10,000
     other characters and `ERR-END` to standard error, and exits with
     status 3. The test asserts: `code` is 3; the first line of `message`
     holds `exit status 3`; `message` holds both headings in the form for a
     cut stream; it holds `OUT-END` and, after it, `ERR-END`; it holds
     neither `OUT-START` nor `ERR-START`; and `out` holds all four markers.
     (The last 6000 characters of `out`, the message on `main`, do not hold
     `OUT-END`.)
  3. **A pass.** A fixture that writes one line to each stream and exits 0
     gives `code` 0, an `out` of the two lines with a newline between, and
     headings in the form for a whole stream.
  4. **A signal.** A fixture that ends itself with `SIGKILL` gives `code` 1
     and a first line that holds `ended by SIGKILL`.
  5. **The size limit.** With a size limit of 64 KiB, a fixture that writes
     1 MiB to standard output and then waits gives `code` 1, a first line
     that names `stdout` and the limit, and a first process that is not
     running when the promise resolves.
  6. **A command that cannot be started.** `runCommand` with a command name
     that does not exist resolves with `code` 1 and a first line that holds
     `could not be started`.

- AC-6. **The texts.** Given `web/checks.test.ts`, then its comment at the
  top says that a failing check shows how its script ended and the end of
  each stream, and that a script that reaches its limit has its processes
  stopped, naming this spec. Given `web/README.md`, then the paragraph on
  `checks.test.ts` under "Scripts" says the same in one or two sentences
  and names `checks-run.ts`.

## 4. Interfaces and files

The implementation changes or adds:

- `web/checks-run.ts`, new: `runCommand` and `run` (AC-2 to AC-5).
- `web/checks.test.ts`: the helper moves out, the failing assertion's
  message becomes `message`, the second `describe` with the six tests, and
  the comment (AC-1, AC-4, AC-5, AC-6).
- `web/README.md` (AC-6).

None of these is a sensitive path, and the implementation changes none: the
root vitest.config.ts, the suite's projects under tools/scheduler/ and the
root package.json stay as they are, because the new tests are in the file
the project `web` already runs.

The spec PR writes the marks on spec 112 AC-14 and spec 115 AC-17 and the
bullet in the parent design's section "Children"; the implementation
changes none of the three files.

Tests that pin what changes: `web/checks.test.ts` is the only test file that
names spec 112 AC-14 or spec 115 AC-17 or that holds the helper, its limits
or the `slice(-6000)`. The other files that name `web/checks.test.ts`
(tools/test-affected/test/select.test.ts,
tools/test-affected/test/command.test.ts,
tools/scheduler/test/suite-projects.test.ts) hold its path only and need no
change. The package's knip and TypeScript configurations (web/knip.json,
web/tsconfig.json) need none either: the new module is imported by an entry
file, and the TypeScript configuration already includes every TypeScript
file directly in web/.

## 5. Verification

- **Tests that `pnpm test` runs.** The six tests of AC-5 are in
  `web/checks.test.ts`, which the whole suite runs in the project `web` and
  CI's `node-rest` job runs in the part `rest`; CI's required `test` check
  carries them. They hold AC-2 (test 1), AC-3 (test 5) and AC-4 (tests 1 to
  6). The package's `typecheck`, `lint` and `knip` checks in the same file
  cover the new module.
- **The review, by reading the head and the diff.** AC-1: the list of
  checks, the command, the environment filter, the two limits, the `show`
  output, the parity check and the dependency test are as on `main`, and
  the call that starts the script passes no `detached` option. AC-2: the
  four steps in `web/checks-run.ts`, in that order, with no `SIGTERM` and
  no signal to a process that is not on the list. AC-5: the fixtures are
  written under the temp directory and removed, their processes end by
  themselves, and no test name holds `e2e`. AC-6: the two texts. From the
  list of changed files it is handed: the pull request changes only the
  three paths of section 4.
- **The implement stage.** It runs `pnpm test:affected` as `AGENTS.md`
  says; the diff is under `web/`, so the mode is `affected` and the file
  run is `web/checks.test.ts`, the ten scripts included. If the `e2e` check
  fails on the pipeline host for the compiler's fault, the rules of
  `AGENTS.md`, section "A compiler that dies with a signal", apply, and the
  description quotes the check's message, which now lists the stopped
  processes. After the run the stage lists, with `ps`, the processes on the
  host whose command line holds the worktree's path, and reports the list
  in the description (empty when the helper worked). No criterion rests on
  that report: the review reads it as a claim, and test 1 of AC-5 holds
  what it shows.

## 6. UI design

Screens: none

The change is to the file that runs the web package's scripts under the
root test suite, a module beside it and the package's README. No page,
state or viewport of the web app changes, and nothing a person sees is
drawn differently: everything is as it was.

## 7. Open decisions

None.
