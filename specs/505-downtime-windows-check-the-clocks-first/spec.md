# 505. Verify pending, the refusal window and outage and block ages count a host suspend that no check has recorded yet

Status: written 2026-12-26 from the delivery-system design for issue #1578;
specs derived from that design need no maintainer approval (design section
11). Amends
[100-host-outage-pauses-scheduler](../100-host-outage-pauses-scheduler/spec.md)
AC-6, AC-7 and AC-8,
[164-wake-detection-covers-the-tick](../164-wake-detection-covers-the-tick/spec.md)
AC-1, AC-2 and AC-3, and
[336-liveness-counts-a-suspend-in-its-tick](../336-liveness-counts-a-suspend-in-its-tick/spec.md)
section 2 and AC-4, each marked as section 4 records. All three specs are
built, so the marks apply now.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 ("Small work skips layers": a bug spec hangs directly off a top
design); [ADR 0015](../../docs/decisions/0015-host-outage-pauses-scheduler.md)
(a host that is off or asleep spends no issue's bounds or claim);
[100-host-outage-pauses-scheduler](../100-host-outage-pauses-scheduler/spec.md)
AC-7 and AC-8 (verify pending and an outage's age count running time only);
[164-wake-detection-covers-the-tick](../164-wake-detection-covers-the-tick/spec.md)
and [336-liveness-counts-a-suspend-in-its-tick](../336-liveness-counts-a-suspend-in-its-tick/spec.md)
(the checks that find a suspend by comparing the wall clock with the
monotonic clock).

## 1. Goal

No window that counts running time only spends a fix run, a chain failure or
an alarm because the host was asleep, also when the suspend has not been
recorded by the time the window is judged.

### What is wrong today

`host.recordSleep` has one caller, `#checkWake` in
`tools/scheduler/src/service/loop.ts`. It runs after a tick returns, after the
sleep, and (spec 336) in `#liveness` just before a claim is judged. Every other
reader of `host.downtimeMs` reads the downtime log as it stands:

- the pending `checks` event in `tools/scheduler/src/chain/driver.ts`
  (`verifyEvent`'s pending branch) sets `downtime_ms` over `pendingSince` and
  `refusal_downtime_ms` over `refusal.since` (spec 100 AC-7, spec 352);
- `refusalEvent` in the same file sets the `refusal_poll` event's
  `downtime_ms` over `refusal.since`;
- `#countTransient` in `loop.ts` ages a chain's outage (spec 100 AC-8);
- `#blockHolds` in `loop.ts` ages a `paths` block (spec 125);
- the standing runner in `tools/scheduler/src/standing/run.ts` ages a
  standing agent's outage (spec 100 AC-8).

A chain drive and a standing run are not awaited by the tick. A step whose
GitHub request spans a suspend resumes after the wake and can judge its
window before the loop's next check, up to one poll interval later, with the
sleep counted as running time. A `pendingSince` five running hours old, read
after a three-hour suspend, is judged eight hours old: the checks are re-run
and a fix run is spent (spec 006 AC-17). An outage passes its two-hour alarm
or its ceiling the same way. Spec 336 section 2 left these windows out.

### The fix

The judgement check of spec 336 becomes reachable through the host monitor
that the loop, the driver and the standing runner share. Each window above
asks it for the time it judges at, and so a suspend before that moment is in
the downtime log first. A check that finds no suspend while another check's
report is still being saved waits for that report, so concurrent drives never
read a log that a report has not reached yet.

*(agent's call)* The check is reached through `HostMonitor` rather than a new
dependency of the driver and the standing runner, because the monitor is the
one object all three already share for the downtime log (spec 100), and the
loop owns the clock references (spec 164), so the loop registers the check on
the monitor while `run()` runs. Each window takes its moment from the check's
reading, as liveness does (spec 336 AC-3), so the time a report spends saving
is not counted as running time.

## 2. Out of scope

- The other readers of `host.downtimeMs`: the merge-order and merge-hold
  windows of spec 439 (`downtimeOf` in `driver.ts`, `recordHoldEnd`, the merge
  train in `loop.ts`) and the board report window of spec 406
  (`tools/scheduler/src/chain/board-wait.ts`). The issue names the windows of
  section 1; these read the log where they do today. The check this spec adds
  is there for a later change to use.
- The threshold. A suspend of one poll interval or less is still not reported
  (spec 164 section 2).
- A `tick()`, drive or standing run outside `run()` (the `--once` option, and
  tests that call them directly). With no references the check reports
  nothing, and each window reads the time as today.
- The bounds themselves (`VERIFY_PENDING_MAX_H`, `OUTAGE_ALARM_MS`,
  `OUTAGE_CEILING_MS`, `BLOCK_PATHS_MAX_S`, `CEILING_MIN_FAILURES`,
  `CEILING_MIN_SPAN_MS`), the events' fields and the service log lines'
  fields.
- Liveness, which keeps spec 336's check where it is.

## 3. Acceptance criteria

Terms. `interval`, `wall()`, `mono()`, the *tick span* and the *sleep span*
are spec 164 section 3's; the *references* are spec 336 section 3's. The
*judgement check* is the comparison spec 336 calls the liveness check: it
reports a suspend and moves the references only when the wall advance less the
monotonic advance since the references exceeds `interval` (spec 336 AC-4). A
*report* is what a check does once it finds a suspend: the `resumed` line,
`host.recordSleep` and the token refresh. The *windows* are the five readers of
section 1. `interval` is 60 000 ms in the examples, and a *suspend of H* is a
wall advance of H with the monotonic clock advancing 2 000 ms, so its
`slept_ms` is H − 2 000.

- AC-1. **The host monitor reaches the check.** `HostMonitor` gains
  `useWakeCheck(check: (() => Promise<number>) | null): void` and
  `wakeCheck(): Promise<number | null>`. `run()` registers the judgement check
  when it sets the first references and registers `null` when its loop ends,
  before it waits for the drives in flight. Given `run()` is running, when
  `host.wakeCheck()` is called, then it runs the judgement check and resolves
  to that check's `wall()` reading; given no `run()` is running, then it
  resolves `null` and writes, records and refreshes nothing.
- AC-2. **A check names the span it falls in.** Given `run()`, when a
  judgement check reached through `host.wakeCheck()` reports a suspend, then
  its `resumed` line's `during` is `"tick"` if the check read the clocks
  after the tick span began and before the check that ends it read them, and
  `"sleep"` otherwise. Given a sleep span in which the wall clock advances by
  a suspend of 3 600 000 ms and `host.wakeCheck()` is then called before the
  sleep returns, then the service log gains `{ kind: "resumed", slept_ms:
  3598000, during: "sleep" }` before the sleep returns, `recordSleep(3598000)`
  is called and the token refreshed once in that span, and the check after the
  sleep writes no `resumed` line.
- AC-3. **A check waits for a report in flight.** Given `run()` and a span in
  which the wall clock advances by a suspend of 3 600 000 ms, when two calls of
  `host.wakeCheck()` are made in the same turn of the event loop, then exactly
  one `resumed` line is written and `recordSleep` is called once; neither call
  resolves before that report's `recordSleep` and token refresh have settled;
  and `host.downtimeMs` over the span, read as soon as either call resolves,
  is 3 598 000. This holds for every check: a check that finds no suspend
  while a report is in flight resolves only after that report settles. With no
  report in flight, a check that finds no suspend resolves without awaiting
  anything else, as spec 336 AC-4 says.
- AC-4. **Verify pending counts a suspend no check has recorded yet.** In the
  pending branch of `verifyEvent`, the event's `at` is the reading of
  `host.wakeCheck()`, taken where `deps.now()` is read today, and
  `downtime_ms` and `refusal_downtime_ms` are read after it, up to that `at`.
  With no host, or a check that resolves `null`, `at` is `deps.now()` as
  today. Given a claim in `verify` whose required check is pending, with
  `pendingSince` five hours before the step, when the wall clock advances by
  a suspend of 10 800 000 ms during the step before it reads the time and the
  check records it (`slept_ms` 10 798 000) before it resolves, then the
  event's `downtime_ms` is 10 798 000, the window's running time is five hours
  and 2 000 ms, the claim stays in `verify` with its `pendingSince` kept, and
  neither the re-run nor the fix of spec 006 AC-17 follows. Given the same
  step with a check that resolves `null`, then the window is eight hours of
  running time and the re-run and fix follow as today.
- AC-5. **A refusal poll counts it too.** In `refusalEvent`, the waiting
  phase's `at` is the reading of `host.wakeCheck()`, taken where `deps.now()`
  is read today (before the `next_poll_at` comparison), and the
  `refusal_poll` event's `downtime_ms` is read after it, up to that `at`;
  `null` or no host falls back to `deps.now()`. Given a refusal waiting since
  five hours before the step, with its next poll due, when the wall clock
  advances by a suspend of 7 202 000 ms before the step reads the time and the
  check records it (`slept_ms` 7 200 000), then the episode's running time is
  five hours and 2 000 ms and the claim stays in `verify` with its refusal in
  phase `waiting`; given the same step with a check that resolves `null`, then
  the episode is seven hours and 2 000 ms old and the six-hour ceiling of
  spec 352 applies as today.
- AC-6. **A chain outage's age counts it.** In `#countTransient`, `now` is the
  reading of `host.wakeCheck()`, taken after `onTransient` and the claim read
  and before the age is computed, and is used for every time the outage
  writes (its `retry_at`, a new `since`, `past_ceiling.since`, the claim's
  `last_activity_at`). Given `run()`, a claim whose outage began one hour
  before the step and whose step fails transiently with the probe passing,
  when the wall clock advances by a suspend of 7 202 000 ms while the step's
  request is awaited, then before the age is computed the service log gains
  that suspend's `resumed` line (`slept_ms` 7 200 000), the outage's age is
  one hour and 2 000 ms, no alarm is raised (no notification, no finding,
  `alarmed` false) and the outage's `count` is one more. Given the same step
  outside `run()`, the age is three hours and 2 000 ms and the alarm is raised
  as today (spec 015 AC-8).
- AC-7. **A paths block's age counts it.** In `#blockHolds`, for a `paths`
  block from a fix (`source` not `gate`), `at` is the reading of
  `host.wakeCheck()`, taken where `d.now()` is read today, and the downtime
  is read after it, up to that `at`. Given a block whose `since` is 23 hours
  before the tick and no change under its paths on main, when the wall clock
  advances by a suspend of 7 202 000 ms in the tick before the block is judged
  and the check records it (`slept_ms` 7 200 000), then the block's running
  age is 23 hours and 2 000 ms, `holds` is false and the record stays. Given
  the same tick with a check that resolves `null`, then the age is 25 hours
  and 2 000 ms and the block ends by age as today (spec 125).
- AC-8. **A standing agent's outage age counts it.** In the standing runner's
  transient branch, `at` is read after `onTransient` resolves false, from
  `host.wakeCheck()` (or `d.now()` when there is no host or the check resolves
  `null`), and is used for the outage's `since`, `until`, age, ceiling and
  finding timestamp as `at` is today. Given an agent whose outage began one
  hour before the run and a run that fails transiently with the probe
  passing, when the wall clock advances by a suspend of 7 202 000 ms during
  the run and the check records it (`slept_ms` 7 200 000), then the outage's
  age is one hour and 2 000 ms, no `standing-outage-alarm` line is written and
  no notification is sent; given the same run with a check that resolves
  `null`, the age is three hours and 2 000 ms and the alarm follows as today
  (spec 045 AC-5).
- AC-9. **Nothing else moves.** Given `run()` and no suspend, every window is
  judged as today, and a judgement check that finds none writes, records and
  refreshes nothing. Given a tick, drive or standing run outside `run()`, the
  windows read `deps.now()` (or `d.now()`) and the downtime log as today.

## 4. Amendments to earlier specs

- [100-host-outage-pauses-scheduler](../100-host-outage-pauses-scheduler/spec.md)
  AC-6 is marked with AC-1: the `resumed` detection also runs, through the
  host monitor, before each window this spec names. Its AC-7 is marked with
  AC-4: `now` is the judgement check's reading, so a suspend before it is in
  the log first. Its AC-8 is marked with AC-6: an outage is aged as of the
  judgement check's reading, in the loop (AC-6) and in the standing runner
  (AC-8).
- [164-wake-detection-covers-the-tick](../164-wake-detection-covers-the-tick/spec.md)
  AC-1 is marked with AC-2: a suspend that a judgement check made for one
  of its windows finds inside the tick is reported there, and not again when
  the tick returns. Its AC-2 is marked with AC-2: a suspend that a judgement
  check finds during the sleep is reported there with `during: "sleep"`, and
  not again after the sleep. Its AC-3 is marked with AC-3: a check also waits
  for a report already in flight before it resolves.
- [336-liveness-counts-a-suspend-in-its-tick](../336-liveness-counts-a-suspend-in-its-tick/spec.md)
  section 2 is marked with AC-4: verify pending, the refusal window, an
  outage's age and a paths block's age now take the judgement check
  themselves, so its first bullet no longer holds. Its AC-4 is marked with
  AC-3: a liveness check that finds no suspend while another check's report is
  in flight waits for that report.

Spec 164 AC-4 to AC-6 and spec 336 AC-1 to AC-3, AC-5 and AC-6 are not
marked: they describe the liveness check and the checks of `run()`, which
keep what they say, and the order of `tick-overran` and `resumed` lines is
unchanged.

## 5. Interfaces and files

- `tools/scheduler/src/service/host.ts`: `HostMonitor.useWakeCheck` and
  `HostMonitor.wakeCheck` (AC-1). `recordSleep` and `downtimeMs` are
  unchanged.
- `tools/scheduler/src/service/loop.ts`:
  - `run()` registers the check with `d.host!.useWakeCheck` when it sets the
    first references and registers `null` when its loop ends (AC-1);
  - a private field holds the current span, set to `"tick"` when `run()`
    starts and switched by each span-end check when it moves the references,
    so a check reached through the host names its span (AC-2);
  - `#checkWake` keeps the reports in flight in a private field, and every
    check awaits the reports in flight before it resolves (AC-3); the
    references still move before any await (spec 164 AC-3);
  - `#countTransient` takes `now` from the check (AC-6); `#blockHolds` takes
    the paths block's `at` from it (AC-7).
- `tools/scheduler/src/chain/driver.ts`: the pending branch of `verifyEvent`
  (AC-4) and the waiting phase of `refusalEvent` (AC-5) take `at` from
  `deps.host?.wakeCheck()`.
- `tools/scheduler/src/standing/run.ts`: the transient branch reads `at` after
  `onTransient`, from the check (AC-8).
- `tools/scheduler/test/wake-check.test.ts` (new): AC-1 to AC-3 with a real
  `HostMonitor` under `run()`, the tick or the sleep replaced as the
  spec 164 tests replace them, and `host.wakeCheck()` called from inside them; AC-4 and
  AC-5 with the driver's step and a host whose `wakeCheck` records the
  criterion's suspend in the log `downtimeMs` reads before it resolves; AC-6
  and AC-7 with a real tick or drive under the loop harness; AC-8 with the
  standing runner and a host like AC-4's; AC-9's fallbacks with no
  registered check.
- `tools/scheduler/test/driver-2.test.ts`: the spec 100 AC-7 test's host stub
  gains `wakeCheck: async () => null`, since the step now calls it before
  `downtimeMs` (AC-4); its assertions stay as they are.
- `tools/scheduler/test/driver-merge-refusal.test.ts`: the "ends the wait
  after six hours of running time" test's host stub gains the same
  `wakeCheck` (AC-5); its assertions stay as they are.
- `tools/scheduler/test/helpers/`: a helper the new tests need, if any.
- `specs/100-host-outage-pauses-scheduler/spec.md`,
  `specs/164-wake-detection-covers-the-tick/spec.md` and
  `specs/336-liveness-counts-a-suspend-in-its-tick/spec.md`: the marks of
  section 4, written in this spec's PR.

The other tests found by the searches need no change.
tools/scheduler/test/loop-8.test.ts pins spec 164 AC-1 to AC-5 and spec 336
AC-1 to AC-6: its spec 164 tests replace the tick, and its spec 336 tests
judge one claim in `implement` with no block and no standing agent, so no
window of this spec is reached and its line orders hold. The spec 100 AC-7
test in tools/scheduler/test/chain.test.ts and the AC-8 tests of
`outageAgeMs` in tools/scheduler/test/transient.test.ts test pure functions
whose inputs do not change. The host stubs in
tools/scheduler/test/board-wait.test.ts and
tools/scheduler/test/driver-merge-freshness.test.ts serve readers this spec
leaves alone (section 2), and the tests that use a real `HostMonitor` without
`run()` get `null` from the check.

The scheduler's directory is a sensitive path (process-spec section 5), so the
implementation PR gets the security review. Nothing here changes what that
review or the restart on merge checks. The change adds no persistent data
store: the suspend goes into the downtime log of host.json that spec 100
already keeps.

## 6. Verification

- `pnpm test` passes with the tests of section 5, which CI's required `test`
  check runs.
- The implement stage runs the new tests of AC-3, AC-4 and AC-6 against the
  unchanged sources once and reports in the pull request that they fail
  there (no `wakeCheck` on the host, or the fix and the alarm following the
  suspend).
- The review checks by reading that each window of section 1 awaits nothing
  between the check's return and its `downtimeMs` read, and reads no other
  time for its judgement than the check's reading, or `deps.now()` / `d.now()`
  when the check resolves `null`.

## 7. Open decisions

None.
