# 385. The findings filer runs again while a full batch is waiting, and the reflections see how old the oldest waiting finding is

Status: written 2026-12-23 from the delivery-system design for issue #1495;
specs derived from that design need no maintainer approval (design section
11). Marks two built specs:
[025-filer-results-and-wakes](../025-filer-results-and-wakes/spec.md) AC-12
(the findings filer is also due inside the debounce interval when a full
batch is waiting, AC-2 here) and
[028-reflection-agents](../028-reflection-agents/spec.md) AC-5
(`findings_pending` also carries the oldest waiting record's time and age,
AC-9 here). It keeps the batch rules of
[014-filer-batch-integrity](../014-filer-batch-integrity/spec.md) and
[019-filer-collapses-identical-records](../019-filer-collapses-identical-records/spec.md),
and the count of
[197-reflection-pending-count-skips-torn-queue-lines](../197-reflection-pending-count-skips-torn-queue-lines/spec.md).
Class: tooling. Domain: backend.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 6.1 (the standing agents, what wakes them and the inputs the
scheduler builds for them) and section 10 ("Small work skips layers": a
tooling spec hangs directly off a top design).

## 1. Goal

The findings queue grows faster than the filer empties it. This spec makes
the filer's number of runs follow the queue, and gives the reflections the
age of the oldest waiting finding, so that a reader of `post_merge_defects`
can tell how late that metric is.

What limits the filer today, read from the code and measured on the
scheduler's state on 2026-12-23 (counts only):

- A run decides at most 20 queue records (`BATCH` in
  `tools/scheduler/src/filer/input.ts`). Every run from 2026-12-12 to 2026-12-23 decided
  20 or more: every batch was full.
- A `finding_queued` event starts a run only when 6 hours have passed since
  the filer's last run ended (`standing.event_debounce`, spec 025 AC-12).
  So the filer runs at most four times a day, and it ran one to four
  times: 20 to 80 records a day.
- The queue took in 27 to 115 records a day in the same period, about 60 a
  day on average. 252 records were waiting, the oldest from 2026-12-20.
- One run of 20 records took 3.5 to 5.6 minutes, 36 to 52 turns and 2.09 to
  4.14 USD (four runs of 2026-12-22 and 2026-12-23), against bounds of 30
  minutes, 100 turns and 6 USD.

The three options of the issue, judged on this:

- **A further run while the queue is long: chosen.** A run takes about five
  minutes, and the six-hour wait after it is the limit. The filer becomes
  due again, whatever the debounce, while at least a full batch of records
  is waiting (AC-2). The debounce stays for the rest, so the filer still
  does not start a run for one or two records (the reason for spec 025
  AC-12).
- **A larger batch: not chosen.** At up to 4.14 USD for 20 records, a batch
  of 30 would pass the 6 USD bound, and a run stopped at a bound decides
  nothing. `BATCH` and the agent's bounds stay as they are (AC-7).
- **Dropping exact duplicates before the agent sees them: already done.**
  Spec 019 makes identical records ride on one batch entry. Of the 252
  waiting records, 250 were distinct under that rule. The `merge_into` and
  `discard` outcomes the issue counts are the filer's judgements on records
  that differ in text, and they need its investigation.

The cost of a record does not change (about 0.15 USD). What changes is
when it is spent: a day with 115 new records gets six runs, not four.

## 2. Out of scope

- The batch size, the filer's bounds, model and prompt, and
  agents/standing/findings-filer.md as a whole (AC-7).
- Any merging of records that are alike but not identical. Spec 019's rule
  for what makes two records the same stays.
- What holds every standing run: a pause, a quota postponement (spec 013
  AC-7), the launch order of spec 370, a restart that admits no new run,
  the slots. A filer that is due still waits for these (AC-3). The issue
  notes a `next_run` that was 8 hours past; if one of these holds is the
  cause, the age of AC-9 will show it, and it is a separate issue.
- The definition and the query of `post_merge_defects`. The metric still
  counts a bug issue in the week it is filed.
- The other standing agents. The backlog wake is the filer's alone.
- The console. It shows parameters and agent state as it does now.

## 3. Acceptance criteria

