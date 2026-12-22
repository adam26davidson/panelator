# 368. Console Home keeps a resumed chain's cost, model and elapsed time

Status: written for issue #896. Amends [051-console](../051-console/spec.md)
AC-2 by AC-5, and [221-console-running-stage-and-first-snapshot](../221-console-running-stage-and-first-snapshot/spec.md)
AC-3 by AC-5. Both specs are built (issues #101 and #489 are closed);
this spec's implementation carries out the amendments. This is not a
correction: neither earlier criterion requires chain-wide summary fields.
Class: bug. Domain: web-ui.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
sections 3 (agents decide implementation details), 9 (Home's model, elapsed
time and cost so far) and 10 (small bug specs may hang directly off a top
design); [221-console-running-stage-and-first-snapshot](../221-console-running-stage-and-first-snapshot/spec.md)
section 3 (the chain's start and its runs); [051-console](../051-console/spec.md)
AC-2 (the snapshot).

## 1. Goal

A resume after an answer or an unblock must not make an ongoing chain read
as new on Home. Its snapshot summary covers the chain, not just its newest
claim. Use the same chain boundary that spec 221 already uses for stage
statuses, including on the spec and design tracks.

The current builder uses usage records starting at the persisted claim's
`started_at` for model and cost, and that timestamp for elapsed time. The
service replaces a claim on resume with a new `started_at`. Spec 221 fixed
stage statuses but expressly preserved the other fields. Its implementation
is now present, so this work builds on its existing event-index lookup.

The usage loader also skips files older than 30 days by modification time,
because its result is shared with standing-agent costs. That window must
not truncate the retained usage of a chain that waited longer than 30 days.

## 2. Out of scope

- Changing persisted claims, pause/block records, transitions, resume logic,
  or the meaning of claim timestamps outside the console snapshot.
- Combining separate chains of the same issue, estimating unrecorded or
  in-progress usage, recovering deleted usage records, or changing usage
  recording, retention or cost accounting.
- New snapshot fields, schema changes, new UI controls or copy, active-work
  time, a separate wait-time display, or changes to stage-status rules.
- Changing the standing agents' existing 30-day cost window, metrics,
  snapshot trimming, push timing, or console deployment.

## 3. Acceptance criteria

For each active claim, **the summary start** is spec 221 section 3's chain
start: the timestamp of the newest `chain.transition` for that issue whose
`from` is `claimed`. A resumed claim's departure from `paused` or `blocked`
is not a new chain start. Use the existing event index and fallback rules,
not the earliest event ever seen for the issue or an `issue.claimed` event.

**Summary runs** are every readable, retained usage record for that issue
whose `started_at` is at or after the summary start, ordered by start time.
Compare timestamps as instants. Preserve the existing stable ordering for
equal start times; no new run tie-breaker is introduced.

- AC-1. **One boundary across tracks and resumes.** Given an active claim
  with a readable chain-start transition, when the snapshot is built, then
  its summary start is that transition's timestamp on the issue, spec and
  design tracks, including during a question check. Repeated answers and
  unblocks retain that start until another transition from `claimed`
  begins a fresh chain. Usage before that boundary, including usage from
  an earlier chain of the same issue, and usage of other issues is excluded;
  usage starting exactly at the boundary is included.
- AC-2. **Cost and model survive the wait.** Given summary runs on either
  side of a pause or block, when the snapshot is built after resume, then
  `current[].cost_usd` is the sum of those runs' recorded `cost_usd`, with
  missing or null costs contributing zero and no outcome filter.
  `current[].model` is the newest summary run's model, or the empty string
  when there is no summary run. In particular, before the resumed stage
  has written a usage record, the most recent pre-pause model and cost
  remain visible; once it writes a record, its model replaces the older
  model and its cost adds to the total. This is still the latest recorded
  run's model, not an inference about the running process or a list of all
  models used.
- AC-3. **Elapsed means wall-clock chain age.** Given a summary start and
  the snapshot's `now`, when the snapshot is built, then
  `current[].started_at` is the summary-start timestamp and `elapsed_s` is
  `max(0, round((now - summary start) / 1000))`. This includes time waiting
  for the maintainer, blocked, queued for a slot, or while the service was
  down; no interval is subtracted. Only the snapshot timestamp changes:
  the persisted claim retains its resume timestamp. The `current` list
  remains oldest first, now by its returned summary-start instants, with
  the existing claim order retained for equal summary starts.

  *(agent's call: wall-clock age matches one reported start and needs no
  separate reconstruction of active intervals. It exposes rather than
  hides the time a chain has taken to deliver. Sorting by the reported
  start keeps Home's primary card on the oldest ongoing chain.)*
- AC-4. **Unavailable history degrades to the claim, not an error.** Given
  the index is absent, cannot be opened or queried, or contains no
  transition from `claimed` for that issue, when the snapshot is built,
  then the summary start is the persisted claim's `started_at`, and AC-2
  and AC-3 apply to that boundary. In particular, older same-issue runs
  before the claim remain excluded, and a claim without qualifying runs
  has zero cost and an empty model. A corrupt index that the existing
  opener successfully rebuilds from the event store supplies history and
  is not treated as absent. The snapshot remains schema-valid; this work
  introduces no new event-store writes or second index open.
- AC-5. **No 30-day cut on chain totals; other semantics stay put.** Given
  a chain with retained summary runs whose files were written more than
  30 days before `now`, when the snapshot is built, then those runs still
  contribute to AC-2, including when there are no newer runs. Standing
  agents' `cost_30d_usd` continues to use its existing 30-day file-time
  window and does not gain those old records just because the chain
  summary can read them. Active-claim selection, stage lists and their
  status rules remain as specs 051 and 221 define them. Apart from the
  four summary fields (`model`, `cost_usd`, `started_at`, `elapsed_s`) and
  `current` ordering, this work changes no snapshot semantics or schema.
  Reuse the one existing index open per snapshot build and keep the event
  store and persisted state files unchanged.

## 4. Interfaces and files

- `tools/scheduler/src/console/state.ts`: compute the summary boundary for
  every active track, share the existing trail/index lookup, and derive
  the four fields and ordering from it (AC-1 to AC-4). Adjust usage loading
  and separate the chain-summary input from the standing-agent 30-day
  input so retained old chain records are available without widening the
  agents' cost window (AC-5). The existing stage-status algorithm remains.
- `tools/scheduler/test/console.test.ts`: extend the current-claims and
  chain-trail snapshot tests with the regression matrix in section 5,
  including exact summary values, ordering, long waits, fallback and
  unchanged persisted files (AC-1 to AC-5). Retain the earlier spec 051
  no-history cases and spec 221 stage-status assertions.

Both implementation paths above are sensitive under tools/scheduler/.
Searches for specs 051 and 221 in repository test files, the state module's
name and imports, and the affected field literals found the relevant
snapshot tests in tools/scheduler/test/console.test.ts. Its existing AC-3
store-unchanged test should also assert the new timestamp semantics;
other existing assertions do not require replacement. The schema tests in
tools/scheduler/test/schema.test.ts, service push tests in
tools/scheduler/test/loop-6.test.ts and console screen/viewport tests use
empty snapshots, mocked builds, or supplied snapshot fixtures rather than
claim-local aggregation; they need no change.

The service's tools/scheduler/src/service/loop.ts, the schemas, console
components, fixture snapshots, and all landed design artifacts remain
unchanged. No helper, configuration, migration or new sensitive path is
needed.

## 5. Verification

CI's required `test` check runs the tests below as part of the repository
suite. The implement stage adds them to the snapshot tests named in
section 4, using temporary state directories, a fixed `now`, real recorded
transitions and the existing index opener, not a mock of the function
under test.

1. Parameterize an answered pause and an unblock, on each of issue, spec
   and design tracks. At `now = 2026-11-22T10:00:00Z`, begin the chain at
   `2026-11-20T08:00:00Z`, resume its claim at
   `2026-11-22T09:00:00Z`, and write summary runs at the boundary and ten
   minutes later costing 1.25 and 2, with different models. Before any
   post-resume record, assert cost 3.25, the second run's model, the
   November 20 start and elapsed 180000 seconds. Then add a run at
   `2026-11-22T09:10:00Z` costing 0.75 with a third model, and assert cost
   4 and that model with the same start and elapsed. Include a failed
   run and missing/null-cost records between the first two runs (so they
   change neither the expected sum nor latest model; write any legacy
   missing-cost fixture directly rather than through the validating usage
   writer), an earlier same-issue chain/run and a different-issue run; assert neither
   excluded run contributes. Check the persisted resumed claim still has
   its November 22 timestamp. Cover repeated resumes and a question-check
   claim as additional cases.
2. Start a fresh chain for that same issue with a later transition from
   `claimed`; assert its summary excludes the preceding chain. Cover a
   chain with no usage (empty model, zero cost), rounding at a fractional
   second, and a future summary start (elapsed zero). For two active
   claims whose resume order reverses their chain-start order, assert
   `current` is ordered by the returned starts. Include spec/design claims
   in the ordering coverage and retain stable ordering at equal starts.
3. Exercise no index, an opener failure, a trail-query failure and an
   index with no matching `claimed` transition, using fixture faults or
   narrowly scoped test spies. Assert claim-local fallback for all four
   fields, including excluded pre-claim usage. Exercise successful
   rebuilding of a corrupt index and assert chain-wide values instead.
   All resulting snapshots validate against the unchanged schema.
4. Begin a chain more than 30 days before the fixed clock and use the
   filesystem timestamp utilities to age its retained usage files outside the
   30-day window. Assert their full recorded cost and latest model still
   appear, both before and after a newer run is added. In the same
   fixture, an old standing-agent record is excluded from that agent's
   cost while a record inside the existing file-time window is included.
   This test must set file modification times, not merely old JSON
   timestamps, because the current loader filters on modification time.
5. Retain all spec 221 stage-status cases and spec 051 no-history cases.
   Extend the existing event-store-unchanged test to check the returned
   chain-start timestamp and elapsed. Assert schema validity and that
   persisted claim and event-month contents are unchanged after building;
   cover one index open per build with multiple active tracks. Read-only
   review checks the diff confines implementation to section 4's paths,
   leaves schemas and frontend/design sources alone, and separates the
   standing-agent window from chain usage.

No verification asks the review stage to execute a command. The spec
stage runs `pnpm test:docs` for this documentation-only PR; the implement
stage runs the repository's required affected/full test command for its
code diff and reports the result.

## 6. UI design

Screens: none

No design decision is needed. Home still uses the model, elapsed and cost
slots and the multiple-claim layout of `specs/051-console/design/`, with
the stage progress of
`specs/221-console-running-stage-and-first-snapshot/design/`. The same
snapshot still renders identically: this changes the scheduler's data
aggregation and chronological ordering, not any screen's layout, labels,
formatting, interaction, viewport or visual state. No landed design source
or PNG changes, and no UI-design section of a prior spec is superseded.

## 7. Open decisions

None.
