# 362. A stage that builds starts only when its volume has room for the build

Status: written 2026-12-21 from the delivery-system design for issue #1385;
specs derived from that design need no maintainer approval (design section 11).
Amends [059-full-disk-postpones-runs](../059-full-disk-postpones-runs/spec.md)
AC-3 and
[064-disk-sweep-and-infra-health](../064-disk-sweep-and-infra-health/spec.md)
AC-2 (both marked; both specs are built).
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 6.1 (infra health is woken by alarms and judges their cause) and section
10 ("Small work skips layers": a tooling spec hangs directly off a top design);
[059-full-disk-postpones-runs](../059-full-disk-postpones-runs/spec.md) AC-3,
whose pre-flight check and floors stay as they are and beside which this spec
adds a second check;
[064-disk-sweep-and-infra-health](../064-disk-sweep-and-infra-health/spec.md)
AC-2, whose urgent sweep and alarm this spec also starts for a build that waits;
and
[323-disk-sweep-names-what-holds-the-bytes](../323-disk-sweep-names-what-holds-the-bytes/spec.md)
section 2, which left the launch floors and the number of concurrent builds
open, and whose rule that a worktree with a run in it is never touched stays.

## 1. Goal

The volume that holds the scheduler's state directory, the worktrees and
Docker's data ran down to 0 bytes while stages built, on 2026-12-11, twice on
2026-12-17, and nearly on 2026-12-15, 2026-12-19 and 2026-12-20. Runs ended
with `io: ENOSPC`, the events database reported that the disk was full, and HIL
runs failed beside them (issue #1385).

### What the measurements show

The evidence is in [investigation.md](investigation.md). In short:

- The pre-flight check of spec 059 AC-3 lets a stage start with 512 MiB free
  (`MIN_FREE_BYTES`), and the urgent sweep starts under 2 GiB
  (`SWEEP_FREE_BYTES`). Neither number looks at what a build will write, or at
  what the builds already running have still to write.
- One build writes gigabytes. Issue 439's build output was about 7 GB on
  2026-12-11 (spec 323). The alarm of 2026-12-20T20:57Z shows free space falling
  by 1.76 GB in under three minutes, 1.63 GB of it in the state directory, with
  the running worktree of issue 905 at 3.59 GiB and still growing. On
  2026-12-21 the Cargo output of one stage of issue 912 held 6.57 GiB, and a
  worktree with no Cargo output (this spec's own) held 0.64 GiB.
- The `slots` parameter was 4. Four builds of 7 GiB do not fit in the 2 to 6 GiB
  that were free on those days, and one did not fit either.
- The sweep cannot help while the builds run: it never touches a worktree with
  a run in it (spec 323 section 2), which is right.

### Room on the volume

On 2026-12-21 the root volume had 2.40 GiB available, and removing every
worktree would not have made room for one build. The spec stage asked the
maintainer for room outside the state directory, which is the maintainer's to
free.

> Maintainer frees space outside scheduler state; reply "done" when root has at
> least 10 GiB available. (maintainer answer, question #7902388744)

Measured again when this spec was completed: the sweep report of
2026-12-21T22:05:27Z has 26,250,149,888 bytes (24.45 GiB) free on the state
directory's volume, with the bytes used elsewhere on the volume down by
24,174,583,808 since 21:20:42Z, and a direct read of the root file system at
22:20Z gave 26,246,885,376 bytes available. The answer holds. It is a report of
the volume on that date, not a promise about any later date, so nothing below
assumes a size: the scheduler admits the builds that fit in what is free when
each one asks.

### The fix

A stage that builds is launched only when the volume has room for what it may
still write, beside what the builds already running may still write and a floor
kept for everything else. A stage that does not fit waits, without a failed
attempt, and is asked again a few minutes later. While it waits the sweep
reclaims what it may at once instead of at the next hour, and when no sweep
makes room and nothing is building, the scheduler raises the disk alarm it
already has, because then only the maintainer can make room.

The number of builds that run at once is therefore whatever fits. `slots` stays
as it is: a slot that no build fits in still runs a plan, a review or a question
check.

## 2. Out of scope

- The floors of spec 059 (`MIN_FREE_BYTES`, `MIN_FREE_INODES`), of spec 114 (the
  write floor) and of spec 064 (`SWEEP_FREE_BYTES`, `SWEEP_FREE_INODES`), the
  host probe, the start gate, and `checkHostSpace` with its message. They keep
  judging whether the host can work at all. Raising `MIN_FREE_BYTES` would pause
  the whole scheduler, through the host probe, on a volume that can still run a
  plan or a review.
- What the sweep removes and its ages. A worktree with a run in it is never
  touched.
- Standing agents. Their launch keeps the check of spec 059 alone: no ENOSPC of
  the issue names one, and none builds the backend or the firmware.
- The `slots` parameter and who sets it.
- Docker: removing images, containers or volumes, asking Docker for sizes, and
  the HIL workflow's builds, which the scheduler does not launch. The floor of
  AC-1 is what is kept for them.
- The temporary directory's volume. A stage that puts its build output there
  writes outside its worktree, and this spec neither counts nor removes that.
- Inodes. On every date of the issue the volume kept more than six million
  free.
- A retention policy for run records.

## 3. Acceptance criteria

The names below are exports of `tools/scheduler/src/runner/build-space.ts`.

| Constant | Value | Why |
| --- | --- | --- |
| `BUILD_STAGES` | `spec`, `design`, `implement`, `fix` | The stages that have a shell (AGENTS.md); the others cannot build. |
| `BUILD_RESERVE_BYTES` | 8 GiB, for `implement` and `fix` | The largest build output seen (about 7 GB, 6.57 GiB) and a worktree's own 0.64 GiB. |
| `LIGHT_RESERVE_BYTES` | 1 GiB, for `spec` and `design` | A worktree with its dependencies and no Cargo output held 0.64 GiB. |
| `MIN_NEED_BYTES` | 512 MiB | A stage in a worktree that is already built still writes. |
| `BUILD_FLOOR_BYTES` | 2 GiB | Kept free for what the scheduler does not count: Docker, run records, the events database. Equal to `SWEEP_FREE_BYTES`, so an admitted build that stays within its reserve does not start the urgent sweep. |
| `BUILD_DEFER_S` | 300 | A waiting build is asked again after this long. |

They are constants, not parameters, as the floors of spec 059 are: they change
when the host or the build does. *(agent's call)*

- AC-1. **A building stage is admitted only when it fits.** Given a driver whose
  dependencies carry a `buildSpace`, and a claim whose stage is one of
  `BUILD_STAGES` and whose run is not a conversation turn, when the driver is
  about to launch the stage's run, after `checkHostSpace` has passed and before
  the worktree is synced or rebased, then it asks `buildSpace.admit` with the
  issue, the stage and the claim's worktree, and the stage is admitted exactly
  when

  `free >= BUILD_FLOOR_BYTES + need(stage) + reserved`

  where `free` is the free bytes of the directory that holds the issue
  worktrees (`paths.worktrees`), read through the dependency `freeSpace` that
  the pre-flight check uses; `need(stage)` is AC-2's for this claim's worktree;
  and `reserved` is AC-3's sum. An admitted stage is logged as
  `build-space-admit` with `issue`, `stage`, `free_bytes`, `need_bytes` and
  `reserved_bytes`, and the launch goes on as it does today. Given free space
  that cannot be read, then the stage is admitted and `host-space-unknown` is
  logged with the path and the error: the check never blocks a run on its own
  failure, as spec 059 AC-3 has it. Given a stage outside `BUILD_STAGES`, a
  conversation turn, or dependencies without `buildSpace`, then `admit` is not
  called and the launch is as it is today.

- AC-2. Amended by [517-build-deferral-cause-and-light-reserve](../517-build-deferral-cause-and-light-reserve/spec.md) AC-3: an implement or fix stage whose plan names only light paths reserves `LIGHT_RESERVE_BYTES`. **What a stage may still write.** `needBytes(stage, held)` is
  `max(reserve - held, MIN_NEED_BYTES)`, where `reserve` is
  `BUILD_RESERVE_BYTES` for `implement` and `fix` and `LIGHT_RESERVE_BYTES` for
  `spec` and `design`, and `held` is the bytes the stage's worktree holds now:
  allocated bytes, as spec 323 AC-1 counts a holder's, with a hard link counted
  once and no symbolic link followed. So a fix in a worktree whose build output
  is still there needs 512 MiB, and an implement stage in a fresh worktree needs
  nearly 8 GiB. Given a worktree that does not exist, that cannot be walked, or
  whose walk passes `HOLDER_WALK_MAX` entries (spec 323), then `held` is 0: an
  unknown worktree gets no credit. The walk is a dependency of `buildSpace`
  that a test replaces.

- AC-3. Amended by [517-build-deferral-cause-and-light-reserve](../517-build-deferral-cause-and-light-reserve/spec.md) AC-4: each running build's need is taken with its own reserve class. **What the running builds may still write.** `reserved` is the sum of
  `needBytes` over every other issue that counts as building at the moment of
  the decision, each from its own stage and its own worktree's `held` read at
  that moment. An issue counts as building when either holds: this process
  admitted its stage and has not released it; or its claim on disk has a run in
  it (`run_id` set) and its stage is one of `BUILD_STAGES`, which covers a run
  that outlived a restart of the scheduler. An issue that both hold counts
  once, and the asking issue never counts against itself. Decisions are made
  one at a time: given two stages that ask in the same tick with room for one,
  then the second decision sees the first as building, and one is admitted and
  one deferred. The driver releases an admitted stage when the step that
  launched it ends, whether it returned a result, a failure or threw.

- AC-4. Amended by [517-build-deferral-cause-and-light-reserve](../517-build-deferral-cause-and-light-reserve/spec.md) AC-2: the postponing event also carries `space` with the logged figures. **A stage that does not fit waits and loses nothing.** Given AC-1's
  inequality false, then the driver launches no run and creates no run
  directory, does not sync or rebase the worktree, leaves the claim without a
  `run_id`, logs `build-space-defer` with `issue`, `stage`, `free_bytes`,
  `need_bytes`, `reserved_bytes`, `floor_bytes` and `running` (the issue numbers
  counted in `reserved`), and returns the event that its `postponed` helper
  builds for a wait that is not a quota wait: `stage_failed` with the stage,
  `postpone: true`, no `quota`, `until` set `BUILD_DEFER_S` seconds after now,
  and the reason
  `space: <stage> needs <need> MiB, <free> MiB free, <reserved> MiB reserved for <n> running builds, floor <floor> MiB`
  with whole mebibytes rounded down. The chain machine then does what it does
  with every postponed stage: the claim waits with its stage to resume, and its
  attempt count, its fix count, its chain failures and its outage are as they
  were. Nothing is thrown, so the host does not pause and no transient outage is
  recorded. When the wait is over the stage asks again, by AC-1.

- AC-5. **A waiting build starts the sweep.** Each deferral asks for one sweep.
  Given `sweepVolumes` called with a `buildSpace` that has a sweep asked for,
  when it reaches the volume of the state directory, then it takes the request
  (so that one deferral starts one sweep) and runs the urgent sweep of spec 064
  AC-2 on that volume whatever its free space: the `sweep_volume` action with
  age `urgent`, whose `why` says a build is waiting for space, after a
  `disk-sweep-urgent` log line that carries `reason: "build-waiting"` beside
  its present fields. What the urgent sweep removes is unchanged. `low_since`
  and the measurements of spec 323 AC-5 follow the sweep floors alone, as
  today. Given no request, or no `buildSpace`, then `sweepVolumes` does what it
  does today.

- AC-6. **A build that nothing makes room for raises the alarm.** A build is
  *blocked* when a stage was deferred with nothing counted in `reserved`, a
  sweep asked for by that or a later deferral has since been taken by AC-5, and
  a stage is deferred again with nothing counted in `reserved`. From that
  deferral `buildSpace.blocked()` returns the issue, the stage, the bytes
  required (`BUILD_FLOOR_BYTES + need`) and the time, and `build-space-blocked`
  is logged once with them; until then, and after any stage is admitted or any
  deferral counts a running build, it returns null. Given `sweepVolumes` called
  with a `buildSpace` whose `blocked()` is not null, then on the state
  directory's volume the alarm of spec 064 AC-2 is raised as if the volume were
  under a launch floor: once per episode, with the four parts, the order and the
  retries that spec 114 AC-4 gives them and the measurement of spec 323, and
  with the alarm's free-space numbers, in the notification and in the finding,
  followed by `, with issue #<n>'s <stage> stage waiting for <required> MiB`.
  The episode ends, with `disk-sweep-recovered`, on the first sweep that finds
  the volume neither under a launch floor nor blocked. Given a build that waits
  only because other builds are running, then no alarm is raised: their ending
  makes the room.

- AC-7. **The service uses it, and nothing else changes.** The scheduler's
  entry point creates one `buildSpace` for the process and gives it to the
  `Scheduler`, which hands the same object to every drive and to
  `sweepVolumes`. Given dependencies without one, as in every test that exists
  today, then the driver, the loop and the sweep behave as they do on `main`,
  and no existing assertion changes. `checkHostSpace`, its message, the floors
  named in section 2, the host probe, the start gate and the launch of a
  standing agent are unchanged.

## 4. Interfaces and files

- `tools/scheduler/src/runner/build-space.ts` (new): the constants above,
  `needBytes`, and the `buildSpace` object with `admit`, `release`, the sweep
  request that AC-5 takes, and `blocked`. Its dependencies are the state paths,
  `freeSpace`, the walk that gives a worktree's bytes, the clock and the log.
- `tools/scheduler/src/chain/driver.ts`: `DriverDeps` gains the optional
  `buildSpace`; the launch asks it after `checkHostSpace` (AC-1), returns the
  postponement (AC-4) and releases when the step ends (AC-3).
- `tools/scheduler/src/service/loop.ts`: `SchedulerDeps` carries the
  `buildSpace` to the drives and to `sweepVolumes` (AC-7).
- `tools/scheduler/src/service/sweep.ts`: `SweepDeps` gains the optional
  `buildSpace`; the requested urgent sweep (AC-5) and the blocked alarm (AC-6).
  A helper that counts a directory's allocated bytes may be exported from here
  for AC-2.
- `tools/scheduler/bin/scheduler.ts`: creates the `buildSpace` and passes it
  (AC-7).
- `tools/scheduler/test/build-space.test.ts` (new): AC-1, AC-2, AC-3 and AC-6.
- `tools/scheduler/test/driver-2.test.ts`: gains the driver tests of AC-1 and
  AC-4, beside the pre-flight tests of spec 059 AC-3 it already holds.
- `tools/scheduler/test/sweep.test.ts`: gains the tests of AC-5 and AC-6.
- `tools/scheduler/test/`: a helper or fixture these tests need.

All of these are under the sensitive path tools/scheduler/. The file
tools/scheduler/src/runner/host-space.ts is read and not changed.

The tests that name spec 059 or spec 064, and those that inject free space,
were read (tools/scheduler/test/host-space.test.ts, driver-1.test.ts,
driver-2.test.ts, sweep.test.ts, e2e-sweep.test.ts, start-gate.test.ts,
host.test.ts and the loop and e2e files): none passes a `buildSpace`, so by
AC-7 none holds an assertion this spec makes false. The two test files named
above gain assertions; no other existing test changes.

Marks written by this spec's pull request: on spec 059 AC-3 (amended by AC-1)
and on spec 064 AC-2 (amended by AC-5 and AC-6).

## 5. Verification

Every check below is a test that `pnpm test` runs, so CI's required `test`
check carries it, except the last two, which the review does by reading.

1. `tools/scheduler/test/build-space.test.ts`, with `freeSpace`, the walk and
   the clock replaced:
   - `needBytes` for each stage of `BUILD_STAGES` at `held` 0, at a value
     between, and above the reserve; and `held` 0 for a missing worktree, a
     failed walk and a cut walk (AC-2).
   - With nothing building, a fresh `implement` is admitted at exactly
     `BUILD_FLOOR_BYTES + BUILD_RESERVE_BYTES` free and deferred one byte under
     it (AC-1).
   - With one admitted `implement` whose worktree holds 3 GiB, a second fresh
     `implement` needs `BUILD_FLOOR_BYTES + 5 GiB + 8 GiB`; after `release` of
     the first it needs `BUILD_FLOOR_BYTES + 8 GiB` (AC-3).
   - A claim file on disk with a `run_id` and stage `fix` is counted, one with
     stage `review` or without a `run_id` is not, an issue both admitted and on
     disk is counted once, and the asking issue's own claim is not counted
     (AC-3).
   - Two `admit` calls started together with room for one: one admitted, one
     deferred (AC-3).
   - Unreadable free space admits and logs `host-space-unknown` (AC-1).
   - `blocked()` is null after one lone deferral, null after the sweep request
     is taken, set after the next lone deferral, logged once as
     `build-space-blocked`, and null again after an admission; a deferral that
     counts a running build never sets it (AC-6).
2. `tools/scheduler/test/driver-2.test.ts`, with a `buildSpace` over a
   replaced `freeSpace`:
   - An `implement` step that does not fit returns the event of AC-4 with its
     exact reason and `until`, launches no run, leaves the claim without a
     `run_id` and the worktree unsynced, logs `build-space-defer` with AC-4's
     fields, and after the machine's step the claim's attempt, fixes, chain
     failures and outage equal what they were.
   - The same step with room launches its run, logs `build-space-admit`, and
     the `buildSpace` counts nothing as building once the step has ended; a
     step whose run throws also leaves nothing counted (AC-3).
   - A `review` step and a conversation turn of a building stage launch with
     free space under AC-1's bound, and `admit` is not called (AC-1).
3. `tools/scheduler/test/sweep.test.ts`:
   - With free space above the sweep floors and a sweep asked for, one call of
     `sweepVolumes` applies `sweep_volume` with age `urgent` on the state
     directory's volume and logs `disk-sweep-urgent` with
     `reason: "build-waiting"`; a second call without a new request does
     neither, and the report's `low_since` stays absent (AC-5).
   - With free space above the launch floors and `blocked()` set, the alarm's
     notification and finding carry the clause of AC-6, the `disk-sweep-alarm`
     line and the `infra_alarm` event are written once across two calls, and a
     call after `blocked()` returns null logs `disk-sweep-recovered` (AC-6).
4. The tests that exist on `main` pass unchanged (AC-7).
5. The review reads in the diff that `tools/scheduler/bin/scheduler.ts` creates
   one `buildSpace` and that the `Scheduler` passes that object both to its
   drives and to `sweepVolumes` (AC-7).
6. The review reads the list of changed files it is handed: every path is one
   that section 4 names or lies under tools/scheduler/test/, and
   tools/scheduler/src/runner/host-space.ts is not among them.

## 6. Open decisions

None.