Terms. The *filer* is the standing agent whose `output` is `filer-result`.
A queue record is *unsettled* when its line in the findings queue is
present (it parses), it lies after the settled cursor (`settledCursor`,
spec 014) and the triage log holds no row for its ref: these are the
records `pendingCount` counts (spec 197 AC-1). The *record key* is
`recordKey` of spec 019 AC-1.

### The backlog

- AC-1. **The backlog is the number of batch entries waiting.**
  `tools/scheduler/src/filer/input.ts` exports a pure function
  `filerBacklog(queue, cursor, triage)` over the positional queue read, the stored cursor and the triage
  rows. It returns `count`: the number of distinct record keys among the
  unsettled records, leaving out every key equal to the key of a queue
  record whose latest triage row is a failed advisory (`outcome: security`
  with `failed: true`), since `buildFilerInput` does not offer such a copy
  as an entry of its own (spec 019 AC-1). It also returns `newest_at`: the
  latest `timestamp` among the records it counted, or `null`.
  - Given three unsettled records with one key and two more with keys of
    their own, then `count` is 3.
  - Given an unsettled record identical to a queue record whose latest
    triage row is a failed advisory, then it is not counted.
  - Given a torn queue line, a record at or before the settled cursor, or a
    record with a triage row, then it is not counted.
  - Given an empty queue, or every record settled, then `count` is 0 and
    `newest_at` is `null`.
  - Given a state in which `count` is at least 1 and fewer than 20 records
    are retried advisories or re-offered discards, when `buildFilerInput`
    runs on that state, then its `records` hold at least one of the counted
    records. A test holds this, so the backlog never counts a record the
    next batch cannot take.

### The backlog wake

- AC-2. **A full batch waiting makes the filer due.** A parameter
  `filer.backlog_wake` (number, default `20`, `0` to `1000`, `auto`) is
  defined in `agents/parameters.yaml` and read each tick. Its description
  says what it is: the number of waiting findings-queue records at which
  the findings filer starts a run without waiting out
  `standing.event_debounce`, with `0` turning it off (spec 385).
  Given the filer with `failures` 0 and either no `last_run` or a
  `last_run` whose `outcome` is `ok`; and `filerBacklog(...).count` at
  least the parameter's value; and the value greater than 0; when the
  scheduler ticks, then the filer is due, whether or not `pending_events`
  is empty and however recently its last run ended. Given a `count` below the value,
  or the value 0, then the filer is due exactly as before this spec: by
  `next_run`, or by `eventsWake` with the debounce of spec 025 AC-12.
  `eventsWake` itself does not change.
- AC-3. **A backlog wake is an ordinary due.** The backlog wake only adds a
  reason for the filer to be due. Given the filer is paused, or
  `postponed_until` is in the future, or a run of it is active, or the
  launch order holds it (spec 370 AC-3), or the restart admits no new run,
  then it starts no run, as for any other reason to be due. Given its
  trigger sets `min_interval` and its last run ended less than that long
  ago, then the backlog wake does not apply (spec 239 AC-2; the filer sets
  none today). A run started by a backlog wake is a run like any other: it
  receives and clears the pending events, builds its batch with
  `buildFilerInput`, and sets `last_run` and `next_run` as every run does.
- AC-4. **A failed run is retried once, and then not repeated by the
  backlog.** Given `failures` is 1 (a first failure that is owed its retry,
  spec 008 AC-3) and the count is at least the parameter's value, then the
  filer is due whatever `last_run` holds, and AC-5 is not consulted. The
  reason: a first failure keeps `next_run` and the received events as they
  were, so a run that the backlog started, with no event pending, would
  otherwise get no retry at the next tick as every other run does (spec
  025 AC-14). Given `failures` is 0 and `last_run.outcome` is not `ok` (the
  retry failed too), then the backlog wake does not apply, and the filer is
  due as before this spec: by the schedule, an urgent event, or a
  `finding_queued` event after the debounce.
