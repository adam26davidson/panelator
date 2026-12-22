# 252. Metrics that show where the waiting is: queue wait, chain time, time per stage, maintainer wait, postponement and scheduler idle time

Status: written 2026-12-13 from the delivery-system design for issue #498 (a
`metric_change` item of delivery reflection plan #494); specs derived from that
design need no maintainer approval (design section 11). It adds metric
definitions only and marks no other spec.
Class: tooling. Domain: automation (sensitive paths, process-spec section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
sections 6.1 (the delivery reflection's plan names bottlenecks), 6.2 (a
new metric carries its console exposure), 7 (metrics are
discovered and changed by the reflection agents; raw events, derived metrics)
and 10 ("Small work skips layers"); [charter](../../docs/charter.md) clause on
bottlenecks ("Bottlenecks to delivery speed must be periodically sought out,
identified and eliminated, so all the data necessary for this task must be
available"); [027-metrics](../027-metrics/spec.md) AC-1 (a metric is a
definition file) and its weekly buckets;
[026-event-store](../026-event-store/spec.md) AC-2 (the event
kinds `issue.eligible`, `issue.claimed`, `chain.transition`, `merge`,
`question`, `pause.started`, `pause.ended`, `slots.sample`);
[147-metric-query-reads-only-events](../147-metric-query-reads-only-events/spec.md)
AC-2 (a query reads only `events`, `json_each` and `json_tree`);
[028-reflection-agents](../028-reflection-agents/spec.md) AC-9 (a metric
change is proposed by a plan item and written by the spec stage).

## 1. Goal

`issue_to_merge_days` (12.7 in bucket 2026-11-16, n 37) adds together several
kinds of waiting: the queue before a claim, pauses on the maintainer, quota
postponements, time the scheduler is not running, and a chain of a few hours.
Its own rationale says that the stage durations and the eligible-to-claimed
wait explain a rise, but neither is a metric. The charter asks that the data
needed to find bottlenecks be available. Reflections have worked these figures
out by hand instead. For #130's 32 hours: 8.2 h paused on the maintainer,
7.9 h postponed for quota, 6.1 h with the scheduler idle, 3.4 h in verify and
6.5 h of agent runs. Idle time shows only as a hole in `slots.sample`.

This spec adds eleven metric definitions under `agents/metrics/`, each a query
over the events (spec 027, spec 147). Read together, they split
`issue_to_merge_days` into its parts:

| Metric | Measures | Per | Bucket |
|---|---|---|---|
| `eligible_to_claimed_days` | the queue: first `issue.eligible` to first `issue.claimed` | issue (median) | week of the first claim |
| `chain_hours` | first claim to final merge, less maintainer pauses | merged issue (median) | week of the merge |
| `stage_minutes_spec`, `stage_minutes_plan`, `stage_minutes_implement`, `stage_minutes_verify`, `stage_minutes_review`, `stage_minutes_fix` | time in one chain stage | merged issue that entered the stage (median) | week of the merge |
| `maintainer_wait_hours` | a question's `sent` to its `answered` | answered question (median) | week of the answer |
| `postponed_hours` | time in the `waiting` stage | merged issue (mean, zero counted) | week of the merge |
| `scheduler_idle_hours` | gaps of more than ten minutes between `slots.sample` events | week (sum) | week of the sample that ends the gap |

The new metrics need no code change. The loader, `computeMetrics`, the
reflection input and the console's History screen
(`console/src/pages/history/History.tsx`) handle every definition under
`agents/metrics/` the same way. So the definitions reach the reflections and
the console with no further work, which is the console exposure that design
section 6.2 asks of a new metric.

## 2. Out of scope

- Any change to `issue_to_merge_days` or any other existing metric.
- New events or event fields. Every metric reads events that are already
  recorded (section 6 explains why the `downtime` entries of specs 100 and 104
  are not used).
- A metric for the design or question-check stages. The issue names six stages,
  and only those six get a metric.
- Time with the host paused by an outage (spec 100). A paused tick still
  records `slots.sample` (`tools/scheduler/src/service/loop.ts`, the sample
  comes before the paused-host check), so that time is not a gap and does not
  count as idle. A disk-full pause does count, because its tick returns before
  sampling.
- Splitting a gap that spans weeks across those weeks (section 6).
- A new goal in the metric goal list. Every new metric uses `speed`.
- The reflection prompts. They read whatever `metrics` the input carries.

## 3. Acceptance criteria

All times below are UTC. A bucket is the Monday of the week that holds the
event named in its row of the section 1 table (`date(at, 'weekday 0', '-6
days')`), as for every metric. A bucket with no row is `null` with `n` 0
(spec 027). "Merged in the week" means: the issue's latest `merge` event before
`:to` has its `at` in that week. Earlier `merge` events of the same issue are
ignored.

- AC-1. Amended by [371-chain-starts-at-the-claim-that-merged](../371-chain-starts-at-the-claim-that-merged/spec.md) AC-1: the registry test lists twenty-five definitions, `final_chain_hours` and `eligible_to_final_chain_days` among them, and its counts become twenty-five. Amended by [260-quota-cut-runs-resume-and-are-recorded](../260-quota-cut-runs-resume-and-are-recorded/spec.md) AC-11: the registry test lists twenty-two definitions, `quota_hours` among them, and its counts become twenty-two. **The definitions ship.** Given the repository, when the metric
  definitions under `agents/metrics/` load (spec 027 AC-1, spec 147 AC-2),
  then each of the eleven files of section 4 loads with the `name`, `goal`,
  `description`, `unit`, `direction` and `query` that section 4 gives it,
  `introduced` the date the implementation writes the file, and a
  `rationale` of at least 200 characters that says which decision the metric
  drives (section 4 gives the text). The registry test in
  `tools/scheduler/test/metrics.test.ts` lists twenty-one definitions,
  sorted, with these eleven among them, and every count of ten metrics in that
  file becomes twenty-one.
- AC-2. **The queue wait.** Given an issue whose first `issue.claimed` is at
  `C` in the reported range, when `eligible_to_claimed_days` is computed,
  then the issue's value is the days from its earliest `issue.eligible` with
  `at` at or before `C` to `C`. Later claims (a resume after a pause, a
  re-claim after a release) are ignored. An issue with no `issue.eligible` at
  or before `C` is left out. The bucket's `value` is the median of its
  issues' values (the mean of the two middle values when their number is
  even), and `n` is how many issues it has.
