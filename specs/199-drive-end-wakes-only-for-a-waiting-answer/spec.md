# 199. A chain's drive that ends wakes the loop only when an answered question is waiting for a running slot

Status: written 2026-12-09 from the delivery-system design for issue #418;
specs derived from that design need no maintainer approval (design section
11). Amends no earlier criterion and marks no earlier spec: the wake on every
drive end was never specified (spec 007 names `wake()` for a Telegram answer
only), and this spec keeps what
[007-telegram-channel](../007-telegram-channel/spec.md) AC-9 asks of a
Telegram answer, that its resume takes the next free running slot at once.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 ("Small work skips layers": a bug spec hangs directly off a top
design) and section 8 ("Telegram": the system wakes and responds
immediately on a reply);
[007-telegram-channel](../007-telegram-channel/spec.md) AC-9 (a Telegram
answer wakes the loop, and the resume then takes the next free slot ahead of
the shortlist);
[016-fair-slot-scheduling](../016-fair-slot-scheduling/spec.md) AC-1 (an
answered question resumes first);
[120-loop-tests-wait-on-scheduler-state](../120-loop-tests-wait-on-scheduler-state/spec.md)
(loop tests wait on the scheduler's state, never on a fixed sleep).

## 1. Goal

With Telegram connected, a chain waiting on CI no longer keeps the loop
busy. The loop sleeps `poll_interval_s` between ticks as it does with
Telegram off, and a held chain waiting on its checks is asked about them once
a tick, not every 1.6 to 2.6 seconds. The one case the wake on a drive's end
exists for is kept: when an answered question could not resume because every
running slot was taken, the drive that frees a slot wakes the loop, so the
answer takes that slot at once.

### What happens today (spec agent's reading of the issue and the code, 2026-12-09)

`Scheduler.#start` (`tools/scheduler/src/service/loop.ts`) drives a claim and,
in the drive's `finally`, calls `if(d.telegram)this.wake();` whatever the
drive's outcome. `wake()` sets `#wakeRequested`, so `run()` skips its sleep
(or cuts it short) and ticks again. A claim in stage `verify` whose checks are
pending gets a `checks` event with status `pending`; the machine's action is a
`wait` of `PENDING_WAIT_S` (60 s), which is shorter than `POSTPONE_WAIT_S`, so
the driver sets no `postponedUntil` and returns `waiting` with the claim kept.
The next tick finds the claim startable again, drives it, the checks are still
pending, the drive ends, and the loop is woken again. Each pass costs at least
one GitHub check-runs request per waiting chain: the issue counts 632 ticks in
one hour and a `checks` transition after every tick.

The wake was added with the Telegram channel (spec 007, PR #31) so that an
answer that could not resume for want of a running slot resumes as soon as a
drive ends. Spec 007 AC-9 asks that a Telegram answer wake the loop and that
its resume then take the next free slot; it asks nothing of other drive ends.
`#handlePaused` already leaves a record marked `resuming` in place when no
slot is free (`if (!slotFree ...) return false`), and the next tick retries it.

## 2. Out of scope

- The wake of a Telegram answer itself (`telegram/answers.ts`, the `confirmed`
  handler's `this.wake()`) and the wake of `stop()`: unchanged.
- How often a waiting chain is asked about its checks beyond "once a tick":
  `PENDING_WAIT_S`, `POSTPONE_WAIT_S` and the machine's `verify` transitions
  are unchanged, and no per-chain floor between drives is added (the cause is
  the wake, and removing it restores the tick cadence).
- Telegram off: there is no wake on a drive's end today and none is added.
- The issue-comment answer path's latency: a comment answer found by a tick
  with no free slot is marked `resuming` and then behaves like a Telegram
  answer waiting for a slot (AC-2), which is what the code does today.
- GitHub rate-limit accounting, the tick log's format, the `checks`
  transitions the driver records, and the growth of `service.jsonl`: they
  shrink with the tick count and are otherwise unchanged.
- Chains unblocked by spec 060 AC-7, standing agents and the shortlist: a
  drive's end does not wake the loop for them, as it does not with Telegram
  off; they take a free slot at the next tick.

## 3. Acceptance criteria

- AC-1. **A drive that ends while no answer waits for a slot does not wake
  the loop.** Given Telegram connected (`deps.telegram` set) and a held claim
  whose drive returns with the claim still held (a chain waiting on pending
  checks, a postponed chain, or any other drive end), and given the last tick
  left no answered question waiting for a running slot (AC-3), when the drive
  ends, then `wake()` is not called and the run loop's next step after the
  tick is its sleep of `poll_interval_s * 1000` ms, as with Telegram off. The
  same holds for a drive that throws (a chain error or a transient failure)
  and for a drive that ends its chain (released, paused, blocked).
- AC-2. **A drive that ends while an answer waits for a slot wakes the
  loop.** Given Telegram connected and a tick that left an answered question
  waiting for a running slot (AC-3), when any chain's drive ends (whatever
  its outcome), then the loop is woken exactly as today: a tick starts at
  once if none is in progress, otherwise one more runs right after the
  current one, and the waiting answer's resume takes the freed slot ahead of
  the shortlist (spec 007 AC-9, spec 016 AC-1).
- AC-3. **What counts as an answer waiting for a slot.** The scheduler keeps
  one in-memory flag, set from what each tick found. A tick that reaches the
  handling of paused records (after its early return for a stop or a pending
  restart) first clears the flag, then sets it when, for want of a free
  running slot (`this.active < slots` false):
  - `#handlePaused` leaves a record marked `resuming` in place (the record
    was already `resuming`, or the tick's own read of the issue's comments
    just marked it `resuming`), a capability answer excepted, which needs no
    slot; or
  - a claim carrying an `answered` pending event (a resume a crash
    interrupted) is not started.

  A record left in place for any other reason (its Telegram acknowledgement
  waiting on the update offset, the issue closed, a crash mid-pause) does not
  set the flag. A tick that returns before that step leaves the flag as it
  was. The flag is not persisted: after a restart it starts cleared, and the
  first tick sets it as above.
- AC-4. **The loop cannot spin on the flag.** Given the flag set and a drive
  that ends, then the woken tick either resumes the waiting answer into the
  freed slot (its handling of paused records runs before any held claim is
  started), clearing the flag, or finds the slot taken again and keeps it set
  for the next drive's end; a woken tick that finds a free slot and still
  cannot resume the answer (the acknowledgement gate above) clears the flag.
  So a chain waiting on CI is driven at most once per tick of the regular
  cadence plus once per answer that was waiting for a slot.
- AC-5. Amended by [346-verify-and-merge-without-running-slots](../346-verify-and-merge-without-running-slots/spec.md) AC-7: the cadence test observes a real pending verify step and check read instead of fake-drive calls. **A test drives a chain that stays pending with Telegram present.**
  Given the loop harness of `tools/scheduler/test/helpers/loop-harness.ts`
  with `slots: 1`, a Telegram channel set on `deps.telegram`, one held claim
  in stage `verify`, a fake drive that counts its calls and returns the claim
  unchanged at once (the chain stays waiting), `s.tick` wrapped to count
  ticks (and to call `s.stop()` from the third tick, so the test ends on the
  code before this spec instead of spinning), and a `deps.sleep` stub that
  records its argument, the tick count and `s.active` at its first call, then
  calls `s.stop()` and resolves, when `s.run()` runs to its end, then: the
  first `deps.sleep` call came after exactly one tick, with
  `poll_interval_s * 1000`, and with `s.active` 0 (the drive had already
  ended, which is the case the issue shows); and the drive ran once. On the
  code before this spec the test fails: the drive's end inside the first
  tick requests a wake, the loop skips its sleep and a second tick drives
  the chain again. The test waits on the run's end and on the scheduler's
  state, never on a fixed sleep (spec 120).
- AC-6. **A test keeps the wake for an answer waiting on a slot.** Given the
  same harness with `slots: 1`, Telegram set, a held claim (issue 3) whose
  fake drive waits on a gate the test holds, and `s.wake` replaced by a
  counting spy (the tests call `s.tick()` directly and never `s.run()` or
  `s.stop()`), when a first tick starts issue 3's drive, a paused record for
  issue 7 marked `resuming` with an answer is written, a second tick runs (it
  leaves the record in place: no slot is free), and the test then opens the
  gate and waits for the drive to settle (`settled(s)`), then the wake spy
  was called once, and a third tick resumes issue 7. Given the same steps
  with no paused record written, the spy was not called.

## 4. Interfaces and files

- `tools/scheduler/src/service/loop.ts`: a private flag on `Scheduler` (for
  example `#answerAwaitsSlot`), cleared and set by `tick()` and
  `#handlePaused` as AC-3 says; `#start`'s `finally` calls `this.wake()` only
  when `d.telegram` is set and the flag is set (AC-1, AC-2). `wake()`,
  `run()`, `stop()` and the `DriveFn` signature are unchanged.
- `tools/scheduler/test/loop-wake-on-drive-end.test.ts` (new): the tests of
  AC-5 and AC-6.
- `tools/scheduler/test/helpers/loop-harness.ts`: only if a test needs a
  helper it lacks (for example a Telegram channel stub for `deps.telegram`);
  existing helpers keep their behaviour.

No schema, configuration key, state file or log record is added or changed.

## 5. Verification

- `pnpm test` from the repository root passes, including the new
  `tools/scheduler/test/loop-wake-on-drive-end.test.ts` and the existing loop
  tests (`loop-2.test.ts`'s "leaves a resume the record holds when no slot is
  free, and retries it next tick" and "wake interrupts the watchdog sleep
  without waiting for its timer" among them) unchanged.
- The AC-5 test fails on the code before this spec, which the implement
  stage shows by running it before its change to `loop.ts`.
- After the change is deployed, the tick lines in
  `~/.local/state/panelator-scheduler/log/service.jsonl` per hour return to
  the 45 to 95 range of the hours before #409 while a chain waits on CI with
  Telegram connected (an observation, not a test).

## 6. Open decisions

None.
