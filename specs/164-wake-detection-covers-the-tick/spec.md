# 164. The loop's wake detection covers the tick as well as the sleep, and a tick that runs past the interval is logged

Status: written 2026-12-07 from the delivery-system design for issue #351;
specs derived from that design need no maintainer approval (design section
11). Amends
[064-disk-sweep-and-infra-health](../064-disk-sweep-and-infra-health/spec.md)
AC-5 (the service log lines infra health reads, and its prompt's description
of them), which carries a mark (section 4); spec 064 is built, so the mark
applies now.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 ("Small work skips layers": a bug spec hangs directly off a top
design); [001-scheduler-core](../001-scheduler-core/spec.md) AC-4 (a wake
from sleep is detected by comparing the wall clock with the monotonic
clock, and the next poll runs within one interval);
[100-host-outage-pauses-scheduler](../100-host-outage-pauses-scheduler/spec.md)
AC-6 (the `resumed` detection in `run()` records a `sleep` downtime interval,
and liveness counts running time only);
[064-disk-sweep-and-infra-health](../064-disk-sweep-and-infra-health/spec.md)
AC-5 (infra health reads the last 24 hours of the service log).

## 1. Goal

A silence in the service log can be told apart from its own record: a host
suspend leaves a `resumed` line wherever in the loop it landed, and a tick
that ran for longer than one poll interval leaves a line with how long it
ran. A silence that ends with neither is then known not to be a suspend or a
slow tick that finished.

### What is wrong today

`Scheduler.run()` in `tools/scheduler/src/service/loop.ts` sets `lastWall`
and `lastMono` after `await this.tick()` returns and compares them after
`d.sleep(intervalMs)`. Only the sleep is measured. A tick fetches origin,
calls GitHub and launches runs, and can take minutes; a suspend that lands
while a tick is in flight is never reported, its time is not recorded as
`sleep` downtime (spec 100 AC-6), and the GitHub token is not refreshed after
it. Nothing records how long a tick ran either, so a multi-hour silence is
indistinguishable from a tick that hung and then finished.

Live case: on 2026-11-19 the service log's last tick before a silence is
10:50:47Z and the next 14:28:12Z, with no `stopped`, `restart` or `resumed`
line between them; three silences of about 17 minutes on 2026-11-18/19 have
none either. `log/service.jsonl` holds 11 `resumed` lines in all, none on
those two days, so the detection works when a suspend falls in the sleep. The
infra-health sweep at 14:28Z had to ask the maintainer to read journalctl.

## 2. Out of scope

> Amended by [336-liveness-counts-a-suspend-in-its-tick](../336-liveness-counts-a-suspend-in-its-tick/spec.md) AC-1: a liveness check counts a suspend that landed earlier in its own tick, so the second bullet no longer holds.

- A tick that never returns. It writes no line under this spec; a silence
  that is still going on, or that ends in a `stopped` or restart line with
  no `tick-overran`, remains to be read from the host's own logs. A watchdog
  on the tick is a separate change.
- Liveness inside the tick that a suspend interrupts. The `sleep` downtime
  for a suspend inside a tick is recorded when that tick returns (AC-1), so
  a liveness check that the same tick ran after the wake did not count it;
  the next tick does. Moving the detection into the tick is a separate
  change.
- The threshold. A difference of more than one poll interval stays the test
  for a suspend, as today; a shorter suspend is still not reported.
- The `stopped`, `restart` and `downtime` lines, the tick line's fields,
  spec 001 AC-4's wake-then-poll behaviour and spec 100's downtime log,
  which stay as they are.

## 3. Acceptance criteria

Terms. `interval` is `poll_interval_s * 1000` ms. `wall()` is
`d.now().getTime()` and `mono()` is `d.monotonic()` (ms, which does not
advance while the host is suspended). A *span* is the stretch of `run()`'s
loop between two consecutive checks of AC-1; the *tick span* runs from the
check before `tick()` is called (the first one: the reference taken when
`run()` starts) to the check right after it returns, and the *sleep span*
from there to the check after the sleep returns.