- AC-3. **The chain time.** Given an issue merged in the week at `M`, with
  its first `issue.claimed` at `C` at or before `M`, when `chain_hours` is
  computed, then the issue's value is the hours from `C` to `M`, minus the
  part of every pause of the issue that falls inside `[C, M]`. A pause runs
  from a `pause.started` to the issue's earliest `pause.ended` at or after it,
  or to `M` when there is none. A merged issue with no `issue.claimed` is left
  out. The bucket's `value` is the median, and `n` is how many issues it has.
  Postponements and scheduler downtime stay in this value: `postponed_hours`
  and `scheduler_idle_hours` measure them.
- AC-4. **Time in a stage.** Given an issue merged in the week at `M`, when
  `stage_minutes_<S>` is computed for `S` one of `spec`, `plan`,
  `implement`, `verify`, `review` and `fix`, then the issue's value is the
  sum over its `chain.transition` events with `payload.to` equal to `S` and
  `at` at or before `M`. Each such event adds the minutes from its `at` to
  the `at` of the issue's next `chain.transition` at or before `M`, or to `M`
  when there is none. Transitions are ordered by `at`, then by `id`. Every
  transition of the issue counts, including those of earlier chains that
  were released or abandoned. An issue with no transition into `S` is left
  out. The bucket's `value` is the median over the issues that remain, and
  `n` is how many they are. So a week in which merges happened but none
  entered `S` is `null` with `n` 0.
