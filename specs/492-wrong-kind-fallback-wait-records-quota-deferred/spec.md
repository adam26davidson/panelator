# 492. A stage that waits for its primary after a wrong-kind fallback records a `quota.deferred` event

Status: written 2026-12-26 from the delivery-system design for issue #1502
(a finding of the spec stage of issue #1309, filed by the standing findings
filer); specs derived from that design need no maintainer approval (design
section 11). It marks
[260-quota-cut-runs-resume-and-are-recorded](../260-quota-cut-runs-resume-and-are-recorded/spec.md)
AC-9. Spec 260 is built (its building issue #519 is closed), so the mark is
plain and applies when this spec is built.
Class: bug. Domain: automation (sensitive paths, process-spec section 5).
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 7 (measurement: raw events, derived metrics) and section 10 ("Small
work skips layers": a bug spec hangs directly off a top design);
[260-quota-cut-runs-resume-and-are-recorded](../260-quota-cut-runs-resume-and-are-recorded/spec.md)
section 1 ("every launch that waits on quota a `quota.deferred` event"),
AC-9 (the two waits it names) and AC-10 (the transition's `quota: true`);
[306-deferred-stage-runs-on-its-fallback](../306-deferred-stage-runs-on-its-fallback/spec.md)
AC-4 (a stage whose claim has `fallbackWrongKind` is not moved to a
fallback);
[013-quota-planning](../013-quota-planning/spec.md) AC-6 and AC-9 (a launch
waits to a limit's reset, or is moved to a fallback).

## 1. Goal

Spec 260 section 1 promises that every launch that waits on quota is a
`quota.deferred` event, so that the event store and the reflection's
`events_summary.by_kind` show every such wait. Its AC-9 names two waits: a
launch decision of kind `wait` (`planLaunch` records it) and the wait of a
cut session that the book blocks (the driver records it). A third launch
wait records nothing.

When a fallback run returned a conversation turn for a stage (issue #467),
the claim carries `fallbackWrongKind`, and the stage is not run on a
fallback again until a run on its own model meets no limit. At the launch
step of `runAgentStageBody` in tools/scheduler/src/chain/driver.ts, the
launch decision for such a stage can still be a `run` on another model,
because a limit in the book blocks the stage's own model and the request has
a route. Two examples with the stage definitions on `main`:

- a session limit on key `claude` blocks an implement stage on
  `claude-sonnet-5-5`, and the decision is a run on `openai/gpt-6.1-sol`;
- a model limit on key `claude:fable` blocks a plan stage on
  `claude-fable-5-2`, and the decision is a run on `openai/gpt-6.3-astra` or
  `claude-opus-5-5`.

The driver refuses the move, logs a `quota-wait` line with the reason
`fallback returned a conversation turn before; waiting for the primary`, and
returns a postponement to the reset of the limit on the stage's own model.
The decision was a `run`, so `planLaunch` recorded nothing, and the branch
records nothing of its own. The transition into `waiting` does carry
`quota: true`, so `quota_hours` already counts the wait; only the event is
missing.

Since spec 306 the driver passes the flag to `planLaunch`, so a launch that
the window plan defers is a recorded `wait` and does not reach this branch.
The branch is reached only by a launch that a limit (or, in `decide`, an
OpenAI forecast) moved.

This spec has the driver record the event in that branch, and marks spec 260
AC-9 so that it names this third wait.

## 2. Out of scope

- The waits the driver decides after a run for a claim with
  `fallbackWrongKind` (the two `quota-wait` lines with the same reason
  further down in `runAgentStageBody`, which carry no `until`). Spec 260
  AC-9 says a wait decided after a run is covered by that run's
  `quota.limit`; that stays.
- When `fallbackWrongKind` is set or cleared, and that such a stage waits
  for its own model. Only the record of the wait is new.
- How long the stage waits. The `until` of the postponement is computed as
  today, the short backoff of `waitAfterLimit` included when the book holds
  no limit on the stage's own model (AC-2).
- The `quota-wait` log line of the branch, the `quota-fallback` line, and
  every other line and event of the launch step.
- `planLaunch`, `decide` and the quota book; the event kinds; the event
  schema; `launchOutlook` (spec 386 AC-2 keeps it without effect); the
  standing runner, which has no such branch.
- `quota_hours`, `postponed_hours` and the reflection's code:
  `events_summary.by_kind` counts every kind already (spec 260 AC-12).

## 3. Acceptance criteria

In these criteria, **the branch** is the place in the launch step of
`runAgentStageBody` that is reached when all of these hold: the stage gets a
launch decision (no conversation turn, no resumed session, no owed fallback
invocation); `planLaunch` returned a decision of kind `run`; the decision's
model is not the stage's primary model (`primaryModel` of `launchBasis`: the
stage definition's model, or the rescue model for a rescue); and the claim's
state has `fallbackWrongKind` set. **The blocking limit** is the limit that
`blocking` reports for the primary harness and the primary model on the book
the driver reads in the branch, or none.

- AC-1. **The wait is an event.** Given a chain stage that reaches the
  branch while the book holds a blocking limit, when the driver postpones
  the stage, then it records exactly one `quota.deferred` event before it
  returns, with `issue` the claim's issue, no `agent` and no `run_id`, and
  the payload `{ key, scope, resets_at, stage, model, cause }` with exactly
  these six fields:
  - `key`, `scope` and `resets_at` are the blocking limit's `key`, `scope`
    and `resets_at`;
  - `stage` is the stage;
  - `model` is the primary model, the model the stage waits for and the one
    the branch's `quota-wait` line names (as `planLaunch` records the
    request's model for a `wait`);
  - `cause` is `limit`.

  The postponement the driver returns has `until` equal to that `resets_at`:
  the driver takes the wait's end and the event's fields from one read of
  the blocking limit, so the event, the `quota-wait` line's `until` and the
  claim's `postponedUntil` name the same time. Examples:
  - an implement stage on `claude-sonnet-5-5` (fallback
    `openai/gpt-6.1-sol`, standard tier) with a session limit on key
    `claude` until `T`: the payload is `{ key: "claude", scope: "session",
    resets_at: T, stage: "implement", model: "claude-sonnet-5-5", cause:
    "limit" }`;
  - a plan stage on `claude-fable-5-2` with a model limit on key
    `claude:fable` until `2026-10-29T12:00:00.000Z` and nothing else
    limited: the payload is `{ key: "claude:fable", scope: "model",
    resets_at: "2026-10-29T12:00:00.000Z", stage: "plan", model:
    "claude-fable-5-2", cause: "limit" }`.

  `cause` is `limit` also when the decision's note says `cause: "window"`
  (an OpenAI forecast in `decide` chose the model the launch was moved to):
  the stage waits for the limit on its own model, not for a window, and the
  payload carries none of the window fields (`estimate`, `spent`,
  `in_flight`, `capacity`, the utilisation fields, the OpenAI forecast's).

- AC-2. **Without a limit in the book the wait is still an event.** Given a
  stage that reaches the branch while the book holds no blocking limit (the
  limit that moved the launch lapsed between the launch decision and the
  driver's read, or what moved the launch is a forecast the book does not
  hold), when the driver postpones the stage, then `until` is the short
  backoff `waitAfterLimit` gives today, and the driver records exactly one
  `quota.deferred` event with `issue` as in AC-1 and the payload `{ key,
  scope, resets_at, stage, model, cause }`, where `key` is the `key` of the
  launch decision's note (a `run` decision on another model always carries
  the note), `scope` is `unknown`, `resets_at` is that `until`, and `stage`,
  `model` and `cause` are as in AC-1. No path through the branch returns a
  postponement without the event.

- AC-3. **Nothing else changes.** Given the change, then:
  - the branch still starts no run, still logs its one `quota-wait` line
    with the fields and the reason it has on `main`, and still returns
    `stage_failed` with the reason `quota: fallback returned a conversation
    turn before`, `postpone: true`, `quota: true` and no `plan` field; no
    attempt is spent and `fallbackWrongKind` stays set;
  - each postponement by the branch records one event: a stage that is
    woken and postponed by the branch again records another, as a repeated
    `wait` decision does;
  - a launch that reaches the same decision without `fallbackWrongKind` runs
    on the model the decision names, logs `quota-fallback` and records no
    `quota.deferred` event, as today (spec 306 AC-1 for a launch the plan
    moved);
  - a claim with `fallbackWrongKind` whose launch decision is a `wait`
    (spec 306 AC-4, or a limit with no route) records the one event
    `planLaunch` records and none from the driver;
  - the waits the driver decides after a run record no `quota.deferred`
    event, with or without `fallbackWrongKind` (spec 260 AC-9);
  - `launchOutlook` records nothing and writes nothing (spec 386 AC-2);
  - the kinds in tools/scheduler/src/events/kinds.ts, the event schema, the
    payload fields of the events `planLaunch` and the cut-session wait
    record, and tools/scheduler/src/quota/book.ts are unchanged.

## 4. Interfaces and files

The implementation may change only:

- `tools/scheduler/src/chain/driver.ts`: the branch of the launch step of
  `runAgentStageBody` (AC-1, AC-2). It reads the blocking limit once (with
  `blocking` and `readBook`, which the file already imports, as the
  cut-session wait above it does), takes the wait's end from it or from
  `waitAfterLimit` when there is none, and calls `record` with the kind
  quota.deferred once, outside any condition on whether a limit was found.
  The comment of the branch names this spec. Nothing else in the file
  changes.
- `tools/scheduler/test/driver-1.test.ts`: the assertions of section 5
  (AC-1, AC-3).

The mark on AC-9 of specs/260-quota-cut-runs-resume-and-are-recorded/spec.md
(prepended after its number and before the mark of spec 380 already there,
the earlier text unchanged after it) and the bullet in the parent's Children
section are written by this spec's own pull request; the implementation
touches neither.

No new event kind, payload field, book field, parameter, log line kind or
persistent data store: a quota.deferred event is one more line of the
event store that spec 260 AC-9 already writes to, of a kind and a payload
shape that exist.

The test search covered: spec 260 by number in every package's test files,
and AC-9 within the hits (tools/scheduler/test/quota.test.ts asserts the
event of a wait decision, which AC-3 keeps; the cut-session case of
tools/scheduler/test/driver-1.test.ts asserts that wait's event, which AC-3
keeps); the name fallbackWrongKind, the log kind fallback-wrong-kind and
the reason "fallback returned a conversation turn before", which only
tools/scheduler/test/driver-1.test.ts holds; and the kind quota.deferred in
every test file. The tests that assert an empty list or a count of
quota.deferred events (in tools/scheduler/test/driver-1.test.ts,
tools/scheduler/test/quota.test.ts, tools/scheduler/test/quota-utilisation.test.ts,
tools/scheduler/test/quota-openai.test.ts, tools/scheduler/test/standing.test.ts
and tools/scheduler/test/pipeline-priority-integration.test.ts) run no stage
whose claim has fallbackWrongKind set and whose launch decision is a run on
another model, so none holds an assertion this spec makes false. The one
existing test that reaches the branch ("after one wrong-kind fallback, a
later limit waits for the reset without running the fallback again") counts
no events today and gains the assertion of section 5.

tools/scheduler/ is a sensitive path; the two files under it are listed
above one by one, and no directory is.

## 5. Verification

Tests in `tools/scheduler/test/driver-1.test.ts`, which `pnpm test` runs, so
CI's required `test` check carries them:

- **The session-limit case (AC-1).** The existing test "after one
  wrong-kind fallback, a later limit waits for the reset without running
  the fallback again" ends with a launch that the book would move from
  `claude-sonnet-5-5` to `openai/gpt-6.1-sol` and that the branch postpones.
  After that step it also asserts that the event store holds exactly one
  `quota.deferred` event, with `issue: 7` and a payload equal to `{ key:
  "claude", scope: "session", resets_at: <the reset the test reads from the
  book's limit on key claude>, stage: "implement", model:
  "claude-sonnet-5-5", cause: "limit" }` (an equality on the whole payload,
  so an extra field fails), and that this `resets_at` is the claim's
  `postponedUntil`. The earlier steps of that test record none: its two
  waits before that step are decided after a run.
- **The model-limit case (AC-1, AC-3).** A new test writes a book whose only
  limit is a `model`-scope limit on key `claude:fable` with reset
  `2026-10-29T12:00:00.000Z`, at `2026-10-29T03:00:00Z`, and steps a claim
  at stage `plan` with `fallbackWrongKind: true`. It asserts: no run
  started; the claim is `waiting` with `postponedUntil`
  `2026-10-29T12:00:00.000Z` and `fallbackWrongKind` still set; exactly one
  `quota.deferred` event, with `issue: 7` and a payload equal to `{ key:
  "claude:fable", scope: "model", resets_at: "2026-10-29T12:00:00.000Z",
  stage: "plan", model: "claude-fable-5-2", cause: "limit" }`; and the
  `chain.transition` into `waiting` carries `quota: true`. The same test, or
  one beside it, steps the same book and stage without the flag and asserts
  that a run started on a model other than `claude-fable-5-2`, that a
  `quota-fallback` line was logged and that the event store holds no
  `quota.deferred` event.

AC-2 has no required test. Reaching it needs a limit that lapses between
two reads of the clock, or an OpenAI forecast on a chain stage whose own
model is OpenAI, which no stage the launch step runs has. The review checks
it by reading the branch at the pull request's head: one `record` call that
every path through the branch passes, with the fields AC-2 gives when no
limit was found.

The review also checks by reading: that the list of changed files it is
handed holds only the two files of section 4; that the branch's `quota-wait`
line and returned event are as AC-3 says; and that the two later `quota-wait`
lines with the same reason in `runAgentStageBody` gained no `record` call.

Mutation checks, which the tests above carry: they fail if the branch
records no event; if it records the event with `cause` `window`, with the
model the launch was moved to instead of the primary model, or with a field
beside the six; if `resets_at` differs from the claim's `postponedUntil`;
and if a launch without the flag that runs on its fallback records the
event.

The implement stage runs `tools/scheduler/test/driver-1.test.ts` once with
the new assertions and before the driver change, and reports in the pull
request's description which assertions fail. By reading `main`, the ones
that fail are the assertions on the `quota.deferred` event of the two
postponed launches, since the branch records nothing; the review takes that
report as a claim. When the work is done the implement stage runs
`pnpm test:affected` once; it prints the mode it chose and why. This spec's
pull request is documentation only and runs `pnpm test:docs`.

After deploy, from the service log and the event store: every `quota-wait`
line whose reason is `fallback returned a conversation turn before; waiting
for the primary` and that carries `until` (the launch step's line; the lines
after a run carry none) has a `quota.deferred` event with the same issue and
stage, `cause: limit` and `resets_at` equal to that `until`.

## 6. Reasoning (agent's calls)

- *A new spec, not a correction of spec 260.* Spec 260 AC-9 names two waits
  and the fix adds a third, which changes what the criterion asks; the
  correction track (spec 200) does not allow that.
- *The event describes the wait, not the move that was refused.* The
  payload is the limit on the stage's own model, with `cause: limit`, the
  same shape as the cut-session wait of spec 260 AC-9, which is the other
  launch wait the driver records itself. The issue asks for this shape. A
  reader of the event sees which key held the stage and until when, which
  is what `quota.deferred` is for.
- *The driver records it, not `planLaunch`.* `planLaunch` returned a `run`
  and cannot know the driver will refuse it. Spec 306 gave `planLaunch` the
  flag only for the window plan (AC-4 there); having `decide` return a
  `wait` for a limit's route too would change the routing code of spec 306
  AC-2 and the in-flight accounting for a fix that needs one `record` call.
- *Spec 306 gets no mark.* Its AC-4 says the handling of `fallbackWrongKind`
  for a launch a known limit moved is unchanged by that spec, and it stays
  as it was here too: the stage waits for its own model. The record of the
  wait is spec 260's subject. Spec 306's verification reads only
  `quota.deferred` events with cause `window`, and this event has cause
  `limit`.
- *AC-2 keeps the backoff.* With no limit in the book the stage is
  postponed by the short backoff today. Whether that wait should be longer
  or decided otherwise is not what the issue asks, so the wait stays and
  only gains its record, with `scope: unknown` because no limit gives one.

## 7. Open decisions

None.
