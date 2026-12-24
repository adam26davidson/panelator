# 126. The main-red block is held to the block bound, a pending check on main is read at a limited rate, and the end-to-end test asserts the freed slot

Status: written 2026-12-04 from the delivery-system design for issue #271;
specs derived from that design need no maintainer approval (design section 11).
Amends [060-out-of-scope-check-failure-blocks-on-main](../060-out-of-scope-check-failure-blocks-on-main/spec.md)
AC-2 and AC-7, each marked in this spec's PR as section 4 records (spec 039).
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 3 ("What happens while it waits": an issue that waits on something
outside the chain releases its slot so other work continues), section 4
(the bounds, and that every bound ends in a terminal state) and section 10
("Small work skips layers": a bug spec hangs directly off a top design);
[060-out-of-scope-check-failure-blocks-on-main](../060-out-of-scope-check-failure-blocks-on-main/spec.md)
section 1 ("A failure after the resume takes the same steps again, bounded
by `MAX_BLOCKS`; past that bound the chain runs as today, so every path
still ends", the sentence AC-1 here makes true for the main-red route),
AC-2 (the main-red block), AC-3 (the one re-run per head), AC-4 (the block,
its finding, comment and notification), AC-6 (where the bound is checked
today), AC-7 (the read of main's checks and its interval) and AC-10 (the
recorded chains);
[006-no-human-stops](../006-no-human-stops/spec.md) AC-6 (the bounds are
constants of the chain module; `MAX_BLOCKS` is one of them);
[101-out-of-scope-check-failure-costs-nothing](../101-out-of-scope-check-failure-costs-nothing/spec.md)
AC-2 and AC-3 (how the re-run is made) and AC-5 (the main-red block returns
nothing to the counters; unchanged);
[113-retried-chain-starts-from-closed-pr](../113-retried-chain-starts-from-closed-pr/spec.md)
(an abandoned spec or design chain's work is restored on a retry, which is
why reaching the terminal state loses no work);
[125-paths-block-ends-by-age](../125-paths-block-ends-by-age/spec.md) (the
other amendment of spec 060 AC-7, for the `paths` condition; unchanged, and
independent of this one);
[039-spec-pr-marks-superseded-text](../039-spec-pr-marks-superseded-text/spec.md)
(the marks).

## 1. Goal

Three gaps between spec 060 and its implementation are closed.

1. A spec- or design-track chain whose required check fails while `main` is
   red on the same check blocks at most `MAX_BLOCKS` (3) times in all. After
   that, the same failure takes the re-run and the fix as it did before
   spec 060, so the chain ends in review or in abandonment instead of
   blocking, filing a finding, commenting and notifying without end.
2. While a blocked chain waits for `main` to be green on a check, and that
   check is pending on main's head or has no run there, the scheduler reads
   main's checks for it at most once every five minutes, not on every tick.
3. The end-to-end test of the main-red block also shows that another issue
   is claimed in the slot the blocked chain gave up.

### What is wrong today (spec agent's reading of the code, 2026-12-04, main at 468d46d)

The issue cites line numbers from an earlier `main`; the code has moved and
the tests have been split into numbered files. The three gaps are all still
there.

**The main-red route has no bound.** `verifyChecks` in
`tools/scheduler/src/chain/machine.ts` (lines 858 to 866) returns `block(…,
{ kind: "main_green", … })` whenever the failed check's name is in
`event.main.failed` on the spec or design track. It does not read
`state.blocked.blocks`. `block()` (line 762) adds one to `blocks` and emits
a finding with `stops_pipeline: true`, a comment and an `infra`
notification every time. The only place that compares `blocks` with
`MAX_BLOCKS` is `outOfScopeVerdict` (line 602), which serves the fix
verdict of spec 060 AC-6. Spec 060 section 1 says the bound covers both
routes; AC-2's own text names no bound, which is how the gap passed review.

The cycle is real when a required test on `main` is flaky (the loop test of
issue #263 was one): the PR's check and main's check both fail, the chain
blocks; main's check is re-run or main moves and is green, the chain
resumes; the rebased head's check and main's check fail again, the chain
blocks again. Nothing ends it.

**A pending check on main is read on every tick.** `#blockHolds` in
`tools/scheduler/src/service/loop.ts` (lines 622 to 631) reads main's checks
for a `main_green` record when main's head differs from the record's
`checked_sha` (or from the condition's `main_sha` when there is none), or
when `BLOCK_RECHECK_S` has passed since `last_check`. After a read it sets
`checked_sha` to the head only when the check was settled there (`pending ?
rec.checked_sha : head`). A check that is pending on the head, or has no
run there, leaves `checked_sha` behind, so the head "differs" on every tick
and every tick calls `gh.checks` and `recordChecks`. With the default
`poll_interval_s` of 45 that is 80 reads an hour per record for as long as
the check does not settle; a check that never gets a run on that head (a
commit whose workflow was skipped, for example) keeps it going until `main`
moves. Spec 060 AC-7 asks for a read "at most once per `BLOCK_RECHECK_S`
per record", and its own first clause ("main's head differs from
`main_sha`"), read literally, would read on every tick once main has moved
at all. So the text needs to say what it means, as well as the code.

**The freed slot is not asserted end to end.** Spec 060 AC-10's first
chain asks that, after the block, "the loop claims a second issue in the
freed slot". The test (`tools/scheduler/test/e2e-7.test.ts`, "main red on
the same check: …", from line 210) builds a world with issue #7 only and
asserts that no claim is left. The claim of another issue is asserted only
in the loop's unit test (`tools/scheduler/test/loop-6.test.ts`, the `paths`
case that expects `first.claimed` to equal `[8]`). `chainWorld` has had a
`second` option (issue #8) and a `slots` option since spec 065, so the
world can now hold the second issue.

### The fix

1. **The bound is checked on the main-red route.** With `blocks` at
   `MAX_BLOCKS`, a check that fails on the PR and on `main` does not block.
   The history says so, and the step is the one spec 060 AC-3 gives when
   `main` is green on the check: one re-run per head, then the fix.
2. **The read of main's checks is paced by what the last read found.** The
   record keeps the head of the last read and whether the check was pending
   there. A head not yet read is read at once, as today. The same head is
   read again after `BLOCK_PENDING_RECHECK_S` (300 s) when the last read
   found the check pending or without a run, and after `BLOCK_RECHECK_S`
   (1800 s, unchanged) when it found the check failed.
3. **The first AC-10 chain runs in a world with a second issue** and one
   slot, and asserts that issue #8 is claimed while issue #7 is blocked.

*(agent's call)* At the bound the chain takes the re-run before the fix,
not the fix at once. Spec 060 section 1 says "the chain runs as today",
and today's path for a failed check on these tracks is spec 060 AC-3: one
re-run per head, then the fix. The re-run costs no agent run, and in the
case that makes the cycle real, a flaky test, it is the step most likely to
clear the failure. The fix that follows is the ordinary one. If it returns
the `out_of_scope` verdict, spec 060 AC-6 already counts it as a fix that
changed nothing at the bound, so the fix loop, the rescues and the terminal
state of design section 4 follow, and spec 113 restores the work if the
issue is retried. Other choices were considered and dropped: abandoning at
once at the bound would skip the re-run and the fix loop spec 060 promises;
a separate bound for the main-red route would let a chain block six times
and contradicts section 1, which names one bound for "the same steps".

*(agent's call)* The pacing keeps the first read of a new head immediate.
The issue suggests limiting every read by `last_check`. That is simpler (no
new field), but it would delay the read of a head `main` has just moved to
by up to the interval after any earlier read, and the resume of a blocked
chain "at once" when main moves and is green is what spec 060 AC-7 and its
tests ask for. Keeping the head of the last read on the record costs one
optional boolean and keeps that behaviour. The number of reads is then
bounded by how often `main` moves plus one per interval.

*(agent's call)* 300 seconds, in a new constant beside `BLOCK_RECHECK_S`.
`PENDING_WAIT_S` (60 s), which the issue names as an example, is less than
two ticks at the default interval, so it would halve the reads and bound
little. A chain blocked on `main` has already waited at least one CI run
and holds no slot, so noticing a green result up to five minutes later
costs nothing that matters; five minutes is 12 reads an hour per record
against today's 80. The constant is cheap to change. None of the three
decisions is costly to reverse, so no ADR is recorded (design section 3,
item 2).

## 2. Out of scope

- The value of `MAX_BLOCKS` and of `BLOCK_RECHECK_S`, what a block is (spec
  060 AC-4), what counts toward `blocks`, and spec 101 AC-5's returns:
  unchanged.
- The fix-verdict route (spec 060 AC-6) and its check of the bound:
  unchanged.
- The board gate's blocks (spec 070 AC-3 and AC-5). The missing-workflow
  block is not held to `MAX_BLOCKS` (spec 125 section 1 records this) and
  the board block does not count; both are left as they are.
- The `paths` and `board` conditions in `#blockHolds`, and spec 125's
  resume by age: unchanged. Spec 125's implementation changes the `paths`
  branch of the same function and the same schema; the two changes do not
  depend on each other and may land in either order.
- A `main_green` record whose check never gets a run on main's head still
  waits until `main` moves. This spec limits what the wait costs; it does
  not end the wait.
- The watcher of main's checks (`watchMainChecks`, spec 008 AC-4 and spec
  036), which makes its own read each tick when `ci_failure_main` has a
  subscriber: unchanged.
- The issue track: a failed check on an implementation PR starts a fix as
  today, whatever `main` reports.
- The other chains of spec 060 AC-10 and their tests: unchanged.
- `docs/delivery-system-design.md` beyond its `## Children` section, and
  `docs/charter.md`: not touched.

## 3. Acceptance criteria

"Given" states use the unit tests of `tools/scheduler/test/chain.test.ts`
and `loop-6.test.ts` and the recorded worlds of
`tools/scheduler/test/helpers/e2e-routes.ts`. *Blocks* is
`state.blocked?.blocks ?? 0`, the count spec 060 AC-4 keeps in the ledger.
*Main's head* is the SHA of `origin/main` after the tick's fetch. For a
`main_green` record, a read finds its check *pending* when the check has no
run on the head or its run is not completed, *failed* when the run is among
the summary's failed runs, and *green* otherwise (the three cases
`#blockHolds` tells apart today).

- AC-1. **At the block bound, a check that also fails on main does not
  block.** Given a `checks` event with `status: "failed"`, `log` naming
  check `<name>` and `main.failed` containing `<name>`, on the spec or
  design track, with blocks at or above `MAX_BLOCKS`, when the machine
  processes it, then the state's stage is not `blocked`, `blocks` is
  unchanged, and the actions hold no `finding`, `comment`, `notify` or
  `block`. The step is the one spec 060 AC-3 (as amended by spec 101) gives
  for the same event without the match on `main`:
  - given `state.checkRerun` is not the PR's head SHA and the event carries
    `failedId`, then the re-run of AC-3: `checkRerun` is set to the head,
    the history gains `check <name> failed; re-run requested once`, and the
    actions are `rerun_check` and the `wait`, exactly as AC-3 has them;
  - otherwise the fix runs as AC-3 has it (the whole excerpt as `fixInput`,
    the fix counted as any fix), and the history gains the entry of spec
    056 AC-2 followed by the line `check <name> also fails on origin/main
    <sha>; block bound reached (<MAX_BLOCKS> blocks), so the fix runs`.

  What follows is unchanged: a fix that returns the `out_of_scope` verdict
  at the bound is counted as a fix that changed nothing (spec 060 AC-6),
  and the fix bound, the rescues and the abandonment follow as for any
  failed check.
- AC-2. Amended by [404-main-red-blocks-implementation-pr](../404-main-red-blocks-implementation-pr/spec.md) AC-2 and AC-3: on the issue track main and blocks are read too; below the bound the chain blocks, and at the bound the fix runs with the bound's history line. **Below the bound nothing changes.** Given the event of AC-1 with
  blocks below `MAX_BLOCKS`, then the step is the block of spec 060 AC-2
  and AC-4 as on `main` today: the same history lines, the same four
  actions in the same order, `blocks` one higher. Given blocks is
  `MAX_BLOCKS - 1`, then this block is the last: the state carries `blocks`
  equal to `MAX_BLOCKS`, and the next such event after the resume is
  AC-1's. Given the issue track, then the fix runs as today and neither
  `main` nor `blocks` is read. The existing chain tests of spec 060 AC-2
  and spec 101 AC-5 pass unchanged.
- AC-3. Amended by [424-no-fix-or-rescue-for-a-check-failing-on-main](../424-no-fix-or-rescue-for-a-check-failing-on-main/spec.md) AC-6: for a main_green condition that carries tests the read is of main's latest HIL run, at most once per BLOCK_RECHECK_S. **The read of main's checks for a `main_green` record is paced by
  the last read.** Given a `blocked/<issue>.json` record with a
  `main_green` condition, when a tick tests it against main's head, then
  the loop calls `gh.checks` (and `recordChecks`) for the record only when
  one of these is true:
  - (a) the record has no `last_check` (no read was made yet);
  - (b) main's head is not the record's `checked_sha` (the head was not
    read yet);
  - (c) main's head is `checked_sha`, the record's `check_pending` is true,
    and at least `BLOCK_PENDING_RECHECK_S` (300 s) have passed since
    `last_check`;
  - (d) at least `BLOCK_RECHECK_S` (1800 s) have passed since `last_check`.

  Given none is true, then no read is made, the record is not written, and
  the condition does not hold. Given a read is made and the condition does
  not hold, then the record is written with `last_check` the time of the
  read, `checked_sha` main's head (whatever the read found) and
  `check_pending` true when the read found the check pending and false when
  it found it failed. Given the read finds the check green, then the
  condition holds and spec 060 AC-7's resume follows unchanged. The
  intervals are wall-clock time, as `BLOCK_RECHECK_S` is today. So for one
  head of `main`, a record causes one read at once, then at most one per
  `BLOCK_PENDING_RECHECK_S` while the check is pending there and at most
  one per `BLOCK_RECHECK_S` once it has failed there.
- AC-4. **A record written before the change is read correctly.** Given a
  record without `check_pending` (written by the code on `main` today,
  where `checked_sha` is the head of the last read that found the check
  settled, or absent), when a tick tests it, then AC-3 applies with
  `check_pending` taken as false: a head other than `checked_sha` (which
  includes a head whose check was pending under the old code, and a record
  with no `checked_sha`) is read at once by (b), and a head equal to
  `checked_sha` waits `BLOCK_RECHECK_S` by (d). `check_pending` is an
  optional boolean of `BlockedRecord` and of `schemas/scheduler/blocked.json`;
  a record without it stays valid.
- AC-5. **The pending case is tested.** `loop-6.test.ts` drives, with the
  harness's settable clock and its `checkRoute` world counting the reads:
  - a `main_green` record whose check is `in_progress` on main's head: the
    first tick reads once; a tick `BLOCK_PENDING_RECHECK_S - 1` seconds
    later reads nothing; a tick at `BLOCK_PENDING_RECHECK_S` reads once
    more and the record is still there with `check_pending` true and
    `checked_sha` main's head; the check then completes with success and a
    tick `BLOCK_PENDING_RECHECK_S` later resumes the issue;
  - the same with no run of the check on main's head (the mocked route
    returns no check runs): the same counts, so a check that never reports
    is read once per `BLOCK_PENDING_RECHECK_S` and never per tick;
  - main moves while the check is pending on the old head: the next tick
    reads the new head at once, whatever `last_check` is;
  - a record as the old code left it (`last_check` set, `checked_sha`
    absent, no `check_pending`): the next tick reads once.

  This test fails on `main` before the change (the second tick reads
  again). The existing AC-7 loop tests (the `BLOCK_RECHECK_S` case, "a
  pending check on main does not resume", the `paths` cases and the slot
  order) pass unchanged.
- AC-6. Amended by [282-notices-that-ask-nothing-are-records](../282-notices-that-ask-nothing-are-records/spec.md) AC-1: the block sends no `infra` notification, so the remaining assertions for issue #7 no longer include one. **The main-red end-to-end chain asserts the freed slot.** Given the
  first recorded chain of spec 060 AC-10 (`e2e-7.test.ts`, "main red on the
  same check: …"), then its world holds a second open, eligible issue (#8,
  through `chainWorld`'s `second` option) and `slots: 1`, and the test
  asserts, after issue #7 blocks and while `blocked/7.json` exists and no
  claim for #7 does, that the loop claimed issue #8: a claim file for #8,
  or a stage run on issue #8's branch, written by a tick that ran with the
  one slot. How issue #8's chain is scripted to give the slot back (it may
  finish, pause or be released) is the plan's choice; the test's remaining
  assertions for issue #7 stay: one finding, one comment, one `infra`
  notification and no re-run at the block, then after main moves and is
  green the resume, a rebased head, and the ledger with `blocks` 1,
  `specRescues` 0 and `rescues` 0. Assertions that count every stage run
  or every merge request in the world may be narrowed to issue #7's.
- AC-7. **The bound is shown end to end.** A recorded world drives a
  spec-track chain with `blocks` at `MAX_BLOCKS` in the ledger (seeded as
  the existing third chain of spec 060 AC-10 seeds it) whose PR's `test`
  check fails and fails on main's head too, and asserts: no
  `blocked/7.json`, the claim kept, no finding in the queue and no comment
  saying the PR waits for `main`, one re-run request for the head, and,
  with the re-run failing again, a `fix` run. This test fails on `main`
  before the change (the chain blocks a fourth time). `chain.test.ts`
  covers AC-1's two cases, AC-2's last block at `MAX_BLOCKS - 1`, the
  design track, and the issue track.

## 4. Amendments to earlier specs

Each is a mark in this spec's PR (spec 039); the earlier text stays after
it.

- Spec 060 AC-2: `Amended by
  [126-main-red-block-bound-and-pending-main-read](../126-main-red-block-bound-and-pending-main-read/spec.md)
  AC-1: with blocks at MAX_BLOCKS the chain does not block; the re-run and
  the fix of AC-3 follow.`
- Spec 060 AC-7: `Amended by
  [126-main-red-block-bound-and-pending-main-read](../126-main-red-block-bound-and-pending-main-read/spec.md)
  AC-3: a head of main not yet read is read at once, the same head again
  after 300 s while its check is pending and after BLOCK_RECHECK_S once it
  failed.`

Spec 060 section 1 is not marked: its sentence about `MAX_BLOCKS` is the
one AC-1 makes true. Spec 060 AC-10 is not marked: its first chain already
asks for the second claim, and AC-6 here makes the test assert it; AC-7's
world is a new chain beside AC-10's, not a change to them. Spec 060 AC-4
and spec 101 AC-5 are not marked: a block is what they say it is, and this
spec only changes when one happens.

## 5. Interfaces and files

- `tools/scheduler/src/chain/machine.ts`: `verifyChecks` compares
  `state.blocked?.blocks ?? 0` with `MAX_BLOCKS` before the main-red block
  and, at the bound, falls through to the re-run and the fix with AC-1's
  history line. No new constant, state field, event or action.
- `tools/scheduler/src/service/loop.ts`: `BLOCK_PENDING_RECHECK_S = 300`,
  exported beside `BLOCK_RECHECK_S`; the `main_green` branch of
  `#blockHolds` applies AC-3 and AC-4.
- `tools/scheduler/src/state/blocked.ts`: `BlockedRecord` gains
  `check_pending?: boolean`; the comment on `checked_sha` says it is the
  head of the last read.
- `schemas/scheduler/blocked.json`: the optional boolean `check_pending`,
  regenerated or edited as the schema tooling does for the record's other
  fields.
- `tools/scheduler/test/chain.test.ts` (AC-1, AC-2),
  `tools/scheduler/test/loop-6.test.ts` (AC-5),
  `tools/scheduler/test/e2e-7.test.ts` (AC-6, AC-7), and
  `tools/scheduler/test/helpers/e2e-routes.ts` only if the second issue
  needs something `chainWorld` does not offer yet. A new case may go in
  another numbered file of the same family (`e2e-<n>`, `loop-<n>`) where
  that fits how the repository splits its test files.
- `specs/060-out-of-scope-check-failure-blocks-on-main/spec.md` AC-2 and
  AC-7: the marks of section 4.
- `docs/delivery-system-design.md`: this spec under `## Children`.

`tools/scheduler/` is a sensitive path; the security review
applies to the implementation PR (spec 006 AC-9). The change makes an
existing bound apply to a route that escaped it and lowers how often one
read is made. It adds no route that spends less than today, and it does not
change the sensitive-path list, the security review criteria or
instructions, what routes a sensitive diff to the security review, that
both reviews must approve, or that a sensitive path must be listed in the
spec.

## 6. Verification

- `pnpm install --frozen-lockfile` then `pnpm test` from the repository
  root pass, and `pnpm -F @panelator/scheduler typecheck` is clean, with
  the tests of section 5 added.
- AC-5's first case and AC-7's chain fail on `main` before the change and
  pass after it. AC-6's assertion of the claim of issue #8 passes with no
  change to the scheduler's source (the loop already claims it); it is the
  test that was missing.
- `grep -n "MAX_BLOCKS" tools/scheduler/src/chain/machine.ts` prints the
  constant, its use in `outOfScopeVerdict` and its use in `verifyChecks`.
- `grep -n "BLOCK_PENDING_RECHECK_S" tools/scheduler/src/service/loop.ts`
  prints the constant and its use in `#blockHolds`.
- Live check after deploy: for a `main_green` record whose check is pending
  on main's head, `last_check` in `blocked/<issue>.json` advances no more
  often than every five minutes; an issue whose ledger shows `block 3/3`
  and whose check fails on `main` too shows a `rerun-check` and then a fix
  run in the service log, and no fourth `blocked` record.

## 7. Open decisions

None.
