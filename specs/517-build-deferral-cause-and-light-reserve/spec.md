# 517. A postponed stage records its cause, and a build that touches no Rust or firmware reserves little

Status: written 2026-12-26 from the delivery-system design for issue #1776
(plan #1773); specs derived from that design need no maintainer approval
(design section 11).
Amends [362-build-space-admission](../362-build-space-admission/spec.md)
AC-2, AC-3 and AC-4, and
[028-reflection-agents](../028-reflection-agents/spec.md) AC-5 (all marked;
both specs are built).
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 10 ("Small work skips layers": a tooling spec hangs directly off a top
design) and section 6 (the reflections judge the pipeline from its events);
[362-build-space-admission](../362-build-space-admission/spec.md), whose
admission, floor, sweep request and alarm stay, and whose reserves this spec
sizes from the plan;
[260-quota-cut-runs-resume-and-are-recorded](../260-quota-cut-runs-resume-and-are-recorded/spec.md)
AC-10, whose `quota: true` on a transition into `waiting` stays as it is.

## 1. Goal

Issue #1776 counted 14 transitions from `implement` to `waiting` on five chains,
each 6 to 21 seconds after the stage was entered, each followed by a restart 5
to 7 minutes later, none with a run record, and none with a cause in the event
store. It inferred the build-space admission of spec 362.

### What the service log shows

The service log (`log/service.jsonl` in the scheduler's state directory) holds a
`build-space-defer` line for the issue at each of the 14 times. Rounded to GB
(10^9 bytes), with the plan's paths of each issue from its plan run's result:

| Issue | Times (2026-12-23/24, Z) | Free | Need | Reserved | Running | The issue's plan |
| --- | --- | --- | --- | --- | --- | --- |
| 1658 | 19:45, 19:51, 19:57 | 28.0 | 7.80 | 23.2 | 1047, 1516, 1627 | `tools/scheduler/`, `tools/README.md` |
| 1059 | 20:21, 20:28, 20:38 | 26.0 to 23.7 | 7.80 | 23.4 to 23.1 | 1047, 1627, 1658 | `firmware/` |
| 1072 | 22:27, 22:32 | 23.0, 22.8 | 7.80 | 17.9, 15.4 | 1046, 1061, 1627; then 1046, 1627 | `backend/`, `schemas/product/`, `tools/schema-types/`, `firmware/scripts/` |
| 1086 | 22:53, 22:59, 23:04 | 27.5 to 27.3 | 7.80 | 22.4 to 22.2 | 1046, 1072, 1627 | `backend/crates/` |
| 1115 | 01:17, 01:22, 01:28 | 28.4 to 28.3 | 8.29 | 23.4 to 23.2 | 1090, 1092, 1114 | `specs/249-editor-preview-in-board-timezone/` only |

The floor was 2.15 GB each time. So by spec 362's rule every deferral was
right: `free` was 4 to 7 GB short of `floor + need + reserved`.

The rule's reserve was wrong for most of the builds it counted. Every implement
and fix stage reserves `BUILD_RESERVE_BYTES` (8 GiB) less what its worktree
holds, and every worktree held about 0.8 GB, so each running build reserved
about 7.8 GB. Of the running builds above, 1046, 1047, 1092, 1114, 1516, 1627
and 1658 planned only paths under `tools/`, `agents/`, `schemas/scheduler/` and
`.github/`, which no Cargo or ESP-IDF build reads. What they wrote shows it:
issue 1516's worktree held 0.79 GB when its implement stage was admitted at
19:21Z and 0.97 GB when its fix stage was admitted at 20:40Z; issue 1627's held
0.79 GB and 0.81 GB at the same two points; and the free bytes of the volume,
read at every admission and deferral from 19:07Z to 20:43Z while three or four
such stages ran, fell only from 28.9 GB to 27.6 GB. The largest Cargo output a
whole `pnpm test` leaves in a worktree is the widgets' (`sdk/rust/build-widgets.sh`,
run by the simulator's tests), 158 MiB in the worktrees of issues 1583 and 1585
on 2026-12-26. Issue 1115's own plan was a spec's text: its implement run took
30 seconds and wrote nothing large, after a wait of 17 minutes.

Had each of these stages reserved `LIGHT_RESERVE_BYTES` (1 GiB) less what its
worktree held, never less than `MIN_NEED_BYTES`, all 14 stages would have been
admitted: the largest requirement, issue 1086's at 22:53Z with issue 1072's
backend build running beside two light ones, is 18.8 GB against 27.5 GB free.

### The fix

1. Every transition into `waiting` records its cause and reason, and a
   build-space deferral its figures, so the event store shows what the service
   log alone shows today (AC-1, AC-2).
2. An implement or fix stage whose plan names only paths that no Rust or
   firmware build reads reserves the light reserve; every other one keeps the
   full reserve. The running builds are counted with their own reserves (AC-3,
   AC-4).
3. The reflection input counts the period's postponements by cause (AC-5).

The floor that protects the volume (`BUILD_FLOOR_BYTES`), the full reserve,
the sweep request and the alarm of spec 362 stay as they are. *(agent's call)*
A plan bounds what an implement or fix pull request changes, since the scope
gate refuses a file outside the plan's scope, so the plan is a sound guide to
what the stage builds. A light stage that builds Rust anyway is still held by
the floor, the urgent sweep and spec 059's full-disk postponement.

The issue offered a second way: let every run start and admit the build when it
begins. *(agent's call)* It is not taken. A build begins inside an agent's
session, where the scheduler can only refuse the command (as the `cargo` guard
of spec 511 does for a target outside the worktree), which fails the agent's
step instead of postponing it, and the session's time runs while it waits.
The plan's paths decide before the session starts and lose nothing.

## 2. Out of scope

- The values of `BUILD_RESERVE_BYTES`, `LIGHT_RESERVE_BYTES`,
  `MIN_NEED_BYTES`, `BUILD_FLOOR_BYTES` and `BUILD_DEFER_S`, and the floors of
  specs 059, 064 and 114.
- The `space:` reason text and the `build-space-defer` and `build-space-admit`
  log lines of spec 362, which stay as they are.
- The spec and design stages' reserve, which is already the light one.
- A metric definition under `agents/metrics/`, and the reflection agents'
  prompts. The input carries the counts; whether a metric is wanted is the
  reflections' own judgement.
- The `cargo` guard of spec 511 and any admission inside a running session.
- A new event kind. The cause is a field of `chain.transition`, so no store is
  added, moved or reclassified, and the recovery catalog does not change.

## 3. Acceptance criteria

The names below are exports of `tools/scheduler/src/runner/build-space.ts`
unless another file is named.

| Constant | Value | Why |
| --- | --- | --- |
| `LIGHT_PATHS` | `tools/`, `agents/`, `web/`, `specs/`, `docs/`, `schemas/scheduler/`, `hardware/`, `.github/` | The paths that no Cargo or ESP-IDF build reads. A `web/` change runs the simulator's tests, which build the widgets (158 MiB of Cargo output), within the light reserve. |
| `BUILD_FILE_NAMES` | `Cargo.toml`, `Cargo.lock`, `build.rs`, `rust-toolchain.toml`, `CMakeLists.txt`, `sdkconfig` | A file of a Rust or ESP-IDF build, wherever it lies. |

- AC-1. **A transition into `waiting` names its cause.** Given a
  `stage_failed` event with `postpone: true` that moves a chain into
  `waiting`, when `recordTransition` in `tools/scheduler/src/chain/driver.ts`
  records the `chain.transition`, then its payload carries, beside its present
  fields, `cause` and `reason`: `cause` is `"quota"` when the event carries
  `quota: true`, `"space"` when `isBuildDefer(event)` holds, and `"other"`
  otherwise; `reason` is the event's `reason`, cut to its first 500
  characters. A transition with cause `space` also carries `space`, the
  event's figures of AC-2. `quota: true` is written as spec 260 AC-10 has it.
  A transition into any other stage carries none of `cause`, `reason` and
  `space`. `schemas/scheduler/event.json` lists the three properties of
  `chain.transition`: `cause` a string of the three values, `reason` a string,
  and `space` an object of AC-2's fields, so that `recordEvent` refuses a
  payload whose `cause` is any other value.

- AC-2. **A build-space deferral carries its figures.** Given spec 362 AC-4's
  deferral, when the driver returns its `stage_failed` event, then the event
  carries, beside its present fields and with the same reason text, `space`:
  `{ free_bytes, need_bytes, reserved_bytes, floor_bytes, running, reserve }`,
  the values the `build-space-defer` line logs and `reserve` the class of AC-3
  that the stage was asked with. `free_bytes` is a number, since a deferral
  only happens with free space read. The `stage_failed` event type in
  `tools/scheduler/src/chain/types.ts` gains the optional `space`, which the
  chain machine does not read. So the `chain.transition` of AC-1 records, for
  each of issue #1776's 14 deferrals, its free, needed and reserved bytes and
  the issues it counted.

- AC-3. **A stage's reserve follows its plan.** `reserveFor(state)` takes a
  chain state and returns `"build"` or `"light"`. It is `"light"` when the
  stage (the state's `resumeStage` when its stage is `waiting`) is `spec` or
  `design`; when the stage is `fix` and the chain's track is `spec`; and when
  the stage is `implement` or `fix`, the state has a plan whose tasks name at
  least one file, and every file the tasks name is light. It is `"build"`
  otherwise: an implement or fix stage with no plan, with a plan that names no
  file, or with any planned file that is not light. A planned path is light
  when it starts with one of `LIGHT_PATHS` and none of its segments is one of
  `BUILD_FILE_NAMES`; so `backend/crates/wire/src/lib.rs`, `firmware/`,
  `sdk/rust/`, `widgets/clock/`, `schemas/product/`, `schemas/` (a directory
  above `schemas/product/`), a root file such as `Cargo.lock` or `a.txt`, and
  `tools/new-crate/Cargo.toml` are not light. `needBytes(stage, held, reserve)`
  is `max(r - held, MIN_NEED_BYTES)`, where `r` is `LIGHT_RESERVE_BYTES` for
  `"light"` and `BUILD_RESERVE_BYTES` for `"build"`; with `reserve` left out
  it is spec 362 AC-2's (`"build"` for `implement` and `fix`, `"light"` for
  `spec` and `design`), so every call that exists today returns what it does.
  `admit(issue, stage, worktree, reserve)` takes the class, the driver passes
  `reserveFor(claim.state)` and the need of AC-1 of spec 362 is
  `needBytes(stage, held, reserve)`. With `reserve` left out, `admit` uses
  `needBytes(stage, held)`.

- AC-4. **Each running build is counted with its own reserve.** Given spec
  362 AC-3's sum, when `reserved` is computed, then each building issue's need
  is `needBytes(stage, held, reserve)` with its own class: for a stage this
  process admitted, the class it was admitted with; for a claim on disk with a
  run in it, `reserveFor` of that claim's state. Given issue #1776's deferral
  of issue 1086 at 2026-12-23T22:53:19Z replayed in a test (free
  27,481,145,344 bytes; every worktree holding 791,220,224 bytes; claims on
  disk with runs for issue 1072 in `implement` with a plan naming
  `backend/crates/`, and issues 1046 and 1627 in `implement` with plans naming
  only `tools/scheduler/`, `schemas/scheduler/` and `agents/stages/`), when
  issue 1086 asks with class `"build"`, then it is admitted with `reserved`
  8,872,456,192 bytes; given the same claims without plans, it is deferred, as
  it was.

- AC-5. **The reflection counts the postponements.** Given `chain.transition`
  events into `waiting` in the reflection's period, when
  `buildReflectionInput` in `tools/scheduler/src/reflection/input.ts` builds
  the input, then `events_summary` carries, beside `by_kind` and `by_week`,
  `postponements`: `{ by_cause, by_week }`, where `by_cause` counts the
  period's transitions into `waiting` by their `cause`, a transition with no
  `cause` (recorded before this spec) counting under `"unknown"`, and
  `by_week` holds the same counts per week, keyed as `events_summary.by_week`
  is. A period with no such transition has `{ by_cause: {}, by_week: {} }`.
  Each transition of an issue's timeline carries `cause` and `reason` when its
  payload has them, and `space` when it has that. `schemas/scheduler/reflection-input.json`
  lists `postponements` in `events_summary`, and the input still validates.

- AC-6. **Nothing else changes.** Given a claim whose plan names a path that
  is not light, or no plan, then its implement or fix stage needs, reserves
  and is admitted exactly as on `main`. The floor, the defer interval, the
  sweep request, the blocked alarm, the `space:` reason, the log lines, the
  chain machine's handling of a postponement and every transition not into
  `waiting` are unchanged.

## 4. Interfaces and files

- `tools/scheduler/src/runner/build-space.ts`: `LIGHT_PATHS`,
  `BUILD_FILE_NAMES`, `reserveFor`, the optional `reserve` of `needBytes` and
  `admit`, the class kept for an admitted stage and read from a claim on disk
  (AC-3, AC-4).
- `tools/scheduler/src/chain/driver.ts`: the launch passes
  `reserveFor(claim.state)` to `admit` and returns `space` on the deferral
  (AC-2, AC-3); `recordTransition` writes `cause`, `reason` and `space`
  (AC-1).
- `tools/scheduler/src/chain/types.ts`: the optional `space` of the
  `stage_failed` event (AC-2).
- `tools/scheduler/src/reflection/input.ts`: `events_summary.postponements`
  and the timeline's `cause`, `reason` and `space` (AC-5).
- `schemas/scheduler/event.json`: the three properties of `chain.transition`
  (AC-1).
- `schemas/scheduler/reflection-input.json`: `postponements` in
  `events_summary` (AC-5).
- `tools/scheduler/test/build-space.test.ts`: gains the tests of AC-3 and
  AC-4; its tests of spec 362 AC-2 and AC-3 call `needBytes` and `admit`
  without a class and write claims without a plan, so they stay as they are.
- `tools/scheduler/test/driver-2.test.ts`: the spec 362 AC-4 test "defers an
  implement step that does not fit" asserts the deferral event with
  `toEqual`, so it gains the `space` field of AC-2; the file gains the tests
  of AC-1 (a quota, a space and an other postponement each record their
  cause; a transition not into `waiting` records none) and a driver test of
  AC-3 (an implement stage whose plan names only files under tools/ is admitted
  with the light need). Its other spec 362 tests use the harness's plan,
  whose one file is a.txt at the root, which is not light, so they stay.
- `tools/scheduler/test/reflection.test.ts`: gains the test of AC-5.
- `tools/scheduler/test/`: a helper or fixture these tests need.

The source and test files above are under the sensitive path tools/scheduler/;
the two schema files are not sensitive.

The tests that name spec 362 (tools/scheduler/test/build-space.test.ts,
driver-2.test.ts and sweep.test.ts), spec 260 AC-10 (the `quota: true`
assertions in tools/scheduler/test/driver-1.test.ts, which use `toMatchObject`
and check that no transition outside `waiting` has `quota`) and spec 028 AC-5
(tools/scheduler/test/reflection.test.ts and
tools/scheduler/test/meta-reflection-input.test.ts, whose `events_summary`
fixtures are inputs, not results) were read, with the tests that read
`chain.transition` payloads (loop-1.test.ts asserts one transition with
`expect.objectContaining`). Only the driver-2 assertion named above holds an
assertion this spec makes false. The sweep tests defer stages with claims
that have no plan, so they keep their figures.

Marks written by this spec's pull request: on spec 362 AC-2 (amended by
AC-3), AC-3 (amended by AC-4) and AC-4 (amended by AC-2), and on spec 028
AC-5 (amended by AC-5).

## 5. Verification

- `pnpm test` runs, in CI's required `test` check:
  - `tools/scheduler/test/build-space.test.ts`: `reserveFor` gives `"light"`
    for an implement stage whose plan names `tools/scheduler/src/a.ts` and
    `specs/249-x/spec.md`, and `"build"` for each path AC-3 names as not light,
    for no plan, for a plan with no file and for a `waiting` state whose
    `resumeStage` is `implement` with a backend plan; `needBytes` with each
    class; AC-4's replay of the 22:53:19Z deferral, admitted with the plans and
    deferred without them.
  - `tools/scheduler/test/driver-2.test.ts`: the deferral event with `space`
    (AC-2); the `chain.transition` into `waiting` carrying `cause: "space"`,
    the reason and the figures, one with `cause: "quota"` beside `quota: true`,
    one with `cause: "other"` for a postponement of a failed pull-request
    read, and a transition into another stage carrying no `cause` (AC-1); an
    implement stage with a `tools/`-only plan admitted with the light need
    (AC-3).
  - `tools/scheduler/test/reflection.test.ts`: a period with two `space`
    transitions, one `quota` and one recorded without `cause` gives
    `by_cause` `{ space: 2, quota: 1, unknown: 1 }` and the same per week; the
    timeline carries the cause; the input validates (AC-5).
  - `tools/scheduler/test/events.test.ts`, unchanged: the schema's kind list
    still equals the code's, since no kind is added.
- The review reads, in the diff it is handed, that `BUILD_RESERVE_BYTES`,
  `LIGHT_RESERVE_BYTES`, `MIN_NEED_BYTES`, `BUILD_FLOOR_BYTES`,
  `BUILD_DEFER_S` and the `space:` reason text are unchanged (AC-6), and that
  the changed files are within section 4.

## 6. Open decisions

None.
