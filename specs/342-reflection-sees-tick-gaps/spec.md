# 342. The reflection and infra health inputs list the scheduler's tick gaps and idle windows

Status: written 2026-12-20 from the delivery-system design for issue #805 (a
`bottleneck` item of delivery reflection plan #804); specs derived from that
design need no maintainer approval (design section 11). Amends
[028-reflection-agents](../028-reflection-agents/spec.md) AC-5 (the fields of
the reflection input),
[064-disk-sweep-and-infra-health](../064-disk-sweep-and-infra-health/spec.md)
AC-5 (the fields of the infra health input) and
[096-stale-claim-drop-records-issue-released](../096-stale-claim-drop-records-issue-released/spec.md)
AC-1 and AC-2 (which claim the stale drop counts as open), each of which
carries a mark (section 4). All are built, so the marks are plain and this
spec's build carries out the amended behaviour.
Class: tooling. Domain: automation.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
sections 6.1 (the delivery reflection's plan names bottlenecks; infra health
watches the pipeline's own host) and 10 ("Small work skips layers");
[charter](../../docs/charter.md), the clause on bottlenecks ("all the data
necessary for this task must be available");
[026-event-store](../026-event-store/spec.md) AC-2 (the event kinds read here);
[100-host-outage-pauses-scheduler](../100-host-outage-pauses-scheduler/spec.md)
AC-6 and
[104-pending-restart-is-downtime](../104-pending-restart-is-downtime/spec.md)
AC-2 (the downtime log and its reasons);
[162-infra-health-counts-unclean-restarts](../162-infra-health-counts-unclean-restarts/spec.md)
AC-1 (the `started` line says how the previous process ended);
[164-wake-detection-covers-the-tick](../164-wake-detection-covers-the-tick/spec.md)
AC-1 to AC-4 (a wake is recorded as `sleep` downtime, a long tick as
`tick-overran`);
[181-infra-health-input-summarises-ticks](../181-infra-health-input-summarises-ticks/spec.md)
(the infra health input is bounded);
[252-where-the-waiting-is-metrics](../252-where-the-waiting-is-metrics/spec.md)
AC-7 (`scheduler_idle_hours`, the metric the gap total matches);
[260-quota-cut-runs-resume-and-are-recorded](../260-quota-cut-runs-resume-and-are-recorded/spec.md)
(a transition into `waiting` for a usage limit carries `quota: true`).

## 1. Goal

A reflection can say from its own input when the scheduler did not tick, when
it ticked but moved no chain, which issues each such stretch held, and what
was recorded as the cause. Infra health sees the same for its last 24 hours.

### What is wrong today

From 2026-12-08T14:21:04Z to 2026-12-09T09:17:01Z no tick ran, and #390, #391,
#392 and #433 each lost about 1136 minutes. The reflection input reduced
`slots.sample` to a count, so plan #804 could not say whether the host slept,
the service stopped, a quota held the chains or CI was slow. The answer was
recorded: `host.json` holds a `stopped` interval over the whole gap, and the
service log's `started` line says the previous process ended `unclean`.
Plan #1257 met the same wall: no chain moved for 39 hours from
2026-12-15T21:04Z, `scheduler_idle_hours` read 27.1, and nothing in the input
said why.

### What the rules below find

The spec stage ran the rules of section 3 over the live events from 2026-12-01
to 2026-12-20. These figures are history, not a fixture.

- 20 gaps of 15 minutes or more. `cause` is `sleep` for 7, `stopped` for 6,
  `tick-overran` for 3 and null for 4. The four without a cause are all on
  12-05 and 12-06, before the first `tick-overran` line (2026-12-08).
- 34 idle windows of an hour or more. In most of them every claim was in
  `waiting`, since 12-14 with `quota: true`. The clearest exception: on 12-12 from 08:24
  to 16:07 four chains sat in `verify` for 463 minutes while the scheduler
  ticked.
- The 39-hour stall reads as an idle window of 1075 minutes with four claims
  waiting on quota, followed by three gaps with cause `sleep`.

### Decisions

*(agent's call)* A `postponed` release keeps its claim. A chain postponed for
a usage limit records `issue.released` with reason `postponed`, but its claim
file stays and it resumes with no new `issue.claimed` (263 such releases in
the live events). Read as a release, it would hide the quota waits the issue
asks to see.

*(agent's call)* The stale drop records the release a postponed claim lacks.
When a person removes `in-progress` from such a claim, `claimOpen` today reads
the `postponed` release as the latest event and records nothing (spec 096),
so the claim would read as held from then on, in every gap and idle window.
AC-10 closes it in the store, where every reader sees it. The live events of
2026-10-01 to 2026-12-20 hold no claim ended this way, so no history needs
repair.

*(agent's call)* The causes come from `host.json` and from two kinds of
service-log line. The issue names the downtime log and the wakes of spec 164.
The wakes are in the downtime log as `sleep`; a tick that overran is only in
the service log, and it explains three of the 20 gaps. The `started` line is
read for the same reason: it is the record that separates a stop from a crash
or a power loss.

*(agent's call)* A long run does not hide an idle window. The issue asks for
windows in which no run *started*. A window in which one run was in flight is
therefore listed, with that run and its minutes, so the reader can tell a long
implement run from a wait, and can see the chains that waited beside it.

*(agent's call)* One cap for both lists, the 20 longest. Both inputs are put
in a prompt. The totals count every entry, so nothing is lost silently.

## 2. Out of scope

- A new event kind, a new metric, or a change to `scheduler_idle_hours` or
  `slots.sample`.
- A claim whose file a crash removed before its release was recorded. It
  reads as held until the issue is next released.
- The cause of any stall, and preventing one. This spec makes stalls readable.
- A window shorter than an hour, or a gap shorter than 15 minutes, as a listed
  entry. Gaps of 10 to 15 minutes are in the total only (AC-1).
- A gap that has not ended. Both inputs are built by a running scheduler, so a
  gap is listed once the sample that ends it is recorded.
- Runs with no `run.ended` event (still in flight, or lost in a crash). Their
  start is in no event, so an open window (AC-4) may hold one.
- The limits, actions, schedule and bounds of the agents that read the input,
  and the service-log part of the infra health input (spec 181).

## 3. Acceptance criteria

Definitions. The *range* is `[from, to)`: the period of a reflection input, or
the 24 hours before `now` for infra health. A *sample* is a `slots.sample`
event. Events are read in the order of `at`, then of insertion.

A claim is *held* at a time when the issue's latest `issue.claimed` or
`issue.released` event up to that time, leaving out releases with reason
`postponed`, is `issue.claimed`. A *claim entry* is `{issue, stage, since,
quota}`: `stage` and `since` are the `to` and the `at` of the issue's latest
`chain.transition` up to that time (both null with none), and `quota` is true
when that transition's payload has `quota: true`, else false. Claim entries
are in issue order.

`minutes` is always a length in minutes rounded to one decimal. Module
constants of `tools/scheduler/src/events/tick-gaps.ts`: `GAP_MINUTES` (15),
`GAP_TOTAL_MINUTES` (10), `IDLE_MINUTES` (60), `LIST_MAX` (20).

- AC-1. **Tick gaps are listed.** Given a sample in the range and the latest
  sample before it, which may lie before `from`, when they are `GAP_MINUTES`
  or more apart, then `tick_gaps.gaps` holds `{from, to, minutes, chains_from,
  chains_to, claims, claims_to, cause, downtime, restarted}`, where `from` and
  `to` are the two samples' `at`, `chains_from` and `chains_to` their `chains`
  (null when absent), `claims` the claim entries at `from`, and `claims_to`
  the issue numbers of the claims held at `to`. `tick_gaps` is
  `{threshold_minutes, total, gaps, omitted}`: `threshold_minutes` is
  `GAP_MINUTES`, and `total` is `{count, minutes}` over every interval between
  such samples of more than `GAP_TOTAL_MINUTES`, the rule of
  `scheduler_idle_hours` (spec 252 AC-7). Given a range of one UTC week from
  Monday to Monday, then `total.count` equals that metric's `n` for the week
  and `total.minutes` its `value` times 60, to the rounding. The first sample
  ever makes no gap.
- AC-2. **A gap names its recorded cause.** Given a gap, then `downtime` has
  one entry `{reason, minutes}` per reason whose recorded intervals overlap
  the gap, `minutes` being the length of the union of those intervals inside
  the gap, in the order `sleep`, `stopped`, `tick-overran`, `restart`, `host`.
  The first, second, fourth and fifth come from the downtime log of
  `host.json`. A `tick-overran` interval runs from the service-log line's
  `started_at` to its `at`. `cause` is the first reason in that order that
  covers at least half of the gap, or null when none does. `restart` and
  `host` come last because the loop still ticks while a restart is pending or
  the host is paused. `restarted` is `{at, previous}` of the first `started`
  line of the service log after the gap's `from` and not after its `to`, or
  null. Given a gap covered whole by both `stopped` and `host`, then `cause`
  is `stopped` and `downtime` lists both; given one with no overlap, then
  `cause` is null, `downtime` is `[]` and the gap is still listed.
- AC-3. **An unreadable downtime log does not hide a gap.** Given `host.json`
  is missing, then it reads as no downtime. Given it cannot be parsed or is
  invalid, then the gaps are listed with what the service log gives and
  `tick_gaps` also carries `downtime_error`, the error's message; the field is
  absent otherwise. The service log is read only when a gap is listed, from
  the earliest listed gap's `from`, and this read logs no skipped lines, since
  the other readers of the file report them.
- AC-4. **Idle windows are listed.** A *mark* is the `at` of a
  `chain.transition`, `issue.claimed` or `issue.released` event, or the
  `started_at` of a `run.ended` event of a chain (its `issue` is above 0).
  Given a stretch of the range that holds no mark and no part of a listed-size
  gap (`GAP_MINUTES` or more), is bounded on each side by a mark, an end of
  such a gap or an end of the range, is `IDLE_MINUTES` or longer, and during
  which at least one claim is held, then `idle_windows.windows` holds
  `{from, to, minutes, open, claims, runs, samples}`. `open` is true when the
  stretch ends at the range's `to`. `claims` holds the claim entries at
  `from`, counting the events at that instant; no mark falls inside, so they
  hold for the whole window. `runs` has `{issue, run_id, stage, minutes}` for
  each chain run whose `run.ended` event shows it in flight during the window,
  with its minutes inside it, by start time. `samples` is `{count, full}`: the
  samples in the window, and those of them with `active` at or above `slots`.
  `idle_windows` is `{threshold_minutes, total, windows, omitted}`, with
  `threshold_minutes` `IDLE_MINUTES` and `total` `{count, minutes}` over every
  such window. A stretch with no claim held, or with no sample in it, is not
  listed. Given a gap inside an otherwise idle stretch, then the parts before
  and after it are judged on their own, so no minute is in both lists.
- AC-5. **The lists are bounded.** Given more than `LIST_MAX` gaps or windows,
  then the list keeps the `LIST_MAX` longest (the later one on a tie) and
  `omitted` is the number left out, else 0. Both lists are in time order, and
  `total` counts the entries left out as well.
- AC-6. **The worked example.** Given the fixture file
  `tools/scheduler/test/fixtures/tick-gaps/2026-12.jsonl` (section 5) loaded
  as the event store, a `host.json` whose downtime log holds `{from:
  2026-12-08T14:21:04.608Z, to: 2026-12-09T09:17:01.119Z, reason: stopped}`, a
  service log with the line `{at: 2026-12-09T09:17:01.101Z, kind: started,
  previous: unclean}`, and the range 2026-12-08T13:00:00Z to
  2026-12-09T14:00:00Z, then:
  - `tick_gaps.total` is `{count: 1, minutes: 1135.9}`, and the one gap runs
    from `2026-12-08T14:21:04.512Z` to `2026-12-09T09:17:01.123Z` with
    `minutes` 1135.9, `chains_from` 4, `chains_to` 0, `claims` 390 (`verify`
    since `2026-12-08T14:00:15.248Z`), 391 (`implement` since
    `2026-12-08T13:13:37.362Z`), 392 (`review` since
    `2026-12-08T14:20:09.088Z`) and 433 (`fix` since
    `2026-12-08T13:54:48.670Z`), each with `quota` false, `claims_to`
    `[390, 391, 392, 433]`, `cause` `stopped`, `downtime` `[{reason: stopped,
    minutes: 1135.9}]` and `restarted` `{at: 2026-12-09T09:17:01.101Z,
    previous: unclean}`;
  - `idle_windows.total` is `{count: 1, minutes: 160}`, and the one window
    runs from `2026-12-09T10:50:00.000Z` to `2026-12-09T13:30:00.000Z` with
    `open` false, `claims` 391 (`verify` since `2026-12-09T10:10:00.000Z`,
    `quota` false), 392 (`waiting` since `2026-12-09T10:40:00.000Z`, `quota`
    true) and 433 (`waiting` since `2026-12-09T10:50:00.000Z`, `quota` true),
    `runs` `[]` and `samples.full` 0.
- AC-7. **The reflection input carries both.** Given any reflection agent,
  when `buildReflectionInput` builds its input, then it has `tick_gaps` and
  `idle_windows` for the range of its `period`, and
  `schemas/scheduler/reflection-input.json` requires and describes both,
  refusing unknown properties in them. `events_summary` is unchanged. The meta
  overview of spec 325 carries the two fields by its existing rule for a field
  it does not name, in its manifest and as `context` entries within its size
  limit.
- AC-8. **The infra health input carries both.** Given `buildInfraHealthInput`,
  then its input has `tick_gaps` and `idle_windows` for the 24 hours before
  `now`, and `schemas/scheduler/infra-health-input.json` requires both. Given
  the event index cannot be opened or read, then both are null, the input is
  still built, and `{kind: "error", error: "tick gaps: <message>"}` is logged,
  since this agent must run when the state volume is in trouble. The infra
  health schema allows null for each; the reflection schema does not.
- AC-9. **The prompts say how to read them.** In substance:
  - `agents/standing/delivery-reflection.md`: `tick_gaps` lists the stretches
    in which no tick ran, with the claims held and the recorded `cause`, where
    null means none was recorded; `restarted.previous` `unclean` means the
    process ended with no recorded stop (a crash, a kill or a power loss). `idle_windows` lists those in which the
    scheduler ticked but no chain moved. A claim in `waiting` with `quota`
    true waited for a usage limit; one in `verify` waited for CI or the board;
    `runs` names a long run in flight; `samples.full` equal to `count` means
    every slot was taken. A plan item about lost time names the gap or window
    with its minutes, its issues and its cause, or says no cause was recorded.
  - `agents/standing/infra-health.md`: the two fields are named among the
    input's parts with the same reading; a silence's cause is read from the
    gap's `cause` where it has one; null for a whole field means it could not
    be computed; and neither a gap nor an idle window is a finding by itself.
    Every limit and every other paragraph of that prompt is unchanged.

- AC-10. **A stale drop ends a postponed claim.** Given a claim file whose
  issue no longer carries `in-progress`, and the issue's latest `issue.claimed`
  or `issue.released` event, leaving out releases with reason `postponed`, is
  `issue.claimed`, when the tick drops the claim as stale, then it records
  `issue.released` with reason `stopped`, as spec 096 AC-1 does, also when a
  `postponed` release is the latest event. Given that latest counted event is a
  release, or there is none, then nothing is recorded. This is the rule of a
  *held* claim above, so the issue is not held after the drop.

## 4. Marks

- Spec 028 AC-5 gains, before its existing marks,
  `Amended by [342-reflection-sees-tick-gaps](../342-reflection-sees-tick-gaps/spec.md) AC-7: the input also carries tick_gaps and idle_windows, the stretches of the period in which no tick ran or no chain moved.`
- Spec 064 AC-5 gains, before its existing marks,
  `Amended by [342-reflection-sees-tick-gaps](../342-reflection-sees-tick-gaps/spec.md) AC-8: the input also carries tick_gaps and idle_windows for the last 24 hours, and the prompt says how to read them.`

- Spec 096 AC-1 gains
  `Amended by [342-reflection-sees-tick-gaps](../342-reflection-sees-tick-gaps/spec.md) AC-10: a release with reason postponed does not close the open claim.`
- Spec 096 AC-2 gains
  `Amended by [342-reflection-sees-tick-gaps](../342-reflection-sees-tick-gaps/spec.md) AC-10: an issue.released with reason postponed is not the release that leaves no claim open.`

Spec 181 is not marked: it bounds and describes the service-log part of the
input, which stays as it is. Spec 325 is not marked: its overview already
covers any field of the canonical input.

## 5. Interfaces and files

- `tools/scheduler/src/events/tick-gaps.ts` (new): the constants of section 3
  and `readTickGaps(paths, db, {from, to})`, which returns a promise of
  `{tick_gaps, idle_windows}` from the open event index, `readHostState` and
  `readRecentJsonLines`. Both builders call it; neither holds a rule of its
  own. It parses the payloads of the samples it reports on, not of every
  sample in the range: a week holds some tens of thousands.
- `tools/scheduler/src/events/claimed.ts`: `claimOpen` leaves out releases
  with reason `postponed` (AC-10).
- `tools/scheduler/src/reflection/input.ts`: the two fields (AC-7).
- `tools/scheduler/src/standing/infra-health-input.ts`: the two fields and the
  null case (AC-8).
- `schemas/scheduler/reflection-input.json` and
  `schemas/scheduler/infra-health-input.json`: the two required fields.
- `agents/standing/delivery-reflection.md` and
  `agents/standing/infra-health.md`: the text of AC-9.
- `tools/scheduler/test/fixtures/tick-gaps/2026-12.jsonl` (new): the events
  of AC-6, in the store's line format, each with an `id`. To the gap they are
  the recorded ones of the four issues, thinned; after it they are made up:
  - `issue.claimed` for 390, 391, 392 and 433 at 2026-12-08T12:40:00.000Z;
  - transitions to `implement` (390, 12:50:15.109Z), `plan` and `implement`
    (391, 13:12:48.896Z and 13:13:37.362Z), `review` and `fix` (433,
    13:54:48.073Z and 13:54:48.670Z), `verify` (392, 13:57:48.050Z), `verify`
    (390, 14:00:15.248Z) and `review` (392, 14:20:09.088Z), all on 12-08;
  - on 12-09, transitions to `review` (390, 09:17:33.000Z), `merge` (390,
    10:05:00.000Z) and `done` (390, 10:05:10.000Z, with its `issue.released`,
    reason `done`), `verify` (391, 10:10:00.000Z), `waiting` with `quota: true`
    (392 at 10:40:00.000Z and 433 at 10:50:00.000Z, each with its
    `issue.released`, reason `postponed`) and `review` (392, 13:30:00.000Z);
  - a sample every five minutes from 12:41:04.512Z to 14:21:04.512Z on 12-08,
    the last with `chains` 4, and from 09:17:01.123Z to 13:57:01.123Z on
    12-09, the first with `chains` 0; `slots` is 4 in all, and `active` is
    below 4 in all samples on 12-09.
- Tests:
  - `tools/scheduler/test/tick-gaps.test.ts` (new): AC-1 to AC-6;
  - `tools/scheduler/test/loop-1.test.ts`: AC-10, beside the stale-claim tests of
    spec 096;
  - `tools/scheduler/test/reflection.test.ts`: AC-7, and the delivery prompt of
    AC-9;
  - `tools/scheduler/test/infra-health-input.test.ts`: AC-8, and the infra
    health prompt of AC-9;
  - `tools/scheduler/test/meta-reflection-input.test.ts`: `META_FIELDS` and
    the generated meta input gain the two fields, which the schema now
    requires, so that its existing cases still validate and stay in bounds.
- `specs/028-reflection-agents/spec.md`,
  `specs/064-disk-sweep-and-infra-health/spec.md` and
  `specs/096-stale-claim-drop-records-issue-released/spec.md`: the marks of section 4,
  written by the spec PR, as is this spec's line in the parent design.

The scheduler's sources and the agents' definitions are sensitive paths
(process-spec section 5), so the implementation PR gets the security review.
The change reads state the scheduler already holds, adds one case in which an
existing release is recorded (AC-10), and gives no agent a tool, an action or a
credential. The new fields hold issue numbers, stage
names, run ids, times and counts, and one error message about `host.json`.

## 6. Verification

- `pnpm test`, run by CI's required `test` check, passes with these tests:
  - `tick-gaps.test.ts`: the worked example of AC-6; a gap of exactly 15
    minutes listed and one a millisecond shorter not; gaps of exactly 10
    minutes and of 12 minutes for `total`; a gap whose first sample lies
    before `from`; `total` against `scheduler_idle_hours` computed by
    `computeMetrics` over the same events for a Monday-to-Monday range; each
    cause of AC-2, a gap under half covered, the order of two full covers, and
    overlapping intervals of one reason counted once; a missing and an invalid
    `host.json` (AC-3); a window held only by a postponed claim, one with no
    claim, one with a run in flight, one cut by a gap, one cut at `from`, an
    open one, and one a millisecond under an hour (AC-4); 25 gaps and 25
    windows (AC-5);
  - `loop-1.test.ts`: a stale claim whose events are `issue.claimed` then
    `issue.released` `postponed` gains one `issue.released` `stopped`; one
    whose `postponed` release is followed by a `done` release gains none; the
    existing stale-claim tests of spec 096 pass unchanged (AC-10). In
    `tick-gaps.test.ts`, the events of the first case hold no claim after the
    `stopped` release, so an hour after it is no idle window;
  - `reflection.test.ts`: the input of each of the three reflection agents has
    both fields and validates, an input without one of them does not, and the
    delivery prompt names both fields, `cause` and `quota`;
  - `infra-health-input.test.ts`: the two fields over the last 24 hours, the
    null case with its log line when the index cannot be opened, the schema,
    and the prompt's new sentences beside the existing prompt assertions.
- The review judges by reading that the infra health prompt's limits are
  unchanged and that the diff adds no event kind and no metric.
- The implement stage runs `readTickGaps` over a copy of the live event store
  for 2026-12-01 to 2026-12-20 and reports the counts in the pull request's
  description beside those of section 1. This is a report, not a criterion.
- After the build merges, the next delivery reflection's `input.json` carries
  both fields, and its plan can name the cause of a gap without reading the
  state directory.

## 7. Open decisions

None.