- AC-5. **The maintainer's wait.** Given `question` events, when
  `maintainer_wait_hours` is computed, then each `question_comment_id` that
  has an `answered` entry gives one value. That value is the hours from the
  earliest `sent` entry with that id to the earliest `answered` entry with
  that id (before `:to`), placed in the week of the answer. A question with
  no `sent` entry, or one answered before it was sent, is left out. A
  question sent and not yet answered gives no value. A follow-up question has
  its own comment id, so it counts on its own. The bucket's `value` is the
  median, and `n` is how many questions it has.
- AC-6. **Postponement.** Given an issue merged in the week at `M`, when
  `postponed_hours` is computed, then the issue's value is the hours from
  each of its `chain.transition` events into `waiting` to the next
  transition, measured as AC-4 measures a stage. An issue that never waited
  has value 0 and still counts. The bucket's `value` is the mean over every
  issue merged in the week, and `n` is the number of those issues.
- AC-7. **Scheduler idle time.** Given `slots.sample` events, when
  `scheduler_idle_hours` is computed, then every sample whose `at` is in the
  reported range is compared with the latest sample before it. That earlier
  sample may lie before `:from`. When the interval between them, rounded to
  the millisecond, is more than 600000 ms (ten minutes), its full length in
  hours is a gap, and the gap belongs to the week of the later sample. An
  interval of exactly ten minutes is not a gap. The first sample ever has no
  predecessor and makes no gap. A week holding at least one sample has
  `value` equal to the sum of its gaps' hours and `n` equal to the number of
  gaps, so a week with samples and no gap is `value` 0 with `n` 0. A week
  with no sample at all is `null` with `n` 0, and the gap that covers it is
  counted in the week of the sample that ends it.
- AC-8. **The worked example.** Given these events (all on 2026-11-xx):
  - issue 7: `issue.eligible` at 09T08:00 and 10T08:00; `issue.claimed`
    at 11T08:00 and 12T08:00; `chain.transition` to `spec` at 11T08:00,
    `plan` 11T09:00, `implement` 11T09:30, `waiting` 11T10:30, `implement`
    11T14:30, `paused` 11T15:00, `implement` 12T08:00, `verify` 12T09:00,
    `review` 12T09:45, `fix` 12T10:00, `review` 12T10:20 and `merge`
    12T10:30; `pause.started` at 11T15:00; `question` `sent` with
    `question_comment_id` 900 at 11T15:01; `question` `answered` with id 900
    and `pause.ended`, both at 12T07:00; `merge` at 12T10:40;
  - issue 8: `chain.transition` to `implement` at 12T20:00 and `merge` at
    13T00:00 (no claim recorded);
  - `slots.sample` at 22T22:44:15, 22T22:45:00, 23T04:39:00, 23T04:39:45,
    23T04:49:45 and 23T05:00:45,

  when the metrics are computed from `2026-11-09` to `2026-11-30`, then bucket
  `2026-11-09` has: `eligible_to_claimed_days` 2 (n 1);
  `chain_hours` 10.6667 (26 h 40 min less the 16 h pause; n 1);
  `stage_minutes_spec` 60 (n 1), `stage_minutes_plan` 30 (n 1),
  `stage_minutes_implement` 195 (the median of issue 7's 150 and issue 8's
  240; n 2), `stage_minutes_verify` 45 (n 1), `stage_minutes_review` 25
  (n 1) and `stage_minutes_fix` 20 (n 1); `maintainer_wait_hours` 15.9833
  (n 1); and `postponed_hours` 2 (issue 7's 4 h and issue 8's 0; n 2).
  `scheduler_idle_hours` is 0 with n 0 in bucket `2026-11-16`, and 6.0833
  with n 2 in bucket `2026-11-23`: the 5.9 h gap from 22:45 on 11-22 to 04:39
  on 11-23, plus the 11-minute gap ending at 05:00:45. The 10-minute interval
  ending at 04:49:45 is not counted. Computed from `2026-11-23` alone, bucket
  `2026-11-23` is the same, because the gap's earlier sample lies before
  `:from`. Every other bucket of these metrics is `null` with `n` 0.
