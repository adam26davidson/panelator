# 170. A pending self-restart stops each chain drive at its next stage boundary

Status: written 2026-12-07 from the delivery-system design for issue #370;
specs derived from that design need no maintainer approval (design section
11). Marks no earlier text: the change brings the service loop in line with
[001-scheduler-core](../001-scheduler-core/spec.md) AC-17 and section 14 as
written ("restarts itself after the current stages finish"), and leaves
[104-pending-restart-is-downtime](../104-pending-restart-is-downtime/spec.md)
as it is (its section 2 left this change to #370).
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 4 (the chain with no human stops: every slot works while there is
eligible work) and section 10 ("Small work skips layers": a bug spec hangs
directly off a top design);
[001-scheduler-core](../001-scheduler-core/spec.md) AC-17 (a merge that
changes `tools/scheduler/` restarts the scheduler after the current stages
finish), AC-31 (SIGTERM lets in-flight stages finish, and the next start
resumes the claims) and section 14;
[104-pending-restart-is-downtime](../104-pending-restart-is-downtime/spec.md)
AC-2 and AC-3 (the pending interval is downtime; no claim is judged stalled
while it lasts).

## 1. Goal

> Amended by [345-batched-scheduler-self-restarts](../345-batched-scheduler-self-restarts/spec.md) AC-2: observing an ordinary update queues a serving batch rather than immediately setting the full-stop pending flag.

When a merge changes `tools/scheduler/` or `agents/`, the tick sets a
pending restart, and from then on it resumes and claims nothing. The restart
itself is requested only once no chain or standing agent is active. A chain
drive that goes from one stage straight into the next stays active the whole
time, so the restart waits until that chain reaches a wait or ends, and
every other slot stays empty meanwhile. On 2026-11-20 issue #199's chain ran
fix, verify, two reviews, merge, plan and implement in one drive after PR
#365 set the pending restart at 13:41:36Z; at 14:35:15Z the second slot had
been empty for 54 minutes with about 50 eligible issues. The wait has no
bound, and the scheduler runs the old code for all of it.

A stage boundary is already a safe point. `step()` writes the claim after
each stage's transition, `driveChain` checks its `isStopping` callback before
every step, and a new process resumes a claim found on disk from its stage
(spec 001 AC-31). The graceful stop of SIGTERM uses exactly this: the service
loop passes `() => this.#stopping`, so a stop lets the running stage finish
and hands the rest of the chain to the next start. This spec reuses that
stopping point for a pending restart: a chain drive stops after the stage it
is running, so the restart waits at most one stage of each active chain
(bounded by the stage's timeout), and the restarted process picks the chain
up at its next stage.

## 2. Out of scope

> Amended by [345-batched-scheduler-self-restarts](../345-batched-scheduler-self-restarts/spec.md) AC-4: existing claims may continue verify, review and merge during selective drain before the full admission stop, with the downtime boundary specified in AC-7.

- Claiming or resuming anything while a restart is pending. The tick's early
  return stays as it is; that rule is right (the issue says so).
- Interrupting a stage that is running. The wait is still the length of the
  one stage in flight, as spec 001 AC-17 says it should be.
- Standing agent runs. Each is one run, already bounded by its own timeout,
  and the tick starts none while a restart is pending.
- The SIGTERM path and `requestRestart` in `bin/scheduler.ts`: both stay as
  they are.
- Spec 104's downtime accounting: the pending interval is still recorded as
  `restart` downtime by the next process; it is only shorter now.

## 3. Acceptance criteria

- AC-1. Amended by [345-batched-scheduler-self-restarts](../345-batched-scheduler-self-restarts/spec.md) AC-4: the callback also inspects the current claim to fence non-serving steps during selective drain, while full drain retains the stop at every next boundary. **A drive stops at the next stage boundary.** Given a chain drive
  running a stage, when a tick sets the pending restart while that stage is
  in flight, then the stage finishes, its transition is applied and the claim
  is written as today, and the drive returns before starting the next stage:
  the `isStopping` callback the service loop passes to `driveChain` is true
  while the scheduler is stopping or a restart is pending. No run of the next
  stage is launched by this process. Test: a claim whose stage run the test
  holds open; a tick with `fastForward` reporting a change under
  `tools/scheduler/` sets the pending restart; the run is released; the drive
  returns with the claim on disk at the next stage, and the fake harness saw
  no run of that next stage.
- AC-2. **The restart follows at once.** Given AC-1's drive was the last
  active chain or standing agent, when it returns, then the restart is
  requested once, from the chain's completion when no tick is running or from
  the tick's end when one is (the existing two call sites, unchanged). Test:
  in AC-1's test, `requestRestart` is called exactly once after the drive
  returns, with no further stage run in between.
- AC-3. Amended by [345-batched-scheduler-self-restarts](../345-batched-scheduler-self-restarts/spec.md) AC-8: log selective as well as full restart handoffs and include the phase. **The hand-off is logged.** Given a drive returned because of the
  pending restart (its callback returned true for the restart, not for a
  stop, after a step whose status was `continue`), then the service log gets
  one line `{ kind: "restart-handoff", issue, stage }`, where `stage` is the
  stage the returned claim is in. A drive that ended, or returned on a wait
  (a pending check, a question, a postponement), writes no such line. Test:
  AC-1's test finds exactly one such line with the next stage's name; AC-4's
  control test finds none.
- AC-4. Amended by [345-batched-scheduler-self-restarts](../345-batched-scheduler-self-restarts/spec.md) AC-4: the unchanged-drive control excludes selective drain as well as full drain, while ordinary batching continues all steps. **Without a pending restart nothing changes.** Given no restart is
  pending, when a stage finishes with status `continue`, then the same drive
  goes on into the next stage, as today. Test (control): AC-1's set-up with
  `fastForward` reporting no change runs the next stage's run in the same
  drive.
- AC-5. **The restarted process takes the chain up at its next stage.**
  Given the claim AC-1 left on disk, when a new `Scheduler` over the same
  state directory ticks, then it starts that claim (it is in `startable`, no
  restart being pending in the new process) and its first run is the next
  stage's, not a repeat of the stage that finished. Test: after AC-1's test,
  a new `Scheduler` over the same deps ticks, and the fake harness's next run
  is the next stage's.
- AC-6. **A chain that reaches a wait is unchanged.** Given a pending
  restart, when an active chain's step returns `waiting` or `ended`, then the
  drive returns as today and the restart is requested as today. The existing
  test "claims nothing once a restart is pending and requests the restart
  from the idle tick (review fix 2, AC-17)" in `loop-1.test.ts` still passes
  unchanged.

## 4. Interfaces and files

- `tools/scheduler/src/service/loop.ts`: `#start` passes `driveChain` a
  callback that is true when `this.#stopping` or `this.#restartPending` is
  (AC-1), notes when it returned true for the restart alone, and on the
  drive's return writes the `restart-handoff` service-log line with the
  returned claim's stage when it did (AC-3). The comment above the tick's
  early return ("A pending self-update stops resuming and claiming...") gains
  that active chains stop at their next stage boundary. No other code path
  changes: `driveChain` in `src/chain/driver.ts` already checks the callback
  before every step and stops between stages (its test "stops between stages
  when asked to stop (AC-31)" in `driver-2.test.ts`), and `step()` already
  writes the claim after each transition.
- `tools/scheduler/test/loop-1.test.ts`: the tests of AC-1 to AC-5, beside
  the existing AC-17 restart test. The stage run is held open either through
  the fake harness of the loop harness (`test/helpers/loop-harness.ts`) or by
  an injected `driveChain` that calls the real `driveChain` with the callback
  it is given and deps whose stage run waits on a promise the test resolves;
  either way the callback under test is the one the service loop passes.
- No schema change: the service log's records are free-form `kind` lines.
- No sensitive path beyond `tools/scheduler/`, which every scheduler change
  touches.

## 5. Verification

- `pnpm test` from the repository root passes, with the new tests in
  `tools/scheduler/test/loop-1.test.ts` and the existing `driver-2.test.ts`
  AC-31 test and `loop-4.test.ts` spec 104 tests unchanged.
- After the merge and the scheduler's self-restart, the next merge that
  changes `tools/scheduler/` while a chain runs stage to stage shows in
  `log/service.jsonl` a `restart-handoff` line for that chain, followed by
  the `restart` line, within the length of the stage that was running at the
  merge; the restarted process's first ticks claim into the free slots and
  resume the handed-off chain at the stage the line names.

## 6. Open decisions

None.
