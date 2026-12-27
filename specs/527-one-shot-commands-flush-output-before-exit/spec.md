# 527. The scheduler's one-shot reports reach a piped reader whole: the command waits for its output before it exits

Status: written 2026-12-27 from the delivery-system design for issue #1601;
specs derived from that design need no maintainer approval (design section
11). It marks no earlier spec: specs 013 AC-10, 026 AC-4, 027 AC-6 and 051
AC-3 ask that their commands print their output, and what they print, their
exit codes and their flags stay as those criteria say; this spec only makes
the process wait until the output has been handed over before it exits.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 (a bug spec hangs directly off a top design) and section 4
(agents resolve their own blockers; a flaw the filer records is fixed
through an ordinary spec); [027-metrics](../027-metrics/spec.md) AC-6 (the
`metrics` and `events query` commands); [026-event-store](../026-event-store/spec.md)
AC-4 (`events backfill`); [013-quota-planning](../013-quota-planning/spec.md)
AC-10 (`quota`); [051-console](../051-console/spec.md) AC-3 (`console state`).

## 1. Goal

`tools/scheduler/bin/scheduler.ts` prints the output of its one-shot
commands with `console.log` and then calls `process.exit`. On Linux, Node
writes to a pipe asynchronously: what does not fit in the pipe's buffer
(64 KiB) at the moment of the write is queued in the process, and
`process.exit` ends the process without writing the queue. A reader on a pipe
therefore gets the first 64 KiB or so of a larger output and nothing after
it. `metrics --json --weeks 52` on the test fixture is about 146 KB, and on
PR #1508 the required check failed with `SyntaxError: Unterminated string in
JSON at position 146176` when the test read it through a pipe; that PR worked
around it in the test (`tools/scheduler/test/metrics.test.ts` sends the
command's stdout to a file), so `panelator-scheduler metrics --json --weeks 52
| jq` still gets cut output. The same pattern ends `events backfill`,
`events query`, `metrics show`, `quota` and `console state`, whose outputs grow
with the state.

(Checked by the spec stage on 2026-12-27: `node -e "console.log('x'.repeat(1e6)); process.exit(0)" | wc -c`
prints 65536; the same with `await new Promise(r => process.stdout.write('', r))`
before `process.exit(0)` prints 1000001.)

After this spec those commands exit through one helper,
`exitAfterOutput(code)`, which waits until everything already written to
stdout and stderr has been handed to the operating system and then calls
`process.exit(code)`. *(agent's call)* A helper rather than setting
`process.exitCode` and returning: the commands are blocks of the entry
script's top-level module code, which has no `return`, and each block is
followed by the next command's block, so ending the block by an exit is what
keeps the later blocks from running. An empty write's callback is the wait:
Node runs a stream's write callbacks in the order of the writes, so the
callback of an empty write made after the output fires once the output before
it has been written.

## 2. Out of scope

- The other one-shot commands (`telegram-check`, `aws sso-expiry`,
  `claude login-expiry`, `console check`, `console deploy`/`destroy`,
  `aws-check`/`aws`, and the `param`, `agent`, `action`, `cred`, `contacts`,
  `board` and `firmware` commands): their output is a few lines, far below a
  pipe's buffer, and they keep `process.exit`.
- The recovery hold's exit (spec 457 AC-9), the configuration error's exit 78
  (`fail`), and every exit on the service path.
- A reader that closes the pipe before the output ends (`| head`): what the
  command does on `EPIPE` stays as it is.
- What the commands print, their flags, their exit codes, and the snapshot
  `metrics --snapshot` records.

## 3. Acceptance criteria

AC-1. **The helper.** Given a process that has written output to
`process.stdout` and `process.stderr`, when it awaits `exitAfterOutput(code)`
from `tools/scheduler/src/service/exit-after-output.ts`, then the helper
makes an empty write to each of the two streams, waits for both writes'
callbacks, and then calls `process.exit(code)`; a reader on a pipe receives
every byte written to either stream before the call, and the process exits
with `code`. A callback that reports an error still counts as done, so the
helper never waits for a stream that can no longer be written.

AC-2. **The commands use it.** Given `tools/scheduler/bin/scheduler.ts`, when
it runs `events backfill`, `metrics` (the report, with or without `--json`,
`--snapshot`, `--weeks` and `--all`), `metrics show <name>`,
`events query "<sql>"`, `quota` or `console state`, then every exit those
commands take, the error exit 1 of the `metrics`/`events query` block
included, is an `await exitAfterOutput(<code>)` with the code the command
exits with today (0 on success, 1 on the error path), and none of those
blocks calls `process.exit` itself. Their output is the same, byte for byte,
as before.

AC-3. **A large report through a pipe.** Given the command test of
`tools/scheduler/test/metrics.test.ts` ("the commands (AC-6)"), when it runs
the scheduler's entry script, then it reads the command's stdout through a
pipe (the default `stdio` of `execFileSync`, with no file in between), the
comment saying a piped stdout is cut short is gone, and the test asserts that
the stdout of `metrics --json --snapshot --weeks 52` is longer than 65,536
characters before it parses it as JSON and makes the assertions it makes
today.

AC-4. **The helper's test.** Given a new test file
`tools/scheduler/test/exit-after-output.test.ts`, when it starts a child Node
process (with `spawn`, its stdout and stderr pipes read by the test while the
child runs) that writes 1,048,577 bytes to stdout with `console.log` and
262,145 bytes to stderr with `console.error`, and then awaits
`exitAfterOutput(3)`, then the test receives exactly those byte counts on the
two pipes and the child's exit code is 3. A second case in which the child
writes nothing before `exitAfterOutput(0)` exits with 0 within the test's
time limit.

## 4. Interfaces and files

- `tools/scheduler/src/service/exit-after-output.ts` (new): exports
  `exitAfterOutput(code: number): Promise<never>` (AC-1).
- `tools/scheduler/bin/scheduler.ts`: imports the helper and ends the
  `events backfill`, `metrics`/`events query`, `quota` and `console state`
  blocks with it (AC-2).
- `tools/scheduler/test/exit-after-output.test.ts` (new): the helper's test
  (AC-4).
- `tools/scheduler/test/metrics.test.ts`: the command test reads stdout
  through a pipe and asserts the report's length (AC-3).

The searches for tests that pin the entry script found two that read its
source, tools/scheduler/test/host.test.ts (the position of the `logStart`
call on the service path) and tools/scheduler/test/recovery-hold.test.ts
(the position of the `holdExit(` call); neither string changes, so neither
file changes. No test asserts a `process.exit` call of the blocks AC-2
changes, and no other test reads the output of those commands through the
entry script.

## 5. Verification

- `tools/scheduler/test/exit-after-output.test.ts` holds AC-1 and AC-4, and
  the command test of `tools/scheduler/test/metrics.test.ts` holds AC-3 and
  AC-2 for `metrics --json`, `metrics`, `metrics show` and `events query`;
  `pnpm test` runs both, so CI's required `test` check carries them.
- The review reads `tools/scheduler/bin/scheduler.ts` at the pull request's
  head for AC-2: in the `events backfill`, `metrics`/`events query`, `quota`
  and `console state` blocks every exit is `await exitAfterOutput(...)` with
  the code the diff's removed `process.exit(...)` had, no `process.exit`
  remains in those blocks, and the lines that print are unchanged in the
  diff.
- The review reads the diff's file list: it changes only the four files of
  section 4.
- The implement stage runs the changed command test of
  `tools/scheduler/test/metrics.test.ts` once against the unchanged entry
  script (before AC-2's change) and reports the result in the pull request's
  description; a failure there, such as PR #1508's `SyntaxError`, shows the
  test reaches the fault. No criterion rests on that report.

## 6. Open decisions

None.
