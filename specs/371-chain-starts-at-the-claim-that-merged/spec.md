# 371. Chain time and queue wait measured from the claim that led to the merge: `final_chain_hours` and `eligible_to_final_chain_days`

Status: written 2026-12-22 from the delivery-system design for issue #1177 (a
`metric_change` item of delivery reflection plan #1175); specs derived from
that design need no maintainer approval (design section 11). It marks
[252-where-the-waiting-is-metrics](../252-where-the-waiting-is-metrics/spec.md)
AC-1 (the registry test's list and counts). Spec 252 is built (issue #498 is
closed). `chain_hours` and `eligible_to_claimed_days` keep their definitions
and their criteria (spec 252 AC-2 and AC-3), and the replacement uses the
mechanism of spec 027 AC-3 as it is.
Class: tooling. Domain: automation (sensitive paths, process-spec section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
sections 6.2 (a metric change is a reviewed change with a write-up, and a new
metric carries its console exposure) and 7 (metrics are queries over raw
events; a replaced metric keeps being computed beside its replacement);
[charter](../../docs/charter.md) clause on bottlenecks ("all the data necessary
for this task must be available");
[ADR 0002](../../docs/decisions/0002-event-store-jsonl-with-sqlite-query-index.md)
(a metric is a SQL query); [027-metrics](../027-metrics/spec.md) AC-1, AC-3
and AC-4; [147-metric-query-reads-only-events](../147-metric-query-reads-only-events/spec.md)
AC-2; [252-where-the-waiting-is-metrics](../252-where-the-waiting-is-metrics/spec.md)
AC-2 and AC-3 (the two metrics replaced);
[253-every-merge-recorded-run-cost-and-rework-corrected](../253-every-merge-recorded-run-cost-and-rework-corrected/spec.md)
AC-7 (completing merges);
[338-review-rework-per-merge](../338-review-rework-per-merge/spec.md) (the
earlier replacement, whose form this follows);
[028-reflection-agents](../028-reflection-agents/spec.md) AC-9 (a metric
change is proposed by a plan item and written by the spec stage).

## 1. Goal

The speed goal asks how long the pipeline takes once an issue is claimed, and
how long an issue waits before that. Spec 252 added `chain_hours` and
`eligible_to_claimed_days` to split `issue_to_merge_days` into those two
parts. Both take the issue's first `issue.claimed` as the point where the
queue ends and the chain starts.

A claim that ends abandoned returns the issue to the queue. The time until its
next claim is queue time. On 2026-11-26, 122 backlog issues were first claimed
and abandoned within a minute by failed spec runs. When they were claimed again
and merged, two to three weeks later, `chain_hours` read their whole wait as
chain time (233.6 and 280.9 hours in the weeks of 2026-11-30 and 2026-12-07),
and `eligible_to_claimed_days` read them as having waited a few days. The
slot count, the shortlist's ranking and the choice of which stage to speed up
are decided on this split, and for every reclaimed issue it was backwards. Two
delivery plans rebuilt the split by hand from timelines.

This spec adds two metric definitions that replace the two:

| New metric | Replaces | Measures | Per | Bucket |
|---|---|---|---|---|
| `final_chain_hours` | `chain_hours` | the final chain's start to the final merge, less maintainer pauses | merged issue (median) | week of the merge |
| `eligible_to_final_chain_days` | `eligible_to_claimed_days` | the queue: first `issue.eligible` to the final chain's start | issue (median) | week of the final chain's start |

The final chain's start is the first claim after the issue's last abandonment
(AC-2). The replaced metrics run beside the new ones for at least 28 days
(spec 027 AC-3). The new definitions need no code change: the loader,
`computeMetrics`, the reflection input and the console's History screen handle
every definition under `agents/metrics/` the same way, which is the console
exposure design section 6.2 asks of a new metric.

## 2. Out of scope

- Any change to `chain_hours` or `eligible_to_claimed_days`: their queries,
  rationales and names stay. Giving them a `retired` date or removing them
  after the overlap is a later reviewed PR (spec 027 AC-3).
- The rationales of the six `stage_minutes_<stage>` definitions, which name
  `chain_hours`. That metric is computed until it is retired, so the text
  stays true. The PR that retires it changes them.
- What the `stage_minutes_<stage>`, `postponed_hours` and `quota_hours`
  metrics count. They keep counting every transition of the issue, earlier
  chains included (spec 252 AC-4 and AC-6).
- `issue_to_merge_days`, `maintainer_wait_hours` and every other metric.
- New events or event fields. Both metrics read events already recorded.
- The reflection prompts and the console. The reflection input carries every
  metric that is not retired, with `replaced_by` on the two old ones.
- Why the chains of 2026-11-26 were abandoned, and how an abandoned issue
  returns to the queue.

## 3. Acceptance criteria

All times are UTC. A bucket is the Monday of the week that holds the event
named in its row of the section 1 table (`date(at, 'weekday 0', '-6 days')`),
as for every metric. A bucket with no row is `null` with `n` 0 (spec 027). A
median of an even number of values is the mean of the two middle ones. These
terms are used below:

- A **completing merge** is a `merge` event without `pr_type` (spec 253 AC-7).
- An issue's **final merge** is its latest completing merge with `at` before
  `:to`, as in spec 252.
- An **abandonment** is an `issue.released` event whose `reason` is
  `abandoned`.

- AC-1. Amended by [372-maintainer-contacts-per-week](../372-maintainer-contacts-per-week/spec.md) AC-1: the additional contact metric increases the registry total and report-size assertions to twenty-six without changing the twenty merge-reading definitions. **The two definitions ship, replace the old ones and run beside
  them.** `agents/metrics/final_chain_hours.yaml` and
  `agents/metrics/eligible_to_final_chain_days.yaml` exist, each with
  `goal: speed`, `direction: lower`, `introduced` set to the date (UTC) of the
  implementation, and the `unit`, `description`, `rationale` and `query` that
  section 5 gives. The first has `replaces: chain_hours` and the second
  `replaces: eligible_to_claimed_days`. The files of `chain_hours` and
  `eligible_to_claimed_days` are unchanged and have no `retired`. Given the
  repository's definitions, when they are loaded, then all load. When the
  metrics report is computed with `today` 8 days after a new definition's
  `introduced` date, then it marks the old metric `replaced`, with
  `replaced_by` naming the new one and `overlap_days_left` 20, and marks the
  new one `active`; this holds for both pairs. The registry test in
  `tools/scheduler/test/metrics.test.ts` lists twenty-five definitions,
  sorted, with these two among them, and every count of twenty-three metrics
  in that file becomes twenty-five. Both queries read `kind = 'merge'` with
  the `pr_type` filter of spec 253 AC-7, so that test's count of definitions
  reading `merge` events goes from 18 to 20.
- AC-2. **The final chain's start.** Given an issue and a bound `B`, where
  `B` is the issue's final merge when it has one and `:to` when it has none,
  then the final chain's start `S` is found in this way. Let `A` be the
  issue's latest abandonment with `at` before `B`. When there is an `A`, `S`
  is the earliest `issue.claimed` of the issue with `at` later than `A` and
  at or before `B`. When there is no `A`, `S` is the issue's earliest
  `issue.claimed` at or before `B`. When no claim fits, the issue has no `S`.
  So:
  - only an abandonment moves the start. A release with reason `paused`,
    `postponed`, `blocked`, `error`, `stopped` or `done`, and the claim that
    follows it, leave `S` where it was;
  - a claim with the same `at` as an abandonment belongs to the chain that
    the abandonment ended, and is not `S`;
  - an abandonment at or after the final merge is ignored, as is every claim
    after the final merge;
  - a `merge` event with a `pr_type` is not a final merge, so an abandonment
    after it and before the final merge counts;
  - an issue abandoned and not claimed again before `B` has no `S`.
- AC-3. **The chain time.** Given an issue whose final merge `M` is in the
  reported range (at or after `:from`) and whose final chain's start is `S`
  (AC-2), when `final_chain_hours` is computed, then the issue's value is the
  hours from `S` to `M`, minus the part of every pause of the issue that
  falls inside `[S, M]`. A pause runs from a `pause.started` to the issue's
  earliest `pause.ended` at or after it, or to `M` when there is none, as in
  spec 252 AC-3; a pause that ended before `S` takes nothing off. A merged
  issue with no `S` is left out. The issue is placed in the week of `M`. The
  bucket's `value` is the median, and `n` is how many issues it has.
  Postponements, blocks and scheduler downtime inside `[S, M]` stay in the
  value.
- AC-4. **The queue wait.** Given an issue whose final chain's start `S`
  (AC-2) is in the reported range (at or after `:from` and before `:to`),
  when `eligible_to_final_chain_days` is computed, then the issue's value is
  the days from its earliest `issue.eligible` with `at` at or before `S` to
  `S`. The issue need not have merged. An issue with no `S`, or with no
  `issue.eligible` at or before `S`, is left out. The issue is placed in the
  week of `S`. The bucket's `value` is the median, and `n` is how many issues
  it has. An issue is counted once, at its one `S`: when its chain is later
  abandoned and it is claimed again, a later report counts it in the week of
  the new claim and no longer in the earlier week.
- AC-5. **The worked example.** Given these events (all on 2026-11-xx):
  - issue 21: `issue.eligible` at 02T08:00; `issue.claimed` at 03T08:00:00;
    an abandonment at 03T08:00:17; `issue.claimed` at 20T08:00;
    `pause.started` and `issue.released` with reason `paused`, both at
    20T09:00; `pause.ended` and `issue.claimed`, both at 20T10:00; `merge` at
    20T11:00;
  - issue 22: `issue.eligible` at 16T08:00; `issue.claimed` at 17T08:00;
    `issue.released` with reason `postponed` at 17T09:00; `issue.claimed` at
    17T12:00; `merge` at 17T14:00;
  - issue 23: `issue.eligible` at 16T08:00; `issue.claimed` at 18T08:00:00;
    an abandonment at 18T08:00:10;
  - issue 24: `issue.eligible` at 10T08:00; `issue.claimed` at 11T08:00; an
    abandonment at 11T09:00; `issue.claimed` at 19T08:00;
  - issue 25: `issue.eligible` at 08T02:00; `issue.claimed` at 09T02:00; an
    abandonment at 09T03:00; `issue.claimed` at 10T12:00; an abandonment at
    10T13:00; `issue.claimed` at 18T02:00; `issue.released` with reason
    `blocked` at 18T03:00; `issue.claimed` at 18T05:00; `merge` at 18T06:00,

  when the metrics are computed from `2026-11-02` to `2026-11-30`, then:
  - `final_chain_hours` has one bucket with a value, `2026-11-16`: 4 (n 3),
    the median of issue 21's 2 (3 h from 20T08:00 less the 1 h pause), issue
    25's 4 and issue 22's 6;
  - `eligible_to_final_chain_days` has one bucket with a value,
    `2026-11-16`: 9.5 (n 4), the median of issue 22's 1, issue 24's 9, issue
    25's 10 and issue 21's 18. Issue 23 is in neither;
  - on the same events `chain_hours` is 220 (n 3) in `2026-11-16`, and
    `eligible_to_claimed_days` is 1 (n 1) in `2026-11-02`, 1 (n 2) in
    `2026-11-09` and 1.5 (n 2) in `2026-11-16`.

  Computed from `2026-11-02` to `2026-11-19`, so that `:to` is 19T00:00,
  `final_chain_hours` is 5 (n 2) in `2026-11-16` (issues 22 and 25) and
  `eligible_to_final_chain_days` is 5.5 (n 2) in `2026-11-16` (issues 22 and
  25). Issue 21 has no merge before `:to` and no claim after its abandonment
  before `:to`, and issue 24 has not been claimed again before `:to`.
- AC-6. **Without an abandonment the values are the old ones.** Given the
  events of spec 252 AC-8, when the metrics are computed from `2026-11-09` to
  `2026-11-30`, then `final_chain_hours` is 10.6667 (n 1) and
  `eligible_to_final_chain_days` is 2 (n 1) in bucket `2026-11-09`, as
  `chain_hours` and `eligible_to_claimed_days` are. Given the fixture events
  under `tools/scheduler/test/fixtures/events/` as they are, which hold no
  abandonment, and the range of `expected.json` (`2026-09-14` to
  `2026-10-26`), then `final_chain_hours` is 48.95 (n 2) and
  `eligible_to_final_chain_days` is 0.00208333 (n 2) in bucket `2026-09-14`,
  and every other bucket of the two is `null` with `n` 0. Every other
  metric's values in the fixture are unchanged.
- AC-7. **The rationales say what changed.** Each new definition's
  `rationale` names the decision the metric drives, says that an abandoned
  claim returns the issue to the queue and that the metric it replaces
  counted from the first claim, and says where the chain starts instead. Each
  is at least 200 characters and differs from the rationale of the metric it
  replaces (spec 027 AC-4). Section 5 gives the text.

## 4. Interfaces and files

Everything below is under a sensitive path, so the implementation PR gets the
security review. No scheduler source changes: the loader, the report and the
reflection input read every definition in the directory. The two replaced
definitions are not changed.

- `agents/metrics/final_chain_hours.yaml` (new): the definition (AC-1 to
  AC-3, AC-7).
- `agents/metrics/eligible_to_final_chain_days.yaml` (new): the definition
  (AC-1, AC-2, AC-4, AC-7).
- `tools/scheduler/test/metrics.test.ts`: the registry test lists the two new
  names and its title says twenty-five; the two counts of the report's
  metrics go from 23 to 25; the count of definitions reading merge events
  goes from 18 to 20 (AC-1). It gains a test of the report's statuses for the
  two pairs (AC-1), a test of the worked example with both ranges (AC-5), a
  test of each case in AC-2's list, a test that a merged issue with no start
  and an issue with no eligible event at or before its start are left out
  (AC-3, AC-4), and a test of the events of spec 252 AC-8 (AC-6). No existing
  assertion on the two replaced metrics changes.
- `tools/scheduler/test/fixtures/events/expected.json`: gains the two
  metrics with the buckets of AC-6, for the six weeks from 2026-09-14 to
  2026-10-19, because the fixture test reads an entry for every loaded
  metric. The fixture's event files do not change.

The searches for tests that pin the change (the two replaced metrics' names,
the name of the last metric added, the registry counts, and spec 252's
number) found
these two files and no other.

## 5. The definitions

Both files have `goal: speed` and `direction: lower`. Each query reads only
`events`, returns `bucket`, `value` and `n`, and passes the loader's checks.
The implementation writes the rationale and the query as given here.

**`final_chain_hours`**: `unit: hours`; `replaces: chain_hours`;
`description: Median hours from the start of an issue's final chain to its
final merge, less maintainer pauses`; rationale:

"The speed goal asks how long the pipeline takes once an issue is claimed. A
claim that ends abandoned returns the issue to the queue, so the time until
its next claim is queue time, not chain time. chain_hours counted from the
issue's first claim, and so read weeks of queue as chain time for every issue
that was abandoned and claimed again. This starts the chain at the first
claim after the issue's last abandonment before its final merge, or at the
first claim when it was never abandoned. A release for a pause, a
postponement or a block keeps the chain running. The maintainer's pauses are
left out, because maintainer_wait_hours measures them. Postponements and
scheduler downtime stay in, and postponed_hours, quota_hours and
scheduler_idle_hours say how much of the value they are. A median over the
issues merged in the week is used. It drives the delivery reflection's
bottleneck question and the choice of which stage to speed up: with
eligible_to_final_chain_days beside it, it splits issue_to_merge_days into
queue and chain."

```sql
WITH m AS (
    SELECT e.issue, e.at AS merged_at, date(e.at, 'weekday 0', '-6 days') AS bucket FROM events e
    WHERE e.kind = 'merge' AND json_extract(e.payload, '$.pr_type') IS NULL AND e.issue IS NOT NULL AND e.at >= :from AND e.at < :to
      AND NOT EXISTS (SELECT 1 FROM events x WHERE x.kind = 'merge' AND json_extract(x.payload, '$.pr_type') IS NULL AND x.issue = e.issue AND x.at > e.at AND x.at < :to)),
  c AS (
    SELECT m.issue, m.bucket, m.merged_at,
           (SELECT min(k.at) FROM events k WHERE k.kind = 'issue.claimed' AND k.issue = m.issue AND k.at <= m.merged_at
              AND k.at > coalesce((SELECT max(r.at) FROM events r WHERE r.kind = 'issue.released' AND r.issue = m.issue AND json_extract(r.payload, '$.reason') = 'abandoned' AND r.at < m.merged_at), '')) AS claimed_at
    FROM m),
  p AS (
    SELECT s.issue, s.at AS started,
           (SELECT min(e.at) FROM events e WHERE e.kind = 'pause.ended' AND e.issue = s.issue AND e.at >= s.at) AS ended
    FROM events s WHERE s.kind = 'pause.started' AND s.issue IS NOT NULL),
  d AS (
    SELECT c.bucket AS bucket,
           (julianday(c.merged_at) - julianday(c.claimed_at)
            - coalesce((SELECT sum(max(0, julianday(min(coalesce(p.ended, c.merged_at), c.merged_at)) - julianday(max(p.started, c.claimed_at))))
                        FROM p WHERE p.issue = c.issue), 0)) * 24 AS v
    FROM c WHERE c.claimed_at IS NOT NULL),
  x AS (
    SELECT bucket, v, row_number() OVER (PARTITION BY bucket ORDER BY v) AS rn, count(*) OVER (PARTITION BY bucket) AS c FROM d)
  SELECT bucket, avg(v) AS value, c AS n FROM x WHERE rn IN ((c + 1) / 2, (c + 2) / 2) GROUP BY bucket
```

**`eligible_to_final_chain_days`**: `unit: days`;
`replaces: eligible_to_claimed_days`; `description: Median days from an
issue's first eligibility to the claim that starts its final chain`;
rationale:

"issue_to_merge_days mixes the time an issue waits in the queue with the time
its chain takes. A claim that ends abandoned returns the issue to the queue,
so its wait goes on until the claim that starts the chain that is not
abandoned. eligible_to_claimed_days stopped at the first claim, so an issue
abandoned within seconds and claimed again weeks later read as a wait of
days, and the rest of its wait was counted as chain time. This measures, for
each issue, the days from its first issue.eligible event to the first claim
after its last abandonment (before its final merge when it has merged), or to
its first claim when it was never abandoned, in the week of that claim. An
issue abandoned and not yet claimed again is still waiting and is left out. A
median is used so that one issue held back for weeks does not hide a healthy
week. It drives the slot count and the shortlist's ranking: a high value with
a low final_chain_hours says issues wait for a slot, not for work."

```sql
WITH b AS (
    SELECT i.issue,
           coalesce((SELECT max(e.at) FROM events e WHERE e.kind = 'merge' AND json_extract(e.payload, '$.pr_type') IS NULL AND e.issue = i.issue AND e.at < :to), :to) AS bound
    FROM (SELECT DISTINCT issue FROM events WHERE kind = 'issue.claimed' AND issue IS NOT NULL) i),
  c AS (
    SELECT b.issue,
           (SELECT min(k.at) FROM events k WHERE k.kind = 'issue.claimed' AND k.issue = b.issue AND k.at <= b.bound
              AND k.at > coalesce((SELECT max(r.at) FROM events r WHERE r.kind = 'issue.released' AND r.issue = b.issue AND json_extract(r.payload, '$.reason') = 'abandoned' AND r.at < b.bound), '')) AS claimed_at
    FROM b),
  d AS (
    SELECT date(c.claimed_at, 'weekday 0', '-6 days') AS bucket,
           julianday(c.claimed_at) - julianday((SELECT min(e.at) FROM events e WHERE e.kind = 'issue.eligible' AND e.issue = c.issue AND e.at <= c.claimed_at)) AS v
    FROM c WHERE c.claimed_at >= :from AND c.claimed_at < :to),
  x AS (
    SELECT bucket, v, row_number() OVER (PARTITION BY bucket ORDER BY v) AS rn, count(*) OVER (PARTITION BY bucket) AS c FROM d WHERE v IS NOT NULL)
  SELECT bucket, avg(v) AS value, c AS n FROM x WHERE rn IN ((c + 1) / 2, (c + 2) / 2) GROUP BY bucket
```

These queries were run on SQLite (node 26's `node:sqlite`) through the
repository's loader and `computeMetrics`, in a scratch copy of the
definitions directory with the two files added. All twenty-five definitions
loaded, twenty of them reading `merge` events, each with the `pr_type`
filter. The queries returned the values of AC-5 and AC-6 and of each case of
AC-2, against events recorded as the tests of section 4 will record them and
against the fixture events.

## 6. Data and reasoning (agent's calls)

Measured on 2026-12-22, read-only, on the scheduler's event index, from
`2026-11-02` to 2026-12-22T17:00Z. The store's `issue.claimed` and
`issue.eligible` events start on 2026-11-06.

| Bucket | `chain_hours` | `final_chain_hours` | n | `eligible_to_claimed_days` | n | `eligible_to_final_chain_days` | n | `issue_to_merge_days` |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-11-09 | 2.31 | 2.31 | 17 | 7.64 | 20 | 7.66 | 18 | 11.23 |
| 2026-11-16 | 2.44 | 2.44 | 37 | 11.52 | 41 | 11.70 | 39 | 12.71 |
| 2026-11-23 | 13.16 | 13.16 | 8 | 4.54 | 130 | 1.09 | 5 | 1.66 |
| 2026-11-30 | 233.62 | 1.84 | 33 | 1.19 | 4 | 17.57 | 36 | 17.69 |
| 2026-12-07 | 280.86 | 3.81 | 115 | 0.02 | 41 | 17.19 | 117 | 17.94 |
| 2026-12-14 | 3.36 | 2.58 | 114 | 11.46 | 94 | 11.67 | 113 | 12.09 |
| 2026-12-21, week not complete | 0.86 | 0.86 | 11 | 10.40 | 13 | 10.39 | 12 | 10.36 |

The two chain metrics have the same `n` in every bucket. The issue quotes
`chain_hours` 426.7 (n 19) for 2026-12-14, read early in that week; over the
whole week it is 3.36, because most of that week's merges were first claimed
in the same week. The figures the issue expects are there. Chain time in the
weeks of 2026-11-30 and 2026-12-07 falls from 234 and 281 hours to about 2
and 4. The queue wait in those weeks rises from about a day to 17 days. The
130 issues counted in the week of 2026-11-23 drop to 5: 122 of them were
first claimed on 2026-11-26 and abandoned within a minute, and their issues
waited on. In each of those weeks the queue wait
plus the chain time comes to within a day of `issue_to_merge_days`. The two
are medians over different sets of issues (issues claimed in the week, issues
merged in the week), so they do not add up exactly.

*(agent's call)* **New names with `replaces`, not an edit of the two files.**
The issue asks for the new definitions "with `replaces:` and the 28-day
overlap". A definition's name is its file name, and the old metric must still
load during the overlap (spec 027 AC-1 and AC-3), so each new definition
needs its own name. "Final chain" is the chain that began at the first claim
after the last abandonment. For a merged issue it is the chain that led to
the merge.

*(agent's call)* **Only an abandonment moves the start.** The issue names
`abandoned` as the release that restarts the chain, and `paused`, `postponed`
and `blocked` as releases that keep it running. The store also holds five
releases with reason `error` or `stopped`. Four were claimed again between 25
seconds and 15 minutes later and merged (#101, #133, #190, #254), and one was
never claimed again (#1031). After such a release the issue does not wait in
the queue as an abandoned one does, so these keep the chain running too. A
release with reason `done` follows the merge.

*(agent's call)* **The queue metric counts an issue in flight.**
`eligible_to_claimed_days` counts an issue in the week it is claimed, merged
or not, so that a long queue shows when the slot is given and not weeks later
at the merge. The replacement keeps that. For an issue with no final merge
the last abandonment before `:to` is used. So a chain that is abandoned later
moves its issue out of the week of that claim, and the value of a past week
can change once. That is the correction the issue asks for: the earlier claim
did not end the wait.

*(agent's call)* **An issue abandoned and not claimed again is left out.** It
is still in the queue, and the metric measures a wait that has ended. The old
metric counted such issues as having waited until the abandoned claim.

*(agent's call)* **A claim at the same instant as an abandonment is not the
start.** Times are recorded to the millisecond and a new claim needs a later
tick, so the store holds no such pair. The rule makes the result fixed for a
test that writes both at one time.

*(agent's call)* **The time of an abandoned chain counts as queue.** The wait
runs from the first `issue.eligible` to the final chain's start, so it holds
the seconds or hours the abandoned chains ran. Of the 134 merged issues that
were abandoned at some time, every one was claimed again before its merge, so
no merged issue is left out by AC-3 for lack of a start.

*(agent's call)* **The pause rule is unchanged.** A pause is cut to
`[S, M]` as spec 252 AC-3 cuts it to the first claim and the merge. A pause
of an earlier, abandoned chain lies before `S` and takes nothing off.

## 7. Verification

- `tools/scheduler/test/metrics.test.ts`, run by `pnpm test` and so by CI's
  required `test` check: the registry list, its counts and the count of
  definitions reading `merge` events (AC-1); the report's statuses for both
  pairs (AC-1); the worked example in both ranges (AC-5); each case of AC-2's
  list and the two cases of an issue left out (AC-2 to AC-4); the events of
  spec 252 AC-8 (AC-6); and the fixture report against `expected.json`
  (AC-6). The loader's existing checks, which the registry test runs over the
  repository's files, cover each rationale's length and that it differs from
  the replaced metric's (AC-7), and the overlap rule of spec 027 AC-3.
- The review reads the two definitions against section 5 and AC-7, and
  checks in the list of changed files that the definitions of `chain_hours`
  and `eligible_to_claimed_days` are not among them (AC-1).
- The implement stage, once: run the two new queries read-only on the
  scheduler's event index and report their buckets in the pull request's
  description. The complete weeks should match section 6's table. No
  criterion rests on this report.
- After the merge, for the reflections: the next delivery reflection quotes
  chain time and queue wait from `final_chain_hours` and
  `eligible_to_final_chain_days` and no longer rebuilds them from timelines.

## 8. Open decisions

None.
