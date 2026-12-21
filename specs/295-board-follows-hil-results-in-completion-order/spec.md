# 295. The board follows HIL results in the order their runs completed, and a brick counts only against the PR that turned a working board

Status: written 2026-12-18 from the delivery-system design for issue #627 (a
finding from the implement stage and two reviews of PR #552); specs derived
from that design need no maintainer approval (design section 11). Amends
[070-test-board](../070-test-board/spec.md) AC-4 (which results change
`board.json`, and its new `as_of`) and AC-5 (which result blocks a chain and
which `bricked` result counts against a PR), and
[290-hil-results-survive-main-advancing](../290-hil-results-survive-main-advancing/spec.md)
AC-4 (a late result on a former main head), each marked in this spec's PR as
section 5 records (spec 039). Both specs are built (their building issues
#132 and #623 are closed), so the marks are plain and this spec's build
carries them out. *(agent's call)*
Class: bug. Domain: automation (sensitive path tools/scheduler/, process-spec
section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 5 ("Firmware and the test board": the system tells the maintainer and
pauses firmware work until the maintainer confirms the board is back),
section 3 item 3 (recovering a bricked test board is the maintainer's) and
section 10 ("Small work skips layers": a bug spec hangs directly off a top
design); [design-tree](../../docs/design-tree.md) R5.Q5 (HIL on the existing
self-hosted runner); [ADR 0013](../../docs/decisions/0013-test-board-gate-before-firmware.md);
[070-test-board](../070-test-board/spec.md) AC-2, AC-4 to AC-7, AC-9 and
AC-12; [276-hil-degraded-link-is-the-rigs](../276-hil-degraded-link-is-the-rigs/spec.md)
AC-8 (the gate's re-run of a result that says nothing of the diff);
[285-board-alert-through-the-notifier](../285-board-alert-through-the-notifier/spec.md)
(the alert that a change of the board sends);
[290-hil-results-survive-main-advancing](../290-hil-results-survive-main-advancing/spec.md)
AC-3 and AC-4 (results read late, oldest first within one batch).

## 1. Goal

Spec 070 AC-4 applies every HIL result to `board.json` when it is read,
whatever the time its run completed. Results are read by two readers at
different paces: a chain's verify reads its own PR head at each of its ticks,
and the release step reads `main`'s heads and the beta commits at most every
600 seconds. So a result can be read long after a later observation of the
board has been recorded, and it then overwrites that observation:

- A soak or `main` run ends `bricked` or `absent` at 11:50. The maintainer
  recovers the board and runs `panelator-scheduler board back` at 12:00. The
  release step reads the 11:50 result at 12:05 and applies it: the board is
  bricked or absent again, the alert goes out again, and every firmware chain
  is held until a second `board back` or the next soak run.
- The same happens between two results: an `absent` result that completed
  before a `pass` result but is read after it puts the board on hold, and a
  `pass` result that completed before an `absent` one but is read after it
  clears a board that is in fact missing.

Spec 070 AC-5 has a related fault. A PR's HIL run that runs against a board
another run already bricked reports `bricked`, and the gate counts every
`bricked` result first read on a PR's head as that PR's brick. An innocent
issue gets a `board_bricks` strike, and two of them abandon it.

After this spec:

- `board.json` records the time of the observation its status rests on, and
  a HIL result changes the board only when its run completed later than
  that. A result older than the maintainer's confirmation, or older than the
  result the board already follows, is still read and recorded, and leaves
  the board alone.
- A `bricked` or `absent` result on a PR's head that is too old to say
  anything of the board is neither a pass nor a failure of the PR: its run
  is re-run on the board as it is now.
- A `bricked` result counts against a PR only when it is the result that
  turned a board held as working into `bricked`.

## 2. Out of scope

- What `bricked` means, who clears it and how: from `bricked` only the
  `board_back` action kind writes `ok` (spec 070 AC-4 and AC-12), and no
  result of any age does. A `board back` given while `board.json` is `ok` or
  `unknown` still changes nothing (spec 070 AC-12); it does not move `as_of`.
- The HIL result's contract (spec 070 section 8) and the harness under
  tools/hil/. The scheduler judges by the check run's `completed_at` and the
  board's recorded state, both of which it already has. A result that says
  whether its run flashed anything, which would tell a brick's cause without
  inference, is a later tightening of the contract (section 4).
- The pace of the release step (`LIST_EVERY_MS`), what it reads (spec 290),
  the `hil-read.json` entry, the `hil.result` event and the derivation of a
  release's `hil` and `soak` (spec 070 AC-9, spec 255): a result that does
  not change the board is read, recorded and counted there exactly as today.
- The alert and its reminder (spec 285), the shortlist's skip and the
  promotion criteria (spec 070 AC-5 and AC-10). They follow `board.json` and
  its `board.changed` events, which this spec makes right; their rules do
  not change.
- The bound `bounds.board_bricks` and the terminal step at it.
- The sensitive-path list, the security review criteria, and what routes a
  sensitive diff to the security review.

## 3. Acceptance criteria

"Given" states use the fakes of the scheduler's firmware tests
(tools/scheduler/test/helpers/). Definitions, beside spec 070's: *a result's
time* is the `completed_at` of its check run, or the time of the read when
the check run has none (as `hil-read.json` already records it); *held* is a
`board.json` status of `bricked` or `absent`; a result is *stale* when its
time is not later than the board's `as_of` (AC-1).

- AC-1. **`board.json` records what its status rests on, and a stale result
  does not change it.** `board.json` gains `as_of`, an ISO time or null,
  optional in `schemas/scheduler/board-state.json`: the time of the
  observation the present status rests on. It is the result's time when a
  HIL result set or confirmed the status, and the time of the command when
  `board back` or `board bricked` wrote it. A file without `as_of` (written
  before this spec) reads with `as_of` equal to its `since`; with no file
  the board reads `unknown` with `as_of` null, and no result is stale. Given a HIL result is read (by a chain's verify or by
  the release step), when it is applied as spec 070 AC-4 says, then:
  - given the result is stale, `board.json` is not written, no
    `board.changed` event is recorded and no notification follows from it;
  - given it is not stale and spec 070 AC-4's rules change the status, the
    status changes as they say, `since` is the time of the write as today,
    and `as_of` is the result's time;
  - given it is not stale and it shows the status the board already has
    (`board.status: ok` while `ok`, `outcome: absent` while `absent`), only
    `as_of` moves, to the result's time: `since`, `reason`, `check_run_id`
    and `pr` stay, no `board.changed` event is recorded and the alert's
    record of spec 285 still matches;
  - given the status is `bricked`, nothing is written, as today.

  In every case the result is read once and recorded as today: the
  `hil.result` event, the `hil-read.json` entry, and for a `main` or soak
  result its part in a release's `hil` and `soak`. `as_of` only ever moves
  forward. `board back` (from `bricked` or `absent`) and `board bricked`
  write `as_of` as the time of the command, beside the fields they write
  today.
- AC-2. **A result older than the maintainer's confirmation does not put
  the board back on hold.** Given `board.json` is `bricked` (or `absent`)
  and the maintainer runs `board back` at time T, when the release step
  afterwards reads a completed soak or `main` HIL check whose result is
  `bricked` or `absent` and whose time is before T, then `board.json` stays
  `ok` with `confirmed_at` T, no `board.changed` event and no notification
  are added, a blocked firmware chain's board condition (spec 070 AC-6)
  still holds at the next tick, and the result has its `hil.result` event
  and its `hil-read.json` entry. Given the same check with a time after T,
  then the board changes and the alert follows as spec 070 AC-4 and spec 285
  say. A test asserts both, for `bricked` and for `absent`.
- AC-3. **Two results change the board in the order their runs completed,
  whichever is read first.** Given `board.json` is `ok` or `unknown`, an
  `absent` result with time t1 and a result with `board.status: ok` and time
  t2 later than t1, when the later one is read first (at a PR's verify) and
  the earlier one second (by the release step), then the board is `ok`
  after both, with `as_of` t2 and no `board.changed` event to `absent`.
  Given the same two results with the `absent` one the later, when the
  `absent` one is read first and the `ok` one second, then the board is
  `absent` after both. Read in the order of their times, each pair gives the
  same final status as read in the other order. A test asserts each.
- AC-4. Amended by [361-refused-hil-rerun-is-tried-again](../361-refused-hil-rerun-is-tried-again/spec.md) AC-2: a later read of the same stale result asks for the re-run again as long as GitHub has not accepted one. **A stale `bricked` or `absent` result on a PR's head is re-run,
  not judged.** Given a firmware PR's chain at verify whose latest completed
  HIL check on the head has a `bricked` or `absent` result that this read is
  the first to read, the result is stale, and the board is not held, then
  the check counts as neither passed nor failed: the chain does not block,
  `board_bricks` is not increased, the fix stage does not run, and the
  driver re-runs the result's workflow run
  (`gh.rerunWorkflowRun(result.run_id)`, the chain's own step as in spec 070
  AC-6 and spec 276 AC-8), logged `{ kind: "hil-rerun", issue, run_id,
  cause: "stale" }`. Verify then waits for the re-run's result, which is
  read as spec 070 AC-2 says; a later read of the same stale result asks for
  no second re-run. A refused re-run is logged as today
  (`hil-rerun-error`), and verify waits under spec 006 AC-17's rule. Given
  the board is held when such a result is first read, then the chain blocks
  on the board as spec 070 AC-5 says, without a strike (AC-5), and its
  resume re-runs the run as spec 070 AC-6 says. A stale result with any
  other outcome (`pass`, `fail`, `rig`) is judged as today: it was
  measured on a board that booted.
- AC-5. **A `bricked` result counts against a PR only when it turned a
  working board.** Given a `bricked` result from a PR's head, then the
  issue's `board_bricks` is increased (spec 070 AC-5) only when this read is
  the first of the result and applying it changed `board.json` from `ok` or
  `unknown` to `bricked`. Given the board was already `bricked` or `absent`
  when the result was applied, or the result was stale, then `board_bricks`
  is not increased, in the chain's state or in the ledger, and the terminal
  step at the bound is not taken for it. A test asserts: with the board
  bricked by the result of PR A (A's `board_bricks` 1), PR B's own `bricked`
  result with a later time blocks B's chain on the board with no
  `board_bricks`; with `bounds.board_bricks` 2 and two such results in turn
  on B's head, each read while the board is held, B is blocked and never
  abandoned; and after `board back`, a re-run of B's run that ends `bricked`
  with a time after the confirmation counts 1 against B. The test of spec
  070's verification (a second brick on the same PR after `board back`
  reaches the terminal step) passes with the second run's time after the
  confirmation.

## 4. Design notes (agent's calls)

- **Why an observation time, and not a comparison with `since` or
  `confirmed_at` alone.** `since` is the time the scheduler wrote the
  status, which can be minutes after the run that showed it. A result that
  completed between the two is newer evidence than the one the board
  follows, and comparing with `since` would drop it. `confirmed_at` covers
  only the confirmation, and the same overwrite happens between two results
  (section 1). The board is one device and the HIL workflow runs one run at
  a time on it (spec 070 section 8), so the completion times of the runs
  order what was seen of it; one field holding the latest of those times,
  and one comparison where a result is applied, settles every case. `since`
  keeps its meaning, so the alert's record (spec 285), the tick line and the
  events are untouched.
- **A result that agrees moves `as_of`.** Without it, a board confirmed at
  12:00 and seen working by a run at 13:00 would still be put on hold by an
  `absent` result of 12:30 read at 13:10. Moving only `as_of` writes the
  file without a change of status, which is why AC-1 says no event and no
  alert follow from it.
- **A run in flight at the confirmation is believed.** A `bricked` or
  `absent` result whose run completes after `board back` changes the board,
  even when the run started before it. Its last look at the board is later
  than the maintainer's, and believing it costs one more `board back` when
  it was wrong; ignoring it would let firmware PRs flash a board that may be
  dead. It never counts against a PR that did not turn a working board
  (AC-5).
- **Why the strike rests on the board's recorded state.** The issue's rule
  is that a run which started while the board was already held is not the
  PR's brick. One run at a time on the board means a result applied while
  the board is held, with a time later than the hold's, comes from a run
  that started after the board was last seen failing; the scheduler needs no
  start time for it. The same rule covers `absent`: a run on a board held
  as missing started on a board nobody had confirmed.
- **What the rule can still get wrong, and what that costs.** When two PR
  runs in a row end `bricked` and the second's result is read before the
  first's, the strike goes to the second PR and the first result is stale.
  That needs the first PR's chain to be away from verify for the whole of
  the second run, and it costs one strike, not an abandonment. And a PR
  whose image did brick the board gets no strike when its result is read
  only after the confirmation; its re-run (AC-4) then bricks a board the
  maintainer confirmed, and that one counts. In both cases the bound still
  ends an issue that keeps bricking the board (spec 070 AC-5), one brick
  later at most. Telling the cause from the result itself needs the harness
  to report whether the run flashed anything, a change of spec 070 section
  8's contract that this bug fix does not make.
- **The re-run of AC-4 is not counted.** A stale `bricked` or `absent`
  result on a head exists only because the board's state moved on after the
  run, by the maintainer's command or a later result; each can spoil a
  head's result once, and the re-run's result is later than both. The wait
  for a re-run that never reports is already bounded (spec 006 AC-17).
- **No ADR.** The change corrects when an existing rule applies; it chooses
  no structure and reverses in one PR.

## 5. Amendments to earlier specs

The marks on [070-test-board](../070-test-board/spec.md) each read `Amended
by [295-board-follows-hil-results-in-completion-order](../295-board-follows-hil-results-in-completion-order/spec.md)
AC-k:` followed by the clause below:

- AC-4, with AC-1: `board.json` carries `as_of`, the time of the observation
  its status rests on, and a result whose run completed no later than it
  leaves the board unchanged, while one that shows the present status moves
  only `as_of`.
- AC-5, with AC-4 and AC-5: a `bricked` or `absent` result that is too old
  to change the board does not block the chain and has its run re-run, and a
  `bricked` result counts in `board_bricks` only when applying it changed
  the board from `ok` or `unknown` to `bricked`.

The mark on [290-hil-results-survive-main-advancing](../290-hil-results-survive-main-advancing/spec.md)
AC-4 reads the same way, with AC-1: an `absent` or `bricked` result found on
a former main head changes the board only when its run completed later than
the observation the board's status rests on; it is read and recorded either
way.

## 6. Interfaces and files

The tests that pin these changes were searched for in every test directory
of the repository: by spec 070's number with its `AC-4`, `AC-5` and `AC-6`,
by spec 290's number, by the names of the changed files and of what they
export (`applyResult`, `takeResult`, `confirmBoardBack`, `markBricked`,
`boardGate`, `hilRunToRepeat`, `board-state`), and by the literals
`board_bricks`, `hil-rerun` and `completed_at`. The test files below are the
ones that hold an assertion the change makes false or that gain one.

Source:

- `tools/scheduler/src/firmware/board.ts`: `BoardState` gains `as_of`; the
  read fills it from `since` when the file has none; `applyResult` takes the
  result's time, applies AC-1 and reports what it did to the board (changed
  and from which status, moved `as_of` only, or nothing); `confirmBoardBack`
  and `markBricked` write `as_of`.
- `tools/scheduler/src/firmware/hil.ts`: `takeResult` passes the check run's
  time to `applyResult` and returns what applying did, beside `parsed` and
  `seen`.
- `tools/scheduler/src/firmware/gate.ts`: the stale result's re-run (AC-4)
  and the strike only for a result that turned the board (AC-5).
- `tools/scheduler/src/firmware/`: any other module of the directory that
  the changed signatures reach (the release step's call of `takeResult`
  among them).
- `tools/scheduler/src/chain/driver.ts`: the `hil-rerun` log line carries
  the cause the gate gives (`rig` or `stale`), where it now writes `rig`.
- `tools/scheduler/src/chain/types.ts` and `tools/scheduler/src/chain/machine.ts`:
  only if the gate's verdict needs a field the chain's types do not have.
- `schemas/scheduler/board-state.json`: the optional `as_of` (string or
  null).
- `tools/README.md`: the "State" paragraph says what `as_of` is and that a
  result older than it does not change the board.

Tests:

- `tools/scheduler/test/helpers/hil.ts`: `hilRun` gives every run the same
  default `completed_at` (`2026-12-01T00:00:00Z`), which is earlier than a
  `board back` the tests give at the present time; the helper or its callers
  give a run after a confirmation a later time.
- `tools/scheduler/test/firmware.test.ts`: the test of spec 070 AC-4 calls
  `applyResult` with one time for every result; it passes each result's time
  and gains the cases of AC-1 (stale, agreeing, a file without `as_of`) and
  AC-3.
- `tools/scheduler/test/firmware-driver.test.ts`: "blocks on a brick,
  re-runs the HIL run once the board is back, and abandons at the bound"
  pushes its second `bricked` run with the default time, which is stale
  after the confirmation; the run gets a later time. The file gains the
  tests of AC-4 and AC-5.
- `tools/scheduler/test/e2e-firmware.test.ts`: "re-runs the HIL run after
  board back" gives the re-run's result the default time; it gets a time
  after the confirmation. The run of an `absent` result followed by a soak
  result that sees the board gives the soak result the later time.
- `tools/scheduler/test/firmware-releases.test.ts` and
  `tools/scheduler/test/firmware-loop.test.ts`: the test of AC-2 on the
  release step, and the times of any fixture whose results are meant to
  change the board in turn.
- `tools/scheduler/test/firmware-actions.test.ts`: `board back` and `board
  bricked` write `as_of` (AC-1).
- `tools/scheduler/test/`: any other test, fixture or helper under it that
  the build finds pinned to results applied without regard to their time,
  and new test files.

Every path above under tools/scheduler/ is a sensitive path. The spec PR
itself lists this spec under the Children section of the delivery-system
design and writes the marks of section 5; the implementation changes neither.
Nothing under tools/hil/, agents/ or .github/ changes, and no schema but the
one named.

## 7. Verification

- `pnpm test` passes (the implementation's diff is under tools/scheduler/,
  so `pnpm test:affected` runs the test files it reaches with the package's
  typecheck and lint, and CI's `test` check runs the whole suite), and
  `pnpm -F @panelator/scheduler typecheck` is clean, with tests for:
  - the board's rule on `applyResult` alone: a stale result of each outcome
    leaves the file byte for byte as it was; a newer agreeing result moves
    only `as_of`; a newer differing result changes the status as spec 070
    AC-4 says; nothing leaves `bricked`; a `board.json` without `as_of`
    reads with its `since` (AC-1);
  - the issue's case through the release step: `board back`, then a soak
    result that completed before it, for `bricked` and for `absent`: the
    board `ok`, no event, no notification, the result recorded; and the
    same result completed after it: held and told (AC-2);
  - two results read against the order of their times, both ways (AC-3);
  - a stale `bricked` and a stale `absent` result first read at a PR's
    verify with the board `ok`: one `hil-rerun` line with `cause: "stale"`,
    the chain still at verify, no strike, no fix run, no second re-run at
    the next tick, then the re-run's `pass` reaching review (AC-4);
  - the innocent PR: blocked without `board_bricks` by its own `bricked`
    result read while the board is held, never abandoned by such results,
    and counted once its re-run bricks a confirmed board (AC-5).
- The recorded firmware chains of spec 070 section 6 pass with the run
  times section 6 gives them.
- No real board is involved: every case uses the fake GitHub and the fake
  clock of the scheduler's tests. Nothing here is checked on the rig, and
  hardware/status.yaml is not read or changed.

## 8. Open decisions

None.