- AC-5. **A run that settled nothing is not repeated by the backlog.**
  Given `failures` is 0 and `last_run.outcome` is `ok`; the triage log holds no row whose
  `run_id` is `last_run.run_id` and whose `ref` is a queue line number
  (digits only); and `newest_at` is `null` or not later than `last_run.at`;
  then the backlog wake does not apply. Given a counted record queued after
  `last_run.at`, or a row of that run for a queue ref, then it applies.
  The reason: an `ok` run writes a row for every record of its batch
  (`applyFilerResult` refuses a result that does not cover each ref), and
  AC-1 counts only records the next batch can take, so a backlog-woken run
  always settles something unless the batch is full of retried advisories
  and re-offered discards, which are bounded (spec 014 AC-5, spec 025
  AC-11). This guard holds the cost if either of those ever stops being
  true: the filer then runs at most once more for each newly queued record
  that is a batch entry of its own, and otherwise as before this spec.
- AC-6. **The runs follow the queue.** Given 45 unsettled records with 45
  distinct keys, `standing.event_debounce` at `6h`, `filer.backlog_wake` at
  20 and a filer whose last run ended `ok` one minute ago; when the
  scheduler ticks, then a run starts and settles 20; at the tick after it
  ends a second run starts and settles 20 more; at the tick after that no
  run starts (5 are waiting), and the 5 are offered when the debounce has
  passed or `next_run` has, as today. An integration test drives the loop
  through this with a fake harness.
- AC-7. **The batch and the agent are unchanged.** `BATCH` stays 20.
  agents/standing/findings-filer.md does not change: its trigger, bounds,
  model and prompt are as on `main`. `buildFilerInput` returns the same
  input for the same state as before this spec; it may share code with
  `filerBacklog`.
- AC-8. **A read failure fails nothing.** The scheduler computes the
  backlog at a tick only when it can matter: the parameter is greater than
  0 and the filer is not already due, not paused, not postponed, not active
  and not ruled out by its last run's outcome (AC-4). It reads the queue (positional), the cursor
  and the triage log as the reflection input reads them, once a tick, with
  no cache. Given one of the reads throws, then the backlog wake does not
  apply at that tick, `{kind: 'filer-backlog-read-failed', error}` is
  logged, and the rest of the tick runs as if the parameter were 0. A
  missing queue, cursor or triage file is an empty one, not a failure.

### The reflection input

- AC-9. **The reflections see the age of the oldest waiting finding.**
  `findings_pending` of the reflection input (spec 028 AC-5) gains two
  fields beside `queued` and `triage_by_outcome`:
  - `oldest_queued_at`: the earliest `timestamp` among the unsettled
    records (those `queued` counts) whose `timestamp` parses as a date, as
    that record's own string; `null` when there is none.
  - `oldest_age_days`: the time from `oldest_queued_at` to the moment the
    input is built, in days rounded to one decimal place; `null` when
    `oldest_queued_at` is `null`.

  Given unsettled records queued 2026-12-20T00:04:52Z and
  2026-12-22T10:00:00Z and an input built at 2026-12-23T06:04:52Z, then
  `oldest_queued_at` is the first record's `timestamp` and
  `oldest_age_days` is 3.3. Given no unsettled record, then both are
  `null` and `queued` is 0. Given the oldest unsettled record has a
  triage row, a torn line or a place at or before the settled cursor, then
  it is not the oldest: the next one is. `queued` and `triage_by_outcome`
  are computed as before. `schemas/scheduler/reflection-input.json` lists
  both fields in `findings_pending` (`oldest_queued_at` a string or null,
  `oldest_age_days` a number or null) and requires them. Every reflection
  agent's input carries them, the bounded overview of the meta-reflection
  included (spec 325 AC-1), wherever it carries `findings_pending`.
- AC-10. **The README says what wakes the filer.** `tools/README.md`
  describes the filer's wakes as they are after this spec: the daily
  schedule, an abandonment at once, a queue event after the debounce, and a
  full batch of waiting records at once (`filer.backlog_wake`).

## 4. Interfaces and files

The implementation changes or adds:

- `tools/scheduler/src/filer/input.ts`: `filerBacklog` (AC-1) and the
  oldest unsettled record's time (AC-9), beside `pendingCount`.
- `tools/scheduler/src/standing/state.ts`: a pure predicate for the backlog
  wake (AC-2 to AC-5), beside `eventsWake`, which stays as it is.
