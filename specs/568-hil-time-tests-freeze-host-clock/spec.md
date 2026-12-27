# 568. HIL time tests: the fake board's clock and the host's clock are one frozen instant

Status: written 2026-12-27 for issue #1760, a bug in the unit tests of the
test equipment of the v0 build design's `firmware-board-time` part; a spec
derived from its parent design needs no maintainer approval
(delivery-system design section 11). It amends no other spec and marks
none.
Class: bug. Domain: tooling (sensitive paths: section 4).
Parent: docs/designs/product-v0-build.md
Derives from: [v0 build design](../../docs/designs/product-v0-build.md)
section 4 ("Firmware is tested on the board");
[spec 247](../247-firmware-board-time/spec.md) AC-12 (the test
`time-set` and its tolerance);
[spec 500](../500-hil-time-set-reads-boot-before-stub/spec.md) (the
cases of `tools/hil/test/time.test.ts` that this spec makes independent of
the runner's speed).

## 1. Goal

`time-set` (`tools/hil/src/suite/time.ts`) reads the host's time from the
real `Date.now()` when its stub starts (`hostBase`, line 86, used at line
179) and fails when a status line's `unix_s` is more than
`expected.time.tolerance_s` (2, `tools/hil/board.json`) from the host's
time at which the line was read (lines 195 and 196).

In the unit tests of `tools/hil/test/time.test.ts` the fake board's
`unix_s` comes from `timeBoard` in `tools/hil/test/fakes.ts`, which takes
`Math.floor(Date.now() / 1000)` once, when the case builds its fixture
(`boot()`, `network(SHA)`, `edit(...)`). The serial side then runs on a
`FakeClock`, but the real clock goes on: every earlier test of the suite
runs inside `run()` before `time-set` reads `Date.now()`. On a loaded
runner the real time between the two readings, with the flooring's up to
1 s, passes 2 s, and `time-set` fails. It did so once in CI's node-rest
shard (`expected 'fail' to be 'pass'` at `outcomes["time-set"].status`).

The spec stage reproduced this every time: a case that builds `boot()`,
waits 2.1 s of real time and runs the suite gets
`[ 'fail', 'skip', 'skip' ]` for the three time tests on `main`. With the
host's `Date` frozen for the case, the same case and every existing case
of the file pass, also with the frozen instant at the last millisecond of
a second (the flooring's worst case).

The fix follows the pattern `tools/hil/test/cli.test.ts` and the
`describe` blocks of specs 478 and 528 in `tools/hil/test/run.test.ts`
already use: the cases that run the time tests freeze `Date` (and only
`Date`) before they build their fixture, so the fake board's clock and the
host's clock the suite reads are one instant, and only the fake clock,
which the fixture's lines already model, moves between them.

## 2. Out of scope

- The harness (`tools/hil/src/suite/time.ts`): it keeps reading the real
  `Date.now()`, which is right on the rig. No clock is injected into it.
- The fixture (`tools/hil/test/fakes.ts`) and `tools/hil/board.json`: the
  tolerance stays 2 s, and `timeBoard` keeps taking its `unix_s` from
  `Date.now()`, which under the freeze is the frozen instant.
- Other test files that run the whole suite with the real clock and expect
  the time tests to pass, such as the `describe("a flashing run (AC-12)")`
  block of tools/hil/test/run.test.ts. They share the cause, but the issue
  names only `tools/hil/test/time.test.ts`; they are recorded as a finding
  of the spec stage for their own issue.
- The firmware, the relay stub and the HIL workflow.

## 3. Acceptance criteria

AC-1. **The time tests' cases freeze the host's date.**
Given the `describe("the three time tests (spec 247 AC-12)")` block of
`tools/hil/test/time.test.ts`,
when any of its cases runs,
then a `beforeEach` of that block has called
`vi.useFakeTimers({ toFake: ["Date"] })` and `vi.setSystemTime(HOST_MS)`
(`HOST_MS` imported from `tools/hil/test/fakes.ts`) before the case's body
builds its fixture, and an `afterEach` of the block calls
`vi.useRealTimers()`. Only `Date` is faked: `setTimeout` and the other
timers stay real. A comment beside the `beforeEach` says why: the fake
board's `unix_s` and the host's time `time-set` compares it with (spec 247
AC-12) must be one instant, so real time that passes while the suite runs
cannot move them apart. The blocks of the file that do not run the suite
(`the rule of time-rule`, `the lines of the time tests`, `the stub's
options of AC-11 in the harness`) are unchanged.

AC-2. **Real time between the fixture and the run does not fail
`time-set`.**
Given a new case in the same block, titled
`time-set passes when real time passes between building the fixture and the run`,
when it builds `boot()`, then waits `(config.expected.time.tolerance_s + 0.1) * 1000`
milliseconds of real time (`await new Promise((r) => setTimeout(r, ms))`),
then calls `run()` with those lines,
then the three time tests' statuses (`statuses(outcomes)`) equal
`["pass", "pass", "pass"]`. Without AC-1's freeze this case fails on every
run, since the wait alone passes the tolerance; with it the case passes on
every run, however loaded the runner is.

AC-3. **Nothing else changes.**
Given the implementation pull request,
when its diff is read,
then it changes only `tools/hil/test/time.test.ts`, every existing case of
that file keeps its title and its assertions, and the `run()` helper's
`skew` spy of `Date.now` (used by the case `time-rule fails when no status
line is read before T, or none after it in time`) is kept: under the
freeze its `real()` is the frozen `Date.now`, so the second reading of
`time-rule` is still moved by `skew.ms`.

## 4. Interfaces and files

- `tools/hil/test/time.test.ts`: the `beforeEach` and `afterEach` of AC-1,
  with the import from vitest extended by `afterEach` and `beforeEach` and
  the import from the fixture module (tools/hil/test/fakes.ts, read only)
  by `HOST_MS`; the new case of AC-2. It is a sensitive
  path (under tools/hil/), so the implementation PR gets the security
  review.

No other file changes. tools/hil/src/suite/time.ts, tools/hil/test/fakes.ts
and tools/hil/board.json are read only. No other test file asserts the
content of tools/hil/test/time.test.ts: a search for time.test in the
TypeScript, JSON and workflow files under tools/, web/ and .github/ finds
no test that names it (its one hit, in
tools/recovery/test/plan-build.test.ts, is the call
`SUMMARY_VOCABULARY.time.test(str)`), the specs that name it (294, 309,
416 and 444) name it as a file that tests are counted in or a test of
spec 247, and the suite's order and test names are unchanged. The spec
adds no persistent data store.

## 5. Verification

- `pnpm test` (CI's required `test` check) runs
  `tools/hil/test/time.test.ts`: every case of it passes, the new case of
  AC-2 included.
- The implement stage runs the new case of AC-2 once with AC-1's
  `vi.useFakeTimers` and `vi.setSystemTime` calls removed and reports in
  the pull request's description that it fails with the statuses
  `[ 'fail', 'skip', 'skip' ]`, as the spec stage found on `main`; it then
  restores them. The review reads this report as a claim; the reason the
  case holds without it is AC-2's wait, which by itself is longer than the
  tolerance, and the review judges that by reading the case.
- The review checks by reading the list of changed files that the pull
  request changes only `tools/hil/test/time.test.ts` (AC-3), and by reading
  the diff that the `beforeEach` and `afterEach` sit in the block AC-1
  names, fake only `Date`, freeze at `HOST_MS`, and carry the comment, and
  that no existing case's title or assertion changed.

## 6. Open decisions

None.
