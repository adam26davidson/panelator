# 503. A full volume is measured while a tick runs: a one-minute space watch and an ENOSPC pause start the disk sweep

Status: written 2026-12-26 for issue #1557; specs derived from the
delivery-system design need no maintainer approval (design section 11).
Amends [064-disk-sweep-and-infra-health](../064-disk-sweep-and-infra-health/spec.md)
AC-1 and AC-2 and [100-host-outage-pauses-scheduler](../100-host-outage-pauses-scheduler/spec.md)
AC-3, marked there.
Class: bug. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 6.1 (infra health: "alarms, plus a periodic sweep");
[064-disk-sweep-and-infra-health](../064-disk-sweep-and-infra-health/spec.md)
AC-1 and AC-2 (the sweep step, its urgent sweep and its `disk_full` alarm);
[100-host-outage-pauses-scheduler](../100-host-outage-pauses-scheduler/spec.md)
AC-2 and AC-3 (the host pause and the paused tick);
[114-full-state-volume-does-not-stop-scheduler](../114-full-state-volume-does-not-stop-scheduler/spec.md)
AC-2 (the pause for a state volume under the write floor);
[323-disk-sweep-names-what-holds-the-bytes](../323-disk-sweep-names-what-holds-the-bytes/spec.md)
AC-5 (a low spell is measured when it starts);
[362-build-space-admission](../362-build-space-admission/spec.md) AC-5 (a
waiting build asks for the urgent sweep);
[457-recovery-scheduler-checkpoint](../457-recovery-scheduler-checkpoint/spec.md)
AC-9 (a recovery hold stops everything).

## 1. Goal

On 2026-12-19 the host's root file system had 0 bytes free for about a
minute. A chain's step failed with `ENOSPC` at 21:58:50Z, the host probe
found the volume under the launch floor and the scheduler paused
(`host-paused`, cause `ENOSPC`); it resumed at 22:02:40Z with 5.2 GB free.
The tick that had started at 21:52:59Z ran 536 s. The disk sweep
(`sweepVolumes`) runs only at one step of a tick and of a paused tick, so
nothing read the volume while it was full: no `disk-sweep-urgent`, no
urgent removal, no `disk-sweep-alarm` and no `disk_full` notification. The
tick that came after the resume read 5.2 GB, which is over the sweep floors.

This spec makes the sweep step start outside the tick as well, in two
cases. A space watch reads the checked volumes once a minute, whatever the
tick is doing, and starts the sweep step when a volume is under a sweep
floor. A host pause with cause `ENOSPC` starts the sweep step as soon as the
pause begins. The steps never overlap. A tick's own step that finds a sweep
already started in that tick waits for that sweep and starts no second
one. The sweep step itself (what it removes, measures, reports and alarms)
is unchanged.

## 2. Out of scope

- What the sweep removes, the floors, the ages, the interval, the report
  `disk-sweep.json`, the alarm's parts and the episode rules (spec 064 AC-1
  to AC-4 as amended by specs 114, 323, 362, 409, 498 and 501). An
  off-tick sweep is that same step.
- A sweep started by every write that fails with `ENOSPC` (the
  `quota-release-failed` line of the incident, a state write, a run's
  harness refusal). Those writes happen in many places. The host pause
  covers the failures that reach the host probe, and the watch reads the
  volume within a minute of any other failure.
- A sweep whose action-log write fails with `ENOSPC` and so removes
  nothing: spec 501.