- `tools/scheduler/src/service/loop.ts`: the due computation of the
  standing agents reads the new parameter and applies the predicate to
  the filer (AC-2, AC-3, AC-8).
- `tools/scheduler/src/reflection/input.ts`: the two fields of
  `findings_pending` (AC-9).
- `tools/scheduler/src/reflection/meta-input.ts`: only if the bounded
  overview names the fields of `findings_pending` one by one (AC-9).
- `agents/parameters.yaml`: the parameter that AC-2 names.
- `schemas/scheduler/reflection-input.json`: the two fields (AC-9).
- `tools/README.md`: the sentence on the filer's wakes (AC-10).
- `tools/scheduler/test/`: the tests of every criterion. Those found by
  the searches for this spec:
  - `tools/scheduler/test/filer.test.ts` gains the cases of AC-1 beside
    its `pendingCount` cases (spec 197).
  - `tools/scheduler/test/standing-wakes.test.ts` holds the tests of spec
    025 AC-12 to AC-14; it gains the predicate's cases (AC-2, AC-4, AC-5)
    and the loop tests of AC-3, AC-6 and AC-8. Its existing `eventsWake`
    cases stay true, since `eventsWake` does not change.
  - `tools/scheduler/test/reflection.test.ts` holds the tests of the
    queued count (spec 197); it gains the cases of AC-9.
  - `tools/scheduler/test/meta-reflection-input.test.ts` has a fixture
    of `findings_pending` with `queued` and `triage_by_outcome` alone,
    which gains the two fields where the fixture is checked against the
    schema.
  - `tools/scheduler/test/schema.test.ts` checks every definition of the
    parameters file against its schema and so covers the new parameter;
    it gains a case for the two required fields if it has none for the
    reflection input's schema.

The searches found no existing test that the change makes false: no test
found queues 20 records with distinct keys and then expects the debounce to
hold a run back (`tools/scheduler/test/filer.test.ts` queues 25, but only
builds the input). A test that turns out to rely on that sets the new
parameter to 0 for itself, or is changed to the new rule; either way it
lies under the test directory named above.

Not changed, and written without backticks for that reason:
agents/standing/findings-filer.md, tools/scheduler/src/filer/apply.ts,
tools/scheduler/src/standing/run.ts, agents/metrics/post_merge_defects.yaml
and the two top designs, apart from this spec's bullet in the parent's
Children section, which the spec PR adds.

## 5. Verification

- Tests that `pnpm test` runs, so that CI's required `test` check carries
  them: the cases of AC-1 (each Given, the last one through
  `buildFilerInput`); the predicate's cases of AC-2, AC-4 and AC-5,
  including a threshold of 0, a count one below and at the threshold, a
  first failure with no event pending, a last run that failed twice, and a
  last run that settled nothing with and without a newer record; the loop tests of AC-3 (a paused and a postponed filer
  start no run at a full backlog), AC-6 (two runs, then none) and AC-8 (a
  read that throws logs `filer-backlog-read-failed`, starts no run and
  lets the tick finish); the cases of AC-9 (the worked example with its
  3.3, the empty queue, a settled oldest record) and the schema's
  acceptance of an input with the two fields and refusal of one without.
- The implement stage runs `pnpm test:affected` once when the work is done
  and reports its output in the pull request's description.
- The review, by reading the head and the diff it is handed: the diff
  changes no line of agents/standing/findings-filer.md and leaves `BATCH`
  at 20 (AC-7); `eventsWake` is unchanged (AC-2); the loop applies the
  backlog wake to the filer alone and after the pause, postponement and
  active checks (AC-3); `agents/parameters.yaml` holds the parameter with
  the type, default, range and mode of AC-2; `tools/README.md` reads as
  AC-10 asks.
- After the merge, not a check of the pull request: the next reflections
  read `findings_pending`. The issue's measures are that `queued` stays
  under about 50, that `finding.triaged` a week is at least
  `finding.queued` a week over two weeks, that `oldest_age_days` is under
  2, and that `post_merge_defects` for a week stops changing after the week
  ends. A reflection that finds otherwise changes `filer.backlog_wake`
  (it is `auto`) or files what it finds.

## 6. Open decisions

None.
