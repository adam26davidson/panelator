# 239. The delivery reflection runs at most once a day on merges, and does not re-post the same evidence to an issue within 7 days

Status: written 2026-12-13 from the delivery-system design for issue #775
(an item of plan #772). Specs derived from that design need no maintainer
approval (design section 11). Amends
[008-agent-registry](../008-agent-registry/spec.md) AC-3,
[025-filer-results-and-wakes](../025-filer-results-and-wakes/spec.md) AC-13 and
[028-reflection-agents](../028-reflection-agents/spec.md) AC-1, AC-4 and AC-5,
each marked in this spec's PR as section 4 records (spec 039). Specs 008, 025
and 028 are built; the marks are plain, and this spec's build carries them out.
Class: tooling. Domain: backend *(agent's call, as in specs 223 and 229: the
work is in the scheduler's registry, wake rule and reflection input, and in a
standing agent's definition)*.
Parent: docs/delivery-system-design.md
Derives from: [delivery-system design](../../docs/delivery-system-design.md)
section 6.1 (standing agents, their event triggers and schedules; the
delivery reflection's row) and section 10 ("Small work skips layers": a
tooling spec hangs directly off a top design);
[028-reflection-agents](../028-reflection-agents/spec.md) AC-1 (the delivery
reflection's definition and prompt), AC-4 (`min_events`), AC-5 (the reflection
input) and AC-6 step 3 (an item with `existing_issue` becomes a comment on that
issue); [008-agent-registry](../008-agent-registry/spec.md) AC-1 (the
definition's keys) and AC-3 (when an agent is due);
[025-filer-results-and-wakes](../025-filer-results-and-wakes/spec.md) AC-12 and
AC-13 (the event debounce, which `merge` does not wait for);
[180-reflection-plan-filed-excludes-existing-issues](../180-reflection-plan-filed-excludes-existing-issues/spec.md)
AC-3 (`pointed_at`, which this spec turns around per issue).

## 1. Goal

Issue #775 reports that the delivery reflection runs every few hours and posts
the same evidence again and again. Its trigger is `{schedule: 7d, events:
[merge], min_events: 10}`. A `merge` is not a debounced event (spec 025 AC-13
waits only on `finding_queued`), so the agent is due as soon as ten merges are
pending. Each issue merges twice (its spec PR and its implementation PR), so in
a busy stretch ten merges pile up every few hours: `all_plans` held 12 delivery
plans in 17 days, 7 of them between 2026-12-05 and 2026-12-08, some 2 to 4
hours apart. Every plan pointed items at the same open issues again: #421 got
evidence comments from 6 plans, #495 from 5, #520 and #619 from 4 each, each
restating the same cause with fresh minute counts, and none of these issues was
claimed sooner for it. Each run reads an input of several hundred KB on the
strong tier, which competes with chain stages for the session quota (plans
#518 and #577).

The issue asks three things, and this spec does all three:

1. **At most one event-triggered run a day.** A standing definition's trigger
   gains `min_interval`, a per-agent wait between runs that every event obeys
   (AC-1, AC-2). The delivery reflection sets it to `24h`, and raises
   `min_events` from 10 to 30, about a week's typical merges, so that a normal
   week gives the schedule's run and at most one or two event runs (AC-3). The
   7-day schedule stays.
2. **No repeated evidence comment within 7 days.** The prompt tells the agent
   not to point an item at an issue that a delivery plan pointed at in the last
   7 days, unless a figure has crossed the earlier item's own "how to tell it
   worked" test or the cause has changed; such an issue goes into `deferred`
   with one line (AC-5).
3. **The input says who pointed where.** Each `open_bot_issues` entry carries
   `pointed_by`: the plans that pointed an item at it in the last 30 days,
   with when and the item's title and body, so the agent judges the rule
   without scanning plans, and can read the earlier item's success test (AC-4).

## 2. Out of scope

- The event debounce `standing.event_debounce` and which events it holds
  (spec 025 AC-12, AC-13): unchanged. `min_interval` is a separate key of one
  agent's trigger; an agent without it wakes exactly as before.
- The charter reflection, the meta-reflection and every other standing agent's
  definition and prompt. They receive `pointed_by` in their input, as they
  receive `open_bot_issues` now, and their prompts are not changed.
- Enforcing the 7-day rule in the apply step (spec 028 AC-6). Its exception
  (a figure crossed the earlier item's test, or the cause changed) needs
  judgement, so it is the agent's rule, given the data it needs (section 5).
- Recording the cost of standing-agent runs (#519, #499), which the issue's
  third success measure waits on.
- The comment text on an `existing_issue` and its marker (spec 028 AC-6 step 3,
  spec 076 AC-5): unchanged.
- Ordering of the queue, labels on issues, and the `bottleneck` ranking of
  spec 223: unchanged.

## 3. Acceptance criteria

"Given" states use the fake harness, a mocked GitHub API and the event store of
spec 026, as the tests of specs 025 and 028 do.

- AC-1. **A trigger can set a minimum interval between runs.** The `trigger` of
  a standing definition (spec 008 AC-1) gains an optional `min_interval`: a
  duration in the schedule's form (`^\d+(\.\d+)?[mhd]$`), between `1h` and
  `30d`, valid only with `events`. `schemas/scheduler/standing-definition.json`
  accepts the key and `StandingDefinition['trigger']` in
  `tools/scheduler/src/types.ts` carries it. Given a definition whose trigger
  has `min_interval` under `1h`, over `30d`, not a duration, or without
  `events`, when the registry loads, then loading fails with a message naming
  the file and `trigger.min_interval`, as other bad keys do (spec 008 AC-1).
  Given `{schedule: 7d, events: [merge], min_events: 30, min_interval: 24h}`,
  then it loads and `trigger.min_interval` is `"24h"`.
- AC-2. **Events wait out the interval; the schedule and the retry do not.**
  Given an agent whose trigger has `min_interval: I`, whose `failures` is 0,
  whose `last_run.at` is less than `I` before now, whose `next_run` has not
  passed, and whose `pending_events` hold at least `min_events` events of any
  kind (debounced or not), when the scheduler ticks, then the agent starts no
  run and its pending events are kept. Given the same agent once `I` has passed
  since `last_run.at`, then it is due on its events as before (subject to
  `min_events` and, for `finding_queued` alone, the debounce). Given it has no
  `last_run`, or `failures` is 1 (the retry of spec 008 AC-3), or `next_run`
  has passed (the schedule, and `run_agent`, which works through `next_run`),
  then `min_interval` does not hold it. A quota postponement (spec 013 AC-7)
  still wins. An agent whose trigger has no `min_interval` is due exactly as
  before this spec. `eventsWake` in `tools/scheduler/src/standing/state.ts`
  takes the interval, and the tick in `tools/scheduler/src/service/loop.ts`
  passes `parseDuration(def.trigger.min_interval)` when it is set.
- AC-3. **The delivery reflection's trigger.** `agents/standing/delivery-reflection.md`
  has `trigger: {schedule: 7d, events: [merge], min_events: 30, min_interval: 24h}`.
  Every other key of its front matter is unchanged. Given the repository's
  `agents/standing/`, when the registry loads, then `delivery-reflection`'s
  trigger is `{ schedule: '7d', events: ['merge'], min_events: 30, min_interval: '24h' }`
  and no other agent's trigger has `min_interval`.
- AC-4. **Each open bot issue lists the plans that pointed at it.** In the
  reflection input (spec 028 AC-5, built by `tools/scheduler/src/reflection/input.ts`),
  each `open_bot_issues` entry gains `pointed_by`: one entry per item of a
  `reflection.plan` event recorded in the 30 days before the input's
  `period.to` whose `existing_issue` is that issue, oldest first, each
  `{ agent, at, plan_issue, plan_key, item_title, item_body }` (the event's
  agent and time, the plan issue and key, and that item's `title` and
  `body`). An issue no such item names has `pointed_by: []`. Given three
  `reflection.plan` events, at day -40, day -5 and day -1, the first and last
  of agent `delivery-reflection` and the second of `meta-reflection`, each with
  an item whose `existing_issue` is 41, and the day -1 event with a second item
  pointing at 41 as well, and issue 41 open and App-authored, when the input is
  built, then entry 41's `pointed_by` holds three entries: the day -5 item,
  then both day -1 items, each with its own `item_title` and `item_body`; and
  an open App-authored issue 42 that no item names has `pointed_by: []`.
  `schemas/scheduler/reflection-input.json` requires `pointed_by` on each
  `open_bot_issues` item, with those six fields. The entry's other fields
  (`number`, `title`, `labels`, `age_days`) are unchanged.
- AC-5. **The prompt skips a repeat within 7 days.** The body of
  `agents/standing/delivery-reflection.md` gains a rule beside its existing
  "Point an item at an existing open bot issue" sentence, saying in substance:
  before pointing an item at an existing issue, read that issue's `pointed_by`
  in `open_bot_issues`; if a `delivery-reflection` entry there is dated within
  7 days before `period.to`, do not point an item at the issue unless a figure
  in this period has crossed the threshold that earlier item's body gave under
  how to tell it worked, or the item's cause has changed, and say which in the
  new item's body; otherwise add one `deferred` entry for the issue, whose
  `title` names the issue and whose `why` is one line naming the earlier plan
  issue and its date. A test reading the file checks that the body names
  `pointed_by`, `7 days` and `deferred` in that rule.
- AC-6. **Nothing else of the reflection changes.** Given a delivery reflection
  result with an item whose `existing_issue` is an issue a plan pointed at the
  day before, then the apply step comments on it as spec 028 AC-6 step 3 says:
  the rule of AC-5 is the agent's, and the apply step neither drops nor defers
  the item. The tests of spec 028, 180 and 223 pass unchanged except where
  they assert the delivery reflection's trigger or the exact shape of an
  `open_bot_issues` entry, which follow AC-3 and AC-4.

## 4. Amendments to earlier specs

Each is marked in this PR on the amended unit; this spec's build carries them out.

- [008-agent-registry](../008-agent-registry/spec.md) AC-3: an agent whose
  trigger sets `min_interval` is due on events only once that long has passed
  since its last run (AC-2).
- [025-filer-results-and-wakes](../025-filer-results-and-wakes/spec.md) AC-13:
  an urgent event does not wait for the debounce, but it does wait out the
  agent's own `min_interval` when its trigger sets one (AC-2).
- [028-reflection-agents](../028-reflection-agents/spec.md) AC-1: the
  delivery reflection's trigger is `{ schedule: 7d, events: [merge],
  min_events: 30, min_interval: 24h }` (AC-3), and its prompt skips an issue a
  delivery plan pointed at in the last 7 days (AC-5).
- [028-reflection-agents](../028-reflection-agents/spec.md) AC-4: the trigger
  also takes `min_interval` (AC-1, AC-2).
- [028-reflection-agents](../028-reflection-agents/spec.md) AC-5: each
  `open_bot_issues` entry carries `pointed_by` (AC-4).

## 5. Design notes (agent's calls)

- **Both a minimum interval and a larger batch.** The issue offers either a
  per-agent debounce of 24 hours or a `min_events` of about 30. Neither alone
  meets its success test of one or two plans a week: the interval alone still
  allows a run a day whenever ten merges arrive in a day (the week of
  2026-12-05 had about 23 merges a day), and `min_events: 30` alone still
  allows a run every day and a half in such a week, with nothing bounding a
  burst. Together, a typical week of about 30 merges gives one event run beside
  the weekly schedule, and a burst gives at most one a day. Both are one line
  of the definition; only the interval needs code.
- **A trigger key, not a parameter or a change to the debounce.** The debounce
  of spec 025 is global and deliberately skips `merge`, which the findings
  filer must answer promptly; widening it would slow the filer. A per-agent
  key in the definition is one field, lives beside `min_events` (spec 028
  AC-4's own reasoning), and changing it is a reviewed agent change, as the
  issue's kind (`agent_change`) expects. It is not a parameter because no
  agent is meant to tune it at run time; the schedule already is one.
- **Measured from `last_run.at`,** as the debounce is (spec 025 section 5):
  that is when the last run ended, whatever woke it and however it ended. A
  failed run therefore also holds the next event run, but the retry owed after
  a first failure is not held (it is the same wake, finishing).
- **The schedule is not held.** The weekly run, and `run_agent` (which sets
  `next_run`), are deliberate; the interval only limits wakes from events.
- **`pointed_by` covers 30 days, every reflection agent, and the item text.**
  The rule needs 7 days of delivery plans; 30 days and the other agents' plans
  cost little (a few entries per issue) and let the agent see a pattern of
  repeats. The item's title and body are included because the agent has no
  GitHub access and the comment on the issue holds only the title and a link
  (spec 028 AC-6 step 3): the earlier item's "how to tell it worked" threshold
  is in its body, which the event store already holds in the plan.
- **The window counts from `period.to`,** the run's own "now", so the input and
  the prompt agree on what "the last 7 days" means.
- **A prompt rule, not an apply-step filter.** The exception (a figure crossed
  the threshold, or the cause changed) is a judgement on evidence; the apply
  step cannot make it. The first success measure (no issue with more than one
  delivery-plan comment in 7 days) is read from the plan events, which
  `pointed_by` itself makes easy to check in a later reflection.
- **Plans that filed an issue are not listed.** The issue asks which plans
  pointed at an issue; a plan's `filed` does not map back to item indexes
  (deferred items are skipped, spec 180), and a plan that filed an issue
  rarely points at it again within days.

## 6. Interfaces and files

- `agents/standing/delivery-reflection.md`: the trigger (AC-3) and the prompt
  rule (AC-5).
- `schemas/scheduler/standing-definition.json`: `trigger.min_interval` (AC-1).
- `schemas/scheduler/reflection-input.json`: `pointed_by` on each
  `open_bot_issues` item (AC-4).
- `tools/scheduler/src/types.ts`: `StandingDefinition['trigger'].min_interval`
  (AC-1).
- `tools/scheduler/src/standing/registry.ts`: validation of `min_interval`
  (AC-1).
- `tools/scheduler/src/standing/state.ts`: `eventsWake` takes the interval
  (AC-2).
- `tools/scheduler/src/service/loop.ts`: passes the agent's interval to
  `eventsWake` (AC-2).
- `tools/scheduler/src/reflection/input.ts`: `pointed_by` (AC-4).
- `tools/scheduler/test/`: the tests of section 7, in
  `tools/scheduler/test/standing.test.ts`,
  `tools/scheduler/test/standing-wakes.test.ts` and
  `tools/scheduler/test/reflection.test.ts`, and any existing test that
  asserts the delivery reflection's trigger or an `open_bot_issues` entry's
  exact shape.
- `specs/008-agent-registry/spec.md`, `specs/025-filer-results-and-wakes/spec.md`,
  `specs/028-reflection-agents/spec.md`: the marks of section 4, written in
  this spec's PR.

## 7. Verification

- `tools/scheduler/test/standing.test.ts`: the registry accepts
  `min_interval: 24h` with `events` and rejects `30m`, `31d`, `daily` and a
  trigger with `min_interval` but no `events` (AC-1); the repository's
  `delivery-reflection` has the trigger of AC-3 and no other agent has
  `min_interval` (AC-3); the body of `delivery-reflection.md` names
  `pointed_by`, `7 days` and `deferred` in its rule (AC-5).
- `tools/scheduler/test/standing-wakes.test.ts`: `eventsWake` with an interval
  of 24 hours, 30 pending `merge` events and `min_events` 30 is false 23 hours
  after `last_run.at` and true 24 hours after; true with no `last_run`; true
  with `failures` 1 at 1 hour; a pending urgent event alone does not bypass
  the interval; without an interval, the existing cases are unchanged (AC-2).
  A tick test shows an agent held by its interval with `next_run` passed is
  due, and one held by its interval with `next_run` in the future starts no
  run and keeps its pending events (AC-2).
- `tools/scheduler/test/reflection.test.ts`: the input of AC-4's example,
  with `pointed_by` as given and validated by `reflection-input.json`; an
  apply of a result pointing at an issue pointed at the day before still
  comments on it (AC-6).
- `pnpm test` from the repository root passes.

## 8. Open decisions

None.
