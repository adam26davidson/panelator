# 338. `review_rework_per_merge`: fix rounds a review asked for and rescues that ran

Status: written 2026-12-20 from the delivery-system design for issue #773 (a
`metric_change` item of reflection plan #772); specs derived from that design
need no maintainer approval (design section 11). It marks no other spec:
`rework_per_merge` keeps its definition and its criteria (spec 027 AC-2, spec
253 AC-8), and the replacement uses the mechanism of spec 027 AC-3 as it is.
Class: tooling. Domain: backend (sensitive paths, process-spec section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
sections 6.2 (a metric change is a reviewed change, and the old metric keeps
running beside the new one) and 7 (metrics derived as queries over raw events);
[ADR 0002](../../docs/decisions/0002-event-store-jsonl-with-sqlite-query-index.md)
(a metric is a SQL query); [027-metrics](../027-metrics/spec.md) AC-1, AC-3 and
AC-4; [147-metric-query-reads-only-events](../147-metric-query-reads-only-events/spec.md)
AC-2; [253-every-merge-recorded-run-cost-and-rework-corrected](../253-every-merge-recorded-run-cost-and-rework-corrected/spec.md)
AC-3 (the corrected cost), AC-7 (completing merges) and AC-8 (what
`rework_per_merge` counts).

## 1. Goal

The quality goal asks whether first attempts are good enough. `rework_per_merge`
answers with every transition into the fix stage plus every rescue. Most of what
moves it is not about the quality of the work: rebase conflicts between
concurrent PRs, checks that fail for a reason outside the PR, and rescues that
never ran because the harness could not log in. The reflections have stopped
reading it as a signal.

A new metric, `review_rework_per_merge`, replaces it. Per issue merged in the
week, it counts the fix rounds a review asked for and the rescue runs that did
paid work and succeeded. It drives the same decision as the old metric: whether
the implement prompts, the specs or the review criteria need to change. The old
metric runs beside it for at least 28 days.

## 2. Out of scope

- Any change to `rework_per_merge`: its query, rationale and name stay. Giving it
  a `retired` date or removing it after the overlap is a later reviewed PR (spec
  027 AC-3).
- The console's home tile "Rework" (spec 051), which reads `rework_per_merge`.
  That metric is computed until it is retired, so the tile keeps working. The PR
  that retires the old metric moves the tile.
- Any change to what the event store records. Section 5 says why no field is
  needed.
- How the chain handles conflicts, failed checks or rescues.

## 3. Acceptance criteria

- AC-1. **The definition replaces the old one and runs beside it.**
  `agents/metrics/review_rework_per_merge.yaml` exists with `goal: quality`,
  `direction: lower`, `unit: cycles`, `replaces: rework_per_merge` and
  `introduced` set to the date (UTC) of the implementation.
  `rework_per_merge.yaml` is unchanged and has no `retired`. Given the
  repository's definitions, when they are loaded, then both load, and the
  metrics report marks `rework_per_merge` as `replaced` with `replaced_by:
  review_rework_per_merge` and the overlap days left, and marks
  `review_rework_per_merge` as `active`.
- AC-2. **Fix rounds a review asked for.** For each merged issue, the metric
  counts each `chain.transition` event whose `from` is `review`, whose `to` is
  `fix` and whose `event` is `stage_ok`, when the issue's latest `review.result`
  event at or before the transition has `verdict` `changes_requested`. With equal
  times the `review.result` still counts as before the transition, whatever the
  order of the two in the store. No other transition is counted: none with event
  `rebase_conflict`, `checks` or `chain_error`, none into `waiting` or
  `released`, and no restart of `fix` from `waiting`. A `rebase_conflict`
  transition from `review` to `fix` is not counted even when the issue's latest
  review requested changes.
- AC-3. **Rescues that ran.** For each merged issue, the metric counts each
  `run.ended` event of the issue whose `run_id` contains `-rescue` (so also
  `-rescue-fallback`), whose `outcome` is `ok` and whose cost is above 0. The cost
  is the corrected one of spec 253 AC-3: the `cost_usd` of the run's latest
  `run.cost_corrected` event when there is one, else the run's own `cost_usd`. A
  null cost is not above 0. A transition's `rescue` field is not read.
- AC-4. **Bucket, value and n.** `bucket` is the Monday of the week of the
  issue's `merge` event, counting only merges without `pr_type` (spec 253 AC-7).
  `value` is the mean over those merges of AC-2's count plus AC-3's count, over
  the issue's whole history, and `n` is the number of merges. An issue with
  neither counts 0.

  Given issue A, merged in the week, with these events in order:
  1. `review.result` `changes_requested`, then `review`→`fix` (`stage_ok`);
  2. `fix`→`verify` (`stage_ok`), then `verify`→`fix` (`checks`);
  3. `fix`→`waiting` (`stage_failed`), then `waiting`→`fix` (`start`);
  4. `fix`→`verify`, `verify`→`review`, then `review`→`fix` (`rebase_conflict`),
     with 1's `review.result` still the latest;
  5. `review.result` `escalate`, then `review`→`fix` (`stage_ok`);
  6. `plan`→`released` (`chain_error`, `rescue` true);

  and these `run.ended` events:
  - `-rescue`, `ok`, $0.40;
  - `-rescue-fallback`, `ok`, $0.20;
  - `-rescue`, `failed`, $0;
  - `-rescue`, `failed`, $0.30;
  - `-rescue`, `ok`, null cost;
  - `-rescue`, `ok`, $0.50, with a `run.cost_corrected` of $0;
  - a fix run whose id has no `-rescue`, `ok`, $0.50;

  then A counts 3: one fix round (1) and two rescue runs (the first two). Given
  issue B, merged in the same week with no such events, then the bucket's value
  is 1.5 with `n` 2.

  Given the fixture events in `tools/scheduler/test/fixtures/events/` as they
  are, then the metric gives 0.5 (n 2) for 2026-09-14, 0 (n 1) for 2026-09-28,
  2026-10-12 and 2026-10-19, and null (n 0) for 2026-09-21 and 2026-10-05.
  2026-10-12 is 0 because its issue has two transitions from `review` to `fix` but
  no `review.result`. Every other metric's values in the fixture are unchanged.
- AC-5. **The rationale says what changed.** The definition's `rationale` names
  the decision the metric drives, what it counts, what it leaves out
  (conflicts, failed checks, postponements, chain errors and rescues that did not
  run or did not succeed) and why those say nothing about the quality of the work.
  It differs from the rationale of `rework_per_merge` (spec 027 AC-4).

## 4. Interfaces and files

Everything below is under a sensitive path, so the implementation PR gets the
security review. No scheduler source changes: the loader, the report and the
reflection input read every definition in the directory.

- `agents/metrics/review_rework_per_merge.yaml` (new): the definition (AC-1 to
  AC-5).
- `tools/scheduler/test/metrics.test.ts`: the registry test lists the new name
  and its title says twenty-three; the two counts of the report's metrics go from
  22 to 23; the count of definitions reading `merge` events goes from 17 to 18
  (AC-1). It gains a test of the report's statuses for the two metrics of the
  repository (AC-1) and a test of the A and B example (AC-2 to AC-4).
- `tools/scheduler/test/fixtures/events/expected.json`: the new metric's buckets
  (AC-4). The fixture's event files do not change.

## 5. Data and reasoning (agent's calls)

Measured on 2026-12-20, read-only, on the scheduler's event store.

*(agent's call)* **No new field on the transition event.** The issue asks for one
only if the store cannot tie a fix to a review verdict. It can. The driver records
the `review.result` of a review run and then, in the same step, the transition that
result causes, with event `stage_ok`. No other review of the issue can run between
the two. Of the 224 `stage_ok` transitions from `review` to `fix` in the store,
223 have a latest `review.result` of `changes_requested` and one has `escalate`,
recorded 11 ms earlier. So the order of the recorded events is the tie, and it
also holds for the weeks already recorded, which a new field would not cover. The
event name is what keeps conflicts out: 7 of the 38 `rebase_conflict` transitions
from `review` to `fix` also follow a `changes_requested` verdict.

*(agent's call)* **The two counts are added, as the issue defines them.** While a
rescue is in effect on a PR's branch, every fix round runs on the rescue model. A
round that a review asked for and that ran as a rescue therefore counts 2: the
review found fault, and the strongest model was needed. `rework_per_merge` also
adds the two. A rescue run that fixed a failed check or a conflict counts once, as a
rescue, since the issue counts every successful paid rescue run; the store holds
one such run whose fix round began with a conflict.

**What the query gives.** The `rework_per_merge` values are today's, with the query
of spec 253.

| Bucket | n | `rework_per_merge` | `review_rework_per_merge` |
| --- | --- | --- | --- |
| 2026-11-09 | 17 | 0.59 | 0.47 |
| 2026-11-16 | 37 | 1.16 | 0.81 |
| 2026-11-23 | 8 | 3.88 | 4.00 |
| 2026-11-30 | 33 | 1.09 | 0.61 |
| 2026-12-07, merges until the issue was filed | 31 | 2.13 | 0.39 |
| 2026-12-07, whole week | 115 | 2.00 | 0.86 |
| 2026-12-14, week not complete | 89 | 1.64 | 1.28 |

The issue expected about 0.1 or less for the 2026-12-07 bucket. The definition it
gives does not produce that. The 31 issues merged when it was filed had 8 fix
rounds a review asked for and 4 rescue runs over their whole history, which is 0.39.
The plans it cites counted only the findings in their own period and on each
issue's final claim. The 84 issues merged later that week had more. The higher
value is real review rework, so the definition stays and the expectation is
dropped.

The separation the issue wants does show. #421, which made the lines every PR
appends merge without a fix, closed on 2026-12-09. Transitions into `fix` for a
rebase conflict went from 63 in the week of 2026-12-07 to 5 in the week of
2026-12-14, and `rework_per_merge` fell. `review_rework_per_merge` did not fall
with it: it rose, because fix rounds after a review became more frequent.

Before 2026-11-06 the values hold rescue runs only, because the store's
`review.result` and `chain.transition` events start on that day.

A query that gives these values and passes the loader's checks; the implementation
may write it differently:

```sql
WITH m AS (SELECT issue, date(at, 'weekday 0', '-6 days') AS bucket FROM events WHERE kind = 'merge' AND json_extract(payload, '$.pr_type') IS NULL AND at >= :from AND at < :to),
t AS (SELECT issue, (SELECT json_extract(r.payload, '$.verdict') FROM events r WHERE r.kind = 'review.result' AND r.issue = e.issue AND r.at <= e.at ORDER BY r.at DESC, r.rowid DESC LIMIT 1) AS verdict
      FROM events e WHERE kind = 'chain.transition' AND json_extract(payload, '$.from') = 'review' AND json_extract(payload, '$.to') = 'fix' AND json_extract(payload, '$.event') = 'stage_ok'),
fx AS (SELECT issue, count(*) AS k FROM t WHERE verdict = 'changes_requested' GROUP BY issue),
rs AS (SELECT issue, count(*) AS k FROM events r WHERE kind = 'run.ended' AND instr(run_id, '-rescue') > 0 AND json_extract(payload, '$.outcome') = 'ok'
         AND coalesce((SELECT json_extract(c.payload, '$.cost_usd') FROM events c WHERE c.kind = 'run.cost_corrected' AND c.run_id = r.run_id ORDER BY c.at DESC, c.rowid DESC LIMIT 1), json_extract(r.payload, '$.cost_usd'), 0) > 0 GROUP BY issue)
SELECT m.bucket AS bucket, avg(coalesce(fx.k, 0) + coalesce(rs.k, 0)) AS value, count(*) AS n FROM m LEFT JOIN fx ON fx.issue = m.issue LEFT JOIN rs ON rs.issue = m.issue GROUP BY m.bucket
```

## 6. Verification

- `tools/scheduler/test/metrics.test.ts`, run by `pnpm test` and so by CI's
  required `test` check: the definition loads beside the old one and both
  statuses are right (AC-1); the A and B example gives 1.5 with `n` 2 (AC-2 to
  AC-4); the fixture gives the values of `expected.json` (AC-4). The loader's
  existing checks, which the registry test runs over the repository's files,
  cover the rationale's length and that it differs from the old one (AC-5).
- The review reads the rationale against AC-5, and checks in the list of changed
  files that `rework_per_merge.yaml` is not among them (AC-1).
- The implement stage, once: run the new query read-only on the scheduler's event
  index and report the buckets of section 5's table in the pull request's
  description. The complete weeks should match the table. No criterion rests on
  this report.
- After the merge, for the reflections: over four weeks, delivery reflections
  cite the metric as a quality signal, and a week with many conflict or check
  fixes moves `rework_per_merge` and not this metric.

## 7. Open decisions

None.
