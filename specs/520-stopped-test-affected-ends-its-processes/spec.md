# 520. A stopped `pnpm test:affected` ends the processes it started, and only those

Status: written 2026-12-27 for issue #1589. A spec derived from its parent
design needs no maintainer approval (delivery-system design section 11). It
marks no other spec: no landed criterion asks how `tools/test-affected/src/cli.ts`
starts its commands or what it does when it is signalled, so this is new
behaviour and not a correction (spec 200). The criteria of spec 263 (AC-9 to
AC-11) and spec 460 (AC-3) that the CLI already meets stay as they are.
Revised 2026-12-27 to answer the plan stage: a dry run keeps the
selection's probes (`git` and `vitest list`) and, with them, AC-3's
handlers (AC-1, AC-3).
Class: bug. Domain: automation.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (a stage's own test run is its evidence, under a limit the stage
sets) and section 10 ("Small work skips layers": a bug spec hangs directly
off a top design);
[263-stages-run-affected-tests](../263-stages-run-affected-tests/spec.md)
AC-9 to AC-11 (what the CLI selects, prints and runs, its fail-closed full
mode and its dry run, unchanged here);
[460-one-whole-suite-per-host](../460-one-whole-suite-per-host/spec.md) AC-3
and AC-4 (the full mode runs `pnpm run test`, whose launcher waits for the
host's gate and ends itself on `SIGINT` and `SIGTERM` while it waits);
[464-whole-run-fits-the-command-limit](../464-whole-run-fits-the-command-limit/spec.md)
(why stages wrap the run in `timeout`, issue #1307);
[467-web-check-limit-stops-its-processes](../467-web-check-limit-stops-its-processes/spec.md)
(the same kind of leftover for the web checks' own limit, issue #1320, in
other code); `AGENTS.md`, section "Stopping processes" (signal only what the
session started, never by a name).

## 1. Goal

When `pnpm test:affected` is stopped by a signal, whether the signal reaches
the CLI alone or its whole process group, as coreutils `timeout` sends it, the
CLI ends every process its commands started before it exits, and signals no
process it did not start. On `main` the CLI runs each command with
`spawnSync` and has no signal handler, so it ends and leaves its commands
running.

### What was checked

On `main` at c549e087:

- `tools/test-affected/src/cli.ts` line 120 (`runPart`) runs each command as
  `spawnSync(sh(cmd, args), { shell: true, cwd: root, stdio: "inherit", env })`,
  and lines 82 to 87 run `pnpm exec vitest list` the same way, capturing its
  output. Lines 20 to 23 run `git` with `spawnSync`. The file has no
  `process.on` and kills nothing. While `spawnSync` blocks, Node runs no
  JavaScript, so a handler could not act during a command in any case: the
  commands have to run asynchronously.
- The commands run in the CLI's own process group. A signal to that group
  reaches them; a signal to the CLI's process alone (`kill <pid>`) ends the
  CLI by the default action and reaches none of them.
- In vitest 3.2.7, the version installed in the main checkout,
  `dist/chunks/cli-api.*.js` (`addCleanupListeners`) has the main process end
  itself with `process.exit()` on its first `SIGINT` or `SIGTERM`, and
  `dist/worker.js` has a forked worker end on `SIGTERM`. So the issue's
  untested explanation, vitest waiting for running tests after `SIGTERM`, is
  not what the installed vitest does. Why the tree of run
  605-implement-1-20261220T151518 outlived `timeout` is not established by
  reading; this spec does not depend on it. It makes the CLI own its tree, so
  that any catchable stop signal the CLI receives ends that tree, and a
  process in it that ignores `SIGTERM` (a test's child, a blocked worker) is
  ended by `SIGKILL` after a grace period.
- `tools/scheduler/src/runner/process.ts` (`spawnBounded`) stops a stage by
  `SIGTERM` to the stage's process group and `SIGKILL` 10 s later (`graceMs`
  defaults to 10 000). AC-3's grace and wait together stay under that, so
  that the CLI has ended its group before the scheduler's `SIGKILL` can end
  the CLI.

## 2. Out of scope

- What the CLI selects, prints, runs and exits with when nothing stops it
  (spec 263 AC-9 to AC-11, spec 460 AC-3): unchanged, AC-1.
- A process that a test or command moves out of its process group
  (`detached: true`, `setsid`): it is not in the group the CLI signals, as it
  is not in the CLI's group on `main`. Ending processes by descent, as spec
  467 does for the web checks, is not done here.
- A command that ends by itself and leaves a process of its group behind. The
  issue concerns a stopped CLI; the CLI does not sweep the group of a command
  that ended.
- `SIGKILL` sent to the CLI, or to its process group, before AC-3 has ended
  the commands. No handler can run then, and since the commands lead a group
  of their own (AC-2) such a signal no longer reaches them, where on `main` a
  `SIGKILL` to the CLI's group did. They stay in the stage's systemd scope,
  where `tools/scheduler/src/runner/own-processes.ts` (spec 471) lists and
  stops them. `timeout` sends `SIGTERM` by default, and the scheduler's
  `SIGKILL` comes 10 s after its `SIGTERM`, after AC-3 has finished.
- Why `timeout` did not end the tree of the run the issue names, and the
  processes the issue names as having been left on the host.
- The root `test` script and its launcher `tools/test-affected/src/full-suite.ts`,
  the gate of spec 460, `pnpm test:docs`, `AGENTS.md` and the stage prompts.
  The web checks' own limit is spec 467's.

## 3. Acceptance criteria

- AC-1. **What the CLI runs is unchanged.** Given `tools/test-affected/src/cli.ts`
  after the change and a run that no signal stops, then it prints the same
  selection, runs the same commands in the same order, from the same
  directory, with the same environment and through a shell as on `main`
  (spec 263 AC-9 to AC-11, spec 460 AC-3), prints the same summary line, and
  exits 0 when every command passed, 1 when one failed and 2 for an unknown
  argument before anything runs. A dry run makes the same selection as a run
  that is not dry, with the same probes: it runs `git` and, when a `related`
  rule needs it, `vitest list`, as on `main`, so that it prints the same
  files and the same full-mode fallback. It starts no test run (`vitest`,
  `pnpm run test` or `pnpm run test:docs`) and no package check, and exits 0
  once it has printed the selection *(agent's call, answering the plan
  stage: the dry run's purpose is to show what a run would select (spec 263
  AC-11), and without `vitest list` it would select other files and could
  miss the fallback of spec 263 AC-10)*. Its `vitest list` is a command
  like any other: it starts as AC-2 says, and AC-3's handlers are installed
  in a dry run too, so that a dry run stopped during it ends that group and
  exits as AC-3 step 4 says *(agent's call: in its own group, a `vitest
  list` without handlers would outlive a `timeout` that stops the dry run,
  where on `main` the group signal reached it)*. Each command's standard output and standard error are the
  CLI's, as on `main`; its standard input is closed (`"ignore"`)
  *(agent's call: a command in a process group of its own that read from
  the terminal would be stopped by `SIGTTIN`, and none of the commands reads
  its input)*. The `vitest list` step keeps its outcome: its standard output
  is captured and parsed as on `main`, an exit other than 0, an output over
  64 MiB or one that cannot be parsed is an error, and an error makes the
  mode `full` with the error named (spec 263 AC-10); as on `main`, it prints
  no `$` line. `git` may still run
  with `spawnSync`.

- AC-2. **Each command runs asynchronously, as the leader of its own process
  group.** Given a run that starts a command (a `vitest` run, `pnpm run test`,
  `pnpm run test:docs`, a package check or `vitest list`), then the CLI
  starts it with `spawn` and `detached: true`, so that its shell leads a new
  process group whose id is the shell's process id, and waits for its exit
  without blocking the event loop. At most one command runs at a time.

- AC-3. **A stop signal ends the running command's group, and only it.**
  Given a run whose arguments are known, a dry run included (AC-1), then
  from before its first command (before the selection's first `git`) the
  CLI handles `SIGINT`, `SIGTERM` and `SIGHUP` *(agent's call: `SIGHUP` is
  what a terminal or a harness that closes its shell sends; the issue names
  the other two)*. When the first of them arrives:

  1. If a command is running, the CLI sends the same signal to that
     command's process group (`process.kill(-pgid, signal)`).
  2. It waits until no process of that group is left
     (`process.kill(-pgid, 0)` fails with `ESRCH`), checking at least every
     200 ms, for at most 5 s.
  3. If processes are left then, it sends `SIGKILL` to the group and waits
     the same way for at most 3 s more. A further `SIGINT`, `SIGTERM` or
     `SIGHUP` during steps 2 and 3 sends `SIGKILL` to the group at once.
  4. It starts no further command, prints
     `test:affected: stopped by <signal> after <t> s` (with `t` in whole
     seconds since the CLI started) in place of the summary line (a dry run,
     which prints no summary line, prints it as its last line), and, when
     processes of the group are still left after step 3,
     `test:affected: process group <pgid> still has processes`, and exits
     with 128 plus the signal's number: 129 for `SIGHUP`, 130 for `SIGINT`,
     143 for `SIGTERM`.

  When no command is running (the signal arrives while `git` runs, between
  two commands, or before the first one), the CLI exits at once as in step
  4, once the JavaScript then running returns, and starts no command. The
  CLI sends a signal to no process other than the group of a command it
  started: never to its own process group (no `process.kill(0, …)` and no
  `process.kill(-process.pid, …)` or the like), and never to a process found
  by a name or a command line. The 5 s and 3 s *(agent's call)* keep the
  whole stop under the scheduler's 10 s between its `SIGTERM` and its
  `SIGKILL` (section 1), and leave vitest, which ends itself on its first
  `SIGTERM` or `SIGINT`, time to end its workers and restore the terminal.

- AC-4. **Tests that stop the CLI mid-run.** Given
  `tools/test-affected/test/cli.test.ts` after the change, then it gains a
  `describe` named for this spec that runs on Linux only
  (`describe.runIf(process.platform === "linux")`, as
  `tools/test-affected/test/suite-gate.test.ts` does), with the three tests
  below. Each starts the CLI with `spawn` (not `spawnSync`) and
  `process.execPath`, outside a git repository
  (`GIT_CEILING_DIRECTORIES` set to the temp directory), in a directory it
  makes under the temp directory and removes when it ends, whatever the
  outcome; there the selection fails closed and the CLI runs `pnpm run test`
  of a stand-in `package.json`, as the existing full-mode test does. The
  stand-in's `test` script runs a fixture script the test writes. Each
  process of a fixture writes its process id to a file in the directory when
  it starts; every one of them ends by itself within two minutes; and the
  test's cleanup sends `SIGKILL`, by process id, to any that is still
  running. A process counts as running while `/proc/<pid>/stat` exists and
  its state is not `Z`. Each test has a limit of 60 s.

  1. **`SIGTERM` to the CLI alone, with a child that ignores it.** The
     fixture starts two children: one that waits, and one that installs empty
     handlers for `SIGTERM`, `SIGINT` and `SIGHUP` and then waits. Beside the
     CLI the test starts a bystander, a `node` process that waits, with
     `spawn` and without `detached`, so that it shares the CLI's process
     group. Once the three files are there, the test sends `SIGTERM` to the
     CLI's process id only. It asserts: the CLI exits with code 143; its
     output holds `stopped by SIGTERM`; read at once after the CLI's exit
     and without waiting, none of the three ids is running; and the
     bystander is still running (the test then ends it by its pid).
  2. **`SIGINT` is forwarded as `SIGINT`.** The fixture installs a `SIGINT`
     handler that writes `SIGINT` to a file in the directory and exits 0,
     and starts one child that waits. Once the two id files are there, the
     test sends `SIGINT` to the CLI's process id. It asserts: the CLI exits
     with code 130; the file holds `SIGINT`; and neither id is running once
     the CLI has exited.
  3. **A signal to the CLI's whole group, as `timeout` sends it.** The test
     starts the CLI with `detached: true`, so that the CLI leads a group of
     its own, as `timeout` makes itself and its command one. The fixture is
     that of test 1, with no bystander. Once the three files are there, the
     test sends `SIGTERM` to the CLI's group (`process.kill(-cli.pid,
     "SIGTERM")`). It asserts: the CLI exits with code 143, and none of the
     three ids is running once it has exited.

  The four existing tests of the file stay, with their assertions
  unchanged.

## 4. Interfaces and files

The implementation changes or adds:

- `tools/test-affected/src/cli.ts`: the commands and `vitest list` run with
  `spawn` and `detached: true`, `main` becomes asynchronous, and the signal
  handling of AC-3 (AC-1 to AC-3).
- `tools/test-affected/src/process-group.ts`, new and optional: the
  implementation may put the starting, waiting and stopping of a command's
  group there and import it from tools/test-affected/src/cli.ts, or keep it in that file (AC-2,
  AC-3).
- `tools/test-affected/test/cli.test.ts`: the `describe` of AC-4 and its
  fixtures (AC-4).

None of these is a sensitive path, and the implementation changes none: the
root package.json (whose `test:affected` script stays
`node tools/test-affected/src/cli.ts`), the root vitest.config.ts and
tools/scheduler/test/helpers/e2e-files.ts, which tools/test-affected/src/cli.ts imports, stay as
they are. The package's tsconfig.json already includes every file under its
src and test directories, so a new module needs no change there.

Tests that pin what changes: no test names how the CLI starts a command.
`tools/test-affected/test/cli.test.ts` holds the CLI's behaviour of spec 263
AC-10 and AC-11 and spec 460 AC-3, which AC-1 keeps, and gains AC-4's tests.
The other files that name tools/test-affected/src/cli.ts (tools/test-affected/test/names.test.ts,
which names it as an example path, and tools/test-affected/test/wiring.test.ts,
which reads the root script) hold nothing this change makes false, and
tools/test-affected/test/command.test.ts tests `vitestRun`, which is
unchanged.

The spec PR adds this spec's bullet to the parent design's section
"Children"; the implementation changes neither file.

## 5. Verification

- **Tests that `pnpm test` runs.** The three tests of AC-4 are in
  `tools/test-affected/test/cli.test.ts`, which the whole suite runs on
  Linux, so CI's required `test` check carries them. They hold AC-2 and AC-3
  (tests 1 to 3: the signal reaches every process of the command's group,
  ending one that ignores `SIGTERM`, and no process outside it) and the exit
  codes of AC-3. The four existing tests of the file hold AC-1's fail-closed
  full mode, dry run and unknown argument. The package's `typecheck`, which
  CI runs (spec 488), covers the changed and new modules.
- **The review, by reading the head and the diff.** AC-1: the selection, the
  commands, their order, directory and environment, the summary line, the
  exit codes and the `vitest list` handling are as on `main`, and each
  command's standard input is `"ignore"`. AC-2: every command and
  `vitest list` start with `spawn` and `detached: true`, and no command runs
  with `spawnSync`; a dry run still runs `vitest list` when a `related` rule
  needs it and starts no test run and no package check. AC-3: the three
  handlers are installed after the argument check and before the
  selection's first `git`, in a dry run too; the steps run in that order with the 5 s and 3 s bounds; every
  `process.kill` in tools/test-affected/src/ (cli.ts and process-group.ts, not the tests) names the negative id of a command's group;
  and that directory holds no `process.kill(0`, no signal to the CLI's own group
  and no `pkill`, `killall` or `pgrep`. AC-4: the fixtures are written under
  the temp directory and removed, their processes end by themselves within
  two minutes, the cleanup stops by pid, and the four earlier tests are
  unchanged. From the list of changed files it is handed: the pull request
  changes only the paths of section 4.
- **The implement stage.** It runs `pnpm test:affected` as `AGENTS.md` says.
  The diff is under `tools/test-affected/`, so the mode is `affected`; the
  files run include `tools/test-affected/test/cli.test.ts`, and the package
  checks include `pnpm -F @panelator/test-affected typecheck`. The stage
  reports the output in the pull request's description. No criterion rests
  on that report: the review reads it as a claim, and AC-4's tests hold what
  it shows.

## 6. Open decisions

None.