- AC-9. **The fixture report.** Given the fixture events under
  `tools/scheduler/test/fixtures/events/` and the range of `expected.json`
  (`2026-09-14` to `2026-10-26`), when the report is computed, then the new
  metrics have these buckets, and every bucket not listed is `null` with `n`
  0:
  - `eligible_to_claimed_days`: `2026-09-14` 0.00208333 (3 minutes, the
    median of 1 and 5; n 2);
  - `chain_hours`: `2026-09-14` 48.95 (n 2);
  - `stage_minutes_implement`: `2026-09-14` 2880 (n 1);
  - `stage_minutes_verify`: `2026-09-14` 60 (n 1);
  - `stage_minutes_review`: `2026-09-14` 1260 (n 1);
  - `stage_minutes_fix`: `2026-09-14` 1440 (n 1) and `2026-10-12` 1440
    (n 1);
  - `stage_minutes_spec` and `stage_minutes_plan`: no bucket listed;
  - `maintainer_wait_hours`: `2026-09-21` 48 (question 500; n 1);
  - `postponed_hours`: 0 with n 2 at `2026-09-14`, and 0 with n 1 at
    `2026-09-28`, `2026-10-12` and `2026-10-19`;
  - `scheduler_idle_hours`: `2026-09-14` 0 (n 0), from the fixtures' one
    sample, which has no predecessor.

## 4. Interfaces and files

