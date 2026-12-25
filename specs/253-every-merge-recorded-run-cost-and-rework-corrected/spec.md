# 253. Reflection data: every merge in the event store, resumed runs' earlier costs corrected, and rework counted once per rescue

Status: written 2026-12-13 from the delivery-system design for issue #499 (an
`agent_change` item of delivery reflection plan #494); specs derived from that
design need no maintainer approval (design section 11). It marks
[026-event-store](../026-event-store/spec.md) AC-2,
[027-metrics](../027-metrics/spec.md) AC-2, and
[168-manual-work-beside-the-scheduler](../168-manual-work-beside-the-scheduler/spec.md)
section 1.2, AC-7 and AC-8. All three are built (issues #93, #94 and #367 are
closed), so the marks are plain and apply when this spec is built.
Class: tooling. Domain: automation (sensitive paths, process-spec section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
sections 6.1 (the reflections read the event store and the metrics), 7
(everything recorded raw, metrics derived as queries) and 10 ("Small work
skips layers"); [charter](../../docs/charter.md) clause on bottlenecks ("all
the data necessary for this task must be available");
[026-event-store](../026-event-store/spec.md) AC-1 (events are never
rewritten) and AC-2 (what is recorded);
[027-metrics](../027-metrics/spec.md) AC-1, AC-2 and AC-4 (a metric is a
definition file, changed in a reviewed PR);
[147-metric-query-reads-only-events](../147-metric-query-reads-only-events/spec.md)
AC-2; [028-reflection-agents](../028-reflection-agents/spec.md) AC-5 (the
reflection input); [168-manual-work-beside-the-scheduler](../168-manual-work-beside-the-scheduler/spec.md)
section 1.2 (the *(agent's call)* not to record a manual merge, which said it
could be reversed by one spec).

## 1. Goal

The reflections and the metrics read three kinds of wrong data. Each was checked
against the scheduler's state directory on 2026-12-13.

### 1.1 A resumed run carries its session's earlier cost

Before PR #1038 (issue #1033, merged 2026-12-12 19:36 UTC), the Claude adapter
recorded a run's `cost_usd` as the harness's `total_cost_usd`. For a run
started with `--resume`, that total includes everything the session spent in
its earlier runs. 130 resumed runs were recorded this way between 2026-11-01
and 2026-12-12:

- 76 used no token, so they spent nothing, but each carries a cost of about
  $1. They are mostly runs that hit a usage limit at once: #130's
  `130-implement-1-20261122T103007` carries $0.689, and 60 runs of #970's spec
  stage on 2026-12-12 each carry $1.018. Together they add $90 that was never
  spent.
- 54 did work, and each carries its own cost plus the session's earlier total.
  In every case the recorded cost is at least as large as the session's
  previous run.

PR #1038 fixed the adapter. `runCost` in `tools/scheduler/src/adapters/claude.ts`
now sums `model_usage_since_last_result` over the run's `result` events, and a
run whose result reports no token costs nothing. Since that merge, no resumed
run of a few seconds has carried a cost. The `run.ended` events written before
the fix are still in the store, though, and AC-1 of spec 026 says they are
never rewritten. So `cost_per_merged_issue_usd` and the reflection input's
per-issue `total_cost_usd` still count the money twice. Every one of these
runs' `events.jsonl` under `runs/<run_id>/` carries
`model_usage_since_last_result`, so the fixed function gives the exact cost
each run added. This spec records that cost as a correction event (AC-1, AC-2)
and has the readers use it (AC-3).

### 1.2 The event store holds only the merges that complete an issue

Two records of merges exist:

- The chain's merge step (`mergeEvent` in `tools/scheduler/src/chain/driver.ts`)
  sends a standing `merge` event to its listeners on every PR it merges,
  including spec and design PRs. The delivery reflection subscribes to these
  events, and its input carries them as `events` (the pending events that
  triggered the run).
- The event store's `merge` event is recorded only by `appendMerge`
  (`tools/scheduler/src/state/merges.ts`). That function is called for an
  implementation merge and for the spec merge of a split, which are the merges
  that complete an issue. `events/backfill.ts` read `merges.jsonl` once, which
  has the same content.

The run that wrote this issue's plan item,
`standing-delivery-reflection-1-1795414092198`, had a period from 2026-11-21
21:42 to 2026-11-23 06:08. Its `events` list held 10 merges, and
`events_summary.by_kind.merge` counted 5. The five extra entries were all chain
merges of spec or design PRs: PRs 473 and 482 (`spec-430`), 477
(`design-430`), 470 (`spec-428`) and 468 (`spec-130`). None of them was a
merge outside a chain. #430's implementation PR 493 merged at 09:29, after the
period ended, and the store holds it with `work: "product"`. So
`merged_per_week_product` was right to count only #428 in that period. #430
had no timeline because the store held no event of its spec and design
merges.

Neither record is wrong: the listeners' list counts every PR the chain merges,
and the store counts issues completed. The fault is that the store, which is
the record the reflections and metrics read, does not hold the spec and design
merges, or the merges made outside a chain (spec 168 AC-8). Of 1,100 PRs merged
into `main`, 25 were merged by the maintainer, five of them on a chain's
`issue-<n>` branch.

This spec records every merge into `main` as a `merge` event (AC-4 to AC-6).
A new payload field `pr_type` keeps the meaning of every existing reader. It is
absent on a merge that completes an issue, so existing events keep their
meaning, and set on every other merge. Every metric query and every reader
that counts completed issues reads only events without `pr_type` (AC-7).
Their values do not change.

### 1.3 `rework_per_merge` counts outage transitions

`agents/metrics/rework_per_merge.yaml` adds, per merged issue, one for every
`chain.transition` into `fix` and one for every transition with
`rescue: true`. A rescue keeps `rescue: true` on every transition until its
stage succeeds, including the transitions of a postponement (`to: waiting`, then
`start` from `waiting`) and of a chain error (`chain_error` to `released`).
During the 2026-11-07 to 2026-11-12 outage, #101 made 48 transitions under its
one rescue: 30 `chain_error` to `released`, 9 `stage_failed` to `waiting` and 9
`start` from `waiting`. Its value was 52 for four real fix cycles and one
rescue. That raised the 2026-11-16 bucket from about 1 to 2.46.

AC-8 counts a fix cycle once per transition into `fix` that is not a restart
from `waiting`. It counts a rescue once per rescue run, which is a run of
consecutive counted transitions with `rescue: true`. It leaves out every
transition whose event is `chain_error` or whose target is `waiting` or
`released`. Run against the store on 2026-12-13, this query gives 1.16 for the
2026-11-16 bucket (n 37) instead of 2.46.

## 2. Out of scope

- The Claude adapter's cost reading. PR #1038 already records only what a
  resumed run added (section 1.1). This spec only keeps its test
  (AC-1, section 6).
- Rewriting any file under `events/`, `usage/*.json` or `merges.jsonl`.
  Spec 026 AC-1 forbids the first. The quota book and the console read the
  usage files: the quota book keeps a rolling sample of recent costs, which new
  runs replace, and the console shows live runs.
- Backfilling, from GitHub, the spec, design and outside merges made before
  this spec is built. The outside-merge poll (AC-5) starts from its first run.
  GitHub and git keep the earlier merges.
- A `merges.jsonl` line for any merge other than those recorded today. The
  shortlist's work-share ranking reads that file, and it is not changed
  (spec 168 section 1.2).
- Any change to which metrics exist, their names or their values, apart from
  `rework_per_merge` (AC-8).
- Who may merge, branch protection, or the review of a manual PR.

## 3. Acceptance criteria

"Given" states use the fake harness and a mocked GitHub API, as in spec 001.

- AC-1. **A resumed run records only what it added (kept).** Given a Claude
  run started with `--resume` whose stream has a `result` with
  `total_cost_usd` 0.69, zero tokens in `usage` and
  `model_usage_since_last_result: {}`, then its usage record and its
  `run.ended` event carry `cost_usd` 0. Given the same result without
  `model_usage_since_last_result`, then the cost is also 0, because the run
  used no token. Given a resumed run whose results carry
  `model_usage_since_last_result` with `costUSD` 0.2 and 0.1, then
  `cost_usd` is 0.3 whatever `total_cost_usd` says. This is what `main` does
  since PR #1038. The existing tests in
  `tools/scheduler/test/adapters-claude.test.ts` cover the first two cases,
  and the implementation adds the third if it is missing.
- AC-2. **Earlier resumed runs get a correction event, once.** The event kind
  `run.cost_corrected` is added (to `EVENT_KINDS` in
  `tools/scheduler/src/events/kinds.ts` and to `schemas/scheduler/event.json`).
  Its payload is `{ run_id, recorded_cost_usd, cost_usd }`, and its envelope
  carries the same `issue`, `run_id` and `agent` as the `run.ended` it
  corrects. `correctResumedCosts(paths, log)` in a new
  `tools/scheduler/src/events/cost-corrections.ts` runs at service start,
  after the backfill of spec 026 AC-4. It runs once: when it finishes it writes
  `cost-corrections.json` in the state directory's root, with `at` and the
  counts `corrected`, `unchanged` and `unreadable`. When that file exists, the
  function returns its stored counts and writes nothing. It records nothing
  under `events/` except through `recordEvent`. For every `run.ended` event in
  the index whose payload has `resumed_session_id` and `harness: "claude"`:
  - it reads the run's events file (the payload's `events_path`, relative to
    the state directory) and computes the run's cost with the same function
    the Claude adapter uses for a live run, exported for this purpose;
  - when the file is missing or cannot be parsed, it applies the rule of
    #1033 instead: a run whose recorded tokens are all zero spent 0. A run
    with tokens is left as it is and counted `unreadable`;
  - when the computed cost differs from the recorded `cost_usd` by more than
    $0.000001, it records one `run.cost_corrected`, with `at` the time of the
    correction and `cost_usd` the computed cost. Otherwise it counts the run
    `unchanged`. A run that already has a `run.cost_corrected` is skipped.

  Given a store with `run.ended` for `r1` (no `resumed_session_id`, $0.69) and
  `r2` (`resumed_session_id` set, zero tokens, $0.69, its events file as in
  AC-1's first case), then one `run.cost_corrected` is recorded for `r2`,
  with `recorded_cost_usd` 0.69 and `cost_usd` 0, and none for `r1`. Given the
  function runs again, then nothing more is recorded.
- AC-3. **Readers use the corrected cost.** Wherever a `run.ended` event's
  cost is read from the store, the cost is the `cost_usd` of that run's
  latest `run.cost_corrected` when one exists, and the payload's `cost_usd`
  otherwise. This applies to `agents/metrics/cost_per_merged_issue_usd.yaml`
  (its `c` subquery) and to the reflection input's issue timeline
  (`timeline` in `tools/scheduler/src/reflection/input.ts`: each run's
  `cost_usd` and the issue's `total_cost_usd`). Given the AC-2 store and a
  `merge` for the issue of `r1` and `r2`, then `cost_per_merged_issue_usd`
  for that bucket is 0.69, not 1.38, and the issue's timeline shows
  `total_cost_usd` 0.69.
- AC-4. Amended by [454-children-of-a-split-ranked-item-take-its-place](../454-children-of-a-split-ranked-item-take-its-place/spec.md) AC-5: the record of a split's merge, in the event and in the `merges.jsonl` line, also carries `split_into`. **A chain's spec and design merges are recorded.** Given the chain's
  merge step merges a PR on the spec or design track (or finds it already
  merged), then besides the standing `merge` event sent today it records one
  `merge` event in the store, with `issue` the claim's issue and payload
  `{ issue, pr, cls, work, pr_type, at }`. `pr_type` is `"spec"` or
  `"design"` as the track. `cls` and `work` are the issue's, computed as for
  an implementation merge. No `merges.jsonl` line is written for it.
  The spec merge of a split (spec 031 AC-9), which already appends a
  `merges.jsonl` line and records its `merge` event through `appendMerge`,
  records that one event only, without `pr_type`, as today. Given an
  implementation merge, then the event is as today, without `pr_type`. So
  every PR that the chain's merge step merges has exactly one `merge` event
  with its PR number, and the number of standing `merge` events the step sends
  equals the number of `merge` events it records. A test asserts this for a
  spec, a design, an implementation and a split merge.
- AC-5. Amended by [422-outside-merge-watch-survives-a-missing-issue](../422-outside-merge-watch-survives-a-missing-issue/spec.md) AC-1: when the lookup of the issue a merged PR names answers 404 or 410, the merge is recorded with no issue, and that answer is not a failed GitHub call. **A merge outside a chain is recorded.** On every tick where
  `origin/main`'s head differs from the head stored in `merge-watch.json` in
  the state directory's root, the service lists the closed PRs into `main`,
  newest updated first, one page of 100. When the file does not exist, the
  service writes it with `since` set to now and the current head, and records
  nothing on that tick. For each PR in the list that meets all of these:
  - it has a `merged_at` at or after `since`;
  - no `merge` event with that PR number is in the store;
  - its head branch is not the branch of a claim currently held (`issue-<n>`,
    `spec-<n>` or `design-<n>` of a claimed issue), because that chain records
    the merge itself when it reaches its merge step;
  - it was merged by an account other than the App, read from the single PR's
    `merged_by`, fetched only for PRs that meet the first three conditions;

  the service records one `merge` event with `at` the PR's `merged_at` and
  payload `{ issue, pr, cls, work, pr_type: "outside", merged_by, at }`, and
  sends the standing `merge` event `{ issue, pr, sha }` as the chain does.
  `issue` is the number in the head branch when it is `issue-<n>`,
  `spec-<n>` or `design-<n>`. Otherwise it is the first `#<n>` that follows
  `Refs`, `Closes`, `Fixes` or `Resolves` in the PR body, and `null` when
  there is none, in which case the envelope carries no `issue`. With an
  issue, `cls` and `work` are the issue's, computed as in the chain's merge
  step. Without one, they are `"none"` and `"system"`, which is the default
  of `workOf`. Then the head is written to `merge-watch.json`. A failed
  GitHub call records nothing, leaves `merge-watch.json` unchanged, so the
  next tick tries again, and is logged as `merge-watch-failed` with the error.
  No `merges.jsonl` line is written. Given `since` 10:00 and a closed list
  with PR 900 (merged 10:05 by the maintainer from branch `fix/x`, body
  `Refs #42`), PR 901 (merged 10:06 by the App), PR 902 (closed unmerged) and
  PR 899 (merged 09:50 by the maintainer), then exactly one `merge` event is
  recorded: for PR 900, with `issue` 42 and `pr_type: "outside"`. Given the
  same head on the next tick, then GitHub is not called. Given a later head
  with the same list, then nothing more is recorded.
- AC-6. **The reflection input sees every merge.** The issues whose timeline
  the reflection input carries (spec 028 AC-5, the `numbers` query of
  `buildReflectionInput`) include every issue with a `merge` event of any
  `pr_type` in the period. The timeline lists each of the issue's merges with
  its `pr` and `pr_type`. Given a period holding only #430's spec merges (PRs
  473 and 482) and design merge (PR 477), then the input has a timeline for
  #430 with those three merges, and `events_summary.by_kind.merge` is 3,
  equal to the number of standing `merge` events the chain sent in the
  period.
- AC-7. **Completed-issue readers count only completing merges.** A `merge`
  event without `pr_type` completes an issue. Every query in `agents/metrics/`
  that reads `kind = 'merge'` adds `json_extract(payload, '$.pr_type') IS NULL`
  to each of its `merge` conditions, so each metric's value is unchanged for
  any store. The 16 definitions that read `merge` today are
  `chain_hours`, `cost_per_merged_issue_usd`, `issue_to_merge_days`,
  `merged_per_week`, `merged_per_week_product`, `merged_per_week_system`,
  `plan_items_built_share`, `post_merge_defects`, `postponed_hours`,
  `rework_per_merge` and the six `stage_minutes_<stage>`. The same filter
  applies in `tools/scheduler/src/reflection/input.ts` to `fate` (an issue
  is `merged` by a completing merge) and to `designTree`'s `implemented` test
  (a merge for the issue other than the adding PR). `designTree`'s lookup of
  the issue by the adding PR reads every `merge`. A registry test asserts
  that every definition whose query contains `kind = 'merge'` also contains
  `'$.pr_type') IS NULL`. Given the fixture event set of spec 027 AC-2 with
  one `merge` with `pr_type: "spec"` and one with `pr_type: "outside"` added,
  then every metric returns the values in `expected.json` unchanged (except
  `rework_per_merge`, which AC-8 changes).
- AC-8. **`rework_per_merge` counts a rescue once per rescue run.** The query
  of `agents/metrics/rework_per_merge.yaml` becomes, per merged issue, the sum
  of:
  - its `chain.transition` events into `fix` whose `from` is not `waiting`;
  - its rescue runs. These are counted over the issue's transitions in order
    (`at`, then `rowid`), leaving out every transition whose `event` is
    `chain_error` or whose `to` is `waiting` or `released`. A rescue run
    starts at each kept transition with `rescue` true (`1` or `'true'`)
    whose previous kept transition has `rescue` false, or that has no
    previous kept transition.

  The bucket, `value` (the mean over the merged issues of the week) and `n`
  are as today. The `rationale` is rewritten to say what is counted and why
  the outage transitions are left out. `description` and `introduced` stay as
  they are, and the definition keeps its name: this corrects the count to what
  the metric's description and spec 027 AC-2 call fix cycles plus rescues, so
  there is no replacement metric to run beside it (spec 027 AC-3). Given
  issue A merged in the week, with these transitions in order (event, then
  `rescue`):
  1. `review`→`fix` (`stage_ok`, false);
  2. `fix`→`waiting` (`stage_failed`, false);
  3. `waiting`→`fix` (`start`, false);
  4. `plan`→`waiting` (`stage_failed`, true);
  5. `waiting`→`plan` (`start`, true);
  6. `plan`→`released` (`chain_error`, true);
  7. `waiting`→`plan` (`start`, true);
  8. `plan`→`waiting` (`stage_failed`, true);
  9. `waiting`→`plan` (`start`, true);
  10. `plan`→`implement` (`stage_ok`, false);

  then A counts 2: one fix cycle (1) and one rescue run (5, 7 and 9 among the
  kept transitions 1, 3, 5, 7, 9 and 10). The old query counted 2 + 6 = 8.
  Given issue B in the same week with no transitions, then the bucket's value
  is 1.0 with `n` 2.

## 4. Interfaces and files

- `tools/scheduler/src/adapters/claude.ts`: export the run-cost function
  (`runCost`, or the `usage` reading that calls it) so that AC-2 computes a
  stored run's cost with the live code. Its behaviour does not change.
- `tools/scheduler/src/events/cost-corrections.ts` (new): `correctResumedCosts`
  (AC-2).
- `tools/scheduler/src/events/kinds.ts`: `run.cost_corrected` in
  `EVENT_KINDS`. `PAYLOAD_SCHEMAS` in that file gains no entry: it names
  the kinds whose payload schema is a file of its own under
  `schemas/scheduler/`, and neither `merge` nor `run.cost_corrected` is one.
  The `merge` payload's schema is `$defs.payloads.merge` in the next bullet's
  file.
- `schemas/scheduler/event.json`: the new kind in the envelope's list. Its
  `$defs.payloads.merge`, which the envelope's `allOf` applies to every
  `merge` event, accepts the merges of AC-4 and AC-5: `issue` is an integer
  or `null` (AC-5's merge with no issue), `pr_type` is optional and one of
  `"spec"`, `"design"` or `"outside"`, and `merged_by` is optional, a string
  or `null`. `issue`, `pr`, `cls` and `at` stay required.
- `tools/scheduler/src/state/paths.ts`: `costCorrections`
  (`<state>/cost-corrections.json`) and `mergeWatch`
  (`<state>/merge-watch.json`). Neither is under `events/`.
- `tools/scheduler/src/service/loop.ts`: the call of `correctResumedCosts` at
  start (AC-2) and the outside-merge watch on a new `main` head (AC-5).
- `tools/scheduler/src/events/merge-watch.ts` (new): the poll of AC-5,
  `watchMerges(deps)`, with the issue parsing from branch and body.
- `tools/scheduler/src/github/client.ts`: a list of closed PRs into a base
  branch (`GET /repos/{owner}/{repo}/pulls?state=closed&base=main&sort=updated&direction=desc&per_page=100`)
  returning number, head ref, body and `merged_at`. The single-PR read
  (`pullRequest`) gains `merged_by` (the login, or null).
- `tools/scheduler/src/github/types.ts`: `PullRequestInfo` gains
  `merged_by: string | null`, which `pullRequest` returns.
- `tools/scheduler/test/e2e-event-kinds.test.ts`: `run.cost_corrected` is added
  to `RESERVED`, as the AWS kinds are, because the e2e chains run the fake
  adapter and `correctResumedCosts` acts only on `harness: "claude"` runs, so
  no e2e world produces it. No other change to that test; its exempt lists
  gain no other kind. The AC-2 test asserts the kind is produced (below).
- `tools/scheduler/src/state/merges.ts`: `MergeRecord` gains the optional
  `pr_type` and `merged_by`. A `recordMergeEvent(paths, m)` records a `merge`
  event without a `merges.jsonl` line, for AC-4 and AC-5. `appendMerge` is
  unchanged.
- `tools/scheduler/src/chain/driver.ts`: `mergeEvent` records the spec or
  design merge (AC-4).
- `tools/scheduler/src/reflection/input.ts`: corrected costs in `timeline`
  (AC-3), `pr`/`pr_type` of each merge in the timeline and the `numbers`
  query (AC-6), and the completing-merge filter in `fate` and `designTree`
  (AC-7).
- `agents/metrics/`: the 16 definitions of AC-7, with
  `rework_per_merge.yaml`'s new query and rationale (AC-8) and
  `cost_per_merged_issue_usd.yaml`'s corrected cost (AC-3).
- `AGENTS.md`: in "Manual work beside the scheduler", the bullet "A manual
  merge writes no `merges.jsonl` line and no `merge` event. This is
  intended." becomes "A manual merge writes no `merges.jsonl` line. The
  scheduler records it in the event store as a `merge` event with
  `pr_type: "outside"` (spec 253)."
- Tests and fixtures under `tools/scheduler/test/`: the adapter case of AC-1
  in `tools/scheduler/test/adapters-claude.test.ts`, new tests for AC-2, AC-4,
  AC-5 and AC-6, the metric registry assertion of AC-7, and the fixture
  events in `tools/scheduler/test/fixtures/events/` with their
  `expected.json` (AC-7, AC-8).
- Marks written by this spec's PR, each in the form of spec 039 and pointing
  here:
  - [026-event-store](../026-event-store/spec.md) AC-2, amended by AC-2, AC-4
    and AC-5: `merge` is also recorded for spec, design and outside merges,
    marked by `pr_type`, and `run.cost_corrected` is a new kind;
  - [027-metrics](../027-metrics/spec.md) AC-2, amended by AC-8: how
    `rework_per_merge` counts;
  - [168-manual-work-beside-the-scheduler](../168-manual-work-beside-the-scheduler/spec.md)
    section 1.2, AC-7 and AC-8, amended by AC-5: a manual merge is recorded
    as a `merge` event with `pr_type: "outside"` and still writes no
    `merges.jsonl` line. The reasons of section 1.2 still hold: the
    shortlist's work share reads only `merges.jsonl`, and the metrics read
    only completing merges (AC-7).

## 5. Data and reasoning (agent's calls)

*(agent's call)* **One event kind with a marker field, not a second kind.**
The issue asks that the store hold every merge. Its check compares
`events_summary.by_kind.merge` with the listeners' `merge` list, which counts
every PR. Recording spec, design and outside merges under the same kind keeps
those two counts equal. Marking every merge that does not complete an issue
with `pr_type` leaves the 235 existing `merge` events as they are, since they
have no such field. The cost is one condition in 16 queries, which a registry
test enforces.

*(agent's call)* **Corrections as events, not rewrites.** Spec 026 AC-1 says
nothing rewrites `events/`. A correction event keeps the raw record, says
what changed, and can be read by any query. Recomputing the cost with the
adapter's own function, from the run's stored events, gives the exact cost
for all 130 runs: every one of them carries `model_usage_since_last_result`.
The tokens rule handles a run whose events file is gone.

*(agent's call)* **The outside-merge poll runs only on a new `main` head.**
Every merge moves `main`'s head, and the service already fetches `origin`
every tick, so comparing heads costs nothing. GitHub is called only when the
head moved, with one list request and one single-PR request for each
candidate. The App merges only through a chain's merge step (its one caller
of `mergePullRequest`), so "merged by another account" is a merge outside a
chain. The held-claim exclusion covers the maintainer merging a chain's PR
while the chain still holds it: the chain's merge step then finds the PR
merged and records it, as today.

*(agent's call)* **A restart of `fix` from `waiting` is not a new fix cycle.**
The issue names postponements as rework that should not count. A postponed
fix that starts again is the same fix cycle, just as a postponed rescue is the
same rescue. In the store this changes three transitions.

## 6. Verification

- `pnpm test` from the repo root, including:
  - `tools/scheduler/test/adapters-claude.test.ts` with the three cases of
    AC-1;
  - a test of `correctResumedCosts` against a temporary state directory, for
    the AC-2 example, a rerun, a missing events file with zero tokens
    (corrected to 0) and with tokens (`unreadable`); it asserts that
  `correctResumedCosts` records a `run.cost_corrected` event that validates
  against the event schema, which is the check that stands for the e2e kind
  check the `RESERVED` entry exempts (as `aws.test.ts` does for the AWS kinds);
  - the AC-3 metric and timeline example;
  - driver tests for AC-4 (spec, design, implementation and split merges,
    one store event and one standing event each, `merges.jsonl` written only
    for the implementation and the split);
  - a merge-watch test with a mocked GitHub for the AC-5 example, a failed
    list call, and a PR on a held claim's branch;
  - a reflection-input test for AC-6;
  - the metric registry assertion and the fixture values of AC-7 and AC-8.
- After the build, against the scheduler's own store: no `run.ended` of a
  resumed run of under ten seconds has a corrected cost above 0;
  `rework_per_merge` for the 2026-11-16 bucket is about 1.16 (section 1.3);
  and the next delivery reflection's `events_summary.by_kind.merge` equals
  the number of `merge` entries in its `events` list, apart from merges
  recorded while the previous run was in flight.

## 7. Open decisions

None.
