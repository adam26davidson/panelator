# 336. A liveness check counts a host suspend that landed earlier in its own tick

Status: written 2026-12-20 from the delivery-system design for issue #756;
specs derived from that design need no maintainer approval (design section
11). Amends
[164-wake-detection-covers-the-tick](../164-wake-detection-covers-the-tick/spec.md)
section 2 (its exclusion of liveness inside the tick), AC-1, AC-3 and AC-4,
and [100-host-outage-pauses-scheduler](../100-host-outage-pauses-scheduler/spec.md)
AC-6 (where the loop detects a sleep), each marked as section 4 records. Both
specs are built, so the marks apply now.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 ("Small work skips layers": a bug spec hangs directly off a top
design); [ADR 0015](../../docs/decisions/0015-host-outage-pauses-scheduler.md)
(a host that is off or asleep spends no issue's bounds or claim);
[100-host-outage-pauses-scheduler](../100-host-outage-pauses-scheduler/spec.md)
AC-6 (liveness counts running time only);
[164-wake-detection-covers-the-tick](../164-wake-detection-covers-the-tick/spec.md)
AC-1 to AC-4 (the checks that find a suspend by comparing the wall clock with
the monotonic clock).

## 1. Goal

A claim is never released by liveness because the host was asleep, also when
the suspend lands inside the tick that judges the claim.

### What is wrong today

`Scheduler.run()` in `tools/scheduler/src/service/loop.ts` compares the clocks
after `tick()` returns and after the sleep (spec 164), and only then calls
`host.recordSleep`. The tick judges idle claims in `#liveness`, which reads
`d.now()` and `host.downtimeMs(last, now)`. When the host is suspended after
the tick began and before that reading, `now` is the time after the wake and
the downtime log does not hold the suspend yet, so the sleep counts as idle
time. Before the reading the tick fetches origin, calls GitHub and sweeps
volumes, and `#liveness` itself makes two GitHub requests for the claim; a
suspend can land in any of them. A claim idle for one hour, in a tick that a
three-hour suspend interrupts, is released as four hours idle: its pull
request is closed and the claim dropped. Spec 164 section 2 left this open as
a separate change.

### The fix

`#liveness` compares the clocks itself, after its GitHub reads and just before
it judges the claim, and records a suspend it finds. It then judges the claim
as of the moment it read the clocks.

*(agent's call)* The check sits at each judgement and not once before the
liveness loop, because the requests made for each claim are themselves long
enough to hold a suspend. Taking the judgement's `now` from the check's own
reading closes the last gap: what passes while the check saves the interval
and refreshes the token is not yet known to be running time, so it is not
counted.

## 2. Out of scope

> Amended by [505-downtime-windows-check-the-clocks-first](../505-downtime-windows-check-the-clocks-first/spec.md) AC-4: verify pending, the refusal window, an outage's age and a paths block's age take the judgement check themselves, so the first bullet no longer holds.

- The other windows that subtract downtime: verify pending (spec 100 AC-7),
  an outage's age (spec 100 AC-8) and a paths block's age (spec 125). They
  read the downtime log where they do today, and see a suspend once a check
  has recorded it.
- The threshold. A suspend of one poll interval or less is still not reported
  (spec 164 section 2).
- A `tick()` called outside `run()` (the service's `--once` option, and tests
  that call it directly). It has no clock references and judges liveness as
  today.
- A tick that judges no claim. It makes no check of its own, and a suspend in
  it is reported when it returns, as today.
- `livenessGate`, the liveness window, which claims are exempt, and the
  `liveness-released` line's fields.

## 3. Acceptance criteria

Terms. `interval`, `wall()`, `mono()` and *tick span* are spec 164 section
3's. The *references* are the pair of readings that the last check to move
them set; `run()` sets the first pair when it starts. The *liveness check* is
the comparison this spec adds. The liveness window is two hours in the
examples, and `interval` is 60 000 ms.

- AC-1. **A suspend earlier in the tick is counted.** Given `run()` and a
  claim with no run whose last activity is one hour before the tick starts,
  when the wall clock advances by 10 800 000 ms and the monotonic clock by
  2 000 ms during that tick's `fetchOrigin`, then before the claim is judged
  the service log gains `{ kind: "resumed", slept_ms: 10798000, during:
  "tick" }`, `host.recordSleep(10798000)` is called and the GitHub token is
  refreshed, each once in the whole tick span; the claim is kept, the tick's
  `released` is empty and no `liveness-released` line is written.
- AC-2. **A suspend in the claim's own GitHub reads is counted.** Given the
  same claim, when the same advance happens while `#liveness` awaits the
  issue's activity (`issueActivityAt`), the last of its reads, then the
  outcome is AC-1's.
- AC-3. **The claim is judged as of the check's reading.** `#liveness` uses
  the liveness check's `wall()` reading as its `now`, for the gate, for
  `host.downtimeMs` and for the `liveness-released` line. Given AC-1's world
  in which, in addition, the wall clock advances by a further 10 800 000 ms
  with the monotonic clock still while the liveness check awaits the token
  refresh, then the claim is kept, and the second suspend is reported by the
  next check (here the one after the tick returns) as its own `resumed` line
  with `during: "tick"` and `slept_ms` 10800000.
- AC-4. Amended by [505-downtime-windows-check-the-clocks-first](../505-downtime-windows-check-the-clocks-first/spec.md) AC-3: a liveness check that finds no suspend while another check's report is in flight waits for that report. **A liveness check moves the references only when it reports.** It
  compares the clocks with the references as spec 164's checks do. When the
  wall advance less the monotonic advance exceeds `interval`, it sets its
  readings as the new references before it awaits anything, then reports as
  in AC-1. Otherwise it writes nothing, calls nothing and leaves the
  references as they were, so the check after the tick measures the whole
  tick span as today. Given one judged claim and `interval` 60 000, with the
  monotonic clock still:
  - a suspend of 3 600 000 ms before the liveness step and one of
    7 200 000 ms after it in the same tick give two `resumed` lines with
    `during: "tick"`, with `slept_ms` 3600000 and then 7200000;
  - a suspend of 40 000 ms before the liveness step and one of 40 000 ms
    after it give one `resumed` line, written after the tick returns, with
    `slept_ms` 80000.
- AC-5. **An overrun is still logged.** Given a tick that ran past `interval`
  on the monotonic clock and in which a liveness check reported a suspend,
  then `tick-overran` is written after the tick returns, with `ms` the tick's
  whole monotonic advance, and follows the liveness check's `resumed` line. A
  suspend found only by the check after the tick keeps spec 164 AC-4's order.
- AC-6. **Running time still expires a claim.** Given `run()` and a claim with
  no run whose last activity is three hours before the tick starts, when the
  wall clock advances by 3 600 000 ms with the monotonic clock still during
  `fetchOrigin`, then the claim is released by liveness in that tick, and its
  `liveness-released` line has `idle_ms` 10800000 and `downtime_ms` 3600000.
  Given no suspend, the release and its line are as today.

## 4. Amendments to earlier specs

- [164-wake-detection-covers-the-tick](../164-wake-detection-covers-the-tick/spec.md)
  section 2 is marked with AC-1: the liveness check inside the interrupted
  tick counts the suspend, so the second bullet no longer holds. Its AC-1 is
  marked with AC-1: a suspend that a liveness check finds is reported there
  and not again when the tick returns. Its AC-3 is marked with AC-4: a
  liveness check that reports a suspend ends one span and starts the next
  inside the tick, and one that finds none leaves the references alone. Its
  AC-4 is marked with AC-5: such a `resumed` line precedes `tick-overran`.
- [100-host-outage-pauses-scheduler](../100-host-outage-pauses-scheduler/spec.md)
  AC-6 is marked with AC-1: the `resumed` detection also runs inside the tick,
  before each liveness judgement.

Spec 164 AC-2, AC-5 and AC-6 are not marked. AC-2 is about the sleep. AC-5's
fixture has no claim, so no liveness check runs in it. AC-6's reading of a
silence holds: the `resumed` line still ends it.

## 5. Interfaces and files

- `tools/scheduler/src/service/loop.ts`:
  - the references move from locals of `run()` to a private field, set when
    `run()` starts and cleared when its loop ends, so a `tick()` outside
    `run()` finds none;
  - `run()`'s local `check` becomes a private method that the loop and
    `#liveness` share. It returns its `wall()` reading, and for the liveness
    check it leaves the references in place when nothing is reported (AC-4).
    With no references it returns `d.now()`'s time and does nothing else;
  - `#liveness` calls it after `issueActivityAt` and before `livenessGate`,
    and builds its `now` from the reading (AC-3).

  `HostMonitor` needs no change: `recordSleep` puts the interval in the
  in-memory log that `downtimeMs` reads before it awaits the save, so a save
  that fails, logged as today, does not hide the suspend from the judgement.
- `tools/scheduler/test/loop-8.test.ts`: the tests for AC-1 to AC-6, with a
  real `tick()` under `run()`, a claim on disk, and the clocks moved inside
  `fetchOrigin`, `issueActivityAt`, `refreshToken` and a step after liveness.

The tests that pin spec 164 AC-1, AC-3 and AC-4 (in the same test file) and
spec 100 AC-6 replace the tick or move the clocks outside it, so no existing
assertion becomes false.

The scheduler's directory is a sensitive path (process-spec section 5), so the
implementation PR gets the security review. Nothing here changes what that
review or the restart on merge checks.

## 6. Verification

- `pnpm test` passes with the tests of section 5, which CI's required `test`
  check runs.
- The implement stage runs the new tests of AC-1, AC-2 and AC-3 against the
  unchanged `loop.ts` once and reports in the pull request that they fail
  there, with the claim released.
- The review checks by reading that `#liveness` awaits nothing between the
  check's return and `livenessGate`, and that no other `now` is read for the
  judgement.

## 7. Open decisions

None.