- `agents/metrics/` (sensitive, under `agents/`): eleven new files, one per
  metric:
  - `agents/metrics/eligible_to_claimed_days.yaml`
  - `agents/metrics/chain_hours.yaml`
  - `agents/metrics/stage_minutes_spec.yaml`
  - `agents/metrics/stage_minutes_plan.yaml`
  - `agents/metrics/stage_minutes_implement.yaml`
  - `agents/metrics/stage_minutes_verify.yaml`
  - `agents/metrics/stage_minutes_review.yaml`
  - `agents/metrics/stage_minutes_fix.yaml`
  - `agents/metrics/maintainer_wait_hours.yaml`
  - `agents/metrics/postponed_hours.yaml`
  - `agents/metrics/scheduler_idle_hours.yaml`

  Each file has `goal: speed` and `direction: lower`. The fields that differ
  are listed below, with the rationale text and the query. Each query reads
  only `events` and returns `bucket`, `value` and `n`. `<S>` stands for the
  stage in the name of a `stage_minutes_<S>` file.

  **`eligible_to_claimed_days`**: `unit: days`; `description: Median days
  from an issue's first eligibility to its first claim`; rationale:
  "issue_to_merge_days mixes the time an issue waits in the queue with the
  time its chain takes, so a rise in it does not say which grew. This
  measures the queue alone: for each issue first claimed in the week, the
  days from its first issue.eligible event (the first tick that found it
  eligible) to that first claim. A median is used so that one issue held back
  for weeks does not hide a healthy week. It drives the slot count and the
  shortlist's ranking: a high value with short chains says issues wait for a
  slot, not for work."

  ```sql
  WITH c AS (
      SELECT issue, min(at) AS claimed_at FROM events WHERE kind = 'issue.claimed' AND issue IS NOT NULL GROUP BY issue),
    d AS (
      SELECT date(c.claimed_at, 'weekday 0', '-6 days') AS bucket,
             julianday(c.claimed_at) - julianday((SELECT min(e.at) FROM events e WHERE e.kind = 'issue.eligible' AND e.issue = c.issue AND e.at <= c.claimed_at)) AS v
      FROM c WHERE c.claimed_at >= :from AND c.claimed_at < :to),
    x AS (
      SELECT bucket, v, row_number() OVER (PARTITION BY bucket ORDER BY v) AS rn, count(*) OVER (PARTITION BY bucket) AS c FROM d WHERE v IS NOT NULL)
    SELECT bucket, avg(v) AS value, c AS n FROM x WHERE rn IN ((c + 1) / 2, (c + 2) / 2) GROUP BY bucket
  ```

  **`chain_hours`**: `unit: hours`; `description: Median hours from an
  issue's first claim to its final merge, less maintainer pauses`;
  rationale: "The time from an issue's first claim to its final merge is
  what the pipeline itself takes once the queue is behind it. The
  maintainer's pauses, from pause.started to pause.ended, are left out,
  because they are the maintainer's time and maintainer_wait_hours measures
  them. Quota postponements and scheduler downtime stay in, and
  postponed_hours and scheduler_idle_hours say how much of the value they
  are. A median over the issues merged in the week is used. It drives the
  delivery reflection's bottleneck question: with eligible_to_claimed_days
  beside it, it splits issue_to_merge_days into queue and chain."

  ```sql
  WITH m AS (
      SELECT e.issue, e.at AS merged_at, date(e.at, 'weekday 0', '-6 days') AS bucket FROM events e
      WHERE e.kind = 'merge' AND e.issue IS NOT NULL AND e.at >= :from AND e.at < :to
        AND NOT EXISTS (SELECT 1 FROM events x WHERE x.kind = 'merge' AND x.issue = e.issue AND x.at > e.at AND x.at < :to)),
    c AS (SELECT issue, min(at) AS claimed_at FROM events WHERE kind = 'issue.claimed' AND issue IS NOT NULL GROUP BY issue),
    p AS (
      SELECT s.issue, s.at AS started,
             (SELECT min(e.at) FROM events e WHERE e.kind = 'pause.ended' AND e.issue = s.issue AND e.at >= s.at) AS ended
      FROM events s WHERE s.kind = 'pause.started' AND s.issue IS NOT NULL),
    d AS (
      SELECT m.bucket AS bucket,
             (julianday(m.merged_at) - julianday(c.claimed_at)
              - coalesce((SELECT sum(max(0, julianday(min(coalesce(p.ended, m.merged_at), m.merged_at)) - julianday(max(p.started, c.claimed_at))))
                          FROM p WHERE p.issue = m.issue), 0)) * 24 AS v
      FROM m JOIN c ON c.issue = m.issue AND c.claimed_at <= m.merged_at),
    x AS (
      SELECT bucket, v, row_number() OVER (PARTITION BY bucket ORDER BY v) AS rn, count(*) OVER (PARTITION BY bucket) AS c FROM d)
    SELECT bucket, avg(v) AS value, c AS n FROM x WHERE rn IN ((c + 1) / 2, (c + 2) / 2) GROUP BY bucket
  ```

  **`stage_minutes_<S>`** (six files, `S` one of `spec`, `plan`, `implement`,
  `verify`, `review`, `fix`): `unit: minutes`; `description: Median minutes
  a merged issue spent in the <S> stage`; rationale, with `<S>` filled in:
  "A chain's time is spent in its stages, and a rise in chain_hours does not
  say which stage grew. For each issue merged in the week that entered the
  <S> stage, this sums the minutes from each chain.transition into <S> to the
  issue's next transition, and takes the median over those issues. An issue
  that never entered the stage is left out, so n, read beside
  merged_per_week, says how many merges used it. It drives the choice of
  which stage to speed up (its model, prompt, bounds or checks) when
  chain_hours rises." The query, with `'<S>'` the stage's name as a string
  literal (`'spec'` in `stage_minutes_spec.yaml`):

  ```sql
  WITH m AS (
      SELECT e.issue, e.at AS merged_at, date(e.at, 'weekday 0', '-6 days') AS bucket FROM events e
      WHERE e.kind = 'merge' AND e.issue IS NOT NULL AND e.at >= :from AND e.at < :to
        AND NOT EXISTS (SELECT 1 FROM events x WHERE x.kind = 'merge' AND x.issue = e.issue AND x.at > e.at AND x.at < :to)),
    t AS (
      SELECT m.issue, m.bucket, m.merged_at, json_extract(e.payload, '$.to') AS stage, e.at,
             coalesce(lead(e.at) OVER (PARTITION BY e.issue ORDER BY e.at, e.id), m.merged_at) AS until
      FROM m JOIN events e ON e.kind = 'chain.transition' AND e.issue = m.issue AND e.at <= m.merged_at),
    d AS (SELECT bucket, sum((julianday(until) - julianday(at)) * 1440) AS v FROM t WHERE stage = '<S>' GROUP BY issue, bucket),
    x AS (
      SELECT bucket, v, row_number() OVER (PARTITION BY bucket ORDER BY v) AS rn, count(*) OVER (PARTITION BY bucket) AS c FROM d)
    SELECT bucket, avg(v) AS value, c AS n FROM x WHERE rn IN ((c + 1) / 2, (c + 2) / 2) GROUP BY bucket
  ```

  **`maintainer_wait_hours`**: `unit: hours`; `description: Median hours
  from a question's sending to its answer`; rationale: "A question sent to
  the maintainer stops its issue until the answer arrives, and the charter
  asks that the maintainer be needed only for decisions that are really
  theirs. This measures how long that stop lasts: for each question answered
  in the week, the hours from its sent entry to its answered entry, matched
  by the question comment. A median is used. It drives how questions are
  delivered and reminded (the Telegram channel and the reminder interval),
  and, beside questions_per_week, whether the number of pauses or their
  length is what costs delivery time."

  ```sql
  WITH s AS (
      SELECT json_extract(payload, '$.question_comment_id') AS q, min(at) AS sent_at FROM events
      WHERE kind = 'question' AND json_extract(payload, '$.event') = 'sent' AND json_extract(payload, '$.question_comment_id') IS NOT NULL GROUP BY q),
    a AS (
      SELECT json_extract(payload, '$.question_comment_id') AS q, min(at) AS answered_at FROM events
      WHERE kind = 'question' AND json_extract(payload, '$.event') = 'answered' AND at < :to AND json_extract(payload, '$.question_comment_id') IS NOT NULL GROUP BY q),
    d AS (
      SELECT date(a.answered_at, 'weekday 0', '-6 days') AS bucket, (julianday(a.answered_at) - julianday(s.sent_at)) * 24 AS v
      FROM a JOIN s ON s.q = a.q AND s.sent_at <= a.answered_at WHERE a.answered_at >= :from),
    x AS (
      SELECT bucket, v, row_number() OVER (PARTITION BY bucket ORDER BY v) AS rn, count(*) OVER (PARTITION BY bucket) AS c FROM d)
    SELECT bucket, avg(v) AS value, c AS n FROM x WHERE rn IN ((c + 1) / 2, (c + 2) / 2) GROUP BY bucket
  ```

  **`postponed_hours`**: `unit: hours`; `description: Mean hours a merged
  issue spent postponed in the waiting stage`; rationale: "A chain postponed
  for a usage limit or a network failure sits in the waiting stage until it
  may run again, and that time is spent neither by an agent nor by the
  maintainer. For each issue merged in the week, this sums the hours from
  each chain.transition into waiting to the issue's next transition, and
  averages over all the week's merged issues, counting those that never
  waited as zero, so the value is the postponement each merge carried. It
  drives the slot count, the model tiers and the quota fallbacks: a rise says
  the runs outgrow the quota."

  ```sql
  WITH m AS (
      SELECT e.issue, e.at AS merged_at, date(e.at, 'weekday 0', '-6 days') AS bucket FROM events e
      WHERE e.kind = 'merge' AND e.issue IS NOT NULL AND e.at >= :from AND e.at < :to
        AND NOT EXISTS (SELECT 1 FROM events x WHERE x.kind = 'merge' AND x.issue = e.issue AND x.at > e.at AND x.at < :to)),
    t AS (
      SELECT m.issue, m.bucket, m.merged_at, json_extract(e.payload, '$.to') AS stage, e.at,
             coalesce(lead(e.at) OVER (PARTITION BY e.issue ORDER BY e.at, e.id), m.merged_at) AS until
      FROM m JOIN events e ON e.kind = 'chain.transition' AND e.issue = m.issue AND e.at <= m.merged_at),
    w AS (SELECT issue, sum((julianday(until) - julianday(at)) * 24) AS v FROM t WHERE stage = 'waiting' GROUP BY issue)
    SELECT m.bucket AS bucket, avg(coalesce(w.v, 0)) AS value, count(*) AS n FROM m LEFT JOIN w ON w.issue = m.issue GROUP BY m.bucket
  ```

  **`scheduler_idle_hours`**: `unit: hours`; `description: Hours per week
  with no slots.sample for more than ten minutes`; rationale: "While the
  scheduler is not running, no issue moves, and until now that time showed
  only as a hole in slots.sample. The scheduler records slots.sample on every
  tick, every 45 seconds by default, so a gap of more than ten minutes
  between two samples is time the scheduler was stopped, asleep or stuck.
  This sums, per week, the hours of every such gap, in the week of the
  sample that ends it, and n counts the gaps. It drives the host's upkeep: a
  rise says the host or the service needs attention before any stage does."

  ```sql
  WITH s AS (
      SELECT at, lag(at) OVER (ORDER BY at) AS prev FROM events WHERE kind = 'slots.sample' AND at < :to),
    g AS (
      SELECT date(at, 'weekday 0', '-6 days') AS bucket,
             CASE WHEN round((julianday(at) - julianday(prev)) * 86400000) > 600000 THEN (julianday(at) - julianday(prev)) * 24 END AS v
      FROM s WHERE at >= :from)
    SELECT bucket, coalesce(sum(v), 0) AS value, count(v) AS n FROM g GROUP BY bucket
  ```

  These queries were run on SQLite 3.54 (node 26's `node:sqlite`) against a
  synthetic `events` table that held the events of AC-8, and against the
  fixture events of AC-9. They returned the values those criteria give. They
  also passed the loader's checks: the authorizer admits them, they return
  exactly `bucket, value, n`, and the text checks find nothing.
- `tools/scheduler/test/` (sensitive, under `tools/scheduler/`):
  - `tools/scheduler/test/metrics.test.ts`: the registry list and the counts
    of AC-1. A new `describe` records events into a fresh state, as the
    `plan_items_built_share` block does, and asserts AC-8 in full. It also
    asserts the edges of AC-2 (a later claim ignored; an issue without an
    eligible event left out), AC-3 (a pause with no `pause.ended` runs to
    the merge; only the issue's latest merge before `:to` counts), AC-4 (an
    issue that never entered the stage is left out), AC-5 (a question sent
    and not answered gives no value) and AC-7 (an interval of exactly 600000
    ms is not a gap and one of 600001 ms is);
  - `tools/scheduler/test/fixtures/events/expected.json`: gains the eleven
    metrics with the buckets of AC-9, for the six weeks `2026-09-14` to
    `2026-10-19`, because the fixture test reads an entry for every loaded
    metric.

## 5. Verification

`pnpm test` from the repository root passes. It covers the loader and registry
check of every definition under `agents/metrics/`, the fixture report of AC-9
and the new tests named in section 4. After the merge, `scheduler metrics
--json` on the scheduler's host lists the eleven metrics. The next reflection
input carries them in `metrics`, with non-null buckets from 2026-11-09 onward
for the metrics whose events occurred in each week. A `stage_minutes_<S>` for
a stage that no merged issue entered that week stays `null`, as AC-4 says.
The issue expects about six hours in the `2026-11-23` bucket of
`scheduler_idle_hours` (the 22:45 to 04:39 hole, counted in the week of the
sample that ends it). Those host checks are for the maintainer or the next
reflection to read; they are not tests.

## 6. Design notes (agent's calls)

- **Eleven files, not one metric with a stage dimension.** *(agent's call)*
  A query returns one value per bucket (`bucket, value, n`, spec 027 AC-1),
  so "per-stage medians" is one definition per stage. Each one keeps its own
  rationale and history, and the History screen draws each without changes.
- **Every new metric is `speed`.** *(agent's call)* Each one is a part of
  `issue_to_merge_days`, the speed seed metric. The goal list is the
  charter's five (spec 027 AC-1). `maintainer_wait_hours` concerns the
  maintainer's time, but what it measures is delivery time lost.
- **The queue starts at the first `issue.eligible`.** *(agent's call)* The
  issue asks for the wait from `issue.eligible` to the first claim, and
  `issue_to_merge_days` also takes the first eligibility. An issue can record
  `issue.eligible` more than once before its claim, when it drops out of the
  eligible set and comes back. Taking the latest record would let a brief
  drop-out hide the earlier wait. The event's `at` is used, not
  `validated_at`: the time from labelling to eligibility is the gates' time,
  which `issue_to_merge_days` already includes.
- **A stage's median leaves out issues that skipped it; postponement's mean
  counts them.** *(agent's call)* Most merged issues never enter `fix`, and
  many skip `spec`. A median with their zeros included would be 0 in most
  weeks and would say nothing about how long the stage takes when it runs.
  How often the stage runs is `n` beside `merged_per_week`. Postponement is
  the opposite case: the question is how much waiting each merge carried.
  The issue says "per merged issue", and a mean with zeros included adds up
  to the week's total, as `cost_per_merged_issue_usd` does.
- **`chain_hours` subtracts only pauses.** *(agent's call)* The issue asks
  for "first claim to the final merge, less pauses". Postponement and
  downtime stay in the value and are measured by their own metrics. If they
  were subtracted too, `chain_hours` would no longer add up with the
  components the reflection compares it against. A pause is paired with the
  issue's next `pause.ended`. A `pause.ended` with reason `closed` also ends
  a pause, and such an issue does not merge, so it is never measured.
- **A gap is more than ten minutes, counted whole, in the week it ends.**
  *(agent's call)* The issue asks for gaps "longer than a few ticks". At the
  default 45-second tick, ten minutes is about thirteen ticks, which is well
  above a slow tick and well below the hours that matter. The threshold is
  fixed in the query, because a query cannot read the configuration. The
  millisecond rounding makes exactly ten minutes deterministic despite
  floating-point `julianday`. Counting a gap in the week of the sample that
  ends it keeps the query to one pass. It also matches the issue's own check:
  the 22:45 (Sunday 11-22) to 04:39 (Monday 11-23) hole is "about six hours"
  in bucket `2026-11-23`. `lag` over every sample before `:to` finds the
  predecessor even when it lies before `:from`, at the cost of one index scan
  of the samples.
- **Not the `downtime` records of specs 100 and 104.** *(agent's call)* The
  issue allows a recorded downtime event "if specs 100 and 104 already write
  one". They write `downtime` to the service log and the host state
  (`tools/scheduler/src/service/host.ts`), not to the events table, and a
  metric query may read only the events (spec 147). Recording them as events
  would be a new event kind for a figure that `slots.sample` already gives.
- **The final merge.** *(agent's call)* An issue is measured once, at its
  latest `merge` before `:to`, which is the issue's "final merge". The
  existing merge metrics count every `merge` event. This differs from them
  only in the rare case where one issue has two merges.

## 7. Open decisions

None.