- AC-1. Amended by [505-downtime-windows-check-the-clocks-first](../505-downtime-windows-check-the-clocks-first/spec.md) AC-2: a suspend that a judgement check made for one of its windows finds inside the tick is reported there, and not again when the tick returns. Amended by [336-liveness-counts-a-suspend-in-its-tick](../336-liveness-counts-a-suspend-in-its-tick/spec.md) AC-1: a suspend that a liveness check inside the tick finds is reported there, and not again when the tick returns. **A suspend during a tick is reported when the tick returns.** Given
  `run()` with `interval` 60 000, when a `tick()` call during which the wall
  clock advances by 3 600 000 ms and the monotonic clock by 2 000 ms returns
  (or rejects), then before the loop sleeps the service log gains `{ kind:
  "resumed", slept_ms: 3598000, during: "tick" }`, `host.recordSleep(3598000)`
  is called once (spec 100 AC-6's `{ from: now - slept_ms, to: now, reason:
  "sleep" }` interval), and the GitHub token is refreshed once, as after a
  suspend in the sleep today.
- AC-2. Amended by [505-downtime-windows-check-the-clocks-first](../505-downtime-windows-check-the-clocks-first/spec.md) AC-2: a suspend that a judgement check finds during the sleep is reported there with `during: "sleep"`, and not again after the sleep. **A suspend during the sleep is reported as today, now named.**
  Given the same loop, when the sleep is the span in which the wall clock
  runs ahead of the monotonic clock by more than `interval`, then the line
  written after the sleep is `{ kind: "resumed", slept_ms, during: "sleep" }`
  with `slept_ms` the wall advance less the monotonic advance over the sleep
  span, followed by `recordSleep(slept_ms)` and the token refresh, and the
  next tick runs at once as today (spec 001 AC-4).
- AC-3. Amended by [505-downtime-windows-check-the-clocks-first](../505-downtime-windows-check-the-clocks-first/spec.md) AC-3: a check also waits for a report already in flight before it resolves. Amended by [336-liveness-counts-a-suspend-in-its-tick](../336-liveness-counts-a-suspend-in-its-tick/spec.md) AC-4: a liveness check inside the tick also ends a span when it reports a suspend, and leaves the references as they were when it does not. **The spans cover the loop without gap or overlap.** Each check reads
  `wall()` and `mono()` once, compares them with the references the previous
  check set, and sets those readings as the new references before it awaits
  anything (the log write, `recordSleep`, the token refresh). So time spent
  in a check's own awaits belongs to the next span, every moment of the loop
  belongs to exactly one span, and one suspend yields at most one `resumed`
  line. Given a tick span and the following sleep span that each hold a
  suspend of an hour, then two `resumed` lines are written, `during: "tick"`
  and `during: "sleep"`, each with its own `slept_ms`; given a span whose
  wall advance less monotonic advance is at most `interval`, then that check
  writes nothing and calls neither `recordSleep` nor the token refresh.
- AC-4. Amended by [343-tick-cost-does-not-grow-with-open-issues](../343-tick-cost-does-not-grow-with-open-issues/spec.md) AC-7: the `tick-overran` line also carries `steps`, the tick's slowest steps. Amended by [336-liveness-counts-a-suspend-in-its-tick](../336-liveness-counts-a-suspend-in-its-tick/spec.md) AC-5: the `resumed` line of a suspend found by a liveness check inside the tick precedes `tick-overran`. **A tick that runs past the interval is logged with its running
  time.** Given `run()`, when a `tick()` call returns (or rejects) after the
  monotonic clock advanced by more than `interval` since the call, then the
  service log gains `{ kind: "tick-overran", ms, started_at }`, where `ms` is
  that monotonic advance (running time, which excludes any suspend) and
  `started_at` is `d.now()` read just before the call, as an ISO string. The
  line is written before the AC-1 check of the same tick span. Given a tick
  whose monotonic advance is at most `interval`, no such line is written. A
  tick that both ran past the interval and held a suspend writes both lines,
  `tick-overran` first.
- AC-5. **The live case reads.** Given a fixture loop with `interval` 60 000
  whose second tick starts at 10:51:47Z wall time, during which the wall
  clock advances to 14:28:12Z while the monotonic clock advances 25 000 ms,
  then the log holds, after that tick's `tick` line and before the next
  sleep, a `resumed` line with `during: "tick"` and `slept_ms` 12960000 (the
  wall advance of 12 985 000 ms less 25 000), and no `tick-overran`; given
  instead the monotonic clock advances 12 985 000 ms with the wall clock,
  then the log holds a `tick-overran` line with `ms` 12985000 and
  `started_at` `2026-11-19T10:51:47.000Z`, and no `resumed`.
- AC-6. **Infra health reads the new line.** Given the service log of the
  last 24 hours holds `resumed` and `tick-overran` lines, when
  `buildInfraHealthInput` builds the input, then its `service_log` holds both
  kinds (`resumed` as today, `tick-overran` added to the kinds it keeps), and
  `agents/standing/infra-health.md` names them in its description of the
  service log and says how a silence reads: a `resumed` line with `during`
  ending it is a host suspend of `slept_ms`, a `tick-overran` line is a tick
  that ran that long, and a silence ended by neither (a `stopped` line, a
  restart, or nothing yet) was not a suspend, which the agent states from
  the log rather than asking the maintainer to read the host's journal.

## 4. Amendments to earlier specs

- [064-disk-sweep-and-infra-health](../064-disk-sweep-and-infra-health/spec.md)
  AC-5 is marked `Amended by [164-wake-detection-covers-the-tick](../164-wake-detection-covers-the-tick/spec.md)
  AC-6: the service log lines infra health reads include `resumed` and
  `tick-overran`, and its prompt says how a silence reads.` Spec 064 is
  built (its input code cites AC-5), so the mark applies now; this spec's
  build carries out the change.

Spec 001 AC-4 and spec 100 AC-6 are not marked: AC-4 says what follows a
wake, not where the clocks are compared, and AC-6's "on the `resumed`
detection in `run()`" holds for both spans.

## 5. Interfaces and files

- `tools/scheduler/src/service/loop.ts`, `Scheduler.run()`: the references
  `lastWall` and `lastMono` are set when `run()` starts and by each check
  only. A local `check(during: "tick" | "sleep")` reads both clocks, swaps
  the references, and when the wall advance less the monotonic advance
  exceeds `interval` writes `{ kind: "resumed", slept_ms, during }`, awaits
  `d.host!.recordSleep(slept_ms)` (its error logged as today) and awaits
  `this.#refreshToken()`. The loop body is: read `started_at` and the
  monotonic start; `await this.tick().catch(...)` as today; the AC-4 line
  when the monotonic advance exceeds `interval`; `await check("tick")`; the
  sleep (with its wake promise) as today; `await check("sleep")`.