- The figures of the measurement (issue #1532) and finding out what took
  and then freed the last 5 GB on 2026-12-19.
- What makes a tick long (`tick-overran`): this spec makes the sweep
  independent of the tick's length, not the tick shorter.
- The infra health agent's definition and input. The new line
  `disk-sweep-triggered` starts with `disk-sweep`, so the input builder of
  `tools/scheduler/src/standing/infra-health-input.ts` already carries it
  (its `LOG_KINDS`), and that file is unchanged.
- The startup gate's pause (spec 351), which begins before the scheduler
  loop exists. The first tick's sweep step reads the volumes as before.

## 3. Acceptance criteria

"Given" states use the loop harness of
`tools/scheduler/test/helpers/loop-harness.ts` or the recorded worlds of
`tools/scheduler/test/helpers/e2e-routes.ts`, with a `freeSpace` seam that
the test changes between calls and a fixture directory set as
`CLAUDE_CODE_TMPDIR`. The *checked volumes*, the *sweep floors* and the
*launch floors* are those of spec 064 section 3. The *sweep step* is
`sweepVolumes` called with the deps the loop's `#sweep` gives it today,
the loop's one sweep memory included. A sweep step *started outside a tick*
is one that the watch (AC-1) or a pause (AC-2) starts.

- AC-1. **The space watch.** Given the service running (`Scheduler.run()`),
  then the loop calls `Scheduler.watchSpace()` every `SPACE_WATCH_MS`
  (60,000 ms), through the timer seam `SchedulerDeps.spaceWatch(fn, ms)`.
  The seam returns a function that stops the timer, and its default is
  `setInterval` with `unref()`. The timer starts when `run()` starts and
  stops when `run()` leaves its loop. Its calls do not depend on the tick:
  they come while a tick runs, while the host is paused and while the loop
  sleeps between ticks. One `watchSpace()` call does this:
  - Under a recovery hold (`heldOrUnknown(paths)`, spec 457 AC-9), after
    `stop()`, while a sweep step runs, or when a sweep step of any kind
    started less than `SPACE_WATCH_MS` before `now()` (a start later than
    `now()`, after the clock moved back, does not count), it reads nothing
    and does nothing.
  - Otherwise it reads the free space of each checked volume
    (`checkedVolumes(paths)`, through `freeSpace` or `statfsFreeSpace`).
  - Given at least one volume under a sweep floor, it logs one line
    `{ kind: "disk-sweep-triggered", trigger: "watch", path, free_bytes,
    free_inodes }` that names the first such volume. It then starts the
    sweep step and returns when the step ends.
  - Given every volume at or over the sweep floors, or one whose free space
    cannot be read, the call writes nothing, logs nothing and requests
    nothing. The tick's sweep step logs `host-space-unknown` as before.
- AC-2. **A full-disk pause starts the sweep.** Given the host monitor
  begins a pause with cause `ENOSPC`, then the loop logs
  `{ kind: "disk-sweep-triggered", trigger: "host-paused", cause: "ENOSPC" }`
  and starts the sweep step at once. That pause may come from
  `HostMonitor.onTransient` (a chain's, a standing run's or the freshness
  step's transient failure whose probe answers `ENOSPC`) or from
  `HostMonitor.pauseFor` (spec 114 AC-2, at the start of a tick). The
  monitor tells the loop through `HostMonitor.onPaused(listener)`: the
  monitor calls each listener with the pause's cause after it writes the
  `host-paused` line. The `Scheduler` constructor registers its listener
  on `deps.host` whoever built the monitor. A listener that throws is
  logged as `{ kind: "error", error: "host pause listener: <message>" }`,
  and the pause is recorded as before. A pause with any other cause starts
  no sweep. Under a recovery hold or after `stop()`, the pause starts none.
- AC-3. **One sweep at a time, and the tick's step is served.** Given any
  two sweep steps, from a tick, a paused tick, the watch or a pause, then
  they never run at the same time:
  - A pause's sweep that is asked for while a step runs starts once that
    step ends. At most one is queued, and later requests join it.
  - The watch never queues a sweep (AC-1).
  - Given a tick's sweep step (spec 064 AC-1, or the paused tick's of
    spec 100 AC-3) and a sweep step that started since that tick began,
    then the tick's step starts none of its own. It waits for that step,
    and for the queued one if there is one, and pushes their failures
    to the tick's `errors` as `sweep: <message>`.
  - Given no sweep step started since the tick began, then the tick's step
    waits for a step still running from before the tick, and then runs its
    own as before.
  - So a tick that pauses for `ENOSPC` at its start (spec 114 AC-2) runs
    exactly one sweep step: the pause's, which its paused tick waits for.
- AC-4. **What a sweep outside a tick does and reports.** Given a sweep step
  started outside a tick, then:
  - It does what the tick's step does: the urgent removal, the re-read and
    `disk-sweep.json`, the low spell's measurement, the routine sweep when
    one is due, the build request of spec 362 AC-5, and the alarm, once per
    episode, through the loop's one sweep memory.
  - The next sweep step, of any kind, that reads the volume at or over the
    launch floors logs `disk-sweep-recovered` (spec 064 AC-2).
  - A failure of the step is logged as `{ kind: "error", error: "sweep:
    <message>" }` and never leaves the timer's callback or the host
    monitor's pause.
  - Given a tick's step that it serves (AC-3), the failure is also in that
    tick's `errors`.
  - `Scheduler.sweepIdle()` returns a promise that resolves once no sweep
    step runs or is queued.
  - `run()` stops the timer and awaits `sweepIdle()` before it records the
    stop (`recordStop`).
- AC-5. **The 2026-12-19 spell, replayed.** Given a tick held in a step after
  its sweep step, `now()` moved on by `SPACE_WATCH_MS` or more since that
  step started, and a checked volume whose free space the test drops to
  0 bytes, then:
  - A `watchSpace()` call while the tick is held logs `disk-sweep-triggered`
    (`trigger: "watch"`), `disk-sweep-urgent` and `disk-sweep-alarm` for
    that volume. It sends one notification with gate `infra` and label
    `disk_full`, appends one finding `host volume low after sweep`, and
    emits one `infra_alarm` of kind `disk_full`, all before the held tick
    ends.
  - A second `watchSpace()` call within `SPACE_WATCH_MS` reads nothing and
    logs nothing.
  - After the test raises the free space again, the next tick's sweep step
    logs `disk-sweep-recovered`. No second alarm part is sent for the
    episode.
- AC-6. **The pause case, replayed.** Given a tick held in a step after its
  sweep step, and a chain's step that fails with `ENOSPC` while the host
  probe answers `ENOSPC` and the state volume reads under a sweep floor,
  then before the held tick ends the service log has `host-paused` (cause
  `ENOSPC`), then `disk-sweep-triggered` (`trigger: "host-paused"`), then
  `disk-sweep-urgent` for that volume, in that order. Given the same with
  the probe answering `EAI_AGAIN`, the log has `host-paused` and no
  `disk-sweep-triggered` line.
- AC-7. **No doubled sweep in a tick.** Given the state volume under the
  write floor at a tick's start (spec 114 AC-2), then that tick logs one
  `host-paused`, one `disk-sweep-triggered` (`trigger: "host-paused"`) and
  one `disk-sweep-urgent` per volume under a sweep floor, and applies one
  `sweep_volume` request per such volume. A test asserts these counts.
  Given a `watchSpace()` call, `SPACE_WATCH_MS` or more after the last sweep
  step started, that starts a sweep step while a tick runs before that
  tick's sweep step, then the tick's step starts none of its
  own: the tick logs one `disk-sweep-urgent` per such volume.

## 4. Interfaces and files

- `tools/scheduler/src/service/sweep.ts`: `SPACE_WATCH_MS` (60,000)
  exported, and `underSweepFloor` exported for the watch. `sweepVolumes`
  is unchanged.
- `tools/scheduler/src/service/host.ts`: `HostMonitor.onPaused(listener:
  (cause: string) => void): void`, called by `#begin` after the
  `host-paused` line, with a throwing listener logged (AC-2).
- `tools/scheduler/src/service/loop.ts`:
  - `SchedulerDeps.spaceWatch?: (fn: () => void, ms: number) => () => void`
    (AC-1).
  - `Scheduler.watchSpace(): Promise<void>` (AC-1).
  - `Scheduler.sweepIdle(): Promise<void>` (AC-4).
  - The listener registered in the constructor (AC-2).
  - `#sweep` serialized, with the record of the latest step's start and of
    the tick it started in. The tick's and the paused tick's step served
    by a step started in the tick (AC-3).
  - `run()` starts and stops the timer and awaits `sweepIdle()` before
    `recordStop` (AC-1, AC-4).
- Tests:
  - `tools/scheduler/test/sweep-watch.test.ts` (new): AC-1 to AC-7, with
    the timer seam captured by a fake that records `fn` and `ms`, and
    `watchSpace()` called directly.
  - `tools/scheduler/test/host.test.ts`: `onPaused` is called once with
    the cause on a pause from `onTransient` and from `pauseFor`, is not
    called for a pause already in place, and a throwing listener is logged
    while the pause is still recorded (AC-2).
- Test helpers: the settle helpers in
  `tools/scheduler/test/helpers/loop-harness.ts` and
  `tools/scheduler/test/helpers/e2e-routes.ts` may also await
  `sweepIdle()`. Then a world whose host pauses for `ENOSPC` outside a
  tick (the tests of spec 100 AC-5 in `tools/scheduler/test/loop-4.test.ts`
  and of spec 131 AC-5 in `tools/scheduler/test/e2e-10.test.ts`) does not
  remove its fixtures while a sweep started by the pause still runs.

The searches for the tests that pin this change, made for spec 064, spec
100 and the three changed source files, found no assertion that the change
makes false. These tests count `host-paused`, `disk-sweep-alarm`,
`disk_full` notifications and `infra_alarm` events around an `ENOSPC`
pause, and each count holds under AC-3 and the once-per-episode alarm:
tools/scheduler/test/loop-7.test.ts (spec 114 AC-4, AC-9),
tools/scheduler/test/loop-4.test.ts (spec 100 AC-3, AC-5),
tools/scheduler/test/e2e-10.test.ts (spec 131 AC-5), and the sweep tests
tools/scheduler/test/sweep.test.ts, tools/scheduler/test/loop-6.test.ts and
tools/scheduler/test/e2e-sweep.test.ts. None of them calls `watchSpace()`,
and none fires the default timer within its run.

The change adds no persistent data store and moves or reclassifies none.
The sweep step outside a tick writes the same `disk-sweep.json`, action log
rows, findings and events as the tick's step, which the recovery catalog
already classifies. So tools/recovery/catalog.yaml and
tools/recovery/stores.yaml are unchanged.

tools/scheduler/ is a sensitive path, so the implementation pull request
gets the security review. Nothing here changes the sensitive-path list, the
security criteria, or what routes a sensitive diff to that review. Outside
a tick, the sweep step removes only what it already removes in a tick,
through the same `sweep_volume` action and its checks of claims, paused
and blocked records and active chains. The infra health agent already
applies that action outside a tick (its `actions` list holds
`sweep_volume`), so a removal that runs beside a tick's other steps is not
a new kind of concurrency. The watch reads only `statfs` figures and runs
no command.

## 5. Verification

- `pnpm test` from the repository root passes with the tests of section 4,
  and `pnpm -F @panelator/scheduler typecheck` is clean. CI's required
  `test` check carries both.
- The implement stage runs `tools/scheduler/test/sweep-watch.test.ts`
  against `main`'s sources before the change. It fails there because
  `Scheduler.watchSpace` and `HostMonitor.onPaused` do not exist. The stage
  reports this in the pull request's description. That report is a claim:
  the review judges AC-1 to AC-7 by reading the tests and the code.
- The review checks by reading:
  - The list of changed files holds only the paths of section 4 and the
    marks this spec's own pull request wrote.
  - `#sweep` is the one entry to `sweepVolumes` in
    `tools/scheduler/src/service/loop.ts`, for the tick, the paused tick,
    the watch and the pause alike.
  - No sweep step can start while another runs.

## 6. Open decisions

None.
