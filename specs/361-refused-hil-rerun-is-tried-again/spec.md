# 361. A HIL re-run that GitHub did not accept is asked for again at the next verify

Status: written 2026-12-21 from the delivery-system design for issue #1291 (a
finding of the review of spec 276's build); specs derived from that design
need no maintainer approval (delivery-system design section 11). Amends
[070-test-board](../070-test-board/spec.md) AC-6 (the re-run after the board
is back; AC-1 and AC-2 here) and AC-9 (the `hil-read` entry; AC-1 here),
[276-hil-degraded-link-is-the-rigs](../276-hil-degraded-link-is-the-rigs/spec.md)
AC-8 (a later read of a `rig` result, and a refused re-run; AC-2 here) and
[295-board-follows-hil-results-in-completion-order](../295-board-follows-hil-results-in-completion-order/spec.md)
AC-4 (the same for a stale result; AC-2 here), each marked in this spec's PR.
The three specs are built (issues #132, #1141 and #627 are closed), so the
marks are plain and this spec's build carries them out. Not a correction of a
landed spec (spec 200): the three criteria ask for the present behaviour.
*(agent's call)*
Class: bug. Domain: automation (sensitive path tools/scheduler/, process-spec
section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 5 ("Firmware and the test board": firmware PRs wait on the board's
check), section 4 (every blocker that is not the maintainer's is resolved by
agents) and section 10 ("Small work skips layers": a bug spec hangs directly
off a top design);
[ADR 0013](../../docs/decisions/0013-test-board-gate-before-firmware.md);
[070-test-board](../070-test-board/spec.md) AC-2, AC-6 and AC-9;
[276-hil-degraded-link-is-the-rigs](../276-hil-degraded-link-is-the-rigs/spec.md)
AC-8;
[295-board-follows-hil-results-in-completion-order](../295-board-follows-hil-results-in-completion-order/spec.md)
AC-4; [006-no-human-stops](../006-no-human-stops/spec.md) AC-17 (the six-hour
bound on a pending check).

## 1. Goal

Three kinds of HIL result say nothing of the PR's diff, so the chain re-runs
their workflow run itself and verify waits for the new result: a `rig` result
(spec 276 AC-8), a stale `bricked` or `absent` result (spec 295 AC-4), and the
`bricked` or `absent` result of a chain whose board block has ended (spec 070
AC-6). In each case the result's entry is written to
`firmware/hil-read.json` first and GitHub is asked for the re-run after it,
once. The entry says only that the result was read. When GitHub refuses the
call, or the scheduler stops between the two steps, every later verify finds
the result read, answers `pending` and asks for nothing. No run is coming.

The wait then ends only at the six-hour bound of spec 006 AC-17, which starts
a fix stage told to investigate why the check "never reports", and after a
second window asks the maintainer. One refused call costs about twelve hours,
a fix run on a wrong premise and a maintainer question. A refusal is likely
in normal operation: the harness completes the check from inside its job, so
the workflow run is still finishing when verify can first read the result,
and GitHub does not re-run a run that has not ended.

A `rig` result is lost the same way with no refusal at all: when it is first
read while the board is held, the chain blocks on the board, the resume
re-runs only `bricked` and `absent` results, and verify finds the `rig`
result already read.

After this spec the entry records that GitHub accepted the re-run, and verify
asks for a re-run whenever the result needs one and none was accepted. When
refusals last until the six-hour bound, the fix stage and the maintainer are
told of the refusal.

## 2. Out of scope

- The bound `bounds.rig_reruns` and what it counts: the `rig` results of a
  head, not the calls to GitHub (section 4).
- The six-hour bound, its one fix stage and its question (spec 006 AC-17).
  Only the name given there for the HIL check changes (AC-3).
- A re-run that GitHub accepted and that ends without a HIL check (a failed
  build job, for example). It is a check that never reports, and spec 006
  AC-17 bounds it as today.
- The re-runs of required checks (specs 192 and 006) and the
  `rerun_workflow` action kind. `rerunWorkflowRun` in the GitHub client keeps
  `retries: 0`: the next verify is the retry.
- The HIL result's contract, the harness and the HIL workflow.
- What a HIL result does to the board, and what counts in `board_bricks`
  (spec 295).

## 3. Acceptance criteria

"Given" states use the fakes of the scheduler's firmware tests. A result
*needs a re-run* when it is the latest HIL check on the PR's head, that check
is completed, the board is not held (`board.json` is neither `bricked` nor
`absent`), and its outcome is `rig` with the head's `rig` entries, this one
counted, at most `bounds.rig_reruns`, or its outcome is `bricked` or `absent`.

- AC-1. **The entry records that the re-run was accepted.** The `hil-read`
  entry (`schemas/scheduler/firmware-release.json` `$defs/hil-read`) gains
  `rerun_at`, an optional string: the ISO time at which GitHub accepted the
  chain's request to re-run the result's workflow run. Given verify or the
  resume step of spec 070 AC-6 asks for a re-run and the call succeeds, then
  the `hil-rerun` line is logged and `rerun_at` is written to the entry of
  that check run, under the lock that guards the entries, before the step
  ends; no other field and no other entry changes. Given the call fails, then
  `hil-rerun-error` is logged as today and the entry is not changed. An entry
  without the field, one written before this spec included, is valid and
  means that no acceptance is known.
- AC-2. Amended by [405-failed-hil-result-is-judged-once](../405-failed-hil-result-is-judged-once/spec.md) AC-2: a valid failed result that the chain has already sent to a fix and that is still the latest on the head also needs a re-run, asked for with `cause: "judged"`. **Verify asks again until the re-run is accepted.** Given a chain at
  verify whose HIL result needs a re-run, when the result's entry has no
  `rerun_at`, then verify asks for the re-run of `result.run_id`, whether
  this read is the first of the result or a later one, and whoever read it
  first; the check counts as neither passed nor failed and verify waits.
  Given the entry has `rerun_at`, then nothing is asked and verify waits.
  So:
  - given a refused re-run of a `rig`, stale `bricked` or stale `absent`
    result, or a refused re-run at the resume of a board block, then the next
    verify asks again, and once a call is accepted no later verify asks for
    that result;
  - given the scheduler stopped after the entry was written and before the
    call, then the next verify asks;
  - given a `rig` result first read while the board was held, then the first
    verify after the board is back asks.

  A repeated read records no second `hil.result` event, applies nothing to
  the board, adds no entry and no `board_bricks`, and a refused call does not
  count against `bounds.rig_reruns`. The `hil-rerun` line carries `cause:
  "rig"` for a `rig` result and `cause: "stale"` for a `bricked` or `absent`
  one asked for by verify; the line of the resume step carries no cause, as
  today. The resume step itself asks as spec 070 AC-6 says, whatever the
  entry holds. Given the head's `rig` entries number more than
  `bounds.rig_reruns`, then the check counts as failed as spec 276 AC-8 says.
- AC-3. **A refusal that lasts is named at the six-hour bound.** Given a
  verify whose call for the re-run was refused, then the pending list of its
  `checks` event names the HIL check as `<hil_check> (its last result needs a
  re-run of workflow run <run_id>, which was refused: <first line of the
  error>)`. The fix input and the question of spec 006 AC-17, which print
  that list, therefore state the refusal. Given no refused call at that
  verify, then the name is `<hil_check>` alone, as today.
- AC-4. **Documented.** `tools/README.md` says, where it describes the
  scheduler's re-run of a `rig` result, that a re-run GitHub did not accept
  is asked for again at every verify and that refusals do not count against
  `bounds.rig_reruns`; and, where it describes the state directory's
  `firmware/`, what `rerun_at` in `hil-read.json` records.

## 4. Design notes (agent's calls)

- **Why the entry, and why the acceptance.** Asking first and writing the
  entry after would repeat the board change and the event when the scheduler
  stops in between. Recording "to be re-run" before the call would need a
  second write to clear it and would say nothing for the entries already on
  disk. Recording the acceptance after the call makes the missing field the
  safe side: at worst one more request is made.
- **What an unneeded request does.** The acceptance can be lost when the
  scheduler stops after the call, when the answer is lost on the network, and
  for entries written before this spec. Verify then asks for a run that is
  already running, GitHub refuses, and each verify logs one
  `hil-rerun-error` until the harness creates the new run's check. That check
  has a higher id, so the old result is no longer the latest and nothing more
  is asked. No second run starts while the first is going.
- **Why refusals are not counted against `bounds.rig_reruns`.** That bound
  limits how often the board is used for a head whose link keeps failing. A
  refused call uses no board time. Three refusals would pass in about three
  minutes of verify's 60-second polling, which a run that is slow to finish
  can take. The six hours of spec 006 AC-17 already bound the tries.
- **Why the run's status is not read before asking.** A read would save the
  log line of a refusal and cost a request at each poll; it could not replace
  the retry, since the call can still be refused after it.
- **Seen before.** The service log on 2026-12-21, which starts on
  2026-10-16, holds no `hil-rerun` and no `hil-rerun-error` line, and
  `hil-read.json` holds no `rig`, `bricked` or `absent` entry. The path has
  not run in the service yet, so how often GitHub refuses is not known.
- **No ADR.** One optional field and one condition, reversible in one PR.

## 5. Interfaces and files

The tests that pin these changes were searched for in every test directory of
the repository: by the numbers of specs 070, 276 and 295 with the amended
criteria, by the names of the changed files and their exports (`takeResult`,
`readHilReads`, `boardGate`, `hilRunToRepeat`), and by the literals
`hil-rerun`, `hil-read`, `rerunWorkflowRun` and `pending`. No existing
assertion becomes false; the test files below gain assertions.

Source:

- `tools/scheduler/src/firmware/hil.ts`: `HilRead` gains `rerun_at?: string`;
  `takeResult` also returns the entry's `rerun_at` (null when it has none),
  on a first and on a later read; a new function writes `rerun_at` to the
  entry of a check run id, under the same lock and with the same validation
  (AC-1).
- `tools/scheduler/src/firmware/gate.ts`: `boardGate` gives the run to re-run
  whenever the result needs one and its entry has no `rerun_at` (AC-2); its
  verdict and the answer of `hilRunToRepeat` also carry the check run's id,
  which the driver needs to record the acceptance.
- `tools/scheduler/src/chain/driver.ts`: `verifyEvent` and `rerunHil` record
  the acceptance (AC-1), and `verifyEvent` names the refusal in the pending
  list (AC-3). A failure to write the entry after an accepted call is a
  failed state write, handled as one of `takeResult` is, and is not logged as
  a refusal.
- `schemas/scheduler/firmware-release.json`: `$defs/hil-read` gains the
  optional `rerun_at` (AC-1).
- `tools/README.md` (AC-4).

Tests:

- `tools/scheduler/test/firmware.test.ts`: the entry with and without
  `rerun_at`, and the write (AC-1).
- `tools/scheduler/test/firmware-driver.test.ts`: the `rig` cases, the
  refused re-run after a board block, the stop between the two steps and the
  name at the six-hour bound (AC-1 to AC-3).
- `tools/scheduler/test/firmware-board-order.test.ts`: the stale cases
  (AC-2).
- `tools/scheduler/test/helpers/`: only if a fake needs a refusal it cannot
  give today.

Every path above under tools/scheduler/ is a sensitive path. The change adds
no outbound call site, no command and no listener: the two existing calls of
`rerunWorkflowRun` stay, and verify's can now be repeated for one result. The
chain's state machine, agents/ and tools/hil/ do not change.

## 6. Verification

The implement stage runs `pnpm test:affected`, which runs the whole
`pnpm test` for this diff because it touches schemas/.
The suite has tests for:

- a `rig` result whose first call is refused and second accepted: after the
  first verify one `hil-rerun-error` line, no `hil-rerun` line and no
  `rerun_at`; after the second one `hil-rerun` line with `cause: "rig"` and
  `rerun_at` set; after a third no further call; one entry and one
  `hil.result` event throughout, no fix stage, and the re-run's `pass`
  reaching review (AC-1, AC-2);
- more refusals of one `rig` result than `bounds.rig_reruns`: the chain is
  still at verify and the head's count of `rig` entries is 1 (AC-2);
- an entry of a `rig` result written with no call after it, as a stop leaves
  it: the next verify asks once (AC-2);
- a `rig` result first read while the board is held: the chain blocks with no
  call, and after `board back` verify asks (AC-2);
- a `bricked` and an `absent` result whose re-run is refused at the resume of
  the board block: the next verify asks, with `cause: "stale"`, the board
  stays `ok` and `board_bricks` does not rise (AC-2);
- a stale `bricked` and a stale `absent` result whose first call is refused:
  the next verify asks, and none after the acceptance (AC-2);
- refusals for six hours of running time: the chain goes to the fix stage and
  its input holds the workflow run's id and the error, and the pending name
  after an accepted call is the check's name alone (AC-3);
- an entry with `rerun_at` and one without validate, one with a `rerun_at`
  that is not a string does not, and writing it changes only that entry's
  field (AC-1).

The review judges AC-4 by reading `tools/README.md`. No real board and no
real GitHub are involved: nothing here is checked on the rig.

## 7. Open decisions

None.