- `tools/scheduler/src/standing/infra-health-input.ts`: `LOG_KINDS` keeps
  `tick-overran` beside `tick`, `stopped` and `resumed`.
- `agents/standing/infra-health.md`: the service log's description lists
  `resumed` and `tick-overran` lines, and one sentence says how a silence
  reads (AC-6).
- `specs/064-disk-sweep-and-infra-health/spec.md`: the AC-5 mark.
- Tests: `tools/scheduler/test/loop-6.test.ts` (or a new
  `loop-8.test.ts`) for AC-1 to AC-5, with `deps.now`, `deps.monotonic` and
  `deps.sleep` faked and `s.tick` wrapped to move the clocks during the
  call; `tools/scheduler/test/infra-health-input.test.ts` for AC-6's input.
  The existing `resumed` tests (`loop-6.test.ts` "ticks immediately, again
  after a detected sleep", `loop-4.test.ts` "a claim idle through a
  165,076,291 ms sleep") keep passing, their lines now carrying `during:
  "sleep"`.

`tools/scheduler/` and `agents/` are sensitive paths (process-spec section
5): the implementation PR gets the security review. Nothing here changes
what that review or the restart on merge checks.

## 6. Verification

- `pnpm test` from the repo root passes, with the tests named in section 5.
- AC-1 and AC-5 test the case the issue reports: a suspend inside a tick,
  which today leaves no line, writes `resumed` with `during: "tick"` before
  the next sleep, and a slow tick with no suspend writes `tick-overran` and
  no `resumed`.
- AC-3's test drives two consecutive spans with a suspend in each and one
  span under the threshold, and checks the number of `resumed` lines,
  `recordSleep` calls and token refreshes (two, two, two).
- After deployment, the next suspend that lands in a tick shows in
  `log/service.jsonl` as a `resumed` line with `during: "tick"`.

## 7. Open decisions

None.
