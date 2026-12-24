# 405. A failed HIL result sends the chain to a fix once; read again, it is re-run

Status: written 2026-12-23 from the delivery-system design for issue #1516 (a
finding of the delivery reflection, plan #1513); specs derived from that
design need no maintainer approval (delivery-system design section 11).
Amends [070-test-board](../070-test-board/spec.md) AC-2 (a failed or `rig`
result read again after the chain acted on it; AC-1 here),
[276-hil-degraded-link-is-the-rigs](../276-hil-degraded-link-is-the-rigs/spec.md)
AC-8 (the same for a `rig` result past the bound; AC-1 here),
[361-refused-hil-rerun-is-tried-again](../361-refused-hil-rerun-is-tried-again/spec.md)
AC-2 (one more kind of result that needs a re-run, and its `cause`; AC-2
here) and
[229-block-cause-and-end-recorded](../229-block-cause-and-end-recorded/spec.md)
AC-1 (`failed_step` of a HIL failure; AC-4 here), each marked in this spec's
PR. The four specs are built (issues #132, #1141, #1291 and #562 are closed),
so the marks are plain and this spec's build carries them out. Not a
correction of a landed spec (spec 200): the four criteria ask for the present
behaviour. *(agent's call)*
Class: bug. Domain: automation (sensitive path tools/scheduler/, process-spec
section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 5 ("Firmware and the test board": firmware PRs wait on the board's
check), section 4 (every blocker that is not the maintainer's is resolved by
agents) and section 10 ("Small work skips layers": a bug spec hangs directly
off a top design);
[ADR 0013](../../docs/decisions/0013-test-board-gate-before-firmware.md);
[070-test-board](../070-test-board/spec.md) AC-2 and AC-9;
[276-hil-degraded-link-is-the-rigs](../276-hil-degraded-link-is-the-rigs/spec.md)
AC-8;
[361-refused-hil-rerun-is-tried-again](../361-refused-hil-rerun-is-tried-again/spec.md)
AC-1 to AC-3;
[229-block-cause-and-end-recorded](../229-block-cause-and-end-recorded/spec.md)
AC-1.

## 1. Goal

Verify judges a firmware PR by the latest HIL check run on its head. When
that run failed, the chain goes to the fix stage. A fix run that pushes
nothing leaves the head, and so its latest HIL check run, as they were. The
next verify reads the same check run, finds it failed, and sends the chain to
the fix stage again. Each such round spends one of the PR's fix rounds on a
result the chain has already acted on, and the last one abandons the issue.

The event store shows it twice (section 4 has the records):

- #912 on 2026-12-22: one HIL run failed on head `07cd338c`. Verify sent the
  chain to a fix at 01:59:49Z, again at 02:08:07Z, and abandoned the issue at
  02:08:47Z. Both fix runs returned the head unchanged, and no `hil.result`
  or `ci.check` event for the HIL check lies between the three verifies. One
  run was counted as three failures.
- #1221 on 2026-12-18: one HIL run failed on head `2acce8c1`. Verify sent the
  chain to a fix at 17:57:06Z and, 1.5 seconds after that fix ended, again at
  17:59:06Z, with no `hil.result` event between.

After this spec a failed HIL result sends the chain to the fix stage once.
When a later verify finds that same result still the latest on the head, the
chain asks GitHub for one new run of its workflow run and waits for the new
result, which is judged as any first result is. So every fix round, and every
abandonment, that a HIL failure causes rests on a HIL run of its own. The
transition also names the tests that failed, which `failed_step` has left
`null` for every HIL failure so far.

The HIL check stays required: nothing merges without a passing result on the
head.

## 2. Out of scope

- What failed on the rig in these runs. The fix runs of #912 named leftover
  state on the board (`time-set` found a screen stored by an earlier run);
  #1466 and #1505 are open on other rig causes. This spec changes only which
  results the chain counts.
- A check that fails on the PR as it fails on `main` (issue #1194, open). Its
  spec decides what happens before the first fix round; section 4 says how
  the two meet.
- The fix bound, the rescue and the abandonment themselves. Only which HIL
  results reach them changes.
- A re-run that GitHub accepted and that ends without a HIL check. It is a
  check that never reports, bounded by spec 006 AC-17, as spec 361 leaves it.
- A HIL check whose output does not validate. It names no workflow run, so it
  cannot be re-run from the result; it counts as failed at every read, as
  today (AC-1). One of the 219 entries of `firmware/hil-read.json` on
  2026-12-23 is such a result.
- A required check other than the HIL check that is read again after a fix
  that pushed nothing (`test` on the implementation track). Issue #1194
  covers the re-run of such a check.
- The harness, the HIL workflow, the result's contract and what a result does
  to the board.

## 3. Acceptance criteria

"Given" states use the fakes of the scheduler's firmware tests. The HIL check
*fails at a verify* when that verify's `checks` event has status `failed` and
its `failed` list names the HIL check. The *judged result* of a chain is the
HIL check run whose id the chain's state holds in `hilJudged` (AC-1).

- AC-1. Amended by [424-no-fix-or-rescue-for-a-check-failing-on-main](../424-no-fix-or-rescue-for-a-check-failing-on-main/spec.md) AC-4: on the issue track a judged invalid result is pending while its workflow re-run is requested or awaited. **A failed HIL result is judged once.** Given a verify at which the
  HIL check fails, then the state written with that verify's transition holds
  in `hilJudged` the id of the check run the board gate judged, whatever the
  transition leads to; an earlier value is replaced. `hilJudged` is an
  optional number or `null`; a state without the field, a claim written
  before this spec included, has no judged result. Given a later verify of the chain at
  which the latest HIL check run on the PR's head is completed, the board is
  not held, that run's id equals `hilJudged` and its output is a valid HIL
  result, then the check counts as neither passed nor failed and the board
  gate's verdict is pending: no fix stage starts for it, `fixes` does not
  change, and no transition names the HIL check in `failed_checks`. This
  holds for an outcome `fail` and for a `rig` result past
  `bounds.rig_reruns`. Given the judged result's output is not a valid HIL
  result, then it counts as failed at every read, as spec 070 AC-2 says.
  Given the board is held, then the chain blocks as today.
- AC-2. Amended by [424-no-fix-or-rescue-for-a-check-failing-on-main](../424-no-fix-or-rescue-for-a-check-failing-on-main/spec.md) AC-4: on the issue track a judged invalid result also needs a re-run resolved from its check details_url and deduplicated by rerun_at. **Verify asks for one new run of a judged result.** A valid judged
  result that is the latest completed HIL check run on the head, with the
  board not held, *needs a re-run* in the sense of spec 361 section 3. Given
  such a result whose `hil-read` entry has no `rerun_at`, then verify asks
  GitHub to re-run `result.run_id`; given the call succeeds, then the
  `hil-rerun` line is logged with `cause: "judged"` and `rerun_at` is
  written to the entry, as spec 361 AC-1 says. Given the call is refused,
  then `hil-rerun-error` is logged, the next verify asks again, and the
  pending list names the refusal as spec 361 AC-3 says. Given the entry has
  `rerun_at`, then nothing is asked and verify waits. So one accepted
  request is made for each judged result. The request does not count against
  `bounds.rig_reruns`, which counts the head's `rig` results.
- AC-3. Amended by [424-no-fix-or-rescue-for-a-check-failing-on-main](../424-no-fix-or-rescue-for-a-check-failing-on-main/spec.md) AC-2 and AC-4: on the issue track the first counted failure waits for its pre-fix re-run and a later failure can block on main rather than start a fix. **The next result is judged as a first result.** Given a completed
  HIL check run on the head whose id is not `hilJudged`, then the board gate
  judges it as before this spec: `pass` counts as passed; a failure counts
  as failed, the fix stage runs as spec 070 AC-2 says, and `hilJudged`
  becomes its id. So:
  - given a fix that pushed a new head, then verify waits for the HIL check
    of that head and asks for no re-run: the judged result is on the earlier
    head and is not read;
  - given a fix that returned the head unchanged, then the first verify
    after it asks for the re-run of AC-2 and waits; the chain is not sent to
    a fix and is not abandoned at that verify, also when `fixes` is at the
    PR's bound;
  - given the head is unchanged and a newer HIL check run on it already
    exists (someone re-ran the workflow), then nothing is asked: verify
    waits for that run while it is not completed, and judges it once it is.

  Every transition that names the HIL check in `failed_checks` therefore
  comes from a check run that no earlier such transition of the chain came
  from.
- AC-4. **The transition names the failed tests.** Given a verify at which
  the HIL check fails and the judged result is valid, then the `checks`
  event's `step`, and so the `failed_step` of the transition's
  `chain.transition` event (spec 229 AC-1), is the names of the result's
  tests with `status: fail`, in the result's order, joined by `, ` (for the
  #912 result above: `time-set`). Given a valid result with no failed test,
  or an invalid one, then it is `null`. The `failed_step` of any other
  failed check is as spec 229 AC-1 says.
- AC-5. **Documented.** `tools/README.md` says, where it describes the
  scheduler's re-run of a `rig` result, that a failed result sends the chain
  to the fix stage once, and that verify re-runs its workflow run
  (`hil-rerun` with `cause: "judged"`) when it is still the head's latest
  result at a later verify.

## 4. Design notes (agent's calls)

- **The records.** For #912, read from `chain.transition`, `hil.result`,
  `ci.check` and `run.ended` in the event store and from the fix runs'
  results:
  - 01:59:49Z: `ci.check` for `hil`, status `failure`, check run
    157278700224 on head `07cd338c` (PR #1479), and the `hil.result` of
    workflow run 50946702544, outcome `fail`, failed test `time-set`. Verify
    goes to fix (`fixes` 2).
  - 02:08:00Z: fix run `912-fix-1-20261222T015956` ends, head `07cd338c`
    returned unchanged. 02:08:07Z: verify goes to fix again (`fixes` 3). No
    `hil.result` and no `ci.check` for `hil` is recorded in between.
  - 02:08:39Z: fix run `912-fix-1-20261222T020812` ends after 26 seconds,
    head unchanged, with an `out_of_scope` verdict naming the rig's leftover
    state. 02:08:47Z: verify finds the fix bound spent (4 of 4, the rescue
    and the re-plan used) and abandons. Again no HIL event in between.

  The issue inferred from the timing that the last two failures were one
  result read again. The records confirm it: the three verifies read check
  run 157278700224. For #1221 the failure of workflow run 50349546355 on
  head `2acce8c1` was read at 17:57:06Z and again at 17:59:06Z, after a fix
  that ended at 17:59:05Z.
  The earlier HIL failures of #912 on 12-21 (21:51Z, 22:07Z, 23:25Z) each
  have a `hil.result` of their own, so they were separate runs.
- **Why the result is known by its check run, not by a time.** The issue
  asks that a failure count only when it comes from a run that started
  after the previous fix ended. The rule here is that a check run is judged
  once. It gives the same answer for a fix that pushed nothing, and it is
  right in two cases a comparison of times gets wrong. The HIL run of a new
  head starts when the fix pushes, which is before the fix run ends, and it
  must count. A run that someone started on the unchanged head while the
  fix was running is a new observation of that head, and a second run for
  it would use the board for nothing. The check run's id is also what the
  scheduler already keeps for each result, and it needs no comparison of
  GitHub's clock with the host's.
- **Why the state, and not the `hil-read` entry.** The judgement is written
  in the same state write as the transition it belongs to, so a stop
  between the two cannot leave a result marked as judged with no fix round
  started for it. The entry stays what spec 361 made it: the record that
  the result was read and that a re-run was accepted. The field is not kept
  in the ledger: an abandoned chain's PR is closed, and a new claim gets a
  new head.
- **Every path back to verify passes a fix run.** After a verify at which
  the HIL check fails, the chain runs a fix (directly, as a rescue, or
  after a question), blocks on a fix's `out_of_scope` verdict (spec 101),
  or is abandoned. So a later verify that finds the judged result follows a
  fix run, or the end of a block that a fix run began, and the machine
  needs no further condition.
- **Beside spec 361.** Spec 361 re-runs results that say nothing of the
  diff (`rig`, and `bricked` or `absent` with the board back). This spec
  adds a result that did say something and has been acted on. It reuses
  spec 361's request, its `rerun_at`, its repeat after a refusal and its
  naming of a refusal at the six-hour bound; only the condition and the
  `cause` are new. Spec 361 merged on 2026-12-21 at 05:40Z and was in
  effect for #912's runs; it did not apply, because a `fail` result was
  not one that needed a re-run.
- **Beside issue #1194.** That issue (open, a planned child of the design
  docs/designs/strong-tier-spend-per-merged-issue.md) is to stop fix
  rounds for a check that fails on the PR as it fails on `main`: one re-run
  before any fix, then a block on `main`. It acts before the first fix
  round; this spec acts after one. The two do not depend on each other. If
  its spec has verify report the HIL check failed before it blocks, the
  result is judged in the sense of AC-1, and the verify after the block
  asks for the re-run, which is what a resumed chain needs. Because both
  requests go through `rerun_at`, a check run is never re-run twice.
- **Beside spec 101.** A fix that returns the head unchanged with an
  `out_of_scope` verdict that is honoured blocks the chain and returns its
  fix rounds, as today. In #912 the verdict came in the second of the two
  wasted rounds; with this spec the first of them does not start.
- **What it costs.** One rig run for each fix round that pushed nothing
  after a HIL failure. The fix bound limits those rounds, so it limits the
  re-runs.
- **No ADR.** One state field and one condition, reversible in one PR.

## 5. Interfaces and files

The tests that pin these changes were searched for in every test directory of
the repository: by the numbers of specs 070, 229, 276 and 361 with the
amended criteria, by the names of the changed files and their exports
(`boardGate`, `hilRunToRepeat`, `takeResult`), and by the literals
`hil-rerun`, `failed_step`, `step: null` and `cause`. No existing assertion
was found that becomes false: the tests of a `fail` result end at the first
fix stage, and the tests of `failed_step` use the `test` check. The test
files below gain assertions.

Source:

- `tools/scheduler/src/chain/types.ts`: `ChainState` gains the optional
  `hilJudged?: number | null`; the `checks` event gains the id of the HIL
  check run behind a HIL failure (AC-1).
- `tools/scheduler/src/chain/machine.ts`: `verifyChecks` writes the id on a
  failed event that carries one (AC-1).
- `tools/scheduler/src/firmware/gate.ts`: `boardGate` takes the chain's
  judged id; for a valid judged result it answers pending, with the run to
  re-run while the entry has no `rerun_at` and with `cause: "judged"`
  (AC-1, AC-2); its failed verdict carries the names of the failed tests
  (AC-4).
- `tools/scheduler/src/chain/driver.ts`: `verifyEvent` hands the judged id
  to the gate, puts the check run's id and the failed tests' names on the
  failed event, and logs the new `cause` through `askRerun` (AC-1, AC-2,
  AC-4).
- `tools/scheduler/src/firmware/hil.ts`: only if the names of the failed
  tests are built beside `failureLines` (AC-4).
- `schemas/scheduler/claim.json`: the chain state admits `hilJudged`, a
  number or `null`, not required (AC-1).
- `tools/README.md` (AC-5).

Tests:

- `tools/scheduler/test/firmware-driver.test.ts`: the cases of section 6
  that run verify with the firmware fakes (AC-1 to AC-4).
- `tools/scheduler/test/chain.test.ts`: `verifyChecks` writes and replaces
  `hilJudged`, and leaves it on a failed event of another check (AC-1).
- `tools/scheduler/test/firmware.test.ts`: the names of the failed tests of
  a result (AC-4).
- `tools/scheduler/test/`: the file that validates claims against the
  schema, for a state with and without `hilJudged`.
- `tools/scheduler/test/helpers/`: only if a fake needs a second check run
  on a head that it cannot give today.

Every path above under tools/scheduler/ is a sensitive path. The change adds
no outbound call site, no command and no listener: the call of
`rerunWorkflowRun` in `askRerun` stays the only one verify makes, and is now
reached for one more kind of result. The event schema does not change
(`failed_step` is already a string or `null`). agents/ and tools/hil/ do not
change.

## 6. Verification

The implement stage runs `pnpm test:affected`, which runs the whole
`pnpm test` for this diff because it touches schemas/. The suite has tests
for:

- a `fail` result, then a fix that returns the head unchanged: the next
  verify makes one call of `rerunWorkflowRun` with the result's `run_id`,
  logs one `hil-rerun` line with `cause: "judged"`, writes `rerun_at`, and
  leaves the chain at verify with `fixes` as the fix left it and no second
  fix run; a further verify makes no call; a new check run with `pass` then
  reaches review (AC-1 to AC-3);
- the same with `fixes` at the PR's bound after the fix: the chain waits at
  verify and is not abandoned (AC-3);
- the same where the re-run's result is `fail`: the chain goes to fix once
  more, `hilJudged` is the new check run's id, and the two transitions that
  name the HIL check come from two check runs (AC-3);
- a fix that returns a new head with no HIL check run on it: verify waits
  and makes no call (AC-3);
- an unchanged head with a newer HIL check run that is not completed:
  verify waits and makes no call (AC-3);
- a refused call for a judged result: one `hil-rerun-error` line, no
  `rerun_at`, the refusal in the pending list, and the next verify asks
  again (AC-2);
- a `rig` result past `bounds.rig_reruns`, then a fix that returns the head
  unchanged: the next verify asks with `cause: "judged"` (AC-1, AC-2);
- an invalid output, then a fix that returns the head unchanged: the check
  counts as failed again and no call is made (AC-1);
- a judged result read while the board is held: the chain blocks and no
  call is made (AC-1);
- `verifyChecks` on a failed event with a HIL check run id writes it to
  `hilJudged` and replaces an earlier one; on a failed event without one it
  leaves the value (AC-1);
- a claim's state with `hilJudged` a number, with `null` and without the
  field validates, and one with a string there does not (AC-1);
- the transition of a `fail` result with failed tests `a` and `b` carries
  `failed_checks` with the HIL check and `failed_step: "a, b"`; that of an
  invalid output carries `failed_step: null`; that of a failed `test` check
  is as before (AC-4).

The review judges AC-5 by reading `tools/README.md`. No real board and no
real GitHub are involved: nothing here is checked on the rig.

The measure afterwards, read from the event store by the delivery
reflection and not by this PR's review: between two `chain.transition`
events of one issue that name the HIL check in `failed_checks`, a
`hil.result` event of that issue is recorded, and no chain is abandoned on
the HIL check with fewer HIL runs than counted failures.

## 7. Open decisions

None.
