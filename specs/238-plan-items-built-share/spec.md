# 238. Plan items built within 14 days, as a metric; a plan issue's state in `previous_plans` is its current state

Status: written 2026-12-13 from the delivery-system design for issue #774 (a
`metric_change` item of meta-reflection plan #772); specs derived from that
design need no maintainer approval (design section 11). Amends
[028-reflection-agents](../028-reflection-agents/spec.md) AC-5 (the issue
state `previous_plans` and `all_plans` report) and AC-10 (an abandoned issue
shown as `abandoned`), each of which carries a mark (section 4); spec 028 is
built (issue #95 closed), so the marks apply now.
Class: tooling. Domain: automation (sensitive paths, process-spec section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
sections 6.1 (the three reflection rows: each reflection produces an
actionable plan), 7 (metrics are discovered and changed by the reflection
agents) and 10 ("Small work skips layers"); [charter](../../docs/charter.md)
clauses 6, 13 and 18 (the system evaluates itself by metrics and improves
itself; each reflection produces an actionable plan with a mechanism by which
it is implemented); [027-metrics](../027-metrics/spec.md) AC-1 (a metric is a
definition file); [028-reflection-agents](../028-reflection-agents/spec.md)
AC-5 (`previous_plans`: "the issue's current state (`open`, `in progress`,
`merged` with the PR, `closed` without a merge, `abandoned`)") and AC-9 (a
metric change is proposed by a plan item and written by the spec stage);
[147-metric-query-reads-only-events](../147-metric-query-reads-only-events/spec.md)
AC-2 (`json_each` is not another table);
[180-reflection-plan-filed-excludes-existing-issues](../180-reflection-plan-filed-excludes-existing-issues/spec.md)
AC-3 (`filed` and `pointed_at` in each plan).

## 1. Goal

The charter asks that reflections lead to improvements, and no metric says
whether they do. Plans have repeated "the bottleneck issues from N plans are
still unclaimed" from hand counts. This spec adds the metric
`plan_items_built_share`: of the issues each reflection plan filed or pointed
at, the share that merged a change within 14 days of the plan. It feeds the
ranking of reflection items against the backlog (#495) and tells the
meta-reflection whether a plan's named metric could have moved at all.

Beside it, the issue state that `previous_plans` and `all_plans` report is
made the issue's current state. The issue names nine issues (#495, #498,
#499, #519, #520, #420, #421, #497, #464) shown as `abandoned` while they were
open, validated and unclaimed.

### What is wrong today

`fate` in `tools/scheduler/src/reflection/input.ts` returns `abandoned` when
the events hold any `issue.released` with reason `abandoned` for the issue,
at any time, or when the issue carries the `abandoned` label. An abandonment
leaves the issue open with the `abandoned` label (spec 006 AC-5). When the
maintainer takes the label off and the issue waits to be claimed again, the
old event still makes `fate` say `abandoned`, for as long as the event store
lasts. On 2026-12-13, #498 is open with the labels `validated` and
`class:tooling` and no `abandoned` label, and #495, #420 and #464 are closed
without it.

## 2. Out of scope

- How a plan files or points at issues, and what `filed` holds (spec 180).
- The bottleneck ranking (#495, spec 223), which this metric informs and does
  not change.
- `design_tree`'s `dead` and the children scan, which read the `abandoned`
  label on a closed issue in their own way; unchanged.
- `schemas/scheduler/reflection-input.json`: `previous_plans` and `all_plans`
  are typed there only as arrays, so the new field needs no schema change.
- The reflection prompts under `agents/standing/`: they do not list a fate's
  fields; unchanged.
- A new goal in the metric goal list. The metric uses `delivery` (section 3,
  AC-1), and the list stays the charter's five (spec 027 AC-1).
- Any other metric.

## 3. Acceptance criteria

- AC-1. **The definition ships.** Given the repository, when the metric
  definitions under `agents/metrics/` load (spec 027 AC-1), then
  `agents/metrics/plan_items_built_share.yaml` loads with `name:
  plan_items_built_share`, `goal: delivery`, `description: Share of reflection
  plan items whose issue merged within 14 days of the plan`, `unit: share`,
  `direction: higher`, `introduced` the date the implementation writes the
  file, a `rationale` of at least 200 characters that says what decision the
  metric drives (the ranking of reflection items against the backlog, and the
  meta-reflection's judgement of whether a plan's named metric could have
  moved), and the query of section 4. The registry test in
  `tools/scheduler/test/metrics.test.ts` lists ten definitions, this one
  among them, and every count of nine metrics in that file becomes ten.
- AC-2. **Which plans a bucket reads.** Given `reflection.plan` events, when
  the metric is computed, then each plan belongs to the bucket whose Monday is
  14 days after the Monday (UTC) of the week holding the plan's `at`. A plan
  at `2026-11-09T00:00:00.000Z` (a Monday) and a plan at
  `2026-11-15T23:59:59.000Z` (a Sunday) both belong to bucket `2026-11-23`,
  and a plan at `2026-11-16T00:00:00.000Z` belongs to `2026-11-30`. Every plan
  in that week counts whatever its agent.
- AC-3. **The items of a plan.** Given one plan, then its items are the
  distinct issue numbers in its `filed` together with every `existing_issue`
  of its `plan.items`. A number that is both in `filed` and an
  `existing_issue` (as events recorded before spec 180 have) counts once. An
  item without `existing_issue` adds nothing beyond `filed`. Given two plans
  that each name issue 5, then each plan counts issue 5 as its own item, since
  each plan has its own 14 days. A bucket's `n` is the count of its
  (plan, issue) items.
- AC-4. Amended by [454-children-of-a-split-ranked-item-take-its-place](../454-children-of-a-split-ranked-item-take-its-place/spec.md) AC-6: a `merge` event that carries `split_into` does not build its own issue, and an item whose issue was split is built by a child's implementation merge. **Which items count as built.** Given an item of a plan at time `T`,
  then it is built when the events hold a `merge` event whose `issue` is the
  item's issue and whose `at` is at or after `T`, at or before `T` plus 14
  days, and before `:to`. A merge at exactly `T + 14 days` counts. A merge
  1 ms later does not, and neither does a merge before `T`. A `merge` event
  is recorded for an implementation merge, and for a spec PR only when it
  splits the issue into a sub-design (`mergeEvent` in
  `tools/scheduler/src/chain/driver.ts`). So an issue whose spec PR merged
  and whose implementation did not is not built. The
  bucket's `value` is the number of built items divided by `n`. A bucket
  with no plan in its week is `null` with `n` 0, as for every metric (spec
  027).
- AC-5. **The worked example.** Given one plan at
  `2026-11-11T10:00:00.000Z` with `filed: [7, 5]` and items
  `[{ existing_issue: 5 }, { existing_issue: 6 }, {}]`, a `merge` for issue 5
  at `2026-11-20T00:00:00.000Z`, a `merge` for issue 7 at
  `2026-11-26T00:00:00.000Z` (15 days after) and a `merge` for issue 6 at
  `2026-11-01T00:00:00.000Z` (before the plan), when the metric is computed
  from `2026-11-02` to `2026-12-14`, then bucket `2026-11-23` has `n` 3 and
  `value` 1/3, and every other bucket is `null` with `n` 0.
- AC-6. **The state is the current state.** Given an issue that a plan in
  `previous_plans` or `all_plans` filed or pointed at, then its fate's
  `state` is decided in this order: `merged` with `pr` when the events hold
  a `merge` for it (the first one, as today); `abandoned` when the issue
  carries the `abandoned` label now; `merged` with the first linked PR as
  `pr`, or `closed`, when GitHub shows it closed (as today); `in progress`
  when it carries the claim label; `open` otherwise. An `issue.released`
  event with reason `abandoned` no longer decides `state`.
- AC-7. **The last abandonment is its own field.** Given an issue for which
  the events hold at least one `issue.released` with reason `abandoned`, then
  its fate carries `last_abandoned_at`, the `at` of the latest such event,
  whatever its `state`. Given none, the fate has no `last_abandoned_at` key,
  so a fate without an abandonment keeps the shape it has today (`{ issue,
  state }` or `{ issue, state, pr }`).
- AC-8. **The nine issues read as open.** Given a plan whose `filed` holds
  issue 41 and whose items point at issue 42, with an `issue.released`
  (reason `abandoned`) for 41 at `2026-11-05T00:00:00.000Z` and for 42 at
  `2026-11-03T00:00:00.000Z` and `2026-11-06T00:00:00.000Z`, where GitHub
  shows 41 open with the labels `validated` and `class:tooling` and 42 open
  with the claim label, when the input is built for a reflection, then that
  plan in `previous_plans` has `filed` equal to `[{ issue: 41, state:
  "open", last_abandoned_at: "2026-11-05T00:00:00.000Z" }]` and `pointed_at`
  equal to `[{ issue: 42, state: "in progress", last_abandoned_at:
  "2026-11-06T00:00:00.000Z" }]`. The meta-reflection's `all_plans` has the
  same `filed` and `pointed_at`.
- AC-9. **An issue still labelled abandoned reads as abandoned.** Given an
  issue with an abandonment event that still carries the `abandoned` label,
  open or closed, and no `merge` event, then its fate is `{ issue, state:
  "abandoned", last_abandoned_at }`. The existing test of spec 028 AC-10
  ("shows a plan's abandoned issue as abandoned in previous_plans") expects
  that for its issue 41. The spec 180 AC-3 tests, whose issue 42 carries the
  label and has no event, keep expecting `{ issue: 42, state: "abandoned" }`.

## 4. Interfaces and files

- `agents/metrics/plan_items_built_share.yaml` (new; sensitive, under
  `agents/`): the definition of AC-1. Its query, which reads only the
  `events` table and `json_each` (spec 147 AC-2):

  ```sql
  WITH p AS (
    SELECT id, at, payload, date(at, 'weekday 0', '-6 days', '+14 days') AS bucket FROM events
    WHERE kind = 'reflection.plan' AND at >= strftime('%Y-%m-%dT%H:%M:%fZ', :from, '-21 days') AND at < :to),
  i AS (
    SELECT p.id AS plan, p.at AS at, p.bucket AS bucket, CAST(j.value AS INTEGER) AS issue FROM p, json_each(p.payload, '$.filed') j
    UNION
    SELECT p.id, p.at, p.bucket, CAST(json_extract(j.value, '$.existing_issue') AS INTEGER) FROM p, json_each(p.payload, '$.plan.items') j
    WHERE json_extract(j.value, '$.existing_issue') IS NOT NULL)
  SELECT bucket, avg(EXISTS (SELECT 1 FROM events m WHERE m.kind = 'merge' AND m.issue = i.issue AND m.at >= i.at
      AND m.at <= strftime('%Y-%m-%dT%H:%M:%fZ', i.at, '+14 days') AND m.at < :to)) AS value, count(*) AS n
  FROM i GROUP BY bucket
  ```

  `UNION` removes duplicate (plan, issue) rows (AC-3). The lower bound of
  `-21 days` reaches every plan whose bucket falls in the report. A bucket
  before the report's first week, or at or after `:to`, is dropped by
  `computeMetrics` as for every metric. This query was run against a
  synthetic `events` table holding the events of AC-5 and returned bucket
  `2026-11-23` with `value` 0.333… and `n` 3.
- `tools/scheduler/src/reflection/input.ts` (sensitive, under
  `tools/scheduler/`): `fate` decides `state` as AC-6 says and adds
  `last_abandoned_at` as AC-7 says (`SELECT ... ORDER BY at DESC LIMIT 1`
  over `issue.released` with reason `abandoned`). `planWithFates` is
  unchanged and serves both `previous_plans` and `all_plans`.
- `tools/scheduler/test/` (sensitive, under `tools/scheduler/`):
  - `tools/scheduler/test/metrics.test.ts`: the registry test and the
    counts of AC-1, and a new `describe` for `plan_items_built_share` that
    records events into a fresh state, as the `post_merge_defects` block does,
    and asserts AC-2, AC-3 (the two-plan case), AC-4 (the 14-day edge, 1 ms
    past it, a merge before the plan, a merge at or after `:to`) and AC-5;
  - `tools/scheduler/test/fixtures/events/expected.json`: gains the
    `plan_items_built_share` buckets over the fixture events, because the
    fixture test reads an entry for every loaded metric. Each of the six
    buckets from `2026-09-14` to `2026-10-19` is `null` with `n` 0: the
    fixtures' one `reflection.plan` (`fx-049`, at `2026-10-20`, with no items
    and an empty `filed`) would fall in bucket `2026-11-03`, after the report;
  - `tools/scheduler/test/reflection.test.ts`: a test of AC-8 for both
    `previous_plans` and `all_plans`; the spec 028 AC-10 test's expectation
    for issue 41 gains `last_abandoned_at: "2026-11-05T00:00:00.000Z"` (AC-9);
    the spec 180 AC-3 tests keep their expectations.
- `specs/028-reflection-agents/spec.md`: marks on AC-5 and AC-10 (written in
  this spec's PR).

## 5. Verification

`pnpm test` from the repository root passes. It covers the loader and
registry check of every definition under `agents/metrics/`, the new
`plan_items_built_share` tests and the reflection input tests named in
section 4. After the merge, `scheduler metrics --json` on the scheduler's
host lists `plan_items_built_share`. The next reflection input carries it
in `metrics`, with buckets from the first plans' week plus 14 days onward.
The issue expects about 0.2 to 0.3 there. That host check is the
maintainer's or the next reflection's to read, not a test.

## 6. Design notes (agent's calls)

- **The goal is `delivery`.** *(agent's call)* The metric counts reflection
  items that reached `main`, which is delivery of the work the system set
  itself. The goal list is the charter's five (spec 027 AC-1), and adding a
  sixth for self-improvement would be a change to that spec beyond this
  issue.
- **The bucket is the plan's week plus 14 days.** *(agent's call)* The issue
  asks for "each reflection.plan event whose `at` falls in the week 14 days
  before the bucket". A plan in that week has its full 14 days by the end of
  the bucket's week, so a closed bucket's value is final. The current week's
  bucket can still rise until the week ends, like every metric's current
  bucket.
- **An item is a (plan, issue) pair.** *(agent's call)* The issue asks for
  each plan's issues "deduplicated" and "n is the item count". Deduplicating
  inside a plan removes the double listing of pre-spec-180 events. An issue
  pointed at by several plans counts once per plan because each plan has its
  own window, and the count then shows how often plans point at work that
  does not move.
- **A merge event, not GitHub, says built.** *(agent's call)* A metric reads
  only the events (spec 027 AC-1, spec 147), and `merge` is recorded for
  implementation merges (and a split's spec PR, which ends the issue's own
  work). A merge made by hand outside the scheduler
  writes no event (AGENTS.md) and is not counted. That is the same blind spot
  every merge metric has.
- **`abandoned` stays a state while the label is on the issue.** *(agent's
  call)* The issue lists the current states as open, in progress, merged and
  closed, and asks for the last abandonment as a separate field. An issue that
  still carries the `abandoned` label is skipped by the shortlist
  (`tools/scheduler/src/shortlist/select.ts`) until the maintainer acts.
  Reporting it as `open` would tell the reflection it is waiting to be built
  when nothing will build it, so the label is part of its current state. The
  issue's complaint, issues shown `abandoned` while open and unclaimed, comes
  from the old event alone, and AC-6 ends that. Keeping the label rule also
  keeps the spec 180 tests and spec 028's enumeration of states as they are.
- **`last_abandoned_at` is absent, not `null`, without an abandonment.**
  *(agent's call)* A fate already leaves out `pr` when there is none. Leaving
  out the new key the same way keeps every fate with no abandonment, and the
  tests that compare such fates, unchanged.

## 7. Open decisions

None.
